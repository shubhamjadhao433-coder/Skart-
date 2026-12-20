import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KNOWN_DEMO_SUPPLIER_IDS,
  classifySupplierVerification,
  isCjSupplier,
  isDemoSupplierRecord,
  resolveHonestShippingSummary,
  resolveProductCodEligibility,
} from './supplierEligibility.ts';

test('demo reference suppliers are strictly separated and cannot offer live COD', () => {
  for (const demoId of KNOWN_DEMO_SUPPLIER_IDS) {
    assert.equal(isDemoSupplierRecord({ supplierId: demoId }), true);
    const cls = classifySupplierVerification({
      supplierId: demoId,
      adapterKey: 'indian_domestic',
      integrationStatus: 'connected',
      supportsCod: true,
    });
    assert.equal(cls.isDemo, true);
    assert.equal(cls.codAllowedBySupplier, false);
    assert.equal(cls.isVerified, false);
  }
});

test('CJdropshipping suppliers always disable COD regardless of supportsCod flag', () => {
  assert.equal(isCjSupplier('cjdropshipping', 'cjdropshipping'), true);
  assert.equal(isCjSupplier('cj_123', 'custom_supplier'), true);
  assert.equal(isCjSupplier('sup-global-prepaid', null), true);

  const cjCls = classifySupplierVerification({
    supplierId: 'cjdropshipping',
    adapterKey: 'cjdropshipping',
    integrationStatus: 'connected',
    supportsCod: true,
  });
  assert.equal(cjCls.tier, 'cjdropshipping');
  assert.equal(cjCls.isCj, true);
  assert.equal(cjCls.codAllowedBySupplier, false);

  const prodCod = resolveProductCodEligibility({
    supplierId: 'cjdropshipping',
    supplierSupportsCod: true,
    codEligibleByProduct: true,
    supplierVerificationStatus: 'verified',
  });
  assert.equal(prodCod.supportsCod, false);
});

test('unverified domestic suppliers never display COD eligibility', () => {
  const cls = classifySupplierVerification({
    supplierId: 'sup-new-local',
    adapterKey: 'indian_domestic',
    integrationStatus: 'disabled_not_configured',
    supportsCod: true,
  });
  assert.equal(cls.tier, 'unverified_domestic');
  assert.equal(cls.isVerified, false);
  assert.equal(cls.codAllowedBySupplier, false);

  const prodCod = resolveProductCodEligibility({
    supplierId: 'sup-new-local',
    supplierSupportsCod: true,
    codEligibleByProduct: true,
  });
  assert.equal(prodCod.supportsCod, false);
});

test('verified real domestic supplier enables COD only when both supplier and product allow it', () => {
  const bothOn = resolveProductCodEligibility({
    supplierId: 'sup-real-india',
    adapterKey: 'indian_domestic',
    supplierVerificationStatus: 'verified',
    supplierSupportsCod: true,
    codEligibleByProduct: true,
  });
  assert.equal(bothOn.supportsCod, true);
  assert.equal(bothOn.tier, 'verified_real');

  const productOff = resolveProductCodEligibility({
    supplierId: 'sup-real-india',
    adapterKey: 'indian_domestic',
    supplierVerificationStatus: 'verified',
    supplierSupportsCod: true,
    codEligibleByProduct: false,
  });
  assert.equal(productOff.supportsCod, false);
});

test('honest shipping summary refuses free-shipping claims when actual shipping is unknown', () => {
  const unknown = resolveHonestShippingSummary({
    shippingChargeInr: 0,
    freeDeliveryEligible: true,
    shippingVerified: false,
  });
  assert.equal(unknown.shippingChargeKnown, false);
  assert.equal(unknown.freeDeliveryEligible, false);

  const verifiedPaid = resolveHonestShippingSummary({
    shippingChargeInr: 99,
    freeDeliveryEligible: true,
    shippingVerified: true,
  });
  assert.equal(verifiedPaid.shippingChargeKnown, true);
  assert.equal(verifiedPaid.freeDeliveryEligible, false);
  assert.equal(verifiedPaid.shippingChargeInr, 99);

  const verifiedFree = resolveHonestShippingSummary({
    shippingChargeInr: 0,
    freeDeliveryEligible: true,
    shippingVerified: true,
  });
  assert.equal(verifiedFree.shippingChargeKnown, true);
  assert.equal(verifiedFree.freeDeliveryEligible, true);
  assert.equal(verifiedFree.shippingChargeInr, 0);
});
