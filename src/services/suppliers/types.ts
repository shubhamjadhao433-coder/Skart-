import type { SupplierAdapterKey } from '../../types/supplier';

/**
 * Standard, vendor-agnostic contract for every SKART supplier integration.
 * Adding a new supplier (CJdropshipping, Indian domestic aggregator, direct brand, etc.)
 * requires implementing this interface and registering it in adapterRegistry.ts —
 * zero changes needed to UI pages or checkout components.
 *
 * SECURITY RULE:
 * Live network calls MUST execute exclusively inside Firebase Cloud Functions or
 * authenticated server routes. Client-side adapters only describe capabilities and
 * call future backend proxy endpoints without holding supplier API credentials.
 */

export interface SupplierProductDto {
  supplierProductId: string;
  title: string;
  description: string;
  categoryHint: string;
  brandHint?: string;
  images: string[];
  currency: 'INR' | 'USD';
  purchaseCost: number;
  suggestedRetailPrice?: number;
  supportsCod: boolean;
  variants: SupplierVariantDto[];
  updatedAt: string;
}

export interface SupplierVariantDto {
  supplierVariantId: string;
  supplierSku: string;
  color: string;
  size: string;
  stockQuantity: number;
  purchaseCost: number;
  weightGrams?: number;
}

export interface InventorySnapshotDto {
  supplierProductId: string;
  supplierSku: string;
  availableStock: number;
  inStock: boolean;
  syncedAt: string;
}

export interface SupplierPricingDto {
  supplierProductId: string;
  supplierSku: string;
  purchaseCost: number;
  currency: 'INR' | 'USD';
  effectiveAt: string;
}

export interface ShippingQuoteRequest {
  originCountryCode: string;
  destinationCountryCode: string;
  destinationPincode: string;
  items: Array<{ supplierSku: string; quantity: number; weightGrams?: number }>;
}

export interface ShippingQuoteDto {
  shippingMethodId: string;
  serviceName: string;
  available: boolean;
  chargeAmount: number;
  currency: 'INR' | 'USD';
  estimatedDaysMin: number;
  estimatedDaysMax: number;
  supportsCod: boolean;
  codNote?: string;
}

export interface CreateSupplierOrderRequest {
  skartOrderId: string;
  idempotencyKey: string;
  shippingMethodId: string;
  paymentMode: 'PREPAID_UPI' | 'COD';
  recipient: {
    fullName: string;
    phone: string;
    street: string;
    city: string;
    state: string;
    pincode: string;
    countryCode: string;
  };
  lines: Array<{
    skartProductId: string;
    supplierProductId: string;
    supplierVariantId: string;
    supplierSku: string;
    quantity: number;
  }>;
}

export interface SupplierOrderResponse {
  supplierOrderId: string;
  status: string;
  acceptedAt: string;
}

export interface SupplierTrackingDto {
  supplierOrderId: string;
  carrierName: string;
  trackingNumber: string;
  status: 'PENDING' | 'PACKED' | 'IN_TRANSIT' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'EXCEPTION';
  events: Array<{ timestamp: string; location: string; description: string }>;
}

export interface CancellationRequest {
  supplierOrderId: string;
  reason: string;
}

export interface ReturnWorkflowRequest {
  supplierOrderId: string;
  reason: string;
  items: Array<{ supplierSku: string; quantity: number }>;
  evidenceStoragePaths?: string[];
}

export interface WorkflowResult {
  accepted: boolean;
  referenceId: string;
  status: string;
  message: string;
}

export interface SupplierAdapterCapabilities {
  productSync: boolean;
  variantSkuMapping: boolean;
  inventorySync: boolean;
  pricingSync: boolean;
  shippingAvailability: boolean;
  shippingQuotes: boolean;
  orderCreation: boolean;
  orderStatusSync: boolean;
  shipmentTracking: boolean;
  cancellation: boolean;
  returns: boolean;
  codSupported: boolean;
}

export interface SupplierAdapter {
  readonly adapterKey: SupplierAdapterKey;
  readonly displayName: string;
  readonly mode: 'unconfigured_scaffold' | 'server_proxy_ready';
  readonly isConnected: boolean;
  readonly capabilities: SupplierAdapterCapabilities;

  // 1. Product synchronization
  syncProducts(params?: { page?: number; category?: string }): Promise<SupplierProductDto[]>;
  // 2. Product variants & SKU mapping
  mapVariantSku(skartProductId: string, variant: SupplierVariantDto): {
    skartSku: string;
    supplierSku: string;
    supplierVariantId: string;
  };
  // 3. Inventory synchronization
  syncInventory(supplierSkus: string[]): Promise<InventorySnapshotDto[]>;
  // 4. Supplier pricing
  fetchSupplierPricing(supplierSkus: string[]): Promise<SupplierPricingDto[]>;
  // 5. Shipping availability
  checkShippingAvailability(request: ShippingQuoteRequest): Promise<boolean>;
  // 6. Shipping charges
  calculateShippingQuote(request: ShippingQuoteRequest): Promise<ShippingQuoteDto[]>;
  // 7. Order creation
  createSupplierOrder(request: CreateSupplierOrderRequest): Promise<SupplierOrderResponse>;
  // 8. Order status synchronization
  syncOrderStatus(supplierOrderId: string): Promise<{ status: string; updatedAt: string }>;
  // 9. Shipment tracking
  getShipmentTracking(supplierOrderId: string): Promise<SupplierTrackingDto | null>;
  // 10. Cancellation & return workflows
  cancelSupplierOrder(request: CancellationRequest): Promise<WorkflowResult>;
  initiateSupplierReturn(request: ReturnWorkflowRequest): Promise<WorkflowResult>;
}
