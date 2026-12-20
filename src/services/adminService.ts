import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { DEFAULT_ADMIN_COD_SETTINGS } from '../data/shippingAndCod';
import { auth, db, functions } from '../lib/firebase';
import { uploadCatalogImage } from './storageService';
import { fetchCjImageViaProxy } from './cjApiTransport';
import {
  executeBulkPublishBatches,
  type BulkPublishExecutionResult,
  type BulkPublishTargetItem,
} from '../utils/bulkProductPublishing';
import type {
  AdminApiLogRecord,
  AdminCategoryRecord,
  AdminCjSyncMeta,
  AdminCustomerRecord,
  AdminInventoryRecord,
  AdminOrderRecord,
  AdminProductImage,
  AdminProductRecord,
  AdminProductSupplierMapping,
  AdminProductVariantRecord,
  AdminSupplierCategoryRecord,
  AdminSupplierCredentialRef,
  AdminSupplierOrderRecord,
  AdminSupplierProductRecord,
  AdminSupplierRecord,
  AdminSupplierShippingQuoteRecord,
  FirestoreOrderStatus,
  FirestorePaymentStatus,
  StorefrontBanner,
  StorefrontSettings,
  SupplierIntegrationStatus,
} from '../types/admin';
import type { AdminCodSettings, PincodeRule, ShippingMethod } from '../types/payment';
import {
  DEFAULT_CATEGORIES_SEED,
  DEFAULT_STOREFRONT_SETTINGS,
  getAllowedOrderTransitions,
  slugifyText,
} from '../utils/adminMetrics';
import { sanitizeFirestoreDocId } from '../utils/commerce';
import {
  buildCjInventoryDocId,
  buildCjShippingQuoteDocId,
  buildSupplierCategoryDocId,
  redactCjSecrets,
  type CjInventorySnapshotNormalized,
  type CjShippingVerificationStatus,
} from './suppliers/cjDropshippingClient';
import {
  buildImportedProductId,
  isAllowedCjImageUrl,
  type CjImportPlanResult,
  type ImageImportStatus,
  type ProductPublicationStatus,
  type SourceImageAttribution,
} from './suppliers/cjProductImport';
import {
  classifySupplierVerification,
  isCjSupplier,
  isDemoSupplierRecord,
} from './suppliers/supplierEligibility';
import {
  REAL_CJ_SUPPLIER_ID,
  buildRealCjSupplierSeedRecord,
} from './suppliers/supplierAssignment';
import {
  mergeRetriedImageAttribution,
  normalizeCjImageMimeType,
  validateVariantForActivation,
} from './suppliers/variantActivation';
import {
  createDefaultAdminPricingRules,
  normalizeAdminPricingRulesDoc,
  serializeAdminPricingRulesForFirestore,
  setCachedAdminPricingRules,
  validatePricingRulesForSave,
  type AdminPricingRulesState,
} from '../utils/pricingRules';
import {
  DEFAULT_SHIPPING_CONFIG_SETTINGS,
  type ShippingConfigSettings,
  type SupplierShippingOverrideConfig,
} from './shipping/shippingEngine';

function tsToIso(val: unknown): string {
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export interface AdminDashboardSnapshot {
  products: AdminProductRecord[];
  productVariants: AdminProductVariantRecord[];
  categories: AdminCategoryRecord[];
  customers: AdminCustomerRecord[];
  orders: AdminOrderRecord[];
  suppliers: AdminSupplierRecord[];
  supplierProducts: AdminSupplierProductRecord[];
  supplierCredentials: AdminSupplierCredentialRef[];
  productSupplierMappings: AdminProductSupplierMapping[];
  inventory: AdminInventoryRecord[];
  supplierOrders: AdminSupplierOrderRecord[];
  apiLogs: AdminApiLogRecord[];
  cjSyncMeta: AdminCjSyncMeta | null;
  supplierCategories: AdminSupplierCategoryRecord[];
  supplierShippingQuotes: AdminSupplierShippingQuoteRecord[];
  shippingMethods: ShippingMethod[];
  pincodeRules: PincodeRule[];
  codSettings: AdminCodSettings;
  shippingConfig: ShippingConfigSettings;
  storeSettings: StorefrontSettings;
  pricingRules: AdminPricingRulesState;
  pricingRulesExists: boolean;
  errors: string[];
  loadedAt: string;
}

function mapProduct(id: string, data: Record<string, unknown>): AdminProductRecord {
  const imagesRaw = Array.isArray(data.images) ? data.images : [];
  const images: AdminProductImage[] = imagesRaw.map((raw, idx) => {
    if (raw && typeof raw === 'object') {
      const obj = raw as Record<string, unknown>;
      return {
        id: typeof obj.id === 'string' ? obj.id : `img_${idx + 1}`,
        type: obj.type === 'artwork' ? 'artwork' : 'photo',
        src: typeof obj.src === 'string' ? obj.src : undefined,
        artworkKey: typeof obj.artworkKey === 'string' ? obj.artworkKey : undefined,
        alt: typeof obj.alt === 'string' ? obj.alt : String(data.name ?? 'Product image'),
        cropClass: typeof obj.cropClass === 'string' ? obj.cropClass : undefined,
      };
    }
    return {
      id: `img_${idx + 1}`,
      type: 'photo',
      src: typeof raw === 'string' ? raw : '',
      alt: String(data.name ?? 'Product image'),
    };
  });

  const colorsRaw = Array.isArray(data.colors) ? data.colors : [];
  const colors = colorsRaw.map((c) => {
    const obj = (c ?? {}) as Record<string, unknown>;
    return {
      name: typeof obj.name === 'string' ? obj.name : 'Standard',
      hex: typeof obj.hex === 'string' ? obj.hex : '#111827',
    };
  });

  const sizesRaw = Array.isArray(data.sizes) ? data.sizes : [];
  const sizes = sizesRaw.map(String);

  const variantsRaw = Array.isArray(data.variants) ? data.variants : [];
  const variants = variantsRaw.map((v) => {
    const obj = (v ?? {}) as Record<string, unknown>;
    return {
      color: typeof obj.color === 'string' ? obj.color : 'Standard',
      colorHex: typeof obj.colorHex === 'string' ? obj.colorHex : '#111827',
      size: typeof obj.size === 'string' ? obj.size : 'One Size',
      inStock: obj.inStock !== false,
    };
  });

  return {
    productId: typeof data.productId === 'string' ? data.productId : id,
    slug: typeof data.slug === 'string' ? data.slug : id,
    name: typeof data.name === 'string' ? data.name : id,
    brand: typeof data.brand === 'string' ? data.brand : 'SKART',
    categoryId: typeof data.categoryId === 'string' ? data.categoryId : 'electronics',
    shortDescription: typeof data.shortDescription === 'string' ? data.shortDescription : '',
    description: typeof data.description === 'string' ? data.description : '',
    highlights: Array.isArray(data.highlights) ? data.highlights.map(String) : [],
    images,
    sellingPrice: typeof data.sellingPrice === 'number' ? data.sellingPrice : 0,
    compareAtPrice: typeof data.compareAtPrice === 'number' ? data.compareAtPrice : 0,
    colors: colors.length > 0 ? colors : [{ name: 'Standard', hex: '#111827' }],
    sizes: sizes.length > 0 ? sizes : ['One Size'],
    variants,
    collections: Array.isArray(data.collections) ? data.collections.map(String) : [],
    inStock: data.inStock !== false,
    stockQuantity: typeof data.stockQuantity === 'number' ? data.stockQuantity : 0,
    codEligibleByProduct: Boolean(data.codEligibleByProduct),
    supplierSupportsCod: Boolean(data.supplierSupportsCod),
    supplierId: typeof data.supplierId === 'string' ? data.supplierId : '',
    supplierRefLabel: typeof data.supplierRefLabel === 'string' ? data.supplierRefLabel : 'SKART Partner Hub',
    fulfilmentTypeLabel: typeof data.fulfilmentTypeLabel === 'string' ? data.fulfilmentTypeLabel : 'Domestic Fulfilment',
    supportedShippingMethodIds: Array.isArray(data.supportedShippingMethodIds)
      ? data.supportedShippingMethodIds.map(String)
      : ['ship-standard-ground'],
    returnWindowDays: typeof data.returnWindowDays === 'number' ? data.returnWindowDays : 7,
    estimatedDaysMin: typeof data.estimatedDaysMin === 'number' ? data.estimatedDaysMin : 3,
    estimatedDaysMax: typeof data.estimatedDaysMax === 'number' ? data.estimatedDaysMax : 6,
    shippingChargeInr: typeof data.shippingChargeInr === 'number' ? data.shippingChargeInr : 79,
    freeDeliveryEligible: data.freeDeliveryEligible !== false,
    isDemoData: data.isDemoData === true,
    isActive: data.isActive !== false,
    supplierProductId: typeof data.supplierProductId === 'string' ? data.supplierProductId : undefined,
    supplierSKU: typeof data.supplierSKU === 'string' ? data.supplierSKU : undefined,
    importStatus:
      data.importStatus === 'IMPORTING' ||
      data.importStatus === 'IMPORTED_DRAFT' ||
      data.importStatus === 'ALREADY_IMPORTED' ||
      data.importStatus === 'IMPORT_FAILED' ||
      data.importStatus === 'NEEDS_CATEGORY_MAPPING' ||
      data.importStatus === 'NEEDS_ADMIN_REVIEW'
        ? data.importStatus
        : undefined,
    publicationStatus:
      data.publicationStatus === 'DRAFT' ||
      data.publicationStatus === 'PUBLISHED' ||
      data.publicationStatus === 'ARCHIVED'
        ? data.publicationStatus
        : undefined,
    sourceImageAttribution: Array.isArray(data.sourceImageAttribution)
      ? (data.sourceImageAttribution as AdminProductRecord['sourceImageAttribution'])
      : undefined,
    rating: typeof data.rating === 'number' ? data.rating : 0,
    reviewCount: typeof data.reviewCount === 'number' ? data.reviewCount : 0,
    createdAtIso: tsToIso(data.createdAt),
    updatedAtIso: tsToIso(data.updatedAt),
  };
}

function mapProductVariant(id: string, data: Record<string, unknown>): AdminProductVariantRecord {
  const st = data.stockStatus;
  const ship = data.shippingStatus;
  const imgSt = data.imageImportStatus;
  return {
    variantId: typeof data.variantId === 'string' ? data.variantId : id,
    productId: typeof data.productId === 'string' ? data.productId : '',
    supplierId: typeof data.supplierId === 'string' ? data.supplierId : 'cjdropshipping',
    supplierVariantId: typeof data.supplierVariantId === 'string' ? data.supplierVariantId : '',
    supplierSKU: typeof data.supplierSKU === 'string' ? data.supplierSKU : '',
    variantName: typeof data.variantName === 'string' ? data.variantName : '',
    attributes:
      data.attributes && typeof data.attributes === 'object'
        ? (data.attributes as Record<string, string>)
        : {},
    supplierCost: typeof data.supplierCost === 'number' ? data.supplierCost : 0,
    currency: data.currency === 'INR' ? 'INR' : 'USD',
    stockStatus:
      st === 'IN_STOCK' || st === 'LOW_STOCK' || st === 'OUT_OF_STOCK' ? st : 'UNKNOWN',
    shippingStatus:
      ship === 'SHIPPING_AVAILABLE' ||
      ship === 'SHIPPING_UNAVAILABLE' ||
      ship === 'PINCODE_NOT_VERIFIED' ||
      ship === 'QUOTE_EXPIRED'
        ? ship
        : 'SHIPPING_UNKNOWN',
    verifiedStock: typeof data.verifiedStock === 'number' ? data.verifiedStock : null,
    weight: typeof data.weight === 'number' ? data.weight : null,
    length: typeof data.length === 'number' ? data.length : null,
    width: typeof data.width === 'number' ? data.width : null,
    height: typeof data.height === 'number' ? data.height : null,
    barcode: typeof data.barcode === 'string' ? data.barcode : '',
    imageUrl: typeof data.imageUrl === 'string' ? data.imageUrl : '',
    sourceImageUrl: typeof data.sourceImageUrl === 'string' ? data.sourceImageUrl : '',
    imageImportStatus:
      imgSt === 'storage_uploaded' ||
      imgSt === 'source_preserved' ||
      imgSt === 'failed'
        ? imgSt
        : 'missing',
    sellingPrice: typeof data.sellingPrice === 'number' ? data.sellingPrice : null,
    isActive: data.isActive !== false,
    updatedAtIso: tsToIso(data.updatedAt),
  };
}

function mapCategory(id: string, data: Record<string, unknown>): AdminCategoryRecord {
  return {
    categoryId: typeof data.categoryId === 'string' ? data.categoryId : id,
    name: typeof data.name === 'string' ? data.name : id,
    slug: typeof data.slug === 'string' ? data.slug : id,
    description: typeof data.description === 'string' ? data.description : '',
    image: typeof data.image === 'string' ? data.image : '',
    artworkKey: typeof data.artworkKey === 'string' ? data.artworkKey : '',
    accentHex: typeof data.accentHex === 'string' ? data.accentHex : '#7C3AED',
    itemCountLabel: typeof data.itemCountLabel === 'string' ? data.itemCountLabel : '',
    isActive: data.isActive !== false,
    updatedAtIso: tsToIso(data.updatedAt),
  };
}

function mapSupplier(id: string, data: Record<string, unknown>): AdminSupplierRecord {
  const validAdapters = [
    'cjdropshipping',
    'indian_domestic',
    'authorized_brand',
    'additional_supplier',
    'custom_supplier',
  ] as const;
  const rawKey = String(data.adapterKey ?? data.type ?? 'indian_domestic');
  const adapterKey = (validAdapters as readonly string[]).includes(rawKey)
    ? (rawKey as AdminSupplierRecord['adapterKey'])
    : 'indian_domestic';
  const statusVal =
    data.status === 'active' || data.status === 'paused'
      ? data.status
      : data.isActive === true
        ? 'active'
        : 'disabled';
  return {
    supplierId: typeof data.supplierId === 'string' ? data.supplierId : id,
    supplierName:
      typeof data.supplierName === 'string'
        ? data.supplierName
        : typeof data.name === 'string'
          ? data.name
          : id,
    adapterKey,
    integrationStatus:
      (data.integrationStatus as SupplierIntegrationStatus) || 'disabled_not_configured',
    status: statusVal,
    supportedCountries: Array.isArray(data.supportedCountries)
      ? data.supportedCountries.map(String)
      : [typeof data.warehouseCountry === 'string' ? data.warehouseCountry : 'IN'],
    supportedPaymentMethods: Array.isArray(data.supportedPaymentMethods)
      ? data.supportedPaymentMethods.map(String)
      : data.supportsCod
        ? ['upi', 'cod']
        : ['upi'],
    supportsCod: Boolean(data.supportsCod),
    warehouseCountry: typeof data.warehouseCountry === 'string' ? data.warehouseCountry : 'IN',
    isActive: data.isActive === true,
    createdAtIso: data.createdAt ? tsToIso(data.createdAt) : undefined,
    updatedAtIso: tsToIso(data.updatedAt),
  };
}

function mapSupplierProduct(id: string, data: Record<string, unknown>): AdminSupplierProductRecord {
  return {
    supplierProductId: typeof data.supplierProductId === 'string' ? data.supplierProductId : id,
    productId: typeof data.productId === 'string' ? data.productId : '',
    skartProductId: typeof data.skartProductId === 'string' ? data.skartProductId : undefined,
    supplierId: typeof data.supplierId === 'string' ? data.supplierId : '',
    externalProductId: typeof data.externalProductId === 'string' ? data.externalProductId : undefined,
    externalSKU: typeof data.externalSKU === 'string' ? data.externalSKU : undefined,
    supplierSKU: typeof data.supplierSKU === 'string' ? data.supplierSKU : '',
    supplierCost: typeof data.supplierCost === 'number' ? data.supplierCost : 0,
    supplierVariantId: typeof data.supplierVariantId === 'string' ? data.supplierVariantId : '',
    wholesaleCurrency: data.wholesaleCurrency === 'USD' ? 'USD' : 'INR',
    stockQuantity: typeof data.stockQuantity === 'number' ? data.stockQuantity : 0,
    codSupportedBySupplierSku: Boolean(data.codSupportedBySupplierSku),
    lastImportedAtIso: data.lastImportedAt ? tsToIso(data.lastImportedAt) : undefined,
    updatedAtIso: tsToIso(data.updatedAt),
  };
}

function mapCustomer(id: string, data: Record<string, unknown>): AdminCustomerRecord {
  return {
    uid: typeof data.uid === 'string' ? data.uid : id,
    name:
      typeof data.name === 'string'
        ? data.name
        : typeof data.displayName === 'string'
          ? data.displayName
          : 'Customer',
    email: typeof data.email === 'string' ? data.email : '',
    phone: typeof data.phone === 'string' ? data.phone : '',
    role: data.role === 'admin' ? 'admin' : 'customer',
    createdAtIso: tsToIso(data.createdAt),
  };
}

function mapOrder(id: string, data: Record<string, unknown>): AdminOrderRecord {
  const addr = (data.deliveryAddress ?? {}) as Record<string, unknown>;
  const rawItems = Array.isArray(data.items) ? data.items : [];
  const items = rawItems.map((it) => {
    const obj = (it ?? {}) as Record<string, unknown>;
    return {
      productId: typeof obj.productId === 'string' ? obj.productId : '',
      name: typeof obj.name === 'string' ? obj.name : 'Product',
      color: typeof obj.color === 'string' ? obj.color : 'Standard',
      size: typeof obj.size === 'string' ? obj.size : 'One Size',
      quantity: typeof obj.quantity === 'number' ? obj.quantity : 1,
      unitPrice: typeof obj.unitPrice === 'number' ? obj.unitPrice : 0,
    };
  });

  return {
    orderId: typeof data.orderId === 'string' ? data.orderId : id,
    userId: typeof data.userId === 'string' ? data.userId : '',
    items,
    deliveryAddress: {
      fullName: typeof addr.fullName === 'string' ? addr.fullName : 'Customer',
      phone: typeof addr.phone === 'string' ? addr.phone : '',
      email: typeof addr.email === 'string' ? addr.email : '',
      street: typeof addr.street === 'string' ? addr.street : '',
      city: typeof addr.city === 'string' ? addr.city : '',
      state: typeof addr.state === 'string' ? addr.state : '',
      pincode:
        typeof data.deliveryPincode === 'string'
          ? data.deliveryPincode
          : typeof addr.pincode === 'string'
            ? addr.pincode
            : '',
    },
    deliveryPincode: typeof data.deliveryPincode === 'string' ? data.deliveryPincode : '',
    shippingMethodId: typeof data.shippingMethodId === 'string' ? data.shippingMethodId : 'ship-standard-ground',
    subtotal: typeof data.subtotal === 'number' ? data.subtotal : 0,
    deliveryCharge: typeof data.deliveryCharge === 'number' ? data.deliveryCharge : 0,
    totalAmount: typeof data.totalAmount === 'number' ? data.totalAmount : 0,
    itemCount: typeof data.itemCount === 'number' ? data.itemCount : items.reduce((s, x) => s + x.quantity, 0),
    paymentMethod: data.paymentMethod === 'cod' ? 'cod' : 'upi',
    paymentStatus: (data.paymentStatus as FirestorePaymentStatus) || 'pending_verification',
    orderStatus: (data.orderStatus as FirestoreOrderStatus) || 'pending_verification',
    serverVerified: data.serverVerified === true,
    isDemoOrder: data.isDemoOrder === true,
    createdAtIso: tsToIso(data.createdAt),
    updatedAtIso: tsToIso(data.updatedAt),
  };
}

function mapStoreSettings(data?: Record<string, unknown>): StorefrontSettings {
  if (!data) return DEFAULT_STOREFRONT_SETTINGS;
  const rawBanners = Array.isArray(data.banners) ? data.banners : [];
  const banners: StorefrontBanner[] = rawBanners.map((b, idx) => {
    const obj = (b ?? {}) as Record<string, unknown>;
    return {
      id: typeof obj.id === 'string' ? obj.id : `banner_${idx + 1}`,
      title: typeof obj.title === 'string' ? obj.title : '',
      subtitle: typeof obj.subtitle === 'string' ? obj.subtitle : '',
      ctaLabel: typeof obj.ctaLabel === 'string' ? obj.ctaLabel : 'Shop Now',
      ctaHref: typeof obj.ctaHref === 'string' ? obj.ctaHref : '/products',
      imageUrl: typeof obj.imageUrl === 'string' ? obj.imageUrl : '',
      active: obj.active !== false,
    };
  });

  return {
    storeName: typeof data.storeName === 'string' ? data.storeName : DEFAULT_STOREFRONT_SETTINGS.storeName,
    tagline: typeof data.tagline === 'string' ? data.tagline : DEFAULT_STOREFRONT_SETTINGS.tagline,
    logoUrl: typeof data.logoUrl === 'string' ? data.logoUrl : '',
    contactEmail: typeof data.contactEmail === 'string' ? data.contactEmail : DEFAULT_STOREFRONT_SETTINGS.contactEmail,
    contactPhone: typeof data.contactPhone === 'string' ? data.contactPhone : DEFAULT_STOREFRONT_SETTINGS.contactPhone,
    contactAddress: typeof data.contactAddress === 'string' ? data.contactAddress : DEFAULT_STOREFRONT_SETTINGS.contactAddress,
    standardDeliveryChargeInr:
      typeof data.standardDeliveryChargeInr === 'number'
        ? data.standardDeliveryChargeInr
        : DEFAULT_STOREFRONT_SETTINGS.standardDeliveryChargeInr,
    freeDeliveryThresholdInr:
      typeof data.freeDeliveryThresholdInr === 'number'
        ? data.freeDeliveryThresholdInr
        : DEFAULT_STOREFRONT_SETTINGS.freeDeliveryThresholdInr,
    shippingPolicySummary:
      typeof data.shippingPolicySummary === 'string'
        ? data.shippingPolicySummary
        : DEFAULT_STOREFRONT_SETTINGS.shippingPolicySummary,
    returnPolicySummary:
      typeof data.returnPolicySummary === 'string'
        ? data.returnPolicySummary
        : DEFAULT_STOREFRONT_SETTINGS.returnPolicySummary,
    privacyPolicySummary:
      typeof data.privacyPolicySummary === 'string'
        ? data.privacyPolicySummary
        : DEFAULT_STOREFRONT_SETTINGS.privacyPolicySummary,
    termsSummary:
      typeof data.termsSummary === 'string' ? data.termsSummary : DEFAULT_STOREFRONT_SETTINGS.termsSummary,
    banners,
    updatedAtIso: data.updatedAt ? tsToIso(data.updatedAt) : undefined,
  };
}

export async function fetchPublicStorefrontSettings(): Promise<StorefrontSettings> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'storefront'));
    if (!snap.exists()) return DEFAULT_STOREFRONT_SETTINGS;
    return mapStoreSettings(snap.data());
  } catch {
    return DEFAULT_STOREFRONT_SETTINGS;
  }
}

/**
 * Loads all Admin Dashboard collections from Firestore.
 * Returns empty arrays truthfully when no documents exist yet.
 * Non-admin callers are rejected by Firestore Security Rules.
 */
export async function fetchAdminDashboardData(): Promise<AdminDashboardSnapshot> {
  const errors: string[] = [];

  const safe = async <T,>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      errors.push(`${label}: ${err instanceof Error ? err.message : 'Access denied or unavailable'}`);
      return fallback;
    }
  };

  const [
    products,
    productVariants,
    categories,
    customers,
    orders,
    suppliers,
    supplierProducts,
    supplierCredentials,
    productSupplierMappings,
    inventory,
    supplierOrders,
    apiLogs,
    cjSyncMeta,
    supplierCategories,
    supplierShippingQuotes,
    shippingMethods,
    pincodeRules,
    codSettings,
    shippingConfig,
    storeSettings,
    pricingRulesResult,
  ] = await Promise.all([
    safe(
      'products',
      async () => {
        const snap = await getDocs(query(collection(db, 'products'), limit(250)));
        return snap.docs.map((d) => mapProduct(d.id, d.data()));
      },
      [] as AdminProductRecord[]
    ),
    safe(
      'productVariants',
      async () => {
        const snap = await getDocs(query(collection(db, 'productVariants'), limit(400)));
        return snap.docs.map((d) => mapProductVariant(d.id, d.data()));
      },
      [] as AdminProductVariantRecord[]
    ),
    safe(
      'categories',
      async () => {
        const snap = await getDocs(query(collection(db, 'categories'), limit(100)));
        return snap.docs.map((d) => mapCategory(d.id, d.data()));
      },
      [] as AdminCategoryRecord[]
    ),
    safe(
      'users',
      async () => {
        const snap = await getDocs(query(collection(db, 'users'), limit(250)));
        return snap.docs.map((d) => mapCustomer(d.id, d.data()));
      },
      [] as AdminCustomerRecord[]
    ),
    safe(
      'orders',
      async () => {
        const snap = await getDocs(query(collection(db, 'orders'), limit(250)));
        return snap.docs
          .map((d) => mapOrder(d.id, d.data()))
          .sort((a, b) => (a.createdAtIso < b.createdAtIso ? 1 : -1));
      },
      [] as AdminOrderRecord[]
    ),
    safe(
      'suppliers',
      async () => {
        const snap = await getDocs(query(collection(db, 'suppliers'), limit(100)));
        return snap.docs.map((d) => mapSupplier(d.id, d.data()));
      },
      [] as AdminSupplierRecord[]
    ),
    safe(
      'supplierProducts',
      async () => {
        const snap = await getDocs(query(collection(db, 'supplierProducts'), limit(300)));
        return snap.docs.map((d) => mapSupplierProduct(d.id, d.data()));
      },
      [] as AdminSupplierProductRecord[]
    ),
    safe(
      'supplierCredentials',
      async () => {
        const snap = await getDocs(query(collection(db, 'supplierCredentials'), limit(100)));
        return snap.docs.map((d) => {
          const x = d.data();
          return {
            supplierId: typeof x.supplierId === 'string' ? x.supplierId : d.id,
            credentialReference: typeof x.credentialReference === 'string' ? x.credentialReference : '',
            status: (x.status as AdminSupplierCredentialRef['status']) || 'not_configured',
            configuredAtIso: tsToIso(x.configuredAt),
          };
        });
      },
      [] as AdminSupplierCredentialRef[]
    ),
    safe(
      'productSupplierMappings',
      async () => {
        const snap = await getDocs(query(collection(db, 'productSupplierMappings'), limit(300)));
        return snap.docs.map((d) => {
          const x = d.data();
          return {
            mappingId: d.id,
            skartProductId: typeof x.skartProductId === 'string' ? x.skartProductId : '',
            supplierId: typeof x.supplierId === 'string' ? x.supplierId : '',
            supplierProductId: typeof x.supplierProductId === 'string' ? x.supplierProductId : '',
            supplierVariantId: typeof x.supplierVariantId === 'string' ? x.supplierVariantId : '',
            supplierSKU: typeof x.supplierSKU === 'string' ? x.supplierSKU : '',
            priority: typeof x.priority === 'number' ? x.priority : 1,
            isActive: x.isActive !== false,
            updatedAtIso: tsToIso(x.updatedAt),
          };
        });
      },
      [] as AdminProductSupplierMapping[]
    ),
    safe(
      'inventory',
      async () => {
        const snap = await getDocs(query(collection(db, 'inventory'), limit(300)));
        return snap.docs.map((d): AdminInventoryRecord => {
          const x = d.data();
          return {
            inventoryId: d.id,
            skartProductId: typeof x.skartProductId === 'string' ? x.skartProductId : '',
            supplierId: typeof x.supplierId === 'string' ? x.supplierId : '',
            supplierSKU: typeof x.supplierSKU === 'string' ? x.supplierSKU : '',
            availableQuantity: typeof x.availableQuantity === 'number' ? x.availableQuantity : 0,
            lastUpdatedAtIso: tsToIso(x.lastUpdatedAt),
            productId: typeof x.productId === 'string' ? x.productId : undefined,
            supplierProductId: typeof x.supplierProductId === 'string' ? x.supplierProductId : undefined,
            variantId: typeof x.variantId === 'string' ? x.variantId : undefined,
            SKU: typeof x.SKU === 'string' ? x.SKU : undefined,
            warehouseId: typeof x.warehouseId === 'string' ? x.warehouseId : undefined,
            warehouseName: typeof x.warehouseName === 'string' ? x.warehouseName : undefined,
            countryCode: typeof x.countryCode === 'string' ? x.countryCode : undefined,
            verifiedStock: typeof x.verifiedStock === 'number' ? x.verifiedStock : null,
            factoryStock: typeof x.factoryStock === 'number' ? x.factoryStock : null,
            totalStock: typeof x.totalStock === 'number' ? x.totalStock : null,
            verifiedWarehouseStatus:
              x.verifiedWarehouseStatus === 'verified' || x.verifiedWarehouseStatus === 'unverified'
                ? x.verifiedWarehouseStatus
                : 'unknown',
            inventoryStatus:
              x.inventoryStatus === 'IN_STOCK' ||
              x.inventoryStatus === 'LOW_STOCK' ||
              x.inventoryStatus === 'OUT_OF_STOCK'
                ? x.inventoryStatus
                : 'UNKNOWN',
            lastSyncedAtIso: x.lastSyncedAt ? tsToIso(x.lastSyncedAt) : undefined,
          };
        });
      },
      [] as AdminInventoryRecord[]
    ),
    safe(
      'supplierOrders',
      async () => {
        const snap = await getDocs(query(collection(db, 'supplierOrders'), limit(200)));
        return snap.docs
          .map((d) => {
            const x = d.data();
            return {
              supplierOrderId: d.id,
              skartOrderId: typeof x.skartOrderId === 'string' ? x.skartOrderId : '',
              supplierId: typeof x.supplierId === 'string' ? x.supplierId : '',
              externalOrderId: typeof x.externalOrderId === 'string' ? x.externalOrderId : '',
              idempotencyKey: typeof x.idempotencyKey === 'string' ? x.idempotencyKey : '',
              orderStatus: typeof x.orderStatus === 'string' ? x.orderStatus : 'planned_pending_verification',
              trackingNumber: typeof x.trackingNumber === 'string' ? x.trackingNumber : '',
              createdAtIso: tsToIso(x.createdAt),
              updatedAtIso: tsToIso(x.updatedAt),
            };
          })
          .sort((a, b) => (a.createdAtIso < b.createdAtIso ? 1 : -1));
      },
      [] as AdminSupplierOrderRecord[]
    ),
    safe(
      'apiLogs',
      async () => {
        const snap = await getDocs(query(collection(db, 'apiLogs'), limit(100)));
        return snap.docs
          .map((d) => {
            const x = d.data();
            return {
              logId: d.id,
              supplierId: typeof x.supplierId === 'string' ? x.supplierId : '',
              operation: typeof x.operation === 'string' ? x.operation : '',
              status: (x.status as AdminApiLogRecord['status']) || 'error',
              errorCode: typeof x.errorCode === 'string' ? x.errorCode : '',
              message: typeof x.message === 'string' ? x.message : '',
              timestampIso: tsToIso(x.timestamp),
            };
          })
          .sort((a, b) => (a.timestampIso < b.timestampIso ? 1 : -1));
      },
      [] as AdminApiLogRecord[]
    ),
    safe(
      'supplierSyncMeta/cjdropshipping',
      async () => {
        const snap = await getDoc(doc(db, 'supplierSyncMeta', 'cjdropshipping'));
        if (!snap.exists()) return null;
        const x = snap.data();
        return {
          supplierId: 'cjdropshipping',
          connectionStatus: typeof x.connectionStatus === 'string' ? x.connectionStatus : 'not_configured',
          tokenExpiresAtIso: typeof x.tokenExpiresAtIso === 'string' ? x.tokenExpiresAtIso : '',
          lastAuthCheckAtIso: x.lastAuthCheckAt ? tsToIso(x.lastAuthCheckAt) : '',
          lastCategorySyncAtIso: x.lastCategorySyncAt ? tsToIso(x.lastCategorySyncAt) : '',
          lastProductSyncAtIso: x.lastProductSyncAt ? tsToIso(x.lastProductSyncAt) : '',
          lastInventorySyncAtIso: x.lastInventorySyncAt ? tsToIso(x.lastInventorySyncAt) : '',
          categoryCount: typeof x.categoryCount === 'number' ? x.categoryCount : 0,
          lastProductSyncCount: typeof x.lastProductSyncCount === 'number' ? x.lastProductSyncCount : 0,
          lastInventorySyncCount: typeof x.lastInventorySyncCount === 'number' ? x.lastInventorySyncCount : 0,
          lastError: typeof x.lastError === 'string' ? x.lastError : '',
        } as AdminCjSyncMeta;
      },
      null as AdminCjSyncMeta | null
    ),
    safe(
      'supplierCategories',
      async () => {
        const snap = await getDocs(query(collection(db, 'supplierCategories'), limit(200)));
        return snap.docs.map((d) => {
          const x = d.data();
          return {
            categoryId: d.id,
            supplierId: typeof x.supplierId === 'string' ? x.supplierId : 'cjdropshipping',
            externalCategoryId: typeof x.externalCategoryId === 'string' ? x.externalCategoryId : '',
            name: typeof x.name === 'string' ? x.name : d.id,
            parentPath: typeof x.parentPath === 'string' ? x.parentPath : '',
            mappedSkartCategoryId: typeof x.mappedSkartCategoryId === 'string' ? x.mappedSkartCategoryId : 'lifestyle',
            level: typeof x.level === 'number' ? x.level : 1,
            updatedAtIso: tsToIso(x.updatedAt),
          } as AdminSupplierCategoryRecord;
        });
      },
      [] as AdminSupplierCategoryRecord[]
    ),
    safe(
      'supplierShippingQuotes',
      async () => {
        const snap = await getDocs(query(collection(db, 'supplierShippingQuotes'), limit(200)));
        return snap.docs.map((d): AdminSupplierShippingQuoteRecord => {
          const x = d.data();
          const st = x.verificationStatus;
          return {
            quoteId: d.id,
            supplierId: typeof x.supplierId === 'string' ? x.supplierId : 'cjdropshipping',
            productId: typeof x.productId === 'string' ? x.productId : '',
            variantId: typeof x.variantId === 'string' ? x.variantId : '',
            SKU: typeof x.SKU === 'string' ? x.SKU : '',
            originCountry: typeof x.originCountry === 'string' ? x.originCountry : '',
            destinationCountry: typeof x.destinationCountry === 'string' ? x.destinationCountry : 'IN',
            pincode: typeof x.pincode === 'string' ? x.pincode : '',
            logisticsName: typeof x.logisticsName === 'string' ? x.logisticsName : '',
            shippingCost: typeof x.shippingCost === 'number' ? x.shippingCost : null,
            currency: typeof x.currency === 'string' ? x.currency : '',
            estimatedDelivery: typeof x.estimatedDelivery === 'string' ? x.estimatedDelivery : '',
            verificationStatus:
              st === 'SHIPPING_AVAILABLE' ||
              st === 'SHIPPING_UNAVAILABLE' ||
              st === 'PINCODE_NOT_VERIFIED' ||
              st === 'QUOTE_EXPIRED'
                ? st
                : 'SHIPPING_UNKNOWN',
            pincodeVerified: x.pincodeVerified === true,
            unavailableReason: typeof x.unavailableReason === 'string' ? x.unavailableReason : '',
            sourceEndpoint: typeof x.sourceEndpoint === 'string' ? x.sourceEndpoint : '',
            checkedAtIso: tsToIso(x.checkedAt),
          };
        });
      },
      [] as AdminSupplierShippingQuoteRecord[]
    ),
    safe(
      'shippingMethods',
      async () => {
        const snap = await getDocs(query(collection(db, 'shippingMethods'), limit(50)));
        return snap.docs.map((d) => {
          const x = d.data();
          return {
            id: typeof x.methodId === 'string' ? x.methodId : d.id,
            name: typeof x.name === 'string' ? x.name : d.id,
            description: typeof x.description === 'string' ? x.description : '',
            carrierLabel: typeof x.carrierLabel === 'string' ? x.carrierLabel : 'Courier Partner',
            supportsCod: Boolean(x.supportsCod),
            baseChargeInr: typeof x.baseChargeInr === 'number' ? x.baseChargeInr : 0,
            freeAboveInr: typeof x.freeAboveInr === 'number' ? x.freeAboveInr : null,
            estimatedDaysMin: typeof x.estimatedDaysMin === 'number' ? x.estimatedDaysMin : 2,
            estimatedDaysMax: typeof x.estimatedDaysMax === 'number' ? x.estimatedDaysMax : 6,
            isCrossBorder: Boolean(x.isCrossBorder),
            active: x.active !== false,
          } as ShippingMethod;
        });
      },
      [] as ShippingMethod[]
    ),
    safe(
      'pincodeRules',
      async () => {
        const snap = await getDocs(query(collection(db, 'pincodeRules'), limit(200)));
        return snap.docs.map((d) => {
          const x = d.data();
          return {
            pincode: typeof x.pincode === 'string' ? x.pincode : d.id,
            city: typeof x.city === 'string' ? x.city : '',
            state: typeof x.state === 'string' ? x.state : '',
            serviceable: x.serviceable !== false,
            supportsCod: Boolean(x.supportsCod),
            codMaxAmountInr: typeof x.codMaxAmountInr === 'number' ? x.codMaxAmountInr : 0,
            deliveryDaysOffset: typeof x.deliveryDaysOffset === 'number' ? x.deliveryDaysOffset : 0,
            note: typeof x.note === 'string' ? x.note : undefined,
          } as PincodeRule;
        });
      },
      [] as PincodeRule[]
    ),
    safe(
      'settings/cod_policy',
      async () => {
        const snap = await getDoc(doc(db, 'settings', 'cod_policy'));
        if (!snap.exists()) return DEFAULT_ADMIN_COD_SETTINGS;
        const x = snap.data();
        return {
          codEnabled: x.codEnabled === true,
          minOrderAmountInr: typeof x.minOrderAmountInr === 'number' ? x.minOrderAmountInr : 0,
          maxOrderAmountInr: typeof x.maxOrderAmountInr === 'number' ? x.maxOrderAmountInr : 10000,
          codHandlingFeeInr: typeof x.codHandlingFeeInr === 'number' ? x.codHandlingFeeInr : 0,
          requireVerifiedPincode: x.requireVerifiedPincode !== false,
          blockedCategories: Array.isArray(x.blockedCategories) ? x.blockedCategories.map(String) : [],
          blockedSupplierIds: Array.isArray(x.blockedSupplierIds) ? x.blockedSupplierIds.map(String) : [],
          updatedAt: tsToIso(x.updatedAt),
        } as AdminCodSettings;
      },
      DEFAULT_ADMIN_COD_SETTINGS
    ),
    safe(
      'settings/shipping_config',
      async () => {
        const snap = await getDoc(doc(db, 'settings', 'shipping_config'));
        if (!snap.exists()) return DEFAULT_SHIPPING_CONFIG_SETTINGS;
        const s = snap.data();
        return {
          ...DEFAULT_SHIPPING_CONFIG_SETTINGS,
          indiaWideEnabled: s.indiaWideEnabled !== false,
          requireStrictPincodeAllowlist: s.requireStrictPincodeAllowlist === true,
          serviceableIndiaRegions: Array.isArray(s.serviceableIndiaRegions)
            ? s.serviceableIndiaRegions.map(String)
            : ['ALL'],
          blockedStates: Array.isArray(s.blockedStates) ? s.blockedStates.map(String) : [],
          blockedPincodes: Array.isArray(s.blockedPincodes) ? s.blockedPincodes.map(String) : [],
          domesticShippingRateInr:
            typeof s.domesticShippingRateInr === 'number' ? s.domesticShippingRateInr : 79,
          domesticFreeShippingThresholdInr:
            typeof s.domesticFreeShippingThresholdInr === 'number'
              ? s.domesticFreeShippingThresholdInr
              : null,
          remoteAreaSurchargeInr:
            typeof s.remoteAreaSurchargeInr === 'number' ? s.remoteAreaSurchargeInr : 40,
          remoteAreaExtraDays:
            typeof s.remoteAreaExtraDays === 'number' ? s.remoteAreaExtraDays : 2,
          domesticEstimatedDaysMin:
            typeof s.domesticEstimatedDaysMin === 'number' ? s.domesticEstimatedDaysMin : 3,
          domesticEstimatedDaysMax:
            typeof s.domesticEstimatedDaysMax === 'number' ? s.domesticEstimatedDaysMax : 6,
          cjShippingEnabled: s.cjShippingEnabled !== false,
          cjRequireVerifiedQuote: s.cjRequireVerifiedQuote === true,
          cjFlatShippingRateInr:
            typeof s.cjFlatShippingRateInr === 'number' ? s.cjFlatShippingRateInr : null,
          cjEstimatedDaysMin:
            typeof s.cjEstimatedDaysMin === 'number' ? s.cjEstimatedDaysMin : 8,
          cjEstimatedDaysMax:
            typeof s.cjEstimatedDaysMax === 'number' ? s.cjEstimatedDaysMax : 15,
          supplierShippingOverrides:
            s.supplierShippingOverrides && typeof s.supplierShippingOverrides === 'object'
              ? (s.supplierShippingOverrides as Record<string, SupplierShippingOverrideConfig>)
              : {},
          updatedAt:
            typeof s.updatedAtIso === 'string'
              ? s.updatedAtIso
              : tsToIso(s.updatedAt),
        } as ShippingConfigSettings;
      },
      DEFAULT_SHIPPING_CONFIG_SETTINGS
    ),
    safe(
      'settings/storefront',
      async () => {
        const snap = await getDoc(doc(db, 'settings', 'storefront'));
        return snap.exists() ? mapStoreSettings(snap.data()) : DEFAULT_STOREFRONT_SETTINGS;
      },
      DEFAULT_STOREFRONT_SETTINGS
    ),
    safe(
      'settings/pricing_rules',
      async () => fetchPricingRulesFromFirestore(),
      { rules: createDefaultAdminPricingRules(''), exists: false }
    ),
  ]);

  setCachedAdminPricingRules(pricingRulesResult.rules);

  return {
    products,
    productVariants,
    categories,
    customers,
    orders,
    suppliers,
    supplierProducts,
    supplierCredentials,
    productSupplierMappings,
    inventory,
    supplierOrders,
    apiLogs,
    cjSyncMeta,
    supplierCategories,
    supplierShippingQuotes,
    shippingMethods,
    pincodeRules,
    codSettings,
    shippingConfig,
    storeSettings,
    pricingRules: pricingRulesResult.rules,
    pricingRulesExists: pricingRulesResult.exists,
    errors,
    loadedAt: new Date().toISOString(),
  };
}

/**
 * Fetches centralized admin-only pricing rules from Firestore `/settings/pricing_rules`.
 * Never falls back to browser localStorage or invents a hardcoded FX rate.
 */
export async function fetchPricingRulesFromFirestore(): Promise<{
  rules: AdminPricingRulesState;
  exists: boolean;
}> {
  if (!auth.currentUser) {
    throw new Error('Verified administrator sign-in is required to read pricing rules.');
  }
  const snap = await getDoc(doc(db, 'settings', 'pricing_rules'));
  if (!snap.exists()) {
    return {
      rules: createDefaultAdminPricingRules(''),
      exists: false,
    };
  }
  const normalized = normalizeAdminPricingRulesDoc(snap.data() as Record<string, unknown>);
  return {
    rules: normalized,
    exists: true,
  };
}

/**
 * Saves centralized admin-only pricing rules to Firestore `/settings/pricing_rules`.
 * Validates values strictly, writes with serverTimestamp(), and updates the reactive in-memory cache.
 */
export async function savePricingRulesToFirestore(
  rules: AdminPricingRulesState
): Promise<AdminPricingRulesState> {
  if (!auth.currentUser) {
    throw new Error('Verified administrator sign-in is required to save pricing rules.');
  }
  const validation = validatePricingRulesForSave(rules);
  if (!validation.ok) {
    throw new Error(validation.error || 'Invalid pricing rules configuration.');
  }
  const clean = serializeAdminPricingRulesForFirestore(rules);
  await setDoc(doc(db, 'settings', 'pricing_rules'), {
    ...clean,
    updatedAt: serverTimestamp(),
  });
  setCachedAdminPricingRules(clean);
  return clean;
}

/**
 * Invokes a server-side CJdropshipping Cloud Function cleanly.
 * Never sends or receives raw API keys or tokens in the browser.
 */
export async function callCjAdminFunction<TInput, TOutput>(
  functionName:
    | 'cjGetStatusAdmin'
    | 'cjTestAuthAdmin'
    | 'cjSyncCategoriesAdmin'
    | 'cjSyncProductsAdmin'
    | 'cjSyncInventoryAdmin'
    | 'cjCheckIndiaShippingAdmin'
    | 'cjPreviewOrderDryRunAdmin',
  payload?: TInput
): Promise<TOutput> {
  const fn = httpsCallable<TInput | undefined, TOutput>(functions, functionName);
  const res = await fn(payload);
  return res.data;
}

/**
 * Logs a sanitized CJ category sync event into the immutable `apiLogs` collection.
 * Never records secrets, API keys, or access tokens.
 */
export async function logCjCategorySyncEvent(entry: {
  operation: string;
  status: 'ok' | 'warning' | 'error' | 'blocked';
  errorCode?: string;
  message: string;
}): Promise<void> {
  const logId = sanitizeFirestoreDocId(`log_cj_cat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  await setDoc(doc(db, 'apiLogs', logId), {
    supplierId: 'cjdropshipping',
    operation: entry.operation.trim().slice(0, 80) || 'getCategory',
    status: entry.status,
    errorCode: (entry.errorCode ?? '').trim().slice(0, 60),
    message: redactCjSecrets(entry.message).slice(0, 400),
    timestamp: serverTimestamp(),
  });
}

/**
 * Saves or updates a single CJ -> SKART category mapping in Firestore using a
 * deterministic document ID (`cjdropshipping_<externalCategoryId>`), preventing
 * duplicate mappings per supplier + external category ID.
 */
export async function saveSupplierCategoryMapping(input: {
  supplierId: 'cjdropshipping';
  externalCategoryId: string;
  name: string;
  parentPath?: string;
  level: 1 | 2 | 3;
  mappedSkartCategoryId: string;
}): Promise<string> {
  const extId = input.externalCategoryId.trim();
  const skartId = input.mappedSkartCategoryId.trim();
  const cleanName = input.name.trim();
  if (!extId || !cleanName || !skartId) {
    throw new Error('External category ID, name, and target SKART category are required.');
  }

  const docId = buildSupplierCategoryDocId(input.supplierId, extId);
  await setDoc(doc(db, 'supplierCategories', docId), {
    supplierId: input.supplierId,
    externalCategoryId: extId.slice(0, 120),
    name: cleanName.slice(0, 120),
    parentPath: (input.parentPath ?? '').trim().slice(0, 240),
    level: input.level,
    mappedSkartCategoryId: skartId.slice(0, 80),
    updatedAt: serverTimestamp(),
  });

  await logCjCategorySyncEvent({
    operation: 'mapCategory',
    status: 'ok',
    message: `Mapped CJ category "${cleanName.slice(0, 60)}" -> "${skartId.slice(0, 40)}".`,
  });

  return docId;
}

export async function deleteSupplierCategoryMapping(categoryId: string): Promise<void> {
  const safeId = sanitizeFirestoreDocId(categoryId);
  await deleteDoc(doc(db, 'supplierCategories', safeId));
}

// ---------------- Products ----------------
export async function saveAdminProduct(
  product: Omit<AdminProductRecord, 'createdAtIso' | 'updatedAtIso'>,
  isNew: boolean
): Promise<void> {
  const safeId = sanitizeFirestoreDocId(product.productId || `prd-${slugifyText(product.name)}`);
  const compareAt = Math.max(product.sellingPrice, product.compareAtPrice);
  const variants = product.colors.flatMap((c) =>
    product.sizes.map((s) => ({
      color: c.name.slice(0, 60),
      colorHex: c.hex.slice(0, 16),
      size: s.slice(0, 40),
      inStock: product.inStock && product.stockQuantity > 0,
    }))
  );

  const payload = {
    productId: safeId,
    slug: slugifyText(product.slug || product.name),
    name: product.name.trim().slice(0, 160),
    brand: (product.brand.trim() || 'SKART').slice(0, 80),
    categoryId: product.categoryId.trim().slice(0, 80),
    shortDescription: product.shortDescription.trim().slice(0, 400),
    description: product.description.trim().slice(0, 4000),
    highlights: product.highlights.filter(Boolean).slice(0, 16),
    images: product.images.slice(0, 12).map((img, i) => ({
      id: img.id || `img_${i + 1}`,
      type: img.type === 'artwork' ? 'artwork' : 'photo',
      src: img.src ?? '',
      artworkKey: img.artworkKey ?? '',
      alt: (img.alt || product.name).slice(0, 160),
      cropClass: img.cropClass ?? '',
    })),
    sellingPrice: Math.max(0, Number(product.sellingPrice) || 0),
    compareAtPrice: Math.max(0, Number(compareAt) || 0),
    colors: product.colors.slice(0, 20),
    sizes: product.sizes.slice(0, 20),
    variants: variants.slice(0, 40),
    collections: product.collections.slice(0, 10),
    inStock: Boolean(product.inStock && product.stockQuantity > 0),
    stockQuantity: Math.max(0, Math.round(Number(product.stockQuantity) || 0)),
    codEligibleByProduct: Boolean(product.codEligibleByProduct),
    supplierSupportsCod: Boolean(product.supplierSupportsCod),
    supplierId: product.supplierId.slice(0, 80),
    supplierRefLabel: product.supplierRefLabel.slice(0, 120),
    fulfilmentTypeLabel: product.fulfilmentTypeLabel.slice(0, 80),
    ...(product.supplierProductId ? { supplierProductId: product.supplierProductId.slice(0, 120) } : {}),
    ...(product.supplierSKU ? { supplierSKU: product.supplierSKU.slice(0, 120) } : {}),
    ...(product.importStatus ? { importStatus: product.importStatus } : {}),
    ...(Array.isArray(product.sourceImageAttribution) && product.sourceImageAttribution.length > 0
      ? { sourceImageAttribution: product.sourceImageAttribution.slice(0, 20) }
      : {}),
    supportedShippingMethodIds: product.supportedShippingMethodIds.slice(0, 10),
    returnWindowDays: Math.max(0, Math.min(90, Math.round(product.returnWindowDays || 7))),
    estimatedDaysMin: Math.max(1, Math.round(product.estimatedDaysMin || 3)),
    estimatedDaysMax: Math.max(1, Math.round(product.estimatedDaysMax || 6)),
    shippingChargeInr: Math.max(0, Number(product.shippingChargeInr) || 0),
    freeDeliveryEligible: Boolean(product.freeDeliveryEligible),
    isDemoData: Boolean(product.isDemoData),
    isActive: product.publicationStatus === 'DRAFT' || product.publicationStatus === 'ARCHIVED' ? false : Boolean(product.isActive),
    ...(product.publicationStatus ? { publicationStatus: product.publicationStatus } : {}),
    rating: Math.max(0, Math.min(5, Number(product.rating) || 0)),
    reviewCount: Math.max(0, Math.round(Number(product.reviewCount) || 0)),
    updatedAt: serverTimestamp(),
  };

  if (isNew) {
    await setDoc(doc(db, 'products', safeId), {
      ...payload,
      createdAt: serverTimestamp(),
    });
  } else {
    await updateDoc(doc(db, 'products', safeId), payload);
  }
}

export async function toggleAdminProductActive(productId: string, isActive: boolean): Promise<void> {
  await updateDoc(doc(db, 'products', productId), {
    isActive,
    updatedAt: serverTimestamp(),
  });
}

export async function toggleProductCodEligibility(
  productId: string,
  codEligibleByProduct: boolean
): Promise<void> {
  await updateDoc(doc(db, 'products', productId), {
    codEligibleByProduct,
    updatedAt: serverTimestamp(),
  });
}

export async function updateProductSellingPrice(
  productId: string,
  sellingPrice: number,
  compareAtPrice: number
): Promise<void> {
  const safeSell = Math.max(0, Number(sellingPrice) || 0);
  const safeCompare = Math.max(safeSell, Number(compareAtPrice) || safeSell);
  await updateDoc(doc(db, 'products', productId), {
    sellingPrice: safeSell,
    compareAtPrice: safeCompare,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteAdminProduct(productId: string): Promise<void> {
  await deleteDoc(doc(db, 'products', productId));
}

export async function updateProductPublicationStatus(
  productId: string,
  publicationStatus: ProductPublicationStatus,
  isActive: boolean
): Promise<void> {
  await updateDoc(doc(db, 'products', productId), {
    publicationStatus,
    isActive: publicationStatus === 'PUBLISHED' ? isActive : false,
    updatedAt: serverTimestamp(),
  });
}

export type { BulkPublishExecutionResult, BulkPublishTargetItem };

/**
 * Publishes eligible products in bounded Firestore `writeBatch` chunks.
 * Only modifies `publicationStatus = "PUBLISHED"`, `isActive = true`, and `updatedAt`,
 * preserving all existing genuine product fields, images, variants, mappings, prices, and stock.
 * Handles Firestore batch limits, unauthorized access, and partial chunk failures cleanly.
 */
export async function bulkPublishAdminProducts(
  targets: readonly BulkPublishTargetItem[],
  options?: {
    batchSize?: number;
    onProgress?: (done: number, total: number) => void;
  }
): Promise<BulkPublishExecutionResult> {
  return executeBulkPublishBatches({
    targets,
    batchSize: options?.batchSize,
    isAuthorized: Boolean(auth.currentUser),
    onProgress: options?.onProgress,
    commitBatch: async (chunk) => {
      const batch = writeBatch(db);
      for (const item of chunk) {
        batch.update(doc(db, 'products', item.productId), {
          publicationStatus: 'PUBLISHED',
          isActive: true,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    },
    commitSingle: async (item) => {
      await updateDoc(doc(db, 'products', item.productId), {
        publicationStatus: 'PUBLISHED',
        isActive: true,
        updatedAt: serverTimestamp(),
      });
    },
  });
}

export async function updateProductVariantAdmin(
  variantId: string,
  updates: {
    supplierCost?: number;
    sellingPrice?: number | null;
    isActive?: boolean;
  },
  variantSnapshot?: Pick<
    AdminProductVariantRecord,
    | 'variantId'
    | 'productId'
    | 'supplierVariantId'
    | 'supplierSKU'
    | 'supplierCost'
    | 'currency'
    | 'stockStatus'
  >
): Promise<void> {
  if (!variantId || !variantId.trim()) {
    throw new Error('Variant ID is required to update variant status.');
  }
  if (updates.isActive === true && variantSnapshot) {
    const check = validateVariantForActivation(variantSnapshot);
    if (!check.valid) {
      throw new Error(check.blockers[0] || 'This variant is invalid and cannot be activated.');
    }
  }
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (typeof updates.supplierCost === 'number' && Number.isFinite(updates.supplierCost) && updates.supplierCost >= 0) {
    payload.supplierCost = Math.round(updates.supplierCost * 100) / 100;
  }
  if (updates.sellingPrice !== undefined) {
    payload.sellingPrice =
      updates.sellingPrice === null
        ? null
        : Math.max(0, Math.round(Number(updates.sellingPrice) * 100) / 100);
  }
  if (typeof updates.isActive === 'boolean') {
    payload.isActive = updates.isActive;
  }
  // Targeted update preserves supplierVariantId, supplierSKU, supplierCost (unless passed),
  // stockStatus, verifiedStock, shippingStatus, and image mappings untouched.
  await updateDoc(doc(db, 'productVariants', variantId), payload);
}

/**
 * Phase 5F: Attempts to download allowlisted CJ CDN images via our SSRF-safe server proxy
 * and upload them to Firebase Storage. Never throws — failed images keep original source URLs
 * so the product import record is never lost.
 */
export async function tryUploadCjImagesToStorage(params: {
  cjProductId: string;
  imageUrls: string[];
  idToken: string;
  maxImages?: number;
  storageEntityId?: string;
}): Promise<Record<string, { finalUrl: string; status: ImageImportStatus; error?: string }>> {
  const result: Record<string, { finalUrl: string; status: ImageImportStatus; error?: string }> = {};
  const entityId =
    params.storageEntityId?.trim() ||
    buildImportedProductId('cjdropshipping', params.cjProductId);
  const targets = Array.from(new Set(params.imageUrls.filter(Boolean))).slice(0, params.maxImages ?? 6);
  const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);

  for (let i = 0; i < targets.length; i += 1) {
    const url = targets[i];
    if (!isAllowedCjImageUrl(url)) {
      result[url] = {
        finalUrl: url,
        status: 'source_preserved',
        error: 'Image host not in Storage proxy allowlist; source URL preserved.',
      };
      continue;
    }

    let lastError = 'Storage upload failed';
    let succeeded = false;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const blob = await fetchCjImageViaProxy({ url, idToken: params.idToken });
        const normalizedType = normalizeCjImageMimeType(blob.type);
        if (!ALLOWED_TYPES.has(normalizedType) || blob.size === 0 || blob.size >= 5 * 1024 * 1024) {
          result[url] = {
            finalUrl: url,
            status: 'failed',
            error: !ALLOWED_TYPES.has(normalizedType)
              ? `Unsupported image type from proxy (${normalizedType || 'unknown'}).`
              : blob.size === 0
                ? 'Downloaded image was empty.'
                : 'Image exceeds the 5 MB Storage upload limit.',
          };
          succeeded = true; // terminal validation failure, do not retry
          break;
        }
        const ext = normalizedType.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
        const file = new File([blob], `cj-${i + 1}.${ext}`, { type: normalizedType });
        const uploaded = await uploadCatalogImage('products', entityId, file);
        result[url] = {
          finalUrl: uploaded.downloadUrl,
          status: 'storage_uploaded',
        };
        succeeded = true;
        break;
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
            ? (err as { code: string }).code
            : '';
        const baseMsg = err instanceof Error ? err.message : 'Storage upload failed';
        const combined = code && !baseMsg.includes(code) ? `${baseMsg} (${code})` : baseMsg;
        lastError = redactCjSecrets(combined).slice(0, 180);
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 500 * Math.pow(2, attempt)));
        }
      }
    }

    if (!succeeded) {
      result[url] = {
        finalUrl: url,
        status: 'failed',
        error: lastError,
      };
    }
  }
  return result;
}

/**
 * Retries failed or source-preserved CJ source image uploads for an already-imported
 * product and persists ONLY `images`, `sourceImageAttribution`, and `updatedAt` to
 * `products/{productId}`. Never modifies prices, supplier IDs, publication status,
 * inventory, or unrelated products.
 */
export async function retryProductSourceImages(params: {
  productId: string;
  cjProductId: string;
  currentImages: AdminProductImage[];
  currentAttribution: SourceImageAttribution[];
  targetUrls?: string[];
  idToken?: string;
}): Promise<{
  images: AdminProductImage[];
  sourceImageAttribution: SourceImageAttribution[];
  uploadedCount: number;
  failedCount: number;
}> {
  const token = params.idToken ?? (await auth.currentUser?.getIdToken());
  if (!token) {
    throw new Error('Verified admin sign-in required to retry image uploads.');
  }

  const candidateUrls =
    params.targetUrls && params.targetUrls.length > 0
      ? params.targetUrls
      : params.currentAttribution
          .filter((a) => a.status === 'failed' || a.status === 'source_preserved')
          .map((a) => a.sourceUrl);

  const uniqueUrls = Array.from(new Set(candidateUrls.filter(Boolean)));
  if (uniqueUrls.length === 0) {
    return {
      images: params.currentImages,
      sourceImageAttribution: params.currentAttribution,
      uploadedCount: 0,
      failedCount: 0,
    };
  }

  const retryResults = await tryUploadCjImagesToStorage({
    cjProductId: params.cjProductId || params.productId,
    storageEntityId: params.productId,
    imageUrls: uniqueUrls,
    idToken: token,
    maxImages: uniqueUrls.length,
  });

  const merged = mergeRetriedImageAttribution(
    params.currentImages,
    params.currentAttribution,
    retryResults
  );

  await updateDoc(doc(db, 'products', params.productId), {
    images: merged.images.slice(0, 12).map((img, i) => ({
      id: img.id || `img_${i + 1}`,
      type: img.type === 'artwork' ? 'artwork' : 'photo',
      src: img.src ?? '',
      artworkKey: img.artworkKey ?? '',
      alt: (img.alt || '').slice(0, 160),
      cropClass: img.cropClass ?? '',
    })),
    sourceImageAttribution: merged.sourceImageAttribution.slice(0, 20),
    updatedAt: serverTimestamp(),
  });

  return merged;
}

/**
 * Phase 5F: Atomically persists an imported CJ product bundle into Firestore using runTransaction().
 * - Enforces duplicate protection (`ALREADY_IMPORTED` unless `updateExisting: true`).
 * - NEVER writes `supplierCost` onto the public `products` collection.
 * - Preserves existing SKART `sellingPrice`, `compareAtPrice`, `publicationStatus`, `isActive`, `createdAt` on refresh.
 * - Writes `products`, `supplierProducts`, `productSupplierMappings`, deduplicated `productVariants`, and append-only `apiLogs`.
 */
export async function importCjProductBundleToFirestore(
  plan: CjImportPlanResult,
  options?: { updateExisting?: boolean }
): Promise<{
  status: CjImportPlanResult['status'];
  productId: string;
  variantsWritten: number;
}> {
  if (!plan.ok || !plan.productDoc || !plan.supplierProductDoc || !plan.mappingDoc) {
    return {
      status: plan.status,
      productId: plan.productId,
      variantsWritten: 0,
    };
  }

  const productRef = doc(db, 'products', plan.productDoc.productId);
  const spRef = doc(db, 'supplierProducts', plan.supplierProductDoc.supplierProductId);
  const mapRef = doc(db, 'productSupplierMappings', plan.mappingDoc.mappingId);
  const logId = sanitizeFirestoreDocId(`log_cj_imp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  const logRef = doc(db, 'apiLogs', logId);

  const txResult = await runTransaction(db, async (tx) => {
    const existingSnap = await tx.get(productRef);

    if (existingSnap.exists() && !options?.updateExisting) {
      return {
        status: 'ALREADY_IMPORTED' as const,
        productId: plan.productDoc!.productId,
        variantsWritten: 0,
      };
    }

    const existingData = existingSnap.exists() ? (existingSnap.data() as Record<string, unknown>) : null;
    const isUpdate = Boolean(existingData);

    // Build public product document — strictly NO supplierCost!
    const publicPayload: Record<string, unknown> = {
      ...plan.productDoc!,
      // On explicit refresh, ALWAYS preserve admin-configured SKART selling price & publication state.
      sellingPrice:
        isUpdate && typeof existingData?.sellingPrice === 'number'
          ? existingData.sellingPrice
          : 0,
      compareAtPrice:
        isUpdate && typeof existingData?.compareAtPrice === 'number'
          ? Math.max(
              typeof existingData?.sellingPrice === 'number' ? existingData.sellingPrice : 0,
              existingData.compareAtPrice
            )
          : 0,
      publicationStatus:
        isUpdate &&
        (existingData?.publicationStatus === 'DRAFT' ||
          existingData?.publicationStatus === 'PUBLISHED' ||
          existingData?.publicationStatus === 'ARCHIVED')
          ? existingData.publicationStatus
          : 'DRAFT',
      isActive: isUpdate && typeof existingData?.isActive === 'boolean' ? existingData.isActive : false,
      updatedAt: serverTimestamp(),
      ...(isUpdate ? {} : { createdAt: serverTimestamp() }),
    };

    delete publicPayload.supplierCost;

    if (isUpdate) {
      tx.set(productRef, publicPayload, { merge: true });
    } else {
      tx.set(productRef, publicPayload);
    }

    tx.set(
      spRef,
      {
        ...plan.supplierProductDoc!,
        lastSyncedAt: serverTimestamp(),
        lastImportedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    tx.set(
      mapRef,
      {
        ...plan.mappingDoc!,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    // Deduplicated admin-only productVariants (max 40 per transaction for safe Firestore limits)
    const variantsToWrite = plan.variantDocs.slice(0, 40);
    for (const v of variantsToWrite) {
      const varRef = doc(db, 'productVariants', v.variantId);
      tx.set(
        varRef,
        {
          ...v,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }

    tx.set(logRef, {
      supplierId: 'cjdropshipping',
      operation: isUpdate ? 'refreshImportedProduct' : 'importProductDraft',
      status: plan.status === 'NEEDS_ADMIN_REVIEW' ? 'warning' : 'ok',
      errorCode: plan.status,
      message: redactCjSecrets(
        `${isUpdate ? 'Refreshed' : 'Imported DRAFT'} ${plan.productDoc!.supplierProductId} -> ${plan.productDoc!.productId} (${variantsToWrite.length} variant(s), status: ${plan.status}).`
      ).slice(0, 400),
      timestamp: serverTimestamp(),
    });

    return {
      status: plan.status,
      productId: plan.productDoc!.productId,
      variantsWritten: variantsToWrite.length,
    };
  });

  return txResult;
}

// ---------------- Categories ----------------
export async function saveAdminCategory(
  category: Omit<AdminCategoryRecord, 'updatedAtIso'>,
  isNew: boolean
): Promise<void> {
  const safeId = sanitizeFirestoreDocId(category.categoryId || slugifyText(category.name));
  const payload = {
    categoryId: safeId,
    name: category.name.trim().slice(0, 80),
    slug: slugifyText(category.slug || category.name),
    description: category.description.trim().slice(0, 300),
    image: category.image.trim().slice(0, 500),
    artworkKey: category.artworkKey.trim().slice(0, 80),
    accentHex: (category.accentHex.trim() || '#7C3AED').slice(0, 16),
    itemCountLabel: category.itemCountLabel.trim().slice(0, 40),
    isActive: Boolean(category.isActive),
    updatedAt: serverTimestamp(),
  };

  if (isNew) {
    await setDoc(doc(db, 'categories', safeId), payload);
  } else {
    await updateDoc(doc(db, 'categories', safeId), payload);
  }
}

export async function toggleAdminCategoryActive(categoryId: string, isActive: boolean): Promise<void> {
  await updateDoc(doc(db, 'categories', categoryId), {
    isActive,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteAdminCategory(categoryId: string): Promise<void> {
  await deleteDoc(doc(db, 'categories', categoryId));
}

export async function ensureDefaultCategoriesInFirestore(): Promise<number> {
  const batch = writeBatch(db);
  for (const cat of DEFAULT_CATEGORIES_SEED) {
    batch.set(
      doc(db, 'categories', cat.categoryId),
      {
        ...cat,
        image: '',
        artworkKey: '',
        isActive: true,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }
  await batch.commit();
  return DEFAULT_CATEGORIES_SEED.length;
}

// ---------------- Suppliers & Private Mappings ----------------
export async function saveAdminSupplier(
  supplier: Omit<AdminSupplierRecord, 'updatedAtIso' | 'createdAtIso'>,
  isNew: boolean
): Promise<void> {
  const safeId = sanitizeFirestoreDocId(supplier.supplierId || `sup-${slugifyText(supplier.supplierName)}`);
  // Always keep external API status honest until real server credentials are connected
  const safeIntegrationStatus =
    supplier.integrationStatus === 'connected' ? 'configured_inactive' : supplier.integrationStatus;
  const classification = classifySupplierVerification({
    supplierId: safeId,
    adapterKey: supplier.adapterKey,
    integrationStatus: safeIntegrationStatus,
    supportsCod: supplier.supportsCod,
  });
  const safeSupportsCod = classification.codAllowedBySupplier;
  const safePaymentMethods = safeSupportsCod
    ? supplier.supportedPaymentMethods.slice(0, 10)
    : supplier.supportedPaymentMethods.filter((m) => m !== 'cod').slice(0, 10);

  const payload = {
    supplierId: safeId,
    name: supplier.supplierName.trim().slice(0, 120),
    supplierName: supplier.supplierName.trim().slice(0, 120),
    type: supplier.adapterKey,
    adapterKey: supplier.adapterKey,
    status: supplier.status || (supplier.isActive ? 'active' : 'disabled'),
    integrationStatus: safeIntegrationStatus,
    supportedCountries: supplier.supportedCountries.slice(0, 60),
    supportedPaymentMethods: safePaymentMethods.length > 0 ? safePaymentMethods : ['upi'],
    supportsCod: safeSupportsCod,
    warehouseCountry: (supplier.warehouseCountry.trim().toUpperCase() || 'IN').slice(0, 4),
    isActive: Boolean(supplier.isActive),
    updatedAt: serverTimestamp(),
  };

  if (isNew) {
    await setDoc(doc(db, 'suppliers', safeId), {
      ...payload,
      createdAt: serverTimestamp(),
    });
  } else {
    await updateDoc(doc(db, 'suppliers', safeId), payload);
  }
}

export async function saveSupplierCredentialReference(input: {
  supplierId: string;
  credentialReference: string;
  status: AdminSupplierCredentialRef['status'];
}): Promise<void> {
  const safeId = sanitizeFirestoreDocId(input.supplierId);
  // STRICT: stores ONLY Secret Manager reference name, NEVER plaintext API secrets.
  await setDoc(doc(db, 'supplierCredentials', safeId), {
    supplierId: safeId,
    credentialReference: input.credentialReference.trim().slice(0, 160),
    status: input.status,
    configuredAt: serverTimestamp(),
  });
}

export async function saveProductSupplierMappingDoc(input: {
  skartProductId: string;
  supplierId: string;
  supplierProductId: string;
  supplierVariantId: string;
  supplierSKU: string;
  priority: number;
  isActive: boolean;
}): Promise<void> {
  const safeId = sanitizeFirestoreDocId(`map_${input.skartProductId}_${input.supplierId}`);
  await setDoc(doc(db, 'productSupplierMappings', safeId), {
    skartProductId: sanitizeFirestoreDocId(input.skartProductId),
    supplierId: sanitizeFirestoreDocId(input.supplierId),
    supplierProductId: sanitizeFirestoreDocId(input.supplierProductId),
    supplierVariantId: input.supplierVariantId.trim().slice(0, 120),
    supplierSKU: input.supplierSKU.trim().slice(0, 120),
    priority: Math.max(1, Math.min(100, Math.round(input.priority || 1))),
    isActive: Boolean(input.isActive),
    updatedAt: serverTimestamp(),
  });
}

export async function saveSupplierInventoryDoc(input: {
  skartProductId: string;
  supplierId: string;
  supplierSKU: string;
  availableQuantity: number;
}): Promise<void> {
  const safeId = sanitizeFirestoreDocId(`inv_${input.skartProductId}_${input.supplierId}`);
  await setDoc(doc(db, 'inventory', safeId), {
    skartProductId: sanitizeFirestoreDocId(input.skartProductId),
    supplierId: sanitizeFirestoreDocId(input.supplierId),
    supplierSKU: input.supplierSKU.trim().slice(0, 120),
    availableQuantity: Math.max(0, Math.round(Number(input.availableQuantity) || 0)),
    lastUpdatedAt: serverTimestamp(),
  });
}

/**
 * Phase 5D: Saves normalized CJ warehouse inventory rows into the existing `inventory`
 * Firestore collection using deterministic document IDs (prevents duplicate records).
 * - Preserves existing `isValidInventoryDoc` rules untouched.
 * - Counts ONLY verified warehouse stock in `availableQuantity`.
 * - Never modifies SKART selling prices or publishes products.
 */
export async function saveCjInventorySnapshotToFirestore(
  snapshot: CjInventorySnapshotNormalized
): Promise<number> {
  if (!snapshot.warehouses.length) return 0;
  const rows = snapshot.warehouses.slice(0, 40);
  const batch = writeBatch(db);
  let written = 0;

  for (const row of rows) {
    const extProductId = (row.productId || snapshot.productId || snapshot.queryValue || 'cj_unknown').trim();
    const safeSkartRef = sanitizeFirestoreDocId(extProductId);
    const safeSupProdId = sanitizeFirestoreDocId(extProductId);
    const docId = buildCjInventoryDocId({
      supplierId: 'cjdropshipping',
      supplierProductId: extProductId,
      variantId: row.variantId || snapshot.variantId,
      warehouseId: row.warehouseId,
    });
    const skuLabel = (row.sku || snapshot.sku || row.variantId || extProductId).trim().slice(0, 120);
    const verifiedQty =
      row.verifiedWarehouseStatus === 'verified' && typeof row.verifiedStock === 'number'
        ? Math.max(0, Math.floor(row.verifiedStock))
        : 0;

    batch.set(doc(db, 'inventory', docId), {
      // Required existing firestore.rules fields
      skartProductId: safeSkartRef,
      supplierId: 'cjdropshipping',
      supplierSKU: skuLabel,
      availableQuantity: verifiedQty,
      lastUpdatedAt: serverTimestamp(),
      // Phase 5D extended fields
      productId: safeSkartRef,
      supplierProductId: safeSupProdId,
      variantId: (row.variantId || snapshot.variantId || '').slice(0, 120),
      SKU: skuLabel,
      warehouseId: row.warehouseId.slice(0, 60),
      warehouseName: row.warehouseName.slice(0, 120),
      countryCode: row.countryCode.slice(0, 8),
      verifiedStock: row.verifiedStock,
      factoryStock: row.factoryStock,
      totalStock: row.totalStock,
      verifiedWarehouseStatus: row.verifiedWarehouseStatus,
      inventoryStatus: row.inventoryStatus,
      lastSyncedAt: serverTimestamp(),
    });
    written += 1;
  }

  await batch.commit();
  await logCjCategorySyncEvent({
    operation: 'saveInventorySnapshot',
    status: 'ok',
    message: `Saved ${written} warehouse inventory record(s) for ${snapshot.queryMode}:${snapshot.queryValue} (status: ${snapshot.inventoryStatus}).`,
  }).catch(() => undefined);

  return written;
}

/**
 * Saves a verified CJ India shipping check or freight quote into the admin-only
 * `supplierShippingQuotes` collection with a deterministic ID.
 * Never invents missing delivery estimates or activates COD.
 */
export async function saveCjShippingQuoteToFirestore(input: {
  productId: string;
  variantId?: string;
  SKU: string;
  originCountry: string;
  destinationCountry: string;
  pincode?: string;
  logisticsName?: string;
  shippingCost: number | null;
  currency?: string;
  estimatedDelivery?: string;
  verificationStatus: CjShippingVerificationStatus;
  pincodeVerified?: boolean;
  unavailableReason?: string;
  sourceEndpoint?: string;
}): Promise<string> {
  const safeProductId = sanitizeFirestoreDocId(input.productId || 'cj_prod');
  const origin = input.originCountry.trim().toUpperCase().slice(0, 2);
  const dest = input.destinationCountry.trim().toUpperCase().slice(0, 2);
  if (!/^[A-Z]{2}$/.test(origin) || !/^[A-Z]{2}$/.test(dest)) {
    throw new Error('Valid 2-letter origin and destination country codes are required.');
  }
  const cleanSku = input.SKU.trim().slice(0, 120);
  if (!cleanSku) {
    throw new Error('SKU is required to save a shipping quote.');
  }

  const docId = buildCjShippingQuoteDocId({
    supplierId: 'cjdropshipping',
    productId: safeProductId,
    variantId: input.variantId || null,
    originCountry: origin,
    destinationCountry: dest,
    pincode: input.pincode || null,
    logisticsName: input.logisticsName || null,
  });

  await setDoc(doc(db, 'supplierShippingQuotes', docId), {
    supplierId: 'cjdropshipping',
    productId: safeProductId,
    variantId: (input.variantId ?? '').trim().slice(0, 120),
    SKU: cleanSku,
    originCountry: origin,
    destinationCountry: dest,
    pincode: (input.pincode ?? '').trim().slice(0, 12),
    logisticsName: (input.logisticsName ?? '').trim().slice(0, 160),
    shippingCost:
      typeof input.shippingCost === 'number' && Number.isFinite(input.shippingCost) && input.shippingCost >= 0
        ? Math.min(100000, Math.round(input.shippingCost * 100) / 100)
        : null,
    currency: (input.currency ?? '').trim().toUpperCase().slice(0, 12),
    // Store verbatim CJ aging string ONLY — never invent delivery estimates
    estimatedDelivery: (input.estimatedDelivery ?? '').trim().slice(0, 120),
    verificationStatus: input.verificationStatus,
    pincodeVerified: input.pincodeVerified === true,
    unavailableReason: redactCjSecrets(input.unavailableReason ?? '').slice(0, 400),
    sourceEndpoint: (input.sourceEndpoint ?? '').trim().slice(0, 200),
    checkedAt: serverTimestamp(),
  });

  await logCjCategorySyncEvent({
    operation: 'saveShippingQuote',
    status: input.verificationStatus === 'SHIPPING_AVAILABLE' ? 'ok' : 'warning',
    message: `Saved shipping quote ${docId} (${origin}->${dest}, status: ${input.verificationStatus}).`,
  }).catch(() => undefined);

  return docId;
}

export async function toggleAdminSupplierActive(supplierId: string, isActive: boolean): Promise<void> {
  await updateDoc(doc(db, 'suppliers', supplierId), {
    isActive,
    updatedAt: serverTimestamp(),
  });
}

export async function registerRealCjSupplierInFirestore(diag?: {
  status?: string | null;
  hasCjApiKey?: boolean | null;
  liveProductApisStatusLabel?: string | null;
} | null): Promise<void> {
  const existing = await getDoc(doc(db, 'suppliers', REAL_CJ_SUPPLIER_ID));
  if (existing.exists()) return;
  const seed = buildRealCjSupplierSeedRecord(diag);
  await saveAdminSupplier(seed, true);
}

export async function saveAdminSupplierProductMapping(
  mapping: Omit<AdminSupplierProductRecord, 'updatedAtIso'>
): Promise<void> {
  const safeId = sanitizeFirestoreDocId(mapping.supplierProductId || `sp_${mapping.productId}`);
  const safeSupplierId = sanitizeFirestoreDocId(mapping.supplierId);
  const blockCodForSku =
    isCjSupplier(safeSupplierId, null) || isDemoSupplierRecord({ supplierId: safeSupplierId });
  await setDoc(doc(db, 'supplierProducts', safeId), {
    supplierProductId: safeId,
    productId: sanitizeFirestoreDocId(mapping.productId),
    supplierId: safeSupplierId,
    supplierSKU: mapping.supplierSKU.trim().slice(0, 120),
    supplierCost: Math.max(0, Number(mapping.supplierCost) || 0),
    supplierVariantId: mapping.supplierVariantId.trim().slice(0, 120),
    wholesaleCurrency: mapping.wholesaleCurrency === 'USD' ? 'USD' : 'INR',
    stockQuantity: Math.max(0, Math.round(Number(mapping.stockQuantity) || 0)),
    codSupportedBySupplierSku: blockCodForSku ? false : Boolean(mapping.codSupportedBySupplierSku),
    ...(mapping.externalProductId
      ? { externalProductId: mapping.externalProductId.trim().slice(0, 120) }
      : {}),
    ...(mapping.externalSKU ? { externalSKU: mapping.externalSKU.trim().slice(0, 120) } : {}),
    updatedAt: serverTimestamp(),
  });
}

export async function updateSupplierProductCost(
  supplierProductId: string,
  supplierCost: number
): Promise<void> {
  await updateDoc(doc(db, 'supplierProducts', supplierProductId), {
    supplierCost: Math.max(0, Number(supplierCost) || 0),
    updatedAt: serverTimestamp(),
  });
}

// ---------------- Orders ----------------
export async function updateAdminOrderStatus(
  orderId: string,
  currentStatus: FirestoreOrderStatus,
  nextStatus: FirestoreOrderStatus
): Promise<void> {
  const allowed = getAllowedOrderTransitions(currentStatus);
  if (!allowed.includes(nextStatus)) {
    throw new Error(`Status change from ${currentStatus} to ${nextStatus} is not permitted.`);
  }
  // Never modifies paymentStatus or serverVerified from the client.
  await updateDoc(doc(db, 'orders', orderId), {
    orderStatus: nextStatus,
    updatedAt: serverTimestamp(),
  });
}

// ---------------- COD & Shipping ----------------
export async function saveCodPolicySettings(settings: AdminCodSettings): Promise<void> {
  await setDoc(doc(db, 'settings', 'cod_policy'), {
    codEnabled: Boolean(settings.codEnabled),
    minOrderAmountInr: Math.max(0, Number(settings.minOrderAmountInr) || 0),
    maxOrderAmountInr: Math.max(
      Number(settings.minOrderAmountInr) || 0,
      Number(settings.maxOrderAmountInr) || 0
    ),
    codHandlingFeeInr: Math.max(0, Math.min(500, Number(settings.codHandlingFeeInr) || 0)),
    requireVerifiedPincode: Boolean(settings.requireVerifiedPincode),
    blockedCategories: settings.blockedCategories.slice(0, 20),
    blockedSupplierIds: settings.blockedSupplierIds.slice(0, 40),
    updatedAt: serverTimestamp(),
  });
}

export async function saveShippingConfigSettings(
  settings: ShippingConfigSettings
): Promise<ShippingConfigSettings> {
  const domMin = Math.max(1, Math.min(60, Math.round(Number(settings.domesticEstimatedDaysMin) || 3)));
  const domMax = Math.max(domMin, Math.min(90, Math.round(Number(settings.domesticEstimatedDaysMax) || 6)));
  const cjMin = Math.max(1, Math.min(90, Math.round(Number(settings.cjEstimatedDaysMin) || 8)));
  const cjMax = Math.max(cjMin, Math.min(120, Math.round(Number(settings.cjEstimatedDaysMax) || 15)));

  const cleanRegions = Array.from(
    new Set(
      (settings.serviceableIndiaRegions ?? [])
        .map((r) => String(r).trim().slice(0, 40))
        .filter(Boolean)
    )
  ).slice(0, 40);

  const cleanBlockedStates = Array.from(
    new Set(
      (settings.blockedStates ?? [])
        .map((s) => String(s).trim().slice(0, 60))
        .filter(Boolean)
    )
  ).slice(0, 40);

  const cleanBlockedPincodes = Array.from(
    new Set(
      (settings.blockedPincodes ?? [])
        .map((p) => String(p).trim())
        .filter((p) => /^[1-8]\d{5}$/.test(p))
    )
  ).slice(0, 500);

  const cleanOverrides: Record<string, SupplierShippingOverrideConfig> = {};
  for (const [rawKey, ov] of Object.entries(settings.supplierShippingOverrides ?? {}).slice(0, 50)) {
    const safeSupId = sanitizeFirestoreDocId(rawKey);
    if (!safeSupId || !ov) continue;
    const forceNoCod =
      isCjSupplier(safeSupId, null) || isDemoSupplierRecord({ supplierId: safeSupId });
    const oMin = Math.max(1, Math.min(90, Math.round(Number(ov.estimatedDaysMin) || domMin)));
    const oMax = Math.max(oMin, Math.min(120, Math.round(Number(ov.estimatedDaysMax) || domMax)));
    cleanOverrides[safeSupId] = {
      supplierId: safeSupId,
      supplierLabel: (ov.supplierLabel ?? safeSupId).trim().slice(0, 80),
      enabled: ov.enabled !== false,
      shippingRateInr:
        typeof ov.shippingRateInr === 'number' && Number.isFinite(ov.shippingRateInr) && ov.shippingRateInr >= 0
          ? Math.min(50000, Math.round(ov.shippingRateInr))
          : null,
      freeAboveInr:
        typeof ov.freeAboveInr === 'number' && Number.isFinite(ov.freeAboveInr) && ov.freeAboveInr > 0
          ? Math.min(1000000, Math.round(ov.freeAboveInr))
          : null,
      estimatedDaysMin: oMin,
      estimatedDaysMax: oMax,
      serviceableRegions: Array.isArray(ov.serviceableRegions)
        ? ov.serviceableRegions.map((r) => String(r).trim().slice(0, 40)).filter(Boolean).slice(0, 20)
        : ['ALL'],
      supportsCod: forceNoCod ? false : ov.supportsCod !== false,
      ...(ov.note ? { note: String(ov.note).trim().slice(0, 240) } : {}),
    };
  }

  const normalized: ShippingConfigSettings = {
    indiaWideEnabled: Boolean(settings.indiaWideEnabled),
    requireStrictPincodeAllowlist: Boolean(settings.requireStrictPincodeAllowlist),
    serviceableIndiaRegions: cleanRegions.length > 0 ? cleanRegions : ['ALL'],
    blockedStates: cleanBlockedStates,
    blockedPincodes: cleanBlockedPincodes,
    domesticShippingRateInr: Math.max(
      0,
      Math.min(50000, Math.round(Number(settings.domesticShippingRateInr) || 0))
    ),
    domesticFreeShippingThresholdInr:
      typeof settings.domesticFreeShippingThresholdInr === 'number' &&
      Number.isFinite(settings.domesticFreeShippingThresholdInr) &&
      settings.domesticFreeShippingThresholdInr > 0
        ? Math.min(1000000, Math.round(settings.domesticFreeShippingThresholdInr))
        : null,
    remoteAreaSurchargeInr: Math.max(
      0,
      Math.min(10000, Math.round(Number(settings.remoteAreaSurchargeInr) || 0))
    ),
    remoteAreaExtraDays: Math.max(
      0,
      Math.min(30, Math.round(Number(settings.remoteAreaExtraDays) || 0))
    ),
    domesticEstimatedDaysMin: domMin,
    domesticEstimatedDaysMax: domMax,
    cjShippingEnabled: Boolean(settings.cjShippingEnabled),
    cjRequireVerifiedQuote: Boolean(settings.cjRequireVerifiedQuote),
    cjFlatShippingRateInr:
      typeof settings.cjFlatShippingRateInr === 'number' &&
      Number.isFinite(settings.cjFlatShippingRateInr) &&
      settings.cjFlatShippingRateInr >= 0
        ? Math.min(50000, Math.round(settings.cjFlatShippingRateInr))
        : null,
    cjEstimatedDaysMin: cjMin,
    cjEstimatedDaysMax: cjMax,
    supplierShippingOverrides: cleanOverrides,
    updatedAt: new Date().toISOString(),
  };

  await setDoc(doc(db, 'settings', 'shipping_config'), {
    ...normalized,
    updatedAtIso: normalized.updatedAt,
    updatedAt: serverTimestamp(),
  });

  return normalized;
}

export async function saveShippingMethodRule(method: ShippingMethod): Promise<void> {
  const safeId = sanitizeFirestoreDocId(method.id);
  await setDoc(doc(db, 'shippingMethods', safeId), {
    methodId: safeId,
    name: method.name.trim().slice(0, 80),
    supportsCod: Boolean(method.supportsCod),
    baseChargeInr: Math.max(0, Math.min(50000, Number(method.baseChargeInr) || 0)),
    estimatedDaysMin: Math.max(1, Math.round(method.estimatedDaysMin || 1)),
    estimatedDaysMax: Math.max(
      Math.max(1, Math.round(method.estimatedDaysMin || 1)),
      Math.round(method.estimatedDaysMax || 3)
    ),
    active: Boolean(method.active),
  });
}

export async function savePincodeRuleDoc(rule: PincodeRule): Promise<void> {
  const pin = rule.pincode.trim();
  if (!/^\d{6}$/.test(pin)) {
    throw new Error('PIN code must be exactly 6 digits.');
  }
  await setDoc(doc(db, 'pincodeRules', pin), {
    pincode: pin,
    city: rule.city.trim().slice(0, 80),
    state: rule.state.trim().slice(0, 80),
    serviceable: Boolean(rule.serviceable),
    supportsCod: Boolean(rule.supportsCod),
    codMaxAmountInr: Math.max(0, Number(rule.codMaxAmountInr) || 0),
    deliveryDaysOffset: Math.max(0, Math.min(30, Math.round(rule.deliveryDaysOffset || 0))),
  });
}

export async function deletePincodeRuleDoc(pincode: string): Promise<void> {
  await deleteDoc(doc(db, 'pincodeRules', pincode.trim()));
}

// ---------------- Storefront Settings ----------------
export async function saveStorefrontSettings(settings: StorefrontSettings): Promise<void> {
  await setDoc(doc(db, 'settings', 'storefront'), {
    storeName: settings.storeName.trim().slice(0, 80),
    tagline: settings.tagline.trim().slice(0, 160),
    logoUrl: settings.logoUrl.trim().slice(0, 500),
    contactEmail: settings.contactEmail.trim().slice(0, 200),
    contactPhone: settings.contactPhone.trim().slice(0, 40),
    contactAddress: settings.contactAddress.trim().slice(0, 300),
    standardDeliveryChargeInr: Math.max(0, Math.min(50000, Number(settings.standardDeliveryChargeInr) || 0)),
    freeDeliveryThresholdInr: Math.max(0, Math.min(1000000, Number(settings.freeDeliveryThresholdInr) || 0)),
    shippingPolicySummary: settings.shippingPolicySummary.trim().slice(0, 2000),
    returnPolicySummary: settings.returnPolicySummary.trim().slice(0, 2000),
    privacyPolicySummary: settings.privacyPolicySummary.trim().slice(0, 2000),
    termsSummary: settings.termsSummary.trim().slice(0, 2000),
    banners: settings.banners.slice(0, 10).map((b, i) => ({
      id: sanitizeFirestoreDocId(b.id || `banner_${i + 1}`),
      title: b.title.trim().slice(0, 120),
      subtitle: b.subtitle.trim().slice(0, 240),
      ctaLabel: b.ctaLabel.trim().slice(0, 40),
      ctaHref: b.ctaHref.trim().slice(0, 200),
      imageUrl: b.imageUrl.trim().slice(0, 500),
      active: Boolean(b.active),
    })),
    updatedAt: serverTimestamp(),
  });
}
