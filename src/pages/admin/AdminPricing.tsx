import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  Check,
  Lock,
  RotateCcw,
  Save,
  Sliders,
  Unlock,
} from 'lucide-react';
import {
  savePricingRulesToFirestore,
  updateProductSellingPrice,
  updateSupplierProductCost,
} from '../../services/adminService';
import {
  computeLandedPricingBreakdown,
  formatExchangeRateTimestamp,
  formatInrWithDecimals,
  formatUsd,
  isValidExchangeRate,
  parseExchangeRateInput,
} from '../../services/currencyConversionService';
import { SKART_BULK_CATEGORIES } from '../../services/suppliers/cjBulkImport';
import type {
  AdminProductRecord,
  AdminSupplierProductRecord,
} from '../../types/admin';
import { formatInr } from '../../utils/commerce';
import {
  calculateRuleBasedPrice,
  createDefaultAdminPricingRules,
  isProductManualPriceLocked,
  lockProductManualPrice,
  resolveEffectiveCategoryRule,
  subscribeAdminPricingRules,
  unlockProductManualPrice,
  type AdminPricingRulesState,
  type MarkupRuleConfig,
  type PricingRoundingRule,
  type PricingRuleMode,
} from '../../utils/pricingRules';

interface AdminPricingProps {
  products: AdminProductRecord[];
  supplierProducts: AdminSupplierProductRecord[];
  pricingRules: AdminPricingRulesState;
  pricingRulesExists: boolean;
  onChanged: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export function AdminPricing({
  products,
  supplierProducts,
  pricingRules,
  pricingRulesExists,
  onChanged,
  onNotify,
}: AdminPricingProps) {
  const spByProduct = useMemo(
    () => new Map(supplierProducts.map((sp) => [sp.productId, sp])),
    [supplierProducts]
  );

  const [rules, setRules] = useState<AdminPricingRulesState>(pricingRules);
  const [fxInput, setFxInput] = useState<string>(() =>
    isValidExchangeRate(pricingRules.usdToInrRate) ? String(pricingRules.usdToInrRate) : ''
  );
  const [selectedCatRuleId, setSelectedCatRuleId] = useState<string>('electronics');
  const [rulesDirty, setRulesDirty] = useState(false);
  const [savingRules, setSavingRules] = useState(false);
  const [rulesError, setRulesError] = useState('');
  const [rulesSavedNotice, setRulesSavedNotice] = useState('');
  const [applyingBulkRules, setApplyingBulkRules] = useState(false);
  const [onlyUnpriced, setOnlyUnpriced] = useState(true);

  const [drafts, setDrafts] = useState<
    Record<string, { sell: string; compare: string; cost: string }>
  >({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);

  useEffect(() => {
    setRules(pricingRules);
    setFxInput(isValidExchangeRate(pricingRules.usdToInrRate) ? String(pricingRules.usdToInrRate) : '');
    setRulesDirty(false);
  }, [pricingRules]);

  useEffect(() => {
    return subscribeAdminPricingRules((updated) => {
      if (!rulesDirty) {
        setRules(updated);
        setFxInput(isValidExchangeRate(updated.usdToInrRate) ? String(updated.usdToInrRate) : '');
      }
    });
  }, [rulesDirty]);

  const fxRateValid = isValidExchangeRate(rules.usdToInrRate);
  const activeCategoryOverride = rules.categoryRules[selectedCatRuleId] ?? {};

  const stageRulesDraft = (next: AdminPricingRulesState) => {
    setRules(next);
    setRulesDirty(true);
    setRulesError('');
  };

  const persistRulesToFirestore = async (
    next: AdminPricingRulesState,
    notice: string
  ): Promise<boolean> => {
    setSavingRules(true);
    setRulesError('');
    try {
      const saved = await savePricingRulesToFirestore(next);
      setRules(saved);
      setFxInput(isValidExchangeRate(saved.usdToInrRate) ? String(saved.usdToInrRate) : '');
      setRulesDirty(false);
      setRulesSavedNotice(notice);
      setTimeout(() => setRulesSavedNotice((c) => (c === notice ? '' : c)), 3500);
      onNotify(notice, 'success');
      return true;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to save pricing rules to Firestore. Check admin permissions.';
      setRulesError(msg);
      onNotify(msg, 'error');
      return false;
    } finally {
      setSavingRules(false);
    }
  };

  const handleDefaultRuleChange = <K extends keyof MarkupRuleConfig>(
    key: K,
    value: MarkupRuleConfig[K]
  ) => {
    const next: AdminPricingRulesState = {
      ...rules,
      defaultRule: {
        ...rules.defaultRule,
        [key]: value,
      },
    };
    stageRulesDraft(next);
  };

  const handleCategoryOverrideChange = <K extends keyof MarkupRuleConfig>(
    key: K,
    rawValue: string
  ) => {
    const current = { ...(rules.categoryRules[selectedCatRuleId] ?? {}) };
    if (rawValue.trim() === '') {
      delete current[key];
    } else {
      const num = Number(rawValue);
      if (Number.isFinite(num) && num >= 0) {
        (current as Record<string, unknown>)[key] = num;
      }
    }
    const nextCategoryRules = { ...rules.categoryRules };
    if (Object.keys(current).length === 0) {
      delete nextCategoryRules[selectedCatRuleId];
    } else {
      nextCategoryRules[selectedCatRuleId] = current;
    }
    stageRulesDraft({
      ...rules,
      categoryRules: nextCategoryRules,
    });
  };

  const getDraft = (p: AdminProductRecord, sp?: AdminSupplierProductRecord) =>
    drafts[p.productId] ?? {
      sell: String(p.sellingPrice),
      compare: String(p.compareAtPrice),
      cost: sp ? String(sp.supplierCost) : '',
    };

  const updateField = (
    productId: string,
    p: AdminProductRecord,
    sp: AdminSupplierProductRecord | undefined,
    field: 'sell' | 'compare' | 'cost',
    value: string
  ) => {
    const current = getDraft(p, sp);
    setDrafts((prev) => ({
      ...prev,
      [productId]: { ...current, [field]: value },
    }));
  };

  const handleToggleLock = async (p: AdminProductRecord) => {
    const currentlyLocked = isProductManualPriceLocked(p.productId, rules);
    const next = currentlyLocked
      ? unlockProductManualPrice(rules, p.productId)
      : lockProductManualPrice(rules, p.productId, p.sellingPrice, p.compareAtPrice);
    await persistRulesToFirestore(
      next,
      currentlyLocked
        ? `Unlocked "${p.name}" for automatic pricing rules.`
        : `Locked manual selling price for "${p.name}" in Firestore.`
    );
  };

  const handleSaveRow = async (p: AdminProductRecord, sp?: AdminSupplierProductRecord) => {
    const draft = getDraft(p, sp);
    const sell = Number(draft.sell);
    const compare = Number(draft.compare || draft.sell);
    if (!Number.isFinite(sell) || sell <= 0) {
      onNotify('Selling price must be greater than ₹0.', 'error');
      return;
    }

    setSavingId(p.productId);
    try {
      const cleanCompare = Math.max(sell, compare);
      await updateProductSellingPrice(p.productId, sell, cleanCompare);
      if (sp && draft.cost.trim() !== '') {
        const costNum = Number(draft.cost);
        if (Number.isFinite(costNum) && costNum >= 0) {
          await updateSupplierProductCost(sp.supplierProductId, costNum);
        }
      }
      // Manual row saves automatically protect against future supplier cost overwrites
      const nextRules = lockProductManualPrice(rules, p.productId, sell, cleanCompare);
      const lockSaved = await persistRulesToFirestore(
        nextRules,
        `Pricing saved & manually locked in Firestore for ${p.name}`
      );
      if (!lockSaved) {
        return;
      }

      await onChanged();
      setSavedId(p.productId);
      setTimeout(() => setSavedId((curr) => (curr === p.productId ? null : curr)), 2000);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save pricing.', 'error');
    } finally {
      setSavingId(null);
    }
  };

  const rowComputations = useMemo(() => {
    return products.map((p) => {
      const sp = spByProduct.get(p.productId);
      const isUsd = sp?.wholesaleCurrency === 'USD';
      const costNum = sp && sp.supplierCost > 0 ? sp.supplierCost : null;
      const calc = calculateRuleBasedPrice({
        supplierCostUsd: isUsd ? costNum : null,
        supplierCostInrDirect: !isUsd ? costNum : null,
        categoryId: p.categoryId,
        productId: p.productId,
        existingSellingPrice: p.sellingPrice,
        existingCompareAtPrice: p.compareAtPrice,
        rules,
      });
      const locked = isProductManualPriceLocked(p.productId, rules);
      return { product: p, sp, calc, locked };
    });
  }, [products, spByProduct, rules]);

  const unlockedApplyCandidates = useMemo(
    () =>
      fxRateValid
        ? rowComputations.filter(
            (item) =>
              !item.locked &&
              item.calc.valid &&
              item.calc.sellingPrice > 0 &&
              (!onlyUnpriced || item.product.sellingPrice <= 0)
          )
        : [],
    [rowComputations, fxRateValid, onlyUnpriced]
  );

  const lockedCount = useMemo(
    () => rowComputations.filter((item) => item.locked).length,
    [rowComputations]
  );

  const existingPricedSkippedCount = useMemo(
    () =>
      onlyUnpriced
        ? rowComputations.filter((item) => !item.locked && item.product.sellingPrice > 0).length
        : 0,
    [rowComputations, onlyUnpriced]
  );

  const handleApplyRulesToUnlocked = async () => {
    if (applyingBulkRules) return;
    if (!fxRateValid) {
      onNotify(
        'Cannot apply automatic pricing rules until a valid positive USD→INR exchange rate is configured.',
        'error'
      );
      return;
    }
    if (unlockedApplyCandidates.length === 0) {
      onNotify(
        onlyUnpriced
          ? 'No unpriced (₹0) unlocked products with valid supplier costs were eligible. Existing prices were preserved.'
          : 'No unlocked products with valid supplier costs were eligible for rule pricing.',
        'info'
      );
      return;
    }

    setApplyingBulkRules(true);
    let updatedCount = 0;
    try {
      for (const item of unlockedApplyCandidates) {
        await updateProductSellingPrice(
          item.product.productId,
          item.calc.sellingPrice,
          item.calc.compareAtPrice
        );
        updatedCount += 1;
      }
      await onChanged();
      onNotify(
        onlyUnpriced
          ? `Applied pricing rules to ${updatedCount} unpriced product(s). Preserved ${lockedCount} locked and ${existingPricedSkippedCount} existing price(s).`
          : `Applied pricing rules to ${updatedCount} product(s). Preserved ${lockedCount} manually locked price(s).`,
        'success'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to apply bulk pricing rules.',
        'error'
      );
    } finally {
      setApplyingBulkRules(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold text-[#111827]">
          Pricing &amp; Margin Management
        </h1>
        <p className="mt-1 text-sm text-gray-600">
          Configure automatic landed-cost pricing rules, category overrides, and manual price locks while protecting private supplier purchase costs.
        </p>
      </div>

      {/* Phase 6: Admin Pricing Rules Section */}
      <section
        aria-label="Admin Pricing Rules"
        className="rounded-2xl border border-purple-200 bg-white p-5 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 font-heading text-base font-bold text-[#111827]">
              <Calculator className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
              <span>Admin Pricing Rules</span>
            </h2>
            <p className="mt-1 text-xs text-gray-600">
              Formula:{' '}
              <span className="font-semibold text-[#111827]">
                Selling Price = Supplier Cost (INR) + Shipping Cost + Other Costs + Profit Margin
              </span>{' '}
              — shipping is never assumed free unless explicitly verified.
            </p>
            <p className="mt-1 text-[11px] text-[#4C1D95]">
              Centralized Firestore Settings (Admin-only ·{' '}
              {pricingRulesExists ? 'Synced from /settings/pricing_rules' : 'Not yet saved in Firestore'}
              {rulesDirty ? ' · Unsaved changes' : ''})
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-[#F9FAFB] px-2.5 py-1.5 text-[11px] font-medium text-gray-700">
              <input
                type="checkbox"
                checked={onlyUnpriced}
                onChange={(e) => setOnlyUnpriced(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#7C3AED]"
              />
              <span>Preserve existing prices (&gt; ₹0)</span>
            </label>
            <button
              type="button"
              data-testid="save-pricing-rules-btn"
              disabled={savingRules}
              onClick={() =>
                void persistRulesToFirestore(rules, 'Saved centralized pricing rules to Firestore.')
              }
              className="inline-flex items-center gap-1 rounded-lg bg-[#111827] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{savingRules ? 'Saving Rules…' : rulesDirty ? 'Save Rules*' : 'Save Rules'}</span>
            </button>
            <button
              type="button"
              disabled={savingRules}
              onClick={() => {
                const next = createDefaultAdminPricingRules('');
                setFxInput('');
                void persistRulesToFirestore(
                  next,
                  'Reset pricing rules to unconfigured defaults (FX rate cleared).'
                );
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset Rules</span>
            </button>
            <button
              type="button"
              disabled={!fxRateValid || applyingBulkRules || unlockedApplyCandidates.length === 0}
              onClick={() => void handleApplyRulesToUnlocked()}
              className="inline-flex items-center gap-1 rounded-lg bg-[#7C3AED] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-50"
            >
              <Sliders className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {!fxRateValid
                  ? 'Configure FX Rate First'
                  : applyingBulkRules
                    ? 'Applying…'
                    : onlyUnpriced
                      ? `Apply to ${unlockedApplyCandidates.length} Unpriced`
                      : `Apply Rules to ${unlockedApplyCandidates.length} Unlocked`}
              </span>
            </button>
          </div>
        </div>

        {rulesError && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
          >
            {rulesError}
          </div>
        )}

        {!fxRateValid && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
            <div>
              <p className="font-bold">USD to INR exchange rate is missing or invalid.</p>
              <p className="mt-0.5">
                Automatic pricing calculations and bulk rule updates are blocked to prevent treating USD costs as INR. Existing manual prices remain untouched.
              </p>
            </div>
          </div>
        )}

        {/* FX Rate & Global Default Rule */}
        <div className="grid grid-cols-2 gap-3 rounded-xl border border-gray-200 bg-[#F9FAFB] p-4 sm:grid-cols-4 lg:grid-cols-5">
          <div>
            <label
              htmlFor="pricing-fx-rate"
              className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600"
            >
              USD → INR Exchange Rate
            </label>
            <div className="mt-1 flex items-center gap-1.5">
              <input
                id="pricing-fx-rate"
                type="number"
                min="0"
                step="0.25"
                value={fxInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  setFxInput(raw);
                  const parsed = parseExchangeRateInput(raw);
                  if (parsed !== null) {
                    stageRulesDraft({
                      ...rules,
                      usdToInrRate: parsed,
                      exchangeRateUpdatedAtIso: new Date().toISOString(),
                    });
                  } else {
                    stageRulesDraft({
                      ...rules,
                      usdToInrRate: 0,
                      exchangeRateUpdatedAtIso: rules.exchangeRateUpdatedAtIso,
                    });
                  }
                }}
                className={`tabular-nums w-full rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
                  fxRateValid
                    ? 'border-gray-300 bg-white text-[#111827]'
                    : 'border-red-400 bg-red-50 text-red-900'
                }`}
              />
            </div>
            <p className={`mt-1 text-[10px] ${fxRateValid ? 'text-gray-500' : 'font-semibold text-red-700'}`}>
              {fxRateValid
                ? `Saved ₹${rules.usdToInrRate}/USD · ${formatExchangeRateTimestamp(rules.exchangeRateUpdatedAtIso)}`
                : 'Enter a positive rate (> 0) to enable USD→INR pricing'}
            </p>
          </div>

          <div>
            <label
              htmlFor="pricing-rule-mode"
              className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600"
            >
              Markup Rule Mode
            </label>
            <select
              id="pricing-rule-mode"
              value={rules.defaultRule.mode}
              onChange={(e) =>
                handleDefaultRuleChange('mode', e.target.value as PricingRuleMode)
              }
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-[#111827]"
            >
              <option value="percentage">Percentage Markup (%)</option>
              <option value="fixed">Fixed Markup (₹)</option>
              <option value="margin_floor">Minimum Margin Floor</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="pricing-pct-markup"
              className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600"
            >
              Percentage Markup (%)
            </label>
            <input
              id="pricing-pct-markup"
              type="number"
              min="0"
              max="1000"
              value={rules.defaultRule.percentageMarkup}
              onChange={(e) =>
                handleDefaultRuleChange('percentageMarkup', Math.max(0, Number(e.target.value) || 0))
              }
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>

          <div>
            <label
              htmlFor="pricing-fixed-markup"
              className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600"
            >
              Fixed Markup (₹)
            </label>
            <input
              id="pricing-fixed-markup"
              type="number"
              min="0"
              value={rules.defaultRule.fixedMarkupInr}
              onChange={(e) =>
                handleDefaultRuleChange('fixedMarkupInr', Math.max(0, Number(e.target.value) || 0))
              }
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>

          <div>
            <label
              htmlFor="pricing-rounding-rule"
              className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600"
            >
              Price Rounding
            </label>
            <select
              id="pricing-rounding-rule"
              value={rules.defaultRule.roundingRule}
              onChange={(e) =>
                handleDefaultRuleChange('roundingRule', e.target.value as PricingRoundingRule)
              }
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-[#111827]"
            >
              <option value="nearest_9">Clean ₹*9</option>
              <option value="nearest_99">Psychological ₹*99</option>
              <option value="nearest_1">Nearest ₹1</option>
              <option value="none">No Rounding</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="pricing-shipping-cost"
              className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600"
            >
              Est. Shipping Cost (₹)
            </label>
            <input
              id="pricing-shipping-cost"
              type="number"
              min="0"
              value={rules.defaultRule.shippingCostInr}
              onChange={(e) =>
                handleDefaultRuleChange('shippingCostInr', Math.max(0, Number(e.target.value) || 0))
              }
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>

          <div>
            <label
              htmlFor="pricing-other-costs"
              className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600"
            >
              Other Costs (₹)
            </label>
            <input
              id="pricing-other-costs"
              type="number"
              min="0"
              value={rules.defaultRule.otherCostsInr}
              onChange={(e) =>
                handleDefaultRuleChange('otherCostsInr', Math.max(0, Number(e.target.value) || 0))
              }
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>

          <div>
            <label
              htmlFor="pricing-min-profit-inr"
              className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600"
            >
              Min Profit Margin (₹)
            </label>
            <input
              id="pricing-min-profit-inr"
              type="number"
              min="0"
              value={rules.defaultRule.minProfitMarginInr}
              onChange={(e) =>
                handleDefaultRuleChange('minProfitMarginInr', Math.max(0, Number(e.target.value) || 0))
              }
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>

          <div>
            <label
              htmlFor="pricing-min-margin-pct"
              className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600"
            >
              Min Profit Margin (%)
            </label>
            <input
              id="pricing-min-margin-pct"
              type="number"
              min="0"
              max="80"
              value={rules.defaultRule.minProfitMarginPct}
              onChange={(e) =>
                handleDefaultRuleChange(
                  'minProfitMarginPct',
                  Math.max(0, Math.min(80, Number(e.target.value) || 0))
                )
              }
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>

          <div>
            <label
              htmlFor="pricing-mrp-buffer"
              className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600"
            >
              Compare-At MRP Buffer (%)
            </label>
            <input
              id="pricing-mrp-buffer"
              type="number"
              min="0"
              max="300"
              value={rules.defaultRule.compareAtBufferPct}
              onChange={(e) =>
                handleDefaultRuleChange(
                  'compareAtBufferPct',
                  Math.max(0, Math.min(300, Number(e.target.value) || 0))
                )
              }
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>

        {/* Category-wise Pricing Rules Override */}
        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-[#111827]">
                Category-Wise Pricing Rule Override (Optional)
              </p>
              <p className="text-[11px] text-gray-500">
                Leave fields blank to inherit the global rule above for that SKART category.
              </p>
            </div>
            {Object.keys(rules.categoryRules).length > 0 && (
              <span className="text-[11px] font-semibold text-[#7C3AED]">
                {Object.keys(rules.categoryRules).length} category override(s) active
              </span>
            )}
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div>
              <label
                htmlFor="cat-rule-select"
                className="block text-[11px] font-semibold text-gray-600"
              >
                Category
              </label>
              <select
                id="cat-rule-select"
                value={selectedCatRuleId}
                onChange={(e) => setSelectedCatRuleId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs"
              >
                {SKART_BULK_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                    {rules.categoryRules[c.id] ? ' (Custom)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="cat-rule-pct"
                className="block text-[11px] font-semibold text-gray-600"
              >
                Markup Override (%)
              </label>
              <input
                id="cat-rule-pct"
                type="number"
                min="0"
                placeholder={`Default (${rules.defaultRule.percentageMarkup}%)`}
                value={activeCategoryOverride.percentageMarkup ?? ''}
                onChange={(e) => handleCategoryOverrideChange('percentageMarkup', e.target.value)}
                className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label
                htmlFor="cat-rule-fixed"
                className="block text-[11px] font-semibold text-gray-600"
              >
                Fixed Override (₹)
              </label>
              <input
                id="cat-rule-fixed"
                type="number"
                min="0"
                placeholder={`Default (₹${rules.defaultRule.fixedMarkupInr})`}
                value={activeCategoryOverride.fixedMarkupInr ?? ''}
                onChange={(e) => handleCategoryOverrideChange('fixedMarkupInr', e.target.value)}
                className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label
                htmlFor="cat-rule-ship"
                className="block text-[11px] font-semibold text-gray-600"
              >
                Shipping Override (₹)
              </label>
              <input
                id="cat-rule-ship"
                type="number"
                min="0"
                placeholder={`Default (₹${rules.defaultRule.shippingCostInr})`}
                value={activeCategoryOverride.shippingCostInr ?? ''}
                onChange={(e) => handleCategoryOverrideChange('shippingCostInr', e.target.value)}
                className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label
                htmlFor="cat-rule-min"
                className="block text-[11px] font-semibold text-gray-600"
              >
                Min Profit Override (₹)
              </label>
              <input
                id="cat-rule-min"
                type="number"
                min="0"
                placeholder={`Default (₹${rules.defaultRule.minProfitMarginInr})`}
                value={activeCategoryOverride.minProfitMarginInr ?? ''}
                onChange={(e) => handleCategoryOverrideChange('minProfitMarginInr', e.target.value)}
                className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>
        </div>

        {rulesSavedNotice && (
          <p className="text-xs font-medium text-emerald-700">{rulesSavedNotice}</p>
        )}
      </section>

      <div className="flex items-start justify-between gap-2.5 rounded-xl bg-[#F5F3FF] px-4 py-3 text-xs text-[#4C1D95]">
        <div className="flex items-start gap-2.5">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#7C3AED]" aria-hidden="true" />
          <span>
            Supplier purchase costs live strictly in the admin-only{' '}
            <span className="font-semibold">supplierProducts</span> collection. Saving a row manually locks its price so supplier syncs or rule runs never overwrite it ({lockedCount} locked).
          </span>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
        {products.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-gray-600">
            No products available in Firestore yet. Add products in Product Management or import from a supplier first.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1160px] text-left text-sm">
              <thead className="border-b border-gray-200 bg-[#F9FAFB] text-xs font-semibold uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Supplier Cost (USD / INR)</th>
                  <th className="px-4 py-3">Landed Cost Breakdown (INR)</th>
                  <th className="px-4 py-3">Rule Estimate (INR)</th>
                  <th className="px-4 py-3">SKART Price (₹)</th>
                  <th className="px-4 py-3">Compare-At (₹)</th>
                  <th className="px-4 py-3">Est. Gross Profit (INR)</th>
                  <th className="px-4 py-3 text-right">Lock &amp; Save</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rowComputations.map(({ product: p, sp, calc, locked }) => {
                  const draft = getDraft(p, sp);
                  const sellNum = Number(draft.sell) || 0;
                  const isUsd = sp?.wholesaleCurrency === 'USD';
                  const costInputNum =
                    sp && draft.cost.trim() !== '' ? Number(draft.cost) : null;
                  const effectiveRule = resolveEffectiveCategoryRule(rules, p.categoryId).rule;
                  const liveBreakdown = computeLandedPricingBreakdown({
                    supplierCost: costInputNum,
                    supplierCurrency: sp?.wholesaleCurrency || 'USD',
                    usdToInrRate: fxRateValid ? rules.usdToInrRate : null,
                    fallbackShippingCostInr: effectiveRule.shippingCostInr,
                    otherCostsInr: effectiveRule.otherCostsInr,
                    sellingPriceInr: sellNum,
                  });

                  const isLossMaking =
                    liveBreakdown.estimatedGrossProfitInr !== null &&
                    liveBreakdown.estimatedGrossProfitInr < 0;

                  return (
                    <tr key={p.productId} className="hover:bg-[#F9FAFB]">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-[#111827]">{p.name}</p>
                        <p className="text-xs text-gray-500">
                          {p.categoryId} · {sp ? `SKU: ${sp.supplierSKU}` : 'No supplier cost mapped'}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        {sp ? (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1">
                              <span className="text-xs text-gray-500">{isUsd ? '$' : '₹'}</span>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={draft.cost}
                                onChange={(e) => updateField(p.productId, p, sp, 'cost', e.target.value)}
                                className="tabular-nums w-24 rounded-lg border border-gray-300 px-2 py-1 text-xs focus:border-[#7C3AED] focus:outline-none"
                                aria-label={`Supplier cost for ${p.name}`}
                              />
                              <span className="text-[10px] font-semibold text-gray-500">
                                {sp.wholesaleCurrency}
                              </span>
                            </div>
                            <p className="tabular-nums text-[11px] font-medium text-[#111827]">
                              {isUsd ? (
                                liveBreakdown.convertedSupplierCostInr !== null ? (
                                  <>
                                    {formatUsd(costInputNum)} →{' '}
                                    <span className="font-semibold text-[#7C3AED]">
                                      {formatInrWithDecimals(liveBreakdown.convertedSupplierCostInr)}
                                    </span>
                                  </>
                                ) : (
                                  <span className="text-red-600">
                                    {fxRateValid ? 'Invalid USD cost' : 'FX rate required'}
                                  </span>
                                )
                              ) : (
                                formatInrWithDecimals(liveBreakdown.convertedSupplierCostInr)
                              )}
                            </p>
                          </div>
                        ) : (
                          <span className="text-xs text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {sp ? (
                          liveBreakdown.totalLandedCostInr !== null ? (
                            <div className="space-y-0.5 tabular-nums">
                              <p className="font-semibold text-[#111827]">
                                Landed: {formatInrWithDecimals(liveBreakdown.totalLandedCostInr)}
                              </p>
                              <p className="text-[11px] text-gray-500">
                                Base {formatInrWithDecimals(liveBreakdown.convertedSupplierCostInr)} + Ship{' '}
                                {formatInrWithDecimals(liveBreakdown.shippingCostInr)} + Other{' '}
                                {formatInrWithDecimals(liveBreakdown.otherCostsInr)}
                              </p>
                            </div>
                          ) : (
                            <span className="text-red-600 font-medium">
                              {liveBreakdown.blockReason || 'FX rate required'}
                            </span>
                          )
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {!fxRateValid && isUsd ? (
                          <span className="text-red-600 font-medium">Blocked (FX missing)</span>
                        ) : calc.valid ? (
                          <div>
                            <p className="tabular-nums font-semibold text-[#111827]">
                              {formatInr(calc.sellingPrice)}
                            </p>
                            <p className="text-[11px] text-gray-500">
                              {calc.manualLocked ? 'Manual lock active' : calc.ruleSource.replace('_', ' ')}
                            </p>
                          </div>
                        ) : (
                          <span className="text-gray-400">Map cost</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="number"
                          min="1"
                          value={draft.sell}
                          onChange={(e) => updateField(p.productId, p, sp, 'sell', e.target.value)}
                          className="tabular-nums w-24 rounded-lg border border-gray-300 px-2 py-1 text-xs font-semibold focus:border-[#7C3AED] focus:outline-none"
                          aria-label={`Selling price for ${p.name}`}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="number"
                          min="1"
                          value={draft.compare}
                          onChange={(e) => updateField(p.productId, p, sp, 'compare', e.target.value)}
                          className="tabular-nums w-24 rounded-lg border border-gray-300 px-2 py-1 text-xs focus:border-[#7C3AED] focus:outline-none"
                          aria-label={`Compare-at price for ${p.name}`}
                        />
                      </td>
                      <td className="tabular-nums px-4 py-3 text-xs font-semibold">
                        {liveBreakdown.estimatedGrossProfitInr === null ? (
                          <span className={fxRateValid ? 'text-gray-400' : 'text-red-600'}>
                            {fxRateValid ? 'Map cost' : 'FX rate required'}
                          </span>
                        ) : (
                          <div>
                            <span
                              className={`inline-flex items-center gap-1 ${
                                isLossMaking ? 'text-red-600' : 'text-emerald-700'
                              }`}
                            >
                              {isLossMaking && <AlertTriangle className="h-3.5 w-3.5" />}
                              {formatInrWithDecimals(liveBreakdown.estimatedGrossProfitInr)}
                            </span>
                            <p className="text-[11px] font-normal text-gray-500">
                              {liveBreakdown.grossMarginPct ?? 0}% gross margin
                            </p>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={savingRules}
                            onClick={() => void handleToggleLock(p)}
                            aria-label={`Toggle manual price lock for ${p.name}`}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                              locked
                                ? 'border-amber-300 bg-amber-50 text-amber-900'
                                : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                            }`}
                          >
                            {locked ? (
                              <>
                                <Lock className="h-3 w-3" aria-hidden="true" />
                                <span>Locked</span>
                              </>
                            ) : (
                              <>
                                <Unlock className="h-3 w-3" aria-hidden="true" />
                                <span>Auto</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={savingId === p.productId}
                            onClick={() => void handleSaveRow(p, sp)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#111827] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-60"
                          >
                            {savedId === p.productId ? (
                              <>
                                <Check className="h-3.5 w-3.5" aria-hidden="true" /> Saved
                              </>
                            ) : (
                              <>
                                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                                {savingId === p.productId ? 'Saving…' : 'Save'}
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

