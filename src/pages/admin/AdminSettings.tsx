import { FormEvent, useState } from 'react';
import { Plus, Save, Trash2, Upload } from 'lucide-react';
import { saveStorefrontSettings } from '../../services/adminService';
import { uploadCatalogImage, validateImageFileForUpload } from '../../services/storageService';
import type { StorefrontBanner, StorefrontSettings } from '../../types/admin';
import { validateStorefrontSettingsInput } from '../../utils/adminMetrics';

interface AdminSettingsProps {
  settings: StorefrontSettings;
  onChanged: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export function AdminSettings({ settings, onChanged, onNotify }: AdminSettingsProps) {
  const [form, setForm] = useState<StorefrontSettings>(settings);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingBannerId, setUploadingBannerId] = useState<string | null>(null);

  const handleUploadLogo = async (file: File | undefined) => {
    if (!file) return;
    const check = validateImageFileForUpload(file);
    if (!check.ok) {
      onNotify(check.error ?? 'Invalid logo image.', 'error');
      return;
    }
    setUploadingLogo(true);
    try {
      const uploaded = await uploadCatalogImage('banners', 'store-logo', file);
      setForm((prev) => ({ ...prev, logoUrl: uploaded.downloadUrl }));
      onNotify('Logo uploaded to Firebase Storage', 'success');
    } catch (err) {
      onNotify(
        err instanceof Error
          ? `${err.message} (Verify Storage rules are deployed.)`
          : 'Logo upload failed.',
        'error'
      );
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleAddBanner = () => {
    const newBanner: StorefrontBanner = {
      id: `banner_${Date.now()}`,
      title: 'Seasonal Highlight',
      subtitle: 'Add a concise storefront promotional message.',
      ctaLabel: 'Shop Now',
      ctaHref: '/products',
      imageUrl: '',
      active: true,
    };
    setForm((prev) => ({ ...prev, banners: [...prev.banners, newBanner].slice(0, 10) }));
  };

  const updateBanner = (id: string, patch: Partial<StorefrontBanner>) => {
    setForm((prev) => ({
      ...prev,
      banners: prev.banners.map((b) => (b.id === id ? { ...b, ...patch } : b)),
    }));
  };

  const handleBannerUpload = async (id: string, file: File | undefined) => {
    if (!file) return;
    const check = validateImageFileForUpload(file);
    if (!check.ok) {
      onNotify(check.error ?? 'Invalid banner image.', 'error');
      return;
    }
    setUploadingBannerId(id);
    try {
      const uploaded = await uploadCatalogImage('banners', id, file);
      updateBanner(id, { imageUrl: uploaded.downloadUrl });
      onNotify('Banner image uploaded', 'success');
    } catch (err) {
      onNotify(
        err instanceof Error
          ? `${err.message} (Verify Storage rules are deployed.)`
          : 'Banner upload failed.',
        'error'
      );
    } finally {
      setUploadingBannerId(null);
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    const validation = validateStorefrontSettingsInput(form);
    setErrors(validation);
    if (Object.keys(validation).length > 0) {
      onNotify('Please fix the highlighted fields before saving.', 'error');
      return;
    }

    setSaving(true);
    try {
      await saveStorefrontSettings(form);
      await onChanged();
      onNotify('Storefront settings saved to Firestore', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSave(e)} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold text-[#111827]">Admin Store Settings</h1>
          <p className="mt-1 text-sm text-gray-600">
            Configure store identity, contact info, delivery charges, policy summaries, and promotional banners.
          </p>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-lg bg-[#7C3AED] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
        >
          <Save className="h-4 w-4" aria-hidden="true" />
          <span>{saving ? 'Saving…' : 'Save Settings'}</span>
        </button>
      </div>

      {/* Store Identity */}
      <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-6">
        <h2 className="font-heading text-base font-bold text-[#111827]">Store Identity &amp; Logo</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-[#111827]">Store Name *</label>
            <input
              value={form.storeName}
              onChange={(e) => setForm({ ...form, storeName: e.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
            {errors.storeName && <p className="mt-1 text-xs text-red-600">{errors.storeName}</p>}
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#111827]">Tagline</label>
            <input
              value={form.tagline}
              onChange={(e) => setForm({ ...form, tagline: e.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[240px] flex-1">
            <label className="block text-xs font-semibold text-[#111827]">Logo URL</label>
            <input
              value={form.logoUrl}
              onChange={(e) => setForm({ ...form, logoUrl: e.target.value })}
              placeholder="https://... or upload an image"
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
            {errors.logoUrl && <p className="mt-1 text-xs text-red-600">{errors.logoUrl}</p>}
          </div>
          <label className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-lg border border-gray-300 bg-[#F9FAFB] px-4 text-xs font-semibold text-[#111827] hover:bg-gray-100">
            <Upload className="h-3.5 w-3.5" />
            <span>{uploadingLogo ? 'Uploading…' : 'Upload Logo'}</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif"
              onChange={(e) => void handleUploadLogo(e.target.files?.[0])}
              className="sr-only"
            />
          </label>
        </div>
      </section>

      {/* Contact & Delivery */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-6">
          <h2 className="font-heading text-base font-bold text-[#111827]">Contact Information</h2>
          <div>
            <label className="block text-xs font-semibold text-[#111827]">Support Email *</label>
            <input
              type="email"
              value={form.contactEmail}
              onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
            {errors.contactEmail && <p className="mt-1 text-xs text-red-600">{errors.contactEmail}</p>}
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#111827]">Phone Number</label>
            <input
              value={form.contactPhone}
              onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#111827]">Business Address</label>
            <input
              value={form.contactAddress}
              onChange={(e) => setForm({ ...form, contactAddress: e.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
        </section>

        <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-6">
          <h2 className="font-heading text-base font-bold text-[#111827]">Delivery Charge Configuration</h2>
          <div>
            <label className="block text-xs font-semibold text-[#111827]">Standard Delivery Fee (₹)</label>
            <input
              type="number"
              min="0"
              value={form.standardDeliveryChargeInr}
              onChange={(e) =>
                setForm({ ...form, standardDeliveryChargeInr: Number(e.target.value) || 0 })
              }
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
            {errors.standardDeliveryChargeInr && (
              <p className="mt-1 text-xs text-red-600">{errors.standardDeliveryChargeInr}</p>
            )}
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#111827]">Free Delivery Threshold (₹)</label>
            <input
              type="number"
              min="0"
              value={form.freeDeliveryThresholdInr}
              onChange={(e) =>
                setForm({ ...form, freeDeliveryThresholdInr: Number(e.target.value) || 0 })
              }
              className="tabular-nums mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
            {errors.freeDeliveryThresholdInr && (
              <p className="mt-1 text-xs text-red-600">{errors.freeDeliveryThresholdInr}</p>
            )}
          </div>
        </section>
      </div>

      {/* Store Policies */}
      <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-6">
        <h2 className="font-heading text-base font-bold text-[#111827]">Store Policies</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-[#111827]">Shipping Policy Summary</label>
            <textarea
              rows={3}
              value={form.shippingPolicySummary}
              onChange={(e) => setForm({ ...form, shippingPolicySummary: e.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#111827]">Return &amp; Refund Policy Summary</label>
            <textarea
              rows={3}
              value={form.returnPolicySummary}
              onChange={(e) => setForm({ ...form, returnPolicySummary: e.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#111827]">Privacy Policy Summary</label>
            <textarea
              rows={3}
              value={form.privacyPolicySummary}
              onChange={(e) => setForm({ ...form, privacyPolicySummary: e.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#111827]">Terms &amp; Conditions Summary</label>
            <textarea
              rows={3}
              value={form.termsSummary}
              onChange={(e) => setForm({ ...form, termsSummary: e.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
      </section>

      {/* Promotional Banners */}
      <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-6">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-heading text-base font-bold text-[#111827]">
            Promotional Banners ({form.banners.length}/10)
          </h2>
          <button
            type="button"
            onClick={handleAddBanner}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#111827] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#7C3AED]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Banner
          </button>
        </div>

        {form.banners.length === 0 ? (
          <p className="rounded-xl bg-[#F3F4F6] px-4 py-6 text-center text-xs text-gray-600">
            No custom promotional banners added yet. Storefront uses default editorial hero styling.
          </p>
        ) : (
          <div className="space-y-4">
            {form.banners.map((banner) => (
              <div
                key={banner.id}
                className="space-y-3 rounded-xl border border-gray-200 bg-[#F9FAFB] p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-[#111827]">
                    <input
                      type="checkbox"
                      checked={banner.active}
                      onChange={(e) => updateBanner(banner.id, { active: e.target.checked })}
                      className="h-4 w-4 accent-[#7C3AED]"
                    />
                    Active Banner
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        banners: prev.banners.filter((b) => b.id !== banner.id),
                      }))
                    }
                    className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 hover:underline"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input
                    value={banner.title}
                    onChange={(e) => updateBanner(banner.id, { title: e.target.value })}
                    placeholder="Banner headline"
                    className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                  />
                  <input
                    value={banner.subtitle}
                    onChange={(e) => updateBanner(banner.id, { subtitle: e.target.value })}
                    placeholder="Banner subtitle"
                    className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                  />
                  <input
                    value={banner.ctaLabel}
                    onChange={(e) => updateBanner(banner.id, { ctaLabel: e.target.value })}
                    placeholder="Button text"
                    className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                  />
                  <input
                    value={banner.ctaHref}
                    onChange={(e) => updateBanner(banner.id, { ctaHref: e.target.value })}
                    placeholder="/products?collection=todays-deal"
                    className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={banner.imageUrl}
                    onChange={(e) => updateBanner(banner.id, { imageUrl: e.target.value })}
                    placeholder="Safe https:// banner image URL"
                    className="min-w-[200px] flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs"
                  />
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-[#111827] hover:bg-gray-100">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploadingBannerId === banner.id ? 'Uploading…' : 'Upload Image'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/avif"
                      onChange={(e) => void handleBannerUpload(banner.id, e.target.files?.[0])}
                      className="sr-only"
                    />
                  </label>
                </div>
                {(errors[`banner_${banner.id}`] || errors[`banner_href_${banner.id}`]) && (
                  <p className="text-xs text-red-600">
                    {errors[`banner_${banner.id}`] || errors[`banner_href_${banner.id}`]}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </form>
  );
}
