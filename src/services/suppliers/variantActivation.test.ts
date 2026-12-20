import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  AdminProductImage,
  AdminProductRecord,
  AdminProductVariantRecord,
} from '../../types/admin.ts';
import { evaluateProductForBulkPublish } from '../../utils/bulkProductPublishing.ts';
import type { SourceImageAttribution } from './cjProductImport.ts';
import {
  applyVariantActivationOptimistic,
  mergeRetriedImageAttribution,
  normalizeCjImageMimeType,
  summarizeVariantActivation,
  validateVariantForActivation,
} from './variantActivation.ts';

function makeVariant(overrides: Partial<AdminProductVariantRecord> = {}): AdminProductVariantRecord {
  return {
    variantId: 'var-cj-1',
    productId: 'prd-cj-1',
    supplierId: 'cjdropshipping',
    supplierVariantId: 'CJ-VID-12345',
    supplierSKU: 'CJ-SKU-001',
    variantName: 'Black / Standard',
    attributes: { color: 'Black' },
    supplierCost: 2.13,
    currency: 'USD',
    stockStatus: 'UNKNOWN',
    shippingStatus: 'SHIPPING_UNKNOWN',
    verifiedStock: null,
    weight: 220,
    length: 10,
    width: 8,
    height: 4,
    barcode: '',
    imageUrl: 'https://cf.cjdropshipping.com/item-1.jpg',
    sourceImageUrl: 'https://cf.cjdropshipping.com/item-1.jpg',
    imageImportStatus: 'failed',
    sellingPrice: null,
    isActive: false,
    updatedAtIso: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

function makeProduct(overrides: Partial<AdminProductRecord> = {}): AdminProductRecord {
  return {
    productId: 'prd-cj-1',
    slug: 'cj-test-product',
    name: 'CJ Test Organizer',
    brand: 'SKART',
    categoryId: 'cat-home',
    shortDescription: 'Compact organizer',
    description: 'Compact organizer description',
    highlights: ['Compact'],
    images: [
      {
        id: 'img_1',
        type: 'photo',
        src: 'https://cf.cjdropshipping.com/item-1.jpg',
        alt: 'CJ Test Organizer',
      },
    ],
    sellingPrice: 599,
    compareAtPrice: 899,
    colors: [{ name: 'Black', hex: '#111827' }],
    sizes: ['Standard'],
    variants: [],
    collections: [],
    inStock: false,
    stockQuantity: 0,
    codEligibleByProduct: false,
    supplierSupportsCod: false,
    supplierId: 'cjdropshipping',
    supplierRefLabel: 'CJdropshipping',
    fulfilmentTypeLabel: 'Dropship',
    supportedShippingMethodIds: [],
    returnWindowDays: 7,
    estimatedDaysMin: 7,
    estimatedDaysMax: 15,
    shippingChargeInr: 0,
    freeDeliveryEligible: false,
    isDemoData: false,
    isActive: false,
    supplierProductId: '1888123456',
    supplierSKU: 'CJ-PARENT-001',
    importStatus: 'IMPORTED_DRAFT',
    publicationStatus: 'DRAFT',
    rating: 0,
    reviewCount: 0,
    createdAtIso: '2026-12-20T00:00:00.000Z',
    updatedAtIso: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

test('validateVariantForActivation allows valid CJ variant with UNKNOWN stock and SHIPPING_UNKNOWN', () => {
  const v = makeVariant({ stockStatus: 'UNKNOWN', shippingStatus: 'SHIPPING_UNKNOWN', verifiedStock: null });
  const check = validateVariantForActivation(v);
  assert.equal(check.valid, true);
  assert.deepEqual(check.blockers, []);
});

test('validateVariantForActivation blocks incomplete or invalid variants', () => {
  const cases: Array<{ name: string; overrides: Partial<AdminProductVariantRecord> }> = [
    { name: 'missing supplierVariantId', overrides: { supplierVariantId: '   ' } },
    { name: 'missing supplierSKU', overrides: { supplierSKU: '' } },
    { name: 'zero supplierCost', overrides: { supplierCost: 0 } },
    { name: 'negative supplierCost', overrides: { supplierCost: -1.5 } },
    { name: 'NaN supplierCost', overrides: { supplierCost: Number.NaN } },
    { name: 'invalid currency', overrides: { currency: 'EUR' as unknown as 'USD' } },
    { name: 'confirmed OUT_OF_STOCK', overrides: { stockStatus: 'OUT_OF_STOCK' } },
    { name: 'missing productId', overrides: { productId: '' } },
  ];

  for (const tc of cases) {
    const check = validateVariantForActivation(makeVariant(tc.overrides));
    assert.equal(check.valid, false, `Expected invalid for ${tc.name}`);
    assert.ok(check.blockers.length > 0, `Expected blocker message for ${tc.name}`);
  }
});

test('applyVariantActivationOptimistic toggles only isActive and preserves CJ fields and unverified statuses', () => {
  const original = [
    makeVariant({ variantId: 'v1', isActive: false }),
    makeVariant({ variantId: 'v2', supplierVariantId: 'CJ-VID-2', supplierSKU: 'CJ-SKU-002', isActive: false }),
  ];

  const activated = applyVariantActivationOptimistic(original, 'v1', true);
  assert.equal(activated[0].isActive, true);
  assert.equal(activated[0].supplierVariantId, 'CJ-VID-12345');
  assert.equal(activated[0].supplierSKU, 'CJ-SKU-001');
  assert.equal(activated[0].supplierCost, 2.13);
  assert.equal(activated[0].stockStatus, 'UNKNOWN');
  assert.equal(activated[0].verifiedStock, null);
  assert.equal(activated[0].shippingStatus, 'SHIPPING_UNKNOWN');
  assert.equal(activated[1].isActive, false);

  const deactivated = applyVariantActivationOptimistic(activated, 'v1', false);
  assert.equal(deactivated[0].isActive, false);
  assert.equal(deactivated[0].supplierVariantId, 'CJ-VID-12345');
  assert.equal(deactivated[0].supplierSKU, 'CJ-SKU-001');
  assert.equal(deactivated[0].supplierCost, 2.13);
});

test('summarizeVariantActivation counts active, inactive, invalid, and invalidActive variants accurately', () => {
  const variants = [
    makeVariant({ variantId: 'v1', isActive: true }),
    makeVariant({ variantId: 'v2', isActive: false }),
    makeVariant({ variantId: 'v3', isActive: false, supplierSKU: '' }),
    makeVariant({ variantId: 'v4', isActive: true, stockStatus: 'OUT_OF_STOCK' }),
  ];

  const summary = summarizeVariantActivation(variants);
  assert.deepEqual(summary, {
    total: 4,
    activeCount: 2,
    inactiveCount: 2,
    invalidCount: 2,
    invalidActiveCount: 1,
  });
});

test('activating a valid variant clears active-variant blocker immediately without marking inventory verified or auto-publishing', () => {
  const product = makeProduct();
  const inactiveVariant = makeVariant({ isActive: false, stockStatus: 'UNKNOWN', shippingStatus: 'SHIPPING_UNKNOWN' });

  const beforeEval = evaluateProductForBulkPublish(product, [inactiveVariant], {
    validCategoryIds: new Set(['cat-home']),
  });
  assert.ok(beforeEval.blockers.some((b) => b.includes('Activate at least one variant')));
  assert.equal(beforeEval.publicationStatus, 'DRAFT');

  const afterVariants = applyVariantActivationOptimistic([inactiveVariant], inactiveVariant.variantId, true);
  const afterEval = evaluateProductForBulkPublish(product, afterVariants, {
    validCategoryIds: new Set(['cat-home']),
  });
  assert.equal(afterEval.blockers.some((b) => b.includes('Activate at least one variant')), false);
  // Honest inventory blocker remains because stock is still UNKNOWN and stockQuantity is 0
  assert.ok(afterEval.blockers.some((b) => b.includes('stock is unverified')));
  assert.equal(afterEval.publicationStatus, 'DRAFT');
  assert.equal(afterVariants[0].stockStatus, 'UNKNOWN');
  assert.equal(afterVariants[0].shippingStatus, 'SHIPPING_UNKNOWN');
});

test('normalizeCjImageMimeType normalizes image/jpg and strips charset params', () => {
  assert.equal(normalizeCjImageMimeType('image/jpg'), 'image/jpeg');
  assert.equal(normalizeCjImageMimeType('IMAGE/JPG; charset=utf-8'), 'image/jpeg');
  assert.equal(normalizeCjImageMimeType('image/png'), 'image/png');
  assert.equal(normalizeCjImageMimeType('image/webp;q=0.9'), 'image/webp');
});

test('mergeRetriedImageAttribution replaces uploaded URLs, preserves non-retried images, and keeps honest failure reasons', () => {
  const existingImages: AdminProductImage[] = [
    { id: 'img_1', type: 'photo', src: 'https://cf.cjdropshipping.com/a.jpg', alt: 'Main' },
    { id: 'img_2', type: 'photo', src: 'https://cf.cjdropshipping.com/b.jpg', alt: 'Gallery' },
    { id: 'img_3', type: 'photo', src: 'https://firebasestorage.googleapis.com/ok.jpg', alt: 'Existing OK' },
  ];
  const existingAttribution: SourceImageAttribution[] = [
    {
      sourceUrl: 'https://cf.cjdropshipping.com/a.jpg',
      finalUrl: 'https://cf.cjdropshipping.com/a.jpg',
      status: 'failed',
      role: 'main',
      error: 'Old error',
    },
    {
      sourceUrl: 'https://cf.cjdropshipping.com/b.jpg',
      finalUrl: 'https://cf.cjdropshipping.com/b.jpg',
      status: 'failed',
      role: 'gallery',
      error: 'Old error',
    },
    {
      sourceUrl: 'https://cf.cjdropshipping.com/c.jpg',
      finalUrl: 'https://firebasestorage.googleapis.com/ok.jpg',
      status: 'storage_uploaded',
      role: 'gallery',
    },
  ];

  const merged = mergeRetriedImageAttribution(existingImages, existingAttribution, {
    'https://cf.cjdropshipping.com/a.jpg': {
      finalUrl: 'https://firebasestorage.googleapis.com/new-a.jpg',
      status: 'storage_uploaded',
    },
    'https://cf.cjdropshipping.com/b.jpg': {
      finalUrl: 'https://cf.cjdropshipping.com/b.jpg',
      status: 'failed',
      error: 'Supplier image host returned HTTP 404. (IMAGE_FETCH_FAILED)',
    },
  });

  assert.equal(merged.uploadedCount, 1);
  assert.equal(merged.failedCount, 1);
  assert.equal(merged.images[0].src, 'https://firebasestorage.googleapis.com/new-a.jpg');
  assert.equal(merged.images[0].alt, 'Main');
  assert.equal(merged.images[1].src, 'https://cf.cjdropshipping.com/b.jpg');
  assert.equal(merged.images[2].src, 'https://firebasestorage.googleapis.com/ok.jpg');

  assert.equal(merged.sourceImageAttribution[0].status, 'storage_uploaded');
  assert.equal(merged.sourceImageAttribution[0].error, undefined);
  assert.equal(merged.sourceImageAttribution[1].status, 'failed');
  assert.equal(
    merged.sourceImageAttribution[1].error,
    'Supplier image host returned HTTP 404. (IMAGE_FETCH_FAILED)'
  );
  assert.equal(merged.sourceImageAttribution[2].status, 'storage_uploaded');
});
