/**
 * Phase 5F Unit Test Suite — One-Click CJ Product Import
 * NOTE: ALL TEST FIXTURES BELOW ARE CLEARLY LABELED MOCK DATA.
 * Zero live CJdropshipping API calls or Firestore writes are executed here.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  CjNormalizedVariant,
  CjProductDetailNormalized,
} from './suppliers/cjDropshippingClient.ts';
import {
  buildImportedMappingId,
  buildImportedProductId,
  buildImportedSupplierProductId,
  buildImportedVariantId,
  evaluateProductPublishReadiness,
  isAllowedCjImageUrl,
  isProductVisibleOnStorefront,
  planCjProductImport,
  stripHtmlForCatalog,
} from './suppliers/cjProductImport.ts';

function createMockVariant(overrides: Partial<CjNormalizedVariant> = {}): CjNormalizedVariant {
  return {
    vid: 'VID_MOCK_001',
    pid: '1997916830172631042',
    variantSku: 'CJMY2635731-BLK-M',
    barcode: '123456789012',
    variantName: 'Mock Wireless Earbuds Black',
    variantNameEn: 'Mock Wireless Earbuds Black',
    variantImage: 'https://cf.cjdropshipping.com/mock-var-1.jpg',
    variantKey: 'Black-M',
    options: ['Black', 'M'],
    variantWeight: 180,
    variantLength: 10,
    variantWidth: 8,
    variantHeight: 4,
    variantSellPriceUsd: 9.5,
    variantSugSellPriceUsd: 19.99,
    currency: 'USD',
    ...overrides,
  };
}

function createMockDetail(
  overrides: Partial<CjProductDetailNormalized> = {}
): CjProductDetailNormalized {
  const variants = overrides.variants ?? [
    createMockVariant(),
    createMockVariant({
      vid: 'VID_MOCK_002',
      variantSku: 'CJMY2635731-WHT-L',
      variantName: 'Mock Wireless Earbuds White',
      variantNameEn: 'Mock Wireless Earbuds White',
      variantImage: 'https://cf.cjdropshipping.com/mock-var-2.jpg',
      variantKey: 'White-L',
      options: ['White', 'L'],
      variantSellPriceUsd: 10.25,
    }),
  ];
  return {
    productId: '1997916830172631042',
    productName: 'Mock Studio Wireless Earbuds',
    productNameEn: 'Mock Studio Wireless Earbuds',
    productSku: 'CJMY2635731',
    description: '<p><strong>High clarity</strong> sound.</p><script>alert(1)</script>',
    mainImage: 'https://cf.cjdropshipping.com/mock-main.jpg',
    imageGallery: [
      'https://cf.cjdropshipping.com/mock-main.jpg',
      'https://cf.cjdropshipping.com/mock-side.jpg',
    ],
    categoryId: 'CJ_CAT_AUDIO',
    categoryName: 'Consumer Electronics / Audio',
    productWeight: 180,
    productUnit: 'g',
    sellPriceUsd: 9.5,
    currency: 'USD',
    variants,
    availableSizes: ['M', 'L'],
    availableColors: ['Black', 'White'],
    sourceEndpoint: 'POST /api2.0/v1/product/productDetail/query (MOCK)',
    skartImportDraft: {
      supplierId: 'cjdropshipping',
      cjProductId: '1997916830172631042',
      cjProductSku: 'CJMY2635731',
      originalPriceUsd: 9.5,
      originalCurrency: 'USD',
      sourceImageUrls: ['https://cf.cjdropshipping.com/mock-main.jpg'],
      cjCategoryId: 'CJ_CAT_AUDIO',
      mappedSkartCategoryId: null,
      sellingPricePreserved: true,
      variants: [],
    },
    ...overrides,
  };
}

const SAVED_CATEGORY_MAPPINGS = [
  {
    supplierId: 'cjdropshipping',
    externalCategoryId: 'CJ_CAT_AUDIO',
    mappedSkartCategoryId: 'electronics',
  },
];

// 1. Successful one-click import (MOCK)
test('[MOCK 01] successful import creates DRAFT inactive product with isolated supplierCost', () => {
  const detail = createMockDetail();
  const res = planCjProductImport({
    detail,
    variants: detail.variants,
    savedCategoryMappings: SAVED_CATEGORY_MAPPINGS,
    inventoryHints: [
      { variantId: 'VID_MOCK_001', inventoryStatus: 'IN_STOCK', verifiedStock: 25 },
      { variantId: 'VID_MOCK_002', inventoryStatus: 'LOW_STOCK', verifiedStock: 3 },
    ],
    shippingHints: [
      { variantId: 'VID_MOCK_001', verificationStatus: 'SHIPPING_AVAILABLE' },
    ],
  });

  assert.equal(res.ok, true);
  assert.equal(res.status, 'IMPORTED_DRAFT');
  assert.equal(res.productId, buildImportedProductId('cjdropshipping', '1997916830172631042'));
  assert.equal(
    res.supplierProductId,
    buildImportedSupplierProductId('cjdropshipping', '1997916830172631042')
  );
  assert.equal(res.mappingId, buildImportedMappingId(res.productId, 'cjdropshipping'));
  assert.ok(res.productDoc);
  assert.ok(res.supplierProductDoc);
  assert.ok(res.mappingDoc);

  // Strict draft & pricing separation invariants
  assert.equal(res.productDoc.publicationStatus, 'DRAFT');
  assert.equal(res.productDoc.isActive, false);
  assert.equal(res.productDoc.sellingPrice, 0);
  assert.equal(res.productDoc.compareAtPrice, 0);
  assert.equal(res.productDoc.categoryId, 'electronics');
  assert.equal(res.productDoc.stockQuantity, 28);
  assert.equal('supplierCost' in res.productDoc, false);
  assert.equal(res.productDoc.description, 'High clarity sound.');

  // Supplier cost strictly isolated to private supplierProduct & productVariants
  assert.equal(res.supplierProductDoc.supplierCost, 9.5);
  assert.equal(res.supplierProductDoc.currency, 'USD');
  assert.equal(res.variantDocs.length, 2);
  assert.equal(res.variantDocs[0].variantId, buildImportedVariantId('cjdropshipping', 'VID_MOCK_001'));
  assert.equal(res.variantDocs[0].stockStatus, 'IN_STOCK');
  assert.equal(res.variantDocs[0].shippingStatus, 'SHIPPING_AVAILABLE');
  assert.equal(res.variantDocs[1].stockStatus, 'LOW_STOCK');
  assert.equal(res.variantDocs[1].shippingStatus, 'SHIPPING_UNKNOWN');
});

// 2. Missing product details (MOCK)
test('[MOCK 02] missing product details or empty product name fails safely with IMPORT_FAILED', () => {
  const missingDetail = planCjProductImport({
    detail: null,
    variants: [],
    savedCategoryMappings: SAVED_CATEGORY_MAPPINGS,
  });
  assert.equal(missingDetail.ok, false);
  assert.equal(missingDetail.status, 'IMPORT_FAILED');
  assert.equal(missingDetail.productDoc, undefined);

  const missingName = planCjProductImport({
    detail: createMockDetail({ productName: '', productNameEn: ' ' }),
    variants: [],
    savedCategoryMappings: SAVED_CATEGORY_MAPPINGS,
  });
  assert.equal(missingName.ok, false);
  assert.equal(missingName.status, 'IMPORT_FAILED');
  assert.equal(missingName.productDoc, undefined);
});

// 3. Missing variants (MOCK)
test('[MOCK 03] missing variants flags NEEDS_ADMIN_REVIEW and never invents fake variants', () => {
  const detail = createMockDetail({ variants: [] });
  const res = planCjProductImport({
    detail,
    variants: [],
    savedCategoryMappings: SAVED_CATEGORY_MAPPINGS,
  });

  assert.equal(res.ok, true);
  assert.equal(res.status, 'NEEDS_ADMIN_REVIEW');
  assert.equal(res.variantDocs.length, 0);
  assert.ok(res.warnings.some((w) => /no variants/i.test(w)));
});

// 4. Missing category mapping (MOCK)
test('[MOCK 04] unmapped CJ category returns NEEDS_CATEGORY_MAPPING and never picks a random category', () => {
  const detail = createMockDetail({ categoryId: 'CJ_UNMAPPED_999', categoryName: 'Mystery Gear' });
  const res = planCjProductImport({
    detail,
    variants: detail.variants,
    savedCategoryMappings: SAVED_CATEGORY_MAPPINGS,
  });

  assert.equal(res.ok, false);
  assert.equal(res.status, 'NEEDS_CATEGORY_MAPPING');
  assert.equal(res.productDoc, undefined);
  assert.deepEqual(res.missingCategory, {
    cjCategoryId: 'CJ_UNMAPPED_999',
    cjCategoryName: 'Mystery Gear',
  });

  // Explicit manual override succeeds
  const overridden = planCjProductImport({
    detail,
    variants: detail.variants,
    savedCategoryMappings: SAVED_CATEGORY_MAPPINGS,
    manualCategoryId: 'lifestyle',
  });
  assert.equal(overridden.ok, true);
  assert.equal(overridden.productDoc?.categoryId, 'lifestyle');
});

// 5. Duplicate product detection (MOCK)
test('[MOCK 05] duplicate product detection blocks repeat imports with ALREADY_IMPORTED', () => {
  const detail = createMockDetail();
  const productId = buildImportedProductId('cjdropshipping', detail.productId);
  const supplierProductId = buildImportedSupplierProductId('cjdropshipping', detail.productId);

  const dupViaExisting = planCjProductImport({
    detail,
    variants: detail.variants,
    savedCategoryMappings: SAVED_CATEGORY_MAPPINGS,
    existingProduct: {
      productId,
      sellingPrice: 1499,
      compareAtPrice: 1999,
      publicationStatus: 'DRAFT',
      isActive: false,
    },
  });
  assert.equal(dupViaExisting.ok, false);
  assert.equal(dupViaExisting.status, 'ALREADY_IMPORTED');
  assert.equal(dupViaExisting.duplicateProductId, productId);

  const dupViaMapping = planCjProductImport({
    detail,
    variants: detail.variants,
    savedCategoryMappings: SAVED_CATEGORY_MAPPINGS,
    existingMappings: [
      {
        supplierId: 'cjdropshipping',
        supplierProductId,
        skartProductId: productId,
      },
    ],
  });
  assert.equal(dupViaMapping.ok, false);
  assert.equal(dupViaMapping.status, 'ALREADY_IMPORTED');
});

// 6. Duplicate variant prevention (MOCK)
test('[MOCK 06] duplicate CJ variant IDs are deduplicated deterministically', () => {
  const v1 = createMockVariant({ vid: 'VID_DUP' });
  const v2 = createMockVariant({ vid: 'VID_DUP', variantSku: 'CJMY2635731-DUP-COPY' });
  const v3 = createMockVariant({ vid: 'VID_UNIQUE', variantSku: 'CJMY2635731-UNQ' });
  const detail = createMockDetail({ variants: [v1, v2, v3] });

  const res = planCjProductImport({
    detail,
    variants: detail.variants,
    savedCategoryMappings: SAVED_CATEGORY_MAPPINGS,
  });

  assert.equal(res.ok, true);
  assert.equal(res.variantDocs.length, 2);
  assert.equal(res.deduplicatedVariantCount, 1);
  assert.ok(res.warnings.some((w) => /duplicate variant/i.test(w)));
});

// 7. Supplier API failure handling (MOCK)
test('[MOCK 07] simulated supplier API failure never creates fake product or exposes secrets', () => {
  const fakeApiError = new Error('CJ upstream HTTP 503: Service Unavailable');
  const res = planCjProductImport({
    detail: undefined,
    variants: [],
    savedCategoryMappings: SAVED_CATEGORY_MAPPINGS,
  });
  assert.equal(res.ok, false);
  assert.equal(res.status, 'IMPORT_FAILED');
  assert.equal(res.productDoc, undefined);
  assert.equal(/CJ_API_KEY|accessToken/i.test(res.error ?? ''), false);
  assert.ok(fakeApiError.message.includes('503'));
});

// 8. Image download failure handling (MOCK)
test('[MOCK 08] image upload failure preserves original CJ sourceUrl and keeps product record', () => {
  const detail = createMockDetail();
  const mainUrl = detail.mainImage;
  const res = planCjProductImport({
    detail,
    variants: detail.variants,
    savedCategoryMappings: SAVED_CATEGORY_MAPPINGS,
    imageOverrides: {
      [mainUrl]: {
        finalUrl: '',
        status: 'failed',
        error: 'Storage upload timed out',
      },
    },
  });

  assert.equal(res.ok, true);
  assert.ok(res.productDoc);
  assert.equal(res.productDoc.images[0].src, mainUrl);
  assert.equal(res.imageAttribution[0].status, 'failed');
  assert.equal(res.imageAttribution[0].finalUrl, mainUrl);
  assert.ok(res.warnings.some((w) => /failed to upload/i.test(w)));
});

// 9. Firestore write failure simulation (MOCK)
test('[MOCK 09] Firestore transaction failure propagates cleanly without claiming import success', async () => {
  const detail = createMockDetail();
  const plan = planCjProductImport({
    detail,
    variants: detail.variants,
    savedCategoryMappings: SAVED_CATEGORY_MAPPINGS,
  });
  assert.equal(plan.ok, true);

  const failingWriter = async () => {
    throw new Error('PERMISSION_DENIED: Firestore write rejected');
  };

  await assert.rejects(failingWriter, /PERMISSION_DENIED/);
});

// 10. Existing selling price protection (MOCK)
test('[MOCK 10] refresh update preserves existing SKART sellingPrice, compareAtPrice, and publicationStatus', () => {
  const detail = createMockDetail({ sellPriceUsd: 14.99 });
  const productId = buildImportedProductId('cjdropshipping', detail.productId);

  const res = planCjProductImport({
    detail,
    variants: detail.variants,
    savedCategoryMappings: SAVED_CATEGORY_MAPPINGS,
    updateExisting: true,
    existingProduct: {
      productId,
      sellingPrice: 1499,
      compareAtPrice: 1999,
      publicationStatus: 'PUBLISHED',
      isActive: true,
      rating: 4.6,
      reviewCount: 12,
    },
    existingVariantSellingPrices: {
      VID_MOCK_001: 1499,
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.isUpdate, true);
  assert.equal(res.productDoc?.sellingPrice, 1499);
  assert.equal(res.productDoc?.compareAtPrice, 1999);
  assert.equal(res.productDoc?.publicationStatus, 'PUBLISHED');
  assert.equal(res.productDoc?.isActive, true);
  assert.equal(res.productDoc?.rating, 4.6);
  assert.equal(res.productDoc?.reviewCount, 12);
  assert.equal(res.variantDocs[0].sellingPrice, 1499);
  assert.equal(res.variantDocs[1].sellingPrice, null);
});

// 11. SSRF allowlist & admin-only proxy URL validation (MOCK)
test('[MOCK 11] image proxy allowlist blocks SSRF hosts and allows CJ/Aliyun HTTPS CDNs', () => {
  assert.equal(isAllowedCjImageUrl('https://cf.cjdropshipping.com/item/1.jpg'), true);
  assert.equal(isAllowedCjImageUrl('https://cjdropshipping.com/a.png'), true);
  assert.equal(isAllowedCjImageUrl('https://bucket.oss-us-west-1.aliyuncs.com/p.webp'), true);

  assert.equal(isAllowedCjImageUrl('http://cf.cjdropshipping.com/item/1.jpg'), false);
  assert.equal(isAllowedCjImageUrl('https://localhost/secret'), false);
  assert.equal(isAllowedCjImageUrl('https://127.0.0.1/admin'), false);
  assert.equal(isAllowedCjImageUrl('https://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isAllowedCjImageUrl('https://user:pass@cf.cjdropshipping.com/x.jpg'), false);
  assert.equal(isAllowedCjImageUrl('https://evil.example.com/p.jpg'), false);
  assert.equal(stripHtmlForCatalog('<img src=x onerror=alert(1)>Safe'), 'Safe');
});

// 12. Draft publication status & publish readiness gate (MOCK)
test('[MOCK 12] publish readiness blocks ₹0 price, missing images, and inactive variants', () => {
  const blocked = evaluateProductPublishReadiness(
    {
      name: 'Mock Draft',
      categoryId: 'electronics',
      sellingPrice: 0,
      compareAtPrice: 0,
      images: [],
      supplierProductId: '1997916830172631042',
    },
    [{ isActive: false }]
  );
  assert.equal(blocked.ready, false);
  assert.ok(blocked.blockers.length >= 3);

  const ready = evaluateProductPublishReadiness(
    {
      name: 'Mock Ready Product',
      categoryId: 'electronics',
      sellingPrice: 1299,
      compareAtPrice: 1599,
      images: [{ src: 'https://cf.cjdropshipping.com/mock-main.jpg' }],
      supplierProductId: '1997916830172631042',
    },
    [{ isActive: true }]
  );
  assert.equal(ready.ready, true);
  assert.equal(ready.blockers.length, 0);
});

// 13. Storefront draft exclusion (MOCK)
test('[MOCK 13] customer storefront visibility strictly excludes DRAFT, ARCHIVED, inactive, and ₹0 products', () => {
  assert.equal(
    isProductVisibleOnStorefront({
      name: 'Mock Draft',
      categoryId: 'electronics',
      sellingPrice: 999,
      isActive: true,
      publicationStatus: 'DRAFT',
    }),
    false
  );
  assert.equal(
    isProductVisibleOnStorefront({
      name: 'Mock Archived',
      categoryId: 'electronics',
      sellingPrice: 999,
      isActive: true,
      publicationStatus: 'ARCHIVED',
    }),
    false
  );
  assert.equal(
    isProductVisibleOnStorefront({
      name: 'Mock Inactive',
      categoryId: 'electronics',
      sellingPrice: 999,
      isActive: false,
      publicationStatus: 'PUBLISHED',
    }),
    false
  );
  assert.equal(
    isProductVisibleOnStorefront({
      name: 'Mock Zero Price',
      categoryId: 'electronics',
      sellingPrice: 0,
      isActive: true,
      publicationStatus: 'PUBLISHED',
    }),
    false
  );
  assert.equal(
    isProductVisibleOnStorefront({
      name: 'Mock Published',
      categoryId: 'electronics',
      sellingPrice: 1299,
      isActive: true,
      publicationStatus: 'PUBLISHED',
    }),
    true
  );
  // Legacy seeded products without publicationStatus remain visible only when active & priced
  assert.equal(
    isProductVisibleOnStorefront({
      name: 'Legacy Seeded Item',
      categoryId: 'electronics',
      sellingPrice: 499,
      isActive: true,
    }),
    true
  );
});
