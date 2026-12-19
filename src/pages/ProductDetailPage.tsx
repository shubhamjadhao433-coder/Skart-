import { useEffect, useState } from 'react';
import {
  Check,
  Heart,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Star,
  Truck,
  Zap,
} from 'lucide-react';
import { Breadcrumb } from '../components/Breadcrumb';
import { ProductArtwork } from '../components/ProductArtwork';
import { ProductCard } from '../components/ProductCard';
import { QuantityStepper } from '../components/QuantityStepper';
import { useStore } from '../context/StoreContext';
import {
  formatEstimatedDeliveryWindow,
  formatInr,
  getDiscountPercentage,
} from '../utils/commerce';

export function ProductDetailPage({ slug }: { slug: string }) {
  const {
    categories,
    products,
    navigate,
    location,
    addToCart,
    toggleWishlist,
    isWishlisted,
    recordProductView,
  } = useStore();

  const product = products.find((p) => p.slug === slug);

  const [selectedMediaIdx, setSelectedMediaIdx] = useState(0);
  const [selectedColor, setSelectedColor] = useState('');
  const [selectedSize, setSelectedSize] = useState('');
  const [quantity, setQuantity] = useState(1);

  useEffect(() => {
    if (!product) return;
    setSelectedMediaIdx(0);
    setSelectedColor(product.colors[0]?.name ?? 'Standard');
    setSelectedSize(product.sizes[0] ?? 'One Size');
    setQuantity(1);
    recordProductView(product.id);
  }, [product, recordProductView]);

  if (!product) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-20 text-center">
        <h1 className="font-heading text-2xl font-bold text-[#111827]">Product not found</h1>
        <p className="mt-2 text-sm text-gray-600">
          This item may have been removed or renamed in the demo catalog.
        </p>
        <button
          type="button"
          onClick={() => navigate('/products')}
          className="mt-6 rounded-lg bg-[#7C3AED] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#6D28D9]"
        >
          Browse All Products
        </button>
      </div>
    );
  }

  const category = categories.find((c) => c.slug === product.category);
  const sameCategory = products.filter(
    (p) => p.category === product.category && p.id !== product.id
  );
  const related =
    sameCategory.length >= 4
      ? sameCategory.slice(0, 4)
      : [
          ...sameCategory,
          ...products.filter((p) => p.category !== product.category && p.id !== product.id),
        ].slice(0, 4);
  const discount = getDiscountPercentage(product.price, product.originalPrice);
  const activeMedia = product.media[selectedMediaIdx] ?? product.media[0];
  const wishlisted = isWishlisted(product.id);

  const handleAddToCart = () => {
    addToCart(product.id, selectedColor, selectedSize, quantity);
  };

  const handleBuyNow = () => {
    addToCart(product.id, selectedColor, selectedSize, quantity, true);
    navigate('/checkout');
  };

  const deliveryWindow = formatEstimatedDeliveryWindow(
    product.fulfilmentSummary.estimatedDaysMin,
    product.fulfilmentSummary.estimatedDaysMax,
    location.deliverySpeedDaysOffset
  );

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <Breadcrumb
        items={[
          { label: 'Home', href: '/' },
          { label: 'Products', href: '/products' },
          ...(category
            ? [{ label: category.name, href: `/products?category=${category.slug}` }]
            : []),
          { label: product.name },
        ]}
      />

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
        {/* Gallery Left */}
        <div className="lg:col-span-7">
          <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
            <div className="aspect-[4/3] w-full bg-[#ECEEF2]">
              <ProductArtwork
                type={activeMedia?.type}
                src={activeMedia?.src}
                artworkKey={activeMedia?.artworkKey}
                cropClass={activeMedia?.cropClass}
                alt={activeMedia?.alt ?? product.name}
              />
            </div>
          </div>

          {product.media.length > 1 && (
            <div className="mt-4 flex flex-wrap gap-3">
              {product.media.map((m, idx) => {
                const active = idx === selectedMediaIdx;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMediaIdx(idx)}
                    aria-label={`View image ${idx + 1}: ${m.alt}`}
                    className={`h-20 w-24 overflow-hidden rounded-lg border-2 bg-white transition-colors ${
                      active ? 'border-[#7C3AED]' : 'border-gray-200 hover:border-gray-400'
                    }`}
                  >
                    <ProductArtwork
                      type={m.type}
                      src={m.src}
                      artworkKey={m.artworkKey}
                      cropClass={m.cropClass}
                      alt={m.alt}
                    />
                  </button>
                );
              })}
            </div>
          )}

          {/* Description & Highlights */}
          <div className="mt-10 rounded-2xl border border-gray-200 bg-white p-6 sm:p-8">
            <h2 className="font-heading text-xl font-bold text-[#111827]">Product Description</h2>
            <p className="mt-3 text-sm leading-relaxed text-gray-700">{product.description}</p>

            <h3 className="mt-6 font-heading text-base font-semibold text-[#111827]">Key Highlights</h3>
            <ul className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {product.highlights.map((item) => (
                <li key={item} className="flex items-start gap-2 text-sm text-gray-700">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#7C3AED]" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Purchase Module Right */}
        <div className="lg:col-span-5">
          <div className="sticky top-32 rounded-2xl border border-gray-200 bg-white p-6 sm:p-8">
            <div className="flex items-center justify-between gap-2 text-xs text-gray-500">
              <span className="font-semibold text-[#7C3AED]">{product.brand}</span>
              <span className="inline-flex items-center gap-1 font-medium text-[#111827]">
                <Star className="h-3.5 w-3.5 fill-[#F97316] text-[#F97316]" aria-hidden="true" />
                <span className="tabular-nums">{product.rating.toFixed(1)}</span>
                <span className="text-gray-500">({product.reviewCount} reviews)</span>
              </span>
            </div>

            <h1 className="mt-2 font-heading text-2xl font-bold leading-snug text-[#111827] sm:text-3xl">
              {product.name}
            </h1>
            <p className="mt-2 text-sm text-gray-600">{product.shortDescription}</p>

            {/* Price & Discount */}
            <div className="mt-5 flex flex-wrap items-baseline gap-3 border-y border-gray-100 py-4">
              <span className="tabular-nums font-heading text-3xl font-bold text-[#111827]">
                {formatInr(product.price)}
              </span>
              {product.originalPrice > product.price && (
                <span className="tabular-nums text-base text-gray-400 line-through">
                  {formatInr(product.originalPrice)}
                </span>
              )}
              {discount > 0 && (
                <span className="tabular-nums text-sm font-semibold text-[#F97316]">
                  {discount}% off
                </span>
              )}
              <span className="w-full text-xs text-gray-500">
                Inclusive of all taxes ·{' '}
                {product.inStock ? (
                  <span className="font-semibold text-emerald-700">
                    In Stock ({product.stockCount} available)
                  </span>
                ) : (
                  <span className="font-semibold text-red-600">Out of Stock</span>
                )}
              </span>
            </div>

            {/* Color Selector */}
            <div className="mt-5">
              <p className="text-sm font-medium text-[#111827]">
                Color: <span className="font-normal text-gray-600">{selectedColor}</span>
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2.5">
                {product.colors.map((c) => {
                  const active = selectedColor === c.name;
                  return (
                    <button
                      key={c.name}
                      type="button"
                      onClick={() => setSelectedColor(c.name)}
                      aria-label={`Select color ${c.name}`}
                      aria-pressed={active}
                      className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? 'border-[#7C3AED] bg-[#F5F3FF] text-[#7C3AED]'
                          : 'border-gray-300 bg-white text-gray-700 hover:border-gray-400'
                      }`}
                    >
                      <span
                        className="h-3.5 w-3.5 rounded-full border border-gray-300"
                        style={{ backgroundColor: c.hex }}
                        aria-hidden="true"
                      />
                      <span>{c.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Size Selector */}
            <div className="mt-5">
              <p className="text-sm font-medium text-[#111827]">
                Size / Option: <span className="font-normal text-gray-600">{selectedSize}</span>
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {product.sizes.map((size) => {
                  const active = selectedSize === size;
                  return (
                    <button
                      key={size}
                      type="button"
                      onClick={() => setSelectedSize(size)}
                      aria-pressed={active}
                      className={`min-w-[3.5rem] rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-[#7C3AED] bg-[#7C3AED] text-white'
                          : 'border-gray-300 bg-white text-[#111827] hover:border-gray-400'
                      }`}
                    >
                      {size}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Quantity */}
            <div className="mt-5 flex items-center justify-between">
              <span className="text-sm font-medium text-[#111827]">Quantity</span>
              <QuantityStepper
                value={quantity}
                max={Math.max(1, product.stockCount)}
                onChange={setQuantity}
              />
            </div>

            {/* Actions */}
            <div className="mt-6 space-y-3">
              <button
                type="button"
                disabled={!product.inStock}
                onClick={handleAddToCart}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#7C3AED] px-6 py-3.5 text-sm font-semibold text-white transition-colors hover:bg-[#6D28D9] disabled:cursor-not-allowed disabled:bg-gray-300"
              >
                <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                <span>{product.inStock ? 'Add to Cart' : 'Currently Unavailable'}</span>
              </button>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={!product.inStock}
                  onClick={handleBuyNow}
                  className="flex items-center justify-center gap-2 rounded-lg bg-[#111827] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#F97316] disabled:cursor-not-allowed disabled:bg-gray-300"
                >
                  <Zap className="h-4 w-4" aria-hidden="true" />
                  <span>Buy Now</span>
                </button>
                <button
                  type="button"
                  onClick={() => toggleWishlist(product.id)}
                  className={`flex items-center justify-center gap-2 rounded-lg border px-5 py-3 text-sm font-semibold transition-colors ${
                    wishlisted
                      ? 'border-[#7C3AED] bg-[#F5F3FF] text-[#7C3AED]'
                      : 'border-gray-300 bg-white text-[#111827] hover:border-[#7C3AED] hover:text-[#7C3AED]'
                  }`}
                >
                  <Heart className={`h-4 w-4 ${wishlisted ? 'fill-current' : ''}`} aria-hidden="true" />
                  <span>{wishlisted ? 'Saved' : 'Wishlist'}</span>
                </button>
              </div>
            </div>

            {/* Delivery & Fulfilment Information */}
            <div className="mt-6 space-y-3 rounded-xl bg-[#F3F4F6] p-4 text-xs text-gray-700">
              <div className="flex items-start gap-2.5">
                <Truck className="mt-0.5 h-4 w-4 shrink-0 text-[#7C3AED]" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-[#111827]">
                    Estimated delivery to {location.city} ({location.pincode}): {deliveryWindow}
                  </p>
                  <p className="mt-0.5 text-gray-600">
                    Demo product · Planned channel: {product.fulfilmentSummary.fulfilmentTypeLabel} ({product.fulfilmentSummary.partnerLabel}). Live supplier sync is currently disabled.
                    {product.fulfilmentSummary.freeDeliveryEligible
                      ? ' Free standard delivery included.'
                      : ` Standard delivery charge ${formatInr(product.fulfilmentSummary.shippingChargeInr)} (free on orders ₹999+).`}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#7C3AED]" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-[#111827]">
                    {product.fulfilmentSummary.supportsCod
                      ? 'UPI & conditional COD check at checkout'
                      : 'Prepaid UPI only'}
                  </p>
                  <p className="mt-0.5 text-gray-600">
                    {product.fulfilmentSummary.codExplanation}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <RotateCcw className="mt-0.5 h-4 w-4 shrink-0 text-[#7C3AED]" aria-hidden="true" />
                <p>
                  <span className="font-semibold text-[#111827]">
                    {product.fulfilmentSummary.returnWindowDays}-day return window
                  </span>{' '}
                  on unused items in original packaging.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Related Products */}
      <section aria-labelledby="heading-related" className="mt-16">
        <h2 id="heading-related" className="font-heading text-2xl font-bold text-[#111827]">
          Related Products
        </h2>
        <div className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {related.map((item) => (
            <ProductCard key={item.id} product={item} />
          ))}
        </div>
      </section>
    </div>
  );
}
