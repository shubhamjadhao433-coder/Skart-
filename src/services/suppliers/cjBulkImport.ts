import type {
  CjShippingVerificationStatus,
  InventoryAvailabilityStatus,
} from './cjDropshippingClient.ts';
import type { CjImportStatus, ProductPublicationStatus } from './cjProductImport.ts';
import {
  computeLandedPricingBreakdown,
  convertUsdToInr,
  isValidExchangeRate,
} from '../currencyConversionService.ts';

/**
 * Pure, deterministic Bulk Category Product Import & Publishing Engine.
 *
 * SAFETY INVARIANTS:
 *  - Never assumes every CJ category contains 100 products (uses actual totalPages/totalRecords).
 *  - Never creates duplicate products or variants (deduplicates by supplierId + externalProductId).
 *  - Never treats UNKNOWN stock or UNKNOWN shipping as available for publishing.
 *  - Never auto-publishes imported products (all bulk imports save as DRAFT, isActive: false).
 *  - Never exposes supplierCost to customers.
 *  - Never launches unlimited parallel requests (strict batchSize 1..2 + backoff + pause/resume).
 */

export const SKART_BULK_CATEGORIES = [
  { id: 'fashion', label: 'Fashion' },
  { id: 'electronics', label: 'Electronics' },
  { id: 'beauty', label: 'Beauty' },
  { id: 'home-kitchen', label: 'Home & Kitchen' },
  { id: 'shoes', label: 'Shoes' },
  { id: 'toys', label: 'Toys' },
  { id: 'lifestyle', label: 'Lifestyle' },
] as const;

export type SkartBulkCategoryId = (typeof SKART_BULK_CATEGORIES)[number]['id'];

export const CJ_MAX_PAGE_SIZE = 50; // Match server route validated max (size <= 50)
export const BULK_MAX_AUTO_ITEMS = 1000; // Per-batch safety cap protecting CJ points budget (resumable across batches for 23,000+ catalogues)
export const BULK_MAX_AUTO_PAGES = 20;

export interface PaginationPlan {
  requestedQty: number | 'all';
  startPage: number;
  pageSize: number;
  pagesToFetch: number[];
  effectiveCap: number;
  estimatedApiPoints: number;
  truncatedBySafetyCap: boolean;
}

/**
 * Computes an official paginated CJ listV2 fetch plan respecting documented limits
 * and real totalRecords/totalPages returned by CJ API.
 * Supports `startPage` so 23,000+ catalogues can be discovered across resumable batches.
 */
export function computeBulkPaginationPlan(input: {
  targetQty: number | 'all';
  startPage?: number;
  pageSize?: number;
  knownTotalRecords?: number | null;
  knownTotalPages?: number | null;
  pointsPerPage?: number;
}): PaginationPlan {
  const startPage = Math.max(1, Math.min(1000, Math.floor(input.startPage ?? 1)));
  const pageSize = Math.max(1, Math.min(CJ_MAX_PAGE_SIZE, Math.floor(input.pageSize ?? CJ_MAX_PAGE_SIZE)));
  const pointsPerPage = Math.max(0, Math.floor(input.pointsPerPage ?? 50));

  const maxItemsAllowed =
    input.targetQty === 'all'
      ? BULK_MAX_AUTO_ITEMS
      : Math.max(1, Math.min(BULK_MAX_AUTO_ITEMS, Math.floor(input.targetQty)));

  const offsetItems = (startPage - 1) * pageSize;
  const remainingRecords =
    typeof input.knownTotalRecords === 'number' && Number.isFinite(input.knownTotalRecords) && input.knownTotalRecords >= 0
      ? Math.max(0, Math.floor(input.knownTotalRecords) - offsetItems)
      : maxItemsAllowed;

  const recordsBound = Math.min(maxItemsAllowed, remainingRecords);
  const neededPages = recordsBound === 0 ? 0 : Math.ceil(recordsBound / pageSize);

  const remainingPages =
    typeof input.knownTotalPages === 'number' && Number.isFinite(input.knownTotalPages) && input.knownTotalPages >= 0
      ? Math.max(0, Math.floor(input.knownTotalPages) - (startPage - 1))
      : neededPages;

  const pagesBound = Math.min(neededPages, remainingPages);
  const finalPageCount = Math.min(pagesBound, BULK_MAX_AUTO_PAGES);
  const truncatedBySafetyCap =
    (input.targetQty === 'all' &&
      ((typeof input.knownTotalRecords === 'number' && remainingRecords > BULK_MAX_AUTO_ITEMS) ||
        (typeof input.knownTotalPages === 'number' && remainingPages > BULK_MAX_AUTO_PAGES))) ||
    (typeof input.targetQty === 'number' && input.targetQty > BULK_MAX_AUTO_ITEMS);

  const pagesToFetch = Array.from({ length: finalPageCount }, (_, idx) => startPage + idx);
  return {
    requestedQty: input.targetQty,
    startPage,
    pageSize,
    pagesToFetch,
    effectiveCap: recordsBound,
    estimatedApiPoints: pagesToFetch.length * pointsPerPage,
    truncatedBySafetyCap,
  };
}

export type BulkPricingMode = 'percentage' | 'fixed' | 'manual';

export interface BulkPricingConfig {
  mode: BulkPricingMode;
  /** Admin-configured USD -> INR exchange rate (explicitly labelled; never hidden). */
  usdToInrRate: number;
  /** Percentage markup applied on top of converted base cost (e.g. 60 = +60%). */
  percentageMarkup: number;
  /** Fixed INR markup added on top of converted base cost (e.g. 400 = +₹400). */
  fixedMarkupInr: number;
  /** Optional shipping estimate in INR included when computing landed cost. */
  shippingCostInr?: number;
  /** Optional handling/other costs in INR included when computing landed cost. */
  otherCostsInr?: number;
  /** Optional MRP compare-at buffer above selling price (e.g. 25 = +25% MRP). */
  compareAtBufferPct: number;
  /** Round selling price cleanly to nearest *9 (e.g. 1249) when >= 100. */
  roundToNine: boolean;
}

export interface ComputedBulkPrice {
  valid: boolean;
  fxRateValid: boolean;
  originalSupplierCostUsd: number | null;
  baseCostInr: number | null;
  shippingCostInr: number;
  otherCostsInr: number;
  totalLandedCostInr: number | null;
  sellingPrice: number;
  compareAtPrice: number;
  estimatedMarginPct: number | null;
  estimatedProfitInr: number | null;
  reason?: string;
}

export function roundPriceToNine(amount: number): number {
  const rounded = Math.ceil(amount);
  if (rounded < 100) return Math.max(0, rounded);
  const rem = rounded % 10;
  return rem === 9 ? rounded : rounded + ((9 - rem + 10) % 10);
}

/**
 * Computes candidate INR selling price & compare-at price for admin preview/application.
 * NEVER auto-copies supplierCost USD directly as INR sellingPrice.
 * Blocks automatic pricing cleanly when exchange rate is missing or invalid.
 */
export function computeBulkSellingPrice(input: {
  supplierCostUsd: number | null;
  config: BulkPricingConfig;
  existingSellingPrice?: number;
  manualSellingPrice?: number | null;
  manualCompareAtPrice?: number | null;
  shippingCostInr?: number | null;
  otherCostsInr?: number | null;
}): ComputedBulkPrice {
  const fxValid = isValidExchangeRate(input.config.usdToInrRate);
  const shipInr = Math.max(
    0,
    Number(input.shippingCostInr ?? input.config.shippingCostInr ?? 0) || 0
  );
  const otherInr = Math.max(
    0,
    Number(input.otherCostsInr ?? input.config.otherCostsInr ?? 0) || 0
  );
  const landed = computeLandedPricingBreakdown({
    supplierCost: input.supplierCostUsd,
    supplierCurrency: 'USD',
    usdToInrRate: fxValid ? input.config.usdToInrRate : null,
    shippingCostInr: shipInr,
    otherCostsInr: otherInr,
  });

  const baseCostInr = landed.convertedSupplierCostInr;
  const totalLandedCostInr = landed.totalLandedCostInr;
  const hasValidCost =
    fxValid &&
    typeof input.supplierCostUsd === 'number' &&
    Number.isFinite(input.supplierCostUsd) &&
    input.supplierCostUsd > 0 &&
    baseCostInr !== null &&
    totalLandedCostInr !== null;

  const bufferPct = Number.isFinite(input.config.compareAtBufferPct)
    ? Math.max(0, Math.min(300, input.config.compareAtBufferPct))
    : 0;

  let sellingPrice = 0;

  if (
    typeof input.manualSellingPrice === 'number' &&
    Number.isFinite(input.manualSellingPrice) &&
    input.manualSellingPrice > 0
  ) {
    sellingPrice = Math.round(input.manualSellingPrice);
  } else if (input.config.mode === 'manual') {
    sellingPrice =
      typeof input.existingSellingPrice === 'number' && input.existingSellingPrice > 0
        ? Math.round(input.existingSellingPrice)
        : 0;
  } else if (!hasValidCost || totalLandedCostInr === null) {
    return {
      valid: false,
      fxRateValid: fxValid,
      originalSupplierCostUsd: landed.originalSupplierCostUsd,
      baseCostInr: null,
      shippingCostInr: shipInr,
      otherCostsInr: otherInr,
      totalLandedCostInr: null,
      sellingPrice:
        input.existingSellingPrice && input.existingSellingPrice > 0
          ? Math.round(input.existingSellingPrice)
          : 0,
      compareAtPrice: 0,
      estimatedMarginPct: null,
      estimatedProfitInr: null,
      reason:
        landed.blockReason ||
        'Valid supplier cost (USD) and USD→INR rate required for markup calculation.',
    };
  } else if (input.config.mode === 'percentage') {
    const pct = Math.max(0, Math.min(1000, Number(input.config.percentageMarkup) || 0));
    const raw = totalLandedCostInr * (1 + pct / 100);
    sellingPrice = input.config.roundToNine ? roundPriceToNine(raw) : Math.ceil(raw);
  } else {
    const fixed = Math.max(0, Number(input.config.fixedMarkupInr) || 0);
    const raw = totalLandedCostInr + fixed;
    sellingPrice = input.config.roundToNine ? roundPriceToNine(raw) : Math.ceil(raw);
  }

  if (sellingPrice <= 0) {
    return {
      valid: false,
      fxRateValid: fxValid,
      originalSupplierCostUsd: landed.originalSupplierCostUsd,
      baseCostInr,
      shippingCostInr: shipInr,
      otherCostsInr: otherInr,
      totalLandedCostInr,
      sellingPrice: 0,
      compareAtPrice: 0,
      estimatedMarginPct: null,
      estimatedProfitInr: null,
      reason: 'Selling price must be greater than ₹0.',
    };
  }

  let compareAtPrice =
    typeof input.manualCompareAtPrice === 'number' &&
    Number.isFinite(input.manualCompareAtPrice) &&
    input.manualCompareAtPrice >= sellingPrice
      ? Math.round(input.manualCompareAtPrice)
      : bufferPct > 0
        ? input.config.roundToNine
          ? roundPriceToNine(sellingPrice * (1 + bufferPct / 100))
          : Math.ceil(sellingPrice * (1 + bufferPct / 100))
        : sellingPrice;

  if (compareAtPrice < sellingPrice) compareAtPrice = sellingPrice;

  const estimatedProfitInr =
    totalLandedCostInr !== null
      ? Math.round((sellingPrice - totalLandedCostInr) * 100) / 100
      : null;
  const estimatedMarginPct =
    totalLandedCostInr !== null && sellingPrice > 0
      ? Math.round(((sellingPrice - totalLandedCostInr) / sellingPrice) * 1000) / 10
      : null;

  return {
    valid: true,
    fxRateValid: fxValid,
    originalSupplierCostUsd: landed.originalSupplierCostUsd,
    baseCostInr,
    shippingCostInr: shipInr,
    otherCostsInr: otherInr,
    totalLandedCostInr,
    sellingPrice,
    compareAtPrice,
    estimatedMarginPct,
    estimatedProfitInr,
  };
}

export interface BulkPublishValidationInput {
  name: string;
  description?: string;
  imageUrls: string[];
  mappedSkartCategoryId: string;
  validSkartCategoryIds?: ReadonlySet<string>;
  variantCount: number;
  activeVariantCount: number;
  supplierLinked: boolean;
  inventoryStatus: InventoryAvailabilityStatus;
  verifiedStock: number | null;
  shippingStatus: CjShippingVerificationStatus;
  shippingDestinationCountry?: string | null;
  sellingPrice: number;
  compareAtPrice: number;
  supplierCostUsd: number | null;
  usdToInrRate?: number;
  requirePositiveMargin?: boolean;
}

export interface BulkPublishValidationResult {
  eligible: boolean;
  blockers: string[];
  missingCategoryMapping: boolean;
  invalidProductData: boolean;
  stockUnavailable: boolean;
  shippingUnavailable: boolean;
  pricingInvalid: boolean;
}

/**
 * Strict 7-gate bulk publish validator.
 * UNKNOWN stock or UNKNOWN shipping is NEVER treated as available.
 */
export function evaluateBulkPublishEligibility(
  input: BulkPublishValidationInput
): BulkPublishValidationResult {
  const blockers: string[] = [];
  let missingCategoryMapping = false;
  let invalidProductData = false;
  let stockUnavailable = false;
  let shippingUnavailable = false;
  let pricingInvalid = false;

  // 1. Required product info
  if (!input.name || input.name.trim().length < 2) {
    blockers.push('Missing valid product name.');
    invalidProductData = true;
  }

  // 2. Valid images
  const hasValidImage = input.imageUrls.some(
    (u) => typeof u === 'string' && /^https:\/\//i.test(u.trim())
  );
  if (!hasValidImage) {
    blockers.push('Missing valid HTTPS product image.');
    invalidProductData = true;
  }

  // 3. Category mapping
  const cat = (input.mappedSkartCategoryId ?? '').trim();
  if (!cat || (input.validSkartCategoryIds && input.validSkartCategoryIds.size > 0 && !input.validSkartCategoryIds.has(cat))) {
    blockers.push('Missing valid SKART category mapping.');
    missingCategoryMapping = true;
  }

  // 4. Variant info
  if (input.supplierLinked && input.variantCount === 0) {
    blockers.push('No CJ variant records retrieved.');
    invalidProductData = true;
  } else if (input.supplierLinked && input.activeVariantCount === 0) {
    blockers.push('At least one active variant is required.');
    invalidProductData = true;
  }

  // 5. Verified inventory (UNKNOWN / OUT_OF_STOCK strictly blocked)
  const stockOk =
    (input.inventoryStatus === 'IN_STOCK' || input.inventoryStatus === 'LOW_STOCK') &&
    typeof input.verifiedStock === 'number' &&
    input.verifiedStock > 0;
  if (!stockOk) {
    blockers.push(
      input.inventoryStatus === 'OUT_OF_STOCK'
        ? 'Verified inventory is out of stock.'
        : 'Inventory is unverified (UNKNOWN) — verify stock before publishing.'
    );
    stockUnavailable = true;
  }

  // 6. Verified India shipping eligibility (UNKNOWN / UNAVAILABLE / EXPIRED strictly blocked)
  const destOk = !input.shippingDestinationCountry || input.shippingDestinationCountry.toUpperCase() === 'IN';
  const shipOk = input.shippingStatus === 'SHIPPING_AVAILABLE' && destOk;
  if (!shipOk) {
    blockers.push(
      input.shippingStatus === 'SHIPPING_UNAVAILABLE'
        ? 'Shipping to India (IN) is unavailable.'
        : input.shippingStatus === 'QUOTE_EXPIRED'
          ? 'India shipping quote expired — refresh before publishing.'
          : 'India shipping eligibility is unverified — check Phase 5E shipping before publishing.'
    );
    shippingUnavailable = true;
  }

  // 7. Selling price & margin
  if (!Number.isFinite(input.sellingPrice) || input.sellingPrice <= 0) {
    blockers.push('Selling price must be greater than ₹0.');
    pricingInvalid = true;
  } else if (!Number.isFinite(input.compareAtPrice) || input.compareAtPrice < input.sellingPrice) {
    blockers.push('Compare-at price must be greater than or equal to selling price.');
    pricingInvalid = true;
  } else if (
    input.requirePositiveMargin !== false &&
    typeof input.supplierCostUsd === 'number' &&
    input.supplierCostUsd > 0
  ) {
    const conv = convertUsdToInr(input.supplierCostUsd, input.usdToInrRate, 2);
    if (!conv.ok || conv.inrAmount === null) {
      blockers.push(
        conv.error || 'Configure a valid USD→INR exchange rate before validating margin.'
      );
      pricingInvalid = true;
    } else if (input.sellingPrice <= conv.inrAmount) {
      blockers.push(
        `Selling price (₹${input.sellingPrice}) does not exceed converted cost (₹${Math.ceil(conv.inrAmount)}).`
      );
      pricingInvalid = true;
    }
  }

  return {
    eligible: blockers.length === 0,
    blockers,
    missingCategoryMapping,
    invalidProductData,
    stockUnavailable,
    shippingUnavailable,
    pricingInvalid,
  };
}

export interface BulkItemProgressRow {
  cjProductId: string;
  importStatus: CjImportStatus | 'NOT_IMPORTED' | 'IMPORTED';
  publicationStatus?: ProductPublicationStatus | null;
  validation?: BulkPublishValidationResult;
  missingCategoryMapping?: boolean;
  invalidProductData?: boolean;
  missingImages?: boolean;
  unknownInventory?: boolean;
}

export interface BulkProgressSummary {
  totalDiscovered: number;
  totalImported: number;
  importPending: number;
  importSuccessful: number;
  successfullyImported: number;
  alreadyImported: number;
  failedImports: number;
  importFailed: number;
  missingImages: number;
  missingCategoryMappings: number;
  invalidProductData: number;
  invalidPricing: number;
  unknownInventory: number;
  stockUnavailable: number;
  indiaShippingUnavailable: number;
  shippingUnavailable: number;
  readyToPublish: number;
  publishedProducts: number;
  progressPct: number;
}

export function summarizeBulkProgress(rows: BulkItemProgressRow[]): BulkProgressSummary {
  const s: BulkProgressSummary = {
    totalDiscovered: rows.length,
    totalImported: 0,
    importPending: 0,
    importSuccessful: 0,
    successfullyImported: 0,
    alreadyImported: 0,
    failedImports: 0,
    importFailed: 0,
    missingImages: 0,
    missingCategoryMappings: 0,
    invalidProductData: 0,
    invalidPricing: 0,
    unknownInventory: 0,
    stockUnavailable: 0,
    indiaShippingUnavailable: 0,
    shippingUnavailable: 0,
    readyToPublish: 0,
    publishedProducts: 0,
    progressPct: 0,
  };

  for (const r of rows) {
    if (r.importStatus === 'IMPORTED_DRAFT' || r.importStatus === 'NEEDS_ADMIN_REVIEW' || r.importStatus === 'IMPORTED') {
      s.successfullyImported += 1;
      s.importSuccessful += 1;
    } else if (r.importStatus === 'ALREADY_IMPORTED') {
      s.alreadyImported += 1;
    } else if (r.importStatus === 'IMPORT_FAILED') {
      s.failedImports += 1;
      s.importFailed += 1;
    } else if (r.importStatus === 'NOT_IMPORTED' || r.importStatus === 'IMPORTING') {
      s.importPending += 1;
    }

    if (r.missingImages) {
      s.missingImages += 1;
    }
    if (r.importStatus === 'NEEDS_CATEGORY_MAPPING' || r.missingCategoryMapping || r.validation?.missingCategoryMapping) {
      s.missingCategoryMappings += 1;
    }
    if (r.invalidProductData || r.validation?.invalidProductData) {
      s.invalidProductData += 1;
    }
    if (r.validation?.pricingInvalid) {
      s.invalidPricing += 1;
    }
    if (r.unknownInventory) {
      s.unknownInventory += 1;
    } else if (r.validation?.stockUnavailable && r.validation.blockers.some((b) => /UNKNOWN/i.test(b))) {
      s.unknownInventory += 1;
    }
    if (r.validation?.stockUnavailable) {
      s.stockUnavailable += 1;
    }
    if (r.validation?.shippingUnavailable) {
      s.shippingUnavailable += 1;
      s.indiaShippingUnavailable += 1;
    }
    if (r.publicationStatus === 'PUBLISHED') {
      s.publishedProducts += 1;
    } else if (r.validation?.eligible) {
      s.readyToPublish += 1;
    }
  }

  s.totalImported = s.successfullyImported + s.alreadyImported;
  const terminalProcessed =
    s.successfullyImported +
    s.alreadyImported +
    s.failedImports +
    rows.filter((r) => r.importStatus === 'NEEDS_CATEGORY_MAPPING').length;
  s.progressPct =
    s.totalDiscovered > 0 ? Math.min(100, Math.round((terminalProcessed / s.totalDiscovered) * 100)) : 0;

  return s;
}

export type BulkImportActionMode =
  | 'selected'
  | 'eligible'
  | 'first100'
  | 'batch500'
  | 'batch1000'
  | 'entire_category'
  | 'resume_failed'
  | 'resume_pending';

export interface QueueCandidateRow {
  cjProductId: string;
  alreadyExists: boolean;
  hasCategoryMapping: boolean;
  importStatus: CjImportStatus | 'NOT_IMPORTED' | 'IMPORTED';
}

export function selectBulkImportQueueTargets<T extends QueueCandidateRow>(
  rows: T[],
  mode: BulkImportActionMode,
  selectedIds: Record<string, boolean>
): T[] {
  if (mode === 'resume_failed') {
    return rows.filter((r) => r.importStatus === 'IMPORT_FAILED');
  }
  if (mode === 'resume_pending') {
    return rows.filter(
      (r) =>
        !r.alreadyExists &&
        (r.importStatus === 'NOT_IMPORTED' || r.importStatus === 'IMPORT_FAILED' || r.importStatus === 'IMPORTING')
    );
  }
  if (mode === 'selected') {
    return rows.filter((r) => Boolean(selectedIds[r.cjProductId]));
  }
  if (mode === 'eligible') {
    return rows.filter((r) => !r.alreadyExists && r.hasCategoryMapping);
  }
  if (mode === 'entire_category') {
    return rows.filter((r) => !r.alreadyExists).slice(0, BULK_MAX_AUTO_ITEMS);
  }
  const limit = mode === 'first100' ? 100 : mode === 'batch500' ? 500 : BULK_MAX_AUTO_ITEMS;
  return rows.filter((r) => !r.alreadyExists).slice(0, limit);
}

export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  opts: {
    maxRetries?: number;
    baseDelayMs?: number;
    shouldRetry?: (err: unknown) => boolean;
    sleepFn?: (ms: number) => Promise<void>;
  } = {}
): Promise<T> {
  const maxRetries = Math.max(0, Math.min(5, opts.maxRetries ?? 2));
  const baseDelayMs = Math.max(0, opts.baseDelayMs ?? 1200);
  const sleepFn = opts.sleepFn ?? ((ms: number) => new Promise<void>((res) => setTimeout(res, ms)));
  const shouldRetry =
    opts.shouldRetry ??
    ((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      return /429|rate limit|timeout|503|502|unavailable|network/i.test(msg);
    });

  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= maxRetries || !shouldRetry(err)) {
        throw err;
      }
      const delay = baseDelayMs * Math.pow(2, attempt);
      attempt += 1;
      await sleepFn(delay);
    }
  }
}

export interface ControlledBatchOptions<T> {
  batchSize?: number;
  delayBetweenItemsMs?: number;
  shouldStop?: () => boolean;
  waitIfPaused?: () => Promise<boolean>; // returns false if cancelled while paused
  sleepFn?: (ms: number) => Promise<void>;
  onItem: (item: T, index: number) => Promise<void>;
}

/**
 * Executes items strictly in controlled small batches (max concurrency 1..3),
 * never firing unlimited parallel requests. Supports pause & abort cleanly.
 */
export async function runControlledBatch<T>(
  items: T[],
  opts: ControlledBatchOptions<T>
): Promise<{ processedCount: number; aborted: boolean }> {
  const batchSize = Math.max(1, Math.min(3, Math.floor(opts.batchSize ?? 1)));
  const delayMs = Math.max(0, opts.delayBetweenItemsMs ?? 250);
  const sleepFn = opts.sleepFn ?? ((ms: number) => new Promise<void>((res) => setTimeout(res, ms)));
  let processedCount = 0;

  for (let i = 0; i < items.length; i += batchSize) {
    if (opts.shouldStop?.()) {
      return { processedCount, aborted: true };
    }
    if (opts.waitIfPaused) {
      const proceed = await opts.waitIfPaused();
      if (!proceed) return { processedCount, aborted: true };
    }

    const slice = items.slice(i, i + batchSize);
    await Promise.all(
      slice.map(async (item, offset) => {
        await opts.onItem(item, i + offset);
      })
    );
    processedCount += slice.length;

    if (i + batchSize < items.length && delayMs > 0) {
      await sleepFn(delayMs);
    }
  }

  return { processedCount, aborted: false };
}

export type BulkJobLifecycleStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'stopped'
  | 'completed'
  | 'error';

export interface BulkJobCheckpoint {
  version: 1;
  skartCategoryId: SkartBulkCategoryId | 'all';
  savedAtIso: string;
  targetQty: number | 'all';
  totalPagesDiscovered: number;
  lastCompletedPage: number;
  discoveredProductIds: string[];
  importedProductIds: string[];
  skippedProductIds: string[];
  failedProductIds: string[];
  pricingConfig: BulkPricingConfig;
  // Optional Phase 6 resumable metadata (backward-compatible with v1 tests)
  jobStatus?: BulkJobLifecycleStatus;
  browseScope?: 'category' | 'all_categories';
  cjCategoryId?: string;
  searchKeyWord?: string;
  startSellPrice?: number | null;
  endSellPrice?: number | null;
  totalRecordsReported?: number;
  variantsImportedCount?: number;
  imagesSavedCount?: number;
  apiPointsConsumed?: number;
}

export const BULK_CHECKPOINT_KEY_PREFIX = 'skart_cj_bulk_checkpoint_v1_';

export function getBulkCheckpointKey(categoryId: string): string {
  return `${BULK_CHECKPOINT_KEY_PREFIX}${categoryId.replace(/[^a-z0-9_-]/gi, '').toLowerCase()}`;
}

export function saveBulkCheckpoint(
  checkpoint: BulkJobCheckpoint,
  storage?: Pick<Storage, 'setItem'>
): void {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!target) return;
  try {
    target.setItem(getBulkCheckpointKey(checkpoint.skartCategoryId), JSON.stringify(checkpoint));
  } catch {
    // Ignore quota errors cleanly
  }
}

export function loadBulkCheckpoint(
  categoryId: string,
  storage?: Pick<Storage, 'getItem'>
): BulkJobCheckpoint | null {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!target) return null;
  try {
    const raw = target.getItem(getBulkCheckpointKey(categoryId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BulkJobCheckpoint;
    if (parsed?.version !== 1 || !Array.isArray(parsed.discoveredProductIds)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearBulkCheckpoint(
  categoryId: string,
  storage?: Pick<Storage, 'removeItem'>
): void {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!target) return;
  try {
    target.removeItem(getBulkCheckpointKey(categoryId));
  } catch {
    // Ignore storage errors cleanly
  }
}
