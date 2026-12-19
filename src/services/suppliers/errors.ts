import type { SupplierAdapterKey } from '../../types/supplier';

export type SupplierErrorCode =
  | 'INVALID_CREDENTIALS'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'OUT_OF_STOCK'
  | 'SHIPPING_UNAVAILABLE'
  | 'COD_UNAVAILABLE'
  | 'DUPLICATE_ORDER'
  | 'INVALID_RESPONSE'
  | 'SYNC_FAILED'
  | 'NOT_CONFIGURED'
  | 'UNAUTHORIZED';

export class SupplierIntegrationError extends Error {
  public readonly code: SupplierErrorCode;
  public readonly supplierId: string;
  public readonly operation: string;
  public readonly retryable: boolean;

  constructor(params: {
    code: SupplierErrorCode;
    supplierId: string;
    operation: string;
    message: string;
    retryable?: boolean;
  }) {
    super(params.message);
    this.name = 'SupplierIntegrationError';
    this.code = params.code;
    this.supplierId = params.supplierId;
    this.operation = params.operation;
    this.retryable = Boolean(params.retryable);
  }
}

export interface ApiLogDraft {
  supplierId: string;
  operation: string;
  status: 'error' | 'warning' | 'blocked';
  errorCode: SupplierErrorCode;
  message: string;
  timestamp: string;
}

/**
 * Normalizes any thrown error into a structured, secret-safe error log entry.
 * Ensures failed supplier operations are NEVER silently reported as successful.
 */
export function normalizeSupplierError(
  err: unknown,
  supplierId: string,
  operation: string
): ApiLogDraft {
  if (err instanceof SupplierIntegrationError) {
    return {
      supplierId: err.supplierId || supplierId,
      operation: err.operation || operation,
      status: err.code === 'OUT_OF_STOCK' || err.code === 'COD_UNAVAILABLE' ? 'warning' : 'error',
      errorCode: err.code,
      message: err.message.slice(0, 300),
      timestamp: new Date().toISOString(),
    };
  }
  const msg = err instanceof Error ? err.message : 'Unexpected supplier integration error.';
  return {
    supplierId,
    operation,
    status: 'error',
    errorCode: 'SERVER_ERROR',
    message: msg.slice(0, 300),
    timestamp: new Date().toISOString(),
  };
}

/**
 * Common Phase 4 Supplier Adapter Contract covering all 13 lifecycle operations.
 * Implementations are isolated placeholders until authorized server-side credentials
 * are configured in Cloud Functions / Secret Manager.
 */
export interface UnifiedSupplierAdapter {
  readonly adapterKey: SupplierAdapterKey;
  readonly displayName: string;
  readonly isPlaceholder: true | false;
  readonly isConnected: boolean;

  authenticate(): Promise<{ authenticated: boolean; message: string }>;
  getProducts(params?: { page?: number; category?: string }): Promise<unknown[]>;
  getProductDetails(externalProductId: string): Promise<unknown>;
  getVariants(externalProductId: string): Promise<unknown[]>;
  getInventory(skus: string[]): Promise<Array<{ sku: string; availableQuantity: number }>>;
  getShippingOptions(destinationCountry: string, pincode: string): Promise<unknown[]>;
  calculateShipping(params: {
    destinationCountry: string;
    pincode: string;
    items: Array<{ sku: string; quantity: number }>;
  }): Promise<{ available: boolean; shippingCost: number; currency: 'INR' | 'USD' }>;
  checkCODAvailability(params: {
    externalProductId: string;
    destinationCountry: string;
    pincode: string;
    shippingMethodId: string;
  }): Promise<{ status: 'COD_AVAILABLE' | 'COD_UNAVAILABLE' | 'ELIGIBILITY_UNKNOWN'; reason: string }>;
  createOrder(params: {
    skartOrderId: string;
    idempotencyKey: string;
    items: Array<{ sku: string; quantity: number }>;
  }): Promise<{ externalOrderId: string; status: string }>;
  getOrderStatus(externalOrderId: string): Promise<{ status: string; updatedAt: string }>;
  getTrackingDetails(externalOrderId: string): Promise<{ trackingNumber: string; carrier: string; status: string }>;
  cancelOrder(externalOrderId: string, reason: string): Promise<{ cancelled: boolean; message: string }>;
  processReturn(externalOrderId: string, reason: string): Promise<{ accepted: boolean; referenceId: string }>;
}

/**
 * Builds a strict placeholder adapter that never invents endpoints, credentials,
 * or fake supplier data. Every live operation throws NOT_CONFIGURED cleanly.
 */
export function createPlaceholderUnifiedAdapter(params: {
  adapterKey: SupplierAdapterKey;
  displayName: string;
}): UnifiedSupplierAdapter {
  const fail = (operation: string): never => {
    throw new SupplierIntegrationError({
      code: 'NOT_CONFIGURED',
      supplierId: params.adapterKey,
      operation,
      message: `${params.displayName} is an unconfigured placeholder adapter. Real API credentials must be configured server-side in Cloud Functions before calling ${operation}().`,
      retryable: false,
    });
  };

  return {
    adapterKey: params.adapterKey,
    displayName: params.displayName,
    isPlaceholder: true,
    isConnected: false,
    async authenticate() { return fail('authenticate'); },
    async getProducts() { return fail('getProducts'); },
    async getProductDetails() { return fail('getProductDetails'); },
    async getVariants() { return fail('getVariants'); },
    async getInventory() { return fail('getInventory'); },
    async getShippingOptions() { return fail('getShippingOptions'); },
    async calculateShipping() { return fail('calculateShipping'); },
    async checkCODAvailability() { return fail('checkCODAvailability'); },
    async createOrder() { return fail('createOrder'); },
    async getOrderStatus() { return fail('getOrderStatus'); },
    async getTrackingDetails() { return fail('getTrackingDetails'); },
    async cancelOrder() { return fail('cancelOrder'); },
    async processReturn() { return fail('processReturn'); },
  };
}
