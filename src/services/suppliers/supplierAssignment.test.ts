import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REAL_CJ_SUPPLIER_ID,
  REAL_CJ_SUPPLIER_NAME,
  buildRealCjSupplierSeedRecord,
  buildSelectableSuppliers,
  deriveHonestCjIntegrationStatus,
  hasLockedSupplierSyncIdentity,
  isRealCjImportedProduct,
  pickDefaultNonDemoSupplierId,
  validateSupplierAssignmentChange,
} from './supplierAssignment.ts';
import { planCjProductImport } from './cjProductImport.ts';
import type {
  AdminProductRecord,
  AdminProductVariantRecord,
  AdminSupplierProductRecord,
  AdminSupplierRecord,
} from '../../types/admin.ts';

function makeSupplier(overrides: Partial<AdminSupplierRecord>): AdminSupplierRecord {
  return {
    supplierId: 'sup-custom',
    supplierName: 'Custom Supplier',
    adapterKey: 'indian_domestic',
    integrationStatus: 'disabled_not_configured',
    status: 'disabled',
    supportedCountries: ['IN'],
    supportedPaymentMethods: ['upi'],
    supportsCod: false,
    warehouseCountry: 'IN',
    isActive: false,
    updatedAtIso: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeProduct(overrides: Partial<AdminProductRecord>): AdminProductRecord {
  return {
    productId: 'prod_test_1',
    slug: 'prod-test-1',
    name: 'Test Product',
    brand: 'SKART',
    categoryId: 'electronics',
    shortDescription: '',
    description: '',
    highlights: [],
    images: [],
    sellingPrice: 999,
    compareAtPrice: 1299,
    colors: [{ name: 'Black', hex: '#111827' }],
    sizes: ['One Size'],
    variants: [],
    collections: [],
    inStock: true,
    stockQuantity: 10,
    codEligibleByProduct: false,
    supplierSupportsCod: false,
    supplierId: '',
    supplierRefLabel: 'SKART Partner Hub',
    fulfilmentTypeLabel: 'Managed Fulfilment',
    supportedShippingMethodIds: [],
    returnWindowDays: 7,
    estimatedDaysMin: 3,
    estimatedDaysMax: 6,
    shippingChargeInr: 0,
    freeDeliveryEligible: false,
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

const DEMO_SUPPLIERS: AdminSupplierRecord[] = [
  makeSupplier({
    supplierId: 'sup-mumbai-express',
    supplierName: 'Mumbai Express Demo Hub',
    adapterKey: 'indian_domestic',
    supportsCod: true,
  }),
  makeSupplier({
    supplierId: 'sup-global-prepaid',
    supplierName: 'Global Prepaid Demo Supplier',
    adapterKey: 'cjdropshipping',
    supportsCod: false,
  }),
];

test('always exposes the real cjdropshipping supplier without fabricating verification', () => {
  const options = buildSelectableSuppliers({
    firestoreSuppliers: DEMO_SUPPLIERS,
    cjDiagnostics: null,
  });

  const realCj = options.find((o) => o.supplierId === REAL_CJ_SUPPLIER_ID);
  assert.ok(realCj, 'real cjdropshipping supplier option must be exposed');
  assert.equal(realCj.supplierName, REAL_CJ_SUPPLIER_NAME);
  assert.equal(realCj.isPersistedInFirestore, false);
  assert.equal(realCj.integrationStatus, 'disabled_not_configured');
  assert.equal(realCj.classification.isVerified, false);
  assert.equal(realCj.classification.codAllowedBySupplier, false);
  assert.equal(realCj.supportsCod, false);

  // Existing demo supplier IDs are preserved untouched
  assert.ok(options.some((o) => o.supplierId === 'sup-mumbai-express'));
  assert.ok(options.some((o) => o.supplierId === 'sup-global-prepaid'));
});

test('does not assign demo suppliers as default for new manual products', () => {
  assert.equal(pickDefaultNonDemoSupplierId(DEMO_SUPPLIERS), '');

  const withRealDomestic = [
    ...DEMO_SUPPLIERS,
    makeSupplier({
      supplierId: 'sup-jaipur-verified',
      supplierName: 'Jaipur Textiles',
      adapterKey: 'indian_domestic',
      integrationStatus: 'disabled_not_configured',
    }),
  ];
  assert.equal(pickDefaultNonDemoSupplierId(withRealDomestic), 'sup-jaipur-verified');
});

test('blocks demo suppliers (including sup-global-prepaid) for real CJ-imported products', () => {
  const cjProduct = makeProduct({
    productId: 'prod_cjdropshipping_123456',
    supplierId: 'cjdropshipping',
    supplierProductId: '123456',
    supplierSKU: 'CJ-SKU-1',
    importStatus: 'IMPORTED_DRAFT',
    isDemoData: false,
  });

  assert.equal(isRealCjImportedProduct({ existingProduct: cjProduct }), true);

  const options = buildSelectableSuppliers({
    firestoreSuppliers: DEMO_SUPPLIERS,
    context: { existingProduct: cjProduct },
  });

  const demoGlobal = options.find((o) => o.supplierId === 'sup-global-prepaid');
  const demoMumbai = options.find((o) => o.supplierId === 'sup-mumbai-express');
  const realCj = options.find((o) => o.supplierId === 'cjdropshipping');

  assert.equal(demoGlobal?.disabledForProduct, true);
  assert.equal(demoMumbai?.disabledForProduct, true);
  assert.equal(realCj?.disabledForProduct, false);

  const blockedCheck = validateSupplierAssignmentChange({
    context: { existingProduct: cjProduct },
    nextSupplierId: 'sup-global-prepaid',
    nextSupplier: DEMO_SUPPLIERS[1],
    requestedCodEligible: false,
  });
  assert.equal(blockedCheck.allowed, false);
  assert.equal(blockedCheck.blockedDemoForCj, true);
  assert.equal(blockedCheck.effectiveCodAllowed, false);
});

test('locks supplier reassignment when product has linked sync identifiers or variants', () => {
  const realDomestic = makeSupplier({
    supplierId: 'sup-verified-india',
    supplierName: 'Verified India Hub',
    adapterKey: 'indian_domestic',
    integrationStatus: 'connected',
    supportsCod: true,
    isActive: true,
  });

  const syncedCjProduct = makeProduct({
    productId: 'prod_cjdropshipping_999',
    supplierId: 'cjdropshipping',
    supplierProductId: '999',
    supplierSKU: 'CJ-999',
    importStatus: 'IMPORTED_DRAFT',
  });
  const cjVariant: Pick<AdminProductVariantRecord, 'supplierId' | 'supplierVariantId' | 'supplierSKU'> = {
    supplierId: 'cjdropshipping',
    supplierVariantId: 'vid-999-a',
    supplierSKU: 'CJ-999-A',
  };

  const lock = hasLockedSupplierSyncIdentity({
    existingProduct: syncedCjProduct,
    linkedVariants: [cjVariant],
  });
  assert.equal(lock.locked, true);
  assert.equal(lock.syncSupplierId, 'cjdropshipping');

  const reassignAttempt = validateSupplierAssignmentChange({
    context: { existingProduct: syncedCjProduct, linkedVariants: [cjVariant] },
    nextSupplierId: realDomestic.supplierId,
    nextSupplier: realDomestic,
    requestedCodEligible: true,
  });
  assert.equal(reassignAttempt.allowed, false);
  assert.equal(reassignAttempt.lockedForSync, true);
  assert.equal(reassignAttempt.effectiveCodAllowed, false);

  // Keeping same supplier ID is allowed, with COD strictly blocked for CJ
  const sameSupplierCheck = validateSupplierAssignmentChange({
    context: { existingProduct: syncedCjProduct, linkedVariants: [cjVariant] },
    nextSupplierId: 'cjdropshipping',
    requestedCodEligible: true,
  });
  assert.equal(sameSupplierCheck.allowed, true);
  assert.equal(sameSupplierCheck.effectiveCodAllowed, false);
});

test('blocks reassignment on domestic products with linked supplierProducts SKU mappings', () => {
  const domestic = makeProduct({
    productId: 'prd_dom_1',
    supplierId: 'sup-dom-a',
    supplierSKU: 'DOM-SKU-1',
  });
  const sp: Pick<
    AdminSupplierProductRecord,
    'supplierId' | 'externalProductId' | 'externalSKU' | 'supplierSKU' | 'supplierProductId'
  > = {
    supplierId: 'sup-dom-a',
    externalProductId: 'EXT-1',
    externalSKU: 'DOM-SKU-1',
    supplierSKU: 'DOM-SKU-1',
    supplierProductId: 'sp_dom_1',
  };

  const check = validateSupplierAssignmentChange({
    context: { existingProduct: domestic, linkedSupplierProduct: sp },
    nextSupplierId: 'sup-dom-b',
    nextSupplier: makeSupplier({ supplierId: 'sup-dom-b', supplierName: 'Domestic B' }),
    requestedCodEligible: false,
  });
  assert.equal(check.allowed, false);
  assert.equal(check.lockedForSync, true);
});

test('keeps unverified domestic, demo, and CJ suppliers strictly blocked from COD', () => {
  const unverified = makeSupplier({
    supplierId: 'sup-unverified-in',
    supplierName: 'Unverified Domestic',
    adapterKey: 'indian_domestic',
    integrationStatus: 'disabled_not_configured',
    supportsCod: true, // Even if raw doc has stale true flag!
  });
  const verified = makeSupplier({
    supplierId: 'sup-verified-in',
    supplierName: 'Verified Domestic',
    adapterKey: 'indian_domestic',
    integrationStatus: 'connected',
    supportsCod: true,
    isActive: true,
  });

  const unvCheck = validateSupplierAssignmentChange({
    context: { existingProduct: makeProduct({ supplierId: unverified.supplierId }) },
    nextSupplierId: unverified.supplierId,
    nextSupplier: unverified,
    requestedCodEligible: true,
  });
  assert.equal(unvCheck.allowed, true);
  assert.equal(unvCheck.effectiveCodAllowed, false);
  assert.ok(unvCheck.codBlockReason);

  const verCheck = validateSupplierAssignmentChange({
    context: { existingProduct: makeProduct({ supplierId: verified.supplierId }) },
    nextSupplierId: verified.supplierId,
    nextSupplier: verified,
    requestedCodEligible: true,
  });
  assert.equal(verCheck.allowed, true);
  assert.equal(verCheck.effectiveCodAllowed, true);
});

test('CJ product import retains supplierId, externalProductId, variant SKU and never fabricates stock/shipping', () => {
  const detail = {
    productId: 'CJPROD-7788',
    productName: 'Minimal Desk Lamp',
    productNameEn: 'Minimal Desk Lamp',
    productSku: 'CJ-LAMP-MAIN',
    categoryId: 'CAT-1',
    categoryName: 'Lighting',
    description: '<p>Desk lamp</p>',
    mainImage: 'https://cf.cjdropshipping.com/lamp.jpg',
    imageGallery: ['https://cf.cjdropshipping.com/lamp.jpg'],
    sellPriceUsd: 4.5,
    availableColors: ['White'],
    availableSizes: ['Standard'],
    material: 'ABS',
    productWeight: 320,
    productUnit: 'pcs',
    currency: 'USD' as const,
    variants: [],
    skartImportDraft: {
      supplierId: 'cjdropshipping' as const,
      cjProductId: 'CJPROD-7788',
      cjProductSku: 'CJ-LAMP-MAIN',
      originalPriceUsd: 4.5,
      originalCurrency: 'USD',
      sourceImageUrls: ['https://cf.cjdropshipping.com/lamp.jpg'],
      cjCategoryId: 'CAT-1',
      mappedSkartCategoryId: 'home-kitchen',
      sellingPricePreserved: true as const,
      variants: [],
    },
    sourceEndpoint: '/api2.0/v1/product/query',
  };
  const variant = {
    vid: 'VID-7788-W',
    pid: 'CJPROD-7788',
    variantName: 'White',
    variantNameEn: 'White',
    variantSku: 'CJ-LAMP-WHT',
    variantKey: 'White',
    options: ['White'],
    variantImage: 'https://cf.cjdropshipping.com/lamp-w.jpg',
    variantSellPriceUsd: 4.5,
    variantSugSellPriceUsd: 9.0,
    currency: 'USD' as const,
    variantWeight: 320,
    variantLength: 10,
    variantWidth: 10,
    variantHeight: 20,
    barcode: '',
  };

  // Rejects demo supplier ID explicitly
  const rejected = planCjProductImport({
    supplierId: 'sup-global-prepaid',
    detail,
    variants: [variant],
    savedCategoryMappings: [
      { supplierId: 'sup-global-prepaid', externalCategoryId: 'CAT-1', mappedSkartCategoryId: 'home-kitchen' },
    ],
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.status, 'IMPORT_FAILED');
  assert.match(rejected.error ?? '', /demo/i);

  // Accepts canonical real CJ supplier ID and retains full sync identity honestly
  const okPlan = planCjProductImport({
    supplierId: 'cjdropshipping',
    detail,
    variants: [variant],
    savedCategoryMappings: [
      { supplierId: 'cjdropshipping', externalCategoryId: 'CAT-1', mappedSkartCategoryId: 'home-kitchen' },
    ],
  });
  assert.equal(okPlan.ok, true);
  assert.equal(okPlan.productDoc?.supplierId, 'cjdropshipping');
  assert.equal(okPlan.productDoc?.supplierProductId, 'CJPROD-7788');
  assert.equal(okPlan.productDoc?.supplierSKU, 'CJ-LAMP-MAIN');
  assert.equal(okPlan.productDoc?.codEligibleByProduct, false);
  assert.equal(okPlan.productDoc?.supplierSupportsCod, false);
  assert.equal(okPlan.productDoc?.isDemoData, false);
  assert.equal(okPlan.productDoc?.stockQuantity, 0);
  assert.equal(okPlan.productDoc?.publicationStatus, 'DRAFT');
  assert.equal(okPlan.supplierProductDoc?.externalProductId, 'CJPROD-7788');
  assert.equal(okPlan.supplierProductDoc?.supplierSKU, 'CJ-LAMP-MAIN');
  assert.equal(okPlan.variantDocs[0]?.supplierId, 'cjdropshipping');
  assert.equal(okPlan.variantDocs[0]?.supplierVariantId, 'VID-7788-W');
  assert.equal(okPlan.variantDocs[0]?.supplierSKU, 'CJ-LAMP-WHT');
  assert.equal(okPlan.variantDocs[0]?.stockStatus, 'UNKNOWN');
  assert.equal(okPlan.variantDocs[0]?.shippingStatus, 'SHIPPING_UNKNOWN');
  assert.equal(okPlan.variantDocs[0]?.verifiedStock, null);
});

test('deriveHonestCjIntegrationStatus & seed record never fabricate verification or COD', () => {
  assert.equal(deriveHonestCjIntegrationStatus(null), 'disabled_not_configured');
  assert.equal(
    deriveHonestCjIntegrationStatus({ status: 'Authentication Failed', hasCjApiKey: true }),
    'error'
  );
  assert.equal(
    deriveHonestCjIntegrationStatus({
      status: 'Connected',
      hasCjApiKey: true,
      liveProductApisStatusLabel: 'Live Product APIs Disabled',
    }),
    'configured_inactive'
  );
  assert.equal(
    deriveHonestCjIntegrationStatus({
      status: 'Connected',
      hasCjApiKey: true,
      liveProductApisStatusLabel: 'Live Product APIs Ready',
    }),
    'connected'
  );

  const seed = buildRealCjSupplierSeedRecord(null);
  assert.equal(seed.supplierId, 'cjdropshipping');
  assert.equal(seed.adapterKey, 'cjdropshipping');
  assert.equal(seed.supportsCod, false);
  assert.deepEqual(seed.supportedPaymentMethods, ['upi']);
  assert.equal(seed.isActive, false);
  assert.equal(seed.integrationStatus, 'disabled_not_configured');
});
