import {
  classifySupplierVerification,
  isCjSupplier,
  isDemoSupplierRecord,
  type SupplierVerificationResult,
  type SupplierVerificationTier,
} from './supplierEligibility.ts';
import type {
  AdminProductRecord,
  AdminProductSupplierMapping,
  AdminProductVariantRecord,
  AdminSupplierProductRecord,
  AdminSupplierRecord,
  SupplierIntegrationStatus,
} from '../../types/admin.ts';

/**
 * Canonical Firestore supplierId for the real CJdropshipping V2.0 integration.
 * NEVER substitute the legacy demo record `sup-global-prepaid` for real CJ imports.
 */
export const REAL_CJ_SUPPLIER_ID = 'cjdropshipping';

export const REAL_CJ_SUPPLIER_NAME = 'CJdropshipping (Official API V2.0)';

export interface SelectableSupplierOption {
  supplierId: string;
  supplierName: string;
  adapterKey: AdminSupplierRecord['adapterKey'];
  integrationStatus: SupplierIntegrationStatus;
  supportsCod: boolean;
  isActive: boolean;
  isPersistedInFirestore: boolean;
  classification: SupplierVerificationResult;
  group: 'cj_integration' | 'verified_real' | 'unverified_domestic' | 'demo_reference';
  optionLabel: string;
  disabledForProduct: boolean;
  disabledReason?: string;
}

export interface ProductSupplierSyncContext {
  existingProduct?: Pick<
    AdminProductRecord,
    'productId' | 'supplierId' | 'supplierProductId' | 'supplierSKU' | 'importStatus' | 'isDemoData'
  > | null;
  linkedVariants?: ReadonlyArray<Pick<AdminProductVariantRecord, 'supplierId' | 'supplierVariantId' | 'supplierSKU'>>;
  linkedSupplierProduct?: Pick<
    AdminSupplierProductRecord,
    'supplierId' | 'externalProductId' | 'externalSKU' | 'supplierSKU' | 'supplierProductId'
  > | null;
  linkedMappings?: ReadonlyArray<Pick<AdminProductSupplierMapping, 'supplierId' | 'supplierProductId' | 'supplierSKU'>>;
}

export interface SupplierReassignmentCheck {
  allowed: boolean;
  lockedForSync: boolean;
  blockedDemoForCj: boolean;
  reason?: string;
  effectiveCodAllowed: boolean;
  codBlockReason?: string;
}

/**
 * Detects whether a product is a real CJdropshipping-imported record
 * (distinct from static demo reference products like `sup-global-prepaid`).
 */
export function isRealCjImportedProduct(ctx: ProductSupplierSyncContext): boolean {
  const p = ctx.existingProduct;
  if (!p) return false;
  if (p.isDemoData === true) return false;

  const pSupId = (p.supplierId ?? '').trim().toLowerCase();
  if (pSupId === REAL_CJ_SUPPLIER_ID) return true;

  if (p.productId.startsWith(`prod_${REAL_CJ_SUPPLIER_ID}_`)) return true;

  const hasCjVariant = (ctx.linkedVariants ?? []).some(
    (v) => (v.supplierId ?? '').trim().toLowerCase() === REAL_CJ_SUPPLIER_ID
  );
  if (hasCjVariant) return true;

  if (
    ctx.linkedSupplierProduct &&
    (ctx.linkedSupplierProduct.supplierId ?? '').trim().toLowerCase() === REAL_CJ_SUPPLIER_ID
  ) {
    return true;
  }

  const hasCjMapping = (ctx.linkedMappings ?? []).some(
    (m) => (m.supplierId ?? '').trim().toLowerCase() === REAL_CJ_SUPPLIER_ID
  );
  if (hasCjMapping) return true;

  // Fallback: imported product with CJ external ID/importStatus whose supplier is not a demo ID
  const hasExternalLink = Boolean(
    p.supplierProductId?.trim() ||
      p.importStatus ||
      ctx.linkedSupplierProduct?.externalProductId?.trim()
  );
  if (hasExternalLink && !isDemoSupplierRecord({ supplierId: pSupId })) {
    return isCjSupplier(pSupId, null);
  }

  return false;
}

/**
 * Returns true if changing `supplierId` would break active supplier SKU / variant /
 * inventory synchronization references.
 */
export function hasLockedSupplierSyncIdentity(ctx: ProductSupplierSyncContext): {
  locked: boolean;
  syncSupplierId: string;
  summary: string;
} {
  const p = ctx.existingProduct;
  if (!p) return { locked: false, syncSupplierId: '', summary: '' };

  const currentSupId = (p.supplierId ?? '').trim();
  const isRealCj = isRealCjImportedProduct(ctx);
  if (isRealCj) {
    const extId = p.supplierProductId || ctx.linkedSupplierProduct?.externalProductId || '';
    const sku = p.supplierSKU || ctx.linkedSupplierProduct?.externalSKU || ctx.linkedSupplierProduct?.supplierSKU || '';
    const variantCount = (ctx.linkedVariants ?? []).filter(
      (v) => (v.supplierId ?? '').trim().toLowerCase() === REAL_CJ_SUPPLIER_ID
    ).length;
    const details = [
      extId ? `ID ${extId}` : '',
      sku ? `SKU ${sku}` : '',
      variantCount > 0 ? `${variantCount} synced variant(s)` : '',
    ].filter(Boolean);
    return {
      locked: true,
      syncSupplierId: REAL_CJ_SUPPLIER_ID,
      summary: details.length
        ? `Locked to ${REAL_CJ_SUPPLIER_ID} (${details.join(' · ')}) to preserve supplier inventory & SKU sync.`
        : `Locked to ${REAL_CJ_SUPPLIER_ID} to preserve CJdropshipping sync.`,
    };
  }

  const hasLinkedVariants = (ctx.linkedVariants ?? []).some(
    (v) => Boolean(v.supplierId?.trim()) && Boolean(v.supplierVariantId?.trim() || v.supplierSKU?.trim())
  );
  const hasExternalSp = Boolean(
    ctx.linkedSupplierProduct?.supplierId?.trim() &&
      (ctx.linkedSupplierProduct.externalProductId?.trim() ||
        ctx.linkedSupplierProduct.supplierSKU?.trim())
  );
  const hasExternalProductField = Boolean(
    currentSupId && (p.supplierProductId?.trim() || p.supplierSKU?.trim())
  );
  const hasMapping = (ctx.linkedMappings ?? []).some(
    (m) => Boolean(m.supplierId?.trim()) && Boolean(m.supplierSKU?.trim() || m.supplierProductId?.trim())
  );

  if (hasLinkedVariants || hasExternalSp || hasExternalProductField || hasMapping) {
    const anchorSupId =
      currentSupId ||
      ctx.linkedSupplierProduct?.supplierId?.trim() ||
      ctx.linkedVariants?.find((v) => v.supplierId?.trim())?.supplierId?.trim() ||
      ctx.linkedMappings?.find((m) => m.supplierId?.trim())?.supplierId?.trim() ||
      '';
    if (anchorSupId) {
      return {
        locked: true,
        syncSupplierId: anchorSupId,
        summary: `Locked to "${anchorSupId}" because this product has linked supplier SKUs/variants. Manage multi-supplier routing in Admin Suppliers → Mappings & Stock instead.`,
      };
    }
  }

  return { locked: false, syncSupplierId: '', summary: '' };
}

/**
 * Derives an honest Firestore-compatible integrationStatus for the real CJdropshipping
 * supplier strictly from server-side diagnostics (never fabricating 'connected').
 */
export function deriveHonestCjIntegrationStatus(diag?: {
  status?: string | null;
  hasCjApiKey?: boolean | null;
  liveProductApisStatusLabel?: string | null;
} | null): SupplierIntegrationStatus {
  if (!diag) return 'disabled_not_configured';
  if (diag.status === 'Connected' && diag.liveProductApisStatusLabel === 'Live Product APIs Ready') {
    return 'connected';
  }
  if (diag.status === 'Authentication Failed') return 'error';
  if (diag.hasCjApiKey) return 'configured_inactive';
  return 'disabled_not_configured';
}

/**
 * Returns the canonical draft payload for registering the real CJdropshipping
 * supplier document in Firestore `/suppliers/cjdropshipping` without fabricating
 * verification, inventory, or COD eligibility.
 */
export function buildRealCjSupplierSeedRecord(diag?: {
  status?: string | null;
  hasCjApiKey?: boolean | null;
  liveProductApisStatusLabel?: string | null;
} | null): Omit<AdminSupplierRecord, 'createdAtIso' | 'updatedAtIso'> {
  const honestStatus = deriveHonestCjIntegrationStatus(diag);
  return {
    supplierId: REAL_CJ_SUPPLIER_ID,
    supplierName: REAL_CJ_SUPPLIER_NAME,
    adapterKey: 'cjdropshipping',
    // Keep Firestore integrationStatus honest and conservative; saveAdminSupplier also
    // enforces server-verified boundaries.
    integrationStatus: honestStatus === 'connected' ? 'configured_inactive' : honestStatus,
    status: honestStatus === 'configured_inactive' || honestStatus === 'connected' ? 'paused' : 'disabled',
    supportedCountries: ['CN', 'US', 'IN'],
    supportedPaymentMethods: ['upi'],
    supportsCod: false,
    warehouseCountry: 'CN',
    isActive: false,
  };
}

/**
 * Picks a safe default supplierId for new manual forms — never blindly picks
 * a demo reference supplier as the default.
 */
export function pickDefaultNonDemoSupplierId(
  suppliers: ReadonlyArray<Pick<AdminSupplierRecord, 'supplierId' | 'adapterKey' | 'integrationStatus' | 'supportsCod'>>
): string {
  const nonDemo = suppliers.find((s) => {
    const cls = classifySupplierVerification({
      supplierId: s.supplierId,
      adapterKey: s.adapterKey,
      integrationStatus: s.integrationStatus,
      supportsCod: s.supportsCod,
    });
    return !cls.isDemo && !cls.isCj;
  });
  return nonDemo?.supplierId ?? '';
}

function tierToGroup(
  tier: SupplierVerificationTier
): SelectableSupplierOption['group'] {
  if (tier === 'cjdropshipping') return 'cj_integration';
  if (tier === 'verified_real') return 'verified_real';
  if (tier === 'demo_reference') return 'demo_reference';
  return 'unverified_domestic';
}

function formatOptionLabel(
  name: string,
  cls: SupplierVerificationResult,
  persisted: boolean
): string {
  if (cls.isDemo) return `${name} — Demo Reference (No COD)`;
  if (cls.isCj) {
    if (!persisted) return `${name} — Prepaid Only · Not Registered Yet`;
    return cls.isVerified
      ? `${name} — Connected · Prepaid Only`
      : `${name} — Unverified · Prepaid Only`;
  }
  if (cls.isVerified) return `${name} — Verified`;
  return `${name} — Unverified (Prepaid Only)`;
}

/**
 * Builds the ordered, clearly grouped supplier dropdown list for Admin Product Management.
 * - Preserves every existing Firestore supplier ID and record untouched.
 * - Always exposes the real `cjdropshipping` supplier option even before `/suppliers/cjdropshipping`
 *   exists in Firestore (without fabricating verification status).
 * - Blocks assigning demo suppliers to real CJ-imported products.
 */
export function buildSelectableSuppliers(params: {
  firestoreSuppliers: ReadonlyArray<AdminSupplierRecord>;
  context?: ProductSupplierSyncContext;
  cjDiagnostics?: {
    status?: string | null;
    hasCjApiKey?: boolean | null;
    liveProductApisStatusLabel?: string | null;
  } | null;
}): SelectableSupplierOption[] {
  const isRealCj = params.context ? isRealCjImportedProduct(params.context) : false;
  const syncLock = params.context
    ? hasLockedSupplierSyncIdentity(params.context)
    : { locked: false, syncSupplierId: '', summary: '' };

  const options: SelectableSupplierOption[] = [];
  let hasRealCjDoc = false;

  for (const s of params.firestoreSuppliers) {
    const isRealCjDoc = s.supplierId.trim().toLowerCase() === REAL_CJ_SUPPLIER_ID;
    if (isRealCjDoc) hasRealCjDoc = true;

    const effectiveIntegrationStatus: SupplierIntegrationStatus =
      isRealCjDoc && params.cjDiagnostics
        ? deriveHonestCjIntegrationStatus(params.cjDiagnostics)
        : s.integrationStatus;

    const classification = classifySupplierVerification({
      supplierId: s.supplierId,
      adapterKey: s.adapterKey,
      integrationStatus: effectiveIntegrationStatus,
      supportsCod: s.supportsCod,
    });

    const isCurrent = params.context?.existingProduct?.supplierId === s.supplierId;
    let disabledForProduct = false;
    let disabledReason: string | undefined;

    if (classification.isDemo && isRealCj) {
      disabledForProduct = true;
      disabledReason = 'Demo suppliers cannot be assigned to real CJdropshipping products.';
    } else if (syncLock.locked && s.supplierId !== syncLock.syncSupplierId && !isCurrent) {
      disabledForProduct = true;
      disabledReason = syncLock.summary;
    }

    options.push({
      supplierId: s.supplierId,
      supplierName: s.supplierName,
      adapterKey: s.adapterKey,
      integrationStatus: effectiveIntegrationStatus,
      supportsCod: classification.codAllowedBySupplier,
      isActive: s.isActive,
      isPersistedInFirestore: true,
      classification,
      group: classification.isDemo ? 'demo_reference' : tierToGroup(classification.tier),
      optionLabel: formatOptionLabel(s.supplierName, classification, true),
      disabledForProduct,
      disabledReason,
    });
  }

  // Always expose real CJdropshipping supplier even if Firestore /suppliers/cjdropshipping is not seeded yet
  if (!hasRealCjDoc) {
    const honestStatus = deriveHonestCjIntegrationStatus(params.cjDiagnostics);
    const classification = classifySupplierVerification({
      supplierId: REAL_CJ_SUPPLIER_ID,
      adapterKey: 'cjdropshipping',
      integrationStatus: honestStatus,
      supportsCod: false,
    });
    const isCurrent = params.context?.existingProduct?.supplierId === REAL_CJ_SUPPLIER_ID;
    const lockedOther = syncLock.locked && syncLock.syncSupplierId !== REAL_CJ_SUPPLIER_ID && !isCurrent;

    options.unshift({
      supplierId: REAL_CJ_SUPPLIER_ID,
      supplierName: REAL_CJ_SUPPLIER_NAME,
      adapterKey: 'cjdropshipping',
      integrationStatus: honestStatus,
      supportsCod: false,
      isActive: false,
      isPersistedInFirestore: false,
      classification,
      group: 'cj_integration',
      optionLabel: formatOptionLabel(REAL_CJ_SUPPLIER_NAME, classification, false),
      disabledForProduct: lockedOther,
      disabledReason: lockedOther ? syncLock.summary : undefined,
    });
  }

  return options;
}

/**
 * Validates a product save's supplier assignment change and computes safe COD flags.
 * Blocks:
 *  - Assigning demo reference suppliers to real CJ-imported products.
 *  - Reassigning synced products in a way that breaks supplier SKU / inventory sync.
 *  - Enabling COD for CJdropshipping, demo, or unverified suppliers.
 */
export function validateSupplierAssignmentChange(params: {
  context: ProductSupplierSyncContext;
  nextSupplierId: string;
  nextSupplier?: AdminSupplierRecord | null;
  requestedCodEligible: boolean;
  cjDiagnostics?: {
    status?: string | null;
    hasCjApiKey?: boolean | null;
    liveProductApisStatusLabel?: string | null;
  } | null;
}): SupplierReassignmentCheck {
  const nextId = params.nextSupplierId.trim();
  const prevId = (params.context.existingProduct?.supplierId ?? '').trim();
  const isRealCj = isRealCjImportedProduct(params.context);
  const syncLock = hasLockedSupplierSyncIdentity(params.context);

  const nextIsDemo = nextId ? isDemoSupplierRecord({ supplierId: nextId }) : false;
  const nextIntegrationStatus: SupplierIntegrationStatus | undefined =
    nextId.toLowerCase() === REAL_CJ_SUPPLIER_ID && params.cjDiagnostics
      ? deriveHonestCjIntegrationStatus(params.cjDiagnostics)
      : params.nextSupplier?.integrationStatus;

  const nextCls = classifySupplierVerification({
    supplierId: nextId || params.nextSupplier?.supplierId,
    adapterKey:
      params.nextSupplier?.adapterKey ??
      (nextId.toLowerCase() === REAL_CJ_SUPPLIER_ID ? 'cjdropshipping' : undefined),
    integrationStatus: nextIntegrationStatus,
    supportsCod: params.nextSupplier?.supportsCod ?? false,
  });

  // Rule 1: Never assign a demo supplier to a real CJ product (even if previously mismatched).
  if (isRealCj && nextIsDemo) {
    return {
      allowed: false,
      lockedForSync: syncLock.locked,
      blockedDemoForCj: true,
      reason:
        'Demo reference suppliers cannot be assigned to real CJdropshipping products. Keep supplier set to "cjdropshipping".',
      effectiveCodAllowed: false,
      codBlockReason: nextCls.codReason,
    };
  }

  // Rule 2: Prevent manual supplier reassignment from breaking live SKU/inventory sync.
  if (syncLock.locked && nextId !== syncLock.syncSupplierId && nextId !== prevId) {
    return {
      allowed: false,
      lockedForSync: true,
      blockedDemoForCj: false,
      reason: syncLock.summary,
      effectiveCodAllowed: false,
      codBlockReason: nextCls.codReason,
    };
  }

  // Rule 3: Block COD eligibility for CJ, demo, and unverified suppliers.
  const effectiveCodAllowed = nextCls.codAllowedBySupplier && nextCls.isVerified && !nextCls.isDemo && !nextCls.isCj;

  return {
    allowed: true,
    lockedForSync: syncLock.locked,
    blockedDemoForCj: false,
    effectiveCodAllowed,
    codBlockReason: effectiveCodAllowed ? undefined : nextCls.codReason,
  };
}
