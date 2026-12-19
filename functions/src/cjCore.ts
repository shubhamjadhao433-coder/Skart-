import * as crypto from 'node:crypto';

/**
 * Standalone, pure helper utilities for SKART CJdropshipping Cloud Functions (Phase 5G).
 *
 * Packaged directly inside `functions/src/` so Firebase Cloud Build deploys cleanly
 * without cross-directory imports outside the `functions/` bundle.
 */

export const CJ_API_BASE_URL = 'https://developers.cjdropshipping.com/api2.0/v1';
export const TOKEN_REFRESH_BUFFER_MS = 24 * 60 * 60 * 1000;
export const MIN_CJ_REQUEST_INTERVAL_MS = 1100; // CJ API QPS=1 protection
export const CJ_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const CJ_INDIA_COUNTRY_CODE = 'IN';

export const CJ_ENDPOINTS = {
  getAccessToken: 'POST /api2.0/v1/authentication/getAccessToken',
  refreshAccessToken: 'POST /api2.0/v1/authentication/refreshAccessToken',
  getCategory: 'GET /api2.0/v1/product/getCategory',
  listProductsV2: 'GET /api2.0/v1/product/listV2',
  productDetailQuery: 'POST /api2.0/v1/product/productDetail/query',
  productVariantQuery: 'GET /api2.0/v1/product/variant/query',
  stockByVid: 'GET /api2.0/v1/product/stock/queryByVid',
  stockBySku: 'GET /api2.0/v1/product/stock/queryBySku',
  inventoryByPid: 'GET /api2.0/v1/product/stock/getInventoryByPid',
  availableLogistics: 'POST /api2.0/v1/logistic/getAvailableLogistics',
  reachableCountry: 'POST /api2.0/v1/logistic/getReachableCountry',
  freightCalculate: 'POST /api2.0/v1/logistic/freightCalculate',
  freightCalculateTip: 'POST /api2.0/v1/logistic/freightCalculateTip',
} as const;

export function redactCjSecrets(msg: string): string {
  return String(msg || '')
    .replace(/CJUserNum@api@[A-Za-z0-9_-]+/g, '[REDACTED_CJ_API_KEY]')
    .replace(/CJ-Access-Token(["'\s:=]+)[^"',\s}]+/gi, 'CJ-Access-Token$1[REDACTED]')
    .replace(
      /(accessToken|refreshToken|apiKey|webhookSecret|secret|authorization)(["'\s:=]+)[^"',\s}]+/gi,
      '$1$2[REDACTED]'
    )
    .slice(0, 380);
}

/**
 * Constant-time HMAC-SHA256 webhook signature verification.
 * Rejects missing, malformed, or mismatched signatures before any processing.
 */
export function verifyWebhookSignature(params: {
  rawBody: string | Buffer;
  signatureHeader: string;
  secret: string;
}): boolean {
  if (!params.secret || !params.signatureHeader || !params.rawBody) {
    return false;
  }
  const bodyBuf = Buffer.isBuffer(params.rawBody)
    ? params.rawBody
    : Buffer.from(params.rawBody, 'utf8');
  if (bodyBuf.length === 0) return false;

  const expectedHex = crypto
    .createHmac('sha256', params.secret)
    .update(bodyBuf)
    .digest('hex');

  const providedHex = params.signatureHeader
    .replace(/^sha256=/i, '')
    .trim()
    .toLowerCase();

  if (!/^[a-f0-9]{64}$/.test(providedHex)) return false;

  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(providedHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Generates a deterministic idempotency key for incoming webhook events
 * so retries / replays cannot be processed twice.
 */
export function buildWebhookEventId(params: {
  supplierId: string;
  explicitEventId?: string;
  rawBody: string | Buffer;
}): string {
  const prefix = params.supplierId.replace(/[^a-z0-9_-]/gi, '').toLowerCase().slice(0, 24) || 'cj';
  if (params.explicitEventId && /^[a-zA-Z0-9._:-]{4,100}$/.test(params.explicitEventId.trim())) {
    const clean = params.explicitEventId.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    return `wh_${prefix}_${clean}`.slice(0, 128);
  }
  const digest = crypto
    .createHash('sha256')
    .update(Buffer.isBuffer(params.rawBody) ? params.rawBody : Buffer.from(params.rawBody, 'utf8'))
    .digest('hex')
    .slice(0, 32);
  return `wh_${prefix}_${digest}`;
}

export function evaluateCjTokenState(
  token: { accessToken?: string; accessTokenExpiryDate?: string } | null | undefined,
  nowMs = Date.now()
): { status: 'missing' | 'valid' | 'expiring_soon' | 'expired'; expiresInMs: number } {
  if (!token?.accessToken || !token.accessTokenExpiryDate) {
    return { status: 'missing', expiresInMs: 0 };
  }
  const exp = Date.parse(token.accessTokenExpiryDate);
  if (!Number.isFinite(exp)) {
    return { status: 'expired', expiresInMs: 0 };
  }
  const diff = exp - nowMs;
  if (diff <= 0) return { status: 'expired', expiresInMs: 0 };
  if (diff <= TOKEN_REFRESH_BUFFER_MS) return { status: 'expiring_soon', expiresInMs: diff };
  return { status: 'valid', expiresInMs: diff };
}

export function canUseCjRefreshToken(
  token: { refreshToken?: string; refreshTokenExpiryDate?: string } | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!token?.refreshToken || !token.refreshTokenExpiryDate) return false;
  const exp = Date.parse(token.refreshTokenExpiryDate);
  return Number.isFinite(exp) && exp > nowMs;
}

export function validateCjProductId(
  raw: unknown
): { ok: true; productId: string } | { ok: false; error: string } {
  const id = typeof raw === 'string' ? raw.trim() : '';
  if (!id) return { ok: false, error: 'CJ productId is required.' };
  if (id.length > 120 || !/^[a-zA-Z0-9_-]+$/.test(id)) {
    return { ok: false, error: 'CJ productId contains invalid characters.' };
  }
  return { ok: true, productId: id };
}

export function validateCjSku(
  raw: unknown
): { ok: true; sku: string } | { ok: false; error: string } {
  const sku = typeof raw === 'string' ? raw.trim() : '';
  if (!sku) return { ok: false, error: 'CJ SKU is required.' };
  if (sku.length > 120 || !/^[a-zA-Z0-9._-]+$/.test(sku)) {
    return { ok: false, error: 'CJ SKU contains invalid characters.' };
  }
  return { ok: true, sku };
}

export function validateCountryIso2(
  raw: unknown,
  fallback = 'CN'
): { ok: true; code: string } | { ok: false; error: string } {
  const value = (typeof raw === 'string' && raw.trim() ? raw.trim() : fallback).toUpperCase();
  if (!/^[A-Z]{2}$/.test(value)) {
    return { ok: false, error: 'Country code must be a valid 2-letter ISO code (e.g., CN, IN, US).' };
  }
  return { ok: true, code: value };
}

export function validateLogisticsName(
  raw: unknown
): { ok: true; logisticsName: string } | { ok: false; error: string } {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name || name.length > 120) {
    return { ok: false, error: 'A valid logisticsName (1–120 characters) is required.' };
  }
  if (/[\r\n\0<>]/.test(name)) {
    return { ok: false, error: 'logisticsName contains disallowed characters.' };
  }
  return { ok: true, logisticsName: name };
}

export function validateOptionalIndianPincode(
  raw: unknown
): { ok: true; pincode: string | undefined } | { ok: false; error: string } {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { ok: true, pincode: undefined };
  }
  const pin = String(raw).trim();
  if (!/^[1-9][0-9]{5}$/.test(pin)) {
    return { ok: false, error: 'Indian PIN code must be a valid 6-digit number.' };
  }
  return { ok: true, pincode: pin };
}

export function validatePositiveQuantity(
  raw: unknown
): { ok: true; quantity: number } | { ok: false; error: string } {
  const num = Number(raw ?? 1);
  if (!Number.isInteger(num) || num < 1 || num > 1000) {
    return { ok: false, error: 'Quantity must be an integer between 1 and 1000.' };
  }
  return { ok: true, quantity: num };
}

export interface ValidatedProductListQuery {
  page: number;
  size: number;
  keyWord?: string;
  categoryId?: string;
  countryCode?: string;
  startSellPrice?: number;
  endSellPrice?: number;
}

export function validateCjProductListQuery(
  raw: Record<string, unknown>
): { ok: true; query: ValidatedProductListQuery } | { ok: false; error: string } {
  const page = Number(raw.page ?? 1);
  const size = Number(raw.size ?? 10);
  if (!Number.isInteger(page) || page < 1 || page > 1000) {
    return { ok: false, error: 'page must be an integer between 1 and 1000.' };
  }
  if (!Number.isInteger(size) || size < 1 || size > 50) {
    return { ok: false, error: 'size must be an integer between 1 and 50.' };
  }

  const out: ValidatedProductListQuery = { page, size };
  if (typeof raw.keyWord === 'string' && raw.keyWord.trim()) {
    out.keyWord = raw.keyWord.trim().slice(0, 120);
  }
  if (typeof raw.categoryId === 'string' && raw.categoryId.trim()) {
    const cid = raw.categoryId.trim();
    if (!/^[a-zA-Z0-9_-]{1,120}$/.test(cid)) {
      return { ok: false, error: 'categoryId contains invalid characters.' };
    }
    out.categoryId = cid;
  }
  if (typeof raw.countryCode === 'string' && raw.countryCode.trim()) {
    const cc = validateCountryIso2(raw.countryCode);
    if (!cc.ok) return cc;
    out.countryCode = cc.code;
  }
  if (raw.startSellPrice !== undefined && raw.startSellPrice !== '') {
    const sp = Number(raw.startSellPrice);
    if (!Number.isFinite(sp) || sp < 0 || sp > 1000000) {
      return { ok: false, error: 'startSellPrice must be a non-negative number.' };
    }
    out.startSellPrice = sp;
  }
  if (raw.endSellPrice !== undefined && raw.endSellPrice !== '') {
    const ep = Number(raw.endSellPrice);
    if (!Number.isFinite(ep) || ep < 0 || ep > 1000000) {
      return { ok: false, error: 'endSellPrice must be a non-negative number.' };
    }
    if (out.startSellPrice !== undefined && ep < out.startSellPrice) {
      return { ok: false, error: 'endSellPrice must be >= startSellPrice.' };
    }
    out.endSellPrice = ep;
  }
  return { ok: true, query: out };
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

function isPrivateOrRawIpHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h === '::1') {
    return true;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
  if (h.startsWith('[') || h.includes(':')) return true;
  return false;
}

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
  if (isPrivateOrRawIpHost(parsed.hostname)) return false;

  const host = parsed.hostname.toLowerCase();
  return ALLOWED_IMAGE_HOST_SUFFIXES.some((suffix) =>
    suffix.startsWith('.') ? host.endsWith(suffix) : host === suffix
  );
}

/**
 * Simple sliding-window per-admin rate limiter inside each Cloud Function instance.
 * Complements upstream CJ QPS=1 pacing.
 */
export function checkPerAdminRateLimit(
  buckets: Map<string, number[]>,
  uid: string,
  maxRequests = 30,
  windowMs = 60_000,
  nowMs = Date.now()
): { allowed: boolean; retryAfterMs: number } {
  const existing = (buckets.get(uid) ?? []).filter((ts) => nowMs - ts < windowMs);
  if (existing.length >= maxRequests) {
    const oldest = existing[0] ?? nowMs;
    return { allowed: false, retryAfterMs: Math.max(250, windowMs - (nowMs - oldest)) };
  }
  existing.push(nowMs);
  if (buckets.size >= 500) {
    const firstKey = buckets.keys().next().value;
    if (firstKey) buckets.delete(firstKey);
  }
  buckets.set(uid, existing);
  return { allowed: true, retryAfterMs: 0 };
}

export function parseCjPriceToUsd(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.round(raw * 100) / 100;
  }
  if (typeof raw === 'string') {
    const first = raw.split(/[-–—]/)[0]?.replace(/[^0-9.]/g, '') ?? '';
    const parsed = Number(first);
    if (first && Number.isFinite(parsed) && parsed >= 0) {
      return Math.round(parsed * 100) / 100;
    }
  }
  return null;
}

export function parseCjImageList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((u) => (typeof u === 'string' ? u.trim() : ''))
      .filter((u) => /^https:\/\//i.test(u))
      .slice(0, 12);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const arr = JSON.parse(trimmed) as unknown;
        if (Array.isArray(arr)) return parseCjImageList(arr);
      } catch {
        // fall through
      }
    }
    return /^https:\/\//i.test(trimmed) ? [trimmed] : [];
  }
  return [];
}

export interface FlatCjCategory {
  cjCategoryId: string;
  categoryId: string;
  name: string;
  level: 1 | 2 | 3;
  parentId: string | null;
  parentPath: string;
}

export function flattenCjCategories(rawData: unknown): FlatCjCategory[] {
  const roots = Array.isArray(rawData)
    ? rawData
    : rawData &&
        typeof rawData === 'object' &&
        Array.isArray((rawData as { categoryFirstList?: unknown[] }).categoryFirstList)
      ? (rawData as { categoryFirstList: unknown[] }).categoryFirstList
      : [];

  const out: FlatCjCategory[] = [];
  const seen = new Set<string>();

  const push = (cat: FlatCjCategory) => {
    if (!cat.cjCategoryId || !cat.name || seen.has(cat.cjCategoryId)) return;
    seen.add(cat.cjCategoryId);
    out.push(cat);
  };

  for (const r1 of roots) {
    const c1 = (r1 ?? {}) as Record<string, unknown>;
    const id1 = String(c1.categoryFirstId ?? c1.categoryId ?? '').trim();
    const name1 = String(c1.categoryFirstName ?? c1.categoryName ?? '').trim();
    if (id1 && name1) push({ cjCategoryId: id1, categoryId: id1, name: name1, level: 1, parentId: null, parentPath: name1 });

    const lvl2 = Array.isArray(c1.categoryFirstList) ? c1.categoryFirstList : [];
    for (const r2 of lvl2) {
      const c2 = (r2 ?? {}) as Record<string, unknown>;
      const id2 = String(c2.categorySecondId ?? c2.categoryId ?? '').trim();
      const name2 = String(c2.categorySecondName ?? c2.categoryName ?? '').trim();
      const path2 = name1 ? `${name1} / ${name2}` : name2;
      if (id2 && name2) push({ cjCategoryId: id2, categoryId: id2, name: name2, level: 2, parentId: id1 || null, parentPath: path2 });

      const lvl3 = Array.isArray(c2.categorySecondList) ? c2.categorySecondList : [];
      for (const r3 of lvl3) {
        const c3 = (r3 ?? {}) as Record<string, unknown>;
        const id3 = String(c3.categoryId ?? c3.categoryThirdId ?? '').trim();
        const name3 = String(c3.categoryName ?? c3.categoryThirdName ?? '').trim();
        const path3 = path2 ? `${path2} / ${name3}` : name3;
        if (id3 && name3) push({ cjCategoryId: id3, categoryId: id3, name: name3, level: 3, parentId: id2 || null, parentPath: path3 });
      }
    }
  }
  return out;
}
