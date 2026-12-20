import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPriceRounding,
  calculateRuleBasedPrice,
  calculateVariantPricingBreakdown,
  createDefaultAdminPricingRules,
  isProductManualPriceLocked,
  loadAdminPricingRules,
  lockProductManualPrice,
  resetAdminPricingRules,
  saveAdminPricingRules,
  shouldPreserveManualPrice,
  unlockProductManualPrice,
} from './pricingRules.ts';

/**
 * MOCK-ONLY TEST SUITE for Phase 6 Automatic Pricing Rules Engine.
 */

function createMockStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
}

test('MOCK: pricing formula sums supplier cost (INR) + shipping + other costs + profit margin without assuming free shipping', () => {
  const rules = createDefaultAdminPricingRules('2026-12-19T12:00:00.000Z');
  rules.usdToInrRate = 85;
  rules.defaultRule = {
    mode: 'fixed',
    fixedMarkupInr: 400,
    percentageMarkup: 50,
    minProfitMarginInr: 200,
    minProfitMarginPct: 10,
    shippingCostInr: 180,
    otherCostsInr: 45,
    compareAtBufferPct: 25,
    roundingRule: 'nearest_1',
  };

  // $10 * 85 = ₹850 supplier cost + ₹180 shipping + ₹45 other = ₹1075 landed
  // Fixed +₹400 margin -> ₹1475 selling price
  const res = calculateRuleBasedPrice({
    supplierCostUsd: 10,
    categoryId: 'electronics',
    rules,
  });

  assert.equal(res.valid, true);
  assert.equal(res.shippingAssumedFree, false);
  assert.equal(res.supplierCostInr, 850);
  assert.equal(res.shippingCostInr, 180);
  assert.equal(res.otherCostsInr, 45);
  assert.equal(res.landedCostInr, 1075);
  assert.equal(res.sellingPrice, 1475);
  assert.equal(res.profitMarginInr, 400);
  assert.ok(res.compareAtPrice >= res.sellingPrice);
});

test('MOCK: pricing engine enforces minimum profit margin floor and supports percentage, category overrides, and rounding', () => {
  assert.equal(applyPriceRounding(1241, 'nearest_9'), 1249);
  assert.equal(applyPriceRounding(1241, 'nearest_99'), 1299);
  assert.equal(applyPriceRounding(1240.2, 'nearest_1'), 1241);

  const rules = createDefaultAdminPricingRules('2026-12-19T12:00:00.000Z');
  rules.usdToInrRate = 80;
  rules.defaultRule = {
    mode: 'percentage',
    fixedMarkupInr: 100,
    percentageMarkup: 10, // low % -> minProfitMarginInr ₹300 floor should kick in!
    minProfitMarginInr: 300,
    minProfitMarginPct: 15,
    shippingCostInr: 150,
    otherCostsInr: 50,
    compareAtBufferPct: 20,
    roundingRule: 'nearest_99',
  };
  rules.categoryRules = {
    fashion: {
      percentageMarkup: 80,
      minProfitMarginInr: 500,
      shippingCostInr: 120,
    },
  };

  // Landed = $5 * 80 (400) + 150 + 50 = ₹600
  // +10% = 660 < minProfitMarginInr (600 + 300 = 900) -> rounded nearest_99 = 999
  const elec = calculateRuleBasedPrice({
    supplierCostUsd: 5,
    categoryId: 'electronics',
    rules,
  });
  assert.equal(elec.ruleSource, 'default_rule');
  assert.equal(elec.landedCostInr, 600);
  assert.equal(elec.sellingPrice, 999);
  assert.ok((elec.profitMarginInr ?? 0) >= 300);

  // Category override for fashion: landed = 400 + 120 + 50 = 570; +80% = 1026; min+500 = 1070 -> rounded nearest_99 = 1099
  const fashion = calculateRuleBasedPrice({
    supplierCostUsd: 5,
    categoryId: 'fashion',
    rules,
  });
  assert.equal(fashion.ruleSource, 'category_rule');
  assert.equal(fashion.shippingCostInr, 120);
  assert.equal(fashion.sellingPrice, 1099);
});

test('MOCK: manual price lock & individual product overrides are strictly preserved against automated pricing updates', () => {
  let rules = createDefaultAdminPricingRules('2026-12-19T12:00:00.000Z');
  rules = lockProductManualPrice(rules, 'prod_cj_123', 1899, 2499, '2026-12-19T12:05:00.000Z');

  assert.equal(isProductManualPriceLocked('prod_cj_123', rules), true);
  assert.equal(
    shouldPreserveManualPrice({
      productId: 'prod_cj_123',
      existingSellingPrice: 1899,
      rules,
    }),
    true
  );

  // Even if FX rate changes dramatically, locked manual price MUST NOT be overwritten
  rules.usdToInrRate = 110;
  const lockedCalc = calculateRuleBasedPrice({
    supplierCostUsd: 10,
    categoryId: 'electronics',
    productId: 'prod_cj_123',
    existingSellingPrice: 1899,
    existingCompareAtPrice: 2499,
    rules,
  });
  assert.equal(lockedCalc.manualLocked, true);
  assert.equal(lockedCalc.sellingPrice, 1899);
  assert.equal(lockedCalc.compareAtPrice, 2499);

  // Unlocking allows rule pricing again
  rules = unlockProductManualPrice(rules, 'prod_cj_123');
  assert.equal(isProductManualPriceLocked('prod_cj_123', rules), false);
  const unlockedCalc = calculateRuleBasedPrice({
    supplierCostUsd: 10,
    categoryId: 'electronics',
    productId: 'prod_cj_123',
    rules,
  });
  assert.equal(unlockedCalc.manualLocked, false);
  assert.notEqual(unlockedCalc.sellingPrice, 1899);
});

test('MOCK: pricing rules persist, reload with exchange rate timestamp, and reset cleanly', () => {
  const storage = createMockStorage();
  const initial = createDefaultAdminPricingRules('2026-12-19T10:00:00.000Z');
  initial.usdToInrRate = 86.5;
  initial.defaultRule.otherCostsInr = 65;

  saveAdminPricingRules(initial, storage);
  const loaded = loadAdminPricingRules(storage);
  assert.equal(loaded.usdToInrRate, 86.5);
  assert.equal(loaded.exchangeRateUpdatedAtIso, '2026-12-19T10:00:00.000Z');
  assert.equal(loaded.defaultRule.otherCostsInr, 65);

  const reset = resetAdminPricingRules(storage);
  assert.equal(reset.usdToInrRate, 0);
});

test('MOCK: centralized Firestore pricing rules validation, normalization, and serialization enforce safe bounds', async () => {
  const {
    normalizeAdminPricingRulesDoc,
    serializeAdminPricingRulesForFirestore,
    validatePricingRulesForSave,
  } = await import('./pricingRules.ts');

  const unconfigured = createDefaultAdminPricingRules('');
  assert.equal(unconfigured.usdToInrRate, 0);
  assert.equal(validatePricingRulesForSave(unconfigured).ok, true);

  const negativeFx = { ...unconfigured, usdToInrRate: -5 };
  assert.equal(validatePricingRulesForSave(negativeFx).ok, false);

  const badMarginPct = {
    ...unconfigured,
    defaultRule: { ...unconfigured.defaultRule, minProfitMarginPct: 95 },
  };
  assert.equal(validatePricingRulesForSave(badMarginPct).ok, false);

  const normalized = normalizeAdminPricingRulesDoc({
    usdToInrRate: -10,
    exchangeRateUpdatedAtIso: '2026-12-20T00:00:00.000Z',
    defaultRule: { mode: 'invalid_mode', roundingRule: 'invalid', shippingCostInr: -50, minProfitMarginPct: 120 },
    lockedProductIds: ['p1', 'p1', '', 'p2'],
  });
  assert.equal(normalized.usdToInrRate, 0);
  assert.equal(normalized.assumeFreeShipping, false);
  assert.equal(normalized.defaultRule.mode, 'percentage');
  assert.equal(normalized.defaultRule.roundingRule, 'nearest_9');
  assert.equal(normalized.defaultRule.shippingCostInr, 0);
  assert.equal(normalized.defaultRule.minProfitMarginPct, 80);
  assert.deepEqual(normalized.lockedProductIds, ['p1', 'p2']);

  const serialized = serializeAdminPricingRulesForFirestore({
    ...unconfigured,
    usdToInrRate: 85.25,
    exchangeRateUpdatedAtIso: '2026-12-20T00:00:00.000Z',
    categoryRules: { electronics: { percentageMarkup: 40, fixedMarkupInr: undefined } },
    productOverrides: {
      p_valid: { sellingPrice: 1299.4, compareAtPrice: 1000, locked: true, updatedAtIso: '2026-12-20T00:00:00.000Z' },
      p_zero: { sellingPrice: 0, compareAtPrice: 0, locked: true, updatedAtIso: '2026-12-20T00:00:00.000Z' },
    },
    lockedProductIds: ['p_valid'],
  });
  assert.equal(serialized.usdToInrRate, 85.25);
  assert.equal(serialized.productOverrides.p_valid.sellingPrice, 1299);
  assert.equal(serialized.productOverrides.p_valid.compareAtPrice, 1299);
  assert.equal('p_zero' in serialized.productOverrides, false);
  assert.equal('fixedMarkupInr' in serialized.categoryRules.electronics, false);
});

test('MOCK: invalid or cleared FX rate blocks automatic pricing and variant pricing while keeping existing selling price', () => {
  const storage = createMockStorage();
  const rules = createDefaultAdminPricingRules('2026-12-20T00:00:00.000Z');
  rules.usdToInrRate = 0; // explicitly cleared / invalid
  saveAdminPricingRules(rules, storage);

  const reloaded = loadAdminPricingRules(storage);
  assert.equal(reloaded.usdToInrRate, 0);

  const blocked = calculateRuleBasedPrice({
    supplierCostUsd: 2.13,
    existingSellingPrice: 799,
    rules: reloaded,
  });
  assert.equal(blocked.valid, false);
  assert.equal(blocked.fxRateValid, false);
  assert.equal(blocked.convertedSupplierCostInr, null);
  assert.equal(blocked.landedCostInr, null);
  assert.equal(blocked.sellingPrice, 799); // preserves existing price

  // Variant pricing breakdown with valid rate computes suggestedSellingPriceInr cleanly
  reloaded.usdToInrRate = 84;
  reloaded.defaultRule.mode = 'percentage';
  reloaded.defaultRule.percentageMarkup = 50;
  reloaded.defaultRule.shippingCostInr = 150;
  reloaded.defaultRule.otherCostsInr = 40;
  reloaded.defaultRule.minProfitMarginInr = 150;
  reloaded.defaultRule.minProfitMarginPct = 20;
  reloaded.defaultRule.roundingRule = 'nearest_9';

  // $2.13 * 84 = 178.92 + 150 + 40 = 368.92 landed
  // +50% = 553.38 -> nearest_9 = 559
  const variantBd = calculateVariantPricingBreakdown({
    supplierCost: 2.13,
    currency: 'USD',
    categoryId: 'electronics',
    rules: reloaded,
  });
  assert.equal(variantBd.fxRateValid, true);
  assert.equal(variantBd.originalSupplierCostUsd, 2.13);
  assert.equal(variantBd.convertedSupplierCostInr, 178.92);
  assert.equal(variantBd.totalLandedCostInr, 368.92);
  assert.equal(variantBd.effectiveSellingPriceInr, 0);
  assert.equal(variantBd.suggestedSellingPriceInr, 559);
  assert.equal(variantBd.estimatedGrossProfitInr, 190.08);
});

