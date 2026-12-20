import { DEFAULT_ADMIN_COD_SETTINGS } from '../../data/shippingAndCod.ts';
import type { CartItem } from '../../types/order.ts';
import type { AdminCodSettings, PincodeRule, ShippingMethod } from '../../types/payment.ts';
import type { Product } from '../../types/product.ts';
import type { SupplierPartner } from '../../types/supplier.ts';
import { classifySupplierVerification, isCjSupplier } from '../suppliers/supplierEligibility.ts';

export interface IndianPinValidationResult {
  valid: boolean;
  pincode: string;
  error?: string;
}

export interface IndianPinRegionInfo {
  pincode: string;
  zoneDigit: string;
  zoneLabel: string;
  state: string;
  isRemoteLane: boolean;
  defaultExtraDays: number;
}

export interface SupplierShippingOverrideConfig {
  supplierId: string;
  supplierLabel?: string;
  enabled: boolean;
  shippingRateInr: number | null;
  freeAboveInr: number | null;
  estimatedDaysMin: number;
  estimatedDaysMax: number;
  serviceableRegions: string[];
  supportsCod?: boolean;
  note?: string;
}

export interface ShippingConfigSettings {
  indiaWideEnabled: boolean;
  requireStrictPincodeAllowlist: boolean;
  /** 'ALL', India Post zone digit '1'-'8', or state names. */
  serviceableIndiaRegions: string[];
  blockedStates: string[];
  blockedPincodes: string[];
  domesticShippingRateInr: number;
  domesticFreeShippingThresholdInr: number | null;
  remoteAreaSurchargeInr: number;
  remoteAreaExtraDays: number;
  domesticEstimatedDaysMin: number;
  domesticEstimatedDaysMax: number;
  cjShippingEnabled: boolean;
  cjRequireVerifiedQuote: boolean;
  /** Explicit admin cross-border fallback rate ONLY when cjRequireVerifiedQuote === false. Never null-coerced to 0. */
  cjFlatShippingRateInr: number | null;
  cjEstimatedDaysMin: number;
  cjEstimatedDaysMax: number;
  supplierShippingOverrides: Record<string, SupplierShippingOverrideConfig>;
  updatedAt: string;
}

export interface CjServerFreightQuote {
  productId: string;
  available: boolean;
  verified: boolean;
  shippingChargeInr: number | null;
  logisticsName: string;
  estimatedDelivery: string;
  estimatedDaysMin: number | null;
  estimatedDaysMax: number | null;
  reason?: string;
}

export interface PincodeServiceabilityDecision {
  valid: boolean;
  serviceable: boolean;
  pincode: string;
  city: string;
  state: string;
  zoneDigit: string;
  zoneLabel: string;
  isRemoteLane: boolean;
  codAllowedAtPincode: boolean;
  codMaxAmountInr: number;
  deliveryDaysOffset: number;
  reason: string;
}

export interface ShipmentLineItemSummary {
  productId: string;
  name: string;
  quantity: number;
  unitPriceInr: number;
  lineTotalInr: number;
}

export interface ShipmentPlan {
  shipmentKey: string;
  supplierId: string;
  supplierLabel: string;
  fulfilmentKind: 'cjdropshipping' | 'domestic_verified' | 'domestic_unverified';
  available: boolean;
  status: 'SHIPPING_AVAILABLE' | 'SHIPPING_UNAVAILABLE' | 'PINCODE_UNSERVICEABLE';
  reason: string;
  prepaidOnly: boolean;
  codAllowed: boolean;
  codReason: string;
  shippingChargeInr: number;
  shippingSource:
    | 'cj_live_quote'
    | 'verified_product_quote'
    | 'admin_international_config'
    | 'supplier_override'
    | 'shipping_method'
    | 'domestic_config'
    | 'unavailable';
  shippingVerified: boolean;
  carrierLabel: string;
  estimatedDaysMin: number;
  estimatedDaysMax: number;
  estimatedDeliveryLabel: string;
  subtotalInr: number;
  items: ShipmentLineItemSummary[];
}

export interface CartShippingEvaluation {
  pincodeValid: boolean;
  serviceability: PincodeServiceabilityDecision;
  allShipmentsAvailable: boolean;
  isMixedSupplierCart: boolean;
  mixedCartNotice: string | null;
  hasCjItems: boolean;
  hasDomesticItems: boolean;
  cjPrepaidNotice: string | null;
  totalShippingInr: number;
  codAllowedForCart: boolean;
  codBlockedReason: string | null;
  shipments: ShipmentPlan[];
  unavailableReasons: string[];
}

export const DEFAULT_SHIPPING_CONFIG_SETTINGS: ShippingConfigSettings = {
  indiaWideEnabled: true,
  requireStrictPincodeAllowlist: false,
  serviceableIndiaRegions: ['ALL'],
  blockedStates: [],
  blockedPincodes: [],
  domesticShippingRateInr: 79,
  domesticFreeShippingThresholdInr: null,
  remoteAreaSurchargeInr: 40,
  remoteAreaExtraDays: 2,
  domesticEstimatedDaysMin: 3,
  domesticEstimatedDaysMax: 6,
  cjShippingEnabled: true,
  cjRequireVerifiedQuote: false,
  cjFlatShippingRateInr: 149,
  cjEstimatedDaysMin: 8,
  cjEstimatedDaysMax: 15,
  supplierShippingOverrides: {},
  updatedAt: '2026-12-20T00:00:00Z',
};

/**
 * Validates standard Indian 6-digit PIN codes.
 * India Post uses first digits 1-8 for geographic regions (9 is reserved for Army/Field Post, 0 is invalid).
 */
export function validateIndiaPinCode(rawPincode: string): IndianPinValidationResult {
  const cleaned = String(rawPincode ?? '').trim();
  if (!cleaned) {
    return { valid: false, pincode: '', error: 'Enter a 6-digit Indian PIN code.' };
  }
  if (!/^\d+$/.test(cleaned)) {
    return { valid: false, pincode: cleaned, error: 'PIN code must contain only 6 digits.' };
  }
  if (cleaned.length !== 6) {
    return { valid: false, pincode: cleaned, error: 'PIN code must be exactly 6 digits.' };
  }
  if (!/^[1-8]\d{5}$/.test(cleaned)) {
    return {
      valid: false,
      pincode: cleaned,
      error: `PIN code "${cleaned}" is not a valid Indian delivery PIN code.`,
    };
  }
  return { valid: true, pincode: cleaned };
}

const ZONE_LABELS: Record<string, string> = {
  '1': 'North India Zone 1',
  '2': 'North India Zone 2',
  '3': 'West India Zone 3',
  '4': 'West & Central India Zone 4',
  '5': 'South India Zone 5',
  '6': 'South India Zone 6',
  '7': 'East & North-East India Zone 7',
  '8': 'East India Zone 8',
};

const TWO_DIGIT_STATE_MAP: Array<{ prefixes: string[]; state: string; remote?: boolean }> = [
  { prefixes: ['11'], state: 'Delhi' },
  { prefixes: ['12', '13'], state: 'Haryana' },
  { prefixes: ['14', '15', '16'], state: 'Punjab' },
  { prefixes: ['17'], state: 'Himachal Pradesh', remote: true },
  { prefixes: ['18', '19'], state: 'Jammu & Kashmir / Ladakh', remote: true },
  { prefixes: ['20', '21', '22', '23', '24', '25', '26', '27', '28'], state: 'Uttar Pradesh / Uttarakhand' },
  { prefixes: ['30', '31', '32', '33', '34'], state: 'Rajasthan' },
  { prefixes: ['36', '37', '38', '39'], state: 'Gujarat' },
  { prefixes: ['40', '41', '42', '43', '44'], state: 'Maharashtra / Goa' },
  { prefixes: ['45', '46', '47', '48'], state: 'Madhya Pradesh' },
  { prefixes: ['49'], state: 'Chhattisgarh' },
  { prefixes: ['50'], state: 'Telangana' },
  { prefixes: ['51', '52', '53'], state: 'Andhra Pradesh' },
  { prefixes: ['56', '57', '58', '59'], state: 'Karnataka' },
  { prefixes: ['60', '61', '62', '63', '64', '65', '66'], state: 'Tamil Nadu / Puducherry' },
  { prefixes: ['67', '68', '69'], state: 'Kerala / Lakshadweep' },
  { prefixes: ['70', '71', '72', '73', '74'], state: 'West Bengal / Sikkim / Andaman' },
  { prefixes: ['75', '76', '77'], state: 'Odisha' },
  { prefixes: ['78'], state: 'Assam', remote: true },
  { prefixes: ['79'], state: 'North-East India', remote: true },
  { prefixes: ['80', '81', '82', '83', '84', '85'], state: 'Bihar / Jharkhand' },
];

export function deriveIndianPinRegionInfo(pincode: string): IndianPinRegionInfo | null {
  const v = validateIndiaPinCode(pincode);
  if (!v.valid) return null;
  const two = v.pincode.slice(0, 2);
  const three = v.pincode.slice(0, 3);
  const zoneDigit = v.pincode[0];
  const matched = TWO_DIGIT_STATE_MAP.find((entry) => entry.prefixes.includes(two));
  const isIslandOrHighMountain = three === '744' || three === '737' || three === '682';
  const isRemoteLane = Boolean(matched?.remote || isIslandOrHighMountain);

  return {
    pincode: v.pincode,
    zoneDigit,
    zoneLabel: ZONE_LABELS[zoneDigit] ?? 'India National Zone',
    state: matched?.state ?? 'India',
    isRemoteLane,
    defaultExtraDays: isRemoteLane ? 2 : 0,
  };
}

function doesRegionListAllow(
  allowedRegions: string[],
  zoneDigit: string,
  state: string
): boolean {
  if (!Array.isArray(allowedRegions) || allowedRegions.length === 0) return true;
  const normalizedAllowed = allowedRegions.map((r) => r.trim().toUpperCase()).filter(Boolean);
  if (normalizedAllowed.length === 0 || normalizedAllowed.includes('ALL') || normalizedAllowed.includes('INDIA')) {
    return true;
  }
  const upperState = state.toUpperCase();
  return normalizedAllowed.some(
    (entry) =>
      entry === zoneDigit ||
      entry === `ZONE_${zoneDigit}` ||
      upperState.includes(entry) ||
      entry.includes(upperState)
  );
}

/**
 * Evaluates whether a delivery PIN code is valid & serviceable across India based on
 * Admin Shipping Config + Firestore Pincode Rules.
 * COD at unknown PIN codes remains STRICTLY false unless explicitly verified in `pincodeRules`.
 */
export function resolvePincodeServiceability(
  rawPincode: string,
  pincodeRules: Record<string, PincodeRule> = {},
  shippingConfig: ShippingConfigSettings = DEFAULT_SHIPPING_CONFIG_SETTINGS
): PincodeServiceabilityDecision {
  const validation = validateIndiaPinCode(rawPincode);
  if (!validation.valid) {
    return {
      valid: false,
      serviceable: false,
      pincode: validation.pincode,
      city: '',
      state: '',
      zoneDigit: '',
      zoneLabel: '',
      isRemoteLane: false,
      codAllowedAtPincode: false,
      codMaxAmountInr: 0,
      deliveryDaysOffset: 0,
      reason: validation.error ?? 'Enter a valid 6-digit Indian PIN code.',
    };
  }

  const pin = validation.pincode;
  const region = deriveIndianPinRegionInfo(pin)!;
  const rule = pincodeRules[pin];

  const city = rule?.city?.trim() || region.state;
  const state = rule?.state?.trim() || region.state;
  const isRemoteLane = region.isRemoteLane || (rule?.deliveryDaysOffset ?? 0) >= 2;
  const deliveryDaysOffset =
    typeof rule?.deliveryDaysOffset === 'number'
      ? Math.max(0, rule.deliveryDaysOffset)
      : isRemoteLane
        ? shippingConfig.remoteAreaExtraDays
        : 0;

  if (shippingConfig.blockedPincodes.includes(pin)) {
    return {
      valid: true,
      serviceable: false,
      pincode: pin,
      city,
      state,
      zoneDigit: region.zoneDigit,
      zoneLabel: region.zoneLabel,
      isRemoteLane,
      codAllowedAtPincode: false,
      codMaxAmountInr: 0,
      deliveryDaysOffset,
      reason: `Delivery is currently blocked for PIN code ${pin}.`,
    };
  }

  if (rule && rule.serviceable === false) {
    return {
      valid: true,
      serviceable: false,
      pincode: pin,
      city,
      state,
      zoneDigit: region.zoneDigit,
      zoneLabel: region.zoneLabel,
      isRemoteLane,
      codAllowedAtPincode: false,
      codMaxAmountInr: 0,
      deliveryDaysOffset,
      reason: rule.note || `Courier partners do not currently service PIN code ${pin}.`,
    };
  }

  const normalizedBlockedStates = shippingConfig.blockedStates.map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (normalizedBlockedStates.some((b) => state.toLowerCase().includes(b))) {
    return {
      valid: true,
      serviceable: false,
      pincode: pin,
      city,
      state,
      zoneDigit: region.zoneDigit,
      zoneLabel: region.zoneLabel,
      isRemoteLane,
      codAllowedAtPincode: false,
      codMaxAmountInr: 0,
      deliveryDaysOffset,
      reason: `Delivery is currently unavailable in ${state}.`,
    };
  }

  if (!shippingConfig.indiaWideEnabled && !rule) {
    return {
      valid: true,
      serviceable: false,
      pincode: pin,
      city,
      state,
      zoneDigit: region.zoneDigit,
      zoneLabel: region.zoneLabel,
      isRemoteLane,
      codAllowedAtPincode: false,
      codMaxAmountInr: 0,
      deliveryDaysOffset,
      reason: `PIN code ${pin} is outside currently active serviceable hubs.`,
    };
  }

  if (shippingConfig.requireStrictPincodeAllowlist && !rule) {
    return {
      valid: true,
      serviceable: false,
      pincode: pin,
      city,
      state,
      zoneDigit: region.zoneDigit,
      zoneLabel: region.zoneLabel,
      isRemoteLane,
      codAllowedAtPincode: false,
      codMaxAmountInr: 0,
      deliveryDaysOffset,
      reason: `PIN code ${pin} (${state}) is not in the admin-approved serviceable PIN directory yet.`,
    };
  }

  if (!rule && !doesRegionListAllow(shippingConfig.serviceableIndiaRegions, region.zoneDigit, state)) {
    return {
      valid: true,
      serviceable: false,
      pincode: pin,
      city,
      state,
      zoneDigit: region.zoneDigit,
      zoneLabel: region.zoneLabel,
      isRemoteLane,
      codAllowedAtPincode: false,
      codMaxAmountInr: 0,
      deliveryDaysOffset,
      reason: `PIN code ${pin} (${state}) is outside configured serviceable Indian regions.`,
    };
  }

  // Strict fail-closed COD verification: ONLY explicitly COD-verified PINs allow COD.
  const codAllowedAtPincode = Boolean(rule && rule.serviceable && rule.supportsCod);
  const codMaxAmountInr = codAllowedAtPincode ? Math.max(0, rule!.codMaxAmountInr) : 0;

  return {
    valid: true,
    serviceable: true,
    pincode: pin,
    city,
    state,
    zoneDigit: region.zoneDigit,
    zoneLabel: region.zoneLabel,
    isRemoteLane,
    codAllowedAtPincode,
    codMaxAmountInr,
    deliveryDaysOffset,
    reason: codAllowedAtPincode
      ? `Serviceable (${state} • ${pin}). Verified for Prepaid & Cash on Delivery.`
      : `Serviceable across India (${state} • ${pin}) via Prepaid payment (UPI / Card / NetBanking).`,
  };
}

function formatDayWindow(minDays: number, maxDays: number): string {
  const safeMin = Math.max(1, Math.round(minDays));
  const safeMax = Math.max(safeMin + 1, Math.round(maxDays));
  return `${safeMin}–${safeMax} business days`;
}

/**
 * Evaluates shipping per supplier across the entire cart:
 *  - Splits mixed-supplier carts into distinct shipments (never lumps CJ + domestic into one delivery date).
 *  - Enforces prepaid-only CJdropshipping shipping with real/configured verified quotes (never fake ₹0).
 *  - Checks domestic supplier coverage & COD eligibility strictly.
 */
export function evaluateCartShipping(params: {
  cartItems: CartItem[];
  products: Product[];
  pincode: string;
  selectedShippingMethod?: ShippingMethod | null;
  shippingConfig?: ShippingConfigSettings;
  pincodeRules?: Record<string, PincodeRule>;
  codSettings?: AdminCodSettings;
  suppliers?: Record<string, SupplierPartner>;
  cjFreightQuotes?: Record<string, CjServerFreightQuote>;
}): CartShippingEvaluation {
  const shippingConfig = params.shippingConfig ?? DEFAULT_SHIPPING_CONFIG_SETTINGS;
  const pincodeRules = params.pincodeRules ?? {};
  const codSettings = params.codSettings ?? DEFAULT_ADMIN_COD_SETTINGS;
  const suppliers = params.suppliers ?? {};
  const cjQuotes = params.cjFreightQuotes ?? {};
  const productMap = new Map(params.products.map((p) => [p.id, p]));

  const serviceability = resolvePincodeServiceability(
    params.pincode,
    pincodeRules,
    shippingConfig
  );

  // Group valid items into supplier shipments
  const groups = new Map<
    string,
    { supplierId: string; isCj: boolean; products: Array<{ item: CartItem; product: Product }> }
  >();

  for (const item of params.cartItems) {
    const product = productMap.get(item.productId);
    if (!product || item.quantity <= 0) continue;
    const isCj = isCjSupplier(product.supplierId);
    const key = isCj ? 'cjdropshipping' : product.supplierId?.trim() || 'domestic_default';
    const existing = groups.get(key) ?? {
      supplierId: isCj ? 'cjdropshipping' : key,
      isCj,
      products: [],
    };
    existing.products.push({ item, product });
    groups.set(key, existing);
  }

  const shipments: ShipmentPlan[] = [];
  const unavailableReasons: string[] = [];
  if (!serviceability.serviceable) {
    unavailableReasons.push(serviceability.reason);
  }

  for (const [groupKey, group] of groups.entries()) {
    const lineItems: ShipmentLineItemSummary[] = group.products.map(({ item, product }) => ({
      productId: product.id,
      name: product.name,
      quantity: item.quantity,
      unitPriceInr: product.price,
      lineTotalInr: Math.round(product.price * item.quantity * 100) / 100,
    }));
    const subtotalInr = Math.round(
      lineItems.reduce((sum, li) => sum + li.lineTotalInr, 0) * 100
    ) / 100;
    const firstProduct = group.products[0].product;
    const supplierRecord = suppliers[group.supplierId];
    const override = shippingConfig.supplierShippingOverrides[group.supplierId];

    if (group.isCj) {
      // CJdropshipping Cross-Border Fulfilment
      if (!serviceability.serviceable) {
        shipments.push({
          shipmentKey: groupKey,
          supplierId: group.supplierId,
          supplierLabel: 'CJdropshipping International Fulfilment',
          fulfilmentKind: 'cjdropshipping',
          available: false,
          status: 'PINCODE_UNSERVICEABLE',
          reason: serviceability.reason,
          prepaidOnly: true,
          codAllowed: false,
          codReason: 'CJdropshipping cross-border orders require prepaid payment (no COD).',
          shippingChargeInr: 0,
          shippingSource: 'unavailable',
          shippingVerified: false,
          carrierLabel: 'Cross-Border Tracked Line',
          estimatedDaysMin: shippingConfig.cjEstimatedDaysMin,
          estimatedDaysMax: shippingConfig.cjEstimatedDaysMax,
          estimatedDeliveryLabel: 'Unavailable for entered PIN code',
          subtotalInr,
          items: lineItems,
        });
        continue;
      }

      if (!shippingConfig.cjShippingEnabled || override?.enabled === false) {
        const msg = override?.note || 'International CJdropshipping delivery is currently paused by store admin.';
        unavailableReasons.push(msg);
        shipments.push({
          shipmentKey: groupKey,
          supplierId: group.supplierId,
          supplierLabel: 'CJdropshipping International Fulfilment',
          fulfilmentKind: 'cjdropshipping',
          available: false,
          status: 'SHIPPING_UNAVAILABLE',
          reason: msg,
          prepaidOnly: true,
          codAllowed: false,
          codReason: 'CJdropshipping cross-border orders require prepaid payment (no COD).',
          shippingChargeInr: 0,
          shippingSource: 'unavailable',
          shippingVerified: false,
          carrierLabel: 'Cross-Border Tracked Line',
          estimatedDaysMin: shippingConfig.cjEstimatedDaysMin,
          estimatedDaysMax: shippingConfig.cjEstimatedDaysMax,
          estimatedDeliveryLabel: 'Shipping unavailable',
          subtotalInr,
          items: lineItems,
        });
        continue;
      }

      // Evaluate shipping cost: prefer live CJ quote > verified product shipping > explicit admin rate
      let totalCjFreightInr = 0;
      let allHaveLiveQuote = true;
      let liveCarrier = '';
      let liveMinDays: number | null = null;
      let liveMaxDays: number | null = null;
      let liveUnavailableReason = '';

      for (const { product } of group.products) {
        const q = cjQuotes[product.id];
        if (!q) {
          allHaveLiveQuote = false;
          break;
        }
        if (!q.available || q.shippingChargeInr === null) {
          allHaveLiveQuote = false;
          liveUnavailableReason =
            q.reason || `CJdropshipping freight calculation is unavailable for "${product.name}".`;
          break;
        }
        totalCjFreightInr += Math.max(0, Math.round(q.shippingChargeInr));
        if (!liveCarrier && q.logisticsName) liveCarrier = q.logisticsName;
        if (typeof q.estimatedDaysMin === 'number') {
          liveMinDays = liveMinDays === null ? q.estimatedDaysMin : Math.max(liveMinDays, q.estimatedDaysMin);
        }
        if (typeof q.estimatedDaysMax === 'number') {
          liveMaxDays = liveMaxDays === null ? q.estimatedDaysMax : Math.max(liveMaxDays, q.estimatedDaysMax);
        }
      }

      if (liveUnavailableReason) {
        unavailableReasons.push(liveUnavailableReason);
        shipments.push({
          shipmentKey: groupKey,
          supplierId: group.supplierId,
          supplierLabel: 'CJdropshipping International Fulfilment',
          fulfilmentKind: 'cjdropshipping',
          available: false,
          status: 'SHIPPING_UNAVAILABLE',
          reason: liveUnavailableReason,
          prepaidOnly: true,
          codAllowed: false,
          codReason: 'CJdropshipping cross-border orders require prepaid payment (no COD).',
          shippingChargeInr: 0,
          shippingSource: 'unavailable',
          shippingVerified: false,
          carrierLabel: liveCarrier || 'Cross-Border Tracked Line',
          estimatedDaysMin: shippingConfig.cjEstimatedDaysMin,
          estimatedDaysMax: shippingConfig.cjEstimatedDaysMax,
          estimatedDeliveryLabel: 'Shipping unavailable',
          subtotalInr,
          items: lineItems,
        });
        continue;
      }

      if (allHaveLiveQuote) {
        const minDays = (liveMinDays ?? shippingConfig.cjEstimatedDaysMin) + (serviceability.isRemoteLane ? 2 : 0);
        const maxDays = Math.max(minDays + 1, (liveMaxDays ?? shippingConfig.cjEstimatedDaysMax) + (serviceability.isRemoteLane ? 2 : 0));
        const finalCharge = totalCjFreightInr + (serviceability.isRemoteLane ? shippingConfig.remoteAreaSurchargeInr : 0);
        shipments.push({
          shipmentKey: groupKey,
          supplierId: group.supplierId,
          supplierLabel: 'CJdropshipping International Fulfilment',
          fulfilmentKind: 'cjdropshipping',
          available: true,
          status: 'SHIPPING_AVAILABLE',
          reason: `Verified CJ cross-border freight quote for PIN ${serviceability.pincode}. Prepaid only.`,
          prepaidOnly: true,
          codAllowed: false,
          codReason: 'CJdropshipping cross-border orders require prepaid payment (no COD).',
          shippingChargeInr: finalCharge,
          shippingSource: 'cj_live_quote',
          shippingVerified: true,
          carrierLabel: liveCarrier || 'CJ Tracked Cross-Border Logistics',
          estimatedDaysMin: minDays,
          estimatedDaysMax: maxDays,
          estimatedDeliveryLabel: formatDayWindow(minDays, maxDays),
          subtotalInr,
          items: lineItems,
        });
        continue;
      }

      // Check verified product-level quote (only when shippingChargeKnown === true)
      const allProductKnown = group.products.every(
        ({ product }) => product.fulfilmentSummary.shippingChargeKnown === true
      );
      if (allProductKnown) {
        const maxKnownCharge = Math.max(
          ...group.products.map(({ product }) => product.fulfilmentSummary.shippingChargeInr)
        );
        const minDays = Math.max(shippingConfig.cjEstimatedDaysMin, firstProduct.fulfilmentSummary.estimatedDaysMin) + (serviceability.isRemoteLane ? 2 : 0);
        const maxDays = Math.max(minDays + 2, firstProduct.fulfilmentSummary.estimatedDaysMax + (serviceability.isRemoteLane ? 2 : 0));
        const finalCharge = Math.round(maxKnownCharge) + (serviceability.isRemoteLane ? shippingConfig.remoteAreaSurchargeInr : 0);
        shipments.push({
          shipmentKey: groupKey,
          supplierId: group.supplierId,
          supplierLabel: 'CJdropshipping International Fulfilment',
          fulfilmentKind: 'cjdropshipping',
          available: true,
          status: 'SHIPPING_AVAILABLE',
          reason: `Verified cross-border freight rate for PIN ${serviceability.pincode}. Prepaid only.`,
          prepaidOnly: true,
          codAllowed: false,
          codReason: 'CJdropshipping cross-border orders require prepaid payment (no COD).',
          shippingChargeInr: finalCharge,
          shippingSource: 'verified_product_quote',
          shippingVerified: true,
          carrierLabel: 'Cross-Border Tracked Line',
          estimatedDaysMin: minDays,
          estimatedDaysMax: maxDays,
          estimatedDeliveryLabel: formatDayWindow(minDays, maxDays),
          subtotalInr,
          items: lineItems,
        });
        continue;
      }

      // Admin configured international fallback rate (only if cjRequireVerifiedQuote is false and rate >= 0)
      const configuredRate =
        override && typeof override.shippingRateInr === 'number'
          ? override.shippingRateInr
          : shippingConfig.cjFlatShippingRateInr;

      if (
        !shippingConfig.cjRequireVerifiedQuote &&
        typeof configuredRate === 'number' &&
        Number.isFinite(configuredRate) &&
        configuredRate >= 0
      ) {
        const minDays = (override?.estimatedDaysMin ?? shippingConfig.cjEstimatedDaysMin) + (serviceability.isRemoteLane ? 2 : 0);
        const maxDays = Math.max(minDays + 2, (override?.estimatedDaysMax ?? shippingConfig.cjEstimatedDaysMax) + (serviceability.isRemoteLane ? 2 : 0));
        const finalCharge = Math.round(configuredRate) + (serviceability.isRemoteLane ? shippingConfig.remoteAreaSurchargeInr : 0);
        shipments.push({
          shipmentKey: groupKey,
          supplierId: group.supplierId,
          supplierLabel: 'CJdropshipping International Fulfilment',
          fulfilmentKind: 'cjdropshipping',
          available: true,
          status: 'SHIPPING_AVAILABLE',
          reason: `Admin-configured cross-border shipping rate to ${serviceability.state} (${serviceability.pincode}). Prepaid only.`,
          prepaidOnly: true,
          codAllowed: false,
          codReason: 'CJdropshipping cross-border orders require prepaid payment (no COD).',
          shippingChargeInr: finalCharge,
          shippingSource: 'admin_international_config',
          shippingVerified: false,
          carrierLabel: 'CJ Cross-Border Tracked Line (Configured Rate)',
          estimatedDaysMin: minDays,
          estimatedDaysMax: maxDays,
          estimatedDeliveryLabel: formatDayWindow(minDays, maxDays),
          subtotalInr,
          items: lineItems,
        });
        continue;
      }

      const failMsg =
        'Verified cross-border shipping quote is required for CJdropshipping items in this cart, and no live/configured freight quote is available.';
      unavailableReasons.push(failMsg);
      shipments.push({
        shipmentKey: groupKey,
        supplierId: group.supplierId,
        supplierLabel: 'CJdropshipping International Fulfilment',
        fulfilmentKind: 'cjdropshipping',
        available: false,
        status: 'SHIPPING_UNAVAILABLE',
        reason: failMsg,
        prepaidOnly: true,
        codAllowed: false,
        codReason: 'CJdropshipping cross-border orders require prepaid payment (no COD).',
        shippingChargeInr: 0,
        shippingSource: 'unavailable',
        shippingVerified: false,
        carrierLabel: 'Cross-Border Tracked Line',
        estimatedDaysMin: shippingConfig.cjEstimatedDaysMin,
        estimatedDaysMax: shippingConfig.cjEstimatedDaysMax,
        estimatedDeliveryLabel: 'Shipping quote unavailable',
        subtotalInr,
        items: lineItems,
      });
      continue;
    }

    // Domestic supplier shipment
    const verification = classifySupplierVerification({
      supplierId: group.supplierId,
      adapterKey: supplierRecord?.adapterKey,
      isDemoSupplier:
        supplierRecord?.isDemoSupplier ??
        group.products.some(({ product }) => product.isDemoData === true),
      verificationStatus: supplierRecord?.verificationStatus,
      integrationStatus: supplierRecord ? (supplierRecord.active ? 'connected' : 'disabled_not_configured') : undefined,
      supportsCod: supplierRecord?.supportsCod ?? firstProduct.fulfilmentSummary.supportsCod,
    });

    const isVerifiedDomestic = verification.isVerified && !verification.isDemo;
    const supplierLabel =
      override?.supplierLabel ||
      supplierRecord?.name ||
      firstProduct.fulfilmentSummary.partnerLabel ||
      'Domestic Fulfilment Partner';

    if (!serviceability.serviceable) {
      shipments.push({
        shipmentKey: groupKey,
        supplierId: group.supplierId,
        supplierLabel,
        fulfilmentKind: isVerifiedDomestic ? 'domestic_verified' : 'domestic_unverified',
        available: false,
        status: 'PINCODE_UNSERVICEABLE',
        reason: serviceability.reason,
        prepaidOnly: !isVerifiedDomestic,
        codAllowed: false,
        codReason: serviceability.reason,
        shippingChargeInr: 0,
        shippingSource: 'unavailable',
        shippingVerified: false,
        carrierLabel: 'Domestic Partner Network',
        estimatedDaysMin: shippingConfig.domesticEstimatedDaysMin,
        estimatedDaysMax: shippingConfig.domesticEstimatedDaysMax,
        estimatedDeliveryLabel: 'Unavailable for entered PIN code',
        subtotalInr,
        items: lineItems,
      });
      continue;
    }

    if (
      override &&
      (!override.enabled ||
        !doesRegionListAllow(
          override.serviceableRegions,
          serviceability.zoneDigit,
          serviceability.state
        ))
    ) {
      const msg =
        override.note ||
        `${supplierLabel} does not currently deliver to ${serviceability.state} (${serviceability.pincode}).`;
      unavailableReasons.push(msg);
      shipments.push({
        shipmentKey: groupKey,
        supplierId: group.supplierId,
        supplierLabel,
        fulfilmentKind: isVerifiedDomestic ? 'domestic_verified' : 'domestic_unverified',
        available: false,
        status: 'SHIPPING_UNAVAILABLE',
        reason: msg,
        prepaidOnly: true,
        codAllowed: false,
        codReason: msg,
        shippingChargeInr: 0,
        shippingSource: 'unavailable',
        shippingVerified: false,
        carrierLabel: 'Domestic Partner Network',
        estimatedDaysMin: override.estimatedDaysMin,
        estimatedDaysMax: override.estimatedDaysMax,
        estimatedDeliveryLabel: 'Unavailable in selected region',
        subtotalInr,
        items: lineItems,
      });
      continue;
    }

    // Resolve domestic rate cleanly (supplier override -> verified product rate -> shipping method -> admin domestic rate)
    let chargeInr = shippingConfig.domesticShippingRateInr;
    let shippingSource: ShipmentPlan['shippingSource'] = 'domestic_config';
    let shippingVerified = false;
    let freeThreshold = shippingConfig.domesticFreeShippingThresholdInr;
    let minDays = shippingConfig.domesticEstimatedDaysMin;
    let maxDays = shippingConfig.domesticEstimatedDaysMax;
    let carrierLabel = params.selectedShippingMethod?.carrierLabel || 'Domestic Express & Surface Partners';

    if (override && typeof override.shippingRateInr === 'number' && override.shippingRateInr >= 0) {
      chargeInr = override.shippingRateInr;
      shippingSource = 'supplier_override';
      shippingVerified = isVerifiedDomestic;
      freeThreshold = override.freeAboveInr ?? freeThreshold;
      minDays = override.estimatedDaysMin;
      maxDays = override.estimatedDaysMax;
    } else if (
      group.products.every(({ product }) => product.fulfilmentSummary.shippingChargeKnown === true)
    ) {
      chargeInr = Math.max(
        ...group.products.map(({ product }) => product.fulfilmentSummary.shippingChargeInr)
      );
      shippingSource = 'verified_product_quote';
      shippingVerified = true;
      minDays = firstProduct.fulfilmentSummary.estimatedDaysMin;
      maxDays = firstProduct.fulfilmentSummary.estimatedDaysMax;
    } else if (params.selectedShippingMethod && !params.selectedShippingMethod.isCrossBorder) {
      chargeInr = params.selectedShippingMethod.baseChargeInr;
      shippingSource = 'shipping_method';
      shippingVerified = isVerifiedDomestic;
      freeThreshold = params.selectedShippingMethod.freeAboveInr ?? freeThreshold;
      minDays = params.selectedShippingMethod.estimatedDaysMin;
      maxDays = params.selectedShippingMethod.estimatedDaysMax;
    }

    const baseBeforeThreshold = Math.max(0, Math.round(chargeInr));
    const afterThreshold =
      freeThreshold !== null && freeThreshold > 0 && subtotalInr >= freeThreshold
        ? 0
        : baseBeforeThreshold;
    const remoteFee = serviceability.isRemoteLane ? shippingConfig.remoteAreaSurchargeInr : 0;
    const finalDomesticCharge = afterThreshold + remoteFee;

    const finalMinDays = minDays + serviceability.deliveryDaysOffset;
    const finalMaxDays = Math.max(finalMinDays + 1, maxDays + serviceability.deliveryDaysOffset);

    // COD evaluation for this domestic shipment
    let codAllowed = false;
    let codReason = 'Cash on Delivery is unavailable for this shipment.';
    if (!codSettings.codEnabled) {
      codReason = 'Cash on Delivery is disabled in store policy.';
    } else if (!isVerifiedDomestic) {
      codReason = verification.codReason;
    } else if (!verification.codAllowedBySupplier || override?.supportsCod === false) {
      codReason = `${supplierLabel} does not support Cash on Delivery.`;
    } else if (!group.products.every(({ product }) => product.codEligibleByProduct && !codSettings.blockedCategories.includes(product.category))) {
      codReason = 'One or more products in this shipment are prepaid-only.';
    } else if (!serviceability.codAllowedAtPincode) {
      codReason = `PIN code ${serviceability.pincode} is verified for Prepaid payment only (COD requires PIN directory verification).`;
    } else if (params.selectedShippingMethod && !params.selectedShippingMethod.supportsCod) {
      codReason = `${params.selectedShippingMethod.name} does not support COD.`;
    } else if (subtotalInr < codSettings.minOrderAmountInr || subtotalInr > Math.min(codSettings.maxOrderAmountInr, serviceability.codMaxAmountInr)) {
      codReason = `COD order value must be within ₹${codSettings.minOrderAmountInr} – ₹${Math.min(codSettings.maxOrderAmountInr, serviceability.codMaxAmountInr).toLocaleString('en-IN')}.`;
    } else {
      codAllowed = true;
      codReason = `COD eligible for ${serviceability.pincode}.`;
    }

    shipments.push({
      shipmentKey: groupKey,
      supplierId: group.supplierId,
      supplierLabel,
      fulfilmentKind: isVerifiedDomestic ? 'domestic_verified' : 'domestic_unverified',
      available: true,
      status: 'SHIPPING_AVAILABLE',
      reason:
        afterThreshold === 0 && remoteFee === 0
          ? `Qualified for free domestic shipping to ${serviceability.pincode}.`
          : `Domestic shipping to ${serviceability.state} (${serviceability.pincode}).`,
      prepaidOnly: !codAllowed,
      codAllowed,
      codReason,
      shippingChargeInr: finalDomesticCharge,
      shippingSource,
      shippingVerified,
      carrierLabel,
      estimatedDaysMin: finalMinDays,
      estimatedDaysMax: finalMaxDays,
      estimatedDeliveryLabel: formatDayWindow(finalMinDays, finalMaxDays),
      subtotalInr,
      items: lineItems,
    });
  }

  const hasCjItems = shipments.some((s) => s.fulfilmentKind === 'cjdropshipping');
  const hasDomesticItems = shipments.some((s) => s.fulfilmentKind !== 'cjdropshipping');
  const isMixedSupplierCart = shipments.length > 1;
  const allShipmentsAvailable =
    serviceability.serviceable &&
    shipments.length > 0 &&
    shipments.every((s) => s.available);
  const totalShippingInr = Math.round(
    shipments.reduce((sum, s) => sum + (s.available ? s.shippingChargeInr : 0), 0)
  );

  const codAllowedForCart =
    !hasCjItems &&
    allShipmentsAvailable &&
    shipments.every((s) => s.codAllowed);

  const firstBlockedCod = shipments.find((s) => !s.codAllowed);

  return {
    pincodeValid: serviceability.valid,
    serviceability,
    allShipmentsAvailable,
    isMixedSupplierCart,
    mixedCartNotice: isMixedSupplierCart
      ? 'Your cart contains items from multiple fulfilment partners. Items ship separately with distinct delivery timelines and combined per-supplier shipping charges.'
      : null,
    hasCjItems,
    hasDomesticItems,
    cjPrepaidNotice: hasCjItems
      ? 'CJdropshipping cross-border items are strictly Prepaid Only (UPI, Card, or NetBanking). Cash on Delivery is disabled for the entire order.'
      : null,
    totalShippingInr,
    codAllowedForCart,
    codBlockedReason: codAllowedForCart
      ? null
      : hasCjItems
        ? 'Cash on Delivery is unavailable because your cart contains CJdropshipping prepaid-only items.'
        : firstBlockedCod?.codReason ?? 'Cash on Delivery is unavailable for this delivery address.',
    shipments,
    unavailableReasons,
  };
}
