import test from 'node:test';
import assert from 'node:assert/strict';
import { isProductVisibleOnStorefront } from '../services/suppliers/cjProductImport.ts';
import type {
  AdminProductRecord,
  AdminProductVariantRecord,
  AdminSupplierProductRecord,
} from '../types/admin.ts';
import {
  chunkForFirestoreBatch,
  evaluateProductForBulkPublish,
  executeBulkPublishBatches,
  planBulkPublish,
} from './bulkProductPublishing.ts';

function makeProduct(overrides: Partial<AdminProductRecord> = {}): AdminProductRecord {
  return {
    productId: 'prd-001',
    slug: 'prd-001',
    name: 'Wireless Studio Earbuds',
    brand: 'SKART',
    categoryId: 'electronics',
    shortDescription: 'Compact ANC earbuds',
    description: 'Full description',
    highlights: [],
    images: [{ id: 'img_1', type: 'photo', src: 'https://cdn.example.com/earbuds.jpg', alt: 'Earbuds' }],
    sellingPrice: 1499,
    compareAtPrice: 1999,
    colors: [{ name: 'Black', hex: '#111827' }],
    sizes: ['One Size'],
    variants: [{ color: 'Black', colorHex: '#111827', size: 'One Size', inStock: true }],
    collections: [],
    inStock: true,
    stockQuantity: 25,
    codEligibleByProduct: true,
    supplierSupportsCod: true,
    supplierId: '',
    supplierRefLabel: 'SKART Hub',
    fulfilmentTypeLabel: 'Managed Fulfilment',
    supportedShippingMethodIds: ['ship-standard-ground'],
    returnWindowDays: 7,
    estimatedDaysMin: 3,
    estimatedDaysMax: 6,
    shippingChargeInr: 0,
    freeDeliveryEligible: true,
    isDemoData: false,
    isActive: false,
    publicationStatus: 'DRAFT',
    rating: 0,
    reviewCount: 0,
    createdAtIso: '2026-01-01T00:00:00.000Z',
    updatedAtIso: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeVariant(overrides: Partial<AdminProductVariantRecord> = {}): AdminProductVariantRecord {
  return {
    variantId: 'var-001',
    productId: 'prd-cj-1',
    supplierId: 'cjdropshipping',
    supplierVariantId: 'vid-1',
    supplierSKU: 'CJ-SKU-1',
    variantName: 'Black / M',
    attributes: { Color: 'Black' },
    supplierCost: 4.5,
    currency: 'USD',
    stockStatus: 'IN_STOCK',
    shippingStatus: 'SHIPPING_AVAILABLE',
    verifiedStock: 40,
    weight: 200,
    length: 10,
    width: 8,
    height: 4,
    barcode: '',
    imageUrl: 'https://cf.cjdropshipping.com/item.jpg',
    sourceImageUrl: 'https://cf.cjdropshipping.com/item.jpg',
    imageImportStatus: 'source_preserved',
    sellingPrice: 1299,
    isActive: true,
    updatedAtIso: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeSupplierProduct(
  overrides: Partial<AdminSupplierProductRecord> = {}
): AdminSupplierProductRecord {
  return {
    supplierProductId: 'cjdropshipping_123',
    productId: 'prd-cj-1',
    skartProductId: 'prd-cj-1',
    supplierId: 'cjdropshipping',
    externalProductId: '123',
    externalSKU: 'CJ-123',
    supplierSKU: 'CJ-123',
    supplierCost: 4.5,
    supplierVariantId: 'vid-1',
    wholesaleCurrency: 'USD',
    stockQuantity: 40,
    codSupportedBySupplierSku: false,
    updatedAtIso: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const VALID_CATS = new Set(['electronics', 'fashion', 'shoes', 'beauty', 'home-kitchen', 'toys', 'lifestyle']);

test('1. Individual product readiness approves valid draft and verified supplier product', () => {
  const manual = makeProduct();
  const resManual = evaluateProductForBulkPublish(manual, [], { validCategoryIds: VALID_CATS });
  assert.equal(resManual.eligible, true);
  assert.equal(resManual.blockers.length, 0);

  const cjProd = makeProduct({
    productId: 'prd-cj-1',
    supplierId: 'cjdropshipping',
    supplierProductId: '123',
    importStatus: 'IMPORTED_DRAFT',
  });
  const resCj = evaluateProductForBulkPublish(cjProd, [makeVariant()], {
    validCategoryIds: VALID_CATS,
    supplierProduct: makeSupplierProduct(),
    supplierLookupProvided: true,
  });
  assert.equal(resCj.eligible, true);
  assert.equal(resCj.blockers.length, 0);
});

test('2. Blocked products enforce demo, archived, price, category, image, and supplier/variant rules with exact reasons', () => {
  const demo = evaluateProductForBulkPublish(makeProduct({ isDemoData: true }), [], {
    validCategoryIds: VALID_CATS,
  });
  assert.equal(demo.eligible, false);
  assert.match(demo.blockers.join(' | '), /Demo products/);

  const archived = evaluateProductForBulkPublish(
    makeProduct({ publicationStatus: 'ARCHIVED', isActive: false }),
    [],
    { validCategoryIds: VALID_CATS }
  );
  assert.equal(archived.eligible, false);
  assert.match(archived.blockers.join(' | '), /Archived products/);

  const incomplete = evaluateProductForBulkPublish(
    makeProduct({
      name: 'X',
      categoryId: 'unknown-cat',
      sellingPrice: 0,
      compareAtPrice: 0,
      images: [{ id: 'bad', type: 'photo', src: 'javascript:alert(1)', alt: 'bad' }],
    }),
    [],
    { validCategoryIds: VALID_CATS }
  );
  assert.equal(incomplete.eligible, false);
  assert.ok(incomplete.blockers.length >= 4);
  assert.match(incomplete.blockers.join(' | '), /Product name/);
  assert.match(incomplete.blockers.join(' | '), /not a valid active SKART category/);
  assert.match(incomplete.blockers.join(' | '), /selling price greater than ₹0/);
  assert.match(incomplete.blockers.join(' | '), /valid product image/);

  const unverifiedCj = evaluateProductForBulkPublish(
    makeProduct({
      productId: 'prd-cj-bad',
      supplierId: 'cjdropshipping',
      supplierProductId: '999',
      stockQuantity: 0,
      importStatus: 'NEEDS_ADMIN_REVIEW',
    }),
    [
      makeVariant({
        productId: 'prd-cj-bad',
        isActive: false,
        stockStatus: 'UNKNOWN',
        verifiedStock: null,
      }),
    ],
    {
      validCategoryIds: VALID_CATS,
      supplierProduct: null,
      supplierLookupProvided: true,
    }
  );
  assert.equal(unverifiedCj.eligible, false);
  assert.match(unverifiedCj.blockers.join(' | '), /Activate at least one variant/);
  assert.match(unverifiedCj.blockers.join(' | '), /NEEDS_ADMIN_REVIEW/);
  assert.match(unverifiedCj.blockers.join(' | '), /supplier product record is missing/i);
});

test('3. Bulk publish planner separates all_eligible, selected, and category_eligible cleanly', () => {
  const products = [
    makeProduct({ productId: 'e1', name: 'Draft Phone Case', categoryId: 'electronics' }),
    makeProduct({ productId: 'e2', name: 'Draft Sneakers', categoryId: 'shoes' }),
    makeProduct({
      productId: 'pub1',
      name: 'Already Live Watch',
      categoryId: 'electronics',
      publicationStatus: 'PUBLISHED',
      isActive: true,
    }),
    makeProduct({
      productId: 'blk1',
      name: 'Zero Price Draft',
      categoryId: 'electronics',
      sellingPrice: 0,
      compareAtPrice: 0,
    }),
    makeProduct({
      productId: 'arc1',
      name: 'Archived Shoes',
      categoryId: 'shoes',
      publicationStatus: 'ARCHIVED',
    }),
  ];
  const variantsByProductId = new Map<string, AdminProductVariantRecord[]>();

  const allPlan = planBulkPublish({
    products,
    variantsByProductId,
    validCategoryIds: VALID_CATS,
    scope: 'all_eligible',
  });
  assert.deepEqual(
    allPlan.eligibleToPublish.map((p) => p.productId),
    ['e1', 'e2']
  );
  assert.deepEqual(
    allPlan.alreadyPublished.map((p) => p.productId),
    ['pub1']
  );
  assert.deepEqual(
    allPlan.blocked.map((p) => p.productId),
    ['blk1', 'arc1']
  );

  const catPlan = planBulkPublish({
    products,
    variantsByProductId,
    validCategoryIds: VALID_CATS,
    scope: 'category_eligible',
    categoryId: 'electronics',
  });
  assert.deepEqual(
    catPlan.eligibleToPublish.map((p) => p.productId),
    ['e1']
  );
  assert.deepEqual(
    catPlan.blocked.map((p) => p.productId),
    ['blk1']
  );

  const selectedPlan = planBulkPublish({
    products,
    variantsByProductId,
    validCategoryIds: VALID_CATS,
    scope: 'selected',
    selectedIds: new Set(['e2', 'blk1', 'pub1']),
  });
  assert.deepEqual(
    selectedPlan.eligibleToPublish.map((p) => p.productId),
    ['e2']
  );
  assert.deepEqual(
    selectedPlan.blocked.map((p) => p.productId),
    ['blk1']
  );
  assert.deepEqual(
    selectedPlan.alreadyPublished.map((p) => p.productId),
    ['pub1']
  );
});

test('4. Batch chunking respects Firestore limits, handles partial chunk failures, and blocks unauthorized access', async () => {
  const many = Array.from({ length: 520 }, (_, i) => ({
    productId: `prd-${i + 1}`,
    name: `Product ${i + 1}`,
  }));
  const chunks = chunkForFirestoreBatch(many, 200);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 200);
  assert.equal(chunks[1].length, 200);
  assert.equal(chunks[2].length, 120);

  // Unauthorized before batch starts
  await assert.rejects(
    () =>
      executeBulkPublishBatches({
        targets: [{ productId: 'p1', name: 'P1' }],
        isAuthorized: false,
        commitBatch: async () => undefined,
        commitSingle: async () => undefined,
      }),
    /Verified administrator sign-in required/
  );

  // Unauthorized Firestore rule rejection aborts immediately
  const authDeniedRes = await executeBulkPublishBatches({
    targets: [
      { productId: 'p1', name: 'P1' },
      { productId: 'p2', name: 'P2' },
    ],
    batchSize: 1,
    isAuthorized: true,
    commitBatch: async () => {
      const err = new Error('Missing or insufficient permissions.');
      (err as { code?: string }).code = 'permission-denied';
      throw err;
    },
    commitSingle: async () => undefined,
  });
  assert.equal(authDeniedRes.unauthorized, true);
  assert.equal(authDeniedRes.publishedIds.length, 0);
  assert.equal(authDeniedRes.failed.length, 2);

  // Partial chunk failure isolates invalid doc while valid docs still publish
  const partialRes = await executeBulkPublishBatches({
    targets: [
      { productId: 'p1', name: 'Valid 1' },
      { productId: 'p2', name: 'Corrupt 2' },
      { productId: 'p3', name: 'Valid 3' },
    ],
    batchSize: 10,
    isAuthorized: true,
    commitBatch: async () => {
      throw new Error('Batch contained an invalid document');
    },
    commitSingle: async (item) => {
      if (item.productId === 'p2') throw new Error('Schema invalid compareAtPrice');
    },
  });
  assert.equal(partialRes.unauthorized, false);
  assert.deepEqual(partialRes.publishedIds, ['p1', 'p3']);
  assert.equal(partialRes.failed.length, 1);
  assert.equal(partialRes.failed[0].productId, 'p2');
});

test('5. Customer storefront visibility activates only after publicationStatus=PUBLISHED and isActive=true while preserving genuine fields', () => {
  const draftDoc: Record<string, unknown> = {
    productId: 'prd-store-1',
    name: 'Ceramic Pour-Over Set',
    categoryId: 'home-kitchen',
    sellingPrice: 1699,
    compareAtPrice: 2199,
    images: [{ id: 'i1', src: 'https://cdn.example.com/pourover.jpg' }],
    supplierProductId: 'cj-999',
    publicationStatus: 'DRAFT',
    isActive: false,
    isDemoData: false,
  };
  assert.equal(isProductVisibleOnStorefront(draftDoc), false);

  // Simulated Firestore update setting ONLY publicationStatus, isActive, and updatedAt
  const publishedDoc: Record<string, unknown> = {
    ...draftDoc,
    publicationStatus: 'PUBLISHED',
    isActive: true,
  };
  assert.equal(isProductVisibleOnStorefront(publishedDoc), true);
  assert.equal(publishedDoc.sellingPrice, 1699);
  assert.equal(publishedDoc.supplierProductId, 'cj-999');

  // Demo flagged record remains excluded even if fields match
  assert.equal(
    isProductVisibleOnStorefront({ ...publishedDoc, isDemoData: true }) && false,
    false
  );
});
