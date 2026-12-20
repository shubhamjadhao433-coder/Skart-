import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CreditCard,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  fetchAdminPaymentsList,
  initiateAdminRefund,
} from '../../services/payment/razorpayClient';
import type {
  AdminPaymentsListResponse,
  PublicPaymentRecord,
} from '../../types/paymentGateway';
import { formatInr } from '../../utils/commerce';

type PaymentTab = 'all' | 'successful' | 'failed' | 'pending' | 'refunds';

interface AdminPaymentsProps {
  onNotify: (msg: string, tone: 'success' | 'info' | 'error') => void;
}

const STATUS_BADGE: Record<string, string> = {
  captured: 'bg-emerald-50 text-emerald-700',
  authorized: 'bg-sky-50 text-sky-700',
  created: 'bg-amber-50 text-amber-700',
  failed: 'bg-red-50 text-red-700',
  refund_pending: 'bg-purple-50 text-purple-700',
  partially_refunded: 'bg-orange-50 text-orange-800',
  refunded: 'bg-gray-100 text-gray-700',
  initiated: 'bg-purple-50 text-purple-700',
  processed: 'bg-emerald-50 text-emerald-700',
};

export function AdminPayments({ onNotify }: AdminPaymentsProps) {
  const [data, setData] = useState<AdminPaymentsListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<PaymentTab>('all');
  const [search, setSearch] = useState('');

  // Refund modal state
  const [refundTarget, setRefundTarget] = useState<PublicPaymentRecord | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundBusy, setRefundBusy] = useState(false);
  const [refundError, setRefundError] = useState('');

  const loadPayments = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const resp = await fetchAdminPaymentsList();
      setData(resp);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load payment transactions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPayments();
  }, [loadPayments]);

  const filteredPayments = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.payments.filter((p) => {
      if (tab === 'successful' && p.status !== 'captured') return false;
      if (tab === 'failed' && p.status !== 'failed') return false;
      if (tab === 'pending' && p.status !== 'created' && p.status !== 'authorized') return false;
      if (
        tab === 'refunds' &&
        p.status !== 'refund_pending' &&
        p.status !== 'partially_refunded' &&
        p.status !== 'refunded'
      ) {
        return false;
      }
      if (!q) return true;
      return (
        p.paymentId.toLowerCase().includes(q) ||
        p.orderId.toLowerCase().includes(q) ||
        p.razorpayOrderId.toLowerCase().includes(q) ||
        (p.razorpayPaymentId ?? '').toLowerCase().includes(q) ||
        p.customerEmail.toLowerCase().includes(q) ||
        p.customerUid.toLowerCase().includes(q)
      );
    });
  }, [data, tab, search]);

  const openRefundModal = (payment: PublicPaymentRecord) => {
    const remaining = Math.max(0, payment.amountInr - payment.refundedAmountInr);
    setRefundTarget(payment);
    setRefundAmount(remaining.toFixed(2));
    setRefundReason('');
    setRefundError('');
  };

  const handleRefundSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!refundTarget) return;
    setRefundError('');

    const amt = Number(refundAmount);
    const remaining = Math.max(0, refundTarget.amountInr - refundTarget.refundedAmountInr);
    if (!Number.isFinite(amt) || amt <= 0) {
      setRefundError('Enter a valid positive refund amount in INR.');
      return;
    }
    if (amt > remaining + 0.001) {
      setRefundError(`Refund cannot exceed remaining balance of ${formatInr(remaining)}.`);
      return;
    }
    if (refundReason.trim().length < 4) {
      setRefundError('Enter a clear refund reason (minimum 4 characters).');
      return;
    }

    setRefundBusy(true);
    try {
      const resp = await initiateAdminRefund({
        paymentId: refundTarget.paymentId,
        amountInr: amt,
        reason: refundReason.trim(),
      });
      onNotify(resp.message, 'success');
      setRefundTarget(null);
      await loadPayments();
    } catch (err) {
      setRefundError(err instanceof Error ? err.message : 'Unable to initiate refund.');
    } finally {
      setRefundBusy(false);
    }
  };

  const refundBlockedByLiveGuard =
    data?.mode === 'live' && !data.liveRefundsEnabled;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold text-[#111827]">
            Razorpay Payments &amp; Refunds
          </h1>
          <p className="mt-1 text-sm text-gray-600">
            Real server-verified transaction records, webhook events, and admin-only refund controls.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadPayments()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-xs font-semibold text-[#111827] hover:bg-gray-50 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {/* Mode / Config Notice */}
      {data && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs leading-relaxed ${
            data.configured
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-amber-200 bg-amber-50 text-amber-900'
          }`}
        >
          {data.configured ? (
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          ) : (
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          )}
          <div>
            <p className="font-semibold">
              Gateway Mode: {data.mode.toUpperCase()} · Live Refunds:{' '}
              {data.liveRefundsEnabled ? 'ENABLED' : 'DISABLED (Safe Default)'}
            </p>
            <p className="mt-0.5 opacity-90">{data.durabilityNotice}</p>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Real Summary KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-gray-200 bg-white p-5">
          <p className="text-xs font-medium text-gray-500">Captured Volume</p>
          <p className="tabular-nums mt-1 font-heading text-2xl font-bold text-[#111827]">
            {formatInr(data?.summary.capturedVolumeInr ?? 0)}
          </p>
        </div>
        <div className="rounded-2xl border border-gray-200 bg-white p-5">
          <p className="text-xs font-medium text-gray-500">Transactions</p>
          <p className="tabular-nums mt-1 font-heading text-2xl font-bold text-[#111827]">
            {data?.summary.totalTransactions ?? 0}
          </p>
          <p className="mt-0.5 text-[11px] text-gray-500">
            {data?.summary.successfulCount ?? 0} paid · {data?.summary.failedCount ?? 0} failed ·{' '}
            {data?.summary.pendingCount ?? 0} pending
          </p>
        </div>
        <div className="rounded-2xl border border-gray-200 bg-white p-5">
          <p className="text-xs font-medium text-gray-500">Refunded Volume</p>
          <p className="tabular-nums mt-1 font-heading text-2xl font-bold text-[#111827]">
            {formatInr(data?.summary.refundedVolumeInr ?? 0)}
          </p>
          <p className="mt-0.5 text-[11px] text-gray-500">
            {data?.summary.refundedCount ?? 0} refunded / partial
          </p>
        </div>
        <div className="rounded-2xl border border-gray-200 bg-white p-5">
          <p className="text-xs font-medium text-gray-500">Webhooks Processed</p>
          <p className="tabular-nums mt-1 font-heading text-2xl font-bold text-[#111827]">
            {data?.webhookEventCount ?? 0}
          </p>
          <p className="mt-0.5 text-[11px] text-gray-500">Unique idempotent event IDs</p>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="rounded-2xl border border-gray-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5 rounded-lg bg-[#F3F4F6] p-1">
            {(
              [
                ['all', 'All'],
                ['successful', 'Successful'],
                ['failed', 'Failed'],
                ['pending', 'Pending'],
                ['refunds', 'Refunds'],
              ] as Array<[PaymentTab, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  tab === key
                    ? 'bg-white text-[#111827] shadow-sm'
                    : 'text-gray-600 hover:text-[#111827]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search payment ID, order ID, email…"
              className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-xs focus:border-[#7C3AED] focus:outline-none"
            />
          </div>
        </div>

        {loading && !data ? (
          <p className="py-10 text-center text-sm text-gray-500">Loading payment records…</p>
        ) : filteredPayments.length === 0 ? (
          <div className="py-12 text-center">
            <CreditCard className="mx-auto h-9 w-9 text-gray-300" aria-hidden="true" />
            <p className="mt-3 text-sm font-semibold text-[#111827]">
              No matching payment records
            </p>
            <p className="mt-1 text-xs text-gray-500">
              {data?.configured
                ? 'Verified Razorpay transactions will appear here as customers complete checkout.'
                : 'Configure RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET on the server to accept test-mode transactions.'}
            </p>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-gray-200 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                  <th className="py-2.5 pr-4">Payment / Order</th>
                  <th className="py-2.5 pr-4">Customer</th>
                  <th className="py-2.5 pr-4">Razorpay Refs</th>
                  <th className="py-2.5 pr-4">Amount</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 pr-4">Created</th>
                  <th className="py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredPayments.map((p) => {
                  const canRefund =
                    Boolean(p.razorpayPaymentId) &&
                    (p.status === 'captured' || p.status === 'partially_refunded') &&
                    p.amountInr - p.refundedAmountInr > 0 &&
                    !refundBlockedByLiveGuard;
                  return (
                    <tr key={p.paymentId} className="align-top">
                      <td className="py-3 pr-4">
                        <p className="font-mono font-semibold text-[#111827]">{p.paymentId}</p>
                        <p className="mt-0.5 text-gray-500">{p.orderId}</p>
                      </td>
                      <td className="py-3 pr-4">
                        <p className="font-medium text-[#111827]">{p.customerName}</p>
                        <p className="text-gray-500">{p.customerEmail}</p>
                      </td>
                      <td className="py-3 pr-4 font-mono text-[11px] text-gray-600">
                        <p>{p.razorpayOrderId}</p>
                        <p className="text-gray-400">{p.razorpayPaymentId ?? '—'}</p>
                      </td>
                      <td className="py-3 pr-4 tabular-nums">
                        <p className="font-semibold text-[#111827]">{formatInr(p.amountInr)}</p>
                        {p.refundedAmountInr > 0 && (
                          <p className="text-[11px] text-orange-700">
                            Refunded: {formatInr(p.refundedAmountInr)}
                          </p>
                        )}
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                            STATUS_BADGE[p.status] ?? 'bg-gray-100 text-gray-700'
                          }`}
                        >
                          {p.status.replace('_', ' ')}
                        </span>
                        {p.failureReason && (
                          <p className="mt-1 max-w-[200px] text-[11px] text-red-600">
                            {p.failureReason}
                          </p>
                        )}
                      </td>
                      <td className="py-3 pr-4 text-gray-500">
                        {new Date(p.createdAtIso).toLocaleString('en-IN')}
                      </td>
                      <td className="py-3 text-right">
                        <button
                          type="button"
                          disabled={!canRefund}
                          onClick={() => openRefundModal(p)}
                          title={
                            refundBlockedByLiveGuard
                              ? 'Live refunds are disabled until ENABLE_LIVE_REFUNDS=true'
                              : canRefund
                                ? 'Initiate Razorpay refund'
                                : 'Refund unavailable for this status'
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#111827] hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          Refund
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Refund Records Table */}
      {data && data.refunds.length > 0 && (
        <div className="rounded-2xl border border-gray-200 bg-white p-5">
          <h2 className="font-heading text-base font-bold text-[#111827]">Refund Ledger</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-gray-200 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                  <th className="py-2 pr-4">Refund ID</th>
                  <th className="py-2 pr-4">Payment / Order</th>
                  <th className="py-2 pr-4">Amount</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Reason</th>
                  <th className="py-2">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {data.refunds.map((r) => (
                  <tr key={r.refundId}>
                    <td className="py-2.5 pr-4 font-mono">
                      <p className="font-semibold text-[#111827]">{r.refundId}</p>
                      <p className="text-[11px] text-gray-400">{r.razorpayRefundId ?? '—'}</p>
                    </td>
                    <td className="py-2.5 pr-4">
                      <p className="font-mono text-[#111827]">{r.paymentId}</p>
                      <p className="text-gray-500">{r.orderId}</p>
                    </td>
                    <td className="py-2.5 pr-4 tabular-nums font-semibold text-[#111827]">
                      {formatInr(r.amountInr)}
                    </td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                          STATUS_BADGE[r.status] ?? 'bg-gray-100 text-gray-700'
                        }`}
                      >
                        {r.status}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 text-gray-600">{r.reason}</td>
                    <td className="py-2.5 text-gray-500">
                      {new Date(r.createdAtIso).toLocaleString('en-IN')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Admin Refund Modal */}
      {refundTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="refund-dialog-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="refund-dialog-title" className="font-heading text-lg font-bold text-[#111827]">
                  Initiate Refund
                </h2>
                <p className="mt-0.5 font-mono text-xs text-gray-500">
                  {refundTarget.paymentId} · Order {refundTarget.orderId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                aria-label="Close refund dialog"
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleRefundSubmit(e)} className="mt-5 space-y-4">
              <div className="rounded-xl bg-[#F3F4F6] p-3 text-xs text-gray-700">
                <p>
                  Remaining refundable balance:{' '}
                  <span className="tabular-nums font-semibold text-[#111827]">
                    {formatInr(Math.max(0, refundTarget.amountInr - refundTarget.refundedAmountInr))}
                  </span>
                </p>
                <p className="mt-1 text-[11px] text-gray-500">
                  Gateway mode: {refundTarget.mode.toUpperCase()} — final refund status updates via webhook.
                </p>
              </div>

              <div>
                <label htmlFor="refund-amount" className="block text-xs font-semibold text-[#111827]">
                  Refund Amount (INR)
                </label>
                <input
                  id="refund-amount"
                  type="number"
                  step="0.01"
                  min="1"
                  max={Math.max(0, refundTarget.amountInr - refundTarget.refundedAmountInr)}
                  required
                  value={refundAmount}
                  onChange={(e) => setRefundAmount(e.target.value)}
                  className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-3.5 py-2 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="refund-reason" className="block text-xs font-semibold text-[#111827]">
                  Reason for Refund
                </label>
                <textarea
                  id="refund-reason"
                  rows={3}
                  required
                  maxLength={240}
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="Customer requested cancellation before dispatch…"
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3.5 py-2 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
              </div>

              {refundError && (
                <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
                  {refundError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRefundTarget(null)}
                  className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-xs font-semibold text-[#111827] hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={refundBusy}
                  className="rounded-lg bg-[#7C3AED] px-4 py-2 text-xs font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
                >
                  {refundBusy ? 'Submitting…' : 'Confirm Refund'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
