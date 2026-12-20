import { FormEvent, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Heart,
  MapPin,
  Menu,
  Search,
  ShoppingBag,
  User,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';

export function Header() {
  const {
    navigate,
    pathname,
    searchQuery,
    location,
    locations,
    locationServiceability,
    setLocationById,
    setDeliveryPincode,
    cartCount,
    wishlistIds,
    currentUser,
    categories,
  } = useStore();
  const [term, setTerm] = useState('');
  const [pinDraft, setPinDraft] = useState(location.pincode);
  const [pinError, setPinError] = useState('');
  const [showLocations, setShowLocations] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const locRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setPinDraft(location.pincode);
    setPinError('');
  }, [location.pincode]);

  useEffect(() => {
    const params = new URLSearchParams(searchQuery);
    setTerm(params.get('q') ?? '');
  }, [searchQuery]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (locRef.current && !locRef.current.contains(e.target as Node)) {
        setShowLocations(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = term.trim();
    if (cleaned) {
      navigate(`/products?q=${encodeURIComponent(cleaned)}`);
    } else {
      navigate('/products');
    }
    setMobileMenuOpen(false);
  };

  const activeCategory = new URLSearchParams(searchQuery).get('category') ?? '';

  return (
    <header className="sticky top-0 z-40 border-b border-gray-200 bg-white/95 backdrop-blur-sm">
      {/* Main Row */}
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
        {/* Left: Brand Wordmark + Mobile Menu Button */}
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[#111827] hover:bg-gray-100 md:hidden"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>

          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
            className="font-heading whitespace-nowrap shrink-0 text-2xl font-extrabold tracking-tight text-[#111827]"
            aria-label="SKART Home"
          >
            S<span className="text-[#7C3AED]">KART</span>
          </a>
        </div>

        {/* Center: Search Bar (desktop) */}
        <form
          onSubmit={handleSearchSubmit}
          role="search"
          className="hidden flex-1 max-w-xl items-center md:flex"
        >
          <div className="relative flex w-full items-center">
            <label htmlFor="skart-desktop-search" className="sr-only">
              Search products, brands, and categories
            </label>
            <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-gray-400" aria-hidden="true" />
            <input
              id="skart-desktop-search"
              type="search"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="Search electronics, shoes, skincare, toys..."
              className="w-full rounded-l-lg border border-r-0 border-gray-300 bg-[#F9FAFB] py-2.5 pl-10 pr-4 text-sm text-[#111827] placeholder:text-gray-500 transition-colors focus:border-[#7C3AED] focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              className="whitespace-nowrap shrink-0 rounded-r-lg border border-[#7C3AED] bg-[#7C3AED] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#6D28D9]"
            >
              Search
            </button>
          </div>
        </form>

        {/* Right: Location Selector + Account + Wishlist + Cart */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          {/* Location Selector (desktop) */}
          <div className="relative hidden lg:block" ref={locRef}>
            <button
              type="button"
              onClick={() => setShowLocations((v) => !v)}
              aria-expanded={showLocations}
              aria-label={`Deliver to ${location.city} ${location.pincode}. Change location`}
              className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-gray-100 whitespace-nowrap shrink-0"
            >
              <MapPin className="h-4 w-4 shrink-0 text-[#7C3AED]" aria-hidden="true" />
              <span className="flex flex-col leading-tight">
                <span className="text-[11px] text-gray-500">Deliver to</span>
                <span className="font-semibold text-[#111827]">{location.city}</span>
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-gray-400" aria-hidden="true" />
            </button>

            {showLocations && (
              <div
                role="dialog"
                aria-label="Choose India delivery PIN code"
                className="absolute right-0 mt-2 w-76 rounded-xl border border-gray-200 bg-white p-3 shadow-lg"
              >
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const res = setDeliveryPincode(pinDraft);
                    if (!res.ok) {
                      setPinError(res.error || 'Enter a valid 6-digit Indian PIN code.');
                    } else {
                      setPinError('');
                      setShowLocations(false);
                    }
                  }}
                  className="mb-2 border-b border-gray-100 pb-3"
                >
                  <label
                    htmlFor="header-pincode-input"
                    className="block text-xs font-semibold text-[#111827]"
                  >
                    Enter any Indian PIN code
                  </label>
                  <div className="mt-1.5 flex gap-1.5">
                    <input
                      id="header-pincode-input"
                      data-testid="header-pincode-input"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={pinDraft}
                      onChange={(e) => {
                        setPinDraft(e.target.value.replace(/\D/g, '').slice(0, 6));
                        if (pinError) setPinError('');
                      }}
                      placeholder="e.g. 440001"
                      className="tabular-nums w-full rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm text-[#111827] focus:border-[#7C3AED] focus:outline-none"
                    />
                    <button
                      type="submit"
                      data-testid="header-pincode-apply"
                      className="shrink-0 rounded-lg bg-[#7C3AED] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#6D28D9]"
                    >
                      Apply
                    </button>
                  </div>
                  {pinError ? (
                    <p className="mt-1 text-[11px] text-red-600">{pinError}</p>
                  ) : (
                    <p
                      className={`mt-1 text-[11px] ${
                        locationServiceability.serviceable ? 'text-emerald-700' : 'text-red-600'
                      }`}
                    >
                      {location.pincode}: {locationServiceability.state}
                    </p>
                  )}
                </form>

                <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                  Quick city shortcuts
                </p>
                <ul className="max-h-52 overflow-y-auto">
                  {locations.map((loc) => {
                    const selected = loc.id === location.id;
                    return (
                      <li key={loc.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setLocationById(loc.id);
                            setShowLocations(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                            selected
                              ? 'bg-[#F5F3FF] font-semibold text-[#7C3AED]'
                              : 'text-[#111827] hover:bg-gray-100'
                          }`}
                        >
                          <span>
                            {loc.city}, {loc.state}
                          </span>
                          <span className="tabular-nums text-gray-500">{loc.pincode}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>

          <a
            href="/account"
            onClick={(e) => {
              e.preventDefault();
              navigate('/account');
            }}
            aria-label={currentUser ? `Account: ${currentUser.fullName}` : 'Login or Account'}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-[#111827] transition-colors hover:bg-gray-100 whitespace-nowrap shrink-0"
          >
            <User className="h-5 w-5 text-gray-700" aria-hidden="true" />
            <span className="hidden sm:inline">
              {currentUser ? currentUser.fullName.split(' ')[0] : 'Account'}
            </span>
          </a>

          <a
            href="/wishlist"
            onClick={(e) => {
              e.preventDefault();
              navigate('/wishlist');
            }}
            aria-label={`Wishlist (${wishlistIds.length} items)`}
            className="relative inline-flex h-10 w-10 items-center justify-center rounded-lg text-[#111827] transition-colors hover:bg-gray-100 shrink-0"
          >
            <Heart className="h-5 w-5 text-gray-700" aria-hidden="true" />
            {wishlistIds.length > 0 && (
              <span className="tabular-nums absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#F97316] px-1 text-[10px] font-bold text-white">
                {wishlistIds.length}
              </span>
            )}
          </a>

          <a
            href="/cart"
            onClick={(e) => {
              e.preventDefault();
              navigate('/cart');
            }}
            aria-label={`Shopping cart (${cartCount} items)`}
            className="relative inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#111827] px-3 text-sm font-semibold text-white transition-colors hover:bg-[#7C3AED] whitespace-nowrap shrink-0"
          >
            <ShoppingBag className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Cart</span>
            <span
              data-testid="header-cart-count"
              className="tabular-nums inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-white/20 px-1.5 text-xs font-semibold text-white"
            >
              {cartCount}
            </span>
          </a>
        </div>
      </div>

      {/* Category Navigation Bar (desktop) */}
      <nav
        aria-label="Product categories"
        className="hidden border-t border-gray-100 bg-white md:block"
      >
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-6 px-4 sm:px-6 lg:px-8">
          <div className="no-scrollbar flex items-center gap-6 overflow-x-auto py-2.5 text-sm font-medium text-gray-600">
            <a
              href="/products"
              onClick={(e) => {
                e.preventDefault();
                navigate('/products');
              }}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#7C3AED] ${
                pathname === '/products' && !activeCategory ? 'font-semibold text-[#7C3AED]' : ''
              }`}
            >
              All Products
            </a>
            {categories.map((cat) => (
              <a
                key={cat.slug}
                href={`/products?category=${cat.slug}`}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(`/products?category=${cat.slug}`);
                }}
                className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#7C3AED] ${
                  activeCategory === cat.slug ? 'font-semibold text-[#7C3AED]' : ''
                }`}
              >
                {cat.name}
              </a>
            ))}
          </div>

          <div className="flex shrink-0 items-center gap-5 py-2.5 text-sm">
            <a
              href="/products?collection=todays-deal"
              onClick={(e) => {
                e.preventDefault();
                navigate('/products?collection=todays-deal');
              }}
              className="whitespace-nowrap shrink-0 font-semibold text-[#F97316] transition-colors hover:text-[#EA580C]"
            >
              Today&apos;s Deals
            </a>
            <a
              href="/track-order"
              onClick={(e) => {
                e.preventDefault();
                navigate('/track-order');
              }}
              className="whitespace-nowrap shrink-0 font-medium text-gray-600 transition-colors hover:text-[#111827]"
            >
              Track Order
            </a>
          </div>
        </div>
      </nav>

      {/* Mobile Drawer Menu */}
      {mobileMenuOpen && (
        <div className="border-t border-gray-200 bg-white px-4 pb-5 pt-4 md:hidden">
          <form onSubmit={handleSearchSubmit} className="mb-4 flex gap-2">
            <label htmlFor="skart-mobile-search" className="sr-only">
              Search products
            </label>
            <input
              id="skart-mobile-search"
              type="search"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="Search SKART..."
              className="w-full rounded-lg border border-gray-300 bg-[#F9FAFB] px-3.5 py-2.5 text-sm text-[#111827]"
            />
            <button
              type="submit"
              className="whitespace-nowrap shrink-0 rounded-lg bg-[#7C3AED] px-4 py-2.5 text-sm font-semibold text-white"
            >
              Go
            </button>
          </form>

          <div className="mb-4 rounded-lg bg-[#F3F4F6] px-3 py-2.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const res = setDeliveryPincode(pinDraft);
                if (!res.ok) {
                  setPinError(res.error || 'Enter a valid 6-digit Indian PIN code.');
                } else {
                  setPinError('');
                }
              }}
              className="flex items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2 text-sm text-[#111827]">
                <MapPin className="h-4 w-4 shrink-0 text-[#7C3AED]" aria-hidden="true" />
                <label htmlFor="mobile-pin-input" className="font-medium">
                  PIN
                </label>
              </div>
              <input
                id="mobile-pin-input"
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={pinDraft}
                onChange={(e) => {
                  setPinDraft(e.target.value.replace(/\D/g, '').slice(0, 6));
                  if (pinError) setPinError('');
                }}
                placeholder="6-digit PIN"
                className="tabular-nums w-28 rounded-md border border-gray-300 bg-white px-2.5 py-1 text-sm font-medium text-[#111827]"
              />
              <button
                type="submit"
                className="rounded-md bg-[#7C3AED] px-2.5 py-1 text-xs font-semibold text-white"
              >
                Check
              </button>
            </form>
            {pinError && <p className="mt-1 text-xs text-red-600">{pinError}</p>}
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-sm">
            <button
              type="button"
              onClick={() => {
                navigate('/products');
                setMobileMenuOpen(false);
              }}
              className="rounded-lg px-3 py-2.5 text-left font-medium text-[#111827] hover:bg-gray-100"
            >
              All Products
            </button>
            {categories.map((cat) => (
              <button
                key={cat.slug}
                type="button"
                onClick={() => {
                  navigate(`/products?category=${cat.slug}`);
                  setMobileMenuOpen(false);
                }}
                className="rounded-lg px-3 py-2.5 text-left font-medium text-gray-700 hover:bg-gray-100"
              >
                {cat.name}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                navigate('/products?collection=todays-deal');
                setMobileMenuOpen(false);
              }}
              className="rounded-lg px-3 py-2.5 text-left font-semibold text-[#F97316] hover:bg-orange-50"
            >
              Today&apos;s Deals
            </button>
            <button
              type="button"
              onClick={() => {
                navigate('/track-order');
                setMobileMenuOpen(false);
              }}
              className="rounded-lg px-3 py-2.5 text-left font-medium text-gray-700 hover:bg-gray-100"
            >
              Track Order
            </button>
          </div>
        </div>
      )}
    </header>
  );
}
