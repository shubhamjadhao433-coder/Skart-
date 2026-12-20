import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ADMIN_COD_SETTINGS,
  PINCODE_RULES,
  SHIPPING_METHODS,
} from '../data/shippingAndCod.ts';
import type { CartItem } from '../types/order.ts';
import type { Product } from '../types/product.ts';
import type { SupplierPartner } from '../types/supplier.ts';
import {
  partitionCartItems,
  removeUnavailableItemsFromCart,
} from '../utils/cartValidation.ts';
import { isProductVisibleOnStorefront } from './suppliers/cjProductImport.ts';
import {
  DEFAULT_SHIPPING_CONFIG_SETTINGS,
  evaluateCartShipping,
  resolvePincodeServiceability,
  validateIndiaPinCode,
  type CjServerFreightQuote,
} from './shipping/shippingEngine.ts';
import { evaluatePaymentEligibility } from './payment/paymentEligibilityEngine.ts';
import {
  buildPaymentOrderIdempotencyKey,
  computeHmacSha256Hex,
  computeServerOrderPricing,
  PaymentGatewayError,
  PaymentLedgerStore,
  validateDeliveryAddress,
  verifyRazorpayPaymentSignature,
  type CatalogProductForPricing,
} from './payment/razorpayCore.ts';

function makeDomesticProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod_dom_1',
    slug: 'domestic-ceramic-mug',
    name: 'Domestic Ceramic Mug',
    brand: 'SKART Home',
    category: 'home-kitchen',
    shortDescription: 'Handcrafted ceramic mug',
    description: 'Handcrafted ceramic mug',
    highlights: ['Microwave safe'],
    price: 599,
    originalPrice: 799,
    rating: 4.5,
    reviewCount: 12,
    inStock: true,
    stockCount: 25,
    colors: [{ name: 'White', hex: '#FFFFFF' }],
    sizes: ['350ml'],
    media: [],
    collections: ['trending'],
    codEligibleByProduct: true,
    supplierId: 'sup_verified_in_1',
    isDemoData: false,
    dataSource: 'firestore',
    fulfilmentSummary: {
      partnerLabel: 'Mumbai Verified Domestic Hub',
      fulfilmentTypeLabel: 'Domestic Fulfilment',
      supportedShippingMethodIds: ['ship-standard-ground', 'ship-express-air'],
      estimatedDaysMin: 3,
      estimatedDaysMax: 5,
      supportsCod: true,
      codExplanation: 'COD verified',
      returnWindowDays: 7,
      freeDeliveryEligible: false,
      shippingChargeInr: 79,
      shippingChargeKnown: true,
    },
    ...overrides,
  };
}

function makeCjProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'cj_2026_watch',
    slug: 'cj-smart-watch-pro',
    name: 'CJ Tracked Fitness Watch',
    brand: 'SKART Tech',
    category: 'electronics',
    shortDescription: 'Cross-border smartwatch',
    description: 'Cross-border smartwatch',
    highlights: ['AMOLED'],
    price: 2499,
    originalPrice: 3499,
    rating: 4.6,
    reviewCount: 8,
    inStock: true,
    stockCount: 15,
    colors: [{ name: 'Black', hex: '#111827' }],
    sizes: ['One Size'],
    media: [],
    collections: ['trending'],
    codEligibleByProduct: false,
    supplierId: 'cjdropshipping',
    isDemoData: false,
    dataSource: 'firestore',
    fulfilmentSummary: {
      partnerLabel: 'CJdropshipping International Fulfilment',
      fulfilmentTypeLabel: 'Cross-Border Supplier',
      supportedShippingMethodIds: ['ship-standard-ground'],
      estimatedDaysMin: 8,
      estimatedDaysMax: 15,
      supportsCod: false,
      codExplanation: 'Prepaid only',
      returnWindowDays: 7,
      freeDeliveryEligible: false,
      shippingChargeInr: 185,
      shippingChargeKnown: true,
    },
    ...overrides,
  };
}

const VERIFIED_DOMESTIC_SUPPLIER: SupplierPartner = {
  id: 'sup_verified_in_1',
  code: 'DOM-MUM',
  name: 'Mumbai Verified Domestic Hub',
  adapterKey: 'indian_domestic',
  isDemoSupplier: false,
  verificationStatus: 'verified',
  active: true,
  supportsCod: true,
  codNote: 'Verified domestic COD',
  supportedShippingMethodIds: ['ship-standard-ground', 'ship-express-air'],
  baseDeliveryDaysMin: 3,
  baseDeliveryDaysMax: 5,
  shippingFeeInr: 79,
  freeShippingThresholdInr: 999,
  warehouse: {
    warehouseCode: 'MUM-1',
    countryCode: 'IN',
    city: 'Mumbai',
    dispatchHoursMin: 12,
    dispatchHoursMax: 24,
  },
  returnWindowDays: 7,
};

const TEST_CJ_SUPPLIER: SupplierPartner = {
  id: 'cjdropshipping',
  code: 'CJ-GLOBAL',
  name: 'CJdropshipping Official',
  adapterKey: 'cjdropshipping',
  isDemoSupplier: false,
  verificationStatus: 'verified',
  active: true,
  supportsCod: false,
  codNote: 'Prepaid only',
  supportedShippingMethodIds: ['ship-standard-ground'],
  baseDeliveryDaysMin: 8,
  baseDeliveryDaysMax: 15,
  shippingFeeInr: 149,
  freeShippingThresholdInr: 0,
  warehouse: {
    warehouseCode: 'CN-YIWU',
    countryCode: 'CN',
    city: 'Yiwu',
    dispatchHoursMin: 24,
    dispatchHoursMax: 72,
  },
  returnWindowDays: 7,
};

const SUPPLIER_DIRECTORY: Record<string, SupplierPartner> = {
  sup_verified_in_1: VERIFIED_DOMESTIC_SUPPLIER,
  cjdropshipping: TEST_CJ_SUPPLIER,
};

function makeCatalogMap(): Map<string, CatalogProductForPricing> {
  const map = new Map<string, CatalogProductForPricing>();
  map.set('prod_dom_1', {
    productId: 'prod_dom_1',
    name: 'Domestic Ceramic Mug',
    sellingPrice: 599,
    compareAtPrice: 799,
    isActive: true,
    publicationStatus: 'PUBLISHED',
    inStock: true,
    stockQuantity: 25,
    categoryId: 'home-kitchen',
    supplierId: 'sup_verified_in_1',
    supportedShippingMethodIds: ['ship-standard-ground', 'ship-express-air'],
    colors: [{ name: 'White' }],
    sizes: ['350ml'],
    shippingChargeInr: 79,
    shippingVerified: true,
    codEligibleByProduct: true,
    supplierSupportsCod: true,
    estimatedDaysMin: 3,
    estimatedDaysMax: 5,
  });
  map.set('cj_2026_watch', {
    productId: 'cj_2026_watch',
    name: 'CJ Tracked Fitness Watch',
    sellingPrice: 2499,
    compareAtPrice: 3499,
    isActive: true,
    publicationStatus: 'PUBLISHED',
    inStock: true,
    stockQuantity: 15,
    categoryId: 'electronics',
    supplierId: 'cjdropshipping',
    adapterKey: 'cjdropshipping',
    supportedShippingMethodIds: ['ship-standard-ground'],
    colors: [{ name: 'Black' }],
    sizes: ['One Size'],
    shippingChargeInr: 185,
    shippingVerified: true,
    codEligibleByProduct: false,
    supplierSupportsCod: false,
    estimatedDaysMin: 8,
    estimatedDaysMax: 15,
  });
  return map;
}

describe('Checkout, Cart Integrity, India PIN & Multi-Supplier Shipping Audit (14 Scenarios)', () => {
  it('1. Canonical Firestore product checkout calculates server pricing using doc ID', () => {
    assert.equal(
      isProductVisibleOnStorefront({
        name: 'Ceramic Pour-Over Kettle',
        categoryId: 'home-kitchen',
        isActive: true,
        publicationStatus: 'PUBLISHED',
        sellingPrice: 599,
        isDemoData: false,
      }),
      true
    );
    assert.equal(
      isProductVisibleOnStorefront({
        name: 'Ceramic Pour-Over Kettle',
        categoryId: 'home-kitchen',
        isActive: true,
        publicationStatus: 'PUBLISHED',
        sellingPrice: 599,
        isDemoData: true,
      }),
      false
    );
    assert.equal(
      isProductVisibleOnStorefront({
        name: 'Ceramic Pour-Over Kettle',
        categoryId: 'home-kitchen',
        isActive: true,
        publicationStatus: 'DRAFT',
        sellingPrice: 599,
        isDemoData: false,
      }),
      false
    );

    const pricing = computeServerOrderPricing({
      items: [{ productId: 'prod_dom_1', color: 'White', size: '350ml', quantity: 2 }],
      catalogProducts: makeCatalogMap(),
      shippingMethod: SHIPPING_METHODS[0],
      pincode: '400001',
      pincodeRules: PINCODE_RULES,
      suppliers: SUPPLIER_DIRECTORY,
    });

    assert.equal(pricing.subtotalInr, 1198);
    assert.equal(pricing.shippingChargeInr, 79);
    assert.equal(pricing.totalAmountInr, 1277);
    assert.equal(pricing.totalAmountPaise, 127700);
    assert.equal(pricing.hasCjItems, false);
  });

  it('2. Legacy stale product ID ("prd-stride-knit-runner") is rejected on server and isolated in cart without dropping valid items', () => {
    const validDom = makeDomesticProduct();
    const staleCart: CartItem[] = [
      {
        key: 'prd-stride-knit-runner__Black__9',
        productId: 'prd-stride-knit-runner',
        color: 'Black',
        size: '9',
        quantity: 1,
        addedAt: '2026-01-01T00:00:00Z',
      },
      {
        key: 'prod_dom_1__White__350ml',
        productId: 'prod_dom_1',
        color: 'White',
        size: '350ml',
        quantity: 2,
        addedAt: '2026-01-01T00:00:00Z',
      },
    ];

    const partitioned = partitionCartItems(staleCart, [validDom]);
    assert.equal(partitioned.validCartItems.length, 1);
    assert.equal(partitioned.validCartItems[0].productId, 'prod_dom_1');
    assert.equal(partitioned.unavailableItems.length, 1);
    assert.equal(partitioned.unavailableItems[0].reason, 'deleted_or_missing');
    assert.equal(partitioned.unavailableItems[0].canonicalProductId, 'prd-stride-knit-runner');

    const cleaned = removeUnavailableItemsFromCart(
      staleCart,
      new Set(partitioned.unavailableItems.map((u) => u.cartItem.key))
    );
    assert.equal(cleaned.length, 1);
    assert.equal(cleaned[0].productId, 'prod_dom_1');

    assert.throws(
      () =>
        computeServerOrderPricing({
          items: [{ productId: 'prd-stride-knit-runner', color: 'Black', size: '9', quantity: 1 }],
          catalogProducts: makeCatalogMap(),
          shippingMethod: SHIPPING_METHODS[0],
        }),
      (err: unknown) =>
        err instanceof PaymentGatewayError &&
        err.code === 'PRODUCT_NOT_FOUND' &&
        err.httpStatus === 404
    );
  });

  it('3. Deleted, inactive, or DRAFT Firestore products are rejected cleanly during server checkout pricing', () => {
    const map = makeCatalogMap();
    map.set('prod_draft', {
      productId: 'prod_draft',
      name: 'Unpublished Draft Item',
      sellingPrice: 999,
      isActive: true,
      publicationStatus: 'DRAFT',
      inStock: true,
      stockQuantity: 10,
    });

    assert.throws(
      () =>
        computeServerOrderPricing({
          items: [{ productId: 'prod_draft', color: 'Standard', size: 'One Size', quantity: 1 }],
          catalogProducts: map,
          shippingMethod: SHIPPING_METHODS[0],
        }),
      (err: unknown) =>
        err instanceof PaymentGatewayError &&
        err.code === 'PRODUCT_INACTIVE' &&
        err.httpStatus === 409
    );
  });

  it('4. Valid non-metro Indian PIN codes (Nagpur 440001, Kochi 682001, Lucknow 226001) pass India-wide delivery without falsely enabling COD', () => {
    for (const pin of ['440001', '682001', '226001']) {
      const check = resolvePincodeServiceability(pin, PINCODE_RULES, DEFAULT_SHIPPING_CONFIG_SETTINGS);
      assert.equal(check.valid, true, `${pin} should be valid`);
      assert.equal(check.serviceable, true, `${pin} should be serviceable pan-India`);
      assert.equal(check.codAllowedAtPincode, false, `${pin} must remain prepaid-only unless COD-verified`);
    }

    const dom = makeDomesticProduct();
    const kochiShip = evaluateCartShipping({
      cartItems: [{ key: 'k1', productId: 'prod_dom_1', color: 'White', size: '350ml', quantity: 1, addedAt: '' }],
      products: [dom],
      pincode: '682001',
      selectedShippingMethod: SHIPPING_METHODS[0],
      shippingConfig: DEFAULT_SHIPPING_CONFIG_SETTINGS,
      pincodeRules: PINCODE_RULES,
      suppliers: SUPPLIER_DIRECTORY,
    });
    assert.equal(kochiShip.allShipmentsAvailable, true);
    assert.equal(kochiShip.codAllowedForCart, false);
    assert.ok(kochiShip.shipments[0].shippingChargeInr >= 79);
  });

  it('5. Invalid PIN code formats ("000000", "999999", "12345", "abc123") are rejected cleanly', () => {
    for (const bad of ['000000', '999999', '12345', 'abc123', '']) {
      assert.equal(validateIndiaPinCode(bad).valid, false, `Expected invalid PIN: ${bad}`);
    }

    assert.throws(
      () =>
        validateDeliveryAddress({
          fullName: 'Aarav',
          phone: '9876543210',
          email: 'aarav@example.com',
          street: '10 MG Road',
          city: 'Nagpur',
          state: 'Maharashtra',
          pincode: '999999',
        }),
      (err: unknown) => err instanceof PaymentGatewayError && err.code === 'INVALID_PINCODE'
    );
  });

  it('6. Blocked states, blocked PINs, or excluded India zones fail gracefully as PINCODE_UNSERVICEABLE', () => {
    const restrictedConfig = {
      ...DEFAULT_SHIPPING_CONFIG_SETTINGS,
      blockedPincodes: ['440001'],
      blockedStates: ['Kerala'],
    };

    const blockedPin = resolvePincodeServiceability('440001', PINCODE_RULES, restrictedConfig);
    assert.equal(blockedPin.valid, true);
    assert.equal(blockedPin.serviceable, false);

    const blockedState = resolvePincodeServiceability('682001', PINCODE_RULES, restrictedConfig);
    assert.equal(blockedState.serviceable, false);

    assert.throws(
      () =>
        computeServerOrderPricing({
          items: [{ productId: 'prod_dom_1', color: 'White', size: '350ml', quantity: 1 }],
          catalogProducts: makeCatalogMap(),
          shippingMethod: SHIPPING_METHODS[0],
          pincode: '440001',
          shippingConfig: restrictedConfig,
          pincodeRules: PINCODE_RULES,
          suppliers: SUPPLIER_DIRECTORY,
        }),
      (err: unknown) => err instanceof PaymentGatewayError && err.code === 'PINCODE_UNSERVICEABLE'
    );
  });

  it('7. CJdropshipping checkout enforces Prepaid-Only and fails closed if verified quote is required without one', () => {
    const cjUnverified = makeCjProduct({
      fulfilmentSummary: {
        ...makeCjProduct().fulfilmentSummary,
        shippingChargeKnown: false,
        shippingChargeInr: 0,
      },
    });
    const strictCjConfig = {
      ...DEFAULT_SHIPPING_CONFIG_SETTINGS,
      cjRequireVerifiedQuote: true,
      cjFlatShippingRateInr: null,
    };

    const evalBlocked = evaluateCartShipping({
      cartItems: [{ key: 'cj1', productId: 'cj_2026_watch', color: 'Black', size: 'One Size', quantity: 1, addedAt: '' }],
      products: [cjUnverified],
      pincode: '400001',
      selectedShippingMethod: SHIPPING_METHODS[0],
      shippingConfig: strictCjConfig,
      pincodeRules: PINCODE_RULES,
      suppliers: SUPPLIER_DIRECTORY,
    });
    assert.equal(evalBlocked.allShipmentsAvailable, false);
    assert.equal(evalBlocked.shipments[0].status, 'SHIPPING_UNAVAILABLE');
    assert.equal(evalBlocked.codAllowedForCart, false);

    const quotes: Record<string, CjServerFreightQuote> = {
      cj_2026_watch: {
        productId: 'cj_2026_watch',
        available: true,
        verified: true,
        shippingChargeInr: 220,
        logisticsName: 'CJPacket YT Ordinary',
        estimatedDelivery: '9-14 business days',
        estimatedDaysMin: 9,
        estimatedDaysMax: 14,
      },
    };
    const evalQuoted = evaluateCartShipping({
      cartItems: [{ key: 'cj1', productId: 'cj_2026_watch', color: 'Black', size: 'One Size', quantity: 1, addedAt: '' }],
      products: [cjUnverified],
      pincode: '400001',
      selectedShippingMethod: SHIPPING_METHODS[0],
      shippingConfig: strictCjConfig,
      pincodeRules: PINCODE_RULES,
      suppliers: SUPPLIER_DIRECTORY,
      cjFreightQuotes: quotes,
    });
    assert.equal(evalQuoted.allShipmentsAvailable, true);
    assert.equal(evalQuoted.shipments[0].shippingChargeInr, 220);
    assert.equal(evalQuoted.shipments[0].shippingVerified, true);
    assert.equal(evalQuoted.shipments[0].prepaidOnly, true);
    assert.equal(evalQuoted.codAllowedForCart, false);
  });

  it('8. Domestic verified supplier passes all 7 COD checks at COD-verified PIN (400001) and fails at Prepaid-only PIN (700001)', () => {
    const dom = makeDomesticProduct();
    const cart: CartItem[] = [{ key: 'k1', productId: 'prod_dom_1', color: 'White', size: '350ml', quantity: 1, addedAt: '' }];

    const eligibleMumbai = evaluatePaymentEligibility({
      cartItems: cart,
      products: [dom],
      pincode: '400001',
      shippingMethodId: 'ship-standard-ground',
      subtotal: 599,
      adminSettings: DEFAULT_ADMIN_COD_SETTINGS,
      shippingMethods: SHIPPING_METHODS,
      pincodeRules: PINCODE_RULES,
      suppliers: SUPPLIER_DIRECTORY,
    });
    assert.equal(eligibleMumbai.codAllowed, true);

    const kolkataPrepaid = evaluatePaymentEligibility({
      cartItems: cart,
      products: [dom],
      pincode: '700001',
      shippingMethodId: 'ship-standard-ground',
      subtotal: 599,
      adminSettings: DEFAULT_ADMIN_COD_SETTINGS,
      shippingMethods: SHIPPING_METHODS,
      pincodeRules: PINCODE_RULES,
      suppliers: SUPPLIER_DIRECTORY,
    });
    assert.equal(kolkataPrepaid.codAllowed, false);
  });

  it('9. Mixed-supplier cart (CJ + Domestic) splits shipments, sums shipping totals, preserves distinct timelines, and blocks COD', () => {
    const pricing = computeServerOrderPricing({
      items: [
        { productId: 'prod_dom_1', color: 'White', size: '350ml', quantity: 1 },
        { productId: 'cj_2026_watch', color: 'Black', size: 'One Size', quantity: 1 },
      ],
      catalogProducts: makeCatalogMap(),
      shippingMethod: SHIPPING_METHODS[0],
      pincode: '400001',
      pincodeRules: PINCODE_RULES,
      suppliers: SUPPLIER_DIRECTORY,
    });

    assert.equal(pricing.isMixedSupplierCart, true);
    assert.ok(pricing.mixedCartNotice && pricing.mixedCartNotice.length > 20);
    assert.equal(pricing.shipments?.length, 2);
    assert.equal(pricing.shippingChargeInr, 79 + 185);
    assert.equal(pricing.subtotalInr, 599 + 2499);
    assert.equal(pricing.totalAmountInr, 599 + 2499 + 79 + 185);
    assert.equal(pricing.codAllowedForOrder, false);
  });

  it('10. Server rejects frontend-tampered totals with AMOUNT_MISMATCH', () => {
    assert.throws(
      () =>
        computeServerOrderPricing({
          items: [{ productId: 'prod_dom_1', color: 'White', size: '350ml', quantity: 1 }],
          catalogProducts: makeCatalogMap(),
          shippingMethod: SHIPPING_METHODS[0],
          pincode: '400001',
          pincodeRules: PINCODE_RULES,
          suppliers: SUPPLIER_DIRECTORY,
          clientExpectedTotalInr: 1,
        }),
      (err: unknown) =>
        err instanceof PaymentGatewayError &&
        err.code === 'AMOUNT_MISMATCH' &&
        err.httpStatus === 409
    );
  });

  it('11. Razorpay order creation records server payment ledger with deterministic idempotency key', () => {
    const pricing = computeServerOrderPricing({
      items: [{ productId: 'cj_2026_watch', color: 'Black', size: 'One Size', quantity: 1 }],
      catalogProducts: makeCatalogMap(),
      shippingMethod: SHIPPING_METHODS[0],
      pincode: '440001',
      pincodeRules: PINCODE_RULES,
      suppliers: SUPPLIER_DIRECTORY,
    });
    const idemKey = buildPaymentOrderIdempotencyKey({
      customerUid: 'cust_123',
      pricing,
      deliveryPincode: '440001',
    });

    const ledger = new PaymentLedgerStore();
    const created = ledger.recordCreatedPaymentOrder({
      paymentId: 'PAY-1',
      orderId: 'SKT-1',
      customerUid: 'cust_123',
      deliveryAddress: {
        fullName: 'Aarav',
        phone: '9876543210',
        email: 'aarav@example.com',
        street: '10 Civil Lines',
        city: 'Nagpur',
        state: 'Maharashtra',
        pincode: '440001',
      },
      razorpayOrderId: 'order_rzp_1',
      pricing,
      mode: 'test',
      idempotencyKey: idemKey,
    });

    assert.equal(created.status, 'created');
    assert.equal(created.orderStatus, 'awaiting_payment');
    assert.equal(created.supplierFulfilmentStatus, 'blocked_unpaid');
    const replay = ledger.findExistingByIdempotencyKey(idemKey);
    assert.equal(replay?.razorpayOrderId, 'order_rzp_1');
  });

  it('12. Razorpay HMAC SHA-256 verification captures payment & keeps CJ orders at awaiting_server_review (never auto-dispatched)', () => {
    const secret = 'test_secret_not_real';
    const pricing = computeServerOrderPricing({
      items: [{ productId: 'cj_2026_watch', color: 'Black', size: 'One Size', quantity: 1 }],
      catalogProducts: makeCatalogMap(),
      shippingMethod: SHIPPING_METHODS[0],
      pincode: '400001',
      pincodeRules: PINCODE_RULES,
      suppliers: SUPPLIER_DIRECTORY,
    });
    const ledger = new PaymentLedgerStore();
    ledger.recordCreatedPaymentOrder({
      paymentId: 'PAY-VERIFY',
      orderId: 'SKT-VERIFY',
      customerUid: 'cust_1',
      deliveryAddress: {
        fullName: 'Riya',
        phone: '9876543210',
        email: 'riya@example.com',
        street: '20 Bandra West',
        city: 'Mumbai',
        state: 'Maharashtra',
        pincode: '400001',
      },
      razorpayOrderId: 'order_rzp_verify',
      pricing,
      mode: 'test',
      idempotencyKey: 'cust_1:k_verify',
    });

    const sig = computeHmacSha256Hex('order_rzp_verify|pay_rzp_ok', secret);
    assert.equal(
      verifyRazorpayPaymentSignature({
        razorpayOrderId: 'order_rzp_verify',
        razorpayPaymentId: 'pay_rzp_ok',
        signature: sig,
        keySecret: secret,
      }),
      true
    );

    const res = ledger.verifyAndFinalizePayment({
      paymentId: 'PAY-VERIFY',
      orderId: 'SKT-VERIFY',
      customerUid: 'cust_1',
      razorpayOrderId: 'order_rzp_verify',
      razorpayPaymentId: 'pay_rzp_ok',
      razorpaySignature: sig,
      keySecret: secret,
    });
    assert.equal(res.verified, true);
    assert.equal(res.payment.status, 'captured');
    assert.equal(res.payment.orderStatus, 'confirmed');
    assert.equal(res.payment.supplierFulfilmentStatus, 'awaiting_server_review');
  });

  it('13. Duplicate payment verification callbacks & webhook events are idempotently ignored without double-processing', () => {
    const secret = 'test_secret_dup';
    const pricing = computeServerOrderPricing({
      items: [{ productId: 'prod_dom_1', color: 'White', size: '350ml', quantity: 1 }],
      catalogProducts: makeCatalogMap(),
      shippingMethod: SHIPPING_METHODS[0],
      pincode: '400001',
      pincodeRules: PINCODE_RULES,
      suppliers: SUPPLIER_DIRECTORY,
    });
    const ledger = new PaymentLedgerStore();
    ledger.recordCreatedPaymentOrder({
      paymentId: 'PAY-DUP',
      orderId: 'SKT-DUP',
      customerUid: 'cust_2',
      deliveryAddress: {
        fullName: 'Vikram',
        phone: '9876543210',
        email: 'vikram@example.com',
        street: '15 Linking Road',
        city: 'Mumbai',
        state: 'Maharashtra',
        pincode: '400001',
      },
      razorpayOrderId: 'order_rzp_dup',
      pricing,
      mode: 'test',
      idempotencyKey: 'cust_2:k_dup',
    });

    const sig = computeHmacSha256Hex('order_rzp_dup|pay_rzp_dup', secret);
    const first = ledger.verifyAndFinalizePayment({
      paymentId: 'PAY-DUP',
      orderId: 'SKT-DUP',
      customerUid: 'cust_2',
      razorpayOrderId: 'order_rzp_dup',
      razorpayPaymentId: 'pay_rzp_dup',
      razorpaySignature: sig,
      keySecret: secret,
    });
    assert.equal(first.idempotentReplay, false);

    const second = ledger.verifyAndFinalizePayment({
      paymentId: 'PAY-DUP',
      orderId: 'SKT-DUP',
      customerUid: 'cust_2',
      razorpayOrderId: 'order_rzp_dup',
      razorpayPaymentId: 'pay_rzp_dup',
      razorpaySignature: sig,
      keySecret: secret,
    });
    assert.equal(second.verified, true);
    assert.equal(second.idempotentReplay, true);

    const wh1 = ledger.processWebhookEvent({
      eventId: 'evt_dup_1',
      eventType: 'payment.captured',
      payload: {
        payload: {
          payment: {
            entity: {
              id: 'pay_rzp_dup',
              order_id: 'order_rzp_dup',
              amount: pricing.totalAmountPaise,
              currency: 'INR',
              method: 'upi',
            },
          },
        },
      },
    });
    assert.equal(wh1.duplicate, false);

    const wh2 = ledger.processWebhookEvent({
      eventId: 'evt_dup_1',
      eventType: 'payment.captured',
      payload: {},
    });
    assert.equal(wh2.duplicate, true);
  });

  it('14. Tampered signature or client failure marks payment failed, blocks fulfilment, and keeps idempotency slot retryable', () => {
    const secret = 'test_secret_fail';
    const pricing = computeServerOrderPricing({
      items: [{ productId: 'prod_dom_1', color: 'White', size: '350ml', quantity: 1 }],
      catalogProducts: makeCatalogMap(),
      shippingMethod: SHIPPING_METHODS[0],
      pincode: '400001',
      pincodeRules: PINCODE_RULES,
      suppliers: SUPPLIER_DIRECTORY,
    });
    const idemKey = buildPaymentOrderIdempotencyKey({
      customerUid: 'cust_3',
      pricing,
      deliveryPincode: '400001',
    });

    const ledger = new PaymentLedgerStore();
    ledger.recordCreatedPaymentOrder({
      paymentId: 'PAY-FAIL',
      orderId: 'SKT-FAIL',
      customerUid: 'cust_3',
      deliveryAddress: {
        fullName: 'Meera',
        phone: '9876543210',
        email: 'meera@example.com',
        street: '50 Anna Salai',
        city: 'Chennai',
        state: 'Tamil Nadu',
        pincode: '600001',
      },
      razorpayOrderId: 'order_rzp_fail',
      pricing,
      mode: 'test',
      idempotencyKey: idemKey,
    });

    const badVerify = ledger.verifyAndFinalizePayment({
      paymentId: 'PAY-FAIL',
      orderId: 'SKT-FAIL',
      customerUid: 'cust_3',
      razorpayOrderId: 'order_rzp_fail',
      razorpayPaymentId: 'pay_rzp_tampered',
      razorpaySignature: '0'.repeat(64),
      keySecret: secret,
    });

    assert.equal(badVerify.verified, false);
    assert.equal(badVerify.errorCode, 'INVALID_SIGNATURE');
    assert.equal(badVerify.payment.status, 'failed');
    assert.equal(badVerify.payment.orderStatus, 'failed');
    assert.equal(badVerify.payment.supplierFulfilmentStatus, 'blocked_unpaid');
    // Allows retry after failure without stuck idempotency lock
    assert.equal(ledger.findExistingByIdempotencyKey(idemKey), null);
  });
});
