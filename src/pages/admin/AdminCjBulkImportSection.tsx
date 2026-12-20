import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Download,
  EyeOff,
  Layers,
  Lock,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Upload,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import {
  bulkPublishAdminProducts,
  importCjProductBundleToFirestore,
  logCjCategorySyncEvent,
  savePricingRulesToFirestore,
  tryUploadCjImagesToStorage,
  updateProductPublicationStatus,
  updateProductSellingPrice,
} from '../../services/adminService';
import { invokeCjBackend } from '../../services/cjApiTransport';
import {
  BULK_MAX_AUTO_ITEMS,
  SKART_BULK_CATEGORIES,
  clearBulkCheckpoint,
  computeBulkPaginationPlan,
  evaluateBulkPublishEligibility,
  loadBulkCheckpoint,
  retryWithBackoff,
  runControlledBatch,
  saveBulkCheckpoint,
  selectBulkImportQueueTargets,
  summarizeBulkProgress,
  type BulkImportActionMode,
  type BulkJobCheckpoint,
  type BulkJobLifecycleStatus,
  type BulkPricingConfig,
  type SkartBulkCategoryId,
} from '../../services/suppliers/cjBulkImport';
import {
  buildImportedProductId,
  planCjProductImport,
  type CjImportStatus,
  type ProductPublicationStatus,
} from '../../services/suppliers/cjProductImport';
import type {
  CjNormalizedVariant,
  CjProductDetailNormalized,
  CjProductListItem,
  CjShippingVerificationStatus,
  InventoryAvailabilityStatus,
} from '../../services/suppliers/cjDropshippingClient';
import type {
  AdminCategoryRecord,
  AdminInventoryRecord,
  AdminProductRecord,
  AdminProductSupplierMapping,
  AdminProductVariantRecord,
  AdminSupplierCategoryRecord,
  AdminSupplierProductRecord,
  AdminSupplierShippingQuoteRecord,
} from '../../types/admin';
import {
  formatExchangeRateTimestamp,
  formatInrWithDecimals,
  formatUsd,
  isValidExchangeRate,
  parseExchangeRateInput,
} from '../../services/currencyConversionService';
import { formatInr } from '../../utils/commerce';
import {
  calculateRuleBasedPrice,
  isProductManualPriceLocked,
  loadAdminPricingRules,
  lockProductManualPrice,
  saveAdminPricingRules,
  subscribeAdminPricingRules,
  type AdminPricingRulesState,
  type PricingRuleMode,
} from '../../utils/pricingRules';

interface AdminCjBulkImportSectionProps {
  supplierCategories: AdminSupplierCategoryRecord[];
  skartCategories: AdminCategoryRecord[];
  products: AdminProductRecord[];
  productVariants: AdminProductVariantRecord[];
  productSupplierMappings: AdminProductSupplierMapping[];
  supplierProducts: AdminSupplierProductRecord[];
  inventory: AdminInventoryRecord[];
  supplierShippingQuotes: AdminSupplierShippingQuoteRecord[];
  onChanged: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

interface BulkPriceOverride {
  sellingPrice: string;
  compareAtPrice: string;
}

interface BulkItemResultState {
  status: CjImportStatus;
  message: string;
  productId?: string;
}

interface BulkProductsPageResponse {
  pageNumber: number;
  pageSize: number;
  totalRecords: number;
  totalPages: number;
  apiPointsUsedThisRequest?: number;
  sessionApiPointsConsumed?: number;
  items: CjProductListItem[];
}

interface PendingBulkPublishModalState {
  mode: 'publish_selected' | 'publish_eligible' | 'publish_category';
  eligibleRows: Array<{ productId: string; name: string }>;
  blockedRows: Array<{ productId: string; name: string; reasons: string[] }>;
}

function parseFirstPriceUsd(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const first = raw.split(/[-–—]/)[0]?.replace(/[^0-9.]/g, '') ?? '';
  const num = Number(first);
  return first && Number.isFinite(num) && num > 0 ? num : null;
}

function formatJobStatusLabel(status: BulkJobLifecycleStatus): string {
  switch (status) {
    case 'running':
      return 'Running';
    case 'paused':
      return 'Paused';
    case 'stopped':
      return 'Stopped (Resumable)';
    case 'completed':
      return 'Completed';
    case 'error':
      return 'Needs Attention (Resumable)';
    default:
      return 'Idle';
  }
}

export function AdminCjBulkImportSection({
  supplierCategories,
  skartCategories,
  products,
  productVariants,
  productSupplierMappings,
  supplierProducts,
  inventory,
  supplierShippingQuotes,
  onChanged,
  onNotify,
}: AdminCjBulkImportSectionProps) {
  // Phase 6 Discovery Scope: category or entire CJ catalogue + search/price/page filters
  const [browseScope, setBrowseScope] = useState<'category' | 'all_categories'>('category');
  const [selectedSkartCat, setSelectedSkartCat] = useState<SkartBulkCategoryId>('electronics');
  const [selectedCjCatId, setSelectedCjCatId] = useState('');
  const [searchKeyWord, setSearchKeyWord] = useState('');
  const [minPriceUsd, setMinPriceUsd] = useState('');
  const [maxPriceUsd, setMaxPriceUsd] = useState('');
  const [startPageInput, setStartPageInput] = useState('1');
  const [customQty, setCustomQty] = useState('100');

  const [discoveredItems, setDiscoveredItems] = useState<CjProductListItem[]>([]);
  const [discoveredMeta, setDiscoveredMeta] = useState<{
    totalRecords: number;
    totalPages: number;
    pagesFetched: number;
    lastCompletedPage: number;
    apiPointsEstimated: number;
    truncated: boolean;
    fetchedAtIso: string;
  } | null>(null);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [itemResults, setItemResults] = useState<Record<string, BulkItemResultState>>({});
  const [priceOverrides, setPriceOverrides] = useState<Record<string, BulkPriceOverride>>({});
  const [savedCheckpoint, setSavedCheckpoint] = useState<BulkJobCheckpoint | null>(null);

  // Synced with shared Admin Pricing Rules engine (localStorage persisted, manual locks preserved)
  const [pricingRules, setPricingRules] = useState<AdminPricingRulesState>(() =>
    loadAdminPricingRules()
  );
  const [fxInput, setFxInput] = useState<string>(() =>
    isValidExchangeRate(pricingRules.usdToInrRate) ? String(pricingRules.usdToInrRate) : ''
  );

  // Job control & telemetry counters
  const [activeJob, setActiveJob] = useState<'' | 'fetching' | 'importing' | 'pricing' | 'publishing'>('');
  const [jobStatus, setJobStatus] = useState<BulkJobLifecycleStatus>('idle');
  const [jobMessage, setJobMessage] = useState('');
  const [jobError, setJobError] = useState('');
  const [jobProgress, setJobProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [isPaused, setIsPaused] = useState(false);
  const [sessionTelemetry, setSessionTelemetry] = useState({
    variantsImported: 0,
    imagesSaved: 0,
    apiPointsConsumed: 0,
  });
  const [publishConfirmModal, setPublishConfirmModal] =
    useState<PendingBulkPublishModalState | null>(null);

  const jobLockRef = useRef(false);
  const stopFlagRef = useRef(false);
  const pauseFlagRef = useRef(false);

  useEffect(() => {
    return subscribeAdminPricingRules((next) => {
      setPricingRules(next);
      setFxInput((prev) => {
        const parsedPrev = parseExchangeRateInput(prev);
        if (!isValidExchangeRate(next.usdToInrRate)) {
          return parsedPrev !== null ? '' : prev;
        }
        return parsedPrev === next.usdToInrRate ? prev : String(next.usdToInrRate);
      });
    });
  }, []);

  const [savingRules, setSavingRules] = useState(false);

  const updatePricingRules = (next: AdminPricingRulesState) => {
    setPricingRules(next);
    saveAdminPricingRules(next);
  };

  const persistPricingRulesToCloud = async (next: AdminPricingRulesState, notice?: string) => {
    setSavingRules(true);
    try {
      const saved = await savePricingRulesToFirestore(next);
      setPricingRules(saved);
      if (notice) onNotify(notice, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Failed to save centralized pricing rules to Firestore.',
        'error'
      );
    } finally {
      setSavingRules(false);
    }
  };

  const checkpointScopeKey = browseScope === 'all_categories' ? 'all' : selectedSkartCat;

  const validSkartCategoryIds = useMemo(() => {
    const s = new Set<string>(SKART_BULK_CATEGORIES.map((c) => c.id));
    for (const c of skartCategories) s.add(c.categoryId);
    return s;
  }, [skartCategories]);

  // Mapped CJ categories belonging to the selected SKART category (Phase 5A reuse)
  const mappedCjForSelected = useMemo(
    () =>
      supplierCategories.filter(
        (c) =>
          c.supplierId === 'cjdropshipping' &&
          c.mappedSkartCategoryId === selectedSkartCat
      ),
    [supplierCategories, selectedSkartCat]
  );

  useEffect(() => {
    setSelectedCjCatId(mappedCjForSelected[0]?.externalCategoryId ?? '');
    setSavedCheckpoint(loadBulkCheckpoint(checkpointScopeKey));
  }, [selectedSkartCat, mappedCjForSelected, checkpointScopeKey]);

  // Fast lookups for existing Firestore records
  const productById = useMemo(() => new Map(products.map((p) => [p.productId, p])), [products]);
  const productByCjId = useMemo(() => {
    const map = new Map<string, AdminProductRecord>();
    for (const p of products) {
      if (p.supplierId === 'cjdropshipping' && p.supplierProductId) {
        map.set(p.supplierProductId, p);
      }
    }
    return map;
  }, [products]);
  const spByCjId = useMemo(() => {
    const map = new Map<string, AdminSupplierProductRecord>();
    for (const sp of supplierProducts) {
      if (sp.supplierId === 'cjdropshipping' && sp.externalProductId) {
        map.set(sp.externalProductId, sp);
      }
    }
    return map;
  }, [supplierProducts]);
  const variantsByProductId = useMemo(() => {
    const map = new Map<string, AdminProductVariantRecord[]>();
    for (const v of productVariants) {
      const arr = map.get(v.productId) ?? [];
      arr.push(v);
      map.set(v.productId, arr);
    }
    return map;
  }, [productVariants]);
  const inventoryByPidOrSku = useMemo(() => {
    const map = new Map<string, { status: InventoryAvailabilityStatus; verifiedStock: number | null }>();
    for (const inv of inventory) {
      if (inv.supplierId !== 'cjdropshipping') continue;
      const status: InventoryAvailabilityStatus =
        inv.inventoryStatus ??
        (inv.availableQuantity > 10 ? 'IN_STOCK' : inv.availableQuantity > 0 ? 'LOW_STOCK' : 'OUT_OF_STOCK');
      const qty = typeof inv.verifiedStock === 'number' ? inv.verifiedStock : inv.availableQuantity;
      if (inv.supplierProductId) map.set(inv.supplierProductId, { status, verifiedStock: qty });
      if (inv.productId) map.set(inv.productId, { status, verifiedStock: qty });
      if (inv.SKU) map.set(inv.SKU, { status, verifiedStock: qty });
    }
    return map;
  }, [inventory]);
  const shippingByPidOrSku = useMemo(() => {
    const map = new Map<string, { status: CjShippingVerificationStatus; dest: string }>();
    for (const q of supplierShippingQuotes) {
      if (q.supplierId !== 'cjdropshipping') continue;
      const entry = { status: q.verificationStatus, dest: q.destinationCountry };
      if (q.productId) map.set(q.productId, entry);
      if (q.SKU) map.set(q.SKU, entry);
    }
    return map;
  }, [supplierShippingQuotes]);
  const mappedExtCatIds = useMemo(() => {
    const map = new Map<string, string>();
    for (const sc of supplierCategories) {
      if (sc.supplierId === 'cjdropshipping' && sc.mappedSkartCategoryId) {
        map.set(sc.externalCategoryId, sc.mappedSkartCategoryId);
      }
    }
    return map;
  }, [supplierCategories]);

  // Evaluate each discovered item using saved Phase 5A mappings, pricing rules, and 7-gate checks
  const evaluatedRows = useMemo(() => {
    return discoveredItems.map((item) => {
      const expectedId = buildImportedProductId('cjdropshipping', item.id);
      const existingProd = productByCjId.get(item.id) ?? productById.get(expectedId);
      const sp = spByCjId.get(item.id);
      const linkedVars = existingProd ? variantsByProductId.get(existingProd.productId) ?? [] : [];

      const mappedFromItemCat = item.categoryId ? mappedExtCatIds.get(item.categoryId) ?? '' : '';
      const mappedCat =
        existingProd?.categoryId ||
        mappedFromItemCat ||
        (browseScope === 'category' && selectedCjCatId ? selectedSkartCat : '');
      const hasCategoryMapping = Boolean(mappedCat && validSkartCategoryIds.has(mappedCat));

      const invHit =
        inventoryByPidOrSku.get(item.id) ??
        (existingProd ? inventoryByPidOrSku.get(existingProd.productId) : undefined) ??
        (item.sku ? inventoryByPidOrSku.get(item.sku) : undefined);

      const shipHit =
        shippingByPidOrSku.get(item.id) ??
        (existingProd ? shippingByPidOrSku.get(existingProd.productId) : undefined) ??
        (item.sku ? shippingByPidOrSku.get(item.sku) : undefined);

      const supplierCostUsd =
        (sp && sp.wholesaleCurrency === 'USD' && sp.supplierCost > 0 ? sp.supplierCost : null) ??
        parseFirstPriceUsd(item.sellPrice) ??
        parseFirstPriceUsd(item.nowPrice);

      const override = priceOverrides[item.id];
      const computedBreakdown = calculateRuleBasedPrice({
        supplierCostUsd,
        categoryId: mappedCat || undefined,
        productId: existingProd?.productId ?? expectedId,
        existingSellingPrice: existingProd?.sellingPrice,
        existingCompareAtPrice: existingProd?.compareAtPrice,
        rules: pricingRules,
        transientManualSellingPrice: override?.sellingPrice ? Number(override.sellingPrice) : null,
        transientManualCompareAtPrice: override?.compareAtPrice
          ? Number(override.compareAtPrice)
          : null,
      });

      const manualLocked = isProductManualPriceLocked(
        existingProd?.productId ?? expectedId,
        pricingRules
      );

      const effectiveSell =
        override?.sellingPrice && Number(override.sellingPrice) > 0
          ? Number(override.sellingPrice)
          : manualLocked && existingProd && existingProd.sellingPrice > 0
            ? existingProd.sellingPrice
            : existingProd && existingProd.sellingPrice > 0
              ? existingProd.sellingPrice
              : computedBreakdown.sellingPrice;
      const effectiveCompare =
        override?.compareAtPrice && Number(override.compareAtPrice) >= effectiveSell
          ? Number(override.compareAtPrice)
          : existingProd && existingProd.compareAtPrice >= effectiveSell
            ? existingProd.compareAtPrice
            : Math.max(effectiveSell, computedBreakdown.compareAtPrice);

      const imageUrls = existingProd
        ? existingProd.images.map((i) => i.src || '').filter(Boolean)
        : item.bigImage
          ? [item.bigImage]
          : [];
      const hasValidImage = imageUrls.some((u) => /^https:\/\//i.test(u.trim()));

      const validation = evaluateBulkPublishEligibility({
        name: existingProd?.name ?? item.nameEn,
        description: existingProd?.description,
        imageUrls,
        mappedSkartCategoryId: mappedCat,
        validSkartCategoryIds,
        variantCount: linkedVars.length,
        activeVariantCount: linkedVars.filter((v) => v.isActive).length,
        supplierLinked: true,
        inventoryStatus: invHit?.status ?? 'UNKNOWN',
        verifiedStock: invHit?.verifiedStock ?? null,
        shippingStatus: shipHit?.status ?? 'SHIPPING_UNKNOWN',
        shippingDestinationCountry: shipHit?.dest ?? null,
        sellingPrice: effectiveSell,
        compareAtPrice: effectiveCompare,
        supplierCostUsd,
        usdToInrRate: pricingRules.usdToInrRate,
        requirePositiveMargin: true,
      });

      const resState = itemResults[item.id];
      const importStatus: CjImportStatus | 'NOT_IMPORTED' | 'IMPORTED' =
        resState?.status ?? (existingProd ? 'IMPORTED' : 'NOT_IMPORTED');
      const publicationStatus: ProductPublicationStatus | null = existingProd
        ? existingProd.publicationStatus ?? (existingProd.isActive ? 'PUBLISHED' : 'DRAFT')
        : null;

      return {
        cjProductId: item.id,
        item,
        existingProd,
        alreadyExists: Boolean(existingProd),
        sp,
        linkedVars,
        mappedCat,
        hasCategoryMapping,
        supplierCostUsd,
        invStatus: invHit?.status ?? 'UNKNOWN',
        verifiedStock: invHit?.verifiedStock ?? null,
        shipStatus: shipHit?.status ?? 'SHIPPING_UNKNOWN',
        hasValidImage,
        manualLocked,
        computedBreakdown,
        effectiveSell,
        effectiveCompare,
        validation,
        importStatus,
        publicationStatus,
        resultMessage: resState?.message ?? '',
      };
    });
  }, [
    discoveredItems,
    productByCjId,
    productById,
    spByCjId,
    variantsByProductId,
    mappedExtCatIds,
    browseScope,
    selectedCjCatId,
    selectedSkartCat,
    validSkartCategoryIds,
    inventoryByPidOrSku,
    shippingByPidOrSku,
    priceOverrides,
    pricingRules,
    itemResults,
  ]);

  const progressSummary = useMemo(
    () =>
      summarizeBulkProgress(
        evaluatedRows.map((r) => ({
          cjProductId: r.item.id,
          importStatus: r.importStatus,
          publicationStatus: r.publicationStatus,
          validation: r.validation,
          missingCategoryMapping: !r.hasCategoryMapping && !r.existingProd,
          missingImages: !r.hasValidImage,
          unknownInventory: r.invStatus === 'UNKNOWN',
        }))
      ),
    [evaluatedRows]
  );

  const waitIfPaused = async (): Promise<boolean> => {
    while (pauseFlagRef.current) {
      if (stopFlagRef.current) return false;
      await new Promise((r) => setTimeout(r, 250));
    }
    return !stopFlagRef.current;
  };

  const handleTogglePause = () => {
    const next = !pauseFlagRef.current;
    pauseFlagRef.current = next;
    setIsPaused(next);
    setJobStatus(next ? 'paused' : 'running');
    setJobMessage(next ? 'Job paused — click Resume to continue safely.' : 'Resuming queued batch…');
  };

  const handleCancelJob = () => {
    stopFlagRef.current = true;
    pauseFlagRef.current = false;
    setIsPaused(false);
    setJobStatus('stopped');
    setJobMessage('Stopping batch gracefully after current item (progress saved for resume)…');
  };

  const buildCompatPricingSnapshot = (): BulkPricingConfig => ({
    mode:
      pricingRules.defaultRule.mode === 'fixed'
        ? 'fixed'
        : pricingRules.defaultRule.mode === 'percentage'
          ? 'percentage'
          : 'manual',
    usdToInrRate: pricingRules.usdToInrRate,
    percentageMarkup: pricingRules.defaultRule.percentageMarkup,
    fixedMarkupInr: pricingRules.defaultRule.fixedMarkupInr,
    compareAtBufferPct: pricingRules.defaultRule.compareAtBufferPct,
    roundToNine: pricingRules.defaultRule.roundingRule === 'nearest_9',
  });

  const handleBulkFetch = async (
    targetQty: number | 'all',
    options?: { appendNextBatch?: boolean }
  ) => {
    if (jobLockRef.current) {
      onNotify('Another bulk job is already running.', 'info');
      return;
    }
    if (browseScope === 'category' && !selectedCjCatId) {
      setJobError(
        `No CJ category is mapped to "${selectedSkartCat}" yet. Map a CJ category in Phase 5A above or switch Browse Scope to "All Categories (Global Catalogue)".`
      );
      return;
    }

    const startPage = options?.appendNextBatch && discoveredMeta
      ? discoveredMeta.lastCompletedPage + 1
      : Math.max(1, Math.min(1000, Math.floor(Number(startPageInput) || 1)));

    const minUsdNum = minPriceUsd.trim() ? Number(minPriceUsd) : undefined;
    const maxUsdNum = maxPriceUsd.trim() ? Number(maxPriceUsd) : undefined;
    if (minUsdNum !== undefined && (!Number.isFinite(minUsdNum) || minUsdNum < 0)) {
      setJobError('Min price USD must be a valid non-negative number.');
      return;
    }
    if (maxUsdNum !== undefined && (!Number.isFinite(maxUsdNum) || maxUsdNum < 0)) {
      setJobError('Max price USD must be a valid non-negative number.');
      return;
    }
    if (minUsdNum !== undefined && maxUsdNum !== undefined && minUsdNum > maxUsdNum) {
      setJobError('Min price cannot exceed Max price.');
      return;
    }

    const numericQty =
      targetQty === 'all' ? 'all' : Math.max(1, Math.min(BULK_MAX_AUTO_ITEMS, Math.floor(targetQty)));
    const initialPlan = computeBulkPaginationPlan({
      targetQty: numericQty,
      startPage,
      pageSize: 50,
    });

    jobLockRef.current = true;
    stopFlagRef.current = false;
    pauseFlagRef.current = false;
    setIsPaused(false);
    setActiveJob('fetching');
    setJobStatus('running');
    setJobError('');
    setJobMessage(
      `Discovering CJ products starting at page ${startPage} (up to ${initialPlan.effectiveCap} items in controlled batch)…`
    );
    setJobProgress({ done: 0, total: initialPlan.pagesToFetch.length });

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Verified admin sign-in required.');

      const collected: CjProductListItem[] = options?.appendNextBatch ? [...discoveredItems] : [];
      const seen = new Set<string>(collected.map((i) => i.id));
      let newlyAddedCount = 0;
      let totalRecords = discoveredMeta?.totalRecords ?? 0;
      let totalPages = discoveredMeta?.totalPages ?? 1;
      let pagesFetchedThisRun = 0;
      let lastCompletedPage = startPage - 1;
      let batchPointsUsed = 0;
      let page = startPage;
      const maxNewCap = numericQty === 'all' ? BULK_MAX_AUTO_ITEMS : numericQty;

      while (
        page < startPage + initialPlan.pagesToFetch.length &&
        newlyAddedCount < maxNewCap
      ) {
        if (stopFlagRef.current) break;
        const okToContinue = await waitIfPaused();
        if (!okToContinue) break;

        setJobMessage(
          `Discovering CJ catalogue page ${page}${totalPages > 1 ? ` of ${totalPages}` : ''}…`
        );

        const qs = new URLSearchParams({
          page: String(page),
          size: '50',
        });
        const fnData: Record<string, unknown> = { page, size: 50 };
        if (browseScope === 'category' && selectedCjCatId) {
          qs.set('categoryId', selectedCjCatId);
          fnData.categoryId = selectedCjCatId;
        }
        if (searchKeyWord.trim()) {
          qs.set('keyWord', searchKeyWord.trim());
          fnData.keyWord = searchKeyWord.trim();
        }
        if (minUsdNum !== undefined) {
          qs.set('startSellPrice', String(minUsdNum));
          fnData.startSellPrice = minUsdNum;
        }
        if (maxUsdNum !== undefined) {
          qs.set('endSellPrice', String(maxUsdNum));
          fnData.endSellPrice = maxUsdNum;
        }

        const pageRes = await retryWithBackoff(() =>
          invokeCjBackend<BulkProductsPageResponse>({
            functionName: 'cjListProductsAdmin',
            functionData: fnData,
            expressPath: `/api/cj/products?${qs.toString()}`,
            expressMethod: 'GET',
            idToken,
          })
        );

        pagesFetchedThisRun += 1;
        lastCompletedPage = page;
        const ptsThisCall =
          typeof pageRes.apiPointsUsedThisRequest === 'number'
            ? pageRes.apiPointsUsedThisRequest
            : 50;
        batchPointsUsed += ptsThisCall;

        totalRecords = Number.isFinite(pageRes.totalRecords) ? pageRes.totalRecords : collected.length;
        totalPages = Number.isFinite(pageRes.totalPages) ? Math.max(1, pageRes.totalPages) : 1;

        for (const item of pageRes.items ?? []) {
          if (!item?.id || seen.has(item.id)) continue;
          seen.add(item.id);
          collected.push(item);
          newlyAddedCount += 1;
          if (newlyAddedCount >= maxNewCap) break;
        }

        setJobProgress({
          done: pagesFetchedThisRun,
          total: Math.min(Math.max(1, totalPages - startPage + 1), initialPlan.pagesToFetch.length),
        });
        if (!pageRes.items || pageRes.items.length === 0 || page >= totalPages) {
          break;
        }
        page += 1;
        await new Promise((r) => setTimeout(r, 1150)); // Respect CJ QPS=1
      }

      setDiscoveredItems(collected);
      const totalPagesFetched = (options?.appendNextBatch && discoveredMeta ? discoveredMeta.pagesFetched : 0) + pagesFetchedThisRun;
      const cumulativePts = (options?.appendNextBatch && discoveredMeta ? discoveredMeta.apiPointsEstimated : 0) + batchPointsUsed;
      setDiscoveredMeta({
        totalRecords,
        totalPages,
        pagesFetched: totalPagesFetched,
        lastCompletedPage,
        apiPointsEstimated: cumulativePts,
        truncated: collected.length < totalRecords,
        fetchedAtIso: new Date().toISOString(),
      });
      if (!options?.appendNextBatch) {
        setItemResults({});
        setSelectedIds({});
      }
      setSessionTelemetry((prev) => ({
        ...prev,
        apiPointsConsumed: prev.apiPointsConsumed + batchPointsUsed,
      }));

      const checkpoint: BulkJobCheckpoint = {
        version: 1,
        skartCategoryId: checkpointScopeKey,
        savedAtIso: new Date().toISOString(),
        targetQty: numericQty,
        totalPagesDiscovered: totalPages,
        lastCompletedPage,
        discoveredProductIds: collected.map((c) => c.id),
        importedProductIds: [],
        skippedProductIds: [],
        failedProductIds: [],
        pricingConfig: buildCompatPricingSnapshot(),
        jobStatus: stopFlagRef.current ? 'stopped' : 'completed',
        browseScope,
        cjCategoryId: browseScope === 'category' ? selectedCjCatId : '',
        searchKeyWord: searchKeyWord.trim(),
        startSellPrice: minUsdNum ?? null,
        endSellPrice: maxUsdNum ?? null,
        totalRecordsReported: totalRecords,
        apiPointsConsumed: cumulativePts,
      };
      saveBulkCheckpoint(checkpoint);
      setSavedCheckpoint(checkpoint);

      await logCjCategorySyncEvent({
        operation: 'automatedCatalogueDiscover',
        status: 'ok',
        message: `Discovered ${collected.length} unique CJ product(s) across ${totalPagesFetched} page(s) (${totalRecords} reported total by CJ, ~${batchPointsUsed} API pts used).`,
      }).catch(() => undefined);

      setJobStatus(stopFlagRef.current ? 'stopped' : 'completed');
      setJobMessage(
        collected.length === 0
          ? 'CJ returned 0 products matching the active category/search/price filters.'
          : `Discovered ${collected.length} unique CJ product(s) (${totalRecords.toLocaleString()} reported total by CJ across ${totalPages.toLocaleString()} page(s)).`
      );
      onNotify(`Discovered ${collected.length} CJ product(s)`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Automated CJ catalogue discovery failed.';
      setJobStatus('error');
      setJobError(msg);
      onNotify(msg, 'error');
    } finally {
      jobLockRef.current = false;
      setActiveJob('');
      setIsPaused(false);
    }
  };

  const handleBulkImport = async (mode: BulkImportActionMode) => {
    if (jobLockRef.current) {
      onNotify('Another bulk job is already running.', 'info');
      return;
    }

    const targets = selectBulkImportQueueTargets(evaluatedRows, mode, selectedIds);
    if (targets.length === 0) {
      onNotify(
        mode === 'resume_failed'
          ? 'No failed imports in queue to resume.'
          : 'No eligible unimported products match this action.',
        'info'
      );
      return;
    }

    jobLockRef.current = true;
    stopFlagRef.current = false;
    pauseFlagRef.current = false;
    setIsPaused(false);
    setActiveJob('importing');
    setJobStatus('running');
    setJobError('');
    setJobProgress({ done: 0, total: targets.length });
    setJobMessage(`Importing ${targets.length} product(s) sequentially as DRAFT (max 1 concurrent)…`);

    let importedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    let variantsWrittenTotal = 0;
    let imagesSavedTotal = 0;
    const importedIdsRun: string[] = [];
    const skippedIdsRun: string[] = [];
    const failedIdsRun: string[] = [];

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Verified admin sign-in required.');

      await runControlledBatch(targets, {
        batchSize: 1, // Strict QPS=1 sequential queue
        delayBetweenItemsMs: 400,
        shouldStop: () => stopFlagRef.current,
        waitIfPaused,
        onItem: async (row, idx) => {
          setJobProgress({ done: idx, total: targets.length });
          setJobMessage(`Importing ${idx + 1}/${targets.length}: ${row.item.nameEn.slice(0, 48)}…`);

          // Duplicate guard by supplierId + externalProductId
          if (row.existingProd) {
            skippedCount += 1;
            skippedIdsRun.push(row.item.id);
            setItemResults((prev) => ({
              ...prev,
              [row.item.id]: {
                status: 'ALREADY_IMPORTED',
                productId: row.existingProd!.productId,
                message: 'Skipped duplicate (already imported).',
              },
            }));
            return;
          }

          if (!row.hasCategoryMapping) {
            skippedCount += 1;
            skippedIdsRun.push(row.item.id);
            setItemResults((prev) => ({
              ...prev,
              [row.item.id]: {
                status: 'NEEDS_CATEGORY_MAPPING',
                message: 'Unmapped CJ category — marked NEEDS_CATEGORY_MAPPING (never random).',
              },
            }));
            return;
          }

          try {
            const bundle = await retryWithBackoff(() =>
              invokeCjBackend<{
                product: CjProductDetailNormalized;
                variants: CjNormalizedVariant[];
                sourceImageUrls: string[];
                warnings: string[];
              }>({
                functionName: 'cjImportProductAdmin',
                functionData: {
                  productId: row.item.id,
                  productSku: row.item.sku || undefined,
                },
                expressPath: `/api/cj/products/${encodeURIComponent(row.item.id)}/import`,
                expressMethod: 'POST',
                expressBody: { productSku: row.item.sku || undefined },
                idToken,
              })
            );

            const imageOverrides = await tryUploadCjImagesToStorage({
              cjProductId: row.item.id,
              imageUrls: bundle.sourceImageUrls || [],
              idToken,
              maxImages: 6,
            });
            const uploadedImgCount = Object.values(imageOverrides).filter(
              (o) => o.status === 'storage_uploaded' || o.status === 'source_preserved'
            ).length;

            const plan = planCjProductImport({
              detail: bundle.product,
              variants: bundle.variants,
              savedCategoryMappings: supplierCategories.map((c) => ({
                supplierId: c.supplierId,
                externalCategoryId: c.externalCategoryId,
                mappedSkartCategoryId: c.mappedSkartCategoryId,
              })),
              manualCategoryId: row.mappedCat,
              existingMappings: productSupplierMappings.map((m) => ({
                supplierId: m.supplierId,
                supplierProductId: m.supplierProductId,
                skartProductId: m.skartProductId,
              })),
              existingSupplierProducts: supplierProducts.map((sp) => ({
                supplierId: sp.supplierId,
                supplierProductId: sp.supplierProductId,
                productId: sp.productId,
                externalProductId: sp.externalProductId,
              })),
              imageOverrides,
              inventoryHints: row.invStatus !== 'UNKNOWN'
                ? [{ inventoryStatus: row.invStatus, verifiedStock: row.verifiedStock }]
                : undefined,
              shippingHints: row.shipStatus !== 'SHIPPING_UNKNOWN'
                ? [{ verificationStatus: row.shipStatus }]
                : undefined,
              pricingRules,
              updateExisting: false,
            });

            if (!plan.ok) {
              if (plan.status === 'ALREADY_IMPORTED') {
                skippedCount += 1;
                skippedIdsRun.push(row.item.id);
              } else {
                failedCount += 1;
                failedIdsRun.push(row.item.id);
              }
              setItemResults((prev) => ({
                ...prev,
                [row.item.id]: {
                  status: plan.status,
                  productId: plan.productId,
                  message: plan.error || plan.warnings[0] || plan.status,
                },
              }));
              return;
            }

            const saved = await importCjProductBundleToFirestore(plan, { updateExisting: false });
            if (saved.status === 'ALREADY_IMPORTED') {
              skippedCount += 1;
              skippedIdsRun.push(row.item.id);
            } else {
              importedCount += 1;
              importedIdsRun.push(row.item.id);
              variantsWrittenTotal += saved.variantsWritten;
              imagesSavedTotal += uploadedImgCount;
            }
            setItemResults((prev) => ({
              ...prev,
              [row.item.id]: {
                status: saved.status,
                productId: saved.productId,
                message:
                  saved.status === 'ALREADY_IMPORTED'
                    ? 'Already imported in Firestore.'
                    : `Imported DRAFT (${saved.variantsWritten} variant(s), ${uploadedImgCount} image(s)).`,
              },
            }));
          } catch (itemErr) {
            failedCount += 1;
            failedIdsRun.push(row.item.id);
            setItemResults((prev) => ({
              ...prev,
              [row.item.id]: {
                status: 'IMPORT_FAILED',
                message: itemErr instanceof Error ? itemErr.message : 'Import failed.',
              },
            }));
          }
          setJobProgress({ done: idx + 1, total: targets.length });
        },
      });

      setSessionTelemetry((prev) => ({
        ...prev,
        variantsImported: prev.variantsImported + variantsWrittenTotal,
        imagesSaved: prev.imagesSaved + imagesSavedTotal,
      }));

      const nextCheckpoint: BulkJobCheckpoint = {
        version: 1,
        skartCategoryId: checkpointScopeKey,
        savedAtIso: new Date().toISOString(),
        targetQty: targets.length,
        totalPagesDiscovered: discoveredMeta?.totalPages ?? 1,
        lastCompletedPage: discoveredMeta?.lastCompletedPage ?? 1,
        discoveredProductIds: discoveredItems.map((i) => i.id),
        importedProductIds: Array.from(
          new Set([...(savedCheckpoint?.importedProductIds ?? []), ...importedIdsRun])
        ),
        skippedProductIds: Array.from(
          new Set([...(savedCheckpoint?.skippedProductIds ?? []), ...skippedIdsRun])
        ),
        failedProductIds: failedIdsRun,
        pricingConfig: buildCompatPricingSnapshot(),
        jobStatus: stopFlagRef.current
          ? 'stopped'
          : failedIdsRun.length > 0
            ? 'error'
            : 'completed',
        browseScope,
        cjCategoryId: browseScope === 'category' ? selectedCjCatId : '',
        totalRecordsReported: discoveredMeta?.totalRecords ?? discoveredItems.length,
        variantsImportedCount:
          (savedCheckpoint?.variantsImportedCount ?? 0) + variantsWrittenTotal,
        imagesSavedCount: (savedCheckpoint?.imagesSavedCount ?? 0) + imagesSavedTotal,
        apiPointsConsumed: sessionTelemetry.apiPointsConsumed,
      };
      saveBulkCheckpoint(nextCheckpoint);
      setSavedCheckpoint(nextCheckpoint);

      await logCjCategorySyncEvent({
        operation: mode === 'resume_failed' ? 'resumeFailedBulkImport' : 'bulkImportBatch',
        status: failedCount > 0 ? 'warning' : 'ok',
        message: `Bulk import (${checkpointScopeKey}): ${importedCount} imported DRAFT (${variantsWrittenTotal} variants, ${imagesSavedTotal} images), ${skippedCount} skipped, ${failedCount} failed.`,
      }).catch(() => undefined);

      await onChanged();
      setJobStatus(nextCheckpoint.jobStatus ?? 'completed');
      setJobMessage(
        `Done: ${importedCount} imported as DRAFT (${variantsWrittenTotal} variants, ${imagesSavedTotal} images), ${skippedCount} skipped, ${failedCount} failed.`
      );
      onNotify(
        `Bulk import complete: ${importedCount} DRAFT, ${skippedCount} skipped, ${failedCount} failed`,
        failedCount > 0 ? 'info' : 'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bulk import failed.';
      setJobStatus('error');
      setJobError(msg);
      onNotify(msg, 'error');
    } finally {
      jobLockRef.current = false;
      setActiveJob('');
      setIsPaused(false);
    }
  };

  const handleApplyBulkPricingToImported = async () => {
    if (jobLockRef.current) return;
    if (!isValidExchangeRate(pricingRules.usdToInrRate)) {
      onNotify(
        'Configure a valid positive USD → INR exchange rate before applying automatic pricing.',
        'error'
      );
      return;
    }
    const candidates = evaluatedRows.filter((r) => Boolean(r.existingProd) && r.computedBreakdown.valid);
    if (candidates.length === 0) {
      onNotify('No imported products with valid cost/price calculation found.', 'info');
      return;
    }

    jobLockRef.current = true;
    setActiveJob('pricing');
    setJobStatus('running');
    setJobError('');
    setJobProgress({ done: 0, total: candidates.length });

    let updated = 0;
    let preservedLockedOrExisting = 0;
    let nextRules = pricingRules;

    try {
      for (let i = 0; i < candidates.length; i += 1) {
        const row = candidates[i];
        const prodId = row.existingProd!.productId;
        const hasManualRowOverride = Boolean(
          priceOverrides[row.item.id]?.sellingPrice &&
            Number(priceOverrides[row.item.id].sellingPrice) > 0
        );
        const hasExistingSellingPrice = (row.existingProd?.sellingPrice ?? 0) > 0;

        // Preserve manually configured selling prices and existing prices unless explicitly overridden inline in this batch
        if ((row.manualLocked || hasExistingSellingPrice) && !hasManualRowOverride) {
          preservedLockedOrExisting += 1;
          setJobProgress({ done: i + 1, total: candidates.length });
          continue;
        }

        await updateProductSellingPrice(prodId, row.effectiveSell, row.effectiveCompare);
        if (hasManualRowOverride) {
          nextRules = lockProductManualPrice(
            nextRules,
            prodId,
            row.effectiveSell,
            row.effectiveCompare
          );
        }
        updated += 1;
        setJobProgress({ done: i + 1, total: candidates.length });
      }
      if (nextRules !== pricingRules) {
        updatePricingRules(nextRules);
        await persistPricingRulesToCloud(nextRules);
      }
      await onChanged();
      setJobStatus('completed');
      const msg = `Applied pricing rules to ${updated} imported product(s). Preserved ${preservedLockedOrExisting} existing or manually locked price(s).`;
      setJobMessage(msg);
      onNotify(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bulk pricing update failed.';
      setJobStatus('error');
      setJobError(msg);
      onNotify(msg, 'error');
    } finally {
      jobLockRef.current = false;
      setActiveJob('');
    }
  };

  const openPublishConfirmation = (
    mode: 'publish_selected' | 'publish_eligible' | 'publish_category'
  ) => {
    if (jobLockRef.current) return;

    const scopedRows = evaluatedRows.filter((r) => {
      if (!r.existingProd) return false;
      if (mode === 'publish_selected') return Boolean(selectedIds[r.item.id]);
      if (mode === 'publish_category') {
        return r.mappedCat === selectedSkartCat || r.existingProd.categoryId === selectedSkartCat;
      }
      return r.publicationStatus !== 'PUBLISHED';
    });

    if (scopedRows.length === 0) {
      onNotify(
        mode === 'publish_selected'
          ? 'Select at least one imported product first.'
          : 'No imported unpublished products found for this scope.',
        'info'
      );
      return;
    }

    const eligibleRows = scopedRows
      .filter((r) => r.validation.eligible)
      .map((r) => ({ productId: r.existingProd!.productId, name: r.existingProd!.name }));
    const blockedRows = scopedRows
      .filter((r) => !r.validation.eligible)
      .map((r) => ({
        productId: r.existingProd!.productId,
        name: r.existingProd!.name,
        reasons: r.validation.blockers,
      }));

    setPublishConfirmModal({
      mode,
      eligibleRows,
      blockedRows,
    });
  };

  const executeConfirmedBulkPublish = async () => {
    if (!publishConfirmModal || jobLockRef.current) return;
    const { eligibleRows, blockedRows } = publishConfirmModal;
    setPublishConfirmModal(null);

    if (eligibleRows.length === 0) {
      onNotify('All scoped products are blocked by publish readiness validation.', 'info');
      return;
    }

    jobLockRef.current = true;
    setActiveJob('publishing');
    setJobStatus('running');
    setJobError('');
    setJobProgress({ done: 0, total: eligibleRows.length });

    try {
      const exec = await bulkPublishAdminProducts(eligibleRows, {
        onProgress: (done, total) => setJobProgress({ done, total }),
      });
      await onChanged();
      setJobStatus(exec.failed.length > 0 ? 'error' : 'completed');
      const summary = `Published ${exec.publishedIds.length} verified product(s) cleanly. Blocked ${blockedRows.length} incomplete/unverified product(s)${exec.failed.length > 0 ? ` (${exec.failed.length} failed)` : ''}.`;
      setJobMessage(summary);
      onNotify(summary, blockedRows.length > 0 || exec.failed.length > 0 ? 'info' : 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bulk publish failed.';
      setJobStatus('error');
      setJobError(msg);
      onNotify(msg, 'error');
    } finally {
      jobLockRef.current = false;
      setActiveJob('');
    }
  };

  const handleUnpublishSelected = async () => {
    if (jobLockRef.current) return;
    const targets = evaluatedRows.filter(
      (r) => Boolean(r.existingProd) && Boolean(selectedIds[r.item.id])
    );
    if (targets.length === 0) {
      onNotify('Select at least one imported product first.', 'info');
      return;
    }

    jobLockRef.current = true;
    setActiveJob('publishing');
    setJobStatus('running');
    setJobError('');
    setJobProgress({ done: 0, total: targets.length });

    try {
      for (let i = 0; i < targets.length; i += 1) {
        await updateProductPublicationStatus(targets[i].existingProd!.productId, 'DRAFT', false);
        setJobProgress({ done: i + 1, total: targets.length });
      }
      await onChanged();
      setJobStatus('completed');
      const summary = `Moved ${targets.length} selected product(s) back to DRAFT.`;
      setJobMessage(summary);
      onNotify(summary, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bulk unpublish failed.';
      setJobStatus('error');
      setJobError(msg);
      onNotify(msg, 'error');
    } finally {
      jobLockRef.current = false;
      setActiveJob('');
    }
  };

  const allSelected =
    evaluatedRows.length > 0 && evaluatedRows.every((r) => Boolean(selectedIds[r.item.id]));

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds({});
    } else {
      const next: Record<string, boolean> = {};
      for (const r of evaluatedRows) next[r.item.id] = true;
      setSelectedIds(next);
    }
  };

  const selectedCount = Object.values(selectedIds).filter(Boolean).length;
  const failedInQueueCount = progressSummary.importFailed;

  return (
    <section
      id="cj-bulk-import-panel"
      className="rounded-2xl border border-gray-200 bg-white p-5 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-heading text-base font-bold text-[#111827]">
            <Layers className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
            <span>Automated CJ Product Catalogue &amp; Bulk Publishing</span>
          </h3>
          <p className="mt-1 text-xs text-gray-600">
            Browse all CJ categories or mapped categories, filter by keyword/price, paginate across large 23,000+ catalogues safely at QPS=1, import as <strong>DRAFT</strong>, calculate landed-cost pricing, and publish only verified products.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-lg border border-gray-200 bg-[#F9FAFB] px-2.5 py-1 text-[11px] font-semibold text-gray-700">
            Job Status: {formatJobStatusLabel(jobStatus)} · {progressSummary.progressPct}%
          </span>
          {activeJob && (
            <>
              <button
                type="button"
                onClick={handleTogglePause}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                <span>{isPaused ? 'Resume' : 'Pause'}</span>
              </button>
              <button
                type="button"
                onClick={handleCancelJob}
                className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
              >
                <Square className="h-3.5 w-3.5" />
                <span>Stop</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Phase 6 Catalogue Discovery Controls (Categories, Search, Price Range, Pagination) */}
      <div className="space-y-3 rounded-xl border border-gray-200 bg-[#F9FAFB] p-4">
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          <div className="lg:col-span-3">
            <label
              htmlFor="cj-browse-scope"
              className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600"
            >
              Browse Scope
            </label>
            <select
              id="cj-browse-scope"
              value={browseScope}
              disabled={Boolean(activeJob)}
              onChange={(e) => setBrowseScope(e.target.value as 'category' | 'all_categories')}
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-[#111827]"
            >
              <option value="category">Mapped SKART Category</option>
              <option value="all_categories">All CJ Categories (Global Catalogue)</option>
            </select>
          </div>

          <div className="lg:col-span-3">
            <label
              htmlFor="cj-skart-cat-select"
              className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600"
            >
              SKART Target Category
            </label>
            <select
              id="cj-skart-cat-select"
              value={selectedSkartCat}
              disabled={Boolean(activeJob)}
              onChange={(e) => setSelectedSkartCat(e.target.value as SkartBulkCategoryId)}
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-[#111827]"
            >
              {SKART_BULK_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-4">
            <label
              htmlFor="cj-mapped-cat-select"
              className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600"
            >
              Mapped CJ Category (Phase 5A)
            </label>
            <select
              id="cj-mapped-cat-select"
              value={selectedCjCatId}
              disabled={
                Boolean(activeJob) ||
                browseScope === 'all_categories' ||
                mappedCjForSelected.length === 0
              }
              onChange={(e) => setSelectedCjCatId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-[#111827] disabled:bg-gray-100"
            >
              {browseScope === 'all_categories' ? (
                <option value="">All CJ Categories Enabled (Auto-Map by Saved Rules)</option>
              ) : mappedCjForSelected.length === 0 ? (
                <option value="">No CJ category mapped yet</option>
              ) : (
                mappedCjForSelected.map((mc) => (
                  <option key={mc.categoryId} value={mc.externalCategoryId}>
                    {mc.name} ({mc.externalCategoryId})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="cj-start-page"
              className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600"
            >
              Start Page
            </label>
            <input
              id="cj-start-page"
              type="number"
              min="1"
              max="1000"
              value={startPageInput}
              disabled={Boolean(activeJob)}
              onChange={(e) => setStartPageInput(e.target.value)}
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs"
            />
          </div>
        </div>

        {/* Search & Price Filters */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-5">
            <label
              htmlFor="cj-search-keyword"
              className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600"
            >
              Search Products (Keyword)
            </label>
            <div className="relative mt-1">
              <Search
                className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-gray-400"
                aria-hidden="true"
              />
              <input
                id="cj-search-keyword"
                type="text"
                placeholder="e.g. wireless earbuds, kitchen organiser, smartwatch..."
                value={searchKeyWord}
                disabled={Boolean(activeJob)}
                onChange={(e) => setSearchKeyWord(e.target.value)}
                className="w-full rounded-lg border border-gray-300 bg-white pl-8 pr-3 py-2 text-xs text-[#111827]"
              />
            </div>
          </div>
          <div className="sm:col-span-2">
            <label
              htmlFor="cj-min-price-usd"
              className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600"
            >
              Min Price ($)
            </label>
            <input
              id="cj-min-price-usd"
              type="number"
              min="0"
              step="0.5"
              placeholder="0"
              value={minPriceUsd}
              disabled={Boolean(activeJob)}
              onChange={(e) => setMinPriceUsd(e.target.value)}
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs"
            />
          </div>
          <div className="sm:col-span-2">
            <label
              htmlFor="cj-max-price-usd"
              className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600"
            >
              Max Price ($)
            </label>
            <input
              id="cj-max-price-usd"
              type="number"
              min="0"
              step="0.5"
              placeholder="Any"
              value={maxPriceUsd}
              disabled={Boolean(activeJob)}
              onChange={(e) => setMaxPriceUsd(e.target.value)}
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs"
            />
          </div>
          <div className="sm:col-span-3 flex items-end gap-2">
            <input
              type="number"
              min="1"
              max={BULK_MAX_AUTO_ITEMS}
              value={customQty}
              disabled={Boolean(activeJob)}
              onChange={(e) => setCustomQty(e.target.value)}
              aria-label="Custom fetch quantity"
              className="tabular-nums w-20 rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs"
            />
            <button
              type="button"
              disabled={
                Boolean(activeJob) || (browseScope === 'category' && !selectedCjCatId)
              }
              onClick={() => void handleBulkFetch(Number(customQty) || 50)}
              className="flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-[#111827] hover:bg-gray-50 disabled:opacity-50"
            >
              Fetch Custom
            </button>
          </div>
        </div>

        {/* Discovery Fetch Buttons */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={Boolean(activeJob) || (browseScope === 'category' && !selectedCjCatId)}
            onClick={() => void handleBulkFetch(20)}
            className="rounded-lg bg-[#111827] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-50"
          >
            Fetch 20
          </button>
          <button
            type="button"
            disabled={Boolean(activeJob) || (browseScope === 'category' && !selectedCjCatId)}
            onClick={() => void handleBulkFetch(100)}
            className="rounded-lg bg-[#7C3AED] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-50"
          >
            Fetch 100
          </button>
          <button
            type="button"
            disabled={Boolean(activeJob) || (browseScope === 'category' && !selectedCjCatId)}
            onClick={() => void handleBulkFetch(500)}
            className="rounded-lg bg-[#111827] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-50"
          >
            Fetch 500
          </button>
          <button
            type="button"
            disabled={Boolean(activeJob) || (browseScope === 'category' && !selectedCjCatId)}
            onClick={() => void handleBulkFetch('all')}
            className="rounded-lg border border-[#7C3AED] bg-[#F5F3FF] px-3 py-1.5 text-xs font-semibold text-[#7C3AED] hover:bg-purple-100 disabled:opacity-50"
          >
            Fetch 1,000 / Category Batch
          </button>
          {discoveredMeta && discoveredMeta.lastCompletedPage < discoveredMeta.totalPages && (
            <button
              type="button"
              disabled={Boolean(activeJob)}
              onClick={() => void handleBulkFetch(100, { appendNextBatch: true })}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-600 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
            >
              <span>Load Next Batch (Page {discoveredMeta.lastCompletedPage + 1}+)</span>
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Resumable Checkpoint Notice */}
      {savedCheckpoint && !activeJob && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-900">
          <span>
            Saved resumable job for <strong>{savedCheckpoint.skartCategoryId}</strong>:{' '}
            {savedCheckpoint.discoveredProductIds.length} item(s) discovered across{' '}
            {savedCheckpoint.lastCompletedPage}/{savedCheckpoint.totalPagesDiscovered} page(s) ·{' '}
            {savedCheckpoint.importedProductIds.length} imported ·{' '}
            {savedCheckpoint.failedProductIds.length} failed.
          </span>
          <div className="flex items-center gap-2">
            {failedInQueueCount > 0 && (
              <button
                type="button"
                onClick={() => void handleBulkImport('resume_failed')}
                className="inline-flex items-center gap-1 rounded-md bg-indigo-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-800"
              >
                <Play className="h-3 w-3" aria-hidden="true" />
                Resume Failed Import ({failedInQueueCount})
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                clearBulkCheckpoint(checkpointScopeKey);
                setSavedCheckpoint(null);
              }}
              className="inline-flex items-center gap-1 rounded-md border border-indigo-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Clear Checkpoint
            </button>
          </div>
        </div>
      )}

      {/* Active Job / Error Banner */}
      {jobError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{jobError}</span>
        </div>
      )}
      {(activeJob || jobMessage) && (
        <div className="rounded-xl border border-gray-200 bg-[#F9FAFB] px-4 py-3 text-xs text-[#111827]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold">
              {activeJob && (
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#7C3AED]" aria-hidden="true" />
              )}
              <span>{jobMessage || `Running ${activeJob}…`}</span>
            </span>
            <span className="tabular-nums font-mono text-[11px] text-gray-600">
              {jobProgress.total > 0
                ? `${jobProgress.done}/${jobProgress.total} (${Math.min(
                    100,
                    Math.round((jobProgress.done / jobProgress.total) * 100)
                  )}%)`
                : `${progressSummary.progressPct}% overall`}
            </span>
          </div>
          {jobProgress.total > 0 && (
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-gray-200">
              <div
                className="h-full rounded-full bg-[#7C3AED] transition-all"
                style={{
                  width: `${Math.min(100, Math.round((jobProgress.done / jobProgress.total) * 100))}%`,
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* Phase 6 Import Dashboard — All 13 Metrics + Telemetry */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-[#111827]">
            Import &amp; Catalogue Dashboard (13 Counters)
          </span>
          <span className="tabular-nums text-[11px] text-gray-600">
            Variants Saved: <strong>{sessionTelemetry.variantsImported}</strong> · Images Saved:{' '}
            <strong>{sessionTelemetry.imagesSaved}</strong> · Session API Points:{' '}
            <strong>{sessionTelemetry.apiPointsConsumed}</strong>
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
          {[
            { label: 'Total Discovered', value: progressSummary.totalDiscovered, tone: 'text-[#111827]' },
            { label: 'Total Imported', value: progressSummary.totalImported, tone: 'text-emerald-700' },
            { label: 'Import Pending', value: progressSummary.importPending, tone: 'text-indigo-700' },
            { label: 'Import Successful', value: progressSummary.importSuccessful, tone: 'text-emerald-700' },
            { label: 'Import Failed', value: progressSummary.importFailed, tone: 'text-red-700' },
            { label: 'Already Imported', value: progressSummary.alreadyImported, tone: 'text-amber-700' },
            { label: 'Missing Images', value: progressSummary.missingImages, tone: 'text-orange-700' },
            {
              label: 'Missing Cat. Mapping',
              value: progressSummary.missingCategoryMappings,
              tone: 'text-orange-700',
            },
            { label: 'Invalid Pricing', value: progressSummary.invalidPricing, tone: 'text-red-700' },
            { label: 'Unknown Inventory', value: progressSummary.unknownInventory, tone: 'text-slate-700' },
            {
              label: 'India Ship Unavailable',
              value: progressSummary.indiaShippingUnavailable,
              tone: 'text-slate-700',
            },
            { label: 'Ready to Publish', value: progressSummary.readyToPublish, tone: 'text-[#7C3AED]' },
            {
              label: 'Published Products',
              value: progressSummary.publishedProducts,
              tone: 'text-emerald-700',
            },
          ].map((stat) => (
            <div key={stat.label} className="rounded-xl border border-gray-200 bg-white px-3 py-2">
              <p className="truncate text-[10px] font-medium text-gray-500" title={stat.label}>
                {stat.label}
              </p>
              <p className={`tabular-nums mt-0.5 text-base font-bold ${stat.tone}`}>{stat.value}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Automatic Pricing Engine Bar (Synced with Admin Pricing Rules + Manual Lock Safe) */}
      {(() => {
        const fxRateValid = isValidExchangeRate(pricingRules.usdToInrRate);
        return (
          <div className="rounded-xl border border-purple-200 bg-[#F5F3FF]/50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-[#111827]">
                  Automatic Pricing Rules (Supplier Cost + Shipping + Other + Profit Margin — Manual Locks Preserved)
                </p>
                <p className="text-[11px] text-gray-600">
                  USD→INR{' '}
                  {fxRateValid ? `₹${pricingRules.usdToInrRate}` : 'Not configured (Blocked)'}{' '}
                  (updated {formatExchangeRateTimestamp(pricingRules.exchangeRateUpdatedAtIso)}) ·
                  Shipping floor ₹{pricingRules.defaultRule.shippingCostInr} · Other ₹
                  {pricingRules.defaultRule.otherCostsInr} · Min Profit ₹
                  {pricingRules.defaultRule.minProfitMarginInr}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={savingRules}
                  onClick={() =>
                    void persistPricingRulesToCloud(
                      pricingRules,
                      'Saved centralized pricing rules to Firestore.'
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#111827] hover:bg-gray-50 disabled:opacity-50"
                >
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{savingRules ? 'Saving…' : 'Save Rules to Firestore'}</span>
                </button>
                <button
                  type="button"
                  disabled={
                    !fxRateValid ||
                    Boolean(activeJob) ||
                    evaluatedRows.filter((r) => r.existingProd).length === 0
                  }
                  onClick={() => void handleApplyBulkPricingToImported()}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#7C3AED] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Apply Pricing Rules (Skip Locked)</span>
                </button>
              </div>
            </div>

            {!fxRateValid && (
              <div
                role="alert"
                className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800"
              >
                USD → INR exchange rate is missing or invalid. Automatic rule pricing and margin
                publishing for USD-cost items are blocked until a positive rate is entered.
              </div>
            )}

            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-6">
              <div>
                <label
                  htmlFor="bulk-rule-mode"
                  className="block text-[11px] font-semibold text-gray-700"
                >
                  Markup Mode
                </label>
                <select
                  id="bulk-rule-mode"
                  value={pricingRules.defaultRule.mode}
                  onChange={(e) =>
                    updatePricingRules({
                      ...pricingRules,
                      defaultRule: {
                        ...pricingRules.defaultRule,
                        mode: e.target.value as PricingRuleMode,
                      },
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="percentage">Percentage (%)</option>
                  <option value="fixed">Fixed Markup (₹)</option>
                  <option value="margin_floor">Min Margin Floor</option>
                </select>
              </div>
              <div>
                <label htmlFor="bulk-fx-rate" className="block text-[11px] font-semibold text-gray-700">
                  USD → INR Rate
                </label>
                <input
                  id="bulk-fx-rate"
                  type="number"
                  min="1"
                  step="0.01"
                  value={fxInput}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setFxInput(raw);
                    const parsedRate = parseExchangeRateInput(raw);
                    updatePricingRules({
                      ...pricingRules,
                      usdToInrRate: parsedRate ?? 0,
                      exchangeRateUpdatedAtIso:
                        parsedRate !== null
                          ? new Date().toISOString()
                          : pricingRules.exchangeRateUpdatedAtIso,
                    });
                  }}
                  className={`tabular-nums mt-1 w-full rounded-lg border bg-white px-2.5 py-1.5 text-xs ${
                    fxRateValid ? 'border-gray-300' : 'border-red-400 bg-red-50'
                  }`}
                />
              </div>
              <div>
                <label htmlFor="bulk-pct-markup" className="block text-[11px] font-semibold text-gray-700">
                  % Markup
                </label>
                <input
                  id="bulk-pct-markup"
                  type="number"
                  min="0"
                  value={pricingRules.defaultRule.percentageMarkup}
                  onChange={(e) =>
                    updatePricingRules({
                      ...pricingRules,
                      defaultRule: {
                        ...pricingRules.defaultRule,
                        percentageMarkup: Math.max(0, Number(e.target.value) || 0),
                      },
                    })
                  }
                  className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label htmlFor="bulk-ship-cost" className="block text-[11px] font-semibold text-gray-700">
                  Shipping Cost (₹)
                </label>
                <input
                  id="bulk-ship-cost"
                  type="number"
                  min="0"
                  value={pricingRules.defaultRule.shippingCostInr}
                  onChange={(e) =>
                    updatePricingRules({
                      ...pricingRules,
                      defaultRule: {
                        ...pricingRules.defaultRule,
                        shippingCostInr: Math.max(0, Number(e.target.value) || 0),
                      },
                    })
                  }
                  className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label htmlFor="bulk-min-profit" className="block text-[11px] font-semibold text-gray-700">
                  Min Profit (₹)
                </label>
                <input
                  id="bulk-min-profit"
                  type="number"
                  min="0"
                  value={pricingRules.defaultRule.minProfitMarginInr}
                  onChange={(e) =>
                    updatePricingRules({
                      ...pricingRules,
                      defaultRule: {
                        ...pricingRules.defaultRule,
                        minProfitMarginInr: Math.max(0, Number(e.target.value) || 0),
                      },
                    })
                  }
                  className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
              <label className="flex items-end gap-2 pb-1.5 text-xs font-medium text-[#111827]">
                <input
                  type="checkbox"
                  checked={pricingRules.defaultRule.roundingRule === 'nearest_9'}
                  onChange={(e) =>
                    updatePricingRules({
                      ...pricingRules,
                      defaultRule: {
                        ...pricingRules.defaultRule,
                        roundingRule: e.target.checked ? 'nearest_9' : 'nearest_1',
                      },
                    })
                  }
                  className="h-4 w-4 accent-[#7C3AED]"
                />
                <span>Round to ₹*9</span>
              </label>
            </div>
          </div>
        );
      })()}

      {/* Phase 6 Bulk Import & Bulk Publishing Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-gray-200 pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={Boolean(activeJob) || selectedCount === 0}
            onClick={() => void handleBulkImport('selected')}
            className="inline-flex items-center gap-1 rounded-lg bg-[#111827] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import Selected Products ({selectedCount})</span>
          </button>
          <button
            type="button"
            disabled={Boolean(activeJob) || evaluatedRows.length === 0}
            onClick={() => void handleBulkImport('first100')}
            className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#111827] hover:bg-gray-50 disabled:opacity-50"
          >
            Import 100 Products
          </button>
          <button
            type="button"
            disabled={Boolean(activeJob) || evaluatedRows.length === 0}
            onClick={() => void handleBulkImport('batch500')}
            className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#111827] hover:bg-gray-50 disabled:opacity-50"
          >
            Import 500 Products
          </button>
          <button
            type="button"
            disabled={Boolean(activeJob) || evaluatedRows.length === 0}
            onClick={() => void handleBulkImport('batch1000')}
            className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#111827] hover:bg-gray-50 disabled:opacity-50"
          >
            Import 1,000 Products
          </button>
          <button
            type="button"
            disabled={Boolean(activeJob) || evaluatedRows.length === 0}
            onClick={() => void handleBulkImport('entire_category')}
            className="rounded-lg bg-[#7C3AED] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-50"
          >
            Import Entire Category
          </button>
          <button
            type="button"
            disabled={Boolean(activeJob) || failedInQueueCount === 0}
            onClick={() => void handleBulkImport('resume_failed')}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Resume Failed Import ({failedInQueueCount})</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={Boolean(activeJob) || selectedCount === 0}
            onClick={() => openPublishConfirmation('publish_selected')}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Publish Selected</span>
          </button>
          <button
            type="button"
            disabled={Boolean(activeJob) || progressSummary.readyToPublish === 0}
            onClick={() => openPublishConfirmation('publish_eligible')}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Publish All Eligible ({progressSummary.readyToPublish})</span>
          </button>
          <button
            type="button"
            disabled={Boolean(activeJob) || evaluatedRows.length === 0}
            onClick={() => openPublishConfirmation('publish_category')}
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
          >
            <span>Publish Entire Category</span>
          </button>
          <button
            type="button"
            disabled={Boolean(activeJob) || selectedCount === 0}
            onClick={() => void handleUnpublishSelected()}
            className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Unpublish Selected</span>
          </button>
        </div>
      </div>

      {/* Discovered Table */}
      {evaluatedRows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 px-6 py-10 text-center text-xs text-gray-500">
          Choose a mapped category or switch to <strong>All CJ Categories</strong>, apply optional keyword/price filters, and click <strong>Fetch 100</strong> or <strong>Fetch 500</strong> to start automated catalogue discovery.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-gray-200">
          <table className="w-full min-w-[960px] text-left text-xs">
            <thead className="border-b border-gray-200 bg-[#F9FAFB] text-[11px] font-semibold uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-3 py-2.5">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleSelectAll}
                    aria-label="Select all discovered products"
                    className="h-4 w-4 accent-[#7C3AED]"
                  />
                </th>
                <th className="px-3 py-2.5">Product</th>
                <th className="px-3 py-2.5">Cost / Landed</th>
                <th className="px-3 py-2.5">Selling / MRP (₹)</th>
                <th className="px-3 py-2.5">Stock / IN Shipping</th>
                <th className="px-3 py-2.5">Import / Pub Status</th>
                <th className="px-3 py-2.5">Publish Readiness</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {evaluatedRows.map((row) => {
                const ov = priceOverrides[row.item.id];
                return (
                  <tr key={row.item.id} className="hover:bg-[#F9FAFB]">
                    <td className="px-3 py-2.5">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedIds[row.item.id])}
                        onChange={(e) =>
                          setSelectedIds((prev) => ({ ...prev, [row.item.id]: e.target.checked }))
                        }
                        aria-label={`Select ${row.item.nameEn}`}
                        className="h-4 w-4 accent-[#7C3AED]"
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2.5">
                        {row.item.bigImage ? (
                          <img
                            src={row.item.bigImage}
                            alt={row.item.nameEn}
                            className="h-10 w-10 rounded-lg border border-gray-200 object-cover"
                          />
                        ) : (
                          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-gray-100 text-[10px] text-gray-500">
                            IMG
                          </div>
                        )}
                        <div className="min-w-0 max-w-[230px]">
                          <p className="truncate font-semibold text-[#111827]">{row.item.nameEn}</p>
                          <p className="truncate font-mono text-[10px] text-gray-500">
                            {row.item.id} · {row.hasCategoryMapping ? row.mappedCat : 'NEEDS_CATEGORY_MAPPING'}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="tabular-nums px-3 py-2.5 text-xs text-[#111827]">
                      {row.supplierCostUsd !== null ? (
                        <div>
                          <span className="font-semibold">
                            {formatUsd(row.supplierCostUsd)}
                          </span>
                          {row.computedBreakdown.fxRateValid &&
                          row.computedBreakdown.convertedSupplierCostInr !== null ? (
                            <p className="text-[10px] font-medium text-emerald-700">
                              Cost: {formatInrWithDecimals(row.computedBreakdown.convertedSupplierCostInr)}
                            </p>
                          ) : (
                            <p className="text-[10px] font-medium text-red-700">
                              FX rate missing
                            </p>
                          )}
                          {row.computedBreakdown.landedCostInr !== null && (
                            <p className="text-[10px] text-gray-500">
                              Ship ₹{row.computedBreakdown.shippingCostInr} + Other ₹
                              {row.computedBreakdown.otherCostsInr} → Landed{' '}
                              <span className="font-semibold text-[#111827]">
                                {formatInrWithDecimals(row.computedBreakdown.landedCostInr)}
                              </span>
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="text-amber-700">Missing</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min="0"
                          placeholder={String(row.effectiveSell || 0)}
                          value={ov?.sellingPrice ?? ''}
                          onChange={(e) =>
                            setPriceOverrides((prev) => ({
                              ...prev,
                              [row.item.id]: {
                                sellingPrice: e.target.value,
                                compareAtPrice: prev[row.item.id]?.compareAtPrice ?? '',
                              },
                            }))
                          }
                          aria-label={`Selling price for ${row.item.nameEn}`}
                          className="tabular-nums w-20 rounded border border-gray-300 px-1.5 py-1 text-[11px]"
                        />
                        <input
                          type="number"
                          min="0"
                          placeholder={String(row.effectiveCompare || 0)}
                          value={ov?.compareAtPrice ?? ''}
                          onChange={(e) =>
                            setPriceOverrides((prev) => ({
                              ...prev,
                              [row.item.id]: {
                                sellingPrice: prev[row.item.id]?.sellingPrice ?? '',
                                compareAtPrice: e.target.value,
                              },
                            }))
                          }
                          aria-label={`Compare-at price for ${row.item.nameEn}`}
                          className="tabular-nums w-20 rounded border border-gray-300 px-1.5 py-1 text-[11px]"
                        />
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-gray-500">
                        {row.manualLocked && (
                          <span className="inline-flex items-center gap-0.5 font-semibold text-amber-800">
                            <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                            Locked
                          </span>
                        )}
                        {!row.computedBreakdown.fxRateValid && row.supplierCostUsd !== null ? (
                          <span className="font-semibold text-red-700">Auto-pricing blocked</span>
                        ) : (
                          <>
                            {row.effectiveSell > 0 && (
                              <span className="font-semibold text-[#111827]">
                                Sell {formatInr(row.effectiveSell)}
                              </span>
                            )}
                            {row.computedBreakdown.landedCostInr !== null &&
                              row.effectiveSell > 0 &&
                              (() => {
                                const liveProfit =
                                  Math.round(
                                    (row.effectiveSell - row.computedBreakdown.landedCostInr) * 100
                                  ) / 100;
                                const liveMarginPct =
                                  Math.round((liveProfit / row.effectiveSell) * 1000) / 10;
                                return (
                                  <span
                                    className={`font-semibold ${
                                      liveProfit > 0 ? 'text-emerald-700' : 'text-red-700'
                                    }`}
                                  >
                                    Profit {formatInrWithDecimals(liveProfit)} ({liveMarginPct}%)
                                  </span>
                                );
                              })()}
                          </>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-[11px]">
                      <p
                        className={
                          row.invStatus === 'IN_STOCK' || row.invStatus === 'LOW_STOCK'
                            ? 'font-semibold text-emerald-700'
                            : 'text-amber-700'
                        }
                      >
                        Stock: {row.invStatus}
                        {row.verifiedStock !== null ? ` (${row.verifiedStock})` : ''}
                      </p>
                      <p
                        className={
                          row.shipStatus === 'SHIPPING_AVAILABLE'
                            ? 'font-semibold text-emerald-700'
                            : 'text-amber-700'
                        }
                      >
                        IN Ship: {row.shipStatus}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-[11px]">
                      <p className="font-semibold text-[#111827]">{row.importStatus}</p>
                      <p
                        className={
                          row.publicationStatus === 'PUBLISHED'
                            ? 'font-semibold text-emerald-700'
                            : 'text-gray-500'
                        }
                      >
                        {row.publicationStatus ?? 'Not Saved'}
                      </p>
                      {row.resultMessage && (
                        <p
                          className="mt-0.5 max-w-[190px] truncate text-[10px] text-gray-500"
                          title={row.resultMessage}
                        >
                          {row.resultMessage}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[11px]">
                      {row.validation.eligible ? (
                        <span className="font-semibold text-emerald-700">Ready to Publish</span>
                      ) : (
                        <span
                          className="text-amber-800"
                          title={row.validation.blockers.join(' • ')}
                        >
                          Blocked: {row.validation.blockers[0]}
                          {row.validation.blockers.length > 1
                            ? ` (+${row.validation.blockers.length - 1})`
                            : ''}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {discoveredMeta && (
        <p className="text-[11px] text-gray-500">
          Catalogue discovery: loaded {discoveredItems.length.toLocaleString()} unique item(s) across{' '}
          {discoveredMeta.pagesFetched} page(s) (CJ reported {discoveredMeta.totalRecords.toLocaleString()} total record(s) across{' '}
          {discoveredMeta.totalPages.toLocaleString()} page(s); est. {discoveredMeta.apiPointsEstimated} API pts).
        </p>
      )}

      {/* Bulk Publish Confirmation Dialog */}
      {publishConfirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cj-bulk-publish-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-lg rounded-2xl border border-gray-200 bg-white p-6 shadow-xl space-y-4">
            <h4
              id="cj-bulk-publish-modal-title"
              className="font-heading text-lg font-bold text-[#111827]"
            >
              Confirm Bulk Product Publishing
            </h4>
            <p className="text-xs text-gray-600">
              Products with <strong>UNKNOWN inventory</strong>, <strong>unavailable/unverified India shipping</strong>, missing images, missing category mappings, or invalid pricing remain safely blocked as DRAFT.
            </p>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                <p className="font-medium text-emerald-800">Eligible to Publish</p>
                <p className="tabular-nums mt-0.5 text-xl font-bold text-emerald-700">
                  {publishConfirmModal.eligibleRows.length}
                </p>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="font-medium text-amber-800">Blocked (Kept DRAFT)</p>
                <p className="tabular-nums mt-0.5 text-xl font-bold text-amber-700">
                  {publishConfirmModal.blockedRows.length}
                </p>
              </div>
            </div>

            {publishConfirmModal.blockedRows.length > 0 && (
              <div className="max-h-40 overflow-y-auto rounded-xl border border-gray-200 bg-[#F9FAFB] p-3 text-xs space-y-1.5">
                <p className="font-semibold text-[#111827]">Blocked Items &amp; Exact Reasons:</p>
                {publishConfirmModal.blockedRows.slice(0, 12).map((b) => (
                  <p key={b.productId} className="text-gray-700">
                    <strong>{b.name}:</strong> {b.reasons.join(' • ')}
                  </p>
                ))}
                {publishConfirmModal.blockedRows.length > 12 && (
                  <p className="text-gray-500">
                    + {publishConfirmModal.blockedRows.length - 12} more blocked item(s).
                  </p>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPublishConfirmModal(null)}
                className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={publishConfirmModal.eligibleRows.length === 0}
                onClick={() => void executeConfirmedBulkPublish()}
                className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                Publish {publishConfirmModal.eligibleRows.length} Eligible Product(s)
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
