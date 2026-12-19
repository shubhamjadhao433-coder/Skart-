import { useStore } from '../context/StoreContext';

export function Footer() {
  const { navigate, categories } = useStore();

  const linkClick = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    navigate(path);
  };

  return (
    <footer className="border-t border-gray-800 bg-[#111827] text-gray-300">
      <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-10 sm:grid-cols-2 lg:grid-cols-4">
          {/* Brand Column */}
          <div>
            <a
              href="/"
              onClick={linkClick('/')}
              className="font-heading text-2xl font-extrabold tracking-tight text-white"
            >
              S<span className="text-[#A78BFA]">KART</span>
            </a>
            <p className="mt-2 text-sm font-medium text-[#FDBA74]">Shop Anything, Anywhere</p>
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-gray-400">
              Curated everyday essentials across electronics, fashion, footwear, beauty, home, toys,
              and lifestyle goods.
            </p>
            <p className="mt-4 text-xs leading-relaxed text-gray-400">
              Demo catalog storefront. External supplier and payment integrations are optional and
              currently disabled — no real orders or payments are processed.
            </p>
          </div>

          {/* Categories */}
          <div>
            <h3 className="font-heading text-sm font-semibold text-white">Shop Categories</h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              {categories.map((cat) => (
                <li key={cat.slug}>
                  <a
                    href={`/products?category=${cat.slug}`}
                    onClick={linkClick(`/products?category=${cat.slug}`)}
                    className="text-gray-400 transition-colors hover:text-white"
                  >
                    {cat.name}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Customer Care */}
          <div>
            <h3 className="font-heading text-sm font-semibold text-white">Customer Support</h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              <li>
                <a href="/track-order" onClick={linkClick('/track-order')} className="text-gray-400 transition-colors hover:text-white">
                  Track Order
                </a>
              </li>
              <li>
                <a href="/account" onClick={linkClick('/account')} className="text-gray-400 transition-colors hover:text-white">
                  My Account
                </a>
              </li>
              <li>
                <a href="/wishlist" onClick={linkClick('/wishlist')} className="text-gray-400 transition-colors hover:text-white">
                  Wishlist
                </a>
              </li>
              <li>
                <a href="/shipping-policy" onClick={linkClick('/shipping-policy')} className="text-gray-400 transition-colors hover:text-white">
                  Shipping Policy
                </a>
              </li>
              <li>
                <a href="/return-refund-policy" onClick={linkClick('/return-refund-policy')} className="text-gray-400 transition-colors hover:text-white">
                  Return &amp; Refund Policy
                </a>
              </li>
            </ul>
          </div>

          {/* Company & Legal */}
          <div>
            <h3 className="font-heading text-sm font-semibold text-white">Company &amp; Legal</h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              <li>
                <a href="/about" onClick={linkClick('/about')} className="text-gray-400 transition-colors hover:text-white">
                  About Us
                </a>
              </li>
              <li>
                <a href="/contact" onClick={linkClick('/contact')} className="text-gray-400 transition-colors hover:text-white">
                  Contact Us
                </a>
              </li>
              <li>
                <a href="/privacy-policy" onClick={linkClick('/privacy-policy')} className="text-gray-400 transition-colors hover:text-white">
                  Privacy Policy
                </a>
              </li>
              <li>
                <a href="/terms" onClick={linkClick('/terms')} className="text-gray-400 transition-colors hover:text-white">
                  Terms &amp; Conditions
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col items-start justify-between gap-4 border-t border-gray-800 pt-6 text-xs text-gray-400 sm:flex-row sm:items-center">
          <p>&copy; {new Date().getFullYear()} SKART. All rights reserved.</p>
          <p>Demo products only — external supplier &amp; payment integrations are disabled until configured.</p>
        </div>
      </div>
    </footer>
  );
}
