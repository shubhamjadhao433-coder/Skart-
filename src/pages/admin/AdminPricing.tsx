import { useState } from 'react';
import { AlertTriangle, Check, Lock, Save } from 'lucide-react';
import {
  updateProductSellingPrice,
  updateSupplierProductCost,
} from '../../services/adminService';
import type {
  AdminProductRecord,
  AdminSupplierProductRecord,
} from '../../types/admin';
import { computeMarginMetrics } from '../../utils/adminMetrics';
import { formatInr } from '../../utils/commerce';

interface AdminPricingProps {
  products: AdminProductRecord[];
  supplierProducts: AdminSupplierProductRecord[];
  onChanged: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export function AdminPricing({
  products,
  supplierProducts,
  onChanged,
  onNotify,
}: AdminPricingProps) {
  const spByProduct = new Map(supplierProducts.map((sp) => [sp.productId, sp]));
  const [drafts, setDrafts] = useState<
    Record<string, { sell: string; compare: string; cost: string }>
  >({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);

  const getDraft = (p: AdminProductRecord, sp?: AdminSupplierProductRecord) =>
    drafts[p.productId] ?? {
      sell: String(p.sellingPrice),
      compare: String(p.compareAtPrice),
      cost: sp ? String(sp.supplierCost) : '',
    };

  const updateField = (
    productId: string,
    p: AdminProductRecord,
    sp: AdminSupplierProductRecord | undefined,
    field: 'sell' | 'compare' | 'cost',
    value: string
  ) => {
    const current = getDraft(p, sp);
    setDrafts((prev) => ({
      ...prev,
      [productId]: { ...current, [field]: value },
    }));
  };

  const handleSaveRow = async (p: AdminProductRecord, sp?: AdminSupplierProductRecord) => {
    const draft = getDraft(p, sp);
    const sell = Number(draft.sell);
    const compare = Number(draft.compare || draft.sell);
    if (!Number.isFinite(sell) || sell <= 0) {
      onNotify('Selling price must be greater than ₹0.', 'error');
      return;
    }

    setSavingId(p.productId);
    try {
      await updateProductSellingPrice(p.productId, sell, Math.max(sell, compare));
      if (sp && draft.cost.trim() !== '') {
        const costNum = Number(draft.cost);
        if (Number.isFinite(costNum) && costNum >= 0) {
          await updateSupplierProductCost(sp.supplierProductId, costNum);
        }
      }
      await onChanged();
      setSavedId(p.productId);
      setTimeout(() => setSavedId((curr) => (curr === p.productId ? null : curr)), 2000);
      onNotify(`Pricing saved for ${p.name}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save pricing.', 'error');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold text-[#111827]">Pricing &amp; Margin Management</h1>
        <p className="mt-1 text-sm text-gray-600">
          Compare private supplier purchase costs with SKART selling prices to inspect gross margin and estimated profit.
        </p>
      </div>

      <div className="flex items-start gap-2.5 rounded-xl bg-[#F5F3FF] px-4 py-3 text-xs text-[#4C1D95]">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#7C3AED]" aria-hidden="true" />
        <span>
          Supplier purchase costs are stored strictly in the admin-only{' '}
          <span className="font-semibold">supplierProducts</span> collection. Firestore security rules block all customer reads of cost data.
        </span>
      </div>

      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
        {products.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-gray-600">
            No products available in Firestore yet. Add products or seed demo data first.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead className="border-b border-gray-200 bg-[#F9FAFB] text-xs font-semibold uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Supplier Cost</th>
                  <th className="px-4 py-3">SKART Price (₹)</th>
                  <th className="px-4 py-3">Compare-At (₹)</th>
                  <th className="px-4 py-3">Est. Profit</th>
                  <th className="px-4 py-3">Gross Margin</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {products.map((p) => {
                  const sp = spByProduct.get(p.productId);
                  const draft = getDraft(p, sp);
                  const sellNum = Number(draft.sell) || 0;
                  const costNum =
                    sp && draft.cost.trim() !== '' ? Number(draft.cost) : null;
                  const margin = computeMarginMetrics(sellNum, costNum);
                  const isUsd = sp?.wholesaleCurrency === 'USD';

                  return (
                    <tr key={p.productId} className="hover:bg-[#F9FAFB]">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-[#111827]">{p.name}</p>
                        <p className="text-xs text-gray-500">
                          {sp ? `SKU: ${sp.supplierSKU}` : 'No supplier cost mapped'}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        {sp ? (
                          <div className="flex items-center gap-1">
                            <span className="text-xs text-gray-500">{isUsd ? '$' : '₹'}</span>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={draft.cost}
                              onChange={(e) => updateField(p.productId, p, sp, 'cost', e.target.value)}
                              className="tabular-nums w-24 rounded-lg border border-gray-300 px-2 py-1 text-xs focus:border-[#7C3AED] focus:outline-none"
                              aria-label={`Supplier cost for ${p.name}`}
                            />
                          </div>
                        ) : (
                          <span className="text-xs text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="number"
                          min="1"
                          value={draft.sell}
                          onChange={(e) => updateField(p.productId, p, sp, 'sell', e.target.value)}
                          className="tabular-nums w-24 rounded-lg border border-gray-300 px-2 py-1 text-xs font-semibold focus:border-[#7C3AED] focus:outline-none"
                          aria-label={`Selling price for ${p.name}`}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="number"
                          min="1"
                          value={draft.compare}
                          onChange={(e) => updateField(p.productId, p, sp, 'compare', e.target.value)}
                          className="tabular-nums w-24 rounded-lg border border-gray-300 px-2 py-1 text-xs focus:border-[#7C3AED] focus:outline-none"
                          aria-label={`Compare-at price for ${p.name}`}
                        />
                      </td>
                      <td className="tabular-nums px-4 py-3 text-xs font-semibold">
                        {!margin.hasValidCost || isUsd ? (
                          <span className="text-gray-400">
                            {isUsd ? 'FX needed (USD)' : 'Map cost'}
                          </span>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1 ${
                              margin.isLossMaking ? 'text-red-600' : 'text-emerald-700'
                            }`}
                          >
                            {margin.isLossMaking && <AlertTriangle className="h-3.5 w-3.5" />}
                            {formatInr(margin.profitInr)}
                          </span>
                        )}
                      </td>
                      <td className="tabular-nums px-4 py-3 text-xs font-semibold">
                        {!margin.hasValidCost || isUsd ? (
                          <span className="text-gray-400">—</span>
                        ) : (
                          <span className={margin.isLossMaking ? 'text-red-600' : 'text-[#111827]'}>
                            {margin.grossMarginPct}%
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={savingId === p.productId}
                          onClick={() => void handleSaveRow(p, sp)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#111827] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-60"
                        >
                          {savedId === p.productId ? (
                            <>
                              <Check className="h-3.5 w-3.5" /> Saved
                            </>
                          ) : (
                            <>
                              <Save className="h-3.5 w-3.5" />
                              {savingId === p.productId ? 'Saving…' : 'Save'}
                            </>
                          )}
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
    </div>
  );
}
