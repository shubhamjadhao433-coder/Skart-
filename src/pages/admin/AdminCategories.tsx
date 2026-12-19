import { FormEvent, useState } from 'react';
import { Eye, EyeOff, FolderPlus, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import {
  deleteAdminCategory,
  ensureDefaultCategoriesInFirestore,
  saveAdminCategory,
  toggleAdminCategoryActive,
} from '../../services/adminService';
import { uploadCatalogImage, validateImageFileForUpload } from '../../services/storageService';
import type { AdminCategoryRecord } from '../../types/admin';
import { isSafeHttpUrl, slugifyText } from '../../utils/adminMetrics';
import { AdminConfirmDialog } from './AdminConfirmDialog';

interface AdminCategoriesProps {
  categories: AdminCategoryRecord[];
  onChanged: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export function AdminCategories({ categories, onChanged, onNotify }: AdminCategoriesProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [accentHex, setAccentHex] = useState('#7C3AED');
  const [image, setImage] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [restoring, setRestoring] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<AdminCategoryRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const openCreate = () => {
    setEditingId(null);
    setName('');
    setSlug('');
    setDescription('');
    setAccentHex('#7C3AED');
    setImage('');
    setIsActive(true);
    setError('');
    setModalOpen(true);
  };

  const openEdit = (cat: AdminCategoryRecord) => {
    setEditingId(cat.categoryId);
    setName(cat.name);
    setSlug(cat.slug);
    setDescription(cat.description);
    setAccentHex(cat.accentHex || '#7C3AED');
    setImage(cat.image || '');
    setIsActive(cat.isActive);
    setError('');
    setModalOpen(true);
  };

  const handleUploadImage = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    const check = validateImageFileForUpload(file);
    if (!check.ok) {
      setError(check.error ?? 'Invalid image file.');
      return;
    }
    setUploading(true);
    try {
      const uploaded = await uploadCatalogImage(
        'categories',
        editingId || slugifyText(name || 'category'),
        file
      );
      setImage(uploaded.downloadUrl);
      onNotify('Category image uploaded', 'success');
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} (Ensure Storage rules are deployed in Firebase Console.)`
          : 'Upload failed.'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (name.trim().length < 2) {
      setError('Category name must be at least 2 characters.');
      return;
    }
    if (image.trim() && !isSafeHttpUrl(image.trim())) {
      setError('Category image URL must start with https://, http://, or /.');
      return;
    }

    setSaving(true);
    try {
      const categoryId = editingId || slugifyText(slug || name);
      await saveAdminCategory(
        {
          categoryId,
          name: name.trim(),
          slug: slugifyText(slug || name),
          description: description.trim(),
          image: image.trim(),
          artworkKey: '',
          accentHex,
          itemCountLabel: name.trim(),
          isActive,
        },
        !editingId
      );
      setModalOpen(false);
      await onChanged();
      onNotify(editingId ? 'Category updated' : 'Category created', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save category.');
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreDefaults = async () => {
    setRestoring(true);
    try {
      const count = await ensureDefaultCategoriesInFirestore();
      await onChanged();
      onNotify(`Synced ${count} default SKART categories to Firestore`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not sync default categories.', 'error');
    } finally {
      setRestoring(false);
    }
  };

  const handleToggle = async (cat: AdminCategoryRecord) => {
    try {
      await toggleAdminCategoryActive(cat.categoryId, !cat.isActive);
      await onChanged();
      onNotify(`${cat.name} ${!cat.isActive ? 'activated' : 'deactivated'}`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update category.', 'error');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteAdminCategory(deleteTarget.categoryId);
      setDeleteTarget(null);
      await onChanged();
      onNotify('Category deleted', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete category.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold text-[#111827]">Category Management</h1>
          <p className="mt-1 text-sm text-gray-600">
            Manage Electronics, Fashion, Shoes, Beauty, Home &amp; Kitchen, Toys, Lifestyle, and custom categories.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={restoring}
            onClick={() => void handleRestoreDefaults()}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-[#111827] hover:bg-gray-50 disabled:opacity-60"
          >
            <FolderPlus className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
            <span>{restoring ? 'Syncing…' : 'Sync 7 Default Categories'}</span>
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 rounded-lg bg-[#7C3AED] px-4 py-2 text-sm font-semibold text-white hover:bg-[#6D28D9]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add Category</span>
          </button>
        </div>
      </div>

      {categories.length === 0 ? (
        <div className="rounded-2xl border border-gray-200 bg-white px-6 py-12 text-center">
          <p className="text-sm font-medium text-gray-700">No categories stored in Firestore yet.</p>
          <p className="mt-1 text-xs text-gray-500">
            Use “Sync 7 Default Categories” or create a new category above.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {categories.map((cat) => (
            <div
              key={cat.categoryId}
              className="flex flex-col justify-between rounded-2xl border border-gray-200 bg-white p-5"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    {cat.image ? (
                      <img
                        src={cat.image}
                        alt={cat.name}
                        className="h-11 w-11 rounded-xl border border-gray-200 object-cover"
                      />
                    ) : (
                      <div
                        className="flex h-11 w-11 items-center justify-center rounded-xl text-sm font-bold text-white"
                        style={{ backgroundColor: cat.accentHex || '#7C3AED' }}
                      >
                        {cat.name.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div>
                      <h2 className="font-heading text-base font-bold text-[#111827]">{cat.name}</h2>
                      <p className="text-xs text-gray-500">/{cat.slug}</p>
                    </div>
                  </div>
                  <span
                    className={`text-xs font-semibold ${
                      cat.isActive ? 'text-emerald-700' : 'text-gray-500'
                    }`}
                  >
                    {cat.isActive ? 'Active' : 'Inactive'}
                  </span>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-gray-600">
                  {cat.description || 'No description added yet.'}
                </p>
              </div>

              <div className="mt-5 flex items-center justify-end gap-1.5 border-t border-gray-100 pt-3">
                <button
                  type="button"
                  onClick={() => void handleToggle(cat)}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-100"
                >
                  {cat.isActive ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  {cat.isActive ? 'Deactivate' : 'Activate'}
                </button>
                <button
                  type="button"
                  onClick={() => openEdit(cat)}
                  className="rounded-lg p-1.5 text-[#7C3AED] hover:bg-[#F5F3FF]"
                  title="Edit category"
                >
                  <Pencil className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(cat)}
                  className="rounded-lg p-1.5 text-red-600 hover:bg-red-50"
                  title="Delete category"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-lg rounded-2xl border border-gray-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
              <h2 className="font-heading text-lg font-bold text-[#111827]">
                {editingId ? 'Edit Category' : 'Add Category'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100"
                aria-label="Close modal"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSave(e)} className="space-y-4 p-6">
              {error && (
                <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </p>
              )}
              <div>
                <label className="block text-xs font-semibold text-[#111827]">Category Name *</label>
                <input
                  required
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (!editingId) setSlug(slugifyText(e.target.value));
                  }}
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#111827]">Slug</label>
                <input
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#111827]">Description</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Accent Color</label>
                  <input
                    type="color"
                    value={accentHex}
                    onChange={(e) => setAccentHex(e.target.value)}
                    className="mt-1 h-10 w-full cursor-pointer rounded-lg border border-gray-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111827]">Upload Image</label>
                  <label className="mt-1 flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-gray-300 bg-[#F9FAFB] text-xs font-semibold text-[#111827] hover:bg-gray-100">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploading ? 'Uploading…' : 'Choose Image'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/avif"
                      onChange={(e) => void handleUploadImage(e.target.files?.[0])}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#111827]">Image URL (optional)</label>
                <input
                  value={image}
                  onChange={(e) => setImage(e.target.value)}
                  placeholder="https://..."
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="h-4 w-4 accent-[#7C3AED]"
                />
                <span className="font-medium text-[#111827]">Active in storefront navigation</span>
              </label>

              <div className="flex justify-end gap-2.5 border-t border-gray-200 pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-[#111827]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || uploading}
                  className="rounded-lg bg-[#7C3AED] px-5 py-2 text-sm font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
                >
                  {saving ? 'Saving…' : 'Save Category'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <AdminConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete category?"
        description={`Remove "${deleteTarget?.name ?? ''}" from Firestore? Products using this category slug will keep their existing ID.`}
        confirmLabel="Delete Category"
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
