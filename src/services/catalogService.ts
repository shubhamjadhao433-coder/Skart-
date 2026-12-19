import { CATEGORIES } from '../data/categories';
import { RAW_PRODUCTS } from '../data/products';
import { SUPPLIER_PARTNERS } from '../data/suppliers';
import type { Category, CategorySlug, CollectionTag, Product } from '../types/product';

/**
 * Customer-facing catalog service.
 * Maps internal supplier partner capabilities into sanitized customer-facing fulfilment
 * summaries without exposing wholesale prices, supplier codes, or API tokens.
 */
function getFulfilmentTypeLabel(adapterKey?: string): string {
  switch (adapterKey) {
    case 'authorized_brand':
      return 'Authorized Brand Partner';
    case 'cjdropshipping':
      return 'Cross-Border Dropship Partner';
    case 'indian_domestic':
    default:
      return 'Domestic Fulfilment Hub';
  }
}

function attachFulfilmentSummary(): Product[] {
  return RAW_PRODUCTS.map((raw) => {
    const partner = SUPPLIER_PARTNERS[raw.supplierId];
    const partnerSupportsCod = Boolean(partner && partner.active && partner.supportsCod);
    const effectiveCod = raw.codEligibleByProduct && partnerSupportsCod;

    let codExplanation =
      'Eligible for COD check — final availability is verified at checkout by PIN code, shipping method, and order value.';
    if (!partnerSupportsCod) {
      codExplanation = partner?.codNote ?? 'This fulfilment partner requires prepaid UPI.';
    } else if (!raw.codEligibleByProduct) {
      codExplanation = 'Prepaid UPI only — this specific product is excluded from Cash on Delivery.';
    }

    const freeDeliveryEligible = raw.price >= (partner?.freeShippingThresholdInr ?? 999);

    return {
      ...raw,
      fulfilmentSummary: {
        partnerLabel: partner?.name ?? 'SKART Partner Hub',
        fulfilmentTypeLabel: getFulfilmentTypeLabel(partner?.adapterKey),
        supportedShippingMethodIds: partner?.supportedShippingMethodIds ?? ['ship-standard-ground'],
        estimatedDaysMin: partner?.baseDeliveryDaysMin ?? 3,
        estimatedDaysMax: partner?.baseDeliveryDaysMax ?? 6,
        supportsCod: effectiveCod,
        codExplanation,
        returnWindowDays: partner?.returnWindowDays ?? 7,
        freeDeliveryEligible,
        shippingChargeInr: freeDeliveryEligible ? 0 : (partner?.shippingFeeInr ?? 79),
      },
    };
  });
}

const CATALOG_PRODUCTS: Product[] = attachFulfilmentSummary();

export const catalogService = {
  getCategories(): Category[] {
    return CATEGORIES;
  },

  getCategoryBySlug(slug: CategorySlug): Category | undefined {
    return CATEGORIES.find((c) => c.slug === slug);
  },

  getAllProducts(): Product[] {
    return CATALOG_PRODUCTS;
  },

  getProductById(id: string): Product | undefined {
    return CATALOG_PRODUCTS.find((p) => p.id === id);
  },

  getProductBySlug(slug: string): Product | undefined {
    return CATALOG_PRODUCTS.find((p) => p.slug === slug);
  },

  getProductsByCollection(tag: CollectionTag): Product[] {
    return CATALOG_PRODUCTS.filter((p) => p.collections.includes(tag));
  },

  getRelatedProducts(product: Product, limit = 4): Product[] {
    const sameCategory = CATALOG_PRODUCTS.filter(
      (p) => p.category === product.category && p.id !== product.id
    );
    if (sameCategory.length >= limit) {
      return sameCategory.slice(0, limit);
    }
    const others = CATALOG_PRODUCTS.filter(
      (p) => p.category !== product.category && p.id !== product.id
    );
    return [...sameCategory, ...others].slice(0, limit);
  },
};
