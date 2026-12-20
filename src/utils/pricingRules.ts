import {
  computeLandedPricingBreakdown,
  isValidExchangeRate,
} from '../services/currencyConversionService.ts';

export type PricingRuleMode = 'percentage' | 'fixed' | 'margin_floor';
export type PricingRoundingRule = 'none' | 'nearest_1' | 'nearest_9' | 'nearest_99';

export interface MarkupRuleConfig {
  mode: PricingRuleMode;
  /** Fixed profit/markup in INR (used when mode === 'fixed' or as floor if configured). */
  fixedMarkupInr: number;
  /** Percentage markup applied over landed cost (e.g. 40 = +40% margin above landed cost). */
  percentageMarkup: number;
  /** Minimum guaranteed profit margin in INR per unit. */
  minProfitMarginInr: number;
  /** Minimum guaranteed gross margin percentage (0..80). */
  minProfitMarginPct: number;
  /** Explicit shipping cost estimate in INR (never assumes free shipping unless explicitly 0). */
  shippingCostInr: number;
  /** Other landed costs in INR (packaging, payment gateway fee, handling, etc.). */
  otherCostsInr: number;
  /** Compare-at MRP buffer percentage above computed selling price. */
  compareAtBufferPct: number;
  /** Rounding behavior applied to final INR selling price. */
  roundingRule: PricingRoundingRule;
}

export interface ProductPriceOverrideEntry {
  sellingPrice: number;
  compareAtPrice: number;
  locked: boolean;
  updatedAtIso: string;
}

export interface AdminPricingRulesState {
  version: 1;
  usdToInrRate: number;
  exchangeRateUpdatedAtIso: string;
  /** Explicit safeguard: shipping is always included unless admin explicitly configures 0 or verified quote. */
  assumeFreeShipping: false;
  defaultRule: MarkupRuleConfig;
  /** Category-wise pricing overrides keyed by SKART categoryId (e.g. 'electronics', 'fashion'). */
  categoryRules: Record<string, Partial<MarkupRuleConfig>>;
  /** Individual product overrides keyed by productId. */
  productOverrides: Record<string, ProductPriceOverrideEntry>;
  /** Set of productIds whose selling prices were configured manually and must never be overwritten automatically. */
  lockedProductIds: string[];
}

export interface PricingFormulaInput {
  supplierCostUsd: number | null;
  supplierCostInrDirect?: number | null;
  verifiedShippingCostInr?: number | null;
  verifiedShippingCostUsd?: number | null;
  categoryId?: string | null;
  productId?: string | null;
  existingSellingPrice?: number | null;
  existingCompareAtPrice?: number | null;
  rules: AdminPricingRulesState;
  /** Optional transient override typed into a UI row before saving. */
  transientManualSellingPrice?: number | null;
  transientManualCompareAtPrice?: number | null;
}

export interface PricingFormulaBreakdown {
  valid: boolean;
  fxRateValid: boolean;
  manualLocked: boolean;
  ruleSource: 'manual_locked' | 'product_override' | 'category_rule' | 'default_rule';
  usdToInrRate: number;
  originalSupplierCostUsd: number | null;
  supplierCostInr: number | null;
  convertedSupplierCostInr: number | null;
  shippingCostInr: number;
  shippingAssumedFree: false;
  otherCostsInr: number;
  landedCostInr: number | null;
  profitMarginInr: number | null;
  grossMarginPct: number | null;
  rawSellingPrice: number;
  sellingPrice: number;
  compareAtPrice: number;
  reason?: string;
}

export const ADMIN_PRICING_RULES_STORAGE_KEY = 'skart_admin_pricing_rules_v1';
export const SKART_PRICING_RULES_UPDATED_EVENT = 'skart-pricing-rules-updated';

export function createDefaultMarkupRule(): MarkupRuleConfig {
  return {
    mode: 'percentage',
    fixedMarkupInr: 350,
    percentageMarkup: 50,
    minProfitMarginInr: 200,
    minProfitMarginPct: 20,
    shippingCostInr: 180, // Never assume free cross-border/domestic shipping
    otherCostsInr: 45,
    compareAtBufferPct: 25,
    roundingRule: 'nearest_9',
  };
}

export function createDefaultAdminPricingRules(
  nowIso: string = ''
): AdminPricingRulesState {
  return {
    version: 1,
    // Intentionally unconfigured (0): automatic pricing stays blocked until an admin saves a verified FX rate in Firestore.
    usdToInrRate: 0,
    exchangeRateUpdatedAtIso: nowIso,
    assumeFreeShipping: false,
    defaultRule: createDefaultMarkupRule(),
    categoryRules: {},
    productOverrides: {},
    lockedProductIds: [],
  };
}

export function applyPriceRounding(amount: number, rule: PricingRoundingRule): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  const ceiled = Math.ceil(amount);
  if (rule === 'none' || rule === 'nearest_1') {
    return ceiled;
  }
  if (rule === 'nearest_9') {
    if (ceiled < 100) return ceiled;
    const rem = ceiled % 10;
    return rem === 9 ? ceiled : ceiled + ((9 - rem + 10) % 10);
  }
  // nearest_99
  if (ceiled < 200) {
    const rem = ceiled % 10;
    return rem === 9 ? ceiled : ceiled + ((9 - rem + 10) % 10);
  }
  const rem100 = ceiled % 100;
  return rem100 === 99 ? ceiled : ceiled + ((99 - rem100 + 100) % 100);
}

export function resolveEffectiveCategoryRule(
  rules: AdminPricingRulesState,
  categoryId?: string | null
): { rule: MarkupRuleConfig; isCategoryOverride: boolean } {
  const cleanCat = categoryId?.trim() || '';
  const override = cleanCat ? rules.categoryRules[cleanCat] : undefined;
  if (!override || Object.keys(override).length === 0) {
    return { rule: rules.defaultRule, isCategoryOverride: false };
  }
  return {
    rule: {
      ...rules.defaultRule,
      ...override,
      fixedMarkupInr: Math.max(0, Number(override.fixedMarkupInr ?? rules.defaultRule.fixedMarkupInr) || 0),
      percentageMarkup: Math.max(0, Math.min(1000, Number(override.percentageMarkup ?? rules.defaultRule.percentageMarkup) || 0)),
      minProfitMarginInr: Math.max(0, Number(override.minProfitMarginInr ?? rules.defaultRule.minProfitMarginInr) || 0),
      minProfitMarginPct: Math.max(0, Math.min(80, Number(override.minProfitMarginPct ?? rules.defaultRule.minProfitMarginPct) || 0)),
      shippingCostInr: Math.max(0, Number(override.shippingCostInr ?? rules.defaultRule.shippingCostInr) || 0),
      otherCostsInr: Math.max(0, Number(override.otherCostsInr ?? rules.defaultRule.otherCostsInr) || 0),
      compareAtBufferPct: Math.max(0, Math.min(300, Number(override.compareAtBufferPct ?? rules.defaultRule.compareAtBufferPct) || 0)),
    },
    isCategoryOverride: true,
  };
}

export function isProductManualPriceLocked(
  productId: string | null | undefined,
  rules: AdminPricingRulesState
): boolean {
  const pid = productId?.trim();
  if (!pid) return false;
  if (rules.lockedProductIds.includes(pid)) return true;
  return Boolean(rules.productOverrides[pid]?.locked);
}

/**
 * Automated supplier syncs / bulk rule runs MUST preserve manually configured selling prices.
 */
export function shouldPreserveManualPrice(params: {
  productId?: string | null;
  existingSellingPrice?: number | null;
  rules: AdminPricingRulesState;
}): boolean {
  const pid = params.productId?.trim();
  if (pid && isProductManualPriceLocked(pid, params.rules)) {
    return true;
  }
  if (pid && params.rules.productOverrides[pid]?.sellingPrice > 0) {
    return true;
  }
  return false;
}

/**
 * Official Phase 6 Pricing Formula:
 * Selling Price = Supplier Cost (INR) + Shipping Cost + Other Costs + Profit Margin
 *
 * Enforces:
 * - Configurable USD -> INR exchange rate (with timestamp tracked on rules)
 * - Minimum profit margin floor (both absolute INR and % of selling price)
 * - Category-wise rule overrides
 * - Individual product override & manual price lock protection
 * - Shipping is never silently assumed free
 */
export function calculateRuleBasedPrice(input: PricingFormulaInput): PricingFormulaBreakdown {
  const rawFx = Number(input.rules.usdToInrRate);
  const fxValid = isValidExchangeRate(rawFx);
  const fx = fxValid ? rawFx : 0;
  const { rule, isCategoryOverride } = resolveEffectiveCategoryRule(input.rules, input.categoryId);
  const pid = input.productId?.trim() || '';

  const hasUsdInput =
    typeof input.supplierCostUsd === 'number' &&
    Number.isFinite(input.supplierCostUsd) &&
    input.supplierCostUsd > 0;
  const hasDirectInr =
    typeof input.supplierCostInrDirect === 'number' &&
    Number.isFinite(input.supplierCostInrDirect) &&
    input.supplierCostInrDirect > 0;

  const landedBreakdown = computeLandedPricingBreakdown({
    supplierCost: hasUsdInput
      ? input.supplierCostUsd
      : hasDirectInr
        ? input.supplierCostInrDirect
        : null,
    supplierCurrency: hasUsdInput ? 'USD' : hasDirectInr ? 'INR' : 'USD',
    usdToInrRate: fxValid ? fx : null,
    shippingCostInr: input.verifiedShippingCostInr,
    shippingCostUsd: input.verifiedShippingCostUsd,
    fallbackShippingCostInr: Math.max(0, Number(rule.shippingCostInr) || 0),
    otherCostsInr: Math.max(0, Number(rule.otherCostsInr) || 0),
  });

  const supplierCostInr = landedBreakdown.convertedSupplierCostInr;
  const shippingCostInr =
    landedBreakdown.shippingCostInr ?? Math.max(0, Number(rule.shippingCostInr) || 0);
  const otherCostsInr = landedBreakdown.otherCostsInr;
  const landedCostInr = landedBreakdown.totalLandedCostInr;

  const bufferPct = Math.max(0, Math.min(300, Number(rule.compareAtBufferPct) || 0));

  const buildCompareAt = (sell: number, preferredCompare?: number | null): number => {
    if (
      typeof preferredCompare === 'number' &&
      Number.isFinite(preferredCompare) &&
      preferredCompare >= sell
    ) {
      return Math.round(preferredCompare);
    }
    if (bufferPct <= 0) return sell;
    return applyPriceRounding(sell * (1 + bufferPct / 100), rule.roundingRule);
  };

  // 1. Transient manual UI override (row input override)
  if (
    typeof input.transientManualSellingPrice === 'number' &&
    Number.isFinite(input.transientManualSellingPrice) &&
    input.transientManualSellingPrice > 0
  ) {
    const sell = Math.round(input.transientManualSellingPrice);
    const compare = buildCompareAt(sell, input.transientManualCompareAtPrice);
    const profit = landedCostInr !== null ? Math.round((sell - landedCostInr) * 100) / 100 : null;
    const marginPct =
      profit !== null && sell > 0 ? Math.round((profit / sell) * 1000) / 10 : null;
    return {
      valid: true,
      fxRateValid: fxValid,
      manualLocked: true,
      ruleSource: 'product_override',
      usdToInrRate: fx,
      originalSupplierCostUsd: landedBreakdown.originalSupplierCostUsd,
      supplierCostInr,
      convertedSupplierCostInr: supplierCostInr,
      shippingCostInr,
      shippingAssumedFree: false,
      otherCostsInr,
      landedCostInr,
      profitMarginInr: profit,
      grossMarginPct: marginPct,
      rawSellingPrice: sell,
      sellingPrice: sell,
      compareAtPrice: compare,
      ...(landedBreakdown.blockReason ? { reason: landedBreakdown.blockReason } : {}),
    };
  }

  // 2. Saved individual product override / manual price lock (NEVER overwritten automatically)
  const productOverride = pid ? input.rules.productOverrides[pid] : undefined;
  const locked = isProductManualPriceLocked(pid, input.rules);
  if (productOverride && productOverride.sellingPrice > 0) {
    const sell = Math.round(productOverride.sellingPrice);
    const compare = buildCompareAt(sell, productOverride.compareAtPrice);
    const profit = landedCostInr !== null ? Math.round((sell - landedCostInr) * 100) / 100 : null;
    const marginPct =
      profit !== null && sell > 0 ? Math.round((profit / sell) * 1000) / 10 : null;
    return {
      valid: true,
      fxRateValid: fxValid,
      manualLocked: locked || productOverride.locked,
      ruleSource: 'product_override',
      usdToInrRate: fx,
      originalSupplierCostUsd: landedBreakdown.originalSupplierCostUsd,
      supplierCostInr,
      convertedSupplierCostInr: supplierCostInr,
      shippingCostInr,
      shippingAssumedFree: false,
      otherCostsInr,
      landedCostInr,
      profitMarginInr: profit,
      grossMarginPct: marginPct,
      rawSellingPrice: sell,
      sellingPrice: sell,
      compareAtPrice: compare,
      ...(landedBreakdown.blockReason ? { reason: landedBreakdown.blockReason } : {}),
    };
  }

  if (
    locked &&
    typeof input.existingSellingPrice === 'number' &&
    Number.isFinite(input.existingSellingPrice) &&
    input.existingSellingPrice > 0
  ) {
    const sell = Math.round(input.existingSellingPrice);
    const compare = buildCompareAt(sell, input.existingCompareAtPrice);
    const profit = landedCostInr !== null ? Math.round((sell - landedCostInr) * 100) / 100 : null;
    const marginPct =
      profit !== null && sell > 0 ? Math.round((profit / sell) * 1000) / 10 : null;
    return {
      valid: true,
      fxRateValid: fxValid,
      manualLocked: true,
      ruleSource: 'manual_locked',
      usdToInrRate: fx,
      originalSupplierCostUsd: landedBreakdown.originalSupplierCostUsd,
      supplierCostInr,
      convertedSupplierCostInr: supplierCostInr,
      shippingCostInr,
      shippingAssumedFree: false,
      otherCostsInr,
      landedCostInr,
      profitMarginInr: profit,
      grossMarginPct: marginPct,
      rawSellingPrice: sell,
      sellingPrice: sell,
      compareAtPrice: compare,
      ...(landedBreakdown.blockReason ? { reason: landedBreakdown.blockReason } : {}),
    };
  }

  // 3. Automated Pricing Formula blocks cleanly when FX rate or supplier cost is invalid/missing
  if (
    landedBreakdown.autoPricingBlocked ||
    supplierCostInr === null ||
    landedCostInr === null ||
    (!fxValid && hasUsdInput) ||
    !fxValid
  ) {
    return {
      valid: false,
      fxRateValid: fxValid,
      manualLocked: false,
      ruleSource: isCategoryOverride ? 'category_rule' : 'default_rule',
      usdToInrRate: fx,
      originalSupplierCostUsd: landedBreakdown.originalSupplierCostUsd,
      supplierCostInr: hasDirectInr ? supplierCostInr : null,
      convertedSupplierCostInr: hasDirectInr ? supplierCostInr : null,
      shippingCostInr,
      shippingAssumedFree: false,
      otherCostsInr,
      landedCostInr: null,
      profitMarginInr: null,
      grossMarginPct: null,
      rawSellingPrice: 0,
      sellingPrice:
        typeof input.existingSellingPrice === 'number' && input.existingSellingPrice > 0
          ? Math.round(input.existingSellingPrice)
          : 0,
      compareAtPrice:
        typeof input.existingCompareAtPrice === 'number' && input.existingCompareAtPrice > 0
          ? Math.round(input.existingCompareAtPrice)
          : 0,
      reason:
        landedBreakdown.blockReason ||
        'Valid supplier cost and USD→INR exchange rate required.',
    };
  }

  // Compute primary profit target based on markup mode
  let desiredPriceBeforeMin = landedCostInr;
  if (rule.mode === 'fixed') {
    desiredPriceBeforeMin = landedCostInr + Math.max(0, Number(rule.fixedMarkupInr) || 0);
  } else if (rule.mode === 'percentage') {
    const pct = Math.max(0, Math.min(1000, Number(rule.percentageMarkup) || 0));
    desiredPriceBeforeMin = landedCostInr * (1 + pct / 100);
  } else {
    // margin_floor mode solves: price - landedCostInr >= marginPct * price -> price = landedCost / (1 - marginPct/100)
    const minPct = Math.max(0, Math.min(80, Number(rule.minProfitMarginPct) || 0));
    desiredPriceBeforeMin =
      minPct > 0 ? landedCostInr / (1 - minPct / 100) : landedCostInr + rule.minProfitMarginInr;
  }

  // Enforce Minimum Profit Margin Floor (both absolute INR and % margin floor)
  const minByInr = landedCostInr + Math.max(0, Number(rule.minProfitMarginInr) || 0);
  const clampedMinPct = Math.max(0, Math.min(80, Number(rule.minProfitMarginPct) || 0));
  const minByPct = clampedMinPct > 0 ? landedCostInr / (1 - clampedMinPct / 100) : landedCostInr;

  const rawSellingPrice = Math.max(desiredPriceBeforeMin, minByInr, minByPct);
  const sellingPrice = Math.max(1, applyPriceRounding(rawSellingPrice, rule.roundingRule));
  const compareAtPrice = Math.max(sellingPrice, buildCompareAt(sellingPrice));

  const profitMarginInr = Math.round((sellingPrice - landedCostInr) * 100) / 100;
  const grossMarginPct =
    sellingPrice > 0 ? Math.round((profitMarginInr / sellingPrice) * 1000) / 10 : null;

  return {
    valid: sellingPrice > landedCostInr,
    fxRateValid: fxValid,
    manualLocked: false,
    ruleSource: isCategoryOverride ? 'category_rule' : 'default_rule',
    usdToInrRate: fx,
    originalSupplierCostUsd: landedBreakdown.originalSupplierCostUsd,
    supplierCostInr,
    convertedSupplierCostInr: supplierCostInr,
    shippingCostInr,
    shippingAssumedFree: false,
    otherCostsInr,
    landedCostInr,
    profitMarginInr,
    grossMarginPct,
    rawSellingPrice: Math.round(rawSellingPrice * 100) / 100,
    sellingPrice,
    compareAtPrice,
  };
}

export interface VariantPricingBreakdown {
  fxRateValid: boolean;
  originalSupplierCostUsd: number | null;
  convertedSupplierCostInr: number | null;
  shippingCostInr: number;
  otherCostsInr: number;
  totalLandedCostInr: number | null;
  effectiveSellingPriceInr: number;
  suggestedSellingPriceInr: number;
  estimatedGrossProfitInr: number | null;
  grossMarginPct: number | null;
  blockReason?: string;
}

/**
 * Computes consistent INR conversion, landed cost, suggested rule price, and
 * gross profit for an individual supplier variant without overwriting existing selling prices.
 */
export function calculateVariantPricingBreakdown(input: {
  supplierCost: number;
  currency?: string | null;
  categoryId?: string | null;
  productSellingPriceInr?: number | null;
  variantSellingPriceInr?: number | null;
  verifiedShippingCostInr?: number | null;
  verifiedShippingCostUsd?: number | null;
  rules: AdminPricingRulesState;
}): VariantPricingBreakdown {
  const isInr = (input.currency ?? 'USD').trim().toUpperCase() === 'INR';
  const effectiveSelling =
    typeof input.variantSellingPriceInr === 'number' &&
    Number.isFinite(input.variantSellingPriceInr) &&
    input.variantSellingPriceInr > 0
      ? Math.round(input.variantSellingPriceInr)
      : typeof input.productSellingPriceInr === 'number' &&
          Number.isFinite(input.productSellingPriceInr) &&
          input.productSellingPriceInr > 0
        ? Math.round(input.productSellingPriceInr)
        : 0;

  const suggested = calculateRuleBasedPrice({
    supplierCostUsd: !isInr ? input.supplierCost : null,
    supplierCostInrDirect: isInr ? input.supplierCost : null,
    verifiedShippingCostInr: input.verifiedShippingCostInr,
    verifiedShippingCostUsd: input.verifiedShippingCostUsd,
    categoryId: input.categoryId,
    rules: input.rules,
  });

  const profitInr =
    effectiveSelling > 0 && suggested.landedCostInr !== null
      ? Math.round((effectiveSelling - suggested.landedCostInr) * 100) / 100
      : suggested.valid
        ? suggested.profitMarginInr
        : null;
  const marginPct =
    effectiveSelling > 0 && profitInr !== null
      ? Math.round((profitInr / effectiveSelling) * 1000) / 10
      : suggested.valid
        ? suggested.grossMarginPct
        : null;

  return {
    fxRateValid: suggested.fxRateValid,
    originalSupplierCostUsd: suggested.originalSupplierCostUsd,
    convertedSupplierCostInr: suggested.supplierCostInr,
    shippingCostInr: suggested.shippingCostInr,
    otherCostsInr: suggested.otherCostsInr,
    totalLandedCostInr: suggested.landedCostInr,
    effectiveSellingPriceInr: effectiveSelling,
    suggestedSellingPriceInr: suggested.valid ? suggested.sellingPrice : 0,
    estimatedGrossProfitInr: profitInr,
    grossMarginPct: marginPct,
    ...(suggested.reason ? { blockReason: suggested.reason } : {}),
  };
}

export function lockProductManualPrice(
  rules: AdminPricingRulesState,
  productId: string,
  sellingPrice?: number,
  compareAtPrice?: number,
  nowIso: string = new Date().toISOString()
): AdminPricingRulesState {
  const pid = productId.trim();
  if (!pid) return rules;
  const nextLocked = Array.from(new Set([...rules.lockedProductIds, pid]));
  const nextOverrides = { ...rules.productOverrides };
  if (typeof sellingPrice === 'number' && Number.isFinite(sellingPrice) && sellingPrice > 0) {
    const cleanSell = Math.round(sellingPrice);
    const cleanCompare =
      typeof compareAtPrice === 'number' && Number.isFinite(compareAtPrice)
        ? Math.max(cleanSell, Math.round(compareAtPrice))
        : cleanSell;
    nextOverrides[pid] = {
      sellingPrice: cleanSell,
      compareAtPrice: cleanCompare,
      locked: true,
      updatedAtIso: nowIso,
    };
  } else if (nextOverrides[pid]) {
    nextOverrides[pid] = { ...nextOverrides[pid], locked: true, updatedAtIso: nowIso };
  }
  return {
    ...rules,
    lockedProductIds: nextLocked,
    productOverrides: nextOverrides,
  };
}

export function unlockProductManualPrice(
  rules: AdminPricingRulesState,
  productId: string
): AdminPricingRulesState {
  const pid = productId.trim();
  if (!pid) return rules;
  const nextOverrides = { ...rules.productOverrides };
  delete nextOverrides[pid];
  return {
    ...rules,
    lockedProductIds: rules.lockedProductIds.filter((id) => id !== pid),
    productOverrides: nextOverrides,
  };
}

/**
 * In-memory reactive cache hydrated from centralized Firestore `/settings/pricing_rules`.
 * Browser localStorage is NO LONGER used as the source of truth for pricing settings.
 */
let centralizedPricingRulesCache: AdminPricingRulesState = createDefaultAdminPricingRules('');
const memorySubscribers = new Set<(rules: AdminPricingRulesState) => void>();

export function normalizeAdminPricingRulesDoc(
  raw: Record<string, unknown> | null | undefined
): AdminPricingRulesState {
  const fallback = createDefaultAdminPricingRules('');
  if (!raw || typeof raw !== 'object') return fallback;

  const rawRule =
    raw.defaultRule && typeof raw.defaultRule === 'object'
      ? (raw.defaultRule as Partial<MarkupRuleConfig>)
      : {};
  const validModes: readonly PricingRuleMode[] = ['percentage', 'fixed', 'margin_floor'];
  const validRoundings: readonly PricingRoundingRule[] = [
    'none',
    'nearest_1',
    'nearest_9',
    'nearest_99',
  ];

  const safeMode = validModes.includes(rawRule.mode as PricingRuleMode)
    ? (rawRule.mode as PricingRuleMode)
    : fallback.defaultRule.mode;
  const safeRounding = validRoundings.includes(rawRule.roundingRule as PricingRoundingRule)
    ? (rawRule.roundingRule as PricingRoundingRule)
    : fallback.defaultRule.roundingRule;

  return {
    version: 1,
    usdToInrRate: isValidExchangeRate(raw.usdToInrRate) ? Number(raw.usdToInrRate) : 0,
    exchangeRateUpdatedAtIso:
      typeof raw.exchangeRateUpdatedAtIso === 'string'
        ? raw.exchangeRateUpdatedAtIso.slice(0, 64)
        : '',
    assumeFreeShipping: false,
    defaultRule: {
      mode: safeMode,
      fixedMarkupInr: Math.max(0, Math.min(1_000_000, Number(rawRule.fixedMarkupInr ?? fallback.defaultRule.fixedMarkupInr) || 0)),
      percentageMarkup: Math.max(0, Math.min(1000, Number(rawRule.percentageMarkup ?? fallback.defaultRule.percentageMarkup) || 0)),
      minProfitMarginInr: Math.max(0, Math.min(1_000_000, Number(rawRule.minProfitMarginInr ?? fallback.defaultRule.minProfitMarginInr) || 0)),
      minProfitMarginPct: Math.max(0, Math.min(80, Number(rawRule.minProfitMarginPct ?? fallback.defaultRule.minProfitMarginPct) || 0)),
      shippingCostInr: Math.max(0, Math.min(100_000, Number(rawRule.shippingCostInr ?? fallback.defaultRule.shippingCostInr) || 0)),
      otherCostsInr: Math.max(0, Math.min(100_000, Number(rawRule.otherCostsInr ?? fallback.defaultRule.otherCostsInr) || 0)),
      compareAtBufferPct: Math.max(0, Math.min(300, Number(rawRule.compareAtBufferPct ?? fallback.defaultRule.compareAtBufferPct) || 0)),
      roundingRule: safeRounding,
    },
    categoryRules:
      raw.categoryRules && typeof raw.categoryRules === 'object' && !Array.isArray(raw.categoryRules)
        ? (raw.categoryRules as Record<string, Partial<MarkupRuleConfig>>)
        : {},
    productOverrides:
      raw.productOverrides &&
      typeof raw.productOverrides === 'object' &&
      !Array.isArray(raw.productOverrides)
        ? (raw.productOverrides as Record<string, ProductPriceOverrideEntry>)
        : {},
    lockedProductIds: Array.isArray(raw.lockedProductIds)
      ? Array.from(
          new Set(raw.lockedProductIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0))
        ).slice(0, 500)
      : [],
  };
}

export function validatePricingRulesForSave(
  rules: AdminPricingRulesState
): { ok: boolean; error?: string } {
  const fx = Number(rules.usdToInrRate);
  if (!Number.isFinite(fx) || fx < 0 || fx > 10_000) {
    return { ok: false, error: 'USD→INR exchange rate must be between 0 and 10,000.' };
  }
  const d = rules.defaultRule;
  if (!['percentage', 'fixed', 'margin_floor'].includes(d.mode)) {
    return { ok: false, error: 'Invalid markup rule mode.' };
  }
  if (!['none', 'nearest_1', 'nearest_9', 'nearest_99'].includes(d.roundingRule)) {
    return { ok: false, error: 'Invalid price rounding rule.' };
  }
  if (d.minProfitMarginPct < 0 || d.minProfitMarginPct > 80) {
    return { ok: false, error: 'Minimum profit margin (%) must be between 0 and 80.' };
  }
  if (d.shippingCostInr < 0 || d.otherCostsInr < 0 || d.fixedMarkupInr < 0 || d.minProfitMarginInr < 0) {
    return { ok: false, error: 'Cost and markup values cannot be negative.' };
  }
  if (Object.keys(rules.categoryRules ?? {}).length > 50) {
    return { ok: false, error: 'At most 50 category-specific pricing rules are supported.' };
  }
  if (Object.keys(rules.productOverrides ?? {}).length > 500) {
    return { ok: false, error: 'At most 500 manual product price overrides are supported.' };
  }
  if ((rules.lockedProductIds ?? []).length > 500) {
    return { ok: false, error: 'At most 500 locked product IDs are supported.' };
  }
  return { ok: true };
}

export function serializeAdminPricingRulesForFirestore(
  rules: AdminPricingRulesState
): Omit<AdminPricingRulesState, 'version'> & { version: 1 } {
  const normalized = normalizeAdminPricingRulesDoc(rules as unknown as Record<string, unknown>);
  const cleanCategoryRules: Record<string, Partial<MarkupRuleConfig>> = {};
  for (const [catId, override] of Object.entries(normalized.categoryRules)) {
    if (!override || typeof override !== 'object') continue;
    const cleanOverride: Partial<MarkupRuleConfig> = {};
    for (const [k, v] of Object.entries(override)) {
      if (v !== undefined && v !== null) {
        (cleanOverride as Record<string, unknown>)[k] = v;
      }
    }
    if (Object.keys(cleanOverride).length > 0) {
      cleanCategoryRules[catId] = cleanOverride;
    }
  }
  const cleanOverrides: Record<string, ProductPriceOverrideEntry> = {};
  for (const [pid, entry] of Object.entries(normalized.productOverrides)) {
    if (!entry || typeof entry !== 'object') continue;
    const sell = Math.max(0, Math.round(Number(entry.sellingPrice) || 0));
    const compare = Math.max(sell, Math.round(Number(entry.compareAtPrice) || sell));
    if (sell > 0) {
      cleanOverrides[pid] = {
        sellingPrice: sell,
        compareAtPrice: compare,
        locked: Boolean(entry.locked),
        updatedAtIso:
          typeof entry.updatedAtIso === 'string' && entry.updatedAtIso
            ? entry.updatedAtIso.slice(0, 64)
            : new Date().toISOString(),
      };
    }
  }
  return {
    version: 1,
    usdToInrRate: normalized.usdToInrRate,
    exchangeRateUpdatedAtIso: normalized.exchangeRateUpdatedAtIso,
    assumeFreeShipping: false,
    defaultRule: normalized.defaultRule,
    categoryRules: cleanCategoryRules,
    productOverrides: cleanOverrides,
    lockedProductIds: normalized.lockedProductIds,
  };
}

function notifyPricingRulesSubscribers(): void {
  const snapshot = centralizedPricingRulesCache;
  for (const cb of memorySubscribers) {
    cb(snapshot);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SKART_PRICING_RULES_UPDATED_EVENT));
  }
}

export function getCachedAdminPricingRules(): AdminPricingRulesState {
  return centralizedPricingRulesCache;
}

export function setCachedAdminPricingRules(rules: AdminPricingRulesState): void {
  centralizedPricingRulesCache = normalizeAdminPricingRulesDoc(
    rules as unknown as Record<string, unknown>
  );
  notifyPricingRulesSubscribers();
}

export function clearCachedAdminPricingRules(): void {
  centralizedPricingRulesCache = createDefaultAdminPricingRules('');
  notifyPricingRulesSubscribers();
}

/**
 * Returns the centralized admin pricing rules hydrated from Firestore `/settings/pricing_rules`.
 * When `storage` is explicitly passed (unit tests only), reads from that storage adapter.
 */
export function loadAdminPricingRules(
  storage?: Pick<Storage, 'getItem'>
): AdminPricingRulesState {
  if (!storage) {
    return centralizedPricingRulesCache;
  }
  const fallback = createDefaultAdminPricingRules('');
  try {
    const raw = storage.getItem(ADMIN_PRICING_RULES_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed?.version !== 1 || !parsed.defaultRule) return fallback;
    return normalizeAdminPricingRulesDoc(parsed);
  } catch {
    return fallback;
  }
}

/**
 * Updates the centralized in-memory pricing rules cache (hydrated/persisted via Firestore adminService).
 * When `storage` is explicitly passed (unit tests only), writes to that storage adapter.
 */
export function saveAdminPricingRules(
  rules: AdminPricingRulesState,
  storage?: Pick<Storage, 'setItem'>
): void {
  const normalized = normalizeAdminPricingRulesDoc(
    rules as unknown as Record<string, unknown>
  );
  if (storage) {
    try {
      storage.setItem(ADMIN_PRICING_RULES_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore injected storage errors
    }
    return;
  }
  centralizedPricingRulesCache = normalized;
  notifyPricingRulesSubscribers();
}

/**
 * Resets pricing rules back to safe unconfigured defaults (`usdToInrRate: 0`).
 * Does NOT invent or hardcode a permanent FX rate.
 */
export function resetAdminPricingRules(
  storage?: Pick<Storage, 'removeItem'>
): AdminPricingRulesState {
  const fresh = createDefaultAdminPricingRules('');
  if (storage) {
    try {
      storage.removeItem(ADMIN_PRICING_RULES_STORAGE_KEY);
    } catch {
      // Ignore injected storage errors
    }
    return fresh;
  }
  centralizedPricingRulesCache = fresh;
  notifyPricingRulesSubscribers();
  return fresh;
}

export function subscribeAdminPricingRules(
  onUpdate: (rules: AdminPricingRulesState) => void
): () => void {
  memorySubscribers.add(onUpdate);
  const handleCustom = () => onUpdate(centralizedPricingRulesCache);
  if (typeof window !== 'undefined') {
    window.addEventListener(SKART_PRICING_RULES_UPDATED_EVENT, handleCustom);
  }
  return () => {
    memorySubscribers.delete(onUpdate);
    if (typeof window !== 'undefined') {
      window.removeEventListener(SKART_PRICING_RULES_UPDATED_EVENT, handleCustom);
    }
  };
}
