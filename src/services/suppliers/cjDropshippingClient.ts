import { SupplierIntegrationError } from './errors.ts';

/**
 * Official verified CJdropshipping API V2.0 endpoints.
 * Source: https://developers.cjdropshipping.com/api2.0/v1
 * No undocumented or invented endpoints are included.
 */
export const CJ_API_BASE_URL = 'https://developers.cjdropshipping.com/api2.0/v1';

export const CJ_ENDPOINTS = {
  getAccessToken: `${CJ_API_BASE_URL}/authentication/getAccessToken`,
  refreshAccessToken: `${CJ_API_BASE_URL}/authentication/refreshAccessToken`,
  getCategory: `${CJ_API_BASE_URL}/product/getCategory`,
  listProductsV2: `${CJ_API_BASE_URL}/product/listV2`,
  productDetailQuery: `${CJ_API_BASE_URL}/product/productDetail/query`,
  queryProduct: `${CJ_API_BASE_URL}/product/query`,
  queryVariants: `${CJ_API_BASE_URL}/product/variant/query`,
  queryStockByVid: `${CJ_API_BASE_URL}/product/stock/queryByVid`,
  queryStockBySku: `${CJ_API_BASE_URL}/product/stock/queryBySku`,
  getInventoryByPid: `${CJ_API_BASE_URL}/product/stock/getInventoryByPid`,
  getAvailableLogistics: `${CJ_API_BASE_URL}/logistic/getAvailableLogistics`,
  getReachableCountry: `${CJ_API_BASE_URL}/logistic/getReachableCountry`,
  freightCalculate: `${CJ_API_BASE_URL}/logistic/freightCalculate`,
  freightCalculateTip: `${CJ_API_BASE_URL}/logistic/freightCalculateTip`,
} as const;

export const CJ_TOKEN_REFRESH_BUFFER_MS = 24 * 60 * 60 * 1000; // Refresh 24h before expiry
export const CJ_INDIA_COUNTRY_CODE = 'IN';

export interface CjApiEnvelope<T> {
  code: number;
  result: boolean;
  message: string;
  data: T;
  requestId?: string;
  success?: boolean;
}

export interface CjAuthTokenData {
  openId?: number;
  accessToken: string;
  accessTokenExpiryDate: string;
  refreshToken: string;
  refreshTokenExpiryDate: string;
  createDate?: string;
}

export interface CjTokenState {
  status: 'missing' | 'valid' | 'needs_refresh' | 'expired';
  expiresAtMs: number | null;
  refreshExpiresAtMs: number | null;
}

export interface CjCategoryNodeRaw {
  categoryId?: string;
  categoryName?: string;
  categoryFirstId?: string;
  categoryFirstName?: string;
  categoryFirstList?: CjCategoryNodeRaw[];
  categorySecondId?: string;
  categorySecondName?: string;
  categorySecondList?: CjCategoryNodeRaw[];
  categoryThirdList?: CjCategoryNodeRaw[];
  categoryList?: CjCategoryNodeRaw[];
}

export interface FlattenedCjCategory {
  cjCategoryId: string;
  name: string;
  parentPath: string;
  level: 1 | 2 | 3;
  mappedSkartCategoryId: string;
}

export interface CjProductVariantRaw {
  vid?: string;
  variantSku?: string;
  variantNameEn?: string;
  variantKey?: string;
  variantImage?: string;
  variantSellPrice?: number | string;
}

export interface CjProductDetailRaw {
  pid?: string;
  productNameEn?: string;
  description?: string;
  productImage?: string;
  productImageSet?: string[];
  categoryId?: string;
  variants?: CjProductVariantRaw[];
}

export interface CjMappedProductDraft {
  externalProductId: string;
  name: string;
  description: string;
  images: string[];
  cjCategoryId: string;
  currency: 'USD';
  purchaseCostMinUsd: number;
  variants: Array<{
    externalVariantId: string;
    supplierSku: string;
    variantName: string;
    imageUrl: string;
    purchaseCostUsd: number;
  }>;
  /** Invariant: CJ sync never supplies or overwrites SKART sellingPrice. */
  sellingPricePreserved: true;
}

export interface CjStockQueryRaw {
  totalInventory?: number;
  totalInventoryNum?: number;
  cjInventory?: number;
  factoryInventory?: number;
  countryCode?: string;
  stock?: Array<{
    stockId?: string;
    countryCode?: string;
    inventory?: number;
    factoryInventory?: number;
  }>;
}

export interface CjNormalizedStock {
  vid: string;
  totalAvailable: number;
  cjWarehouseStock: number;
  factoryStock: number;
  inStock: boolean;
  warehouses: Array<{ countryCode: string; cjInventory: number; factoryInventory: number }>;
  syncedAtIso: string;
}

export interface CjFreightOptionRaw {
  logisticName?: string;
  logisticPrice?: number | string;
  logisticPriceCn?: number | string;
  logisticAging?: string;
}

export interface CjShippingQuoteResult {
  destinationCountry: string;
  shipsToDestination: boolean;
  options: Array<{
    logisticName: string;
    shippingCostUsd: number;
    estimatedDeliveryDays: string;
    codSupported: false;
  }>;
  codStatus: 'ELIGIBILITY_UNKNOWN';
  codNote: string;
}

export interface CjOrderDryRunInput {
  skartOrderId: string;
  idempotencyKey: string;
  destinationCountry: string;
  deliveryPincode: string;
  paymentVerified: boolean;
  adminApproved: boolean;
  items: Array<{
    skartProductId: string;
    vid: string;
    supplierSku: string;
    quantity: number;
    availableStock: number;
  }>;
  shippingOptionAvailable: boolean;
}

export interface CjOrderDryRunPreview {
  dryRun: true;
  submitted: false;
  submissionEnabled: false;
  validForFutureSubmission: boolean;
  blockers: string[];
  skartOrderId: string;
  idempotencyKey: string;
  destinationCountry: string;
  deliveryPincode: string;
  itemCount: number;
  lines: Array<{ vid: string; supplierSku: string; quantity: number }>;
  codStatus: 'ELIGIBILITY_UNKNOWN';
  defaultPaymentMethod: 'upi';
  generatedAtIso: string;
}

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

/** Redacts any token-like strings from error messages before logging or displaying. */
export function redactCjSecrets(text: string): string {
  return text
    .replace(/CJUserNum@api@[A-Za-z0-9_-]+/g, '[REDACTED_CJ_API_KEY]')
    .replace(/(accessToken|refreshToken|apiKey)(["'\s:=]+)[^"',\s}]+/gi, '$1$2[REDACTED]')
    .slice(0, 300);
}

/**
 * Evaluates current CJ access/refresh token expiry status.
 * Official CJ V2.0 tokens have a 180-day lifespan.
 */
export function evaluateCjTokenState(
  token: Partial<CjAuthTokenData> | null | undefined,
  nowMs: number = Date.now()
): CjTokenState {
  if (!token || !token.accessToken || !token.accessTokenExpiryDate) {
    return { status: 'missing', expiresAtMs: null, refreshExpiresAtMs: null };
  }
  const expiresAtMs = Date.parse(token.accessTokenExpiryDate);
  const refreshExpiresAtMs = token.refreshTokenExpiryDate
    ? Date.parse(token.refreshTokenExpiryDate)
    : null;

  if (!Number.isFinite(expiresAtMs)) {
    return { status: 'expired', expiresAtMs: null, refreshExpiresAtMs };
  }
  if (nowMs >= expiresAtMs) {
    return { status: 'expired', expiresAtMs, refreshExpiresAtMs };
  }
  if (expiresAtMs - nowMs <= CJ_TOKEN_REFRESH_BUFFER_MS) {
    return { status: 'needs_refresh', expiresAtMs, refreshExpiresAtMs };
  }
  return { status: 'valid', expiresAtMs, refreshExpiresAtMs };
}

/** Maps a CJ category name heuristically to one of the 7 SKART storefront departments. */
export function suggestSkartCategoryId(cjName: string): string {
  const n = cjName.toLowerCase();
  if (/phone|electronic|computer|audio|headphone|gadget|camera|led|cable|smartwatch/.test(n)) {
    return 'electronics';
  }
  if (/shoe|sneaker|boot|sandal|footwear|heel/.test(n)) {
    return 'shoes';
  }
  if (/beauty|skin|makeup|hair|cosmetic|nail|perfume|care/.test(n)) {
    return 'beauty';
  }
  if (/home|kitchen|garden|lamp|cookware|furniture|decor|bedding|storage/.test(n)) {
    return 'home-kitchen';
  }
  if (/toy|kid|baby|game|doll|puzzle|rc |block/.test(n)) {
    return 'toys';
  }
  if (/cloth|apparel|shirt|dress|jacket|fashion|men|women|hoodie|bag|jewelry|watch/.test(n)) {
    return 'fashion';
  }
  return 'lifestyle';
}

/** Validates that a CJ `/product/getCategory` payload is an array or has `categoryFirstList`. */
export function assertValidCjCategoryData(rawData: unknown): CjCategoryNodeRaw[] {
  if (Array.isArray(rawData)) {
    return rawData as CjCategoryNodeRaw[];
  }
  if (
    rawData &&
    typeof rawData === 'object' &&
    Array.isArray((rawData as { categoryFirstList?: unknown }).categoryFirstList)
  ) {
    return (rawData as { categoryFirstList: CjCategoryNodeRaw[] }).categoryFirstList;
  }
  throw new SupplierIntegrationError({
    code: 'INVALID_RESPONSE',
    supplierId: 'cjdropshipping',
    operation: 'getCategory',
    message: 'CJ category response payload was missing a valid category list.',
    retryable: false,
  });
}

/** Deterministic Firestore document ID preventing duplicate mappings per supplier + external ID. */
export function buildSupplierCategoryDocId(supplierId: string, externalCategoryId: string): string {
  const safeSupplier = supplierId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 24) || 'supplier';
  const safeExt = externalCategoryId
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 96);
  if (!safeExt) {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId,
      operation: 'mapCategory',
      message: 'External category ID is required to build a mapping ID.',
      retryable: false,
    });
  }
  return `${safeSupplier}_${safeExt}`.slice(0, 128);
}

/** Flattens CJ's 3-level category tree and prevents duplicate category IDs. */
export function flattenCjCategories(rawData: unknown): FlattenedCjCategory[] {
  const seen = new Set<string>();
  const out: FlattenedCjCategory[] = [];

  const push = (id: string, name: string, parentPath: string, level: 1 | 2 | 3) => {
    const cleanId = id.trim();
    const cleanName = name.trim();
    if (!cleanId || !cleanName || seen.has(cleanId)) return;
    seen.add(cleanId);
    out.push({
      cjCategoryId: cleanId,
      name: cleanName.slice(0, 120),
      parentPath: parentPath.slice(0, 240),
      level,
      mappedSkartCategoryId: suggestSkartCategoryId(`${parentPath} ${cleanName}`),
    });
  };

  const level1List: CjCategoryNodeRaw[] = Array.isArray(rawData)
    ? rawData
    : rawData && typeof rawData === 'object' && Array.isArray((rawData as { categoryFirstList?: unknown }).categoryFirstList)
      ? ((rawData as { categoryFirstList: CjCategoryNodeRaw[] }).categoryFirstList)
      : [];

  for (const c1 of level1List) {
    const id1 = String(c1.categoryFirstId ?? c1.categoryId ?? '');
    const name1 = String(c1.categoryFirstName ?? c1.categoryName ?? '');
    if (id1 && name1) push(id1, name1, name1, 1);

    const level2List = Array.isArray(c1.categoryFirstList)
      ? c1.categoryFirstList
      : Array.isArray(c1.categorySecondList)
        ? c1.categorySecondList
        : [];

    for (const c2 of level2List) {
      const id2 = String(c2.categorySecondId ?? c2.categoryId ?? '');
      const name2 = String(c2.categorySecondName ?? c2.categoryName ?? '');
      const path2 = name1 ? `${name1} > ${name2}` : name2;
      if (id2 && name2) push(id2, name2, path2, 2);

      const level3List = Array.isArray(c2.categorySecondList)
        ? c2.categorySecondList
        : Array.isArray(c2.categoryList)
          ? c2.categoryList
          : Array.isArray(c2.categoryThirdList)
            ? c2.categoryThirdList
            : [];

      for (const c3 of level3List) {
        const id3 = String(c3.categoryId ?? '');
        const name3 = String(c3.categoryName ?? '');
        const path3 = path2 ? `${path2} > ${name3}` : name3;
        if (id3 && name3) push(id3, name3, path3, 3);
      }
    }
  }

  return out;
}

function toSafeNonNegNumber(val: unknown): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) && n >= 0 ? n : -1;
}

/**
 * Normalizes an official CJ `/product/query` payload into a SKART supplier draft.
 * Strictly preserves sellingPrice (never computes or overwrites customer price).
 */
export function mapCjProductToSkartDraft(raw: unknown): CjMappedProductDraft {
  if (!raw || typeof raw !== 'object') {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId: 'cjdropshipping',
      operation: 'queryProduct',
      message: 'CJ product detail response was empty or invalid.',
    });
  }
  const p = raw as CjProductDetailRaw;
  const pid = typeof p.pid === 'string' ? p.pid.trim() : '';
  const name = typeof p.productNameEn === 'string' ? p.productNameEn.trim() : '';
  if (!pid || !name) {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId: 'cjdropshipping',
      operation: 'queryProduct',
      message: 'CJ product detail response is missing required pid or productNameEn.',
    });
  }

  const images = Array.from(
    new Set(
      [
        typeof p.productImage === 'string' ? p.productImage.trim() : '',
        ...(Array.isArray(p.productImageSet) ? p.productImageSet.map((u) => String(u).trim()) : []),
      ].filter((u) => /^https?:\/\//i.test(u))
    )
  ).slice(0, 12);

  const rawVariants = Array.isArray(p.variants) ? p.variants : [];
  const variants = rawVariants
    .map((v) => {
      const vid = typeof v.vid === 'string' ? v.vid.trim() : '';
      const sku = typeof v.variantSku === 'string' ? v.variantSku.trim() : '';
      const cost = toSafeNonNegNumber(v.variantSellPrice);
      if (!vid || !sku || cost < 0) return null;
      return {
        externalVariantId: vid,
        supplierSku: sku,
        variantName: String(v.variantNameEn ?? v.variantKey ?? sku).slice(0, 120),
        imageUrl: typeof v.variantImage === 'string' && /^https?:\/\//i.test(v.variantImage) ? v.variantImage : '',
        purchaseCostUsd: cost,
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const purchaseCostMinUsd =
    variants.length > 0 ? Math.min(...variants.map((v) => v.purchaseCostUsd)) : 0;

  return {
    externalProductId: pid,
    name: name.slice(0, 160),
    description: typeof p.description === 'string' ? p.description.slice(0, 4000) : '',
    images,
    cjCategoryId: typeof p.categoryId === 'string' ? p.categoryId.trim() : '',
    currency: 'USD',
    purchaseCostMinUsd,
    variants,
    sellingPricePreserved: true,
  };
}

/** Normalizes `/product/stock/queryByVid` inventory payloads. */
export function normalizeCjStockResponse(
  vid: string,
  raw: unknown,
  nowIso: string = new Date().toISOString()
): CjNormalizedStock {
  if (!raw || typeof raw !== 'object') {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId: 'cjdropshipping',
      operation: 'queryStockByVid',
      message: 'CJ inventory response was empty or invalid.',
    });
  }
  const list = Array.isArray(raw) ? raw : [raw];
  let cjWarehouseStock = 0;
  let factoryStock = 0;
  let totalExplicit: number | null = null;
  const warehouses: CjNormalizedStock['warehouses'] = [];

  for (const item of list as CjStockQueryRaw[]) {
    const cj = Math.max(0, Math.floor(Number(item.cjInventory ?? 0) || 0));
    const fac = Math.max(0, Math.floor(Number(item.factoryInventory ?? 0) || 0));
    cjWarehouseStock += cj;
    factoryStock += fac;

    if (typeof item.totalInventory === 'number' || typeof item.totalInventoryNum === 'number') {
      const t = Math.max(0, Math.floor(Number(item.totalInventory ?? item.totalInventoryNum) || 0));
      totalExplicit = (totalExplicit ?? 0) + t;
    }

    if (Array.isArray(item.stock)) {
      for (const s of item.stock) {
        warehouses.push({
          countryCode: String(s.countryCode ?? item.countryCode ?? '').toUpperCase() || 'UNKNOWN',
          cjInventory: Math.max(0, Math.floor(Number(s.inventory ?? 0) || 0)),
          factoryInventory: Math.max(0, Math.floor(Number(s.factoryInventory ?? 0) || 0)),
        });
      }
    } else if (item.countryCode) {
      warehouses.push({
        countryCode: String(item.countryCode).toUpperCase(),
        cjInventory: cj,
        factoryInventory: fac,
      });
    }
  }

  const totalAvailable = totalExplicit !== null ? totalExplicit : cjWarehouseStock + factoryStock;
  return {
    vid,
    totalAvailable,
    cjWarehouseStock,
    factoryStock,
    inStock: totalAvailable > 0,
    warehouses,
    syncedAtIso: nowIso,
  };
}

/**
 * Normalizes `/logistic/freightCalculate` quotes for a destination country.
 * Does NOT assume every CJ product ships to India.
 * COD status is ALWAYS `ELIGIBILITY_UNKNOWN` until verified directly by CJ for India.
 */
export function normalizeCjFreightQuotes(
  destinationCountry: string,
  raw: unknown
): CjShippingQuoteResult {
  const dest = destinationCountry.trim().toUpperCase();
  const list = Array.isArray(raw) ? (raw as CjFreightOptionRaw[]) : [];

  const options = list
    .map((o) => {
      const name = typeof o.logisticName === 'string' ? o.logisticName.trim() : '';
      const price = toSafeNonNegNumber(o.logisticPrice);
      const aging = typeof o.logisticAging === 'string' ? o.logisticAging.trim() : '';
      if (!name || price < 0) return null;
      return {
        logisticName: name,
        shippingCostUsd: price,
        estimatedDeliveryDays: aging || 'Not provided',
        codSupported: false as const,
      };
    })
    .filter((o): o is NonNullable<typeof o> => o !== null);

  return {
    destinationCountry: dest,
    shipsToDestination: options.length > 0,
    options,
    codStatus: 'ELIGIBILITY_UNKNOWN',
    codNote:
      dest === 'IN'
        ? 'CJdropshipping API V2.0 does not expose verified automated Cash on Delivery availability or INR cash remittance for India. COD stays hidden and UPI/prepaid remains default.'
        : 'CJdropshipping freight API does not expose verified COD eligibility. Keep prepaid payment as default.',
  };
}

/**
 * Strict COD check helper for CJdropshipping India fulfilment.
 * Never returns COD_AVAILABLE unless real provider/shipping COD confirmation exists.
 */
export function verifyCjIndiaCod(): {
  status: 'ELIGIBILITY_UNKNOWN';
  displayCodOption: false;
  defaultPaymentMethod: 'upi';
  reason: string;
} {
  return {
    status: 'ELIGIBILITY_UNKNOWN',
    displayCodOption: false,
    defaultPaymentMethod: 'upi',
    reason:
      'CJdropshipping API V2.0 does not confirm automated Cash on Delivery support for Indian destinations. UPI / prepaid remains the default payment method.',
  };
}

/**
 * Builds a validated order dry-run preview without calling CJ's live order endpoint.
 * Real supplier order submission stays strictly disabled.
 */
export function buildCjOrderDryRunPreview(
  input: CjOrderDryRunInput,
  nowIso: string = new Date().toISOString()
): CjOrderDryRunPreview {
  const blockers: string[] = [];

  if (!input.skartOrderId.trim()) blockers.push('Missing SKART order ID.');
  if (!input.idempotencyKey.trim()) blockers.push('Missing idempotency key.');
  if (!input.paymentVerified) blockers.push('Customer payment has not been server-verified.');
  if (!input.adminApproved) blockers.push('Explicit administrator approval is required before submission.');
  if (!input.shippingOptionAvailable) blockers.push(`No verified CJ shipping route for ${input.destinationCountry}.`);
  if (input.items.length === 0) blockers.push('Order contains no CJ line items.');

  for (const item of input.items) {
    if (!item.vid.trim()) blockers.push(`Line ${item.skartProductId} is missing a CJ variant ID (vid).`);
    if (item.quantity <= 0) blockers.push(`Line ${item.skartProductId} has invalid quantity.`);
    if (item.availableStock < item.quantity) {
      blockers.push(`Line ${item.supplierSku || item.vid} is out of stock (available: ${item.availableStock}).`);
    }
  }

  return {
    dryRun: true,
    submitted: false,
    submissionEnabled: false,
    validForFutureSubmission: blockers.length === 0,
    blockers,
    skartOrderId: input.skartOrderId,
    idempotencyKey: input.idempotencyKey,
    destinationCountry: input.destinationCountry.toUpperCase(),
    deliveryPincode: input.deliveryPincode,
    itemCount: input.items.reduce((sum, i) => sum + Math.max(0, i.quantity), 0),
    lines: input.items.map((i) => ({ vid: i.vid, supplierSku: i.supplierSku, quantity: i.quantity })),
    codStatus: 'ELIGIBILITY_UNKNOWN',
    defaultPaymentMethod: 'upi',
    generatedAtIso: nowIso,
  };
}

/**
 * Performs a verified CJdropshipping API V2.0 HTTP call with strict error normalization,
 * secret redaction, timeout handling, and zero fake fallbacks.
 * Runs server-side (Cloud Functions) or inside unit tests with a mock fetchFn.
 */
export async function callCjApiV2<T>(params: {
  url: string;
  method: 'GET' | 'POST';
  operation: string;
  accessToken?: string;
  body?: unknown;
  fetchFn?: FetchLike;
  timeoutMs?: number;
}): Promise<CjApiEnvelope<T>> {
  const fetcher: FetchLike = params.fetchFn ?? (fetch as unknown as FetchLike);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), params.timeoutMs ?? 15000);

  let res: { ok: boolean; status: number; text: () => Promise<string> };
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (params.method === 'POST') headers['Content-Type'] = 'application/json';
    if (params.accessToken) headers['CJ-Access-Token'] = params.accessToken;

    res = await fetcher(params.url, {
      method: params.method,
      headers,
      body: params.body !== undefined ? JSON.stringify(params.body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    throw new SupplierIntegrationError({
      code: 'SERVER_ERROR',
      supplierId: 'cjdropshipping',
      operation: params.operation,
      message: isAbort
        ? `CJ API request timed out during ${params.operation}.`
        : redactCjSecrets(`Network error calling CJ API (${params.operation}): ${err instanceof Error ? err.message : 'Unknown error'}`),
      retryable: true,
    });
  } finally {
    clearTimeout(timeout);
  }

  if (res.status === 401 || res.status === 403) {
    throw new SupplierIntegrationError({
      code: 'INVALID_CREDENTIALS',
      supplierId: 'cjdropshipping',
      operation: params.operation,
      message: `CJ API rejected credentials or token (HTTP ${res.status}).`,
      retryable: false,
    });
  }
  if (res.status === 429) {
    throw new SupplierIntegrationError({
      code: 'RATE_LIMITED',
      supplierId: 'cjdropshipping',
      operation: params.operation,
      message: 'CJ API rate limit reached (HTTP 429). Wait before retrying (QPS limit).',
      retryable: true,
    });
  }

  const rawText = await res.text();
  let parsed: CjApiEnvelope<T>;
  try {
    parsed = JSON.parse(rawText) as CjApiEnvelope<T>;
  } catch {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId: 'cjdropshipping',
      operation: params.operation,
      message: `CJ API returned non-JSON response (HTTP ${res.status}).`,
      retryable: res.status >= 500,
    });
  }

  if (
    !res.ok ||
    parsed.result === false ||
    parsed.success === false ||
    (typeof parsed.code === 'number' && parsed.code !== 200)
  ) {
    const codeNum = parsed.code;
    const mappedCode =
      codeNum === 1600001 || codeNum === 1600002 || codeNum === 1600003
        ? 'INVALID_CREDENTIALS'
        : codeNum === 1600200 || codeNum === 429
          ? 'RATE_LIMITED'
          : 'SERVER_ERROR';
    throw new SupplierIntegrationError({
      code: mappedCode,
      supplierId: 'cjdropshipping',
      operation: params.operation,
      message: redactCjSecrets(parsed.message || `CJ API returned error code ${codeNum ?? res.status}.`),
      retryable: mappedCode === 'RATE_LIMITED' || res.status >= 500,
    });
  }

  return parsed;
}

export type CjConnectionLabel = 'Connected' | 'Authentication Failed' | 'Not Configured';

/** Maps any CJ auth error to strictly one of the 3 allowed admin status labels. */
export function mapCjAuthErrorToStatusLabel(err: unknown): CjConnectionLabel {
  if (err instanceof SupplierIntegrationError && err.code === 'NOT_CONFIGURED') {
    return 'Not Configured';
  }
  return 'Authentication Failed';
}

/** Returns true only when a stored refreshToken exists and has not passed its expiry date. */
export function canUseCjRefreshToken(
  token: Partial<CjAuthTokenData> | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!token?.refreshToken || !token.refreshTokenExpiryDate) return false;
  const exp = Date.parse(token.refreshTokenExpiryDate);
  return Number.isFinite(exp) && nowMs < exp;
}

function assertValidCjTokenPayload(
  data: Partial<CjAuthTokenData> | undefined,
  operation: 'getAccessToken' | 'refreshAccessToken'
): CjAuthTokenData {
  if (
    !data ||
    typeof data.accessToken !== 'string' ||
    !data.accessToken.trim() ||
    typeof data.accessTokenExpiryDate !== 'string' ||
    !Number.isFinite(Date.parse(data.accessTokenExpiryDate)) ||
    typeof data.refreshToken !== 'string' ||
    !data.refreshToken.trim() ||
    typeof data.refreshTokenExpiryDate !== 'string' ||
    !Number.isFinite(Date.parse(data.refreshTokenExpiryDate))
  ) {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId: 'cjdropshipping',
      operation,
      message: `CJ ${operation} response was missing required token or expiry timestamp fields.`,
    });
  }
  return data as CjAuthTokenData;
}

/** Exchanges an official CJ API Key for accessToken & refreshToken (180-day lifespan). */
export async function fetchCjAccessToken(params: {
  apiKey: string;
  fetchFn?: FetchLike;
}): Promise<CjAuthTokenData> {
  const key = params.apiKey.trim();
  if (!key) {
    throw new SupplierIntegrationError({
      code: 'NOT_CONFIGURED',
      supplierId: 'cjdropshipping',
      operation: 'getAccessToken',
      message: 'CJ_API_KEY is missing in server Secret Manager.',
      retryable: false,
    });
  }
  const env = await callCjApiV2<CjAuthTokenData>({
    url: CJ_ENDPOINTS.getAccessToken,
    method: 'POST',
    operation: 'getAccessToken',
    body: { apiKey: key },
    fetchFn: params.fetchFn,
  });
  return assertValidCjTokenPayload(env.data, 'getAccessToken');
}

/** Refreshes an existing CJ accessToken using its refreshToken. */
export async function refreshCjAccessToken(params: {
  refreshToken: string;
  fetchFn?: FetchLike;
}): Promise<CjAuthTokenData> {
  const rt = params.refreshToken.trim();
  if (!rt) {
    throw new SupplierIntegrationError({
      code: 'INVALID_CREDENTIALS',
      supplierId: 'cjdropshipping',
      operation: 'refreshAccessToken',
      message: 'CJ refreshToken is missing; full re-authentication required.',
    });
  }
  const env = await callCjApiV2<CjAuthTokenData>({
    url: CJ_ENDPOINTS.refreshAccessToken,
    method: 'POST',
    operation: 'refreshAccessToken',
    body: { refreshToken: rt },
    fetchFn: params.fetchFn,
  });
  return assertValidCjTokenPayload(env.data, 'refreshAccessToken');
}

// ==================================================================
// PHASE 5B: CJdropshipping Product Listing V2.0 (Browse Only)
// ==================================================================

export const CJ_LIST_V2_MAX_PAGE = 1000;
export const CJ_LIST_V2_MAX_SIZE = 50; // Controlled cap: listV2 consumes 50 API points/request
export const CJ_LIST_V2_DEFAULT_SIZE = 10;
export const CJ_LIST_V2_POINTS_PER_REQUEST = 50;

export interface CjProductListQuery {
  page: number;
  size: number;
  keyWord?: string;
  categoryId?: string;
  countryCode?: string;
  startSellPrice?: number;
  endSellPrice?: number;
}

export interface CjProductListItem {
  id: string;
  nameEn: string;
  sku: string;
  spu: string | null;
  bigImage: string;
  sellPrice: string | null;
  nowPrice: string | null;
  discountPrice: string | null;
  discountPriceRate: string | null;
  currency: string | null;
  categoryId: string | null;
  oneCategoryName: string | null;
  twoCategoryName: string | null;
  threeCategoryName: string | null;
  warehouseInventoryNum: number | null;
  totalVerifiedInventory: number | null;
  totalUnVerifiedInventory: number | null;
  verifiedWarehouse: number | null;
  listedNum: number | null;
  saleStatus: string | null;
  productType: string | null;
  deliveryCycle: string | null;
  directMinOrderNum: number | null;
  supplierName: string | null;
  description: string | null;
  hasCECertification: number | string | null;
  customization: number | string | null;
  isVideo: number | null;
  variantKeyEn: string | null;
  propertyKey: string | null;
  createAt: number | string | null;
}

export interface CjProductListNormalized {
  pageNumber: number;
  pageSize: number;
  totalRecords: number;
  totalPages: number;
  items: CjProductListItem[];
}

export function validateCjProductListQuery(
  raw: Record<string, unknown>
): { ok: true; query: CjProductListQuery } | { ok: false; error: string } {
  const parseOptionalInt = (val: unknown, fallback: number): number | null => {
    if (val === undefined || val === null || val === '') return fallback;
    const s = String(val).trim();
    if (!/^\d+$/.test(s)) return null;
    return Number(s);
  };

  const page = parseOptionalInt(raw.page, 1);
  if (page === null || page < 1 || page > CJ_LIST_V2_MAX_PAGE) {
    return { ok: false, error: `page must be an integer between 1 and ${CJ_LIST_V2_MAX_PAGE}.` };
  }

  const size = parseOptionalInt(raw.size, CJ_LIST_V2_DEFAULT_SIZE);
  if (size === null || size < 1 || size > CJ_LIST_V2_MAX_SIZE) {
    return {
      ok: false,
      error: `size must be an integer between 1 and ${CJ_LIST_V2_MAX_SIZE} (cost control limit).`,
    };
  }

  const query: CjProductListQuery = { page, size };

  if (raw.keyWord !== undefined && raw.keyWord !== null && String(raw.keyWord).trim() !== '') {
    const kw = String(raw.keyWord).trim();
    if (kw.length > 120) {
      return { ok: false, error: 'keyWord must be 120 characters or fewer.' };
    }
    query.keyWord = kw;
  }

  if (raw.categoryId !== undefined && raw.categoryId !== null && String(raw.categoryId).trim() !== '') {
    const cid = String(raw.categoryId).trim();
    if (cid.length > 120 || !/^[a-zA-Z0-9_-]+$/.test(cid)) {
      return { ok: false, error: 'categoryId contains invalid characters.' };
    }
    query.categoryId = cid;
  }

  if (raw.countryCode !== undefined && raw.countryCode !== null && String(raw.countryCode).trim() !== '') {
    const cc = String(raw.countryCode).trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(cc)) {
      return { ok: false, error: 'countryCode must be a 2-letter ISO code (e.g., CN, US, IN).' };
    }
    query.countryCode = cc;
  }

  const parseOptionalPrice = (val: unknown): number | undefined | null => {
    if (val === undefined || val === null || String(val).trim() === '') return undefined;
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0 || n > 1000000) return null;
    return Math.round(n * 100) / 100;
  };

  const startPrice = parseOptionalPrice(raw.startSellPrice);
  if (startPrice === null) {
    return { ok: false, error: 'startSellPrice must be a valid non-negative number.' };
  }
  const endPrice = parseOptionalPrice(raw.endSellPrice);
  if (endPrice === null) {
    return { ok: false, error: 'endSellPrice must be a valid non-negative number.' };
  }
  if (startPrice !== undefined && endPrice !== undefined && startPrice > endPrice) {
    return { ok: false, error: 'startSellPrice cannot be greater than endSellPrice.' };
  }

  if (startPrice !== undefined) query.startSellPrice = startPrice;
  if (endPrice !== undefined) query.endSellPrice = endPrice;

  return { ok: true, query };
}

export function buildCjProductListCacheKey(query: CjProductListQuery): string {
  return JSON.stringify({
    page: query.page,
    size: query.size,
    keyWord: query.keyWord?.toLowerCase() ?? '',
    categoryId: query.categoryId ?? '',
    countryCode: query.countryCode ?? '',
    startSellPrice: query.startSellPrice ?? null,
    endSellPrice: query.endSellPrice ?? null,
  });
}

function asNullableString(val: unknown, maxLen = 400): string | null {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  return s.length > 0 ? s.slice(0, maxLen) : null;
}

function asNullableNumber(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

/**
 * Normalizes the verified CJdropshipping API V2.0 `/product/listV2` response.
 * Does NOT invent missing fields — unavailable values remain `null`.
 */
export function normalizeCjProductListV2Response(
  rawData: unknown,
  fallbackPage: number,
  fallbackSize: number
): CjProductListNormalized {
  if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId: 'cjdropshipping',
      operation: 'listProductsV2',
      message: 'CJ product list response payload was empty or malformed.',
      retryable: false,
    });
  }

  const d = rawData as Record<string, unknown>;
  let rawList: unknown[] | null = null;

  if (Array.isArray(d.content)) {
    rawList = d.content.flatMap((entry) =>
      entry && typeof entry === 'object' && Array.isArray((entry as { productList?: unknown }).productList)
        ? ((entry as { productList: unknown[] }).productList)
        : []
    );
  } else if (Array.isArray(d.productList)) {
    rawList = d.productList;
  } else if (Array.isArray(d.list)) {
    rawList = d.list;
  }

  if (rawList === null) {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId: 'cjdropshipping',
      operation: 'listProductsV2',
      message: 'CJ product list response was missing content[].productList.',
      retryable: false,
    });
  }

  const items: CjProductListItem[] = [];
  const seenIds = new Set<string>();

  for (const row of rawList) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const id = asNullableString(r.id ?? r.pid, 120);
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);

    const imgRaw = asNullableString(r.bigImage ?? r.productImage, 600) ?? '';
    const safeImage = /^https?:\/\//i.test(imgRaw) ? imgRaw : '';

    items.push({
      id,
      nameEn: asNullableString(r.nameEn ?? r.productNameEn, 240) ?? 'Untitled CJ Product',
      sku: asNullableString(r.sku, 120) ?? '',
      spu: asNullableString(r.spu, 120),
      bigImage: safeImage,
      sellPrice: asNullableString(r.sellPrice, 60),
      nowPrice: asNullableString(r.nowPrice, 60),
      discountPrice: asNullableString(r.discountPrice, 60),
      discountPriceRate: asNullableString(r.discountPriceRate, 40),
      currency: asNullableString(r.currency, 16),
      categoryId: asNullableString(r.categoryId, 120),
      oneCategoryName: asNullableString(r.oneCategoryName, 120),
      twoCategoryName: asNullableString(r.twoCategoryName, 120),
      threeCategoryName: asNullableString(r.threeCategoryName, 120),
      warehouseInventoryNum: asNullableNumber(r.warehouseInventoryNum),
      totalVerifiedInventory: asNullableNumber(r.totalVerifiedInventory),
      totalUnVerifiedInventory: asNullableNumber(r.totalUnVerifiedInventory),
      verifiedWarehouse: asNullableNumber(r.verifiedWarehouse),
      listedNum: asNullableNumber(r.listedNum),
      saleStatus: asNullableString(r.saleStatus, 32),
      productType: asNullableString(r.productType, 32),
      deliveryCycle: asNullableString(r.deliveryCycle, 80),
      directMinOrderNum: asNullableNumber(r.directMinOrderNum),
      supplierName: asNullableString(r.supplierName, 120),
      description: asNullableString(r.description, 2000),
      hasCECertification:
        typeof r.hasCECertification === 'number' || typeof r.hasCECertification === 'string'
          ? r.hasCECertification
          : null,
      customization:
        typeof r.customization === 'number' || typeof r.customization === 'string'
          ? r.customization
          : null,
      isVideo: asNullableNumber(r.isVideo ?? r.isVedio),
      variantKeyEn: asNullableString(r.variantKeyEn, 240),
      propertyKey: asNullableString(r.propertyKey, 240),
      createAt:
        typeof r.createAt === 'number' || typeof r.createAt === 'string' ? r.createAt : null,
    });
  }

  const pageNumber = asNullableNumber(d.pageNumber ?? d.pageNum) ?? fallbackPage;
  const pageSize = asNullableNumber(d.pageSize) ?? fallbackSize;
  const totalRecords = asNullableNumber(d.totalRecords ?? d.total) ?? items.length;
  const totalPages =
    asNullableNumber(d.totalPages) ??
    (pageSize > 0 ? Math.max(1, Math.ceil(totalRecords / pageSize)) : 1);

  return {
    pageNumber: Math.max(1, Math.floor(pageNumber)),
    pageSize: Math.max(1, Math.floor(pageSize)),
    totalRecords: Math.max(0, Math.floor(totalRecords)),
    totalPages: Math.max(0, Math.floor(totalPages)),
    items,
  };
}

/**
 * Duplicate-import guard checking CJ Product ID against existing Firestore
 * `productSupplierMappings` and `supplierProducts` records.
 */
export function findExistingCjProductMatch(
  cjProductId: string,
  productMappings: Array<{ supplierId: string; supplierProductId: string; skartProductId: string }>,
  supplierProducts: Array<{ supplierId: string; supplierProductId: string; productId: string; supplierSKU?: string }>
): { duplicate: boolean; skartProductId?: string; matchedVia?: 'mapping' | 'supplier_product' } {
  const target = cjProductId.trim();
  if (!target) return { duplicate: false };

  const mappingMatch = productMappings.find(
    (m) => m.supplierId === 'cjdropshipping' && m.supplierProductId.trim() === target
  );
  if (mappingMatch) {
    return {
      duplicate: true,
      skartProductId: mappingMatch.skartProductId,
      matchedVia: 'mapping',
    };
  }

  const spMatch = supplierProducts.find(
    (sp) =>
      sp.supplierId === 'cjdropshipping' &&
      (sp.supplierProductId.trim() === target || sp.supplierProductId.includes(target))
  );
  if (spMatch) {
    return {
      duplicate: true,
      skartProductId: spMatch.productId,
      matchedVia: 'supplier_product',
    };
  }

  return { duplicate: false };
}

// ==================================================================
// PHASE 5C: CJdropshipping Product Details & Variants API V2.0
// ==================================================================

export interface CjVariantQuery {
  pid?: string;
  productSku?: string;
  variantSku?: string;
  countryCode?: string;
}

export interface CjNormalizedVariant {
  vid: string;
  pid: string | null;
  variantSku: string | null;
  barcode: string | null;
  variantName: string | null;
  variantNameEn: string | null;
  variantImage: string;
  variantKey: string | null;
  options: string[];
  variantWeight: number | null;
  variantLength: number | null;
  variantWidth: number | null;
  variantHeight: number | null;
  variantSellPriceUsd: number | null;
  variantSugSellPriceUsd: number | null;
  currency: 'USD';
}

export interface CjProductDetailNormalized {
  productId: string;
  productName: string | null;
  productNameEn: string;
  productSku: string | null;
  description: string | null;
  mainImage: string;
  imageGallery: string[];
  categoryId: string | null;
  categoryName: string | null;
  productWeight: number | null;
  productUnit: string | null;
  sellPriceUsd: number | null;
  currency: string | null;
  variants: CjNormalizedVariant[];
  availableSizes: string[];
  availableColors: string[];
  sourceEndpoint: string;
  /** Future SKART import preparation contract (never overwrites customer sellingPrice). */
  skartImportDraft: {
    supplierId: 'cjdropshipping';
    cjProductId: string;
    cjProductSku: string | null;
    originalPriceUsd: number | null;
    originalCurrency: string | null;
    sourceImageUrls: string[];
    cjCategoryId: string | null;
    mappedSkartCategoryId: string | null;
    sellingPricePreserved: true;
    variants: Array<{
      cjVariantId: string;
      cjVariantSku: string | null;
      originalPriceUsd: number | null;
      originalCurrency: 'USD';
      sourceImageUrl: string;
    }>;
  };
}

export function validateCjProductId(raw: unknown): { ok: true; productId: string } | { ok: false; error: string } {
  const id = typeof raw === 'string' ? raw.trim() : '';
  if (!id) {
    return { ok: false, error: 'CJ productId is required.' };
  }
  if (id.length > 120 || !/^[a-zA-Z0-9_-]+$/.test(id)) {
    return { ok: false, error: 'CJ productId contains invalid characters.' };
  }
  return { ok: true, productId: id };
}

export function validateCjVariantQuery(
  raw: Record<string, unknown>
): { ok: true; query: CjVariantQuery } | { ok: false; error: string } {
  const cleanSku = (val: unknown): string | undefined | null => {
    if (val === undefined || val === null || String(val).trim() === '') return undefined;
    const s = String(val).trim();
    if (s.length > 120 || !/^[a-zA-Z0-9._-]+$/.test(s)) return null;
    return s;
  };

  const pidRaw = raw.pid !== undefined && raw.pid !== null && String(raw.pid).trim() !== ''
    ? String(raw.pid).trim()
    : undefined;
  if (pidRaw !== undefined) {
    const check = validateCjProductId(pidRaw);
    if (!check.ok) return { ok: false, error: check.error };
  }

  const productSku = cleanSku(raw.productSku);
  if (productSku === null) return { ok: false, error: 'productSku contains invalid characters.' };

  const variantSku = cleanSku(raw.variantSku);
  if (variantSku === null) return { ok: false, error: 'variantSku contains invalid characters.' };

  if (!pidRaw && !productSku && !variantSku) {
    return { ok: false, error: 'Provide at least one of pid, productSku, or variantSku.' };
  }

  let countryCode: string | undefined;
  if (raw.countryCode !== undefined && raw.countryCode !== null && String(raw.countryCode).trim() !== '') {
    const cc = String(raw.countryCode).trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(cc)) {
      return { ok: false, error: 'countryCode must be a 2-letter ISO code (e.g., IN, US, CN).' };
    }
    countryCode = cc;
  }

  return {
    ok: true,
    query: {
      ...(pidRaw ? { pid: pidRaw } : {}),
      ...(productSku ? { productSku } : {}),
      ...(variantSku ? { variantSku } : {}),
      ...(countryCode ? { countryCode } : {}),
    },
  };
}

export function buildCjVariantCacheKey(query: CjVariantQuery): string {
  return JSON.stringify({
    pid: query.pid ?? '',
    productSku: query.productSku ?? '',
    variantSku: query.variantSku ?? '',
    countryCode: query.countryCode ?? '',
  });
}

function toSafeHttpImageUrl(val: unknown): string {
  const s = asNullableString(val, 600);
  if (!s || !/^https?:\/\//i.test(s)) return '';
  return s;
}

function parseCjStandardDimensions(raw: unknown): {
  length: number | null;
  width: number | null;
  height: number | null;
} {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { length: null, width: null, height: null };
  }
  const grab = (pattern: RegExp): number | null => {
    const m = raw.match(pattern);
    if (!m?.[1]) return null;
    const n = Number(m[1]);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  return {
    length: grab(/(?:long|length)\s*=\s*([0-9.]+)/i),
    width: grab(/width\s*=\s*([0-9.]+)/i),
    height: grab(/height\s*=\s*([0-9.]+)/i),
  };
}

function parseCjVariantOptions(variantKey: string | null): string[] {
  if (!variantKey) return [];
  return variantKey
    .split(/[-/|]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && part.length <= 60);
}

const COMMON_SIZE_PATTERN = /^(?:xxxs|xxs|xs|s|m|l|xl|xxl|xxxl|2xl|3xl|4xl|5xl|one\s*size|free\s*size|\d+(?:\.\d+)?\s*(?:cm|mm|in|inch|ml|g|kg|oz|gb|tb)?)$/i;
const COMMON_COLOR_PATTERN = /^(?:black|white|red|blue|navy|green|yellow|pink|purple|violet|orange|brown|beige|khaki|grey|gray|silver|gold|apricot|rose|wine|burgundy|cream|olive|teal|cyan|ivory|charcoal|camel|coffee|cyan|maroon|mint|tan)$/i;

export function extractCjSizeAndColorOptions(variants: CjNormalizedVariant[]): {
  sizes: string[];
  colors: string[];
} {
  const sizes = new Set<string>();
  const colors = new Set<string>();

  for (const v of variants) {
    for (const token of v.options) {
      if (COMMON_SIZE_PATTERN.test(token)) {
        sizes.add(token);
      } else if (COMMON_COLOR_PATTERN.test(token) || token.split(/\s+/).some((w) => COMMON_COLOR_PATTERN.test(w))) {
        colors.add(token);
      }
    }
  }

  return {
    sizes: Array.from(sizes).slice(0, 30),
    colors: Array.from(colors).slice(0, 30),
  };
}

function normalizeSingleCjVariant(raw: unknown, fallbackPid: string | null): CjNormalizedVariant | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;

  const vid = asNullableString(r.vid ?? r.id, 120);
  if (!vid) return null;

  const dims = parseCjStandardDimensions(r.standard ?? r.variantStandard);
  const length = asNullableNumber(r.variantLength ?? r.long ?? r.length) ?? dims.length;
  const width = asNullableNumber(r.variantWidth ?? r.width) ?? dims.width;
  const height = asNullableNumber(r.variantHeight ?? r.height) ?? dims.height;

  const sellPrice = asNullableNumber(r.variantSellPrice ?? r.sellprice ?? r.sellPrice);
  const sugPrice = asNullableNumber(r.variantSugSellPrice ?? r.sugSellPrice);
  const variantKey = asNullableString(r.variantKey ?? r.variantkey, 160);

  return {
    vid,
    pid: asNullableString(r.pid, 120) ?? fallbackPid,
    variantSku: asNullableString(r.variantSku ?? r.sku, 120),
    barcode: asNullableString(r.barcode ?? r.variantBarcode ?? r.upc, 120),
    variantName: asNullableString(r.variantName ?? r.name, 200),
    variantNameEn: asNullableString(r.variantNameEn ?? r.nameen ?? r.nameEn, 200),
    variantImage: toSafeHttpImageUrl(r.variantImage ?? r.img ?? r.image),
    variantKey,
    options: parseCjVariantOptions(variantKey),
    variantWeight: asNullableNumber(r.variantWeight ?? r.weight),
    variantLength: length,
    variantWidth: width,
    variantHeight: height,
    variantSellPriceUsd: sellPrice !== null && sellPrice >= 0 ? sellPrice : null,
    variantSugSellPriceUsd: sugPrice !== null && sugPrice >= 0 ? sugPrice : null,
    currency: 'USD',
  };
}

/**
 * Normalizes official CJ `/product/variant/query` response array.
 * Handles missing/null fields safely without inventing values.
 */
export function normalizeCjVariantsResponse(
  rawData: unknown,
  fallbackPid: string | null = null
): CjNormalizedVariant[] {
  if (!Array.isArray(rawData)) {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId: 'cjdropshipping',
      operation: 'queryVariants',
      message: 'CJ variant query response was missing a valid array payload.',
      retryable: false,
    });
  }

  const seen = new Set<string>();
  const out: CjNormalizedVariant[] = [];
  for (const row of rawData) {
    const normalized = normalizeSingleCjVariant(row, fallbackPid);
    if (!normalized || seen.has(normalized.vid)) continue;
    seen.add(normalized.vid);
    out.push(normalized);
  }
  return out;
}

/**
 * Normalizes official CJ `POST /product/productDetail/query` response.
 * Supports CJ's documented lowercase keys (`nameen`, `bigimg`, `sellprice`, `stanProducts`)
 * as well as camelCase variants (`productNameEn`, `productImage`, `productImageSet`, `variants`).
 * Preserves SKART selling price invariant (`sellingPricePreserved: true`).
 */
export function normalizeCjProductDetailQueryResponse(
  rawData: unknown,
  requestedProductId: string,
  mappedSkartCategoryId: string | null = null
): CjProductDetailNormalized {
  if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId: 'cjdropshipping',
      operation: 'productDetailQuery',
      message: 'CJ product detail response payload was empty or malformed.',
      retryable: false,
    });
  }

  const d = rawData as Record<string, unknown>;
  const productId = asNullableString(d.id ?? d.pid, 120);
  if (!productId) {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId: 'cjdropshipping',
      operation: 'productDetailQuery',
      message: 'CJ product detail response was missing required product ID.',
      retryable: false,
    });
  }

  const productNameEn =
    asNullableString(d.nameen ?? d.productNameEn ?? d.nameEn ?? d.name, 260) ?? '';
  if (!productNameEn) {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId: 'cjdropshipping',
      operation: 'productDetailQuery',
      message: 'CJ product detail response was missing required product name.',
      retryable: false,
    });
  }

  const mainImage = toSafeHttpImageUrl(d.bigimg ?? d.bigImage ?? d.productImage);

  // Extract gallery from array or JSON-encoded string (CJ returns both formats across endpoints)
  let rawGallery: unknown[] = [];
  const imgSetCandidate = d.imgSet ?? d.productImageSet;
  if (Array.isArray(imgSetCandidate)) {
    rawGallery = imgSetCandidate;
  } else if (typeof imgSetCandidate === 'string' && imgSetCandidate.trim()) {
    try {
      const parsed = JSON.parse(imgSetCandidate);
      if (Array.isArray(parsed)) rawGallery = parsed;
    } catch {
      rawGallery = imgSetCandidate.split(',').map((u) => u.trim());
    }
  }
  const imageGallery = Array.from(
    new Set([mainImage, ...rawGallery.map((u) => toSafeHttpImageUrl(u))].filter(Boolean))
  ).slice(0, 20);

  const rawVariantsCandidate = Array.isArray(d.stanProducts)
    ? d.stanProducts
    : Array.isArray(d.variants)
      ? d.variants
      : [];

  const seenVid = new Set<string>();
  const variants: CjNormalizedVariant[] = [];
  for (const row of rawVariantsCandidate) {
    const v = normalizeSingleCjVariant(row, productId);
    if (!v || seenVid.has(v.vid)) continue;
    seenVid.add(v.vid);
    variants.push(v);
  }

  const { sizes, colors } = extractCjSizeAndColorOptions(variants);

  const sellPriceRaw = asNullableNumber(d.sellprice ?? d.sellPrice);
  const currency = asNullableString(d.currency, 16);
  const categoryId = asNullableString(d.categoryid ?? d.categoryId, 120);
  const productSku = asNullableString(d.sku ?? d.productSku, 120);
  const descriptionRaw = asNullableString(d.description, 8000);

  return {
    productId: productId || requestedProductId,
    productName: asNullableString(d.name ?? d.productName, 260),
    productNameEn,
    productSku,
    description: descriptionRaw,
    mainImage: mainImage || imageGallery[0] || '',
    imageGallery,
    categoryId,
    categoryName: asNullableString(d.categoryname ?? d.categoryName, 200),
    productWeight: asNullableNumber(d.productweight ?? d.productWeight ?? d.weight),
    productUnit: asNullableString(d.productunit ?? d.productUnit ?? d.unit, 40),
    sellPriceUsd: sellPriceRaw !== null && sellPriceRaw >= 0 ? sellPriceRaw : null,
    currency,
    variants,
    availableSizes: sizes,
    availableColors: colors,
    sourceEndpoint: CJ_ENDPOINTS.productDetailQuery,
    skartImportDraft: {
      supplierId: 'cjdropshipping',
      cjProductId: productId,
      cjProductSku: productSku,
      originalPriceUsd: sellPriceRaw !== null && sellPriceRaw >= 0 ? sellPriceRaw : null,
      originalCurrency: currency,
      sourceImageUrls: imageGallery,
      cjCategoryId: categoryId,
      mappedSkartCategoryId,
      sellingPricePreserved: true,
      variants: variants.map((v) => ({
        cjVariantId: v.vid,
        cjVariantSku: v.variantSku,
        originalPriceUsd: v.variantSellPriceUsd,
        originalCurrency: 'USD',
        sourceImageUrl: v.variantImage,
      })),
    },
  };
}

// ==================================================================
// PHASE 5D: CJdropshipping Inventory & Stock Synchronization V2.0
// ==================================================================

export const CJ_STOCK_POINTS_PER_REQUEST = 10;
export const DEFAULT_LOW_STOCK_THRESHOLD = 10;
export const CJ_INVENTORY_STALE_AFTER_MS = 60 * 60 * 1000; // 1 hour

export type InventoryAvailabilityStatus =
  | 'IN_STOCK'
  | 'LOW_STOCK'
  | 'OUT_OF_STOCK'
  | 'UNKNOWN';

export type VerifiedWarehouseStatus = 'verified' | 'unverified' | 'unknown';

export interface CjWarehouseStockRow {
  productId: string | null;
  variantId: string | null;
  sku: string | null;
  warehouseId: string;
  warehouseName: string;
  countryCode: string;
  verifiedStock: number | null;
  factoryStock: number | null;
  totalStock: number | null;
  verifiedWarehouseStatus: VerifiedWarehouseStatus;
  inventoryStatus: InventoryAvailabilityStatus;
  lastSyncedAtIso: string;
}

export interface CjCountryStockSummary {
  countryCode: string;
  warehouseCount: number;
  verifiedStock: number;
  factoryStock: number;
  totalStock: number;
}

export interface CjInventorySnapshotNormalized {
  queryMode: 'by_pid' | 'by_vid' | 'by_sku';
  queryValue: string;
  productId: string | null;
  variantId: string | null;
  sku: string | null;
  verifiedStockTotal: number | null;
  factoryStockTotal: number | null;
  totalStockTotal: number | null;
  inventoryStatus: InventoryAvailabilityStatus;
  lowStockThreshold: number;
  warehouses: CjWarehouseStockRow[];
  byCountry: CjCountryStockSummary[];
  sourceEndpoint: string;
  lastSyncedAtIso: string;
  /** Redacted subset of CJ response preserved for admin auditing (zero secrets). */
  rawAuditSummary: string;
}

export function validateCjSku(raw: unknown): { ok: true; sku: string } | { ok: false; error: string } {
  const sku = typeof raw === 'string' ? raw.trim() : '';
  if (!sku) {
    return { ok: false, error: 'CJ SKU is required.' };
  }
  if (sku.length > 120 || !/^[a-zA-Z0-9._-]+$/.test(sku)) {
    return { ok: false, error: 'CJ SKU contains invalid characters.' };
  }
  return { ok: true, sku };
}

export function clampLowStockThreshold(raw: unknown): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return DEFAULT_LOW_STOCK_THRESHOLD;
  }
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 1) return DEFAULT_LOW_STOCK_THRESHOLD;
  return Math.min(1000, n);
}

/**
 * Deterministic Firestore document ID preventing duplicate inventory records
 * per supplier + product/variant + warehouse.
 */
export function buildCjInventoryDocId(input: {
  supplierId: string;
  supplierProductId: string;
  variantId?: string | null;
  warehouseId?: string | null;
}): string {
  const clean = (v: string, max: number) =>
    v.trim().replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, max);

  const sup = clean(input.supplierId || 'cjdropshipping', 20) || 'cj';
  const pid = clean(input.supplierProductId || 'unknown', 36) || 'unknown';
  const vid = input.variantId ? clean(input.variantId, 36) : 'all';
  const wh = input.warehouseId ? clean(input.warehouseId, 24) : 'wh';
  return `inv_${sup}_${pid}_${vid}_${wh}`.slice(0, 128);
}

/**
 * Phase 5D strict Inventory Status Engine.
 * - Counts ONLY verified CJ warehouse stock (never factory/unverified stock).
 * - Missing, errored, or stale data ALWAYS evaluates to `UNKNOWN`.
 * - Never interprets API errors as zero inventory.
 */
export function evaluateCjInventoryStatus(params: {
  verifiedStock: number | null;
  lastSyncedAtIso?: string | null;
  lowStockThreshold?: number;
  staleAfterMs?: number;
  hadError?: boolean;
  hasData?: boolean;
  nowMs?: number;
}): InventoryAvailabilityStatus {
  if (params.hadError === true || params.hasData === false) {
    return 'UNKNOWN';
  }
  if (params.verifiedStock === null || !Number.isFinite(params.verifiedStock)) {
    return 'UNKNOWN';
  }
  const nowMs = params.nowMs ?? Date.now();
  const staleAfterMs = params.staleAfterMs ?? CJ_INVENTORY_STALE_AFTER_MS;
  if (!params.lastSyncedAtIso) {
    return 'UNKNOWN';
  }
  const syncedMs = Date.parse(params.lastSyncedAtIso);
  if (!Number.isFinite(syncedMs) || nowMs - syncedMs > staleAfterMs) {
    return 'UNKNOWN';
  }
  if (params.verifiedStock <= 0) {
    return 'OUT_OF_STOCK';
  }
  const threshold = Math.max(1, Math.floor(params.lowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD));
  if (params.verifiedStock <= threshold) {
    return 'LOW_STOCK';
  }
  return 'IN_STOCK';
}

function parseWarehouseStatus(row: Record<string, unknown>, verifiedStock: number | null): VerifiedWarehouseStatus {
  const vw = row.verifiedWarehouse;
  if (vw === 1 || vw === '1' || vw === true || vw === 2 || vw === '2') {
    return 'verified';
  }
  if (vw === 0 || vw === '0' || vw === false) {
    return 'unverified';
  }
  if (row.cjInventoryNum !== undefined || row.cjInventory !== undefined) {
    return 'verified';
  }
  if (verifiedStock !== null && verifiedStock >= 0) {
    return 'verified';
  }
  return 'unknown';
}

function parseNullableNonNegInt(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

function extractRawWarehouseEntries(rawData: unknown): Array<{
  row: Record<string, unknown>;
  parentPid: string | null;
  parentVid: string | null;
  parentSku: string | null;
}> {
  const entries: Array<{
    row: Record<string, unknown>;
    parentPid: string | null;
    parentVid: string | null;
    parentSku: string | null;
  }> = [];

  if (Array.isArray(rawData)) {
    for (const item of rawData) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const obj = item as Record<string, unknown>;
        entries.push({
          row: obj,
          parentPid: asNullableString(obj.pid ?? obj.productId, 120),
          parentVid: asNullableString(obj.vid ?? obj.variantId, 120),
          parentSku: asNullableString(obj.sku ?? obj.variantSku, 120),
        });
      }
    }
    return entries;
  }

  if (!rawData || typeof rawData !== 'object') {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId: 'cjdropshipping',
      operation: 'queryStock',
      message: 'CJ inventory response was empty or malformed.',
      retryable: false,
    });
  }

  const d = rawData as Record<string, unknown>;
  const rootPid = asNullableString(d.pid ?? d.productId, 120);
  const rootVid = asNullableString(d.vid ?? d.variantId, 120);
  const rootSku = asNullableString(d.sku ?? d.variantSku, 120);

  let foundStructuredArray = false;

  if (Array.isArray(d.inventories)) {
    foundStructuredArray = true;
    for (const item of d.inventories) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const obj = item as Record<string, unknown>;
        entries.push({
          row: obj,
          parentPid: asNullableString(obj.pid, 120) ?? rootPid,
          parentVid: asNullableString(obj.vid, 120) ?? rootVid,
          parentSku: asNullableString(obj.sku ?? obj.variantSku, 120) ?? rootSku,
        });
      }
    }
  }

  if (Array.isArray(d.variantInventories)) {
    foundStructuredArray = true;
    for (const vi of d.variantInventories) {
      if (!vi || typeof vi !== 'object' || Array.isArray(vi)) continue;
      const viObj = vi as Record<string, unknown>;
      const vPid = asNullableString(viObj.pid, 120) ?? rootPid;
      const vVid = asNullableString(viObj.vid, 120) ?? rootVid;
      const vSku = asNullableString(viObj.sku ?? viObj.variantSku, 120) ?? rootSku;
      if (Array.isArray(viObj.inventory)) {
        for (const wh of viObj.inventory) {
          if (wh && typeof wh === 'object' && !Array.isArray(wh)) {
            entries.push({
              row: wh as Record<string, unknown>,
              parentPid: vPid,
              parentVid: vVid,
              parentSku: vSku,
            });
          }
        }
      } else {
        entries.push({ row: viObj, parentPid: vPid, parentVid: vVid, parentSku: vSku });
      }
    }
  }

  if (!foundStructuredArray) {
    // Reject arbitrary objects lacking any recognized inventory field
    const hasStockKeys =
      'areaId' in d ||
      'areaEn' in d ||
      'totalInventoryNum' in d ||
      'totalInventory' in d ||
      'cjInventoryNum' in d ||
      'cjInventory' in d ||
      'factoryInventoryNum' in d ||
      'factoryInventory' in d ||
      'stock' in d;
    if (!hasStockKeys) {
      throw new SupplierIntegrationError({
        code: 'INVALID_RESPONSE',
        supplierId: 'cjdropshipping',
        operation: 'queryStock',
        message: 'CJ inventory response did not match any documented stock schema.',
        retryable: false,
      });
    }
    entries.push({ row: d, parentPid: rootPid, parentVid: rootVid, parentSku: rootSku });
  }

  return entries;
}

/**
 * Normalizes official CJ API V2.0 inventory payloads from:
 * - GET /product/stock/queryByVid
 * - GET /product/stock/queryBySku
 * - GET /product/stock/getInventoryByPid
 *
 * Strictly separates verified CJ warehouse stock (`cjInventoryNum` / `cjInventory`)
 * from factory-managed stock (`factoryInventoryNum` / `factoryInventory`).
 */
export function normalizeCjInventorySnapshot(params: {
  queryMode: 'by_pid' | 'by_vid' | 'by_sku';
  queryValue: string;
  rawData: unknown;
  sourceEndpoint: string;
  productIdHint?: string | null;
  variantIdHint?: string | null;
  skuHint?: string | null;
  lowStockThreshold?: number;
  nowIso?: string;
}): CjInventorySnapshotNormalized {
  const syncedAtIso = params.nowIso ?? new Date().toISOString();
  const threshold = clampLowStockThreshold(params.lowStockThreshold);
  const rawEntries = extractRawWarehouseEntries(params.rawData);

  const warehouses: CjWarehouseStockRow[] = [];
  let sumVerified: number | null = null;
  let sumFactory: number | null = null;
  let sumTotal: number | null = null;
  const countryMap = new Map<string, CjCountryStockSummary>();

  for (const entry of rawEntries) {
    const r = entry.row;
    const areaId = asNullableString(r.areaId ?? r.warehouseId ?? r.stockId, 60) ?? 'unknown';
    const areaName =
      asNullableString(r.areaEn ?? r.warehouseName ?? r.areaName, 120) ??
      (areaId !== 'unknown' ? `Warehouse ${areaId}` : 'Unspecified Warehouse');
    const countryCode = (asNullableString(r.countryCode, 8) ?? 'UN').toUpperCase();

    // Never confuse factory stock with CJ warehouse stock
    let verifiedStock = parseNullableNonNegInt(r.cjInventoryNum ?? r.cjInventory ?? r.verifiedInventory);
    let factoryStock = parseNullableNonNegInt(r.factoryInventoryNum ?? r.factoryInventory);
    // Use totalInventoryNum (replacing deprecated storageNum)
    let totalStock = parseNullableNonNegInt(r.totalInventoryNum ?? r.totalInventory ?? r.storageNum);

    if (Array.isArray(r.stock) && verifiedStock === null && factoryStock === null) {
      let sCj = 0;
      let sFac = 0;
      let anyCj = false;
      let anyFac = false;
      for (const s of r.stock) {
        if (!s || typeof s !== 'object') continue;
        const sObj = s as Record<string, unknown>;
        const inv = parseNullableNonNegInt(sObj.inventory ?? sObj.cjInventory);
        const fac = parseNullableNonNegInt(sObj.factoryInventory);
        if (inv !== null) { sCj += inv; anyCj = true; }
        if (fac !== null) { sFac += fac; anyFac = true; }
      }
      if (anyCj) verifiedStock = sCj;
      if (anyFac) factoryStock = sFac;
    }

    if (totalStock === null && (verifiedStock !== null || factoryStock !== null)) {
      totalStock = (verifiedStock ?? 0) + (factoryStock ?? 0);
    }

    const whStatus = parseWarehouseStatus(r, verifiedStock);
    const effectiveVerifiedForStatus = whStatus === 'unverified' ? null : verifiedStock;
    const rowStatus = evaluateCjInventoryStatus({
      verifiedStock: effectiveVerifiedForStatus,
      lastSyncedAtIso: syncedAtIso,
      lowStockThreshold: threshold,
      hasData: verifiedStock !== null || factoryStock !== null || totalStock !== null,
      nowMs: Date.parse(syncedAtIso),
    });

    warehouses.push({
      productId: asNullableString(r.pid ?? r.productId, 120) ?? entry.parentPid ?? params.productIdHint ?? null,
      variantId: asNullableString(r.vid ?? r.variantId, 120) ?? entry.parentVid ?? params.variantIdHint ?? null,
      sku: asNullableString(r.sku ?? r.variantSku, 120) ?? entry.parentSku ?? params.skuHint ?? null,
      warehouseId: areaId,
      warehouseName: areaName,
      countryCode,
      verifiedStock,
      factoryStock,
      totalStock,
      verifiedWarehouseStatus: whStatus,
      inventoryStatus: rowStatus,
      lastSyncedAtIso: syncedAtIso,
    });

    if (effectiveVerifiedForStatus !== null) {
      sumVerified = (sumVerified ?? 0) + effectiveVerifiedForStatus;
    }
    if (factoryStock !== null) {
      sumFactory = (sumFactory ?? 0) + factoryStock;
    }
    if (totalStock !== null) {
      sumTotal = (sumTotal ?? 0) + totalStock;
    }

    const existingCountry = countryMap.get(countryCode) ?? {
      countryCode,
      warehouseCount: 0,
      verifiedStock: 0,
      factoryStock: 0,
      totalStock: 0,
    };
    existingCountry.warehouseCount += 1;
    existingCountry.verifiedStock += effectiveVerifiedForStatus ?? 0;
    existingCountry.factoryStock += factoryStock ?? 0;
    existingCountry.totalStock += totalStock ?? 0;
    countryMap.set(countryCode, existingCountry);
  }

  const overallStatus = evaluateCjInventoryStatus({
    verifiedStock: sumVerified,
    lastSyncedAtIso: syncedAtIso,
    lowStockThreshold: threshold,
    hasData: warehouses.length > 0 && (sumVerified !== null || sumFactory !== null || sumTotal !== null),
    nowMs: Date.parse(syncedAtIso),
  });

  const redactedAudit = redactCjSecrets(
    JSON.stringify({
      queryMode: params.queryMode,
      warehouseCount: warehouses.length,
      countries: Array.from(countryMap.keys()),
      sample: warehouses.slice(0, 5).map((w) => ({
        warehouseId: w.warehouseId,
        countryCode: w.countryCode,
        verifiedStock: w.verifiedStock,
        factoryStock: w.factoryStock,
        totalStock: w.totalStock,
        verifiedWarehouseStatus: w.verifiedWarehouseStatus,
      })),
    })
  );

  return {
    queryMode: params.queryMode,
    queryValue: params.queryValue,
    productId: params.productIdHint ?? warehouses.find((w) => w.productId)?.productId ?? null,
    variantId: params.variantIdHint ?? warehouses.find((w) => w.variantId)?.variantId ?? null,
    sku: params.skuHint ?? warehouses.find((w) => w.sku)?.sku ?? null,
    verifiedStockTotal: sumVerified,
    factoryStockTotal: sumFactory,
    totalStockTotal: sumTotal,
    inventoryStatus: overallStatus,
    lowStockThreshold: threshold,
    warehouses,
    byCountry: Array.from(countryMap.values()).sort((a, b) => b.verifiedStock - a.verifiedStock),
    sourceEndpoint: params.sourceEndpoint,
    lastSyncedAtIso: syncedAtIso,
    rawAuditSummary: redactedAudit,
  };
}

// ==================================================================
// PHASE 5E: India Shipping Availability & Freight Calculation
// ==================================================================

export const CJ_SHIPPING_POINTS_PER_REQUEST = 10;
export const CJ_SHIPPING_QUOTE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours before QUOTE_EXPIRED

export type CjShippingVerificationStatus =
  | 'SHIPPING_AVAILABLE'
  | 'SHIPPING_UNAVAILABLE'
  | 'SHIPPING_UNKNOWN'
  | 'PINCODE_NOT_VERIFIED'
  | 'QUOTE_EXPIRED';

export interface CjAvailableLogisticsMethod {
  logisticsName: string;
}

export interface CjReachableCountryResult {
  sku: string;
  logisticsName: string;
  startCountryCode: string;
  destinationCountry: string;
  reachable: boolean;
  reachableCountries: Array<{ countryCode: string; countryName: string }>;
  verificationStatus: CjShippingVerificationStatus;
  unavailableReason: string;
  sourceEndpoint: string;
  checkedAtIso: string;
}

export interface CjFreightQuoteLine {
  logisticsName: string;
  shippingCost: number | null;
  currency: string;
  estimatedDelivery: string;
  totalPostageFee: number | null;
  codSupported: false;
  pincodeVerified: boolean;
  verificationStatus: CjShippingVerificationStatus;
}

export interface CjFreightCalculationResult {
  originCountry: string;
  destinationCountry: string;
  variantId: string;
  sku: string | null;
  quantity: number;
  pincode: string;
  pincodeVerified: boolean;
  verificationStatus: CjShippingVerificationStatus;
  unavailableReason: string;
  options: CjFreightQuoteLine[];
  codStatus: 'ELIGIBILITY_UNKNOWN';
  codNote: string;
  sourceEndpoint: string;
  checkedAtIso: string;
}

export function validateCountryIso2(
  raw: unknown,
  fieldLabel: string
): { ok: true; code: string } | { ok: false; error: string } {
  const code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (!/^[A-Z]{2}$/.test(code)) {
    return { ok: false, error: `${fieldLabel} must be a valid 2-letter ISO country code.` };
  }
  return { ok: true, code };
}

export function validateOptionalIndianPincode(
  raw: unknown
): { ok: true; pincode: string } | { ok: false; error: string } {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { ok: true, pincode: '' };
  }
  const pin = String(raw).trim();
  if (!/^[1-9][0-9]{5}$/.test(pin)) {
    return { ok: false, error: 'Indian PIN code must be exactly 6 digits (cannot start with 0).' };
  }
  return { ok: true, pincode: pin };
}

export function validateLogisticsName(
  raw: unknown
): { ok: true; logisticsName: string } | { ok: false; error: string } {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) {
    return { ok: false, error: 'logisticsName is required (use exact value from getAvailableLogistics).' };
  }
  if (name.length > 160) {
    return { ok: false, error: 'logisticsName must be 160 characters or fewer.' };
  }
  return { ok: true, logisticsName: name };
}

export function validatePositiveQuantity(
  raw: unknown
): { ok: true; quantity: number } | { ok: false; error: string } {
  const n = Number(raw ?? 1);
  if (!Number.isInteger(n) || n < 1 || n > 100) {
    return { ok: false, error: 'quantity must be an integer between 1 and 100.' };
  }
  return { ok: true, quantity: n };
}

export function buildCjShippingQuoteDocId(input: {
  supplierId: string;
  productId: string;
  variantId?: string | null;
  originCountry: string;
  destinationCountry: string;
  pincode?: string | null;
  logisticsName?: string | null;
}): string {
  const clean = (v: string, max: number) =>
    v.trim().replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, max);

  const sup = clean(input.supplierId || 'cj', 12) || 'cj';
  const pid = clean(input.productId || 'prod', 28) || 'prod';
  const vid = input.variantId ? clean(input.variantId, 24) : 'all';
  const orig = clean(input.originCountry.toUpperCase(), 4) || 'XX';
  const dest = clean(input.destinationCountry.toUpperCase(), 4) || 'IN';
  const pin = input.pincode ? clean(input.pincode, 8) : 'all';
  const log = input.logisticsName ? clean(input.logisticsName, 28) : 'none';
  return `ship_${sup}_${pid}_${vid}_${orig}_${dest}_${pin}_${log}`.slice(0, 128);
}

/**
 * Phase 5E strict shipping status engine.
 * - Never marks a product India-deliverable solely because it has stock.
 * - Missing inputs, errors, or unverified results return SHIPPING_UNKNOWN.
 * - Stale quotes return QUOTE_EXPIRED.
 * - Unverified Indian PIN codes return PINCODE_NOT_VERIFIED.
 */
export function evaluateCjShippingStatus(params: {
  hasQuoteData: boolean;
  optionCount: number;
  originCountryProvided?: boolean;
  indiaReachable?: boolean | null;
  pincodeProvided?: boolean;
  pincodeVerified?: boolean;
  checkedAtIso?: string | null;
  ttlMs?: number;
  hadError?: boolean;
  nowMs?: number;
}): CjShippingVerificationStatus {
  if (params.hadError === true || params.originCountryProvided === false || !params.hasQuoteData) {
    return 'SHIPPING_UNKNOWN';
  }
  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = params.ttlMs ?? CJ_SHIPPING_QUOTE_TTL_MS;
  if (!params.checkedAtIso) {
    return 'SHIPPING_UNKNOWN';
  }
  const checkedMs = Date.parse(params.checkedAtIso);
  if (!Number.isFinite(checkedMs) || nowMs - checkedMs > ttlMs) {
    return 'QUOTE_EXPIRED';
  }
  if (params.indiaReachable === false || params.optionCount <= 0) {
    return 'SHIPPING_UNAVAILABLE';
  }
  if (params.pincodeProvided && params.pincodeVerified !== true) {
    return 'PINCODE_NOT_VERIFIED';
  }
  return 'SHIPPING_AVAILABLE';
}

export function normalizeCjAvailableLogistics(rawData: unknown): CjAvailableLogisticsMethod[] {
  if (!Array.isArray(rawData)) {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId: 'cjdropshipping',
      operation: 'getAvailableLogistics',
      message: 'CJ available logistics response was not an array.',
      retryable: false,
    });
  }
  const seen = new Set<string>();
  const methods: CjAvailableLogisticsMethod[] = [];
  for (const row of rawData) {
    if (!row || typeof row !== 'object') continue;
    const obj = row as Record<string, unknown>;
    const name = asNullableString(obj.logisticsName ?? obj.logisticName ?? obj.name, 160);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    methods.push({ logisticsName: name });
  }
  return methods;
}

export function normalizeCjReachableCountries(params: {
  sku: string;
  logisticsName: string;
  startCountryCode: string;
  destinationCountry?: string;
  rawData: unknown;
  checkedAtIso?: string;
}): CjReachableCountryResult {
  if (!Array.isArray(params.rawData)) {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId: 'cjdropshipping',
      operation: 'getReachableCountry',
      message: 'CJ reachable countries response was not an array.',
      retryable: false,
    });
  }

  const dest = (params.destinationCountry || CJ_INDIA_COUNTRY_CODE).trim().toUpperCase();
  const countries: Array<{ countryCode: string; countryName: string }> = [];
  const seen = new Set<string>();

  for (const row of params.rawData) {
    if (typeof row === 'string') {
      const cc = row.trim().toUpperCase();
      if (/^[A-Z]{2}$/.test(cc) && !seen.has(cc)) {
        seen.add(cc);
        countries.push({ countryCode: cc, countryName: cc });
      }
      continue;
    }
    if (!row || typeof row !== 'object') continue;
    const obj = row as Record<string, unknown>;
    const cc = (asNullableString(obj.countryCode ?? obj.code, 8) ?? '').toUpperCase();
    const cname = asNullableString(obj.countryName ?? obj.countryEn ?? obj.name, 120) ?? cc;
    if (!cc || seen.has(cc)) continue;
    seen.add(cc);
    countries.push({ countryCode: cc, countryName: cname });
  }

  const reachable = countries.some((c) => c.countryCode === dest);
  const checkedAtIso = params.checkedAtIso ?? new Date().toISOString();
  const status: CjShippingVerificationStatus = reachable
    ? 'SHIPPING_AVAILABLE'
    : 'SHIPPING_UNAVAILABLE';

  return {
    sku: params.sku,
    logisticsName: params.logisticsName,
    startCountryCode: params.startCountryCode.toUpperCase(),
    destinationCountry: dest,
    reachable,
    reachableCountries: countries,
    verificationStatus: status,
    unavailableReason: reachable
      ? ''
      : `Method "${params.logisticsName}" did not include destination ${dest} in reachable countries.`,
    sourceEndpoint: CJ_ENDPOINTS.getReachableCountry,
    checkedAtIso,
  };
}

export function normalizeCjFreightCalculationResult(params: {
  originCountry: string;
  destinationCountry: string;
  variantId: string;
  sku?: string | null;
  quantity: number;
  pincode?: string;
  sourceEndpoint: string;
  rawData: unknown;
  checkedAtIso?: string;
}): CjFreightCalculationResult {
  if (!Array.isArray(params.rawData)) {
    throw new SupplierIntegrationError({
      code: 'INVALID_RESPONSE',
      supplierId: 'cjdropshipping',
      operation: 'freightCalculate',
      message: 'CJ freight calculation response was not an array.',
      retryable: false,
    });
  }

  const checkedAtIso = params.checkedAtIso ?? new Date().toISOString();
  const pincode = (params.pincode ?? '').trim();
  const pincodeProvided = pincode.length > 0;
  // CJ freightCalculate accepts zip as optional hint; it does NOT prove Indian PIN-level serviceability unless explicitly confirmed.
  const pincodeVerified = false;

  const options: CjFreightQuoteLine[] = [];
  for (const row of params.rawData) {
    if (!row || typeof row !== 'object') continue;
    const o = row as Record<string, unknown>;
    const name = asNullableString(o.logisticName ?? o.logisticsName, 160);
    if (!name) continue;
    const rawPrice = o.totalPostageFee ?? o.logisticPrice;
    const numPrice = rawPrice !== undefined && rawPrice !== null && rawPrice !== '' ? Number(rawPrice) : NaN;
    const shippingCost = Number.isFinite(numPrice) && numPrice >= 0 ? Math.round(numPrice * 100) / 100 : null;
    const rawPostage = o.totalPostageFee;
    const numPostage =
      rawPostage !== undefined && rawPostage !== null && rawPostage !== '' ? Number(rawPostage) : NaN;
    const totalPostageFee =
      Number.isFinite(numPostage) && numPostage >= 0 ? Math.round(numPostage * 100) / 100 : shippingCost;
    const aging = asNullableString(o.logisticAging ?? o.aging, 120) ?? '';
    const currency = asNullableString(o.currency, 12)?.toUpperCase() ?? 'USD';

    options.push({
      logisticsName: name,
      shippingCost,
      currency,
      estimatedDelivery: aging, // Empty string when CJ does not provide an estimate (never invented)
      totalPostageFee,
      codSupported: false,
      pincodeVerified,
      verificationStatus: pincodeProvided ? 'PINCODE_NOT_VERIFIED' : 'SHIPPING_AVAILABLE',
    });
  }

  options.sort((a, b) => (a.shippingCost ?? Number.POSITIVE_INFINITY) - (b.shippingCost ?? Number.POSITIVE_INFINITY));

  const verificationStatus = evaluateCjShippingStatus({
    hasQuoteData: true,
    optionCount: options.length,
    originCountryProvided: true,
    indiaReachable: options.length > 0 ? true : false,
    pincodeProvided,
    pincodeVerified,
    checkedAtIso,
    nowMs: Date.parse(checkedAtIso),
  });

  const unavailableReason =
    verificationStatus === 'SHIPPING_UNAVAILABLE'
      ? `CJ returned no freight options from ${params.originCountry} to ${params.destinationCountry}.`
      : verificationStatus === 'PINCODE_NOT_VERIFIED'
        ? `Route quote returned for ${params.destinationCountry}, but CJ API V2.0 does not confirm PIN-level delivery for ${pincode}.`
        : '';

  return {
    originCountry: params.originCountry.toUpperCase(),
    destinationCountry: params.destinationCountry.toUpperCase(),
    variantId: params.variantId,
    sku: params.sku ?? null,
    quantity: params.quantity,
    pincode,
    pincodeVerified,
    verificationStatus,
    unavailableReason,
    options,
    codStatus: 'ELIGIBILITY_UNKNOWN',
    codNote:
      'Cash on Delivery remains disabled (ELIGIBILITY_UNKNOWN) until separately verified for India.',
    sourceEndpoint: params.sourceEndpoint,
    checkedAtIso,
  };
}

/**
 * Validates required fields for POST /logistic/freightCalculateTip without inventing
 * missing weight, origin country, SKU, or product dimensions.
 */
export function validateCjFreightTipInput(raw: Record<string, unknown>):
  | {
      ok: true;
      payload: {
        srcAreaCode: string;
        destAreaCode: string;
        weight: number;
        quantity: number;
        productProp: string;
        sku?: string;
        zip?: string;
        length?: number;
        width?: number;
        height?: number;
      };
    }
  | { ok: false; missingFields: string[]; error: string } {
  const missingFields: string[] = [];

  const orig = validateCountryIso2(raw.startCountryCode ?? raw.srcAreaCode, 'originCountry');
  if (!orig.ok) missingFields.push('startCountryCode (verified origin country)');

  const destRaw = raw.endCountryCode ?? raw.destAreaCode ?? CJ_INDIA_COUNTRY_CODE;
  const dest = validateCountryIso2(destRaw, 'destinationCountry');
  if (!dest.ok) missingFields.push('endCountryCode');

  const weightNum = Number(raw.weight);
  if (raw.weight === undefined || raw.weight === null || raw.weight === '' || !Number.isFinite(weightNum) || weightNum <= 0) {
    missingFields.push('weight (> 0g from CJ product/variant details)');
  }

  const skuCheck = raw.sku !== undefined && raw.sku !== null && String(raw.sku).trim() !== ''
    ? validateCjSku(raw.sku)
    : null;
  if (skuCheck && !skuCheck.ok) {
    return { ok: false, missingFields: ['sku'], error: skuCheck.error };
  }

  const qtyCheck = validatePositiveQuantity(raw.quantity ?? 1);
  if (!qtyCheck.ok) {
    return { ok: false, missingFields: ['quantity'], error: qtyCheck.error };
  }

  const pinCheck = validateOptionalIndianPincode(raw.pincode ?? raw.zip);
  if (!pinCheck.ok) {
    return { ok: false, missingFields: ['pincode'], error: pinCheck.error };
  }

  if (missingFields.length > 0 || !orig.ok || !dest.ok) {
    return {
      ok: false,
      missingFields,
      error: `Cannot call freightCalculateTip — missing required verified field(s): ${missingFields.join(', ')}. Missing values are never invented.`,
    };
  }

  const parseOptPos = (val: unknown): number | undefined => {
    if (val === undefined || val === null || val === '') return undefined;
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };

  const propRaw = typeof raw.productProp === 'string' && raw.productProp.trim()
    ? raw.productProp.trim().slice(0, 60)
    : 'ordinary';

  const payload: {
    srcAreaCode: string;
    destAreaCode: string;
    weight: number;
    quantity: number;
    productProp: string;
    sku?: string;
    zip?: string;
    length?: number;
    width?: number;
    height?: number;
  } = {
    srcAreaCode: orig.code,
    destAreaCode: dest.code,
    weight: Math.round(weightNum * 100) / 100,
    quantity: qtyCheck.quantity,
    productProp: propRaw,
  };

  if (skuCheck && skuCheck.ok) payload.sku = skuCheck.sku;
  if (pinCheck.pincode) payload.zip = pinCheck.pincode;
  const l = parseOptPos(raw.length);
  const w = parseOptPos(raw.width);
  const h = parseOptPos(raw.height);
  if (l !== undefined) payload.length = l;
  if (w !== undefined) payload.width = w;
  if (h !== undefined) payload.height = h;

  return { ok: true, payload };
}



