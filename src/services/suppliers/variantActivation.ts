import type {
  AdminProductImage,
  AdminProductVariantRecord,
} from '../../types/admin.ts';
import type {
  ImageImportStatus,
  SourceImageAttribution,
} from './cjProductImport.ts';

export interface VariantActivationValidationResult {
  valid: boolean;
  blockers: string[];
}

export interface VariantActivationSummary {
  total: number;
  activeCount: number;
  inactiveCount: number;
  invalidCount: number;
  invalidActiveCount: number;
}

export interface ImageRetryOutcome {
  finalUrl: string;
  status: ImageImportStatus;
  error?: string;
}

const VALID_VARIANT_CURRENCIES = new Set(['USD', 'INR']);

/**
 * Validates whether an imported supplier variant is structurally complete and
 * eligible to be toggled Active by an admin.
 *
 * IMPORTANT:
 * - Does NOT require stockStatus to be IN_STOCK or shippingStatus to be
 *   SHIPPING_AVAILABLE. Unverified states (UNKNOWN / SHIPPING_UNKNOWN /
 *   PINCODE_NOT_VERIFIED / QUOTE_EXPIRED) are permitted for activation review
 *   without falsely marking inventory or India shipping as verified.
 * - Blocks confirmed OUT_OF_STOCK variants and incomplete/invalid records
 *   (missing CJ variant ID, missing SKU, invalid/non-positive cost, invalid currency).
 */
export function validateVariantForActivation(
  variant: Pick<
    AdminProductVariantRecord,
    | 'variantId'
    | 'productId'
    | 'supplierVariantId'
    | 'supplierSKU'
    | 'supplierCost'
    | 'currency'
    | 'stockStatus'
  >
): VariantActivationValidationResult {
  const blockers: string[] = [];

  if (!variant.variantId || !variant.variantId.trim()) {
    blockers.push('Variant ID is missing.');
  }
  if (!variant.productId || !variant.productId.trim()) {
    blockers.push('Parent product ID is missing.');
  }
  if (!variant.supplierVariantId || !variant.supplierVariantId.trim()) {
    blockers.push('Supplier variant ID (CJ vid) is missing.');
  }
  if (!variant.supplierSKU || !variant.supplierSKU.trim()) {
    blockers.push('Supplier SKU is missing.');
  }
  if (
    typeof variant.supplierCost !== 'number' ||
    !Number.isFinite(variant.supplierCost) ||
    variant.supplierCost <= 0
  ) {
    blockers.push('Supplier cost must be a valid positive number.');
  }
  if (!VALID_VARIANT_CURRENCIES.has(variant.currency)) {
    blockers.push('Variant currency must be USD or INR.');
  }
  if (variant.stockStatus === 'OUT_OF_STOCK') {
    blockers.push('Variant is confirmed out of stock and cannot be activated.');
  }

  return {
    valid: blockers.length === 0,
    blockers,
  };
}

/**
 * Counts active, inactive, and invalid variants for immediate admin feedback.
 */
export function summarizeVariantActivation(
  variants: AdminProductVariantRecord[]
): VariantActivationSummary {
  let activeCount = 0;
  let inactiveCount = 0;
  let invalidCount = 0;
  let invalidActiveCount = 0;

  for (const v of variants) {
    const check = validateVariantForActivation(v);
    if (v.isActive) activeCount += 1;
    else inactiveCount += 1;
    if (!check.valid) {
      invalidCount += 1;
      if (v.isActive) invalidActiveCount += 1;
    }
  }

  return {
    total: variants.length,
    activeCount,
    inactiveCount,
    invalidCount,
    invalidActiveCount,
  };
}

/**
 * Returns a new variant array with only `isActive` updated for the matching
 * variant ID. Preserves CJ variant IDs, SKUs, supplier costs, stockStatus,
 * verifiedStock, shippingStatus, and image mappings verbatim.
 */
export function applyVariantActivationOptimistic(
  variants: AdminProductVariantRecord[],
  variantId: string,
  nextIsActive: boolean
): AdminProductVariantRecord[] {
  return variants.map((v) =>
    v.variantId === variantId ? { ...v, isActive: nextIsActive } : v
  );
}

/**
 * Normalizes MIME type strings returned by upstream image hosts or proxies
 * so `image/jpg` maps cleanly to `image/jpeg` for Firebase Storage rules.
 */
export function normalizeCjImageMimeType(rawMimeType: string): string {
  const base = (rawMimeType || '').split(';')[0].trim().toLowerCase();
  if (base === 'image/jpg') return 'image/jpeg';
  return base;
}

/**
 * Merges retried image upload outcomes back into a product's `images` and
 * `sourceImageAttribution` arrays without removing unrelated images or
 * altering product metadata/prices/supplier mappings.
 */
export function mergeRetriedImageAttribution(
  existingImages: AdminProductImage[],
  existingAttribution: SourceImageAttribution[],
  retryResults: Record<string, ImageRetryOutcome>
): {
  images: AdminProductImage[];
  sourceImageAttribution: SourceImageAttribution[];
  uploadedCount: number;
  failedCount: number;
} {
  let uploadedCount = 0;
  let failedCount = 0;

  const urlReplacements = new Map<string, string>();
  const sourceImageAttribution: SourceImageAttribution[] = existingAttribution.map((attr) => {
    const outcome = retryResults[attr.sourceUrl];
    if (!outcome) return attr;

    if (outcome.status === 'storage_uploaded' && outcome.finalUrl) {
      uploadedCount += 1;
      if (attr.finalUrl) urlReplacements.set(attr.finalUrl, outcome.finalUrl);
      urlReplacements.set(attr.sourceUrl, outcome.finalUrl);
      return {
        sourceUrl: attr.sourceUrl,
        finalUrl: outcome.finalUrl,
        status: 'storage_uploaded',
        role: attr.role,
      };
    }

    if (outcome.status === 'failed') {
      failedCount += 1;
    }

    return {
      sourceUrl: attr.sourceUrl,
      finalUrl: outcome.finalUrl || attr.finalUrl || attr.sourceUrl,
      status: outcome.status,
      role: attr.role,
      ...(outcome.error ? { error: outcome.error } : {}),
    };
  });

  const images: AdminProductImage[] = existingImages.map((img) => {
    const replacement = img.src ? urlReplacements.get(img.src) : undefined;
    if (!replacement) return img;
    return {
      ...img,
      src: replacement,
    };
  });

  return {
    images,
    sourceImageAttribution,
    uploadedCount,
    failedCount,
  };
}
