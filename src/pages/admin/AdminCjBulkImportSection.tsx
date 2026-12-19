import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  EyeOff,
  Layers,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Upload,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import {
  importCjProductBundleToFirestore,
  logCjCategorySyncEvent,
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
  computeBulkSellingPrice,
  evaluateBulkPublishEligibility,
  loadBulkCheckpoint,
  retryWithBackoff,
  runControlledBatch,
  saveBulkCheckpoint,
  summarizeBulkProgress,
  type BulkJobCheckpoint,
  type BulkPricingConfig,
  type BulkPricingMode,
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
import { formatInr } from '../../utils/commerce';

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
  items: CjProductListItem[];
}

function parseFirstPriceUsd(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const first = raw.split(/[-–—]/)[0]?.replace(/[^0-9.]/g, '') ?? '';
  const num = Number(first);
  return first && Number.isFinite(num) && num > 0 ? num : null;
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
  const [selectedSkartCat, setSelectedSkartCat] = useState<SkartBulkCategoryId>('electronics');
  const [selectedCjCatId, setSelectedCjCatId] = useState('');
  const [customQty, setCustomQty] = useState('30');
  const [discoveredItems, setDiscoveredItems] = useState<CjProductListItem[]>([]);
  const [discoveredMeta, setDiscoveredMeta] = useState<{
    totalRecords: number;
    totalPages: number;
    pagesFetched: number;
    apiPointsEstimated: number;
    truncated: boolean;
    fetchedAtIso: string;
  } | null>(null);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [itemResults, setItemResults] = useState<Record<string, BulkItemResultState>>({});
  const [priceOverrides, setPriceOverrides] = useState<Record<string, BulkPriceOverride>>({});
  const [savedCheckpoint, setSavedCheckpoint] = useState<BulkJobCheckpoint | null>(null);

  const [pricingConfig, setPricingConfig] = useState<BulkPricingConfig>({
    mode: 'percentage',
    usdToInrRate: 84,
    percentageMarkup: 60,
    fixedMarkupInr: 400,
    compareAtBufferPct: 25,
    roundToNine: true,
  });

  // Job control & concurrency lock (prevents duplicate concurrent bulk jobs)
  const [activeJob, setActiveJob] = useState<'' | 'fetching' | 'importing' | 'pricing' | 'publishing'>('');
  const [jobMessage, setJobMessage] = useState('');
  const [jobError, setJobError] = useState('');
  const [jobProgress, setJobProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [isPaused, setIsPaused] = useState(false);

  const jobLockRef = useRef(false);
  const stopFlagRef = useRef(false);
  const pauseFlagRef = useRef(false);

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

  // Sync default CJ category ID & load any resumable checkpoint on category switch
  useEffect(() => {
    setSelectedCjCatId(mappedCjForSelected[0]?.externalCategoryId ?? '');
    setSavedCheckpoint(loadBulkCheckpoint(selectedSkartCat));
  }, [selectedSkartCat, mappedCjForSelected]);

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

  // Evaluate each discovered item (strict 7-gate validation + pricing)
  const evaluatedRows = useMemo(() => {
    return discoveredItems.map((item) => {
      const expectedId = buildImportedProductId('cjdropshipping', item.id);
      const existingProd = productByCjId.get(item.id) ?? productById.get(expectedId);
      const sp = spByCjId.get(item.id);
      const linkedVars = existingProd ? variantsByProductId.get(existingProd.productId) ?? [] : [];
      const mappedCat = (item.categoryId ? mappedExtCatIds.get(item.categoryId) : '') || selectedSkartCat;
      const hasCategoryMapping = Boolean(item.categoryId && mappedExtCatIds.has(item.categoryId)) || Boolean(selectedCjCatId);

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
      const computedPrice = computeBulkSellingPrice({
        supplierCostUsd,
        config: pricingConfig,
        existingSellingPrice: existingProd?.sellingPrice,
        manualSellingPrice: override?.sellingPrice ? Number(override.sellingPrice) : null,
        manualCompareAtPrice: override?.compareAtPrice ? Number(override.compareAtPrice) : null,
      });

      const effectiveSell =
        override?.sellingPrice && Number(override.sellingPrice) > 0
          ? Number(override.sellingPrice)
          : existingProd && existingProd.sellingPrice > 0
            ? existingProd.sellingPrice
            : computedPrice.sellingPrice;
      const effectiveCompare =
        override?.compareAtPrice && Number(override.compareAtPrice) >= effectiveSell
          ? Number(override.compareAtPrice)
          : existingProd && existingProd.compareAtPrice >= effectiveSell
            ? existingProd.compareAtPrice
            : Math.max(effectiveSell, computedPrice.compareAtPrice);

      const imageUrls = existingProd
        ? existingProd.images.map((i) => i.src || '').filter(Boolean)
        : item.bigImage
          ? [item.bigImage]
          : [];

      const validation = evaluateBulkPublishEligibility({
        name: existingProd?.name ?? item.nameEn,
        description: existingProd?.description,
        imageUrls,
        mappedSkartCategoryId: existingProd?.categoryId || (hasCategoryMapping ? mappedCat : ''),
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
        usdToInrRate: pricingConfig.usdToInrRate,
        requirePositiveMargin: true,
      });

      const resState = itemResults[item.id];
      const importStatus: CjImportStatus | 'NOT_IMPORTED' | 'IMPORTED' =
        resState?.status ?? (existingProd ? 'IMPORTED' : 'NOT_IMPORTED');
      const publicationStatus: ProductPublicationStatus | null = existingProd
        ? existingProd.publicationStatus ?? (existingProd.isActive ? 'PUBLISHED' : 'DRAFT')
        : null;

      return {
        item,
        existingProd,
        sp,
        linkedVars,
        mappedCat,
        hasCategoryMapping,
        supplierCostUsd,
        invStatus: invHit?.status ?? 'UNKNOWN',
        verifiedStock: invHit?.verifiedStock ?? null,
        shipStatus: shipHit?.status ?? 'SHIPPING_UNKNOWN',
        computedPrice,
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
    selectedSkartCat,
    selectedCjCatId,
    inventoryByPidOrSku,
    shippingByPidOrSku,
    priceOverrides,
    pricingConfig,
    validSkartCategoryIds,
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
    setJobMessage(next ? 'Batch paused — click Resume to continue.' : 'Resuming batch…');
  };

  const handleCancelJob = () => {
    stopFlagRef.current = true;
    pauseFlagRef.current = false;
    setIsPaused(false);
    setJobMessage('Cancelling batch after current item…');
  };

  const handleBulkFetch = async (targetQty: number | 'all') => {
    if (jobLockRef.current) {
      onNotify('Another bulk job is already running.', 'info');
      return;
    }
    if (!selectedCjCatId) {
      setJobError(
        `No CJ category is mapped to "${selectedSkartCat}" yet. Map a CJ category in Phase 5A above first.`
      );
      return;
    }

    const numericQty =
      targetQty === 'all' ? 'all' : Math.max(1, Math.min(BULK_MAX_AUTO_ITEMS, Math.floor(targetQty)));
    const initialPlan = computeBulkPaginationPlan({ targetQty: numericQty, pageSize: 50 });

    jobLockRef.current = true;
    stopFlagRef.current = false;
    pauseFlagRef.current = false;
    setIsPaused(false);
    setActiveJob('fetching');
    setJobError('');
    setJobMessage(`Starting paginated CJ fetch (up to ${initialPlan.effectiveCap} items)…`);
    setJobProgress({ done: 0, total: initialPlan.pagesToFetch.length });

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Verified admin sign-in required.');

      const collected: CjProductListItem[] = [];
      const seen = new Set<string>();
      let totalRecords = 0;
      let totalPages = 1;
      let pagesFetched = 0;
      let apiPointsEstimated = 0;
      let page = 1;
      const maxCap = numericQty === 'all' ? BULK_MAX_AUTO_ITEMS : numericQty;

      while (page <= initialPlan.pagesToFetch.length && collected.length < maxCap) {
        if (stopFlagRef.current) break;
        const okToContinue = await waitIfPaused();
        if (!okToContinue) break;

        setJobMessage(`Fetching CJ page ${page} for ${selectedSkartCat}…`);
        const pageRes = await retryWithBackoff(() =>
          invokeCjBackend<BulkProductsPageResponse>({
            functionName: 'cjListProductsAdmin',
            functionData: {
              page,
              size: 50,
              categoryId: selectedCjCatId,
            },
            expressPath: `/api/cj/products?page=${page}&size=50&categoryId=${encodeURIComponent(selectedCjCatId)}`,
            expressMethod: 'GET',
            idToken,
          })
        );

        pagesFetched += 1;
        apiPointsEstimated += 50;
        totalRecords = Number.isFinite(pageRes.totalRecords) ? pageRes.totalRecords : collected.length;
        totalPages = Number.isFinite(pageRes.totalPages) ? Math.max(1, pageRes.totalPages) : 1;

        for (const item of pageRes.items ?? []) {
          if (!item?.id || seen.has(item.id)) continue;
          seen.add(item.id);
          collected.push(item);
          if (collected.length >= maxCap) break;
        }

        setJobProgress({ done: pagesFetched, total: Math.min(totalPages, initialPlan.pagesToFetch.length) });
        if (!pageRes.items || pageRes.items.length === 0 || page >= totalPages) {
          break;
        }
        page += 1;
        await new Promise((r) => setTimeout(r, 1150)); // Respect CJ QPS=1
      }

      setDiscoveredItems(collected);
      setDiscoveredMeta({
        totalRecords,
        totalPages,
        pagesFetched,
        apiPointsEstimated,
        truncated: collected.length < totalRecords && numericQty === 'all',
        fetchedAtIso: new Date().toISOString(),
      });
      setItemResults({});
      setSelectedIds({});

      const checkpoint: BulkJobCheckpoint = {
        version: 1,
        skartCategoryId: selectedSkartCat,
        savedAtIso: new Date().toISOString(),
        targetQty: numericQty,
        totalPagesDiscovered: totalPages,
        lastCompletedPage: pagesFetched,
        discoveredProductIds: collected.map((c) => c.id),
        importedProductIds: [],
        skippedProductIds: [],
        failedProductIds: [],
        pricingConfig,
      };
      saveBulkCheckpoint(checkpoint);
      setSavedCheckpoint(checkpoint);

      await logCjCategorySyncEvent({
        operation: 'bulkFetchCategory',
        status: 'ok',
        message: `Discovered ${collected.length} unique CJ product(s) for ${selectedSkartCat} across ${pagesFetched} page(s) (est. ${apiPointsEstimated} API pts).`,
      }).catch(() => undefined);

      setJobMessage(
        collected.length === 0
          ? `CJ returned 0 products for this category mapping.`
          : `Discovered ${collected.length} unique CJ product(s) (${totalRecords} reported total by CJ).`
      );
      onNotify(`Fetched ${collected.length} CJ product(s) for ${selectedSkartCat}`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bulk CJ fetch failed.';
      setJobError(msg);
      onNotify(msg, 'error');
    } finally {
      jobLockRef.current = false;
      setActiveJob('');
      setIsPaused(false);
    }
  };

  const handleBulkImport = async (mode: 'selected' | 'eligible' | 'first100') => {
    if (jobLockRef.current) {
      onNotify('Another bulk job is already running.', 'info');
      return;
    }

    const targets = evaluatedRows
      .filter((row) => {
        if (mode === 'selected') return Boolean(selectedIds[row.item.id]);
        if (mode === 'eligible') return !row.existingProd && row.hasCategoryMapping;
        return !row.existingProd;
      })
      .slice(0, mode === 'first100' ? 100 : BULK_MAX_AUTO_ITEMS);

    if (targets.length === 0) {
      onNotify('No eligible unimported products match this action.', 'info');
      return;
    }

    jobLockRef.current = true;
    stopFlagRef.current = false;
    pauseFlagRef.current = false;
    setIsPaused(false);
    setActiveJob('importing');
    setJobError('');
    setJobProgress({ done: 0, total: targets.length });
    setJobMessage(`Importing ${targets.length} product(s) sequentially as DRAFT…`);

    let importedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Verified admin sign-in required.');

      await runControlledBatch(targets, {
        batchSize: 1, // Strict QPS=1 sequential import to protect CJ rate limit
        delayBetweenItemsMs: 400,
        shouldStop: () => stopFlagRef.current,
        waitIfPaused,
        onItem: async (row, idx) => {
          setJobProgress({ done: idx, total: targets.length });
          setJobMessage(`Importing ${idx + 1}/${targets.length}: ${row.item.nameEn.slice(0, 48)}…`);

          // Duplicate guard
          if (row.existingProd) {
            skippedCount += 1;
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
            setItemResults((prev) => ({
              ...prev,
              [row.item.id]: {
                status: 'NEEDS_CATEGORY_MAPPING',
                message: 'Unmapped CJ category — map in Phase 5A first.',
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
              maxImages: 4,
            });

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
              updateExisting: false,
            });

            if (!plan.ok) {
              if (plan.status === 'ALREADY_IMPORTED') skippedCount += 1;
              else failedCount += 1;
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
            } else {
              importedCount += 1;
            }
            setItemResults((prev) => ({
              ...prev,
              [row.item.id]: {
                status: saved.status,
                productId: saved.productId,
                message:
                  saved.status === 'ALREADY_IMPORTED'
                    ? 'Already imported in Firestore.'
                    : `Imported as DRAFT (${saved.variantsWritten} variant(s)).`,
              },
            }));
          } catch (itemErr) {
            failedCount += 1;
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

      await logCjCategorySyncEvent({
        operation: 'bulkImportBatch',
        status: failedCount > 0 ? 'warning' : 'ok',
        message: `Bulk import for ${selectedSkartCat}: ${importedCount} imported (DRAFT), ${skippedCount} skipped, ${failedCount} failed.`,
      }).catch(() => undefined);

      await onChanged();
      setJobMessage(`Done: ${importedCount} imported as DRAFT, ${skippedCount} skipped, ${failedCount} failed.`);
      onNotify(`Bulk import complete: ${importedCount} DRAFT, ${skippedCount} skipped, ${failedCount} failed`, failedCount > 0 ? 'info' : 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bulk import failed.';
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
    const targets = evaluatedRows.filter((r) => Boolean(r.existingProd) && r.computedPrice.valid);
    if (targets.length === 0) {
      onNotify('No imported products with valid cost/price calculation found.', 'info');
      return;
    }

    jobLockRef.current = true;
    setActiveJob('pricing');
    setJobError('');
    setJobProgress({ done: 0, total: targets.length });

    let updated = 0;
    try {
      for (let i = 0; i < targets.length; i += 1) {
        const row = targets[i];
        await updateProductSellingPrice(
          row.existingProd!.productId,
          row.effectiveSell,
          row.effectiveCompare
        );
        updated += 1;
        setJobProgress({ done: i + 1, total: targets.length });
      }
      await onChanged();
      setJobMessage(`Applied pricing to ${updated} imported product(s) (publication status unchanged).`);
      onNotify(`Updated pricing for ${updated} imported product(s)`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bulk pricing update failed.';
      setJobError(msg);
      onNotify(msg, 'error');
    } finally {
      jobLockRef.current = false;
      setActiveJob('');
    }
  };

  const handleBulkPublishAction = async (
    mode: 'publish_selected' | 'publish_eligible' | 'unpublish_selected'
  ) => {
    if (jobLockRef.current) return;
    const targets = evaluatedRows.filter((r) => {
      if (!r.existingProd) return false;
      if (mode === 'publish_selected') return Boolean(selectedIds[r.item.id]);
      if (mode === 'unpublish_selected') return Boolean(selectedIds[r.item.id]);
      return r.validation.eligible && r.publicationStatus !== 'PUBLISHED';
    });

    if (targets.length === 0) {
      onNotify(
        mode === 'publish_eligible'
          ? 'No products pass all 7 mandatory publish checks yet.'
          : 'Select at least one imported product first.',
        'info'
      );
      return;
    }

    jobLockRef.current = true;
    setActiveJob('publishing');
    setJobError('');
    setJobProgress({ done: 0, total: targets.length });

    let okCount = 0;
    let blockedCount = 0;

    try {
      for (let i = 0; i < targets.length; i += 1) {
        const row = targets[i];
        if (mode === 'unpublish_selected') {
          await updateProductPublicationStatus(row.existingProd!.productId, 'DRAFT', false);
          okCount += 1;
        } else {
          if (!row.validation.eligible) {
            blockedCount += 1;
          } else {
            await updateProductPublicationStatus(row.existingProd!.productId, 'PUBLISHED', true);
            okCount += 1;
          }
        }
        setJobProgress({ done: i + 1, total: targets.length });
      }
      await onChanged();
      const summary =
        mode === 'unpublish_selected'
          ? `Moved ${okCount} product(s) back to DRAFT.`
          : `Published ${okCount} verified product(s), blocked ${blockedCount} incomplete/unverified product(s).`;
      setJobMessage(summary);
      onNotify(summary, blockedCount > 0 ? 'info' : 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bulk publish action failed.';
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

  return (
    <section
      id="cj-bulk-import-panel"
      className="rounded-2xl border border-gray-200 bg-white p-5 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-heading text-base font-bold text-[#111827]">
            <Layers className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
            <span>Bulk Category Import &amp; Publishing</span>
          </h3>
          <p className="mt-1 text-xs text-gray-600">
            Discover, deduplicate, import as <strong>DRAFT</strong>, apply markup pricing, and publish only verified CJ products from a mapped SKART category.
          </p>
        </div>
        {activeJob && (
          <div className="flex items-center gap-2">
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
          </div>
        )}
      </div>

      {/* Category & Fetch Controls */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-gray-200 bg-[#F9FAFB] p-4 lg:grid-cols-12">
        <div className="lg:col-span-3">
          <label className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600">
            SKART Category
          </label>
          <select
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
          <label className="block text-[11px] font-semibold uppercase tracking-wide text-gray-600">
            Mapped CJ Category (Phase 5A)
          </label>
          <select
            value={selectedCjCatId}
            disabled={Boolean(activeJob) || mappedCjForSelected.length === 0}
            onChange={(e) => setSelectedCjCatId(e.target.value)}
            className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-[#111827] disabled:bg-gray-100"
          >
            {mappedCjForSelected.length === 0 ? (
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
        <div className="lg:col-span-5 flex flex-wrap items-end gap-2">
          <button
            type="button"
            disabled={Boolean(activeJob) || !selectedCjCatId}
            onClick={() => void handleBulkFetch(20)}
            className="rounded-lg bg-[#111827] px-3 py-2 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-50"
          >
            Fetch 20
          </button>
          <button
            type="button"
            disabled={Boolean(activeJob) || !selectedCjCatId}
            onClick={() => void handleBulkFetch(50)}
            className="rounded-lg bg-[#111827] px-3 py-2 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-50"
          >
            Fetch 50
          </button>
          <button
            type="button"
            disabled={Boolean(activeJob) || !selectedCjCatId}
            onClick={() => void handleBulkFetch(100)}
            className="rounded-lg bg-[#7C3AED] px-3 py-2 text-xs font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-50"
          >
            Fetch 100
          </button>
          <div className="flex items-center gap-1">
            <input
              type="number"
              min="1"
              max={BULK_MAX_AUTO_ITEMS}
              value={customQty}
              disabled={Boolean(activeJob)}
              onChange={(e) => setCustomQty(e.target.value)}
              aria-label="Custom fetch quantity"
              className="tabular-nums w-16 rounded-lg border border-gray-300 bg-white px-2 py-2 text-xs"
            />
            <button
              type="button"
              disabled={Boolean(activeJob) || !selectedCjCatId}
              onClick={() => void handleBulkFetch(Number(customQty) || 20)}
              className="rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs font-semibold text-[#111827] hover:bg-gray-50 disabled:opacity-50"
            >
              Custom
            </button>
          </div>
          <button
            type="button"
            disabled={Boolean(activeJob) || !selectedCjCatId}
            onClick={() => void handleBulkFetch('all')}
            className="rounded-lg border border-[#7C3AED] bg-[#F5F3FF] px-3 py-2 text-xs font-semibold text-[#7C3AED] hover:bg-purple-100 disabled:opacity-50"
          >
            Fetch All Available
          </button>
        </div>
      </div>

      {/* Resumable Checkpoint Notice */}
      {savedCheckpoint && !activeJob && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-900">
          <span>
            Saved checkpoint for <strong>{savedCheckpoint.skartCategoryId}</strong>:{' '}
            {savedCheckpoint.discoveredProductIds.length} item(s) discovered across{' '}
            {savedCheckpoint.lastCompletedPage}/{savedCheckpoint.totalPagesDiscovered} page(s).
          </span>
          <button
            type="button"
            onClick={() => {
              clearBulkCheckpoint(selectedSkartCat);
              setSavedCheckpoint(null);
            }}
            className="inline-flex items-center gap-1 rounded-md border border-indigo-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            Clear Checkpoint
          </button>
        </div>
      )}

      {/* Active Job / Error Banner */}
      {jobError && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{jobError}</span>
        </div>
      )}
      {(activeJob || jobMessage) && (
        <div className="rounded-xl border border-gray-200 bg-[#F9FAFB] px-4 py-3 text-xs text-[#111827]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold flex items-center gap-1.5">
              {activeJob && <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#7C3AED]" aria-hidden="true" />}
              <span>{jobMessage || `Running ${activeJob}…`}</span>
            </span>
            {jobProgress.total > 0 && (
              <span className="tabular-nums font-mono text-[11px] text-gray-600">
                {jobProgress.done}/{jobProgress.total}
              </span>
            )}
          </div>
          {jobProgress.total > 0 && (
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-gray-200">
              <div
                className="h-full rounded-full bg-[#7C3AED] transition-all"
                style={{ width: `${Math.min(100, Math.round((jobProgress.done / jobProgress.total) * 100))}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Progress Dashboard — All 10 Required Counters */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        {[
          { label: 'Total Discovered', value: progressSummary.totalDiscovered, tone: 'text-[#111827]' },
          { label: 'Successfully Imported', value: progressSummary.successfullyImported, tone: 'text-emerald-700' },
          { label: 'Already Imported', value: progressSummary.alreadyImported, tone: 'text-amber-700' },
          { label: 'Failed Imports', value: progressSummary.failedImports, tone: 'text-red-700' },
          { label: 'Missing Cat. Mapping', value: progressSummary.missingCategoryMappings, tone: 'text-orange-700' },
          { label: 'Invalid Product Data', value: progressSummary.invalidProductData, tone: 'text-red-700' },
          { label: 'Stock Unavailable', value: progressSummary.stockUnavailable, tone: 'text-slate-700' },
          { label: 'Shipping Unavailable', value: progressSummary.shippingUnavailable, tone: 'text-slate-700' },
          { label: 'Ready to Publish', value: progressSummary.readyToPublish, tone: 'text-[#7C3AED]' },
          { label: 'Published Products', value: progressSummary.publishedProducts, tone: 'text-emerald-700' },
        ].map((stat) => (
          <div key={stat.label} className="rounded-xl border border-gray-200 bg-white px-3 py-2.5">
            <p className="text-[11px] font-medium text-gray-500">{stat.label}</p>
            <p className={`tabular-nums mt-0.5 text-lg font-bold ${stat.tone}`}>{stat.value}</p>
          </div>
        ))}
      </div>

      {/* Bulk Pricing Configurator */}
      <div className="rounded-xl border border-purple-200 bg-[#F5F3FF]/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold text-[#111827]">
            Bulk Pricing Configurator (Admin Only — Supplier Cost Never Exposed)
          </p>
          <button
            type="button"
            disabled={Boolean(activeJob) || evaluatedRows.filter((r) => r.existingProd).length === 0}
            onClick={() => void handleApplyBulkPricingToImported()}
            className="inline-flex items-center gap-1 rounded-lg bg-[#7C3AED] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Apply Prices to Imported</span>
          </button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-6">
          <div>
            <label className="block text-[11px] font-semibold text-gray-700">Markup Mode</label>
            <select
              value={pricingConfig.mode}
              onChange={(e) => setPricingConfig({ ...pricingConfig, mode: e.target.value as BulkPricingMode })}
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="percentage">Percentage (%)</option>
              <option value="fixed">Fixed (₹)</option>
              <option value="manual">Manual Only</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-gray-700">USD → INR Rate</label>
            <input
              type="number"
              min="1"
              step="0.5"
              value={pricingConfig.usdToInrRate}
              onChange={(e) => setPricingConfig({ ...pricingConfig, usdToInrRate: Number(e.target.value) || 0 })}
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-gray-700">% Markup</label>
            <input
              type="number"
              min="0"
              disabled={pricingConfig.mode !== 'percentage'}
              value={pricingConfig.percentageMarkup}
              onChange={(e) => setPricingConfig({ ...pricingConfig, percentageMarkup: Number(e.target.value) || 0 })}
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-gray-100"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-gray-700">Fixed Markup (₹)</label>
            <input
              type="number"
              min="0"
              disabled={pricingConfig.mode !== 'fixed'}
              value={pricingConfig.fixedMarkupInr}
              onChange={(e) => setPricingConfig({ ...pricingConfig, fixedMarkupInr: Number(e.target.value) || 0 })}
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-gray-100"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-gray-700">MRP Buffer (%)</label>
            <input
              type="number"
              min="0"
              value={pricingConfig.compareAtBufferPct}
              onChange={(e) => setPricingConfig({ ...pricingConfig, compareAtBufferPct: Number(e.target.value) || 0 })}
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
          <label className="flex items-end gap-2 pb-1.5 text-xs font-medium text-[#111827]">
            <input
              type="checkbox"
              checked={pricingConfig.roundToNine}
              onChange={(e) => setPricingConfig({ ...pricingConfig, roundToNine: e.target.checked })}
              className="h-4 w-4 accent-[#7C3AED]"
            />
            <span>Round to ₹*9</span>
          </label>
        </div>
      </div>

      {/* Bulk Import & Publish Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-gray-200 pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={Boolean(activeJob) || selectedCount === 0}
            onClick={() => void handleBulkImport('selected')}
            className="inline-flex items-center gap-1 rounded-lg bg-[#111827] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import Selected ({selectedCount})</span>
          </button>
          <button
            type="button"
            disabled={Boolean(activeJob) || evaluatedRows.length === 0}
            onClick={() => void handleBulkImport('eligible')}
            className="inline-flex items-center gap-1 rounded-lg bg-[#111827] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import All Eligible</span>
          </button>
          <button
            type="button"
            disabled={Boolean(activeJob) || evaluatedRows.length === 0}
            onClick={() => void handleBulkImport('first100')}
            className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#111827] hover:bg-gray-50 disabled:opacity-50"
          >
            Import 100 Products
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={Boolean(activeJob) || selectedCount === 0}
            onClick={() => void handleBulkPublishAction('publish_selected')}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Publish Selected</span>
          </button>
          <button
            type="button"
            disabled={Boolean(activeJob) || progressSummary.readyToPublish === 0}
            onClick={() => void handleBulkPublishAction('publish_eligible')}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Publish All Eligible ({progressSummary.readyToPublish})</span>
          </button>
          <button
            type="button"
            disabled={Boolean(activeJob) || selectedCount === 0}
            onClick={() => void handleBulkPublishAction('unpublish_selected')}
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
          Select a mapped SKART category and click <strong>Fetch 20</strong>, <strong>Fetch 50</strong>, or <strong>Fetch 100</strong> to start a controlled bulk import batch.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-gray-200">
          <table className="w-full min-w-[920px] text-left text-xs">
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
                <th className="px-3 py-2.5">Cost (USD)</th>
                <th className="px-3 py-2.5">Selling / MRP (₹)</th>
                <th className="px-3 py-2.5">Stock / IN Shipping</th>
                <th className="px-3 py-2.5">Import / Pub Status</th>
                <th className="px-3 py-2.5">Publish Validation</th>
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
                            {row.item.id} · {row.mappedCat}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="tabular-nums px-3 py-2.5 font-medium text-[#111827]">
                      {row.supplierCostUsd !== null ? `$${row.supplierCostUsd.toFixed(2)}` : 'Missing'}
                      {row.computedPrice.baseCostInr !== null && (
                        <p className="text-[10px] text-gray-500">
                          ≈ {formatInr(Math.ceil(row.computedPrice.baseCostInr))}
                        </p>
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
                      {row.computedPrice.estimatedMarginPct !== null && (
                        <p className="mt-0.5 text-[10px] text-gray-500">
                          Est. margin: {row.computedPrice.estimatedMarginPct}%
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[11px]">
                      <p className={row.invStatus === 'IN_STOCK' || row.invStatus === 'LOW_STOCK' ? 'font-semibold text-emerald-700' : 'text-amber-700'}>
                        Stock: {row.invStatus}{row.verifiedStock !== null ? ` (${row.verifiedStock})` : ''}
                      </p>
                      <p className={row.shipStatus === 'SHIPPING_AVAILABLE' ? 'font-semibold text-emerald-700' : 'text-amber-700'}>
                        IN Ship: {row.shipStatus}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-[11px]">
                      <p className="font-semibold text-[#111827]">{row.importStatus}</p>
                      <p className={row.publicationStatus === 'PUBLISHED' ? 'text-emerald-700 font-semibold' : 'text-gray-500'}>
                        {row.publicationStatus ?? 'Not Saved'}
                      </p>
                      {row.resultMessage && (
                        <p className="mt-0.5 max-w-[180px] truncate text-[10px] text-gray-500" title={row.resultMessage}>
                          {row.resultMessage}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[11px]">
                      {row.validation.eligible ? (
                        <span className="font-semibold text-emerald-700">Ready to Publish</span>
                      ) : (
                        <span className="text-amber-800" title={row.validation.blockers.join(' • ')}>
                          Blocked: {row.validation.blockers[0]}
                          {row.validation.blockers.length > 1 ? ` (+${row.validation.blockers.length - 1})` : ''}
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
          Last fetch: {discoveredMeta.pagesFetched} page(s), {discoveredItems.length} unique item(s) loaded of {discoveredMeta.totalRecords} reported by CJ (est. {discoveredMeta.apiPointsEstimated} API pts){discoveredMeta.truncated ? ' — capped at safety limit (1,000 items).' : '.'}
        </p>
      )}
    </section>
  );
}
