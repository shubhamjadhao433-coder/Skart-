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

test('cart pricing separates delivery charge below threshold and waives above threshold', () => {
  const mist = allProducts.find((p) => p.id === 'prd-botanical-mist')!; // ₹899
  const cartBelow: CartItem[] = [
    { key: buildCartItemKey(mist.id, 'Amber 100ml', '100ml'), productId: mist.id, color: 'Amber 100ml', size: '100ml', quantity: 1, addedAt: '' },
  ];
  const below = calculateCartPricing(cartBelow, allProducts, 'upi');
  assert.equal(below.subtotal, 899);
  assert.equal(below.deliveryCharge, 79);
  assert.equal(below.amountToFreeDelivery, 100);
  assert.equal(below.grandTotal, 978);

  const cartAbove: CartItem[] = [
    { ...cartBelow[0], quantity: 2 },
  ];
  const above = calculateCartPricing(cartAbove, allProducts, 'upi');
  assert.equal(above.subtotal, 1798);
  assert.equal(above.deliveryCharge, 0);
  assert.equal(above.amountToFreeDelivery, 0);
  assert.equal(above.grandTotal, 1798);
});

test('COD eligibility requires BOTH product flag and fulfilment partner support', () => {
  const codItem = allProducts.find((p) => p.id === 'prd-aura-anc-headphones')!;
  const crossBorderNoCod = allProducts.find((p) => p.id === 'prd-pulse-smartwatch')!;
  const domesticProductNoCod = allProducts.find((p) => p.id === 'prd-linen-tote-jacket')!;

  const eligibleCart: CartItem[] = [
    { key: '1', productId: codItem.id, color: 'Matte Obsidian', size: 'One Size', quantity: 1, addedAt: '' },
  ];
  assert.equal(evaluateCodEligibility(eligibleCart, allProducts).eligible, true);

  const mixedPartnerCart: CartItem[] = [
    eligibleCart[0],
    { key: '2', productId: crossBorderNoCod.id, color: 'Graphite Black', size: '45mm', quantity: 1, addedAt: '' },
  ];
  const mixedRes = evaluateCodEligibility(mixedPartnerCart, allProducts);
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
    codOnly: true,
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
