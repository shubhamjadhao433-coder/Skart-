import {
  CJ_ENDPOINTS,
  CJ_INDIA_COUNTRY_CODE,
  assertValidCjCategoryData,
  buildCjOrderDryRunPreview,
  callCjApiV2,
  canUseCjRefreshToken,
  evaluateCjTokenState,
  fetchCjAccessToken,
  flattenCjCategories,
  mapCjProductToSkartDraft,
  normalizeCjAvailableLogistics,
  normalizeCjFreightCalculationResult,
  normalizeCjFreightQuotes,
  normalizeCjInventorySnapshot,
  normalizeCjProductDetailQueryResponse,
  normalizeCjProductListV2Response,
  normalizeCjReachableCountries,
  normalizeCjStockResponse,
  normalizeCjVariantsResponse,
  refreshCjAccessToken,
  verifyCjIndiaCod,
  type CjAuthTokenData,
  type CjAvailableLogisticsMethod,
  type CjFreightCalculationResult,
  type CjInventorySnapshotNormalized,
  type CjNormalizedVariant,
  type CjProductDetailNormalized,
  type CjProductListNormalized,
  type CjProductListQuery,
  type CjReachableCountryResult,
  type CjVariantQuery,
  type FetchLike,
} from '../cjDropshippingClient.ts';
import { SupplierIntegrationError, type UnifiedSupplierAdapter } from '../errors.ts';
import type { SupplierAdapter, SupplierVariantDto } from '../types.ts';

const SERVER_ONLY_MSG =
  'CJdropshipping integration is optional and currently disabled. API V2.0 calls run strictly server-side through Firebase Cloud Functions using Secret Manager credentials (CJ_API_KEY). Direct browser calls are blocked.';

/**
 * Isolated CJdropshipping adapter scaffold (Phase 1–4 backward-compatible interface).
 * Never exposes credentials or executes direct browser API calls.
 */
export function createCjDropshippingAdapter(): SupplierAdapter {
  return {
    adapterKey: 'cjdropshipping',
    displayName: 'CJdropshipping (Global Cross-Border)',
    mode: 'unconfigured_scaffold',
    isConnected: false,
    capabilities: {
      productSync: true,
      variantSkuMapping: true,
      inventorySync: true,
      pricingSync: true,
      shippingAvailability: true,
      shippingQuotes: true,
      orderCreation: false, // Dry-run preview only in Phase 5
      orderStatusSync: false,
      shipmentTracking: false,
      cancellation: false,
      returns: false,
      codSupported: false, // Cross-border India COD unverified -> ELIGIBILITY_UNKNOWN
    },
    async syncProducts() {
      throw new Error(SERVER_ONLY_MSG);
    },
    mapVariantSku(skartProductId: string, variant: SupplierVariantDto) {
      return {
        skartSku: `${skartProductId}-CJ-${variant.size}-${variant.color}`
          .toUpperCase()
          .replace(/[^A-Z0-9-]/g, '-'),
        supplierSku: variant.supplierSku,
        supplierVariantId: variant.supplierVariantId,
      };
    },
    async syncInventory() {
      throw new Error(SERVER_ONLY_MSG);
    },
    async fetchSupplierPricing() {
      throw new Error(SERVER_ONLY_MSG);
    },
    async checkShippingAvailability() {
      throw new Error(SERVER_ONLY_MSG);
    },
    async calculateShippingQuote() {
      throw new Error(SERVER_ONLY_MSG);
    },
    async createSupplierOrder() {
      throw new Error(SERVER_ONLY_MSG);
    },
    async syncOrderStatus() {
      throw new Error(SERVER_ONLY_MSG);
    },
    async getShipmentTracking() {
      throw new Error(SERVER_ONLY_MSG);
    },
    async cancelSupplierOrder() {
      throw new Error(SERVER_ONLY_MSG);
    },
    async initiateSupplierReturn() {
      throw new Error(SERVER_ONLY_MSG);
    },
  };
}

export interface CjServerAdapterOptions {
  apiKey?: string;
  initialToken?: CjAuthTokenData | null;
  fetchFn?: FetchLike;
  onTokenUpdated?: (next: CjAuthTokenData) => Promise<void> | void;
}

/**
 * Official CJdropshipping API V2.0 Unified 13-Method Adapter.
 * Strictly for server-side Cloud Functions or automated tests (with mock fetchFn).
 * Order creation runs validation / dry-run preview ONLY — real submissions remain disabled.
 */
export function createCjV2UnifiedAdapter(options: CjServerAdapterOptions = {}): UnifiedSupplierAdapter {
  let cachedToken: CjAuthTokenData | null = options.initialToken ?? null;

  const ensureAccessToken = async (): Promise<string> => {
    const state = evaluateCjTokenState(cachedToken);
    if (state.status === 'valid' && cachedToken?.accessToken) {
      return cachedToken.accessToken;
    }
    if (state.status !== 'valid' && canUseCjRefreshToken(cachedToken)) {
      try {
        const refreshed = await refreshCjAccessToken({
          refreshToken: cachedToken!.refreshToken,
          fetchFn: options.fetchFn,
        });
        cachedToken = refreshed;
        await options.onTokenUpdated?.(refreshed);
        return refreshed.accessToken;
      } catch {
        // Fall through to fresh authentication using CJ_API_KEY
      }
    }
    if (!options.apiKey) {
      throw new SupplierIntegrationError({
        code: 'NOT_CONFIGURED',
        supplierId: 'cjdropshipping',
        operation: 'authenticate',
        message: 'CJ_API_KEY is not configured. Add it to Firebase Secret Manager to connect CJdropshipping.',
      });
    }
    const fresh = await fetchCjAccessToken({
      apiKey: options.apiKey,
      fetchFn: options.fetchFn,
    });
    cachedToken = fresh;
    await options.onTokenUpdated?.(fresh);
    return fresh.accessToken;
  };

  const notEnabled = (operation: string): never => {
    throw new SupplierIntegrationError({
      code: 'NOT_CONFIGURED',
      supplierId: 'cjdropshipping',
      operation,
      message: `${operation}() is not enabled in Phase 5 until live CJ credentials and admin approval workflows are verified.`,
    });
  };

  return {
    adapterKey: 'cjdropshipping',
    displayName: 'CJdropshipping API V2.0',
    isPlaceholder: false,
    isConnected: Boolean(options.apiKey && evaluateCjTokenState(cachedToken).status === 'valid'),

    async authenticate() {
      await ensureAccessToken();
      return {
        authenticated: true,
        message: 'Authenticated with CJdropshipping API V2.0 (token cached server-side).',
      };
    },

    async getProducts(params?: { page?: number; category?: string }) {
      const token = await ensureAccessToken();
      const qs = new URLSearchParams({
        page: String(Math.max(1, Math.min(1000, params?.page ?? 1))),
        size: '20',
      });
      if (params?.category) qs.set('categoryId', params.category);
      const env = await callCjApiV2<{ content?: Array<{ productList?: unknown[] }>; list?: unknown[] }>({
        url: `${CJ_ENDPOINTS.listProductsV2}?${qs.toString()}`,
        method: 'GET',
        operation: 'getProducts',
        accessToken: token,
        fetchFn: options.fetchFn,
      });
      if (Array.isArray(env.data?.content)) {
        return env.data.content.flatMap((c) => (Array.isArray(c.productList) ? c.productList : []));
      }
      if (Array.isArray(env.data?.list)) return env.data.list;
      return [];
    },

    async getProductDetails(externalProductId: string) {
      const token = await ensureAccessToken();
      const qs = new URLSearchParams({ pid: externalProductId.trim() });
      const env = await callCjApiV2<unknown>({
        url: `${CJ_ENDPOINTS.queryProduct}?${qs.toString()}`,
        method: 'GET',
        operation: 'getProductDetails',
        accessToken: token,
        fetchFn: options.fetchFn,
      });
      return mapCjProductToSkartDraft(env.data);
    },

    async getVariants(externalProductId: string) {
      const details = (await this.getProductDetails(externalProductId)) as { variants: unknown[] };
      return details.variants;
    },

    async getInventory(skus: string[]) {
      const token = await ensureAccessToken();
      const results: Array<{ sku: string; availableQuantity: number }> = [];
      for (const vid of skus) {
        const qs = new URLSearchParams({ vid: vid.trim() });
        const env = await callCjApiV2<unknown>({
          url: `${CJ_ENDPOINTS.queryStockByVid}?${qs.toString()}`,
          method: 'GET',
          operation: 'getInventory',
          accessToken: token,
          fetchFn: options.fetchFn,
        });
        const norm = normalizeCjStockResponse(vid, env.data);
        results.push({ sku: vid, availableQuantity: norm.totalAvailable });
      }
      return results;
    },

    async getShippingOptions(destinationCountry: string, _pincode: string) {
      const country = (destinationCountry || CJ_INDIA_COUNTRY_CODE).toUpperCase();
      return [
        {
          provider: 'cjdropshipping',
          destinationCountry: country,
          note: 'Call calculateShipping() with variant IDs (vid) and quantities to verify actual routes via /logistic/freightCalculate.',
        },
      ];
    },

    async calculateShipping(params) {
      const token = await ensureAccessToken();
      const env = await callCjApiV2<unknown>({
        url: CJ_ENDPOINTS.freightCalculate,
        method: 'POST',
        operation: 'calculateShipping',
        accessToken: token,
        body: {
          startCountryCode: 'CN',
          endCountryCode: params.destinationCountry.toUpperCase(),
          products: params.items.map((i) => ({ vid: i.sku, quantity: i.quantity })),
        },
        fetchFn: options.fetchFn,
      });
      const quotes = normalizeCjFreightQuotes(params.destinationCountry, env.data);
      const cheapest = quotes.options.sort((a, b) => a.shippingCostUsd - b.shippingCostUsd)[0];
      return {
        available: quotes.shipsToDestination,
        shippingCost: cheapest?.shippingCostUsd ?? 0,
        currency: 'USD',
      };
    },

    async checkCODAvailability() {
      const res = verifyCjIndiaCod();
      return { status: res.status, reason: res.reason };
    },

    async createOrder(params) {
      const preview = buildCjOrderDryRunPreview({
        skartOrderId: params.skartOrderId,
        idempotencyKey: params.idempotencyKey,
        destinationCountry: CJ_INDIA_COUNTRY_CODE,
        deliveryPincode: '',
        paymentVerified: false,
        adminApproved: false,
        shippingOptionAvailable: false,
        items: params.items.map((i) => ({
          skartProductId: i.sku,
          vid: i.sku,
          supplierSku: i.sku,
          quantity: i.quantity,
          availableStock: 0,
        })),
      });
      throw new SupplierIntegrationError({
        code: 'NOT_CONFIGURED',
        supplierId: 'cjdropshipping',
        operation: 'createOrder',
        message: `Live CJ order submission is disabled (dry-run preview only). Blockers: ${preview.blockers.join(' ')}`,
      });
    },

    async getOrderStatus() {
      return notEnabled('getOrderStatus');
    },

    async getTrackingDetails() {
      return notEnabled('getTrackingDetails');
    },

    async cancelOrder() {
      return notEnabled('cancelOrder');
    },

    async processReturn() {
      return notEnabled('processReturn');
    },
  };
}

/** Convenience helper to sync official CJ categories via `/product/getCategory`. */
export async function fetchCjCategoriesNormalized(params: {
  accessToken: string;
  fetchFn?: FetchLike;
}) {
  const env = await callCjApiV2<unknown>({
    url: CJ_ENDPOINTS.getCategory,
    method: 'GET',
    operation: 'getCategory',
    accessToken: params.accessToken,
    fetchFn: params.fetchFn,
  });
  const validated = assertValidCjCategoryData(env.data);
  return flattenCjCategories(validated);
}

/** Convenience helper to browse official CJ products via `/product/listV2` (50 points/request). */
export async function fetchCjProductListNormalized(params: {
  accessToken: string;
  query: CjProductListQuery;
  fetchFn?: FetchLike;
}): Promise<CjProductListNormalized> {
  const qs = new URLSearchParams({
    page: String(params.query.page),
    size: String(params.query.size),
  });
  if (params.query.keyWord) qs.set('keyWord', params.query.keyWord);
  if (params.query.categoryId) qs.set('categoryId', params.query.categoryId);
  if (params.query.countryCode) qs.set('countryCode', params.query.countryCode);
  if (params.query.startSellPrice !== undefined) {
    qs.set('startSellPrice', String(params.query.startSellPrice));
  }
  if (params.query.endSellPrice !== undefined) {
    qs.set('endSellPrice', String(params.query.endSellPrice));
  }

  const env = await callCjApiV2<unknown>({
    url: `${CJ_ENDPOINTS.listProductsV2}?${qs.toString()}`,
    method: 'GET',
    operation: 'listProductsV2',
    accessToken: params.accessToken,
    fetchFn: params.fetchFn,
  });
  return normalizeCjProductListV2Response(env.data, params.query.page, params.query.size);
}

/**
 * Convenience helper to fetch official CJ product details via
 * `POST /api2.0/v1/product/productDetail/query` with body `{ id }`.
 */
export async function fetchCjProductDetailQueryNormalized(params: {
  accessToken: string;
  productId: string;
  mappedSkartCategoryId?: string | null;
  fetchFn?: FetchLike;
}): Promise<CjProductDetailNormalized> {
  const id = params.productId.trim();
  const env = await callCjApiV2<unknown>({
    url: CJ_ENDPOINTS.productDetailQuery,
    method: 'POST',
    operation: 'productDetailQuery',
    accessToken: params.accessToken,
    body: { id },
    fetchFn: params.fetchFn,
  });
  return normalizeCjProductDetailQueryResponse(env.data, id, params.mappedSkartCategoryId ?? null);
}

/**
 * Convenience helper to fetch official CJ product variants via
 * `GET /api2.0/v1/product/variant/query`.
 */
export async function fetchCjProductVariantsNormalized(params: {
  accessToken: string;
  query: CjVariantQuery;
  fetchFn?: FetchLike;
}): Promise<CjNormalizedVariant[]> {
  const qs = new URLSearchParams();
  if (params.query.pid) qs.set('pid', params.query.pid);
  if (params.query.productSku) qs.set('productSku', params.query.productSku);
  if (params.query.variantSku) qs.set('variantSku', params.query.variantSku);
  if (params.query.countryCode) qs.set('countryCode', params.query.countryCode);

  const env = await callCjApiV2<unknown>({
    url: `${CJ_ENDPOINTS.queryVariants}?${qs.toString()}`,
    method: 'GET',
    operation: 'queryVariants',
    accessToken: params.accessToken,
    fetchFn: params.fetchFn,
  });
  return normalizeCjVariantsResponse(env.data, params.query.pid ?? null);
}

/** Phase 5D: GET /api2.0/v1/product/stock/queryByVid (10 API points/request). */
export async function fetchCjInventoryByVidNormalized(params: {
  accessToken: string;
  variantId: string;
  productIdHint?: string | null;
  skuHint?: string | null;
  lowStockThreshold?: number;
  fetchFn?: FetchLike;
  nowIso?: string;
}): Promise<CjInventorySnapshotNormalized> {
  const vid = params.variantId.trim();
  const qs = new URLSearchParams({ vid });
  const env = await callCjApiV2<unknown>({
    url: `${CJ_ENDPOINTS.queryStockByVid}?${qs.toString()}`,
    method: 'GET',
    operation: 'queryStockByVid',
    accessToken: params.accessToken,
    fetchFn: params.fetchFn,
  });
  return normalizeCjInventorySnapshot({
    queryMode: 'by_vid',
    queryValue: vid,
    rawData: env.data,
    sourceEndpoint: CJ_ENDPOINTS.queryStockByVid,
    productIdHint: params.productIdHint ?? null,
    variantIdHint: vid,
    skuHint: params.skuHint ?? null,
    lowStockThreshold: params.lowStockThreshold,
    nowIso: params.nowIso,
  });
}

/** Phase 5D: GET /api2.0/v1/product/stock/queryBySku (10 API points/request). */
export async function fetchCjInventoryBySkuNormalized(params: {
  accessToken: string;
  sku: string;
  productIdHint?: string | null;
  lowStockThreshold?: number;
  fetchFn?: FetchLike;
  nowIso?: string;
}): Promise<CjInventorySnapshotNormalized> {
  const sku = params.sku.trim();
  const qs = new URLSearchParams({ sku });
  const env = await callCjApiV2<unknown>({
    url: `${CJ_ENDPOINTS.queryStockBySku}?${qs.toString()}`,
    method: 'GET',
    operation: 'queryStockBySku',
    accessToken: params.accessToken,
    fetchFn: params.fetchFn,
  });
  return normalizeCjInventorySnapshot({
    queryMode: 'by_sku',
    queryValue: sku,
    rawData: env.data,
    sourceEndpoint: CJ_ENDPOINTS.queryStockBySku,
    productIdHint: params.productIdHint ?? null,
    skuHint: sku,
    lowStockThreshold: params.lowStockThreshold,
    nowIso: params.nowIso,
  });
}

/** Phase 5D: GET /api2.0/v1/product/stock/getInventoryByPid (10 API points/request). */
export async function fetchCjInventoryByPidNormalized(params: {
  accessToken: string;
  productId: string;
  lowStockThreshold?: number;
  fetchFn?: FetchLike;
  nowIso?: string;
}): Promise<CjInventorySnapshotNormalized> {
  const pid = params.productId.trim();
  const qs = new URLSearchParams({ pid });
  const env = await callCjApiV2<unknown>({
    url: `${CJ_ENDPOINTS.getInventoryByPid}?${qs.toString()}`,
    method: 'GET',
    operation: 'getInventoryByPid',
    accessToken: params.accessToken,
    fetchFn: params.fetchFn,
  });
  return normalizeCjInventorySnapshot({
    queryMode: 'by_pid',
    queryValue: pid,
    rawData: env.data,
    sourceEndpoint: CJ_ENDPOINTS.getInventoryByPid,
    productIdHint: pid,
    lowStockThreshold: params.lowStockThreshold,
    nowIso: params.nowIso,
  });
}

/** Phase 5E-1: POST /api2.0/v1/logistic/getAvailableLogistics. */
export async function fetchCjAvailableLogisticsNormalized(params: {
  accessToken: string;
  sku: string;
  startCountryCode: string;
  destCountryCode?: string;
  fetchFn?: FetchLike;
}): Promise<CjAvailableLogisticsMethod[]> {
  const env = await callCjApiV2<unknown>({
    url: CJ_ENDPOINTS.getAvailableLogistics,
    method: 'POST',
    operation: 'getAvailableLogistics',
    accessToken: params.accessToken,
    body: {
      sku: params.sku.trim(),
      startCountryCode: params.startCountryCode.trim().toUpperCase(),
      destCountryCode: (params.destCountryCode || CJ_INDIA_COUNTRY_CODE).trim().toUpperCase(),
    },
    fetchFn: params.fetchFn,
  });
  return normalizeCjAvailableLogistics(env.data);
}

/** Phase 5E-2: POST /api2.0/v1/logistic/getReachableCountry. */
export async function fetchCjReachableCountriesNormalized(params: {
  accessToken: string;
  sku: string;
  logisticsName: string;
  startCountryCode: string;
  destCountryCode?: string;
  fetchFn?: FetchLike;
  checkedAtIso?: string;
}): Promise<CjReachableCountryResult> {
  const env = await callCjApiV2<unknown>({
    url: CJ_ENDPOINTS.getReachableCountry,
    method: 'POST',
    operation: 'getReachableCountry',
    accessToken: params.accessToken,
    body: {
      sku: params.sku.trim(),
      logisticsName: params.logisticsName.trim(),
      startCountryCode: params.startCountryCode.trim().toUpperCase(),
    },
    fetchFn: params.fetchFn,
  });
  return normalizeCjReachableCountries({
    sku: params.sku.trim(),
    logisticsName: params.logisticsName.trim(),
    startCountryCode: params.startCountryCode.trim().toUpperCase(),
    destinationCountry: params.destCountryCode || CJ_INDIA_COUNTRY_CODE,
    rawData: env.data,
    checkedAtIso: params.checkedAtIso,
  });
}

/** Phase 5E-3: POST /api2.0/v1/logistic/freightCalculate. */
export async function fetchCjFreightCalculateNormalized(params: {
  accessToken: string;
  startCountryCode: string;
  endCountryCode?: string;
  variantId: string;
  sku?: string | null;
  quantity: number;
  pincode?: string;
  fetchFn?: FetchLike;
  checkedAtIso?: string;
}): Promise<CjFreightCalculationResult> {
  const endCountry = (params.endCountryCode || CJ_INDIA_COUNTRY_CODE).trim().toUpperCase();
  const body: Record<string, unknown> = {
    startCountryCode: params.startCountryCode.trim().toUpperCase(),
    endCountryCode: endCountry,
    products: [{ vid: params.variantId.trim(), quantity: params.quantity }],
  };
  if (params.pincode && params.pincode.trim()) {
    body.zip = params.pincode.trim();
  }

  const env = await callCjApiV2<unknown>({
    url: CJ_ENDPOINTS.freightCalculate,
    method: 'POST',
    operation: 'freightCalculate',
    accessToken: params.accessToken,
    body,
    fetchFn: params.fetchFn,
  });

  return normalizeCjFreightCalculationResult({
    originCountry: params.startCountryCode.trim().toUpperCase(),
    destinationCountry: endCountry,
    variantId: params.variantId.trim(),
    sku: params.sku ?? null,
    quantity: params.quantity,
    pincode: params.pincode ?? '',
    sourceEndpoint: CJ_ENDPOINTS.freightCalculate,
    rawData: env.data,
    checkedAtIso: params.checkedAtIso,
  });
}

/** Phase 5E-4: POST /api2.0/v1/logistic/freightCalculateTip. */
export async function fetchCjFreightCalculateTipNormalized(params: {
  accessToken: string;
  reqDto: {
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
  variantIdHint?: string;
  fetchFn?: FetchLike;
  checkedAtIso?: string;
}): Promise<CjFreightCalculationResult> {
  const env = await callCjApiV2<unknown>({
    url: CJ_ENDPOINTS.freightCalculateTip,
    method: 'POST',
    operation: 'freightCalculateTip',
    accessToken: params.accessToken,
    body: {
      reqDTOS: [params.reqDto],
    },
    fetchFn: params.fetchFn,
  });

  return normalizeCjFreightCalculationResult({
    originCountry: params.reqDto.srcAreaCode,
    destinationCountry: params.reqDto.destAreaCode,
    variantId: params.variantIdHint ?? '',
    sku: params.reqDto.sku ?? null,
    quantity: params.reqDto.quantity,
    pincode: params.reqDto.zip ?? '',
    sourceEndpoint: CJ_ENDPOINTS.freightCalculateTip,
    rawData: env.data,
    checkedAtIso: params.checkedAtIso,
  });
}



