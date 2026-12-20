import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogService } from './catalogService';
import { evaluatePaymentEligibility } from './payment/paymentEligibilityEngine';
import { supplierRegistry, SupplierAdapterRegistry } from './suppliers';
import type { SupplierAdapter } from './suppliers/types';
import type { CartItem } from '../types/order';
import { DEFAULT_ADMIN_COD_SETTINGS } from '../data/shippingAndCod';

const allProducts = catalogService.getAllProducts();

test('supplier adapter registry supports independent suppliers and adding new ones', () => {
  const registered = supplierRegistry.listAll();
  const keys = registered.map((a) => a.adapterKey);
  assert.ok(keys.includes('cjdropshipping'));
  assert.ok(keys.includes('indian_domestic'));
  assert.ok(keys.includes('authorized_brand'));
  // No supplier adapter claims to be live/connected in Phase 1
  assert.equal(supplierRegistry.listConnected().length, 0);

  // Adding a brand-new adapter does not affect existing adapters
  const customRegistry = new SupplierAdapterRegistry();
  const stub = registered[0];
  customRegistry.register(stub);
  assert.equal(customRegistry.listAll().length, 1);
  const mockSecond: SupplierAdapter = {
    ...stub,
    displayName: 'Future Regional Partner',
    adapterKey: 'indian_domestic',
  };
  customRegistry.register(mockSecond);
  assert.equal(customRegistry.listAll().length, 2);
});

test('7-factor COD engine blocks demo/unverified suppliers and allows COD only when ALL 7 criteria pass for a verified supplier', () => {
  const demoProduct = allProducts.find((p) => p.id === 'prd-aura-anc-headphones')!;
  const demoCart: CartItem[] = [
    {
      key: 'k-demo',
      productId: demoProduct.id,
      color: 'Matte Obsidian',
      size: 'One Size',
      quantity: 1,
      addedAt: '',
    },
  ];
  // Demo reference supplier MUST always fail Check 4 (supplier_cod)
  const demoFail = evaluatePaymentEligibility({
    cartItems: demoCart,
    products: allProducts,
    pincode: '400001',
    shippingMethodId: 'ship-standard-ground',
    subtotal: 7499,
  });
  assert.equal(demoFail.codAllowed, false);
  assert.equal(demoFail.checks.find((c) => c.id === 'supplier_cod')?.passed, false);

  // Verified live domestic supplier fixture
  const verifiedSupplierId = 'sup-verified-mumbai';
  const verifiedProduct = {
    ...demoProduct,
    id: 'prd-verified-headphones',
    supplierId: verifiedSupplierId,
    isDemoData: false,
    codEligibleByProduct: true,
    fulfilmentSummary: {
      ...demoProduct.fulfilmentSummary,
      supportsCod: true,
    },
  };
  const verifiedSuppliers = {
    [verifiedSupplierId]: {
      id: verifiedSupplierId,
      code: 'VMUM',
      name: 'Verified Domestic Partner',
      adapterKey: 'indian_domestic' as const,
      supportsCod: true,
      codNote: 'Verified COD partner.',
      supportedShippingMethodIds: ['ship-standard-ground', 'ship-express-air'],
      baseDeliveryDaysMin: 2,
      baseDeliveryDaysMax: 5,
      shippingFeeInr: 79,
      freeShippingThresholdInr: 0,
      warehouse: {
        warehouseCode: 'IN-MUM-1',
        countryCode: 'IN',
        city: 'Mumbai',
        dispatchHoursMin: 12,
        dispatchHoursMax: 24,
      },
      returnWindowDays: 7,
      active: true,
      isDemoSupplier: false,
      verificationStatus: 'verified' as const,
    },
  };
  const cart: CartItem[] = [
    {
      key: 'k1',
      productId: verifiedProduct.id,
      color: 'Matte Obsidian',
      size: 'One Size',
      quantity: 1,
      addedAt: '',
    },
  ];

  // Happy path: Mumbai 400001 (COD max ₹10,000) + Standard Ground (COD ok) + verified eligible supplier & product
  const pass = evaluatePaymentEligibility({
    cartItems: cart,
    products: [verifiedProduct],
    suppliers: verifiedSuppliers,
    pincode: '400001',
    shippingMethodId: 'ship-standard-ground',
    subtotal: 7499,
  });
  assert.equal(pass.codAllowed, true);
  assert.equal(pass.checks.every((c) => c.passed), true);

  // Failure 0: Unverified domestic supplier MUST fail COD even if supportsCod=true
  const unverifiedSupplierRes = evaluatePaymentEligibility({
    cartItems: cart,
    products: [verifiedProduct],
    suppliers: {
      [verifiedSupplierId]: {
        ...verifiedSuppliers[verifiedSupplierId],
        verificationStatus: 'unverified',
      },
    },
    pincode: '400001',
    shippingMethodId: 'ship-standard-ground',
    subtotal: 7499,
  });
  assert.equal(unverifiedSupplierRes.codAllowed, false);
  assert.equal(unverifiedSupplierRes.checks.find((c) => c.id === 'supplier_cod')?.passed, false);

  // Failure 1: Shipping method does not support COD (Express Air)
  const failShipping = evaluatePaymentEligibility({
    cartItems: cart,
    products: [verifiedProduct],
    suppliers: verifiedSuppliers,
    pincode: '400001',
    shippingMethodId: 'ship-express-air',
    subtotal: 7499,
  });
  assert.equal(failShipping.codAllowed, false);
  assert.equal(
    failShipping.checks.find((c) => c.id === 'shipping_method_cod')?.passed,
    false
  );

  // Failure 2: PIN code is serviceable but COD disabled (700001 Kolkata)
  const failPinCod = evaluatePaymentEligibility({
    cartItems: cart,
    products: [verifiedProduct],
    suppliers: verifiedSuppliers,
    pincode: '700001',
    shippingMethodId: 'ship-standard-ground',
    subtotal: 7499,
  });
  assert.equal(failPinCod.codAllowed, false);
  assert.equal(failPinCod.checks.find((c) => c.id === 'pincode_cod')?.passed, false);

  // Failure 3: Unknown/unverified PIN code never defaults to COD
  const failUnknownPin = evaluatePaymentEligibility({
    cartItems: cart,
    products: [verifiedProduct],
    suppliers: verifiedSuppliers,
    pincode: '999999',
    shippingMethodId: 'ship-standard-ground',
    subtotal: 7499,
  });
  assert.equal(failUnknownPin.codAllowed, false);
  assert.equal(
    failUnknownPin.checks.find((c) => c.id === 'pincode_serviceable')?.passed,
    false
  );

  // Failure 4: PIN code COD cap exceeded (Jaipur 302001 max ₹5,000, item ₹7,499)
  const failPinCap = evaluatePaymentEligibility({
    cartItems: cart,
    products: [verifiedProduct],
    suppliers: verifiedSuppliers,
    pincode: '302001',
    shippingMethodId: 'ship-standard-ground',
    subtotal: 7499,
  });
  assert.equal(failPinCap.codAllowed, false);
  assert.equal(failPinCap.checks.find((c) => c.id === 'order_value_limits')?.passed, false);

  // Failure 5: Admin disables COD globally
  const failAdmin = evaluatePaymentEligibility({
    cartItems: cart,
    products: [verifiedProduct],
    suppliers: verifiedSuppliers,
    pincode: '400001',
    shippingMethodId: 'ship-standard-ground',
    subtotal: 7499,
    adminSettings: { ...DEFAULT_ADMIN_COD_SETTINGS, codEnabled: false },
  });
  assert.equal(failAdmin.codAllowed, false);
  assert.equal(failAdmin.checks.find((c) => c.id === 'admin_policy')?.passed, false);
});

test('cross-border supplier item blocks COD even on eligible PIN code', () => {
  const globalItem = allProducts.find((p) => p.id === 'prd-pulse-smartwatch')!;
  const cart: CartItem[] = [
    {
      key: 'k2',
      productId: globalItem.id,
      color: 'Graphite Black',
      size: '41mm',
      quantity: 1,
      addedAt: '',
    },
  ];
  const res = evaluatePaymentEligibility({
    cartItems: cart,
    products: allProducts,
    pincode: '400001',
    shippingMethodId: 'ship-standard-ground',
    subtotal: 4999,
  });
  assert.equal(res.codAllowed, false);
  assert.equal(res.checks.find((c) => c.id === 'supplier_cod')?.passed, false);
  assert.equal(res.checks.find((c) => c.id === 'product_cod')?.passed, false);
  assert.equal(res.upiAllowed, true);
});

test('optional integrations stay disabled without credentials and never return fake supplier data', async () => {
  const { evaluateIntegrationStatus, getFrontendIntegrationStatuses } = await import(
    './suppliers/integrationStatus'
  );

  // Default frontend statuses: all 3 suppliers + payment gateway disabled and using demo fallback
  const defaults = getFrontendIntegrationStatuses();
  assert.equal(defaults.length, 4);
  for (const status of defaults) {
    assert.equal(status.optional, true);
    assert.equal(status.enabled, false);
    assert.equal(status.configured, false);
    assert.equal(status.state, 'disabled_not_configured');
    assert.equal(status.usingDemoFallback, true);
  }

  // Partial CJdropshipping credentials still stay disabled_not_configured
  const partialCj = evaluateIntegrationStatus({
    key: 'cjdropshipping',
    secretPresence: { CJ_API_EMAIL: true },
    explicitlyEnabled: true,
  });
  assert.equal(partialCj.state, 'disabled_not_configured');
  assert.equal(partialCj.enabled, false);

  // Full credentials but NOT explicitly enabled => configured_inactive (still disabled)
  const configuredOff = evaluateIntegrationStatus({
    key: 'payment_gateway',
    secretPresence: { PAYMENT_GATEWAY_KEY_ID: true, PAYMENT_GATEWAY_KEY_SECRET: true },
    explicitlyEnabled: false,
  });
  assert.equal(configuredOff.state, 'configured_inactive');
  assert.equal(configuredOff.enabled, false);
  assert.equal(configuredOff.configured, true);

  // Full credentials + explicitly enabled => connected
  const enabledOn = evaluateIntegrationStatus({
    key: 'indian_domestic',
    secretPresence: { INDIAN_SUPPLIER_API_KEY: true, INDIAN_SUPPLIER_WEBHOOK_SECRET: true },
    explicitlyEnabled: true,
  });
  assert.equal(enabledOn.state, 'connected');
  assert.equal(enabledOn.enabled, true);
  assert.equal(enabledOn.usingDemoFallback, false);

  // Unconfigured adapters reject explicitly instead of returning fake supplier payloads
  const cj = supplierRegistry.getRequired('cjdropshipping');
  await assert.rejects(() => cj.syncProducts(), /optional and currently disabled/i);
  const domestic = supplierRegistry.getRequired('indian_domestic');
  await assert.rejects(() => domestic.syncInventory(['SKU-1']), /optional and currently disabled/i);
  const brand = supplierRegistry.getRequired('authorized_brand');
  await assert.rejects(() => brand.fetchSupplierPricing(['SKU-2']), /optional and currently disabled/i);
});

test('storage asset validation rejects oversized or non-image files and sanitizes paths', async () => {
  const { buildStorageAssetPath, validateImageFileForUpload } = await import('./storageService');

  assert.equal(validateImageFileForUpload({ type: 'image/webp', size: 120_000 }).ok, true);
  assert.equal(validateImageFileForUpload({ type: 'image/png', size: 6 * 1024 * 1024 }).ok, false);
  assert.equal(validateImageFileForUpload({ type: 'application/javascript', size: 2048 }).ok, false);

  const safePath = buildStorageAssetPath('banners', 'hero 2026/main', 'spring banner!.png');
  assert.equal(safePath.startsWith('banners/'), true);
  assert.equal(safePath.includes(' '), false);
  assert.equal(safePath.includes('!'), false);
});


