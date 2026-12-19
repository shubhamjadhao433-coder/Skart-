import type { SupplierProductDto } from './types';
import { SupplierIntegrationError, normalizeSupplierError, type ApiLogDraft } from './errors';

export interface ExistingSupplierProductRef {
  supplierProductId: string;
  supplierId: string;
  externalProductId: string;
  externalVariantId: string;
  supplierSKU: string;
  purchaseCost: number;
  currency: 'INR' | 'USD';
}

export interface ExistingSkartProductPriceRef {
  skartProductId: string;
  sellingPrice: number;
}

export interface SyncProductPlanItem {
  action: 'import_new' | 'update_existing' | 'skip_duplicate' | 'mark_unavailable';
  supplierProductId: string;
  skartProductId?: string;
  externalProductId: string;
  supplierSKU: string;
  previousCost?: number;
  newCost: number;
  currency: 'INR' | 'USD';
  /** Invariant: SKART sellingPrice is NEVER overwritten automatically during supplier sync. */
  sellingPricePreserved: true;
  costChanged: boolean;
  totalStock: number;
  variantsMapped: Array<{
    externalVariantId: string;
    supplierSku: string;
    skartSku: string;
    color: string;
    size: string;
    stockQuantity: number;
  }>;
  reason?: string;
}

export interface ProductSyncResult {
  supplierId: string;
  importedCount: number;
  updatedCount: number;
  skippedDuplicateCount: number;
  unavailableCount: number;
  costChangedCount: number;
  items: SyncProductPlanItem[];
  inventoryUpdates: Array<{
    skartProductId: string;
    supplierId: string;
    supplierSKU: string;
    availableQuantity: number;
    lastUpdatedAt: string;
  }>;
  errorLogs: ApiLogDraft[];
  syncedAt: string;
}

export function validateSupplierProductPayload(
  supplierId: string,
  raw: unknown
): SupplierProductDto {
  if (!raw || typeof raw !== 'object') {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId,
      operation: 'getProducts',
      message: 'Supplier product payload must be a non-null object.',
    });
  }
  const obj = raw as Partial<SupplierProductDto>;
  if (typeof obj.supplierProductId !== 'string' || !obj.supplierProductId.trim()) {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId,
      operation: 'getProducts',
      message: 'Missing required supplierProductId in supplier response.',
    });
  }
  if (typeof obj.title !== 'string' || obj.title.trim().length < 2) {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId,
      operation: 'getProducts',
      message: `Product ${obj.supplierProductId} is missing a valid title.`,
    });
  }
  if (typeof obj.purchaseCost !== 'number' || !Number.isFinite(obj.purchaseCost) || obj.purchaseCost < 0) {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId,
      operation: 'getProducts',
      message: `Product ${obj.supplierProductId} returned an invalid purchaseCost.`,
    });
  }
  if (!Array.isArray(obj.variants)) {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId,
      operation: 'getProducts',
      message: `Product ${obj.supplierProductId} is missing variants array.`,
    });
  }
  return obj as SupplierProductDto;
}

/**
 * Pure, deterministic product & inventory synchronization planner.
 * - Prevents duplicate imports (by supplierId + externalProductId AND intra-batch duplicates).
 * - Maps product variants & SKUs consistently.
 * - Updates stock & purchase cost while NEVER overwriting SKART selling prices.
 * - Flags unavailable / out-of-stock products cleanly.
 * - Captures malformed responses into structured error logs.
 */
export function planProductSync(input: {
  supplierId: string;
  incomingRawProducts: unknown[];
  existingSupplierProducts: ExistingSupplierProductRef[];
  existingProductMappings: Array<{
    skartProductId: string;
    supplierId: string;
    supplierProductId: string;
    isActive: boolean;
  }>;
  existingSkartProducts: ExistingSkartProductPriceRef[];
  nowIso?: string;
}): ProductSyncResult {
  const syncedAt = input.nowIso ?? new Date().toISOString();
  const seenExternalInBatch = new Set<string>();
  const existingByExternal = new Map(
    input.existingSupplierProducts
      .filter((sp) => sp.supplierId === input.supplierId)
      .map((sp) => [sp.externalProductId, sp])
  );
  const mappingBySpId = new Map(
    input.existingProductMappings
      .filter((m) => m.supplierId === input.supplierId)
      .map((m) => [m.supplierProductId, m])
  );
  const skartProductSet = new Set(input.existingSkartProducts.map((p) => p.skartProductId));

  const items: SyncProductPlanItem[] = [];
  const inventoryUpdates: ProductSyncResult['inventoryUpdates'] = [];
  const errorLogs: ApiLogDraft[] = [];

  let importedCount = 0;
  let updatedCount = 0;
  let skippedDuplicateCount = 0;
  let unavailableCount = 0;
  let costChangedCount = 0;

  for (const raw of input.incomingRawProducts) {
    let dto: SupplierProductDto;
    try {
      dto = validateSupplierProductPayload(input.supplierId, raw);
    } catch (err) {
      errorLogs.push(normalizeSupplierError(err, input.supplierId, 'syncProducts'));
      continue;
    }

    const externalKey = `${input.supplierId}::${dto.supplierProductId}`;
    if (seenExternalInBatch.has(externalKey)) {
      skippedDuplicateCount += 1;
      items.push({
        action: 'skip_duplicate',
        supplierProductId: `sp_${input.supplierId}_${dto.supplierProductId}`,
        externalProductId: dto.supplierProductId,
        supplierSKU: dto.variants[0]?.supplierSku ?? dto.supplierProductId,
        newCost: dto.purchaseCost,
        currency: dto.currency,
        sellingPricePreserved: true,
        costChanged: false,
        totalStock: 0,
        variantsMapped: [],
        reason: 'Duplicate external product ID within the same sync batch.',
      });
      continue;
    }
    seenExternalInBatch.add(externalKey);

    const existingSp = existingByExternal.get(dto.supplierProductId);
    const spId = existingSp?.supplierProductId ?? `sp_${input.supplierId}_${dto.supplierProductId}`;
    const mapped = mappingBySpId.get(spId);
    const validSkartId =
      mapped && skartProductSet.has(mapped.skartProductId) ? mapped.skartProductId : undefined;

    const totalStock = dto.variants.reduce(
      (sum, v) => sum + (Number.isFinite(v.stockQuantity) && v.stockQuantity > 0 ? Math.floor(v.stockQuantity) : 0),
      0
    );

    const variantsMapped = dto.variants.map((v) => ({
      externalVariantId: v.supplierVariantId,
      supplierSku: v.supplierSku,
      skartSku: `${validSkartId ?? dto.supplierProductId}-${v.color}-${v.size}`
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '-'),
      color: v.color,
      size: v.size,
      stockQuantity: Math.max(0, Math.floor(v.stockQuantity || 0)),
    }));

    const costChanged = existingSp ? existingSp.purchaseCost !== dto.purchaseCost : false;
    if (costChanged) costChangedCount += 1;

    if (totalStock <= 0) {
      unavailableCount += 1;
      items.push({
        action: 'mark_unavailable',
        supplierProductId: spId,
        skartProductId: validSkartId,
        externalProductId: dto.supplierProductId,
        supplierSKU: dto.variants[0]?.supplierSku ?? dto.supplierProductId,
        previousCost: existingSp?.purchaseCost,
        newCost: dto.purchaseCost,
        currency: dto.currency,
        sellingPricePreserved: true,
        costChanged,
        totalStock: 0,
        variantsMapped,
        reason: 'Supplier reported zero available inventory across all variants.',
      });
      if (validSkartId) {
        inventoryUpdates.push({
          skartProductId: validSkartId,
          supplierId: input.supplierId,
          supplierSKU: dto.variants[0]?.supplierSku ?? dto.supplierProductId,
          availableQuantity: 0,
          lastUpdatedAt: syncedAt,
        });
      }
      continue;
    }

    if (existingSp) {
      updatedCount += 1;
      items.push({
        action: 'update_existing',
        supplierProductId: spId,
        skartProductId: validSkartId,
        externalProductId: dto.supplierProductId,
        supplierSKU: dto.variants[0]?.supplierSku ?? existingSp.supplierSKU,
        previousCost: existingSp.purchaseCost,
        newCost: dto.purchaseCost,
        currency: dto.currency,
        sellingPricePreserved: true,
        costChanged,
        totalStock,
        variantsMapped,
        reason: costChanged
          ? 'Supplier cost updated; SKART selling price preserved for admin margin review.'
          : 'Inventory synchronized cleanly.',
      });
    } else {
      importedCount += 1;
      items.push({
        action: 'import_new',
        supplierProductId: spId,
        skartProductId: validSkartId,
        externalProductId: dto.supplierProductId,
        supplierSKU: dto.variants[0]?.supplierSku ?? dto.supplierProductId,
        newCost: dto.purchaseCost,
        currency: dto.currency,
        sellingPricePreserved: true,
        costChanged: false,
        totalStock,
        variantsMapped,
      });
    }

    if (validSkartId) {
      inventoryUpdates.push({
        skartProductId: validSkartId,
        supplierId: input.supplierId,
        supplierSKU: dto.variants[0]?.supplierSku ?? dto.supplierProductId,
        availableQuantity: totalStock,
        lastUpdatedAt: syncedAt,
      });
    }
  }

  return {
    supplierId: input.supplierId,
    importedCount,
    updatedCount,
    skippedDuplicateCount,
    unavailableCount,
    costChangedCount,
    items,
    inventoryUpdates,
    errorLogs,
    syncedAt,
  };
}
