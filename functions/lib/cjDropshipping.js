"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.cjWebhookHandler = exports.cjPreviewOrderDryRunAdmin = exports.cjImageProxyAdmin = exports.cjImportProductAdmin = exports.cjCheckIndiaShippingAdmin = exports.cjCalculateFreightTipAdmin = exports.cjCalculateFreightAdmin = exports.cjGetReachableCountriesAdmin = exports.cjGetAvailableLogisticsAdmin = exports.cjSyncInventoryAdmin = exports.cjGetInventoryAdmin = exports.cjGetProductVariantsAdmin = exports.cjGetProductDetailsAdmin = exports.cjSyncProductsAdmin = exports.cjListProductsAdmin = exports.cjSyncCategoriesAdmin = exports.cjGetCategoriesAdmin = exports.cjRunDiscoveryDiagnosticAdmin = exports.cjTestAuthAdmin = exports.cjGetStatusAdmin = void 0;
const crypto = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const params_1 = require("firebase-functions/params");
const firebaseAdmin_1 = require("./config/firebaseAdmin");
const cjCore_1 = require("./cjCore");
/**
 * Production CJdropshipping API V2.0 Cloud Functions (Phase 5G).
 *
 * SECURITY:
 * - Secrets (`CJ_API_KEY`, `CJ_WEBHOOK_SECRET`) are stored ONLY in Firebase Secret Manager
 *   and bound strictly to functions that require them.
 * - Uses explicit SKART Firestore DB via `getAdminDb()` (never defaults to `(default)`).
 * - Raw `accessToken` and `refreshToken` live ONLY in `cjAuthState/current` (denied to all clients).
 * - Every admin callable verifies Firebase ID token, `email_verified`, admin role, input schema,
 *   and per-admin sliding-window rate limits.
 * - Real supplier order submission & automatic product publishing remain DISABLED.
 * - Webhook endpoint stays INACTIVE (503) until `ENABLE_CJ_WEBHOOKS=true` and secret verified.
 */
const CJ_API_KEY = (0, params_1.defineSecret)('CJ_API_KEY');
const CJ_WEBHOOK_SECRET = (0, params_1.defineSecret)('CJ_WEBHOOK_SECRET');
const CALLABLE_BASE_OPTS = { region: firebaseAdmin_1.FUNCTIONS_REGION, maxInstances: 10, timeoutSeconds: 60 };
const CJ_SECRET_CALLABLE_OPTS = { ...CALLABLE_BASE_OPTS, secrets: [CJ_API_KEY] };
const perAdminRateBuckets = new Map();
let lastUpstreamCjRequestMs = 0;
async function waitForCjRateLimitSlot() {
    const elapsed = Date.now() - lastUpstreamCjRequestMs;
    if (elapsed < cjCore_1.MIN_CJ_REQUEST_INTERVAL_MS) {
        await new Promise((resolve) => setTimeout(resolve, cjCore_1.MIN_CJ_REQUEST_INTERVAL_MS - elapsed));
    }
    lastUpstreamCjRequestMs = Date.now();
}
const REQUIRED_LIVE_ENDPOINTS = [
    {
        key: 'auth',
        label: 'Authentication Token',
        cjEndpoint: 'POST /api2.0/v1/authentication/getAccessToken',
        backendRoute: 'POST /api/cj/test-auth',
        cloudFunction: 'cjTestAuthAdmin',
    },
    {
        key: 'categories',
        label: 'Category Tree',
        cjEndpoint: 'GET /api2.0/v1/product/getCategory',
        backendRoute: 'GET /api/cj/categories',
        cloudFunction: 'cjGetCategoriesAdmin',
    },
    {
        key: 'productListing',
        label: 'Product Listing (listV2)',
        cjEndpoint: 'GET /api2.0/v1/product/listV2',
        backendRoute: 'GET /api/cj/products',
        cloudFunction: 'cjListProductsAdmin',
    },
    {
        key: 'productDetails',
        label: 'Product Details',
        cjEndpoint: 'POST /api2.0/v1/product/productDetail/query',
        backendRoute: 'POST /api/cj/products/:productId/details',
        cloudFunction: 'cjGetProductDetailsAdmin',
    },
    {
        key: 'variants',
        label: 'Product Variants',
        cjEndpoint: 'GET /api2.0/v1/product/variant/query',
        backendRoute: 'GET /api/cj/products/:productId/variants',
        cloudFunction: 'cjGetProductVariantsAdmin',
    },
    {
        key: 'inventory',
        label: 'Warehouse Inventory',
        cjEndpoint: 'GET /api2.0/v1/product/stock/getInventoryByPid',
        backendRoute: 'GET /api/cj/products/:productId/inventory',
        cloudFunction: 'cjGetInventoryAdmin',
    },
];
function isLiveProductApisFeatureEnabled() {
    return (process.env.DISABLE_CJ_LIVE_APIS !== 'true' &&
        process.env.ENABLE_CJ_LIVE_PRODUCT_APIS !== 'false' &&
        process.env.ENABLE_CJ_INTEGRATION !== 'false');
}
function buildCloudDiagnostics(params) {
    const liveFeatureEnabled = isLiveProductApisFeatureEnabled();
    const enableCjWebhooks = process.env.ENABLE_CJ_WEBHOOKS === 'true';
    let authStatusLabel;
    let liveProductApisStatusLabel;
    let ready = false;
    let reason = params.reason ?? '';
    if (!params.hasCjApiKey || params.status === 'Not Configured') {
        authStatusLabel = 'Configuration Missing';
        liveProductApisStatusLabel = 'Configuration Missing';
        reason =
            reason || 'Configuration Missing: CJ_API_KEY is not configured in Firebase Secret Manager.';
    }
    else if (params.status === 'Authentication Failed') {
        authStatusLabel = 'API Request Failed';
        liveProductApisStatusLabel = 'API Request Failed';
        reason = reason || 'API Request Failed: CJdropshipping authentication failed.';
    }
    else if (!liveFeatureEnabled) {
        authStatusLabel = 'Authentication Connected';
        liveProductApisStatusLabel = 'Live Product APIs Disabled';
        reason =
            reason ||
                'Live Product APIs Disabled: disabled by server feature flag (ENABLE_CJ_LIVE_PRODUCT_APIS=false or DISABLE_CJ_LIVE_APIS=true).';
    }
    else if (params.productApiError) {
        authStatusLabel = 'Authentication Connected';
        liveProductApisStatusLabel = 'API Request Failed';
        reason = params.productApiError;
    }
    else {
        authStatusLabel = 'Authentication Connected';
        liveProductApisStatusLabel = 'Live Product APIs Ready';
        ready = true;
        reason =
            reason ||
                'Authentication Connected & Live Product APIs Ready (listing, details, variants, inventory configured).';
    }
    return {
        status: params.status,
        authStatusLabel,
        liveProductApisStatusLabel,
        liveProductApisEnabled: params.hasCjApiKey && liveFeatureEnabled,
        hasCjApiKey: params.hasCjApiKey,
        featureFlags: {
            enableCjLiveProductApis: liveFeatureEnabled,
            enableCjWebhooks,
            enableAutoOrderSubmit: false,
            enableAutoPublish: false,
        },
        endpointsConfigured: REQUIRED_LIVE_ENDPOINTS.map((ep) => ({
            ...ep,
            configured: true,
            ready,
        })),
        reason,
        checkedAtIso: params.checkedAtIso,
        ...(params.tokenExpiresAtIso ? { tokenExpiresAtIso: params.tokenExpiresAtIso } : {}),
    };
}
async function assertAdmin(request, applyRateLimit = true) {
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Verified admin sign-in required.');
    }
    if (request.auth.token.email_verified !== true) {
        throw new https_1.HttpsError('permission-denied', 'Verified email address required.');
    }
    const email = request.auth.token.email ?? '';
    const snap = await (0, firebaseAdmin_1.getAdminDb)().doc(`admins/${request.auth.uid}`).get();
    if (!snap.exists && email !== firebaseAdmin_1.BOOTSTRAP_ADMIN_EMAIL) {
        throw new https_1.HttpsError('permission-denied', 'Admin role required.');
    }
    if (applyRateLimit) {
        const rl = (0, cjCore_1.checkPerAdminRateLimit)(perAdminRateBuckets, request.auth.uid, 30, 60_000);
        if (!rl.allowed) {
            throw new https_1.HttpsError('resource-exhausted', `Admin request rate limit reached. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`);
        }
    }
    return request.auth.uid;
}
async function logCjApi(entry) {
    try {
        const id = `log_cj_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
        await (0, firebaseAdmin_1.getAdminDb)().doc(`apiLogs/${id}`).set({
            supplierId: 'cjdropshipping',
            operation: entry.operation.slice(0, 80),
            status: entry.status,
            errorCode: entry.errorCode.slice(0, 60),
            message: (0, cjCore_1.redactCjSecrets)(entry.message),
            timestamp: firestore_1.FieldValue.serverTimestamp(),
        });
    }
    catch {
        // Non-fatal logging failure must never crash upstream handling or leak secrets.
    }
}
async function updateCjMeta(patch) {
    await (0, firebaseAdmin_1.getAdminDb)()
        .doc('supplierSyncMeta/cjdropshipping')
        .set({
        supplierId: 'cjdropshipping',
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
        ...patch,
    }, { merge: true });
}
async function cjFetch(params) {
    await waitForCjRateLimitSlot();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
        const headers = { Accept: 'application/json' };
        if (params.method === 'POST')
            headers['Content-Type'] = 'application/json';
        if (params.accessToken)
            headers['CJ-Access-Token'] = params.accessToken;
        const res = await fetch(`${cjCore_1.CJ_API_BASE_URL}${params.path}`, {
            method: params.method,
            headers,
            body: params.body !== undefined ? JSON.stringify(params.body) : undefined,
            signal: controller.signal,
        });
        if (res.status === 401 || res.status === 403) {
            await logCjApi({
                operation: params.operation,
                status: 'error',
                errorCode: 'INVALID_CREDENTIALS',
                message: `CJ API rejected credentials/token (HTTP ${res.status}).`,
            });
            throw new https_1.HttpsError('unauthenticated', `CJ API rejected credentials (HTTP ${res.status}).`);
        }
        if (res.status === 429) {
            await logCjApi({
                operation: params.operation,
                status: 'error',
                errorCode: 'RATE_LIMITED',
                message: 'CJ API rate limit reached (HTTP 429).',
            });
            throw new https_1.HttpsError('resource-exhausted', 'CJ API rate limit reached. Try again shortly.');
        }
        const raw = await res.text();
        let parsed;
        try {
            parsed = JSON.parse(raw);
        }
        catch {
            await logCjApi({
                operation: params.operation,
                status: 'error',
                errorCode: 'INVALID_RESPONSE',
                message: `CJ API returned non-JSON payload (HTTP ${res.status}).`,
            });
            throw new https_1.HttpsError('internal', 'Invalid JSON response from CJdropshipping.');
        }
        if (!res.ok || parsed.result === false || parsed.success === false || parsed.code !== 200) {
            const msg = (0, cjCore_1.redactCjSecrets)(parsed.message || `CJ API error code ${parsed.code ?? res.status}`);
            const errorCode = parsed.code === 1600001 || parsed.code === 1600002 || parsed.code === 1600003
                ? 'INVALID_CREDENTIALS'
                : parsed.code === 1600200
                    ? 'RATE_LIMITED'
                    : 'SERVER_ERROR';
            await logCjApi({
                operation: params.operation,
                status: 'error',
                errorCode,
                message: msg,
            });
            throw new https_1.HttpsError(errorCode === 'INVALID_CREDENTIALS'
                ? 'unauthenticated'
                : errorCode === 'RATE_LIMITED'
                    ? 'resource-exhausted'
                    : 'failed-precondition', msg);
        }
        return parsed;
    }
    catch (err) {
        if (err instanceof https_1.HttpsError)
            throw err;
        const isAbort = err instanceof Error && err.name === 'AbortError';
        const msg = isAbort
            ? `CJ API timeout during ${params.operation}.`
            : (0, cjCore_1.redactCjSecrets)(`CJ network error: ${err instanceof Error ? err.message : 'unknown'}`);
        await logCjApi({
            operation: params.operation,
            status: 'error',
            errorCode: 'SERVER_ERROR',
            message: msg,
        });
        throw new https_1.HttpsError('unavailable', msg);
    }
    finally {
        clearTimeout(timer);
    }
}
function readCjApiKeyOrThrow() {
    const fromSecret = (() => {
        try {
            return CJ_API_KEY.value()?.trim() ?? '';
        }
        catch {
            return '';
        }
    })();
    const key = fromSecret || (process.env.CJ_API_KEY?.trim() ?? '');
    if (!key) {
        throw new https_1.HttpsError('failed-precondition', 'CJ_API_KEY is not configured in Firebase Secret Manager.');
    }
    return key;
}
function hasCjApiKey() {
    try {
        return Boolean(CJ_API_KEY.value()?.trim() || process.env.CJ_API_KEY?.trim());
    }
    catch {
        return Boolean(process.env.CJ_API_KEY?.trim());
    }
}
function readWebhookSecret() {
    try {
        return CJ_WEBHOOK_SECRET.value()?.trim() || (process.env.CJ_WEBHOOK_SECRET?.trim() ?? '');
    }
    catch {
        return process.env.CJ_WEBHOOK_SECRET?.trim() ?? '';
    }
}
async function getValidAccessToken(forceRefresh = false) {
    const docRef = (0, firebaseAdmin_1.getAdminDb)().doc('cjAuthState/current');
    const existingSnap = await docRef.get();
    const existing = existingSnap.exists ? existingSnap.data() : null;
    if (!forceRefresh) {
        const state = (0, cjCore_1.evaluateCjTokenState)(existing);
        if (state.status === 'valid' && existing?.accessToken && existing.accessTokenExpiryDate) {
            return {
                accessToken: existing.accessToken,
                expiryDate: existing.accessTokenExpiryDate,
                authSource: 'cached',
            };
        }
        if ((0, cjCore_1.canUseCjRefreshToken)(existing) && existing?.refreshToken) {
            try {
                const refEnv = await cjFetch({
                    path: '/authentication/refreshAccessToken',
                    method: 'POST',
                    operation: 'refreshAccessToken',
                    body: { refreshToken: existing.refreshToken },
                });
                const d = refEnv.data;
                if (d?.accessToken &&
                    d.accessTokenExpiryDate &&
                    Number.isFinite(Date.parse(d.accessTokenExpiryDate)) &&
                    d.refreshToken &&
                    d.refreshTokenExpiryDate &&
                    Number.isFinite(Date.parse(d.refreshTokenExpiryDate))) {
                    await docRef.set({
                        openId: d.openId ?? null,
                        accessToken: d.accessToken,
                        accessTokenExpiryDate: d.accessTokenExpiryDate,
                        refreshToken: d.refreshToken,
                        refreshTokenExpiryDate: d.refreshTokenExpiryDate,
                        createDate: d.createDate ?? '',
                        updatedAtIso: new Date().toISOString(),
                    });
                    return {
                        accessToken: d.accessToken,
                        expiryDate: d.accessTokenExpiryDate,
                        authSource: 'refreshed',
                    };
                }
            }
            catch {
                // Fall through to fresh authentication with CJ_API_KEY
            }
        }
    }
    const apiKey = readCjApiKeyOrThrow();
    const env = await cjFetch({
        path: '/authentication/getAccessToken',
        method: 'POST',
        operation: 'getAccessToken',
        body: { apiKey },
    });
    const d = env.data;
    if (!d?.accessToken ||
        !d.accessTokenExpiryDate ||
        !Number.isFinite(Date.parse(d.accessTokenExpiryDate)) ||
        !d.refreshToken ||
        !d.refreshTokenExpiryDate ||
        !Number.isFinite(Date.parse(d.refreshTokenExpiryDate))) {
        throw new https_1.HttpsError('internal', 'CJ auth response missing required token or expiry fields.');
    }
    await docRef.set({
        openId: d.openId ?? null,
        accessToken: d.accessToken,
        accessTokenExpiryDate: d.accessTokenExpiryDate,
        refreshToken: d.refreshToken,
        refreshTokenExpiryDate: d.refreshTokenExpiryDate,
        createDate: d.createDate ?? '',
        updatedAtIso: new Date().toISOString(),
    });
    return {
        accessToken: d.accessToken,
        expiryDate: d.accessTokenExpiryDate,
        authSource: 'fresh',
    };
}
function suggestSkartCat(name) {
    const n = name.toLowerCase();
    if (/phone|electronic|computer|audio|headphone|gadget|camera|led|cable|smartwatch/.test(n))
        return 'electronics';
    if (/shoe|sneaker|boot|sandal|footwear|heel/.test(n))
        return 'shoes';
    if (/beauty|skin|makeup|hair|cosmetic|nail|perfume|care/.test(n))
        return 'beauty';
    if (/home|kitchen|garden|lamp|cookware|furniture|decor|bedding|storage/.test(n))
        return 'home-kitchen';
    if (/toy|kid|baby|game|doll|puzzle|block/.test(n))
        return 'toys';
    if (/cloth|apparel|shirt|dress|jacket|fashion|men|women|hoodie|bag|jewelry|watch/.test(n))
        return 'fashion';
    return 'lifestyle';
}
function normalizeVariantRow(raw) {
    if (!raw || typeof raw !== 'object')
        return null;
    const v = raw;
    const vid = String(v.vid ?? v.id ?? '').trim();
    if (!vid)
        return null;
    const rawKey = v.variantKey ?? v.variantkey;
    const key = typeof rawKey === 'string' && rawKey.trim() ? rawKey.trim() : null;
    const options = key ? key.split(/[-–,/|]+/).map((s) => s.trim()).filter(Boolean).slice(0, 6) : [];
    const rawImg = v.variantImage ?? v.img ?? v.image;
    const img = typeof rawImg === 'string' && /^https?:\/\//i.test(rawImg.trim())
        ? rawImg.trim().slice(0, 600)
        : '';
    const skuVal = v.variantSku ?? v.sku;
    const nameVal = v.variantName ?? v.name;
    const nameEnVal = v.variantNameEn ?? v.nameen ?? v.nameEn;
    const sellPriceVal = v.variantSellPrice ?? v.sellprice ?? v.sellPrice;
    const sugPriceVal = v.variantSugSellPrice ?? v.sugSellPrice;
    return {
        vid,
        pid: typeof v.pid === 'string' ? v.pid.trim() : null,
        variantSku: typeof skuVal === 'string' ? skuVal.trim().slice(0, 120) : null,
        barcode: typeof v.barcode === 'string' ? v.barcode.trim().slice(0, 120) : null,
        variantName: typeof nameVal === 'string' ? nameVal.trim().slice(0, 200) : null,
        variantNameEn: typeof nameEnVal === 'string' ? nameEnVal.trim().slice(0, 200) : null,
        variantImage: img,
        variantKey: key,
        options,
        variantWeight: Number.isFinite(Number(v.variantWeight ?? v.weight))
            ? Number(v.variantWeight ?? v.weight)
            : null,
        variantLength: Number.isFinite(Number(v.variantLength ?? v.long ?? v.length))
            ? Number(v.variantLength ?? v.long ?? v.length)
            : null,
        variantWidth: Number.isFinite(Number(v.variantWidth ?? v.width))
            ? Number(v.variantWidth ?? v.width)
            : null,
        variantHeight: Number.isFinite(Number(v.variantHeight ?? v.height))
            ? Number(v.variantHeight ?? v.height)
            : null,
        variantSellPriceUsd: (0, cjCore_1.parseCjPriceToUsd)(sellPriceVal),
        variantSugSellPriceUsd: (0, cjCore_1.parseCjPriceToUsd)(sugPriceVal),
        currency: 'USD',
    };
}
function normalizeProductDetailData(productId, raw) {
    const d = (raw && typeof raw === 'object' ? raw : {});
    const nameEn = String(d.nameen ?? d.productNameEn ?? d.nameEn ?? d.productName ?? d.name ?? '')
        .trim()
        .slice(0, 240);
    const rawImages = (0, cjCore_1.parseCjImageList)(d.imgSet ?? d.productImageSet ?? d.bigimg ?? d.bigImage ?? d.productImage);
    const mainImgCandidate = d.bigimg ?? d.bigImage ?? d.productImage;
    const mainImage = typeof mainImgCandidate === 'string' && /^https?:\/\//i.test(mainImgCandidate.trim())
        ? mainImgCandidate.trim()
        : rawImages[0] ?? '';
    const imageGallery = Array.from(new Set([mainImage, ...rawImages].filter(Boolean))).slice(0, 12);
    const rawVariants = Array.isArray(d.stanProducts)
        ? d.stanProducts
        : Array.isArray(d.variants)
            ? d.variants
            : [];
    const variants = rawVariants
        .map(normalizeVariantRow)
        .filter((v) => v !== null);
    const sellPriceUsd = (0, cjCore_1.parseCjPriceToUsd)(d.sellprice ?? d.sellPrice);
    const rawSku = d.productSku ?? d.sku;
    const productSku = typeof rawSku === 'string' && rawSku.trim() ? rawSku.trim() : null;
    const cjCategoryId = typeof d.categoryId === 'string' && d.categoryId.trim() ? d.categoryId.trim() : null;
    return {
        productId: String(d.pid ?? d.id ?? productId).trim() || productId,
        productName: typeof (d.productName ?? d.name) === 'string'
            ? String(d.productName ?? d.name).trim().slice(0, 240)
            : null,
        productNameEn: nameEn || 'Untitled CJ Product',
        productSku,
        description: typeof d.description === 'string' ? d.description.slice(0, 10000) : null,
        mainImage,
        imageGallery,
        categoryId: cjCategoryId,
        categoryName: typeof d.categoryName === 'string' ? d.categoryName.trim().slice(0, 200) : null,
        productWeight: Number.isFinite(Number(d.productWeight ?? d.weight))
            ? Number(d.productWeight ?? d.weight)
            : null,
        productUnit: typeof d.productUnit === 'string' ? d.productUnit.trim().slice(0, 40) : null,
        sellPriceUsd,
        currency: 'USD',
        variants,
        availableSizes: [],
        availableColors: [],
        sourceEndpoint: cjCore_1.CJ_ENDPOINTS.productDetailQuery,
        skartImportDraft: {
            supplierId: 'cjdropshipping',
            cjProductId: productId,
            cjProductSku: productSku,
            originalPriceUsd: sellPriceUsd,
            originalCurrency: 'USD',
            sourceImageUrls: imageGallery,
            cjCategoryId,
            mappedSkartCategoryId: null,
            sellingPricePreserved: true,
            variants: variants.map((v) => ({
                cjVariantId: String(v.vid ?? ''),
                cjVariantSku: v.variantSku ?? null,
                originalPriceUsd: v.variantSellPriceUsd ?? null,
                originalCurrency: 'USD',
                sourceImageUrl: String(v.variantImage ?? ''),
            })),
        },
    };
}
function summarizeCategoryCounts(cats) {
    return {
        level1: cats.filter((c) => c.level === 1).length,
        level2: cats.filter((c) => c.level === 2).length,
        level3: cats.filter((c) => c.level === 3).length,
    };
}
function normalizeInventoryRows(queryType, queryValue, rawData, lowStockThreshold) {
    const arr = Array.isArray(rawData)
        ? rawData
        : rawData && typeof rawData === 'object'
            ? Array.isArray(rawData.inventories)
                ? rawData.inventories
                : [rawData]
            : [];
    let totalCj = 0;
    let totalFactory = 0;
    let totalAll = 0;
    const warehouses = [];
    for (const item of arr) {
        if (!item || typeof item !== 'object')
            continue;
        const r = item;
        const verified = Math.max(0, Math.floor(Number(r.storageNum ?? r.cjInventory ?? r.verifiedStock ?? 0) || 0));
        const factory = Math.max(0, Math.floor(Number(r.factoryInventory ?? r.factoryStock ?? 0) || 0));
        const total = Math.max(0, Math.floor(Number(r.totalInventoryNum ?? r.totalInventory ?? verified + factory) || 0));
        totalCj += verified;
        totalFactory += factory;
        totalAll += total;
        warehouses.push({
            warehouseId: String(r.areaId ?? r.warehouseId ?? r.countryCode ?? 'unknown'),
            warehouseName: String(r.areaEn ?? r.warehouseName ?? r.countryCode ?? 'Warehouse'),
            countryCode: String(r.countryCode ?? 'UNKNOWN').toUpperCase(),
            verifiedStock: verified,
            factoryStock: factory,
            totalStock: total,
            verifiedWarehouseStatus: verified > 0 ? 'verified' : 'unknown',
        });
    }
    const availabilityStatus = warehouses.length === 0
        ? 'UNKNOWN'
        : totalAll <= 0
            ? 'OUT_OF_STOCK'
            : totalAll <= lowStockThreshold
                ? 'LOW_STOCK'
                : 'IN_STOCK';
    return {
        queryType,
        queryValue,
        availabilityStatus,
        lowStockThreshold,
        totals: {
            verifiedStock: totalCj,
            factoryStock: totalFactory,
            totalStock: totalAll,
        },
        warehouses,
        sourceEndpoint: queryType === 'pid'
            ? cjCore_1.CJ_ENDPOINTS.inventoryByPid
            : queryType === 'vid'
                ? cjCore_1.CJ_ENDPOINTS.stockByVid
                : cjCore_1.CJ_ENDPOINTS.stockBySku,
    };
}
// =====================================================================
// 1. STATUS & AUTHENTICATION
// =====================================================================
exports.cjGetStatusAdmin = (0, https_1.onCall)(CALLABLE_BASE_OPTS, async (request) => {
    await assertAdmin(request, false);
    const metaSnap = await (0, firebaseAdmin_1.getAdminDb)().doc('supplierSyncMeta/cjdropshipping').get();
    const meta = metaSnap.exists ? metaSnap.data() : null;
    const raw = String(meta?.connectionStatus ?? 'not_configured');
    const status = raw === 'connected'
        ? 'Connected'
        : raw === 'auth_failed'
            ? 'Authentication Failed'
            : 'Not Configured';
    const lastChecked = meta?.lastAuthCheckAt;
    const checkedAtIso = typeof lastChecked?.toDate === 'function' ? lastChecked.toDate().toISOString() : '';
    const tokenExpiresAtIso = typeof meta?.tokenExpiresAtIso === 'string' ? meta.tokenExpiresAtIso : '';
    const lastError = typeof meta?.lastError === 'string' ? meta.lastError : '';
    const diagnostics = buildCloudDiagnostics({
        status,
        hasCjApiKey: status === 'Connected' || (status !== 'Not Configured' && lastError !== 'NOT_CONFIGURED'),
        checkedAtIso,
        tokenExpiresAtIso,
        reason: lastError && lastError !== 'NOT_CONFIGURED' ? lastError : undefined,
    });
    return {
        ...diagnostics,
        ...(status === 'Not Configured' ? { errorCode: 'NOT_CONFIGURED' } : {}),
        message: diagnostics.reason,
    };
});
exports.cjTestAuthAdmin = (0, https_1.onCall)(CJ_SECRET_CALLABLE_OPTS, async (request) => {
    await assertAdmin(request);
    const checkedAtIso = new Date().toISOString();
    if (!hasCjApiKey()) {
        await logCjApi({
            operation: 'testConnection',
            status: 'blocked',
            errorCode: 'NOT_CONFIGURED',
            message: 'CJ_API_KEY is not configured in Firebase Secret Manager.',
        });
        await updateCjMeta({
            connectionStatus: 'not_configured',
            lastAuthCheckAt: firestore_1.FieldValue.serverTimestamp(),
            lastError: 'NOT_CONFIGURED',
        });
        const diagnostics = buildCloudDiagnostics({
            status: 'Not Configured',
            hasCjApiKey: false,
            checkedAtIso,
            reason: 'Configuration Missing: CJ_API_KEY is not configured in Firebase Secret Manager.',
        });
        return {
            ...diagnostics,
            errorCode: 'NOT_CONFIGURED',
            message: diagnostics.reason,
        };
    }
    try {
        const token = await getValidAccessToken(false);
        const message = token.authSource === 'cached'
            ? 'Connected using valid cached server token.'
            : 'Connected via official CJdropshipping API V2.0.';
        await logCjApi({
            operation: 'testConnection',
            status: 'ok',
            errorCode: '',
            message: `CJ API V2.0 connection verified (${token.authSource} token).`,
        });
        await updateCjMeta({
            connectionStatus: 'connected',
            lastAuthCheckAt: firestore_1.FieldValue.serverTimestamp(),
            tokenExpiresAtIso: token.expiryDate,
            lastError: '',
        });
        const diagnostics = buildCloudDiagnostics({
            status: 'Connected',
            hasCjApiKey: true,
            checkedAtIso,
            tokenExpiresAtIso: token.expiryDate,
            reason: message,
        });
        return {
            ...diagnostics,
            message,
        };
    }
    catch (err) {
        const msg = (0, cjCore_1.redactCjSecrets)(err instanceof Error ? err.message : 'CJ authentication failed.');
        await logCjApi({
            operation: 'testConnection',
            status: 'error',
            errorCode: 'AUTH_FAILED',
            message: msg,
        });
        await updateCjMeta({
            connectionStatus: 'auth_failed',
            lastAuthCheckAt: firestore_1.FieldValue.serverTimestamp(),
            lastError: 'Authentication Failed',
        });
        const diagnostics = buildCloudDiagnostics({
            status: 'Authentication Failed',
            hasCjApiKey: true,
            checkedAtIso,
            reason: msg,
        });
        return {
            ...diagnostics,
            message: msg,
        };
    }
});
exports.cjRunDiscoveryDiagnosticAdmin = (0, https_1.onCall)(CJ_SECRET_CALLABLE_OPTS, async (request) => {
    await assertAdmin(request);
    const data = (request.data ?? {});
    const rawLimit = Math.floor(Number(data.limit));
    const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(5, rawLimit) : 5;
    const keyWord = typeof data.keyWord === 'string' ? data.keyWord.trim().slice(0, 100) : '';
    const testedAtIso = new Date().toISOString();
    if (!hasCjApiKey()) {
        const diagnostics = buildCloudDiagnostics({
            status: 'Not Configured',
            hasCjApiKey: false,
            checkedAtIso: testedAtIso,
        });
        return {
            ok: false,
            tested: false,
            readOnly: true,
            importedCount: 0,
            publishedCount: 0,
            limit,
            testedAtIso,
            sourceEndpoint: cjCore_1.CJ_ENDPOINTS.listProductsV2,
            errorCode: 'NOT_CONFIGURED',
            reason: diagnostics.reason,
            diagnostics,
            products: [],
        };
    }
    if (!isLiveProductApisFeatureEnabled()) {
        const diagnostics = buildCloudDiagnostics({
            status: 'Connected',
            hasCjApiKey: true,
            checkedAtIso: testedAtIso,
        });
        return {
            ok: false,
            tested: false,
            readOnly: true,
            importedCount: 0,
            publishedCount: 0,
            limit,
            testedAtIso,
            sourceEndpoint: cjCore_1.CJ_ENDPOINTS.listProductsV2,
            errorCode: 'LIVE_APIS_DISABLED',
            reason: diagnostics.reason,
            diagnostics,
            products: [],
        };
    }
    try {
        const token = await getValidAccessToken(false);
        const qs = new URLSearchParams({ page: '1', size: String(limit) });
        if (keyWord)
            qs.set('keyWord', keyWord);
        const env = await cjFetch({
            path: `/product/listV2?${qs.toString()}`,
            method: 'GET',
            accessToken: token.accessToken,
            operation: 'diagnosticDiscovery',
        });
        const d = env.data ?? {};
        const rawList = Array.isArray(d.content)
            ? d.content.flatMap((c) => c && typeof c === 'object' && Array.isArray(c.productList)
                ? c.productList
                : [])
            : Array.isArray(d.list)
                ? d.list
                : Array.isArray(d.productList)
                    ? d.productList
                    : [];
        const products = rawList
            .slice(0, limit)
            .map((item) => {
            if (!item || typeof item !== 'object')
                return null;
            const r = item;
            const id = String(r.id ?? r.pid ?? '').trim();
            if (!id)
                return null;
            const img = String(r.bigImage ?? r.productImage ?? '').trim();
            const cat = [r.oneCategoryName, r.twoCategoryName, r.threeCategoryName]
                .filter((x) => typeof x === 'string' && x.trim())
                .join(' > ');
            return {
                id,
                nameEn: String(r.nameEn ?? r.productNameEn ?? 'Untitled CJ Product').trim().slice(0, 240),
                sku: String(r.sku ?? '').trim().slice(0, 120),
                sellPrice: r.sellPrice != null ? String(r.sellPrice).slice(0, 60) : null,
                currency: typeof r.currency === 'string' ? r.currency : 'USD',
                categoryName: cat || 'Uncategorized',
                bigImage: /^https?:\/\//i.test(img) ? img : '',
                warehouseInventoryNum: Number.isFinite(Number(r.warehouseInventoryNum))
                    ? Number(r.warehouseInventoryNum)
                    : null,
            };
        })
            .filter((p) => p !== null);
        await updateCjMeta({
            connectionStatus: 'connected',
            lastAuthCheckAt: firestore_1.FieldValue.serverTimestamp(),
            tokenExpiresAtIso: token.expiryDate,
            lastError: '',
        });
        const diagnostics = buildCloudDiagnostics({
            status: 'Connected',
            hasCjApiKey: true,
            checkedAtIso: testedAtIso,
            tokenExpiresAtIso: token.expiryDate,
        });
        return {
            ok: true,
            tested: true,
            readOnly: true,
            importedCount: 0,
            publishedCount: 0,
            limit,
            testedAtIso,
            sourceEndpoint: cjCore_1.CJ_ENDPOINTS.listProductsV2,
            totalAvailableRecords: Number.isFinite(Number(d.totalRecords ?? d.total))
                ? Number(d.totalRecords ?? d.total)
                : products.length,
            apiPointsUsedThisRequest: 50,
            reason: `Authentication Connected & Live Product APIs Ready: fetched ${products.length} real CJ product(s) without importing or publishing.`,
            diagnostics,
            products,
        };
    }
    catch (err) {
        const safeMsg = (0, cjCore_1.redactCjSecrets)(err instanceof Error ? err.message : 'CJ live discovery failed.');
        const diagnostics = buildCloudDiagnostics({
            status: 'Connected',
            hasCjApiKey: true,
            checkedAtIso: testedAtIso,
            productApiError: safeMsg,
        });
        return {
            ok: false,
            tested: true,
            readOnly: true,
            importedCount: 0,
            publishedCount: 0,
            limit,
            testedAtIso,
            sourceEndpoint: cjCore_1.CJ_ENDPOINTS.listProductsV2,
            errorCode: 'API_REQUEST_FAILED',
            reason: safeMsg,
            diagnostics,
            products: [],
        };
    }
});
// =====================================================================
// 2. PHASE 5A — CATEGORIES
// =====================================================================
exports.cjGetCategoriesAdmin = (0, https_1.onCall)(CJ_SECRET_CALLABLE_OPTS, async (request) => {
    await assertAdmin(request);
    const { accessToken } = await getValidAccessToken(false);
    const env = await cjFetch({
        path: '/product/getCategory',
        method: 'GET',
        accessToken,
        operation: 'getCategory',
    });
    const categories = (0, cjCore_1.flattenCjCategories)(env.data);
    return {
        sourceEndpoint: cjCore_1.CJ_ENDPOINTS.getCategory,
        fetchedAtIso: new Date().toISOString(),
        totalCount: categories.length,
        levelCounts: summarizeCategoryCounts(categories),
        categories,
        cached: false,
    };
});
exports.cjSyncCategoriesAdmin = (0, https_1.onCall)(CJ_SECRET_CALLABLE_OPTS, async (request) => {
    await assertAdmin(request);
    const { accessToken } = await getValidAccessToken(false);
    const env = await cjFetch({
        path: '/product/getCategory',
        method: 'GET',
        accessToken,
        operation: 'getCategory',
    });
    const categories = (0, cjCore_1.flattenCjCategories)(env.data).filter((c) => c.level === 1).slice(0, 120);
    const db = (0, firebaseAdmin_1.getAdminDb)();
    const batch = db.batch();
    let imported = 0;
    for (const c of categories) {
        const safeId = `cj_${c.categoryId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80)}`;
        batch.set(db.doc(`supplierCategories/${safeId}`), {
            supplierId: 'cjdropshipping',
            externalCategoryId: c.categoryId,
            name: c.name.slice(0, 120),
            mappedSkartCategoryId: suggestSkartCat(c.name),
            level: 1,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        }, { merge: true });
        imported += 1;
    }
    await batch.commit();
    await updateCjMeta({
        lastCategorySyncAt: firestore_1.FieldValue.serverTimestamp(),
        categoryCount: imported,
    });
    await logCjApi({
        operation: 'syncCategories',
        status: 'ok',
        errorCode: '',
        message: `Synchronized ${imported} unique CJ top-level categories.`,
    });
    return { syncedCount: imported, duplicatesPrevented: true };
});
// =====================================================================
// 3. PHASE 5B — PRODUCT LISTING (listV2)
// =====================================================================
exports.cjListProductsAdmin = (0, https_1.onCall)(CJ_SECRET_CALLABLE_OPTS, async (request) => {
    await assertAdmin(request);
    const raw = (request.data ?? {});
    const validation = (0, cjCore_1.validateCjProductListQuery)(raw);
    if (!validation.ok) {
        throw new https_1.HttpsError('invalid-argument', validation.error);
    }
    const q = validation.query;
    const { accessToken } = await getValidAccessToken(false);
    const qs = new URLSearchParams({
        page: String(q.page),
        size: String(q.size),
    });
    if (q.keyWord)
        qs.set('keyWord', q.keyWord);
    if (q.categoryId)
        qs.set('categoryId', q.categoryId);
    if (q.countryCode)
        qs.set('countryCode', q.countryCode);
    if (q.startSellPrice !== undefined)
        qs.set('startSellPrice', String(q.startSellPrice));
    if (q.endSellPrice !== undefined)
        qs.set('endSellPrice', String(q.endSellPrice));
    const env = await cjFetch({
        path: `/product/listV2?${qs.toString()}`,
        method: 'GET',
        accessToken,
        operation: 'listV2',
    });
    const d = env.data ?? {};
    const rawList = Array.isArray(d.content)
        ? d.content.flatMap((c) => c && typeof c === 'object' && Array.isArray(c.productList)
            ? c.productList
            : [])
        : Array.isArray(d.list)
            ? d.list
            : Array.isArray(d.productList)
                ? d.productList
                : [];
    const seenIds = new Set();
    const products = rawList
        .map((item) => {
        if (!item || typeof item !== 'object')
            return null;
        const r = item;
        const id = String(r.id ?? r.pid ?? '').trim();
        if (!id || seenIds.has(id))
            return null;
        seenIds.add(id);
        const img = String(r.bigImage ?? r.productImage ?? '').trim();
        return {
            id,
            nameEn: String(r.nameEn ?? r.productNameEn ?? 'Untitled CJ Product').trim().slice(0, 240),
            sku: String(r.sku ?? '').trim().slice(0, 120),
            spu: typeof r.spu === 'string' ? r.spu.trim() : null,
            bigImage: /^https?:\/\//i.test(img) ? img : '',
            sellPrice: r.sellPrice != null ? String(r.sellPrice).slice(0, 60) : null,
            nowPrice: r.nowPrice != null ? String(r.nowPrice).slice(0, 60) : null,
            currency: typeof r.currency === 'string' ? r.currency : 'USD',
            categoryId: typeof r.categoryId === 'string' ? r.categoryId : null,
            oneCategoryName: typeof r.oneCategoryName === 'string' ? r.oneCategoryName : null,
            twoCategoryName: typeof r.twoCategoryName === 'string' ? r.twoCategoryName : null,
            threeCategoryName: typeof r.threeCategoryName === 'string' ? r.threeCategoryName : null,
            warehouseInventoryNum: Number.isFinite(Number(r.warehouseInventoryNum)) ? Number(r.warehouseInventoryNum) : null,
            totalVerifiedInventory: Number.isFinite(Number(r.totalVerifiedInventory)) ? Number(r.totalVerifiedInventory) : null,
            verifiedWarehouse: Number.isFinite(Number(r.verifiedWarehouse)) ? Number(r.verifiedWarehouse) : null,
            saleStatus: r.saleStatus != null ? String(r.saleStatus) : null,
        };
    })
        .filter((p) => p !== null);
    const totalRecords = Number.isFinite(Number(d.totalRecords ?? d.total))
        ? Number(d.totalRecords ?? d.total)
        : products.length;
    const pageSize = Number.isFinite(Number(d.pageSize)) ? Number(d.pageSize) : q.size;
    return {
        sourceEndpoint: cjCore_1.CJ_ENDPOINTS.listProductsV2,
        fetchedAtIso: new Date().toISOString(),
        cached: false,
        deduplicated: false,
        apiPointsUsedThisRequest: 50,
        sessionApiPointsConsumed: 50,
        pageNumber: Number.isFinite(Number(d.pageNumber ?? d.pageNum)) ? Number(d.pageNumber ?? d.pageNum) : q.page,
        pageSize,
        totalRecords,
        totalPages: Math.max(1, Math.ceil(totalRecords / Math.max(1, pageSize))),
        items: products,
        products,
    };
});
exports.cjSyncProductsAdmin = (0, https_1.onCall)(CJ_SECRET_CALLABLE_OPTS, async (request) => {
    await assertAdmin(request);
    const validation = (0, cjCore_1.validateCjProductListQuery)((request.data ?? {}));
    if (!validation.ok)
        throw new https_1.HttpsError('invalid-argument', validation.error);
    const q = validation.query;
    const { accessToken } = await getValidAccessToken(false);
    const qs = new URLSearchParams({ page: String(q.page), size: String(Math.min(q.size, 25)) });
    if (q.keyWord)
        qs.set('keyWord', q.keyWord);
    if (q.categoryId)
        qs.set('categoryId', q.categoryId);
    const env = await cjFetch({
        path: `/product/listV2?${qs.toString()}`,
        method: 'GET',
        accessToken,
        operation: 'listV2',
    });
    const rows = Array.isArray(env.data?.content)
        ? env.data.content.flatMap((c) => (Array.isArray(c.productList) ? c.productList : []))
        : Array.isArray(env.data?.list)
            ? env.data.list
            : [];
    const db = (0, firebaseAdmin_1.getAdminDb)();
    let synced = 0;
    for (const row of rows.slice(0, 25)) {
        const pid = String(row.id ?? row.pid ?? '').trim();
        const sku = String(row.sku ?? row.productSku ?? pid).trim();
        const cost = Math.max(0, Number(row.sellPrice ?? row.nowPrice ?? 0) || 0);
        if (!pid)
            continue;
        const safeSpId = `sp_cjdropshipping_${pid.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase().slice(0, 80)}`;
        const safePrdId = `prod_cjdropshipping_${pid.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase().slice(0, 80)}`;
        // Cost-only update; NEVER overwrites public SKART sellingPrice.
        await db.doc(`supplierProducts/${safeSpId}`).set({
            supplierProductId: safeSpId,
            productId: safePrdId,
            skartProductId: safePrdId,
            supplierId: 'cjdropshipping',
            externalProductId: pid,
            externalSKU: sku.slice(0, 120),
            supplierSKU: sku.slice(0, 120),
            supplierCost: cost,
            purchaseCost: cost,
            currency: 'USD',
            wholesaleCurrency: 'USD',
            codSupportedBySupplierSku: false,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        }, { merge: true });
        synced += 1;
    }
    await updateCjMeta({
        lastProductSyncAt: firestore_1.FieldValue.serverTimestamp(),
        lastProductSyncCount: synced,
    });
    await logCjApi({
        operation: 'syncProducts',
        status: 'ok',
        errorCode: '',
        message: `Synced ${synced} CJ supplier cost records (SKART selling prices preserved).`,
    });
    return { syncedCount: synced, sellingPricesPreserved: true };
});
// =====================================================================
// 4. PHASE 5C — PRODUCT DETAILS & VARIANTS
// =====================================================================
exports.cjGetProductDetailsAdmin = (0, https_1.onCall)(CJ_SECRET_CALLABLE_OPTS, async (request) => {
    await assertAdmin(request);
    const idCheck = (0, cjCore_1.validateCjProductId)(request.data?.productId);
    if (!idCheck.ok)
        throw new https_1.HttpsError('invalid-argument', idCheck.error);
    const { accessToken } = await getValidAccessToken(false);
    const env = await cjFetch({
        path: '/product/productDetail/query',
        method: 'POST',
        accessToken,
        operation: 'productDetailQuery',
        body: { id: idCheck.productId },
    });
    return {
        sourceEndpoint: cjCore_1.CJ_ENDPOINTS.productDetailQuery,
        fetchedAtIso: new Date().toISOString(),
        cached: false,
        product: normalizeProductDetailData(idCheck.productId, env.data),
    };
});
exports.cjGetProductVariantsAdmin = (0, https_1.onCall)(CJ_SECRET_CALLABLE_OPTS, async (request) => {
    await assertAdmin(request);
    const data = (request.data ?? {});
    const idCheck = (0, cjCore_1.validateCjProductId)(data.productId);
    if (!idCheck.ok)
        throw new https_1.HttpsError('invalid-argument', idCheck.error);
    const qs = new URLSearchParams({ pid: idCheck.productId });
    if (typeof data.productSku === 'string' && data.productSku.trim()) {
        const skuCheck = (0, cjCore_1.validateCjSku)(data.productSku);
        if (!skuCheck.ok)
            throw new https_1.HttpsError('invalid-argument', skuCheck.error);
        qs.set('productSku', skuCheck.sku);
    }
    if (typeof data.countryCode === 'string' && data.countryCode.trim()) {
        const cc = (0, cjCore_1.validateCountryIso2)(data.countryCode);
        if (!cc.ok)
            throw new https_1.HttpsError('invalid-argument', cc.error);
        qs.set('countryCode', cc.code);
    }
    const { accessToken } = await getValidAccessToken(false);
    const env = await cjFetch({
        path: `/product/variant/query?${qs.toString()}`,
        method: 'GET',
        accessToken,
        operation: 'productVariantQuery',
    });
    const list = Array.isArray(env.data) ? env.data : [];
    const variants = list
        .map(normalizeVariantRow)
        .filter((v) => v !== null);
    return {
        sourceEndpoint: cjCore_1.CJ_ENDPOINTS.productVariantQuery,
        fetchedAtIso: new Date().toISOString(),
        cached: false,
        productId: idCheck.productId,
        count: variants.length,
        variants,
    };
});
// =====================================================================
// 5. PHASE 5D — INVENTORY
// =====================================================================
exports.cjGetInventoryAdmin = (0, https_1.onCall)(CJ_SECRET_CALLABLE_OPTS, async (request) => {
    await assertAdmin(request);
    const data = (request.data ?? {});
    const mode = data.mode === 'vid' || data.mode === 'sku' ? data.mode : 'pid';
    const rawVal = typeof data.value === 'string' ? data.value.trim() : '';
    const threshold = Math.max(1, Math.min(500, Math.floor(Number(data.lowStockThreshold) || 10)));
    let path = '';
    if (mode === 'sku') {
        const c = (0, cjCore_1.validateCjSku)(rawVal);
        if (!c.ok)
            throw new https_1.HttpsError('invalid-argument', c.error);
        path = `/product/stock/queryBySku?${new URLSearchParams({ sku: c.sku }).toString()}`;
    }
    else {
        const c = (0, cjCore_1.validateCjProductId)(rawVal);
        if (!c.ok)
            throw new https_1.HttpsError('invalid-argument', c.error);
        path =
            mode === 'pid'
                ? `/product/stock/getInventoryByPid?${new URLSearchParams({ pid: c.productId }).toString()}`
                : `/product/stock/queryByVid?${new URLSearchParams({ vid: c.productId }).toString()}`;
    }
    const { accessToken } = await getValidAccessToken(false);
    const env = await cjFetch({
        path,
        method: 'GET',
        accessToken,
        operation: mode === 'pid' ? 'getInventoryByPid' : mode === 'vid' ? 'queryByVid' : 'queryBySku',
    });
    const normalized = normalizeInventoryRows(mode, rawVal, env.data, threshold);
    return {
        sourceEndpoint: normalized.sourceEndpoint,
        inventory: {
            ...normalized,
            inventoryStatus: normalized.availabilityStatus,
            totalVerifiedStock: normalized.totals.verifiedStock,
            totalFactoryStock: normalized.totals.factoryStock,
            totalStock: normalized.totals.totalStock,
            lowStockThreshold: normalized.lowStockThreshold,
            lastSyncedAtIso: new Date().toISOString(),
        },
        fetchedAtIso: new Date().toISOString(),
        cached: false,
        deduplicated: false,
        apiPointsUsedThisRequest: 10,
        sessionApiPointsConsumed: 10,
    };
});
exports.cjSyncInventoryAdmin = (0, https_1.onCall)(CJ_SECRET_CALLABLE_OPTS, async (request) => {
    await assertAdmin(request);
    const input = (request.data ?? {});
    const vids = Array.isArray(input.vids)
        ? input.vids.map((v) => String(v).trim()).filter(Boolean).slice(0, 20)
        : [];
    if (vids.length === 0) {
        throw new https_1.HttpsError('invalid-argument', 'Provide at least one CJ variant ID (vid).');
    }
    const { accessToken } = await getValidAccessToken(false);
    const db = (0, firebaseAdmin_1.getAdminDb)();
    let updated = 0;
    for (const vid of vids) {
        const check = (0, cjCore_1.validateCjProductId)(vid);
        if (!check.ok)
            continue;
        const env = await cjFetch({
            path: `/product/stock/queryByVid?${new URLSearchParams({ vid: check.productId }).toString()}`,
            method: 'GET',
            accessToken,
            operation: 'queryStockByVid',
        });
        const d = env.data ?? {};
        const qty = Math.max(0, Math.floor(Number(d.totalInventory ?? (Number(d.cjInventory ?? 0) + Number(d.factoryInventory ?? 0))) || 0));
        const invId = `inv_cj_${check.productId.slice(0, 80)}`;
        await db.doc(`inventory/${invId}`).set({
            skartProductId: invId,
            supplierId: 'cjdropshipping',
            supplierSKU: check.productId,
            availableQuantity: qty,
            lastUpdatedAt: firestore_1.FieldValue.serverTimestamp(),
        }, { merge: true });
        updated += 1;
    }
    await updateCjMeta({
        lastInventorySyncAt: firestore_1.FieldValue.serverTimestamp(),
        lastInventorySyncCount: updated,
    });
    await logCjApi({
        operation: 'syncInventory',
        status: 'ok',
        errorCode: '',
        message: `Synced CJ stock levels for ${updated} variant(s).`,
    });
    return { updatedCount: updated };
});
// =====================================================================
// 6. PHASE 5E — INDIA SHIPPING & FREIGHT
// =====================================================================
exports.cjGetAvailableLogisticsAdmin = (0, https_1.onCall)(CJ_SECRET_CALLABLE_OPTS, async (request) => {
    await assertAdmin(request);
    const b = (request.data ?? {});
    const skuCheck = (0, cjCore_1.validateCjSku)(b.sku);
    if (!skuCheck.ok)
        throw new https_1.HttpsError('invalid-argument', skuCheck.error);
    const startCheck = (0, cjCore_1.validateCountryIso2)(b.startCountryCode, 'CN');
    if (!startCheck.ok)
        throw new https_1.HttpsError('invalid-argument', startCheck.error);
    const { accessToken } = await getValidAccessToken(false);
    const env = await cjFetch({
        path: '/logistic/getAvailableLogistics',
        method: 'POST',
        accessToken,
        operation: 'getAvailableLogistics',
        body: {
            sku: skuCheck.sku,
            startCountryCode: startCheck.code,
            destCountryCode: cjCore_1.CJ_INDIA_COUNTRY_CODE,
        },
    });
    return {
        sourceEndpoint: cjCore_1.CJ_ENDPOINTS.availableLogistics,
        fetchedAtIso: new Date().toISOString(),
        cached: false,
        apiPointsUsedThisRequest: 10,
        data: env.data,
    };
});
exports.cjGetReachableCountriesAdmin = (0, https_1.onCall)(CJ_SECRET_CALLABLE_OPTS, async (request) => {
    await assertAdmin(request);
    const b = (request.data ?? {});
    const skuCheck = (0, cjCore_1.validateCjSku)(b.sku);
    if (!skuCheck.ok)
        throw new https_1.HttpsError('invalid-argument', skuCheck.error);
    const logCheck = (0, cjCore_1.validateLogisticsName)(b.logisticsName);
    if (!logCheck.ok)
        throw new https_1.HttpsError('invalid-argument', logCheck.error);
    const startCheck = (0, cjCore_1.validateCountryIso2)(b.startCountryCode, 'CN');
    if (!startCheck.ok)
        throw new https_1.HttpsError('invalid-argument', startCheck.error);
    const { accessToken } = await getValidAccessToken(false);
    const env = await cjFetch({
        path: '/logistic/getReachableCountry',
        method: 'POST',
        accessToken,
        operation: 'getReachableCountry',
        body: {
            sku: skuCheck.sku,
            logisticsName: logCheck.logisticsName,
            startCountryCode: startCheck.code,
        },
    });
    return {
        sourceEndpoint: cjCore_1.CJ_ENDPOINTS.reachableCountry,
        fetchedAtIso: new Date().toISOString(),
        cached: false,
        apiPointsUsedThisRequest: 10,
        data: env.data,
    };
});
exports.cjCalculateFreightAdmin = (0, https_1.onCall)(CJ_SECRET_CALLABLE_OPTS, async (request) => {
    await assertAdmin(request);
    const b = (request.data ?? {});
    const vidCheck = (0, cjCore_1.validateCjProductId)(b.variantId ?? b.vid);
    if (!vidCheck.ok)
        throw new https_1.HttpsError('invalid-argument', vidCheck.error);
    const startCheck = (0, cjCore_1.validateCountryIso2)(b.startCountryCode, 'CN');
    if (!startCheck.ok)
        throw new https_1.HttpsError('invalid-argument', startCheck.error);
    const qtyCheck = (0, cjCore_1.validatePositiveQuantity)(b.quantity);
    if (!qtyCheck.ok)
        throw new https_1.HttpsError('invalid-argument', qtyCheck.error);
    const pinCheck = (0, cjCore_1.validateOptionalIndianPincode)(b.pincode ?? b.zip);
    if (!pinCheck.ok)
        throw new https_1.HttpsError('invalid-argument', pinCheck.error);
    const { accessToken } = await getValidAccessToken(false);
    const env = await cjFetch({
        path: '/logistic/freightCalculate',
        method: 'POST',
        accessToken,
        operation: 'freightCalculate',
        body: {
            startCountryCode: startCheck.code,
            endCountryCode: cjCore_1.CJ_INDIA_COUNTRY_CODE,
            products: [{ vid: vidCheck.productId, quantity: qtyCheck.quantity }],
            ...(pinCheck.pincode ? { zip: pinCheck.pincode } : {}),
        },
    });
    const rows = Array.isArray(env.data) ? env.data : [];
    return {
        sourceEndpoint: cjCore_1.CJ_ENDPOINTS.freightCalculate,
        fetchedAtIso: new Date().toISOString(),
        cached: false,
        apiPointsUsedThisRequest: 10,
        destinationCountry: cjCore_1.CJ_INDIA_COUNTRY_CODE,
        pincode: pinCheck.pincode ?? null,
        pincodeVerified: false,
        options: rows.map((r) => {
            const o = (r ?? {});
            return {
                logisticName: String(o.logisticName ?? ''),
                logisticPriceUsd: Number.isFinite(Number(o.logisticPrice)) ? Number(o.logisticPrice) : null,
                logisticAging: String(o.logisticAging ?? ''),
                codSupported: false,
            };
        }),
    };
});
exports.cjCalculateFreightTipAdmin = (0, https_1.onCall)(CJ_SECRET_CALLABLE_OPTS, async (request) => {
    await assertAdmin(request);
    const b = (request.data ?? {});
    const startCheck = (0, cjCore_1.validateCountryIso2)(b.startCountryCode, 'CN');
    if (!startCheck.ok)
        throw new https_1.HttpsError('invalid-argument', startCheck.error);
    const qtyCheck = (0, cjCore_1.validatePositiveQuantity)(b.quantity);
    if (!qtyCheck.ok)
        throw new https_1.HttpsError('invalid-argument', qtyCheck.error);
    const weight = Number(b.weightGrams ?? b.weight ?? 0);
    if (!Number.isFinite(weight) || weight <= 0 || weight > 200_000) {
        throw new https_1.HttpsError('invalid-argument', 'weightGrams must be between 1 and 200000.');
    }
    const { accessToken } = await getValidAccessToken(false);
    const env = await cjFetch({
        path: '/logistic/freightCalculateTip',
        method: 'POST',
        accessToken,
        operation: 'freightCalculateTip',
        body: {
            reqDTOS: [
                {
                    srcAreaCode: startCheck.code,
                    destAreaCode: cjCore_1.CJ_INDIA_COUNTRY_CODE,
                    weight,
                    quantity: qtyCheck.quantity,
                },
            ],
        },
    });
    return {
        sourceEndpoint: cjCore_1.CJ_ENDPOINTS.freightCalculateTip,
        fetchedAtIso: new Date().toISOString(),
        cached: false,
        apiPointsUsedThisRequest: 10,
        data: env.data,
    };
});
exports.cjCheckIndiaShippingAdmin = (0, https_1.onCall)(CJ_SECRET_CALLABLE_OPTS, async (request) => {
    await assertAdmin(request);
    const input = (request.data ?? {});
    const vidCheck = (0, cjCore_1.validateCjProductId)(input.vid);
    if (!vidCheck.ok)
        throw new https_1.HttpsError('invalid-argument', vidCheck.error);
    const startCheck = (0, cjCore_1.validateCountryIso2)(input.startCountryCode, 'CN');
    if (!startCheck.ok)
        throw new https_1.HttpsError('invalid-argument', startCheck.error);
    const qtyCheck = (0, cjCore_1.validatePositiveQuantity)(input.quantity);
    if (!qtyCheck.ok)
        throw new https_1.HttpsError('invalid-argument', qtyCheck.error);
    const { accessToken } = await getValidAccessToken(false);
    const env = await cjFetch({
        path: '/logistic/freightCalculate',
        method: 'POST',
        accessToken,
        operation: 'freightCalculate',
        body: {
            startCountryCode: startCheck.code,
            endCountryCode: cjCore_1.CJ_INDIA_COUNTRY_CODE,
            products: [{ vid: vidCheck.productId, quantity: qtyCheck.quantity }],
        },
    });
    const options = (Array.isArray(env.data) ? env.data : []).map((o) => ({
        logisticName: String(o.logisticName ?? ''),
        shippingCostUsd: Math.max(0, Number(o.logisticPrice) || 0),
        estimatedDeliveryDays: String(o.logisticAging ?? 'Not provided'),
        codSupported: false,
    }));
    await logCjApi({
        operation: 'checkIndiaShipping',
        status: 'ok',
        errorCode: '',
        message: `Checked India shipping for vid ${vidCheck.productId.slice(0, 32)}: ${options.length} route(s).`,
    });
    return {
        destinationCountry: cjCore_1.CJ_INDIA_COUNTRY_CODE,
        shipsToIndia: options.length > 0,
        options,
        codStatus: 'ELIGIBILITY_UNKNOWN',
        defaultPaymentMethod: 'upi',
        codNote: 'CJdropshipping API V2.0 does not confirm automated Cash on Delivery for India. COD stays hidden and UPI/prepaid remains default.',
    };
});
// =====================================================================
// 7. PHASE 5F — ONE-CLICK PRODUCT IMPORT BUNDLE + SSRF-SAFE IMAGE PROXY
// =====================================================================
exports.cjImportProductAdmin = (0, https_1.onCall)(CJ_SECRET_CALLABLE_OPTS, async (request) => {
    await assertAdmin(request);
    const data = (request.data ?? {});
    const idCheck = (0, cjCore_1.validateCjProductId)(data.productId);
    if (!idCheck.ok)
        throw new https_1.HttpsError('invalid-argument', idCheck.error);
    const productId = idCheck.productId;
    const warnings = [];
    const { accessToken } = await getValidAccessToken(false);
    const detailEnv = await cjFetch({
        path: '/product/productDetail/query',
        method: 'POST',
        accessToken,
        operation: 'importProductDetail',
        body: { id: productId },
    });
    const detail = normalizeProductDetailData(productId, detailEnv.data);
    let rawVariants = Array.isArray(detail.variants) ? detail.variants : [];
    let variantsSource = rawVariants.length > 0 ? 'embedded_detail' : 'none';
    if (rawVariants.length === 0) {
        try {
            const qs = new URLSearchParams({ pid: productId });
            const skuHint = typeof data.productSku === 'string' && (0, cjCore_1.validateCjSku)(data.productSku).ok
                ? data.productSku.trim()
                : typeof detail.productSku === 'string'
                    ? detail.productSku
                    : '';
            if (skuHint)
                qs.set('productSku', skuHint);
            const varEnv = await cjFetch({
                path: `/product/variant/query?${qs.toString()}`,
                method: 'GET',
                accessToken,
                operation: 'importVariantQuery',
            });
            rawVariants = (Array.isArray(varEnv.data) ? varEnv.data : [])
                .map(normalizeVariantRow)
                .filter((v) => v !== null);
            variantsSource = rawVariants.length > 0 ? 'variant_query' : 'none';
        }
        catch (varErr) {
            warnings.push(`Variant query failed (${(0, cjCore_1.redactCjSecrets)(varErr instanceof Error ? varErr.message : 'unknown error')}). Product prepared for admin review.`);
        }
    }
    // Deduplicate variants strictly by CJ vid
    const seenVids = new Set();
    const variants = rawVariants.filter((v) => {
        const vid = String(v.vid ?? '').trim();
        if (!vid || seenVids.has(vid))
            return false;
        seenVids.add(vid);
        return true;
    });
    const gallery = Array.isArray(detail.imageGallery) ? detail.imageGallery : [];
    const sourceImageUrls = Array.from(new Set([String(detail.mainImage ?? ''), ...gallery, ...variants.map((v) => String(v.variantImage ?? ''))]
        .map((u) => u.trim())
        .filter((u) => (0, cjCore_1.isAllowedCjImageUrl)(u)))).slice(0, 20);
    await logCjApi({
        operation: 'importProductBundle',
        status: 'ok',
        errorCode: '',
        message: `Fetched CJ product bundle ${productId} (${variants.length} unique variant(s)). Never auto-published.`,
    });
    return {
        sourceEndpoint: cjCore_1.CJ_ENDPOINTS.productDetailQuery,
        fetchedAtIso: new Date().toISOString(),
        cached: false,
        variantsSource,
        product: detail,
        variants,
        sourceImageUrls,
        warnings,
    };
});
/**
 * SSRF-safe admin-only image fetcher (no CJ_API_KEY secret bound).
 * Returns base64 + validated contentType strictly for HTTPS allowlisted CJ/Aliyun CDN images ≤ 5 MB.
 */
exports.cjImageProxyAdmin = (0, https_1.onCall)(CALLABLE_BASE_OPTS, async (request) => {
    await assertAdmin(request);
    const rawUrl = typeof request.data?.url === 'string'
        ? request.data.url.trim()
        : '';
    if (!(0, cjCore_1.isAllowedCjImageUrl)(rawUrl)) {
        throw new https_1.HttpsError('invalid-argument', 'Only HTTPS images from allowlisted CJdropshipping CDN hosts are permitted.');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
        const upstream = await fetch(rawUrl, {
            method: 'GET',
            redirect: 'manual',
            signal: controller.signal,
        });
        if (upstream.status >= 300 && upstream.status < 400) {
            throw new https_1.HttpsError('failed-precondition', 'Image redirect blocked for security.');
        }
        if (!upstream.ok) {
            throw new https_1.HttpsError('unavailable', `Upstream image returned HTTP ${upstream.status}.`);
        }
        const contentType = (upstream.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
        if (!/^image\/(jpeg|jpg|png|webp|avif)$/.test(contentType)) {
            throw new https_1.HttpsError('failed-precondition', 'Upstream response is not a supported image type.');
        }
        const len = Number(upstream.headers.get('content-length') ?? '0');
        if (len > cjCore_1.CJ_IMAGE_MAX_BYTES) {
            throw new https_1.HttpsError('failed-precondition', 'Image exceeds 5 MB limit.');
        }
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (buf.byteLength === 0 || buf.byteLength > cjCore_1.CJ_IMAGE_MAX_BYTES) {
            throw new https_1.HttpsError('failed-precondition', 'Image payload empty or exceeds 5 MB limit.');
        }
        return {
            contentType,
            base64: buf.toString('base64'),
            bytes: buf.byteLength,
        };
    }
    finally {
        clearTimeout(timer);
    }
});
// =====================================================================
// 8. DRY-RUN ORDER PREVIEW (REAL SUBMISSION DISABLED)
// =====================================================================
exports.cjPreviewOrderDryRunAdmin = (0, https_1.onCall)(CALLABLE_BASE_OPTS, async (request) => {
    await assertAdmin(request);
    const input = (request.data ?? {});
    const blockers = [];
    if (!input.skartOrderId?.trim())
        blockers.push('Missing SKART order ID.');
    if (!input.idempotencyKey?.trim())
        blockers.push('Missing idempotency key.');
    if (!input.vid?.trim())
        blockers.push('Missing CJ variant ID (vid).');
    if (!input.paymentVerified)
        blockers.push('Customer payment is not server-verified.');
    if (!input.adminApproved)
        blockers.push('Explicit admin approval is required.');
    await logCjApi({
        operation: 'orderDryRunPreview',
        status: 'blocked',
        errorCode: 'DRY_RUN_ONLY',
        message: 'Validated CJ order payload in dry-run mode. Live order submission remains disabled.',
    });
    return {
        dryRun: true,
        submitted: false,
        submissionEnabled: false,
        validForFutureSubmission: blockers.length === 0,
        blockers,
        codStatus: 'ELIGIBILITY_UNKNOWN',
        defaultPaymentMethod: 'upi',
        generatedAtIso: new Date().toISOString(),
    };
});
// =====================================================================
// 9. SECURE WEBHOOK HANDLER (INACTIVE UNTIL VERIFIED & ENABLED)
// =====================================================================
/**
 * CJdropshipping webhook receiver.
 * Remains DISABLED (HTTP 503) unless BOTH:
 *  - `process.env.ENABLE_CJ_WEBHOOKS === 'true'`
 *  - `CJ_WEBHOOK_SECRET` is configured in Firebase Secret Manager
 *
 * Verifies HMAC-SHA256 using `crypto.timingSafeEqual`, deduplicates replays
 * atomically inside `supplierWebhookEvents/{eventId}`, and logs sanitized metadata.
 */
exports.cjWebhookHandler = (0, https_1.onRequest)({
    region: firebaseAdmin_1.FUNCTIONS_REGION,
    maxInstances: 5,
    timeoutSeconds: 30,
    secrets: [CJ_WEBHOOK_SECRET],
}, async (req, res) => {
    if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
    }
    const enabled = process.env.ENABLE_CJ_WEBHOOKS === 'true';
    const secret = readWebhookSecret();
    if (!enabled || !secret) {
        res.status(503).json({
            accepted: false,
            status: 'webhook_disabled',
            message: 'CJ webhook endpoint is inactive until verified and explicitly enabled.',
        });
        return;
    }
    const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}), 'utf8');
    const signatureHeader = String(req.headers['x-cj-signature'] ??
        req.headers['x-webhook-signature'] ??
        req.headers['x-signature'] ??
        '');
    if (!(0, cjCore_1.verifyWebhookSignature)({ rawBody, signatureHeader, secret })) {
        await logCjApi({
            operation: 'cjWebhook',
            status: 'blocked',
            errorCode: 'INVALID_SIGNATURE',
            message: 'Rejected CJ webhook request due to missing or invalid HMAC signature.',
        });
        res.status(401).json({ accepted: false, error: 'Invalid webhook signature.' });
        return;
    }
    const parsedBody = (req.body && typeof req.body === 'object' ? req.body : {});
    const explicitEventId = typeof parsedBody.messageId === 'string'
        ? parsedBody.messageId
        : typeof parsedBody.eventId === 'string'
            ? parsedBody.eventId
            : undefined;
    const eventType = String(parsedBody.type ?? parsedBody.eventType ?? 'unknown').slice(0, 80);
    const eventId = (0, cjCore_1.buildWebhookEventId)({
        supplierId: 'cjdropshipping',
        explicitEventId,
        rawBody,
    });
    const db = (0, firebaseAdmin_1.getAdminDb)();
    const eventRef = db.doc(`supplierWebhookEvents/${eventId}`);
    let isDuplicate = false;
    try {
        await db.runTransaction(async (tx) => {
            const snap = await tx.get(eventRef);
            if (snap.exists) {
                isDuplicate = true;
                return;
            }
            tx.set(eventRef, {
                eventId,
                supplierId: 'cjdropshipping',
                eventType,
                receivedAt: firestore_1.FieldValue.serverTimestamp(),
                payloadBytes: rawBody.length,
                status: 'received_sanitized',
            });
        });
    }
    catch {
        res.status(500).json({ accepted: false, error: 'Failed to record webhook event safely.' });
        return;
    }
    if (isDuplicate) {
        await logCjApi({
            operation: 'cjWebhook',
            status: 'warning',
            errorCode: 'DUPLICATE_EVENT',
            message: `Ignored duplicate CJ webhook event (${eventType}).`,
        });
        res.status(200).json({ accepted: true, duplicate: true, eventId });
        return;
    }
    await logCjApi({
        operation: 'cjWebhook',
        status: 'ok',
        errorCode: '',
        message: `Verified & recorded CJ webhook event (${eventType}). No auto-order or auto-publish executed.`,
    });
    res.status(200).json({ accepted: true, duplicate: false, eventId });
});
//# sourceMappingURL=cjDropshipping.js.map