import {
  collection,
  getDocs,
  limit,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { Category, CategorySlug, CollectionTag, Product, ProductColorOption, ProductMedia } from '../types/product';
import { isProductVisibleOnStorefront } from './suppliers/cjProductImport';

export interface FirestoreCatalogResult {
  categories: Category[];
  products: Product[];
  source: 'firestore' | 'error';
  errorMessage?: string;
  loadedAt: string;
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
    rating: typeof data.rating === 'number' ? data.rating : 0,
    reviewCount: typeof data.reviewCount === 'number' ? data.reviewCount : 0,
    inStock: typeof data.inStock === 'boolean' ? data.inStock : false,
    stockCount: typeof data.stockQuantity === 'number' ? data.stockQuantity : 0,
    colors,
    sizes,
    media,
    collections: Array.isArray(data.collections) ? (data.collections as CollectionTag[]) : [],
    codEligibleByProduct: Boolean(data.codEligibleByProduct),
    supplierId: typeof data.supplierId === 'string' ? data.supplierId : '',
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
 * Fetches active categories and published genuine products from Cloud Firestore.
 * NEVER falls back to hardcoded demo products or fake data.
 * Any legacy document explicitly flagged `isDemoData === true` is excluded from the storefront.
 */
export async function fetchCatalogFromFirestore(): Promise<FirestoreCatalogResult> {
  try {
    const [catSnap, prodSnap] = await Promise.all([
      getDocs(query(collection(db, 'categories'), where('isActive', '==', true), limit(50))),
      getDocs(query(collection(db, 'products'), where('isActive', '==', true), limit(100))),
    ]);

    const categories = catSnap.docs.map((d) => mapDocToCategory(d.id, d.data()));
    const products = prodSnap.docs
      .filter((d) => {
        const data = d.data();
        if (data.isDemoData === true) return false;
        return isProductVisibleOnStorefront(data);
      })
      .map((d) => mapDocToProduct(d.id, d.data()));

    return {
      categories,
      products,
      source: 'firestore',
      loadedAt: new Date().toISOString(),
    };
  } catch (err) {
    return {
      categories: [],
      products: [],
      source: 'error',
      errorMessage: err instanceof Error ? err.message : 'Unable to load catalog from Firestore.',
      loadedAt: new Date().toISOString(),
    };
  }
}
