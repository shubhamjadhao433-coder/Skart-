export type CategorySlug =
  | 'electronics'
  | 'fashion'
  | 'shoes'
  | 'beauty'
  | 'home-kitchen'
  | 'toys'
  | 'lifestyle';

export interface Category {
  slug: CategorySlug;
  name: string;
  description: string;
  itemCountLabel: string;
  image?: string;
  artworkKey?: string;
  accentHex: string;
}

export interface ProductColorOption {
  name: string;
  hex: string;
}

export interface ProductMedia {
  id: string;
  type: 'photo' | 'artwork';
  src?: string;
  artworkKey?: string;
  alt: string;
  cropClass?: string;
  toneClass?: string;
  caption?: string;
}

export type CollectionTag = 'trending' | 'best-seller' | 'todays-deal';

/**
 * Customer-facing product model.
 * References supplier capability through sanitized fulfilment metadata computed by catalogService.
 */
export interface Product {
  id: string;
  slug: string;
  name: string;
  brand: string;
  category: CategorySlug;
  shortDescription: string;
  description: string;
  highlights: string[];
  price: number; // Selling price in INR
  originalPrice: number; // MRP in INR
  rating: number;
  reviewCount: number;
  inStock: boolean;
  stockCount: number;
  colors: ProductColorOption[];
  sizes: string[];
  media: ProductMedia[];
  collections: CollectionTag[];
  /** Product-level COD flag; final COD eligibility ALSO requires supplier.supportsCod === true. */
  codEligibleByProduct: boolean;
  supplierId: string;
  /** Clearly distinguishes local/seeded demo catalog items from future live supplier items. */
  isDemoData?: boolean;
  dataSource?: 'firestore' | 'demo';
  /** Sanitized customer-facing fulfilment summary attached by catalogService. */
  fulfilmentSummary: {
    partnerLabel: string;
    fulfilmentTypeLabel: string;
    supportedShippingMethodIds: string[];
    estimatedDaysMin: number;
    estimatedDaysMax: number;
    supportsCod: boolean;
    codExplanation: string;
    returnWindowDays: number;
    freeDeliveryEligible: boolean;
    shippingChargeInr: number;
    /** False when actual shipping cost has not been verified from a supplier/shipping quote. */
    shippingChargeKnown?: boolean;
  };
}

export type SortOption = 'featured' | 'price-asc' | 'price-desc' | 'rating-desc' | 'discount-desc';

export interface ProductFilterState {
  search: string;
  category: CategorySlug | 'all';
  collection: CollectionTag | 'all';
  minPrice: number | null;
  maxPrice: number | null;
  minRating: number;
  codOnly: boolean;
  inStockOnly: boolean;
  sortBy: SortOption;
}
