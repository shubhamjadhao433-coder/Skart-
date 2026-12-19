import { Heart, ShoppingBag, Star } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { Product } from '../types/product';
import { formatInr, getDiscountPercentage } from '../utils/commerce';
import { ProductArtwork } from './ProductArtwork';

interface ProductCardProps {
  product: Product;
}

export function ProductCard({ product }: ProductCardProps) {
  const { navigate, addToCart, toggleWishlist, isWishlisted } = useStore();
  const discount = getDiscountPercentage(product.price, product.originalPrice);
  const wishlisted = isWishlisted(product.id);
  const primaryMedia = product.media[0];

  const openProduct = () => navigate(`/products/${product.slug}`);

  return (
    <article className="group flex h-full flex-col overflow-hidden rounded-xl border border-gray-200 bg-white transition-transform duration-200 ease-out hover:-translate-y-0.5 hover:shadow-md">
      {/* Image Frame */}
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#ECEEF2]">
        <a
          href={`/products/${product.slug}`}
          onClick={(e) => {
            e.preventDefault();
            openProduct();
          }}
          className="block h-full w-full"
          aria-label={`View ${product.name}`}
        >
          <ProductArtwork
            type={primaryMedia?.type}
            src={primaryMedia?.src}
            artworkKey={primaryMedia?.artworkKey}
            cropClass={primaryMedia?.cropClass}
            alt={primaryMedia?.alt ?? product.name}
            className="group-hover:scale-105"
          />
        </a>

        <button
          type="button"
          onClick={() => toggleWishlist(product.id)}
          aria-label={wishlisted ? `Remove ${product.name} from wishlist` : `Save ${product.name} to wishlist`}
          aria-pressed={wishlisted}
          className={`absolute right-3 top-3 inline-flex h-9 w-9 items-center justify-center rounded-full border transition-colors ${
            wishlisted
              ? 'border-[#7C3AED] bg-[#7C3AED] text-white'
              : 'border-gray-200 bg-white/95 text-gray-700 hover:border-[#7C3AED] hover:text-[#7C3AED]'
          }`}
        >
          <Heart className={`h-4 w-4 ${wishlisted ? 'fill-current' : ''}`} aria-hidden="true" />
        </button>

        {!product.inStock && (
          <div className="absolute inset-x-0 bottom-0 bg-[#111827]/80 px-3 py-1.5 text-center text-xs font-medium text-white">
            Out of Stock
          </div>
        )}
      </div>

      {/* Content */}
      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-center justify-between gap-2 text-xs text-gray-500">
          <span className="truncate font-medium">{product.brand}</span>
          <span className="inline-flex shrink-0 items-center gap-1 font-medium text-[#111827]">
            <Star className="h-3.5 w-3.5 fill-[#F97316] text-[#F97316]" aria-hidden="true" />
            <span className="tabular-nums">{product.rating.toFixed(1)}</span>
          </span>
        </div>

        <a
          href={`/products/${product.slug}`}
          onClick={(e) => {
            e.preventDefault();
            openProduct();
          }}
          className="mt-1.5 line-clamp-2 font-heading text-[15px] font-semibold leading-snug text-[#111827] transition-colors hover:text-[#7C3AED]"
        >
          {product.name}
        </a>

        <div className="mt-1 text-xs text-gray-500">
          {product.fulfilmentSummary.supportsCod ? 'COD eligible' : 'Prepaid UPI only'}
          <span aria-hidden="true"> · </span>
          <span>{product.reviewCount} reviews</span>
        </div>

        <div className="mt-auto flex items-end justify-between gap-3 pt-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="tabular-nums font-heading text-lg font-bold text-[#111827]">
                {formatInr(product.price)}
              </span>
              {product.originalPrice > product.price && (
                <span className="tabular-nums text-xs text-gray-400 line-through">
                  {formatInr(product.originalPrice)}
                </span>
              )}
            </div>
            {discount > 0 && (
              <p className="tabular-nums text-xs font-semibold text-[#F97316]">{discount}% off</p>
            )}
          </div>

          <button
            type="button"
            disabled={!product.inStock}
            onClick={() => addToCart(product.id)}
            aria-label={product.inStock ? `Add ${product.name} to cart` : `${product.name} out of stock`}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              product.inStock
                ? 'bg-[#111827] text-white hover:bg-[#7C3AED]'
                : 'cursor-not-allowed bg-gray-100 text-gray-400'
            }`}
          >
            <ShoppingBag className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add</span>
          </button>
        </div>
      </div>
    </article>
  );
}
