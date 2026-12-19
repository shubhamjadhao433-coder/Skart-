/**
 * Pure diagnostic & status evaluator for CJdropshipping live product APIs.
 *
 * Strictly separates:
 *  - Server configuration validity (`CJ_API_KEY` presence, feature flags)
 *  - Authentication status (`Authentication Connected` vs `Configuration Missing` vs `API Request Failed`)
 *  - Live Product APIs readiness (`Live Product APIs Ready` vs `Live Product APIs Disabled` vs `Configuration Missing` vs `API Request Failed`)
 *
 * Never stores, accepts, or exposes raw API keys or tokens.
 */

export type CjAuthStatusMessage =
  | 'Authentication Connected'
  | 'Configuration Missing'
  | 'API Request Failed';

export type CjLiveProductApiStatusMessage =
  | 'Live Product APIs Ready'
  | 'Live Product APIs Disabled'
  | 'Configuration Missing'
  | 'API Request Failed';

export interface CjEndpointCheckItem {
  key: 'auth' | 'categories' | 'productListing' | 'productDetails' | 'variants' | 'inventory';
  label: string;
  cjEndpoint: string;
  backendRoute: string;
  cloudFunction: string;
  configured: boolean;
  ready: boolean;
}

export interface CjLiveDiagnosticsSnapshot {
  status: 'Connected' | 'Authentication Failed' | 'Not Configured';
  authStatusLabel: CjAuthStatusMessage;
  liveProductApisStatusLabel: CjLiveProductApiStatusMessage;
  liveProductApisEnabled: boolean;
  hasCjApiKey: boolean;
  featureFlags: {
    enableCjLiveProductApis: boolean;
    enableCjWebhooks: boolean;
    enableAutoOrderSubmit: false;
    enableAutoPublish: false;
  };
  endpointsConfigured: CjEndpointCheckItem[];
  reason: string;
  checkedAtIso: string;
  tokenExpiresAtIso?: string;
}

export interface EvaluateCjLiveDiagnosticsInput {
  hasCjApiKey: boolean;
  /** True only when live product APIs are not disabled by feature flag. */
  liveProductApisFeatureEnabled: boolean;
  enableCjWebhooks?: boolean;
  authState: 'not_tested' | 'connected' | 'failed' | 'not_configured';
  lastAuthError?: string | null;
  lastProductApiError?: string | null;
  checkedAtIso?: string;
  tokenExpiresAtIso?: string;
}

export const CJ_REQUIRED_LIVE_ENDPOINTS: ReadonlyArray<
  Omit<CjEndpointCheckItem, 'configured' | 'ready'>
> = [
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
] as const;

/**
 * Evaluates server-side env feature flags for CJ Live Product APIs.
 * Live product APIs are enabled ONLY when:
 *  - `CJ_API_KEY` is present and non-empty
 *  - `DISABLE_CJ_LIVE_APIS !== 'true'`
 *  - `ENABLE_CJ_LIVE_PRODUCT_APIS !== 'false'`
 *  - `ENABLE_CJ_INTEGRATION !== 'false'`
 */
export function resolveCjFeatureFlags(
  env: Record<string, string | undefined>
): {
  hasCjApiKey: boolean;
  liveProductApisFeatureEnabled: boolean;
  liveProductApisEnabled: boolean;
  enableCjWebhooks: boolean;
  disableReason: string | null;
} {
  const apiKey = typeof env.CJ_API_KEY === 'string' ? env.CJ_API_KEY.trim() : '';
  const hasCjApiKey = apiKey.length > 0;
  const explicitlyDisabled =
    env.DISABLE_CJ_LIVE_APIS === 'true' ||
    env.ENABLE_CJ_LIVE_PRODUCT_APIS === 'false' ||
    env.ENABLE_CJ_INTEGRATION === 'false';
  const liveProductApisFeatureEnabled = !explicitlyDisabled;
  const liveProductApisEnabled = hasCjApiKey && liveProductApisFeatureEnabled;
  const enableCjWebhooks = env.ENABLE_CJ_WEBHOOKS === 'true';

  let disableReason: string | null = null;
  if (!hasCjApiKey) {
    disableReason = 'CJ_API_KEY is not configured in server environment secrets.';
  } else if (explicitlyDisabled) {
    disableReason =
      'Live product APIs are explicitly disabled by server feature flag (ENABLE_CJ_LIVE_PRODUCT_APIS=false or DISABLE_CJ_LIVE_APIS=true).';
  }

  return {
    hasCjApiKey,
    liveProductApisFeatureEnabled,
    liveProductApisEnabled,
    enableCjWebhooks,
    disableReason,
  };
}

/**
 * Produces honest, unambiguous status labels distinguishing configuration,
 * authentication, feature flags, and live product API failures.
 */
export function evaluateCjLiveDiagnostics(
  input: EvaluateCjLiveDiagnosticsInput
): CjLiveDiagnosticsSnapshot {
  const checkedAtIso = input.checkedAtIso ?? '';
  const enableCjWebhooks = Boolean(input.enableCjWebhooks);

  const buildEndpoints = (ready: boolean): CjEndpointCheckItem[] =>
    CJ_REQUIRED_LIVE_ENDPOINTS.map((ep) => ({
      ...ep,
      configured: true,
      ready,
    }));

  if (!input.hasCjApiKey || input.authState === 'not_configured') {
    return {
      status: 'Not Configured',
      authStatusLabel: 'Configuration Missing',
      liveProductApisStatusLabel: 'Configuration Missing',
      liveProductApisEnabled: false,
      hasCjApiKey: false,
      featureFlags: {
        enableCjLiveProductApis: input.liveProductApisFeatureEnabled,
        enableCjWebhooks,
        enableAutoOrderSubmit: false,
        enableAutoPublish: false,
      },
      endpointsConfigured: buildEndpoints(false),
      reason:
        input.lastAuthError?.trim() ||
        'Configuration Missing: CJ_API_KEY is not configured in server secrets.',
      checkedAtIso,
      tokenExpiresAtIso: input.tokenExpiresAtIso || undefined,
    };
  }

  if (input.authState === 'failed') {
    return {
      status: 'Authentication Failed',
      authStatusLabel: 'API Request Failed',
      liveProductApisStatusLabel: 'API Request Failed',
      liveProductApisEnabled: false,
      hasCjApiKey: true,
      featureFlags: {
        enableCjLiveProductApis: input.liveProductApisFeatureEnabled,
        enableCjWebhooks,
        enableAutoOrderSubmit: false,
        enableAutoPublish: false,
      },
      endpointsConfigured: buildEndpoints(false),
      reason:
        input.lastAuthError?.trim() ||
        'API Request Failed: CJdropshipping authentication check failed.',
      checkedAtIso,
      tokenExpiresAtIso: undefined,
    };
  }

  if (!input.liveProductApisFeatureEnabled) {
    return {
      status: input.authState === 'connected' ? 'Connected' : 'Not Configured',
      authStatusLabel:
        input.authState === 'connected' ? 'Authentication Connected' : 'Configuration Missing',
      liveProductApisStatusLabel: 'Live Product APIs Disabled',
      liveProductApisEnabled: false,
      hasCjApiKey: true,
      featureFlags: {
        enableCjLiveProductApis: false,
        enableCjWebhooks,
        enableAutoOrderSubmit: false,
        enableAutoPublish: false,
      },
      endpointsConfigured: buildEndpoints(false),
      reason:
        'Live Product APIs Disabled: CJ_API_KEY is present, but live product APIs are disabled by server feature flag.',
      checkedAtIso,
      tokenExpiresAtIso: input.tokenExpiresAtIso || undefined,
    };
  }

  if (input.lastProductApiError?.trim()) {
    return {
      status: input.authState === 'connected' ? 'Connected' : 'Authentication Failed',
      authStatusLabel:
        input.authState === 'connected' ? 'Authentication Connected' : 'API Request Failed',
      liveProductApisStatusLabel: 'API Request Failed',
      liveProductApisEnabled: true,
      hasCjApiKey: true,
      featureFlags: {
        enableCjLiveProductApis: true,
        enableCjWebhooks,
        enableAutoOrderSubmit: false,
        enableAutoPublish: false,
      },
      endpointsConfigured: buildEndpoints(false),
      reason: input.lastProductApiError.trim(),
      checkedAtIso,
      tokenExpiresAtIso: input.tokenExpiresAtIso || undefined,
    };
  }

  if (input.authState === 'connected') {
    return {
      status: 'Connected',
      authStatusLabel: 'Authentication Connected',
      liveProductApisStatusLabel: 'Live Product APIs Ready',
      liveProductApisEnabled: true,
      hasCjApiKey: true,
      featureFlags: {
        enableCjLiveProductApis: true,
        enableCjWebhooks,
        enableAutoOrderSubmit: false,
        enableAutoPublish: false,
      },
      endpointsConfigured: buildEndpoints(true),
      reason:
        'Authentication Connected & Live Product APIs Ready (listing, details, variants, inventory configured).',
      checkedAtIso,
      tokenExpiresAtIso: input.tokenExpiresAtIso || undefined,
    };
  }

  // Secret present and live APIs enabled on server, awaiting first auth/discovery verification
  return {
    status: 'Not Configured',
    authStatusLabel: 'Configuration Missing',
    liveProductApisStatusLabel: 'Live Product APIs Ready',
    liveProductApisEnabled: true,
    hasCjApiKey: true,
    featureFlags: {
      enableCjLiveProductApis: true,
      enableCjWebhooks,
      enableAutoOrderSubmit: false,
      enableAutoPublish: false,
    },
    endpointsConfigured: buildEndpoints(true),
    reason:
      'CJ_API_KEY detected on server and live product endpoints are ready. Run Test CJ Connection or Discovery Test to verify live authentication.',
    checkedAtIso,
    tokenExpiresAtIso: input.tokenExpiresAtIso || undefined,
  };
}

/** Formats the top Admin header status honestly without hardcoded "Live APIs Disabled" falsehoods. */
export function formatAdminHeaderApiBadge(
  diag: Pick<
    CjLiveDiagnosticsSnapshot,
    'authStatusLabel' | 'liveProductApisStatusLabel' | 'liveProductApisEnabled'
  > | null
): {
  text: string;
  tone: 'ready' | 'warning' | 'error';
} {
  if (!diag) {
    return {
      text: 'Verified Admin Session · Checking Live APIs…',
      tone: 'warning',
    };
  }

  if (
    diag.liveProductApisStatusLabel === 'Live Product APIs Ready' &&
    diag.authStatusLabel === 'Authentication Connected'
  ) {
    return {
      text: 'Verified Admin Session · Live Product APIs Ready',
      tone: 'ready',
    };
  }

  if (diag.liveProductApisStatusLabel === 'Live Product APIs Ready') {
    return {
      text: 'Verified Admin Session · Auth Check Pending (Live APIs Configured)',
      tone: 'warning',
    };
  }

  if (diag.liveProductApisStatusLabel === 'API Request Failed') {
    return {
      text: 'Verified Admin Session · API Request Failed',
      tone: 'error',
    };
  }

  return {
    text: `Verified Admin Session · ${diag.liveProductApisStatusLabel}`,
    tone: 'warning',
  };
}

/** Safe maximum limit for the read-only live product discovery diagnostic test. */
export const DIAGNOSTIC_DISCOVERY_MAX_PRODUCTS = 5;

export function clampDiagnosticDiscoveryLimit(rawLimit: unknown): number {
  const n = Math.floor(Number(rawLimit));
  if (!Number.isFinite(n) || n < 1) return DIAGNOSTIC_DISCOVERY_MAX_PRODUCTS;
  return Math.min(DIAGNOSTIC_DISCOVERY_MAX_PRODUCTS, n);
}
