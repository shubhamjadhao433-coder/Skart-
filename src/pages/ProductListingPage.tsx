import { useEffect, useMemo, useState } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import { Breadcrumb } from '../components/Breadcrumb';
import { ProductCard } from '../components/ProductCard';
import { useStore } from '../context/StoreContext';
import type { CategorySlug, CollectionTag, ProductFilterState, SortOption } from '../types/product';
import { filterAndSortProducts, formatInr } from '../utils/commerce';

const PRICE_PRESETS: Array<{ label: string; min: number | null; max: number | null }> = [
  { label: 'All Prices', min: null, max: null },
  { label: 'Under ₹1,500', min: null, max: 1500 },
  { label: '₹1,500 – ₹3,000', min: 1500, max: 3000 },
  { label: '₹3,000 – ₹5,000', min: 3000, max: 5000 },
  { label: 'Over ₹5,000', min: 5000, max: null },
];

export function ProductListingPage() {
  const { categories, products, catalogSource, searchQuery, navigate } = useStore();

  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const [filters, setFilters] = useState<ProductFilterState>({
    search: '',
    category: 'all',
    collection: 'all',
    minPrice: null,
    maxPrice: null,
    minRating: 0,
    codOnly: false,
    inStockOnly: false,
    sortBy: 'featured',
  });

  useEffect(() => {
    const params = new URLSearchParams(searchQuery);
    const catParam = params.get('category') as CategorySlug | null;
    const colParam = params.get('collection') as CollectionTag | null;
    const qParam = params.get('q') ?? '';
    const validCat = categories.some((c) => c.slug === catParam) ? (catParam as CategorySlug) : 'all';
    const validCol: CollectionTag | 'all' =
      colParam === 'trending' || colParam === 'best-seller' || colParam === 'todays-deal'
        ? colParam
        : 'all';

    setFilters((prev) => ({
      ...prev,
      search: qParam,
      category: validCat,
      collection: validCol,
    }));
  }, [searchQuery, categories]);

  const filteredProducts = useMemo(() => filterAndSortProducts(products, filters), [products, filters]);

  const activeCategoryObj =
    filters.category !== 'all' ? categories.find((c) => c.slug === filters.category) : undefined;

  const pageTitle = activeCategoryObj
    ? activeCategoryObj.name
    : filters.collection === 'todays-deal'
      ? "Today's Deals"
      : filters.collection === 'best-seller'
        ? 'Best Sellers'
        : filters.collection === 'trending'
          ? 'Trending Products'
          : filters.search
            ? `Results for "${filters.search}"`
            : 'All Products';

  const resetFilters = () => {
    setFilters({
      search: '',
      category: 'all',
      collection: 'all',
      minPrice: null,
      maxPrice: null,
      minRating: 0,
      codOnly: false,
      inStockOnly: false,
      sortBy: 'featured',
    });
    navigate('/products');
  };

  const hasActiveFilters =
    filters.search !== '' ||
    filters.category !== 'all' ||
    filters.collection !== 'all' ||
    filters.minPrice !== null ||
    filters.maxPrice !== null ||
    filters.minRating > 0 ||
    filters.codOnly ||
    filters.inStockOnly;

  const filterPanel = (
    <div className="space-y-6">
      <div>
        <label htmlFor="plp-inline-search" className="block text-xs font-semibold text-gray-500">
          Search Catalog
        </label>
        <input
          id="plp-inline-search"
          type="search"
          value={filters.search}
          onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
          placeholder="Filter by keyword..."
          className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#7C3AED] focus:outline-none"
        />
      </div>

      {/* Category Filter */}
      <fieldset>
        <legend className="text-xs font-semibold text-gray-500">Category</legend>
        <div className="mt-2 space-y-1">
          <button
            type="button"
            onClick={() => setFilters((prev) => ({ ...prev, category: 'all', collection: 'all' }))}
            className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors ${
              filters.category === 'all' && filters.collection === 'all'
                ? 'bg-[#F5F3FF] font-semibold text-[#7C3AED]'
                : 'text-gray-700 hover:bg-gray-100'
            }`}
          >
            <span>All Categories</span>
            <span className="tabular-nums text-xs text-gray-500">{products.length}</span>
          </button>
          {categories.map((cat) => {
            const count = products.filter((p) => p.category === cat.slug).length;
            const active = filters.category === cat.slug;
            return (
              <button
                key={cat.slug}
                type="button"
                onClick={() => setFilters((prev) => ({ ...prev, category: cat.slug, collection: 'all' }))}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                  active
                    ? 'bg-[#F5F3FF] font-semibold text-[#7C3AED]'
                    : 'text-gray-700 hover:bg-gray-100'
                }`}
              >
                <span>{cat.name}</span>
                <span className="tabular-nums text-xs text-gray-500">{count}</span>
              </button>
            );
          })}
        </div>
      </fieldset>

      {/* Price Filter */}
      <fieldset>
        <legend className="text-xs font-semibold text-gray-500">Price Range</legend>
        <div className="mt-2 space-y-1.5">
          {PRICE_PRESETS.map((preset) => {
            const active = filters.minPrice === preset.min && filters.maxPrice === preset.max;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() =>
                  setFilters((prev) => ({ ...prev, minPrice: preset.min, maxPrice: preset.max }))
                }
                className={`flex w-full items-center rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                  active
                    ? 'bg-[#F5F3FF] font-semibold text-[#7C3AED]'
                    : 'text-gray-700 hover:bg-gray-100'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </fieldset>

      {/* Rating Filter */}
      <fieldset>
        <legend className="text-xs font-semibold text-gray-500">Customer Rating</legend>
        <div className="mt-2 space-y-1.5">
          {[0, 4.5, 4.7, 4.8].map((rating) => (
            <button
              key={rating}
              type="button"
              onClick={() => setFilters((prev) => ({ ...prev, minRating: rating }))}
              className={`flex w-full items-center rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                filters.minRating === rating
                  ? 'bg-[#F5F3FF] font-semibold text-[#7C3AED]'
                  : 'text-gray-700 hover:bg-gray-100'
              }`}
            >
              {rating === 0 ? 'Any Rating' : `${rating}+ Stars`}
            </button>
          ))}
        </div>
      </fieldset>

      {/* Toggles */}
      <div className="space-y-3 border-t border-gray-200 pt-4">
        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#111827]">
          <input
            type="checkbox"
            checked={filters.codOnly}
            onChange={(e) => setFilters((prev) => ({ ...prev, codOnly: e.target.checked }))}
            className="h-4 w-4 rounded border-gray-300 text-[#7C3AED] focus:ring-[#7C3AED]"
          />
          <span>COD eligible only</span>
        </label>
        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#111827]">
          <input
            type="checkbox"
            checked={filters.inStockOnly}
            onChange={(e) => setFilters((prev) => ({ ...prev, inStockOnly: e.target.checked }))}
            className="h-4 w-4 rounded border-gray-300 text-[#7C3AED] focus:ring-[#7C3AED]"
          />
          <span>In stock only</span>
        </label>
      </div>

      {hasActiveFilters && (
        <button
          type="button"
          onClick={resetFilters}
          className="w-full rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-[#111827] transition-colors hover:bg-gray-50"
        >
          Clear All Filters
        </button>
      )}
    </div>
  );

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <Breadcrumb
        items={[
          { label: 'Home', href: '/' },
          { label: 'Products', href: '/products' },
          ...(activeCategoryObj ? [{ label: activeCategoryObj.name }] : []),
        ]}
      />

      <div className="mb-8 flex flex-col justify-between gap-4 border-b border-gray-200 pb-6 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-heading text-3xl font-bold text-[#111827]">{pageTitle}</h1>
          <p className="mt-1 text-sm text-gray-600">
            <span className="tabular-nums font-semibold text-[#111827]">{filteredProducts.length}</span>{' '}
            {filteredProducts.length === 1 ? 'product' : 'products'}
            {filters.maxPrice !== null ? ` · up to ${formatInr(filters.maxPrice)}` : ''}
            {catalogSource === 'error' ? ' · Unable to reach catalogue right now' : ''}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMobileFiltersOpen((v) => !v)}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-[#111827] lg:hidden"
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            <span>Filters</span>
          </button>

          <div className="flex items-center gap-2">
            <label htmlFor="plp-sort" className="hidden text-sm text-gray-600 sm:inline">
              Sort by
            </label>
            <select
              id="plp-sort"
              value={filters.sortBy}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, sortBy: e.target.value as SortOption }))
              }
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-[#111827] focus:border-[#7C3AED] focus:outline-none"
            >
              <option value="featured">Featured</option>
              <option value="price-asc">Price: Low to High</option>
              <option value="price-desc">Price: High to Low</option>
              <option value="rating-desc">Highest Rated</option>
              <option value="discount-desc">Biggest Discount</option>
            </select>
          </div>
        </div>
      </div>

      {/* Mobile Filter Drawer */}
      {mobileFiltersOpen && (
        <div className="mb-6 rounded-xl border border-gray-200 bg-white p-5 lg:hidden">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-heading text-base font-semibold text-[#111827]">Filters</h2>
            <button
              type="button"
              onClick={() => setMobileFiltersOpen(false)}
              aria-label="Close filters"
              className="rounded-lg p-1 text-gray-500 hover:bg-gray-100"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          {filterPanel}
        </div>
      )}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Desktop Sidebar Filters */}
        <aside aria-label="Product filters" className="hidden lg:col-span-3 lg:block">
          <div className="sticky top-32 rounded-xl border border-gray-200 bg-white p-5">
            {filterPanel}
          </div>
        </aside>

        {/* Product Grid */}
        <div className="lg:col-span-9">
          {filteredProducts.length === 0 ? (
            <div className="rounded-xl border border-gray-200 bg-white px-6 py-16 text-center">
              <h2 className="font-heading text-xl font-semibold text-[#111827]">
                {products.length === 0 ? 'No products available yet.' : 'No matching products found'}
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-gray-600">
                {products.length === 0
                  ? 'Products will appear here when they are added to the catalogue.'
                  : 'Try broadening your price range, switching categories, or clearing your search keywords.'}
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="mt-6 rounded-lg bg-[#7C3AED] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#6D28D9]"
                >
                  Reset Filters
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-3">
              {filteredProducts.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
