import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogService } from '../services/catalogService';
import {
  buildCartItemKey,
  calculateCartPricing,
  evaluateCodEligibility,
  filterAndSortProducts,
  getDiscountPercentage,
  validateCheckoutAddress,
  validateUpiId,
} from './commerce';
import type { CartItem } from '../types/order';
import type { ProductFilterState as PFS } from '../types/product';

const allProducts = catalogService.getAllProducts();

test('discount percentage computes accurately and guards invalid prices', () => {
  assert.equal(getDiscountPercentage(7499, 9999), 25);
  assert.equal(getDiscountPercentage(1000, 1000), 0);
  assert.equal(getDiscountPercentage(1200, 1000), 0);
});

test('cart pricing flags unknown shipping honestly instead of claiming free delivery at ₹999+', () => {
  const mist = allProducts.find((p) => p.id === 'prd-botanical-mist')!; // ₹899 demo item (shipping unverified)
  const cartUnverified: CartItem[] = [
    { key: buildCartItemKey(mist.id, 'Amber 100ml', '100ml'), productId: mist.id, color: 'Amber 100ml', size: '100ml', quantity: 2, addedAt: '' },
  ];
  const unverifiedPricing = calculateCartPricing(cartUnverified, allProducts, 'upi');
  assert.equal(unverifiedPricing.subtotal, 1798);
  assert.equal(unverifiedPricing.hasUnverifiedShipping, true);
  assert.equal(unverifiedPricing.amountToFreeDelivery, 0);

  // When shipping is explicitly verified, calculateCartPricing uses the verified charge cleanly
  const verifiedProduct = {
    ...mist,
    id: 'prd-verified-shipping',
    fulfilmentSummary: {
      ...mist.fulfilmentSummary,
      shippingChargeInr: 79,
      shippingChargeKnown: true,
      freeDeliveryEligible: false,
    },
  };
  const verifiedCart: CartItem[] = [
    { key: 'verified-1', productId: verifiedProduct.id, color: 'Amber 100ml', size: '100ml', quantity: 1, addedAt: '' },
  ];
  const verifiedRes = calculateCartPricing(verifiedCart, [verifiedProduct], 'upi');
  assert.equal(verifiedRes.subtotal, 899);
  assert.equal(verifiedRes.hasUnverifiedShipping, false);
  assert.equal(verifiedRes.deliveryCharge, 79);
  assert.equal(verifiedRes.grandTotal, 978);
});

test('COD eligibility fails closed for demo/unverified/cross-border suppliers and requires verified support', () => {
  const demoItem = allProducts.find((p) => p.id === 'prd-aura-anc-headphones')!;
  const crossBorderNoCod = allProducts.find((p) => p.id === 'prd-pulse-smartwatch')!;
  const domesticProductNoCod = allProducts.find((p) => p.id === 'prd-linen-tote-jacket')!;

  // Demo reference items MUST NOT report COD eligibility
  const demoCart: CartItem[] = [
    { key: '1', productId: demoItem.id, color: 'Matte Obsidian', size: 'One Size', quantity: 1, addedAt: '' },
  ];
  assert.equal(evaluateCodEligibility(demoCart, allProducts).eligible, false);

  // A genuinely verified domestic product with BOTH flags enabled passes
  const verifiedCodItem = {
    ...demoItem,
    id: 'prd-verified-cod',
    codEligibleByProduct: true,
    fulfilmentSummary: {
      ...demoItem.fulfilmentSummary,
      supportsCod: true,
    },
  };
  const verifiedCart: CartItem[] = [
    { key: 'v1', productId: verifiedCodItem.id, color: 'Matte Obsidian', size: 'One Size', quantity: 1, addedAt: '' },
  ];
  assert.equal(evaluateCodEligibility(verifiedCart, [verifiedCodItem]).eligible, true);

  const mixedPartnerCart: CartItem[] = [
    verifiedCart[0],
    { key: '2', productId: crossBorderNoCod.id, color: 'Graphite Black', size: '45mm', quantity: 1, addedAt: '' },
  ];
  const mixedRes = evaluateCodEligibility(mixedPartnerCart, [verifiedCodItem, crossBorderNoCod]);
  assert.equal(mixedRes.eligible, false);
  assert.equal(mixedRes.ineligibleItems.length, 1);
  assert.equal(mixedRes.ineligibleItems[0].productId, crossBorderNoCod.id);

  const productExcludedCart: CartItem[] = [
    { key: '3', productId: domesticProductNoCod.id, color: 'Obsidian', size: 'M', quantity: 1, addedAt: '' },
  ];
  const excludedRes = evaluateCodEligibility(productExcludedCart, allProducts);
  assert.equal(excludedRes.eligible, false);
  assert.equal(excludedRes.ineligibleItems[0].productId, domesticProductNoCod.id);
});

test('product filtering and sorting handle search, category, price range, and rating', () => {
  const base: PFS = {
    search: '',
    category: 'shoes',
    collection: 'all',
    minPrice: null,
    maxPrice: 4000,
    minRating: 4.5,
    codOnly: false,
    inStockOnly: true,
    sortBy: 'price-asc',
  };
  const results = filterAndSortProducts(allProducts, base);
  assert.ok(results.length >= 2);
  assert.ok(results.every((p) => p.category === 'shoes' && p.price <= 4000));
  assert.ok(results[0].price <= results[1].price);

  const searchRes = filterAndSortProducts(allProducts, { ...base, category: 'all', maxPrice: null, search: 'kettle' });
  assert.equal(searchRes.length, 1);
  assert.equal(searchRes[0].slug, 'koto-gooseneck-electric-kettle');
});

test('UPI and checkout address validation catch malformed input', () => {
  assert.equal(validateUpiId('aarav.sharma@okaxis'), true);
  assert.equal(validateUpiId('not-a-upi-id'), false);

  const errs = validateCheckoutAddress({
    fullName: 'A',
    phone: '12345',
    email: 'bad-email',
    street: '12',
    city: '',
    state: 'Maharashtra',
    pincode: '4000',
  });
  assert.ok(errs.fullName);
  assert.ok(errs.phone);
  assert.ok(errs.email);
  assert.ok(errs.street);
  assert.ok(errs.city);
  assert.ok(errs.pincode);
});
