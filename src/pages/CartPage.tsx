import { AlertCircle, ArrowRight, ShoppingBag, Trash2 } from 'lucide-react';
import { Breadcrumb } from '../components/Breadcrumb';
import { ProductArtwork } from '../components/ProductArtwork';
import { QuantityStepper } from '../components/QuantityStepper';
import { useStore } from '../context/StoreContext';
import {
  calculateCartPricing,
  evaluateCodEligibility,
  formatInr,
} from '../utils/commerce';

export function CartPage() {
  const {
    cartItems,
    products,
    navigate,
    updateCartQuantity,
    removeFromCart,
    clearCart,
  } = useStore();

  const productMap = new Map(products.map((p) => [p.id, p]));
  const pricing = calculateCartPricing(cartItems, products);
  const codStatus = evaluateCodEligibility(cartItems, products);

  if (cartItems.length === 0) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-16 sm:px-6 lg:px-8">
        <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Shopping Cart' }]} />
        <div className="rounded-2xl border border-gray-200 bg-white px-6 py-16 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#F5F3FF] text-[#7C3AED]">
            <ShoppingBag className="h-7 w-7" aria-hidden="true" />
          </div>
          <h1 className="mt-4 font-heading text-2xl font-bold text-[#111827]">
            Your cart is empty
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm text-gray-600">
            Looks like you haven&apos;t added anything yet. Explore SKART categories to find your next favorite.
          </p>
          <button
            type="button"
            onClick={() => navigate('/products')}
            className="mt-6 rounded-lg bg-[#7C3AED] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#6D28D9]"
          >
            Start Shopping
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Shopping Cart' }]} />

      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-heading text-3xl font-bold text-[#111827]">Shopping Cart</h1>
          <p className="mt-1 text-sm text-gray-600">
            <span className="tabular-nums font-semibold text-[#111827]">{pricing.itemCount}</span>{' '}
            {pricing.itemCount === 1 ? 'item' : 'items'} saved in your cart
          </p>
        </div>
        <button
          type="button"
          onClick={clearCart}
          className="text-sm font-medium text-gray-500 underline-offset-4 hover:text-red-600 hover:underline"
        >
          Clear Cart
        </button>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Line Items */}
        <div className="space-y-4 lg:col-span-8">
          {cartItems.map((item) => {
            const product = productMap.get(item.productId);
            if (!product) return null;
            const media = product.media[0];
            const lineTotal = product.price * item.quantity;

            return (
              <article
                key={item.key}
                className="flex flex-col gap-4 rounded-xl border border-gray-200 bg-white p-4 sm:flex-row sm:items-center sm:p-5"
              >
                <a
                  href={`/products/${product.slug}`}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(`/products/${product.slug}`);
                  }}
                  className="h-28 w-full shrink-0 overflow-hidden rounded-lg bg-[#ECEEF2] sm:h-28 sm:w-36"
                >
                  <ProductArtwork
                    type={media?.type}
                    src={media?.src}
                    artworkKey={media?.artworkKey}
                    cropClass={media?.cropClass}
                    alt={product.name}
                  />
                </a>

                <div className="flex flex-1 flex-col justify-between gap-3">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-xs font-medium text-gray-500">{product.brand}</p>
                      <a
                        href={`/products/${product.slug}`}
                        onClick={(e) => {
                          e.preventDefault();
                          navigate(`/products/${product.slug}`);
                        }}
                        className="font-heading text-base font-semibold text-[#111827] hover:text-[#7C3AED]"
                      >
                        {product.name}
                      </a>
                      <p className="mt-1 text-xs text-gray-600">
                        Color: <span className="font-medium text-[#111827]">{item.color}</span>
                        <span aria-hidden="true"> · </span>
                        Option: <span className="font-medium text-[#111827]">{item.size}</span>
                      </p>
                      <p className="mt-1 text-xs text-gray-500">
                        {product.fulfilmentSummary.supportsCod
                          ? 'COD checked at checkout by PIN code & shipping method'
                          : 'Prepaid UPI only (COD unavailable)'}
                      </p>
                    </div>
                    <p className="tabular-nums font-heading text-lg font-bold text-[#111827]">
                      {formatInr(lineTotal)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex items-center gap-3">
                      <QuantityStepper
                        value={item.quantity}
                        max={product.stockCount || 10}
                        onChange={(next) => updateCartQuantity(item.key, next)}
                        labelPrefix={`quantity of ${product.name}`}
                      />
                      <span className="tabular-nums text-xs text-gray-500">
                        {formatInr(product.price)} each
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => removeFromCart(item.key)}
                      aria-label={`Remove ${product.name} from cart`}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {/* Order Summary */}
        <aside aria-label="Order summary" className="lg:col-span-4">
          <div className="sticky top-32 rounded-2xl border border-gray-200 bg-white p-6">
            <h2 className="font-heading text-lg font-bold text-[#111827]">Order Summary</h2>

            <dl className="mt-5 space-y-3 border-b border-gray-200 pb-5 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-gray-600">MRP Total</dt>
                <dd className="tabular-nums text-gray-700">{formatInr(pricing.mrpTotal)}</dd>
              </div>
              {pricing.discountSavings > 0 && (
                <div className="flex justify-between gap-4">
                  <dt className="text-gray-600">Product Discount</dt>
                  <dd className="tabular-nums font-medium text-emerald-700">
                    -{formatInr(pricing.discountSavings)}
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-4">
                <dt className="font-medium text-[#111827]">Subtotal</dt>
                <dd className="tabular-nums font-semibold text-[#111827]">
                  {formatInr(pricing.subtotal)}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-gray-600">Delivery Charge</dt>
                <dd className="tabular-nums font-medium text-[#111827]">
                  {pricing.deliveryCharge === 0 ? (
                    <span className="text-emerald-700">Free</span>
                  ) : (
                    formatInr(pricing.deliveryCharge)
                  )}
                </dd>
              </div>
            </dl>

            <div className="mt-4 flex items-baseline justify-between gap-4">
              <span className="font-heading text-base font-bold text-[#111827]">Total</span>
              <span data-testid="cart-grand-total" className="tabular-nums font-heading text-2xl font-bold text-[#111827]">
                {formatInr(pricing.grandTotal)}
              </span>
            </div>

            {pricing.amountToFreeDelivery > 0 && (
              <p className="mt-3 rounded-lg bg-[#F5F3FF] px-3 py-2 text-xs text-[#5B21B6]">
                Add <span className="tabular-nums font-semibold">{formatInr(pricing.amountToFreeDelivery)}</span> more for free delivery.
              </p>
            )}

            {!codStatus.eligible && (
              <div className="mt-3 flex items-start gap-2 rounded-lg bg-orange-50 px-3 py-2.5 text-xs text-[#9A3412]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#F97316]" aria-hidden="true" />
                <span>{codStatus.summaryMessage}</span>
              </div>
            )}

            <button
              type="button"
              onClick={() => navigate('/checkout')}
              className="mt-6 flex w-full items-center justify-center gap-2 rounded-lg bg-[#7C3AED] px-6 py-3.5 text-sm font-semibold text-white transition-colors hover:bg-[#6D28D9]"
            >
              <span>Proceed to Checkout</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => navigate('/products')}
              className="mt-3 w-full rounded-lg border border-gray-300 bg-white px-6 py-2.5 text-sm font-semibold text-[#111827] transition-colors hover:bg-gray-50"
            >
              Continue Shopping
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
