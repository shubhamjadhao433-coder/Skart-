import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { storage } from '../lib/firebase';

export type StorageAssetFolder = 'products' | 'categories' | 'banners';

const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
]);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB (matches storage.rules)

function sanitizeSegment(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 80) || 'asset';
}

export function buildStorageAssetPath(
  folder: StorageAssetFolder,
  entityId: string,
  fileName: string
): string {
  return `${folder}/${sanitizeSegment(entityId)}/${sanitizeSegment(fileName)}`;
}

export function validateImageFileForUpload(file: Pick<File, 'type' | 'size'>): {
  ok: boolean;
  error?: string;
} {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    return {
      ok: false,
      error: 'Only JPEG, PNG, WebP, or AVIF images are allowed.',
    };
  }
  if (file.size <= 0 || file.size >= MAX_IMAGE_BYTES) {
    return {
      ok: false,
      error: 'Image size must be under 5 MB.',
    };
  }
  return { ok: true };
}

/**
 * Admin-only image upload helper prepared for products, categories, and promotional banners.
 * Storage rules enforce `isAdmin()` server-side; unauthorized uploads are rejected by Firebase.
 */
export async function uploadCatalogImage(
  folder: StorageAssetFolder,
  entityId: string,
  file: File
): Promise<{ path: string; downloadUrl: string }> {
  const check = validateImageFileForUpload(file);
  if (!check.ok) {
    throw new Error(check.error);
  }
  const path = buildStorageAssetPath(folder, entityId, `${Date.now()}-${file.name}`);
  const storageRef = ref(storage, path);
  await uploadBytes(storageRef, file, {
    contentType: file.type,
    cacheControl: 'public,max-age=86400',
  });
  const downloadUrl = await getDownloadURL(storageRef);
  return { path, downloadUrl };
}
