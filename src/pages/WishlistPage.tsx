import { Heart, ShoppingBag, Star, Trash2 } from 'lucide-react';
import { Breadcrumb } from '../components/Breadcrumb';
import { ProductArtwork } from '../components/ProductArtwork';
import { useStore } from '../context/StoreContext';
import { formatInr, getDiscountPercentage } from '../utils/commerce';

export function WishlistPage() {
  const {
    wishlistIds,
    products,
    navigate,
    toggleWishlist,
    moveWishlistToCart,
  } = useStore();

  const savedProducts = wishlistIds
    .map((id) => products.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));

  if (savedProducts.length === 0) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-16 sm:px-6 lg:px-8">
        <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Wishlist' }]} />
        <div className="rounded-2xl border border-gray-200 bg-white px-6 py-16 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-orange-50 text-[#F97316]">
            <Heart className="h-7 w-7" aria-hidden="true" />
          </div>
          <h1 className="mt-4 font-heading text-2xl font-bold text-[#111827]">
            No saved favorites yet
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm text-gray-600">
            Tap the heart icon on any product to keep it handy here and move it to your cart whenever you&apos;re ready.
          </p>
          <button
            type="button"
            onClick={() => navigate('/products')}
            className="mt-6 rounded-lg bg-[#7C3AED] px-6 py-3 text-sm font-semibold text-white hover:bg-[#6D28D9]"
          >
            Explore Catalog
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Wishlist' }]} />

      <div className="mb-8">
        <h1 className="font-heading text-3xl font-bold text-[#111827]">My Wishlist</h1>
        <p className="mt-1 text-sm text-gray-600">
          <span className="tabular-nums font-semibold text-[#111827]">{savedProducts.length}</span>{' '}
          saved {savedProducts.length === 1 ? 'item' : 'items'}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
        {savedProducts.map((product) => {
          const media = product.media[0];
          const discount = getDiscountPercentage(product.price, product.originalPrice);

          return (
            <article
              key={product.id}
              className="flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white"
            >
              <a
                href={`/products/${product.slug}`}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(`/products/${product.slug}`);
                }}
                className="relative aspect-[4/3] w-full overflow-hidden bg-[#ECEEF2]"
              >
                <ProductArtwork
                  type={media?.type}
                  src={media?.src}
                  artworkKey={media?.artworkKey}
                  cropClass={media?.cropClass}
                  alt={product.name}
                />
              </a>

              <div className="flex flex-1 flex-col p-4">
                <div className="flex items-center justify-between gap-2 text-xs text-gray-500">
                  <span>{product.brand}</span>
                  <span className="inline-flex items-center gap-1 font-medium text-[#111827]">
                    <Star className="h-3.5 w-3.5 fill-[#F97316] text-[#F97316]" aria-hidden="true" />
                    <span className="tabular-nums">{product.rating.toFixed(1)}</span>
                  </span>
                </div>

                <a
                  href={`/products/${product.slug}`}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(`/products/${product.slug}`);
                  }}
                  className="mt-1.5 line-clamp-2 font-heading text-[15px] font-semibold text-[#111827] hover:text-[#7C3AED]"
                >
                  {product.name}
                </a>

                <div className="mt-2 flex flex-wrap items-baseline gap-2">
                  <span className="tabular-nums font-heading text-lg font-bold text-[#111827]">
                    {formatInr(product.price)}
                  </span>
                  {product.originalPrice > product.price && (
                    <span className="tabular-nums text-xs text-gray-400 line-through">
                      {formatInr(product.originalPrice)}
                    </span>
                  )}
                  {discount > 0 && (
                    <span className="tabular-nums text-xs font-semibold text-[#F97316]">
                      {discount}% off
                    </span>
                  )}
                </div>

                <div className="mt-auto space-y-2 pt-4">
                  <button
                    type="button"
                    disabled={!product.inStock}
                    onClick={() => moveWishlistToCart(product.id)}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#7C3AED] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#6D28D9] disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-500"
                  >
                    <ShoppingBag className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{product.inStock ? 'Move to Cart' : 'Out of Stock'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleWishlist(product.id)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-white px-4 py-2 text-xs font-medium text-gray-600 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Remove</span>
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
