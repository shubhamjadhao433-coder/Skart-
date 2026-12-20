import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  Eye,
  Globe,
  ImageOff,
  Lock,
  PackageSearch,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import {
  callCjAdminFunction,
  deleteSupplierCategoryMapping,
  importCjProductBundleToFirestore,
  logCjCategorySyncEvent,
  saveCjInventorySnapshotToFirestore,
  saveCjShippingQuoteToFirestore,
  saveSupplierCategoryMapping,
  tryUploadCjImagesToStorage,
} from '../../services/adminService';
import {
  planCjProductImport,
  type CjImportStatus,
} from '../../services/suppliers/cjProductImport';
import {
  CJ_REQUIRED_LIVE_ENDPOINTS,
  clampDiagnosticDiscoveryLimit,
  type CjLiveDiagnosticsSnapshot,
} from '../../services/suppliers/cjDiagnostics';
import { invokeCjBackend } from '../../services/cjApiTransport';
import { AdminCjBulkImportSection } from './AdminCjBulkImportSection';
import {
  findExistingCjProductMatch,
  type CjAvailableLogisticsMethod,
  type CjConnectionLabel,
  type CjFreightCalculationResult,
  type CjInventorySnapshotNormalized,
  type CjNormalizedVariant,
  type CjProductDetailNormalized,
  type CjProductListItem,
  type CjReachableCountryResult,
  type CjShippingVerificationStatus,
  type FlattenedCjCategory,
  type InventoryAvailabilityStatus,
} from '../../services/suppliers/cjDropshippingClient';
import type {
  AdminApiLogRecord,
  AdminCategoryRecord,
  AdminCjSyncMeta,
  AdminInventoryRecord,
  AdminProductRecord,
  AdminProductSupplierMapping,
  AdminProductVariantRecord,
  AdminSupplierCategoryRecord,
  AdminSupplierProductRecord,
  AdminSupplierShippingQuoteRecord,
} from '../../types/admin';
import {
  computeLandedPricingBreakdown,
  convertAmountToInr,
  convertUsdToInr,
  formatInrWithDecimals,
  formatUsd,
  isValidExchangeRate,
} from '../../services/currencyConversionService';
import {
  calculateRuleBasedPrice,
  calculateVariantPricingBreakdown,
  loadAdminPricingRules,
  resolveEffectiveCategoryRule,
  subscribeAdminPricingRules,
  type AdminPricingRulesState,
} from '../../utils/pricingRules';
import { DEFAULT_CATEGORIES_SEED } from '../../utils/adminMetrics';

interface AdminCjPanelProps {
  meta: AdminCjSyncMeta | null;
  cjDiagnostics?: CjLiveDiagnosticsSnapshot | null;
  onDiagnosticsUpdated?: (next: CjLiveDiagnosticsSnapshot) => void;
  supplierCategories: AdminSupplierCategoryRecord[];
  supplierShippingQuotes: AdminSupplierShippingQuoteRecord[];
  skartCategories: AdminCategoryRecord[];
  products: AdminProductRecord[];
  productVariants: AdminProductVariantRecord[];
  productSupplierMappings: AdminProductSupplierMapping[];
  supplierProducts: AdminSupplierProductRecord[];
  inventory: AdminInventoryRecord[];
  apiLogs: AdminApiLogRecord[];
  onChanged: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

interface CjTestAuthResponse extends Partial<CjLiveDiagnosticsSnapshot> {
  status: CjConnectionLabel;
  errorCode?: string;
  message: string;
  checkedAtIso: string;
  tokenExpiresAtIso?: string;
}

interface CjDiagnosticDiscoveryProduct {
  id: string;
  nameEn: string;
  sku: string;
  sellPrice: string | null;
  currency: string;
  categoryName: string;
  bigImage: string;
  warehouseInventoryNum: number | null;
}

interface CjDiagnosticDiscoveryResponse {
  ok: boolean;
  tested: boolean;
  readOnly: true;
  importedCount: 0;
  publishedCount: 0;
  limit: number;
  testedAtIso: string;
  sourceEndpoint: string;
  totalAvailableRecords?: number;
  apiPointsUsedThisRequest?: number;
  sessionApiPointsConsumed?: number;
  errorCode?: string;
  reason: string;
  diagnostics?: CjLiveDiagnosticsSnapshot;
  products: CjDiagnosticDiscoveryProduct[];
}

interface CjCategoriesResponse {
  sourceEndpoint: string;
  fetchedAtIso: string;
  totalCount: number;
  levelCounts: { level1: number; level2: number; level3: number };
  categories: FlattenedCjCategory[];
  cached: boolean;
}

interface CjProductsResponse {
  sourceEndpoint: string;
  fetchedAtIso: string;
  cached: boolean;
  deduplicated: boolean;
  apiPointsUsedThisRequest: number;
  sessionApiPointsConsumed: number;
  pageNumber: number;
  pageSize: number;
  totalRecords: number;
  totalPages: number;
  items: CjProductListItem[];
}

interface CjProductDetailResponse {
  sourceEndpoint: string;
  fetchedAtIso: string;
  cached: boolean;
  deduplicated: boolean;
  product: CjProductDetailNormalized;
}

interface CjVariantsResponse {
  sourceEndpoint: string;
  fetchedAtIso: string;
  cached: boolean;
  deduplicated: boolean;
  count: number;
  variants: CjNormalizedVariant[];
}

interface CjInventoryResponse {
  sourceEndpoint: string;
  fetchedAtIso: string;
  cached: boolean;
  deduplicated: boolean;
  apiPointsUsedThisRequest: number;
  sessionApiPointsConsumed: number;
  inventory: CjInventorySnapshotNormalized;
}

function inventoryStatusBadgeClass(status: InventoryAvailabilityStatus | undefined): string {
  switch (status) {
    case 'IN_STOCK':
      return 'border-emerald-200 bg-emerald-50 text-emerald-800';
    case 'LOW_STOCK':
      return 'border-amber-200 bg-amber-50 text-amber-800';
    case 'OUT_OF_STOCK':
      return 'border-red-200 bg-red-50 text-red-800';
    default:
      return 'border-slate-200 bg-slate-100 text-slate-700';
  }
}

function inventoryStatusLabel(status: InventoryAvailabilityStatus | undefined): string {
  switch (status) {
    case 'IN_STOCK':
      return 'IN STOCK';
    case 'LOW_STOCK':
      return 'LOW STOCK';
    case 'OUT_OF_STOCK':
      return 'OUT OF STOCK';
    default:
      return 'UNKNOWN';
  }
}

function stripHtmlTags(raw: string): string {
  return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function formatDims(v: CjNormalizedVariant): string {
  const parts = [v.variantLength, v.variantWidth, v.variantHeight];
  if (parts.every((p) => p === null)) return '—';
  return parts.map((p) => (p !== null ? String(p) : '—')).join(' × ');
}

const ALLOWED_STATUS_LABELS: ReadonlySet<CjConnectionLabel> = new Set([
  'Connected',
  'Authentication Failed',
  'Not Configured',
]);

function toStatusLabel(raw: string | undefined): CjConnectionLabel {
  if (raw === 'Connected' || raw === 'connected') return 'Connected';
  if (raw === 'Authentication Failed' || raw === 'auth_failed') return 'Authentication Failed';
  return 'Not Configured';
}

function formatTs(iso?: string): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'Never' : d.toLocaleString('en-IN');
}

function parseCjUsdPrice(raw: string | number | null | undefined): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  }
  if (!raw) return null;
  const first = String(raw).split(/[-–—]/)[0]?.replace(/[^0-9.]/g, '') ?? '';
  const num = Number(first);
  return first && Number.isFinite(num) && num > 0 ? num : null;
}

function shippingStatusBadgeClass(status: CjShippingVerificationStatus | undefined): string {
  switch (status) {
    case 'SHIPPING_AVAILABLE':
      return 'border-emerald-200 bg-emerald-50 text-emerald-800';
    case 'SHIPPING_UNAVAILABLE':
      return 'border-red-200 bg-red-50 text-red-800';
    case 'PINCODE_NOT_VERIFIED':
      return 'border-amber-200 bg-amber-50 text-amber-800';
    case 'QUOTE_EXPIRED':
      return 'border-orange-200 bg-orange-50 text-orange-800';
    default:
      return 'border-slate-200 bg-slate-100 text-slate-700';
  }
}

const LOCKED_ACTION_NOTICE =
  'Draft-first import & verified publishing enabled. Supplier orders, automatic stock sync, and unverified auto-publishing remain strictly disabled.';

const PAGE_SIZE = 40;

export function AdminCjPanel({
  meta,
  cjDiagnostics,
  onDiagnosticsUpdated,
  supplierCategories,
  supplierShippingQuotes,
  skartCategories,
  products,
  productVariants,
  productSupplierMappings,
  supplierProducts,
  inventory,
  apiLogs,
  onChanged,
  onNotify,
}: AdminCjPanelProps) {
  const [testing, setTesting] = useState(false);
  const [pricingRules, setPricingRules] = useState<AdminPricingRulesState>(() =>
    loadAdminPricingRules()
  );
  const [liveStatus, setLiveStatus] = useState<CjConnectionLabel | null>(
    cjDiagnostics?.status ?? null
  );
  const [serverDiag, setServerDiag] = useState<CjLiveDiagnosticsSnapshot | null>(
    cjDiagnostics ?? null
  );
  const [lastResult, setLastResult] = useState<{
    status: CjConnectionLabel;
    message: string;
    checkedAtIso: string;
    tokenExpiresAtIso?: string;
  } | null>(null);

  // Safe Read-Only Live Product Discovery Diagnostic Test (Max 5 products, no import/publish)
  const [diagTesting, setDiagTesting] = useState(false);
  const [diagKeyword, setDiagKeyword] = useState('');
  const [diagLimit, setDiagLimit] = useState('5');
  const [diagResult, setDiagResult] = useState<CjDiagnosticDiscoveryResponse | null>(null);

  // Phase 5A: CJ Category Fetching & Mapping State
  const [fetchingCats, setFetchingCats] = useState(false);
  const [catError, setCatError] = useState('');
  const [catPayload, setCatPayload] = useState<CjCategoriesResponse | null>(null);
  const [catSearch, setCatSearch] = useState('');
  const [catLevelFilter, setCatLevelFilter] = useState<'all' | '1' | '2' | '3'>('1');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [draftMappings, setDraftMappings] = useState<Record<string, string>>({});
  const [savingCatId, setSavingCatId] = useState('');
  const [deletingMappingId, setDeletingMappingId] = useState('');

  // Phase 5B: CJ Product Listing V2.0 (Browse & Preview Only — 50 points/uncached call)
  const [prodKeyword, setProdKeyword] = useState('');
  const [prodCategoryId, setProdCategoryId] = useState('');
  const [prodCountryCode, setProdCountryCode] = useState('');
  const [prodMinPrice, setProdMinPrice] = useState('');
  const [prodMaxPrice, setProdMaxPrice] = useState('');
  const [prodPageSize, setProdPageSize] = useState('10');
  const [prodLoading, setProdLoading] = useState(false);
  const [prodError, setProdError] = useState('');
  const [prodPayload, setProdPayload] = useState<CjProductsResponse | null>(null);
  const [previewProduct, setPreviewProduct] = useState<CjProductListItem | null>(null);

  // Phase 5C: CJ Product Details & Variants (On-demand read-only inspection)
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [detailData, setDetailData] = useState<CjProductDetailNormalized | null>(null);
  const [detailMeta, setDetailMeta] = useState<{ fetchedAtIso: string; cached: boolean; deduplicated: boolean } | null>(null);
  const [activeGalleryImage, setActiveGalleryImage] = useState('');
  const [variantsLoading, setVariantsLoading] = useState(false);
  const [variantsError, setVariantsError] = useState('');
  const [variantsList, setVariantsList] = useState<CjNormalizedVariant[]>([]);
  const [variantsMeta, setVariantsMeta] = useState<{ fetchedAtIso: string; cached: boolean; deduplicated: boolean } | null>(null);

  // Phase 5D: CJ Inventory & Stock Synchronization (10 API pts/uncached request, manual only)
  const [invMode, setInvMode] = useState<'by_pid' | 'by_vid' | 'by_sku'>('by_pid');
  const [invQuery, setInvQuery] = useState('');
  const [invLowStockThreshold, setInvLowStockThreshold] = useState('10');
  const [invLoading, setInvLoading] = useState(false);
  const [invError, setInvError] = useState('');
  const [invSaving, setInvSaving] = useState(false);
  const [invSnapshot, setInvSnapshot] = useState<CjInventorySnapshotNormalized | null>(null);
  const [invMeta, setInvMeta] = useState<{
    fetchedAtIso: string;
    cached: boolean;
    deduplicated: boolean;
    apiPointsUsedThisRequest: number;
    sessionApiPointsConsumed: number;
  } | null>(null);

  // Phase 5E: India Shipping Availability & Freight Calculation (admin-triggered only)
  const [shipProductId, setShipProductId] = useState('');
  const [shipVariantId, setShipVariantId] = useState('');
  const [shipSku, setShipSku] = useState('');
  const [shipOrigin, setShipOrigin] = useState('');
  const [shipPincode, setShipPincode] = useState('');
  const [shipQuantity, setShipQuantity] = useState('1');
  const [shipWeightG, setShipWeightG] = useState('');
  const [shipProductProp, setShipProductProp] = useState('ordinary');
  const [shipSelectedLogistics, setShipSelectedLogistics] = useState('');
  const [shipLoadingOp, setShipLoadingOp] = useState<'' | 'methods' | 'reach' | 'freight' | 'tip'>('');
  const [shipError, setShipError] = useState('');
  const [shipStatusMeta, setShipStatusMeta] = useState<{
    operation: string;
    fetchedAtIso: string;
    cached: boolean;
    deduplicated: boolean;
    apiPointsUsedThisRequest: number;
    sessionApiPointsConsumed: number;
  } | null>(null);
  const [shipMethods, setShipMethods] = useState<CjAvailableLogisticsMethod[]>([]);
  const [shipReachResult, setShipReachResult] = useState<CjReachableCountryResult | null>(null);
  const [shipFreightResult, setShipFreightResult] = useState<CjFreightCalculationResult | null>(null);
  const [shipSavingKey, setShipSavingKey] = useState('');

  // Phase 5F: One-click product import state
  const [importingById, setImportingById] = useState<Record<string, boolean>>({});
  const [importFeedbackById, setImportFeedbackById] = useState<
    Record<
      string,
      {
        status: CjImportStatus;
        message: string;
        productId?: string;
        warnings?: string[];
      }
    >
  >({});
  const [categoryPrompt, setCategoryPrompt] = useState<{
    item: CjProductListItem;
    cjCategoryId: string | null;
    cjCategoryName: string | null;
    bundle: {
      product: CjProductDetailNormalized;
      variants: CjNormalizedVariant[];
      sourceImageUrls: string[];
      warnings: string[];
    };
    selectedSkartCategoryId: string;
    saveMapping: boolean;
    updateExisting: boolean;
  } | null>(null);

  const cjLogs = apiLogs.filter((l) => l.supplierId === 'cjdropshipping');
  const cjImportLogs = useMemo(
    () =>
      cjLogs.filter(
        (l) =>
          l.operation === 'importProductDraft' ||
          l.operation === 'refreshImportedProduct' ||
          l.operation === 'importProductFailed'
      ),
    [cjLogs]
  );
  const importedProductByCjId = useMemo(() => {
    const map = new Map<string, AdminProductRecord>();
    for (const p of products) {
      if (p.supplierId === 'cjdropshipping' && p.supplierProductId) {
        map.set(p.supplierProductId, p);
      }
    }
    return map;
  }, [products]);
  const variantCountByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of productVariants) {
      map.set(v.productId, (map.get(v.productId) ?? 0) + 1);
    }
    return map;
  }, [productVariants]);
  const cjSavedInventory = useMemo(
    () =>
      inventory
        .filter((r) => r.supplierId === 'cjdropshipping')
        .sort((a, b) => (b.lastSyncedAtIso || b.lastUpdatedAtIso || '').localeCompare(a.lastSyncedAtIso || a.lastUpdatedAtIso || '')),
    [inventory]
  );
  const cjSavedShippingQuotes = useMemo(
    () =>
      supplierShippingQuotes
        .filter((q) => q.supplierId === 'cjdropshipping')
        .sort((a, b) => (b.checkedAtIso || '').localeCompare(a.checkedAtIso || '')),
    [supplierShippingQuotes]
  );
  const verifiedOriginCountries = useMemo(() => {
    const set = new Set<string>();
    if (invSnapshot) {
      for (const w of invSnapshot.warehouses) {
        if (w.verifiedWarehouseStatus === 'verified' && /^[A-Z]{2}$/.test(w.countryCode)) {
          set.add(w.countryCode);
        }
      }
    }
    for (const rec of cjSavedInventory) {
      if (rec.verifiedWarehouseStatus === 'verified' && rec.countryCode && /^[A-Z]{2}$/.test(rec.countryCode)) {
        set.add(rec.countryCode);
      }
    }
    return Array.from(set).sort();
  }, [invSnapshot, cjSavedInventory]);
  const cjSavedMappings = useMemo(
    () => supplierCategories.filter((c) => c.supplierId === 'cjdropshipping'),
    [supplierCategories]
  );

  const savedMappingByExtId = useMemo(() => {
    const map = new Map<string, AdminSupplierCategoryRecord>();
    for (const m of cjSavedMappings) {
      map.set(m.externalCategoryId, m);
    }
    return map;
  }, [cjSavedMappings]);

  const skartOptions = useMemo(() => {
    if (skartCategories.length > 0) {
      return skartCategories.map((c) => ({ id: c.categoryId, label: c.name }));
    }
    return DEFAULT_CATEGORIES_SEED.map((c) => ({ id: c.categoryId, label: c.name }));
  }, [skartCategories]);

  const skartNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const opt of skartOptions) map.set(opt.id, opt.label);
    return map;
  }, [skartOptions]);

  const effectiveDiag = serverDiag ?? cjDiagnostics ?? null;
  const statusLabel: CjConnectionLabel =
    liveStatus ?? effectiveDiag?.status ?? toStatusLabel(meta?.connectionStatus);
  const displayedCheckedAt =
    lastResult?.checkedAtIso || effectiveDiag?.checkedAtIso || meta?.lastAuthCheckAtIso;
  const displayedExpiry =
    lastResult?.tokenExpiresAtIso || effectiveDiag?.tokenExpiresAtIso || meta?.tokenExpiresAtIso;

  useEffect(() => {
    let active = true;
    const loadServerStatus = async () => {
      try {
        const idToken = await auth.currentUser?.getIdToken();
        if (!idToken || !active) return;
        const payload = await invokeCjBackend<CjTestAuthResponse>({
          functionName: 'cjGetStatusAdmin',
          expressPath: '/api/cj/status',
          expressMethod: 'GET',
          idToken,
        });
        if (!active) return;
        if (ALLOWED_STATUS_LABELS.has(payload.status)) {
          setLiveStatus(payload.status);
        }
        if (typeof payload.liveProductApisStatusLabel === 'string') {
          const snap = payload as CjLiveDiagnosticsSnapshot;
          setServerDiag(snap);
          onDiagnosticsUpdated?.(snap);
        }
        if (typeof payload.message === 'string' && payload.message.trim()) {
          setLastResult({
            status: ALLOWED_STATUS_LABELS.has(payload.status) ? payload.status : 'Not Configured',
            message: payload.message,
            checkedAtIso: payload.checkedAtIso || '',
            tokenExpiresAtIso: payload.tokenExpiresAtIso,
          });
        }
      } catch {
        // Keep existing state if server status endpoint is temporarily unreachable
      }
    };
    void loadServerStatus();
    return () => {
      active = false;
    };
  }, [onDiagnosticsUpdated]);

  useEffect(() => subscribeAdminPricingRules(setPricingRules), []);

  const filteredFetchedCats = useMemo(() => {
    if (!catPayload) return [];
    const term = catSearch.trim().toLowerCase();
    return catPayload.categories.filter((c) => {
      if (catLevelFilter !== 'all' && String(c.level) !== catLevelFilter) return false;
      if (!term) return true;
      return (
        c.name.toLowerCase().includes(term) ||
        c.parentPath.toLowerCase().includes(term) ||
        c.cjCategoryId.toLowerCase().includes(term)
      );
    });
  }, [catPayload, catLevelFilter, catSearch]);

  const statusTone =
    statusLabel === 'Connected'
      ? 'text-emerald-700'
      : statusLabel === 'Authentication Failed'
        ? 'text-red-700'
        : 'text-amber-700';

  const authStatusText = effectiveDiag?.authStatusLabel ??
    (statusLabel === 'Connected'
      ? 'Authentication Connected'
      : statusLabel === 'Authentication Failed'
        ? 'API Request Failed'
        : 'Configuration Missing');

  const liveApiStatusText = effectiveDiag?.liveProductApisStatusLabel ??
    (statusLabel === 'Not Configured'
      ? 'Configuration Missing'
      : statusLabel === 'Authentication Failed'
        ? 'API Request Failed'
        : 'Live Product APIs Disabled');

  const liveApiTone =
    liveApiStatusText === 'Live Product APIs Ready'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : liveApiStatusText === 'API Request Failed'
        ? 'border-red-200 bg-red-50 text-red-800'
        : 'border-amber-200 bg-amber-50 text-amber-900';

  const authBadgeTone =
    authStatusText === 'Authentication Connected'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : authStatusText === 'API Request Failed'
        ? 'border-red-200 bg-red-50 text-red-800'
        : 'border-amber-200 bg-amber-50 text-amber-900';

  const handleTestConnection = async () => {
    setTesting(true);
    setLastResult(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      let res: CjTestAuthResponse | null = null;

      if (idToken) {
        res = await invokeCjBackend<CjTestAuthResponse>({
          functionName: 'cjTestAuthAdmin',
          expressPath: '/api/cj/test-auth',
          expressMethod: 'POST',
          idToken,
        });
      }

      if (!res) {
        res = await callCjAdminFunction<undefined, CjTestAuthResponse>(
          'cjTestAuthAdmin',
          undefined
        );
      }

      const normalizedStatus: CjConnectionLabel = ALLOWED_STATUS_LABELS.has(res.status)
        ? res.status
        : 'Authentication Failed';

      setLiveStatus(normalizedStatus);
      if (typeof res.liveProductApisStatusLabel === 'string') {
        const snap = res as CjLiveDiagnosticsSnapshot;
        setServerDiag(snap);
        onDiagnosticsUpdated?.(snap);
      }
      setLastResult({
        status: normalizedStatus,
        message:
          typeof res.message === 'string' && res.message.trim()
            ? res.message
            : normalizedStatus,
        checkedAtIso: res.checkedAtIso || new Date().toISOString(),
        tokenExpiresAtIso: res.tokenExpiresAtIso,
      });

      if (normalizedStatus === 'Connected') {
        onNotify('Authentication Connected', 'success');
      } else if (normalizedStatus === 'Not Configured') {
        onNotify('Configuration Missing: CJ_API_KEY not set', 'info');
      } else {
        onNotify('API Request Failed: CJ authentication error', 'error');
      }
      await onChanged();
    } catch (err) {
      const rawMsg =
        err instanceof Error ? err.message : 'Unable to reach CJdropshipping authentication endpoint.';
      const looksMissingFn =
        rawMsg.includes('not-found') ||
        rawMsg.includes('CORS') ||
        rawMsg.includes('Failed to fetch') ||
        rawMsg.includes('functions/not-found');
      const fallbackStatus: CjConnectionLabel = looksMissingFn
        ? 'Not Configured'
        : 'Authentication Failed';
      const detail = looksMissingFn
        ? 'Configuration Missing: CJ server auth endpoint is unavailable or CJ_API_KEY is not configured.'
        : `API Request Failed: ${rawMsg}`;

      setLiveStatus(fallbackStatus);
      setLastResult({
        status: fallbackStatus,
        message: detail,
        checkedAtIso: new Date().toISOString(),
      });
      onNotify(
        fallbackStatus === 'Not Configured' ? 'Configuration Missing' : 'API Request Failed',
        fallbackStatus === 'Not Configured' ? 'info' : 'error'
      );
    } finally {
      setTesting(false);
    }
  };

  const handleRunDiscoveryDiagnostic = async () => {
    setDiagTesting(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Verified admin sign-in required.');
      }
      const clamped = clampDiagnosticDiscoveryLimit(diagLimit);
      const res = await invokeCjBackend<CjDiagnosticDiscoveryResponse>({
        functionName: 'cjRunDiscoveryDiagnosticAdmin',
        functionData: {
          limit: clamped,
          ...(diagKeyword.trim() ? { keyWord: diagKeyword.trim() } : {}),
        },
        expressPath: '/api/cj/diagnostic/discovery-test',
        expressMethod: 'POST',
        expressBody: {
          limit: clamped,
          ...(diagKeyword.trim() ? { keyWord: diagKeyword.trim() } : {}),
        },
        idToken,
      });

      setDiagResult(res);
      if (res.diagnostics) {
        setServerDiag(res.diagnostics);
        setLiveStatus(res.diagnostics.status);
        onDiagnosticsUpdated?.(res.diagnostics);
      }

      if (res.ok) {
        onNotify(
          `Discovery Test Passed: ${res.products.length} real CJ product(s) fetched (0 imported)`,
          'success'
        );
      } else {
        onNotify(res.reason || 'Live discovery test blocked or failed', 'info');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to run discovery diagnostic test.';
      setDiagResult({
        ok: false,
        tested: false,
        readOnly: true,
        importedCount: 0,
        publishedCount: 0,
        limit: clampDiagnosticDiscoveryLimit(diagLimit),
        testedAtIso: new Date().toISOString(),
        sourceEndpoint: 'GET /api2.0/v1/product/listV2',
        errorCode: 'API_REQUEST_FAILED',
        reason: `API Request Failed: ${msg}`,
        products: [],
      });
      onNotify(`API Request Failed: ${msg}`, 'error');
    } finally {
      setDiagTesting(false);
    }
  };

  const handleFetchCategories = async (forceRefresh = false) => {
    setFetchingCats(true);
    setCatError('');
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Verified admin sign-in required to fetch CJ categories.');
      }

      const url = forceRefresh ? '/api/cj/categories?refresh=1' : '/api/cj/categories';
      let payload: CjCategoriesResponse;
      try {
        payload = await invokeCjBackend<CjCategoriesResponse>({
          functionName: 'cjGetCategoriesAdmin',
          functionData: { refresh: forceRefresh },
          expressPath: url,
          expressMethod: 'GET',
          idToken,
        });
      } catch (fetchErr) {
        const msg = fetchErr instanceof Error ? fetchErr.message : 'Category fetch failed.';
        await logCjCategorySyncEvent({
          operation: 'getCategory',
          status: 'error',
          errorCode: 'FETCH_FAILED',
          message: msg,
        }).catch(() => undefined);
        throw new Error(msg);
      }

      setCatPayload(payload);
      setVisibleLimit(PAGE_SIZE);
      setLiveStatus('Connected');
      setDraftMappings((prev) => {
        const next = { ...prev };
        for (const cat of payload.categories) {
          if (!next[cat.cjCategoryId]) {
            next[cat.cjCategoryId] =
              savedMappingByExtId.get(cat.cjCategoryId)?.mappedSkartCategoryId ??
              cat.mappedSkartCategoryId;
          }
        }
        return next;
      });

      await logCjCategorySyncEvent({
        operation: 'getCategory',
        status: 'ok',
        message: `Fetched ${payload.totalCount} CJ categories (L1:${payload.levelCounts.level1}, L2:${payload.levelCounts.level2}, L3:${payload.levelCounts.level3}${payload.cached ? ', cached' : ''}).`,
      }).catch(() => undefined);

      onNotify(`Fetched ${payload.totalCount} CJ categories`, 'success');
      await onChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch CJ categories.';
      setCatError(msg);
      onNotify('Failed to fetch CJ categories', 'error');
    } finally {
      setFetchingCats(false);
    }
  };

  const handleSaveMapping = async (cat: FlattenedCjCategory) => {
    const selectedSkartId =
      draftMappings[cat.cjCategoryId] ??
      savedMappingByExtId.get(cat.cjCategoryId)?.mappedSkartCategoryId ??
      cat.mappedSkartCategoryId;

    setSavingCatId(cat.cjCategoryId);
    setCatError('');
    try {
      await saveSupplierCategoryMapping({
        supplierId: 'cjdropshipping',
        externalCategoryId: cat.cjCategoryId,
        name: cat.name,
        parentPath: cat.parentPath,
        level: cat.level,
        mappedSkartCategoryId: selectedSkartId,
      });
      onNotify(
        `Saved mapping: ${cat.name} → ${skartNameById.get(selectedSkartId) ?? selectedSkartId}`,
        'success'
      );
      await onChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save category mapping.';
      setCatError(msg);
      onNotify('Failed to save category mapping', 'error');
    } finally {
      setSavingCatId('');
    }
  };

  const handleDeleteMapping = async (mapping: AdminSupplierCategoryRecord) => {
    setDeletingMappingId(mapping.categoryId);
    setCatError('');
    try {
      await deleteSupplierCategoryMapping(mapping.categoryId);
      onNotify(`Removed mapping for ${mapping.name}`, 'info');
      await onChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to remove category mapping.';
      setCatError(msg);
      onNotify('Failed to remove mapping', 'error');
    } finally {
      setDeletingMappingId('');
    }
  };

  const categoryFilterOptions = useMemo(() => {
    const out: Array<{ id: string; label: string }> = [];
    const seen = new Set<string>();
    for (const m of cjSavedMappings) {
      if (!seen.has(m.externalCategoryId)) {
        seen.add(m.externalCategoryId);
        const mappedName = skartNameById.get(m.mappedSkartCategoryId) ?? m.mappedSkartCategoryId;
        out.push({ id: m.externalCategoryId, label: `${m.name} (→ ${mappedName})` });
      }
    }
    if (catPayload) {
      for (const c of catPayload.categories) {
        if (!seen.has(c.cjCategoryId) && c.level === 3) {
          seen.add(c.cjCategoryId);
          out.push({ id: c.cjCategoryId, label: `${c.parentPath}` });
          if (out.length >= 150) break;
        }
      }
    }
    return out;
  }, [cjSavedMappings, catPayload, skartNameById]);

  const handleFetchProducts = async (targetPage = 1) => {
    setProdLoading(true);
    setProdError('');
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Verified admin sign-in required to browse CJ products.');
      }

      const qs = new URLSearchParams({
        page: String(Math.max(1, targetPage)),
        size: prodPageSize,
      });
      if (prodKeyword.trim()) qs.set('keyWord', prodKeyword.trim());
      if (prodCategoryId.trim()) qs.set('categoryId', prodCategoryId.trim());
      if (prodCountryCode.trim()) qs.set('countryCode', prodCountryCode.trim().toUpperCase());
      if (prodMinPrice.trim()) qs.set('startSellPrice', prodMinPrice.trim());
      if (prodMaxPrice.trim()) qs.set('endSellPrice', prodMaxPrice.trim());

      let payload: CjProductsResponse;
      try {
        payload = await invokeCjBackend<CjProductsResponse>({
          functionName: 'cjListProductsAdmin',
          functionData: {
            page: Math.max(1, targetPage),
            size: Number(prodPageSize) || 10,
            ...(prodKeyword.trim() ? { keyWord: prodKeyword.trim() } : {}),
            ...(prodCategoryId.trim() ? { categoryId: prodCategoryId.trim() } : {}),
            ...(prodCountryCode.trim() ? { countryCode: prodCountryCode.trim().toUpperCase() } : {}),
            ...(prodMinPrice.trim() ? { startSellPrice: Number(prodMinPrice.trim()) } : {}),
            ...(prodMaxPrice.trim() ? { endSellPrice: Number(prodMaxPrice.trim()) } : {}),
          },
          expressPath: `/api/cj/products?${qs.toString()}`,
          expressMethod: 'GET',
          idToken,
        });
      } catch (fetchErr) {
        const msg = fetchErr instanceof Error ? fetchErr.message : 'Product fetch failed.';
        await logCjCategorySyncEvent({
          operation: 'listProductsV2',
          status: 'error',
          errorCode: 'FETCH_FAILED',
          message: msg,
        }).catch(() => undefined);
        throw new Error(msg);
      }

      setProdPayload(payload);
      setLiveStatus('Connected');
      await logCjCategorySyncEvent({
        operation: 'listProductsV2',
        status: 'ok',
        message: `Browsed page ${payload.pageNumber} (${payload.items.length} items, ${payload.apiPointsUsedThisRequest} API pts${payload.cached ? ', cached' : payload.deduplicated ? ', deduped' : ''}).`,
      }).catch(() => undefined);
      onNotify(
        payload.cached
          ? `Loaded ${payload.items.length} CJ product(s) from cache (0 pts)`
          : `Loaded ${payload.items.length} CJ product(s) (${payload.apiPointsUsedThisRequest} API pts)`,
        'success'
      );
      await onChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch CJ products.';
      setProdError(msg);
      onNotify('Failed to fetch CJ products', 'error');
    } finally {
      setProdLoading(false);
    }
  };

  const handleFetchProductVariants = async (
    productId: string,
    opts?: { productSku?: string | null; forceRefresh?: boolean }
  ) => {
    setVariantsLoading(true);
    setVariantsError('');
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Verified admin sign-in required to fetch CJ variants.');
      }
      const qs = new URLSearchParams({ pid: productId });
      if (opts?.productSku) qs.set('productSku', opts.productSku);
      if (prodCountryCode.trim()) qs.set('countryCode', prodCountryCode.trim().toUpperCase());
      if (opts?.forceRefresh) qs.set('refresh', '1');

      let payload: CjVariantsResponse;
      try {
        payload = await invokeCjBackend<CjVariantsResponse>({
          functionName: 'cjGetProductVariantsAdmin',
          functionData: {
            productId,
            ...(opts?.productSku ? { productSku: opts.productSku } : {}),
            ...(prodCountryCode.trim() ? { countryCode: prodCountryCode.trim().toUpperCase() } : {}),
          },
          expressPath: `/api/cj/products/${encodeURIComponent(productId)}/variants?${qs.toString()}`,
          expressMethod: 'GET',
          idToken,
        });
      } catch (fetchErr) {
        const msg = fetchErr instanceof Error ? fetchErr.message : 'Variant query failed.';
        await logCjCategorySyncEvent({
          operation: 'queryVariants',
          status: 'error',
          errorCode: 'FETCH_FAILED',
          message: msg,
        }).catch(() => undefined);
        throw new Error(msg);
      }

      setVariantsList(payload.variants);
      setVariantsMeta({
        fetchedAtIso: payload.fetchedAtIso,
        cached: payload.cached,
        deduplicated: payload.deduplicated,
      });
      await logCjCategorySyncEvent({
        operation: 'queryVariants',
        status: 'ok',
        message: `Fetched ${payload.count} variant(s) for CJ product ${productId}${payload.cached ? ' (cached)' : payload.deduplicated ? ' (deduped)' : ''}.`,
      }).catch(() => undefined);
      await onChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch CJ variants.';
      setVariantsError(msg);
    } finally {
      setVariantsLoading(false);
    }
  };

  const handleCheckInventory = async (
    mode: 'by_pid' | 'by_vid' | 'by_sku',
    rawValue: string,
    opts?: {
      productId?: string | null;
      sku?: string | null;
      forceRefresh?: boolean;
      scrollToPanel?: boolean;
    }
  ) => {
    const cleanVal = rawValue.trim();
    if (!cleanVal) {
      setInvError('Enter a CJ Product ID, Variant ID, or SKU to check inventory.');
      return;
    }
    setInvMode(mode);
    setInvQuery(cleanVal);
    setInvLoading(true);
    setInvError('');
    if (opts?.scrollToPanel) {
      document.getElementById('cj-inventory-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Verified admin sign-in required to check CJ inventory.');
      }
      const thresholdNum = Math.max(1, Math.min(1000, Math.floor(Number(invLowStockThreshold) || 10)));
      const qs = new URLSearchParams({ lowStockThreshold: String(thresholdNum) });
      if (opts?.forceRefresh) qs.set('refresh', '1');
      if (opts?.productId) qs.set('productId', opts.productId);
      if (opts?.sku && mode !== 'by_sku') qs.set('sku', opts.sku);

      const path =
        mode === 'by_pid'
          ? `/api/cj/products/${encodeURIComponent(cleanVal)}/inventory`
          : mode === 'by_vid'
            ? `/api/cj/variants/${encodeURIComponent(cleanVal)}/inventory`
            : `/api/cj/inventory/by-sku/${encodeURIComponent(cleanVal)}`;

      const fnMode = mode === 'by_pid' ? 'pid' : mode === 'by_vid' ? 'vid' : 'sku';
      let payload: CjInventoryResponse;
      try {
        payload = await invokeCjBackend<CjInventoryResponse>({
          functionName: 'cjGetInventoryAdmin',
          functionData: {
            mode: fnMode,
            value: cleanVal,
            lowStockThreshold: thresholdNum,
          },
          expressPath: `${path}?${qs.toString()}`,
          expressMethod: 'GET',
          idToken,
        });
      } catch (fetchErr) {
        const msg = fetchErr instanceof Error ? fetchErr.message : 'Inventory query failed.';
        await logCjCategorySyncEvent({
          operation: `inventory_${mode}`,
          status: 'error',
          errorCode: 'FETCH_FAILED',
          message: msg,
        }).catch(() => undefined);
        throw new Error(msg);
      }

      setInvSnapshot(payload.inventory);
      setInvMeta({
        fetchedAtIso: payload.fetchedAtIso,
        cached: payload.cached,
        deduplicated: payload.deduplicated,
        apiPointsUsedThisRequest: payload.apiPointsUsedThisRequest,
        sessionApiPointsConsumed: payload.sessionApiPointsConsumed,
      });
      setLiveStatus('Connected');
      await logCjCategorySyncEvent({
        operation: `inventory_${mode}`,
        status: 'ok',
        message: `Checked ${mode}:${cleanVal} — status ${payload.inventory.inventoryStatus}, ${payload.inventory.warehouses.length} warehouse(s), ${payload.apiPointsUsedThisRequest} API pts${payload.cached ? ' (cached)' : payload.deduplicated ? ' (deduped)' : ''}.`,
      }).catch(() => undefined);
      onNotify(
        payload.cached
          ? `Inventory loaded from cache (0 pts) — ${payload.inventory.inventoryStatus}`
          : `Inventory checked (${payload.apiPointsUsedThisRequest} API pts) — ${payload.inventory.inventoryStatus}`,
        'success'
      );
      await onChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch CJ inventory.';
      setInvError(msg);
      onNotify('CJ inventory check failed — status remains UNKNOWN', 'error');
    } finally {
      setInvLoading(false);
    }
  };

  const handleSaveInventorySnapshot = async () => {
    if (!invSnapshot || invSnapshot.warehouses.length === 0) return;
    setInvSaving(true);
    try {
      const count = await saveCjInventorySnapshotToFirestore(invSnapshot);
      onNotify(`Saved ${count} warehouse inventory record(s) to Firestore`, 'success');
      await onChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save inventory snapshot.';
      setInvError(msg);
      onNotify(msg, 'error');
    } finally {
      setInvSaving(false);
    }
  };

  // Phase 5E: Admin-triggered India shipping & freight handlers
  const callCjShippingApi = async <T,>(
    op: 'methods' | 'reach' | 'freight' | 'tip',
    endpointPath: string,
    body: Record<string, unknown>,
    operationLabel: string
  ): Promise<T | null> => {
    setShipLoadingOp(op);
    setShipError('');
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Verified admin sign-in required to check CJ India shipping.');
      }
      const fnMap = {
        methods: 'cjGetAvailableLogisticsAdmin',
        reach: 'cjGetReachableCountriesAdmin',
        freight: 'cjCalculateFreightAdmin',
        tip: 'cjCalculateFreightTipAdmin',
      } as const;
      let payload: {
        sourceEndpoint: string;
        fetchedAtIso: string;
        cached: boolean;
        deduplicated: boolean;
        apiPointsUsedThisRequest: number;
        sessionApiPointsConsumed: number;
        data: T;
      };
      try {
        payload = await invokeCjBackend<typeof payload>({
          functionName: fnMap[op],
          functionData: body,
          expressPath: endpointPath,
          expressMethod: 'POST',
          expressBody: body,
          idToken,
        });
      } catch (fetchErr) {
        const msg = fetchErr instanceof Error ? fetchErr.message : 'Shipping query failed.';
        await logCjCategorySyncEvent({
          operation: operationLabel,
          status: 'error',
          errorCode: 'FETCH_FAILED',
          message: msg,
        }).catch(() => undefined);
        throw new Error(msg);
      }

      setShipStatusMeta({
        operation: operationLabel,
        fetchedAtIso: payload.fetchedAtIso,
        cached: payload.cached,
        deduplicated: payload.deduplicated,
        apiPointsUsedThisRequest: payload.apiPointsUsedThisRequest,
        sessionApiPointsConsumed: payload.sessionApiPointsConsumed,
      });
      setLiveStatus('Connected');
      await logCjCategorySyncEvent({
        operation: operationLabel,
        status: 'ok',
        message: `${operationLabel} succeeded (${payload.apiPointsUsedThisRequest} API pts${payload.cached ? ', cached' : payload.deduplicated ? ', deduped' : ''}).`,
      }).catch(() => undefined);
      await onChanged();
      return payload.data;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to query CJ India shipping.';
      setShipError(msg);
      onNotify(msg, 'error');
      return null;
    } finally {
      setShipLoadingOp('');
    }
  };

  const handleFetchAvailableLogistics = async (forceRefresh = false) => {
    const data = await callCjShippingApi<CjAvailableLogisticsMethod[]>(
      'methods',
      '/api/cj/shipping/available-logistics',
      {
        sku: shipSku.trim(),
        startCountryCode: shipOrigin.trim().toUpperCase(),
        destCountryCode: 'IN',
        refresh: forceRefresh,
      },
      'getAvailableLogistics'
    );
    if (data) {
      setShipMethods(data);
      setShipReachResult(null);
      if (data.length > 0) {
        setShipSelectedLogistics(data[0].logisticsName);
        onNotify(`Found ${data.length} shipping method(s) from ${shipOrigin.toUpperCase()}`, 'success');
      } else {
        setShipSelectedLogistics('');
        onNotify('No available shipping methods returned for this SKU & origin', 'info');
      }
    }
  };

  const handleCheckReachableIndia = async (logisticsNameOverride?: string, forceRefresh = false) => {
    const chosen = (logisticsNameOverride ?? shipSelectedLogistics).trim();
    const data = await callCjShippingApi<CjReachableCountryResult>(
      'reach',
      '/api/cj/shipping/reachable-country',
      {
        sku: shipSku.trim(),
        logisticsName: chosen,
        startCountryCode: shipOrigin.trim().toUpperCase(),
        destCountryCode: 'IN',
        refresh: forceRefresh,
      },
      'getReachableCountry'
    );
    if (data) {
      setShipSelectedLogistics(chosen);
      setShipReachResult(data);
      onNotify(
        data.reachable
          ? `India (IN) reachable via ${chosen}`
          : `India (IN) NOT reachable via ${chosen}`,
        data.reachable ? 'success' : 'info'
      );
    }
  };

  const handleCalculateFreight = async (forceRefresh = false) => {
    const data = await callCjShippingApi<CjFreightCalculationResult>(
      'freight',
      '/api/cj/shipping/freight-calculate',
      {
        startCountryCode: shipOrigin.trim().toUpperCase(),
        endCountryCode: 'IN',
        variantId: shipVariantId.trim(),
        sku: shipSku.trim() || undefined,
        quantity: Number(shipQuantity) || 1,
        pincode: shipPincode.trim() || undefined,
        refresh: forceRefresh,
      },
      'freightCalculate'
    );
    if (data) {
      setShipFreightResult(data);
      onNotify(`Freight quote status: ${data.verificationStatus} (${data.options.length} option(s))`, 'success');
    }
  };

  const handleCalculateFreightTip = async (forceRefresh = false) => {
    const data = await callCjShippingApi<CjFreightCalculationResult>(
      'tip',
      '/api/cj/shipping/freight-calculate-tip',
      {
        startCountryCode: shipOrigin.trim().toUpperCase(),
        endCountryCode: 'IN',
        variantId: shipVariantId.trim() || undefined,
        sku: shipSku.trim() || undefined,
        weight: shipWeightG.trim() ? Number(shipWeightG) : undefined,
        quantity: Number(shipQuantity) || 1,
        pincode: shipPincode.trim() || undefined,
        productProp: shipProductProp.trim() || 'ordinary',
        refresh: forceRefresh,
      },
      'freightCalculateTip'
    );
    if (data) {
      setShipFreightResult(data);
      onNotify(`Detailed freight status: ${data.verificationStatus}`, 'success');
    }
  };

  const handleSaveShippingQuote = async (input: {
    logisticsName: string;
    shippingCost: number | null;
    currency: string;
    estimatedDelivery: string;
    verificationStatus: CjShippingVerificationStatus;
    pincodeVerified: boolean;
    unavailableReason: string;
    sourceEndpoint: string;
  }) => {
    const key = `${input.logisticsName}_${input.verificationStatus}`;
    setShipSavingKey(key);
    try {
      const docId = await saveCjShippingQuoteToFirestore({
        productId: shipProductId.trim() || shipVariantId.trim() || 'cj_prod',
        variantId: shipVariantId.trim(),
        SKU: shipSku.trim() || shipVariantId.trim() || 'UNKNOWN_SKU',
        originCountry: shipOrigin.trim().toUpperCase(),
        destinationCountry: 'IN',
        pincode: shipPincode.trim(),
        logisticsName: input.logisticsName,
        shippingCost: input.shippingCost,
        currency: input.currency,
        estimatedDelivery: input.estimatedDelivery,
        verificationStatus: input.verificationStatus,
        pincodeVerified: input.pincodeVerified,
        unavailableReason: input.unavailableReason,
        sourceEndpoint: input.sourceEndpoint,
      });
      onNotify(`Saved shipping quote (${docId}) to Firestore`, 'success');
      await onChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save shipping quote.';
      setShipError(msg);
      onNotify(msg, 'error');
    } finally {
      setShipSavingKey('');
    }
  };

  const handleOpenProductDetails = async (item: CjProductListItem, forceRefresh = false) => {
    setPreviewProduct(item);
    setDetailData(null);
    setDetailMeta(null);
    setDetailError('');
    setVariantsList([]);
    setVariantsMeta(null);
    setVariantsError('');
    setActiveGalleryImage(item.bigImage || '');
    setDetailLoading(true);

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Verified admin sign-in required to fetch CJ product details.');
      }
      const mappedSkartCategoryId = item.categoryId
        ? savedMappingByExtId.get(item.categoryId)?.mappedSkartCategoryId ?? null
        : null;

      let payload: CjProductDetailResponse;
      try {
        payload = await invokeCjBackend<CjProductDetailResponse>({
          functionName: 'cjGetProductDetailsAdmin',
          functionData: { productId: item.id, mappedSkartCategoryId, refresh: forceRefresh },
          expressPath: `/api/cj/products/${encodeURIComponent(item.id)}/details${forceRefresh ? '?refresh=1' : ''}`,
          expressMethod: 'POST',
          expressBody: { mappedSkartCategoryId, refresh: forceRefresh },
          idToken,
        });
      } catch (fetchErr) {
        const msg = fetchErr instanceof Error ? fetchErr.message : 'Product detail query failed.';
        await logCjCategorySyncEvent({
          operation: 'productDetailQuery',
          status: 'error',
          errorCode: 'FETCH_FAILED',
          message: msg,
        }).catch(() => undefined);
        throw new Error(msg);
      }

      setDetailData(payload.product);
      setDetailMeta({
        fetchedAtIso: payload.fetchedAtIso,
        cached: payload.cached,
        deduplicated: payload.deduplicated,
      });
      setActiveGalleryImage(payload.product.mainImage || payload.product.imageGallery[0] || item.bigImage || '');
      setVariantsList(payload.product.variants);
      setLiveStatus('Connected');

      await logCjCategorySyncEvent({
        operation: 'productDetailQuery',
        status: 'ok',
        message: `Loaded details for ${item.id} (${payload.product.variants.length} embedded variant(s)${payload.cached ? ', cached' : payload.deduplicated ? ', deduped' : ''}).`,
      }).catch(() => undefined);

      // Fetch /product/variant/query only when productDetail/query returned no embedded variants
      if (payload.product.variants.length === 0) {
        void handleFetchProductVariants(item.id, { productSku: payload.product.productSku || item.sku });
      }
      await onChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch CJ product details.';
      setDetailError(msg);
      onNotify('Failed to load CJ product details', 'error');
    } finally {
      setDetailLoading(false);
    }
  };

  // Phase 5F: One-Click Import workflow (DRAFT only — never auto-publishes or overwrites sellingPrice)
  const executeImportWithBundle = async (params: {
    item: CjProductListItem;
    bundle: {
      product: CjProductDetailNormalized;
      variants: CjNormalizedVariant[];
      sourceImageUrls: string[];
      warnings: string[];
    };
    idToken: string;
    manualCategoryId?: string | null;
    updateExisting?: boolean;
  }) => {
    const { item, bundle, idToken, manualCategoryId, updateExisting } = params;
    const existingProd = importedProductByCjId.get(item.id) ?? null;

    // Collect verified inventory & shipping hints already stored in Firestore (Phase 5D / 5E)
    const invHints = cjSavedInventory
      .filter((r) => r.supplierProductId === item.id || r.productId === item.id)
      .map((r) => ({
        variantId: r.variantId,
        sku: r.SKU || r.supplierSKU,
        inventoryStatus: r.inventoryStatus ?? 'UNKNOWN',
        verifiedStock: r.verifiedStock ?? null,
      }));
    const shipHints = cjSavedShippingQuotes
      .filter((q) => q.productId === item.id || (existingProd && q.productId === existingProd.productId))
      .map((q) => ({
        variantId: q.variantId,
        sku: q.SKU,
        verificationStatus: q.verificationStatus,
      }));

    const existingVariantSellingPrices: Record<string, number | null> = {};
    if (existingProd) {
      for (const v of productVariants) {
        if (v.productId === existingProd.productId) {
          existingVariantSellingPrices[v.supplierVariantId] = v.sellingPrice;
        }
      }
    }

    const basePlan = planCjProductImport({
      supplierId: 'cjdropshipping',
      detail: bundle.product,
      variants: bundle.variants,
      savedCategoryMappings: cjSavedMappings.map((m) => ({
        supplierId: m.supplierId,
        externalCategoryId: m.externalCategoryId,
        mappedSkartCategoryId: m.mappedSkartCategoryId,
      })),
      manualCategoryId: manualCategoryId ?? null,
      existingProduct: existingProd
        ? {
            productId: existingProd.productId,
            sellingPrice: existingProd.sellingPrice,
            compareAtPrice: existingProd.compareAtPrice,
            publicationStatus: existingProd.publicationStatus,
            isActive: existingProd.isActive,
            rating: existingProd.rating,
            reviewCount: existingProd.reviewCount,
          }
        : null,
      existingMappings: productSupplierMappings,
      existingSupplierProducts: supplierProducts,
      updateExisting: Boolean(updateExisting),
      inventoryHints: invHints,
      shippingHints: shipHints,
      existingVariantSellingPrices,
      pricingRules,
    });

    if (!basePlan.ok) {
      if (basePlan.status === 'NEEDS_CATEGORY_MAPPING') {
        setImportFeedbackById((prev) => ({
          ...prev,
          [item.id]: {
            status: 'NEEDS_CATEGORY_MAPPING',
            message: 'Select a SKART category mapping to complete import.',
          },
        }));
        setCategoryPrompt({
          item,
          cjCategoryId: basePlan.missingCategory?.cjCategoryId ?? item.categoryId ?? null,
          cjCategoryName:
            basePlan.missingCategory?.cjCategoryName ??
            ([item.oneCategoryName, item.twoCategoryName, item.threeCategoryName]
              .filter(Boolean)
              .join(' > ') || null),
          bundle,
          selectedSkartCategoryId: skartOptions[0]?.id ?? 'lifestyle',
          saveMapping: Boolean(basePlan.missingCategory?.cjCategoryId ?? item.categoryId),
          updateExisting: Boolean(updateExisting),
        });
        return;
      }

      setImportFeedbackById((prev) => ({
        ...prev,
        [item.id]: {
          status: basePlan.status,
          message: basePlan.error || basePlan.warnings[0] || 'Import could not proceed.',
          productId: basePlan.duplicateProductId || basePlan.productId || undefined,
          warnings: basePlan.warnings,
        },
      }));
      onNotify(basePlan.error || basePlan.status, basePlan.status === 'ALREADY_IMPORTED' ? 'info' : 'error');
      return;
    }

    // Attempt best-effort Storage upload via SSRF-safe proxy; failures preserve source URLs
    const imageOverrides = await tryUploadCjImagesToStorage({
      cjProductId: item.id,
      imageUrls: bundle.sourceImageUrls,
      idToken,
      maxImages: 6,
    });

    const finalPlan = planCjProductImport({
      supplierId: 'cjdropshipping',
      detail: bundle.product,
      variants: bundle.variants,
      savedCategoryMappings: cjSavedMappings.map((m) => ({
        supplierId: m.supplierId,
        externalCategoryId: m.externalCategoryId,
        mappedSkartCategoryId: m.mappedSkartCategoryId,
      })),
      manualCategoryId: manualCategoryId ?? null,
      existingProduct: existingProd
        ? {
            productId: existingProd.productId,
            sellingPrice: existingProd.sellingPrice,
            compareAtPrice: existingProd.compareAtPrice,
            publicationStatus: existingProd.publicationStatus,
            isActive: existingProd.isActive,
            rating: existingProd.rating,
            reviewCount: existingProd.reviewCount,
          }
        : null,
      existingMappings: productSupplierMappings,
      existingSupplierProducts: supplierProducts,
      updateExisting: Boolean(updateExisting),
      imageOverrides,
      inventoryHints: invHints,
      shippingHints: shipHints,
      existingVariantSellingPrices,
      pricingRules,
    });

    const saved = await importCjProductBundleToFirestore(finalPlan, {
      updateExisting: Boolean(updateExisting),
    });

    const allWarnings = [...bundle.warnings, ...finalPlan.warnings];
    const costPreviewText =
      finalPlan.pricingPreview?.fxRateValid &&
      finalPlan.pricingPreview.supplierCostInr !== null
        ? ` Supplier cost: ${formatUsd(finalPlan.pricingPreview.originalSupplierCostUsd)} → ${formatInrWithDecimals(finalPlan.pricingPreview.supplierCostInr)} (Landed ≈ ${formatInrWithDecimals(finalPlan.pricingPreview.landedCostInr)}).`
        : !isValidExchangeRate(pricingRules.usdToInrRate)
          ? ' Set a valid USD→INR rate in Pricing Rules before automatic INR pricing.'
          : '';
    setImportFeedbackById((prev) => ({
      ...prev,
      [item.id]: {
        status: saved.status,
        productId: saved.productId,
        warnings: allWarnings,
        message:
          saved.status === 'ALREADY_IMPORTED'
            ? `Already imported (${saved.productId}).`
            : `${updateExisting ? 'Refreshed' : 'Imported as DRAFT'} (${saved.variantsWritten} variant(s)).${costPreviewText} Set selling price in Products before publishing.`,
      },
    }));

    setLiveStatus('Connected');
    onNotify(
      saved.status === 'ALREADY_IMPORTED'
        ? 'Product already imported — duplicate prevented'
        : `${updateExisting ? 'Supplier data refreshed' : 'Imported as DRAFT'} (${saved.variantsWritten} variant(s))`,
      saved.status === 'NEEDS_ADMIN_REVIEW' ? 'info' : 'success'
    );
    await onChanged();
  };

  const handleImportProductToSkart = async (
    item: CjProductListItem,
    opts?: { updateExisting?: boolean }
  ) => {
    const dup = findExistingCjProductMatch(item.id, productSupplierMappings, supplierProducts);
    const hasExisting = dup.duplicate || importedProductByCjId.has(item.id);

    if (hasExisting && !opts?.updateExisting) {
      setImportFeedbackById((prev) => ({
        ...prev,
        [item.id]: {
          status: 'ALREADY_IMPORTED',
          productId: importedProductByCjId.get(item.id)?.productId || dup.skartProductId,
          message: 'Already imported. Use Refresh Supplier Data to update supplier details without changing SKART selling price.',
        },
      }));
      onNotify('Already imported — duplicate prevented', 'info');
      return;
    }

    setImportingById((prev) => ({ ...prev, [item.id]: true }));
    setImportFeedbackById((prev) => ({
      ...prev,
      [item.id]: { status: 'IMPORTING', message: 'Fetching CJ details, variants & images…' },
    }));

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Verified admin sign-in required to import products.');
      }
      let payload: {
        product: CjProductDetailNormalized;
        variants: CjNormalizedVariant[];
        sourceImageUrls: string[];
        warnings: string[];
      };
      try {
        payload = await invokeCjBackend<typeof payload>({
          functionName: 'cjImportProductAdmin',
          functionData: {
            productId: item.id,
            productSku: item.sku || undefined,
            refresh: Boolean(opts?.updateExisting),
          },
          expressPath: `/api/cj/products/${encodeURIComponent(item.id)}/import`,
          expressMethod: 'POST',
          expressBody: {
            productSku: item.sku || undefined,
            refresh: Boolean(opts?.updateExisting),
          },
          idToken,
        });
      } catch (fetchErr) {
        const msg = fetchErr instanceof Error ? fetchErr.message : 'Import fetch failed.';
        await logCjCategorySyncEvent({
          operation: 'importProductFailed',
          status: 'error',
          errorCode: 'IMPORT_FETCH_FAILED',
          message: `Import failed for CJ ${item.id}: ${msg}`,
        }).catch(() => undefined);
        throw new Error(msg);
      }

      await executeImportWithBundle({
        item,
        bundle: {
          product: payload.product,
          variants: payload.variants,
          sourceImageUrls: payload.sourceImageUrls || [],
          warnings: payload.warnings || [],
        },
        idToken,
        updateExisting: opts?.updateExisting,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to import CJ product.';
      setImportFeedbackById((prev) => ({
        ...prev,
        [item.id]: { status: 'IMPORT_FAILED', message: msg },
      }));
      onNotify(`Import failed: ${msg}`, 'error');
    } finally {
      setImportingById((prev) => ({ ...prev, [item.id]: false }));
    }
  };

  const handleConfirmCategoryPrompt = async () => {
    if (!categoryPrompt) return;
    const { item, cjCategoryId, cjCategoryName, bundle, selectedSkartCategoryId, saveMapping, updateExisting } =
      categoryPrompt;
    setCategoryPrompt(null);
    setImportingById((prev) => ({ ...prev, [item.id]: true }));
    setImportFeedbackById((prev) => ({
      ...prev,
      [item.id]: { status: 'IMPORTING', message: 'Saving mapping & importing as DRAFT…' },
    }));

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Verified admin sign-in required.');

      if (saveMapping && cjCategoryId) {
        await saveSupplierCategoryMapping({
          supplierId: 'cjdropshipping',
          externalCategoryId: cjCategoryId,
          name: cjCategoryName || cjCategoryId,
          level: 3,
          mappedSkartCategoryId: selectedSkartCategoryId,
        });
      }

      await executeImportWithBundle({
        item,
        bundle,
        idToken,
        manualCategoryId: selectedSkartCategoryId,
        updateExisting,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete import.';
      setImportFeedbackById((prev) => ({
        ...prev,
        [item.id]: { status: 'IMPORT_FAILED', message: msg },
      }));
      onNotify(`Import failed: ${msg}`, 'error');
    } finally {
      setImportingById((prev) => ({ ...prev, [item.id]: false }));
    }
  };

  return (
    <div className="space-y-6">
      {/* CJdropshipping Authentication & Live API Diagnostics Card */}
      <section className="rounded-2xl border border-gray-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-heading text-lg font-bold text-[#111827]">
                CJdropshipping API V2.0
              </h2>
              <span
                data-testid="cj-auth-status-badge"
                className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${authBadgeTone}`}
              >
                {authStatusText}
              </span>
              <span
                data-testid="cj-live-api-status-badge"
                className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${liveApiTone}`}
              >
                {liveApiStatusText}
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-gray-600">
              Server-side authentication via SKART backend (or Firebase Cloud Functions) calling{' '}
              <code className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[11px] text-gray-800">
                POST /api2.0/v1/authentication/getAccessToken
              </code>
              . Secret <code className="font-mono text-[11px]">CJ_API_KEY</code> and issued
              access/refresh tokens remain strictly server-side and are never returned to the browser.
            </p>
          </div>
          <button
            type="button"
            disabled={testing}
            onClick={() => void handleTestConnection()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#7C3AED] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#6D28D9] disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${testing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{testing ? 'Testing…' : 'Test CJ Connection'}</span>
          </button>
        </div>

        {/* Configuration, Auth, Feature Flag & Endpoint Checklist */}
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-gray-100 bg-[#F9FAFB] p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
              Authentication Status
            </p>
            <p data-testid="cj-connection-status" className={`mt-1 text-xs font-bold ${statusTone}`}>
              {authStatusText}
            </p>
          </div>
          <div className="rounded-xl border border-gray-100 bg-[#F9FAFB] p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
              Live Product APIs
            </p>
            <p className="mt-1 text-xs font-bold text-[#111827]">{liveApiStatusText}</p>
          </div>
          <div className="rounded-xl border border-gray-100 bg-[#F9FAFB] p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
              Server CJ_API_KEY &amp; Flag
            </p>
            <p className="mt-1 text-xs font-semibold text-[#111827]">
              {effectiveDiag
                ? effectiveDiag.hasCjApiKey
                  ? `CJ_API_KEY Present · ${effectiveDiag.featureFlags.enableCjLiveProductApis ? 'Flag Enabled' : 'Flag Disabled'}`
                  : 'CJ_API_KEY Missing on Server'
                : 'Checking server env…'}
            </p>
          </div>
          <div className="rounded-xl border border-gray-100 bg-[#F9FAFB] p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
              Last Check / Token Expiry
            </p>
            <p className="mt-1 text-xs font-semibold text-[#111827]">
              {formatTs(displayedCheckedAt)} · {formatTs(displayedExpiry)}
            </p>
          </div>
        </div>

        {/* Latest Status / Diagnostic Explanation */}
        {(lastResult || effectiveDiag?.reason) && (
          <div
            role={
              authStatusText === 'API Request Failed' || liveApiStatusText === 'API Request Failed'
                ? 'alert'
                : 'status'
            }
            className={`mt-4 flex items-start gap-2 rounded-xl border p-3 text-xs ${
              liveApiStatusText === 'Live Product APIs Ready' &&
              authStatusText === 'Authentication Connected'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : authStatusText === 'API Request Failed' ||
                    liveApiStatusText === 'API Request Failed'
                  ? 'border-red-200 bg-red-50 text-red-800'
                  : 'border-amber-200 bg-amber-50 text-amber-950'
            }`}
          >
            {liveApiStatusText === 'Live Product APIs Ready' &&
            authStatusText === 'Authentication Connected' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>
              <strong>
                {authStatusText} · {liveApiStatusText}:
              </strong>{' '}
              {lastResult?.message || effectiveDiag?.reason}
            </span>
          </div>
        )}

        {/* Endpoint Configuration Audit */}
        <div className="mt-4 rounded-xl border border-gray-200 bg-[#F9FAFB] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#111827]">
              Configured CJ Product Endpoints (Listing · Details · Variants · Inventory)
            </h3>
            <span className="text-[11px] font-medium text-gray-500">
              Admin authentication required on all routes
            </span>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
            {(effectiveDiag?.endpointsConfigured ??
              CJ_REQUIRED_LIVE_ENDPOINTS.map((ep) => ({
                ...ep,
                configured: true,
                ready: false,
              }))
            ).map((ep) => (
              <div
                key={ep.key}
                className="flex items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-[#111827]">{ep.label}</p>
                  <p className="truncate font-mono text-[10px] text-gray-500">
                    {ep.cjEndpoint} → {ep.backendRoute}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                    ep.ready
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : effectiveDiag?.hasCjApiKey === false
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : 'border-gray-200 bg-gray-100 text-gray-700'
                  }`}
                >
                  {ep.ready
                    ? 'Ready'
                    : effectiveDiag?.hasCjApiKey === false
                      ? 'Missing Key'
                      : 'Configured'}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Safe Live Product Discovery Test (Max 5 Real CJ Products, NO Import/Publish) */}
        <div className="mt-4 rounded-xl border border-[#DDD6FE] bg-[#F5F3FF]/60 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <PackageSearch className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
                <h3 className="font-heading text-sm font-bold text-[#111827]">
                  Safe Live Product Discovery Test (Max 5 Products)
                </h3>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-gray-700">
                Verifies end-to-end server auth and live{' '}
                <code className="rounded bg-white px-1 py-0.5 font-mono text-[11px]">
                  GET /api2.0/v1/product/listV2
                </code>{' '}
                by fetching up to 5 real CJ products. Strictly read-only —{' '}
                <strong>never imports or publishes products</strong> and never fabricates data.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={diagKeyword}
                onChange={(e) => setDiagKeyword(e.target.value)}
                placeholder="Optional keyword (e.g. watch)"
                aria-label="Diagnostic keyword filter"
                className="w-44 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-[#111827]"
              />
              <select
                aria-label="Max products to fetch in discovery test"
                value={diagLimit}
                onChange={(e) => setDiagLimit(e.target.value)}
                className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs font-semibold text-[#111827]"
              >
                <option value="1">1 item</option>
                <option value="3">3 items</option>
                <option value="5">5 items (max)</option>
              </select>
              <button
                type="button"
                disabled={diagTesting}
                onClick={() => void handleRunDiscoveryDiagnostic()}
                data-testid="run-discovery-diagnostic-btn"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#111827] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${diagTesting ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{diagTesting ? 'Testing Live Discovery…' : 'Run Live Discovery Test'}</span>
              </button>
            </div>
          </div>

          {diagResult && (
            <div className="mt-4 space-y-3">
              <div
                role={diagResult.ok ? 'status' : 'alert'}
                className={`rounded-lg border px-3 py-2 text-xs ${
                  diagResult.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : diagResult.errorCode === 'NOT_CONFIGURED' ||
                        diagResult.errorCode === 'LIVE_APIS_DISABLED'
                      ? 'border-amber-200 bg-amber-50 text-amber-950'
                      : 'border-red-200 bg-red-50 text-red-800'
                }`}
              >
                <p className="font-semibold">{diagResult.reason}</p>
                <p className="mt-1 text-[11px] opacity-80">
                  Imported: {diagResult.importedCount} · Published: {diagResult.publishedCount} ·
                  Read-only: {String(diagResult.readOnly)} · Checked {formatTs(diagResult.testedAtIso)}
                </p>
              </div>

              {diagResult.ok && diagResult.products.length > 0 && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {diagResult.products.map((prod) => (
                    <div
                      key={prod.id}
                      className="flex gap-2.5 rounded-lg border border-gray-200 bg-white p-2.5 text-xs"
                    >
                      <div className="h-14 w-14 shrink-0 overflow-hidden rounded border border-gray-200 bg-gray-50">
                        {prod.bigImage ? (
                          <img
                            src={prod.bigImage}
                            alt={prod.nameEn}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-gray-400">
                            <ImageOff className="h-4 w-4" aria-hidden="true" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 font-semibold text-[#111827]">{prod.nameEn}</p>
                        <p className="mt-0.5 truncate font-mono text-[10px] text-gray-500">
                          CJ ID: {prod.id} · SKU: {prod.sku || '—'}
                        </p>
                        {(() => {
                          const usdCost = parseCjUsdPrice(prod.sellPrice);
                          const conv =
                            usdCost !== null
                              ? convertAmountToInr(usdCost, prod.currency || 'USD', pricingRules.usdToInrRate)
                              : null;
                          return (
                            <p className="mt-0.5 text-[11px] font-semibold text-emerald-700 tabular-nums">
                              {usdCost !== null ? formatUsd(usdCost) : prod.sellPrice ? `${prod.currency} ${prod.sellPrice}` : 'Price n/a'}
                              {conv?.ok && conv.inrAmount !== null ? ` (${formatInrWithDecimals(conv.inrAmount)})` : conv && !conv.ok ? ' · FX req.' : ''}
                              {' · '}
                              <span className="text-gray-600 font-normal">Read-only preview</span>
                            </p>
                          );
                        })()}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Phase 5A / 5B Notice + India COD Policy */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-950">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <span>
            <strong>Phase 5F Active — One-Click Draft Import Enabled.</strong>{' '}
            Imported products always start as <strong>DRAFT</strong> (<code>isActive = false</code>)
            with selling price unset for admin review. Auto-sync, auto-publishing, COD activation,
            charging, and supplier order submission remain strictly disabled.
          </span>
        </div>
        <div className="flex items-start gap-2.5 rounded-xl border border-gray-200 bg-white p-4 text-xs leading-relaxed text-gray-700">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#7C3AED]" aria-hidden="true" />
          <span>
            <strong>India COD Status: ELIGIBILITY_UNKNOWN.</strong> Cash on Delivery stays hidden
            on CJ items and <strong>UPI / prepaid</strong> remains the default payment method.
          </span>
        </div>
      </div>

      {/* PHASE 5A: Fetch & Map CJ Categories */}
      <section className="rounded-2xl border border-gray-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <PackageSearch className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
              <h3 className="font-heading text-base font-bold text-[#111827]">
                Phase 5A: CJ Product Categories
              </h3>
            </div>
            <p className="mt-1 text-xs text-gray-600">
              Fetches live categories from official{' '}
              <code className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[11px] text-gray-800">
                GET /api2.0/v1/product/getCategory
              </code>{' '}
              using the authenticated server token. Mappings are saved with deterministic IDs to
              prevent duplicates.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={fetchingCats}
              onClick={() => void handleFetchCategories(false)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#111827] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#7C3AED] disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${fetchingCats ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{fetchingCats ? 'Fetching…' : 'Fetch CJ Categories'}</span>
            </button>
            {catPayload && (
              <button
                type="button"
                disabled={fetchingCats}
                onClick={() => void handleFetchCategories(true)}
                className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                Force Refresh
              </button>
            )}
          </div>
        </div>

        {/* Loading State */}
        {fetchingCats && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-gray-200 bg-[#F9FAFB] p-4 text-xs text-gray-700">
            <RefreshCw className="h-4 w-4 animate-spin text-[#7C3AED]" aria-hidden="true" />
            <span>Loading official CJdropshipping category tree from server…</span>
          </div>
        )}

        {/* Error State */}
        {catError && !fetchingCats && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{catError}</span>
          </div>
        )}

        {/* Empty State (before first fetch) */}
        {!catPayload && !fetchingCats && !catError && (
          <div className="mt-4 rounded-xl border border-dashed border-gray-300 bg-[#F9FAFB] px-5 py-8 text-center text-xs text-gray-600">
            No live CJ categories loaded in this session yet. Click{' '}
            <strong>Fetch CJ Categories</strong> to retrieve the official 3-level category tree and
            map departments to SKART.
          </div>
        )}

        {/* Loaded Categories Explorer + Mapping Controls */}
        {catPayload && !fetchingCats && (
          <div className="mt-5 space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-gray-100 bg-[#F9FAFB] p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                  Total Categories
                </p>
                <p className="mt-1 tabular-nums text-sm font-bold text-[#111827]">
                  {catPayload.totalCount}
                </p>
              </div>
              <div className="rounded-xl border border-gray-100 bg-[#F9FAFB] p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                  L1 / L2 / L3
                </p>
                <p className="mt-1 tabular-nums text-sm font-bold text-[#111827]">
                  {catPayload.levelCounts.level1} / {catPayload.levelCounts.level2} /{' '}
                  {catPayload.levelCounts.level3}
                </p>
              </div>
              <div className="rounded-xl border border-gray-100 bg-[#F9FAFB] p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                  Saved Mappings
                </p>
                <p className="mt-1 tabular-nums text-sm font-bold text-[#7C3AED]">
                  {cjSavedMappings.length}
                </p>
              </div>
              <div className="rounded-xl border border-gray-100 bg-[#F9FAFB] p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                  Last Fetched
                </p>
                <p className="mt-1 text-xs font-semibold text-[#111827]">
                  {formatTs(catPayload.fetchedAtIso)}
                  {catPayload.cached ? ' (cached)' : ''}
                </p>
              </div>
            </div>

            {/* Search & Level Filter */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={catSearch}
                  onChange={(e) => {
                    setCatSearch(e.target.value);
                    setVisibleLimit(PAGE_SIZE);
                  }}
                  placeholder="Search CJ category name, path, or ID…"
                  className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-xs text-[#111827] focus:border-[#7C3AED] focus:outline-none"
                />
              </div>
              <select
                aria-label="Filter CJ category level"
                value={catLevelFilter}
                onChange={(e) => {
                  setCatLevelFilter(e.target.value as 'all' | '1' | '2' | '3');
                  setVisibleLimit(PAGE_SIZE);
                }}
                className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-[#111827] focus:border-[#7C3AED] focus:outline-none"
              >
                <option value="1">Level 1 (Top Departments)</option>
                <option value="2">Level 2 (Subcategories)</option>
                <option value="3">Level 3 (Leaf Categories)</option>
                <option value="all">All Levels</option>
              </select>
            </div>

            {filteredFetchedCats.length === 0 ? (
              <div className="rounded-xl border border-gray-200 bg-[#F9FAFB] p-6 text-center text-xs text-gray-600">
                No CJ categories match your current search or level filter.
              </div>
            ) : (
              <div className="space-y-2">
                {filteredFetchedCats.slice(0, visibleLimit).map((cat) => {
                  const saved = savedMappingByExtId.get(cat.cjCategoryId);
                  const selectedSkartId =
                    draftMappings[cat.cjCategoryId] ??
                    saved?.mappedSkartCategoryId ??
                    cat.mappedSkartCategoryId;
                  const isSynced = saved?.mappedSkartCategoryId === selectedSkartId;
                  const isSaving = savingCatId === cat.cjCategoryId;

                  return (
                    <div
                      key={cat.cjCategoryId}
                      className="flex flex-col gap-3 rounded-xl border border-gray-200 bg-[#F9FAFB] p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-[#111827]">{cat.name}</span>
                          <span className="text-[11px] font-medium text-gray-500">
                            L{cat.level}
                          </span>
                          {saved && (
                            <span className="text-[11px] font-semibold text-emerald-700">
                              Saved
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-gray-600">
                          {cat.parentPath}
                        </p>
                        <p className="mt-0.5 truncate font-mono text-[10px] text-gray-500">
                          {cat.cjCategoryId}
                        </p>
                      </div>

                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <select
                          aria-label={`Map ${cat.name} to SKART category`}
                          value={selectedSkartId}
                          onChange={(e) =>
                            setDraftMappings((prev) => ({
                              ...prev,
                              [cat.cjCategoryId]: e.target.value,
                            }))
                          }
                          className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-[#111827] sm:w-44"
                        >
                          {skartOptions.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => void handleSaveMapping(cat)}
                          className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                            isSynced
                              ? 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                              : 'bg-[#7C3AED] text-white hover:bg-[#6D28D9]'
                          }`}
                        >
                          <Save className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{isSaving ? 'Saving…' : isSynced ? 'Update' : 'Save Map'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}

                {filteredFetchedCats.length > visibleLimit && (
                  <div className="pt-2 text-center">
                    <button
                      type="button"
                      onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
                      className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-xs font-semibold text-[#111827] hover:bg-gray-50"
                    >
                      Show more ({filteredFetchedCats.length - visibleLimit} remaining)
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* PHASE 5B: Browse & Preview CJ Products (50 API points / uncached call) */}
      <section className="rounded-2xl border border-gray-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <PackageSearch className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
              <h3 className="font-heading text-base font-bold text-[#111827]">
                Phase 5B: CJ Product Listing (Browse Only)
              </h3>
            </div>
            <p className="mt-1 text-xs text-gray-600">
              Queries official{' '}
              <code className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[11px] text-gray-800">
                GET /api2.0/v1/product/listV2
              </code>{' '}
              on demand only. <strong>50 API points per uncached request</strong> · 10-min server
              cache · concurrent duplicate requests deduplicated · max 20 items/page.
            </p>
          </div>
          {prodPayload && (
            <div className="text-right text-[11px] text-gray-600">
              <p className="font-semibold text-[#111827]">
                Session pts: <span className="tabular-nums">{prodPayload.sessionApiPointsConsumed}</span>
              </p>
              <p>
                Last call: <span className="tabular-nums">{prodPayload.apiPointsUsedThisRequest}</span> pts
                {prodPayload.cached ? ' (cache)' : prodPayload.deduplicated ? ' (deduped)' : ''}
              </p>
            </div>
          )}
        </div>

        {/* Search & Filter Controls */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleFetchProducts(1);
          }}
          className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-6"
        >
          <input
            type="search"
            value={prodKeyword}
            onChange={(e) => setProdKeyword(e.target.value)}
            placeholder="Keyword (e.g., lamp)"
            maxLength={120}
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-[#111827] lg:col-span-2"
          />
          <select
            aria-label="Filter by Phase 5A mapped CJ category"
            value={prodCategoryId}
            onChange={(e) => setProdCategoryId(e.target.value)}
            className="rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs text-[#111827]"
          >
            <option value="">All CJ Categories</option>
            {categoryFilterOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={prodCountryCode}
            onChange={(e) => setProdCountryCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2))}
            placeholder="Country (CN, US)"
            maxLength={2}
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs uppercase text-[#111827]"
          />
          <div className="flex gap-2">
            <input
              type="number"
              min="0"
              step="0.01"
              value={prodMinPrice}
              onChange={(e) => setProdMinPrice(e.target.value)}
              placeholder="Min $"
              className="w-1/2 rounded-lg border border-gray-300 bg-white px-2 py-2 text-xs tabular-nums text-[#111827]"
            />
            <input
              type="number"
              min="0"
              step="0.01"
              value={prodMaxPrice}
              onChange={(e) => setProdMaxPrice(e.target.value)}
              placeholder="Max $"
              className="w-1/2 rounded-lg border border-gray-300 bg-white px-2 py-2 text-xs tabular-nums text-[#111827]"
            />
          </div>
          <div className="flex gap-2">
            <select
              aria-label="Products per page"
              value={prodPageSize}
              onChange={(e) => setProdPageSize(e.target.value)}
              className="w-20 rounded-lg border border-gray-300 bg-white px-2 py-2 text-xs tabular-nums text-[#111827]"
            >
              <option value="5">5</option>
              <option value="10">10</option>
              <option value="20">20</option>
            </select>
            <button
              type="submit"
              disabled={prodLoading}
              className="flex-1 rounded-lg bg-[#7C3AED] px-3 py-2 text-xs font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
            >
              {prodLoading ? 'Loading…' : 'Load'}
            </button>
          </div>
        </form>

        {/* Loading State */}
        {prodLoading && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-gray-200 bg-[#F9FAFB] p-4 text-xs text-gray-700">
            <RefreshCw className="h-4 w-4 animate-spin text-[#7C3AED]" aria-hidden="true" />
            <span>Requesting product page from CJdropshipping API V2.0…</span>
          </div>
        )}

        {/* Error State */}
        {prodError && !prodLoading && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{prodError}</span>
          </div>
        )}

        {/* Empty State (before first manual click) */}
        {!prodPayload && !prodLoading && !prodError && (
          <div className="mt-4 rounded-xl border border-dashed border-gray-300 bg-[#F9FAFB] px-5 py-8 text-center text-xs text-gray-600">
            Products are <strong>never</strong> fetched automatically to save API points (50
            pts/call). Set your optional keyword/category filters and click <strong>Load</strong>{' '}
            to browse one page.
          </div>
        )}

        {/* Loaded Products Grid */}
        {prodPayload && !prodLoading && (
          <div className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600">
              <span>
                Showing <strong className="text-[#111827]">{prodPayload.items.length}</strong> of{' '}
                <strong className="tabular-nums text-[#111827]">
                  {prodPayload.totalRecords.toLocaleString('en-IN')}
                </strong>{' '}
                CJ products (Page {prodPayload.pageNumber} / {Math.max(1, prodPayload.totalPages)})
              </span>
              <span className="text-[11px] text-gray-500">
                Fetched {formatTs(prodPayload.fetchedAtIso)}
              </span>
            </div>

            {prodPayload.items.length === 0 ? (
              <div className="rounded-xl border border-gray-200 bg-[#F9FAFB] p-6 text-center text-xs text-gray-600">
                No CJ products returned for the selected filters.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {prodPayload.items.map((item) => {
                  const dup = findExistingCjProductMatch(
                    item.id,
                    productSupplierMappings,
                    supplierProducts
                  );
                  const importedRec = importedProductByCjId.get(item.id);
                  const isImported = Boolean(importedRec || dup.duplicate);
                  const importedVariantCount = importedRec
                    ? variantCountByProductId.get(importedRec.productId) ?? 0
                    : 0;
                  const importFb = importFeedbackById[item.id];
                  const isImporting = Boolean(importingById[item.id]);
                  const effectiveImportStatus: CjImportStatus | null = importFb?.status
                    ? importFb.status
                    : isImported
                      ? 'ALREADY_IMPORTED'
                      : null;
                  const categoryLabel =
                    [item.oneCategoryName, item.twoCategoryName, item.threeCategoryName]
                      .filter(Boolean)
                      .join(' > ') ||
                    (item.categoryId ? savedMappingByExtId.get(item.categoryId)?.name : '') ||
                    (item.categoryId ?? 'Not provided');

                  return (
                    <article
                      key={item.id}
                      className="flex gap-3 rounded-xl border border-gray-200 bg-[#F9FAFB] p-3"
                    >
                      <div className="h-20 w-20 shrink-0 overflow-hidden rounded-lg border border-gray-200 bg-white">
                        {item.bigImage ? (
                          <img
                            src={item.bigImage}
                            alt={item.nameEn}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-gray-400">
                            <ImageOff className="h-5 w-5" aria-hidden="true" />
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <h4 className="line-clamp-2 text-xs font-bold text-[#111827]">
                          {item.nameEn}
                        </h4>
                        <p className="mt-1 truncate font-mono text-[10px] text-gray-500">
                          ID: {item.id} · SKU: {item.sku || 'Not provided'}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-gray-600">
                          Category: {categoryLabel}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                          {(() => {
                            const usdCost = parseCjUsdPrice(item.sellPrice);
                            const conv =
                              usdCost !== null
                                ? convertAmountToInr(usdCost, item.currency ?? 'USD', pricingRules.usdToInrRate)
                                : null;
                            const mappedSkart =
                              importedRec?.categoryId ||
                              (item.categoryId ? savedMappingByExtId.get(item.categoryId)?.mappedSkartCategoryId : undefined);
                            const estRule =
                              usdCost !== null && isValidExchangeRate(pricingRules.usdToInrRate)
                                ? calculateRuleBasedPrice({
                                    supplierCostUsd: usdCost,
                                    categoryId: mappedSkart,
                                    productId: importedRec?.productId,
                                    existingSellingPrice: importedRec?.sellingPrice,
                                    existingCompareAtPrice: importedRec?.compareAtPrice,
                                    rules: pricingRules,
                                  })
                                : null;
                            return (
                              <span className="font-semibold text-[#111827] tabular-nums">
                                {usdCost !== null
                                  ? formatUsd(usdCost)
                                  : item.sellPrice !== null
                                    ? `${item.currency ?? 'USD*'} ${item.sellPrice}`
                                    : 'Price not provided'}
                                {conv?.ok && conv.inrAmount !== null && (
                                  <span className="ml-1 text-emerald-700">
                                    → {formatInrWithDecimals(conv.inrAmount)}
                                  </span>
                                )}
                                {conv && !conv.ok && (
                                  <span className="ml-1 text-red-700">(Set FX rate)</span>
                                )}
                                {estRule?.valid && estRule.landedCostInr !== null && (
                                  <span className="ml-1 font-normal text-gray-600">
                                    · Landed ₹{Math.ceil(estRule.landedCostInr)} · Sug. ₹{estRule.sellingPrice}
                                  </span>
                                )}
                              </span>
                            );
                          })()}
                          <span className="text-gray-600 tabular-nums">
                            Variants:{' '}
                            {importedVariantCount > 0
                              ? importedVariantCount
                              : item.variantKeyEn
                                ? item.variantKeyEn
                                : 'Load details'}
                          </span>
                          <span className="text-gray-600 tabular-nums">
                            Stock:{' '}
                            {item.warehouseInventoryNum !== null
                              ? item.warehouseInventoryNum.toLocaleString('en-IN')
                              : 'UNKNOWN'}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                              effectiveImportStatus === 'IMPORTING'
                                ? 'border-violet-200 bg-violet-50 text-violet-800'
                                : effectiveImportStatus === 'IMPORTED_DRAFT'
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                  : effectiveImportStatus === 'ALREADY_IMPORTED'
                                    ? 'border-amber-200 bg-amber-50 text-amber-800'
                                    : effectiveImportStatus === 'NEEDS_CATEGORY_MAPPING' ||
                                        effectiveImportStatus === 'NEEDS_ADMIN_REVIEW'
                                      ? 'border-orange-200 bg-orange-50 text-orange-800'
                                      : effectiveImportStatus === 'IMPORT_FAILED'
                                        ? 'border-red-200 bg-red-50 text-red-800'
                                        : 'border-gray-200 bg-white text-gray-600'
                            }`}
                          >
                            {effectiveImportStatus ?? 'NOT IMPORTED'}
                          </span>
                        </div>

                        {importFb?.message && (
                          <p
                            className={`mt-1.5 text-[10px] leading-snug ${
                              importFb.status === 'IMPORT_FAILED'
                                ? 'text-red-700'
                                : importFb.status === 'NEEDS_CATEGORY_MAPPING' ||
                                    importFb.status === 'NEEDS_ADMIN_REVIEW'
                                  ? 'text-orange-800'
                                  : 'text-emerald-800'
                            }`}
                          >
                            {importFb.message}
                          </p>
                        )}

                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isImporting}
                            onClick={() =>
                              void handleImportProductToSkart(item, {
                                updateExisting: isImported,
                              })
                            }
                            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-60 ${
                              isImported
                                ? 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                                : 'bg-[#111827] text-white hover:bg-[#7C3AED]'
                            }`}
                          >
                            <Download className="h-3 w-3" aria-hidden="true" />
                            <span>
                              {isImporting
                                ? 'Importing…'
                                : isImported
                                  ? 'Refresh Supplier Data'
                                  : 'IMPORT TO SKART'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleOpenProductDetails(item)}
                            className="inline-flex items-center gap-1 rounded-md bg-[#7C3AED] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#6D28D9]"
                          >
                            <PackageSearch className="h-3 w-3" aria-hidden="true" />
                            <span>View Details</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPreviewProduct(item);
                              setDetailData(null);
                              setDetailMeta(null);
                              setDetailError('');
                              setVariantsList([]);
                              setVariantsMeta(null);
                              setVariantsError('');
                              setActiveGalleryImage(item.bigImage || '');
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#111827] hover:border-[#7C3AED] hover:text-[#7C3AED]"
                          >
                            <Eye className="h-3 w-3" aria-hidden="true" />
                            <span>Quick Preview</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCheckInventory('by_pid', item.id, {
                                productId: item.id,
                                sku: item.sku || null,
                                scrollToPanel: true,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                          >
                            <Boxes className="h-3 w-3" aria-hidden="true" />
                            <span>Check Inventory</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {/* Explicit Pagination (never auto-fetches next page) */}
            {prodPayload.totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-gray-200 pt-3">
                <button
                  type="button"
                  disabled={prodPayload.pageNumber <= 1 || prodLoading}
                  onClick={() => void handleFetchProducts(prodPayload.pageNumber - 1)}
                  className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#111827] hover:bg-gray-50 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Previous</span>
                </button>
                <span className="tabular-nums text-xs text-gray-600">
                  Page {prodPayload.pageNumber} of {prodPayload.totalPages}
                </span>
                <button
                  type="button"
                  disabled={prodPayload.pageNumber >= prodPayload.totalPages || prodLoading}
                  onClick={() => void handleFetchProducts(prodPayload.pageNumber + 1)}
                  className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#111827] hover:bg-gray-50 disabled:opacity-40"
                >
                  <span>Next</span>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
            <p className="text-[10px] text-gray-500">
              *CJ `/product/listV2` often returns `currency: null`; prices shown are raw supplier
              values (typically USD) and are never published to the SKART storefront.
            </p>
          </div>
        )}
      </section>

      {/* BULK CATEGORY PRODUCT IMPORT & PUBLISHING */}
      <AdminCjBulkImportSection
        supplierCategories={supplierCategories}
        skartCategories={skartCategories}
        products={products}
        productVariants={productVariants}
        productSupplierMappings={productSupplierMappings}
        supplierProducts={supplierProducts}
        inventory={inventory}
        supplierShippingQuotes={supplierShippingQuotes}
        onChanged={onChanged}
        onNotify={onNotify}
      />

      {/* PHASE 5D: CJ Inventory & Stock Synchronization */}
      <section
        id="cj-inventory-panel"
        className="rounded-2xl border border-gray-200 bg-white p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <Boxes className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
              <h3 className="font-heading text-base font-bold text-[#111827]">
                Phase 5D: CJ Inventory &amp; Stock Synchronization
              </h3>
            </div>
            <p className="mt-1 text-xs text-gray-600">
              Manual, admin-triggered stock inspection via{' '}
              <code className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[11px] text-gray-800">
                getInventoryByPid
              </code>
              ,{' '}
              <code className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[11px] text-gray-800">
                queryByVid
              </code>{' '}
              and{' '}
              <code className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[11px] text-gray-800">
                queryBySku
              </code>
              . Only verified CJ warehouse stock counts toward availability; factory stock is shown
              separately. <strong>10 API points/uncached call</strong> · 5-min cache · no auto-polling.
            </p>
          </div>
          {invMeta && (
            <div className="text-right text-[11px] text-gray-500">
              <div>
                Last call: <strong>{invMeta.apiPointsUsedThisRequest} pts</strong>
                {invMeta.cached ? ' (cached)' : invMeta.deduplicated ? ' (deduped)' : ''}
              </div>
              <div>
                Session total: <strong className="tabular-nums">{invMeta.sessionApiPointsConsumed} pts</strong>
              </div>
            </div>
          )}
        </div>

        {/* Query Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleCheckInventory(invMode, invQuery);
          }}
          className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12"
        >
          <div className="lg:col-span-3">
            <label htmlFor="cj-inv-mode" className="block text-[11px] font-semibold text-gray-700">
              Lookup Mode
            </label>
            <select
              id="cj-inv-mode"
              value={invMode}
              onChange={(e) => setInvMode(e.target.value as 'by_pid' | 'by_vid' | 'by_sku')}
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-[#111827] focus:border-[#7C3AED] focus:outline-none"
            >
              <option value="by_pid">Product ID (getInventoryByPid)</option>
              <option value="by_vid">Variant ID (queryByVid)</option>
              <option value="by_sku">SKU (queryBySku)</option>
            </select>
          </div>

          <div className="lg:col-span-4">
            <label htmlFor="cj-inv-query" className="block text-[11px] font-semibold text-gray-700">
              {invMode === 'by_pid'
                ? 'CJ Product ID'
                : invMode === 'by_vid'
                  ? 'CJ Variant ID (vid)'
                  : 'CJ SKU'}
            </label>
            <input
              id="cj-inv-query"
              type="text"
              value={invQuery}
              onChange={(e) => setInvQuery(e.target.value)}
              placeholder={
                invMode === 'by_pid'
                  ? 'e.g. 1997916830172631042'
                  : invMode === 'by_vid'
                    ? 'Enter CJ variant ID'
                    : 'e.g. CJMY2635731'
              }
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 font-mono text-xs text-[#111827] focus:border-[#7C3AED] focus:outline-none"
            />
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="cj-inv-threshold" className="block text-[11px] font-semibold text-gray-700">
              Low-Stock Threshold
            </label>
            <input
              id="cj-inv-threshold"
              type="number"
              min={1}
              max={1000}
              value={invLowStockThreshold}
              onChange={(e) => setInvLowStockThreshold(e.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs tabular-nums text-[#111827] focus:border-[#7C3AED] focus:outline-none"
            />
          </div>

          <div className="flex items-end gap-2 lg:col-span-3">
            <button
              type="submit"
              disabled={invLoading}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#7C3AED] px-3 py-2 text-xs font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${invLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{invLoading ? 'Checking…' : 'Check Inventory'}</span>
            </button>
            <button
              type="button"
              disabled={invLoading || !invQuery.trim()}
              onClick={() => void handleCheckInventory(invMode, invQuery, { forceRefresh: true })}
              title="Bypass 5-minute cache (consumes 10 API points)"
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs font-semibold text-[#111827] hover:border-[#7C3AED] hover:text-[#7C3AED] disabled:opacity-40"
            >
              Refresh
            </button>
          </div>
        </form>

        {/* Error State */}
        {invError && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
            <span className="inline-flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                <strong>Status UNKNOWN:</strong> {invError} (API errors are never treated as zero stock.)
              </span>
            </span>
            <button
              type="button"
              onClick={() => void handleCheckInventory(invMode, invQuery, { forceRefresh: true })}
              className="rounded-md border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-800 hover:bg-red-100"
            >
              Retry
            </button>
          </div>
        )}

        {/* Loading State */}
        {invLoading && (
          <div className="mt-4 rounded-xl border border-gray-200 bg-gray-50 p-6 text-center text-xs text-gray-600">
            Querying official CJdropshipping stock endpoint server-side…
          </div>
        )}

        {/* Empty State */}
        {!invLoading && !invSnapshot && !invError && (
          <div className="mt-4 rounded-xl border border-dashed border-gray-300 bg-[#F9FAFB] p-6 text-center text-xs text-gray-600">
            No inventory snapshot loaded yet. Enter a Product ID, Variant ID, or SKU above — or click{' '}
            <strong>Check Inventory</strong> on any product card or <strong>Check Stock</strong> inside
            the Product Details variants table.
          </div>
        )}

        {/* Snapshot Results */}
        {!invLoading && invSnapshot && (
          <div className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-[#F9FAFB] p-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${inventoryStatusBadgeClass(
                      invSnapshot.inventoryStatus
                    )}`}
                  >
                    {inventoryStatusLabel(invSnapshot.inventoryStatus)}
                  </span>
                  <span className="font-mono text-xs text-[#111827]">
                    {invSnapshot.queryMode}: {invSnapshot.queryValue}
                  </span>
                </div>
                <p className="text-[11px] text-gray-500">
                  Last synced: {formatTs(invSnapshot.lastSyncedAtIso)} · Low-stock threshold: ≤{' '}
                  {invSnapshot.lowStockThreshold} verified units · Source:{' '}
                  <code className="font-mono text-[10px]">{invSnapshot.sourceEndpoint}</code>
                </p>
              </div>
              <button
                type="button"
                disabled={invSaving || invSnapshot.warehouses.length === 0}
                onClick={() => void handleSaveInventorySnapshot()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#111827] px-3 py-2 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-40"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{invSaving ? 'Saving…' : 'Save Snapshot to Firestore'}</span>
              </button>
            </div>

            {/* KPI Rollup */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                <p className="text-[11px] font-semibold text-emerald-900">Verified CJ Warehouse</p>
                <p className="mt-1 font-heading text-xl font-bold tabular-nums text-emerald-950">
                  {invSnapshot.verifiedStockTotal !== null ? invSnapshot.verifiedStockTotal : '—'}
                </p>
                <p className="text-[10px] text-emerald-800">Used for purchase availability</p>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="text-[11px] font-semibold text-amber-900">Factory Stock (Unverified)</p>
                <p className="mt-1 font-heading text-xl font-bold tabular-nums text-amber-950">
                  {invSnapshot.factoryStockTotal !== null ? invSnapshot.factoryStockTotal : '—'}
                </p>
                <p className="text-[10px] text-amber-800">Excluded from guaranteed stock</p>
              </div>
              <div className="rounded-xl border border-gray-200 bg-white p-3">
                <p className="text-[11px] font-semibold text-gray-600">Total Reported</p>
                <p className="mt-1 font-heading text-xl font-bold tabular-nums text-[#111827]">
                  {invSnapshot.totalStockTotal !== null ? invSnapshot.totalStockTotal : '—'}
                </p>
                <p className="text-[10px] text-gray-500">CJ + factory combined</p>
              </div>
              <div className="rounded-xl border border-gray-200 bg-white p-3">
                <p className="text-[11px] font-semibold text-gray-600">Warehouses / Countries</p>
                <p className="mt-1 font-heading text-xl font-bold tabular-nums text-[#111827]">
                  {invSnapshot.warehouses.length} / {invSnapshot.byCountry.length}
                </p>
                <p className="text-[10px] text-gray-500">Delivery dates require shipping check</p>
              </div>
            </div>

            {/* Country-wise Breakdown */}
            {invSnapshot.byCountry.length > 0 && (
              <div className="overflow-hidden rounded-xl border border-gray-200">
                <div className="border-b border-gray-200 bg-[#F9FAFB] px-3 py-2 text-xs font-bold text-[#111827]">
                  Country-Wise Stock Summary
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[480px] text-left text-xs">
                    <thead className="border-b border-gray-200 bg-white text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                      <tr>
                        <th className="px-3 py-2">Country</th>
                        <th className="px-3 py-2 text-right">Warehouses</th>
                        <th className="px-3 py-2 text-right">Verified CJ</th>
                        <th className="px-3 py-2 text-right">Factory</th>
                        <th className="px-3 py-2 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 bg-white">
                      {invSnapshot.byCountry.map((c) => (
                        <tr key={c.countryCode}>
                          <td className="px-3 py-2 font-mono font-semibold text-[#111827]">
                            {c.countryCode}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-gray-600">
                            {c.warehouseCount}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums text-emerald-700">
                            {c.verifiedStock}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-amber-700">
                            {c.factoryStock}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-gray-800">
                            {c.totalStock}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Warehouse-wise Breakdown */}
            <div className="overflow-hidden rounded-xl border border-gray-200">
              <div className="border-b border-gray-200 bg-[#F9FAFB] px-3 py-2 text-xs font-bold text-[#111827]">
                Warehouse-Wise Stock Breakdown ({invSnapshot.warehouses.length})
              </div>
              {invSnapshot.warehouses.length === 0 ? (
                <div className="p-4 text-center text-xs text-gray-500">
                  CJ returned zero warehouse records. Status remains <strong>UNKNOWN</strong>.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] text-left text-[11px]">
                    <thead className="border-b border-gray-200 bg-white font-semibold uppercase tracking-wide text-gray-500">
                      <tr>
                        <th className="px-3 py-2">Warehouse</th>
                        <th className="px-3 py-2">Country</th>
                        <th className="px-3 py-2">Variant / SKU</th>
                        <th className="px-3 py-2 text-right">Verified CJ</th>
                        <th className="px-3 py-2 text-right">Factory</th>
                        <th className="px-3 py-2 text-right">Total</th>
                        <th className="px-3 py-2">Verification</th>
                        <th className="px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 bg-white">
                      {invSnapshot.warehouses.map((w, idx) => (
                        <tr key={`${w.warehouseId}_${w.variantId || 'all'}_${idx}`}>
                          <td className="px-3 py-2">
                            <p className="font-medium text-[#111827]">{w.warehouseName}</p>
                            <p className="font-mono text-[10px] text-gray-500">ID: {w.warehouseId}</p>
                          </td>
                          <td className="px-3 py-2 font-mono font-semibold text-gray-700">
                            {w.countryCode}
                          </td>
                          <td className="px-3 py-2 font-mono text-[10px] text-gray-600">
                            <div>VID: {w.variantId ?? '—'}</div>
                            <div>SKU: {w.sku ?? '—'}</div>
                          </td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums text-emerald-700">
                            {w.verifiedStock !== null ? w.verifiedStock : '—'}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-amber-700">
                            {w.factoryStock !== null ? w.factoryStock : '—'}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-gray-800">
                            {w.totalStock !== null ? w.totalStock : '—'}
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={`text-[10px] font-semibold uppercase ${
                                w.verifiedWarehouseStatus === 'verified'
                                  ? 'text-emerald-700'
                                  : w.verifiedWarehouseStatus === 'unverified'
                                    ? 'text-amber-700'
                                    : 'text-slate-500'
                              }`}
                            >
                              {w.verifiedWarehouseStatus}
                            </span>
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-bold ${inventoryStatusBadgeClass(
                                w.inventoryStatus
                              )}`}
                            >
                              {inventoryStatusLabel(w.inventoryStatus)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <p className="text-[10px] text-gray-500">
              Note: Verified stock does <strong>not</strong> guarantee India delivery or COD
              availability. Never publish CJ products before shipping verification is completed.
            </p>
          </div>
        )}
      </section>

      {/* Saved Firestore CJ Inventory Records */}
      <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
            <h3 className="font-heading text-base font-bold text-[#111827]">
              Saved Firestore CJ Inventory ({cjSavedInventory.length})
            </h3>
          </div>
          <span className="text-[11px] text-gray-500">
            Stored in existing `inventory` collection (verified stock only in `availableQuantity`)
          </span>
        </div>
        {cjSavedInventory.length === 0 ? (
          <div className="px-6 py-8 text-center text-sm text-gray-600">
            No CJ inventory records saved in Firestore yet. Run a check above and click{' '}
            <strong>Save Snapshot to Firestore</strong>.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[740px] text-left text-xs">
              <thead className="border-b border-gray-200 bg-[#F9FAFB] text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-3">Product / Variant / SKU</th>
                  <th className="px-4 py-3">Warehouse</th>
                  <th className="px-4 py-3 text-right">Verified</th>
                  <th className="px-4 py-3 text-right">Factory</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Last Synced</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {cjSavedInventory.map((rec) => (
                  <tr key={rec.inventoryId}>
                    <td className="px-4 py-2.5 font-mono text-[10px] text-gray-700">
                      <div className="font-semibold text-[#111827]">
                        PID: {rec.supplierProductId || rec.skartProductId}
                      </div>
                      {rec.variantId && <div>VID: {rec.variantId}</div>}
                      <div>SKU: {rec.SKU || rec.supplierSKU}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#111827]">
                        {rec.warehouseName || rec.warehouseId || '—'}
                      </div>
                      <div className="font-mono text-[10px] text-gray-500">
                        {rec.countryCode || '—'} · {rec.verifiedWarehouseStatus || 'unknown'}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-emerald-700">
                      {rec.verifiedStock ?? rec.availableQuantity}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-amber-700">
                      {rec.factoryStock ?? '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-gray-800">
                      {rec.totalStock ?? '—'}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-bold ${inventoryStatusBadgeClass(
                          rec.inventoryStatus
                        )}`}
                      >
                        {inventoryStatusLabel(rec.inventoryStatus)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-[11px] text-gray-500">
                      {formatTs(rec.lastSyncedAtIso || rec.lastUpdatedAtIso)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* PHASE 5E: India Shipping Availability & Freight Calculation */}
      <section
        id="cj-india-shipping-panel"
        className="rounded-2xl border border-gray-200 bg-white p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
              <h3 className="font-heading text-base font-bold text-[#111827]">
                Phase 5E: India Shipping Availability &amp; Freight Calculation
              </h3>
            </div>
            <p className="mt-1 text-xs text-gray-600">
              Admin-triggered route verification via{' '}
              <code className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[11px] text-gray-800">
                getAvailableLogistics
              </code>
              ,{' '}
              <code className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[11px] text-gray-800">
                getReachableCountry
              </code>
              ,{' '}
              <code className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[11px] text-gray-800">
                freightCalculate
              </code>{' '}
              and{' '}
              <code className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[11px] text-gray-800">
                freightCalculateTip
              </code>
              . Never invents origin country, weight, dimensions, or delivery estimates.{' '}
              <strong>COD stays disabled (ELIGIBILITY_UNKNOWN)</strong> unless separately verified.
            </p>
          </div>
          {shipStatusMeta && (
            <div className="text-right text-[11px] text-gray-500">
              <div>
                {shipStatusMeta.operation}: <strong>{shipStatusMeta.apiPointsUsedThisRequest} pts</strong>
                {shipStatusMeta.cached ? ' (cached)' : shipStatusMeta.deduplicated ? ' (deduped)' : ''}
              </div>
              <div>
                Session total: <strong className="tabular-nums">{shipStatusMeta.sessionApiPointsConsumed} pts</strong> ·{' '}
                {formatTs(shipStatusMeta.fetchedAtIso)}
              </div>
            </div>
          )}
        </div>

        {/* Optional quick-fill from browsed products */}
        {prodPayload && prodPayload.items.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-[#F9FAFB] px-3 py-2 text-xs">
            <label htmlFor="cj-ship-prod-pick" className="font-semibold text-gray-700">
              Quick-select browsed CJ product:
            </label>
            <select
              id="cj-ship-prod-pick"
              value={shipProductId}
              onChange={(e) => {
                const selected = prodPayload.items.find((i) => i.id === e.target.value);
                setShipProductId(e.target.value);
                if (selected) setShipSku(selected.sku || '');
              }}
              className="min-w-[200px] flex-1 rounded-lg border border-gray-300 bg-white px-2.5 py-1 text-xs text-[#111827] focus:border-[#7C3AED] focus:outline-none"
            >
              <option value="">Choose a product or enter IDs manually…</option>
              {prodPayload.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.nameEn.slice(0, 60)} ({item.sku || item.id})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Inputs Grid */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div>
            <label htmlFor="cj-ship-pid" className="block text-[11px] font-semibold text-gray-700">
              CJ Product ID
            </label>
            <input
              id="cj-ship-pid"
              type="text"
              value={shipProductId}
              onChange={(e) => setShipProductId(e.target.value)}
              placeholder="e.g. 1997916830172631042"
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 font-mono text-xs text-[#111827] focus:border-[#7C3AED] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="cj-ship-vid" className="block text-[11px] font-semibold text-gray-700">
              Variant ID (vid)
            </label>
            <input
              id="cj-ship-vid"
              type="text"
              value={shipVariantId}
              onChange={(e) => setShipVariantId(e.target.value)}
              placeholder="Required for freightCalculate"
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 font-mono text-xs text-[#111827] focus:border-[#7C3AED] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="cj-ship-sku" className="block text-[11px] font-semibold text-gray-700">
              SKU
            </label>
            <input
              id="cj-ship-sku"
              type="text"
              value={shipSku}
              onChange={(e) => setShipSku(e.target.value)}
              placeholder="e.g. CJMY2635731"
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 font-mono text-xs text-[#111827] focus:border-[#7C3AED] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="cj-ship-origin" className="block text-[11px] font-semibold text-gray-700">
              Verified Origin ISO-2
            </label>
            <input
              id="cj-ship-origin"
              type="text"
              maxLength={2}
              list="cj-verified-origins"
              value={shipOrigin}
              onChange={(e) => setShipOrigin(e.target.value.toUpperCase())}
              placeholder="From inventory (e.g. CN)"
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 font-mono text-xs uppercase text-[#111827] focus:border-[#7C3AED] focus:outline-none"
            />
            <datalist id="cj-verified-origins">
              {verifiedOriginCountries.map((cc) => (
                <option key={cc} value={cc} />
              ))}
            </datalist>
            {verifiedOriginCountries.length > 0 && (
              <p className="mt-0.5 text-[10px] text-emerald-700">
                Verified: {verifiedOriginCountries.join(', ')}
              </p>
            )}
          </div>
          <div>
            <label htmlFor="cj-ship-pin" className="block text-[11px] font-semibold text-gray-700">
              Test India PIN (Optional)
            </label>
            <input
              id="cj-ship-pin"
              type="text"
              maxLength={6}
              inputMode="numeric"
              value={shipPincode}
              onChange={(e) => setShipPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="e.g. 400001"
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 font-mono text-xs tabular-nums text-[#111827] focus:border-[#7C3AED] focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="cj-ship-qty" className="block text-[11px] font-semibold text-gray-700">
                Qty
              </label>
              <input
                id="cj-ship-qty"
                type="number"
                min={1}
                max={100}
                value={shipQuantity}
                onChange={(e) => setShipQuantity(e.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2 py-2 text-xs tabular-nums text-[#111827] focus:border-[#7C3AED] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="cj-ship-weight" className="block text-[11px] font-semibold text-gray-700">
                Weight (g)
              </label>
              <input
                id="cj-ship-weight"
                type="number"
                min={1}
                value={shipWeightG}
                onChange={(e) => setShipWeightG(e.target.value)}
                placeholder="Tip only"
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2 py-2 text-xs tabular-nums text-[#111827] focus:border-[#7C3AED] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={shipLoadingOp !== ''}
            onClick={() => void handleFetchAvailableLogistics(false)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#7C3AED] px-3 py-2 text-xs font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-50"
          >
            <Globe className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {shipLoadingOp === 'methods' ? 'Fetching Methods…' : '1. Fetch Shipping Methods'}
            </span>
          </button>
          <button
            type="button"
            disabled={shipLoadingOp !== '' || !shipSelectedLogistics.trim()}
            onClick={() => void handleCheckReachableIndia()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#7C3AED] bg-white px-3 py-2 text-xs font-semibold text-[#7C3AED] hover:bg-violet-50 disabled:opacity-40"
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {shipLoadingOp === 'reach' ? 'Checking IN…' : '2. Check India Reachability'}
            </span>
          </button>
          <button
            type="button"
            disabled={shipLoadingOp !== ''}
            onClick={() => void handleCalculateFreight(false)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#111827] px-3 py-2 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-50"
          >
            <Truck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {shipLoadingOp === 'freight' ? 'Calculating…' : '3. Calculate Freight'}
            </span>
          </button>
          <button
            type="button"
            disabled={shipLoadingOp !== ''}
            onClick={() => void handleCalculateFreightTip(false)}
            title="Requires verified origin country and weight (> 0g); returns SHIPPING_UNKNOWN if absent"
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-[#111827] hover:border-[#7C3AED] hover:text-[#7C3AED] disabled:opacity-40"
          >
            <span>
              {shipLoadingOp === 'tip' ? 'Checking Tip…' : '4. Detailed Freight Tip'}
            </span>
          </button>
          <div className="ml-auto flex items-center gap-2 text-[11px] text-gray-500">
            <label htmlFor="cj-ship-prop">Property:</label>
            <input
              id="cj-ship-prop"
              type="text"
              value={shipProductProp}
              onChange={(e) => setShipProductProp(e.target.value)}
              className="w-24 rounded border border-gray-300 px-2 py-1 text-[11px] text-[#111827]"
            />
          </div>
        </div>

        {/* Error Banner */}
        {shipError && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
            <span className="inline-flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                <strong>SHIPPING_UNKNOWN:</strong> {shipError}
              </span>
            </span>
          </div>
        )}

        {/* Step 1: Available Shipping Methods */}
        {shipMethods.length > 0 && (
          <div className="mt-4 rounded-xl border border-gray-200 bg-[#F9FAFB] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-[#111827]">
                Available Shipping Methods ({shipMethods.length})
              </p>
              <span className="text-[10px] text-gray-500">
                Select exact logisticsName for India reachability check
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {shipMethods.map((m) => {
                const active = shipSelectedLogistics === m.logisticsName;
                return (
                  <button
                    key={m.logisticsName}
                    type="button"
                    onClick={() => setShipSelectedLogistics(m.logisticsName)}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-[#7C3AED] bg-[#7C3AED] text-white'
                        : 'border-gray-300 bg-white text-[#111827] hover:border-[#7C3AED]'
                    }`}
                  >
                    {m.logisticsName}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Step 2: Reachable Country Check Result */}
        {shipReachResult && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-bold ${shippingStatusBadgeClass(
                    shipReachResult.verificationStatus
                  )}`}
                >
                  {shipReachResult.verificationStatus}
                </span>
                <span className="text-xs font-semibold text-[#111827]">
                  {shipReachResult.logisticsName}:{' '}
                  {shipReachResult.reachable
                    ? 'India (IN) IS listed as reachable'
                    : 'India (IN) is NOT listed as reachable'}
                </span>
              </div>
              <p className="text-[11px] text-gray-500">
                Origin: {shipReachResult.startCountryCode} → Dest: IN · Returned{' '}
                {shipReachResult.reachableCountries.length} reachable countr
                {shipReachResult.reachableCountries.length === 1 ? 'y' : 'ies'}
                {shipReachResult.unavailableReason ? ` · ${shipReachResult.unavailableReason}` : ''}
              </p>
            </div>
            <button
              type="button"
              disabled={shipSavingKey !== ''}
              onClick={() =>
                void handleSaveShippingQuote({
                  logisticsName: shipReachResult.logisticsName,
                  shippingCost: null,
                  currency: '',
                  estimatedDelivery: '',
                  verificationStatus: shipReachResult.verificationStatus,
                  pincodeVerified: false,
                  unavailableReason: shipReachResult.unavailableReason,
                  sourceEndpoint: shipReachResult.sourceEndpoint,
                })
              }
              className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-[#111827] hover:border-[#7C3AED] hover:text-[#7C3AED] disabled:opacity-40"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Save Reachability</span>
            </button>
          </div>
        )}

        {/* Steps 3 & 4: Freight Quote Results */}
        {shipFreightResult && (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-[#F9FAFB] p-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-bold ${shippingStatusBadgeClass(
                    shipFreightResult.verificationStatus
                  )}`}
                >
                  {shipFreightResult.verificationStatus}
                </span>
                <span className="font-mono text-[11px] text-gray-700">
                  {shipFreightResult.originCountry} → {shipFreightResult.destinationCountry}
                  {shipFreightResult.pincode ? ` · PIN ${shipFreightResult.pincode}` : ''} · Qty{' '}
                  {shipFreightResult.quantity}
                </span>
                <span className="text-[11px] text-amber-800">
                  · COD: {shipFreightResult.codStatus} (Disabled)
                </span>
              </div>
              <span className="text-[10px] text-gray-500">
                {shipFreightResult.sourceEndpoint}
              </span>
            </div>

            {shipFreightResult.unavailableReason && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                {shipFreightResult.unavailableReason}
              </p>
            )}

            {shipFreightResult.options.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white p-4 text-xs text-gray-600">
                <span>
                  No shipping quotes returned. Product must <strong>not</strong> be marked
                  India-deliverable.
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void handleSaveShippingQuote({
                      logisticsName: shipSelectedLogistics || 'none',
                      shippingCost: null,
                      currency: '',
                      estimatedDelivery: '',
                      verificationStatus: 'SHIPPING_UNAVAILABLE',
                      pincodeVerified: false,
                      unavailableReason:
                        shipFreightResult.unavailableReason || 'CJ returned zero shipping options.',
                      sourceEndpoint: shipFreightResult.sourceEndpoint,
                    })
                  }
                  className="rounded-lg border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#111827] hover:bg-gray-50"
                >
                  Save Unavailable Result
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-gray-200">
                <table className="w-full min-w-[680px] text-left text-xs">
                  <thead className="border-b border-gray-200 bg-[#F9FAFB] text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-3 py-2">Logistics Method</th>
                      <th className="px-3 py-2 text-right">Shipping Cost</th>
                      <th className="px-3 py-2">Est. Delivery (CJ)</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">COD</th>
                      <th className="px-3 py-2 text-right">Save</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 bg-white">
                    {shipFreightResult.options.map((opt) => (
                      <tr key={opt.logisticsName}>
                        <td className="px-3 py-2 font-medium text-[#111827]">
                          {opt.logisticsName}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-[#111827]">
                          {opt.shippingCost !== null ? (
                            (() => {
                              const conv = convertAmountToInr(
                                opt.shippingCost,
                                opt.currency || 'USD',
                                pricingRules.usdToInrRate
                              );
                              return (
                                <div>
                                  <span>{`${opt.currency} ${opt.shippingCost.toFixed(2)}`}</span>
                                  <p className="text-[10px] font-medium text-emerald-700">
                                    {conv.ok && conv.inrAmount !== null
                                      ? formatInrWithDecimals(conv.inrAmount)
                                      : 'Set USD→INR rate'}
                                  </p>
                                </div>
                              );
                            })()
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-3 py-2 text-gray-600">
                          {opt.estimatedDelivery || 'Not provided'}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-bold ${shippingStatusBadgeClass(
                              opt.verificationStatus
                            )}`}
                          >
                            {opt.verificationStatus}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-[11px] text-amber-700">Disabled</td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            disabled={shipSavingKey !== ''}
                            onClick={() =>
                              void handleSaveShippingQuote({
                                logisticsName: opt.logisticsName,
                                shippingCost: opt.shippingCost,
                                currency: opt.currency,
                                estimatedDelivery: opt.estimatedDelivery,
                                verificationStatus: opt.verificationStatus,
                                pincodeVerified: opt.pincodeVerified,
                                unavailableReason: shipFreightResult.unavailableReason,
                                sourceEndpoint: shipFreightResult.sourceEndpoint,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-gray-300 bg-white px-2 py-1 text-[10px] font-semibold text-[#111827] hover:border-[#7C3AED] hover:text-[#7C3AED] disabled:opacity-40"
                          >
                            <Save className="h-3 w-3" aria-hidden="true" />
                            <span>Save Quote</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Saved Firestore CJ Shipping Quotes */}
      <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <Truck className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
            <h3 className="font-heading text-base font-bold text-[#111827]">
              Saved Firestore CJ Shipping Quotes ({cjSavedShippingQuotes.length})
            </h3>
          </div>
          <span className="text-[11px] text-gray-500">
            Admin-only `supplierShippingQuotes` collection (never exposes unverified promises)
          </span>
        </div>
        {cjSavedShippingQuotes.length === 0 ? (
          <div className="px-6 py-8 text-center text-sm text-gray-600">
            No CJ India shipping quotes saved in Firestore yet. Run a check above and click{' '}
            <strong>Save Quote</strong>.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="border-b border-gray-200 bg-[#F9FAFB] text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-3">Product / Variant / SKU</th>
                  <th className="px-4 py-3">Lane / PIN</th>
                  <th className="px-4 py-3">Method</th>
                  <th className="px-4 py-3 text-right">Cost</th>
                  <th className="px-4 py-3">Est. Delivery</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Checked At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {cjSavedShippingQuotes.map((q) => (
                  <tr key={q.quoteId}>
                    <td className="px-4 py-2.5 font-mono text-[10px] text-gray-700">
                      <div className="font-semibold text-[#111827]">PID: {q.productId}</div>
                      {q.variantId && <div>VID: {q.variantId}</div>}
                      <div>SKU: {q.SKU}</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-gray-700">
                      <div>
                        {q.originCountry} → {q.destinationCountry}
                      </div>
                      {q.pincode && <div className="text-[10px] text-gray-500">PIN: {q.pincode}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-[#111827]">{q.logisticsName || '—'}</td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-[#111827]">
                      {q.shippingCost !== null ? (
                        (() => {
                          const conv = convertAmountToInr(
                            q.shippingCost,
                            q.currency || 'USD',
                            pricingRules.usdToInrRate
                          );
                          return (
                            <div>
                              <span>{`${q.currency || 'USD'} ${q.shippingCost.toFixed(2)}`}</span>
                              <p className="text-[10px] font-medium text-emerald-700">
                                {conv.ok && conv.inrAmount !== null
                                  ? formatInrWithDecimals(conv.inrAmount)
                                  : 'Set USD→INR rate'}
                              </p>
                            </div>
                          );
                        })()
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-gray-600">
                      {q.estimatedDelivery || 'Not provided'}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-bold ${shippingStatusBadgeClass(
                          q.verificationStatus
                        )}`}
                      >
                        {q.verificationStatus}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-[11px] text-gray-500">
                      {formatTs(q.checkedAtIso)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Locked Future Sync Actions */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {[
          { title: 'Import & Publish Catalogue', icon: PackageSearch },
          { title: 'CJ Order Submission & COD', icon: Truck },
        ].map(({ title, icon: Icon }) => (
          <div key={title} className="rounded-2xl border border-gray-200 bg-gray-50 p-4 opacity-80">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Icon className="h-3.5 w-3.5 text-gray-500" aria-hidden="true" />
                <h3 className="font-heading text-xs font-bold text-[#111827]">{title}</h3>
              </div>
              <Lock className="h-3.5 w-3.5 text-gray-500" aria-hidden="true" />
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-gray-600">
              {LOCKED_ACTION_NOTICE}
            </p>
            <button
              type="button"
              disabled
              className="mt-3 w-full cursor-not-allowed rounded-lg border border-gray-300 bg-gray-100 px-3 py-1.5 text-[11px] font-semibold text-gray-500"
            >
              Locked
            </button>
          </div>
        ))}
      </div>

      {/* Saved Firestore Category Mappings */}
      <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-5 py-4">
          <h3 className="font-heading text-base font-bold text-[#111827]">
            Saved CJ → SKART Category Mappings ({cjSavedMappings.length})
          </h3>
          <span className="text-[11px] text-gray-500">Stored in Firestore (`supplierCategories`)</span>
        </div>
        {cjSavedMappings.length === 0 ? (
          <div className="px-6 py-8 text-center text-sm text-gray-600">
            No CJ category mappings saved in Firestore yet. Fetch categories above and click{' '}
            <strong>Save Map</strong> to persist mappings.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead className="border-b border-gray-200 bg-[#F9FAFB] text-xs font-semibold uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-3">CJ Category</th>
                  <th className="px-4 py-3">External ID</th>
                  <th className="px-4 py-3">SKART Category</th>
                  <th className="px-4 py-3">Updated</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {cjSavedMappings.map((cat) => (
                  <tr key={cat.categoryId}>
                    <td className="px-4 py-2.5">
                      <p className="font-medium text-[#111827]">{cat.name}</p>
                      {cat.parentPath && (
                        <p className="text-[11px] text-gray-500">{cat.parentPath}</p>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-gray-500">
                      {cat.externalCategoryId}
                    </td>
                    <td className="px-4 py-2.5 text-xs font-semibold text-[#7C3AED]">
                      {skartNameById.get(cat.mappedSkartCategoryId) ?? cat.mappedSkartCategoryId}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-gray-500">
                      {formatTs(cat.updatedAtIso)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        disabled={deletingMappingId === cat.categoryId}
                        onClick={() => void handleDeleteMapping(cat)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* CJ-Specific API Error Logs */}
      <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
        <div className="border-b border-gray-200 px-5 py-4">
          <h3 className="font-heading text-base font-bold text-[#111827]">
            CJdropshipping API Logs ({cjLogs.length})
          </h3>
        </div>
        {cjLogs.length === 0 ? (
          <div className="px-6 py-8 text-center text-sm text-gray-600">
            No CJ API events logged yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-gray-200 bg-[#F9FAFB] text-xs font-semibold uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Operation</th>
                  <th className="px-4 py-3">Status / Code</th>
                  <th className="px-4 py-3">Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {cjLogs.map((log) => (
                  <tr key={log.logId}>
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-gray-500">
                      {formatTs(log.timestampIso)}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-gray-700">{log.operation}</td>
                    <td
                      className={`px-4 py-2.5 text-xs font-semibold ${
                        log.status === 'ok'
                          ? 'text-emerald-700'
                          : log.status === 'warning' || log.status === 'blocked'
                            ? 'text-amber-700'
                            : 'text-red-700'
                      }`}
                    >
                      {log.errorCode || log.status}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-gray-700">{log.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Phase 5F: CJ Product Import History */}
      <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-5 py-4">
          <h3 className="font-heading text-base font-bold text-[#111827]">
            CJ Import History ({cjImportLogs.length})
          </h3>
          <span className="text-[11px] text-gray-500">Immutable Firestore audit (`apiLogs`)</span>
        </div>
        {cjImportLogs.length === 0 ? (
          <div className="px-6 py-8 text-center text-sm text-gray-600">
            No CJ products have been imported yet. Click <strong>IMPORT TO SKART</strong> on any
            product above to create a draft record.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead className="border-b border-gray-200 bg-[#F9FAFB] text-xs font-semibold uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {cjImportLogs.map((log) => (
                  <tr key={log.logId}>
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-gray-500">
                      {formatTs(log.timestampIso)}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-gray-700">{log.operation}</td>
                    <td className="px-4 py-2.5 text-xs font-semibold text-gray-800">
                      {log.errorCode || log.status}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-gray-700">{log.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Product Preview & Phase 5C Details/Variants Modal (read-only) */}
      {previewProduct && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="CJ Product Details Preview"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4"
        >
          <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white p-4 shadow-xl sm:p-5">
            <div className="flex items-start justify-between gap-3 border-b border-gray-200 pb-3">
              <div className="min-w-0">
                <h3 className="font-heading text-base font-bold text-[#111827]">
                  {detailData?.productNameEn || previewProduct.nameEn}
                </h3>
                <p className="mt-0.5 break-all font-mono text-[11px] text-gray-500">
                  CJ ID: {previewProduct.id}
                  {(detailData?.productSku || previewProduct.sku)
                    ? ` · SKU: ${detailData?.productSku || previewProduct.sku}`
                    : ''}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {!detailLoading && (
                  <button
                    type="button"
                    onClick={() => void handleOpenProductDetails(previewProduct, Boolean(detailData))}
                    className="rounded-lg border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#111827] hover:border-[#7C3AED] hover:text-[#7C3AED]"
                  >
                    {detailData ? 'Refresh Details' : 'Load Details'}
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Close preview"
                  onClick={() => setPreviewProduct(null)}
                  className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Phase 5C Detail Loading State */}
            {detailLoading && (
              <div className="mt-4 flex items-center gap-2 rounded-xl border border-gray-200 bg-[#F9FAFB] p-3.5 text-xs text-gray-700">
                <RefreshCw className="h-4 w-4 animate-spin text-[#7C3AED]" aria-hidden="true" />
                <span>Fetching official CJ product details (`POST /product/productDetail/query`)…</span>
              </div>
            )}

            {/* Phase 5C Detail Error + Retry */}
            {detailError && !detailLoading && (
              <div
                role="alert"
                className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800"
              >
                <span className="flex items-start gap-2">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{detailError}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void handleOpenProductDetails(previewProduct, true)}
                  className="rounded-md border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-800 hover:bg-red-100"
                >
                  Retry
                </button>
              </div>
            )}

            {/* Gallery + Core Product Info */}
            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="space-y-2">
                <div className="overflow-hidden rounded-xl border border-gray-200 bg-[#F9FAFB]">
                  {activeGalleryImage ? (
                    <img
                      src={activeGalleryImage}
                      alt={detailData?.productNameEn || previewProduct.nameEn}
                      className="h-52 w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-52 w-full items-center justify-center text-gray-400">
                      <ImageOff className="h-8 w-8" aria-hidden="true" />
                    </div>
                  )}
                </div>
                {detailData && detailData.imageGallery.length > 1 && (
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    {detailData.imageGallery.map((imgUrl) => (
                      <button
                        key={imgUrl}
                        type="button"
                        onClick={() => setActiveGalleryImage(imgUrl)}
                        className={`h-12 w-12 shrink-0 overflow-hidden rounded-md border-2 ${
                          activeGalleryImage === imgUrl
                            ? 'border-[#7C3AED]'
                            : 'border-gray-200'
                        }`}
                      >
                        <img
                          src={imgUrl}
                          alt="Product gallery thumbnail"
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs md:col-span-2">
                {[
                  ['Product Name', detailData?.productName ?? 'Not provided'],
                  ['English Name', detailData?.productNameEn ?? previewProduct.nameEn],
                  ['Product SKU', detailData?.productSku ?? (previewProduct.sku || 'Not provided')],
                  [
                    'CJ Price (USD)',
                    detailData?.sellPriceUsd !== null && detailData?.sellPriceUsd !== undefined
                      ? formatUsd(detailData.sellPriceUsd)
                      : previewProduct.sellPrice !== null
                        ? `${previewProduct.currency ?? 'USD*'} ${previewProduct.sellPrice}`
                        : 'Not provided',
                  ],
                  [
                    'Converted Cost (INR)',
                    (() => {
                      const usd =
                        detailData?.sellPriceUsd !== null && detailData?.sellPriceUsd !== undefined
                          ? detailData.sellPriceUsd
                          : parseCjUsdPrice(previewProduct.sellPrice);
                      if (usd === null) return 'Not provided';
                      const conv = convertUsdToInr(usd, pricingRules.usdToInrRate);
                      return conv.ok && conv.inrAmount !== null
                        ? `${formatInrWithDecimals(conv.inrAmount)} (@ ₹${pricingRules.usdToInrRate})`
                        : 'FX rate missing/invalid';
                    })(),
                  ],
                  ['Currency', detailData?.currency ?? previewProduct.currency ?? 'Not provided (null)'],
                  ['Category ID', detailData?.categoryId ?? previewProduct.categoryId ?? 'Not provided'],
                  ['Category Name', detailData?.categoryName ?? ([previewProduct.oneCategoryName, previewProduct.twoCategoryName, previewProduct.threeCategoryName].filter(Boolean).join(' > ') || 'Not provided')],
                  [
                    'Mapped SKART Cat',
                    detailData?.skartImportDraft.mappedSkartCategoryId
                      ? skartNameById.get(detailData.skartImportDraft.mappedSkartCategoryId) ??
                        detailData.skartImportDraft.mappedSkartCategoryId
                      : (previewProduct.categoryId && savedMappingByExtId.get(previewProduct.categoryId)?.mappedSkartCategoryId) || 'Unmapped',
                  ],
                  [
                    'Product Weight',
                    detailData?.productWeight !== null && detailData?.productWeight !== undefined
                      ? String(detailData.productWeight)
                      : 'Not provided',
                  ],
                  ['Product Unit', detailData?.productUnit ?? 'Not provided'],
                  [
                    'Warehouse Stock',
                    previewProduct.warehouseInventoryNum !== null
                      ? previewProduct.warehouseInventoryNum.toLocaleString('en-IN')
                      : 'Not provided',
                  ],
                  [
                    'Images Returned',
                    detailData ? String(detailData.imageGallery.length) : (previewProduct.bigImage ? '1' : '0'),
                  ],
                ].map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
                      {label}
                    </dt>
                    <dd className="truncate text-[#111827]" title={value}>
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>

            {(() => {
              const usd =
                detailData?.sellPriceUsd !== null && detailData?.sellPriceUsd !== undefined
                  ? detailData.sellPriceUsd
                  : parseCjUsdPrice(previewProduct.sellPrice);
              if (usd === null) return null;
              const mappedCat =
                detailData?.skartImportDraft.mappedSkartCategoryId ||
                (previewProduct.categoryId
                  ? savedMappingByExtId.get(previewProduct.categoryId)?.mappedSkartCategoryId
                  : undefined);
              const existingProd = importedProductByCjId.get(previewProduct.id);
              const effRule = resolveEffectiveCategoryRule(pricingRules, mappedCat).rule;
              const previewRulePrice = calculateRuleBasedPrice({
                supplierCostUsd: usd,
                categoryId: mappedCat,
                productId: existingProd?.productId,
                existingSellingPrice: existingProd?.sellingPrice,
                existingCompareAtPrice: existingProd?.compareAtPrice,
                rules: pricingRules,
              });
              const effectiveSellInr =
                existingProd && existingProd.sellingPrice > 0
                  ? existingProd.sellingPrice
                  : previewRulePrice.sellingPrice;
              const landed = computeLandedPricingBreakdown({
                supplierCost: usd,
                supplierCurrency: 'USD',
                usdToInrRate: pricingRules.usdToInrRate,
                shippingCostInr: effRule.shippingCostInr,
                otherCostsInr: effRule.otherCostsInr,
                sellingPriceInr: effectiveSellInr,
              });
              return (
                <div className="mt-4 rounded-xl border border-purple-200 bg-[#F5F3FF]/60 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[#111827]">
                      USD → INR Landed Cost &amp; Profit Preview
                    </span>
                    <span className="text-[11px] text-gray-600">
                      {landed.fxRateValid
                        ? `Rate: 1 USD = ₹${pricingRules.usdToInrRate}`
                        : 'Automatic pricing blocked: configure valid USD → INR rate'}
                    </span>
                  </div>
                  {landed.fxRateValid ? (
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                      <div>
                        <p className="text-[10px] uppercase text-gray-500">Orig. Cost (USD)</p>
                        <p className="tabular-nums font-semibold text-[#111827]">{formatUsd(usd)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase text-gray-500">Converted (INR)</p>
                        <p className="tabular-nums font-semibold text-[#111827]">
                          {formatInrWithDecimals(landed.convertedSupplierCostInr)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase text-gray-500">Shipping (INR)</p>
                        <p className="tabular-nums font-medium text-gray-700">
                          {formatInrWithDecimals(landed.shippingCostInr)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase text-gray-500">Other (INR)</p>
                        <p className="tabular-nums font-medium text-gray-700">
                          {formatInrWithDecimals(landed.otherCostsInr)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase text-gray-500">Total Landed</p>
                        <p className="tabular-nums font-bold text-[#111827]">
                          {formatInrWithDecimals(landed.totalLandedCostInr)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase text-gray-500">
                          {existingProd && existingProd.sellingPrice > 0 ? 'Selling (INR)' : 'Rule Selling'}
                        </p>
                        <p className="tabular-nums font-bold text-[#7C3AED]">
                          {effectiveSellInr > 0 ? `₹${effectiveSellInr.toLocaleString('en-IN')}` : 'Unset'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase text-gray-500">Est. Gross Profit</p>
                        <p
                          className={`tabular-nums font-bold ${
                            landed.estimatedGrossProfitInr !== null && landed.estimatedGrossProfitInr > 0
                              ? 'text-emerald-700'
                              : 'text-red-700'
                          }`}
                        >
                          {landed.estimatedGrossProfitInr !== null
                            ? `${formatInrWithDecimals(landed.estimatedGrossProfitInr)}${
                                landed.grossMarginPct !== null ? ` (${landed.grossMarginPct}%)` : ''
                              }`
                            : '—'}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-1.5 text-[11px] font-medium text-red-700">
                      {landed.blockReason || 'Invalid USD → INR exchange rate.'}
                    </p>
                  )}
                </div>
              );
            })()}

            {detailMeta && (
              <p className="mt-3 text-[11px] text-gray-500">
                Details fetched {formatTs(detailMeta.fetchedAtIso)}
                {detailMeta.cached ? ' (cached)' : detailMeta.deduplicated ? ' (deduplicated)' : ''}
              </p>
            )}

            {/* Sizes & Colors extracted strictly from returned variants */}
            {detailData && (detailData.availableSizes.length > 0 || detailData.availableColors.length > 0) && (
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {detailData.availableColors.length > 0 && (
                  <div className="rounded-xl border border-gray-200 bg-[#F9FAFB] p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
                      Available Colours ({detailData.availableColors.length})
                    </p>
                    <p className="mt-1 text-xs font-medium text-[#111827]">
                      {detailData.availableColors.join(', ')}
                    </p>
                  </div>
                )}
                {detailData.availableSizes.length > 0 && (
                  <div className="rounded-xl border border-gray-200 bg-[#F9FAFB] p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
                      Available Sizes ({detailData.availableSizes.length})
                    </p>
                    <p className="mt-1 text-xs font-medium text-[#111827]">
                      {detailData.availableSizes.join(', ')}
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Safe Plain-Text Product Description */}
            {(detailData?.description || previewProduct.description) && (
              <div className="mt-4 rounded-xl border border-gray-200 bg-[#F9FAFB] p-3 text-xs text-gray-700">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-gray-500">
                  Description (Plain Text Preview)
                </p>
                <p className="leading-relaxed">
                  {stripHtmlTags(detailData?.description || previewProduct.description || '')}
                </p>
              </div>
            )}

            {/* Variants Section */}
            <div className="mt-4 rounded-xl border border-gray-200 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-3.5 py-2.5">
                <div>
                  <h4 className="text-xs font-bold text-[#111827]">
                    Variants ({variantsList.length})
                  </h4>
                  {variantsMeta && (
                    <p className="text-[10px] text-gray-500">
                      Via /product/variant/query · {formatTs(variantsMeta.fetchedAtIso)}
                      {variantsMeta.cached ? ' (cached)' : variantsMeta.deduplicated ? ' (deduped)' : ''}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={variantsLoading}
                  onClick={() =>
                    void handleFetchProductVariants(previewProduct.id, {
                      productSku: detailData?.productSku || previewProduct.sku,
                      forceRefresh: true,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#111827] hover:border-[#7C3AED] hover:text-[#7C3AED] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${variantsLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>{variantsLoading ? 'Loading…' : 'Query Variants API'}</span>
                </button>
              </div>

              {variantsLoading && (
                <div className="flex items-center gap-2 p-4 text-xs text-gray-600">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#7C3AED]" aria-hidden="true" />
                  <span>Fetching variants (`GET /product/variant/query`)…</span>
                </div>
              )}

              {variantsError && !variantsLoading && (
                <div
                  role="alert"
                  className="m-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800"
                >
                  <span>{variantsError}</span>
                  <button
                    type="button"
                    onClick={() =>
                      void handleFetchProductVariants(previewProduct.id, {
                        productSku: detailData?.productSku || previewProduct.sku,
                        forceRefresh: true,
                      })
                    }
                    className="rounded border border-red-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-red-800"
                  >
                    Retry
                  </button>
                </div>
              )}

              {!variantsLoading && variantsList.length === 0 && !variantsError && (
                <div className="p-4 text-center text-xs text-gray-500">
                  No variants loaded yet. Click <strong>Load Details</strong> or{' '}
                  <strong>Query Variants API</strong> to inspect individual SKUs, dimensions, and pricing.
                </div>
              )}

              {!variantsLoading && variantsList.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[780px] text-left text-[11px]">
                    <thead className="border-b border-gray-200 bg-[#F9FAFB] font-semibold uppercase tracking-wide text-gray-500">
                      <tr>
                        <th className="px-3 py-2">Variant</th>
                        <th className="px-3 py-2">VID / SKU / Barcode</th>
                        <th className="px-3 py-2">Options</th>
                        <th className="px-3 py-2">Weight</th>
                        <th className="px-3 py-2">L × W × H</th>
                        <th className="px-3 py-2">Cost (USD / INR)</th>
                        <th className="px-3 py-2">Landed / Rule (INR)</th>
                        <th className="px-3 py-2">CJ Sug. (USD / INR)</th>
                        <th className="px-3 py-2 text-right">Stock</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {variantsList.map((v) => {
                        const mappedCat =
                          detailData?.skartImportDraft.mappedSkartCategoryId ||
                          (previewProduct?.categoryId
                            ? savedMappingByExtId.get(previewProduct.categoryId)?.mappedSkartCategoryId
                            : undefined);
                        const vBreak = calculateVariantPricingBreakdown({
                          supplierCost: v.variantSellPriceUsd ?? 0,
                          currency: 'USD',
                          categoryId: mappedCat,
                          rules: pricingRules,
                        });
                        const sugConv =
                          v.variantSugSellPriceUsd !== null
                            ? convertUsdToInr(v.variantSugSellPriceUsd, pricingRules.usdToInrRate)
                            : null;
                        return (
                          <tr key={v.vid}>
                            <td className="px-3 py-2">
                              <div className="flex items-center gap-2">
                                <div className="h-9 w-9 shrink-0 overflow-hidden rounded border border-gray-200 bg-gray-50">
                                  {v.variantImage ? (
                                    <img
                                      src={v.variantImage}
                                      alt={v.variantNameEn || v.variantSku || v.vid}
                                      loading="lazy"
                                      className="h-full w-full object-cover"
                                    />
                                  ) : (
                                    <div className="flex h-full w-full items-center justify-center text-gray-400">
                                      <ImageOff className="h-3.5 w-3.5" aria-hidden="true" />
                                    </div>
                                  )}
                                </div>
                                <span className="max-w-[150px] truncate font-medium text-[#111827]" title={v.variantNameEn || v.variantName || '—'}>
                                  {v.variantNameEn || v.variantName || '—'}
                                </span>
                              </div>
                            </td>
                            <td className="px-3 py-2 font-mono text-[10px] text-gray-600">
                              <div>VID: {v.vid}</div>
                              <div>SKU: {v.variantSku ?? '—'}</div>
                              <div>Bar: {v.barcode ?? '—'}</div>
                            </td>
                            <td className="px-3 py-2 text-gray-700">
                              {v.options.length > 0 ? v.options.join(' / ') : (v.variantKey ?? '—')}
                            </td>
                            <td className="px-3 py-2 tabular-nums text-gray-700">
                              {v.variantWeight !== null ? `${v.variantWeight}` : '—'}
                            </td>
                            <td className="px-3 py-2 tabular-nums text-gray-700">{formatDims(v)}</td>
                            <td className="px-3 py-2 font-semibold tabular-nums text-[#111827]">
                              {v.variantSellPriceUsd !== null ? (
                                <div>
                                  <span>{formatUsd(v.variantSellPriceUsd)}</span>
                                  <p className="text-[10px] font-medium text-emerald-700">
                                    {vBreak.fxRateValid && vBreak.convertedSupplierCostInr !== null
                                      ? formatInrWithDecimals(vBreak.convertedSupplierCostInr)
                                      : 'Set FX rate'}
                                  </p>
                                </div>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="px-3 py-2 tabular-nums text-gray-700">
                              {vBreak.fxRateValid && vBreak.totalLandedCostInr !== null ? (
                                <div>
                                  <span className="font-semibold text-[#111827]">
                                    Landed {formatInrWithDecimals(vBreak.totalLandedCostInr)}
                                  </span>
                                  <p className="text-[10px] text-[#7C3AED]">
                                    {vBreak.suggestedSellingPriceInr > 0
                                      ? `Sug. ${formatInrWithDecimals(vBreak.suggestedSellingPriceInr)}`
                                      : 'Sug. —'}
                                    {vBreak.estimatedGrossProfitInr !== null
                                      ? ` · Profit ${formatInrWithDecimals(vBreak.estimatedGrossProfitInr)}`
                                      : ''}
                                  </p>
                                </div>
                              ) : (
                                <span className="text-[10px] text-red-700">FX rate req.</span>
                              )}
                            </td>
                            <td className="px-3 py-2 tabular-nums text-gray-600">
                              {v.variantSugSellPriceUsd !== null ? (
                                <div>
                                  <span>{formatUsd(v.variantSugSellPriceUsd)}</span>
                                  <p className="text-[10px] text-gray-500">
                                    {sugConv?.ok && sugConv.inrAmount !== null
                                      ? formatInrWithDecimals(sugConv.inrAmount)
                                      : 'FX req.'}
                                  </p>
                                </div>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <div className="flex flex-wrap justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const pid = previewProduct?.id ?? v.pid ?? null;
                                    setPreviewProduct(null);
                                    void handleCheckInventory('by_vid', v.vid, {
                                      productId: pid,
                                      sku: v.variantSku,
                                      scrollToPanel: true,
                                    });
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100"
                                >
                                  <Boxes className="h-3 w-3" aria-hidden="true" />
                                  <span>Check Stock</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const pid = previewProduct?.id ?? v.pid ?? '';
                                    setShipProductId(pid);
                                    setShipVariantId(v.vid);
                                    setShipSku(v.variantSku || '');
                                    setShipWeightG(v.variantWeight !== null ? String(v.variantWeight) : '');
                                    setPreviewProduct(null);
                                    setTimeout(() => {
                                      document.getElementById('cj-india-shipping-panel')?.scrollIntoView({
                                        behavior: 'smooth',
                                        block: 'start',
                                      });
                                    }, 80);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border border-violet-300 bg-violet-50 px-2 py-1 text-[10px] font-semibold text-violet-800 hover:bg-violet-100"
                                >
                                  <Globe className="h-3 w-3" aria-hidden="true" />
                                  <span>Test IN Ship</span>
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
            </div>

            {/* Future Import Mapping Draft (read-only memory preview) */}
            {detailData && (
              <div className="mt-4 rounded-xl border border-gray-200 bg-[#F9FAFB] p-3 text-[11px] text-gray-700">
                <p className="font-semibold text-[#111827]">
                  Normalized Future Import Draft (Not Saved to Firestore)
                </p>
                <p className="mt-1 font-mono text-[10px] text-gray-600">
                  supplierId: {detailData.skartImportDraft.supplierId} · cjProductId:{' '}
                  {detailData.skartImportDraft.cjProductId} · cjProductSku:{' '}
                  {detailData.skartImportDraft.cjProductSku ?? 'null'} · sellingPricePreserved:{' '}
                  {String(detailData.skartImportDraft.sellingPricePreserved)} · mappedSkartCategory:{' '}
                  {detailData.skartImportDraft.mappedSkartCategoryId ?? 'null'}
                </p>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 pt-3">
              <span className="text-[11px] text-amber-800">
                Imports create DRAFT products only (`isActive = false`) — publish after review in Products.
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={Boolean(importingById[previewProduct.id])}
                  onClick={() => {
                    const target = previewProduct;
                    setPreviewProduct(null);
                    void handleImportProductToSkart(target, {
                      updateExisting: importedProductByCjId.has(target.id),
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#7C3AED] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {importedProductByCjId.has(previewProduct.id)
                      ? 'Refresh Supplier Data'
                      : 'IMPORT TO SKART'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewProduct(null)}
                  className="rounded-lg bg-[#111827] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#7C3AED]"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Phase 5F: Category Mapping Required Modal */}
      {categoryPrompt && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Map CJ category before import"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-heading text-base font-bold text-[#111827]">
                Category Mapping Required
              </h3>
              <button
                type="button"
                aria-label="Close category prompt"
                onClick={() => setCategoryPrompt(null)}
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-gray-600">
              CJ category{' '}
              <strong className="text-[#111827]">
                {categoryPrompt.cjCategoryName || categoryPrompt.cjCategoryId || 'Unknown'}
              </strong>{' '}
              is not mapped yet. SKART never assigns a random category — choose the matching SKART
              category to import <strong>{categoryPrompt.item.nameEn}</strong> as a{' '}
              <strong>DRAFT</strong>.
            </p>
            <label htmlFor="cj-import-cat-select" className="mt-4 block text-xs font-semibold text-[#111827]">
              Target SKART Category
            </label>
            <select
              id="cj-import-cat-select"
              value={categoryPrompt.selectedSkartCategoryId}
              onChange={(e) =>
                setCategoryPrompt((prev) =>
                  prev ? { ...prev, selectedSkartCategoryId: e.target.value } : null
                )
              }
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-[#111827]"
            >
              {skartOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
            {categoryPrompt.cjCategoryId && (
              <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-gray-700">
                <input
                  type="checkbox"
                  checked={categoryPrompt.saveMapping}
                  onChange={(e) =>
                    setCategoryPrompt((prev) =>
                      prev ? { ...prev, saveMapping: e.target.checked } : null
                    )
                  }
                  className="h-4 w-4 accent-[#7C3AED]"
                />
                <span>Save this Phase 5A category mapping in Firestore for future imports</span>
              </label>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCategoryPrompt(null)}
                className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-xs font-semibold text-[#111827] hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmCategoryPrompt()}
                className="rounded-lg bg-[#7C3AED] px-4 py-2 text-xs font-semibold text-white hover:bg-[#6D28D9]"
              >
                Map &amp; Import Draft
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
