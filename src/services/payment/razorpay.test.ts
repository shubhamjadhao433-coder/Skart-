import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  PaymentGatewayError,
  PaymentLedgerStore,
  buildPaymentOrderIdempotencyKey,
  computeHmacSha256Hex,
  computeServerOrderPricing,
  createRazorpayGatewayClient,
  createSlidingWindowRateLimiter,
  deriveWebhookEventId,
  generateInternalOrderId,
  generateInternalPaymentId,
  redactRazorpaySecrets,
  resolveRazorpayConfig,
  toPublicRazorpayConfig,
  validateDeliveryAddress,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
  type CatalogProductForPricing,
} from './razorpayCore.ts';
import type { ShippingMethod } from '../../types/payment.ts';

const TEST_SECRET = 'test_secret_key_for_hmac_123456';
const TEST_WEBHOOK_SECRET = 'test_webhook_secret_abcdef';

const STANDARD_SHIPPING: ShippingMethod = {
  id: 'ship-standard-ground',
  name: 'Standard Ground',
  description: 'Domestic surface courier',
  carrierLabel: 'Domestic Partner',
  supportsCod: true,
  baseChargeInr: 79,
  freeAboveInr: null,
  estimatedDaysMin: 3,
  estimatedDaysMax: 6,
  isCrossBorder: false,
  active: true,
};

const VALID_ADDRESS = validateDeliveryAddress({
  fullName: 'Aarav Sharma',
  phone: '9876543210',
  email: 'aarav@example.com',
  street: '402, Crest Residency, Linking Road',
  city: 'Mumbai',
  state: 'Maharashtra',
  pincode: '400001',
});

function buildSampleCatalog(): Map<string, CatalogProductForPricing> {
  return new Map([
    [
      'prod-headphones-01',
      {
        productId: 'prod-headphones-01',
        name: 'Wireless Headphones',
        sellingPrice: 1499,
        compareAtPrice: 2499,
        isActive: true,
        inStock: true,
        stockQuantity: 10,
        supplierId: 'sup-verified-india',
        colors: [{ name: 'Black' }],
        sizes: ['One Size'],
        variants: [{ color: 'Black', size: 'One Size', inStock: true }],
      },
    ],
    [
      'cj-smartwatch-99',
      {
        productId: 'cj-smartwatch-99',
        name: 'CJ Smart Watch',
        sellingPrice: 2199,
        compareAtPrice: 3499,
        isActive: true,
        inStock: true,
        stockQuantity: 25,
        supplierId: 'cjdropshipping',
        adapterKey: 'cjdropshipping',
      },
    ],
  ]);
}

function createOrderFixture(
  ledger: PaymentLedgerStore,
  params?: { customerUid?: string; rzpOrderId?: string; isCj?: boolean; mode?: 'test' | 'live' }
) {
  const catalog = buildSampleCatalog();
  const productId = params?.isCj ? 'cj-smartwatch-99' : 'prod-headphones-01';
  const pricing = computeServerOrderPricing({
    items: [{ productId, color: 'Black', size: 'One Size', quantity: 1 }],
    catalogProducts: catalog,
    shippingMethod: STANDARD_SHIPPING,
  });
  const paymentId = generateInternalPaymentId();
  const orderId = generateInternalOrderId();
  const razorpayOrderId = params?.rzpOrderId ?? `order_test_${paymentId}`;
  const customerUid = params?.customerUid ?? 'cust_alpha';
  const idempotencyKey = buildPaymentOrderIdempotencyKey({
    customerUid,
    pricing,
    deliveryPincode: VALID_ADDRESS.pincode,
  });
  const created = ledger.recordCreatedPaymentOrder({
    paymentId,
    orderId,
    customerUid,
    deliveryAddress: VALID_ADDRESS,
    razorpayOrderId,
    pricing,
    mode: params?.mode ?? 'test',
    idempotencyKey,
  });
  return { created, pricing, paymentId, orderId, razorpayOrderId, customerUid, idempotencyKey };
}

describe('Razorpay Payment Gateway — Core & Security Suite (12+ Scenarios)', () => {
  it('1. Successful payment order creation recalculates server INR/paise total and marks CJ prepaid-only', () => {
    const catalog = buildSampleCatalog();
    const pricing = computeServerOrderPricing({
      items: [{ productId: 'cj-smartwatch-99', color: 'Standard', size: 'One Size', quantity: 2 }],
      catalogProducts: catalog,
      shippingMethod: STANDARD_SHIPPING,
    });
    assert.equal(pricing.subtotalInr, 4398);
    assert.equal(pricing.shippingChargeInr, 79);
    assert.equal(pricing.totalAmountInr, 4477);
    assert.equal(pricing.totalAmountPaise, 447700);
    assert.equal(pricing.discountSavingsInr, 2600);
    assert.equal(pricing.hasCjItems, true);
    assert.equal(pricing.codAllowedForOrder, false);

    const ledger = new PaymentLedgerStore();
    const { created } = createOrderFixture(ledger, { isCj: true });
    assert.equal(created.status, 'created');
    assert.equal(created.orderStatus, 'awaiting_payment');
    assert.equal(created.supplierFulfilmentStatus, 'blocked_unpaid');
    assert.equal(created.currency, 'INR');
  });

  it('2. Invalid product ID is rejected cleanly', () => {
    const catalog = buildSampleCatalog();
    assert.throws(
      () =>
        computeServerOrderPricing({
          items: [{ productId: 'does-not-exist-999', color: 'Black', size: 'One Size', quantity: 1 }],
          catalogProducts: catalog,
          shippingMethod: STANDARD_SHIPPING,
        }),
      (err: unknown) => err instanceof PaymentGatewayError && err.code === 'PRODUCT_NOT_FOUND'
    );
  });

  it('3. Incorrect or tampered frontend amount is rejected (server authority)', () => {
    const catalog = buildSampleCatalog();
    assert.throws(
      () =>
        computeServerOrderPricing({
          items: [{ productId: 'prod-headphones-01', color: 'Black', size: 'One Size', quantity: 1 }],
          catalogProducts: catalog,
          shippingMethod: STANDARD_SHIPPING,
          clientExpectedTotalInr: 1, // tampered ₹1 instead of ₹1,578
        }),
      (err: unknown) => err instanceof PaymentGatewayError && err.code === 'AMOUNT_MISMATCH'
    );
  });

  it('4. Invalid payment signature is rejected and does NOT create a paid order', () => {
    const ledger = new PaymentLedgerStore();
    const fx = createOrderFixture(ledger);
    const result = ledger.verifyAndFinalizePayment({
      paymentId: fx.paymentId,
      orderId: fx.orderId,
      customerUid: fx.customerUid,
      razorpayOrderId: fx.razorpayOrderId,
      razorpayPaymentId: 'pay_test_invalid_1',
      razorpaySignature: '00'.repeat(32),
      keySecret: TEST_SECRET,
    });
    assert.equal(result.verified, false);
    assert.equal(result.errorCode, 'INVALID_SIGNATURE');
    assert.equal(result.payment.status, 'failed');
    assert.equal(result.payment.orderStatus, 'failed');
    assert.equal(result.payment.supplierFulfilmentStatus, 'blocked_unpaid');
  });

  it('5. Valid HMAC SHA-256 payment signature confirms order without auto-triggering CJ', () => {
    const ledger = new PaymentLedgerStore();
    const fx = createOrderFixture(ledger, { isCj: true });
    const rzpPaymentId = 'pay_test_valid_1';
    const validSig = computeHmacSha256Hex(`${fx.razorpayOrderId}|${rzpPaymentId}`, TEST_SECRET);

    assert.equal(
      verifyRazorpayPaymentSignature({
        razorpayOrderId: fx.razorpayOrderId,
        razorpayPaymentId: rzpPaymentId,
        signature: validSig,
        keySecret: TEST_SECRET,
      }),
      true
    );

    const result = ledger.verifyAndFinalizePayment({
      paymentId: fx.paymentId,
      orderId: fx.orderId,
      customerUid: fx.customerUid,
      razorpayOrderId: fx.razorpayOrderId,
      razorpayPaymentId: rzpPaymentId,
      razorpaySignature: validSig,
      keySecret: TEST_SECRET,
    });
    assert.equal(result.verified, true);
    assert.equal(result.idempotentReplay, false);
    assert.equal(result.payment.status, 'captured');
    assert.equal(result.payment.orderStatus, 'confirmed');
    assert.equal(result.payment.supplierFulfilmentStatus, 'awaiting_server_review');
  });

  it('6. Failed payment callback records failure and never marks order paid', () => {
    const ledger = new PaymentLedgerStore();
    const fx = createOrderFixture(ledger);
    const result = ledger.verifyAndFinalizePayment({
      paymentId: fx.paymentId,
      orderId: fx.orderId,
      customerUid: fx.customerUid,
      razorpayOrderId: fx.razorpayOrderId,
      razorpayPaymentId: '',
      razorpaySignature: '',
      keySecret: TEST_SECRET,
      clientReportedFailure: {
        code: 'BAD_REQUEST_ERROR',
        description: 'Payment declined by issuing bank.',
      },
    });
    assert.equal(result.verified, false);
    assert.equal(result.errorCode, 'PAYMENT_FAILED');
    assert.equal(result.payment.status, 'failed');
    assert.equal(result.payment.orderStatus, 'failed');
    assert.equal(result.payment.supplierFulfilmentStatus, 'blocked_unpaid');
  });

  it('7. Duplicate payment verification callback is idempotent', () => {
    const ledger = new PaymentLedgerStore();
    const fx = createOrderFixture(ledger);
    const rzpPaymentId = 'pay_test_dup_1';
    const validSig = computeHmacSha256Hex(`${fx.razorpayOrderId}|${rzpPaymentId}`, TEST_SECRET);

    const first = ledger.verifyAndFinalizePayment({
      paymentId: fx.paymentId,
      orderId: fx.orderId,
      customerUid: fx.customerUid,
      razorpayOrderId: fx.razorpayOrderId,
      razorpayPaymentId: rzpPaymentId,
      razorpaySignature: validSig,
      keySecret: TEST_SECRET,
    });
    const second = ledger.verifyAndFinalizePayment({
      paymentId: fx.paymentId,
      orderId: fx.orderId,
      customerUid: fx.customerUid,
      razorpayOrderId: fx.razorpayOrderId,
      razorpayPaymentId: rzpPaymentId,
      razorpaySignature: validSig,
      keySecret: TEST_SECRET,
    });

    assert.equal(first.verified, true);
    assert.equal(first.idempotentReplay, false);
    assert.equal(second.verified, true);
    assert.equal(second.idempotentReplay, true);
    assert.equal(second.payment.orderId, first.payment.orderId);
  });

  it('8. Webhook raw-body signature verification and duplicate event idempotency', () => {
    const ledger = new PaymentLedgerStore();
    const fx = createOrderFixture(ledger);
    const payloadObj = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_wh_1',
            order_id: fx.razorpayOrderId,
            amount: fx.created.amountPaise,
            currency: 'INR',
            method: 'upi',
          },
        },
      },
    };
    const rawBody = Buffer.from(JSON.stringify(payloadObj), 'utf8');
    const sig = computeHmacSha256Hex(rawBody, TEST_WEBHOOK_SECRET);

    assert.equal(
      verifyRazorpayWebhookSignature({
        rawBody,
        signature: sig,
        webhookSecret: TEST_WEBHOOK_SECRET,
      }),
      true
    );
    assert.equal(
      verifyRazorpayWebhookSignature({
        rawBody: Buffer.from(JSON.stringify(payloadObj) + ' ', 'utf8'),
        signature: sig,
        webhookSecret: TEST_WEBHOOK_SECRET,
      }),
      false
    );

    const first = ledger.processWebhookEvent({
      eventId: 'evt_capture_001',
      eventType: 'payment.captured',
      payload: payloadObj,
    });
    const second = ledger.processWebhookEvent({
      eventId: 'evt_capture_001',
      eventType: 'payment.captured',
      payload: payloadObj,
    });
    assert.equal(first.ok, true);
    assert.equal(first.duplicate, false);
    assert.equal(second.ok, true);
    assert.equal(second.duplicate, true);

    const fetched = ledger.getPaymentForViewer({
      paymentId: fx.paymentId,
      viewerUid: fx.customerUid,
      isAdmin: false,
    });
    assert.equal(fetched.payment.status, 'captured');
    assert.equal(fetched.payment.method, 'upi');
    assert.equal(fetched.payment.supplierFulfilmentStatus, 'awaiting_server_review');
  });

  it('9. Unauthorized customer cannot verify another customer payment', () => {
    const ledger = new PaymentLedgerStore();
    const fx = createOrderFixture(ledger, { customerUid: 'cust_owner' });
    assert.throws(
      () =>
        ledger.verifyAndFinalizePayment({
          paymentId: fx.paymentId,
          orderId: fx.orderId,
          customerUid: 'cust_attacker',
          razorpayOrderId: fx.razorpayOrderId,
          razorpayPaymentId: 'pay_spoof',
          razorpaySignature: 'aa'.repeat(32),
          keySecret: TEST_SECRET,
        }),
      (err: unknown) => err instanceof PaymentGatewayError && err.httpStatus === 403
    );
  });

  it('10. Customer accessing another customer payment status is blocked with 403', () => {
    const ledger = new PaymentLedgerStore();
    const fx = createOrderFixture(ledger, { customerUid: 'cust_alice' });

    assert.throws(
      () =>
        ledger.getPaymentForViewer({
          paymentId: fx.paymentId,
          viewerUid: 'cust_bob',
          isAdmin: false,
        }),
      (err: unknown) => err instanceof PaymentGatewayError && err.httpStatus === 403
    );

    const adminView = ledger.getPaymentForViewer({
      paymentId: fx.paymentId,
      viewerUid: 'admin_uid',
      isAdmin: true,
    });
    assert.equal(adminView.payment.paymentId, fx.paymentId);
  });

  it('11. Refund validation enforces balance cap, live guard, duplicates, and webhook sync', () => {
    const ledger = new PaymentLedgerStore();
    const testConfig = resolveRazorpayConfig({
      RAZORPAY_KEY_ID: 'rzp_test_abc123',
      RAZORPAY_KEY_SECRET: TEST_SECRET,
      RAZORPAY_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
      RAZORPAY_MODE: 'test',
    });
    const fx = createOrderFixture(ledger);
    const rzpPaymentId = 'pay_refund_target';
    const sig = computeHmacSha256Hex(`${fx.razorpayOrderId}|${rzpPaymentId}`, TEST_SECRET);
    ledger.verifyAndFinalizePayment({
      paymentId: fx.paymentId,
      orderId: fx.orderId,
      customerUid: fx.customerUid,
      razorpayOrderId: fx.razorpayOrderId,
      razorpayPaymentId: rzpPaymentId,
      razorpaySignature: sig,
      keySecret: TEST_SECRET,
    });

    // Reject over-refund
    assert.throws(
      () =>
        ledger.prepareRefund({
          paymentId: fx.paymentId,
          amountInr: fx.created.amountInr + 50,
          reason: 'Exceeds total',
          initiatedByUid: 'admin_1',
          config: testConfig,
        }),
      (err: unknown) => err instanceof PaymentGatewayError && err.code === 'REFUND_EXCEEDS_BALANCE'
    );

    // Partial refund allowed
    const prep = ledger.prepareRefund({
      paymentId: fx.paymentId,
      amountInr: 500,
      reason: 'Partial item return',
      initiatedByUid: 'admin_1',
      config: testConfig,
    });
    const rec = ledger.recordInitiatedRefund({
      paymentId: fx.paymentId,
      razorpayRefundId: 'rfnd_test_001',
      amountPaise: prep.amountPaise,
      reason: prep.reason,
      initiatedByUid: 'admin_1',
      idempotencyKey: prep.idempotencyKey,
    });
    assert.equal(rec.payment.status, 'refund_pending');

    // Duplicate refund is idempotent
    const dup = ledger.prepareRefund({
      paymentId: fx.paymentId,
      amountInr: 500,
      reason: 'Partial item return',
      initiatedByUid: 'admin_1',
      config: testConfig,
    });
    assert.equal(dup.idempotentReplay, true);

    // Webhook refund.processed updates status to partially_refunded
    ledger.processWebhookEvent({
      eventId: 'evt_rfnd_proc_1',
      eventType: 'refund.processed',
      payload: {
        event: 'refund.processed',
        payload: {
          refund: {
            entity: {
              id: 'rfnd_test_001',
              payment_id: rzpPaymentId,
              amount: 50000,
            },
          },
        },
      },
    });
    const updated = ledger.getPaymentForViewer({
      paymentId: fx.paymentId,
      viewerUid: 'admin_1',
      isAdmin: true,
    });
    assert.equal(updated.payment.status, 'partially_refunded');
    assert.equal(updated.payment.refundedAmountInr, 500);

    // Live refund guard blocks live mode when ENABLE_LIVE_REFUNDS is not true
    const liveConfigNoRefund = resolveRazorpayConfig({
      RAZORPAY_KEY_ID: 'rzp_live_abc123',
      RAZORPAY_KEY_SECRET: TEST_SECRET,
      RAZORPAY_MODE: 'live',
      ENABLE_LIVE_REFUNDS: 'false',
    });
    assert.throws(
      () =>
        ledger.prepareRefund({
          paymentId: fx.paymentId,
          amountInr: 100,
          reason: 'Should be blocked',
          initiatedByUid: 'admin_1',
          config: liveConfigNoRefund,
        }),
      (err: unknown) => err instanceof PaymentGatewayError && err.code === 'LIVE_REFUNDS_DISABLED'
    );
  });

  it('12. Missing credentials fail closed and never leak secrets to public config or logs', async () => {
    const missing = resolveRazorpayConfig({});
    assert.equal(missing.configured, false);
    assert.equal(missing.mode, 'unconfigured');
    const pub = toPublicRazorpayConfig(missing);
    assert.equal(pub.checkoutEnabled, false);
    assert.equal(pub.configured, false);
    assert.ok(!('keySecret' in pub));
    assert.ok(!('webhookSecret' in pub));

    // Live key without explicit RAZORPAY_MODE=live must fail closed
    const liveBlocked = resolveRazorpayConfig({
      RAZORPAY_KEY_ID: 'rzp_live_blocked',
      RAZORPAY_KEY_SECRET: TEST_SECRET,
      RAZORPAY_MODE: 'test',
    });
    assert.equal(liveBlocked.configured, false);

    // Gateway client fails closed with RAZORPAY_NOT_CONFIGURED
    const client = createRazorpayGatewayClient({ config: missing });
    await assert.rejects(
      () =>
        client.createOrder({
          amountPaise: 10000,
          currency: 'INR',
          receipt: 'SKT-1',
          notes: {},
        }),
      (err: unknown) => err instanceof PaymentGatewayError && err.code === 'RAZORPAY_NOT_CONFIGURED'
    );

    // Secret redaction
    assert.equal(
      redactRazorpaySecrets('Failed with rzp_test_secret123 and Basic YWJjOnNlY3JldA=='),
      'Failed with [RAZORPAY_KEY_REDACTED] and Basic [REDACTED]'
    );
  });

  it('Bonus: Sliding window rate limiter enforces burst limit', () => {
    const limiter = createSlidingWindowRateLimiter({ windowMs: 10_000, maxRequests: 2 });
    assert.equal(limiter.check('u1', 1000).allowed, true);
    assert.equal(limiter.check('u1', 2000).allowed, true);
    const blocked = limiter.check('u1', 3000);
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSec >= 1);
    assert.equal(limiter.check('u1', 12_000).allowed, true);
  });

  it('Bonus: Refund webhook lifecycle transitions payment to refunded on full amount', () => {
    const ledger = new PaymentLedgerStore();
    const fx = createOrderFixture(ledger);
    const rzpPaymentId = 'pay_full_rfnd';
    const sig = computeHmacSha256Hex(`${fx.razorpayOrderId}|${rzpPaymentId}`, TEST_SECRET);
    ledger.verifyAndFinalizePayment({
      paymentId: fx.paymentId,
      orderId: fx.orderId,
      customerUid: fx.customerUid,
      razorpayOrderId: fx.razorpayOrderId,
      razorpayPaymentId: rzpPaymentId,
      razorpaySignature: sig,
      keySecret: TEST_SECRET,
    });

    ledger.processWebhookEvent({
      eventId: 'evt_r_created',
      eventType: 'refund.created',
      payload: {
        event: 'refund.created',
        payload: { refund: { entity: { id: 'rfnd_full_1', payment_id: rzpPaymentId, amount: fx.created.amountPaise } } },
      },
    });
    assert.equal(
      ledger.getPaymentForViewer({ paymentId: fx.paymentId, viewerUid: fx.customerUid, isAdmin: false }).payment.status,
      'refund_pending'
    );

    ledger.processWebhookEvent({
      eventId: 'evt_r_processed',
      eventType: 'refund.processed',
      payload: {
        event: 'refund.processed',
        payload: { refund: { entity: { id: 'rfnd_full_1', payment_id: rzpPaymentId, amount: fx.created.amountPaise } } },
      },
    });
    assert.equal(
      ledger.getPaymentForViewer({ paymentId: fx.paymentId, viewerUid: fx.customerUid, isAdmin: false }).payment.status,
      'refunded'
    );
  });

  it('Security: order.paid webhook confirms matching order, blocks amount tampering, and deduplicates deterministically', () => {
    const ledger = new PaymentLedgerStore();
    const fx = createOrderFixture(ledger);
    const tamperedPayload = {
      event: 'order.paid',
      payload: {
        order: { entity: { id: fx.razorpayOrderId, amount_paid: 100, currency: 'INR' } },
        payment: { entity: { id: 'pay_tampered', order_id: fx.razorpayOrderId, amount: 100, currency: 'INR' } },
      },
    };
    const tamperedRaw = Buffer.from(JSON.stringify(tamperedPayload), 'utf8');
    const tamperedEventId = deriveWebhookEventId(tamperedRaw);
    const tamperedRes = ledger.processWebhookEvent({
      eventId: tamperedEventId,
      eventType: 'order.paid',
      payload: tamperedPayload,
    });
    assert.equal(tamperedRes.ok, false);
    assert.equal(
      ledger.getPaymentForViewer({ paymentId: fx.paymentId, viewerUid: fx.customerUid, isAdmin: false }).payment.orderStatus,
      'awaiting_payment'
    );

    const validPayload = {
      event: 'order.paid',
      payload: {
        order: { entity: { id: fx.razorpayOrderId, amount_paid: fx.created.amountPaise, currency: 'INR' } },
        payment: { entity: { id: 'pay_order_paid_1', order_id: fx.razorpayOrderId, amount: fx.created.amountPaise, currency: 'INR', method: 'upi' } },
      },
    };
    const validRaw = Buffer.from(JSON.stringify(validPayload), 'utf8');
    const id1 = deriveWebhookEventId(validRaw);
    const id2 = deriveWebhookEventId(validRaw);
    assert.equal(id1, id2);
    assert.notEqual(id1, tamperedEventId);

    const first = ledger.processWebhookEvent({
      eventId: id1,
      eventType: 'order.paid',
      payload: validPayload,
    });
    const dup = ledger.processWebhookEvent({
      eventId: id2,
      eventType: 'order.paid',
      payload: validPayload,
    });
    assert.equal(first.ok, true);
    assert.equal(first.duplicate, false);
    assert.equal(dup.ok, true);
    assert.equal(dup.duplicate, true);
    assert.equal(
      ledger.getPaymentForViewer({ paymentId: fx.paymentId, viewerUid: fx.customerUid, isAdmin: false }).payment.orderStatus,
      'confirmed'
    );
  });

  it('Security: Missing verification fields return HTTP 400 MISSING_FIELDS', () => {
    const ledger = new PaymentLedgerStore();
    assert.throws(
      () =>
        ledger.verifyAndFinalizePayment({
          paymentId: '',
          orderId: '',
          customerUid: 'cust_1',
          razorpayOrderId: '',
          razorpayPaymentId: '',
          razorpaySignature: '',
          keySecret: TEST_SECRET,
        }),
      (err: unknown) => err instanceof PaymentGatewayError && err.httpStatus === 400 && err.code === 'MISSING_FIELDS'
    );
  });

  it('Security: Razorpay upstream 401 auth failure and 500 error map to accurate HTTP codes', async () => {
    const cfg = resolveRazorpayConfig({
      RAZORPAY_KEY_ID: 'rzp_test_mockid',
      RAZORPAY_KEY_SECRET: TEST_SECRET,
      RAZORPAY_MODE: 'test',
    });
    const client401 = createRazorpayGatewayClient({
      config: cfg,
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', description: 'Authentication failed' } }), { status: 401 }),
    });
    await assert.rejects(
      () => client401.createOrder({ amountPaise: 100, currency: 'INR', receipt: 'R1', notes: {} }),
      (err: unknown) => err instanceof PaymentGatewayError && err.httpStatus === 401
    );

    const client500 = createRazorpayGatewayClient({
      config: cfg,
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { description: 'Gateway error' } }), { status: 503 }),
    });
    await assert.rejects(
      () => client500.createOrder({ amountPaise: 100, currency: 'INR', receipt: 'R2', notes: {} }),
      (err: unknown) => err instanceof PaymentGatewayError && err.httpStatus === 500
    );
  });
});
