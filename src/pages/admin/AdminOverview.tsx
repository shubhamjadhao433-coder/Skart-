import {
  AlertCircle,
  Clock,
  Database,
  FolderKanban,
  IndianRupee,
  Package,
  PackageCheck,
  RefreshCw,
  ShoppingCart,
  Users,
  XCircle,
} from 'lucide-react';
import type { AdminDashboardSnapshot } from '../../services/adminService';
import type { CjLiveDiagnosticsSnapshot } from '../../services/suppliers/cjDiagnostics';
import { getFrontendIntegrationStatuses } from '../../services/suppliers/integrationStatus';
import type { AdminSection } from '../../types/admin';
import { computeDashboardMetrics } from '../../utils/adminMetrics';
import { formatInr } from '../../utils/commerce';

interface AdminOverviewProps {
  data: AdminDashboardSnapshot;
  cjDiagnostics?: CjLiveDiagnosticsSnapshot | null;
  onRefresh: () => void;
  onNavigateSection: (section: AdminSection) => void;
}

export function AdminOverview({
  data,
  cjDiagnostics,
  onRefresh,
  onNavigateSection,
}: AdminOverviewProps) {
  const metrics = computeDashboardMetrics(data);
  const integrations = getFrontendIntegrationStatuses();
  const cjStatusLabel = cjDiagnostics
    ? cjDiagnostics.liveProductApisStatusLabel
    : data.cjSyncMeta?.connectionStatus === 'Connected' || data.cjSyncMeta?.connectionStatus === 'connected'
      ? 'Authentication Connected'
      : data.cjSyncMeta?.connectionStatus === 'Authentication Failed' || data.cjSyncMeta?.connectionStatus === 'auth_failed'
        ? 'API Request Failed'
        : 'Configuration Missing';
  const hasNoCatalogData = data.products.length === 0 && data.categories.length === 0;

  const cards = [
    {
      label: 'Total Products',
      value: String(metrics.totalProducts),
      sub: `${metrics.activeProducts} active in catalog`,
      icon: Package,
      accent: 'text-[#7C3AED] bg-[#F5F3FF]',
    },
    {
      label: 'Active Products',
      value: String(metrics.activeProducts),
      sub: `${metrics.totalProducts - metrics.activeProducts} hidden or draft`,
      icon: PackageCheck,
      accent: 'text-emerald-700 bg-emerald-50',
    },
    {
      label: 'Total Categories',
      value: String(metrics.totalCategories),
      sub: `${data.categories.filter((c) => c.isActive).length} visible to shoppers`,
      icon: FolderKanban,
      accent: 'text-[#7C3AED] bg-[#F5F3FF]',
    },
    {
      label: 'Total Customers',
      value: String(metrics.totalCustomers),
      sub: 'Verified & registered customer docs',
      icon: Users,
      accent: 'text-[#111827] bg-gray-100',
    },
    {
      label: 'Total Orders',
      value: String(metrics.totalOrders),
      sub: 'All Firestore order records',
      icon: ShoppingCart,
      accent: 'text-[#F97316] bg-orange-50',
    },
    {
      label: 'Pending Orders',
      value: String(metrics.pendingOrders),
      sub: 'Pending verification / fulfilment',
      icon: Clock,
      accent: 'text-amber-700 bg-amber-50',
    },
    {
      label: 'Cancelled Orders',
      value: String(metrics.cancelledOrders),
      sub: 'Cancelled before fulfilment',
      icon: XCircle,
      accent: 'text-red-700 bg-red-50',
    },
    {
      label: 'Verified Paid Revenue',
      value: formatInr(metrics.verifiedPaidRevenue),
      sub:
        metrics.verifiedPaidOrderCount > 0
          ? `From ${metrics.verifiedPaidOrderCount} server-verified order(s)`
          : 'No server-verified paid orders yet',
      icon: IndianRupee,
      accent: 'text-emerald-700 bg-emerald-50',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold text-[#111827]">Dashboard Overview</h1>
          <p className="mt-1 text-sm text-gray-600">
            Live counts read directly from Cloud Firestore. Draft or unverified orders never inflate revenue.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-[#111827] hover:bg-gray-50"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Refresh Data</span>
        </button>
      </div>

      {data.errors.length > 0 && (
        <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <div>
              <p className="font-semibold">Some collections could not be loaded:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {data.errors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* 8 KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-2xl border border-gray-200 bg-white p-5 transition-colors hover:border-gray-300"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                  {card.label}
                </span>
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${card.accent}`}>
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p className="tabular-nums mt-3 font-heading text-2xl font-bold text-[#111827]">
                {card.value}
              </p>
              <p className="mt-1 text-xs text-gray-500">{card.sub}</p>
            </div>
          );
        })}
      </div>

      {/* Empty Firestore bootstrap banner */}
      {hasNoCatalogData && (
        <div className="rounded-2xl border border-[#DDD6FE] bg-[#F5F3FF] p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="max-w-xl">
              <div className="flex items-center gap-2 text-[#5B21B6]">
                <Database className="h-5 w-5" aria-hidden="true" />
                <h2 className="font-heading text-base font-bold">No catalogue products or categories yet</h2>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-[#4C1D95]">
                Your Firestore catalogue is ready for real products. Create products manually or import verified inventory from your supplier panel.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onNavigateSection('products')}
                className="rounded-lg border border-[#C4B5FD] bg-white px-4 py-2 text-sm font-semibold text-[#5B21B6] hover:bg-purple-50"
              >
                Add Product
              </button>
              <button
                type="button"
                onClick={() => onNavigateSection('suppliers')}
                className="rounded-lg bg-[#7C3AED] px-4 py-2 text-sm font-semibold text-white hover:bg-[#6D28D9]"
              >
                Import from CJdropshipping
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Split Lower Summary */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-2xl border border-gray-200 bg-white p-6 lg:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-heading text-base font-bold text-[#111827]">Recent Orders</h2>
            <button
              type="button"
              onClick={() => onNavigateSection('orders')}
              className="text-xs font-semibold text-[#7C3AED] hover:underline"
            >
              View all
            </button>
          </div>
          {data.orders.length === 0 ? (
            <div className="mt-4 rounded-xl bg-[#F3F4F6] px-4 py-8 text-center">
              <ShoppingCart className="mx-auto h-7 w-7 text-gray-400" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-gray-700">No orders in Firestore yet</p>
              <p className="mt-1 text-xs text-gray-500">
                Real orders submitted by authenticated shoppers will appear here.
              </p>
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-gray-100">
              {data.orders.slice(0, 5).map((order) => (
                <li key={order.orderId} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="tabular-nums truncate text-sm font-semibold text-[#111827]">
                      {order.orderId}
                    </p>
                    <p className="truncate text-xs text-gray-500">
                      {order.deliveryAddress.fullName} · {order.orderStatus.replace(/_/g, ' ')}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="tabular-nums text-sm font-bold text-[#111827]">
                      {formatInr(order.totalAmount)}
                    </p>
                    <p className="text-[11px] text-gray-500">
                      {order.serverVerified ? 'Verified' : 'Unverified draft'}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-gray-200 bg-white p-6 lg:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-heading text-base font-bold text-[#111827]">
              External Integration Status
            </h2>
            <button
              type="button"
              onClick={() => onNavigateSection('suppliers')}
              className="text-xs font-semibold text-[#7C3AED] hover:underline"
            >
              Manage suppliers
            </button>
          </div>
          <p className="mt-1 text-xs text-gray-500">
            Status reflects verified server credentials; unconfigured integrations remain disabled.
          </p>
          <ul className="mt-4 space-y-2.5">
            {integrations.map((item) => {
              const displayLabel = item.key === 'cjdropshipping' ? cjStatusLabel : 'Configuration Missing';
              const toneClass =
                displayLabel === 'Live Product APIs Ready' || displayLabel === 'Authentication Connected'
                  ? 'text-emerald-700'
                  : displayLabel === 'API Request Failed'
                    ? 'text-red-700'
                    : 'text-amber-700';
              return (
                <li
                  key={item.key}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-100 bg-[#F9FAFB] px-3.5 py-2.5"
                >
                  <span className="text-xs font-semibold text-[#111827]">{item.label}</span>
                  <span className={`text-[11px] font-semibold ${toneClass}`}>{displayLabel}</span>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}
