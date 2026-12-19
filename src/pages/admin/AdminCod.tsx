import { FormEvent, useState } from 'react';
import { Plus, Save, ShieldAlert, Trash2 } from 'lucide-react';
import {
  deletePincodeRuleDoc,
  saveCodPolicySettings,
  savePincodeRuleDoc,
  saveShippingMethodRule,
  toggleAdminSupplierActive,
  toggleProductCodEligibility,
} from '../../services/adminService';
import type {
  AdminCategoryRecord,
  AdminProductRecord,
  AdminSupplierRecord,
} from '../../types/admin';
import type { AdminCodSettings, PincodeRule, ShippingMethod } from '../../types/payment';
import { formatInr } from '../../utils/commerce';

interface AdminCodProps {
  codSettings: AdminCodSettings;
  categories: AdminCategoryRecord[];
  suppliers: AdminSupplierRecord[];
  products: AdminProductRecord[];
  shippingMethods: ShippingMethod[];
  pincodeRules: PincodeRule[];
  onChanged: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export function AdminCod({
  codSettings,
  categories,
  suppliers,
  products,
  shippingMethods,
  pincodeRules,
  onChanged,
  onNotify,
}: AdminCodProps) {
  const [policy, setPolicy] = useState<AdminCodSettings>(codSettings);
  const [savingPolicy, setSavingPolicy] = useState(false);

  const [newPin, setNewPin] = useState('');
  const [newCity, setNewCity] = useState('');
  const [newState, setNewState] = useState('');
  const [newPinCod, setNewPinCod] = useState(true);
  const [newPinMax, setNewPinMax] = useState('5000');
  const [savingPin, setSavingPin] = useState(false);

  const handleSavePolicy = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPolicy(true);
    try {
      await saveCodPolicySettings(policy);
      await onChanged();
      onNotify('COD policy saved to Firestore', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save COD policy.', 'error');
    } finally {
      setSavingPolicy(false);
    }
  };

  const toggleBlockedCategory = (catId: string) => {
    setPolicy((prev) => {
      const exists = prev.blockedCategories.includes(catId);
      return {
        ...prev,
        blockedCategories: exists
          ? prev.blockedCategories.filter((c) => c !== catId)
          : [...prev.blockedCategories, catId],
      };
    });
  };

  const toggleBlockedSupplier = (supId: string) => {
    setPolicy((prev) => {
      const exists = prev.blockedSupplierIds.includes(supId);
      return {
        ...prev,
        blockedSupplierIds: exists
          ? prev.blockedSupplierIds.filter((s) => s !== supId)
          : [...prev.blockedSupplierIds, supId],
      };
    });
  };

  const handleAddPinRule = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(newPin.trim())) {
      onNotify('PIN code must be exactly 6 digits.', 'error');
      return;
    }
    setSavingPin(true);
    try {
      await savePincodeRuleDoc({
        pincode: newPin.trim(),
        city: newCity.trim() || 'City',
        state: newState.trim() || 'State',
        serviceable: true,
        supportsCod: newPinCod,
        codMaxAmountInr: newPinCod ? Math.max(0, Number(newPinMax) || 0) : 0,
        deliveryDaysOffset: 0,
      });
      setNewPin('');
      setNewCity('');
      setNewState('');
      await onChanged();
      onNotify(`PIN rule ${newPin.trim()} saved`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save PIN rule.', 'error');
    } finally {
      setSavingPin(false);
    }
  };

  const handleDeletePin = async (pin: string) => {
    try {
      await deletePincodeRuleDoc(pin);
      await onChanged();
      onNotify(`PIN rule ${pin} removed`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete PIN rule.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold text-[#111827]">COD Eligibility Management</h1>
        <p className="mt-1 text-sm text-gray-600">
          Configure global COD limits, supplier rules, product flags, shipping-method rules, and PIN-code restrictions.
        </p>
      </div>

      <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-900">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
        <span>
          COD remains unavailable at checkout unless ALL 7 checks pass simultaneously: Admin policy,
          PIN serviceability, PIN COD support, Supplier COD support, Product COD eligibility,
          Shipping method COD support, and order value limits.
        </span>
      </div>

      {/* Global COD Policy Form */}
      <form
        onSubmit={(e) => void handleSavePolicy(e)}
        className="space-y-5 rounded-2xl border border-gray-200 bg-white p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-heading text-base font-bold text-[#111827]">Global COD Policy</h2>
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-[#111827]">
            <input
              type="checkbox"
              checked={policy.codEnabled}
              onChange={(e) => setPolicy({ ...policy, codEnabled: e.target.checked })}
              className="h-4 w-4 accent-[#7C3AED]"
            />
            <span>{policy.codEnabled ? 'COD Enabled Globally' : 'COD Disabled Globally'}</span>
          </label>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-semibold text-[#111827]">Min Order Amount (₹)</label>
            <input
              type="number"
              min="0"
              value={policy.minOrderAmountInr}
              onChange={(e) =>
                setPolicy({ ...policy, minOrderAmountInr: Number(e.target.value) || 0 })
              }
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#111827]">Max Order Amount (₹)</label>
            <input
              type="number"
              min="0"
              value={policy.maxOrderAmountInr}
              onChange={(e) =>
                setPolicy({ ...policy, maxOrderAmountInr: Number(e.target.value) || 0 })
              }
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#111827]">COD Handling Fee (₹)</label>
            <input
              type="number"
              min="0"
              max="500"
              value={policy.codHandlingFeeInr}
              onChange={(e) =>
                setPolicy({ ...policy, codHandlingFeeInr: Number(e.target.value) || 0 })
              }
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={policy.requireVerifiedPincode}
            onChange={(e) => setPolicy({ ...policy, requireVerifiedPincode: e.target.checked })}
            className="h-4 w-4 accent-[#7C3AED]"
          />
          <span>Require PIN code to exist in verified directory before allowing COD</span>
        </label>

        {categories.length > 0 && (
          <div>
            <p className="text-xs font-semibold text-[#111827]">Block COD for Categories:</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {categories.map((cat) => {
                const blocked = policy.blockedCategories.includes(cat.categoryId);
                return (
                  <button
                    key={cat.categoryId}
                    type="button"
                    onClick={() => toggleBlockedCategory(cat.categoryId)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      blocked
                        ? 'border-red-300 bg-red-50 text-red-700'
                        : 'border-gray-200 bg-[#F9FAFB] text-gray-700 hover:border-gray-300'
                    }`}
                  >
                    {blocked ? `Blocked: ${cat.name}` : cat.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {suppliers.length > 0 && (
          <div>
            <p className="text-xs font-semibold text-[#111827]">Block COD for Suppliers:</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {suppliers.map((sup) => {
                const blocked = policy.blockedSupplierIds.includes(sup.supplierId);
                return (
                  <button
                    key={sup.supplierId}
                    type="button"
                    onClick={() => toggleBlockedSupplier(sup.supplierId)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      blocked
                        ? 'border-red-300 bg-red-50 text-red-700'
                        : 'border-gray-200 bg-[#F9FAFB] text-gray-700 hover:border-gray-300'
                    }`}
                  >
                    {blocked ? `Blocked: ${sup.supplierName}` : sup.supplierName}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingPolicy}
            className="inline-flex items-center gap-2 rounded-lg bg-[#7C3AED] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            <span>{savingPolicy ? 'Saving…' : 'Save COD Policy'}</span>
          </button>
        </div>
      </form>

      {/* Shipping Method Restrictions */}
      <section className="rounded-2xl border border-gray-200 bg-white p-6">
        <h2 className="font-heading text-base font-bold text-[#111827]">
          Shipping-Method COD Restrictions ({shippingMethods.length})
        </h2>
        {shippingMethods.length === 0 ? (
          <p className="mt-2 text-xs text-gray-500">
            No shipping methods stored in Firestore yet. Configure shipping lanes in your Firestore shippingMethods collection.
          </p>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
            {shippingMethods.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 p-4"
              >
                <div>
                  <p className="text-sm font-semibold text-[#111827]">{m.name}</p>
                  <p className="text-xs text-gray-500">
                    {formatInr(m.baseChargeInr)} · {m.estimatedDaysMin}–{m.estimatedDaysMax} days
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await saveShippingMethodRule({ ...m, supportsCod: !m.supportsCod });
                      await onChanged();
                      onNotify(`Updated COD support for ${m.name}`, 'info');
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Update failed.', 'error');
                    }
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    m.supportsCod
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-gray-100 text-gray-600'
                  }`}
                >
                  {m.supportsCod ? 'COD On' : 'COD Off'}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* PIN-Code Restrictions */}
      <section className="rounded-2xl border border-gray-200 bg-white p-6">
        <h2 className="font-heading text-base font-bold text-[#111827]">
          PIN-Code COD Directory ({pincodeRules.length})
        </h2>

        <form onSubmit={(e) => void handleAddPinRule(e)} className="mt-4 flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-gray-600">PIN Code</label>
            <input
              required
              maxLength={6}
              value={newPin}
              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="400001"
              className="tabular-nums mt-1 w-28 rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-gray-600">City</label>
            <input
              required
              value={newCity}
              onChange={(e) => setNewCity(e.target.value)}
              placeholder="Mumbai"
              className="mt-1 w-32 rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-gray-600">State</label>
            <input
              required
              value={newState}
              onChange={(e) => setNewState(e.target.value)}
              placeholder="Maharashtra"
              className="mt-1 w-36 rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-gray-600">Max COD (₹)</label>
            <input
              type="number"
              min="0"
              value={newPinMax}
              onChange={(e) => setNewPinMax(e.target.value)}
              className="tabular-nums mt-1 w-28 rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <label className="mb-2 flex cursor-pointer items-center gap-1.5 text-xs font-medium">
            <input
              type="checkbox"
              checked={newPinCod}
              onChange={(e) => setNewPinCod(e.target.checked)}
              className="h-4 w-4 accent-[#7C3AED]"
            />
            COD OK
          </label>
          <button
            type="submit"
            disabled={savingPin}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#111827] px-4 py-2 text-sm font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-60"
          >
            <Plus className="h-4 w-4" />
            Add PIN
          </button>
        </form>

        {pincodeRules.length > 0 && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead className="border-b border-gray-200 bg-[#F9FAFB] font-semibold uppercase text-gray-500">
                <tr>
                  <th className="px-3 py-2.5">PIN</th>
                  <th className="px-3 py-2.5">City / State</th>
                  <th className="px-3 py-2.5">COD</th>
                  <th className="px-3 py-2.5">Max Amount</th>
                  <th className="px-3 py-2.5 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {pincodeRules.map((rule) => (
                  <tr key={rule.pincode}>
                    <td className="tabular-nums px-3 py-2.5 font-semibold text-[#111827]">
                      {rule.pincode}
                    </td>
                    <td className="px-3 py-2.5 text-gray-700">
                      {rule.city}, {rule.state}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={
                          rule.supportsCod ? 'font-semibold text-emerald-700' : 'text-red-600'
                        }
                      >
                        {rule.supportsCod ? 'Supported' : 'Prepaid only'}
                      </span>
                    </td>
                    <td className="tabular-nums px-3 py-2.5 text-gray-700">
                      {rule.supportsCod ? formatInr(rule.codMaxAmountInr) : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDeletePin(rule.pincode)}
                        className="rounded p-1 text-red-600 hover:bg-red-50"
                        title="Remove PIN rule"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Quick Product & Supplier COD Toggle Lists */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-gray-200 bg-white p-6">
          <h2 className="font-heading text-base font-bold text-[#111827]">
            Product-Level COD Flags ({products.length})
          </h2>
          {products.length === 0 ? (
            <p className="mt-2 text-xs text-gray-500">No products in Firestore yet.</p>
          ) : (
            <ul className="mt-3 max-h-72 divide-y divide-gray-100 overflow-y-auto">
              {products.map((p) => (
                <li key={p.productId} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                  <span className="truncate font-medium text-[#111827]">{p.name}</span>
                  <button
                    type="button"
                    onClick={async () => {
                      await toggleProductCodEligibility(p.productId, !p.codEligibleByProduct);
                      await onChanged();
                      onNotify(`Updated COD flag for ${p.name}`, 'info');
                    }}
                    className={`shrink-0 rounded px-2.5 py-1 font-semibold ${
                      p.codEligibleByProduct
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-gray-100 text-gray-600'
                    }`}
                  >
                    {p.codEligibleByProduct ? 'Allowed' : 'Off'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-gray-200 bg-white p-6">
          <h2 className="font-heading text-base font-bold text-[#111827]">
            Supplier Activation ({suppliers.length})
          </h2>
          {suppliers.length === 0 ? (
            <p className="mt-2 text-xs text-gray-500">No suppliers in Firestore yet.</p>
          ) : (
            <ul className="mt-3 max-h-72 divide-y divide-gray-100 overflow-y-auto">
              {suppliers.map((s) => (
                <li key={s.supplierId} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#111827]">{s.supplierName}</p>
                    <p className="text-[11px] text-gray-500">
                      COD supported by partner: {s.supportsCod ? 'Yes' : 'No'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await toggleAdminSupplierActive(s.supplierId, !s.isActive);
                      await onChanged();
                      onNotify(`${s.supplierName} ${!s.isActive ? 'enabled' : 'disabled'}`, 'info');
                    }}
                    className={`shrink-0 rounded px-2.5 py-1 font-semibold ${
                      s.isActive
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-gray-100 text-gray-600'
                    }`}
                  >
                    {s.isActive ? 'Enabled' : 'Disabled'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
