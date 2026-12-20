import { FormEvent, useEffect, useState } from 'react';
import {
  Activity,
  Boxes,
  Globe,
  KeyRound,
  Layers,
  Lock,
  Pencil,
  Plus,
  Power,
  ShieldAlert,
  ShieldCheck,
  Truck,
  X,
} from 'lucide-react';
import { AdminCjPanel } from './AdminCjPanel';
import {
  computeLandedPricingBreakdown,
  convertAmountToInr,
  formatInrWithDecimals,
  formatUsd,
  isValidExchangeRate,
} from '../../services/currencyConversionService';
import {
  loadAdminPricingRules,
  resolveEffectiveCategoryRule,
  subscribeAdminPricingRules,
  type AdminPricingRulesState,
} from '../../utils/pricingRules';
import {
  registerRealCjSupplierInFirestore,
  saveAdminSupplier,
  saveAdminSupplierProductMapping,
  saveProductSupplierMappingDoc,
  saveSupplierCredentialReference,
  saveSupplierInventoryDoc,
  toggleAdminSupplierActive,
} from '../../services/adminService';
import {
  evaluateCentralCodEligibility,
  type CentralCodCheckResult,
} from '../../services/payment/codEligibilityService';
import { unifiedSupplierAdapters } from '../../services/suppliers';
import type { CjLiveDiagnosticsSnapshot } from '../../services/suppliers/cjDiagnostics';
import { getFrontendIntegrationStatuses } from '../../services/suppliers/integrationStatus';
import { classifySupplierVerification } from '../../services/suppliers/supplierEligibility';
import {
  REAL_CJ_SUPPLIER_ID,
  pickDefaultNonDemoSupplierId,
} from '../../services/suppliers/supplierAssignment';
import type {
  AdminApiLogRecord,
  AdminCategoryRecord,
  AdminCjSyncMeta,
  AdminInventoryRecord,
  AdminProductRecord,
  AdminProductSupplierMapping,
  AdminProductVariantRecord,
  AdminSupplierCategoryRecord,
  AdminSupplierCredentialRef,
  AdminSupplierOrderRecord,
  AdminSupplierProductRecord,
  AdminSupplierRecord,
  AdminSupplierShippingQuoteRecord,
} from '../../types/admin';
import type { PincodeRule, ShippingMethod } from '../../types/payment';
import { slugifyText } from '../../utils/adminMetrics';
import { formatInr } from '../../utils/commerce';

type SupplierTab = 'suppliers' | 'cjdropshipping' | 'credentials' | 'sync' | 'routing' | 'logs';

const CONTRACT_METHODS = [
  'authenticate()',
  'getProducts()',
  'getProductDetails()',
  'getVariants()',
  'getInventory()',
  'getShippingOptions()',
  'calculateShipping()',
  'checkCODAvailability()',
  'createOrder()',
  'getOrderStatus()',
  'getTrackingDetails()',
  'cancelOrder()',
  'processReturn()',
] as const;

const FORBIDDEN_SECRET_PATTERNS = /api[_-]?key|api[_-]?secret|password|secret[_-]?key|access[_-]?token|bearer /i;

interface AdminSuppliersProps {
  suppliers: AdminSupplierRecord[];
  supplierProducts: AdminSupplierProductRecord[];
  supplierCredentials: AdminSupplierCredentialRef[];
  productSupplierMappings: AdminProductSupplierMapping[];
  productVariants: AdminProductVariantRecord[];
  inventory: AdminInventoryRecord[];
  supplierOrders: AdminSupplierOrderRecord[];
  apiLogs: AdminApiLogRecord[];
  cjSyncMeta: AdminCjSyncMeta | null;
  cjDiagnostics?: CjLiveDiagnosticsSnapshot | null;
  onDiagnosticsUpdated?: (next: CjLiveDiagnosticsSnapshot) => void;
  supplierCategories: AdminSupplierCategoryRecord[];
  supplierShippingQuotes: AdminSupplierShippingQuoteRecord[];
  skartCategories: AdminCategoryRecord[];
  shippingMethods: ShippingMethod[];
  pincodeRules: PincodeRule[];
  products: AdminProductRecord[];
  onChanged: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export function AdminSuppliers({
  suppliers,
  supplierProducts,
  supplierCredentials,
  productSupplierMappings,
  productVariants,
  inventory,
  supplierOrders,
  apiLogs,
  cjSyncMeta,
  cjDiagnostics,
  onDiagnosticsUpdated,
  supplierCategories,
  supplierShippingQuotes,
  skartCategories,
  shippingMethods,
  pincodeRules,
  products,
  onChanged,
  onNotify,
}: AdminSuppliersProps) {
  const [activeTab, setActiveTab] = useState<SupplierTab>('suppliers');
  const [pricingRules, setPricingRules] = useState<AdminPricingRulesState>(() =>
    loadAdminPricingRules()
  );

  useEffect(() => {
    return subscribeAdminPricingRules((updated) => setPricingRules(updated));
  }, []);

  const fxRateValid = isValidExchangeRate(pricingRules.usdToInrRate);

  const integrations = getFrontendIntegrationStatuses();
  const cjAuthBadge = cjDiagnostics
    ? cjDiagnostics.authStatusLabel
    : cjSyncMeta?.connectionStatus === 'Connected' || cjSyncMeta?.connectionStatus === 'connected'
      ? 'Authentication Connected'
      : cjSyncMeta?.connectionStatus === 'Authentication Failed' || cjSyncMeta?.connectionStatus === 'auth_failed'
        ? 'API Request Failed'
        : 'Configuration Missing';
  const cjLiveApiBadge = cjDiagnostics
    ? cjDiagnostics.liveProductApisStatusLabel
    : cjAuthBadge === 'Configuration Missing'
      ? 'Configuration Missing'
      : 'Live Product APIs Disabled';
  const cjCombinedSummary =
    cjAuthBadge === 'Authentication Connected' && cjLiveApiBadge === 'Live Product APIs Ready'
      ? 'Authentication Connected · Live Product APIs Ready'
      : `${cjAuthBadge} · ${cjLiveApiBadge}`;
  const productMap = new Map(products.map((p) => [p.productId, p]));
  const supplierMap = new Map(suppliers.map((s) => [s.supplierId, s]));
  const credMap = new Map(supplierCredentials.map((c) => [c.supplierId, c]));

  // Supplier modal state
  const [supModal, setSupModal] = useState(false);
  const [editingSupId, setEditingSupId] = useState<string | null>(null);
  const [supName, setSupName] = useState('');
  const [adapterKey, setAdapterKey] =
    useState<AdminSupplierRecord['adapterKey']>('indian_domestic');
  const [supStatus, setSupStatus] = useState<AdminSupplierRecord['status']>('disabled');
  const [warehouseCountry, setWarehouseCountry] = useState('IN');
  const [supportedCountriesText, setSupportedCountriesText] = useState('IN');
  const [supportsCod, setSupportsCod] = useState(false);
  const [isActive, setIsActive] = useState(false);
  const [supError, setSupError] = useState('');
  const [savingSup, setSavingSup] = useState(false);
  const [registeringCj, setRegisteringCj] = useState(false);

  const hasRealCjSupplierDoc = suppliers.some(
    (s) => s.supplierId.trim().toLowerCase() === REAL_CJ_SUPPLIER_ID
  );

  const handleRegisterRealCj = async () => {
    setRegisteringCj(true);
    try {
      await registerRealCjSupplierInFirestore(cjDiagnostics);
      await onChanged();
      onNotify(
        'Registered official CJdropshipping supplier record (Prepaid only · unverified until live API check)',
        'success'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to register CJdropshipping supplier.',
        'error'
      );
    } finally {
      setRegisteringCj(false);
    }
  };

  // Credential reference modal state
  const [credModal, setCredModal] = useState(false);
  const [credSupplierId, setCredSupplierId] = useState('');
  const [credRef, setCredRef] = useState('');
  const [credStatus, setCredStatus] =
    useState<AdminSupplierCredentialRef['status']>('reference_saved');
  const [credError, setCredError] = useState('');
  const [savingCred, setSavingCred] = useState(false);

  // Private SKU cost modal state
  const [mapModal, setMapModal] = useState(false);
  const [mapProductId, setMapProductId] = useState('');
  const [mapSupplierId, setMapSupplierId] = useState('');
  const [mapSku, setMapSku] = useState('');
  const [mapCost, setMapCost] = useState('');
  const [mapCurrency, setMapCurrency] = useState<'INR' | 'USD'>('INR');
  const [mapStock, setMapStock] = useState('0');
  const [mapCodSku, setMapCodSku] = useState(false);
  const [mapError, setMapError] = useState('');
  const [savingMap, setSavingMap] = useState(false);

  // Priority routing mapping modal state
  const [routeMapModal, setRouteMapModal] = useState(false);
  const [rmProductId, setRmProductId] = useState('');
  const [rmSupplierId, setRmSupplierId] = useState('');
  const [rmSupProductId, setRmSupProductId] = useState('');
  const [rmSupVariantId, setRmSupVariantId] = useState('');
  const [rmSku, setRmSku] = useState('');
  const [rmPriority, setRmPriority] = useState('1');
  const [rmActive, setRmActive] = useState(true);
  const [rmError, setRmError] = useState('');
  const [savingRm, setSavingRm] = useState(false);

  // Inventory editor modal state
  const [invModal, setInvModal] = useState(false);
  const [invProductId, setInvProductId] = useState('');
  const [invSupplierId, setInvSupplierId] = useState('');
  const [invSku, setInvSku] = useState('');
  const [invQty, setInvQty] = useState('0');
  const [invError, setInvError] = useState('');
  const [savingInv, setSavingInv] = useState(false);

  // Central COD preview tester state (read-only simulation)
  const [codSup, setCodSup] = useState<'true' | 'false' | 'unknown'>('unknown');
  const [codProd, setCodProd] = useState<'true' | 'false' | 'unknown'>('true');
  const [codShip, setCodShip] = useState<'true' | 'false' | 'unknown'>('true');
  const [codPin, setCodPin] = useState<'true' | 'false' | 'unknown'>('true');
  const [codDest, setCodDest] = useState<'true' | 'false' | 'unknown'>('unknown');
  const [codAmount, setCodAmount] = useState('1499');
  const [codMax, setCodMax] = useState('10000');

  const toTriState = (v: 'true' | 'false' | 'unknown'): boolean | null =>
    v === 'true' ? true : v === 'false' ? false : null;

  const codPreview: CentralCodCheckResult = evaluateCentralCodEligibility({
    supplierSupportsCod: toTriState(codSup),
    productSupportsCod: toTriState(codProd),
    shippingMethodSupportsCod: toTriState(codShip),
    pincodeServiceable: toTriState(codPin),
    supplierPermitsDestinationCod: toTriState(codDest),
    orderSubtotalInr: Number(codAmount) || 0,
    supplierMaxCodInr: Number(codMax) || undefined,
    adminCodEnabled: true,
  });

  // Handlers
  const openCreateSupplier = () => {
    setEditingSupId(null);
    setSupName('');
    setAdapterKey('indian_domestic');
    setSupStatus('disabled');
    setWarehouseCountry('IN');
    setSupportedCountriesText('IN');
    setSupportsCod(false);
    setIsActive(false);
    setSupError('');
    setSupModal(true);
  };

  const openEditSupplier = (s: AdminSupplierRecord) => {
    setEditingSupId(s.supplierId);
    setSupName(s.supplierName);
    setAdapterKey(s.adapterKey);
    setSupStatus(s.status);
    setWarehouseCountry(s.warehouseCountry);
    setSupportedCountriesText(s.supportedCountries.join(', '));
    setSupportsCod(s.supportsCod);
    setIsActive(s.isActive);
    setSupError('');
    setSupModal(true);
  };

  const handleSaveSupplier = async (e: FormEvent) => {
    e.preventDefault();
    setSupError('');
    if (supName.trim().length < 2) {
      setSupError('Supplier name must be at least 2 characters.');
      return;
    }
    const countries = supportedCountriesText
      .split(',')
      .map((c) => c.trim().toUpperCase())
      .filter((c) => /^[A-Z]{2,4}$/.test(c));
    if (countries.length === 0) {
      setSupError('Enter at least one valid ISO country code (e.g., IN, US).');
      return;
    }
    setSavingSup(true);
    try {
      const id = editingSupId || `sup-${slugifyText(supName)}`;
      const classification = classifySupplierVerification({
        supplierId: id,
        adapterKey,
        integrationStatus: 'disabled_not_configured',
        supportsCod,
      });
      const safeSupportsCod = classification.codAllowedBySupplier;
      const paymentMethods = safeSupportsCod ? ['upi', 'cod'] : ['upi'];
      await saveAdminSupplier(
        {
          supplierId: id,
          supplierName: supName.trim(),
          adapterKey,
          integrationStatus: 'disabled_not_configured',
          status: supStatus,
          supportedCountries: Array.from(new Set(countries)),
          supportedPaymentMethods: paymentMethods,
          supportsCod: safeSupportsCod,
          warehouseCountry: warehouseCountry.trim().toUpperCase() || 'IN',
          isActive,
        },
        !editingSupId
      );
      setSupModal(false);
      await onChanged();
      onNotify(editingSupId ? 'Supplier updated' : 'Supplier record added', 'success');
    } catch (err) {
      setSupError(err instanceof Error ? err.message : 'Unable to save supplier.');
    } finally {
      setSavingSup(false);
    }
  };

  const handleToggleSupplier = async (s: AdminSupplierRecord) => {
    try {
      await toggleAdminSupplierActive(s.supplierId, !s.isActive);
      await onChanged();
      onNotify(`${s.supplierName} ${!s.isActive ? 'enabled' : 'disabled'}`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update supplier.', 'error');
    }
  };

  const openCredModal = (supplierId?: string) => {
    const chosenId = supplierId || pickDefaultNonDemoSupplierId(suppliers) || '';
    const existing = credMap.get(chosenId);
    setCredSupplierId(chosenId);
    setCredRef(existing?.credentialReference ?? '');
    setCredStatus(existing?.status ?? 'reference_saved');
    setCredError('');
    setCredModal(true);
  };

  const handleSaveCred = async (e: FormEvent) => {
    e.preventDefault();
    setCredError('');
    const trimmed = credRef.trim();
    if (!credSupplierId) {
      setCredError('Select a supplier record first.');
      return;
    }
    if (trimmed.length < 4) {
      setCredError('Enter a valid Secret Manager reference identifier.');
      return;
    }
    if (FORBIDDEN_SECRET_PATTERNS.test(trimmed) && !trimmed.startsWith('projects/') && !trimmed.startsWith('secret://')) {
      setCredError(
        'Do not enter raw API keys, tokens, or passwords here. Enter only a Secret Manager reference path (e.g., secret://skart-supplier-ref).'
      );
      return;
    }
    setSavingCred(true);
    try {
      await saveSupplierCredentialReference({
        supplierId: credSupplierId,
        credentialReference: trimmed,
        status: credStatus === 'verified' ? 'reference_saved' : credStatus,
      });
      setCredModal(false);
      await onChanged();
      onNotify('Credential reference saved (no secrets stored)', 'success');
    } catch (err) {
      setCredError(err instanceof Error ? err.message : 'Could not save credential reference.');
    } finally {
      setSavingCred(false);
    }
  };

  const openCreateMapping = () => {
    setMapProductId(products[0]?.productId ?? '');
    setMapSupplierId(pickDefaultNonDemoSupplierId(suppliers) || '');
    setMapSku('');
    setMapCost('');
    setMapCurrency('INR');
    setMapStock('0');
    setMapCodSku(false);
    setMapError('');
    setMapModal(true);
  };

  const handleSaveMapping = async (e: FormEvent) => {
    e.preventDefault();
    setMapError('');
    if (!mapProductId || !mapSupplierId || !mapSku.trim()) {
      setMapError('Select a product, supplier, and enter the supplier SKU.');
      return;
    }
    const cost = Number(mapCost);
    if (!Number.isFinite(cost) || cost < 0) {
      setMapError('Enter a valid non-negative purchase cost.');
      return;
    }
    setSavingMap(true);
    try {
      await saveAdminSupplierProductMapping({
        supplierProductId: `sp_${mapProductId}`,
        productId: mapProductId,
        supplierId: mapSupplierId,
        supplierSKU: mapSku.trim(),
        supplierCost: cost,
        supplierVariantId: '',
        wholesaleCurrency: mapCurrency,
        stockQuantity: Math.max(0, Math.round(Number(mapStock) || 0)),
        codSupportedBySupplierSku: mapCodSku,
      });
      setMapModal(false);
      await onChanged();
      onNotify('Private supplier-product cost mapping saved', 'success');
    } catch (err) {
      setMapError(err instanceof Error ? err.message : 'Could not save mapping.');
    } finally {
      setSavingMap(false);
    }
  };

  const openRouteMappingModal = (existing?: AdminProductSupplierMapping) => {
    setRmProductId(existing?.skartProductId ?? products[0]?.productId ?? '');
    setRmSupplierId(existing?.supplierId ?? pickDefaultNonDemoSupplierId(suppliers));
    setRmSupProductId(existing?.supplierProductId ?? '');
    setRmSupVariantId(existing?.supplierVariantId ?? '');
    setRmSku(existing?.supplierSKU ?? '');
    setRmPriority(String(existing?.priority ?? 1));
    setRmActive(existing ? existing.isActive : true);
    setRmError('');
    setRouteMapModal(true);
  };

  const handleSaveRouteMapping = async (e: FormEvent) => {
    e.preventDefault();
    setRmError('');
    if (!rmProductId || !rmSupplierId || !rmSku.trim()) {
      setRmError('Product, supplier, and supplier SKU are required.');
      return;
    }
    setSavingRm(true);
    try {
      await saveProductSupplierMappingDoc({
        skartProductId: rmProductId,
        supplierId: rmSupplierId,
        supplierProductId: rmSupProductId.trim() || `sp_${rmProductId}_${rmSupplierId}`,
        supplierVariantId: rmSupVariantId.trim(),
        supplierSKU: rmSku.trim(),
        priority: Math.max(1, Math.min(100, Number(rmPriority) || 1)),
        isActive: rmActive,
      });
      setRouteMapModal(false);
      await onChanged();
      onNotify('Product-supplier routing mapping saved', 'success');
    } catch (err) {
      setRmError(err instanceof Error ? err.message : 'Unable to save routing mapping.');
    } finally {
      setSavingRm(false);
    }
  };

  const openInventoryModal = (existing?: AdminInventoryRecord) => {
    setInvProductId(existing?.skartProductId ?? products[0]?.productId ?? '');
    setInvSupplierId(existing?.supplierId ?? pickDefaultNonDemoSupplierId(suppliers));
    setInvSku(existing?.supplierSKU ?? '');
    setInvQty(String(existing?.availableQuantity ?? 0));
    setInvError('');
    setInvModal(true);
  };

  const handleSaveInventory = async (e: FormEvent) => {
    e.preventDefault();
    setInvError('');
    if (!invProductId || !invSupplierId || !invSku.trim()) {
      setInvError('Product, supplier, and supplier SKU are required.');
      return;
    }
    setSavingInv(true);
    try {
      await saveSupplierInventoryDoc({
        skartProductId: invProductId,
        supplierId: invSupplierId,
        supplierSKU: invSku.trim(),
        availableQuantity: Math.max(0, Math.round(Number(invQty) || 0)),
      });
      setInvModal(false);
      await onChanged();
      onNotify('Supplier inventory updated', 'success');
    } catch (err) {
      setInvError(err instanceof Error ? err.message : 'Unable to save inventory.');
    } finally {
      setSavingInv(false);
    }
  };

  const tabs: Array<{ id: SupplierTab; label: string; icon: typeof Truck; count?: number }> = [
    { id: 'suppliers', label: 'Suppliers & Adapters', icon: Truck, count: suppliers.length },
    { id: 'cjdropshipping', label: 'CJdropshipping V2.0', icon: Globe },
    { id: 'credentials', label: 'Credentials (Ref)', icon: KeyRound, count: supplierCredentials.length },
    {
      id: 'sync',
      label: 'Mappings & Stock',
      icon: Boxes,
      count: productSupplierMappings.length + inventory.length,
    },
    { id: 'routing', label: 'Shipping & COD', icon: ShieldCheck, count: shippingMethods.length },
    { id: 'logs', label: 'Logs & Orders', icon: Activity, count: supplierOrders.length + apiLogs.length },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold text-[#111827]">
            Multi-Supplier Operations
          </h1>
          <p className="mt-1 text-sm text-gray-600">
            Modular supplier adapters, secret references, SKU routing, stock sync records, COD checks, and API logs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={products.length === 0 || suppliers.length === 0}
            onClick={openCreateMapping}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-[#111827] hover:bg-gray-50 disabled:opacity-50"
          >
            <Plus className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
            <span>Map SKU Cost</span>
          </button>
          <button
            type="button"
            onClick={openCreateSupplier}
            className="inline-flex items-center gap-2 rounded-lg bg-[#7C3AED] px-4 py-2 text-sm font-semibold text-white hover:bg-[#6D28D9]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add Supplier</span>
          </button>
        </div>
      </div>

      {/* Honest Security & Status Banner */}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-gray-200 bg-[#F9FAFB] p-4 text-xs leading-relaxed text-gray-700">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#7C3AED]" aria-hidden="true" />
          <span>
            <strong>Supplier Security Policy:</strong> CJdropshipping V2.0 —{' '}
            <span className="font-semibold text-[#111827]">{cjCombinedSummary}</span>.
            {cjDiagnostics?.reason ? ` ${cjDiagnostics.reason}` : ''} All supplier API keys and
            tokens remain isolated server-side, and supplier fulfilment orders are never submitted
            automatically.
          </span>
        </div>
        {activeTab !== 'cjdropshipping' && (
          <button
            type="button"
            onClick={() => setActiveTab('cjdropshipping')}
            className="shrink-0 rounded-lg border border-[#DDD6FE] bg-white px-3 py-1.5 text-xs font-semibold text-[#5B21B6] hover:bg-[#F5F3FF]"
          >
            Open CJ Diagnostics &amp; Discovery Test
          </button>
        )}
      </div>

      {/* Section Tabs */}
      <div className="overflow-x-auto border-b border-gray-200">
        <nav className="flex min-w-max gap-1" aria-label="Supplier operation tabs">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold transition-colors ${
                  active
                    ? 'border-[#7C3AED] text-[#7C3AED]'
                    : 'border-transparent text-gray-600 hover:border-gray-300 hover:text-[#111827]'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{t.label}</span>
                {typeof t.count === 'number' && (
                  <span className="tabular-nums text-xs text-gray-400">({t.count})</span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* TAB 1: SUPPLIERS & ADAPTERS */}
      {activeTab === 'cjdropshipping' && (
        <AdminCjPanel
          meta={cjSyncMeta}
          cjDiagnostics={cjDiagnostics}
          onDiagnosticsUpdated={onDiagnosticsUpdated}
          supplierCategories={supplierCategories}
          supplierShippingQuotes={supplierShippingQuotes}
          skartCategories={skartCategories}
          products={products}
          productVariants={productVariants}
          productSupplierMappings={productSupplierMappings}
          supplierProducts={supplierProducts}
          inventory={inventory}
          apiLogs={apiLogs}
          onChanged={onChanged}
          onNotify={onNotify}
        />
      )}

      {activeTab === 'suppliers' && (
        <div className="space-y-6">
          <section className="rounded-2xl border border-gray-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
                <h2 className="font-heading text-base font-bold text-[#111827]">
                  Supplier Adapter Registry ({unifiedSupplierAdapters.length})
                </h2>
              </div>
              <span className="text-xs font-medium text-gray-600">
                13-method common interface · Server-verified connections only
              </span>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
              {unifiedSupplierAdapters.map((adapter) => {
                const statusBadge =
                  adapter.adapterKey === 'cjdropshipping'
                    ? cjCombinedSummary
                    : adapter.isConnected
                      ? 'Authentication Connected'
                      : 'Configuration Missing';
                const badgeColor =
                  adapter.adapterKey === 'cjdropshipping'
                    ? cjLiveApiBadge === 'Live Product APIs Ready' &&
                      cjAuthBadge === 'Authentication Connected'
                      ? 'text-emerald-700'
                      : cjLiveApiBadge === 'API Request Failed' ||
                          cjAuthBadge === 'API Request Failed'
                        ? 'text-red-700'
                        : 'text-amber-700'
                    : adapter.isConnected
                      ? 'text-emerald-700'
                      : 'text-amber-700';
                return (
                  <div
                    key={adapter.adapterKey}
                    className="rounded-xl border border-gray-200 bg-[#F9FAFB] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[#111827]">
                        {adapter.displayName}
                      </span>
                      <span className={`text-xs font-semibold ${badgeColor}`}>
                        {statusBadge}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-gray-500">
                      adapterKey: {adapter.adapterKey}
                    </p>
                  </div>
                );
              })}
            </div>

            <div className="mt-4 rounded-xl border border-gray-100 bg-gray-50 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                Shared 13-Method Adapter Contract
              </p>
              <p className="mt-1.5 font-mono text-[11px] leading-relaxed text-gray-600">
                {CONTRACT_METHODS.join(' · ')}
              </p>
            </div>
          </section>

          <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-5 py-4">
              <h2 className="font-heading text-base font-bold text-[#111827]">
                Supplier Records ({suppliers.length})
              </h2>
              <div className="flex flex-wrap items-center gap-3">
                {!hasRealCjSupplierDoc && (
                  <button
                    type="button"
                    disabled={registeringCj}
                    onClick={() => void handleRegisterRealCj()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#7C3AED] bg-[#F5F3FF] px-3 py-1.5 text-xs font-semibold text-[#5B21B6] hover:bg-purple-100 disabled:opacity-60"
                  >
                    <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{registeringCj ? 'Registering…' : 'Register CJdropshipping Supplier'}</span>
                  </button>
                )}
                {suppliers.length > 0 && (
                  <p className="text-xs text-gray-600">
                    {(() => {
                      let verified = 0;
                      let demo = 0;
                      let unverified = 0;
                      for (const s of suppliers) {
                        const c = classifySupplierVerification({
                          supplierId: s.supplierId,
                          adapterKey: s.adapterKey,
                          integrationStatus: s.integrationStatus,
                          supportsCod: s.supportsCod,
                        });
                        if (c.isDemo) demo += 1;
                        else if (c.isVerified) verified += 1;
                        else unverified += 1;
                      }
                      return `${verified} verified · ${unverified} unverified/prepaid · ${demo} demo reference`;
                    })()}
                  </p>
                )}
              </div>
            </div>
            {suppliers.length === 0 ? (
              <div className="px-6 py-10 text-center text-sm text-gray-600">
                No supplier records in Firestore yet. Click &ldquo;Add Supplier&rdquo; to register a supplier.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-left text-sm">
                  <thead className="border-b border-gray-200 bg-[#F9FAFB] text-xs font-semibold uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-4 py-3">Supplier</th>
                      <th className="px-4 py-3">Adapter</th>
                      <th className="px-4 py-3">Countries</th>
                      <th className="px-4 py-3">API Status</th>
                      <th className="px-4 py-3">Payments</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {suppliers.map((sup) => {
                      const cls = classifySupplierVerification({
                        supplierId: sup.supplierId,
                        adapterKey: sup.adapterKey,
                        integrationStatus: sup.integrationStatus,
                        supportsCod: sup.supportsCod,
                      });
                      const paymentLabel = cls.isCj
                        ? 'Prepaid only (CJ COD disabled)'
                        : cls.isDemo
                          ? 'Demo — No COD'
                          : !cls.isVerified
                            ? 'Prepaid only (Unverified)'
                            : cls.codAllowedBySupplier
                              ? 'UPI, COD (Verified)'
                              : 'UPI only';
                      return (
                        <tr key={sup.supplierId} className="hover:bg-[#F9FAFB]">
                          <td className="px-4 py-3">
                            <p className="font-semibold text-[#111827]">{sup.supplierName}</p>
                            <p className="font-mono text-[11px] text-gray-500">{sup.supplierId}</p>
                            <p
                              className={`mt-0.5 text-[11px] font-semibold ${
                                cls.isVerified && !cls.isDemo
                                  ? 'text-emerald-700'
                                  : cls.isDemo
                                    ? 'text-red-700'
                                    : 'text-amber-700'
                              }`}
                            >
                              {cls.badgeLabel}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-xs font-medium text-gray-700">
                            {sup.adapterKey}
                          </td>
                          <td className="px-4 py-3 text-xs text-gray-700">
                            {sup.supportedCountries.join(', ') || sup.warehouseCountry}
                          </td>
                          <td className="px-4 py-3 text-xs font-semibold text-amber-700">
                            {sup.integrationStatus.replace(/_/g, ' ')}
                          </td>
                          <td className="px-4 py-3 text-xs text-gray-700">
                            {paymentLabel}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <span
                              className={
                                sup.isActive && !cls.isDemo
                                  ? 'font-semibold text-emerald-700'
                                  : 'text-gray-500'
                              }
                            >
                              {cls.isDemo ? 'demo reference' : sup.isActive ? sup.status : 'disabled'}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleToggleSupplier(sup)}
                                className="rounded-lg p-1.5 text-gray-600 hover:bg-gray-100"
                                title={sup.isActive ? 'Disable supplier' : 'Enable supplier'}
                              >
                                <Power className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditSupplier(sup)}
                                className="rounded-lg p-1.5 text-[#7C3AED] hover:bg-[#F5F3FF]"
                                title="Edit supplier"
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-gray-200 bg-white p-5">
            <h2 className="font-heading text-base font-bold text-[#111827]">
              Server Environment Secret Requirements
            </h2>
            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
              {integrations.map((int) => {
                const isCj = int.key === 'cjdropshipping';
                const statusText = isCj ? cjCombinedSummary : 'Configuration Missing';
                const statusTone = isCj
                  ? cjLiveApiBadge === 'Live Product APIs Ready' &&
                    cjAuthBadge === 'Authentication Connected'
                    ? 'text-emerald-700'
                    : cjLiveApiBadge === 'API Request Failed' ||
                        cjAuthBadge === 'API Request Failed'
                      ? 'text-red-700'
                      : 'text-amber-700'
                  : 'text-amber-700';
                const secretNames = isCj
                  ? cjDiagnostics
                    ? `CJ_API_KEY (${cjDiagnostics.hasCjApiKey ? 'Configured' : 'Missing'}) · CJ_WEBHOOK_SECRET (webhooks only)`
                    : 'CJ_API_KEY (required for Auth & Product APIs)'
                  : int.requiredServerSecrets.join(', ');
                const flagSummary = isCj
                  ? cjDiagnostics
                    ? `ENABLE_CJ_LIVE_PRODUCT_APIS=${String(cjDiagnostics.featureFlags.enableCjLiveProductApis)}`
                    : 'ENABLE_CJ_LIVE_PRODUCT_APIS'
                  : int.enableFlagName;

                return (
                  <div key={int.key} className="rounded-xl border border-gray-100 bg-[#F9FAFB] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[#111827]">{int.label}</span>
                      <span className={`text-xs font-semibold ${statusTone}`}>{statusText}</span>
                    </div>
                    <p className="mt-1.5 text-xs text-gray-600">
                      Server secret names: {secretNames}
                    </p>
                    <p className="mt-1 font-mono text-[11px] text-gray-500">
                      Flag: {flagSummary}
                    </p>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: CREDENTIAL REFERENCES ONLY */}
      {activeTab === 'credentials' && (
        <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-5 py-4">
            <div>
              <h2 className="font-heading text-base font-bold text-[#111827]">
                Supplier Credential References ({supplierCredentials.length})
              </h2>
              <p className="mt-0.5 text-xs text-gray-600">
                Stores Secret Manager reference identifiers only. Firestore rules reject plaintext apiKey, apiSecret, password, secretKey, accessToken, or webhookSecret fields.
              </p>
            </div>
            <button
              type="button"
              disabled={suppliers.length === 0}
              onClick={() => openCredModal()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#7C3AED] px-4 py-2 text-sm font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-50"
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <span>Save Reference</span>
            </button>
          </div>
          {suppliers.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-gray-600">
              Add a supplier record first before attaching a Secret Manager reference.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-sm">
                <thead className="border-b border-gray-200 bg-[#F9FAFB] text-xs font-semibold uppercase tracking-wide text-gray-500">
                  <tr>
                    <th className="px-4 py-3">Supplier</th>
                    <th className="px-4 py-3">Secret Manager Reference</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Configured</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {suppliers.map((sup) => {
                    const cred = credMap.get(sup.supplierId);
                    return (
                      <tr key={sup.supplierId} className="hover:bg-[#F9FAFB]">
                        <td className="px-4 py-3">
                          <p className="font-semibold text-[#111827]">{sup.supplierName}</p>
                          <p className="font-mono text-[11px] text-gray-500">{sup.supplierId}</p>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-gray-700">
                          {cred?.credentialReference || '— Not configured —'}
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold text-amber-700">
                          {cred ? cred.status.replace(/_/g, ' ') : 'not configured'}
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-500">
                          {cred ? new Date(cred.configuredAtIso).toLocaleDateString('en-IN') : '—'}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openCredModal(sup.supplierId)}
                            className="text-xs font-semibold text-[#7C3AED] hover:underline"
                          >
                            {cred ? 'Update Ref' : 'Add Ref'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: SYNC, MAPPINGS & STOCK */}
      {activeTab === 'sync' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-xs leading-relaxed text-indigo-950">
            <strong>Price Protection Invariant:</strong> Product synchronization updates supplier
            purchase costs and stock levels only. SKART selling prices are{' '}
            <strong>never overwritten automatically</strong> during sync. Automated live sync runs
            are currently paused until supplier API credentials are connected.
          </div>

          {/* Routing Mappings */}
          <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-5 py-4">
              <h2 className="font-heading text-base font-bold text-[#111827]">
                Product–Supplier Routing Mappings ({productSupplierMappings.length})
              </h2>
              <button
                type="button"
                disabled={products.length === 0 || suppliers.length === 0}
                onClick={() => openRouteMappingModal()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#111827] hover:bg-gray-50 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5 text-[#7C3AED]" aria-hidden="true" />
                Add Routing Map
              </button>
            </div>
            {productSupplierMappings.length === 0 ? (
              <div className="px-6 py-10 text-center text-sm text-gray-600">
                No routing mappings created yet. Priority rules let one SKART product map to multiple backup suppliers.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead className="border-b border-gray-200 bg-[#F9FAFB] text-xs font-semibold uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-4 py-3">SKART Product</th>
                      <th className="px-4 py-3">Supplier</th>
                      <th className="px-4 py-3">Supplier SKU</th>
                      <th className="px-4 py-3">Priority</th>
                      <th className="px-4 py-3">State</th>
                      <th className="px-4 py-3 text-right">Edit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {productSupplierMappings.map((m) => (
                      <tr key={m.mappingId} className="hover:bg-[#F9FAFB]">
                        <td className="px-4 py-3">
                          <p className="font-semibold text-[#111827]">
                            {productMap.get(m.skartProductId)?.name || m.skartProductId}
                          </p>
                          <p className="font-mono text-[11px] text-gray-500">{m.skartProductId}</p>
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-700">
                          {supplierMap.get(m.supplierId)?.supplierName || m.supplierId}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-gray-700">
                          {m.supplierSKU}
                        </td>
                        <td className="tabular-nums px-4 py-3 text-xs font-semibold text-[#111827]">
                          P{m.priority}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span className={m.isActive ? 'font-semibold text-emerald-700' : 'text-gray-500'}>
                            {m.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openRouteMappingModal(m)}
                            className="text-xs font-semibold text-[#7C3AED] hover:underline"
                          >
                            Edit
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Supplier Inventory Table */}
          <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-5 py-4">
              <h2 className="font-heading text-base font-bold text-[#111827]">
                Supplier Inventory Records ({inventory.length})
              </h2>
              <button
                type="button"
                disabled={products.length === 0 || suppliers.length === 0}
                onClick={() => openInventoryModal()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#111827] hover:bg-gray-50 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5 text-[#7C3AED]" aria-hidden="true" />
                Update Stock
              </button>
            </div>
            {inventory.length === 0 ? (
              <div className="px-6 py-10 text-center text-sm text-gray-600">
                No synced inventory documents exist yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-sm">
                  <thead className="border-b border-gray-200 bg-[#F9FAFB] text-xs font-semibold uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-4 py-3">SKART Product</th>
                      <th className="px-4 py-3">Supplier</th>
                      <th className="px-4 py-3">Supplier SKU</th>
                      <th className="px-4 py-3">Available Qty</th>
                      <th className="px-4 py-3">Updated</th>
                      <th className="px-4 py-3 text-right">Edit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {inventory.map((inv) => (
                      <tr key={inv.inventoryId} className="hover:bg-[#F9FAFB]">
                        <td className="px-4 py-3 font-semibold text-[#111827]">
                          {productMap.get(inv.skartProductId)?.name || inv.skartProductId}
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-700">
                          {supplierMap.get(inv.supplierId)?.supplierName || inv.supplierId}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-gray-700">
                          {inv.supplierSKU}
                        </td>
                        <td
                          className={`tabular-nums px-4 py-3 text-sm font-semibold ${
                            inv.availableQuantity > 0 ? 'text-emerald-700' : 'text-red-600'
                          }`}
                        >
                          {inv.availableQuantity}
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-500">
                          {new Date(inv.lastUpdatedAtIso).toLocaleDateString('en-IN')}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openInventoryModal(inv)}
                            className="text-xs font-semibold text-[#7C3AED] hover:underline"
                          >
                            Edit
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Private Purchase Cost Table */}
          <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
            <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
                <h2 className="font-heading text-base font-bold text-[#111827]">
                  Private Purchase Costs ({supplierProducts.length})
                </h2>
              </div>
              <span className="text-xs font-medium text-gray-500">Admin-only collection</span>
            </div>
            {supplierProducts.length === 0 ? (
              <div className="px-6 py-10 text-center text-sm text-gray-600">
                No supplier-product purchase cost records yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[960px] text-left text-sm">
                  <thead className="border-b border-gray-200 bg-[#F9FAFB] text-xs font-semibold uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-4 py-3">SKART Product</th>
                      <th className="px-4 py-3">Supplier</th>
                      <th className="px-4 py-3">Supplier SKU</th>
                      <th className="px-4 py-3">Purchase Cost (USD / INR)</th>
                      <th className="px-4 py-3">Landed Cost Breakdown (INR)</th>
                      <th className="px-4 py-3">Selling / Est. Profit (INR)</th>
                      <th className="px-4 py-3">Stock</th>
                      <th className="px-4 py-3">SKU COD</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {supplierProducts.map((sp) => {
                      const prod = productMap.get(sp.productId);
                      const isUsd = sp.wholesaleCurrency === 'USD';
                      const catRule = resolveEffectiveCategoryRule(
                        pricingRules,
                        prod?.categoryId
                      ).rule;
                      const bd = computeLandedPricingBreakdown({
                        supplierCost: sp.supplierCost,
                        supplierCurrency: sp.wholesaleCurrency,
                        usdToInrRate: fxRateValid ? pricingRules.usdToInrRate : null,
                        fallbackShippingCostInr: catRule.shippingCostInr,
                        otherCostsInr: catRule.otherCostsInr,
                        sellingPriceInr: prod?.sellingPrice ?? 0,
                      });
                      const directConv = isUsd
                        ? convertAmountToInr(
                            sp.supplierCost,
                            sp.wholesaleCurrency,
                            pricingRules.usdToInrRate
                          )
                        : null;
                      return (
                        <tr key={sp.supplierProductId} className="hover:bg-[#F9FAFB]">
                          <td className="px-4 py-3">
                            <p className="font-semibold text-[#111827]">
                              {prod?.name || sp.productId}
                            </p>
                            <p className="text-xs text-gray-500">{sp.productId}</p>
                          </td>
                          <td className="px-4 py-3 text-xs text-gray-700">
                            {supplierMap.get(sp.supplierId)?.supplierName || sp.supplierId}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-gray-700">
                            {sp.supplierSKU}
                          </td>
                          <td className="tabular-nums px-4 py-3 text-xs">
                            {isUsd ? (
                              <div>
                                <p className="font-semibold text-[#111827]">
                                  {formatUsd(sp.supplierCost)}
                                </p>
                                {directConv?.ok && directConv.inrAmount !== null ? (
                                  <p className="mt-0.5 font-semibold text-[#7C3AED]">
                                    {formatInrWithDecimals(directConv.inrAmount)}
                                    <span className="ml-1 font-normal text-gray-500">
                                      (@ ₹{pricingRules.usdToInrRate})
                                    </span>
                                  </p>
                                ) : (
                                  <p className="mt-0.5 font-semibold text-red-600">
                                    FX rate required
                                  </p>
                                )}
                              </div>
                            ) : (
                              <span className="text-sm font-semibold text-[#111827]">
                                {formatInrWithDecimals(sp.supplierCost)}
                              </span>
                            )}
                          </td>
                          <td className="tabular-nums px-4 py-3 text-xs">
                            {bd.totalLandedCostInr !== null ? (
                              <div className="space-y-0.5">
                                <p className="font-semibold text-[#111827]">
                                  Landed: {formatInrWithDecimals(bd.totalLandedCostInr)}
                                </p>
                                <p className="text-[11px] text-gray-500">
                                  Ship {formatInrWithDecimals(bd.shippingCostInr)} + Other{' '}
                                  {formatInrWithDecimals(bd.otherCostsInr)}
                                </p>
                              </div>
                            ) : (
                              <span className="font-medium text-red-600">
                                {bd.blockReason || 'FX rate required'}
                              </span>
                            )}
                          </td>
                          <td className="tabular-nums px-4 py-3 text-xs">
                            {prod && prod.sellingPrice > 0 ? (
                              <div className="space-y-0.5">
                                <p className="font-semibold text-[#111827]">
                                  Sell: {formatInr(prod.sellingPrice)}
                                </p>
                                {bd.estimatedGrossProfitInr !== null ? (
                                  <p
                                    className={`font-semibold ${
                                      bd.estimatedGrossProfitInr < 0
                                        ? 'text-red-600'
                                        : 'text-emerald-700'
                                    }`}
                                  >
                                    Profit: {formatInrWithDecimals(bd.estimatedGrossProfitInr)}
                                    {bd.grossMarginPct !== null ? ` (${bd.grossMarginPct}%)` : ''}
                                  </p>
                                ) : (
                                  <p className="text-[11px] text-gray-400">Profit: —</p>
                                )}
                              </div>
                            ) : (
                              <span className="text-gray-400">Unset (Draft)</span>
                            )}
                          </td>
                          <td className="tabular-nums px-4 py-3 text-xs text-gray-700">
                            {sp.stockQuantity}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <span
                              className={
                                sp.codSupportedBySupplierSku
                                  ? 'font-semibold text-emerald-700'
                                  : 'text-gray-500'
                              }
                            >
                              {sp.codSupportedBySupplierSku ? 'Eligible' : 'No COD'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 4: SHIPPING, ROUTING & COD */}
      {activeTab === 'routing' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-gray-200 bg-white p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                Shipping Methods
              </p>
              <p className="tabular-nums mt-2 font-heading text-2xl font-bold text-[#111827]">
                {shippingMethods.length}
              </p>
              <p className="mt-1 text-xs text-gray-500">
                Configure rates &amp; COD flags in COD Controls.
              </p>
            </div>
            <div className="rounded-2xl border border-gray-200 bg-white p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                PIN Code Rules
              </p>
              <p className="tabular-nums mt-2 font-heading text-2xl font-bold text-[#111827]">
                {pincodeRules.length}
              </p>
              <p className="mt-1 text-xs text-gray-500">
                Unverified PIN codes default to prepaid UPI only.
              </p>
            </div>
            <div className="rounded-2xl border border-gray-200 bg-white p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                Auto-Submit Guard
              </p>
              <p className="mt-2 font-heading text-lg font-bold text-amber-700">Manual Review Only</p>
              <p className="mt-1 text-xs text-gray-500">
                Multi-supplier plans split cleanly without calling live APIs.
              </p>
            </div>
          </div>

          {/* Central COD Eligibility Tester */}
          <section className="rounded-2xl border border-gray-200 bg-white p-6">
            <h2 className="font-heading text-base font-bold text-[#111827]">
              Central COD Eligibility Engine Simulator
            </h2>
            <p className="mt-1 text-xs text-gray-600">
              Preview how SKART&apos;s central eligibility engine classifies COD. Whenever any check is{' '}
              <strong>Unknown</strong>, COD stays hidden and <strong>UPI / prepaid</strong> remains default.
            </p>

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[
                { label: 'Supplier Supports COD', value: codSup, set: setCodSup },
                { label: 'Product Supports COD', value: codProd, set: setCodProd },
                { label: 'Shipping Method COD', value: codShip, set: setCodShip },
                { label: 'PIN Code Serviceable', value: codPin, set: setCodPin },
                { label: 'Supplier Permits Destination COD', value: codDest, set: setCodDest },
              ].map((item) => (
                <div key={item.label}>
                  <label className="block text-xs font-semibold text-[#111827]">{item.label}</label>
                  <select
                    value={item.value}
                    onChange={(e) => item.set(e.target.value as 'true' | 'false' | 'unknown')}
                    className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="true">Yes (Verified)</option>
                    <option value="false">No (Unsupported)</option>
                    <option value="unknown">Unknown / Unverified</option>
                  </select>
                </div>
              ))}

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Subtotal (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={codAmount}
                    onChange={(e) => setCodAmount(e.target.value)}
                    className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Max COD (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={codMax}
                    onChange={(e) => setCodMax(e.target.value)}
                    className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
            </div>

            <div
              className={`mt-5 rounded-xl border p-4 ${
                codPreview.status === 'COD_AVAILABLE'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                  : codPreview.status === 'COD_UNAVAILABLE'
                    ? 'border-red-200 bg-red-50 text-red-950'
                    : 'border-amber-200 bg-amber-50 text-amber-950'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-sm font-bold">{codPreview.status}</span>
                <span className="text-xs font-semibold">
                  Show COD at checkout: {codPreview.displayCodOption ? 'Yes' : 'No (Hidden)'} · Default:{' '}
                  {codPreview.defaultPaymentMethod.toUpperCase()}
                </span>
              </div>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-xs">
                {codPreview.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          </section>
        </div>
      )}

      {/* TAB 5: API LOGS & SUPPLIER ORDERS */}
      {activeTab === 'logs' && (
        <div className="space-y-6">
          <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
            <div className="border-b border-gray-200 px-5 py-4">
              <h2 className="font-heading text-base font-bold text-[#111827]">
                Supplier Fulfilment Orders ({supplierOrders.length})
              </h2>
              <p className="mt-0.5 text-xs text-gray-600">
                Split supplier order records protected by unique idempotency keys. No orders are auto-submitted.
              </p>
            </div>
            {supplierOrders.length === 0 ? (
              <div className="px-6 py-10 text-center text-sm text-gray-600">
                No supplier fulfilment orders recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[740px] text-left text-sm">
                  <thead className="border-b border-gray-200 bg-[#F9FAFB] text-xs font-semibold uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-4 py-3">SKART Order</th>
                      <th className="px-4 py-3">Supplier</th>
                      <th className="px-4 py-3">Idempotency Key</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Tracking</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {supplierOrders.map((so) => (
                      <tr key={so.supplierOrderId} className="hover:bg-[#F9FAFB]">
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-[#111827]">
                          {so.skartOrderId}
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-700">
                          {supplierMap.get(so.supplierId)?.supplierName || so.supplierId}
                        </td>
                        <td className="max-w-[200px] truncate px-4 py-3 font-mono text-[11px] text-gray-500">
                          {so.idempotencyKey}
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold text-amber-700">
                          {so.orderStatus.replace(/_/g, ' ')}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-gray-600">
                          {so.trackingNumber || 'Pending'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
            <div className="border-b border-gray-200 px-5 py-4">
              <h2 className="font-heading text-base font-bold text-[#111827]">
                Immutable API &amp; Error Logs ({apiLogs.length})
              </h2>
              <p className="mt-0.5 text-xs text-gray-600">
                Append-only log entries written by server-side Cloud Functions. Updates and deletes are blocked by Firestore rules.
              </p>
            </div>
            {apiLogs.length === 0 ? (
              <div className="px-6 py-10 text-center text-sm text-gray-600">
                No supplier API error or operation logs recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[740px] text-left text-sm">
                  <thead className="border-b border-gray-200 bg-[#F9FAFB] text-xs font-semibold uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-4 py-3">Timestamp</th>
                      <th className="px-4 py-3">Supplier</th>
                      <th className="px-4 py-3">Operation</th>
                      <th className="px-4 py-3">Status / Code</th>
                      <th className="px-4 py-3">Message</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {apiLogs.map((log) => (
                      <tr key={log.logId} className="hover:bg-[#F9FAFB]">
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-gray-500">
                          {new Date(log.timestampIso).toLocaleString('en-IN')}
                        </td>
                        <td className="px-4 py-3 text-xs font-medium text-[#111827]">
                          {log.supplierId}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-gray-700">
                          {log.operation}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span
                            className={
                              log.status === 'ok'
                                ? 'font-semibold text-emerald-700'
                                : log.status === 'warning'
                                  ? 'font-semibold text-amber-700'
                                  : 'font-semibold text-red-700'
                            }
                          >
                            {log.errorCode || log.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-700">{log.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Supplier Add/Edit Modal */}
      {supModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
              <h2 className="font-heading text-lg font-bold text-[#111827]">
                {editingSupId ? 'Edit Supplier' : 'Add Supplier'}
              </h2>
              <button
                type="button"
                onClick={() => setSupModal(false)}
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveSupplier(e)} className="space-y-4 p-6">
              {supError && (
                <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
                  {supError}
                </p>
              )}
              <div>
                <label className="block text-xs font-semibold text-[#111827]">Supplier Name *</label>
                <input
                  required
                  value={supName}
                  onChange={(e) => setSupName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Adapter Module</label>
                  <select
                    value={adapterKey}
                    onChange={(e) =>
                      setAdapterKey(e.target.value as AdminSupplierRecord['adapterKey'])
                    }
                    className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="cjdropshipping">CJdropshipping</option>
                    <option value="indian_domestic">Indian Supplier</option>
                    <option value="additional_supplier">Additional Supplier</option>
                    <option value="custom_supplier">Custom Supplier</option>
                    <option value="authorized_brand">Authorized Brand</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Lifecycle Status</label>
                  <select
                    value={supStatus}
                    onChange={(e) => setSupStatus(e.target.value as AdminSupplierRecord['status'])}
                    className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="disabled">Disabled</option>
                    <option value="paused">Paused</option>
                    <option value="active">Active</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Origin Country</label>
                  <input
                    maxLength={4}
                    value={warehouseCountry}
                    onChange={(e) => setWarehouseCountry(e.target.value.toUpperCase())}
                    className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">
                    Supported Countries
                  </label>
                  <input
                    value={supportedCountriesText}
                    onChange={(e) => setSupportedCountriesText(e.target.value)}
                    placeholder="IN, US"
                    className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="space-y-2 text-sm">
                {(() => {
                  const existingSup = editingSupId
                    ? suppliers.find((s) => s.supplierId === editingSupId)
                    : undefined;
                  const modalCls = classifySupplierVerification({
                    supplierId: editingSupId || `sup-${slugifyText(supName || 'new')}`,
                    adapterKey,
                    integrationStatus: existingSup?.integrationStatus ?? 'disabled_not_configured',
                    supportsCod,
                  });
                  const codBlocked = !modalCls.isVerified || modalCls.isDemo || modalCls.isCj;
                  return (
                    <div className="space-y-1">
                      <label className={`flex items-center gap-2 ${codBlocked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
                        <input
                          type="checkbox"
                          disabled={codBlocked}
                          checked={codBlocked ? false : supportsCod}
                          onChange={(e) => setSupportsCod(e.target.checked)}
                          className="h-4 w-4 accent-[#7C3AED]"
                        />
                        <span>Supplier supports Cash on Delivery</span>
                      </label>
                      {codBlocked && (
                        <p className="text-[11px] text-amber-800">
                          {modalCls.isCj
                            ? 'COD is permanently disabled for CJdropshipping suppliers (Prepaid only).'
                            : modalCls.isDemo
                              ? 'Demo reference suppliers cannot offer Cash on Delivery.'
                              : 'COD requires a verified supplier integration before it can be enabled.'}
                        </p>
                      )}
                    </div>
                  );
                })()}
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="h-4 w-4 accent-[#7C3AED]"
                  />
                  <span>Enable supplier record</span>
                </label>
              </div>
              <div className="flex justify-end gap-2.5 border-t border-gray-200 pt-4">
                <button
                  type="button"
                  onClick={() => setSupModal(false)}
                  className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSup}
                  className="rounded-lg bg-[#7C3AED] px-5 py-2 text-sm font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
                >
                  {savingSup ? 'Saving…' : 'Save Supplier'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Credential Reference Modal */}
      {credModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
              <h2 className="font-heading text-lg font-bold text-[#111827]">
                Save Secret Reference
              </h2>
              <button
                type="button"
                onClick={() => setCredModal(false)}
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveCred(e)} className="space-y-4 p-6">
              {credError && (
                <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
                  {credError}
                </p>
              )}
              <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
                Enter only a Secret Manager reference path. Never paste actual API keys or passwords.
              </p>
              <div>
                <label className="block text-xs font-semibold text-[#111827]">Supplier</label>
                <select
                  value={credSupplierId}
                  onChange={(e) => setCredSupplierId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Select supplier…</option>
                  {suppliers.map((s) => (
                    <option key={s.supplierId} value={s.supplierId}>
                      {s.supplierName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#111827]">
                  Secret Manager Reference *
                </label>
                <input
                  required
                  value={credRef}
                  onChange={(e) => setCredRef(e.target.value)}
                  placeholder="secret://projects/skart/secrets/supplier-ref"
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#111827]">Status</label>
                <select
                  value={credStatus}
                  onChange={(e) =>
                    setCredStatus(e.target.value as AdminSupplierCredentialRef['status'])
                  }
                  className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="reference_saved">Reference Saved (Unverified)</option>
                  <option value="not_configured">Not Configured</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>
              <div className="flex justify-end gap-2.5 border-t border-gray-200 pt-4">
                <button
                  type="button"
                  onClick={() => setCredModal(false)}
                  className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCred}
                  className="rounded-lg bg-[#7C3AED] px-5 py-2 text-sm font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
                >
                  {savingCred ? 'Saving…' : 'Save Reference'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SKU Cost Mapping Modal */}
      {mapModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
              <h2 className="font-heading text-lg font-bold text-[#111827]">Map Supplier SKU Cost</h2>
              <button
                type="button"
                onClick={() => setMapModal(false)}
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveMapping(e)} className="space-y-4 p-6">
              {mapError && (
                <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
                  {mapError}
                </p>
              )}
              <div>
                <label className="block text-xs font-semibold text-[#111827]">SKART Product</label>
                <select
                  value={mapProductId}
                  onChange={(e) => setMapProductId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                >
                  {products.map((p) => (
                    <option key={p.productId} value={p.productId}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#111827]">Supplier</label>
                <select
                  value={mapSupplierId}
                  onChange={(e) => setMapSupplierId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Select supplier…</option>
                  {suppliers.map((s) => (
                    <option key={s.supplierId} value={s.supplierId}>
                      {s.supplierName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#111827]">Supplier SKU *</label>
                <input
                  required
                  value={mapSku}
                  onChange={(e) => setMapSku(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-[#111827]">Purchase Cost</label>
                  <input
                    required
                    type="number"
                    min="0"
                    step="0.01"
                    value={mapCost}
                    onChange={(e) => setMapCost(e.target.value)}
                    className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Currency</label>
                  <select
                    value={mapCurrency}
                    onChange={(e) => setMapCurrency(e.target.value as 'INR' | 'USD')}
                    className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="INR">INR</option>
                    <option value="USD">USD</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#111827]">Stock Quantity</label>
                <input
                  type="number"
                  min="0"
                  value={mapStock}
                  onChange={(e) => setMapStock(e.target.value)}
                  className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
              </div>
              {(() => {
                const chosenSup = supplierMap.get(mapSupplierId);
                const mapCls = classifySupplierVerification({
                  supplierId: mapSupplierId,
                  adapterKey: chosenSup?.adapterKey,
                  integrationStatus: chosenSup?.integrationStatus,
                  supportsCod: chosenSup?.supportsCod,
                });
                const skuCodBlocked = !mapCls.codAllowedBySupplier;
                return (
                  <div className="space-y-1">
                    <label
                      className={`flex items-center gap-2 text-sm ${
                        skuCodBlocked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={skuCodBlocked}
                        checked={skuCodBlocked ? false : mapCodSku}
                        onChange={(e) => setMapCodSku(e.target.checked)}
                        className="h-4 w-4 accent-[#7C3AED]"
                      />
                      <span>SKU supports Cash on Delivery</span>
                    </label>
                    {skuCodBlocked && (
                      <p className="text-[11px] text-amber-800">{mapCls.codReason}</p>
                    )}
                  </div>
                );
              })()}
              <div className="flex justify-end gap-2.5 border-t border-gray-200 pt-4">
                <button
                  type="button"
                  onClick={() => setMapModal(false)}
                  className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingMap}
                  className="rounded-lg bg-[#7C3AED] px-5 py-2 text-sm font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
                >
                  {savingMap ? 'Saving…' : 'Save Mapping'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Routing Map Modal */}
      {routeMapModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
              <h2 className="font-heading text-lg font-bold text-[#111827]">
                Product Routing Mapping
              </h2>
              <button
                type="button"
                onClick={() => setRouteMapModal(false)}
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveRouteMapping(e)} className="space-y-4 p-6">
              {rmError && (
                <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
                  {rmError}
                </p>
              )}
              <div>
                <label className="block text-xs font-semibold text-[#111827]">SKART Product</label>
                <select
                  value={rmProductId}
                  onChange={(e) => setRmProductId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                >
                  {products.map((p) => (
                    <option key={p.productId} value={p.productId}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#111827]">Supplier</label>
                <select
                  value={rmSupplierId}
                  onChange={(e) => setRmSupplierId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Select supplier…</option>
                  {suppliers.map((s) => (
                    <option key={s.supplierId} value={s.supplierId}>
                      {s.supplierName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Supplier SKU *</label>
                  <input
                    required
                    value={rmSku}
                    onChange={(e) => setRmSku(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Priority (1 = Top)</label>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={rmPriority}
                    onChange={(e) => setRmPriority(e.target.value)}
                    className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">External Product ID</label>
                  <input
                    value={rmSupProductId}
                    onChange={(e) => setRmSupProductId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">External Variant ID</label>
                  <input
                    value={rmSupVariantId}
                    onChange={(e) => setRmSupVariantId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={rmActive}
                  onChange={(e) => setRmActive(e.target.checked)}
                  className="h-4 w-4 accent-[#7C3AED]"
                />
                <span>Routing mapping is active</span>
              </label>
              <div className="flex justify-end gap-2.5 border-t border-gray-200 pt-4">
                <button
                  type="button"
                  onClick={() => setRouteMapModal(false)}
                  className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRm}
                  className="rounded-lg bg-[#7C3AED] px-5 py-2 text-sm font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
                >
                  {savingRm ? 'Saving…' : 'Save Routing Map'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inventory Editor Modal */}
      {invModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
              <h2 className="font-heading text-lg font-bold text-[#111827]">
                Update Supplier Inventory
              </h2>
              <button
                type="button"
                onClick={() => setInvModal(false)}
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveInventory(e)} className="space-y-4 p-6">
              {invError && (
                <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
                  {invError}
                </p>
              )}
              <div>
                <label className="block text-xs font-semibold text-[#111827]">SKART Product</label>
                <select
                  value={invProductId}
                  onChange={(e) => setInvProductId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                >
                  {products.map((p) => (
                    <option key={p.productId} value={p.productId}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#111827]">Supplier</label>
                <select
                  value={invSupplierId}
                  onChange={(e) => setInvSupplierId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Select supplier…</option>
                  {suppliers.map((s) => (
                    <option key={s.supplierId} value={s.supplierId}>
                      {s.supplierName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Supplier SKU *</label>
                  <input
                    required
                    value={invSku}
                    onChange={(e) => setInvSku(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Available Qty</label>
                  <input
                    type="number"
                    min="0"
                    value={invQty}
                    onChange={(e) => setInvQty(e.target.value)}
                    className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2.5 border-t border-gray-200 pt-4">
                <button
                  type="button"
                  onClick={() => setInvModal(false)}
                  className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingInv}
                  className="rounded-lg bg-[#7C3AED] px-5 py-2 text-sm font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
                >
                  {savingInv ? 'Saving…' : 'Save Stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
