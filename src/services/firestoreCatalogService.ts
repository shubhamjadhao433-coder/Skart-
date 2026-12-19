import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { CATEGORIES } from '../data/categories';
import { RAW_PRODUCTS } from '../data/products';
import { DEFAULT_ADMIN_COD_SETTINGS, PINCODE_RULES, SHIPPING_METHODS } from '../data/shippingAndCod';
import { SUPPLIER_PARTNERS, SUPPLIER_PRODUCT_MAPPINGS } from '../data/suppliers';
import { db } from '../lib/firebase';
import type { Category, CategorySlug, CollectionTag, Product, ProductColorOption, ProductMedia } from '../types/product';
import { catalogService } from './catalogService';
import { isProductVisibleOnStorefront } from './suppliers/cjProductImport';

export interface FirestoreCatalogResult {
  categories: Category[];
  products: Product[];
  source: 'firestore' | 'demo';
  loadedAt: string;
}

function mapDocToCategory(id: string, data: Record<string, unknown>): Category {
  return {
    slug: (typeof data.slug === 'string' ? data.slug : id) as CategorySlug,
    name: typeof data.name === 'string' ? data.name : id,
    description: typeof data.description === 'string' ? data.description : '',
    itemCountLabel: typeof data.itemCountLabel === 'string' ? data.itemCountLabel : 'Demo items',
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
  const supportsCod = Boolean(data.codEligibleByProduct && data.supplierSupportsCod);

  return {
    id: typeof data.productId === 'string' ? data.productId : id,
    slug: typeof data.slug === 'string' ? data.slug : id,
    name: typeof data.name === 'string' ? data.name : 'Product',
    brand: typeof data.brand === 'string' ? data.brand : 'SKART',
    category: (typeof data.categoryId === 'string' ? data.categoryId : 'electronics') as CategorySlug,
    shortDescription: typeof data.shortDescription === 'string' ? data.shortDescription : '',
    description: typeof data.description === 'string' ? data.description : '',
    highlights: Array.isArray(data.highlights) ? data.highlights.map(String) : [],
    price: sellingPrice,
    originalPrice: Math.max(sellingPrice, compareAtPrice),
    rating: typeof data.rating === 'number' ? data.rating : 4.5,
    reviewCount: typeof data.reviewCount === 'number' ? data.reviewCount : 0,
    inStock: typeof data.inStock === 'boolean' ? data.inStock : true,
    stockCount: typeof data.stockQuantity === 'number' ? data.stockQuantity : 0,
    colors,
    sizes,
    media,
    collections: Array.isArray(data.collections) ? (data.collections as CollectionTag[]) : [],
    codEligibleByProduct: Boolean(data.codEligibleByProduct),
    supplierId: typeof data.supplierId === 'string' ? data.supplierId : 'sup-mumbai-express',
    isDemoData: data.isDemoData !== false,
    dataSource: 'firestore',
    fulfilmentSummary: {
      partnerLabel:
        typeof data.supplierRefLabel === 'string' ? data.supplierRefLabel : 'SKART Partner Hub',
      fulfilmentTypeLabel:
        typeof data.fulfilmentTypeLabel === 'string'
          ? data.fulfilmentTypeLabel
          : 'Domestic Fulfilment Hub',
      supportedShippingMethodIds: Array.isArray(data.supportedShippingMethodIds)
        ? data.supportedShippingMethodIds.map(String)
        : ['ship-standard-ground'],
      estimatedDaysMin: typeof data.estimatedDaysMin === 'number' ? data.estimatedDaysMin : 3,
      estimatedDaysMax: typeof data.estimatedDaysMax === 'number' ? data.estimatedDaysMax : 6,
      supportsCod,
      codExplanation:
        typeof data.codExplanation === 'string'
          ? data.codExplanation
          : 'COD availability is verified at checkout by PIN code, shipping method, and order value.',
      returnWindowDays: typeof data.returnWindowDays === 'number' ? data.returnWindowDays : 7,
      freeDeliveryEligible:
        typeof data.freeDeliveryEligible === 'boolean'
          ? data.freeDeliveryEligible
          : sellingPrice >= 999,
      shippingChargeInr:
        typeof data.shippingChargeInr === 'number'
          ? data.shippingChargeInr
          : sellingPrice >= 999
            ? 0
            : 79,
    },
  };
}

/**
 * Fetches active categories and products from Cloud Firestore (bounded one-time reads).
 * Falls back cleanly to clearly labelled local demo products if collections are empty or offline.
 */
export async function fetchCatalogFromFirestore(): Promise<FirestoreCatalogResult> {
  try {
    const [catSnap, prodSnap] = await Promise.all([
      getDocs(query(collection(db, 'categories'), where('isActive', '==', true), limit(50))),
      getDocs(query(collection(db, 'products'), where('isActive', '==', true), limit(100))),
    ]);

    if (catSnap.empty || prodSnap.empty) {
      return {
        categories: CATEGORIES,
        products: catalogService.getAllProducts().map((p) => ({
          ...p,
          isDemoData: true,
          dataSource: 'demo',
        })),
        source: 'demo',
        loadedAt: new Date().toISOString(),
      };
    }

    const categories = catSnap.docs.map((d) => mapDocToCategory(d.id, d.data()));
    const products = prodSnap.docs
      .filter((d) => isProductVisibleOnStorefront(d.data()))
      .map((d) => mapDocToProduct(d.id, d.data()));

    return {
      categories,
      products,
      source: 'firestore',
      loadedAt: new Date().toISOString(),
    };
  } catch {
    return {
      categories: CATEGORIES,
      products: catalogService.getAllProducts().map((p) => ({
        ...p,
        isDemoData: true,
        dataSource: 'demo',
      })),
      source: 'demo',
      loadedAt: new Date().toISOString(),
    };
  }
}

/**
 * Admin-only catalog bootstrap helper.
 * Populates Firestore with the 7 clearly-flagged demo categories, 21 demo products,
 * disabled supplier records, private supplierProducts cost records, shipping methods,
 * PIN rules, and default COD policy settings.
 * Firestore security rules reject this call for any non-admin user.
 */
export async function seedDemoCatalogAsAdmin(): Promise<{
  categoriesSeeded: number;
  productsSeeded: number;
  suppliersSeeded: number;
}> {
  const catalogProducts = catalogService.getAllProducts();
  const batch = writeBatch(db);

  // 1. Categories
  for (const cat of CATEGORIES) {
    batch.set(doc(db, 'categories', cat.slug), {
      categoryId: cat.slug,
      name: cat.name,
      slug: cat.slug,
      description: cat.description,
      image: cat.image ?? '',
      artworkKey: cat.artworkKey ?? '',
      accentHex: cat.accentHex,
      itemCountLabel: cat.itemCountLabel,
      isActive: true,
      updatedAt: serverTimestamp(),
    });
  }

  // 2. Public Products (NO wholesale costs or API secrets!)
  for (const prod of catalogProducts) {
    const raw = RAW_PRODUCTS.find((r) => r.id === prod.id);
    const variants = prod.colors.flatMap((c) =>
      prod.sizes.map((s) => ({
        color: c.name,
        colorHex: c.hex,
        size: s,
        inStock: prod.inStock,
      }))
    );

    batch.set(doc(db, 'products', prod.id), {
      productId: prod.id,
      slug: prod.slug,
      name: prod.name,
      brand: prod.brand,
      categoryId: prod.category,
      shortDescription: prod.shortDescription,
      description: prod.description,
      highlights: prod.highlights,
      images: prod.media.map((m) => ({
        id: m.id,
        type: m.type,
        src: m.src ?? '',
        artworkKey: m.artworkKey ?? '',
        alt: m.alt,
        cropClass: m.cropClass ?? '',
      })),
      sellingPrice: prod.price,
      compareAtPrice: prod.originalPrice,
      variants,
      colors: prod.colors,
      sizes: prod.sizes,
      collections: prod.collections,
      rating: prod.rating,
      reviewCount: prod.reviewCount,
      inStock: prod.inStock,
      stockQuantity: prod.stockCount,
      codEligibleByProduct: raw?.codEligibleByProduct ?? false,
      isDemoData: true,
      isActive: true,
      supplierId: prod.supplierId,
      supplierRefLabel: prod.fulfilmentSummary.partnerLabel,
      fulfilmentTypeLabel: prod.fulfilmentSummary.fulfilmentTypeLabel,
      supportedShippingMethodIds: prod.fulfilmentSummary.supportedShippingMethodIds,
      supplierSupportsCod: prod.fulfilmentSummary.supportsCod,
      codExplanation: prod.fulfilmentSummary.codExplanation,
      returnWindowDays: prod.fulfilmentSummary.returnWindowDays,
      estimatedDaysMin: prod.fulfilmentSummary.estimatedDaysMin,
      estimatedDaysMax: prod.fulfilmentSummary.estimatedDaysMax,
      shippingChargeInr: prod.fulfilmentSummary.shippingChargeInr,
      freeDeliveryEligible: prod.fulfilmentSummary.freeDeliveryEligible,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 3. Private Suppliers (Admin/Functions ONLY, all marked disabled_not_configured)
  const supplierList = Object.values(SUPPLIER_PARTNERS);
  for (const sup of supplierList) {
    batch.set(doc(db, 'suppliers', sup.id), {
      supplierId: sup.id,
      supplierName: sup.name,
      adapterKey: sup.adapterKey,
      integrationStatus: 'disabled_not_configured',
      supportsCod: sup.supportsCod,
      warehouseCountry: sup.warehouse.countryCode,
      isActive: false, // Disabled until live credentials are configured
      updatedAt: serverTimestamp(),
    });
  }

  // 4. Private Supplier Products (Admin/Functions ONLY — costs isolated here!)
  for (const map of SUPPLIER_PRODUCT_MAPPINGS) {
    const spId = `sp_${map.skartProductId}`;
    batch.set(doc(db, 'supplierProducts', spId), {
      supplierProductId: spId,
      productId: map.skartProductId,
      supplierId: map.supplierId,
      supplierSKU: map.supplierSku,
      supplierCost: map.supplierPurchaseCost,
      supplierVariantId: map.variants[0]?.supplierVariantId ?? '',
      wholesaleCurrency: map.wholesaleCurrency,
      stockQuantity: map.stockQuantity,
      codSupportedBySupplierSku: map.paymentEligibility.codSupportedBySku,
      updatedAt: serverTimestamp(),
    });
  }

  // 5. Shipping Methods
  for (const method of SHIPPING_METHODS) {
    batch.set(doc(db, 'shippingMethods', method.id), {
      methodId: method.id,
      name: method.name,
      supportsCod: method.supportsCod,
      baseChargeInr: method.baseChargeInr,
      estimatedDaysMin: method.estimatedDaysMin,
      estimatedDaysMax: method.estimatedDaysMax,
      active: method.active,
    });
  }

  // 6. PIN Code Rules
  for (const rule of Object.values(PINCODE_RULES)) {
    batch.set(doc(db, 'pincodeRules', rule.pincode), {
      pincode: rule.pincode,
      city: rule.city,
      state: rule.state,
      serviceable: rule.serviceable,
      supportsCod: rule.supportsCod,
      codMaxAmountInr: rule.codMaxAmountInr,
      deliveryDaysOffset: rule.deliveryDaysOffset,
    });
  }

  // 7. Global COD Policy
  batch.set(doc(db, 'settings', 'cod_policy'), {
    codEnabled: DEFAULT_ADMIN_COD_SETTINGS.codEnabled,
    minOrderAmountInr: DEFAULT_ADMIN_COD_SETTINGS.minOrderAmountInr,
    maxOrderAmountInr: DEFAULT_ADMIN_COD_SETTINGS.maxOrderAmountInr,
    codHandlingFeeInr: DEFAULT_ADMIN_COD_SETTINGS.codHandlingFeeInr,
    requireVerifiedPincode: DEFAULT_ADMIN_COD_SETTINGS.requireVerifiedPincode,
    blockedCategories: DEFAULT_ADMIN_COD_SETTINGS.blockedCategories,
    updatedAt: serverTimestamp(),
  });

  await batch.commit();

  return {
    categoriesSeeded: CATEGORIES.length,
    productsSeeded: catalogProducts.length,
    suppliersSeeded: supplierList.length,
  };
}
