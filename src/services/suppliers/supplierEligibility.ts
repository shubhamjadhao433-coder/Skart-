/**
 * Centralized Supplier Verification, COD & Shipping Honesty Guards.
 *
 * Enforces:
 * - Demo/reference suppliers are clearly separated from real verified suppliers.
 * - COD is STRICTLY DISABLED for CJdropshipping / cross-border suppliers.
 * - COD eligibility is NOT displayed or enabled for unverified domestic suppliers.
 * - Free shipping is NEVER assumed when actual shipping cost is unknown/unverified.
 */

export type SupplierVerificationTier =
  | 'verified_real'
  | 'unverified_domestic'
  | 'cjdropshipping'
  | 'demo_reference';

export interface SupplierVerificationInput {
  supplierId?: string | null;
  adapterKey?: string | null;
  isDemoSupplier?: boolean | null;
  verificationStatus?: string | null;
  integrationStatus?: string | null;
  supportsCod?: boolean | null;
}

export interface SupplierVerificationResult {
  tier: SupplierVerificationTier;
  isDemo: boolean;
  isCj: boolean;
  isVerified: boolean;
  codAllowedBySupplier: boolean;
  badgeLabel: string;
  codReason: string;
}

/**
 * Legacy hardcoded reference supplier IDs from `src/data/suppliers.ts`.
 * These are demo/reference records and MUST NOT be treated as verified live suppliers.
 */
export const KNOWN_DEMO_SUPPLIER_IDS: ReadonlySet<string> = new Set([
  'sup-mumbai-express',
  'sup-bengaluru-brand',
  'sup-global-prepaid',
  'sup-delhi-atelier',
]);

export function isCjSupplier(supplierId?: string | null, adapterKey?: string | null): boolean {
  const id = (supplierId ?? '').trim().toLowerCase();
  const key = (adapterKey ?? '').trim().toLowerCase();
  if (key === 'cjdropshipping') return true;
  if (id === 'cjdropshipping' || id === 'sup-global-prepaid') return true;
  if (id.startsWith('cj-') || id.startsWith('cj_')) return true;
  return false;
}

export function isDemoSupplierRecord(input: {
  supplierId?: string | null;
  isDemoSupplier?: boolean | null;
  verificationStatus?: string | null;
}): boolean {
  if (input.isDemoSupplier === true) return true;
  if (input.verificationStatus === 'demo_reference') return true;
  const id = (input.supplierId ?? '').trim().toLowerCase();
  return KNOWN_DEMO_SUPPLIER_IDS.has(id);
}

/**
 * Classifies a supplier into a strict verification tier and derives honest COD capability.
 */
export function classifySupplierVerification(
  input: SupplierVerificationInput
): SupplierVerificationResult {
  const isCj = isCjSupplier(input.supplierId, input.adapterKey);
  const isDemo = isDemoSupplierRecord(input);

  // Rule 1: CJdropshipping products ALWAYS have COD disabled.
  if (isCj) {
    return {
      tier: 'cjdropshipping',
      isDemo,
      isCj: true,
      isVerified: input.integrationStatus === 'connected' && !isDemo,
      codAllowedBySupplier: false,
      badgeLabel: isDemo ? 'Demo Cross-Border (No COD)' : 'CJdropshipping (Prepaid Only)',
      codReason:
        'Cross-border CJdropshipping products require prepaid payment. Cash on Delivery is disabled.',
    };
  }

  // Rule 2: Demo/reference suppliers are never eligible for live COD.
  if (isDemo) {
    return {
      tier: 'demo_reference',
      isDemo: true,
      isCj: false,
      isVerified: false,
      codAllowedBySupplier: false,
      badgeLabel: 'Demo Reference Supplier',
      codReason:
        'Demo reference supplier is not verified for live Cash on Delivery or order fulfilment.',
    };
  }

  // Rule 3: Real verified supplier explicitly verified by admin/integration.
  const explicitlyVerified =
    input.verificationStatus === 'verified' ||
    input.integrationStatus === 'connected';

  if (explicitlyVerified) {
    const allowsCod = input.supportsCod === true;
    return {
      tier: 'verified_real',
      isDemo: false,
      isCj: false,
      isVerified: true,
      codAllowedBySupplier: allowsCod,
      badgeLabel: 'Verified Supplier',
      codReason: allowsCod
        ? 'Verified supplier supports Cash on Delivery subject to product, shipping method, and PIN code checks.'
        : 'Verified supplier requires prepaid payment (COD disabled).',
    };
  }

  // Rule 4: Unverified domestic / custom supplier — NEVER display COD eligibility.
  return {
    tier: 'unverified_domestic',
    isDemo: false,
    isCj: false,
    isVerified: false,
    codAllowedBySupplier: false,
    badgeLabel: 'Unverified Supplier',
    codReason:
      'Cash on Delivery is unavailable until this domestic supplier is verified.',
  };
}

/**
 * Evaluates product-level customer-facing COD eligibility using strict fail-closed rules.
 */
export function resolveProductCodEligibility(params: {
  supplierId?: string | null;
  adapterKey?: string | null;
  isDemoSupplier?: boolean | null;
  supplierVerificationStatus?: string | null;
  supplierIntegrationStatus?: string | null;
  supplierSupportsCod?: boolean | null;
  codEligibleByProduct?: boolean | null;
  supplierVerifiedFlag?: boolean | null;
}): { supportsCod: boolean; codExplanation: string; tier: SupplierVerificationTier } {
  const effectiveVerification =
    params.supplierVerificationStatus ??
    (params.supplierVerifiedFlag === true ? 'verified' : undefined);

  const classification = classifySupplierVerification({
    supplierId: params.supplierId,
    adapterKey: params.adapterKey,
    isDemoSupplier: params.isDemoSupplier,
    verificationStatus: effectiveVerification,
    integrationStatus: params.supplierIntegrationStatus,
    supportsCod: params.supplierSupportsCod,
  });

  if (classification.isCj) {
    return {
      supportsCod: false,
      codExplanation: classification.codReason,
      tier: classification.tier,
    };
  }

  if (!classification.codAllowedBySupplier) {
    return {
      supportsCod: false,
      codExplanation: classification.codReason,
      tier: classification.tier,
    };
  }

  if (params.codEligibleByProduct !== true) {
    return {
      supportsCod: false,
      codExplanation:
        'Prepaid UPI only — this product is excluded from Cash on Delivery.',
      tier: classification.tier,
    };
  }

  return {
    supportsCod: true,
    codExplanation:
      'COD check available — final eligibility is verified at checkout by PIN code, shipping method, and order value.',
    tier: classification.tier,
  };
}

export interface ProductShippingHonestyResult {
  freeDeliveryEligible: boolean;
  shippingChargeKnown: boolean;
  shippingChargeInr: number;
  shippingLabel: string;
}

/**
 * Prevents misleading "Free delivery" or guessed shipping charges when actual
 * shipping is unknown or unverified.
 */
export function resolveHonestShippingSummary(params: {
  shippingChargeInr?: unknown;
  freeDeliveryEligible?: unknown;
  shippingVerified?: unknown;
}): ProductShippingHonestyResult {
  const hasNumericCharge =
    typeof params.shippingChargeInr === 'number' &&
    Number.isFinite(params.shippingChargeInr) &&
    params.shippingChargeInr >= 0;
  const explicitlyVerified = params.shippingVerified === true;

  if (!explicitlyVerified || !hasNumericCharge) {
    return {
      freeDeliveryEligible: false,
      shippingChargeKnown: false,
      shippingChargeInr: 0,
      shippingLabel: 'Shipping charge verified before checkout',
    };
  }

  const charge = Math.round(params.shippingChargeInr as number);
  const free = params.freeDeliveryEligible === true && charge === 0;
  return {
    freeDeliveryEligible: free,
    shippingChargeKnown: true,
    shippingChargeInr: charge,
    shippingLabel: free
      ? 'Verified free standard delivery.'
      : `Verified shipping charge: ₹${charge.toLocaleString('en-IN')}.`,
  };
}
