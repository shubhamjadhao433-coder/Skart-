import { httpsCallable } from 'firebase/functions';
import { auth, functions } from '../lib/firebase';

/**
 * Single environment-aware CJdropshipping backend transport (Phase 5G).
 *
 * - DEVELOPMENT (`import.meta.env.DEV`): calls local Express `/api/cj/*` server for fast testing.
 * - PRODUCTION (`import.meta.env.PROD`): calls deployed Firebase Cloud Functions (`asia-south1`)
 *   unless explicitly overridden with `VITE_USE_EXPRESS_CJ_BACKEND=true`.
 *
 * Keeps a single authoritative production backend (Firebase Cloud Functions) and avoids
 * maintaining two competing production backends.
 */
export type CjBackendMode = 'cloud_functions' | 'express_dev';

export function getCjBackendMode(): CjBackendMode {
  const forceFunctions = import.meta.env?.VITE_USE_CLOUD_FUNCTIONS === 'true';
  if (forceFunctions) return 'cloud_functions';
  return 'express_dev';
}

export function getCjBackendLabel(): string {
  return getCjBackendMode() === 'cloud_functions'
    ? 'Firebase Cloud Functions (asia-south1)'
    : 'Express Backend (/api/cj)';
}

/**
 * Invokes a CJ Cloud Function when running in production mode, or falls back to
 * the local Express route in development mode. Returns parsed JSON data on success
 * and throws a sanitized Error on failure.
 */
export async function invokeCjBackend<TOutput>(params: {
  functionName:
    | 'cjGetStatusAdmin'
    | 'cjTestAuthAdmin'
    | 'cjGetCategoriesAdmin'
    | 'cjListProductsAdmin'
    | 'cjGetProductDetailsAdmin'
    | 'cjGetProductVariantsAdmin'
    | 'cjGetInventoryAdmin'
    | 'cjGetAvailableLogisticsAdmin'
    | 'cjGetReachableCountriesAdmin'
    | 'cjCalculateFreightAdmin'
    | 'cjCalculateFreightTipAdmin'
    | 'cjImportProductAdmin'
    | 'cjImageProxyAdmin'
    | 'cjRunDiscoveryDiagnosticAdmin';
  functionData?: Record<string, unknown>;
  expressPath: string;
  expressMethod?: 'GET' | 'POST';
  expressBody?: Record<string, unknown>;
  idToken?: string;
}): Promise<TOutput> {
  if (getCjBackendMode() === 'cloud_functions') {
    const fn = httpsCallable<Record<string, unknown> | undefined, TOutput>(
      functions,
      params.functionName
    );
    const res = await fn(params.functionData);
    return res.data;
  }

  const token = params.idToken ?? (await auth.currentUser?.getIdToken());
  if (!token) {
    throw new Error('Verified admin sign-in required.');
  }

  const method = params.expressMethod ?? 'GET';
  const res = await fetch(params.expressPath, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(method === 'POST' && params.expressBody
      ? { body: JSON.stringify(params.expressBody) }
      : {}),
  });

  const payload = (await res.json().catch(() => ({}))) as TOutput & {
    error?: string;
    message?: string;
  };
  if (!res.ok) {
    throw new Error(payload.error || payload.message || `Request failed (HTTP ${res.status}).`);
  }
  return payload;
}

/**
 * Fetches an allowlisted CJ CDN image through either Cloud Functions (`cjImageProxyAdmin`)
 * in production or Express (`/api/cj/image-proxy`) in development.
 */
export async function fetchCjImageViaProxy(params: {
  url: string;
  idToken: string;
}): Promise<Blob> {
  if (getCjBackendMode() === 'cloud_functions') {
    const res = await invokeCjBackend<{ contentType: string; base64: string; bytes: number }>({
      functionName: 'cjImageProxyAdmin',
      functionData: { url: params.url },
      expressPath: '/api/cj/image-proxy',
    });
    const binary = atob(res.base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: res.contentType });
  }

  const proxyRes = await fetch('/api/cj/image-proxy', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
    },
    body: JSON.stringify({ url: params.url }),
  });
  if (!proxyRes.ok) {
    const errPayload = (await proxyRes.json().catch(() => ({}))) as {
      error?: string;
      message?: string;
      errorCode?: string;
    };
    const detail = errPayload.error || errPayload.message || `Proxy HTTP ${proxyRes.status}`;
    const msg = errPayload.errorCode ? `${detail} (${errPayload.errorCode})` : detail;
    throw new Error(msg);
  }
  return proxyRes.blob();
}
