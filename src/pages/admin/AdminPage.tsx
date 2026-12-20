import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  BadgeIndianRupee,
  CreditCard,
  FolderKanban,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Package,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Truck,
  X,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { auth } from '../../lib/firebase';
import {
  fetchAdminDashboardData,
  type AdminDashboardSnapshot,
} from '../../services/adminService';
import { invokeCjBackend } from '../../services/cjApiTransport';
import {
  formatAdminHeaderApiBadge,
  type CjLiveDiagnosticsSnapshot,
} from '../../services/suppliers/cjDiagnostics';
import type { AdminSection } from '../../types/admin';
import { DEFAULT_CATEGORIES_SEED, DEFAULT_STOREFRONT_SETTINGS } from '../../utils/adminMetrics';
import {
  clearCachedAdminPricingRules,
  createDefaultAdminPricingRules,
} from '../../utils/pricingRules';
import { DEFAULT_ADMIN_COD_SETTINGS } from '../../data/shippingAndCod';
import { DEFAULT_SHIPPING_CONFIG_SETTINGS } from '../../services/shipping/shippingEngine';
import { AdminCategories } from './AdminCategories';
import { AdminCod } from './AdminCod';
import { AdminOrders } from './AdminOrders';
import { AdminOverview } from './AdminOverview';
import { AdminPayments } from './AdminPayments';
import { AdminPricing } from './AdminPricing';
import { AdminProducts } from './AdminProducts';
import { AdminSettings } from './AdminSettings';
import { AdminSuppliers } from './AdminSuppliers';

const NAV_ITEMS: Array<{
  id: AdminSection;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'overview', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'products', label: 'Products', icon: Package },
  { id: 'categories', label: 'Categories', icon: FolderKanban },
  { id: 'suppliers', label: 'Suppliers', icon: Truck },
  { id: 'orders', label: 'Orders', icon: ShoppingCart },
  { id: 'payments', label: 'Payments', icon: CreditCard },
  { id: 'pricing', label: 'Pricing & Margins', icon: BadgeIndianRupee },
  { id: 'cod', label: 'COD Controls', icon: ShieldCheck },
  { id: 'settings', label: 'Store Settings', icon: Settings },
];

const EMPTY_SNAPSHOT: AdminDashboardSnapshot = {
  products: [],
  productVariants: [],
  categories: [],
  customers: [],
  orders: [],
  suppliers: [],
  supplierProducts: [],
  supplierCredentials: [],
  productSupplierMappings: [],
  inventory: [],
  supplierOrders: [],
  apiLogs: [],
  cjSyncMeta: null,
  supplierCategories: [],
  supplierShippingQuotes: [],
  shippingMethods: [],
  pincodeRules: [],
  codSettings: DEFAULT_ADMIN_COD_SETTINGS,
  shippingConfig: DEFAULT_SHIPPING_CONFIG_SETTINGS,
  storeSettings: DEFAULT_STOREFRONT_SETTINGS,
  pricingRules: createDefaultAdminPricingRules(''),
  pricingRulesExists: false,
  errors: [],
  loadedAt: '',
};

export function AdminPage() {
  const {
    firebaseUser,
    authReady,
    isFirebaseAdmin,
    pathname,
    signInWithGoogle,
    loginWithEmail,
    signOutUser,
    refreshCatalog,
    refreshShippingConfig,
    showToast,
    navigate,
  } = useStore();

  const [section, setSection] = useState<AdminSection>(() => {
    const clean = pathname.replace(/\/+$/, '');
    const sub = clean.startsWith('/admin/') ? clean.slice('/admin/'.length) : '';
    const match = NAV_ITEMS.find((i) => i.id === sub);
    return match ? match.id : 'overview';
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [data, setData] = useState<AdminDashboardSnapshot>(EMPTY_SNAPSHOT);
  const [loadingData, setLoadingData] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [cjDiagnostics, setCjDiagnostics] = useState<CjLiveDiagnosticsSnapshot | null>(null);

  // Admin Login Form
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  const loadCjDiagnostics = useCallback(async () => {
    if (!firebaseUser || !isFirebaseAdmin) return;
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) return;
      const diag = await invokeCjBackend<CjLiveDiagnosticsSnapshot>({
        functionName: 'cjGetStatusAdmin',
        expressPath: '/api/cj/status',
        expressMethod: 'GET',
        idToken,
      });
      if (diag && typeof diag.liveProductApisStatusLabel === 'string') {
        setCjDiagnostics(diag);
      }
    } catch {
      // Non-fatal: keep existing state or show checking/unavailable without crashing admin shell
    }
  }, [firebaseUser, isFirebaseAdmin]);

  const loadData = useCallback(async () => {
    if (!firebaseUser || !isFirebaseAdmin) return;
    setLoadingData(true);
    setLoadError('');
    try {
      const [snapshot] = await Promise.all([
        fetchAdminDashboardData(),
        loadCjDiagnostics(),
      ]);
      setData(snapshot);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load admin data from Firestore.');
    } finally {
      setLoadingData(false);
    }
  }, [firebaseUser, isFirebaseAdmin, loadCjDiagnostics]);

  useEffect(() => {
    if (firebaseUser && isFirebaseAdmin) {
      void loadData();
    } else {
      setData(EMPTY_SNAPSHOT);
      setCjDiagnostics(null);
      clearCachedAdminPricingRules();
    }
  }, [firebaseUser, isFirebaseAdmin, loadData]);

  const handleChanged = useCallback(async () => {
    await Promise.all([loadData(), refreshCatalog(), refreshShippingConfig()]);
  }, [loadData, refreshCatalog, refreshShippingConfig]);

  const handleEmailSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthBusy(true);
    const res = await loginWithEmail(email, password);
    setAuthBusy(false);
    if (!res.ok) setAuthError(res.error ?? 'Could not sign in.');
  };

  const handleGoogleSignIn = async () => {
    setAuthError('');
    setAuthBusy(true);
    const res = await signInWithGoogle();
    setAuthBusy(false);
    if (!res.ok) setAuthError(res.error ?? 'Google sign-in failed.');
  };

  // 1. Checking session
  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F3F4F6] px-4">
        <p className="text-sm font-medium text-gray-600">Verifying administrator session…</p>
      </div>
    );
  }

  // 2. Unauthenticated -> Dedicated Admin Sign-In
  if (!firebaseUser) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#F3F4F6] px-4 py-12">
        <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="font-heading text-2xl font-extrabold tracking-tight text-[#111827]">
              S<span className="text-[#7C3AED]">KART</span>{' '}
              <span className="text-sm font-semibold text-gray-500">Admin</span>
            </span>
            <Lock className="h-5 w-5 text-[#7C3AED]" aria-hidden="true" />
          </div>

          <h1 className="mt-5 font-heading text-xl font-bold text-[#111827]">
            Administrator Sign In
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-gray-600">
            Protected route. Only verified administrator accounts authorized by Firestore security rules can access SKART operations.
          </p>

          <button
            type="button"
            disabled={authBusy}
            onClick={() => void handleGoogleSignIn()}
            className="mt-5 flex w-full items-center justify-center gap-3 rounded-lg bg-[#111827] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-60"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-xs font-bold text-[#111827]">
              G
            </span>
            <span>Continue with Google</span>
          </button>

          <div className="my-5 flex items-center gap-3">
            <span className="h-px flex-1 bg-gray-200" />
            <span className="text-[11px] font-medium text-gray-400">OR EMAIL LOGIN</span>
            <span className="h-px flex-1 bg-gray-200" />
          </div>

          {authError && (
            <p role="alert" className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {authError}
            </p>
          )}

          <form onSubmit={(e) => void handleEmailSignIn(e)} className="space-y-4">
            <div>
              <label htmlFor="admin-email" className="block text-xs font-semibold text-[#111827]">
                Admin Email
              </label>
              <input
                id="admin-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@example.com"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="admin-pass" className="block text-xs font-semibold text-[#111827]">
                Password
              </label>
              <input
                id="admin-pass"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={authBusy}
              className="w-full rounded-lg bg-[#7C3AED] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
            >
              {authBusy ? 'Signing in…' : 'Sign In to Admin'}
            </button>
          </form>

          <p className="mt-4 rounded-xl bg-[#F3F4F6] p-3 text-[11px] leading-relaxed text-gray-600">
            Email/Password login requires enabling the Email/Password provider in Firebase Console. Customers cannot elevate their own role.
          </p>

          <button
            type="button"
            onClick={() => navigate('/')}
            className="mt-4 inline-flex w-full items-center justify-center gap-1.5 text-xs font-semibold text-gray-600 hover:text-[#111827]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Storefront
          </button>
        </div>
      </div>
    );
  }

  // 3. Authenticated but NOT a verified admin -> Access Denied
  if (!isFirebaseAdmin) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#F3F4F6] px-4 py-12">
        <div className="w-full max-w-md rounded-2xl border border-red-200 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 text-red-600">
            <ShieldAlert className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="mt-4 font-heading text-xl font-bold text-[#111827]">
            Access Denied — Admin Only
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-gray-600">
            Signed in as <span className="font-semibold text-[#111827]">{firebaseUser.email}</span>
            {!firebaseUser.emailVerified ? ' (email not verified)' : ''}. This account does not have verified administrator privileges.
          </p>
          <p className="mt-2 text-xs text-gray-500">
            Admin permissions are enforced strictly by Firestore security rules and Cloud Functions. Customer accounts cannot grant themselves admin access.
          </p>
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="rounded-lg bg-[#111827] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#7C3AED]"
            >
              Back to Storefront
            </button>
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="rounded-lg border border-gray-300 bg-white px-5 py-2.5 text-sm font-semibold text-[#111827] hover:bg-gray-50"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 4. Verified Admin Shell
  const activeNav = NAV_ITEMS.find((i) => i.id === section) ?? NAV_ITEMS[0];

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col bg-[#111827] text-gray-300">
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
        <button
          type="button"
          onClick={() => setSection('overview')}
          className="font-heading text-xl font-extrabold tracking-tight text-white"
        >
          S<span className="text-[#A78BFA]">KART</span>{' '}
          <span className="text-xs font-semibold text-gray-400">Admin</span>
        </button>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="rounded-lg p-1 text-gray-400 hover:bg-white/10 lg:hidden"
          aria-label="Close sidebar"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Admin sections">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSection(item.id);
                setSidebarOpen(false);
              }}
              className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-medium transition-colors ${
                active
                  ? 'bg-[#7C3AED] text-white'
                  : 'text-gray-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="border-t border-white/10 p-4 text-xs">
        <p className="truncate font-semibold text-white">{firebaseUser.displayName || 'Admin'}</p>
        <p className="truncate text-gray-400">{firebaseUser.email}</p>
        <div className="mt-3 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-white/10 px-3 py-2 font-semibold text-white hover:bg-white/20"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Storefront
          </button>
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 px-3 py-2 font-semibold text-gray-200 hover:bg-white/10"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );

  const effectiveCategories =
    data.categories.length > 0
      ? data.categories
      : DEFAULT_CATEGORIES_SEED.map((c) => ({ ...c, image: '', artworkKey: '', isActive: true, updatedAtIso: '' }));

  return (
    <div className="flex min-h-screen bg-[#F3F4F6] text-[#111827]">
      {/* Desktop Sidebar */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 lg:block">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={() => setSidebarOpen(false)} />
          <div className="relative z-10 h-full w-64">{renderSidebarContent()}</div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-gray-200 bg-white px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open admin menu"
              className="rounded-lg p-2 text-[#111827] hover:bg-gray-100 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="font-heading text-base font-bold text-[#111827]">
              {activeNav.label}
            </span>
          </div>
          <span
            data-testid="admin-header-api-status"
            className={`text-xs font-semibold ${
              (() => {
                const badge = formatAdminHeaderApiBadge(cjDiagnostics);
                return badge.tone === 'ready'
                  ? 'text-emerald-700'
                  : badge.tone === 'error'
                    ? 'text-red-700'
                    : 'text-amber-700';
              })()
            }`}
          >
            {formatAdminHeaderApiBadge(cjDiagnostics).text}
          </span>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 lg:p-8">
          {loadError && (
            <div role="alert" className="mb-6 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
              {loadError}
            </div>
          )}

          {loadingData && !data.loadedAt ? (
            <div className="rounded-2xl border border-gray-200 bg-white p-12 text-center">
              <p className="text-sm font-medium text-gray-600">
                Loading SKART operations from Cloud Firestore…
              </p>
            </div>
          ) : (
            <>
              {section === 'overview' && (
                <AdminOverview
                  data={data}
                  cjDiagnostics={cjDiagnostics}
                  onRefresh={() => void loadData()}
                  onNavigateSection={setSection}
                />
              )}
              {section === 'products' && (
                <AdminProducts
                  products={data.products}
                  productVariants={data.productVariants}
                  supplierProducts={data.supplierProducts}
                  productSupplierMappings={data.productSupplierMappings}
                  categories={data.categories}
                  suppliers={data.suppliers}
                  cjDiagnostics={cjDiagnostics}
                  pricingRulesExists={data.pricingRulesExists}
                  onChanged={handleChanged}
                  onNotify={(msg, tone) => showToast(msg, tone)}
                />
              )}
              {section === 'categories' && (
                <AdminCategories
                  categories={data.categories}
                  onChanged={handleChanged}
                  onNotify={(msg, tone) => showToast(msg, tone)}
                />
              )}
              {section === 'suppliers' && (
                <AdminSuppliers
                  suppliers={data.suppliers}
                  supplierProducts={data.supplierProducts}
                  supplierCredentials={data.supplierCredentials}
                  productSupplierMappings={data.productSupplierMappings}
                  productVariants={data.productVariants}
                  inventory={data.inventory}
                  supplierOrders={data.supplierOrders}
                  apiLogs={data.apiLogs}
                  cjSyncMeta={data.cjSyncMeta}
                  cjDiagnostics={cjDiagnostics}
                  onDiagnosticsUpdated={setCjDiagnostics}
                  supplierCategories={data.supplierCategories}
                  supplierShippingQuotes={data.supplierShippingQuotes}
                  skartCategories={data.categories}
                  shippingMethods={data.shippingMethods}
                  pincodeRules={data.pincodeRules}
                  products={data.products}
                  onChanged={handleChanged}
                  onNotify={(msg, tone) => showToast(msg, tone)}
                />
              )}
              {section === 'orders' && (
                <AdminOrders
                  orders={data.orders}
                  onChanged={handleChanged}
                  onNotify={(msg, tone) => showToast(msg, tone)}
                />
              )}
              {section === 'payments' && (
                <AdminPayments
                  onNotify={(msg, tone) => showToast(msg, tone)}
                />
              )}
              {section === 'pricing' && (
                <AdminPricing
                  products={data.products}
                  supplierProducts={data.supplierProducts}
                  pricingRules={data.pricingRules}
                  pricingRulesExists={data.pricingRulesExists}
                  onChanged={handleChanged}
                  onNotify={(msg, tone) => showToast(msg, tone)}
                />
              )}
              {section === 'cod' && (
                <AdminCod
                  codSettings={data.codSettings}
                  shippingConfig={data.shippingConfig}
                  categories={effectiveCategories}
                  suppliers={data.suppliers}
                  products={data.products}
                  shippingMethods={data.shippingMethods}
                  pincodeRules={data.pincodeRules}
                  onChanged={handleChanged}
                  onNotify={(msg, tone) => showToast(msg, tone)}
                />
              )}
              {section === 'settings' && (
                <AdminSettings
                  settings={data.storeSettings}
                  onChanged={handleChanged}
                  onNotify={(msg, tone) => showToast(msg, tone)}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
