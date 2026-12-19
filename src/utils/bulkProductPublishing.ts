import {
  evaluateProductPublishReadiness,
  type ProductPublicationStatus,
} from '../services/suppliers/cjProductImport.ts';
import type {
  AdminProductRecord,
  AdminProductVariantRecord,
  AdminSupplierProductRecord,
} from '../types/admin.ts';
import { isSafeHttpUrl } from './adminMetrics.ts';

export type BulkPublishScope = 'all_eligible' | 'selected' | 'category_eligible';

export const FIRESTORE_BULK_PUBLISH_BATCH_SIZE = 200;

export interface ProductPublishEvaluation {
  productId: string;
  name: string;
  categoryId: string;
  publicationStatus: ProductPublicationStatus;
  isActive: boolean;
  alreadyPublished: boolean;
  eligible: boolean;
  blockers: string[];
}

export interface BulkPublishPlan {
  scope: BulkPublishScope;
  targetCategoryId?: string;
  consideredProducts: ProductPublishEvaluation[];
  eligibleToPublish: ProductPublishEvaluation[];
  alreadyPublished: ProductPublishEvaluation[];
  blocked: ProductPublishEvaluation[];
  summary: {
    consideredCount: number;
    eligibleCount: number;
    alreadyPublishedCount: number;
    blockedCount: number;
  };
}

export function getEffectiveProductPublicationStatus(
  product: Pick<AdminProductRecord, 'publicationStatus' | 'isActive'>
): ProductPublicationStatus {
  if (
    product.publicationStatus === 'DRAFT' ||
    product.publicationStatus === 'ARCHIVED' ||
    product.publicationStatus === 'PUBLISHED'
  ) {
    return product.publicationStatus;
  }
  return product.isActive ? 'PUBLISHED' : 'DRAFT';
}

export function hasValidProductImage(
  images: Array<{ src?: string; artworkKey?: string }>
): boolean {
  if (!Array.isArray(images) || images.length === 0) return false;
  return images.some((img) => {
    const src = typeof img.src === 'string' ? img.src.trim() : '';
    const art = typeof img.artworkKey === 'string' ? img.artworkKey.trim() : '';
    return (src.length > 0 && isSafeHttpUrl(src)) || art.length > 0;
  });
}

/**
 * Evaluates a single SKART product for Admin bulk (or individual) publishing.
 * Enforces:
 *  - Never publishes demo products (`isDemoData === true`).
 *  - Never bulk-publishes archived products (`ARCHIVED`).
 *  - Never publishes products with missing/invalid name, category, selling price <= ₹0, or invalid images.
 *  - Never publishes supplier-linked products without active/verified variants or with failed/pending import review.
 */
export function evaluateProductForBulkPublish(
  product: AdminProductRecord,
  variants: AdminProductVariantRecord[],
  options?: {
    validCategoryIds?: ReadonlySet<string>;
    supplierProduct?: AdminSupplierProductRecord | null;
    supplierLookupProvided?: boolean;
  }
): ProductPublishEvaluation {
  const pubStatus = getEffectiveProductPublicationStatus(product);
  const blockers: string[] = [];

  if (product.isDemoData === true) {
    blockers.push('Demo products cannot be published.');
  }

  if (pubStatus === 'ARCHIVED') {
    blockers.push('Archived products cannot be bulk published. Restore to Draft first.');
  }

  const trimmedCat = product.categoryId.trim();
  if (
    trimmedCat.length > 0 &&
    options?.validCategoryIds &&
    options.validCategoryIds.size > 0 &&
    !options.validCategoryIds.has(trimmedCat)
  ) {
    blockers.push(`Category "${trimmedCat}" is not a valid active SKART category.`);
  }

  const readiness = evaluateProductPublishReadiness(
    {
      name: product.name,
      categoryId: product.categoryId,
      sellingPrice: product.sellingPrice,
      compareAtPrice: product.compareAtPrice,
      images: hasValidProductImage(product.images) ? product.images : [],
      supplierProductId: product.supplierProductId,
    },
    variants
  );
  for (const reason of readiness.blockers) {
    if (!blockers.includes(reason)) {
      blockers.push(reason);
    }
  }

  if (
    product.importStatus === 'IMPORTING' ||
    product.importStatus === 'IMPORT_FAILED' ||
    product.importStatus === 'NEEDS_CATEGORY_MAPPING' ||
    product.importStatus === 'NEEDS_ADMIN_REVIEW'
  ) {
    blockers.push(
      `Supplier import status (${product.importStatus}) requires admin review before publishing.`
    );
  }

  if (product.supplierProductId) {
    if (options?.supplierLookupProvided && !options.supplierProduct) {
      blockers.push('Linked supplier product record is missing or unverified.');
    }

    if (variants.length === 0) {
      blockers.push(
        'Supplier product has no variants. Sync and verify supplier variants before publishing.'
      );
    } else {
      const activeVariants = variants.filter((v) => v.isActive);
      if (activeVariants.length > 0) {
        if (activeVariants.every((v) => v.stockStatus === 'OUT_OF_STOCK')) {
          blockers.push('All active supplier variants are out of stock.');
        }
        if (activeVariants.every((v) => v.shippingStatus === 'SHIPPING_UNAVAILABLE')) {
          blockers.push('Shipping is unavailable for all active supplier variants.');
        }
        const allUnknownStock = activeVariants.every(
          (v) => v.stockStatus === 'UNKNOWN' && (v.verifiedStock === null || v.verifiedStock <= 0)
        );
        if (allUnknownStock && product.stockQuantity <= 0) {
          blockers.push(
            'Supplier stock is unverified (0 / UNKNOWN). Sync supplier inventory or verify stock before publishing.'
          );
        }
      }
    }
  } else if (variants.length > 0 && !variants.some((v) => v.isActive)) {
    const msg = 'Activate at least one variant before publishing.';
    if (!blockers.includes(msg)) blockers.push(msg);
  }

  const alreadyPublished =
    pubStatus === 'PUBLISHED' && product.isActive === true && blockers.length === 0;

  return {
    productId: product.productId,
    name: product.name.trim() || product.productId,
    categoryId: trimmedCat,
    publicationStatus: pubStatus,
    isActive: product.isActive,
    alreadyPublished,
    eligible: blockers.length === 0 && !alreadyPublished,
    blockers,
  };
}

export function planBulkPublish(input: {
  products: AdminProductRecord[];
  variantsByProductId: Map<string, AdminProductVariantRecord[]>;
  supplierProductBySkartId?: Map<string, AdminSupplierProductRecord>;
  validCategoryIds?: ReadonlySet<string>;
  scope: BulkPublishScope;
  selectedIds?: ReadonlySet<string>;
  categoryId?: string;
}): BulkPublishPlan {
  const targetCategoryId = input.categoryId?.trim() || undefined;
  const scopedProducts = input.products.filter((p) => {
    if (input.scope === 'selected') {
      return Boolean(input.selectedIds?.has(p.productId));
    }
    if (input.scope === 'category_eligible') {
      return Boolean(targetCategoryId && p.categoryId.trim() === targetCategoryId);
    }
    return true;
  });

  const supplierLookupProvided = Boolean(
    input.supplierProductBySkartId && input.supplierProductBySkartId.size > 0
  );

  const evaluations = scopedProducts.map((p) =>
    evaluateProductForBulkPublish(p, input.variantsByProductId.get(p.productId) ?? [], {
      validCategoryIds: input.validCategoryIds,
      supplierProduct: input.supplierProductBySkartId?.get(p.productId) ?? null,
      supplierLookupProvided,
    })
  );

  const eligibleToPublish = evaluations.filter((e) => e.eligible);
  const alreadyPublished = evaluations.filter((e) => e.alreadyPublished);
  const blocked = evaluations.filter((e) => !e.eligible && !e.alreadyPublished);

  return {
    scope: input.scope,
    targetCategoryId,
    consideredProducts: evaluations,
    eligibleToPublish,
    alreadyPublished,
    blocked,
    summary: {
      consideredCount: evaluations.length,
      eligibleCount: eligibleToPublish.length,
      alreadyPublishedCount: alreadyPublished.length,
      blockedCount: blocked.length,
    },
  };
}

/**
 * Splits items into bounded batches strictly respecting Firestore's 500-op writeBatch limit.
 */
export function chunkForFirestoreBatch<T>(
  items: readonly T[],
  batchSize = FIRESTORE_BULK_PUBLISH_BATCH_SIZE
): T[][] {
  const safeSize = Math.max(1, Math.min(450, Math.floor(batchSize) || FIRESTORE_BULK_PUBLISH_BATCH_SIZE));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}

export interface BulkPublishTargetItem {
  productId: string;
  name: string;
}

export interface BulkPublishExecutionResult {
  requestedCount: number;
  publishedIds: string[];
  failed: Array<{ productId: string; name: string; error: string }>;
  batchCount: number;
  unauthorized: boolean;
  abortedReason?: string;
}

export function isPermissionDeniedError(err: unknown): boolean {
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    code.includes('permission-denied') ||
    code.includes('unauthenticated') ||
    /missing or insufficient permissions|permission_denied|unauthorized|admin sign-in required/i.test(msg)
  );
}

/**
 * Pure, dependency-injected batch executor used by `bulkPublishAdminProducts`.
 * Commits bounded chunks via `commitBatch`; if a non-permission error occurs in a chunk,
 * falls back to `commitSingle` so valid docs still publish and failing docs are reported.
 */
export async function executeBulkPublishBatches(params: {
  targets: readonly BulkPublishTargetItem[];
  batchSize?: number;
  isAuthorized: boolean;
  commitBatch: (chunk: readonly BulkPublishTargetItem[]) => Promise<void>;
  commitSingle: (item: BulkPublishTargetItem) => Promise<void>;
  onProgress?: (done: number, total: number) => void;
}): Promise<BulkPublishExecutionResult> {
  if (!params.isAuthorized) {
    throw new Error('Verified administrator sign-in required to publish products.');
  }

  const seen = new Set<string>();
  const uniqueTargets: BulkPublishTargetItem[] = [];
  for (const t of params.targets) {
    const cleanId = t.productId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
    if (!cleanId || seen.has(cleanId)) continue;
    seen.add(cleanId);
    uniqueTargets.push({ productId: cleanId, name: t.name.trim() || cleanId });
  }

  if (uniqueTargets.length === 0) {
    return {
      requestedCount: 0,
      publishedIds: [],
      failed: [],
      batchCount: 0,
      unauthorized: false,
    };
  }

  const chunks = chunkForFirestoreBatch(uniqueTargets, params.batchSize);
  const publishedIds: string[] = [];
  const failed: Array<{ productId: string; name: string; error: string }> = [];
  let processed = 0;
  let batchCount = 0;

  for (let chunkIdx = 0; chunkIdx < chunks.length; chunkIdx += 1) {
    const chunk = chunks[chunkIdx];
    try {
      await params.commitBatch(chunk);
      batchCount += 1;
      for (const item of chunk) {
        publishedIds.push(item.productId);
      }
      processed += chunk.length;
      params.onProgress?.(processed, uniqueTargets.length);
    } catch (batchErr) {
      if (isPermissionDeniedError(batchErr)) {
        const msg =
          batchErr instanceof Error
            ? batchErr.message
            : 'Administrator permission denied by Firestore security rules.';
        for (let r = chunkIdx; r < chunks.length; r += 1) {
          for (const rem of chunks[r]) {
            failed.push({ productId: rem.productId, name: rem.name, error: msg });
          }
        }
        return {
          requestedCount: uniqueTargets.length,
          publishedIds,
          failed,
          batchCount,
          unauthorized: true,
          abortedReason: msg,
        };
      }

      for (const item of chunk) {
        try {
          await params.commitSingle(item);
          publishedIds.push(item.productId);
        } catch (docErr) {
          if (isPermissionDeniedError(docErr)) {
            const msg =
              docErr instanceof Error
                ? docErr.message
                : 'Administrator permission denied by Firestore security rules.';
            failed.push({ productId: item.productId, name: item.name, error: msg });
            return {
              requestedCount: uniqueTargets.length,
              publishedIds,
              failed,
              batchCount,
              unauthorized: true,
              abortedReason: msg,
            };
          }
          const msg =
            docErr instanceof Error ? docErr.message : 'Unable to update product publication status.';
          failed.push({ productId: item.productId, name: item.name, error: msg });
        }
        processed += 1;
        params.onProgress?.(processed, uniqueTargets.length);
      }
      batchCount += 1;
    }
  }

  return {
    requestedCount: uniqueTargets.length,
    publishedIds,
    failed,
    batchCount,
    unauthorized: false,
  };
}
