import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FileEdit,
  ImagePlus,
  Pencil,
  Plus,
  Rocket,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  bulkPublishAdminProducts,
  deleteAdminProduct,
  saveAdminProduct,
  toggleAdminProductActive,
  updateProductPublicationStatus,
  updateProductVariantAdmin,
  type BulkPublishExecutionResult,
} from '../../services/adminService';
import {
  computeLandedPricingBreakdown,
  formatInrWithDecimals,
  formatUsd,
  isValidExchangeRate,
} from '../../services/currencyConversionService';
import { uploadCatalogImage, validateImageFileForUpload } from '../../services/storageService';
import {
  evaluateProductPublishReadiness,
  type ProductPublicationStatus,
} from '../../services/suppliers/cjProductImport';
import type {
  AdminCategoryRecord,
  AdminProductImage,
  AdminProductRecord,
  AdminProductVariantRecord,
  AdminSupplierProductRecord,
  AdminSupplierRecord,
} from '../../types/admin';
import {
  DEFAULT_CATEGORIES_SEED,
  isSafeHttpUrl,
  slugifyText,
} from '../../utils/adminMetrics';
import {
  evaluateProductForBulkPublish,
  getEffectiveProductPublicationStatus,
  planBulkPublish,
  type BulkPublishPlan,
  type BulkPublishScope,
  type ProductPublishEvaluation,
} from '../../utils/bulkProductPublishing';
import { formatInr, getDiscountPercentage } from '../../utils/commerce';
import {
  calculateRuleBasedPrice,
  calculateVariantPricingBreakdown,
  isProductManualPriceLocked,
  loadAdminPricingRules,
  resolveEffectiveCategoryRule,
  subscribeAdminPricingRules,
  type AdminPricingRulesState,
} from '../../utils/pricingRules';
import { AdminConfirmDialog } from './AdminConfirmDialog';

interface AdminProductsProps {
  products: AdminProductRecord[];
  productVariants: AdminProductVariantRecord[];
  supplierProducts: AdminSupplierProductRecord[];
  categories: AdminCategoryRecord[];
  suppliers: AdminSupplierRecord[];
  onChanged: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

interface ProductFormState {
  productId: string;
  name: string;
  brand: string;
  slug: string;
  categoryId: string;
  shortDescription: string;
  description: string;
  sellingPrice: string;
  compareAtPrice: string;
  stockQuantity: string;
  sizesText: string;
  colors: Array<{ name: string; hex: string }>;
  images: AdminProductImage[];
  supplierId: string;
  supplierRefLabel: string;
  codEligibleByProduct: boolean;
  supplierSupportsCod: boolean;
  isActive: boolean;
  publicationStatus: ProductPublicationStatus;
}

function createEmptyForm(defaultCategory: string, defaultSupplier: string): ProductFormState {
  return {
    productId: '',
    name: '',
    brand: 'SKART',
    slug: '',
    categoryId: defaultCategory,
    shortDescription: '',
    description: '',
    sellingPrice: '',
    compareAtPrice: '',
    stockQuantity: '10',
    sizesText: 'One Size',
    colors: [{ name: 'Black', hex: '#111827' }],
    images: [],
    supplierId: defaultSupplier,
    supplierRefLabel: 'SKART Partner Hub',
    codEligibleByProduct: false,
    supplierSupportsCod: false,
    isActive: true,
    publicationStatus: 'PUBLISHED',
  };
}

export function AdminProducts({
  products,
  productVariants,
  supplierProducts,
  categories,
  suppliers,
  onChanged,
  onNotify,
}: AdminProductsProps) {
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'hidden'>('all');
  const [pubFilter, setPubFilter] = useState<'all' | ProductPublicationStatus>('all');
  const [variantBusyId, setVariantBusyId] = useState<string | null>(null);
  const [pubBusyId, setPubBusyId] = useState<string | null>(null);

  // Bulk Product Publishing state
  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(() => new Set());
  const [bulkCategoryId, setBulkCategoryId] = useState<string>(
    () => categories[0]?.categoryId ?? DEFAULT_CATEGORIES_SEED[0].categoryId
  );
  const [showBlockedBreakdown, setShowBlockedBreakdown] = useState(false);
  const [confirmBulkPlan, setConfirmBulkPlan] = useState<BulkPublishPlan | null>(null);
  const [bulkPublishing, setBulkPublishing] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const [lastBulkResult, setLastBulkResult] = useState<{
    result: BulkPublishExecutionResult;
    blocked: ProductPublishEvaluation[];
    scopeLabel: string;
  } | null>(null);
  const bulkPublishLockRef = useRef(false);
  const selectAllCheckboxRef = useRef<HTMLInputElement | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ProductFormState>(() =>
    createEmptyForm(
      categories[0]?.categoryId ?? DEFAULT_CATEGORIES_SEED[0].categoryId,
      suppliers[0]?.supplierId ?? ''
    )
  );
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [newImageUrl, setNewImageUrl] = useState('');
  const [newColorName, setNewColorName] = useState('');
  const [pricingRules, setPricingRules] = useState<AdminPricingRulesState>(() =>
    loadAdminPricingRules()
  );

  useEffect(() => {
    return subscribeAdminPricingRules(setPricingRules);
  }, []);

  const fxRateValid = isValidExchangeRate(pricingRules.usdToInrRate);
  const [newColorHex, setNewColorHex] = useState('#7C3AED');

  const [deleteTarget, setDeleteTarget] = useState<AdminProductRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const categoryOptions = useMemo(
    () =>
      categories.length > 0
        ? categories
        : DEFAULT_CATEGORIES_SEED.map((c) => ({
            ...c,
            image: '',
            artworkKey: '',
            isActive: true,
            updatedAtIso: '',
          })),
    [categories]
  );

  const validCategoryIds = useMemo(() => {
    const activeIds = categoryOptions.filter((c) => c.isActive !== false).map((c) => c.categoryId);
    return new Set(activeIds);
  }, [categoryOptions]);

  const variantsByProductId = useMemo(() => {
    const map = new Map<string, AdminProductVariantRecord[]>();
    for (const v of productVariants) {
      const list = map.get(v.productId) ?? [];
      list.push(v);
      map.set(v.productId, list);
    }
    return map;
  }, [productVariants]);

  const supplierProductBySkartId = useMemo(() => {
    const map = new Map<string, AdminSupplierProductRecord>();
    for (const sp of supplierProducts) {
      const key = sp.skartProductId || sp.productId;
      if (key && !map.has(key)) map.set(key, sp);
    }
    return map;
  }, [supplierProducts]);

  const effectiveBulkCategoryId =
    catFilter !== 'all'
      ? catFilter
      : categoryOptions.some((c) => c.categoryId === bulkCategoryId)
        ? bulkCategoryId
        : (categoryOptions[0]?.categoryId ?? '');

  const evalByProductId = useMemo(() => {
    const map = new Map<string, ProductPublishEvaluation>();
    const supplierLookupProvided = supplierProductBySkartId.size > 0;
    for (const p of products) {
      map.set(
        p.productId,
        evaluateProductForBulkPublish(p, variantsByProductId.get(p.productId) ?? [], {
          validCategoryIds,
          supplierProduct: supplierProductBySkartId.get(p.productId) ?? null,
          supplierLookupProvided,
        })
      );
    }
    return map;
  }, [products, variantsByProductId, supplierProductBySkartId, validCategoryIds]);

  const overallPublishPlan = useMemo(
    () =>
      planBulkPublish({
        products,
        variantsByProductId,
        supplierProductBySkartId,
        validCategoryIds,
        scope: 'all_eligible',
      }),
    [products, variantsByProductId, supplierProductBySkartId, validCategoryIds]
  );

  const selectedPublishPlan = useMemo(
    () =>
      planBulkPublish({
        products,
        variantsByProductId,
        supplierProductBySkartId,
        validCategoryIds,
        scope: 'selected',
        selectedIds: selectedProductIds,
      }),
    [products, variantsByProductId, supplierProductBySkartId, validCategoryIds, selectedProductIds]
  );

  const categoryPublishPlan = useMemo(
    () =>
      planBulkPublish({
        products,
        variantsByProductId,
        supplierProductBySkartId,
        validCategoryIds,
        scope: 'category_eligible',
        categoryId: effectiveBulkCategoryId,
      }),
    [products, variantsByProductId, supplierProductBySkartId, validCategoryIds, effectiveBulkCategoryId]
  );

  // Clean up stale selections if products are deleted
  useEffect(() => {
    setSelectedProductIds((prev) => {
      if (prev.size === 0) return prev;
      const existing = new Set(products.map((p) => p.productId));
      const next = new Set<string>();
      for (const id of prev) {
        if (existing.has(id)) next.add(id);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [products]);

  const editingProduct = useMemo(
    () => (editingId ? products.find((p) => p.productId === editingId) ?? null : null),
    [editingId, products]
  );

  const editingVariants = useMemo(
    () => (editingId ? variantsByProductId.get(editingId) ?? [] : []),
    [editingId, variantsByProductId]
  );

  const editingSupplierProduct = useMemo(
    () => (editingId ? supplierProductBySkartId.get(editingId) ?? null : null),
    [editingId, supplierProductBySkartId]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (catFilter !== 'all' && p.categoryId !== catFilter) return false;
      if (statusFilter === 'active' && !p.isActive) return false;
      if (statusFilter === 'hidden' && p.isActive) return false;
      if (pubFilter !== 'all' && getEffectiveProductPublicationStatus(p) !== pubFilter) return false;
      if (!q) return true;
      return `${p.name} ${p.brand} ${p.productId} ${p.categoryId} ${p.supplierProductId ?? ''} ${p.supplierSKU ?? ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [products, search, catFilter, statusFilter, pubFilter]);

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((p) => selectedProductIds.has(p.productId));
  const someFilteredSelected =
    filtered.some((p) => selectedProductIds.has(p.productId)) && !allFilteredSelected;

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = someFilteredSelected;
    }
  }, [someFilteredSelected]);

  const handleToggleSelectAllFiltered = () => {
    setSelectedProductIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const p of filtered) next.delete(p.productId);
      } else {
        for (const p of filtered) next.add(p.productId);
      }
      return next;
    });
  };

  const handleToggleRowSelection = (productId: string) => {
    setSelectedProductIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) {
        next.delete(productId);
      } else {
        next.add(productId);
      }
      return next;
    });
  };

  const handleSelectAllEligible = () => {
    const next = new Set<string>();
    for (const item of overallPublishPlan.eligibleToPublish) {
      next.add(item.productId);
    }
    setSelectedProductIds(next);
  };

  const handleOpenBulkConfirm = (scope: BulkPublishScope) => {
    if (bulkPublishLockRef.current || bulkPublishing) return;
    const plan =
      scope === 'all_eligible'
        ? overallPublishPlan
        : scope === 'selected'
          ? selectedPublishPlan
          : categoryPublishPlan;

    if (scope === 'selected' && selectedProductIds.size === 0) {
      onNotify('Select at least one product before publishing selected items.', 'info');
      return;
    }

    if (plan.eligibleToPublish.length === 0) {
      if (plan.blocked.length > 0) {
        setShowBlockedBreakdown(true);
        setLastBulkResult({
          result: {
            requestedCount: 0,
            publishedIds: [],
            failed: [],
            batchCount: 0,
            unauthorized: false,
          },
          blocked: plan.blocked,
          scopeLabel:
            scope === 'selected'
              ? 'Selected Products'
              : scope === 'category_eligible'
                ? `Category (${categoryOptions.find((c) => c.categoryId === effectiveBulkCategoryId)?.name ?? effectiveBulkCategoryId})`
                : 'All Saved Products',
        });
        onNotify(
          `0 eligible products to publish. ${plan.blocked.length} product(s) are blocked — review reasons below.`,
          'error'
        );
      } else {
        onNotify('All scoped products are already published or no unpublished drafts exist.', 'info');
      }
      return;
    }

    setConfirmBulkPlan(plan);
  };

  const handleConfirmBulkPublish = async () => {
    if (!confirmBulkPlan || bulkPublishLockRef.current || bulkPublishing) return;
    if (confirmBulkPlan.eligibleToPublish.length === 0) {
      setConfirmBulkPlan(null);
      return;
    }

    bulkPublishLockRef.current = true;
    setBulkPublishing(true);
    setBulkProgress({ done: 0, total: confirmBulkPlan.eligibleToPublish.length });

    const scopeLabel =
      confirmBulkPlan.scope === 'selected'
        ? 'Selected Products'
        : confirmBulkPlan.scope === 'category_eligible'
          ? `Category: ${categoryOptions.find((c) => c.categoryId === confirmBulkPlan.targetCategoryId)?.name ?? confirmBulkPlan.targetCategoryId ?? ''}`
          : 'All Eligible Products';

    try {
      const execResult = await bulkPublishAdminProducts(
        confirmBulkPlan.eligibleToPublish.map((p) => ({
          productId: p.productId,
          name: p.name,
        })),
        {
          onProgress: (done, total) => setBulkProgress({ done, total }),
        }
      );

      setLastBulkResult({
        result: execResult,
        blocked: confirmBulkPlan.blocked,
        scopeLabel,
      });

      if (confirmBulkPlan.blocked.length > 0) {
        setShowBlockedBreakdown(true);
      }

      if (execResult.publishedIds.length > 0) {
        setSelectedProductIds((prev) => {
          const next = new Set(prev);
          for (const id of execResult.publishedIds) next.delete(id);
          return next;
        });
        await onChanged();
      }

      if (execResult.unauthorized) {
        onNotify(
          `Unauthorized: ${execResult.abortedReason || 'Administrator permission denied.'}`,
          'error'
        );
      } else if (execResult.failed.length > 0) {
        onNotify(
          `Published ${execResult.publishedIds.length} product(s); ${execResult.failed.length} failed and ${confirmBulkPlan.blocked.length} blocked.`,
          'error'
        );
      } else {
        onNotify(
          `Published ${execResult.publishedIds.length} product(s) to the SKART storefront${confirmBulkPlan.blocked.length > 0 ? ` (${confirmBulkPlan.blocked.length} blocked product(s) excluded)` : ''}.`,
          'success'
        );
      }
      setConfirmBulkPlan(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bulk publishing failed.';
      onNotify(msg, 'error');
    } finally {
      bulkPublishLockRef.current = false;
      setBulkPublishing(false);
      setBulkProgress(null);
    }
  };

  const openCreate = () => {
    setEditingId(null);
    setForm(
      createEmptyForm(
        categoryOptions[0]?.categoryId ?? 'electronics',
        suppliers[0]?.supplierId ?? ''
      )
    );
    setFormError('');
    setNewImageUrl('');
    setModalOpen(true);
  };

  const openEdit = (p: AdminProductRecord) => {
    setEditingId(p.productId);
    setForm({
      productId: p.productId,
      name: p.name,
      brand: p.brand,
      slug: p.slug,
      categoryId: p.categoryId,
      shortDescription: p.shortDescription,
      description: p.description,
      sellingPrice: String(p.sellingPrice),
      compareAtPrice: String(p.compareAtPrice),
      stockQuantity: String(p.stockQuantity),
      sizesText: p.sizes.join(', '),
      colors: p.colors.length > 0 ? p.colors : [{ name: 'Black', hex: '#111827' }],
      images: p.images,
      supplierId: p.supplierId,
      supplierRefLabel: p.supplierRefLabel,
      codEligibleByProduct: p.codEligibleByProduct,
      supplierSupportsCod: p.supplierSupportsCod,
      isActive: p.isActive,
      publicationStatus: getEffectiveProductPublicationStatus(p),
    });
    setFormError('');
    setNewImageUrl('');
    setModalOpen(true);
  };

  const handleMultiImageUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setFormError('');
    setUploading(true);
    const entityId = editingId || slugifyText(form.name || `prd-${Date.now()}`);
    const added: AdminProductImage[] = [];

    try {
      for (const file of Array.from(files).slice(0, 6)) {
        const check = validateImageFileForUpload(file);
        if (!check.ok) {
          throw new Error(`${file.name}: ${check.error}`);
        }
        const uploaded = await uploadCatalogImage('products', entityId, file);
        added.push({
          id: `img_${Date.now()}_${added.length}`,
          type: 'photo',
          src: uploaded.downloadUrl,
          alt: form.name.trim() || file.name,
        });
      }
      setForm((prev) => ({ ...prev, images: [...prev.images, ...added].slice(0, 12) }));
      onNotify(`Uploaded ${added.length} image(s) to Firebase Storage`, 'success');
    } catch (err) {
      setFormError(
        err instanceof Error
          ? `${err.message} (Verify Firebase Storage rules are deployed in Firebase Console.)`
          : 'Image upload failed.'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleAddImageUrl = () => {
    const trimmed = newImageUrl.trim();
    if (!trimmed) return;
    if (!isSafeHttpUrl(trimmed)) {
      setFormError('Image URL must start with https://, http://, or /.');
      return;
    }
    setFormError('');
    setForm((prev) => ({
      ...prev,
      images: [
        ...prev.images,
        {
          id: `url_${Date.now()}`,
          type: 'photo' as const,
          src: trimmed,
          alt: prev.name.trim() || 'Product image',
        },
      ].slice(0, 12),
    }));
    setNewImageUrl('');
  };

  const handleAddColor = () => {
    const name = newColorName.trim();
    if (!name) return;
    setForm((prev) => ({
      ...prev,
      colors: [...prev.colors, { name, hex: newColorHex }].slice(0, 20),
    }));
    setNewColorName('');
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormError('');

    const sell = Number(form.sellingPrice);
    const compare = Number(form.compareAtPrice || form.sellingPrice);
    const stock = Number(form.stockQuantity);

    if (form.name.trim().length < 2) {
      setFormError('Product name must be at least 2 characters.');
      return;
    }
    if (!Number.isFinite(sell) || sell < 0) {
      setFormError('Enter a valid selling price (₹0 or greater for drafts).');
      return;
    }
    if (form.publicationStatus === 'PUBLISHED') {
      const readiness = evaluateProductPublishReadiness(
        {
          name: form.name,
          categoryId: form.categoryId,
          sellingPrice: sell,
          compareAtPrice: compare,
          images: form.images,
          supplierProductId: editingProduct?.supplierProductId,
        },
        editingVariants
      );
      if (!readiness.ready) {
        setFormError(readiness.blockers[0] ?? 'Complete required fields before publishing.');
        return;
      }
    }
    if (!Number.isFinite(compare) || compare < sell) {
      setFormError('Compare-at price must be greater than or equal to selling price.');
      return;
    }
    if (!Number.isFinite(stock) || stock < 0) {
      setFormError('Stock quantity must be 0 or greater.');
      return;
    }

    const sizes = form.sizesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const selectedSupplier = suppliers.find((s) => s.supplierId === form.supplierId);
    const effectiveIsActive =
      form.publicationStatus === 'PUBLISHED' ? form.isActive : false;

    setSaving(true);
    try {
      const productId =
        editingId || form.productId.trim() || `prd-${slugifyText(form.name)}-${Date.now().toString().slice(-4)}`;
      await saveAdminProduct(
        {
          productId,
          slug: slugifyText(form.slug || form.name),
          name: form.name.trim(),
          brand: form.brand.trim() || 'SKART',
          categoryId: form.categoryId,
          shortDescription: form.shortDescription.trim(),
          description: form.description.trim(),
          highlights: editingProduct?.highlights ?? [],
          images: form.images,
          sellingPrice: sell,
          compareAtPrice: compare,
          colors: form.colors.length > 0 ? form.colors : [{ name: 'Standard', hex: '#111827' }],
          sizes: sizes.length > 0 ? sizes : ['One Size'],
          variants: editingProduct?.variants ?? [],
          collections: editingProduct?.collections ?? [],
          inStock: stock > 0,
          stockQuantity: Math.round(stock),
          codEligibleByProduct: form.codEligibleByProduct,
          supplierSupportsCod: selectedSupplier ? selectedSupplier.supportsCod : form.supplierSupportsCod,
          supplierId: form.supplierId,
          supplierRefLabel: selectedSupplier ? selectedSupplier.supplierName : form.supplierRefLabel,
          fulfilmentTypeLabel: editingProduct?.fulfilmentTypeLabel ?? 'Managed Fulfilment',
          supportedShippingMethodIds: editingProduct?.supportedShippingMethodIds ?? ['ship-standard-ground'],
          returnWindowDays: editingProduct?.returnWindowDays ?? 7,
          estimatedDaysMin: editingProduct?.estimatedDaysMin ?? 3,
          estimatedDaysMax: editingProduct?.estimatedDaysMax ?? 6,
          shippingChargeInr: editingProduct?.shippingChargeInr ?? (sell >= 999 ? 0 : 79),
          freeDeliveryEligible: editingProduct?.freeDeliveryEligible ?? (sell >= 999),
          isDemoData: false,
          isActive: effectiveIsActive,
          publicationStatus: form.publicationStatus,
          rating: editingProduct?.rating ?? 0,
          reviewCount: editingProduct?.reviewCount ?? 0,
        },
        !editingId
      );
      setModalOpen(false);
      await onChanged();
      onNotify(editingId ? 'Product updated in Firestore' : 'Product added to Firestore', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save product.');
    } finally {
      setSaving(false);
    }
  };

  const handleSetPublicationStatus = async (
    p: AdminProductRecord,
    target: ProductPublicationStatus
  ) => {
    if (target === 'PUBLISHED') {
      const evaluation = evalByProductId.get(p.productId) ??
        evaluateProductForBulkPublish(p, variantsByProductId.get(p.productId) ?? [], {
          validCategoryIds,
          supplierProduct: supplierProductBySkartId.get(p.productId) ?? null,
          supplierLookupProvided: supplierProductBySkartId.size > 0,
        });
      if (evaluation.blockers.length > 0) {
        onNotify(`Cannot publish "${p.name}": ${evaluation.blockers[0]}`, 'error');
        return;
      }
    }
    setPubBusyId(p.productId);
    try {
      await updateProductPublicationStatus(p.productId, target, target === 'PUBLISHED');
      await onChanged();
      if (editingId === p.productId) {
        setForm((prev) => ({
          ...prev,
          publicationStatus: target,
          isActive: target === 'PUBLISHED',
        }));
      }
      onNotify(
        target === 'PUBLISHED'
          ? `"${p.name}" is now Published & visible on storefront`
          : target === 'DRAFT'
            ? `"${p.name}" moved back to Draft (hidden from storefront)`
            : `"${p.name}" archived (hidden from storefront)`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update publication status.', 'error');
    } finally {
      setPubBusyId(null);
    }
  };

  const handleToggleVariantActive = async (variant: AdminProductVariantRecord) => {
    setVariantBusyId(variant.variantId);
    try {
      await updateProductVariantAdmin(variant.variantId, { isActive: !variant.isActive });
      await onChanged();
      onNotify(
        `Variant ${variant.supplierSKU} ${!variant.isActive ? 'activated' : 'deactivated'}`,
        'info'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update variant.', 'error');
    } finally {
      setVariantBusyId(null);
    }
  };

  const handleToggleActive = async (p: AdminProductRecord) => {
    const pub = getEffectiveProductPublicationStatus(p);
    if (!p.isActive && pub !== 'PUBLISHED') {
      await handleSetPublicationStatus(p, 'PUBLISHED');
      return;
    }
    try {
      await toggleAdminProductActive(p.productId, !p.isActive);
      await onChanged();
      onNotify(`${p.name} is now ${!p.isActive ? 'active' : 'hidden'}`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update visibility.', 'error');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteAdminProduct(deleteTarget.productId);
      setDeleteTarget(null);
      await onChanged();
      onNotify('Product permanently deleted from Firestore', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete product.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const [removingLegacyDemo, setRemovingLegacyDemo] = useState(false);

  const legacySeededDemoProducts = useMemo(
    () =>
      products.filter(
        (p) =>
          p.isDemoData === true &&
          !p.supplierProductId &&
          !supplierProductBySkartId.has(p.productId)
      ),
    [products, supplierProductBySkartId]
  );

  const handleRemoveVerifiedDemoProducts = async () => {
    if (legacySeededDemoProducts.length === 0) return;
    setRemovingLegacyDemo(true);
    let removed = 0;
    try {
      for (const item of legacySeededDemoProducts) {
        await deleteAdminProduct(item.productId);
        removed += 1;
      }
      await onChanged();
      onNotify(`Removed ${removed} verified legacy seeded demo product(s) from Firestore`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to complete legacy demo cleanup.',
        'error'
      );
    } finally {
      setRemovingLegacyDemo(false);
    }
  };

  return (
    <div className="space-y-6">
      {legacySeededDemoProducts.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold">
                {legacySeededDemoProducts.length} legacy seeded demo product record(s) found in Firestore
              </p>
              <p className="mt-0.5 text-amber-900">
                These records have <code className="font-mono">isDemoData: true</code> and no supplier link. Genuine products, supplier imports, orders, and category mappings are preserved. IDs:{' '}
                <span className="font-mono">
                  {legacySeededDemoProducts.slice(0, 6).map((p) => p.productId).join(', ')}
                  {legacySeededDemoProducts.length > 6 ? ` (+${legacySeededDemoProducts.length - 6} more)` : ''}
                </span>
              </p>
            </div>
            <button
              type="button"
              disabled={removingLegacyDemo}
              onClick={() => void handleRemoveVerifiedDemoProducts()}
              className="rounded-lg bg-amber-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-950 disabled:opacity-60"
            >
              {removingLegacyDemo ? 'Removing…' : 'Delete Verified Demo Records'}
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold text-[#111827]">Product Management</h1>
          <p className="mt-1 text-sm text-gray-600">
            Create, edit, bulk-publish, hide, or delete products, variants, and Storage images.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={bulkPublishing || overallPublishPlan.summary.eligibleCount === 0}
            onClick={() => handleOpenBulkConfirm('all_eligible')}
            data-testid="publish-all-eligible-btn"
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Rocket className="h-4 w-4" aria-hidden="true" />
            <span>
              Publish All Eligible Products ({overallPublishPlan.summary.eligibleCount})
            </span>
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 rounded-lg bg-[#7C3AED] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#6D28D9]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add Product</span>
          </button>
        </div>
      </div>

      {/* Bulk Publishing Toolbar & Readiness Summary */}
      <section
        aria-label="Bulk Product Publishing"
        className="rounded-2xl border border-gray-200 bg-white p-4 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-md bg-gray-100 px-2.5 py-1 font-semibold text-[#111827]">
              Total: {products.length}
            </span>
            <span
              data-testid="bulk-selected-count"
              className="rounded-md bg-[#F5F3FF] px-2.5 py-1 font-semibold text-[#7C3AED]"
            >
              Selected: {selectedProductIds.size}
            </span>
            <span
              data-testid="bulk-eligible-count"
              className="rounded-md bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700"
            >
              Eligible to Publish: {overallPublishPlan.summary.eligibleCount}
            </span>
            <span
              data-testid="bulk-blocked-count"
              className="rounded-md bg-amber-50 px-2.5 py-1 font-semibold text-amber-800"
            >
              Blocked: {overallPublishPlan.summary.blockedCount}
            </span>
            <span className="rounded-md bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
              Already Published: {overallPublishPlan.summary.alreadyPublishedCount}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={bulkPublishing || overallPublishPlan.summary.eligibleCount === 0}
              onClick={handleSelectAllEligible}
              className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#111827] hover:bg-gray-50 disabled:opacity-50"
            >
              Select All Eligible
            </button>
            {selectedProductIds.size > 0 && (
              <button
                type="button"
                disabled={bulkPublishing}
                onClick={() => setSelectedProductIds(new Set())}
                className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-50"
              >
                Clear ({selectedProductIds.size})
              </button>
            )}
            {overallPublishPlan.summary.blockedCount > 0 && (
              <button
                type="button"
                onClick={() => setShowBlockedBreakdown((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Blocked Reasons ({overallPublishPlan.summary.blockedCount})</span>
                {showBlockedBreakdown ? (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 border-t border-gray-100 pt-3">
          <button
            type="button"
            disabled={bulkPublishing || selectedProductIds.size === 0}
            onClick={() => handleOpenBulkConfirm('selected')}
            data-testid="publish-selected-btn"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#7C3AED] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#6D28D9] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              Publish Selected ({selectedPublishPlan.summary.eligibleCount} eligible
              {selectedPublishPlan.summary.blockedCount > 0
                ? `, ${selectedPublishPlan.summary.blockedCount} blocked`
                : ''}
              )
            </span>
          </button>

          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-[#F9FAFB] p-1.5">
            <label htmlFor="bulk-category-select" className="pl-1.5 text-xs font-semibold text-gray-600">
              Category:
            </label>
            <select
              id="bulk-category-select"
              value={effectiveBulkCategoryId}
              disabled={bulkPublishing}
              onChange={(e) => {
                setBulkCategoryId(e.target.value);
                if (catFilter !== 'all') setCatFilter(e.target.value);
              }}
              className="rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-[#111827]"
            >
              {categoryOptions.map((c) => (
                <option key={c.categoryId} value={c.categoryId}>
                  {c.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={bulkPublishing || !effectiveBulkCategoryId}
              onClick={() => handleOpenBulkConfirm('category_eligible')}
              data-testid="publish-category-btn"
              className="inline-flex items-center gap-1.5 rounded-md bg-[#111827] px-3 py-1.5 text-xs font-semibold text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span>
                Publish Eligible in Category ({categoryPublishPlan.summary.eligibleCount})
              </span>
            </button>
          </div>

          {bulkProgress && (
            <span className="ml-auto text-xs font-semibold text-[#7C3AED]">
              Publishing {bulkProgress.done} / {bulkProgress.total}…
            </span>
          )}
        </div>

        {/* Post-Publish Result Summary */}
        {lastBulkResult && (
          <div
            role="status"
            className={`rounded-xl border p-3.5 text-xs ${
              lastBulkResult.result.unauthorized || lastBulkResult.result.failed.length > 0
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-emerald-200 bg-emerald-50 text-emerald-950'
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <p className="font-semibold">
                  Bulk Publish Summary ({lastBulkResult.scopeLabel}):{' '}
                  {lastBulkResult.result.publishedIds.length} published in{' '}
                  {lastBulkResult.result.batchCount} batch(es)
                  {lastBulkResult.blocked.length > 0
                    ? ` · ${lastBulkResult.blocked.length} blocked`
                    : ''}
                  {lastBulkResult.result.failed.length > 0
                    ? ` · ${lastBulkResult.result.failed.length} failed`
                    : ''}
                </p>
                {lastBulkResult.result.abortedReason && (
                  <p className="font-medium text-red-800">
                    Authorization Error: {lastBulkResult.result.abortedReason}
                  </p>
                )}
                {lastBulkResult.result.failed.length > 0 && (
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-red-800">
                    {lastBulkResult.result.failed.map((f) => (
                      <li key={f.productId}>
                        <span className="font-semibold">{f.name}:</span> {f.error}
                      </li>
                    ))}
                  </ul>
                )}
                {lastBulkResult.result.publishedIds.length > 0 && (
                  <p className="pt-0.5">
                    Published items are live on the storefront (
                    <a
                      href="/products"
                      className="font-semibold underline hover:text-emerald-800"
                    >
                      View Storefront Catalogue
                    </a>
                    ).
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setLastBulkResult(null)}
                aria-label="Dismiss publish summary"
                className="rounded p-1 hover:bg-black/5"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Blocked Products Reasons Breakdown (Never Silently Skipped) */}
        {showBlockedBreakdown && overallPublishPlan.blocked.length > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-950">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold">
                Blocked Products ({overallPublishPlan.blocked.length}) — Not Eligible for Publishing
              </p>
              <button
                type="button"
                onClick={() => setShowBlockedBreakdown(false)}
                className="text-[11px] font-semibold underline"
              >
                Hide
              </button>
            </div>
            <ul className="mt-2 max-h-48 space-y-1.5 overflow-y-auto pr-1">
              {overallPublishPlan.blocked.map((b) => (
                <li
                  key={b.productId}
                  className="rounded-lg border border-amber-200/80 bg-white px-3 py-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#111827]">{b.name}</span>
                    <span className="font-mono text-[11px] text-gray-500">
                      {b.categoryId || 'no-category'} · {b.publicationStatus}
                    </span>
                  </div>
                  <p className="mt-0.5 text-amber-900">{b.blockers.join(' • ')}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-gray-200 bg-white p-4">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, brand, or ID..."
            className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm focus:border-[#7C3AED] focus:outline-none"
          />
        </div>
        <select
          value={catFilter}
          onChange={(e) => {
            const next = e.target.value;
            setCatFilter(next);
            if (next !== 'all') setBulkCategoryId(next);
          }}
          className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-[#111827]"
          aria-label="Filter by category"
        >
          <option value="all">All Categories</option>
          {categoryOptions.map((c) => (
            <option key={c.categoryId} value={c.categoryId}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          value={pubFilter}
          onChange={(e) => setPubFilter(e.target.value as 'all' | ProductPublicationStatus)}
          className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-[#111827]"
          aria-label="Filter by publication status"
        >
          <option value="all">All Publication States</option>
          <option value="DRAFT">Draft (Unpublished)</option>
          <option value="PUBLISHED">Published</option>
          <option value="ARCHIVED">Archived</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'hidden')}
          className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-[#111827]"
          aria-label="Filter by visibility"
        >
          <option value="all">All Visibility</option>
          <option value="active">Active</option>
          <option value="hidden">Hidden / Inactive</option>
        </select>
      </div>

      {/* Responsive Table */}
      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-gray-700">
              {products.length === 0
                ? 'No products saved in Firestore yet.'
                : 'No products match your search or filters.'}
            </p>
            <p className="mt-1 text-xs text-gray-500">
              Click “Add Product” to create your first Firestore product record.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[840px] text-left text-sm">
              <thead className="border-b border-gray-200 bg-[#F9FAFB] text-xs font-semibold uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="w-10 px-4 py-3">
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        ref={selectAllCheckboxRef}
                        type="checkbox"
                        checked={allFilteredSelected}
                        disabled={bulkPublishing || filtered.length === 0}
                        onChange={handleToggleSelectAllFiltered}
                        aria-label="Select All"
                        data-testid="select-all-products"
                        className="h-4 w-4 rounded border-gray-300 accent-[#7C3AED]"
                      />
                    </label>
                  </th>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Selling / MRP</th>
                  <th className="px-4 py-3">Stock</th>
                  <th className="px-4 py-3">COD Flag</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((p) => {
                  const thumb = p.images.find((m) => m.src)?.src;
                  const pubStatus = getEffectiveProductPublicationStatus(p);
                  const linkedVariants = variantsByProductId.get(p.productId) ?? [];
                  const sp = supplierProductBySkartId.get(p.productId);
                  const pubBusy = pubBusyId === p.productId;
                  const evalResult = evalByProductId.get(p.productId);
                  const isChecked = selectedProductIds.has(p.productId);
                  return (
                    <tr
                      key={p.productId}
                      className={isChecked ? 'bg-[#F5F3FF]/45' : 'hover:bg-[#F9FAFB]'}
                    >
                      <td className="px-4 py-3 align-middle">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          disabled={bulkPublishing}
                          onChange={() => handleToggleRowSelection(p.productId)}
                          aria-label={`Select ${p.name}`}
                          className="h-4 w-4 cursor-pointer rounded border-gray-300 accent-[#7C3AED]"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {thumb ? (
                            <img
                              src={thumb}
                              alt={p.name}
                              className="h-11 w-11 rounded-lg border border-gray-200 object-cover"
                            />
                          ) : (
                            <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#F3F4F6] text-[10px] font-semibold text-gray-500">
                              IMG
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-[#111827]">{p.name}</p>
                            <p className="truncate text-xs text-gray-500">
                              {p.brand} · {p.images.length} image(s)
                              {linkedVariants.length > 0 ? ` · ${linkedVariants.length} variant(s)` : ''}
                            </p>
                            {(p.supplierProductId || sp?.externalProductId) && (
                              <p className="truncate text-[11px] text-[#7C3AED]">
                                Supplier Ref: {p.supplierProductId || sp?.externalProductId}
                                {p.importStatus ? ` · ${p.importStatus}` : ''}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs font-medium text-gray-700">{p.categoryId}</td>
                      <td className="tabular-nums px-4 py-3">
                        {p.sellingPrice > 0 ? (
                          <>
                            <span className="font-semibold text-[#111827]">{formatInr(p.sellingPrice)}</span>
                            {p.compareAtPrice > p.sellingPrice && (
                              <span className="ml-1.5 text-xs text-gray-400 line-through">
                                {formatInr(p.compareAtPrice)}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="text-xs font-semibold text-amber-700">Set Price (₹0)</span>
                        )}
                        {sp && sp.supplierCost > 0 && (() => {
                          const catRule = resolveEffectiveCategoryRule(pricingRules, p.categoryId).rule;
                          const rowBd = computeLandedPricingBreakdown({
                            supplierCost: sp.supplierCost,
                            supplierCurrency: sp.wholesaleCurrency,
                            usdToInrRate: fxRateValid ? pricingRules.usdToInrRate : null,
                            fallbackShippingCostInr: catRule.shippingCostInr,
                            otherCostsInr: catRule.otherCostsInr,
                            sellingPriceInr: p.sellingPrice,
                          });
                          if (!rowBd.fxRateValid && sp.wholesaleCurrency === 'USD') {
                            return (
                              <p className="mt-0.5 text-[11px] font-medium text-red-600">
                                {formatUsd(sp.supplierCost)} · FX rate required
                              </p>
                            );
                          }
                          return (
                            <p className="mt-0.5 text-[11px] text-gray-500">
                              {sp.wholesaleCurrency === 'USD' ? `${formatUsd(sp.supplierCost)} → ` : ''}
                              Cost {formatInrWithDecimals(rowBd.convertedSupplierCostInr)} · Landed{' '}
                              {formatInrWithDecimals(rowBd.totalLandedCostInr)}
                              {rowBd.estimatedGrossProfitInr !== null && (
                                <span
                                  className={
                                    rowBd.estimatedGrossProfitInr < 0
                                      ? ' font-semibold text-red-600'
                                      : ' font-semibold text-emerald-700'
                                  }
                                >
                                  {' '}
                                  · Profit {formatInrWithDecimals(rowBd.estimatedGrossProfitInr)}
                                </span>
                              )}
                            </p>
                          );
                        })()}
                      </td>
                      <td className="tabular-nums px-4 py-3 text-xs font-semibold text-[#111827]">
                        {p.stockQuantity}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <span
                          className={
                            p.codEligibleByProduct ? 'font-semibold text-emerald-700' : 'text-gray-500'
                          }
                        >
                          {p.codEligibleByProduct ? 'Allowed' : 'Prepaid only'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="space-y-0.5">
                          <span
                            className={`inline-block font-semibold ${
                              pubStatus === 'PUBLISHED'
                                ? 'text-emerald-700'
                                : pubStatus === 'DRAFT'
                                  ? 'text-amber-700'
                                  : 'text-gray-500'
                            }`}
                          >
                            {pubStatus}
                          </span>
                          <p className="text-[11px] text-gray-500">
                            {p.isActive && pubStatus === 'PUBLISHED' ? 'Visible in Store' : 'Hidden'}
                          </p>
                          {evalResult && !evalResult.alreadyPublished && (
                            <p
                              title={evalResult.blockers.join(' • ')}
                              className={`max-w-[180px] truncate text-[11px] font-medium ${
                                evalResult.eligible ? 'text-emerald-700' : 'text-amber-700'
                              }`}
                            >
                              {evalResult.eligible
                                ? 'Ready to publish'
                                : `Blocked: ${evalResult.blockers[0]}`}
                            </p>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          {pubStatus !== 'PUBLISHED' && (
                            <button
                              type="button"
                              disabled={pubBusy || bulkPublishing}
                              onClick={() => void handleSetPublicationStatus(p, 'PUBLISHED')}
                              title="Publish product to storefront"
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Publish</span>
                            </button>
                          )}
                          {pubStatus !== 'ARCHIVED' && (
                            <button
                              type="button"
                              disabled={pubBusy || bulkPublishing}
                              onClick={() => void handleSetPublicationStatus(p, 'ARCHIVED')}
                              title="Archive product"
                              className="rounded-lg p-1.5 text-gray-600 hover:bg-gray-100 hover:text-[#111827] disabled:opacity-50"
                            >
                              <Archive className="h-4 w-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={bulkPublishing}
                            onClick={() => void handleToggleActive(p)}
                            title={p.isActive ? 'Hide product' : 'Activate product'}
                            className="rounded-lg p-1.5 text-gray-600 hover:bg-gray-100 hover:text-[#111827] disabled:opacity-50"
                          >
                            {p.isActive ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                          <button
                            type="button"
                            disabled={bulkPublishing}
                            onClick={() => openEdit(p)}
                            title="Edit product"
                            className="rounded-lg p-1.5 text-[#7C3AED] hover:bg-[#F5F3FF] disabled:opacity-50"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            disabled={bulkPublishing}
                            onClick={() => setDeleteTarget(p)}
                            title="Delete product"
                            className="rounded-lg p-1.5 text-red-600 hover:bg-red-50 disabled:opacity-50"
                          >
                            <Trash2 className="h-4 w-4" />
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

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 py-8"
        >
          <div className="w-full max-w-3xl rounded-2xl border border-gray-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
              <h2 className="font-heading text-lg font-bold text-[#111827]">
                {editingId ? 'Edit Product' : 'Add New Product'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-[#111827]"
                aria-label="Close modal"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSave(e)} className="space-y-5 p-6">
              {formError && (
                <p role="alert" className="rounded-lg bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                  {formError}
                </p>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Product Name *</label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-[#7C3AED] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Brand</label>
                  <input
                    value={form.brand}
                    onChange={(e) => setForm({ ...form, brand: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-[#7C3AED] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Category</label>
                  <select
                    value={form.categoryId}
                    onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                  >
                    {categoryOptions.map((c) => (
                      <option key={c.categoryId} value={c.categoryId}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Assigned Supplier</label>
                  <select
                    value={form.supplierId}
                    onChange={(e) => setForm({ ...form, supplierId: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Unassigned / Manual</option>
                    {suppliers.map((s) => (
                      <option key={s.supplierId} value={s.supplierId}>
                        {s.supplierName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">
                    Selling Price (₹) {form.publicationStatus === 'PUBLISHED' ? '*' : '(0 allowed while Draft)'}
                  </label>
                  <input
                    required={form.publicationStatus === 'PUBLISHED'}
                    type="number"
                    min={form.publicationStatus === 'PUBLISHED' ? '1' : '0'}
                    step="0.01"
                    value={form.sellingPrice}
                    onChange={(e) => setForm({ ...form, sellingPrice: e.target.value })}
                    className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-[#7C3AED] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Compare-At Price / MRP (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.compareAtPrice}
                    onChange={(e) => setForm({ ...form, compareAtPrice: e.target.value })}
                    className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-[#7C3AED] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Publication Status</label>
                  <select
                    value={form.publicationStatus}
                    onChange={(e) => {
                      const nextStatus = e.target.value as ProductPublicationStatus;
                      setForm({
                        ...form,
                        publicationStatus: nextStatus,
                        isActive: nextStatus === 'PUBLISHED' ? form.isActive : false,
                      });
                    }}
                    className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="DRAFT">Draft (Hidden from Storefront)</option>
                    <option value="PUBLISHED">Published (Eligible for Storefront)</option>
                    <option value="ARCHIVED">Archived (Hidden from Storefront)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Stock Quantity</label>
                  <input
                    type="number"
                    min="0"
                    value={form.stockQuantity}
                    onChange={(e) => setForm({ ...form, stockQuantity: e.target.value })}
                    className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-[#7C3AED] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Sizes (comma separated)</label>
                  <input
                    value={form.sizesText}
                    onChange={(e) => setForm({ ...form, sizesText: e.target.value })}
                    placeholder="S, M, L, XL"
                    className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-[#7C3AED] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#111827]">Short Description</label>
                <input
                  value={form.shortDescription}
                  onChange={(e) => setForm({ ...form, shortDescription: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#111827]">Full Description</label>
                <textarea
                  rows={3}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
              </div>

              {/* Colors */}
              <div className="rounded-xl border border-gray-200 p-4">
                <p className="text-xs font-semibold text-[#111827]">Color Variants</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {form.colors.map((c, idx) => (
                    <span
                      key={`${c.name}-${idx}`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-[#F9FAFB] px-2.5 py-1 text-xs font-medium text-[#111827]"
                    >
                      <span
                        className="h-3 w-3 rounded-full border border-gray-300"
                        style={{ backgroundColor: c.hex }}
                      />
                      {c.name}
                      <button
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            colors: prev.colors.filter((_, i) => i !== idx),
                          }))
                        }
                        className="text-gray-400 hover:text-red-600"
                        aria-label={`Remove ${c.name}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input
                    value={newColorName}
                    onChange={(e) => setNewColorName(e.target.value)}
                    placeholder="Color name (e.g. Purple)"
                    className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs focus:border-[#7C3AED] focus:outline-none"
                  />
                  <input
                    type="color"
                    value={newColorHex}
                    onChange={(e) => setNewColorHex(e.target.value)}
                    className="h-8 w-10 cursor-pointer rounded border border-gray-300"
                    aria-label="Color hex picker"
                  />
                  <button
                    type="button"
                    onClick={handleAddColor}
                    className="rounded-lg bg-[#111827] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#7C3AED]"
                  >
                    Add Color
                  </button>
                </div>
                <p className="mt-2 text-[11px] text-gray-500">
                  Generated variant combinations: {form.colors.length} color(s) ×{' '}
                  {form.sizesText.split(',').filter((s) => s.trim()).length || 1} size(s)
                </p>
              </div>

              {/* Multiple Product Images */}
              <div className="rounded-xl border border-gray-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#111827]">
                    Product Images ({form.images.length}/12)
                  </p>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#F5F3FF] px-3 py-1.5 text-xs font-semibold text-[#7C3AED] hover:bg-purple-100">
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{uploading ? 'Uploading…' : 'Upload Files'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/avif"
                      multiple
                      disabled={uploading}
                      onChange={(e) => void handleMultiImageUpload(e.target.files)}
                      className="sr-only"
                    />
                  </label>
                </div>

                <div className="mt-3 flex gap-2">
                  <input
                    value={newImageUrl}
                    onChange={(e) => setNewImageUrl(e.target.value)}
                    placeholder="Or paste safe https:// image URL"
                    className="flex-1 rounded-lg border border-gray-300 px-3 py-1.5 text-xs focus:border-[#7C3AED] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddImageUrl}
                    className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#111827] hover:bg-gray-50"
                  >
                    <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                    Add URL
                  </button>
                </div>

                {form.images.length > 0 && (
                  <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {form.images.map((img, idx) => (
                      <div
                        key={img.id || idx}
                        className="group relative aspect-square overflow-hidden rounded-lg border border-gray-200 bg-gray-100"
                      >
                        {img.src ? (
                          <img src={img.src} alt={img.alt} className="h-full w-full object-cover" />
                        ) : (
                          <div className="flex h-full items-center justify-center text-[10px] text-gray-500">
                            {img.artworkKey || 'Asset'}
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              images: prev.images.filter((_, i) => i !== idx),
                            }))
                          }
                          aria-label="Remove image"
                          className="absolute right-1 top-1 rounded-md bg-black/70 p-1 text-white opacity-90 hover:bg-red-600"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Admin-Only Supplier Cost, USD->INR Landed Breakdown & Margin Summary */}
              {editingSupplierProduct && (
                <div className="rounded-xl border border-purple-200 bg-[#F5F3FF]/60 p-4">
                  {(() => {
                    const sellNum = Number(form.sellingPrice) || 0;
                    const cmpNum = Number(form.compareAtPrice) || 0;
                    const discountPct = getDiscountPercentage(sellNum, cmpNum);
                    const catRule = resolveEffectiveCategoryRule(pricingRules, form.categoryId).rule;
                    const breakdown = computeLandedPricingBreakdown({
                      supplierCost: editingSupplierProduct.supplierCost,
                      supplierCurrency: editingSupplierProduct.wholesaleCurrency,
                      usdToInrRate: fxRateValid ? pricingRules.usdToInrRate : null,
                      fallbackShippingCostInr: catRule.shippingCostInr,
                      otherCostsInr: catRule.otherCostsInr,
                      sellingPriceInr: sellNum,
                    });
                    const isUsd = editingSupplierProduct.wholesaleCurrency === 'USD';
                    const isManualLocked = isProductManualPriceLocked(
                      editingProduct?.productId,
                      pricingRules
                    );
                    const ruleCalc = calculateRuleBasedPrice({
                      supplierCostUsd: isUsd ? editingSupplierProduct.supplierCost : null,
                      supplierCostInrDirect: !isUsd ? editingSupplierProduct.supplierCost : null,
                      categoryId: form.categoryId,
                      productId: editingProduct?.productId,
                      existingSellingPrice: sellNum > 0 ? sellNum : undefined,
                      existingCompareAtPrice: cmpNum > 0 ? cmpNum : undefined,
                      rules: pricingRules,
                    });

                    return (
                      <>
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <p className="text-xs font-semibold text-[#111827]">
                              Admin-Only Supplier Cost &amp; INR Landed Pricing Breakdown
                            </p>
                            <p className="mt-0.5 text-[11px] text-gray-600">
                              Never exposed on the customer storefront. FX Rate:{' '}
                              <span className="font-semibold text-[#111827]">
                                {fxRateValid ? `₹${pricingRules.usdToInrRate}/USD` : 'Not configured (Auto-pricing blocked)'}
                              </span>
                            </p>
                          </div>
                          {ruleCalc.valid && !isManualLocked && ruleCalc.sellingPrice > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setForm((prev) => ({
                                  ...prev,
                                  sellingPrice: String(ruleCalc.sellingPrice),
                                  compareAtPrice: String(ruleCalc.compareAtPrice),
                                }))
                              }
                              className="rounded-lg border border-[#7C3AED] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#7C3AED] hover:bg-[#7C3AED] hover:text-white"
                            >
                              Use Rule Price ({formatInr(ruleCalc.sellingPrice)})
                            </button>
                          )}
                        </div>

                        {breakdown.autoPricingBlocked && (
                          <div className="mt-2.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-medium text-red-800">
                            {breakdown.blockReason}
                          </div>
                        )}

                        <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                          <div className="rounded-lg border border-purple-100 bg-white p-2.5">
                            <p className="text-[11px] text-gray-500">Original Cost (USD)</p>
                            <p className="tabular-nums mt-0.5 font-bold text-[#111827]">
                              {isUsd ? formatUsd(editingSupplierProduct.supplierCost) : 'N/A (INR)'}
                            </p>
                          </div>
                          <div className="rounded-lg border border-purple-100 bg-white p-2.5">
                            <p className="text-[11px] text-gray-500">Converted Cost (INR)</p>
                            <p className="tabular-nums mt-0.5 font-bold text-[#111827]">
                              {formatInrWithDecimals(breakdown.convertedSupplierCostInr)}
                            </p>
                          </div>
                          <div className="rounded-lg border border-purple-100 bg-white p-2.5">
                            <p className="text-[11px] text-gray-500">Shipping Cost (INR)</p>
                            <p className="tabular-nums mt-0.5 font-bold text-[#111827]">
                              {formatInrWithDecimals(breakdown.shippingCostInr)}
                            </p>
                          </div>
                          <div className="rounded-lg border border-purple-100 bg-white p-2.5">
                            <p className="text-[11px] text-gray-500">Other Costs (INR)</p>
                            <p className="tabular-nums mt-0.5 font-bold text-[#111827]">
                              {formatInrWithDecimals(breakdown.otherCostsInr)}
                            </p>
                          </div>
                          <div className="rounded-lg border border-purple-100 bg-white p-2.5">
                            <p className="text-[11px] text-gray-500">Total Landed Cost (INR)</p>
                            <p className="tabular-nums mt-0.5 font-bold text-[#111827]">
                              {formatInrWithDecimals(breakdown.totalLandedCostInr)}
                            </p>
                          </div>
                          <div className="rounded-lg border border-purple-100 bg-white p-2.5">
                            <p className="text-[11px] text-gray-500">SKART Selling Price (INR)</p>
                            <p className="tabular-nums mt-0.5 font-bold text-[#111827]">
                              {sellNum > 0 ? formatInr(sellNum) : '₹0 (Draft)'}
                              {discountPct > 0 ? (
                                <span className="ml-1 text-[10px] font-medium text-gray-500">
                                  ({discountPct}% off MRP)
                                </span>
                              ) : null}
                            </p>
                          </div>
                          <div className="rounded-lg border border-purple-100 bg-white p-2.5">
                            <p className="text-[11px] text-gray-500">Est. Gross Profit (INR)</p>
                            <p
                              className={`tabular-nums mt-0.5 font-bold ${
                                breakdown.estimatedGrossProfitInr !== null &&
                                breakdown.estimatedGrossProfitInr < 0
                                  ? 'text-red-600'
                                  : 'text-emerald-700'
                              }`}
                            >
                              {breakdown.estimatedGrossProfitInr !== null
                                ? `${formatInrWithDecimals(breakdown.estimatedGrossProfitInr)} (${breakdown.grossMarginPct ?? 0}%)`
                                : '—'}
                            </p>
                          </div>
                          <div className="rounded-lg border border-purple-100 bg-white p-2.5">
                            <p className="text-[11px] text-gray-500">External SKU</p>
                            <p className="mt-0.5 truncate font-mono text-[11px] font-semibold text-[#111827]">
                              {editingSupplierProduct.externalSKU || editingSupplierProduct.supplierSKU}
                            </p>
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}

              {/* Admin-Only Linked Supplier Variants */}
              {editingVariants.length > 0 && (
                <div className="rounded-xl border border-gray-200 p-4">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-[#111827]">
                      Imported Supplier Variants ({editingVariants.length}) — Admin Only (USD → INR)
                    </p>
                    <p className="text-[11px] text-gray-500">
                      {editingVariants.filter((v) => v.isActive).length} active
                    </p>
                  </div>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[760px] text-left text-xs">
                      <thead className="border-b border-gray-200 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                        <tr>
                          <th className="py-2 pr-3">Variant / SKU</th>
                          <th className="py-2 pr-3">Orig. Cost (USD)</th>
                          <th className="py-2 pr-3">Converted (INR)</th>
                          <th className="py-2 pr-3">Landed (INR)</th>
                          <th className="py-2 pr-3">Selling (INR)</th>
                          <th className="py-2 pr-3">Est. Profit (INR)</th>
                          <th className="py-2 pr-3">Stock / Shipping</th>
                          <th className="py-2 text-right">Active</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {editingVariants.map((v) => {
                          const vPrice = calculateVariantPricingBreakdown({
                            supplierCost: v.supplierCost,
                            currency: v.currency,
                            categoryId: form.categoryId,
                            productSellingPriceInr: Number(form.sellingPrice) || 0,
                            variantSellingPriceInr: v.sellingPrice,
                            rules: pricingRules,
                          });
                          return (
                            <tr key={v.variantId}>
                              <td className="py-2 pr-3">
                                <p className="font-semibold text-[#111827]">{v.variantName}</p>
                                <p className="font-mono text-[11px] text-gray-500">{v.supplierSKU}</p>
                              </td>
                              <td className="tabular-nums py-2 pr-3 font-medium text-[#111827]">
                                {v.currency === 'USD' ? formatUsd(v.supplierCost) : '—'}
                              </td>
                              <td className="tabular-nums py-2 pr-3 font-semibold text-[#111827]">
                                {formatInrWithDecimals(vPrice.convertedSupplierCostInr)}
                              </td>
                              <td className="tabular-nums py-2 pr-3 text-gray-700">
                                <p className="font-medium text-[#111827]">
                                  {formatInrWithDecimals(vPrice.totalLandedCostInr)}
                                </p>
                                <p className="text-[10px] text-gray-500">
                                  Ship ₹{vPrice.shippingCostInr} + Other ₹{vPrice.otherCostsInr}
                                </p>
                              </td>
                              <td className="tabular-nums py-2 pr-3">
                                {vPrice.effectiveSellingPriceInr > 0 ? (
                                  <span className="font-semibold text-[#111827]">
                                    {formatInr(vPrice.effectiveSellingPriceInr)}
                                  </span>
                                ) : vPrice.suggestedSellingPriceInr > 0 ? (
                                  <span className="text-[11px] text-gray-500">
                                    Rule: {formatInr(vPrice.suggestedSellingPriceInr)}
                                  </span>
                                ) : (
                                  <span className="text-gray-400">—</span>
                                )}
                              </td>
                              <td className="tabular-nums py-2 pr-3 font-semibold">
                                {vPrice.estimatedGrossProfitInr !== null ? (
                                  <span
                                    className={
                                      vPrice.estimatedGrossProfitInr < 0
                                        ? 'text-red-600'
                                        : 'text-emerald-700'
                                    }
                                  >
                                    {formatInrWithDecimals(vPrice.estimatedGrossProfitInr)} (
                                    {vPrice.grossMarginPct ?? 0}%)
                                  </span>
                                ) : (
                                  <span className="text-gray-400">—</span>
                                )}
                              </td>
                              <td className="py-2 pr-3 text-gray-700">
                                <p>
                                  {v.stockStatus}
                                  {v.verifiedStock !== null ? ` (${v.verifiedStock})` : ''}
                                </p>
                                <p className="text-[10px] text-gray-500">{v.shippingStatus}</p>
                              </td>
                              <td className="py-2 text-right">
                                <button
                                  type="button"
                                  disabled={variantBusyId === v.variantId}
                                  onClick={() => void handleToggleVariantActive(v)}
                                  className={`rounded-md border px-2 py-1 text-[11px] font-semibold disabled:opacity-50 ${
                                    v.isActive
                                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                      : 'border-gray-200 bg-gray-50 text-gray-600'
                                  }`}
                                >
                                  {v.isActive ? 'Active' : 'Disabled'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Source Image Attribution */}
              {editingProduct?.sourceImageAttribution && editingProduct.sourceImageAttribution.length > 0 && (
                <div className="rounded-xl border border-gray-200 bg-[#F9FAFB] p-4">
                  <p className="text-xs font-semibold text-[#111827]">
                    Source Image Attribution ({editingProduct.sourceImageAttribution.length})
                  </p>
                  <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto text-[11px] text-gray-600">
                    {editingProduct.sourceImageAttribution.map((attr, idx) => (
                      <li key={`${attr.sourceUrl}-${idx}`} className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono">{attr.role}: {attr.sourceUrl}</span>
                        <span className="shrink-0 font-semibold text-gray-700">{attr.status}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Flags */}
              <div className="flex flex-wrap gap-5 text-sm">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={form.isActive && form.publicationStatus === 'PUBLISHED'}
                    disabled={form.publicationStatus !== 'PUBLISHED'}
                    onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                    className="h-4 w-4 accent-[#7C3AED] disabled:opacity-50"
                  />
                  <span className="font-medium text-[#111827]">Active / Visible in Store</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={form.codEligibleByProduct}
                    onChange={(e) => setForm({ ...form, codEligibleByProduct: e.target.checked })}
                    className="h-4 w-4 accent-[#7C3AED]"
                  />
                  <span className="font-medium text-[#111827]">Product COD Eligible</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-gray-200 pt-4">
                <div className="flex flex-wrap items-center gap-2">
                  {editingProduct && form.publicationStatus !== 'DRAFT' && (
                    <button
                      type="button"
                      disabled={pubBusyId === editingProduct.productId}
                      onClick={() => void handleSetPublicationStatus(editingProduct, 'DRAFT')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-60"
                    >
                      <FileEdit className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Move to Draft</span>
                    </button>
                  )}
                  {editingProduct && form.publicationStatus !== 'ARCHIVED' && (
                    <button
                      type="button"
                      disabled={pubBusyId === editingProduct.productId}
                      onClick={() => void handleSetPublicationStatus(editingProduct, 'ARCHIVED')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-60"
                    >
                      <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Archive</span>
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-[#111827] hover:bg-gray-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving || uploading}
                    className="rounded-lg bg-[#7C3AED] px-5 py-2 text-sm font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
                  >
                    {saving ? 'Saving…' : editingId ? 'Save Changes' : 'Create Product'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      <AdminConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete product permanently?"
        description={`This will permanently remove "${deleteTarget?.name ?? ''}" from Cloud Firestore. You can also hide it instead if you want to keep history.`}
        confirmLabel="Delete Product"
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Bulk Publish Confirmation Dialog (Requirement 12 & 5) */}
      {confirmBulkPlan && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-publish-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-xl rounded-2xl border border-gray-200 bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                  <Rocket className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2
                    id="bulk-publish-confirm-title"
                    className="font-heading text-base font-bold text-[#111827]"
                  >
                    Confirm Bulk Product Publishing
                  </h2>
                  <p className="mt-1 text-sm text-gray-600">
                    <strong>{confirmBulkPlan.eligibleToPublish.length}</strong>{' '}
                    {confirmBulkPlan.eligibleToPublish.length === 1 ? 'product' : 'products'} will
                    become public on the SKART customer storefront (
                    <code className="text-xs">publicationStatus = &quot;PUBLISHED&quot;</code>,{' '}
                    <code className="text-xs">isActive = true</code>).
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={bulkPublishing}
                onClick={() => setConfirmBulkPlan(null)}
                aria-label="Close bulk publish confirmation"
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-[#111827] disabled:opacity-50"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {confirmBulkPlan.eligibleToPublish.length > 0 && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 text-xs">
                <p className="font-semibold text-emerald-900">
                  Products Being Published ({confirmBulkPlan.eligibleToPublish.length})
                </p>
                <ul className="mt-1.5 max-h-32 space-y-1 overflow-y-auto text-emerald-950">
                  {confirmBulkPlan.eligibleToPublish.map((item) => (
                    <li key={item.productId} className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{item.name}</span>
                      <span className="shrink-0 font-mono text-[11px] text-emerald-700">
                        {item.categoryId}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {confirmBulkPlan.blocked.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                <p className="font-semibold">
                  Blocked Products Excluded ({confirmBulkPlan.blocked.length})
                </p>
                <ul className="mt-1.5 max-h-32 space-y-1 overflow-y-auto">
                  {confirmBulkPlan.blocked.map((b) => (
                    <li key={b.productId}>
                      <span className="font-semibold">{b.name}:</span> {b.blockers.join(' • ')}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {confirmBulkPlan.alreadyPublished.length > 0 && (
              <p className="text-xs text-gray-500">
                {confirmBulkPlan.alreadyPublished.length} already-published active product(s) will
                remain unchanged.
              </p>
            )}

            <div className="flex items-center justify-end gap-2.5 border-t border-gray-100 pt-4">
              <button
                type="button"
                disabled={bulkPublishing}
                onClick={() => setConfirmBulkPlan(null)}
                className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-[#111827] hover:bg-gray-50 disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={bulkPublishing || confirmBulkPlan.eligibleToPublish.length === 0}
                onClick={() => void handleConfirmBulkPublish()}
                data-testid="confirm-bulk-publish-btn"
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                {bulkPublishing
                  ? `Publishing ${bulkProgress?.done ?? 0}/${bulkProgress?.total ?? confirmBulkPlan.eligibleToPublish.length}…`
                  : `Publish ${confirmBulkPlan.eligibleToPublish.length} Product${confirmBulkPlan.eligibleToPublish.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
