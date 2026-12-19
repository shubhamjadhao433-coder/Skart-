import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDashboardMetrics,
  computeMarginMetrics,
  DEFAULT_STOREFRONT_SETTINGS,
  getAllowedOrderTransitions,
  isSafeHttpUrl,
  validateStorefrontSettingsInput,
} from './adminMetrics';

test('computeDashboardMetrics counts only verified paid orders in revenue', () => {
  const metrics = computeDashboardMetrics({
    products: [{ isActive: true }, { isActive: true }, { isActive: false }],
    categories: [{ isActive: true }, { isActive: false }],
    customers: [{ role: 'customer' }, { role: 'customer' }, { role: 'admin' }],
    orders: [
      { orderStatus: 'pending_verification', paymentStatus: 'pending_verification', serverVerified: false, totalAmount: 5000 },
      { orderStatus: 'cancelled', paymentStatus: 'failed', serverVerified: false, totalAmount: 1200 },
      { orderStatus: 'confirmed', paymentStatus: 'paid', serverVerified: false, totalAmount: 9999 }, // must NOT count!
      { orderStatus: 'delivered', paymentStatus: 'paid', serverVerified: true, totalAmount: 2499 }, // MUST count
      { orderStatus: 'shipped', paymentStatus: 'paid', serverVerified: true, totalAmount: 1500 }, // MUST count
    ],
  });

  assert.equal(metrics.totalProducts, 3);
  assert.equal(metrics.activeProducts, 2);
  assert.equal(metrics.totalCategories, 2);
  assert.equal(metrics.totalCustomers, 2);
  assert.equal(metrics.totalOrders, 5);
  assert.equal(metrics.pendingOrders, 1);
  assert.equal(metrics.cancelledOrders, 1);
  assert.equal(metrics.verifiedPaidOrderCount, 2);
  assert.equal(metrics.verifiedPaidRevenue, 3999);
});

test('computeMarginMetrics computes profit, gross margin, markup, and loss warning', () => {
  const healthy = computeMarginMetrics(1000, 600);
  assert.equal(healthy.hasValidCost, true);
  assert.equal(healthy.profitInr, 400);
  assert.equal(healthy.grossMarginPct, 40);
  assert.equal(healthy.isLossMaking, false);

  const loss = computeMarginMetrics(500, 650);
  assert.equal(loss.isLossMaking, true);
  assert.equal(loss.profitInr, -150);

  const missing = computeMarginMetrics(1000, null);
  assert.equal(missing.hasValidCost, false);
});

test('getAllowedOrderTransitions restricts lifecycle cleanly', () => {
  assert.deepEqual(getAllowedOrderTransitions('pending_verification'), ['awaiting_fulfilment', 'cancelled']);
  assert.deepEqual(getAllowedOrderTransitions('cancelled'), []);
  assert.deepEqual(getAllowedOrderTransitions('shipped'), ['delivered']);
});

test('isSafeHttpUrl and validateStorefrontSettingsInput block unsafe URL schemes', () => {
  assert.equal(isSafeHttpUrl('https://example.com/logo.png'), true);
  assert.equal(isSafeHttpUrl('/assets/banner.webp'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);

  const okErrors = validateStorefrontSettingsInput(DEFAULT_STOREFRONT_SETTINGS);
  assert.equal(Object.keys(okErrors).length, 0);

  const badErrors = validateStorefrontSettingsInput({
    ...DEFAULT_STOREFRONT_SETTINGS,
    logoUrl: 'javascript:evil()',
    contactEmail: 'not-an-email',
    banners: [
      {
        id: 'b1',
        title: 'Bad Banner',
        subtitle: '',
        ctaLabel: 'Go',
        ctaHref: 'javascript:void(0)',
        imageUrl: 'data:image/svg+xml,<svg/>',
        active: true,
      },
    ],
  });
  assert.ok(badErrors.logoUrl);
  assert.ok(badErrors.contactEmail);
  assert.ok(badErrors.banner_b1);
  assert.ok(badErrors.banner_href_b1);
});
