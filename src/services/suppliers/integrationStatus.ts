import type { SupplierAdapterKey } from '../../types/supplier';

export type IntegrationKey = SupplierAdapterKey | 'payment_gateway';

export type IntegrationState =
  | 'disabled_not_configured'
  | 'configured_inactive'
  | 'connected'
  | 'error';

export interface IntegrationStatusRecord {
  key: IntegrationKey;
  label: string;
  category: 'supplier' | 'payment';
  optional: true;
  enabled: boolean;
  configured: boolean;
  state: IntegrationState;
  badgeLabel: string;
  requiredServerSecrets: string[];
  enableFlagName: string;
  usingDemoFallback: boolean;
  reason: string;
  lastCheckedAt: string | null;
}

interface IntegrationBlueprint {
  key: IntegrationKey;
  label: string;
  category: 'supplier' | 'payment';
  requiredServerSecrets: string[];
  enableFlagName: string;
  demoFallbackNote: string;
}

/**
 * Isolated optional integration blueprints.
 * Completely separate from Firebase configuration (`/firebase-applet-config.json`).
 * Zero secret values are stored or read inside browser code.
 */
export const OPTIONAL_INTEGRATION_BLUEPRINTS: readonly IntegrationBlueprint[] = [
  {
    key: 'cjdropshipping',
    label: 'CJdropshipping (Global Cross-Border)',
    category: 'supplier',
    requiredServerSecrets: ['CJ_API_EMAIL', 'CJ_API_KEY', 'CJ_WEBHOOK_SECRET'],
    enableFlagName: 'ENABLE_CJ_INTEGRATION',
    demoFallbackNote: 'Using clearly labelled demo products until server credentials are configured.',
  },
  {
    key: 'indian_domestic',
    label: 'Indian Domestic Supplier Hubs',
    category: 'supplier',
    requiredServerSecrets: ['INDIAN_SUPPLIER_API_KEY', 'INDIAN_SUPPLIER_WEBHOOK_SECRET'],
    enableFlagName: 'ENABLE_INDIAN_SUPPLIER_INTEGRATION',
    demoFallbackNote: 'Using clearly labelled demo products until server credentials are configured.',
  },
  {
    key: 'authorized_brand',
    label: 'Authorized Brand Partners',
    category: 'supplier',
    requiredServerSecrets: ['BRAND_PARTNER_API_TOKEN'],
    enableFlagName: 'ENABLE_BRAND_PARTNER_INTEGRATION',
    demoFallbackNote: 'Using clearly labelled demo products until server credentials are configured.',
  },
  {
    key: 'payment_gateway',
    label: 'Payment Gateway (UPI / Prepaid)',
    category: 'payment',
    requiredServerSecrets: ['PAYMENT_GATEWAY_KEY_ID', 'PAYMENT_GATEWAY_KEY_SECRET'],
    enableFlagName: 'ENABLE_PAYMENT_GATEWAY',
    demoFallbackNote: 'No live payment capture occurs — checkout saves pending-verification drafts only.',
  },
] as const;

export interface EvaluateIntegrationStatusInput {
  key: IntegrationKey;
  /** Boolean flags ONLY (never raw secret values), returned by a future admin backend endpoint. */
  secretPresence: Record<string, boolean>;
  explicitlyEnabled: boolean;
  lastError?: string | null;
  checkedAt?: string | null;
}

/**
 * Pure helper for the future Admin Panel to render honest integration status badges.
 * Integrations ALWAYS remain disabled unless ALL required server secrets exist AND
 * an administrator explicitly enables the integration.
 */
export function evaluateIntegrationStatus(
  input: EvaluateIntegrationStatusInput
): IntegrationStatusRecord {
  const blueprint = OPTIONAL_INTEGRATION_BLUEPRINTS.find((b) => b.key === input.key);
  if (!blueprint) {
    throw new Error(`Unknown integration key "${input.key}".`);
  }

  const missing = blueprint.requiredServerSecrets.filter((name) => !input.secretPresence[name]);
  const configured = missing.length === 0;

  if (input.lastError) {
    return {
      key: blueprint.key,
      label: blueprint.label,
      category: blueprint.category,
      optional: true,
      enabled: false,
      configured,
      state: 'error',
      badgeLabel: 'Connection Error',
      requiredServerSecrets: blueprint.requiredServerSecrets,
      enableFlagName: blueprint.enableFlagName,
      usingDemoFallback: true,
      reason: input.lastError,
      lastCheckedAt: input.checkedAt ?? null,
    };
  }

  if (!configured) {
    return {
      key: blueprint.key,
      label: blueprint.label,
      category: blueprint.category,
      optional: true,
      enabled: false,
      configured: false,
      state: 'disabled_not_configured',
      badgeLabel: 'Disabled — Not Configured',
      requiredServerSecrets: blueprint.requiredServerSecrets,
      enableFlagName: blueprint.enableFlagName,
      usingDemoFallback: true,
      reason: `Optional integration is disabled. Missing server secrets: ${missing.join(', ')}. ${blueprint.demoFallbackNote}`,
      lastCheckedAt: input.checkedAt ?? null,
    };
  }

  if (!input.explicitlyEnabled) {
    return {
      key: blueprint.key,
      label: blueprint.label,
      category: blueprint.category,
      optional: true,
      enabled: false,
      configured: true,
      state: 'configured_inactive',
      badgeLabel: 'Configured — Disabled',
      requiredServerSecrets: blueprint.requiredServerSecrets,
      enableFlagName: blueprint.enableFlagName,
      usingDemoFallback: true,
      reason: `Server credentials are present, but ${blueprint.enableFlagName} is disabled. ${blueprint.demoFallbackNote}`,
      lastCheckedAt: input.checkedAt ?? null,
    };
  }

  return {
    key: blueprint.key,
    label: blueprint.label,
    category: blueprint.category,
    optional: true,
    enabled: true,
    configured: true,
    state: 'connected',
    badgeLabel: 'Connected',
    requiredServerSecrets: blueprint.requiredServerSecrets,
    enableFlagName: blueprint.enableFlagName,
    usingDemoFallback: false,
    reason: 'Server credentials verified and integration enabled.',
    lastCheckedAt: input.checkedAt ?? null,
  };
}

/**
 * Default read-only status list for the future Admin Panel during frontend development.
 * All external supplier and payment integrations start disabled and never return fake API data.
 */
export function getFrontendIntegrationStatuses(): IntegrationStatusRecord[] {
  return OPTIONAL_INTEGRATION_BLUEPRINTS.map((blueprint) =>
    evaluateIntegrationStatus({
      key: blueprint.key,
      secretPresence: {},
      explicitlyEnabled: false,
      checkedAt: null,
    })
  );
}
