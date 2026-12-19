/**
 * Centralized Currency Conversion & Landed Cost Service for SKART Admin.
 *
 * SAFETY INVARIANTS:
 * - Single source of truth for USD -> INR conversion across Pricing Rules,
 *   Product Management, Variant Pricing, Supplier Costs, CJ Import, and Bulk Import.
 * - NEVER hardcodes a hidden FX fallback rate (like ₹90) when FX is missing or invalid.
 * - NEVER treats USD or unknown foreign currencies as 1:1 INR.
 * - Safe to use in both browser Vite/React modules and Node unit tests (`node:test`).
 */

export type SupportedCurrency = 'USD' | 'INR' | 'UNKNOWN';

export interface CurrencyConversionResult {
  ok: boolean;
  sourceAmount: number | null;
  sourceCurrency: SupportedCurrency;
  inrAmount: number | null;
  usdToInrRate: number | null;
  error?: string;
}

export interface LandedPricingBreakdownInput {
  supplierCost: number | null | undefined;
  supplierCurrency?: string | null;
  usdToInrRate: number | null | undefined;
  /** Verified shipping charge already in INR (takes priority when finite & >= 0). */
  shippingCostInr?: number | null;
  /** Verified shipping charge in USD (converted using usdToInrRate when shippingCostInr is absent). */
  shippingCostUsd?: number | null;
  /** Rule-based shipping estimate in INR used when no verified shipping quote exists. */
  fallbackShippingCostInr?: number | null;
  /** Packaging, payment gateway fee, customs/handling in INR. */
  otherCostsInr?: number | null;
  /** Current or proposed SKART selling price in INR. */
  sellingPriceInr?: number | null;
}

export interface LandedPricingBreakdown {
  fxRateValid: boolean;
  autoPricingBlocked: boolean;
  blockReason?: string;
  usdToInrRate: number | null;
  supplierCurrency: SupportedCurrency;
  originalSupplierCostUsd: number | null;
  convertedSupplierCostInr: number | null;
  shippingCostInr: number | null;
  shippingSource: 'verified_inr' | 'verified_usd_converted' | 'rule_estimate' | 'fx_blocked';
  otherCostsInr: number;
  totalLandedCostInr: number | null;
  sellingPriceInr: number;
  estimatedGrossProfitInr: number | null;
  grossMarginPct: number | null;
}

function roundToDecimals(value: number, decimals: number): number {
  const factor = Math.pow(10, Math.max(0, Math.min(6, Math.floor(decimals))));
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/**
 * Parses an exchange rate string or number from admin input/storage.
 * Returns null if empty, non-numeric, <= 0, or unrealistically huge.
 */
export function parseExchangeRateInput(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return isValidExchangeRate(parsed) ? roundToDecimals(parsed, 4) : null;
  }
  return isValidExchangeRate(raw) ? roundToDecimals(raw, 4) : null;
}

export function isValidExchangeRate(rate: unknown): rate is number {
  return (
    typeof rate === 'number' &&
    Number.isFinite(rate) &&
    rate > 0 &&
    rate <= 10000
  );
}

export function normalizeCurrencyCode(currency?: string | null): SupportedCurrency {
  const code = (currency ?? '').trim().toUpperCase();
  if (code === 'USD' || code === '$') return 'USD';
  if (code === 'INR' || code === '₹') return 'INR';
  return 'UNKNOWN';
}

/**
 * Converts a USD amount to INR using the explicitly configured exchange rate.
 * Fails closed (`ok: false`, `inrAmount: null`) when rate or amount is missing/invalid.
 */
export function convertUsdToInr(
  amountUsd: number | null | undefined,
  usdToInrRate: number | null | undefined,
  decimals = 2
): CurrencyConversionResult {
  if (!isValidExchangeRate(usdToInrRate)) {
    return {
      ok: false,
      sourceAmount:
        typeof amountUsd === 'number' && Number.isFinite(amountUsd) ? amountUsd : null,
      sourceCurrency: 'USD',
      inrAmount: null,
      usdToInrRate: null,
      error:
        'USD to INR exchange rate is missing or invalid. Configure a positive rate in Admin Pricing Rules.',
    };
  }

  if (typeof amountUsd !== 'number' || !Number.isFinite(amountUsd) || amountUsd < 0) {
    return {
      ok: false,
      sourceAmount: null,
      sourceCurrency: 'USD',
      inrAmount: null,
      usdToInrRate,
      error: 'Supplier cost (USD) is missing or invalid.',
    };
  }

  return {
    ok: true,
    sourceAmount: roundToDecimals(amountUsd, 4),
    sourceCurrency: 'USD',
    inrAmount: roundToDecimals(amountUsd * usdToInrRate, decimals),
    usdToInrRate,
  };
}

/**
 * Converts a supplier/shipping amount in a given currency to INR.
 * NEVER treats USD or UNKNOWN currency as 1:1 INR.
 */
export function convertAmountToInr(
  amount: number | null | undefined,
  currency: string | null | undefined,
  usdToInrRate: number | null | undefined,
  decimals = 2
): CurrencyConversionResult {
  const normalized = normalizeCurrencyCode(currency);
  if (normalized === 'INR') {
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) {
      return {
        ok: false,
        sourceAmount: null,
        sourceCurrency: 'INR',
        inrAmount: null,
        usdToInrRate: isValidExchangeRate(usdToInrRate) ? usdToInrRate : null,
        error: 'INR amount is missing or invalid.',
      };
    }
    return {
      ok: true,
      sourceAmount: roundToDecimals(amount, decimals),
      sourceCurrency: 'INR',
      inrAmount: roundToDecimals(amount, decimals),
      usdToInrRate: isValidExchangeRate(usdToInrRate) ? usdToInrRate : null,
    };
  }

  if (normalized === 'USD') {
    return convertUsdToInr(amount, usdToInrRate, decimals);
  }

  return {
    ok: false,
    sourceAmount: typeof amount === 'number' && Number.isFinite(amount) ? amount : null,
    sourceCurrency: 'UNKNOWN',
    inrAmount: null,
    usdToInrRate: isValidExchangeRate(usdToInrRate) ? usdToInrRate : null,
    error: `Unsupported or unspecified currency "${currency ?? ''}". Configure currency and USD→INR rate before calculating INR pricing.`,
  };
}

/**
 * Computes all 7 admin pricing visibility metrics from supplier cost, FX rate,
 * shipping, other costs, and SKART selling price.
 *
 * Blocks landed/profit calculation cleanly whenever a required USD→INR conversion
 * lacks a valid configured exchange rate.
 */
export function computeLandedPricingBreakdown(
  input: LandedPricingBreakdownInput
): LandedPricingBreakdown {
  const fxValid = isValidExchangeRate(input.usdToInrRate);
  const effectiveFx = fxValid ? (input.usdToInrRate as number) : null;
  const currency = normalizeCurrencyCode(input.supplierCurrency || 'USD');

  const rawCost =
    typeof input.supplierCost === 'number' &&
    Number.isFinite(input.supplierCost) &&
    input.supplierCost >= 0
      ? roundToDecimals(input.supplierCost, 4)
      : null;

  const originalSupplierCostUsd = currency === 'USD' ? rawCost : null;
  const otherCostsInr =
    typeof input.otherCostsInr === 'number' &&
    Number.isFinite(input.otherCostsInr) &&
    input.otherCostsInr >= 0
      ? roundToDecimals(input.otherCostsInr, 2)
      : 0;
  const sellingPriceInr =
    typeof input.sellingPriceInr === 'number' &&
    Number.isFinite(input.sellingPriceInr) &&
    input.sellingPriceInr > 0
      ? Math.round(input.sellingPriceInr)
      : 0;

  let convertedSupplierCostInr: number | null = null;
  let blockReason: string | undefined;

  if (currency === 'USD') {
    if (rawCost === null || rawCost <= 0) {
      blockReason = 'Supplier USD cost is missing or zero.';
    } else {
      const conv = convertUsdToInr(rawCost, effectiveFx, 2);
      if (conv.ok && conv.inrAmount !== null) {
        convertedSupplierCostInr = conv.inrAmount;
      } else {
        blockReason = conv.error;
      }
    }
  } else if (currency === 'INR') {
    if (rawCost === null || rawCost <= 0) {
      blockReason = 'Supplier INR cost is missing or zero.';
    } else {
      convertedSupplierCostInr = roundToDecimals(rawCost, 2);
    }
  } else {
    blockReason = 'Supplier currency must be explicitly USD or INR.';
  }

  let shippingCostInr: number | null = null;
  let shippingSource: LandedPricingBreakdown['shippingSource'] = 'rule_estimate';

  if (
    typeof input.shippingCostInr === 'number' &&
    Number.isFinite(input.shippingCostInr) &&
    input.shippingCostInr >= 0
  ) {
    shippingCostInr = roundToDecimals(input.shippingCostInr, 2);
    shippingSource = 'verified_inr';
  } else if (
    typeof input.shippingCostUsd === 'number' &&
    Number.isFinite(input.shippingCostUsd) &&
    input.shippingCostUsd >= 0
  ) {
    const shipConv = convertUsdToInr(input.shippingCostUsd, effectiveFx, 2);
    if (shipConv.ok && shipConv.inrAmount !== null) {
      shippingCostInr = shipConv.inrAmount;
      shippingSource = 'verified_usd_converted';
    } else {
      shippingCostInr = null;
      shippingSource = 'fx_blocked';
      if (!blockReason) {
        blockReason = shipConv.error;
      }
    }
  } else {
    shippingCostInr =
      typeof input.fallbackShippingCostInr === 'number' &&
      Number.isFinite(input.fallbackShippingCostInr) &&
      input.fallbackShippingCostInr >= 0
        ? roundToDecimals(input.fallbackShippingCostInr, 2)
        : 0;
    shippingSource = 'rule_estimate';
  }

  const totalLandedCostInr =
    convertedSupplierCostInr !== null && shippingCostInr !== null
      ? roundToDecimals(convertedSupplierCostInr + shippingCostInr + otherCostsInr, 2)
      : null;

  const estimatedGrossProfitInr =
    sellingPriceInr > 0 && totalLandedCostInr !== null
      ? roundToDecimals(sellingPriceInr - totalLandedCostInr, 2)
      : null;

  const grossMarginPct =
    sellingPriceInr > 0 && estimatedGrossProfitInr !== null
      ? Math.round((estimatedGrossProfitInr / sellingPriceInr) * 1000) / 10
      : null;

  const autoPricingBlocked =
    !fxValid ||
    convertedSupplierCostInr === null ||
    shippingCostInr === null ||
    totalLandedCostInr === null;

  if (autoPricingBlocked && !blockReason) {
    blockReason = !fxValid
      ? 'USD to INR exchange rate is missing or invalid. Configure a positive rate in Admin Pricing Rules.'
      : 'Valid supplier cost and shipping estimate required for INR pricing.';
  }

  return {
    fxRateValid: fxValid,
    autoPricingBlocked,
    ...(blockReason ? { blockReason } : {}),
    usdToInrRate: effectiveFx,
    supplierCurrency: currency,
    originalSupplierCostUsd,
    convertedSupplierCostInr,
    shippingCostInr,
    shippingSource,
    otherCostsInr,
    totalLandedCostInr,
    sellingPriceInr,
    estimatedGrossProfitInr,
    grossMarginPct,
  };
}

export function formatUsd(amount: number | null | undefined): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '—';
  return `$${amount.toFixed(2)} USD`;
}

export function formatInrWithDecimals(amount: number | null | undefined): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '—';
  const hasFraction = Math.abs(amount - Math.round(amount)) >= 0.005;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: hasFraction ? 2 : 0,
  }).format(amount);
}

export function formatExchangeRateTimestamp(iso: string | null | undefined): string {
  if (!iso || typeof iso !== 'string') return 'Not configured';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Not configured';
  return new Date(ms).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
