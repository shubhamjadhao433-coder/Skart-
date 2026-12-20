import { FormEvent, useEffect, useState } from 'react';
import { CheckCircle2, Clock, PackageSearch } from 'lucide-react';
import { Breadcrumb } from '../components/Breadcrumb';
import { useStore } from '../context/StoreContext';
import type { Order } from '../types/order';
import { formatInr } from '../utils/commerce';

export function TrackOrderPage() {
  const { searchQuery, orders, findOrderById, navigate } = useStore();
  const [inputId, setInputId] = useState('');
  const [result, setResult] = useState<Order | null | undefined>(undefined);

  useEffect(() => {
    const paramId = new URLSearchParams(searchQuery).get('id');
    if (paramId) {
      setInputId(paramId);
      setResult(findOrderById(paramId) ?? null);
    }
  }, [searchQuery, findOrderById]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = inputId.trim();
    if (!cleaned) return;
    setResult(findOrderById(cleaned) ?? null);
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Track Order' }]} />

      <div className="rounded-2xl border border-gray-200 bg-white p-6 sm:p-8">
        <h1 className="font-heading text-3xl font-bold text-[#111827]">Track Your Order</h1>
        <p className="mt-2 text-sm text-gray-600">
          Enter your SKART order ID (for example: <span className="font-mono text-xs text-[#111827]">SKT-123456</span>)
          to inspect its status timeline and delivery progress.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-3 sm:flex-row">
          <label htmlFor="track-order-input" className="sr-only">
            Order ID
          </label>
          <input
            id="track-order-input"
            type="text"
            value={inputId}
            onChange={(e) => setInputId(e.target.value)}
            placeholder="Enter Order ID (e.g. SKT-104218)"
            className="flex-1 rounded-lg border border-gray-300 bg-[#F9FAFB] px-4 py-3 text-sm text-[#111827] focus:border-[#7C3AED] focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            className="whitespace-nowrap shrink-0 rounded-lg bg-[#7C3AED] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#6D28D9]"
          >
            Track Order
          </button>
        </form>

        {result === null && (
          <div className="mt-8 rounded-xl border border-gray-200 bg-[#F9FAFB] p-6 text-center">
            <PackageSearch className="mx-auto h-9 w-9 text-gray-400" aria-hidden="true" />
            <h2 className="mt-3 font-heading text-base font-semibold text-[#111827]">
              No matching order found
            </h2>
            <p className="mt-1 text-sm text-gray-600">
              Double-check your SKART order ID or sign in on your Account page to view synced orders.
            </p>
          </div>
        )}

        {result && (
          <div className="mt-8 border-t border-gray-200 pt-8">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs text-gray-500">Order Reference</p>
                <h2 className="tabular-nums font-heading text-2xl font-bold text-[#111827]">
                  {result.orderId}
                </h2>
                <p className="mt-1 text-sm text-gray-600">
                  Estimated delivery window: <span className="font-medium text-[#111827]">{result.estimatedDeliveryRange}</span>
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs text-gray-500">Total Amount</p>
                <p className="tabular-nums font-heading text-xl font-bold text-[#111827]">
                  {formatInr(result.pricing.grandTotal)}
                </p>
                <p className="text-xs font-medium text-[#7C3AED]">{result.paymentStatus}</p>
                {result.paymentId && (
                  <p className="mt-1 font-mono text-[11px] text-gray-500">
                    Ref: {result.paymentId}
                    {result.razorpayPaymentId ? ` · ${result.razorpayPaymentId}` : ''}
                  </p>
                )}
              </div>
            </div>

            <ol className="mt-8 space-y-5">
              {result.timeline.map((step, idx) => (
                <li key={`${step.status}-${idx}`} className="flex items-start gap-3.5">
                  {step.completed ? (
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Clock className="mt-0.5 h-5 w-5 shrink-0 text-gray-300" aria-hidden="true" />
                  )}
                  <div>
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span
                        className={`font-heading text-sm font-semibold ${
                          step.completed ? 'text-[#111827]' : 'text-gray-500'
                        }`}
                      >
                        {step.status}
                      </span>
                      <span className="text-xs text-gray-400">{step.timestamp}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-gray-600">{step.note}</p>
                  </div>
                </li>
              ))}
            </ol>

            <div className="mt-8 rounded-xl bg-[#F3F4F6] p-4">
              <h3 className="font-heading text-sm font-semibold text-[#111827]">Items</h3>
              <ul className="mt-2 space-y-2 text-sm">
                {result.items.map((item, idx) => (
                  <li key={`${item.productId}-${idx}`} className="flex justify-between gap-4">
                    <span className="text-gray-700">
                      {item.name} × {item.quantity} ({item.color}, {item.size})
                    </span>
                    <span className="tabular-nums font-medium text-[#111827]">
                      {formatInr(item.lineTotal)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {orders.length > 0 && !result && (
          <div className="mt-8 border-t border-gray-200 pt-6">
            <h2 className="font-heading text-sm font-semibold text-[#111827]">
              Recent Orders
            </h2>
            <div className="mt-3 space-y-2">
              {orders.slice(0, 5).map((o) => (
                <button
                  key={o.orderId}
                  type="button"
                  onClick={() => {
                    setInputId(o.orderId);
                    setResult(o);
                    navigate(`/track-order?id=${encodeURIComponent(o.orderId)}`);
                  }}
                  className="flex w-full items-center justify-between rounded-lg border border-gray-200 px-4 py-3 text-left text-sm transition-colors hover:border-[#7C3AED] hover:bg-[#F5F3FF]/40"
                >
                  <span className="tabular-nums font-semibold text-[#111827]">{o.orderId}</span>
                  <span className="text-xs text-gray-500">
                    {o.items.length} item(s) · {formatInr(o.pricing.grandTotal)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
