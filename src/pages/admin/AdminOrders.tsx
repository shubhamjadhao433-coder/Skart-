import { useMemo, useState } from 'react';
import { Eye, Lock, Search, ShoppingCart, X } from 'lucide-react';
import { updateAdminOrderStatus } from '../../services/adminService';
import type { AdminOrderRecord, FirestoreOrderStatus } from '../../types/admin';
import {
  formatOrderStatusLabel,
  formatPaymentStatusLabel,
  getAllowedOrderTransitions,
} from '../../utils/adminMetrics';
import { formatInr } from '../../utils/commerce';
import { AdminConfirmDialog } from './AdminConfirmDialog';

interface AdminOrdersProps {
  orders: AdminOrderRecord[];
  onChanged: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const ALL_STATUSES: FirestoreOrderStatus[] = [
  'pending_verification',
  'awaiting_fulfilment',
  'confirmed',
  'shipped',
  'delivered',
  'cancelled',
  'return_requested',
];

export function AdminOrders({ orders, onChanged, onNotify }: AdminOrdersProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | FirestoreOrderStatus>('all');
  const [selected, setSelected] = useState<AdminOrderRecord | null>(null);
  const [pendingTransition, setPendingTransition] = useState<{
    order: AdminOrderRecord;
    nextStatus: FirestoreOrderStatus;
  } | null>(null);
  const [updating, setUpdating] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter !== 'all' && o.orderStatus !== statusFilter) return false;
      if (!q) return true;
      return `${o.orderId} ${o.deliveryAddress.fullName} ${o.deliveryAddress.email} ${o.deliveryPincode}`
        .toLowerCase()
        .includes(q);
    });
  }, [orders, search, statusFilter]);

  const confirmTransition = async () => {
    if (!pendingTransition) return;
    setUpdating(true);
    try {
      await updateAdminOrderStatus(
        pendingTransition.order.orderId,
        pendingTransition.order.orderStatus,
        pendingTransition.nextStatus
      );
      setPendingTransition(null);
      setSelected(null);
      await onChanged();
      onNotify(
        `Order ${pendingTransition.order.orderId} moved to ${formatOrderStatusLabel(pendingTransition.nextStatus)}`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Status update failed.', 'error');
    } finally {
      setUpdating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold text-[#111827]">Order Management</h1>
        <p className="mt-1 text-sm text-gray-600">
          Inspect customer orders and update permitted fulfilment statuses. Marking orders as paid requires verified server payment confirmation.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-gray-200 bg-white p-4">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order ID, customer, email, or PIN..."
            className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm focus:border-[#7C3AED] focus:outline-none"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | FirestoreOrderStatus)}
          className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-[#111827]"
          aria-label="Filter by order status"
        >
          <option value="all">All Statuses</option>
          {ALL_STATUSES.map((st) => (
            <option key={st} value={st}>
              {formatOrderStatusLabel(st)}
            </option>
          ))}
        </select>
      </div>

      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <ShoppingCart className="mx-auto h-8 w-8 text-gray-400" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-gray-700">
              {orders.length === 0 ? 'No customer orders in Firestore yet.' : 'No orders match your filter.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[800px] text-left text-sm">
              <thead className="border-b border-gray-200 bg-[#F9FAFB] text-xs font-semibold uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-3">Order ID</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Total</th>
                  <th className="px-4 py-3">Method</th>
                  <th className="px-4 py-3">Payment Status</th>
                  <th className="px-4 py-3">Order Status</th>
                  <th className="px-4 py-3 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((o) => (
                  <tr key={o.orderId} className="hover:bg-[#F9FAFB]">
                    <td className="px-4 py-3">
                      <p className="tabular-nums font-semibold text-[#111827]">{o.orderId}</p>
                      <p className="text-[11px] text-gray-500">
                        {new Date(o.createdAtIso).toLocaleDateString('en-IN')}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-[#111827]">{o.deliveryAddress.fullName}</p>
                      <p className="text-xs text-gray-500">{o.deliveryPincode}</p>
                    </td>
                    <td className="tabular-nums px-4 py-3 font-semibold text-[#111827]">
                      {formatInr(o.totalAmount)}
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold uppercase text-gray-700">
                      {o.paymentMethod}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span
                        className={
                          o.paymentStatus === 'paid' && o.serverVerified
                            ? 'font-semibold text-emerald-700'
                            : 'text-amber-700'
                        }
                      >
                        {formatPaymentStatusLabel(o.paymentStatus)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold text-[#111827]">
                      {formatOrderStatusLabel(o.orderStatus)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setSelected(o)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#F5F3FF] px-3 py-1.5 text-xs font-semibold text-[#7C3AED] hover:bg-purple-100"
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Order Detail Modal */}
      {selected && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 py-8"
        >
          <div className="w-full max-w-2xl rounded-2xl border border-gray-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
              <div>
                <h2 className="tabular-nums font-heading text-lg font-bold text-[#111827]">
                  {selected.orderId}
                </h2>
                <p className="text-xs text-gray-500">
                  Created {new Date(selected.createdAtIso).toLocaleString('en-IN')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-5 p-6 text-sm">
              {/* Payment verification lock */}
              <div className="flex items-start gap-2.5 rounded-xl bg-[#F3F4F6] p-3.5 text-xs text-gray-700">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#7C3AED]" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-[#111827]">
                    Payment Status: {formatPaymentStatusLabel(selected.paymentStatus)} (
                    {selected.serverVerified ? 'Server verified' : 'Not server verified'})
                  </p>
                  <p className="mt-0.5">
                    Security rules block marking orders as paid from the browser. Only verified payment gateway callbacks on the server can mark an order paid.
                  </p>
                </div>
              </div>

              {/* Delivery Address */}
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                  Delivery Address
                </h3>
                <p className="mt-1 font-semibold text-[#111827]">{selected.deliveryAddress.fullName}</p>
                <p className="text-xs text-gray-600">{selected.deliveryAddress.street}</p>
                <p className="text-xs text-gray-600">
                  {selected.deliveryAddress.city}, {selected.deliveryAddress.state} —{' '}
                  {selected.deliveryPincode}
                </p>
                <p className="mt-0.5 text-xs text-gray-500">
                  {selected.deliveryAddress.email} · {selected.deliveryAddress.phone}
                </p>
              </div>

              {/* Line Items */}
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                  Order Items ({selected.items.length})
                </h3>
                <ul className="mt-2 divide-y divide-gray-100 rounded-xl border border-gray-200">
                  {selected.items.map((it, idx) => (
                    <li key={`${it.productId}-${idx}`} className="flex items-center justify-between px-4 py-2.5 text-xs">
                      <div>
                        <p className="font-semibold text-[#111827]">{it.name}</p>
                        <p className="text-gray-500">
                          {it.color} · {it.size} · Qty {it.quantity}
                        </p>
                      </div>
                      <span className="tabular-nums font-semibold text-[#111827]">
                        {formatInr(it.unitPrice * it.quantity)}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="mt-3 flex justify-between text-xs text-gray-600">
                  <span>Subtotal: {formatInr(selected.subtotal)}</span>
                  <span>Delivery: {formatInr(selected.deliveryCharge)}</span>
                  <span className="font-bold text-[#111827]">
                    Total: {formatInr(selected.totalAmount)}
                  </span>
                </div>
              </div>

              {/* Permitted Order Status Transitions */}
              <div className="border-t border-gray-200 pt-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                  Update Order Status (Current: {formatOrderStatusLabel(selected.orderStatus)})
                </h3>
                {getAllowedOrderTransitions(selected.orderStatus).length === 0 ? (
                  <p className="mt-2 text-xs text-gray-500">
                    No further status transitions are permitted for this order.
                  </p>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {getAllowedOrderTransitions(selected.orderStatus).map((next) => (
                      <button
                        key={next}
                        type="button"
                        onClick={() => setPendingTransition({ order: selected, nextStatus: next })}
                        className={`rounded-lg px-4 py-2 text-xs font-semibold ${
                          next === 'cancelled'
                            ? 'border border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                            : 'bg-[#7C3AED] text-white hover:bg-[#6D28D9]'
                        }`}
                      >
                        Mark as {formatOrderStatusLabel(next)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <AdminConfirmDialog
        open={Boolean(pendingTransition)}
        title="Confirm order status update"
        description={`Change order ${pendingTransition?.order.orderId ?? ''} from "${
          pendingTransition ? formatOrderStatusLabel(pendingTransition.order.orderStatus) : ''
        }" to "${
          pendingTransition ? formatOrderStatusLabel(pendingTransition.nextStatus) : ''
        }"?`}
        confirmLabel="Update Status"
        tone={pendingTransition?.nextStatus === 'cancelled' ? 'danger' : 'primary'}
        busy={updating}
        onConfirm={() => void confirmTransition()}
        onCancel={() => setPendingTransition(null)}
      />
    </div>
  );
}
