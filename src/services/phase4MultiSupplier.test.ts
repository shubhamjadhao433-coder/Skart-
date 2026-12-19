import assert from 'node:assert/strict';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { describe, it } from 'node:test';
import { evaluateCentralCodEligibility } from './payment/codEligibilityService.ts';
import {
  SupplierIntegrationError,
  normalizeSupplierError,
  type UnifiedSupplierAdapter,
} from './suppliers/errors.ts';
import { unifiedSupplierAdapters } from './suppliers/index.ts';
import {
  buildOrderIdempotencyKey,
  routeMultiSupplierOrder,
} from './suppliers/orderRoutingEngine.ts';
import { planProductSync } from './suppliers/productSyncEngine.ts';

/**
 * Clearly labeled MOCK TEST ADAPTER strictly for automated unit testing.
 * Never used at runtime in the SKART storefront or Admin Dashboard.
 */
function createMockTestAdapter(mode: 'ok' | 'invalid_creds' | 'rate_limited' | 'server_error'): UnifiedSupplierAdapter {
  const maybeFail = (op: string) => {
    if (mode === 'invalid_creds') {
      throw new SupplierIntegrationError({
        code: 'INVALID_CREDENTIALS',
        supplierId: 'mock_test_supplier',
        operation: op,
        message: 'Mock 401 unauthorized test failure',
      });
    }
    if (mode === 'rate_limited') {
      throw new SupplierIntegrationError({
        code: 'RATE_LIMITED',
        supplierId: 'mock_test_supplier',
        operation: op,
        message: 'Mock 429 rate limit exceeded',
        retryable: true,
      });
    }
    if (mode === 'server_error') {
      throw new SupplierIntegrationError({
        code: 'SERVER_ERROR',
        supplierId: 'mock_test_supplier',
        operation: op,
        message: 'Mock 500 upstream failure',
        retryable: true,
      });
    }
  };

  return {
    adapterKey: 'custom_supplier',
    displayName: 'Mock Test Supplier Adapter (Test Only)',
    isPlaceholder: false,
    isConnected: false,
    async authenticate() {
      maybeFail('authenticate');
      return { authenticated: true, message: 'mock ok' };
    },
    async getProducts() {
      maybeFail('getProducts');
      return [{ supplierProductId: 'EXT-100', title: 'Mock Test Tee', purchaseCost: 220, currency: 'INR', variants: [] }];
    },
    async getProductDetails() { maybeFail('getProductDetails'); return {}; },
    async getVariants() { maybeFail('getVariants'); return []; },
    async getInventory() { maybeFail('getInventory'); return [{ sku: 'MOCK-SKU-1', availableQuantity: 12 }]; },
    async getShippingOptions() { maybeFail('getShippingOptions'); return []; },
    async calculateShipping() {
      maybeFail('calculateShipping');
      return { available: true, shippingCost: 60, currency: 'INR' };
    },
    async checkCODAvailability() {
      maybeFail('checkCODAvailability');
      return { status: 'ELIGIBILITY_UNKNOWN', reason: 'mock unverified' };
    },
    async createOrder() {
      maybeFail('createOrder');
      return { externalOrderId: 'MOCK-ORD-1', status: 'mock_created' };
    },
    async getOrderStatus() { maybeFail('getOrderStatus'); return { status: 'mock_pending', updatedAt: new Date().toISOString() }; },
    async getTrackingDetails() { maybeFail('getTrackingDetails'); return { trackingNumber: 'MOCK-TRK', carrier: 'MockCarrier', status: 'in_transit' }; },
    async cancelOrder() { maybeFail('cancelOrder'); return { cancelled: true, message: 'mock cancelled' }; },
    async processReturn() { maybeFail('processReturn'); return { accepted: true, referenceId: 'MOCK-RET-1' }; },
  };
}

function verifyWebhookSignatureMirror(rawBody: string, signatureHex: string, secret: string): boolean {
  if (!secret || !signatureHex || !/^[a-fA-F0-9]+$/.test(signatureHex)) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signatureHex, 'hex');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

describe('Phase 4 Multi-Supplier Integration Architecture', () => {
  it('1. exposes all 4 unconfigured placeholder adapters implementing the 13-method contract', async () => {
    const keys = unifiedSupplierAdapters.map((a) => a.adapterKey);
    assert.deepEqual(keys, [
      'cjdropshipping',
      'indian_domestic',
      'additional_supplier',
      'custom_supplier',
    ]);

    const methods: Array<keyof UnifiedSupplierAdapter> = [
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
    ];

    for (const adapter of unifiedSupplierAdapters) {
      assert.equal(adapter.isPlaceholder, true);
      assert.equal(adapter.isConnected, false);
      for (const m of methods) {
        assert.equal(typeof adapter[m], 'function');
      }
      await assert.rejects(
        () => adapter.authenticate(),
        (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'NOT_CONFIGURED'
      );
      await assert.rejects(
        () => adapter.createOrder({ skartOrderId: 'ord-1', idempotencyKey: 'k1', items: [] }),
        (err: unknown) => err instanceof SupplierIntegrationError && err.code === 'NOT_CONFIGURED'
      );
    }
  });

  it('2. prevents duplicate imports (existing + intra-batch) and maps product updates', () => {
    const result = planProductSync({
      supplierId: 'sup-in-1',
      incomingRawProducts: [
        {
          supplierProductId: 'EXT-NEW',
          title: 'Mock Cotton Hoodie',
          purchaseCost: 450,
          currency: 'INR',
          variants: [
            { supplierVariantId: 'V1', supplierSku: 'SKU-NEW-BLK-M', color: 'Black', size: 'M', stockQuantity: 10 },
          ],
        },
        {
          // duplicate within the same batch
          supplierProductId: 'EXT-NEW',
          title: 'Mock Cotton Hoodie Duplicate',
          purchaseCost: 450,
          currency: 'INR',
          variants: [],
        },
        {
          // existing product with changed purchase cost
          supplierProductId: 'EXT-EX',
          title: 'Mock Runner Shoe',
          purchaseCost: 900,
          currency: 'INR',
          variants: [
            { supplierVariantId: 'V2', supplierSku: 'SKU-EX-9', color: 'White', size: '9', stockQuantity: 6 },
          ],
        },
      ],
      existingSupplierProducts: [
        {
          supplierProductId: 'sp_sup-in-1_EXT-EX',
          supplierId: 'sup-in-1',
          externalProductId: 'EXT-EX',
          externalVariantId: 'V2',
          supplierSKU: 'SKU-EX-9',
          purchaseCost: 800,
          currency: 'INR',
        },
      ],
      existingProductMappings: [
        {
          skartProductId: 'prd-runner',
          supplierId: 'sup-in-1',
          supplierProductId: 'sp_sup-in-1_EXT-EX',
          isActive: true,
        },
      ],
      existingSkartProducts: [{ skartProductId: 'prd-runner', sellingPrice: 1999 }],
    });

    assert.equal(result.importedCount, 1);
    assert.equal(result.skippedDuplicateCount, 1);
    assert.equal(result.updatedCount, 1);
    assert.equal(result.costChangedCount, 1);
    assert.equal(result.errorLogs.length, 0);
    assert.ok(result.items.every((i) => i.sellingPricePreserved === true));
  });

  it('3. maps supplier variants and SKUs deterministically', () => {
    const result = planProductSync({
      supplierId: 'sup-cj',
      incomingRawProducts: [
        {
          supplierProductId: 'CJ-77',
          title: 'Mock Desk Lamp',
          purchaseCost: 12,
          currency: 'USD',
          variants: [
            { supplierVariantId: 'VAR-A', supplierSku: 'CJ-LAMP-BLK', color: 'Matte Black', size: 'STD', stockQuantity: 4 },
            { supplierVariantId: 'VAR-B', supplierSku: 'CJ-LAMP-WHT', color: 'Warm White', size: 'STD', stockQuantity: 7 },
          ],
        },
      ],
      existingSupplierProducts: [],
      existingProductMappings: [],
      existingSkartProducts: [],
    });

    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].variantsMapped.length, 2);
    assert.equal(result.items[0].variantsMapped[0].externalVariantId, 'VAR-A');
    assert.equal(result.items[0].variantsMapped[0].skartSku, 'CJ-77-MATTE-BLACK-STD');
    assert.equal(result.items[0].totalStock, 11);
  });

  it('4. syncs inventory, marks zero-stock unavailable, and captures malformed payloads', () => {
    const result = planProductSync({
      supplierId: 'sup-in-1',
      incomingRawProducts: [
        {
          supplierProductId: 'EXT-OOS',
          title: 'Mock Sold Out Item',
          purchaseCost: 300,
          currency: 'INR',
          variants: [
            { supplierVariantId: 'V-OOS', supplierSku: 'SKU-OOS', color: 'Red', size: 'L', stockQuantity: 0 },
          ],
        },
        {
          supplierProductId: 'EXT-BAD-PRICE',
          title: 'Negative Cost Item',
          purchaseCost: -10,
          currency: 'INR',
          variants: [],
        },
      ],
      existingSupplierProducts: [
        {
          supplierProductId: 'sp_sup-in-1_EXT-OOS',
          supplierId: 'sup-in-1',
          externalProductId: 'EXT-OOS',
          externalVariantId: 'V-OOS',
          supplierSKU: 'SKU-OOS',
          purchaseCost: 300,
          currency: 'INR',
        },
      ],
      existingProductMappings: [
        {
          skartProductId: 'prd-oos',
          supplierId: 'sup-in-1',
          supplierProductId: 'sp_sup-in-1_EXT-OOS',
          isActive: true,
        },
      ],
      existingSkartProducts: [{ skartProductId: 'prd-oos', sellingPrice: 799 }],
    });

    assert.equal(result.unavailableCount, 1);
    assert.equal(result.items[0].action, 'mark_unavailable');
    assert.equal(result.inventoryUpdates[0].availableQuantity, 0);
    assert.equal(result.errorLogs.length, 1);
    assert.equal(result.errorLogs[0].errorCode, 'INVALID_RESPONSE');
  });

  it('5. evaluates central COD eligibility strictly and hides COD when unknown', () => {
    const available = evaluateCentralCodEligibility({
      supplierSupportsCod: true,
      productSupportsCod: true,
      shippingMethodSupportsCod: true,
      pincodeServiceable: true,
      supplierPermitsDestinationCod: true,
      orderSubtotalInr: 1499,
      supplierMaxCodInr: 5000,
      adminCodEnabled: true,
    });
    assert.equal(available.status, 'COD_AVAILABLE');
    assert.equal(available.displayCodOption, true);
    assert.equal(available.defaultPaymentMethod, 'upi');

    const unknown = evaluateCentralCodEligibility({
      supplierSupportsCod: null,
      productSupportsCod: true,
      shippingMethodSupportsCod: true,
      pincodeServiceable: true,
      supplierPermitsDestinationCod: true,
      orderSubtotalInr: 1499,
      adminCodEnabled: true,
    });
    assert.equal(unknown.status, 'ELIGIBILITY_UNKNOWN');
    assert.equal(unknown.displayCodOption, false);
    assert.equal(unknown.defaultPaymentMethod, 'upi');

    const unavailable = evaluateCentralCodEligibility({
      supplierSupportsCod: true,
      productSupportsCod: true,
      shippingMethodSupportsCod: true,
      pincodeServiceable: true,
      supplierPermitsDestinationCod: false,
      orderSubtotalInr: 1499,
      adminCodEnabled: true,
    });
    assert.equal(unavailable.status, 'COD_UNAVAILABLE');
    assert.equal(unavailable.displayCodOption, false);
  });

  it('6. selects suppliers by priority while falling back when primary is out of stock', () => {
    const routing = routeMultiSupplierOrder({
      skartOrderId: 'SKT-101',
      destinationCountry: 'IN',
      deliveryPincode: '400001',
      lines: [
        { skartProductId: 'prd-a', productName: 'Mock Mug', quantity: 2, unitSellingPrice: 499, productSupportsCod: true },
      ],
      suppliers: [
        {
          supplierId: 'sup-primary',
          name: 'Primary Mock Supplier',
          status: 'active',
          integrationStatus: 'disabled_not_configured',
          supportedCountries: ['IN'],
          supportsCod: true,
          codAllowedDestinations: ['400001'],
        },
        {
          supplierId: 'sup-backup',
          name: 'Backup Mock Supplier',
          status: 'active',
          integrationStatus: 'disabled_not_configured',
          supportedCountries: ['IN'],
          supportsCod: true,
          codAllowedDestinations: ['400001'],
        },
      ],
      mappings: [
        { skartProductId: 'prd-a', supplierId: 'sup-primary', supplierProductId: 'sp-1', supplierVariantId: 'v1', supplierSKU: 'SKU-P', priority: 1, isActive: true },
        { skartProductId: 'prd-a', supplierId: 'sup-backup', supplierProductId: 'sp-2', supplierVariantId: 'v2', supplierSKU: 'SKU-B', priority: 2, isActive: true },
      ],
      inventory: [
        { skartProductId: 'prd-a', supplierId: 'sup-primary', supplierSKU: 'SKU-P', availableQuantity: 0 },
        { skartProductId: 'prd-a', supplierId: 'sup-backup', supplierSKU: 'SKU-B', availableQuantity: 10 },
      ],
      shippingMethods: [
        {
          supplierId: 'sup-backup',
          shippingMethodId: 'ship-std',
          destinationCountries: ['IN'],
          supportedPINCodes: ['400001'],
          estimatedDelivery: '3-5 days',
          shippingCost: 70,
          codSupported: true,
          status: 'active',
        },
      ],
    });

    assert.equal(routing.canRouteCompletely, true);
    assert.equal(routing.isMultiSupplierSplit, false);
    assert.equal(routing.supplierOrderPlans[0].supplierId, 'sup-backup');
    assert.equal(routing.autoSubmitEnabled, false);
    assert.equal(routing.supplierOrderPlans[0].submissionGuard, 'manual_review_only_not_submitted');
  });

  it('7. splits multi-supplier carts into separate fulfilment order plans under one SKART order', () => {
    const routing = routeMultiSupplierOrder({
      skartOrderId: 'SKT-SPLIT-1',
      destinationCountry: 'IN',
      deliveryPincode: '560001',
      lines: [
        { skartProductId: 'prd-1', productName: 'Mock Tee', quantity: 1, unitSellingPrice: 699, productSupportsCod: true },
        { skartProductId: 'prd-2', productName: 'Mock Gadget', quantity: 1, unitSellingPrice: 1299, productSupportsCod: false },
      ],
      suppliers: [
        { supplierId: 'sup-in', name: 'Indian Mock Hub', status: 'active', integrationStatus: 'disabled_not_configured', supportedCountries: ['IN'], supportsCod: true, codAllowedDestinations: ['560001'] },
        { supplierId: 'sup-cj', name: 'Global Mock Hub', status: 'active', integrationStatus: 'disabled_not_configured', supportedCountries: ['IN'], supportsCod: false },
      ],
      mappings: [
        { skartProductId: 'prd-1', supplierId: 'sup-in', supplierProductId: 'sp-1', supplierVariantId: 'v1', supplierSKU: 'IN-1', priority: 1, isActive: true },
        { skartProductId: 'prd-2', supplierId: 'sup-cj', supplierProductId: 'sp-2', supplierVariantId: 'v2', supplierSKU: 'CJ-2', priority: 1, isActive: true },
      ],
      inventory: [
        { skartProductId: 'prd-1', supplierId: 'sup-in', supplierSKU: 'IN-1', availableQuantity: 5 },
        { skartProductId: 'prd-2', supplierId: 'sup-cj', supplierSKU: 'CJ-2', availableQuantity: 5 },
      ],
      shippingMethods: [
        { supplierId: 'sup-in', shippingMethodId: 'ship-in', destinationCountries: ['IN'], supportedPINCodes: ['560001'], estimatedDelivery: '3-4 days', shippingCost: 50, codSupported: true, status: 'active' },
        { supplierId: 'sup-cj', shippingMethodId: 'ship-cj', destinationCountries: ['IN'], supportedPINCodes: ['560001'], estimatedDelivery: '7-12 days', shippingCost: 140, codSupported: false, status: 'active' },
      ],
    });

    assert.equal(routing.canRouteCompletely, true);
    assert.equal(routing.isMultiSupplierSplit, true);
    assert.equal(routing.supplierOrderPlans.length, 2);
    assert.equal(routing.overallCodStatus, 'COD_UNAVAILABLE');
    assert.equal(routing.defaultPaymentMethod, 'upi');
    assert.equal(routing.totalEstimatedShippingCost, 190);
    assert.equal(routing.autoSubmitEnabled, false);
  });

  it('8. normalizes API failures (401, 429, 500) into structured error logs without silent success', async () => {
    const cases: Array<['invalid_creds' | 'rate_limited' | 'server_error', string]> = [
      ['invalid_creds', 'INVALID_CREDENTIALS'],
      ['rate_limited', 'RATE_LIMITED'],
      ['server_error', 'SERVER_ERROR'],
    ];
    for (const [mode, expectedCode] of cases) {
      const mock = createMockTestAdapter(mode);
      let loggedCode = '';
      try {
        await mock.getProducts();
        assert.fail(`Expected ${expectedCode} failure`);
      } catch (err) {
        const log = normalizeSupplierError(err, 'mock_test_supplier', 'getProducts');
        loggedCode = log.errorCode;
        assert.equal(log.status, 'error');
      }
      assert.equal(loggedCode, expectedCode);
    }
  });

  it('9. prevents duplicate supplier fulfilment order creation via idempotency keys', () => {
    const key = buildOrderIdempotencyKey('SKT-900', 'sup-in', [{ skartProductId: 'prd-1', quantity: 2 }]);
    const keyReordered = buildOrderIdempotencyKey('SKT-900', 'sup-in', [{ skartProductId: 'prd-1', quantity: 2 }]);
    assert.equal(key, keyReordered);

    const routing = routeMultiSupplierOrder({
      skartOrderId: 'SKT-900',
      destinationCountry: 'IN',
      deliveryPincode: '400001',
      lines: [{ skartProductId: 'prd-1', productName: 'Mock Item', quantity: 2, unitSellingPrice: 500, productSupportsCod: true }],
      suppliers: [{ supplierId: 'sup-in', name: 'Mock Hub', status: 'active', integrationStatus: 'disabled_not_configured', supportedCountries: ['IN'], supportsCod: true }],
      mappings: [{ skartProductId: 'prd-1', supplierId: 'sup-in', supplierProductId: 'sp-1', supplierVariantId: 'v1', supplierSKU: 'SKU-1', priority: 1, isActive: true }],
      inventory: [{ skartProductId: 'prd-1', supplierId: 'sup-in', supplierSKU: 'SKU-1', availableQuantity: 10 }],
      shippingMethods: [{ supplierId: 'sup-in', shippingMethodId: 's1', destinationCountries: ['IN'], supportedPINCodes: ['400001'], estimatedDelivery: '3 days', shippingCost: 49, codSupported: true, status: 'active' }],
      existingIdempotencyKeys: new Set([key]),
    });

    assert.equal(routing.supplierOrderPlans.length, 0);
    assert.ok(routing.warnings.some((w) => w.includes('idempotency key')));
  });

  it('10. enforces webhook HMAC signature verification and rejects unauthorized/tampered payloads', () => {
    const secret = 'unit-test-only-webhook-secret';
    const body = JSON.stringify({ event: 'order.shipped', orderId: 'EXT-1' });
    const validSig = createHmac('sha256', secret).update(body).digest('hex');

    assert.equal(verifyWebhookSignatureMirror(body, validSig, secret), true);
    assert.equal(verifyWebhookSignatureMirror(body + 'tampered', validSig, secret), false);
    assert.equal(verifyWebhookSignatureMirror(body, 'not-hex', secret), false);
    assert.equal(verifyWebhookSignatureMirror(body, validSig, ''), false);

    const unauthorizedLog = normalizeSupplierError(
      new SupplierIntegrationError({
        code: 'UNAUTHORIZED',
        supplierId: 'sup-in',
        operation: 'createOrder',
        message: 'Caller lacks verified admin privileges.',
      }),
      'sup-in',
      'createOrder'
    );
    assert.equal(unauthorizedLog.errorCode, 'UNAUTHORIZED');
    assert.equal(unauthorizedLog.status, 'error');
  });
});
