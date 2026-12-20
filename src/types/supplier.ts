/**
 * Internal supplier & fulfilment partner types for SKART's multi-supplier architecture.
 * Strictly separated from customer-facing Product models so wholesale purchase costs,
 * supplier API endpoints, and credentials never leak to client components.
 */

export type SupplierAdapterKey =
  | 'cjdropshipping'
  | 'indian_domestic'
  | 'authorized_brand'
  | 'additional_supplier'
  | 'custom_supplier';

export interface SupplierWarehouse {
  warehouseCode: string;
  countryCode: string;
  city: string;
  dispatchHoursMin: number;
  dispatchHoursMax: number;
}

export interface SupplierPartner {
  id: string; // supplierId
  code: string;
  name: string;
  adapterKey: SupplierAdapterKey;
  supportsCod: boolean;
  codNote: string;
  supportedShippingMethodIds: string[];
  baseDeliveryDaysMin: number;
  baseDeliveryDaysMax: number;
  shippingFeeInr: number;
  freeShippingThresholdInr: number;
  warehouse: SupplierWarehouse;
  returnWindowDays: number;
  active: boolean;
  /** Marks reference/demo records so they are never treated as live verified suppliers. */
  isDemoSupplier?: boolean;
  verificationStatus?: 'verified' | 'unverified' | 'demo_reference';
}

export interface VariantSkuMapping {
  customerVariantKey: string; // e.g., "matte-obsidian__one-size"
  color: string;
  size: string;
  skartSku: string;
  supplierSku: string;
  supplierVariantId: string; // e.g., CJ vid or domestic partner variant ID
  stockQuantity: number;
}

export interface SupplierShippingConfig {
  weightGrams: number;
  dimensionsCm: { length: number; width: number; height: number };
  allowedShippingMethodIds: string[];
  shipsFromCountry: string;
  hazmatOrRestricted: boolean;
}

export interface SupplierPaymentEligibilityRecord {
  prepaidUpiAllowed: boolean;
  codSupportedBySupplier: boolean;
  codSupportedByProduct: boolean;
  codSupportedBySku: boolean;
  ineligibilityReason?: string;
}

/**
 * Separated internal mapping record matching every field requested in the specification:
 * - SKART product ID
 * - Supplier ID
 * - Supplier product ID
 * - Supplier SKU
 * - Selling price
 * - Supplier purchase cost
 * - Stock quantity
 * - Product variants
 * - Shipping configuration
 * - Payment eligibility
 *
 * Stored strictly in the private Firestore collection `supplierProductMappings/{skartProductId}`
 * (Admin / Cloud Functions only — never exposed to customers).
 */
export interface SupplierProductMapping {
  skartProductId: string;
  supplierId: string;
  supplierProductId: string;
  supplierSku: string;
  sellingPrice: number;
  supplierPurchaseCost: number;
  wholesaleCurrency: 'INR' | 'USD';
  stockQuantity: number;
  variants: VariantSkuMapping[];
  shippingConfig: SupplierShippingConfig;
  paymentEligibility: SupplierPaymentEligibilityRecord;
  lastSyncedAt: string;
}
