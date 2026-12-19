import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createCjV2UnifiedAdapter,
  fetchCjAvailableLogisticsNormalized,
  fetchCjCategoriesNormalized,
  fetchCjFreightCalculateNormalized,
  fetchCjFreightCalculateTipNormalized,
  fetchCjInventoryByPidNormalized,
  fetchCjInventoryBySkuNormalized,
  fetchCjInventoryByVidNormalized,
  fetchCjProductDetailQueryNormalized,
  fetchCjProductListNormalized,
  fetchCjProductVariantsNormalized,
  fetchCjReachableCountriesNormalized,
} from './suppliers/adapters/cjdropshippingAdapter.ts';
import {
  CJ_ENDPOINTS,
  assertValidCjCategoryData,
  buildCjInventoryDocId,
  buildCjOrderDryRunPreview,
  buildCjProductListCacheKey,
  buildCjShippingQuoteDocId,
  buildCjVariantCacheKey,
  buildSupplierCategoryDocId,
  callCjApiV2,
  canUseCjRefreshToken,
  clampLowStockThreshold,
  evaluateCjInventoryStatus,
  evaluateCjShippingStatus,
  evaluateCjTokenState,
  fetchCjAccessToken,
  findExistingCjProductMatch,
  flattenCjCategories,
  mapCjAuthErrorToStatusLabel,
  mapCjProductToSkartDraft,
  normalizeCjFreightQuotes,
  normalizeCjInventorySnapshot,
  normalizeCjProductDetailQueryResponse,
  normalizeCjProductListV2Response,
  normalizeCjStockResponse,
  normalizeCjVariantsResponse,
  redactCjSecrets,
  validateCjFreightTipInput,
  validateCjProductId,
  validateCjProductListQuery,
  validateCjSku,
  validateCjVariantQuery,
  validateCountryIso2,
  validateLogisticsName,
  validateOptionalIndianPincode,
  validatePositiveQuantity,
  verifyCjIndiaCod,
  type FetchLike,
} from './suppliers/cjDropshippingClient.ts';
import { SupplierIntegrationError, normalizeSupplierError } from './suppliers/errors.ts';
import {
  evaluateCheckoutShippingEligibility,
  evaluateStorefrontInventoryAvailability,
} from '../utils/commerce.ts';

/**
 * Automated unit tests using MOCK CJdropshipping API V2.0 responses ONLY.
 * No real CJ_API_KEY is used and no live network requests are sent.
 */
function mockJsonResponse(status: number, payload: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return JSON.stringify(payload);
    },
  };
}

describe('Phase 5 CJdropshipping API V2.0 Authentication (MOCK Responses Only)', () => {
  it('Scenario 1 — missing secret: throws NOT_CONFIGURED and maps to "Not Configured"', async () => {
    let caught: unknown;
    try {
      await fetchCjAccessToken({ apiKey: '   ' });
    } catch (err) {
      caught = err;
    }
    assert.ok(caught instanceof SupplierIntegrationError);
    assert.equal(caught.code, 'NOT_CONFIGURED');
    assert.equal(mapCjAuthErrorToStatusLabel(caught), 'Not Configured');
  });

  it('Scenario 2 — invalid API key: rejects HTTP 401 and CJ code 1600001 as "Authentication Failed"', async () => {
    const http401: FetchLike = async () =>
      mockJsonResponse(401, { code: 401, result: false, success: false, message: 'Unauthorized' });
    let err401: unknown;
    try {
      await fetchCjAccessToken({ apiKey: 'BAD_MOCK_KEY', fetchFn: http401 });
    } catch (e) {
      err401 = e;
    }
    assert.ok(err401 instanceof SupplierIntegrationError);
    assert.equal(err401.code, 'INVALID_CREDENTIALS');
    assert.equal(mapCjAuthErrorToStatusLabel(err401), 'Authentication Failed');

    const cjAuthErr: FetchLike = async () =>
      mockJsonResponse(200, { code: 1600001, result: false, success: false, message: 'Invalid API key' });
    let err1600001: unknown;
    try {
      await fetchCjAccessToken({ apiKey: 'BAD_MOCK_KEY', fetchFn: cjAuthErr });
    } catch (e) {
      err1600001 = e;
    }
    assert.ok(err1600001 instanceof SupplierIntegrationError);
    assert.equal(err1600001.code, 'INVALID_CREDENTIALS');
    assert.equal(mapCjAuthErrorToStatusLabel(err1600001), 'Authentication Failed');
  });

  it('Scenario 3 — successful auth: validates official response schema, rejects success:false or missing expiry', async () => {
    let seenUrl = '';
    let seenBody = '';
    const futureIso = new Date(Date.now() + 180 * 86400 * 1000).toISOString();
    const createIso = new Date().toISOString();

    const okFetch: FetchLike = async (url, init) => {
      seenUrl = url;
      seenBody = init?.body ?? '';
      return mockJsonResponse(200, {
        code: 200,
        result: true,
        success: true,
        requestId: 'mock-req-id-001',
        message: 'Success',
        data: {
          openId: 123456,
          accessToken: 'mock_access_token_value',
          accessTokenExpiryDate: futureIso,
          refreshToken: 'mock_refresh_token_value',
          refreshTokenExpiryDate: futureIso,
          createDate: createIso,
        },
      });
    };

    const token = await fetchCjAccessToken({ apiKey: 'MOCK_CJ_KEY_123', fetchFn: okFetch });
    assert.equal(seenUrl, CJ_ENDPOINTS.getAccessToken);
    assert.deepEqual(JSON.parse(seenBody), { apiKey: 'MOCK_CJ_KEY_123' });
    assert.equal(token.openId, 123456);
    assert.equal(token.accessToken, 'mock_access_token_value');
    assert.equal(token.accessTokenExpiryDate, futureIso);
    assert.equal(token.refreshToken, 'mock_refresh_token_value');
    assert.equal(token.refreshTokenExpiryDate, futureIso);
    assert.equal(token.createDate, createIso);

    // Rejects envelope with success: false even when HTTP 200 & code: 200
    const falseSuccessFetch: FetchLike = async () =>
      mockJsonResponse(200, { code: 200, result: true, success: false, message: 'Auth rejected', data: null });
    await assert.rejects(
      () => fetchCjAccessToken({ apiKey: 'MOCK_CJ_KEY_123', fetchFn: falseSuccessFetch }),
      (err: unknown) => err instanceof SupplierIntegrationError
    );

    // Rejects missing expiry timestamp fields
    const missingExpiryFetch: FetchLike = async () =>
      mockJsonResponse(200, {
        code: 200,
        result: true,
        success: true,
        message: 'Success',
        data: {
          accessToken: 'mock_access_token_value',
          refreshToken: 'mock_refresh_token_value',
        },
      });
    await assert.rejects(
      () => fetchCjAccessToken({ apiKey: 'MOCK_CJ_KEY_123', fetchFn: missingExpiryFetch }),
      (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'INVALID_RESPONSE'
    );
  });

  it('Scenario 4 — expired token: refreshes when refreshToken valid, re-auths when refreshToken expired', async () => {
    const expiredIso = new Date(Date.now() - 60 * 1000).toISOString();
    const soonIso = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const futureIso = new Date(Date.now() + 180 * 86400 * 1000).toISOString();

    assert.equal(
      evaluateCjTokenState({ accessToken: 'old', accessTokenExpiryDate: soonIso }).status,
      'needs_refresh'
    );
    assert.equal(
      evaluateCjTokenState({ accessToken: 'old', accessTokenExpiryDate: expiredIso }).status,
      'expired'
    );
    assert.equal(
      canUseCjRefreshToken({ refreshToken: 'rt', refreshTokenExpiryDate: expiredIso }),
      false
    );
    assert.equal(
      canUseCjRefreshToken({ refreshToken: 'rt', refreshTokenExpiryDate: futureIso }),
      true
    );

    // Sub-case A: expired accessToken + valid refreshToken -> calls /refreshAccessToken
    const refreshCalls: string[] = [];
    const mockRefreshFetch: FetchLike = async (url) => {
      refreshCalls.push(url);
      return mockJsonResponse(200, {
        code: 200,
        result: true,
        success: true,
        message: 'Success',
        data: {
          accessToken: 'refreshed_mock_token',
          accessTokenExpiryDate: futureIso,
          refreshToken: 'refreshed_mock_refresh',
          refreshTokenExpiryDate: futureIso,
        },
      });
    };
    const adapterA = createCjV2UnifiedAdapter({
      apiKey: 'MOCK_KEY',
      initialToken: {
        accessToken: 'expired_mock_token',
        accessTokenExpiryDate: expiredIso,
        refreshToken: 'valid_mock_refresh',
        refreshTokenExpiryDate: futureIso,
      },
      fetchFn: mockRefreshFetch,
    });
    const resA = await adapterA.authenticate();
    assert.equal(resA.authenticated, true);
    assert.equal(refreshCalls[0], CJ_ENDPOINTS.refreshAccessToken);

    // Sub-case B: expired accessToken + expired refreshToken -> skips refresh and calls /getAccessToken
    const reAuthCalls: string[] = [];
    const mockReAuthFetch: FetchLike = async (url) => {
      reAuthCalls.push(url);
      return mockJsonResponse(200, {
        code: 200,
        result: true,
        success: true,
        message: 'Success',
        data: {
          accessToken: 'new_mock_token',
          accessTokenExpiryDate: futureIso,
          refreshToken: 'new_mock_refresh',
          refreshTokenExpiryDate: futureIso,
        },
      });
    };
    const adapterB = createCjV2UnifiedAdapter({
      apiKey: 'MOCK_KEY',
      initialToken: {
        accessToken: 'expired_mock_token',
        accessTokenExpiryDate: expiredIso,
        refreshToken: 'expired_mock_refresh',
        refreshTokenExpiryDate: expiredIso,
      },
      fetchFn: mockReAuthFetch,
    });
    const resB = await adapterB.authenticate();
    assert.equal(resB.authenticated, true);
    assert.equal(reAuthCalls[0], CJ_ENDPOINTS.getAccessToken);
  });

  it('Scenario 5 — CJ API network failure: normalizes as retryable SERVER_ERROR and "Authentication Failed"', async () => {
    const netFail: FetchLike = async () => {
      throw new Error('ECONNRESET');
    };
    let caught: unknown;
    try {
      await fetchCjAccessToken({ apiKey: 'MOCK_KEY', fetchFn: netFail });
    } catch (e) {
      caught = e;
    }
    assert.ok(caught instanceof SupplierIntegrationError);
    assert.equal(caught.code, 'SERVER_ERROR');
    assert.equal(caught.retryable, true);
    assert.equal(mapCjAuthErrorToStatusLabel(caught), 'Authentication Failed');
  });

  it('Scenario 6 — unauthorized customer access: normalized as UNAUTHORIZED and "Authentication Failed"', () => {
    const err = new SupplierIntegrationError({
      code: 'UNAUTHORIZED',
      supplierId: 'cjdropshipping',
      operation: 'testConnection',
      message: 'Verified admin sign-in required.',
      retryable: false,
    });
    const log = normalizeSupplierError(err, 'cjdropshipping', 'testConnection');
    assert.equal(log.errorCode, 'UNAUTHORIZED');
    assert.equal(log.status, 'error');
    assert.equal(mapCjAuthErrorToStatusLabel(err), 'Authentication Failed');
  });

  it('preserves all 13 UnifiedSupplierAdapter methods on the CJ V2.0 adapter', () => {
    const adapter = createCjV2UnifiedAdapter({ apiKey: 'MOCK_KEY' });
    const requiredMethods = [
      'authenticate',
      'getProducts',
      'getProductDetails',
      'getVariants',
      'getInventory',
      'getShippingOptions',
      'calculateShipping',
      'checkCODAvailability',
      'createOrder',
      'getOrderStatus',
      'getTrackingDetails',
      'cancelOrder',
      'processReturn',
    ] as const;

    for (const method of requiredMethods) {
      assert.equal(typeof adapter[method], 'function', `Missing adapter method: ${method}`);
    }
  });
});

describe('Phase 5 CJdropshipping Normalization Helpers (MOCK Responses Only)', () => {
  it('maps CJ product details, images, and USD purchase cost while preserving SKART price', () => {
    const draft = mapCjProductToSkartDraft({
      pid: 'CJ-MOCK-PID-1',
      productNameEn: 'Minimal Desk Lamp (Mock)',
      description: '<p>Warm LED desk lamp</p>',
      productImage: 'https://cdn.example.com/main.jpg',
      productImageSet: ['https://cdn.example.com/main.jpg', 'https://cdn.example.com/side.jpg', 'javascript:alert(1)'],
      categoryId: 'CAT-LED',
      variants: [
        {
          vid: 'VID-BLK',
          variantSku: 'CJ-LAMP-BLK',
          variantNameEn: 'Black',
          variantImage: 'https://cdn.example.com/blk.jpg',
          variantSellPrice: '11.50',
        },
      ],
    });

    assert.equal(draft.externalProductId, 'CJ-MOCK-PID-1');
    assert.equal(draft.currency, 'USD');
    assert.equal(draft.purchaseCostMinUsd, 11.5);
    assert.equal(draft.sellingPricePreserved, true);
    assert.deepEqual(draft.images, ['https://cdn.example.com/main.jpg', 'https://cdn.example.com/side.jpg']);
  });

  it('flattens CJ categories (incl. categoryList fallback) and prevents duplicate category IDs', () => {
    const cats = flattenCjCategories([
      {
        categoryFirstId: 'C1',
        categoryFirstName: 'Electronics & Gadgets',
        categoryFirstList: [
          { categorySecondId: 'C2', categorySecondName: 'Headphones', categorySecondList: [{ categoryId: 'C3', categoryName: 'Wireless' }] },
          { categorySecondId: 'C2', categorySecondName: 'Headphones Duplicate' },
          { categorySecondId: 'C4', categorySecondName: 'Audio Gear', categoryList: [{ categoryId: 'C5', categoryName: 'Speakers' }] },
        ],
      },
      { categoryFirstId: 'C1', categoryFirstName: 'Electronics Duplicate' },
    ]);

    assert.equal(cats.length, 5);
    assert.equal(cats[0].mappedSkartCategoryId, 'electronics');
    assert.equal(new Set(cats.map((c) => c.cjCategoryId)).size, 5);
  });

  it('Phase 5A — fetches categories via official GET /product/getCategory, validates payload, and rejects invalid schema', async () => {
    let seenUrl = '';
    let seenMethod = '';
    let seenToken = '';
    const validFetch: FetchLike = async (url, init) => {
      seenUrl = url;
      seenMethod = init?.method ?? '';
      seenToken = init?.headers?.['CJ-Access-Token'] ?? '';
      return mockJsonResponse(200, {
        code: 200,
        result: true,
        success: true,
        message: 'Success',
        data: [
          {
            categoryFirstId: 'L1-UUID',
            categoryFirstName: "Women's Clothing",
            categoryFirstList: [
              {
                categorySecondId: 'L2-UUID',
                categorySecondName: 'Accessories',
                categorySecondList: [
                  { categoryId: 'L3-UUID', categoryName: 'Scarves & Wraps' },
                ],
              },
            ],
          },
        ],
      });
    };

    const cats = await fetchCjCategoriesNormalized({
      accessToken: 'mock_server_token',
      fetchFn: validFetch,
    });
    assert.equal(seenUrl, CJ_ENDPOINTS.getCategory);
    assert.equal(seenMethod, 'GET');
    assert.equal(seenToken, 'mock_server_token');
    assert.equal(cats.length, 3);
    assert.equal(cats[2].parentPath, "Women's Clothing > Accessories > Scarves & Wraps");

    // Rejects invalid / malformed category response payload cleanly
    assert.throws(
      () => assertValidCjCategoryData({ unexpected: true }),
      (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'INVALID_RESPONSE'
    );
    const badDataFetch: FetchLike = async () =>
      mockJsonResponse(200, { code: 200, result: true, success: true, message: 'Success', data: { bad: 123 } });
    await assert.rejects(
      () => fetchCjCategoriesNormalized({ accessToken: 'mock_server_token', fetchFn: badDataFetch }),
      (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'INVALID_RESPONSE'
    );
  });

  it('Phase 5A — builds deterministic Firestore mapping IDs to prevent duplicate mappings', () => {
    const idA = buildSupplierCategoryDocId('cjdropshipping', '2FE8A083-5E7B-4179-896D-561EA116F730');
    const idB = buildSupplierCategoryDocId('cjdropshipping', '2FE8A083-5E7B-4179-896D-561EA116F730');
    const idUnsafe = buildSupplierCategoryDocId('cjdropshipping', 'CAT/WITH SPACES?1');
    assert.equal(idA, idB);
    assert.match(idA, /^[a-zA-Z0-9_-]{1,128}$/);
    assert.match(idUnsafe, /^[a-zA-Z0-9_-]{1,128}$/);
    assert.throws(
      () => buildSupplierCategoryDocId('cjdropshipping', '   '),
      (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'INVALID_RESPONSE'
    );
  });

  it('maps variant IDs, supplier SKUs, and USD variant costs accurately', () => {
    const draft = mapCjProductToSkartDraft({
      pid: 'CJ-VAR-TEST',
      productNameEn: 'Runner Sneaker (Mock)',
      variants: [
        { vid: 'V1', variantSku: 'SNK-41-WHT', variantKey: 'White-41', variantSellPrice: 18.2 },
        { vid: 'V2', variantSku: 'SNK-42-BLK', variantKey: 'Black-42', variantSellPrice: 19.0 },
        { vid: '', variantSku: 'INVALID-NO-VID', variantSellPrice: 5.0 },
      ],
    });
    assert.equal(draft.variants.length, 2);
    assert.equal(draft.variants[0].externalVariantId, 'V1');
    assert.equal(draft.variants[0].purchaseCostUsd, 18.2);
    assert.equal(draft.variants[1].supplierSku, 'SNK-42-BLK');
    assert.equal(draft.purchaseCostMinUsd, 18.2);
  });

  it('normalizes inventory updates and flags zero-stock items as out of stock', () => {
    const inStock = normalizeCjStockResponse('VID-1', {
      totalInventory: 15,
      cjInventory: 10,
      factoryInventory: 5,
      countryCode: 'CN',
    });
    assert.equal(inStock.totalAvailable, 15);
    assert.equal(inStock.inStock, true);

    const zeroStock = normalizeCjStockResponse('VID-2', {
      totalInventory: 0,
      cjInventory: 0,
      factoryInventory: 0,
      countryCode: 'CN',
    });
    assert.equal(zeroStock.totalAvailable, 0);
    assert.equal(zeroStock.inStock, false);
  });

  it('handles India shipping quotes honestly and keeps COD as ELIGIBILITY_UNKNOWN', () => {
    const available = normalizeCjFreightQuotes('IN', [
      { logisticName: 'CJPacket Ordinary', logisticPrice: 6.45, logisticAging: '12-20' },
    ]);
    assert.equal(available.shipsToDestination, true);
    assert.equal(available.options[0].shippingCostUsd, 6.45);
    assert.equal(available.options[0].codSupported, false);
    assert.equal(available.codStatus, 'ELIGIBILITY_UNKNOWN');

    const unavailable = normalizeCjFreightQuotes('IN', []);
    assert.equal(unavailable.shipsToDestination, false);
    assert.equal(unavailable.codStatus, 'ELIGIBILITY_UNKNOWN');

    const cod = verifyCjIndiaCod();
    assert.equal(cod.status, 'ELIGIBILITY_UNKNOWN');
    assert.equal(cod.displayCodOption, false);
    assert.equal(cod.defaultPaymentMethod, 'upi');
  });

  it('normalizes API rate limits (HTTP 429) as retryable RATE_LIMITED', async () => {
    const rate429: FetchLike = async () => mockJsonResponse(429, { message: 'Too many requests' });
    await assert.rejects(
      () =>
        callCjApiV2({
          url: CJ_ENDPOINTS.getCategory,
          method: 'GET',
          operation: 'getCategory',
          accessToken: 'mock',
          fetchFn: rate429,
        }),
      (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'RATE_LIMITED' && err.retryable
    );
  });

  it('handles invalid JSON responses cleanly', async () => {
    const badJson: FetchLike = async () => ({
      ok: true,
      status: 200,
      async text() {
        return '<html>err</html>';
      },
    });
    await assert.rejects(
      () =>
        callCjApiV2({
          url: CJ_ENDPOINTS.queryProduct,
          method: 'GET',
          operation: 'queryProduct',
          accessToken: 'mock',
          fetchFn: badJson,
        }),
      (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'INVALID_RESPONSE'
    );
  });

  it('redacts secrets from logs and keeps order creation strictly dry-run preview only', async () => {
    const redacted = redactCjSecrets('Error with CJUserNum@api@abc123XYZ and "accessToken":"secretVal99"');
    assert.ok(!redacted.includes('abc123XYZ'));
    assert.ok(!redacted.includes('secretVal99'));

    const preview = buildCjOrderDryRunPreview({
      skartOrderId: 'SKT-500',
      idempotencyKey: 'idem-500',
      destinationCountry: 'IN',
      deliveryPincode: '400001',
      paymentVerified: true,
      adminApproved: false,
      shippingOptionAvailable: true,
      items: [{ skartProductId: 'p1', vid: 'VID-1', supplierSku: 'SKU-1', quantity: 1, availableStock: 5 }],
    });
    assert.equal(preview.dryRun, true);
    assert.equal(preview.submitted, false);
    assert.equal(preview.submissionEnabled, false);
    assert.equal(preview.validForFutureSubmission, false);
    assert.ok(preview.blockers.some((b) => b.toLowerCase().includes('administrator approval')));

    const adapter = createCjV2UnifiedAdapter({ apiKey: 'MOCK' });
    await assert.rejects(
      () => adapter.createOrder({ skartOrderId: 'SKT-500', idempotencyKey: 'k1', items: [] }),
      (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'NOT_CONFIGURED'
    );
  });
});

describe('Phase 5B CJdropshipping Product Listing V2.0 (MOCK Responses Only)', () => {
  it('validates and limits query parameters (page, size <= 20, countryCode, price range)', () => {
    const ok = validateCjProductListQuery({
      page: '2',
      size: '10',
      keyWord: ' lamp ',
      categoryId: 'DE9C662C-3F48-4855-87E7-E18733EFF6D2',
      countryCode: 'cn',
      startSellPrice: '5',
      endSellPrice: '25.5',
    });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.query.page, 2);
      assert.equal(ok.query.size, 10);
      assert.equal(ok.query.keyWord, 'lamp');
      assert.equal(ok.query.countryCode, 'CN');
      assert.equal(ok.query.startSellPrice, 5);
      assert.equal(ok.query.endSellPrice, 25.5);
    }

    assert.equal(validateCjProductListQuery({ size: '50' }).ok, true);
    assert.equal(validateCjProductListQuery({ size: '51' }).ok, false); // exceeds cost-control cap of 50
    assert.equal(validateCjProductListQuery({ page: '0' }).ok, false);
    assert.equal(validateCjProductListQuery({ countryCode: 'IND' }).ok, false);
    assert.equal(validateCjProductListQuery({ startSellPrice: '30', endSellPrice: '10' }).ok, false);
    assert.equal(validateCjProductListQuery({ categoryId: '../bad' }).ok, false);
  });

  it('normalizes real content[].productList schema, forwards search/category/pagination params, and preserves nulls', async () => {
    let seenUrl = '';
    let seenToken = '';
    const mockFetch: FetchLike = async (url, init) => {
      seenUrl = url;
      seenToken = init?.headers?.['CJ-Access-Token'] ?? '';
      return mockJsonResponse(200, {
        code: 200,
        result: true,
        success: true,
        message: 'Success',
        data: {
          pageSize: 5,
          pageNumber: 2,
          totalRecords: 120,
          totalPages: 24,
          content: [
            {
              productList: [
                {
                  id: 'CJ-PROD-1',
                  nameEn: 'Mock Pullover Sweater',
                  sku: 'CJMY001',
                  bigImage: 'https://cf.cjdropshipping.com/mock.jpg',
                  sellPrice: '6.99',
                  nowPrice: null,
                  currency: null,
                  categoryId: 'CAT-1',
                  warehouseInventoryNum: 42,
                },
                {
                  id: 'CJ-PROD-1', // duplicate ID in same batch should be deduped
                  nameEn: 'Mock Duplicate',
                  sku: 'CJMY001',
                },
                {
                  id: 'CJ-PROD-2',
                  nameEn: 'Mock Unsafe Image Product',
                  sku: 'CJMY002',
                  bigImage: 'javascript:alert(1)',
                  sellPrice: '12.50',
                },
              ],
            },
          ],
        },
      });
    };

    const res = await fetchCjProductListNormalized({
      accessToken: 'mock_token_xyz',
      query: { page: 2, size: 5, keyWord: 'sweater', categoryId: 'CAT-1', countryCode: 'CN' },
      fetchFn: mockFetch,
    });
    assert.ok(seenUrl.startsWith(CJ_ENDPOINTS.listProductsV2));
    assert.ok(seenUrl.includes('page=2'));
    assert.ok(seenUrl.includes('size=5'));
    assert.ok(seenUrl.includes('keyWord=sweater'));
    assert.ok(seenUrl.includes('categoryId=CAT-1'));
    assert.ok(seenUrl.includes('countryCode=CN'));
    assert.equal(seenToken, 'mock_token_xyz');
    assert.equal(res.pageNumber, 2);
    assert.equal(res.totalRecords, 120);
    assert.equal(res.totalPages, 24);
    assert.equal(res.items.length, 2);
    assert.equal(res.items[0].currency, null);
    assert.equal(res.items[0].nowPrice, null);
    assert.equal(res.items[1].bigImage, ''); // unsafe URL stripped
  });

  it('rejects malformed product list payloads cleanly with INVALID_RESPONSE', () => {
    assert.throws(
      () => normalizeCjProductListV2Response({ unexpected: true }, 1, 10),
      (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'INVALID_RESPONSE'
    );
    assert.throws(
      () => normalizeCjProductListV2Response([], 1, 10),
      (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'INVALID_RESPONSE'
    );
  });

  it('detects duplicate CJ products via existing mappings and supplierProducts and generates canonical cache keys', () => {
    const matchMapping = findExistingCjProductMatch(
      '1997916830172631042',
      [{ supplierId: 'cjdropshipping', supplierProductId: '1997916830172631042', skartProductId: 'skt-1' }],
      []
    );
    assert.equal(matchMapping.duplicate, true);
    assert.equal(matchMapping.matchedVia, 'mapping');
    assert.equal(matchMapping.skartProductId, 'skt-1');

    const matchSp = findExistingCjProductMatch(
      '1997916830172631042',
      [],
      [{ supplierId: 'cjdropshipping', supplierProductId: 'cj_1997916830172631042', productId: 'skt-2' }]
    );
    assert.equal(matchSp.duplicate, true);
    assert.equal(matchSp.matchedVia, 'supplier_product');

    const fresh = findExistingCjProductMatch('999999', [], []);
    assert.equal(fresh.duplicate, false);

    // Canonical cache key normalizes keyword casing
    const k1 = buildCjProductListCacheKey({ page: 1, size: 10, keyWord: 'Lamp' });
    const k2 = buildCjProductListCacheKey({ page: 1, size: 10, keyWord: 'lamp' });
    assert.equal(k1, k2);
  });
});

describe('Phase 5C CJdropshipping Product Details & Variants API V2.0 (MOCK Responses Only)', () => {
  it('validates productId and variant query parameters (pid, SKU, countryCode)', () => {
    assert.equal(validateCjProductId('1997916830172631042').ok, true);
    assert.equal(validateCjProductId('').ok, false);
    assert.equal(validateCjProductId('../etc/passwd').ok, false);
    assert.equal(validateCjProductId('bad id with spaces').ok, false);

    const vOk = validateCjVariantQuery({
      pid: '1997916830172631042',
      productSku: 'CJMY2635731',
      countryCode: 'in',
    });
    assert.equal(vOk.ok, true);
    if (vOk.ok) {
      assert.equal(vOk.query.countryCode, 'IN');
    }
    assert.equal(validateCjVariantQuery({}).ok, false);
    assert.equal(validateCjVariantQuery({ pid: '123', countryCode: 'IND' }).ok, false);
    assert.equal(validateCjVariantQuery({ productSku: 'bad/sku' }).ok, false);
  });

  it('calls POST /product/productDetail/query with lowercase/mixed casing, extracts gallery, sizes, colors, and preserves SKART price', async () => {
    let seenUrl = '';
    let seenMethod = '';
    let seenToken = '';
    let seenBody = '';
    const mockFetch: FetchLike = async (url, init) => {
      seenUrl = url;
      seenMethod = init?.method ?? '';
      seenToken = init?.headers?.['CJ-Access-Token'] ?? '';
      seenBody = init?.body ?? '';
      return mockJsonResponse(200, {
        code: 200,
        result: true,
        success: true,
        message: 'Success',
        data: {
          id: '1997916830172631042',
          name: 'Mock Sweater CN',
          nameen: 'Women Casual Striped Pullover Sweater (Mock)',
          sku: 'CJMY2635731',
          description: '<p>Soft knit pullover</p>',
          bigimg: 'https://cf.cjdropshipping.com/main.jpg',
          imgSet: JSON.stringify([
            'https://cf.cjdropshipping.com/main.jpg',
            'https://cf.cjdropshipping.com/side.jpg',
            'javascript:alert(1)',
          ]),
          categoryid: 'CAT-SWEATER',
          categoryname: 'Women Sweaters',
          productweight: 340,
          productunit: 'g',
          sellprice: '6.99',
          currency: 'USD',
          stanProducts: [
            {
              id: 'VID-01',
              pid: '1997916830172631042',
              sku: 'CJMY2635731-BLK-M',
              nameen: 'Black M',
              sellprice: '6.99',
              variantkey: 'Black-M',
              standard: 'long=30,width=25,height=4',
              weight: 340,
              img: 'https://cf.cjdropshipping.com/blk.jpg',
            },
            {
              id: 'VID-02',
              pid: '1997916830172631042',
              sku: 'CJMY2635731-WHT-L',
              nameen: 'White L',
              sellprice: '7.49',
              variantkey: 'White-L',
              standard: 'long=32,width=26,height=4',
              weight: null,
              img: 'data:text/html,xss',
            },
          ],
        },
      });
    };

    const detail = await fetchCjProductDetailQueryNormalized({
      accessToken: 'mock_server_access_token',
      productId: '1997916830172631042',
      mappedSkartCategoryId: 'fashion',
      fetchFn: mockFetch,
    });

    assert.equal(seenUrl, CJ_ENDPOINTS.productDetailQuery);
    assert.equal(seenMethod, 'POST');
    assert.equal(seenToken, 'mock_server_access_token');
    assert.deepEqual(JSON.parse(seenBody), { id: '1997916830172631042' });
    assert.equal(detail.productId, '1997916830172631042');
    assert.equal(detail.productSku, 'CJMY2635731');
    assert.equal(detail.productWeight, 340);
    assert.equal(detail.productUnit, 'g');
    assert.deepEqual(detail.imageGallery, [
      'https://cf.cjdropshipping.com/main.jpg',
      'https://cf.cjdropshipping.com/side.jpg',
    ]);
    assert.deepEqual(detail.availableColors, ['Black', 'White']);
    assert.deepEqual(detail.availableSizes, ['M', 'L']);
    assert.equal(detail.variants.length, 2);
    assert.equal(detail.variants[0].variantLength, 30);
    assert.equal(detail.variants[0].variantWidth, 25);
    assert.equal(detail.variants[0].variantHeight, 4);
    assert.equal(detail.variants[1].variantWeight, null);
    assert.equal(detail.variants[1].variantImage, ''); // unsafe URL stripped
    assert.equal(detail.skartImportDraft.supplierId, 'cjdropshipping');
    assert.equal(detail.skartImportDraft.mappedSkartCategoryId, 'fashion');
    assert.equal(detail.skartImportDraft.sellingPricePreserved, true);
  });

  it('calls GET /product/variant/query and handles missing/null fields and duplicate vids cleanly', async () => {
    let seenUrl = '';
    const mockFetch: FetchLike = async (url) => {
      seenUrl = url;
      return mockJsonResponse(200, {
        code: 200,
        result: true,
        success: true,
        message: 'Success',
        data: [
          {
            vid: 'V-100',
            pid: 'P-1',
            variantSku: 'SKU-100',
            barcode: '1234567890',
            variantNameEn: 'Red XL',
            variantImage: 'https://cf.cjdropshipping.com/v100.jpg',
            variantKey: 'Red-XL',
            variantWeight: 210,
            variantLength: 20,
            variantWidth: 15,
            variantHeight: 5,
            variantSellPrice: 9.5,
            variantSugSellPrice: 24.99,
          },
          {
            vid: 'V-100', // duplicate vid ignored
            pid: 'P-1',
            variantSku: 'SKU-100-DUP',
          },
          {
            vid: 'V-200', // sparse variant with nulls
            pid: 'P-1',
            variantSku: null,
            variantWeight: null,
            variantSellPrice: null,
          },
        ],
      });
    };

    const variants = await fetchCjProductVariantsNormalized({
      accessToken: 'mock_token',
      query: { pid: 'P-1', countryCode: 'IN' },
      fetchFn: mockFetch,
    });
    assert.ok(seenUrl.startsWith(CJ_ENDPOINTS.queryVariants));
    assert.ok(seenUrl.includes('pid=P-1'));
    assert.ok(seenUrl.includes('countryCode=IN'));
    assert.equal(variants.length, 2);
    assert.equal(variants[0].barcode, '1234567890');
    assert.equal(variants[0].variantSugSellPriceUsd, 24.99);
    assert.equal(variants[1].variantSku, null);
    assert.equal(variants[1].variantSellPriceUsd, null);
    assert.equal(variants[1].variantWeight, null);
  });

  it('rejects malformed detail/variant payloads, expired tokens, and rate-limit responses cleanly', async () => {
    assert.throws(
      () => normalizeCjProductDetailQueryResponse({ missingId: true }, 'P-1'),
      (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'INVALID_RESPONSE'
    );
    assert.throws(
      () => normalizeCjVariantsResponse({ notAnArray: true }),
      (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'INVALID_RESPONSE'
    );

    const expiredFetch: FetchLike = async () =>
      mockJsonResponse(200, { code: 1600002, result: false, success: false, message: 'Token expired' });
    await assert.rejects(
      () => fetchCjProductDetailQueryNormalized({ accessToken: 'expired', productId: 'P-1', fetchFn: expiredFetch }),
      (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'INVALID_CREDENTIALS'
    );

    const rateFetch: FetchLike = async () => mockJsonResponse(429, { message: 'Too many requests' });
    await assert.rejects(
      () => fetchCjProductVariantsNormalized({ accessToken: 'tok', query: { pid: 'P-1' }, fetchFn: rateFetch }),
      (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'RATE_LIMITED'
    );

    const kA = buildCjVariantCacheKey({ pid: 'P-1', countryCode: 'IN' });
    const kB = buildCjVariantCacheKey({ pid: 'P-1', countryCode: 'IN' });
    assert.equal(kA, kB);
  });
});

describe('Phase 5D CJdropshipping Inventory & Stock Sync (MOCK Responses Only)', () => {
  const fixedNowIso = '2026-12-19T08:00:00.000Z';
  const fixedNowMs = Date.parse(fixedNowIso);

  it('validates SKU & lowStockThreshold and generates deterministic Firestore-safe inventory doc IDs', () => {
    assert.equal(validateCjSku('CJMY2635731').ok, true);
    assert.equal(validateCjSku('SKU-100.A_2').ok, true);
    assert.equal(validateCjSku('').ok, false);
    assert.equal(validateCjSku('../bad/sku').ok, false);
    assert.equal(validateCjSku('sku with spaces').ok, false);

    assert.equal(clampLowStockThreshold(undefined), 10);
    assert.equal(clampLowStockThreshold(0), 10);
    assert.equal(clampLowStockThreshold('25'), 25);
    assert.equal(clampLowStockThreshold(99999), 1000);

    const idA = buildCjInventoryDocId({
      supplierId: 'cjdropshipping',
      supplierProductId: '1997916830172631042',
      variantId: 'VID-01',
      warehouseId: 'AREA_CN_1',
    });
    const idB = buildCjInventoryDocId({
      supplierId: 'cjdropshipping',
      supplierProductId: '1997916830172631042',
      variantId: 'VID-01',
      warehouseId: 'AREA_CN_1',
    });
    const idC = buildCjInventoryDocId({
      supplierId: 'cjdropshipping',
      supplierProductId: '1997916830172631042',
      variantId: 'VID-01',
      warehouseId: 'AREA_US_2',
    });
    assert.equal(idA, idB);
    assert.notEqual(idA, idC);
    assert.match(idA, /^[a-zA-Z0-9_-]{1,128}$/);
  });

  it('queries stock by vid with multiple warehouses & countries and separates factory from verified stock', async () => {
    let seenUrl = '';
    let seenToken = '';
    const mockFetch: FetchLike = async (url, init) => {
      seenUrl = url;
      seenToken = init?.headers?.['CJ-Access-Token'] ?? '';
      return mockJsonResponse(200, {
        code: 200,
        result: true,
        success: true,
        message: 'Success',
        data: [
          {
            vid: 'VID-MOCK-1',
            areaId: 'WH-CN-1',
            areaEn: 'Yiwu Warehouse',
            countryCode: 'CN',
            cjInventoryNum: 42,
            factoryInventoryNum: 500,
            totalInventoryNum: 542,
            verifiedWarehouse: 1,
          },
          {
            vid: 'VID-MOCK-1',
            areaId: 'WH-US-1',
            areaEn: 'US East Warehouse',
            countryCode: 'US',
            cjInventoryNum: 8,
            factoryInventoryNum: 0,
            totalInventoryNum: 8,
            verifiedWarehouse: 1,
          },
          {
            vid: 'VID-MOCK-1',
            areaId: 'WH-UNVER-1',
            areaEn: 'Unverified Partner Hub',
            countryCode: 'CN',
            cjInventoryNum: 99,
            factoryInventoryNum: 200,
            totalInventoryNum: 299,
            verifiedWarehouse: 0,
          },
        ],
      });
    };

    const snap = await fetchCjInventoryByVidNormalized({
      accessToken: 'mock_server_token',
      variantId: 'VID-MOCK-1',
      productIdHint: 'PID-MOCK-1',
      skuHint: 'CJMY2635731-BLK',
      lowStockThreshold: 10,
      nowIso: fixedNowIso,
      fetchFn: mockFetch,
    });

    assert.equal(seenUrl, `${CJ_ENDPOINTS.queryStockByVid}?vid=VID-MOCK-1`);
    assert.equal(seenToken, 'mock_server_token');
    assert.equal(snap.warehouses.length, 3);
    // Unverified warehouse verifiedStock is excluded from verifiedStockTotal (42 + 8 = 50, NOT 149)
    assert.equal(snap.verifiedStockTotal, 50);
    assert.equal(snap.factoryStockTotal, 700);
    assert.equal(snap.totalStockTotal, 849);
    assert.equal(snap.inventoryStatus, 'IN_STOCK');
    assert.equal(snap.warehouses[1].inventoryStatus, 'LOW_STOCK');
    assert.equal(snap.warehouses[2].verifiedWarehouseStatus, 'unverified');
    assert.equal(snap.warehouses[2].inventoryStatus, 'UNKNOWN');
    assert.equal(snap.byCountry.length, 2);
    assert.equal(snap.byCountry[0].countryCode, 'CN');
    assert.equal(snap.byCountry[0].verifiedStock, 42);
    assert.equal(snap.byCountry[0].factoryStock, 700);
    assert.equal(snap.byCountry[1].countryCode, 'US');
    assert.equal(snap.byCountry[1].verifiedStock, 8);
  });

  it('queries stock by SKU and handles zero verified stock with large factory stock as OUT_OF_STOCK', async () => {
    let seenUrl = '';
    const mockFetch: FetchLike = async (url) => {
      seenUrl = url;
      return mockJsonResponse(200, {
        code: 200,
        result: true,
        success: true,
        message: 'Success',
        data: [
          {
            sku: 'SKU-ZERO',
            areaId: 'WH-CN-2',
            areaEn: 'Jinhua Warehouse',
            countryCode: 'CN',
            cjInventoryNum: 0,
            factoryInventoryNum: 1200,
            totalInventoryNum: 1200,
            verifiedWarehouse: 1,
          },
        ],
      });
    };

    const snap = await fetchCjInventoryBySkuNormalized({
      accessToken: 'mock_token',
      sku: 'SKU-ZERO',
      nowIso: fixedNowIso,
      fetchFn: mockFetch,
    });

    assert.equal(seenUrl, `${CJ_ENDPOINTS.queryStockBySku}?sku=SKU-ZERO`);
    assert.equal(snap.verifiedStockTotal, 0);
    assert.equal(snap.factoryStockTotal, 1200);
    // Factory inventory does NOT make item IN_STOCK
    assert.equal(snap.inventoryStatus, 'OUT_OF_STOCK');
  });

  it('queries getInventoryByPid with nested variantInventories and classifies LOW_STOCK correctly', async () => {
    let seenUrl = '';
    const mockFetch: FetchLike = async (url) => {
      seenUrl = url;
      return mockJsonResponse(200, {
        code: 200,
        result: true,
        success: true,
        message: 'Success',
        data: {
          inventories: [],
          variantInventories: [
            {
              vid: 'V-A',
              sku: 'SKU-A',
              inventory: [
                {
                  areaId: '1',
                  areaEn: 'China Warehouse',
                  countryCode: 'CN',
                  cjInventoryNum: 3,
                  factoryInventoryNum: 40,
                  totalInventoryNum: 43,
                  verifiedWarehouse: 1,
                },
              ],
            },
            {
              vid: 'V-B',
              sku: 'SKU-B',
              inventory: [
                {
                  areaId: '2',
                  areaEn: 'India Hub',
                  countryCode: 'IN',
                  cjInventoryNum: 2,
                  factoryInventoryNum: 0,
                  totalInventoryNum: 2,
                  verifiedWarehouse: 1,
                },
              ],
            },
          ],
        },
      });
    };

    const snap = await fetchCjInventoryByPidNormalized({
      accessToken: 'mock_token',
      productId: '1997916830172631042',
      lowStockThreshold: 5,
      nowIso: fixedNowIso,
      fetchFn: mockFetch,
    });

    assert.equal(seenUrl, `${CJ_ENDPOINTS.getInventoryByPid}?pid=1997916830172631042`);
    assert.equal(snap.warehouses.length, 2);
    assert.equal(snap.verifiedStockTotal, 5);
    assert.equal(snap.inventoryStatus, 'LOW_STOCK');
    assert.equal(snap.byCountry.length, 2);
  });

  it('evaluates missing, stale, and errored inventory as UNKNOWN (never 0) and blocks storefront purchase', () => {
    assert.equal(
      evaluateCjInventoryStatus({ verifiedStock: null, lastSyncedAtIso: fixedNowIso, nowMs: fixedNowMs }),
      'UNKNOWN'
    );
    assert.equal(
      evaluateCjInventoryStatus({ verifiedStock: 50, hadError: true, lastSyncedAtIso: fixedNowIso, nowMs: fixedNowMs }),
      'UNKNOWN'
    );
    assert.equal(
      evaluateCjInventoryStatus({ verifiedStock: 50, hasData: false, lastSyncedAtIso: fixedNowIso, nowMs: fixedNowMs }),
      'UNKNOWN'
    );
    assert.equal(
      evaluateCjInventoryStatus({
        verifiedStock: 50,
        lastSyncedAtIso: '2026-12-19T05:00:00.000Z', // 3h stale (> 1h threshold)
        nowMs: fixedNowMs,
      }),
      'UNKNOWN'
    );
    assert.equal(
      evaluateCjInventoryStatus({ verifiedStock: 0, lastSyncedAtIso: fixedNowIso, nowMs: fixedNowMs }),
      'OUT_OF_STOCK'
    );
    assert.equal(
      evaluateCjInventoryStatus({ verifiedStock: 4, lowStockThreshold: 10, lastSyncedAtIso: fixedNowIso, nowMs: fixedNowMs }),
      'LOW_STOCK'
    );
    assert.equal(
      evaluateCjInventoryStatus({ verifiedStock: 11, lowStockThreshold: 10, lastSyncedAtIso: fixedNowIso, nowMs: fixedNowMs }),
      'IN_STOCK'
    );

    // Storefront availability helper checks
    const inStock = evaluateStorefrontInventoryAvailability({ status: 'IN_STOCK', verifiedStock: 25 });
    assert.equal(inStock.purchasable, true);
    assert.equal(inStock.deliveryPromisedByStock, false);

    const lowStock = evaluateStorefrontInventoryAvailability({ status: 'LOW_STOCK', verifiedStock: 3 });
    assert.equal(lowStock.purchasable, true);
    assert.equal(lowStock.deliveryPromisedByStock, false);

    const outOfStock = evaluateStorefrontInventoryAvailability({ status: 'OUT_OF_STOCK', verifiedStock: 0 });
    assert.equal(outOfStock.purchasable, false);

    const unknown = evaluateStorefrontInventoryAvailability({ status: 'UNKNOWN', verifiedStock: 100 });
    assert.equal(unknown.purchasable, false);
  });

  it('rejects malformed stock payloads, rate limits, and server errors without leaking secrets', async () => {
    assert.throws(
      () =>
        normalizeCjInventorySnapshot({
          queryMode: 'by_vid',
          queryValue: 'V-BAD',
          rawData: { unexpected: 'shape' },
          sourceEndpoint: CJ_ENDPOINTS.queryStockByVid,
          nowIso: fixedNowIso,
        }),
      (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'INVALID_RESPONSE'
    );

    const emptySnap = normalizeCjInventorySnapshot({
      queryMode: 'by_sku',
      queryValue: 'EMPTY-SKU',
      rawData: [],
      sourceEndpoint: CJ_ENDPOINTS.queryStockBySku,
      nowIso: fixedNowIso,
    });
    assert.equal(emptySnap.warehouses.length, 0);
    assert.equal(emptySnap.inventoryStatus, 'UNKNOWN');

    const rateFetch: FetchLike = async () => mockJsonResponse(429, { message: 'QPS limit exceeded' });
    await assert.rejects(
      () => fetchCjInventoryByVidNormalized({ accessToken: 'tok', variantId: 'V-1', fetchFn: rateFetch }),
      (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'RATE_LIMITED'
    );

    const serverErrFetch: FetchLike = async () =>
      mockJsonResponse(500, { message: 'Upstream failure accessToken=secret_xyz' });
    await assert.rejects(
      () => fetchCjInventoryByPidNormalized({ accessToken: 'tok', productId: 'P-1', fetchFn: serverErrFetch }),
      (err: unknown) =>
        err instanceof SupplierIntegrationError && !err.message.includes('secret_xyz')
    );
  });
});

describe('Phase 5E CJdropshipping India Shipping & Freight (MOCK Responses Only)', () => {
  const fixedNowIso = '2026-12-19T09:00:00.000Z';
  const fixedNowMs = Date.parse(fixedNowIso);

  it('validates country codes, Indian PIN codes, SKU, logisticsName, quantity, and deterministic quote doc IDs', () => {
    assert.equal(validateCountryIso2('cn', 'origin').ok, true);
    assert.equal(validateCountryIso2('IND', 'origin').ok, false);
    assert.equal(validateOptionalIndianPincode('').ok, true);
    assert.equal(validateOptionalIndianPincode('400001').ok, true);
    assert.equal(validateOptionalIndianPincode('012345').ok, false);
    assert.equal(validateOptionalIndianPincode('40001').ok, false);
    assert.equal(validateLogisticsName('CJPacket Ordinary').ok, true);
    assert.equal(validateLogisticsName('').ok, false);
    assert.equal(validatePositiveQuantity(2).ok, true);
    assert.equal(validatePositiveQuantity(0).ok, false);

    const id1 = buildCjShippingQuoteDocId({
      supplierId: 'cjdropshipping',
      productId: '1997916830172631042',
      variantId: 'VID-1',
      originCountry: 'CN',
      destinationCountry: 'IN',
      pincode: '400001',
      logisticsName: 'CJPacket Ordinary',
    });
    const id2 = buildCjShippingQuoteDocId({
      supplierId: 'cjdropshipping',
      productId: '1997916830172631042',
      variantId: 'VID-1',
      originCountry: 'CN',
      destinationCountry: 'IN',
      pincode: '400001',
      logisticsName: 'CJPacket Ordinary',
    });
    assert.equal(id1, id2);
    assert.match(id1, /^[a-zA-Z0-9_-]{1,128}$/);
  });

  it('fetches available logistics and checks India reachable vs not reachable using exact logisticsName', async () => {
    let seenAvailUrl = '';
    let seenAvailBody = '';
    const methods = await fetchCjAvailableLogisticsNormalized({
      accessToken: 'mock_tok',
      sku: 'CJMY2635731',
      startCountryCode: 'cn',
      destCountryCode: 'IN',
      fetchFn: async (url, init) => {
        seenAvailUrl = url;
        seenAvailBody = init?.body ?? '';
        return mockJsonResponse(200, {
          code: 200,
          result: true,
          message: 'Success',
          data: [{ logisticsName: 'CJPacket Ordinary' }, { logisticsName: 'DHL Express' }],
        });
      },
    });
    assert.equal(seenAvailUrl, CJ_ENDPOINTS.getAvailableLogistics);
    assert.deepEqual(JSON.parse(seenAvailBody), {
      sku: 'CJMY2635731',
      startCountryCode: 'CN',
      destCountryCode: 'IN',
    });
    assert.equal(methods.length, 2);

    const reachableIn = await fetchCjReachableCountriesNormalized({
      accessToken: 'mock_tok',
      sku: 'CJMY2635731',
      logisticsName: methods[0].logisticsName,
      startCountryCode: 'CN',
      destCountryCode: 'IN',
      checkedAtIso: fixedNowIso,
      fetchFn: async () =>
        mockJsonResponse(200, {
          code: 200,
          result: true,
          message: 'Success',
          data: [
            { countryCode: 'US', countryName: 'United States' },
            { countryCode: 'IN', countryName: 'India' },
          ],
        }),
    });
    assert.equal(reachableIn.reachable, true);
    assert.equal(reachableIn.verificationStatus, 'SHIPPING_AVAILABLE');

    const notReachableIn = await fetchCjReachableCountriesNormalized({
      accessToken: 'mock_tok',
      sku: 'CJMY2635731',
      logisticsName: methods[1].logisticsName,
      startCountryCode: 'CN',
      destCountryCode: 'IN',
      checkedAtIso: fixedNowIso,
      fetchFn: async () =>
        mockJsonResponse(200, {
          code: 200,
          result: true,
          message: 'Success',
          data: [{ countryCode: 'US', countryName: 'United States' }],
        }),
    });
    assert.equal(notReachableIn.reachable, false);
    assert.equal(notReachableIn.verificationStatus, 'SHIPPING_UNAVAILABLE');
  });

  it('handles freightCalculate (empty = UNAVAILABLE, PIN provided = PINCODE_NOT_VERIFIED, country-level = AVAILABLE) without inventing delivery estimates', async () => {
    const withPin = await fetchCjFreightCalculateNormalized({
      accessToken: 'mock_tok',
      startCountryCode: 'CN',
      endCountryCode: 'IN',
      variantId: 'VID-01',
      sku: 'CJMY2635731',
      quantity: 2,
      pincode: '400001',
      checkedAtIso: fixedNowIso,
      fetchFn: async () =>
        mockJsonResponse(200, {
          code: 200,
          result: true,
          message: 'Success',
          data: [
            { logisticName: 'CJPacket IN', logisticPrice: 8.5, totalPostageFee: 9.2, currency: 'USD' },
          ],
        }),
    });
    assert.equal(withPin.verificationStatus, 'PINCODE_NOT_VERIFIED');
    assert.equal(withPin.options[0].estimatedDelivery, ''); // never invented
    assert.equal(withPin.options[0].shippingCost, 9.2);
    assert.equal(withPin.codStatus, 'ELIGIBILITY_UNKNOWN');

    const countryOnly = await fetchCjFreightCalculateNormalized({
      accessToken: 'mock_tok',
      startCountryCode: 'CN',
      endCountryCode: 'IN',
      variantId: 'VID-01',
      quantity: 1,
      checkedAtIso: fixedNowIso,
      fetchFn: async () =>
        mockJsonResponse(200, {
          code: 200,
          result: true,
          message: 'Success',
          data: [
            { logisticName: 'CJPacket Ordinary', logisticPrice: 6.4, logisticAging: '12-20', currency: 'USD' },
          ],
        }),
    });
    assert.equal(countryOnly.verificationStatus, 'SHIPPING_AVAILABLE');
    assert.equal(countryOnly.options[0].estimatedDelivery, '12-20');

    const empty = await fetchCjFreightCalculateNormalized({
      accessToken: 'mock_tok',
      startCountryCode: 'CN',
      endCountryCode: 'IN',
      variantId: 'VID-01',
      quantity: 1,
      checkedAtIso: fixedNowIso,
      fetchFn: async () =>
        mockJsonResponse(200, { code: 200, result: true, message: 'Success', data: [] }),
    });
    assert.equal(empty.verificationStatus, 'SHIPPING_UNAVAILABLE');
    assert.equal(empty.options.length, 0);
  });

  it('blocks freightCalculateTip when origin country or weight is missing and executes reqDTOS when verified', async () => {
    const missingWeight = validateCjFreightTipInput({ startCountryCode: 'CN', endCountryCode: 'IN' });
    assert.equal(missingWeight.ok, false);
    if (!missingWeight.ok) {
      assert.ok(missingWeight.missingFields.some((f) => f.includes('weight')));
    }

    const missingOrigin = validateCjFreightTipInput({ weight: 300, endCountryCode: 'IN' });
    assert.equal(missingOrigin.ok, false);

    const valid = validateCjFreightTipInput({
      startCountryCode: 'CN',
      endCountryCode: 'IN',
      weight: 340,
      sku: 'CJMY2635731',
      quantity: 1,
    });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      let seenBody = '';
      const tipRes = await fetchCjFreightCalculateTipNormalized({
        accessToken: 'mock_tok',
        reqDto: valid.payload,
        variantIdHint: 'VID-1',
        checkedAtIso: fixedNowIso,
        fetchFn: async (_url, init) => {
          seenBody = init?.body ?? '';
          return mockJsonResponse(200, {
            code: 200,
            result: true,
            message: 'Success',
            data: [{ logisticName: 'CJ Tip Express', totalPostageFee: 11.5, logisticAging: '10-16', currency: 'USD' }],
          });
        },
      });
      assert.equal(JSON.parse(seenBody).reqDTOS[0].weight, 340);
      assert.equal(tipRes.verificationStatus, 'SHIPPING_AVAILABLE');
      assert.equal(tipRes.options[0].shippingCost, 11.5);
    }
  });

  it('enforces shipping status engine, rate limit handling, and checkout shipping eligibility guard', async () => {
    assert.equal(
      evaluateCjShippingStatus({
        hasQuoteData: false,
        optionCount: 0,
        originCountryProvided: false,
        checkedAtIso: fixedNowIso,
        nowMs: fixedNowMs,
      }),
      'SHIPPING_UNKNOWN'
    );
    assert.equal(
      evaluateCjShippingStatus({
        hasQuoteData: true,
        optionCount: 1,
        originCountryProvided: true,
        checkedAtIso: '2026-12-18T00:00:00.000Z',
        nowMs: fixedNowMs,
      }),
      'QUOTE_EXPIRED'
    );

    await assert.rejects(
      () =>
        fetchCjFreightCalculateNormalized({
          accessToken: 'tok',
          startCountryCode: 'CN',
          variantId: 'V-1',
          quantity: 1,
          fetchFn: async () => mockJsonResponse(429, { message: 'Too many requests' }),
        }),
      (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'RATE_LIMITED'
    );

    const eligible = evaluateCheckoutShippingEligibility({
      destinationCountry: 'IN',
      productId: 'P-1',
      variantId: 'V-1',
      quoteProductId: 'P-1',
      quoteVariantId: 'V-1',
      logisticsName: 'CJPacket Ordinary',
      shippingCost: 7.5,
      currency: 'USD',
      estimatedDelivery: '12-20',
      verificationStatus: 'SHIPPING_AVAILABLE',
      checkedAtIso: fixedNowIso,
      nowMs: fixedNowMs,
    });
    assert.equal(eligible.eligible, true);
    assert.equal(eligible.deliveryPromiseAllowed, true);
    assert.equal(eligible.codAllowed, false); // COD disabled unless separately verified

    const pinBlocked = evaluateCheckoutShippingEligibility({
      destinationCountry: 'IN',
      productId: 'P-1',
      quoteProductId: 'P-1',
      logisticsName: 'CJPacket Ordinary',
      shippingCost: 7.5,
      verificationStatus: 'PINCODE_NOT_VERIFIED',
      pincode: '400001',
      pincodeVerified: false,
      checkedAtIso: fixedNowIso,
      nowMs: fixedNowMs,
    });
    assert.equal(pinBlocked.eligible, false);
    assert.equal(pinBlocked.status, 'PINCODE_NOT_VERIFIED');
    assert.equal(pinBlocked.deliveryPromiseAllowed, false);

    const expiredBlocked = evaluateCheckoutShippingEligibility({
      destinationCountry: 'IN',
      productId: 'P-1',
      quoteProductId: 'P-1',
      logisticsName: 'CJPacket Ordinary',
      shippingCost: 7.5,
      verificationStatus: 'SHIPPING_AVAILABLE',
      checkedAtIso: '2026-12-18T00:00:00.000Z',
      nowMs: fixedNowMs,
    });
    assert.equal(expiredBlocked.eligible, false);
    assert.equal(expiredBlocked.status, 'QUOTE_EXPIRED');
  });
});

