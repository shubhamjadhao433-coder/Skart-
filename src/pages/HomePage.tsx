import { FormEvent, useState } from 'react';
import { ArrowRight, CheckCircle2, RotateCcw, ShieldCheck, Truck } from 'lucide-react';
import { HERO_BANNER_IMAGE } from '../data/categories';
import { CategoryCard } from '../components/CategoryCard';
import { ProductCard } from '../components/ProductCard';
import { useStore } from '../context/StoreContext';

export function HomePage() {
  const { navigate, categories, products, catalogLoading, recentlyViewedIds, subscribeNewsletter } = useStore();

  const trendingByTag = products.filter((p) => p.collections.includes('trending')).slice(0, 4);
  const trending = trendingByTag.length > 0 ? trendingByTag : products.slice(0, 4);
  const dealsByTag = products.filter((p) => p.collections.includes('todays-deal') || p.originalPrice > p.price).slice(0, 4);
  const todaysDeals = dealsByTag.length > 0 ? dealsByTag : products.slice(0, 4);
  const bestByTag = products.filter((p) => p.collections.includes('best-seller')).slice(0, 4);
  const bestSellers = bestByTag.length > 0 ? bestByTag : products.slice(0, 4);
  const recentlyViewed = recentlyViewedIds
    .map((id) => products.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p))
    .slice(0, 4);

  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [newsletterFeedback, setNewsletterFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  const handleNewsletter = (e: FormEvent) => {
    e.preventDefault();
    const res = subscribeNewsletter(newsletterEmail);
    setNewsletterFeedback(res);
    if (res.ok) setNewsletterEmail('');
  };

  return (
    <div className="space-y-16 pb-16">
      {/* Hero Banner — full-bleed right image */}
      <section className="relative overflow-hidden bg-[#111827]">
        <div className="grid grid-cols-1 items-stretch lg:grid-cols-12">
          <div className="flex flex-col justify-center px-4 py-14 sm:px-6 lg:col-span-5 lg:py-20 lg:pl-[max(2rem,calc((100vw-80rem)/2+2rem))] lg:pr-10">
            <p className="text-sm font-semibold text-[#FDBA74]">Shop Anything, Anywhere</p>
            <h1 className="mt-3 font-heading text-4xl font-bold leading-tight tracking-tight text-white sm:text-5xl">
              Everyday essentials, thoughtfully picked.
            </h1>
            <p className="mt-4 max-w-md text-base leading-relaxed text-gray-300">
              Discover electronics, apparel, sneakers, skincare, kitchen tools, toys, and daily carry
              goods with transparent delivery timelines and clear COD eligibility.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => navigate('/products')}
                className="inline-flex items-center gap-2 rounded-lg bg-[#7C3AED] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#6D28D9]"
              >
                <span>Shop All Products</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => navigate('/products?collection=todays-deal')}
                className="inline-flex items-center gap-2 rounded-lg border border-gray-600 bg-transparent px-6 py-3 text-sm font-semibold text-white transition-colors hover:border-[#F97316] hover:text-[#FDBA74]"
              >
                Explore Today&apos;s Deals
              </button>
            </div>
          </div>

          <div className="relative min-h-[260px] sm:min-h-[340px] lg:col-span-7 lg:min-h-[480px]">
            <img
              src={HERO_BANNER_IMAGE}
              alt="Curated SKART collection featuring sneakers, wireless headphones, skincare serum, and ceramic travel tumbler"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover object-center"
            />
            <div
              className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#111827] via-[#111827]/25 to-transparent lg:w-1/3"
              aria-hidden="true"
            />
          </div>
        </div>
      </section>

      {/* Value Props Strip */}
      <section aria-label="Shopping highlights" className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-6 border-y border-gray-200 py-6 sm:grid-cols-3">
          <div className="flex items-start gap-3">
            <Truck className="mt-0.5 h-5 w-5 shrink-0 text-[#7C3AED]" aria-hidden="true" />
            <div>
              <h2 className="font-heading text-sm font-semibold text-[#111827]">Transparent shipping costs</h2>
              <p className="mt-0.5 text-xs text-gray-600">Shipping charges depend on the fulfilment partner and are confirmed before checkout.</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#7C3AED]" aria-hidden="true" />
            <div>
              <h2 className="font-heading text-sm font-semibold text-[#111827]">Honest COD eligibility</h2>
              <p className="mt-0.5 text-xs text-gray-600">Cash on Delivery appears only for verified domestic suppliers and eligible PIN codes.</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <RotateCcw className="mt-0.5 h-5 w-5 shrink-0 text-[#7C3AED]" aria-hidden="true" />
            <div>
              <h2 className="font-heading text-sm font-semibold text-[#111827]">Clear return windows</h2>
              <p className="mt-0.5 text-xs text-gray-600">7 to 14-day return eligibility listed on every product detail page.</p>
            </div>
          </div>
        </div>
      </section>

      {/* Shop by Category */}
      <section aria-labelledby="heading-categories" className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-6 flex items-end justify-between gap-4">
          <div>
            <h2 id="heading-categories" className="font-heading text-2xl font-bold text-[#111827] sm:text-3xl">
              Shop by Category
            </h2>
            <p className="mt-1 text-sm text-gray-600">Explore all seven departments curated for daily living.</p>
          </div>
          <a
            href="/products"
            onClick={(e) => {
              e.preventDefault();
              navigate('/products');
            }}
            className="whitespace-nowrap shrink-0 text-sm font-semibold text-[#7C3AED] hover:text-[#6D28D9]"
          >
            View all
          </a>
        </div>
        {catalogLoading ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4" aria-busy="true">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-44 animate-pulse rounded-xl border border-gray-200 bg-white" />
            ))}
          </div>
        ) : categories.length === 0 ? (
          <div className="rounded-xl border border-gray-200 bg-white px-6 py-12 text-center">
            <h3 className="font-heading text-lg font-semibold text-[#111827]">
              No categories available yet.
            </h3>
            <p className="mt-1.5 text-sm text-gray-600">
              Categories will appear here when they are published to the catalogue.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {categories.map((cat) => (
              <CategoryCard key={cat.slug} category={cat} />
            ))}
            <a
              href="/products"
              onClick={(e) => {
                e.preventDefault();
                navigate('/products');
              }}
              className="group flex flex-col justify-between overflow-hidden rounded-xl border border-[#111827] bg-[#111827] p-5 text-white transition-transform duration-200 hover:-translate-y-0.5 hover:shadow-md"
            >
              <div>
                <p className="text-xs font-semibold text-[#FDBA74]">
                  SKART Catalogue
                </p>
                <h3 className="mt-2 font-heading text-xl font-bold leading-snug">
                  {products.length > 0
                    ? `Explore all ${products.length} ${products.length === 1 ? 'product' : 'products'}`
                    : 'Browse our catalogue'}
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-gray-300">
                  Discover published products with clear pricing and delivery timelines.
                </p>
              </div>
              <div className="mt-6 flex items-center justify-between text-sm font-semibold text-[#C4B5FD]">
                <span>Browse Catalog</span>
                <ArrowRight
                  className="h-4 w-4 transition-transform group-hover:translate-x-1"
                  aria-hidden="true"
                />
              </div>
            </a>
          </div>
        )}
      </section>

      {/* Trending Products */}
      <section aria-labelledby="heading-trending" className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-6 flex items-end justify-between gap-4">
          <div>
            <h2 id="heading-trending" className="font-heading text-2xl font-bold text-[#111827] sm:text-3xl">
              Trending Products
            </h2>
            <p className="mt-1 text-sm text-gray-600">Popular picks across audio, fashion, footwear, and wearables.</p>
          </div>
          <a
            href="/products?collection=trending"
            onClick={(e) => {
              e.preventDefault();
              navigate('/products?collection=trending');
            }}
            className="whitespace-nowrap shrink-0 text-sm font-semibold text-[#7C3AED] hover:text-[#6D28D9]"
          >
            See trending
          </a>
        </div>
        {catalogLoading ? (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-80 animate-pulse rounded-xl border border-gray-200 bg-white" />
            ))}
          </div>
        ) : products.length === 0 ? (
          <div className="rounded-xl border border-gray-200 bg-white px-6 py-16 text-center">
            <h3 className="font-heading text-xl font-semibold text-[#111827]">
              No products available yet.
            </h3>
            <p className="mx-auto mt-2 max-w-md text-sm text-gray-600">
              Products will appear here when they are added to the catalogue.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {trending.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        )}
      </section>

      {/* Today's Deals */}
      {todaysDeals.length > 0 && (
        <section aria-labelledby="heading-deals" className="bg-white py-14">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mb-6 flex items-end justify-between gap-4">
              <div>
                <h2 id="heading-deals" className="font-heading text-2xl font-bold text-[#111827] sm:text-3xl">
                  Today&apos;s Deals
                </h2>
                <p className="mt-1 text-sm text-gray-600">Value highlights across published favorites.</p>
              </div>
              <a
                href="/products?collection=todays-deal"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/products?collection=todays-deal');
                }}
                className="whitespace-nowrap shrink-0 text-sm font-semibold text-[#F97316] hover:text-[#EA580C]"
              >
                Browse deals
              </a>
            </div>
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {todaysDeals.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Best Sellers */}
      {bestSellers.length > 0 && (
        <section aria-labelledby="heading-bestsellers" className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-6 flex items-end justify-between gap-4">
            <div>
              <h2 id="heading-bestsellers" className="font-heading text-2xl font-bold text-[#111827] sm:text-3xl">
                Best Sellers
              </h2>
              <p className="mt-1 text-sm text-gray-600">Popular items loved by SKART shoppers.</p>
            </div>
            <a
              href="/products?collection=best-seller"
              onClick={(e) => {
                e.preventDefault();
                navigate('/products?collection=best-seller');
              }}
              className="whitespace-nowrap shrink-0 text-sm font-semibold text-[#7C3AED] hover:text-[#6D28D9]"
            >
              All best sellers
            </a>
          </div>
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {bestSellers.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        </section>
      )}

      {/* Recently Viewed */}
      {recentlyViewed.length > 0 && (
        <section aria-labelledby="heading-recent" className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-6">
            <h2 id="heading-recent" className="font-heading text-2xl font-bold text-[#111827]">
              Recently Viewed
            </h2>
            <p className="mt-1 text-sm text-gray-600">Pick up right where you left off.</p>
          </div>
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {recentlyViewed.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        </section>
      )}

      {/* Newsletter Section */}
      <section aria-labelledby="heading-newsletter" className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="rounded-2xl border border-gray-200 bg-white px-6 py-12 text-center sm:px-12">
          <h2 id="heading-newsletter" className="font-heading text-2xl font-bold text-[#111827] sm:text-3xl">
            Stay ahead of new drops
          </h2>
          <p className="mx-auto mt-2 max-w-xl text-sm text-gray-600">
            Receive quiet weekly notes on restocks, curated arrivals, and seasonal offers. No spam, unsubscribe anytime.
          </p>
          <form onSubmit={handleNewsletter} className="mx-auto mt-6 flex max-w-md flex-col gap-3 sm:flex-row">
            <label htmlFor="newsletter-email" className="sr-only">
              Email address
            </label>
            <input
              id="newsletter-email"
              type="email"
              required
              value={newsletterEmail}
              onChange={(e) => setNewsletterEmail(e.target.value)}
              placeholder="you@example.com"
              className="flex-1 rounded-lg border border-gray-300 bg-[#F9FAFB] px-4 py-3 text-sm text-[#111827] focus:border-[#7C3AED] focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              className="whitespace-nowrap shrink-0 rounded-lg bg-[#7C3AED] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#6D28D9]"
            >
              Subscribe
            </button>
          </form>
          {newsletterFeedback && (
            <p
              role="status"
              className={`mt-3 inline-flex items-center gap-1.5 text-sm font-medium ${
                newsletterFeedback.ok ? 'text-emerald-700' : 'text-red-600'
              }`}
            >
              {newsletterFeedback.ok && <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
              {newsletterFeedback.message}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
