import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CATALOG_PAGE_SIZE,
  MAX_CATALOG_PAGE_SIZE,
  buildCatalogQueryKey,
  clampCatalogPageSize,
  mergeUniqueProducts,
  paginateItemsByCursor,
  resolveFirestoreOrderSpec,
  type InMemoryPageResult,
} from './catalogPagination.ts';
import type { Product } from '../types/product.ts';

function makeProduct(id: string): Product {
  return {
    id,
    slug: id,
    name: `Product ${id}`,
    brand: 'SKART',
    category: 'electronics',
    shortDescription: '',
    description: '',
    highlights: [],
    media: [],
    price: 999,
    originalPrice: 1299,
    rating: 4,
    reviewCount: 1,
    colors: [],
    sizes: [],
    collections: [],
    inStock: true,
    stockCount: 5,
    codEligibleByProduct: false,
    supplierId: 'sup-test',
    fulfilmentSummary: {
      partnerLabel: 'Verified Partner',
      fulfilmentTypeLabel: 'Standard',
      supportedShippingMethodIds: ['ship-standard-ground'],
      supportsCod: false,
      codExplanation: 'Prepaid only',
      returnWindowDays: 7,
      estimatedDaysMin: 3,
      estimatedDaysMax: 6,
      shippingChargeInr: 0,
      shippingChargeKnown: false,
      freeDeliveryEligible: false,
    },
  };
}

test('clampCatalogPageSize bounds page requests safely', () => {
  assert.equal(clampCatalogPageSize(undefined), DEFAULT_CATALOG_PAGE_SIZE);
  assert.equal(clampCatalogPageSize(0), DEFAULT_CATALOG_PAGE_SIZE);
  assert.equal(clampCatalogPageSize(-10), DEFAULT_CATALOG_PAGE_SIZE);
  assert.equal(clampCatalogPageSize(12), 12);
  assert.equal(clampCatalogPageSize(5000), MAX_CATALOG_PAGE_SIZE);
});

test('cursor pagination traverses 1,500+ products with zero duplicates and accurate hasMore', () => {
  const dataset = Array.from({ length: 1510 }, (_, i) => ({
    id: `prd_${String(i + 1).padStart(4, '0')}`,
  }));

  const collected: string[] = [];
  let cursor: string | null = null;
  let pages = 0;

  while (true) {
    const page: InMemoryPageResult<{ id: string }> = paginateItemsByCursor(dataset, cursor, 60);
    pages += 1;
    for (const item of page.items) collected.push(item.id);
    if (!page.hasMore) {
      assert.equal(page.nextCursorId, null);
      break;
    }
    assert.ok(page.nextCursorId);
    cursor = page.nextCursorId;
    if (pages > 100) throw new Error('Infinite pagination loop detected');
  }

  assert.equal(pages, Math.ceil(1510 / 60));
  assert.equal(collected.length, 1510);
  assert.equal(new Set(collected).size, 1510);
});

test('mergeUniqueProducts strictly prevents duplicate IDs while preserving order', () => {
  const p1 = makeProduct('p1');
  const p2 = makeProduct('p2');
  const p3 = makeProduct('p3');
  const merged = mergeUniqueProducts([p1, p2], [p2, p3, p1]);
  assert.deepEqual(
    merged.map((p) => p.id),
    ['p1', 'p2', 'p3']
  );
});

test('buildCatalogQueryKey and resolveFirestoreOrderSpec preserve category & sorting semantics', () => {
  assert.equal(buildCatalogQueryKey({ category: 'all', sortBy: 'featured' }), 'all__featured');
  assert.equal(
    buildCatalogQueryKey({ category: 'electronics', sortBy: 'price-asc' }),
    'electronics__price-asc'
  );
  assert.deepEqual(resolveFirestoreOrderSpec('price-asc'), { field: 'sellingPrice', direction: 'asc' });
  assert.deepEqual(resolveFirestoreOrderSpec('price-desc'), { field: 'sellingPrice', direction: 'desc' });
  assert.deepEqual(resolveFirestoreOrderSpec('rating-desc'), { field: 'rating', direction: 'desc' });
  assert.deepEqual(resolveFirestoreOrderSpec('discount-desc'), { field: 'compareAtPrice', direction: 'desc' });
  assert.deepEqual(resolveFirestoreOrderSpec('featured'), { field: 'updatedAt', direction: 'desc' });
});
