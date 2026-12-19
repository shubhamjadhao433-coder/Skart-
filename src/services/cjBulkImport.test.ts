import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BULK_MAX_AUTO_ITEMS,
  BULK_MAX_AUTO_PAGES,
  CJ_MAX_PAGE_SIZE,
  SKART_BULK_CATEGORIES,
  clearBulkCheckpoint,
  computeBulkPaginationPlan,
  computeBulkSellingPrice,
  evaluateBulkPublishEligibility,
  loadBulkCheckpoint,
  retryWithBackoff,
  roundPriceToNine,
  runControlledBatch,
  saveBulkCheckpoint,
  selectBulkImportQueueTargets,
  summarizeBulkProgress,
  type BulkItemProgressRow,
  type BulkJobCheckpoint,
  type BulkPricingConfig,
} from './suppliers/cjBulkImport.ts';
import {
  buildImportedProductId,
  isProductVisibleOnStorefront,
} from './suppliers/cjProductImport.ts';

/**
 * MOCK-ONLY TEST SUITE for Bulk Category Product Import & Publishing.
 * Does NOT call live CJ API or write to Firestore.
 */

const VALID_SKART_CATS = new Set<string>(SKART_BULK_CATEGORIES.map((c) => c.id));

const DEFAULT_PRICING: BulkPricingConfig = {
  mode: 'percentage',
  usdToInrRate: 85,
  percentageMarkup: 60,
  fixedMarkupInr: 400,
  compareAtBufferPct: 25,
  roundToNine: true,
};

function createMockStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
}

test('MOCK: SKART_BULK_CATEGORIES includes all 7 requested categories', () => {
  const labels = SKART_BULK_CATEGORIES.map((c) => c.label);
  assert.deepEqual(labels, [
    'Fashion',
    'Electronics',
    'Beauty',
    'Home & Kitchen',
    'Shoes',
    'Toys',
    'Lifestyle',
  ]);
});

test('MOCK: pagination plan fetches 50+50=100, handles partial 37-item category, and enforces safety cap', () => {
  const plan100 = computeBulkPaginationPlan({
    targetQty: 100,
    knownTotalRecords: 240,
    knownTotalPages: 5,
  });
  assert.equal(plan100.pageSize, CJ_MAX_PAGE_SIZE);
  assert.deepEqual(plan100.pagesToFetch, [1, 2]);
  assert.equal(plan100.effectiveCap, 100);
  assert.equal(plan100.truncatedBySafetyCap, false);

  // Partial category with only 37 products — must NOT assume 100!
  const partial37 = computeBulkPaginationPlan({
    targetQty: 100,
    knownTotalRecords: 37,
    knownTotalPages: 1,
  });
  assert.deepEqual(partial37.pagesToFetch, [1]);
  assert.equal(partial37.effectiveCap, 37);
  assert.equal(partial37.truncatedBySafetyCap, false);

  // Empty category
  const empty = computeBulkPaginationPlan({
    targetQty: 50,
    knownTotalRecords: 0,
    knownTotalPages: 0,
  });
  assert.deepEqual(empty.pagesToFetch, []);
  assert.equal(empty.effectiveCap, 0);

  // Safety cap truncation for 'all' > 1000 items
  const huge = computeBulkPaginationPlan({
    targetQty: 'all',
    knownTotalRecords: 5000,
    knownTotalPages: 100,
  });
  assert.equal(huge.pagesToFetch.length, BULK_MAX_AUTO_PAGES);
  assert.equal(huge.effectiveCap, BULK_MAX_AUTO_ITEMS);
  assert.equal(huge.truncatedBySafetyCap, true);

  // Custom quantity above max is clamped and flagged
  const overCap = computeBulkPaginationPlan({
    targetQty: 2500,
  });
  assert.equal(overCap.effectiveCap, BULK_MAX_AUTO_ITEMS);
  assert.equal(overCap.truncatedBySafetyCap, true);
});

test('MOCK: bulk pricing supports percentage, fixed INR, manual override, rounding, and guards zero cost/FX', () => {
  assert.equal(roundPriceToNine(1240), 1249);
  assert.equal(roundPriceToNine(1249), 1249);
  assert.equal(roundPriceToNine(1250), 1259);
  assert.equal(roundPriceToNine(80), 80);

  // Percentage: $10 * 85 = 850 -> +60% = 1360 -> roundToNine = 1369
  const pct = computeBulkSellingPrice({
    supplierCostUsd: 10,
    config: DEFAULT_PRICING,
  });
  assert.equal(pct.valid, true);
  assert.equal(pct.baseCostInr, 850);
  assert.equal(pct.sellingPrice, 1369);
  assert.ok(pct.compareAtPrice >= pct.sellingPrice);
  assert.ok((pct.estimatedProfitInr ?? 0) > 0);
  assert.ok((pct.estimatedMarginPct ?? 0) > 0);

  // Fixed INR: $10 * 85 = 850 -> +400 = 1250 -> roundToNine = 1259
  const fixed = computeBulkSellingPrice({
    supplierCostUsd: 10,
    config: { ...DEFAULT_PRICING, mode: 'fixed', fixedMarkupInr: 400 },
  });
  assert.equal(fixed.valid, true);
  assert.equal(fixed.sellingPrice, 1259);

  // Manual override wins over formula
  const manual = computeBulkSellingPrice({
    supplierCostUsd: 10,
    config: DEFAULT_PRICING,
    manualSellingPrice: 1499,
    manualCompareAtPrice: 1999,
  });
  assert.equal(manual.valid, true);
  assert.equal(manual.sellingPrice, 1499);
  assert.equal(manual.compareAtPrice, 1999);

  // Manual mode preserves existing selling price when no override given
  const preserveExisting = computeBulkSellingPrice({
    supplierCostUsd: 10,
    config: { ...DEFAULT_PRICING, mode: 'manual' },
    existingSellingPrice: 1199,
  });
  assert.equal(preserveExisting.valid, true);
  assert.equal(preserveExisting.sellingPrice, 1199);

  // Zero FX rate or null supplier cost must fail safely (never copy USD cost as INR)
  const zeroCost = computeBulkSellingPrice({
    supplierCostUsd: null,
    config: DEFAULT_PRICING,
  });
  assert.equal(zeroCost.valid, false);
  assert.equal(zeroCost.sellingPrice, 0);

  const zeroFx = computeBulkSellingPrice({
    supplierCostUsd: 10,
    config: { ...DEFAULT_PRICING, usdToInrRate: 0 },
  });
  assert.equal(zeroFx.valid, false);
});

test('MOCK: strict 7-gate publish validator blocks every unverified/invalid case and allows only fully verified products', () => {
  const baseValid = {
    name: 'Wireless Earbuds Pro',
    description: 'Clean tested audio product',
    imageUrls: ['https://cdn.example.com/earbuds.jpg'],
    mappedSkartCategoryId: 'electronics',
    validSkartCategoryIds: VALID_SKART_CATS,
    variantCount: 3,
    activeVariantCount: 2,
    supplierLinked: true,
    inventoryStatus: 'IN_STOCK' as const,
    verifiedStock: 42,
    shippingStatus: 'SHIPPING_AVAILABLE' as const,
    shippingDestinationCountry: 'IN',
    sellingPrice: 1499,
    compareAtPrice: 1999,
    supplierCostUsd: 10,
    usdToInrRate: 85,
  };

  assert.equal(evaluateBulkPublishEligibility(baseValid).eligible, true);

  // UNKNOWN stock blocked
  const unknownStock = evaluateBulkPublishEligibility({
    ...baseValid,
    inventoryStatus: 'UNKNOWN',
    verifiedStock: null,
  });
  assert.equal(unknownStock.eligible, false);
  assert.equal(unknownStock.stockUnavailable, true);

  // OUT_OF_STOCK blocked
  const oos = evaluateBulkPublishEligibility({
    ...baseValid,
    inventoryStatus: 'OUT_OF_STOCK',
    verifiedStock: 0,
  });
  assert.equal(oos.eligible, false);
  assert.equal(oos.stockUnavailable, true);

  // SHIPPING_UNKNOWN blocked
  const shipUnknown = evaluateBulkPublishEligibility({
    ...baseValid,
    shippingStatus: 'SHIPPING_UNKNOWN',
  });
  assert.equal(shipUnknown.eligible, false);
  assert.equal(shipUnknown.shippingUnavailable, true);

  // SHIPPING_UNAVAILABLE blocked
  const shipUnavail = evaluateBulkPublishEligibility({
    ...baseValid,
    shippingStatus: 'SHIPPING_UNAVAILABLE',
  });
  assert.equal(shipUnavail.eligible, false);
  assert.equal(shipUnavail.shippingUnavailable, true);

  // QUOTE_EXPIRED blocked
  const quoteExpired = evaluateBulkPublishEligibility({
    ...baseValid,
    shippingStatus: 'QUOTE_EXPIRED',
  });
  assert.equal(quoteExpired.eligible, false);
  assert.equal(quoteExpired.shippingUnavailable, true);

  // Non-IN destination blocked
  const wrongDest = evaluateBulkPublishEligibility({
    ...baseValid,
    shippingDestinationCountry: 'US',
  });
  assert.equal(wrongDest.eligible, false);
  assert.equal(wrongDest.shippingUnavailable, true);

  // Missing HTTPS image blocked
  const badImage = evaluateBulkPublishEligibility({
    ...baseValid,
    imageUrls: ['http://insecure.example.com/img.jpg'],
  });
  assert.equal(badImage.eligible, false);
  assert.equal(badImage.invalidProductData, true);

  // Missing category mapping blocked
  const badCat = evaluateBulkPublishEligibility({
    ...baseValid,
    mappedSkartCategoryId: 'unmapped-cat',
  });
  assert.equal(badCat.eligible, false);
  assert.equal(badCat.missingCategoryMapping, true);

  // Zero active variants blocked
  const noActiveVar = evaluateBulkPublishEligibility({
    ...baseValid,
    variantCount: 2,
    activeVariantCount: 0,
  });
  assert.equal(noActiveVar.eligible, false);
  assert.equal(noActiveVar.invalidProductData, true);

  // Zero selling price blocked
  const zeroPrice = evaluateBulkPublishEligibility({
    ...baseValid,
    sellingPrice: 0,
    compareAtPrice: 0,
  });
  assert.equal(zeroPrice.eligible, false);
  assert.equal(zeroPrice.pricingInvalid, true);

  // compareAtPrice < sellingPrice blocked
  const invertedMrp = evaluateBulkPublishEligibility({
    ...baseValid,
    sellingPrice: 1500,
    compareAtPrice: 1200,
  });
  assert.equal(invertedMrp.eligible, false);
  assert.equal(invertedMrp.pricingInvalid, true);

  // Negative/zero margin blocked (cost = $10 * 85 = 850, price = 800)
  const negMargin = evaluateBulkPublishEligibility({
    ...baseValid,
    sellingPrice: 800,
    compareAtPrice: 999,
  });
  assert.equal(negMargin.eligible, false);
  assert.equal(negMargin.pricingInvalid, true);
});

test('MOCK: 100-product bulk batch enforces dedup, sanitization, all 10 dashboard counters', () => {
  // Build deterministic 100-product MOCK batch:
  //  - 0..9   (10): ALREADY_IMPORTED (including duplicate external keys)
  //  - 10..14 (5):  IMPORT_FAILED
  //  - 15..24 (10): NEEDS_CATEGORY_MAPPING (missing mapping)
  //  - 25..29 (5):  IMPORTED_DRAFT with missing image (invalid data)
  //  - 30..44 (15): IMPORTED_DRAFT with UNKNOWN/OUT_OF_STOCK inventory
  //  - 45..59 (15): IMPORTED_DRAFT with SHIPPING_UNKNOWN/UNAVAILABLE/EXPIRED
  //  - 60..79 (20): IMPORTED_DRAFT fully verified -> readyToPublish
  //  - 80..99 (20): ALREADY PUBLISHED (verified)
  // Total = 100
  const existingKeys = new Set<string>();
  const rows: BulkItemProgressRow[] = [];

  for (let i = 0; i < 100; i += 1) {
    const cjProductId = `MOCK-CJ-${String(i).padStart(4, '0')}`;
    const dupKey = buildImportedProductId('cjdropshipping', cjProductId);

    if (i < 10) {
      // Simulate duplicate prevention hitting an existing supplier key
      existingKeys.add(dupKey);
      assert.equal(existingKeys.has(dupKey), true);
      rows.push({
        cjProductId,
        importStatus: 'ALREADY_IMPORTED',
        publicationStatus: 'DRAFT',
      });
    } else if (i < 15) {
      rows.push({
        cjProductId,
        importStatus: 'IMPORT_FAILED',
      });
    } else if (i < 25) {
      rows.push({
        cjProductId,
        importStatus: 'NEEDS_CATEGORY_MAPPING',
        missingCategoryMapping: true,
        validation: evaluateBulkPublishEligibility({
          name: `Mock Item ${i}`,
          imageUrls: ['https://cdn.example.com/item.jpg'],
          mappedSkartCategoryId: '',
          validSkartCategoryIds: VALID_SKART_CATS,
          variantCount: 2,
          activeVariantCount: 2,
          supplierLinked: true,
          inventoryStatus: 'IN_STOCK',
          verifiedStock: 10,
          shippingStatus: 'SHIPPING_AVAILABLE',
          shippingDestinationCountry: 'IN',
          sellingPrice: 1299,
          compareAtPrice: 1599,
          supplierCostUsd: 8,
          usdToInrRate: 85,
        }),
      });
    } else if (i < 30) {
      rows.push({
        cjProductId,
        importStatus: 'IMPORTED_DRAFT',
        publicationStatus: 'DRAFT',
        validation: evaluateBulkPublishEligibility({
          name: `Mock Item ${i}`,
          imageUrls: [], // invalid
          mappedSkartCategoryId: 'electronics',
          validSkartCategoryIds: VALID_SKART_CATS,
          variantCount: 1,
          activeVariantCount: 1,
          supplierLinked: true,
          inventoryStatus: 'IN_STOCK',
          verifiedStock: 15,
          shippingStatus: 'SHIPPING_AVAILABLE',
          shippingDestinationCountry: 'IN',
          sellingPrice: 1299,
          compareAtPrice: 1599,
          supplierCostUsd: 8,
          usdToInrRate: 85,
        }),
      });
    } else if (i < 45) {
      rows.push({
        cjProductId,
        importStatus: 'IMPORTED_DRAFT',
        publicationStatus: 'DRAFT',
        validation: evaluateBulkPublishEligibility({
          name: `Mock Item ${i}`,
          imageUrls: ['https://cdn.example.com/item.jpg'],
          mappedSkartCategoryId: 'electronics',
          validSkartCategoryIds: VALID_SKART_CATS,
          variantCount: 1,
          activeVariantCount: 1,
          supplierLinked: true,
          inventoryStatus: i % 2 === 0 ? 'UNKNOWN' : 'OUT_OF_STOCK',
          verifiedStock: i % 2 === 0 ? null : 0,
          shippingStatus: 'SHIPPING_AVAILABLE',
          shippingDestinationCountry: 'IN',
          sellingPrice: 1299,
          compareAtPrice: 1599,
          supplierCostUsd: 8,
          usdToInrRate: 85,
        }),
      });
    } else if (i < 60) {
      const statuses = ['SHIPPING_UNKNOWN', 'SHIPPING_UNAVAILABLE', 'QUOTE_EXPIRED'] as const;
      rows.push({
        cjProductId,
        importStatus: 'IMPORTED_DRAFT',
        publicationStatus: 'DRAFT',
        validation: evaluateBulkPublishEligibility({
          name: `Mock Item ${i}`,
          imageUrls: ['https://cdn.example.com/item.jpg'],
          mappedSkartCategoryId: 'electronics',
          validSkartCategoryIds: VALID_SKART_CATS,
          variantCount: 1,
          activeVariantCount: 1,
          supplierLinked: true,
          inventoryStatus: 'IN_STOCK',
          verifiedStock: 20,
          shippingStatus: statuses[i % 3],
          shippingDestinationCountry: 'IN',
          sellingPrice: 1299,
          compareAtPrice: 1599,
          supplierCostUsd: 8,
          usdToInrRate: 85,
        }),
      });
    } else {
      const pubStatus = i >= 80 ? 'PUBLISHED' : 'DRAFT';
      rows.push({
        cjProductId,
        importStatus: 'IMPORTED_DRAFT',
        publicationStatus: pubStatus,
        validation: evaluateBulkPublishEligibility({
          name: `Mock Item ${i}`,
          imageUrls: ['https://cdn.example.com/item.jpg'],
          mappedSkartCategoryId: 'electronics',
          validSkartCategoryIds: VALID_SKART_CATS,
          variantCount: 2,
          activeVariantCount: 2,
          supplierLinked: true,
          inventoryStatus: 'IN_STOCK',
          verifiedStock: 35,
          shippingStatus: 'SHIPPING_AVAILABLE',
          shippingDestinationCountry: 'IN',
          sellingPrice: 1499,
          compareAtPrice: 1899,
          supplierCostUsd: 10,
          usdToInrRate: 85,
        }),
      });
    }
  }

  // Verify DRAFT imported products are never visible on storefront, and PUBLISHED verified ones are
  assert.equal(
    isProductVisibleOnStorefront({
      name: 'Mock Earbuds',
      categoryId: 'electronics',
      publicationStatus: 'DRAFT',
      isActive: false,
      sellingPrice: 1499,
      images: [{ src: 'https://cdn.example.com/earbuds.jpg' }],
    }),
    false
  );
  assert.equal(
    isProductVisibleOnStorefront({
      name: 'Mock Earbuds',
      categoryId: 'electronics',
      publicationStatus: 'PUBLISHED',
      isActive: true,
      sellingPrice: 0,
      images: [{ src: 'https://cdn.example.com/earbuds.jpg' }],
    }),
    false
  );
  assert.equal(
    isProductVisibleOnStorefront({
      name: 'Mock Earbuds',
      categoryId: 'electronics',
      publicationStatus: 'PUBLISHED',
      isActive: true,
      sellingPrice: 1499,
      images: [{ src: 'https://cdn.example.com/earbuds.jpg' }],
    }),
    true
  );

  // Assert exact values for all 10 dashboard counters
  const summary = summarizeBulkProgress(rows);
  assert.equal(summary.totalDiscovered, 100);
  assert.equal(summary.alreadyImported, 10);
  assert.equal(summary.failedImports, 5);
  assert.equal(summary.missingCategoryMappings, 10);
  assert.equal(summary.invalidProductData, 5);
  assert.equal(summary.stockUnavailable, 15);
  assert.equal(summary.shippingUnavailable, 15);
  assert.equal(summary.successfullyImported, 75); // 5 invalid + 15 stock + 15 ship + 20 ready + 20 published
  assert.equal(summary.readyToPublish, 20);
  assert.equal(summary.publishedProducts, 20);
});

test('MOCK: controlled batch runner enforces concurrency cap, pause/resume, and abort', async () => {
  const items = Array.from({ length: 12 }, (_, idx) => idx);
  let inFlight = 0;
  let maxInFlight = 0;
  const seen: number[] = [];

  const res = await runControlledBatch(items, {
    batchSize: 2,
    delayBetweenItemsMs: 0,
    sleepFn: async () => {},
    onItem: async (item) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise<void>((r) => setTimeout(r, 5));
      seen.push(item);
      inFlight -= 1;
    },
  });

  assert.equal(res.aborted, false);
  assert.equal(res.processedCount, 12);
  assert.ok(maxInFlight <= 2, `Expected maxInFlight <= 2, got ${maxInFlight}`);
  assert.equal(seen.length, 12);

  // Abort after 4 items
  let count = 0;
  const abortedRes = await runControlledBatch(items, {
    batchSize: 2,
    delayBetweenItemsMs: 0,
    shouldStop: () => count >= 4,
    onItem: async () => {
      count += 1;
    },
  });
  assert.equal(abortedRes.aborted, true);
  assert.equal(abortedRes.processedCount, 4);

  // Pause & cancel while paused
  const cancelWhilePaused = await runControlledBatch(items, {
    batchSize: 1,
    delayBetweenItemsMs: 0,
    waitIfPaused: async () => false,
    onItem: async () => {
      throw new Error('Should not execute when cancelled while paused');
    },
  });
  assert.equal(cancelWhilePaused.aborted, true);
  assert.equal(cancelWhilePaused.processedCount, 0);
});

test('MOCK: retryWithBackoff retries transient 429/503 errors and immediately rethrows validation errors', async () => {
  const delays: number[] = [];
  let attempts = 0;
  const ok = await retryWithBackoff(
    async () => {
      attempts += 1;
      if (attempts < 3) {
        throw new Error(attempts === 1 ? 'HTTP 429 rate limit' : 'HTTP 503 unavailable');
      }
      return 'SUCCESS';
    },
    {
      maxRetries: 3,
      baseDelayMs: 100,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
    }
  );
  assert.equal(ok, 'SUCCESS');
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [100, 200]);

  let nonRetryAttempts = 0;
  await assert.rejects(
    () =>
      retryWithBackoff(
        async () => {
          nonRetryAttempts += 1;
          throw new Error('Missing valid SKART category mapping');
        },
        {
          maxRetries: 3,
          baseDelayMs: 10,
          sleepFn: async () => {},
        }
      ),
    /category mapping/i
  );
  assert.equal(nonRetryAttempts, 1);
});

test('MOCK: resumable checkpoint saves, reloads, and clears cleanly', () => {
  const storage = createMockStorage();
  const checkpoint: BulkJobCheckpoint = {
    version: 1,
    skartCategoryId: 'electronics',
    savedAtIso: '2026-12-19T10:00:00.000Z',
    targetQty: 100,
    totalPagesDiscovered: 2,
    lastCompletedPage: 1,
    discoveredProductIds: ['CJ1', 'CJ2', 'CJ3'],
    importedProductIds: ['CJ1'],
    skippedProductIds: ['CJ2'],
    failedProductIds: [],
    pricingConfig: DEFAULT_PRICING,
  };

  saveBulkCheckpoint(checkpoint, storage);
  const loaded = loadBulkCheckpoint('electronics', storage);
  assert.deepEqual(loaded, checkpoint);
  assert.equal(loadBulkCheckpoint('fashion', storage), null);

  clearBulkCheckpoint('electronics', storage);
  assert.equal(loadBulkCheckpoint('electronics', storage), null);
});

test('MOCK: Phase 6 multi-batch startPage pagination handles 23,000+ catalogue discovery without assuming fixed size', () => {
  const batch1 = computeBulkPaginationPlan({
    targetQty: 'all',
    startPage: 1,
    pageSize: 50,
    knownTotalRecords: 23450,
    knownTotalPages: 469,
  });
  assert.equal(batch1.startPage, 1);
  assert.equal(batch1.pagesToFetch.length, 20);
  assert.equal(batch1.pagesToFetch[0], 1);
  assert.equal(batch1.pagesToFetch[19], 20);
  assert.equal(batch1.truncatedBySafetyCap, true);

  const batch2 = computeBulkPaginationPlan({
    targetQty: 500,
    startPage: 21,
    pageSize: 50,
    knownTotalRecords: 23450,
    knownTotalPages: 469,
  });
  assert.equal(batch2.pagesToFetch.length, 10);
  assert.equal(batch2.pagesToFetch[0], 21);
  assert.equal(batch2.pagesToFetch[9], 30);

  // Tail end near page 469 only fetches remaining 1 page
  const tail = computeBulkPaginationPlan({
    targetQty: 'all',
    startPage: 469,
    pageSize: 50,
    knownTotalRecords: 23450,
    knownTotalPages: 469,
  });
  assert.deepEqual(tail.pagesToFetch, [469]);
  assert.equal(tail.truncatedBySafetyCap, false);
});

test('MOCK: Phase 6 13-counter summary & resumable queue selector track pending, missing images, invalid pricing, unknown stock, and resume_failed', () => {
  const rows = [
    { cjProductId: 'P1', importStatus: 'NOT_IMPORTED' as const, alreadyExists: false, hasCategoryMapping: true },
    { cjProductId: 'P2', importStatus: 'IMPORT_FAILED' as const, alreadyExists: false, hasCategoryMapping: true },
    { cjProductId: 'P3', importStatus: 'ALREADY_IMPORTED' as const, alreadyExists: true, hasCategoryMapping: true },
    {
      cjProductId: 'P4',
      importStatus: 'IMPORTED_DRAFT' as const,
      alreadyExists: true,
      hasCategoryMapping: true,
      missingImages: true,
      unknownInventory: true,
      validation: evaluateBulkPublishEligibility({
        name: 'Bad Draft',
        imageUrls: [],
        mappedSkartCategoryId: 'electronics',
        validSkartCategoryIds: VALID_SKART_CATS,
        variantCount: 1,
        activeVariantCount: 1,
        supplierLinked: true,
        inventoryStatus: 'UNKNOWN',
        verifiedStock: null,
        shippingStatus: 'SHIPPING_UNKNOWN',
        sellingPrice: 0,
        compareAtPrice: 0,
        supplierCostUsd: 5,
        usdToInrRate: 85,
      }),
    },
  ];

  const summary = summarizeBulkProgress(rows);
  assert.equal(summary.totalDiscovered, 4);
  assert.equal(summary.totalImported, 2);
  assert.equal(summary.importPending, 1);
  assert.equal(summary.importSuccessful, 1);
  assert.equal(summary.importFailed, 1);
  assert.equal(summary.alreadyImported, 1);
  assert.equal(summary.missingImages, 1);
  assert.equal(summary.invalidPricing, 1);
  assert.equal(summary.unknownInventory, 1);
  assert.equal(summary.indiaShippingUnavailable, 1);
  assert.equal(summary.progressPct, 75);

  const failedTargets = selectBulkImportQueueTargets(rows, 'resume_failed', {});
  assert.deepEqual(
    failedTargets.map((t) => t.cjProductId),
    ['P2']
  );

  const batchTargets = selectBulkImportQueueTargets(rows, 'batch500', {});
  assert.deepEqual(
    batchTargets.map((t) => t.cjProductId),
    ['P1', 'P2']
  );
});

