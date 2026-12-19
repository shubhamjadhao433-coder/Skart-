import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CJ_REQUIRED_LIVE_ENDPOINTS,
  DIAGNOSTIC_DISCOVERY_MAX_PRODUCTS,
  clampDiagnosticDiscoveryLimit,
  evaluateCjLiveDiagnostics,
  formatAdminHeaderApiBadge,
  resolveCjFeatureFlags,
} from './cjDiagnostics.ts';

test('resolveCjFeatureFlags detects missing CJ_API_KEY and blocks live APIs', () => {
  const flags = resolveCjFeatureFlags({});
  assert.equal(flags.hasCjApiKey, false);
  assert.equal(flags.liveProductApisFeatureEnabled, true);
  assert.equal(flags.liveProductApisEnabled, false);
  assert.ok(flags.disableReason?.includes('CJ_API_KEY'));
});

test('resolveCjFeatureFlags respects explicit disable feature flags even when CJ_API_KEY is set', () => {
  const disabled1 = resolveCjFeatureFlags({
    CJ_API_KEY: 'CJUserNum@api@sample',
    ENABLE_CJ_LIVE_PRODUCT_APIS: 'false',
  });
  assert.equal(disabled1.hasCjApiKey, true);
  assert.equal(disabled1.liveProductApisFeatureEnabled, false);
  assert.equal(disabled1.liveProductApisEnabled, false);

  const disabled2 = resolveCjFeatureFlags({
    CJ_API_KEY: 'CJUserNum@api@sample',
    DISABLE_CJ_LIVE_APIS: 'true',
  });
  assert.equal(disabled2.liveProductApisEnabled, false);

  const enabled = resolveCjFeatureFlags({
    CJ_API_KEY: 'CJUserNum@api@sample',
  });
  assert.equal(enabled.hasCjApiKey, true);
  assert.equal(enabled.liveProductApisEnabled, true);
  assert.equal(enabled.disableReason, null);
});

test('evaluateCjLiveDiagnostics cleanly distinguishes all 5 status states', () => {
  // 1. Configuration Missing
  const missing = evaluateCjLiveDiagnostics({
    hasCjApiKey: false,
    liveProductApisFeatureEnabled: true,
    authState: 'not_configured',
  });
  assert.equal(missing.authStatusLabel, 'Configuration Missing');
  assert.equal(missing.liveProductApisStatusLabel, 'Configuration Missing');
  assert.equal(missing.liveProductApisEnabled, false);

  // 2. Authentication Connected + Live Product APIs Disabled (by flag)
  const disabled = evaluateCjLiveDiagnostics({
    hasCjApiKey: true,
    liveProductApisFeatureEnabled: false,
    authState: 'connected',
  });
  assert.equal(disabled.authStatusLabel, 'Authentication Connected');
  assert.equal(disabled.liveProductApisStatusLabel, 'Live Product APIs Disabled');
  assert.equal(disabled.liveProductApisEnabled, false);

  // 3. Authentication Connected + Live Product APIs Ready
  const ready = evaluateCjLiveDiagnostics({
    hasCjApiKey: true,
    liveProductApisFeatureEnabled: true,
    authState: 'connected',
    checkedAtIso: '2026-12-19T10:00:00.000Z',
  });
  assert.equal(ready.authStatusLabel, 'Authentication Connected');
  assert.equal(ready.liveProductApisStatusLabel, 'Live Product APIs Ready');
  assert.equal(ready.liveProductApisEnabled, true);
  assert.equal(ready.endpointsConfigured.length, CJ_REQUIRED_LIVE_ENDPOINTS.length);
  assert.ok(ready.endpointsConfigured.every((e) => e.ready === true));

  // 4. API Request Failed (auth failure)
  const authFailed = evaluateCjLiveDiagnostics({
    hasCjApiKey: true,
    liveProductApisFeatureEnabled: true,
    authState: 'failed',
    lastAuthError: 'Invalid CJ API Key',
  });
  assert.equal(authFailed.authStatusLabel, 'API Request Failed');
  assert.equal(authFailed.liveProductApisStatusLabel, 'API Request Failed');
  assert.equal(authFailed.liveProductApisEnabled, false);

  // 5. Authentication Connected + Product API Request Failed
  const apiFailed = evaluateCjLiveDiagnostics({
    hasCjApiKey: true,
    liveProductApisFeatureEnabled: true,
    authState: 'connected',
    lastProductApiError: 'HTTP 429 rate limited on listV2',
  });
  assert.equal(apiFailed.authStatusLabel, 'Authentication Connected');
  assert.equal(apiFailed.liveProductApisStatusLabel, 'API Request Failed');
  assert.equal(apiFailed.reason, 'HTTP 429 rate limited on listV2');
});

test('formatAdminHeaderApiBadge reflects real server state instead of hardcoded disabled string', () => {
  assert.equal(
    formatAdminHeaderApiBadge(
      evaluateCjLiveDiagnostics({
        hasCjApiKey: true,
        liveProductApisFeatureEnabled: true,
        authState: 'connected',
      })
    ).text,
    'Verified Admin Session · Live Product APIs Ready'
  );
  assert.equal(
    formatAdminHeaderApiBadge(
      evaluateCjLiveDiagnostics({
        hasCjApiKey: false,
        liveProductApisFeatureEnabled: true,
        authState: 'not_configured',
      })
    ).text,
    'Verified Admin Session · Configuration Missing'
  );
  assert.equal(
    formatAdminHeaderApiBadge(
      evaluateCjLiveDiagnostics({
        hasCjApiKey: true,
        liveProductApisFeatureEnabled: false,
        authState: 'connected',
      })
    ).text,
    'Verified Admin Session · Live Product APIs Disabled'
  );
});

test('clampDiagnosticDiscoveryLimit strictly enforces max 5 products', () => {
  assert.equal(DIAGNOSTIC_DISCOVERY_MAX_PRODUCTS, 5);
  assert.equal(clampDiagnosticDiscoveryLimit(undefined), 5);
  assert.equal(clampDiagnosticDiscoveryLimit(0), 5);
  assert.equal(clampDiagnosticDiscoveryLimit(-3), 5);
  assert.equal(clampDiagnosticDiscoveryLimit(3), 3);
  assert.equal(clampDiagnosticDiscoveryLimit(50), 5);
});
