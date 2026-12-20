import type {
  CjNormalizedVariant,
  CjProductDetailNormalized,
  CjShippingVerificationStatus,
  InventoryAvailabilityStatus,
} from './cjDropshippingClient.ts';
import {
  calculateRuleBasedPrice,
  calculateVariantPricingBreakdown,
  type AdminPricingRulesState,
  type PricingFormulaBreakdown,
  type VariantPricingBreakdown,
} from '../../utils/pricingRules.ts';
import { isValidExchangeRate } from '../currencyConversionService.ts';
import { isDemoSupplierRecord } from './supplierEligibility.ts';

export type CjImportStatus =
  | 'IMPORTING'
  | 'IMPORTED_DRAFT'
  | 'ALREADY_IMPORTED'
  | 'IMPORT_FAILED'
  | 'NEEDS_CATEGORY_MAPPING'
  | 'NEEDS_ADMIN_REVIEW';

export type ProductPublicationStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

export type ImageImportStatus = 'storage_uploaded' | 'source_preserved' | 'failed' | 'missing';

export interface SourceImageAttribution {
  sourceUrl: string;
  finalUrl: string;
  status: ImageImportStatus;
  role: 'main' | 'gallery' | 'variant';
  error?: string;
}

export interface PlannedProductDoc {
  productId: string;
  slug: string;
  name: string;
  brand: string;
  categoryId: string;
  shortDescription: string;
  description: string;
  highlights: string[];
  images: Array<{
    id: string;
    type: 'photo';
    src: string;
    artworkKey: string;
    alt: string;
    cropClass: string;
  }>;
  sellingPrice: number;
  compareAtPrice: number;
  colors: Array<{ name: string; hex: string }>;
  sizes: string[];
  variants: Array<{ color: string; colorHex: string; size: string; inStock: boolean }>;
  collections: string[];
  inStock: boolean;
  stockQuantity: number;
  codEligibleByProduct: boolean;
  supplierSupportsCod: boolean;
  supplierId: string;
  supplierProductId: string;
  supplierSKU: string;
  supplierRefLabel: string;
  fulfilmentTypeLabel: string;
  supportedShippingMethodIds: string[];
  returnWindowDays: number;
  estimatedDaysMin: number;
  estimatedDaysMax: number;
  shippingChargeInr: number;
  freeDeliveryEligible: boolean;
  isDemoData: false;
  isActive: boolean;
  importStatus: CjImportStatus;
  publicationStatus: ProductPublicationStatus;
  sourceImageAttribution: SourceImageAttribution[];
  rating: number;
  reviewCount: number;
}

export interface PlannedSupplierProductDoc {
  supplierProductId: string;
  productId: string;
  skartProductId: string;
  supplierId: string;
  externalProductId: string;
  externalSKU: string;
  supplierSKU: string;
  supplierCost: number;
  purchaseCost: number;
  supplierVariantId: string;
  currency: 'INR' | 'USD';
  wholesaleCurrency: 'INR' | 'USD';
  stockQuantity: number;
  codSupportedBySupplierSku: false;
}

export interface PlannedProductVariantDoc {
  variantId: string;
  productId: string;
  supplierId: string;
  supplierVariantId: string;
  supplierSKU: string;
  variantName: string;
  attributes: Record<string, string>;
  supplierCost: number;
  currency: 'INR' | 'USD';
  stockStatus: InventoryAvailabilityStatus;
  shippingStatus: CjShippingVerificationStatus;
  verifiedStock: number | null;
  weight: number | null;
  length: number | null;
  width: number | null;
  height: number | null;
  barcode: string;
  imageUrl: string;
  sourceImageUrl: string;
  imageImportStatus: ImageImportStatus;
  sellingPrice: number | null;
  isActive: boolean;
}

export interface PlannedProductSupplierMappingDoc {
  mappingId: string;
  skartProductId: string;
  supplierId: string;
  supplierProductId: string;
  supplierVariantId: string;
  supplierSKU: string;
  priority: number;
  isActive: boolean;
}

export interface ExistingProductSnapshot {
  productId: string;
  sellingPrice: number;
  compareAtPrice: number;
  publicationStatus?: ProductPublicationStatus;
  isActive: boolean;
  rating?: number;
  reviewCount?: number;
}

export interface VerifiedInventoryHint {
  variantId?: string;
  sku?: string;
  inventoryStatus: InventoryAvailabilityStatus;
  verifiedStock: number | null;
}

export interface VerifiedShippingHint {
  variantId?: string;
  sku?: string;
  verificationStatus: CjShippingVerificationStatus;
}

export interface CjImportPlanInput {
  supplierId?: string;
  detail: CjProductDetailNormalized | null | undefined;
  variants: CjNormalizedVariant[];
  savedCategoryMappings: Array<{
    supplierId: string;
    externalCategoryId: string;
    mappedSkartCategoryId: string;
  }>;
  manualCategoryId?: string | null;
  existingProduct?: ExistingProductSnapshot | null;
  existingMappings?: Array<{
    supplierId: string;
    supplierProductId: string;
    skartProductId: string;
  }>;
  existingSupplierProducts?: Array<{
    supplierId: string;
    supplierProductId: string;
    productId: string;
    externalProductId?: string;
  }>;
  updateExisting?: boolean;
  imageOverrides?: Record<string, { finalUrl: string; status: ImageImportStatus; error?: string }>;
  inventoryHints?: VerifiedInventoryHint[];
  shippingHints?: VerifiedShippingHint[];
  existingVariantSellingPrices?: Record<string, number | null>;
  /** Optional admin pricing rules for centralized USD -> INR cost & landed preview (never overwrites existing prices). */
  pricingRules?: AdminPricingRulesState;
  shippingCostInr?: number | null;
  shippingCostUsd?: number | null;
}

export interface CjImportPlanResult {
  ok: boolean;
  status: CjImportStatus;
  productId: string;
  supplierProductId: string;
  mappingId: string;
  warnings: string[];
  error?: string;
  missingCategory?: {
    cjCategoryId: string | null;
    cjCategoryName: string | null;
  };
  duplicateProductId?: string;
  deduplicatedVariantCount: number;
  isUpdate: boolean;
  productDoc?: PlannedProductDoc;
  supplierProductDoc?: PlannedSupplierProductDoc;
  mappingDoc?: PlannedProductSupplierMappingDoc;
  variantDocs: PlannedProductVariantDoc[];
  imageAttribution: SourceImageAttribution[];
  pricingPreview?: PricingFormulaBreakdown;
  variantPricingPreviews?: Record<string, VariantPricingBreakdown>;
}

function sanitizeIdPart(raw: string, maxLen: number): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, maxLen);
}

function safeSlug(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 110) || 'cj-product'
  );
}

export function buildImportedProductId(supplierId: string, externalProductId: string): string {
  const s = sanitizeIdPart(supplierId || 'cjdropshipping', 24) || 'cjdropshipping';
  const p = sanitizeIdPart(externalProductId, 80) || 'item';
  return `prod_${s}_${p}`.slice(0, 128);
}

export function buildImportedSupplierProductId(supplierId: string, externalProductId: string): string {
  const s = sanitizeIdPart(supplierId || 'cjdropshipping', 24) || 'cjdropshipping';
  const p = sanitizeIdPart(externalProductId, 80) || 'item';
  return `sp_${s}_${p}`.slice(0, 128);
}

export function buildImportedVariantId(supplierId: string, externalVariantId: string): string {
  const s = sanitizeIdPart(supplierId || 'cjdropshipping', 24) || 'cjdropshipping';
  const v = sanitizeIdPart(externalVariantId, 80) || 'variant';
  return `var_${s}_${v}`.slice(0, 128);
}

export function buildImportedMappingId(skartProductId: string, supplierId: string): string {
  const p = sanitizeIdPart(skartProductId, 90) || 'prod';
  const s = sanitizeIdPart(supplierId || 'cjdropshipping', 24) || 'cjdropshipping';
  return `map_${p}_${s}`.slice(0, 128);
}

const ALLOWED_IMAGE_HOST_SUFFIXES = [
  '.cjdropshipping.com',
  'cjdropshipping.com',
  '.oss-us-west-1.aliyuncs.com',
  '.oss-cn-hangzhou.aliyuncs.com',
  '.oss-cn-shenzhen.aliyuncs.com',
  '.oss-cn-shanghai.aliyuncs.com',
  '.aliyuncs.com',
  '.alicdn.com',
  '.cjpacket.com',
  '.cjdropship.com',
  '.myshopify.com',
  '.cloudfront.net',
];

function isPrivateOrLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h === '::1' || h === '[::1]') {
    return true;
  }
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return true; // Reject raw IPv4 hosts entirely for SSRF safety
  }
  if (h.startsWith('[') || h.includes(':')) return true; // Reject raw IPv6 literals
  return false;
}

/**
 * Strict SSRF-safe allowlist for CJdropshipping CDN image URLs.
 * Only permits HTTPS URLs from verified CJ/Aliyun CDN domains with no embedded credentials.
 */
export function isAllowedCjImageUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 600) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (isPrivateOrLocalHostname(parsed.hostname)) return false;

  const host = parsed.hostname.toLowerCase();
  return ALLOWED_IMAGE_HOST_SUFFIXES.some((suffix) =>
    suffix.startsWith('.') ? host.endsWith(suffix) : host === suffix
  );
}

/** Safe plain-text HTML stripper for supplier product descriptions (never uses raw HTML injection). */
export function stripHtmlForCatalog(raw: string | null | undefined, maxLen = 3800): string {
  if (!raw) return '';
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function buildVariantAttributes(v: CjNormalizedVariant): Record<string, string> {
  const attrs: Record<string, string> = {};
  if (v.variantKey) attrs.variantKey = v.variantKey.slice(0, 120);
  if (v.options.length > 0) {
    v.options.slice(0, 6).forEach((opt, i) => {
      attrs[`option${i + 1}`] = opt.slice(0, 60);
    });
  }
  return attrs;
}

function resolveInventoryForVariant(
  variant: CjNormalizedVariant,
  hints: VerifiedInventoryHint[] | undefined
): { stockStatus: InventoryAvailabilityStatus; verifiedStock: number | null } {
  if (!hints || hints.length === 0) {
    return { stockStatus: 'UNKNOWN', verifiedStock: null };
  }
  const byVid = hints.find((h) => h.variantId && h.variantId === variant.vid);
  const bySku =
    !byVid && variant.variantSku
      ? hints.find((h) => h.sku && h.sku.toLowerCase() === variant.variantSku!.toLowerCase())
      : undefined;
  const hit = byVid ?? bySku;
  if (!hit) return { stockStatus: 'UNKNOWN', verifiedStock: null };
  return {
    stockStatus: hit.inventoryStatus,
    verifiedStock: typeof hit.verifiedStock === 'number' ? Math.max(0, Math.floor(hit.verifiedStock)) : null,
  };
}

function resolveShippingForVariant(
  variant: CjNormalizedVariant,
  hints: VerifiedShippingHint[] | undefined
): CjShippingVerificationStatus {
  if (!hints || hints.length === 0) return 'SHIPPING_UNKNOWN';
  const byVid = hints.find((h) => h.variantId && h.variantId === variant.vid);
  const bySku =
    !byVid && variant.variantSku
      ? hints.find((h) => h.sku && h.sku.toLowerCase() === variant.variantSku!.toLowerCase())
      : undefined;
  return (byVid ?? bySku)?.verificationStatus ?? 'SHIPPING_UNKNOWN';
}

function toSafeHttpOrEmpty(raw: string | undefined): string {
  if (!raw) return '';
  const t = raw.trim();
  return /^https:\/\//i.test(t) || /^http:\/\//i.test(t) ? t.slice(0, 600) : '';
}

/**
 * Pure, deterministic planner for Phase 5F One-Click CJ Product Import.
 * Invariants:
 *  - Brand-new imports ALWAYS start as `publicationStatus: 'DRAFT'` and `isActive: false`.
 *  - NEVER sets `supplierCost` as SKART `sellingPrice`.
 *  - NEVER overwrites existing SKART `sellingPrice`, `compareAtPrice`, or `publicationStatus` on refresh.
 *  - NEVER puts private `supplierCost` onto the public `products` document.
 *  - Deduplicates variants strictly by `vid`.
 *  - Rejects unmapped categories with `NEEDS_CATEGORY_MAPPING` instead of assigning a random category.
 *  - Preserves original image URLs if Storage upload fails (never drops the product record).
 */
export function planCjProductImport(input: CjImportPlanInput): CjImportPlanResult {
  const supplierId = (input.supplierId || 'cjdropshipping').trim().toLowerCase() || 'cjdropshipping';
  const detail = input.detail;
  const warnings: string[] = [];

  if (isDemoSupplierRecord({ supplierId })) {
    return {
      ok: false,
      status: 'IMPORT_FAILED',
      productId: '',
      supplierProductId: '',
      mappingId: '',
      warnings,
      error: `Demo reference supplier "${supplierId}" cannot be assigned to a real CJdropshipping product. Use "cjdropshipping".`,
      deduplicatedVariantCount: 0,
      isUpdate: false,
      variantDocs: [],
      imageAttribution: [],
    };
  }

  if (!detail || !detail.productId?.trim()) {
    return {
      ok: false,
      status: 'IMPORT_FAILED',
      productId: '',
      supplierProductId: '',
      mappingId: '',
      warnings,
      error: 'CJ product details are missing or could not be retrieved.',
      deduplicatedVariantCount: 0,
      isUpdate: false,
      variantDocs: [],
      imageAttribution: [],
    };
  }

  const cjProductId = detail.productId.trim();
  const productName = (detail.productNameEn || detail.productName || '').trim().slice(0, 160);
  if (productName.length < 2) {
    return {
      ok: false,
      status: 'IMPORT_FAILED',
      productId: buildImportedProductId(supplierId, cjProductId),
      supplierProductId: buildImportedSupplierProductId(supplierId, cjProductId),
      mappingId: '',
      warnings,
      error: 'CJ product is missing a valid product name.',
      deduplicatedVariantCount: 0,
      isUpdate: false,
      variantDocs: [],
      imageAttribution: [],
    };
  }

  const productId = buildImportedProductId(supplierId, cjProductId);
  const supplierProductId = buildImportedSupplierProductId(supplierId, cjProductId);
  const mappingId = buildImportedMappingId(productId, supplierId);

  // 1. Duplicate protection by deterministic supplierId + externalProductId
  const existingMatchFromMappings = (input.existingMappings ?? []).find(
    (m) =>
      m.supplierId === supplierId &&
      (m.supplierProductId === cjProductId || m.supplierProductId === supplierProductId)
  );
  const existingMatchFromSp = (input.existingSupplierProducts ?? []).find(
    (sp) =>
      sp.supplierId === supplierId &&
      (sp.externalProductId === cjProductId ||
        sp.supplierProductId === supplierProductId ||
        sp.supplierProductId === cjProductId)
  );
  const existingId =
    input.existingProduct?.productId ||
    existingMatchFromMappings?.skartProductId ||
    existingMatchFromSp?.productId ||
    '';

  const isDuplicate = Boolean(existingId);
  if (isDuplicate && !input.updateExisting) {
    return {
      ok: false,
      status: 'ALREADY_IMPORTED',
      productId: existingId,
      supplierProductId,
      mappingId: buildImportedMappingId(existingId, supplierId),
      warnings: ['This CJ product has already been imported. Use Refresh Supplier Data to update supplier info without changing selling price.'],
      duplicateProductId: existingId,
      deduplicatedVariantCount: 0,
      isUpdate: false,
      variantDocs: [],
      imageAttribution: [],
    };
  }

  // 2. Category mapping check (Phase 5A reuse; never assign a random category)
  const savedMapping = input.savedCategoryMappings.find(
    (c) =>
      c.supplierId === supplierId &&
      detail.categoryId &&
      c.externalCategoryId.trim() === detail.categoryId.trim() &&
      c.mappedSkartCategoryId.trim().length > 0
  );
  const resolvedCategoryId =
    savedMapping?.mappedSkartCategoryId.trim() ||
    (input.manualCategoryId?.trim() || '');

  if (!resolvedCategoryId) {
    return {
      ok: false,
      status: 'NEEDS_CATEGORY_MAPPING',
      productId: existingId || productId,
      supplierProductId,
      mappingId: buildImportedMappingId(existingId || productId, supplierId),
      warnings: ['CJ category is not mapped to any SKART category yet. Select a SKART category before importing.'],
      missingCategory: {
        cjCategoryId: detail.categoryId ?? null,
        cjCategoryName: detail.categoryName ?? null,
      },
      deduplicatedVariantCount: 0,
      isUpdate: isDuplicate,
      variantDocs: [],
      imageAttribution: [],
    };
  }

  // 3. Deduplicate variants by CJ vid
  const seenVids = new Set<string>();
  const dedupedVariants: CjNormalizedVariant[] = [];
  let deduplicatedVariantCount = 0;

  for (const v of input.variants) {
    const vid = (v.vid ?? '').trim();
    if (!vid) continue;
    if (seenVids.has(vid)) {
      deduplicatedVariantCount += 1;
      continue;
    }
    seenVids.add(vid);
    dedupedVariants.push({ ...v, vid });
  }

  if (dedupedVariants.length === 0) {
    warnings.push('No variants were returned by CJ API. Admin review is required before publishing.');
  }
  if (deduplicatedVariantCount > 0) {
    warnings.push(`Removed ${deduplicatedVariantCount} duplicate variant record(s) by CJ VID.`);
  }

  // 4. Image attribution (main + gallery, failed downloads preserved gracefully)
  const imageAttribution: SourceImageAttribution[] = [];
  const rawImageCandidates = Array.from(
    new Set(
      [
        detail.mainImage,
        ...(Array.isArray(detail.imageGallery) ? detail.imageGallery : []),
      ]
        .map((u) => toSafeHttpOrEmpty(u))
        .filter(Boolean)
    )
  ).slice(0, 12);

  const publicImages: PlannedProductDoc['images'] = [];
  rawImageCandidates.forEach((sourceUrl, idx) => {
    const override = input.imageOverrides?.[sourceUrl];
    const role: 'main' | 'gallery' = idx === 0 ? 'main' : 'gallery';
    if (override) {
      imageAttribution.push({
        sourceUrl,
        finalUrl: override.status === 'failed' ? sourceUrl : override.finalUrl,
        status: override.status,
        role,
        ...(override.error ? { error: override.error.slice(0, 200) } : {}),
      });
      if (override.status === 'failed') {
        warnings.push(`Image ${idx + 1} failed to upload to Storage; original source URL preserved.`);
      }
      publicImages.push({
        id: `cj_img_${idx + 1}`,
        type: 'photo',
        src: override.status === 'failed' ? sourceUrl : override.finalUrl,
        artworkKey: '',
        alt: `${productName}${idx > 0 ? ` — view ${idx + 1}` : ''}`.slice(0, 160),
        cropClass: '',
      });
    } else {
      imageAttribution.push({
        sourceUrl,
        finalUrl: sourceUrl,
        status: 'source_preserved',
        role,
      });
      publicImages.push({
        id: `cj_img_${idx + 1}`,
        type: 'photo',
        src: sourceUrl,
        artworkKey: '',
        alt: `${productName}${idx > 0 ? ` — view ${idx + 1}` : ''}`.slice(0, 160),
        cropClass: '',
      });
    }
  });

  if (publicImages.length === 0) {
    warnings.push('No valid product images were returned by CJ API. Add images before publishing.');
  }

  // 5. Build admin-only productVariants (supplierCost stays strictly here + supplierProducts)
  const effectiveProductId = existingId || productId;
  const effectiveMappingId = buildImportedMappingId(effectiveProductId, supplierId);
  let totalVerifiedStock = 0;
  let anyVerifiedStock = false;

  const variantDocs: PlannedProductVariantDoc[] = dedupedVariants.map((v) => {
    const inv = resolveInventoryForVariant(v, input.inventoryHints);
    if (inv.verifiedStock !== null) {
      anyVerifiedStock = true;
      totalVerifiedStock += inv.verifiedStock;
    }
    const shippingStatus = resolveShippingForVariant(v, input.shippingHints);
    const sourceImg = toSafeHttpOrEmpty(v.variantImage);
    const imgOverride = sourceImg ? input.imageOverrides?.[sourceImg] : undefined;
    const finalImgUrl = !sourceImg
      ? ''
      : imgOverride && imgOverride.status !== 'failed'
        ? imgOverride.finalUrl
        : sourceImg;
    const imageImportStatus: ImageImportStatus = !sourceImg
      ? 'missing'
      : imgOverride
        ? imgOverride.status
        : 'source_preserved';

    if (sourceImg && !imageAttribution.some((a) => a.sourceUrl === sourceImg)) {
      imageAttribution.push({
        sourceUrl: sourceImg,
        finalUrl: finalImgUrl,
        status: imageImportStatus,
        role: 'variant',
        ...(imgOverride?.error ? { error: imgOverride.error.slice(0, 200) } : {}),
      });
    }

    const cost =
      typeof v.variantSellPriceUsd === 'number' && Number.isFinite(v.variantSellPriceUsd) && v.variantSellPriceUsd >= 0
        ? Math.round(v.variantSellPriceUsd * 100) / 100
        : 0;

    return {
      variantId: buildImportedVariantId(supplierId, v.vid),
      productId: effectiveProductId,
      supplierId,
      supplierVariantId: v.vid,
      supplierSKU: (v.variantSku || v.vid).slice(0, 120),
      variantName: (v.variantNameEn || v.variantName || v.variantKey || v.variantSku || v.vid).slice(0, 200),
      attributes: buildVariantAttributes(v),
      supplierCost: cost,
      currency: 'USD',
      stockStatus: inv.stockStatus,
      shippingStatus,
      verifiedStock: inv.verifiedStock,
      weight: typeof v.variantWeight === 'number' && v.variantWeight >= 0 ? v.variantWeight : null,
      length: typeof v.variantLength === 'number' && v.variantLength >= 0 ? v.variantLength : null,
      width: typeof v.variantWidth === 'number' && v.variantWidth >= 0 ? v.variantWidth : null,
      height: typeof v.variantHeight === 'number' && v.variantHeight >= 0 ? v.variantHeight : null,
      barcode: (v.barcode || '').slice(0, 120),
      imageUrl: finalImgUrl,
      sourceImageUrl: sourceImg,
      imageImportStatus,
      sellingPrice: input.existingVariantSellingPrices?.[v.vid] ?? null,
      isActive: inv.stockStatus !== 'OUT_OF_STOCK',
    };
  });

  // 6. Supplier cost stays STRICTLY in supplierProducts & productVariants (never public products)
  const variantCosts = variantDocs.map((v) => v.supplierCost).filter((c) => c > 0);
  const minSupplierCostUsd =
    variantCosts.length > 0
      ? Math.min(...variantCosts)
      : typeof detail.sellPriceUsd === 'number' && Number.isFinite(detail.sellPriceUsd) && detail.sellPriceUsd >= 0
        ? Math.round(detail.sellPriceUsd * 100) / 100
        : 0;

  if (minSupplierCostUsd === 0) {
    warnings.push('Supplier cost was missing or zero in CJ response. Verify cost manually before setting SKART selling price.');
  }

  // 7. Strict pricing & publication protection:
  //    - New import: sellingPrice = 0, compareAtPrice = 0, DRAFT, isActive = false
  //    - Explicit update: ALWAYS preserve existing sellingPrice, compareAtPrice, publicationStatus, isActive
  const isUpdate = Boolean(isDuplicate && input.updateExisting);
  const sellingPrice = isUpdate && input.existingProduct ? input.existingProduct.sellingPrice : 0;
  const compareAtPrice =
    isUpdate && input.existingProduct
      ? Math.max(input.existingProduct.sellingPrice, input.existingProduct.compareAtPrice)
      : 0;
  const publicationStatus: ProductPublicationStatus =
    isUpdate && input.existingProduct?.publicationStatus
      ? input.existingProduct.publicationStatus
      : 'DRAFT';
  const isActive = isUpdate && input.existingProduct ? input.existingProduct.isActive : false;

  const needsReview = dedupedVariants.length === 0 || publicImages.length === 0 || minSupplierCostUsd === 0;
  const importStatus: CjImportStatus = needsReview ? 'NEEDS_ADMIN_REVIEW' : 'IMPORTED_DRAFT';

  const cleanDesc = stripHtmlForCatalog(detail.description);
  const shortDescription = cleanDesc.slice(0, 220);

  const colors =
    detail.availableColors.length > 0
      ? detail.availableColors.slice(0, 20).map((name) => ({ name: name.slice(0, 60), hex: '#111827' }))
      : [{ name: 'Standard', hex: '#111827' }];
  const sizes =
    detail.availableSizes.length > 0
      ? detail.availableSizes.slice(0, 20).map((s) => s.slice(0, 40))
      : ['One Size'];

  const publicVariants = colors.flatMap((c) =>
    sizes.map((s) => ({
      color: c.name,
      colorHex: c.hex,
      size: s,
      inStock: anyVerifiedStock && totalVerifiedStock > 0,
    }))
  ).slice(0, 40);

  const primarySku = (detail.productSku || dedupedVariants[0]?.variantSku || cjProductId).slice(0, 120);

  const productDoc: PlannedProductDoc = {
    productId: effectiveProductId,
    slug: safeSlug(`${productName}-${cjProductId.slice(-6)}`),
    name: productName,
    brand: 'CJdropshipping Supplier',
    categoryId: resolvedCategoryId.slice(0, 80),
    shortDescription,
    description: cleanDesc,
    highlights: [],
    images: publicImages,
    sellingPrice,
    compareAtPrice,
    colors,
    sizes,
    variants: publicVariants,
    collections: [],
    inStock: anyVerifiedStock && totalVerifiedStock > 0,
    stockQuantity: anyVerifiedStock ? totalVerifiedStock : 0,
    codEligibleByProduct: false,
    supplierSupportsCod: false,
    supplierId: supplierId.slice(0, 80),
    supplierProductId: cjProductId.slice(0, 120),
    supplierSKU: primarySku,
    supplierRefLabel: 'CJdropshipping (Verification Required)',
    fulfilmentTypeLabel: 'Cross-Border Supplier (Unverified)',
    supportedShippingMethodIds: [],
    returnWindowDays: 7,
    estimatedDaysMin: 1,
    estimatedDaysMax: 1,
    shippingChargeInr: 0,
    freeDeliveryEligible: false,
    isDemoData: false,
    isActive,
    importStatus,
    publicationStatus,
    sourceImageAttribution: imageAttribution.slice(0, 20),
    rating: isUpdate && input.existingProduct?.rating ? input.existingProduct.rating : 0,
    reviewCount: isUpdate && input.existingProduct?.reviewCount ? input.existingProduct.reviewCount : 0,
  };

  const supplierProductDoc: PlannedSupplierProductDoc = {
    supplierProductId,
    productId: effectiveProductId,
    skartProductId: effectiveProductId,
    supplierId,
    externalProductId: cjProductId.slice(0, 120),
    externalSKU: primarySku,
    supplierSKU: primarySku,
    supplierCost: minSupplierCostUsd,
    purchaseCost: minSupplierCostUsd,
    supplierVariantId: (dedupedVariants[0]?.vid || '').slice(0, 120),
    currency: 'USD',
    wholesaleCurrency: 'USD',
    stockQuantity: anyVerifiedStock ? totalVerifiedStock : 0,
    codSupportedBySupplierSku: false,
  };

  const mappingDoc: PlannedProductSupplierMappingDoc = {
    mappingId: effectiveMappingId,
    skartProductId: effectiveProductId,
    supplierId,
    supplierProductId,
    supplierVariantId: (dedupedVariants[0]?.vid || '').slice(0, 120),
    supplierSKU: primarySku,
    priority: 1,
    isActive: false,
  };

  const pricingPreview = input.pricingRules
    ? calculateRuleBasedPrice({
        supplierCostUsd: minSupplierCostUsd > 0 ? minSupplierCostUsd : null,
        verifiedShippingCostInr: input.shippingCostInr,
        verifiedShippingCostUsd: input.shippingCostUsd,
        categoryId: resolvedCategoryId,
        productId: effectiveProductId,
        existingSellingPrice: isUpdate ? sellingPrice : undefined,
        existingCompareAtPrice: isUpdate ? compareAtPrice : undefined,
        rules: input.pricingRules,
      })
    : undefined;

  if (input.pricingRules && !isValidExchangeRate(input.pricingRules.usdToInrRate)) {
    warnings.push(
      'USD to INR exchange rate is missing or invalid; automatic INR pricing calculation is blocked until configured in Admin Pricing Rules.'
    );
  }

  const variantPricingPreviews: Record<string, VariantPricingBreakdown> | undefined =
    input.pricingRules
      ? Object.fromEntries(
          variantDocs.map((vd) => [
            vd.variantId,
            calculateVariantPricingBreakdown({
              supplierCost: vd.supplierCost,
              currency: vd.currency,
              categoryId: resolvedCategoryId,
              productSellingPriceInr: isUpdate ? sellingPrice : pricingPreview?.sellingPrice ?? 0,
              variantSellingPriceInr: vd.sellingPrice,
              verifiedShippingCostInr: input.shippingCostInr,
              verifiedShippingCostUsd: input.shippingCostUsd,
              rules: input.pricingRules!,
            }),
          ])
        )
      : undefined;

  return {
    ok: true,
    status: importStatus,
    productId: effectiveProductId,
    supplierProductId,
    mappingId: effectiveMappingId,
    warnings,
    deduplicatedVariantCount,
    isUpdate,
    productDoc,
    supplierProductDoc,
    mappingDoc,
    variantDocs,
    imageAttribution: imageAttribution.slice(0, 20),
    ...(pricingPreview ? { pricingPreview } : {}),
    ...(variantPricingPreviews ? { variantPricingPreviews } : {}),
  };
}

/**
 * Customer storefront visibility guard (Phase 5F).
 * Only published, active products with valid required fields & sellingPrice > 0 are visible.
 * Legacy seeded products without `publicationStatus` remain visible only when `isActive === true` and `sellingPrice > 0`.
 */
export function isProductVisibleOnStorefront(data: Record<string, unknown>): boolean {
  if (data.isDemoData === true) return false;
  if (data.isActive !== true) return false;
  const pubStatus = typeof data.publicationStatus === 'string' ? data.publicationStatus : undefined;
  if (pubStatus === 'DRAFT' || pubStatus === 'ARCHIVED') return false;
  if (pubStatus !== undefined && pubStatus !== 'PUBLISHED') return false;

  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const categoryId = typeof data.categoryId === 'string' ? data.categoryId.trim() : '';
  const sellingPrice = typeof data.sellingPrice === 'number' ? data.sellingPrice : 0;

  if (name.length < 2 || !categoryId || !Number.isFinite(sellingPrice) || sellingPrice <= 0) {
    return false;
  }
  return true;
}

export interface PublishReadinessResult {
  ready: boolean;
  blockers: string[];
}

/**
 * Admin publish gate (Phase 5F): prevents accidental publishing of incomplete drafts,
 * ₹0 products, or supplier-imported products without active variants.
 */
export function evaluateProductPublishReadiness(
  product: {
    name: string;
    categoryId: string;
    sellingPrice: number;
    compareAtPrice: number;
    images: Array<{ src?: string; artworkKey?: string }>;
    supplierProductId?: string;
  },
  variants: Array<{ isActive: boolean }>
): PublishReadinessResult {
  const blockers: string[] = [];
  if (product.name.trim().length < 2) blockers.push('Product name is required.');
  if (!product.categoryId.trim()) blockers.push('A SKART category must be assigned.');
  if (!Number.isFinite(product.sellingPrice) || product.sellingPrice <= 0) {
    blockers.push('Set a SKART selling price greater than ₹0 before publishing.');
  }
  if (product.compareAtPrice < product.sellingPrice) {
    blockers.push('Compare-at price must be greater than or equal to selling price.');
  }
  const hasImage = product.images.some((i) => Boolean(i.src?.trim() || i.artworkKey?.trim()));
  if (!hasImage) {
    blockers.push('Add at least one valid product image before publishing.');
  }
  if (product.supplierProductId && variants.length > 0 && !variants.some((v) => v.isActive)) {
    blockers.push('Activate at least one variant before publishing.');
  }
  return {
    ready: blockers.length === 0,
    blockers,
  };
}
