import { defineSecret } from 'firebase-functions/params';

/**
 * OPTIONAL server-only integration secret registry (separate from Firebase config).
 *
 * IMPORTANT:
 * - NONE of these secrets are required to start, build, or run the SKART frontend.
 * - Integrations remain DISABLED until their required secrets are configured in
 *   Firebase Secret Manager AND explicitly enabled by an administrator.
 * - NEVER expose or forward these secret values to browser clients.
 */
export const OPTIONAL_INTEGRATION_SECRET_NAMES = {
  cjdropshipping: ['CJ_API_EMAIL', 'CJ_API_KEY', 'CJ_WEBHOOK_SECRET'] as const,
  indian_domestic: ['INDIAN_SUPPLIER_API_KEY', 'INDIAN_SUPPLIER_WEBHOOK_SECRET'] as const,
  authorized_brand: ['BRAND_PARTNER_API_TOKEN'] as const,
  payment_gateway: ['PAYMENT_GATEWAY_KEY_ID', 'PAYMENT_GATEWAY_KEY_SECRET'] as const,
} as const;

export type OptionalIntegrationKey = keyof typeof OPTIONAL_INTEGRATION_SECRET_NAMES;

/**
 * Lazily binds Firebase Secret Manager handles ONLY when a specific Cloud Function
 * explicitly opts into that supplier or payment provider.
 * Importing this file does NOT require any secret to exist at runtime.
 */
export function getSecretBindingsForIntegration(key: OptionalIntegrationKey) {
  return OPTIONAL_INTEGRATION_SECRET_NAMES[key].map((name) => defineSecret(name));
}

export interface ServerIntegrationStatus {
  key: OptionalIntegrationKey;
  label: string;
  category: 'supplier' | 'payment';
  enabled: boolean;
  configured: boolean;
  state: 'disabled_not_configured' | 'configured_inactive' | 'connected';
  missingSecretNames: string[];
  badgeLabel: string;
  note: string;
}

const INTEGRATION_META: Record<
  OptionalIntegrationKey,
  { label: string; category: 'supplier' | 'payment'; enableFlagEnv: string }
> = {
  cjdropshipping: {
    label: 'CJdropshipping (Global Cross-Border)',
    category: 'supplier',
    enableFlagEnv: 'ENABLE_CJ_INTEGRATION',
  },
  indian_domestic: {
    label: 'Indian Domestic Supplier Hubs',
    category: 'supplier',
    enableFlagEnv: 'ENABLE_INDIAN_SUPPLIER_INTEGRATION',
  },
  authorized_brand: {
    label: 'Authorized Brand Partners',
    category: 'supplier',
    enableFlagEnv: 'ENABLE_BRAND_PARTNER_INTEGRATION',
  },
  payment_gateway: {
    label: 'Payment Gateway (UPI / Prepaid)',
    category: 'payment',
    enableFlagEnv: 'ENABLE_PAYMENT_GATEWAY',
  },
};

/**
 * Reads an optional environment value safely without throwing when unset.
 */
export function readOptionalEnv(
  name: string,
  env: Record<string, string | undefined> = process.env
): string | null {
  const val = env[name];
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Computes sanitized integration health statuses for the future Admin Panel.
 * Never returns credential values — only missing variable names and boolean states.
 */
export function getServerIntegrationStatuses(
  env: Record<string, string | undefined> = process.env
): ServerIntegrationStatus[] {
  return (Object.keys(OPTIONAL_INTEGRATION_SECRET_NAMES) as OptionalIntegrationKey[]).map(
    (key) => {
      const meta = INTEGRATION_META[key];
      const requiredNames = OPTIONAL_INTEGRATION_SECRET_NAMES[key];
      const missingSecretNames = requiredNames.filter((name) => !readOptionalEnv(name, env));
      const configured = missingSecretNames.length === 0;
      const explicitlyEnabled = readOptionalEnv(meta.enableFlagEnv, env) === 'true';

      if (!configured) {
        return {
          key,
          label: meta.label,
          category: meta.category,
          enabled: false,
          configured: false,
          state: 'disabled_not_configured',
          missingSecretNames,
          badgeLabel: 'Disabled — Not Configured',
          note: 'Optional integration. Storefront continues working with clearly labelled demo products.',
        };
      }

      if (!explicitlyEnabled) {
        return {
          key,
          label: meta.label,
          category: meta.category,
          enabled: false,
          configured: true,
          state: 'configured_inactive',
          missingSecretNames: [],
          badgeLabel: 'Configured — Disabled',
          note: `Credentials present, but ${meta.enableFlagEnv} is not set to "true".`,
        };
      }

      return {
        key,
        label: meta.label,
        category: meta.category,
        enabled: true,
        configured: true,
        state: 'connected',
        missingSecretNames: [],
        badgeLabel: 'Enabled',
        note: 'Server credentials configured and integration explicitly enabled.',
      };
    }
  );
}
