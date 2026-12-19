import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CJ_ENDPOINTS,
  CJ_INDIA_COUNTRY_CODE,
  CJ_LIST_V2_POINTS_PER_REQUEST,
  CJ_SHIPPING_POINTS_PER_REQUEST,
  CJ_STOCK_POINTS_PER_REQUEST,
  buildCjProductListCacheKey,
  buildCjVariantCacheKey,
  canUseCjRefreshToken,
  clampLowStockThreshold,
  evaluateCjInventoryStatus,
  evaluateCjTokenState,
  fetchCjAccessToken,
  mapCjAuthErrorToStatusLabel,
  redactCjSecrets,
  refreshCjAccessToken,
  validateCjFreightTipInput,
  validateCjProductId,
  validateCjProductListQuery,
  validateCjSku,
  validateCjVariantQuery,
  validateCountryIso2,
  validateLogisticsName,
  validateOptionalIndianPincode,
  validatePositiveQuantity,
  type CjAuthTokenData,
  type CjConnectionLabel,
  type CjInventorySnapshotNormalized,
  type CjNormalizedVariant,
  type CjProductDetailNormalized,
  type CjProductListNormalized,
  type FlattenedCjCategory,
} from './src/services/suppliers/cjDropshippingClient.ts';
import {
  fetchCjAvailableLogisticsNormalized,
  fetchCjCategoriesNormalized,
  fetchCjFreightCalculateNormalized,
  fetchCjFreightCalculateTipNormalized,
  fetchCjInventoryByPidNormalized,
  fetchCjInventoryBySkuNormalized,
  fetchCjInventoryByVidNormalized,
  fetchCjProductDetailQueryNormalized,
  fetchCjProductListNormalized,
  fetchCjProductVariantsNormalized,
  fetchCjReachableCountriesNormalized,
} from './src/services/suppliers/adapters/cjdropshippingAdapter.ts';
import { isAllowedCjImageUrl } from './src/services/suppliers/cjProductImport.ts';
import {
  clampDiagnosticDiscoveryLimit,
  evaluateCjLiveDiagnostics,
  resolveCjFeatureFlags,
  type CjLiveDiagnosticsSnapshot,
} from './src/services/suppliers/cjDiagnostics.ts';
import { SupplierIntegrationError } from './src/services/suppliers/errors.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BOOTSTRAP_ADMIN_EMAIL = 'shubhamjadhao433@gmail.com';
const PORT = Number(process.env.PORT) || 3000;
const CATEGORY_CACHE_TTL_MS = 5 * 60 * 1000; // 5-minute cache to respect CJ QPS=1
const PRODUCT_LIST_CACHE_TTL_MS = 10 * 60 * 1000; // 10-minute cache (50 points/call protection)
const PRODUCT_DETAIL_CACHE_TTL_MS = 15 * 60 * 1000; // 15-minute cache for product details & variants
const INVENTORY_CACHE_TTL_MS = 5 * 60 * 1000; // 5-minute cache for stock queries (10 points/call)
const SHIPPING_CACHE_TTL_MS = 10 * 60 * 1000; // 10-minute cache for logistics/freight quotes (10 points/call)
const MIN_CJ_REQUEST_INTERVAL_MS = 1100; // Respect CJ QPS=1 limit

interface FirebaseWebConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

const firebaseConfig: FirebaseWebConfig = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8')
);

// Server-only in-memory CJ token & response caches. NEVER sent to browsers, logged, or persisted to disk.
let cachedCjToken: CjAuthTokenData | null = null;
let cachedCjCategories: {
  fetchedAtMs: number;
  fetchedAtIso: string;
  categories: FlattenedCjCategory[];
} | null = null;
const cachedCjProductLists = new Map<
  string,
  { fetchedAtMs: number; fetchedAtIso: string; data: CjProductListNormalized }
>();
const inFlightProductListRequests = new Map<
  string,
  Promise<{ fetchedAtIso: string; data: CjProductListNormalized }>
>();
const cachedCjProductDetails = new Map<
  string,
  { fetchedAtMs: number; fetchedAtIso: string; data: CjProductDetailNormalized }
>();
const inFlightProductDetailRequests = new Map<
  string,
  Promise<{ fetchedAtIso: string; data: CjProductDetailNormalized }>
>();
const cachedCjVariants = new Map<
  string,
  { fetchedAtMs: number; fetchedAtIso: string; variants: CjNormalizedVariant[] }
>();
const inFlightVariantRequests = new Map<
  string,
  Promise<{ fetchedAtIso: string; variants: CjNormalizedVariant[] }>
>();
const cachedCjInventory = new Map<
  string,
  { fetchedAtMs: number; fetchedAtIso: string; data: CjInventorySnapshotNormalized }
>();
const inFlightInventoryRequests = new Map<
  string,
  Promise<{ fetchedAtIso: string; data: CjInventorySnapshotNormalized }>
>();
const cachedCjShipping = new Map<
  string,
  { fetchedAtMs: number; fetchedAtIso: string; data: unknown }
>();
const inFlightShippingRequests = new Map<
  string,
  Promise<{ fetchedAtIso: string; data: unknown }>
>();
let lastUpstreamCjRequestMs = 0;
let sessionApiPointsConsumed = 0;

async function waitForCjRateLimitSlot(): Promise<void> {
  const elapsed = Date.now() - lastUpstreamCjRequestMs;
  if (elapsed < MIN_CJ_REQUEST_INTERVAL_MS) {
    await new Promise((resolve) => setTimeout(resolve, MIN_CJ_REQUEST_INTERVAL_MS - elapsed));
  }
  lastUpstreamCjRequestMs = Date.now();
}
let lastCjAuthState: {
  status: CjConnectionLabel;
  errorCode?: 'NOT_CONFIGURED';
  checkedAtIso: string;
  tokenExpiresAtIso: string;
  message: string;
} = {
  status: 'Not Configured',
  errorCode: 'NOT_CONFIGURED',
  checkedAtIso: '',
  tokenExpiresAtIso: '',
  message: 'CJ authentication has not been tested yet.',
};
let lastProductApiError = '';

function buildServerCjDiagnosticsSnapshot(): CjLiveDiagnosticsSnapshot {
  const flags = resolveCjFeatureFlags(process.env);
  const authState = !flags.hasCjApiKey
    ? 'not_configured'
    : lastCjAuthState.status === 'Connected'
      ? 'connected'
      : lastCjAuthState.status === 'Authentication Failed'
        ? 'failed'
        : 'not_tested';

  return evaluateCjLiveDiagnostics({
    hasCjApiKey: flags.hasCjApiKey,
    liveProductApisFeatureEnabled: flags.liveProductApisFeatureEnabled,
    enableCjWebhooks: flags.enableCjWebhooks,
    authState,
    lastAuthError: lastCjAuthState.status === 'Authentication Failed' ? lastCjAuthState.message : null,
    lastProductApiError: lastProductApiError || null,
    checkedAtIso: lastCjAuthState.checkedAtIso,
    tokenExpiresAtIso: lastCjAuthState.tokenExpiresAtIso || undefined,
  });
}

function assertLiveProductApisEnabled(res: Response, sourceEndpoint: string): boolean {
  const flags = resolveCjFeatureFlags(process.env);
  if (!flags.hasCjApiKey) {
    res.status(503).json({
      errorCode: 'NOT_CONFIGURED',
      error: 'Configuration Missing: CJ_API_KEY is not configured in server secrets.',
      sourceEndpoint,
    });
    return false;
  }
  if (!flags.liveProductApisFeatureEnabled) {
    res.status(503).json({
      errorCode: 'LIVE_APIS_DISABLED',
      error:
        flags.disableReason ??
        'Live Product APIs Disabled: explicitly disabled by server feature flag.',
      sourceEndpoint,
    });
    return false;
  }
  return true;
}

interface VerifiedAdminRequest extends Request {
  adminUid?: string;
}

async function verifyAdminBearer(
  req: VerifiedAdminRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization ?? '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match?.[1]) {
      res.status(401).json({ error: 'Verified admin sign-in required.' });
      return;
    }
    const idToken = match[1].trim();

    // Verify the Firebase ID token via Google Identity Toolkit REST API
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!lookupRes.ok) {
      res.status(401).json({ error: 'Invalid or expired authentication token.' });
      return;
    }
    const lookupJson = (await lookupRes.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = lookupJson.users?.[0];
    if (!user?.localId || user.emailVerified !== true) {
      res.status(403).json({ error: 'Verified admin email required.' });
      return;
    }

    let isAdmin = user.email === BOOTSTRAP_ADMIN_EMAIL;
    if (!isAdmin) {
      const adminDocUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseConfig.projectId
      )}/databases/${encodeURIComponent(firebaseConfig.firestoreDatabaseId)}/documents/admins/${encodeURIComponent(
        user.localId
      )}`;
      const adminRes = await fetch(adminDocUrl, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      isAdmin = adminRes.ok;
    }

    if (!isAdmin) {
      res.status(403).json({ error: 'Admin role required.' });
      return;
    }

    req.adminUid = user.localId;
    next();
  } catch {
    res.status(500).json({ error: 'Unable to verify administrator session.' });
  }
}

async function getValidServerCjAccessToken(): Promise<{
  accessToken: string;
  tokenExpiresAtIso: string;
  authSource: 'cached' | 'refreshed' | 'fresh';
}> {
  const apiKey = process.env.CJ_API_KEY?.trim() ?? '';
  if (!apiKey) {
    throw new SupplierIntegrationError({
      code: 'NOT_CONFIGURED',
      supplierId: 'cjdropshipping',
      operation: 'getAccessToken',
      message: 'CJ_API_KEY is not configured in server secrets.',
      retryable: false,
    });
  }

  // 1. Reuse cached token if still valid beyond refresh buffer
  const tokenState = evaluateCjTokenState(cachedCjToken);
  if (tokenState.status === 'valid' && cachedCjToken) {
    return {
      accessToken: cachedCjToken.accessToken,
      tokenExpiresAtIso: cachedCjToken.accessTokenExpiryDate,
      authSource: 'cached',
    };
  }

  // 2. Refresh if refreshToken is valid and unexpired
  if (tokenState.status !== 'valid' && canUseCjRefreshToken(cachedCjToken) && cachedCjToken) {
    try {
      const refreshed = await refreshCjAccessToken({ refreshToken: cachedCjToken.refreshToken });
      cachedCjToken = refreshed;
      return {
        accessToken: refreshed.accessToken,
        tokenExpiresAtIso: refreshed.accessTokenExpiryDate,
        authSource: 'refreshed',
      };
    } catch {
      // Fall through to full re-authentication with CJ_API_KEY
    }
  }

  // 3. Official V2.0 authentication using server-side CJ_API_KEY only
  const fresh = await fetchCjAccessToken({ apiKey });
  cachedCjToken = fresh;
  return {
    accessToken: fresh.accessToken,
    tokenExpiresAtIso: fresh.accessTokenExpiryDate,
    authSource: 'fresh',
  };
}

async function runServerCjAuthCheck(): Promise<
  CjLiveDiagnosticsSnapshot & {
    errorCode?: 'NOT_CONFIGURED';
    message: string;
  }
> {
  const checkedAtIso = new Date().toISOString();

  try {
    const token = await getValidServerCjAccessToken();
    const message =
      token.authSource === 'cached'
        ? 'Connected using valid cached server token.'
        : token.authSource === 'refreshed'
          ? 'Connected via official CJdropshipping API V2.0 token refresh.'
          : 'Connected via official CJdropshipping API V2.0.';
    lastCjAuthState = {
      status: 'Connected',
      checkedAtIso,
      tokenExpiresAtIso: token.tokenExpiresAtIso,
      message,
    };
    lastProductApiError = '';
    const diagnostics = buildServerCjDiagnosticsSnapshot();
    // NEVER return apiKey, accessToken, refreshToken, or openId to the browser.
    return {
      ...diagnostics,
      message,
    };
  } catch (err) {
    const status = mapCjAuthErrorToStatusLabel(err);
    const errorCode =
      err instanceof SupplierIntegrationError && err.code === 'NOT_CONFIGURED'
        ? 'NOT_CONFIGURED'
        : undefined;
    const message = redactCjSecrets(
      err instanceof Error ? err.message : 'CJdropshipping authentication failed.'
    );
    lastCjAuthState = {
      status,
      ...(errorCode ? { errorCode } : {}),
      checkedAtIso,
      tokenExpiresAtIso: '',
      message,
    };
    const diagnostics = buildServerCjDiagnosticsSnapshot();
    return {
      ...diagnostics,
      ...(errorCode ? { errorCode } : {}),
      message,
    };
  }
}

function summarizeCategoryCounts(categories: FlattenedCjCategory[]) {
  let level1 = 0;
  let level2 = 0;
  let level3 = 0;
  for (const c of categories) {
    if (c.level === 1) level1 += 1;
    else if (c.level === 2) level2 += 1;
    else if (c.level === 3) level3 += 1;
  }
  return { level1, level2, level3 };
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Admin-only CJ authentication & live product API diagnostics (never exposes secrets or tokens)
  app.get('/api/cj/status', verifyAdminBearer, (_req: Request, res: Response) => {
    const diagnostics = buildServerCjDiagnosticsSnapshot();
    const message =
      !diagnostics.hasCjApiKey
        ? 'Configuration Missing: CJ_API_KEY is not configured in server secrets.'
        : !diagnostics.liveProductApisEnabled
          ? diagnostics.reason
          : diagnostics.checkedAtIso
            ? lastCjAuthState.message
            : diagnostics.reason;

    res.json({
      ...diagnostics,
      ...(!diagnostics.hasCjApiKey ? { errorCode: 'NOT_CONFIGURED' as const } : {}),
      message,
    });
  });

  // Admin-only CJ API V2.0 connection test (uses server-side process.env.CJ_API_KEY exclusively)
  app.post('/api/cj/test-auth', verifyAdminBearer, async (_req: Request, res: Response) => {
    const result = await runServerCjAuthCheck();
    res.json(result);
  });

  // Admin-only safe live product discovery diagnostic test (max 5 real CJ products, NO import/publish)
  app.post('/api/cj/diagnostic/discovery-test', verifyAdminBearer, async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { keyWord?: unknown; limit?: unknown };
    const limit = clampDiagnosticDiscoveryLimit(body.limit);
    const keyWord = typeof body.keyWord === 'string' ? body.keyWord.trim().slice(0, 100) : '';
    const flags = resolveCjFeatureFlags(process.env);
    const testedAtIso = new Date().toISOString();

    if (!flags.hasCjApiKey) {
      const diagnostics = buildServerCjDiagnosticsSnapshot();
      res.json({
        ok: false,
        tested: false,
        readOnly: true,
        importedCount: 0,
        publishedCount: 0,
        limit,
        testedAtIso,
        sourceEndpoint: CJ_ENDPOINTS.listProductsV2,
        errorCode: 'NOT_CONFIGURED',
        reason: 'Configuration Missing: CJ_API_KEY is not configured in server secrets.',
        diagnostics,
        products: [],
      });
      return;
    }

    if (!flags.liveProductApisFeatureEnabled) {
      const diagnostics = buildServerCjDiagnosticsSnapshot();
      res.json({
        ok: false,
        tested: false,
        readOnly: true,
        importedCount: 0,
        publishedCount: 0,
        limit,
        testedAtIso,
        sourceEndpoint: CJ_ENDPOINTS.listProductsV2,
        errorCode: 'LIVE_APIS_DISABLED',
        reason:
          flags.disableReason ??
          'Live Product APIs Disabled: disabled by server feature flag.',
        diagnostics,
        products: [],
      });
      return;
    }

    try {
      const token = await getValidServerCjAccessToken();
      await waitForCjRateLimitSlot();
      const data = await fetchCjProductListNormalized({
        accessToken: token.accessToken,
        query: {
          page: 1,
          size: limit,
          ...(keyWord ? { keyWord } : {}),
        },
      });
      sessionApiPointsConsumed += CJ_LIST_V2_POINTS_PER_REQUEST;
      lastProductApiError = '';
      lastCjAuthState = {
        status: 'Connected',
        checkedAtIso: testedAtIso,
        tokenExpiresAtIso: token.tokenExpiresAtIso,
        message: `Verified auth and live discovery (${Math.min(limit, data.items.length)} product(s) fetched, read-only).`,
      };
      const diagnostics = buildServerCjDiagnosticsSnapshot();
      const safeProducts = data.items.slice(0, limit).map((item) => ({
        id: item.id,
        nameEn: item.nameEn,
        sku: item.sku,
        sellPrice: item.sellPrice,
        currency: item.currency ?? 'USD',
        categoryName:
          [item.oneCategoryName, item.twoCategoryName, item.threeCategoryName]
            .filter(Boolean)
            .join(' > ') || 'Uncategorized',
        bigImage: item.bigImage,
        warehouseInventoryNum: item.warehouseInventoryNum,
      }));

      res.json({
        ok: true,
        tested: true,
        readOnly: true,
        importedCount: 0,
        publishedCount: 0,
        limit,
        testedAtIso,
        sourceEndpoint: CJ_ENDPOINTS.listProductsV2,
        totalAvailableRecords: data.totalRecords,
        apiPointsUsedThisRequest: CJ_LIST_V2_POINTS_PER_REQUEST,
        sessionApiPointsConsumed,
        reason: `Authentication Connected & Live Product APIs Ready: fetched ${safeProducts.length} real CJ product(s) without importing or publishing.`,
        diagnostics,
        products: safeProducts,
      });
    } catch (err) {
      const code = err instanceof SupplierIntegrationError ? err.code : 'SERVER_ERROR';
      const safeMessage = redactCjSecrets(
        err instanceof Error ? err.message : 'CJ live product discovery request failed.'
      );
      lastProductApiError = safeMessage;
      if (code === 'INVALID_CREDENTIALS' || code === 'NOT_CONFIGURED') {
        lastCjAuthState = {
          status: mapCjAuthErrorToStatusLabel(err),
          ...(code === 'NOT_CONFIGURED' ? { errorCode: 'NOT_CONFIGURED' as const } : {}),
          checkedAtIso: testedAtIso,
          tokenExpiresAtIso: '',
          message: safeMessage,
        };
      }
      const diagnostics = buildServerCjDiagnosticsSnapshot();
      res.json({
        ok: false,
        tested: true,
        readOnly: true,
        importedCount: 0,
        publishedCount: 0,
        limit,
        testedAtIso,
        sourceEndpoint: CJ_ENDPOINTS.listProductsV2,
        errorCode: code,
        reason: safeMessage,
        diagnostics,
        products: [],
      });
    }
  });

  // Admin-only CJ API V2.0 category retrieval (Phase 5A: categories only, no product import)
  app.get('/api/cj/categories', verifyAdminBearer, async (req: Request, res: Response) => {
    if (!assertLiveProductApisEnabled(res, CJ_ENDPOINTS.getCategory)) return;
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const nowMs = Date.now();

    if (
      !forceRefresh &&
      cachedCjCategories &&
      nowMs - cachedCjCategories.fetchedAtMs < CATEGORY_CACHE_TTL_MS
    ) {
      res.json({
        sourceEndpoint: CJ_ENDPOINTS.getCategory,
        fetchedAtIso: cachedCjCategories.fetchedAtIso,
        totalCount: cachedCjCategories.categories.length,
        levelCounts: summarizeCategoryCounts(cachedCjCategories.categories),
        categories: cachedCjCategories.categories,
        cached: true,
      });
      return;
    }

    try {
      const token = await getValidServerCjAccessToken();
      const categories = await fetchCjCategoriesNormalized({
        accessToken: token.accessToken,
      });
      const fetchedAtIso = new Date().toISOString();

      cachedCjCategories = {
        fetchedAtMs: Date.now(),
        fetchedAtIso,
        categories,
      };
      lastCjAuthState = {
        status: 'Connected',
        checkedAtIso: fetchedAtIso,
        tokenExpiresAtIso: token.tokenExpiresAtIso,
        message: `Connected via official CJdropshipping API V2.0 (${categories.length} categories fetched).`,
      };
      lastProductApiError = '';

      res.json({
        sourceEndpoint: CJ_ENDPOINTS.getCategory,
        fetchedAtIso,
        totalCount: categories.length,
        levelCounts: summarizeCategoryCounts(categories),
        categories,
        cached: false,
      });
    } catch (err) {
      const code =
        err instanceof SupplierIntegrationError ? err.code : 'SERVER_ERROR';
      const safeMessage = redactCjSecrets(
        err instanceof Error ? err.message : 'Unable to fetch CJ categories.'
      );
      lastProductApiError = safeMessage;
      const httpStatus =
        code === 'NOT_CONFIGURED'
          ? 503
          : code === 'INVALID_CREDENTIALS'
            ? 401
            : code === 'RATE_LIMITED'
              ? 429
              : code === 'INVALID_RESPONSE'
                ? 502
                : 500;

      res.status(httpStatus).json({
        errorCode: code,
        error: safeMessage,
        sourceEndpoint: CJ_ENDPOINTS.getCategory,
      });
    }
  });

  // Admin-only CJ API V2.0 product listing (Phase 5B: browse only, 50 points/uncached call)
  app.get('/api/cj/products', verifyAdminBearer, async (req: Request, res: Response) => {
    if (!assertLiveProductApisEnabled(res, CJ_ENDPOINTS.listProductsV2)) return;
    const validation = validateCjProductListQuery(req.query as Record<string, unknown>);
    if (!validation.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        error: validation.error,
        sourceEndpoint: CJ_ENDPOINTS.listProductsV2,
      });
      return;
    }

    const query = validation.query;
    const cacheKey = buildCjProductListCacheKey(query);
    const nowMs = Date.now();
    const cached = cachedCjProductLists.get(cacheKey);

    if (cached && nowMs - cached.fetchedAtMs < PRODUCT_LIST_CACHE_TTL_MS) {
      res.json({
        sourceEndpoint: CJ_ENDPOINTS.listProductsV2,
        fetchedAtIso: cached.fetchedAtIso,
        cached: true,
        deduplicated: false,
        apiPointsUsedThisRequest: 0,
        sessionApiPointsConsumed,
        ...cached.data,
      });
      return;
    }

    const existingInFlight = inFlightProductListRequests.get(cacheKey);
    if (existingInFlight) {
      try {
        const shared = await existingInFlight;
        res.json({
          sourceEndpoint: CJ_ENDPOINTS.listProductsV2,
          fetchedAtIso: shared.fetchedAtIso,
          cached: false,
          deduplicated: true,
          apiPointsUsedThisRequest: 0,
          sessionApiPointsConsumed,
          ...shared.data,
        });
        return;
      } catch (err) {
        const code = err instanceof SupplierIntegrationError ? err.code : 'SERVER_ERROR';
        const safeMessage = redactCjSecrets(
          err instanceof Error ? err.message : 'Unable to fetch CJ products.'
        );
        res.status(code === 'RATE_LIMITED' ? 429 : code === 'NOT_CONFIGURED' ? 503 : 500).json({
          errorCode: code,
          error: safeMessage,
          sourceEndpoint: CJ_ENDPOINTS.listProductsV2,
        });
        return;
      }
    }

    const requestPromise = (async () => {
      const token = await getValidServerCjAccessToken();
      await waitForCjRateLimitSlot();
      const data = await fetchCjProductListNormalized({
        accessToken: token.accessToken,
        query,
      });
      const fetchedAtMs = Date.now();
      const fetchedAtIso = new Date(fetchedAtMs).toISOString();
      sessionApiPointsConsumed += CJ_LIST_V2_POINTS_PER_REQUEST;

      // Keep cache bounded to 100 distinct queries
      if (cachedCjProductLists.size >= 100) {
        const oldestKey = cachedCjProductLists.keys().next().value;
        if (oldestKey) cachedCjProductLists.delete(oldestKey);
      }
      cachedCjProductLists.set(cacheKey, { fetchedAtMs, fetchedAtIso, data });
      return { fetchedAtIso, data };
    })();

    inFlightProductListRequests.set(cacheKey, requestPromise);
    try {
      const result = await requestPromise;
      lastProductApiError = '';
      res.json({
        sourceEndpoint: CJ_ENDPOINTS.listProductsV2,
        fetchedAtIso: result.fetchedAtIso,
        cached: false,
        deduplicated: false,
        apiPointsUsedThisRequest: CJ_LIST_V2_POINTS_PER_REQUEST,
        sessionApiPointsConsumed,
        ...result.data,
      });
    } catch (err) {
      const code = err instanceof SupplierIntegrationError ? err.code : 'SERVER_ERROR';
      const safeMessage = redactCjSecrets(
        err instanceof Error ? err.message : 'Unable to fetch CJ products.'
      );
      lastProductApiError = safeMessage;
      const httpStatus =
        code === 'NOT_CONFIGURED'
          ? 503
          : code === 'INVALID_CREDENTIALS'
            ? 401
            : code === 'RATE_LIMITED'
              ? 429
              : code === 'INVALID_RESPONSE'
                ? 502
                : 500;
      res.status(httpStatus).json({
        errorCode: code,
        error: safeMessage,
        sourceEndpoint: CJ_ENDPOINTS.listProductsV2,
      });
    } finally {
      inFlightProductListRequests.delete(cacheKey);
    }
  });

  // Admin-only CJ API V2.0 product details (Phase 5C: POST /product/productDetail/query, read-only preview)
  app.post('/api/cj/products/:productId/details', verifyAdminBearer, async (req: Request, res: Response) => {
    if (!assertLiveProductApisEnabled(res, CJ_ENDPOINTS.productDetailQuery)) return;
    const idCheck = validateCjProductId(req.params.productId);
    if (!idCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        error: idCheck.error,
        sourceEndpoint: CJ_ENDPOINTS.productDetailQuery,
      });
      return;
    }

    const productId = idCheck.productId;
    const mappedSkartCategoryId =
      typeof req.body?.mappedSkartCategoryId === 'string' &&
      /^[a-zA-Z0-9_-]{1,64}$/.test(req.body.mappedSkartCategoryId.trim())
        ? req.body.mappedSkartCategoryId.trim()
        : null;
    const forceRefresh = req.query.refresh === '1' || req.body?.refresh === true;
    const nowMs = Date.now();
    const cached = cachedCjProductDetails.get(productId);

    if (!forceRefresh && cached && nowMs - cached.fetchedAtMs < PRODUCT_DETAIL_CACHE_TTL_MS) {
      res.json({
        sourceEndpoint: CJ_ENDPOINTS.productDetailQuery,
        fetchedAtIso: cached.fetchedAtIso,
        cached: true,
        deduplicated: false,
        product: {
          ...cached.data,
          skartImportDraft: {
            ...cached.data.skartImportDraft,
            mappedSkartCategoryId:
              mappedSkartCategoryId ?? cached.data.skartImportDraft.mappedSkartCategoryId,
          },
        },
      });
      return;
    }

    const existingInFlight = inFlightProductDetailRequests.get(productId);
    if (existingInFlight) {
      try {
        const shared = await existingInFlight;
        res.json({
          sourceEndpoint: CJ_ENDPOINTS.productDetailQuery,
          fetchedAtIso: shared.fetchedAtIso,
          cached: false,
          deduplicated: true,
          product: {
            ...shared.data,
            skartImportDraft: {
              ...shared.data.skartImportDraft,
              mappedSkartCategoryId:
                mappedSkartCategoryId ?? shared.data.skartImportDraft.mappedSkartCategoryId,
            },
          },
        });
        return;
      } catch (err) {
        const code = err instanceof SupplierIntegrationError ? err.code : 'SERVER_ERROR';
        const httpStatus =
          code === 'NOT_CONFIGURED'
            ? 503
            : code === 'INVALID_CREDENTIALS'
              ? 401
              : code === 'RATE_LIMITED'
                ? 429
                : code === 'INVALID_RESPONSE'
                  ? 502
                  : 500;
        res.status(httpStatus).json({
          errorCode: code,
          error: redactCjSecrets(
            err instanceof Error ? err.message : 'Unable to fetch CJ product details.'
          ),
          sourceEndpoint: CJ_ENDPOINTS.productDetailQuery,
        });
        return;
      }
    }

    const requestPromise = (async () => {
      const token = await getValidServerCjAccessToken();
      await waitForCjRateLimitSlot();
      const data = await fetchCjProductDetailQueryNormalized({
        accessToken: token.accessToken,
        productId,
        mappedSkartCategoryId,
      });
      const fetchedAtMs = Date.now();
      const fetchedAtIso = new Date(fetchedAtMs).toISOString();

      if (cachedCjProductDetails.size >= 60) {
        const oldestKey = cachedCjProductDetails.keys().next().value;
        if (oldestKey) cachedCjProductDetails.delete(oldestKey);
      }
      cachedCjProductDetails.set(productId, { fetchedAtMs, fetchedAtIso, data });
      return { fetchedAtIso, data };
    })();

    inFlightProductDetailRequests.set(productId, requestPromise);
    try {
      const result = await requestPromise;
      lastProductApiError = '';
      res.json({
        sourceEndpoint: CJ_ENDPOINTS.productDetailQuery,
        fetchedAtIso: result.fetchedAtIso,
        cached: false,
        deduplicated: false,
        product: result.data,
      });
    } catch (err) {
      const code = err instanceof SupplierIntegrationError ? err.code : 'SERVER_ERROR';
      const safeMessage = redactCjSecrets(
        err instanceof Error ? err.message : 'Unable to fetch CJ product details.'
      );
      lastProductApiError = safeMessage;
      const httpStatus =
        code === 'NOT_CONFIGURED'
          ? 503
          : code === 'INVALID_CREDENTIALS'
            ? 401
            : code === 'RATE_LIMITED'
              ? 429
              : code === 'INVALID_RESPONSE'
                ? 502
                : 500;
      res.status(httpStatus).json({
        errorCode: code,
        error: safeMessage,
        sourceEndpoint: CJ_ENDPOINTS.productDetailQuery,
      });
    } finally {
      inFlightProductDetailRequests.delete(productId);
    }
  });

  // Admin-only CJ API V2.0 variants (Phase 5C: GET /product/variant/query, read-only preview)
  app.get('/api/cj/products/:productId/variants', verifyAdminBearer, async (req: Request, res: Response) => {
    if (!assertLiveProductApisEnabled(res, CJ_ENDPOINTS.queryVariants)) return;
    const idCheck = validateCjProductId(req.params.productId);
    if (!idCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        error: idCheck.error,
        sourceEndpoint: CJ_ENDPOINTS.queryVariants,
      });
      return;
    }

    const qCheck = validateCjVariantQuery({
      pid: typeof req.query.pid === 'string' && req.query.pid.trim() ? req.query.pid : idCheck.productId,
      productSku: req.query.productSku,
      variantSku: req.query.variantSku,
      countryCode: req.query.countryCode,
    });
    if (!qCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        error: qCheck.error,
        sourceEndpoint: CJ_ENDPOINTS.queryVariants,
      });
      return;
    }

    const cacheKey = buildCjVariantCacheKey(qCheck.query);
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const nowMs = Date.now();
    const cached = cachedCjVariants.get(cacheKey);

    if (!forceRefresh && cached && nowMs - cached.fetchedAtMs < PRODUCT_DETAIL_CACHE_TTL_MS) {
      res.json({
        sourceEndpoint: CJ_ENDPOINTS.queryVariants,
        fetchedAtIso: cached.fetchedAtIso,
        cached: true,
        deduplicated: false,
        count: cached.variants.length,
        variants: cached.variants,
      });
      return;
    }

    const existingInFlight = inFlightVariantRequests.get(cacheKey);
    if (existingInFlight) {
      try {
        const shared = await existingInFlight;
        res.json({
          sourceEndpoint: CJ_ENDPOINTS.queryVariants,
          fetchedAtIso: shared.fetchedAtIso,
          cached: false,
          deduplicated: true,
          count: shared.variants.length,
          variants: shared.variants,
        });
        return;
      } catch (err) {
        const code = err instanceof SupplierIntegrationError ? err.code : 'SERVER_ERROR';
        const httpStatus =
          code === 'NOT_CONFIGURED'
            ? 503
            : code === 'INVALID_CREDENTIALS'
              ? 401
              : code === 'RATE_LIMITED'
                ? 429
                : code === 'INVALID_RESPONSE'
                  ? 502
                  : 500;
        res.status(httpStatus).json({
          errorCode: code,
          error: redactCjSecrets(
            err instanceof Error ? err.message : 'Unable to fetch CJ product variants.'
          ),
          sourceEndpoint: CJ_ENDPOINTS.queryVariants,
        });
        return;
      }
    }

    const requestPromise = (async () => {
      const token = await getValidServerCjAccessToken();
      await waitForCjRateLimitSlot();
      const variants = await fetchCjProductVariantsNormalized({
        accessToken: token.accessToken,
        query: qCheck.query,
      });
      const fetchedAtMs = Date.now();
      const fetchedAtIso = new Date(fetchedAtMs).toISOString();

      if (cachedCjVariants.size >= 60) {
        const oldestKey = cachedCjVariants.keys().next().value;
        if (oldestKey) cachedCjVariants.delete(oldestKey);
      }
      cachedCjVariants.set(cacheKey, { fetchedAtMs, fetchedAtIso, variants });
      return { fetchedAtIso, variants };
    })();

    inFlightVariantRequests.set(cacheKey, requestPromise);
    try {
      const result = await requestPromise;
      lastProductApiError = '';
      res.json({
        sourceEndpoint: CJ_ENDPOINTS.queryVariants,
        fetchedAtIso: result.fetchedAtIso,
        cached: false,
        deduplicated: false,
        count: result.variants.length,
        variants: result.variants,
      });
    } catch (err) {
      const code = err instanceof SupplierIntegrationError ? err.code : 'SERVER_ERROR';
      const safeMessage = redactCjSecrets(
        err instanceof Error ? err.message : 'Unable to fetch CJ product variants.'
      );
      lastProductApiError = safeMessage;
      const httpStatus =
        code === 'NOT_CONFIGURED'
          ? 503
          : code === 'INVALID_CREDENTIALS'
            ? 401
            : code === 'RATE_LIMITED'
              ? 429
              : code === 'INVALID_RESPONSE'
                ? 502
                : 500;
      res.status(httpStatus).json({
        errorCode: code,
        error: safeMessage,
        sourceEndpoint: CJ_ENDPOINTS.queryVariants,
      });
    } finally {
      inFlightVariantRequests.delete(cacheKey);
    }
  });

  // Shared cost-controlled executor for Phase 5D CJ inventory endpoints (10 pts/uncached call)
  const handleCjInventoryRequest = async (params: {
    res: Response;
    cacheKey: string;
    sourceEndpoint: string;
    forceRefresh: boolean;
    lowStockThreshold: number;
    fetcher: (accessToken: string) => Promise<CjInventorySnapshotNormalized>;
  }): Promise<void> => {
    const { res, cacheKey, sourceEndpoint, forceRefresh, lowStockThreshold, fetcher } = params;
    const nowMs = Date.now();
    const cached = cachedCjInventory.get(cacheKey);

    const recomputeStatusWithThreshold = (data: CjInventorySnapshotNormalized): CjInventorySnapshotNormalized => ({
      ...data,
      lowStockThreshold,
      inventoryStatus: evaluateCjInventoryStatus({
        verifiedStock: data.verifiedStockTotal,
        lastSyncedAtIso: data.lastSyncedAtIso,
        lowStockThreshold,
        hasData: data.warehouses.length > 0,
      }),
    });

    if (!forceRefresh && cached && nowMs - cached.fetchedAtMs < INVENTORY_CACHE_TTL_MS) {
      res.json({
        sourceEndpoint,
        fetchedAtIso: cached.fetchedAtIso,
        cached: true,
        deduplicated: false,
        apiPointsUsedThisRequest: 0,
        sessionApiPointsConsumed,
        inventory: recomputeStatusWithThreshold(cached.data),
      });
      return;
    }

    const existingInFlight = inFlightInventoryRequests.get(cacheKey);
    if (existingInFlight) {
      try {
        const shared = await existingInFlight;
        res.json({
          sourceEndpoint,
          fetchedAtIso: shared.fetchedAtIso,
          cached: false,
          deduplicated: true,
          apiPointsUsedThisRequest: 0,
          sessionApiPointsConsumed,
          inventory: recomputeStatusWithThreshold(shared.data),
        });
        return;
      } catch (err) {
        const code = err instanceof SupplierIntegrationError ? err.code : 'SERVER_ERROR';
        const httpStatus =
          code === 'NOT_CONFIGURED'
            ? 503
            : code === 'INVALID_CREDENTIALS'
              ? 401
              : code === 'RATE_LIMITED'
                ? 429
                : code === 'INVALID_RESPONSE'
                  ? 502
                  : 500;
        res.status(httpStatus).json({
          errorCode: code,
          inventoryStatus: 'UNKNOWN',
          error: redactCjSecrets(err instanceof Error ? err.message : 'Unable to fetch CJ inventory.'),
          sourceEndpoint,
        });
        return;
      }
    }

    const requestPromise = (async () => {
      const token = await getValidServerCjAccessToken();
      await waitForCjRateLimitSlot();
      const data = await fetcher(token.accessToken);
      const fetchedAtMs = Date.now();
      const fetchedAtIso = new Date(fetchedAtMs).toISOString();
      sessionApiPointsConsumed += CJ_STOCK_POINTS_PER_REQUEST;

      if (cachedCjInventory.size >= 80) {
        const oldestKey = cachedCjInventory.keys().next().value;
        if (oldestKey) cachedCjInventory.delete(oldestKey);
      }
      cachedCjInventory.set(cacheKey, { fetchedAtMs, fetchedAtIso, data });
      return { fetchedAtIso, data };
    })();

    inFlightInventoryRequests.set(cacheKey, requestPromise);
    try {
      const result = await requestPromise;
      lastProductApiError = '';
      res.json({
        sourceEndpoint,
        fetchedAtIso: result.fetchedAtIso,
        cached: false,
        deduplicated: false,
        apiPointsUsedThisRequest: CJ_STOCK_POINTS_PER_REQUEST,
        sessionApiPointsConsumed,
        inventory: recomputeStatusWithThreshold(result.data),
      });
    } catch (err) {
      const code = err instanceof SupplierIntegrationError ? err.code : 'SERVER_ERROR';
      const safeMessage = redactCjSecrets(
        err instanceof Error ? err.message : 'Unable to fetch CJ inventory.'
      );
      lastProductApiError = safeMessage;
      const httpStatus =
        code === 'NOT_CONFIGURED'
          ? 503
          : code === 'INVALID_CREDENTIALS'
            ? 401
            : code === 'RATE_LIMITED'
              ? 429
              : code === 'INVALID_RESPONSE'
                ? 502
                : 500;
      res.status(httpStatus).json({
        errorCode: code,
        // Never represent API errors as zero inventory
        inventoryStatus: 'UNKNOWN',
        error: safeMessage,
        sourceEndpoint,
      });
    } finally {
      inFlightInventoryRequests.delete(cacheKey);
    }
  };

  // Phase 5D-A: Admin-only CJ inventory by Product ID (GET /product/stock/getInventoryByPid)
  app.get('/api/cj/products/:productId/inventory', verifyAdminBearer, async (req: Request, res: Response) => {
    if (!assertLiveProductApisEnabled(res, CJ_ENDPOINTS.getInventoryByPid)) return;
    const idCheck = validateCjProductId(req.params.productId);
    if (!idCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        inventoryStatus: 'UNKNOWN',
        error: idCheck.error,
        sourceEndpoint: CJ_ENDPOINTS.getInventoryByPid,
      });
      return;
    }
    const lowStockThreshold = clampLowStockThreshold(req.query.lowStockThreshold);
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    await handleCjInventoryRequest({
      res,
      cacheKey: `pid:${idCheck.productId}`,
      sourceEndpoint: CJ_ENDPOINTS.getInventoryByPid,
      forceRefresh,
      lowStockThreshold,
      fetcher: (accessToken) =>
        fetchCjInventoryByPidNormalized({
          accessToken,
          productId: idCheck.productId,
          lowStockThreshold,
        }),
    });
  });

  // Phase 5D-B: Admin-only CJ inventory by Variant ID (GET /product/stock/queryByVid)
  app.get('/api/cj/variants/:variantId/inventory', verifyAdminBearer, async (req: Request, res: Response) => {
    if (!assertLiveProductApisEnabled(res, CJ_ENDPOINTS.queryStockByVid)) return;
    const idCheck = validateCjProductId(req.params.variantId);
    if (!idCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        inventoryStatus: 'UNKNOWN',
        error: idCheck.error,
        sourceEndpoint: CJ_ENDPOINTS.queryStockByVid,
      });
      return;
    }
    const lowStockThreshold = clampLowStockThreshold(req.query.lowStockThreshold);
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const productIdHint =
      typeof req.query.productId === 'string' && validateCjProductId(req.query.productId).ok
        ? req.query.productId.trim()
        : null;
    const skuHint =
      typeof req.query.sku === 'string' && validateCjSku(req.query.sku).ok
        ? req.query.sku.trim()
        : null;

    await handleCjInventoryRequest({
      res,
      cacheKey: `vid:${idCheck.productId}`,
      sourceEndpoint: CJ_ENDPOINTS.queryStockByVid,
      forceRefresh,
      lowStockThreshold,
      fetcher: (accessToken) =>
        fetchCjInventoryByVidNormalized({
          accessToken,
          variantId: idCheck.productId,
          productIdHint,
          skuHint,
          lowStockThreshold,
        }),
    });
  });

  // Phase 5D-C: Admin-only CJ inventory by SKU (GET /product/stock/queryBySku)
  app.get('/api/cj/inventory/by-sku/:sku', verifyAdminBearer, async (req: Request, res: Response) => {
    if (!assertLiveProductApisEnabled(res, CJ_ENDPOINTS.queryStockBySku)) return;
    const skuCheck = validateCjSku(req.params.sku);
    if (!skuCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        inventoryStatus: 'UNKNOWN',
        error: skuCheck.error,
        sourceEndpoint: CJ_ENDPOINTS.queryStockBySku,
      });
      return;
    }
    const lowStockThreshold = clampLowStockThreshold(req.query.lowStockThreshold);
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const productIdHint =
      typeof req.query.productId === 'string' && validateCjProductId(req.query.productId).ok
        ? req.query.productId.trim()
        : null;

    await handleCjInventoryRequest({
      res,
      cacheKey: `sku:${skuCheck.sku.toUpperCase()}`,
      sourceEndpoint: CJ_ENDPOINTS.queryStockBySku,
      forceRefresh,
      lowStockThreshold,
      fetcher: (accessToken) =>
        fetchCjInventoryBySkuNormalized({
          accessToken,
          sku: skuCheck.sku,
          productIdHint,
          lowStockThreshold,
        }),
    });
  });

  // Shared cost-controlled executor for Phase 5E CJ India shipping & freight endpoints
  const handleCjShippingRequest = async (params: {
    res: Response;
    cacheKey: string;
    sourceEndpoint: string;
    forceRefresh: boolean;
    fetcher: (accessToken: string) => Promise<unknown>;
  }): Promise<void> => {
    const { res, cacheKey, sourceEndpoint, forceRefresh, fetcher } = params;
    const nowMs = Date.now();
    const cached = cachedCjShipping.get(cacheKey);

    if (!forceRefresh && cached && nowMs - cached.fetchedAtMs < SHIPPING_CACHE_TTL_MS) {
      res.json({
        sourceEndpoint,
        fetchedAtIso: cached.fetchedAtIso,
        cached: true,
        deduplicated: false,
        apiPointsUsedThisRequest: 0,
        sessionApiPointsConsumed,
        data: cached.data,
      });
      return;
    }

    const existingInFlight = inFlightShippingRequests.get(cacheKey);
    if (existingInFlight) {
      try {
        const shared = await existingInFlight;
        res.json({
          sourceEndpoint,
          fetchedAtIso: shared.fetchedAtIso,
          cached: false,
          deduplicated: true,
          apiPointsUsedThisRequest: 0,
          sessionApiPointsConsumed,
          data: shared.data,
        });
        return;
      } catch (err) {
        const code = err instanceof SupplierIntegrationError ? err.code : 'SERVER_ERROR';
        const httpStatus =
          code === 'NOT_CONFIGURED'
            ? 503
            : code === 'INVALID_CREDENTIALS'
              ? 401
              : code === 'RATE_LIMITED'
                ? 429
                : code === 'INVALID_RESPONSE'
                  ? 502
                  : 500;
        res.status(httpStatus).json({
          errorCode: code,
          verificationStatus: 'SHIPPING_UNKNOWN',
          error: redactCjSecrets(err instanceof Error ? err.message : 'Unable to query CJ shipping.'),
          sourceEndpoint,
        });
        return;
      }
    }

    const requestPromise = (async () => {
      const token = await getValidServerCjAccessToken();
      await waitForCjRateLimitSlot();
      const data = await fetcher(token.accessToken);
      const fetchedAtMs = Date.now();
      const fetchedAtIso = new Date(fetchedAtMs).toISOString();
      sessionApiPointsConsumed += CJ_SHIPPING_POINTS_PER_REQUEST;

      if (cachedCjShipping.size >= 80) {
        const oldestKey = cachedCjShipping.keys().next().value;
        if (oldestKey) cachedCjShipping.delete(oldestKey);
      }
      cachedCjShipping.set(cacheKey, { fetchedAtMs, fetchedAtIso, data });
      return { fetchedAtIso, data };
    })();

    inFlightShippingRequests.set(cacheKey, requestPromise);
    try {
      const result = await requestPromise;
      res.json({
        sourceEndpoint,
        fetchedAtIso: result.fetchedAtIso,
        cached: false,
        deduplicated: false,
        apiPointsUsedThisRequest: CJ_SHIPPING_POINTS_PER_REQUEST,
        sessionApiPointsConsumed,
        data: result.data,
      });
    } catch (err) {
      const code = err instanceof SupplierIntegrationError ? err.code : 'SERVER_ERROR';
      const safeMessage = redactCjSecrets(
        err instanceof Error ? err.message : 'Unable to query CJ shipping.'
      );
      const httpStatus =
        code === 'NOT_CONFIGURED'
          ? 503
          : code === 'INVALID_CREDENTIALS'
            ? 401
            : code === 'RATE_LIMITED'
              ? 429
              : code === 'INVALID_RESPONSE'
                ? 502
                : 500;
      res.status(httpStatus).json({
        errorCode: code,
        verificationStatus: 'SHIPPING_UNKNOWN',
        error: safeMessage,
        sourceEndpoint,
      });
    } finally {
      inFlightShippingRequests.delete(cacheKey);
    }
  };

  // Phase 5E-1: Available shipping methods by SKU + verified origin country -> IN
  app.post('/api/cj/shipping/available-logistics', verifyAdminBearer, async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const skuCheck = validateCjSku(body.sku);
    if (!skuCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        verificationStatus: 'SHIPPING_UNKNOWN',
        error: skuCheck.error,
        sourceEndpoint: CJ_ENDPOINTS.getAvailableLogistics,
      });
      return;
    }
    const origCheck = validateCountryIso2(body.startCountryCode, 'startCountryCode');
    if (!origCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        verificationStatus: 'SHIPPING_UNKNOWN',
        error: `${origCheck.error} Provide verified warehouse origin country.`,
        sourceEndpoint: CJ_ENDPOINTS.getAvailableLogistics,
      });
      return;
    }
    const destCheck = validateCountryIso2(body.destCountryCode ?? CJ_INDIA_COUNTRY_CODE, 'destCountryCode');
    if (!destCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        verificationStatus: 'SHIPPING_UNKNOWN',
        error: destCheck.error,
        sourceEndpoint: CJ_ENDPOINTS.getAvailableLogistics,
      });
      return;
    }
    const forceRefresh = body.refresh === true || body.refresh === '1';

    await handleCjShippingRequest({
      res,
      cacheKey: `avail:${skuCheck.sku.toUpperCase()}:${origCheck.code}:${destCheck.code}`,
      sourceEndpoint: CJ_ENDPOINTS.getAvailableLogistics,
      forceRefresh,
      fetcher: (accessToken) =>
        fetchCjAvailableLogisticsNormalized({
          accessToken,
          sku: skuCheck.sku,
          startCountryCode: origCheck.code,
          destCountryCode: destCheck.code,
        }),
    });
  });

  // Phase 5E-2: Check reachable countries for an exact logisticsName returned by getAvailableLogistics
  app.post('/api/cj/shipping/reachable-country', verifyAdminBearer, async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const skuCheck = validateCjSku(body.sku);
    if (!skuCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        verificationStatus: 'SHIPPING_UNKNOWN',
        error: skuCheck.error,
        sourceEndpoint: CJ_ENDPOINTS.getReachableCountry,
      });
      return;
    }
    const logCheck = validateLogisticsName(body.logisticsName);
    if (!logCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        verificationStatus: 'SHIPPING_UNKNOWN',
        error: logCheck.error,
        sourceEndpoint: CJ_ENDPOINTS.getReachableCountry,
      });
      return;
    }
    const origCheck = validateCountryIso2(body.startCountryCode, 'startCountryCode');
    if (!origCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        verificationStatus: 'SHIPPING_UNKNOWN',
        error: `${origCheck.error} Provide verified warehouse origin country.`,
        sourceEndpoint: CJ_ENDPOINTS.getReachableCountry,
      });
      return;
    }
    const destCheck = validateCountryIso2(body.destCountryCode ?? CJ_INDIA_COUNTRY_CODE, 'destCountryCode');
    if (!destCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        verificationStatus: 'SHIPPING_UNKNOWN',
        error: destCheck.error,
        sourceEndpoint: CJ_ENDPOINTS.getReachableCountry,
      });
      return;
    }
    const forceRefresh = body.refresh === true || body.refresh === '1';

    await handleCjShippingRequest({
      res,
      cacheKey: `reach:${skuCheck.sku.toUpperCase()}:${origCheck.code}:${destCheck.code}:${logCheck.logisticsName}`,
      sourceEndpoint: CJ_ENDPOINTS.getReachableCountry,
      forceRefresh,
      fetcher: (accessToken) =>
        fetchCjReachableCountriesNormalized({
          accessToken,
          sku: skuCheck.sku,
          logisticsName: logCheck.logisticsName,
          startCountryCode: origCheck.code,
          destCountryCode: destCheck.code,
        }),
    });
  });

  // Phase 5E-3: Freight calculation via POST /logistic/freightCalculate
  app.post('/api/cj/shipping/freight-calculate', verifyAdminBearer, async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const origCheck = validateCountryIso2(body.startCountryCode, 'startCountryCode');
    if (!origCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        verificationStatus: 'SHIPPING_UNKNOWN',
        error: `${origCheck.error} Provide verified warehouse origin country.`,
        sourceEndpoint: CJ_ENDPOINTS.freightCalculate,
      });
      return;
    }
    const destCheck = validateCountryIso2(body.endCountryCode ?? CJ_INDIA_COUNTRY_CODE, 'endCountryCode');
    if (!destCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        verificationStatus: 'SHIPPING_UNKNOWN',
        error: destCheck.error,
        sourceEndpoint: CJ_ENDPOINTS.freightCalculate,
      });
      return;
    }
    const vidCheck = validateCjProductId(body.variantId);
    if (!vidCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        verificationStatus: 'SHIPPING_UNKNOWN',
        error: 'Valid CJ variantId (vid) is required for freightCalculate.',
        sourceEndpoint: CJ_ENDPOINTS.freightCalculate,
      });
      return;
    }
    const qtyCheck = validatePositiveQuantity(body.quantity);
    if (!qtyCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        verificationStatus: 'SHIPPING_UNKNOWN',
        error: qtyCheck.error,
        sourceEndpoint: CJ_ENDPOINTS.freightCalculate,
      });
      return;
    }
    const pinCheck = validateOptionalIndianPincode(body.pincode ?? body.zip);
    if (!pinCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        verificationStatus: 'PINCODE_NOT_VERIFIED',
        error: pinCheck.error,
        sourceEndpoint: CJ_ENDPOINTS.freightCalculate,
      });
      return;
    }
    const skuHint =
      typeof body.sku === 'string' && validateCjSku(body.sku).ok ? body.sku.trim() : null;
    const forceRefresh = body.refresh === true || body.refresh === '1';

    await handleCjShippingRequest({
      res,
      cacheKey: `freight:${origCheck.code}:${destCheck.code}:${vidCheck.productId}:${qtyCheck.quantity}:${pinCheck.pincode || 'all'}`,
      sourceEndpoint: CJ_ENDPOINTS.freightCalculate,
      forceRefresh,
      fetcher: (accessToken) =>
        fetchCjFreightCalculateNormalized({
          accessToken,
          startCountryCode: origCheck.code,
          endCountryCode: destCheck.code,
          variantId: vidCheck.productId,
          sku: skuHint,
          quantity: qtyCheck.quantity,
          pincode: pinCheck.pincode,
        }),
    });
  });

  // Phase 5E-4: Detailed freight calculation via POST /logistic/freightCalculateTip
  // Never invents missing weight, origin country, SKU, or dimensions — returns SHIPPING_UNKNOWN cleanly.
  app.post('/api/cj/shipping/freight-calculate-tip', verifyAdminBearer, async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const tipCheck = validateCjFreightTipInput(body);
    if (!tipCheck.ok) {
      res.status(400).json({
        errorCode: 'MISSING_REQUIRED_FIELDS',
        verificationStatus: 'SHIPPING_UNKNOWN',
        missingFields: tipCheck.missingFields,
        error: tipCheck.error,
        sourceEndpoint: CJ_ENDPOINTS.freightCalculateTip,
      });
      return;
    }
    const vidHint =
      typeof body.variantId === 'string' && validateCjProductId(body.variantId).ok
        ? body.variantId.trim()
        : '';
    const forceRefresh = body.refresh === true || body.refresh === '1';
    const dto = tipCheck.payload;

    await handleCjShippingRequest({
      res,
      cacheKey: `tip:${dto.srcAreaCode}:${dto.destAreaCode}:${dto.weight}:${dto.quantity}:${dto.sku || 'nosku'}:${dto.zip || 'all'}:${dto.productProp}`,
      sourceEndpoint: CJ_ENDPOINTS.freightCalculateTip,
      forceRefresh,
      fetcher: (accessToken) =>
        fetchCjFreightCalculateTipNormalized({
          accessToken,
          reqDto: dto,
          variantIdHint: vidHint,
        }),
    });
  });

  // Phase 5F-1: Admin-only one-click CJ product import fetcher (server-side details + variants bundle)
  // Reuses existing server caches & rate limiter; never exposes CJ_API_KEY or tokens.
  // Does NOT publish products, submit orders, or set SKART sellingPrice.
  app.post('/api/cj/products/:productId/import', verifyAdminBearer, async (req: Request, res: Response) => {
    if (!assertLiveProductApisEnabled(res, CJ_ENDPOINTS.productDetailQuery)) return;
    const idCheck = validateCjProductId(req.params.productId);
    if (!idCheck.ok) {
      res.status(400).json({
        errorCode: 'INVALID_PARAMETERS',
        importStatus: 'IMPORT_FAILED',
        error: idCheck.error,
        sourceEndpoint: CJ_ENDPOINTS.productDetailQuery,
      });
      return;
    }

    const productId = idCheck.productId;
    const forceRefresh = req.query.refresh === '1' || req.body?.refresh === true;
    const productSkuHint =
      typeof req.body?.productSku === 'string' && validateCjSku(req.body.productSku).ok
        ? req.body.productSku.trim()
        : undefined;
    const warnings: string[] = [];

    try {
      const nowMs = Date.now();
      let detail: CjProductDetailNormalized;
      let detailCached = false;
      let fetchedAtIso = new Date(nowMs).toISOString();

      const cachedDetail = cachedCjProductDetails.get(productId);
      if (!forceRefresh && cachedDetail && nowMs - cachedDetail.fetchedAtMs < PRODUCT_DETAIL_CACHE_TTL_MS) {
        detail = cachedDetail.data;
        fetchedAtIso = cachedDetail.fetchedAtIso;
        detailCached = true;
      } else {
        const token = await getValidServerCjAccessToken();
        await waitForCjRateLimitSlot();
        detail = await fetchCjProductDetailQueryNormalized({
          accessToken: token.accessToken,
          productId,
          mappedSkartCategoryId: null,
        });
        const doneMs = Date.now();
        fetchedAtIso = new Date(doneMs).toISOString();
        if (cachedCjProductDetails.size >= 60) {
          const oldestKey = cachedCjProductDetails.keys().next().value;
          if (oldestKey) cachedCjProductDetails.delete(oldestKey);
        }
        cachedCjProductDetails.set(productId, { fetchedAtMs: doneMs, fetchedAtIso, data: detail });
      }

      // Fetch variants from /product/variant/query ONLY if detail response had no embedded variants
      let rawVariants: CjNormalizedVariant[] = Array.isArray(detail.variants) ? detail.variants : [];
      let variantsSource: 'embedded_detail' | 'variant_query' | 'variant_query_cache' | 'none' =
        rawVariants.length > 0 ? 'embedded_detail' : 'none';

      if (rawVariants.length === 0) {
        const varQuery = {
          pid: productId,
          ...(productSkuHint || detail.productSku ? { productSku: (productSkuHint || detail.productSku)! } : {}),
        };
        const varCacheKey = buildCjVariantCacheKey(varQuery);
        const cachedVar = cachedCjVariants.get(varCacheKey);
        if (!forceRefresh && cachedVar && Date.now() - cachedVar.fetchedAtMs < PRODUCT_DETAIL_CACHE_TTL_MS) {
          rawVariants = cachedVar.variants;
          variantsSource = 'variant_query_cache';
        } else {
          try {
            const token = await getValidServerCjAccessToken();
            await waitForCjRateLimitSlot();
            const fetchedVars = await fetchCjProductVariantsNormalized({
              accessToken: token.accessToken,
              query: varQuery,
            });
            const varDoneMs = Date.now();
            if (cachedCjVariants.size >= 60) {
              const oldestKey = cachedCjVariants.keys().next().value;
              if (oldestKey) cachedCjVariants.delete(oldestKey);
            }
            cachedCjVariants.set(varCacheKey, {
              fetchedAtMs: varDoneMs,
              fetchedAtIso: new Date(varDoneMs).toISOString(),
              variants: fetchedVars,
            });
            rawVariants = fetchedVars;
            variantsSource = fetchedVars.length > 0 ? 'variant_query' : 'none';
          } catch (varErr) {
            warnings.push(
              `Variant query failed (${redactCjSecrets(varErr instanceof Error ? varErr.message : 'unknown error')}). Product imported for admin review.`
            );
          }
        }
      }

      // Deduplicate variants by vid
      const seenVids = new Set<string>();
      const variants: CjNormalizedVariant[] = [];
      for (const v of rawVariants) {
        const vid = (v.vid ?? '').trim();
        if (!vid || seenVids.has(vid)) continue;
        seenVids.add(vid);
        variants.push({ ...v, vid });
      }

      const sourceImageUrls = Array.from(
        new Set(
          [
            detail.mainImage,
            ...(Array.isArray(detail.imageGallery) ? detail.imageGallery : []),
            ...variants.map((v) => v.variantImage),
          ]
            .map((u) => (typeof u === 'string' ? u.trim() : ''))
            .filter((u) => /^https:\/\//i.test(u))
        )
      ).slice(0, 20);

      res.json({
        sourceEndpoint: CJ_ENDPOINTS.productDetailQuery,
        fetchedAtIso,
        cached: detailCached,
        variantsSource,
        product: detail,
        variants,
        sourceImageUrls,
        warnings,
      });
    } catch (err) {
      const code = err instanceof SupplierIntegrationError ? err.code : 'SERVER_ERROR';
      const safeMessage = redactCjSecrets(
        err instanceof Error ? err.message : 'Unable to fetch CJ product bundle for import.'
      );
      const httpStatus =
        code === 'NOT_CONFIGURED'
          ? 503
          : code === 'INVALID_CREDENTIALS'
            ? 401
            : code === 'RATE_LIMITED'
              ? 429
              : code === 'INVALID_RESPONSE'
                ? 502
                : 500;
      res.status(httpStatus).json({
        errorCode: code,
        importStatus: 'IMPORT_FAILED',
        error: safeMessage,
        sourceEndpoint: CJ_ENDPOINTS.productDetailQuery,
      });
    }
  });

  // Phase 5F-2: SSRF-safe admin-only image proxy for uploading CJ CDN images to Firebase Storage
  app.post('/api/cj/image-proxy', verifyAdminBearer, async (req: Request, res: Response) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!isAllowedCjImageUrl(rawUrl)) {
      res.status(400).json({
        errorCode: 'DISALLOWED_IMAGE_URL',
        error: 'Only HTTPS images from allowlisted CJdropshipping CDN hosts are permitted.',
      });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const MAX_BYTES = 5 * 1024 * 1024;
    try {
      const upstream = await fetch(rawUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
      });
      if (upstream.status >= 300 && upstream.status < 400) {
        res.status(502).json({
          errorCode: 'IMAGE_REDIRECT_BLOCKED',
          error: 'Image redirect was blocked for security. Original source URL will be preserved.',
        });
        return;
      }
      if (!upstream.ok) {
        res.status(502).json({
          errorCode: 'IMAGE_FETCH_FAILED',
          error: `Supplier image host returned HTTP ${upstream.status}.`,
        });
        return;
      }
      const contentType = (upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!/^image\/(jpeg|jpg|png|webp|avif)$/.test(contentType)) {
        res.status(415).json({
          errorCode: 'INVALID_IMAGE_TYPE',
          error: `Unsupported image content type: ${contentType || 'unknown'}.`,
        });
        return;
      }
      const contentLengthHeader = Number(upstream.headers.get('content-length') || 0);
      if (contentLengthHeader > MAX_BYTES) {
        res.status(413).json({
          errorCode: 'IMAGE_TOO_LARGE',
          error: 'Image exceeds the 5 MB Storage upload limit.',
        });
        return;
      }
      const arrayBuf = await upstream.arrayBuffer();
      if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > MAX_BYTES) {
        res.status(413).json({
          errorCode: 'IMAGE_TOO_LARGE',
          error: 'Downloaded image is empty or exceeds 5 MB.',
        });
        return;
      }

      res.setHeader('Content-Type', contentType === 'image/jpg' ? 'image/jpeg' : contentType);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(Buffer.from(arrayBuf));
    } catch (err) {
      const msg = err instanceof Error && err.name === 'AbortError'
        ? 'Image download timed out.'
        : 'Unable to download supplier image.';
      res.status(502).json({ errorCode: 'IMAGE_FETCH_FAILED', error: msg });
    } finally {
      clearTimeout(timer);
    }
  });

  // Unmatched /api routes return JSON 404 (never fall through to SPA HTML)
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get(/.*/, (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SKART server listening on http://localhost:${PORT}`);
  });
}

void startServer();
