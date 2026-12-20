export type AdminSection =
  | 'overview'
  | 'products'
  | 'categories'
  | 'suppliers'
  | 'orders'
  | 'payments'
  | 'pricing'
  | 'cod'
  | 'settings';

export type FirestoreOrderStatus =
  | 'pending_verification'
  | 'awaiting_fulfilment'
  | 'confirmed'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'return_requested';

export type FirestorePaymentStatus =
  | 'pending_verification'
  | 'awaiting_payment'
  | 'paid'
  | 'cod_pending_delivery'
  | 'failed'
  | 'refunded';

export type SupplierIntegrationStatus =
  | 'disabled_not_configured'
  | 'configured_inactive'
  | 'connected'
  | 'error';

export interface AdminProductImage {
  id: string;
  type: 'photo' | 'artwork';
  src?: string;
  artworkKey?: string;
  alt: string;
  cropClass?: string;
}

export interface AdminProductVariant {
  color: string;
  colorHex: string;
  size: string;
  inStock: boolean;
}

export interface AdminProductRecord {
  productId: string;
  slug: string;
  name: string;
  brand: string;
  categoryId: string;
  shortDescription: string;
  description: string;
  highlights: string[];
  images: AdminProductImage[];
  sellingPrice: number;
  compareAtPrice: number;
  colors: Array<{ name: string; hex: string }>;
  sizes: string[];
  variants: AdminProductVariant[];
  collections: string[];
  inStock: boolean;
  stockQuantity: number;
  codEligibleByProduct: boolean;
  supplierSupportsCod: boolean;
  supplierId: string;
  supplierRefLabel: string;
  fulfilmentTypeLabel: string;
  supportedShippingMethodIds: string[];
  returnWindowDays: number;
  estimatedDaysMin: number;
  estimatedDaysMax: number;
  shippingChargeInr: number;
  freeDeliveryEligible: boolean;
  isDemoData: boolean;
  isActive: boolean;
  supplierProductId?: string;
  supplierSKU?: string;
  importStatus?:
    | 'IMPORTING'
    | 'IMPORTED_DRAFT'
    | 'ALREADY_IMPORTED'
    | 'IMPORT_FAILED'
    | 'NEEDS_CATEGORY_MAPPING'
    | 'NEEDS_ADMIN_REVIEW';
  publicationStatus?: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  sourceImageAttribution?: Array<{
    sourceUrl: string;
    finalUrl: string;
    status: 'storage_uploaded' | 'source_preserved' | 'failed' | 'missing';
    role: 'main' | 'gallery' | 'variant';
    error?: string;
  }>;
  rating: number;
  reviewCount: number;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface AdminProductVariantRecord {
  variantId: string;
  productId: string;
  supplierId: string;
  supplierVariantId: string;
  supplierSKU: string;
  variantName: string;
  attributes: Record<string, string>;
  supplierCost: number;
  currency: 'INR' | 'USD';
  stockStatus: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'UNKNOWN';
  shippingStatus:
    | 'SHIPPING_AVAILABLE'
    | 'SHIPPING_UNAVAILABLE'
    | 'SHIPPING_UNKNOWN'
    | 'PINCODE_NOT_VERIFIED'
    | 'QUOTE_EXPIRED';
  verifiedStock: number | null;
  weight: number | null;
  length: number | null;
  width: number | null;
  height: number | null;
  barcode: string;
  imageUrl: string;
  sourceImageUrl: string;
  imageImportStatus: 'storage_uploaded' | 'source_preserved' | 'failed' | 'missing';
  sellingPrice: number | null;
  isActive: boolean;
  updatedAtIso: string;
}

export interface AdminCategoryRecord {
  categoryId: string;
  name: string;
  slug: string;
  description: string;
  image: string;
  artworkKey: string;
  accentHex: string;
  itemCountLabel: string;
  isActive: boolean;
  updatedAtIso: string;
}

export interface AdminSupplierRecord {
  supplierId: string;
  supplierName: string;
  adapterKey:
    | 'cjdropshipping'
    | 'indian_domestic'
    | 'authorized_brand'
    | 'additional_supplier'
    | 'custom_supplier';
  integrationStatus: SupplierIntegrationStatus;
  status: 'active' | 'disabled' | 'paused';
  supportedCountries: string[];
  supportedPaymentMethods: string[];
  supportsCod: boolean;
  warehouseCountry: string;
  isActive: boolean;
  createdAtIso?: string;
  updatedAtIso: string;
}

export interface AdminSupplierCredentialRef {
  supplierId: string;
  credentialReference: string;
  status: 'not_configured' | 'reference_saved' | 'verified' | 'invalid' | 'disabled';
  configuredAtIso: string;
}

export interface AdminProductSupplierMapping {
  mappingId: string;
  skartProductId: string;
  supplierId: string;
  supplierProductId: string;
  supplierVariantId: string;
  supplierSKU: string;
  priority: number;
  isActive: boolean;
  updatedAtIso: string;
}

export interface AdminInventoryRecord {
  inventoryId: string;
  skartProductId: string;
  supplierId: string;
  supplierSKU: string;
  availableQuantity: number;
  lastUpdatedAtIso: string;
  // Phase 5D extended fields
  productId?: string;
  supplierProductId?: string;
  variantId?: string;
  SKU?: string;
  warehouseId?: string;
  warehouseName?: string;
  countryCode?: string;
  verifiedStock?: number | null;
  factoryStock?: number | null;
  totalStock?: number | null;
  verifiedWarehouseStatus?: 'verified' | 'unverified' | 'unknown';
  inventoryStatus?: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'UNKNOWN';
  lastSyncedAtIso?: string;
}

export interface AdminSupplierOrderRecord {
  supplierOrderId: string;
  skartOrderId: string;
  supplierId: string;
  externalOrderId: string;
  idempotencyKey: string;
  orderStatus: string;
  trackingNumber: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface AdminApiLogRecord {
  logId: string;
  supplierId: string;
  operation: string;
  status: 'ok' | 'warning' | 'error' | 'blocked';
  errorCode: string;
  message: string;
  timestampIso: string;
}

export interface AdminCjSyncMeta {
  supplierId: string;
  connectionStatus: string;
  tokenExpiresAtIso: string;
  lastAuthCheckAtIso: string;
  lastCategorySyncAtIso: string;
  lastProductSyncAtIso: string;
  lastInventorySyncAtIso: string;
  categoryCount: number;
  lastProductSyncCount: number;
  lastInventorySyncCount: number;
  lastError: string;
}

export interface AdminSupplierCategoryRecord {
  categoryId: string;
  supplierId: string;
  externalCategoryId: string;
  name: string;
  parentPath?: string;
  mappedSkartCategoryId: string;
  level: number;
  updatedAtIso: string;
}

export interface AdminSupplierProductRecord {
  supplierProductId: string;
  productId: string;
  skartProductId?: string;
  supplierId: string;
  externalProductId?: string;
  externalSKU?: string;
  supplierSKU: string;
  supplierCost: number;
  supplierVariantId: string;
  wholesaleCurrency: 'INR' | 'USD';
  stockQuantity: number;
  codSupportedBySupplierSku: boolean;
  lastImportedAtIso?: string;
  updatedAtIso: string;
}

export interface AdminCustomerRecord {
  uid: string;
  name: string;
  email: string;
  phone: string;
  role: 'customer' | 'admin';
  createdAtIso: string;
}

export interface AdminOrderLineItem {
  productId: string;
  name: string;
  color: string;
  size: string;
  quantity: number;
  unitPrice: number;
}

export interface AdminOrderRecord {
  orderId: string;
  userId: string;
  items: AdminOrderLineItem[];
  deliveryAddress: {
    fullName: string;
    phone: string;
    email: string;
    street: string;
    city: string;
    state: string;
    pincode: string;
  };
  deliveryPincode: string;
  shippingMethodId: string;
  subtotal: number;
  deliveryCharge: number;
  totalAmount: number;
  itemCount: number;
  paymentMethod: 'upi' | 'cod';
  paymentStatus: FirestorePaymentStatus;
  orderStatus: FirestoreOrderStatus;
  serverVerified: boolean;
  isDemoOrder: boolean;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface StorefrontBanner {
  id: string;
  title: string;
  subtitle: string;
  ctaLabel: string;
  ctaHref: string;
  imageUrl: string;
  active: boolean;
}

export interface StorefrontSettings {
  storeName: string;
  tagline: string;
  logoUrl: string;
  contactEmail: string;
  contactPhone: string;
  contactAddress: string;
  standardDeliveryChargeInr: number;
  freeDeliveryThresholdInr: number;
  shippingPolicySummary: string;
  returnPolicySummary: string;
  privacyPolicySummary: string;
  termsSummary: string;
  banners: StorefrontBanner[];
  updatedAtIso?: string;
}

export interface DashboardMetrics {
  totalProducts: number;
  activeProducts: number;
  totalCategories: number;
  totalCustomers: number;
  totalOrders: number;
  pendingOrders: number;
  cancelledOrders: number;
  verifiedPaidRevenue: number;
  verifiedPaidOrderCount: number;
}

export interface AdminSupplierShippingQuoteRecord {
  quoteId: string;
  supplierId: string;
  productId: string;
  variantId: string;
  SKU: string;
  originCountry: string;
  destinationCountry: string;
  pincode: string;
  logisticsName: string;
  shippingCost: number | null;
  currency: string;
  estimatedDelivery: string;
  verificationStatus:
    | 'SHIPPING_AVAILABLE'
    | 'SHIPPING_UNAVAILABLE'
    | 'SHIPPING_UNKNOWN'
    | 'PINCODE_NOT_VERIFIED'
    | 'QUOTE_EXPIRED';
  pincodeVerified: boolean;
  unavailableReason: string;
  sourceEndpoint: string;
  checkedAtIso: string;
}

