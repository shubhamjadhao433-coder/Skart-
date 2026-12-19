import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { StoreProvider, useStore } from './context/StoreContext';
import { AccountPage } from './pages/AccountPage';
import { AdminPage } from './pages/admin/AdminPage';
import { CartPage } from './pages/CartPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { HomePage } from './pages/HomePage';
import {
  AboutPage,
  ContactPage,
  PrivacyPolicyPage,
  ReturnRefundPolicyPage,
  ShippingPolicyPage,
  TermsPage,
} from './pages/InfoPages';
import { ProductDetailPage } from './pages/ProductDetailPage';
import { ProductListingPage } from './pages/ProductListingPage';
import { TrackOrderPage } from './pages/TrackOrderPage';
import { WishlistPage } from './pages/WishlistPage';

function ToastViewport() {
  const { toast, dismissToast, navigate } = useStore();
  if (!toast) return null;

  const Icon =
    toast.tone === 'success' ? CheckCircle2 : toast.tone === 'error' ? XCircle : Info;
  const accent =
    toast.tone === 'success'
      ? 'text-emerald-400'
      : toast.tone === 'error'
        ? 'text-red-400'
        : 'text-[#A78BFA]';

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 flex max-w-sm items-center gap-3 rounded-xl bg-[#111827] px-4 py-3 text-sm text-white shadow-xl"
    >
      <Icon className={`h-4 w-4 shrink-0 ${accent}`} aria-hidden="true" />
      <span className="flex-1 text-xs leading-snug sm:text-sm">{toast.text}</span>
      {toast.actionLabel && toast.actionHref && (
        <button
          type="button"
          onClick={() => {
            navigate(toast.actionHref!);
            dismissToast();
          }}
          className="whitespace-nowrap shrink-0 text-xs font-semibold text-[#FDBA74] underline-offset-2 hover:underline"
        >
          {toast.actionLabel}
        </button>
      )}
      <button
        type="button"
        onClick={dismissToast}
        aria-label="Dismiss notification"
        className="text-gray-400 hover:text-white"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

function RouterView() {
  const { pathname } = useStore();
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : '/';

  if (clean === '/') return <HomePage />;
  if (clean === '/products') return <ProductListingPage />;
  if (clean.startsWith('/products/')) {
    const slug = decodeURIComponent(clean.slice('/products/'.length));
    return <ProductDetailPage slug={slug} />;
  }
  if (clean === '/cart') return <CartPage />;
  if (clean === '/wishlist') return <WishlistPage />;
  if (clean === '/checkout') return <CheckoutPage />;
  if (clean === '/account') return <AccountPage />;
  if (clean === '/track-order') return <TrackOrderPage />;
  if (clean === '/about') return <AboutPage />;
  if (clean === '/contact') return <ContactPage />;
  if (clean === '/privacy-policy') return <PrivacyPolicyPage />;
  if (clean === '/terms') return <TermsPage />;
  if (clean === '/return-refund-policy') return <ReturnRefundPolicyPage />;
  if (clean === '/shipping-policy') return <ShippingPolicyPage />;

  return <HomePage />;
}

function AppShell() {
  const { pathname } = useStore();
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : '/';

  if (clean === '/admin' || clean.startsWith('/admin/')) {
    return (
      <>
        <AdminPage />
        <ToastViewport />
      </>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#F3F4F6] text-[#111827]">
      <Header />
      <main className="flex-1">
        <RouterView />
      </main>
      <Footer />
      <ToastViewport />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <StoreProvider>
        <AppShell />
      </StoreProvider>
    </ErrorBoundary>
  );
}
