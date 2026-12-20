import type { CategorySlug, Product, SortOption } from '../types/product';

export const DEFAULT_CATALOG_PAGE_SIZE = 24;
export const MAX_CATALOG_PAGE_SIZE = 60;

export interface FirestoreOrderSpec {
  field: 'updatedAt' | 'sellingPrice' | 'rating' | 'compareAtPrice';
  direction: 'asc' | 'desc';
}

export interface CatalogQueryParams {
  category?: CategorySlug | 'all';
  sortBy?: SortOption;
  pageSize?: number;
}

export interface InMemoryPageResult<T extends { id: string }> {
  items: T[];
  nextCursorId: string | null;
  hasMore: boolean;
}

/**
 * Bounds requested page sizes so the storefront never fetches thousands of products
 * in a single Firestore request.
 */
export function clampCatalogPageSize(requested?: number | null): number {
  if (typeof requested !== 'number' || !Number.isFinite(requested) || requested <= 0) {
    return DEFAULT_CATALOG_PAGE_SIZE;
  }
  return Math.max(1, Math.min(MAX_CATALOG_PAGE_SIZE, Math.floor(requested)));
}

/**
 * Deterministic key representing a server-paginated query slice.
 * Changing category or sort resets cursor pagination cleanly.
 */
export function buildCatalogQueryKey(params: {
  category?: CategorySlug | 'all';
  sortBy?: SortOption;
}): string {
  const cat = params.category && params.category !== 'all' ? params.category : 'all';
  const sort = params.sortBy || 'featured';
  return `${cat}__${sort}`;
}

/**
 * Maps storefront sort options to Firestore `orderBy` specs.
 * Callers MUST append `orderBy(documentId())` as a tiebreaker for deterministic
 * cursor-based pagination.
 */
export function resolveFirestoreOrderSpec(sortBy?: SortOption): FirestoreOrderSpec {
  switch (sortBy) {
    case 'price-asc':
      return { field: 'sellingPrice', direction: 'asc' };
    case 'price-desc':
      return { field: 'sellingPrice', direction: 'desc' };
    case 'rating-desc':
      return { field: 'rating', direction: 'desc' };
    case 'discount-desc':
      return { field: 'compareAtPrice', direction: 'desc' };
    case 'featured':
    default:
      return { field: 'updatedAt', direction: 'desc' };
  }
}

/**
 * Merges an incoming page into existing loaded products while strictly preventing
 * duplicate product IDs and preserving load order.
 */
export function mergeUniqueProducts(
  existing: readonly Product[],
  incoming: readonly Product[]
): Product[] {
  const seen = new Set<string>();
  const merged: Product[] = [];
  for (const item of existing) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

/**
 * Pure cursor-based pagination helper for testing large catalogues deterministically
 * (using the `pageSize + 1` lookahead strategy).
 */
export function paginateItemsByCursor<T extends { id: string }>(
  orderedItems: readonly T[],
  cursorId: string | null | undefined,
  pageSize: number = DEFAULT_CATALOG_PAGE_SIZE
): InMemoryPageResult<T> {
  const safeLimit = clampCatalogPageSize(pageSize);
  let startIndex = 0;
  if (cursorId) {
    const idx = orderedItems.findIndex((item) => item.id === cursorId);
    startIndex = idx >= 0 ? idx + 1 : orderedItems.length;
  }

  const slice = orderedItems.slice(startIndex, startIndex + safeLimit + 1);
  const hasMore = slice.length > safeLimit;
  const items = hasMore ? slice.slice(0, safeLimit) : slice;
  const nextCursorId = hasMore && items.length > 0 ? items[items.length - 1].id : null;

  return { items, nextCursorId, hasMore };
}
