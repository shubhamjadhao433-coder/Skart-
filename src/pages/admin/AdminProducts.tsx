import { FormEvent, useMemo, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Eye,
  EyeOff,
  FileEdit,
  ImagePlus,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  deleteAdminProduct,
  saveAdminProduct,
  toggleAdminProductActive,
  updateProductPublicationStatus,
  updateProductVariantAdmin,
} from '../../services/adminService';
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
  computeMarginMetrics,
  DEFAULT_CATEGORIES_SEED,
  isSafeHttpUrl,
  slugifyText,
} from '../../utils/adminMetrics';
import { formatInr, getDiscountPercentage } from '../../utils/commerce';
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
  isDemoData: boolean;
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
    isDemoData: false,
    isActive: true,
    publicationStatus: 'PUBLISHED',
  };
}

function getEffectivePublicationStatus(p: AdminProductRecord): ProductPublicationStatus {
  if (p.publicationStatus === 'DRAFT' || p.publicationStatus === 'ARCHIVED' || p.publicationStatus === 'PUBLISHED') {
    return p.publicationStatus;
  }
  return p.isActive ? 'PUBLISHED' : 'DRAFT';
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
  const [newColorHex, setNewColorHex] = useState('#7C3AED');

  const [deleteTarget, setDeleteTarget] = useState<AdminProductRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const categoryOptions =
    categories.length > 0
      ? categories
      : DEFAULT_CATEGORIES_SEED.map((c) => ({
          ...c,
          image: '',
          artworkKey: '',
          isActive: true,
          updatedAtIso: '',
        }));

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
      if (pubFilter !== 'all' && getEffectivePublicationStatus(p) !== pubFilter) return false;
      if (!q) return true;
      return `${p.name} ${p.brand} ${p.productId} ${p.categoryId} ${p.supplierProductId ?? ''} ${p.supplierSKU ?? ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [products, search, catFilter, statusFilter, pubFilter]);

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
      isDemoData: p.isDemoData,
      isActive: p.isActive,
      publicationStatus: getEffectivePublicationStatus(p),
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
          isDemoData: form.isDemoData,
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
    const linkedVariants = variantsByProductId.get(p.productId) ?? [];
    if (target === 'PUBLISHED') {
      const readiness = evaluateProductPublishReadiness(
        {
          name: p.name,
          categoryId: p.categoryId,
          sellingPrice: p.sellingPrice,
          compareAtPrice: p.compareAtPrice,
          images: p.images,
          supplierProductId: p.supplierProductId,
        },
        linkedVariants
      );
      if (!readiness.ready) {
        onNotify(`Cannot publish "${p.name}": ${readiness.blockers[0]}`, 'error');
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
    const pub = getEffectivePublicationStatus(p);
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold text-[#111827]">Product Management</h1>
          <p className="mt-1 text-sm text-gray-600">
            Create, edit, hide, or delete products, variants, and multiple Storage images.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 rounded-lg bg-[#7C3AED] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#6D28D9]"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Add Product</span>
        </button>
      </div>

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
          onChange={(e) => setCatFilter(e.target.value)}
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
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead className="border-b border-gray-200 bg-[#F9FAFB] text-xs font-semibold uppercase tracking-wide text-gray-500">
                <tr>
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
                  const pubStatus = getEffectivePublicationStatus(p);
                  const linkedVariants = variantsByProductId.get(p.productId) ?? [];
                  const sp = supplierProductBySkartId.get(p.productId);
                  const pubBusy = pubBusyId === p.productId;
                  return (
                    <tr key={p.productId} className="hover:bg-[#F9FAFB]">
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
                              {p.brand} · {p.isDemoData ? 'Demo flagged' : 'Catalog'} · {p.images.length} image(s)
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
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          {pubStatus !== 'PUBLISHED' && (
                            <button
                              type="button"
                              disabled={pubBusy}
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
                              disabled={pubBusy}
                              onClick={() => void handleSetPublicationStatus(p, 'ARCHIVED')}
                              title="Archive product"
                              className="rounded-lg p-1.5 text-gray-600 hover:bg-gray-100 hover:text-[#111827] disabled:opacity-50"
                            >
                              <Archive className="h-4 w-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleToggleActive(p)}
                            title={p.isActive ? 'Hide product' : 'Activate product'}
                            className="rounded-lg p-1.5 text-gray-600 hover:bg-gray-100 hover:text-[#111827]"
                          >
                            {p.isActive ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(p)}
                            title="Edit product"
                            className="rounded-lg p-1.5 text-[#7C3AED] hover:bg-[#F5F3FF]"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(p)}
                            title="Delete product"
                            className="rounded-lg p-1.5 text-red-600 hover:bg-red-50"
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

              {/* Admin-Only Supplier Cost, Margin & Discount Summary */}
              {editingSupplierProduct && (
                <div className="rounded-xl border border-purple-200 bg-[#F5F3FF]/60 p-4">
                  <p className="text-xs font-semibold text-[#111827]">
                    Admin-Only Supplier Cost &amp; Pricing Check
                  </p>
                  <p className="mt-1 text-[11px] text-gray-600">
                    Never exposed on the customer storefront. Verify currency before calculating INR selling margin.
                  </p>
                  {(() => {
                    const sellNum = Number(form.sellingPrice) || 0;
                    const cmpNum = Number(form.compareAtPrice) || 0;
                    const discountPct = getDiscountPercentage(sellNum, cmpNum);
                    const sameCurrency = editingSupplierProduct.wholesaleCurrency === 'INR';
                    const margin = sameCurrency
                      ? computeMarginMetrics(sellNum, editingSupplierProduct.supplierCost)
                      : null;
                    return (
                      <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                        <div className="rounded-lg border border-purple-100 bg-white p-2.5">
                          <p className="text-[11px] text-gray-500">Supplier Cost ({editingSupplierProduct.wholesaleCurrency})</p>
                          <p className="tabular-nums mt-0.5 font-bold text-[#111827]">
                            {editingSupplierProduct.wholesaleCurrency === 'USD'
                              ? `$${editingSupplierProduct.supplierCost.toFixed(2)} USD`
                              : formatInr(editingSupplierProduct.supplierCost)}
                          </p>
                        </div>
                        <div className="rounded-lg border border-purple-100 bg-white p-2.5">
                          <p className="text-[11px] text-gray-500">Discount vs MRP</p>
                          <p className="tabular-nums mt-0.5 font-bold text-[#111827]">
                            {discountPct > 0 ? `${discountPct}% off` : '0%'}
                          </p>
                        </div>
                        <div className="rounded-lg border border-purple-100 bg-white p-2.5">
                          <p className="text-[11px] text-gray-500">Gross Margin</p>
                          <p className="tabular-nums mt-0.5 font-bold text-[#111827]">
                            {sameCurrency && margin?.hasValidCost
                              ? `${margin.grossMarginPct}% (${formatInr(margin.profitInr)})`
                              : 'Convert USD→INR first'}
                          </p>
                        </div>
                        <div className="rounded-lg border border-purple-100 bg-white p-2.5">
                          <p className="text-[11px] text-gray-500">External SKU</p>
                          <p className="mt-0.5 truncate font-mono text-[11px] font-semibold text-[#111827]">
                            {editingSupplierProduct.externalSKU || editingSupplierProduct.supplierSKU}
                          </p>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Admin-Only Linked Supplier Variants */}
              {editingVariants.length > 0 && (
                <div className="rounded-xl border border-gray-200 p-4">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-[#111827]">
                      Imported Supplier Variants ({editingVariants.length}) — Admin Only
                    </p>
                    <p className="text-[11px] text-gray-500">
                      {editingVariants.filter((v) => v.isActive).length} active
                    </p>
                  </div>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[560px] text-left text-xs">
                      <thead className="border-b border-gray-200 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                        <tr>
                          <th className="py-2 pr-3">Variant / SKU</th>
                          <th className="py-2 pr-3">Supplier Cost</th>
                          <th className="py-2 pr-3">Stock</th>
                          <th className="py-2 pr-3">Shipping</th>
                          <th className="py-2 text-right">Active</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {editingVariants.map((v) => (
                          <tr key={v.variantId}>
                            <td className="py-2 pr-3">
                              <p className="font-semibold text-[#111827]">{v.variantName}</p>
                              <p className="font-mono text-[11px] text-gray-500">{v.supplierSKU}</p>
                            </td>
                            <td className="tabular-nums py-2 pr-3 font-medium text-[#111827]">
                              {v.currency === 'USD' ? `$${v.supplierCost.toFixed(2)} USD` : formatInr(v.supplierCost)}
                            </td>
                            <td className="py-2 pr-3 text-gray-700">
                              {v.stockStatus}
                              {v.verifiedStock !== null ? ` (${v.verifiedStock})` : ''}
                            </td>
                            <td className="py-2 pr-3 text-gray-700">{v.shippingStatus}</td>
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
                        ))}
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
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={form.isDemoData}
                    onChange={(e) => setForm({ ...form, isDemoData: e.target.checked })}
                    className="h-4 w-4 accent-[#F97316]"
                  />
                  <span className="font-medium text-[#111827]">Flag as Demo Product</span>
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
    </div>
  );
}
