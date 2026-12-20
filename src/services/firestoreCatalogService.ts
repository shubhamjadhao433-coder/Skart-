import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { DEFAULT_ADMIN_COD_SETTINGS, PINCODE_RULES, SHIPPING_METHODS } from '../data/shippingAndCod';
import type { AdminCodSettings, PincodeRule, ShippingMethod } from '../types/payment';
import type {
  Category,
  CategorySlug,
  CollectionTag,
  Product,
  ProductColorOption,
  ProductMedia,
  SortOption,
} from '../types/product';
import type { RemoteProductLookupIssue } from '../utils/cartValidation';
import {
  DEFAULT_SHIPPING_CONFIG_SETTINGS,
  type ShippingConfigSettings,
} from './shipping/shippingEngine';
import {
  clampCatalogPageSize,
  DEFAULT_CATALOG_PAGE_SIZE,
  mergeUniqueProducts,
  resolveFirestoreOrderSpec,
} from '../utils/catalogPagination';
import { isProductVisibleOnStorefront } from './suppliers/cjProductImport';
import {
  resolveHonestShippingSummary,
  resolveProductCodEligibility,
} from './suppliers/supplierEligibility';

export interface FirestoreCatalogResult {
  categories: Category[];
  products: Product[];
  nextCursor: QueryDocumentSnapshot | null;
  hasMore: boolean;
  source: 'firestore' | 'error';
  errorMessage?: string;
  loadedAt: string;
}

export interface FirestoreCatalogPageResult {
  products: Product[];
  nextCursor: QueryDocumentSnapshot | null;
  hasMore: boolean;
  source: 'firestore' | 'error';
  errorMessage?: string;
  usedFallbackQuery?: boolean;
}

export interface FetchCatalogPageParams {
  pageSize?: number;
  category?: CategorySlug | 'all';
  sortBy?: SortOption;
  cursor?: QueryDocumentSnapshot | null;
}

function mapDocToCategory(id: string, data: Record<string, unknown>): Category {
  return {
    slug: (typeof data.slug === 'string' ? data.slug : id) as CategorySlug,
    name: typeof data.name === 'string' ? data.name : id,
    description: typeof data.description === 'string' ? data.description : '',
    itemCountLabel: typeof data.itemCountLabel === 'string' ? data.itemCountLabel : '',
    image: typeof data.image === 'string' && data.image.length > 0 ? data.image : undefined,
    artworkKey: typeof data.artworkKey === 'string' && data.artworkKey.length > 0 ? data.artworkKey : undefined,
    accentHex: typeof data.accentHex === 'string' ? data.accentHex : '#7C3AED',
  };
}

function mapDocToProduct(id: string, data: Record<string, unknown>): Product {
  const imagesRaw = Array.isArray(data.images) ? data.images : [];
  const media: ProductMedia[] =
    imagesRaw.length > 0
      ? imagesRaw.map((item, idx) => {
          if (item && typeof item === 'object') {
            const obj = item as Record<string, unknown>;
            return {
              id: typeof obj.id === 'string' ? obj.id : `m${idx + 1}`,
              type: obj.type === 'artwork' ? 'artwork' : 'photo',
              src: typeof obj.src === 'string' ? obj.src : undefined,
              artworkKey: typeof obj.artworkKey === 'string' ? obj.artworkKey : undefined,
              alt: typeof obj.alt === 'string' ? obj.alt : String(data.name ?? 'Product'),
              cropClass: typeof obj.cropClass === 'string' ? obj.cropClass : undefined,
            };
          }
          return {
            id: `m${idx + 1}`,
            type: 'photo',
            src: typeof item === 'string' ? item : undefined,
            alt: String(data.name ?? 'Product'),
          };
        })
      : [];

  const colorsRaw = Array.isArray(data.colors) ? data.colors : [];
  const colors: ProductColorOption[] =
    colorsRaw.length > 0
      ? colorsRaw.map((c) => {
          const obj = (c ?? {}) as Record<string, unknown>;
          return {
            name: typeof obj.name === 'string' ? obj.name : 'Standard',
            hex: typeof obj.hex === 'string' ? obj.hex : '#111827',
          };
        })
      : [{ name: 'Standard', hex: '#111827' }];

  const sizesRaw = Array.isArray(data.sizes) ? data.sizes : [];
  const sizes = sizesRaw.length > 0 ? sizesRaw.map((s) => String(s)) : ['One Size'];

  const sellingPrice = typeof data.sellingPrice === 'number' ? data.sellingPrice : 0;
  const compareAtPrice =
    typeof data.compareAtPrice === 'number' ? data.compareAtPrice : sellingPrice;
  const supplierId = typeof data.supplierId === 'string' ? data.supplierId : '';

  const codDecision = resolveProductCodEligibility({
    supplierId,
    isDemoSupplier: data.isDemoData === true,
    supplierVerificationStatus:
      typeof data.supplierVerificationStatus === 'string'
        ? data.supplierVerificationStatus
        : undefined,
    supplierVerifiedFlag: data.supplierVerified === true,
    supplierSupportsCod: data.supplierSupportsCod === true,
    codEligibleByProduct: data.codEligibleByProduct === true,
  });

  const shippingSummary = resolveHonestShippingSummary({
    shippingChargeInr: data.shippingChargeInr,
    freeDeliveryEligible: data.freeDeliveryEligible,
    shippingVerified: data.shippingVerified === true,
  });

  return {
    id,
    slug: typeof data.slug === 'string' ? data.slug : id,
    name: typeof data.name === 'string' ? data.name : 'Product',
    brand: typeof data.brand === 'string' ? data.brand : 'SKART',
    category: (typeof data.categoryId === 'string' ? data.categoryId : 'electronics') as CategorySlug,
    shortDescription: typeof data.shortDescription === 'string' ? data.shortDescription : '',
    description: typeof data.description === 'string' ? data.description : '',
    highlights: Array.isArray(data.highlights) ? data.highlights.map(String) : [],
    price: sellingPrice,
    originalPrice: Math.max(sellingPrice, compareAtPrice),
    rating: typeof data.rating === 'number' ? data.rating : 0,
    reviewCount: typeof data.reviewCount === 'number' ? data.reviewCount : 0,
    inStock: typeof data.inStock === 'boolean' ? data.inStock : false,
    stockCount: typeof data.stockQuantity === 'number' ? data.stockQuantity : 0,
    colors,
    sizes,
    media,
    collections: Array.isArray(data.collections) ? (data.collections as CollectionTag[]) : [],
    codEligibleByProduct: Boolean(data.codEligibleByProduct),
    supplierId,
    isDemoData: data.isDemoData === true,
    dataSource: 'firestore',
    fulfilmentSummary: {
      partnerLabel:
        typeof data.supplierRefLabel === 'string' ? data.supplierRefLabel : 'SKART Partner Hub',
      fulfilmentTypeLabel:
        typeof data.fulfilmentTypeLabel === 'string'
          ? data.fulfilmentTypeLabel
          : 'Managed Fulfilment',
      supportedShippingMethodIds: Array.isArray(data.supportedShippingMethodIds)
        ? data.supportedShippingMethodIds.map(String)
        : ['ship-standard-ground'],
      estimatedDaysMin: typeof data.estimatedDaysMin === 'number' ? data.estimatedDaysMin : 3,
      estimatedDaysMax: typeof data.estimatedDaysMax === 'number' ? data.estimatedDaysMax : 6,
      supportsCod: codDecision.supportsCod,
      codExplanation: codDecision.codExplanation,
      returnWindowDays: typeof data.returnWindowDays === 'number' ? data.returnWindowDays : 7,
      freeDeliveryEligible: shippingSummary.freeDeliveryEligible,
      shippingChargeInr: shippingSummary.shippingChargeInr,
      shippingChargeKnown: shippingSummary.shippingChargeKnown,
    },
  };
}

function isMissingIndexError(err: unknown): boolean {
  const code = (err as { code?: string })?.code ?? '';
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return code === 'failed-precondition' || msg.includes('requires an index');
}

/**
 * Scalable cursor-based Firestore catalogue query.
 * - Uses bounded `pageSize + 1` lookahead to detect `hasMore`.
 * - Appends `orderBy(documentId())` tiebreaker for deterministic pagination.
 * - Deduplicates mapped items by `product.id`.
 * - Excludes demo, inactive, unpublished, and invalid-price records.
 * - Falls back safely to a single-index cursor query if a composite index is missing.
 */
export async function fetchCatalogPageFromFirestore(
  params: FetchCatalogPageParams = {}
): Promise<FirestoreCatalogPageResult> {
  const safeLimit = clampCatalogPageSize(params.pageSize ?? DEFAULT_CATALOG_PAGE_SIZE);
  const category = params.category && params.category !== 'all' ? params.category : null;
  const orderSpec = resolveFirestoreOrderSpec(params.sortBy);

  const runQuery = async (useFallback: boolean) => {
    const constraints: QueryConstraint[] = [where('isActive', '==', true)];
    if (!useFallback && category) {
      constraints.push(where('categoryId', '==', category));
    }
    if (!useFallback) {
      constraints.push(orderBy(orderSpec.field, orderSpec.direction));
    }
    constraints.push(orderBy(documentId()));
    if (params.cursor) {
      constraints.push(startAfter(params.cursor));
    }
    constraints.push(limit(safeLimit + 1));

    const snap = await getDocs(query(collection(db, 'products'), ...constraints));
    const hasMore = snap.docs.length > safeLimit;
    const pageDocs = hasMore ? snap.docs.slice(0, safeLimit) : snap.docs;
    const nextCursor = hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null;

    const mapped = pageDocs
      .filter((d) => {
        const data = d.data();
        if (data.isDemoData === true) return false;
        if (category && useFallback && data.categoryId !== category) return false;
        return isProductVisibleOnStorefront(data);
      })
      .map((d) => mapDocToProduct(d.id, d.data()));

    return {
      products: mergeUniqueProducts([], mapped),
      nextCursor,
      hasMore,
      source: 'firestore' as const,
      usedFallbackQuery: useFallback,
    };
  };

  try {
    return await runQuery(false);
  } catch (err) {
    if (isMissingIndexError(err)) {
      try {
        return await runQuery(true);
      } catch (fallbackErr) {
        return {
          products: [],
          nextCursor: null,
          hasMore: false,
          source: 'error',
          errorMessage:
            fallbackErr instanceof Error
              ? fallbackErr.message
              : 'Unable to load catalog page from Firestore.',
        };
      }
    }
    return {
      products: [],
      nextCursor: null,
      hasMore: false,
      source: 'error',
      errorMessage:
        err instanceof Error ? err.message : 'Unable to load catalog page from Firestore.',
    };
  }
}

/**
 * Fetches active categories and the bounded first page of published genuine products
 * from Cloud Firestore. Never loads thousands of products in one request.
 */
export async function fetchCatalogFromFirestore(
  pageSize: number = DEFAULT_CATALOG_PAGE_SIZE
): Promise<FirestoreCatalogResult> {
  try {
    const [catSnap, firstPage] = await Promise.all([
      getDocs(query(collection(db, 'categories'), where('isActive', '==', true), limit(50))),
      fetchCatalogPageFromFirestore({ pageSize, category: 'all', sortBy: 'featured' }),
    ]);

    const categories = catSnap.docs.map((d) => mapDocToCategory(d.id, d.data()));

    return {
      categories,
      products: firstPage.products,
      nextCursor: firstPage.nextCursor,
      hasMore: firstPage.hasMore,
      source: firstPage.source,
      errorMessage: firstPage.errorMessage,
      loadedAt: new Date().toISOString(),
    };
  } catch (err) {
    return {
      categories: [],
      products: [],
      nextCursor: null,
      hasMore: false,
      source: 'error',
      errorMessage: err instanceof Error ? err.message : 'Unable to load catalog from Firestore.',
      loadedAt: new Date().toISOString(),
    };
  }
}

/**
 * Fetches a single published product by slug directly from Firestore so deep links
 * (`/products/:slug`) work reliably even when the product is beyond page 1.
 */
export async function fetchProductBySlugFromFirestore(slug: string): Promise<Product | null> {
  const cleanSlug = slug.trim();
  if (!cleanSlug) return null;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'products'),
        where('isActive', '==', true),
        where('slug', '==', cleanSlug),
        limit(1)
      )
    );
    if (snap.empty) return null;
    const d = snap.docs[0];
    const data = d.data();
    if (data.isDemoData === true || !isProductVisibleOnStorefront(data)) return null;
    return mapDocToProduct(d.id, data);
  } catch {
    return null;
  }
}

/**
 * Resolves exact cart product IDs directly from Firestore `products/{productId}` (supporting
 * products beyond page 1 and cleanly classifying deleted vs unpublished/demo products without
 * fabricating fake records).
 */
export async function fetchProductsByIdsFromFirestore(
  rawIds: string[]
): Promise<{
  resolvedProducts: Product[];
  issues: Record<string, RemoteProductLookupIssue>;
}> {
  const uniqueIds = Array.from(
    new Set(rawIds.map((s) => s.trim()).filter((s) => s.length > 0 && s.length <= 128))
  ).slice(0, 40);

  const resolvedProducts: Product[] = [];
  const issues: Record<string, RemoteProductLookupIssue> = {};

  await Promise.all(
    uniqueIds.map(async (requestedId) => {
      try {
        let foundDoc: { id: string; data: () => Record<string, unknown> } | null = null;

        try {
          const directSnap = await getDoc(doc(db, 'products', requestedId));
          if (directSnap.exists()) {
            foundDoc = directSnap as { id: string; data: () => Record<string, unknown> };
          }
        } catch {
          // Firestore security rules deny `get` when a doc does not exist (`resource == null`)
          // or is inactive/DRAFT; fall through to bounded `list` queries (`allow list: if true`).
        }

        if (!foundDoc) {
          const byDocId = await getDocs(
            query(
              collection(db, 'products'),
              where('isActive', '==', true),
              where(documentId(), '==', requestedId),
              limit(1)
            )
          );
          if (!byDocId.empty) {
            foundDoc = byDocId.docs[0] as { id: string; data: () => Record<string, unknown> };
          }
        }

        if (!foundDoc) {
          const bySlug = await getDocs(
            query(
              collection(db, 'products'),
              where('isActive', '==', true),
              where('slug', '==', requestedId),
              limit(1)
            )
          );
          if (!bySlug.empty) {
            foundDoc = bySlug.docs[0] as { id: string; data: () => Record<string, unknown> };
          }
        }

        if (!foundDoc) {
          const byProductId = await getDocs(
            query(
              collection(db, 'products'),
              where('isActive', '==', true),
              where('productId', '==', requestedId),
              limit(1)
            )
          );
          if (!byProductId.empty) {
            foundDoc = byProductId.docs[0] as { id: string; data: () => Record<string, unknown> };
          }
        }

        if (!foundDoc) {
          issues[requestedId] = {
            reason: 'deleted_or_missing',
            message: `Product "${requestedId}" does not exist or is no longer available in the SKART catalogue. Remove it to continue checkout.`,
            product: null,
          };
          return;
        }

        const data = foundDoc.data();
        const mapped = mapDocToProduct(foundDoc.id, data);

        if (data.isDemoData === true) {
          issues[requestedId] = {
            reason: 'demo_product',
            message: `"${mapped.name}" is a legacy demo item and cannot be purchased.`,
            product: mapped,
          };
          return;
        }

        if (!isProductVisibleOnStorefront(data)) {
          issues[requestedId] = {
            reason: 'unpublished_or_inactive',
            message: `"${mapped.name}" is currently unpublished or unavailable for purchase.`,
            product: mapped,
          };
          return;
        }

        resolvedProducts.push(mapped);
      } catch {
        // Fallback if network is unreachable: avoid silently wiping customer's valid items,
        // but mark lookup attempt failed rather than spinning forever in cartSyncing.
        issues[requestedId] = {
          reason: 'deleted_or_missing',
          message: `Product "${requestedId}" could not be verified in the SKART catalogue.`,
          product: null,
        };
      }
    })
  );

  return { resolvedProducts, issues };
}

export interface PublicShippingAndCodConfig {
  shippingMethods: ShippingMethod[];
  pincodeRules: Record<string, PincodeRule>;
  codSettings: AdminCodSettings;
  shippingConfig: ShippingConfigSettings;
}

/**
 * Loads customer-readable shipping methods, PIN rules, COD policy, and India-wide
 * shipping configuration from Firestore (failing over cleanly to defaults if not yet seeded).
 */
export async function fetchPublicShippingAndCodConfig(): Promise<PublicShippingAndCodConfig> {
  const result: PublicShippingAndCodConfig = {
    shippingMethods: SHIPPING_METHODS,
    pincodeRules: { ...PINCODE_RULES },
    codSettings: { ...DEFAULT_ADMIN_COD_SETTINGS },
    shippingConfig: { ...DEFAULT_SHIPPING_CONFIG_SETTINGS },
  };

  try {
    const [methodsSnap, pinSnap, codSnap, shipConfigSnap] = await Promise.all([
      getDocs(query(collection(db, 'shippingMethods'), limit(50))).catch(() => null),
      getDocs(query(collection(db, 'pincodeRules'), limit(250))).catch(() => null),
      getDoc(doc(db, 'settings', 'cod_policy')).catch(() => null),
      getDoc(doc(db, 'settings', 'shipping_config')).catch(() => null),
    ]);

    if (methodsSnap && !methodsSnap.empty) {
      const loadedMethods: ShippingMethod[] = methodsSnap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: typeof data.id === 'string' ? data.id : d.id,
            name: String(data.name ?? d.id),
            description: String(data.description ?? ''),
            carrierLabel: String(data.carrierLabel ?? ''),
            supportsCod: data.supportsCod === true,
            baseChargeInr: typeof data.baseChargeInr === 'number' ? data.baseChargeInr : 79,
            freeAboveInr: typeof data.freeAboveInr === 'number' ? data.freeAboveInr : null,
            estimatedDaysMin: typeof data.estimatedDaysMin === 'number' ? data.estimatedDaysMin : 3,
            estimatedDaysMax: typeof data.estimatedDaysMax === 'number' ? data.estimatedDaysMax : 6,
            isCrossBorder: data.isCrossBorder === true,
            active: data.active !== false,
          };
        })
        .filter((m) => m.active);
      if (loadedMethods.length > 0) {
        result.shippingMethods = loadedMethods;
      }
    }

    if (pinSnap && !pinSnap.empty) {
      const mergedPins: Record<string, PincodeRule> = { ...PINCODE_RULES };
      pinSnap.docs.forEach((d) => {
        const data = d.data() as Record<string, unknown>;
        const pin = typeof data.pincode === 'string' ? data.pincode : d.id;
        mergedPins[pin] = {
          pincode: pin,
          city: String(data.city ?? ''),
          state: String(data.state ?? ''),
          serviceable: data.serviceable !== false,
          supportsCod: data.supportsCod === true,
          codMaxAmountInr: typeof data.codMaxAmountInr === 'number' ? data.codMaxAmountInr : 0,
          deliveryDaysOffset: typeof data.deliveryDaysOffset === 'number' ? data.deliveryDaysOffset : 0,
          ...(typeof data.note === 'string' ? { note: data.note } : {}),
        };
      });
      result.pincodeRules = mergedPins;
    }

    if (codSnap?.exists()) {
      const c = codSnap.data() as Record<string, unknown>;
      result.codSettings = {
        codEnabled: c.codEnabled !== false,
        minOrderAmountInr: typeof c.minOrderAmountInr === 'number' ? c.minOrderAmountInr : 199,
        maxOrderAmountInr: typeof c.maxOrderAmountInr === 'number' ? c.maxOrderAmountInr : 10000,
        codHandlingFeeInr: typeof c.codHandlingFeeInr === 'number' ? c.codHandlingFeeInr : 0,
        requireVerifiedPincode: c.requireVerifiedPincode !== false,
        blockedCategories: Array.isArray(c.blockedCategories) ? c.blockedCategories.map(String) : [],
        blockedSupplierIds: Array.isArray(c.blockedSupplierIds) ? c.blockedSupplierIds.map(String) : [],
        updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : new Date().toISOString(),
      };
    }

    if (shipConfigSnap?.exists()) {
      const s = shipConfigSnap.data() as Record<string, unknown>;
      result.shippingConfig = {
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
            ? (s.supplierShippingOverrides as ShippingConfigSettings['supplierShippingOverrides'])
            : {},
        updatedAt:
          typeof s.updatedAt === 'string'
            ? s.updatedAt
            : DEFAULT_SHIPPING_CONFIG_SETTINGS.updatedAt,
      };
    }
  } catch {
    // Preserve safe default fallback
  }

  return result;
}
