import type {
  CartItem,
  CartPricingBreakdown,
  CodEligibilityResult,
  CustomerAddress,
  PaymentMethod,
} from '../types/order';
import type { Product, ProductFilterState } from '../types/product';

export const FREE_DELIVERY_THRESHOLD_INR = 999;
export const STANDARD_DELIVERY_FEE_INR = 79;
export const COD_HANDLING_FEE_INR = 0;

export function formatInr(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `₹${safe.toLocaleString('en-IN')}`;
}

export function getDiscountPercentage(price: number, originalPrice: number): number {
  if (!Number.isFinite(price) || !Number.isFinite(originalPrice) || originalPrice <= price || originalPrice <= 0) {
    return 0;
  }
  return Math.round(((originalPrice - price) / originalPrice) * 100);
}

export function sanitizeFirestoreDocId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'item';
}

export function buildCartItemKey(productId: string, color: string, size: string): string {
  const pid = productId.replace(/[^a-zA-Z0-9_-]/g, '-');
  const col = sanitizeFirestoreDocId(color);
  const sz = sanitizeFirestoreDocId(size);
  return `${pid}__${col}__${sz}`.slice(0, 120);
}

export function calculateCartPricing(
  cartItems: CartItem[],
  products: Product[],
  paymentMethod: PaymentMethod = 'upi',
  options?: {
    shippingChargeOverrideInr?: number | null;
    shippingChargeKnownOverride?: boolean;
  }
): CartPricingBreakdown {
  const productMap = new Map(products.map((p) => [p.id, p]));

  let itemCount = 0;
  let subtotal = 0;
  let mrpTotal = 0;
  let maxPartnerShipping = 0;
  let hasUnverifiedShipping = false;
  let allVerifiedFree = true;

  for (const item of cartItems) {
    const product = productMap.get(item.productId);
    if (!product || item.quantity <= 0) continue;

    itemCount += item.quantity;
    subtotal += product.price * item.quantity;
    mrpTotal += Math.max(product.originalPrice, product.price) * item.quantity;
    if (product.fulfilmentSummary.shippingChargeKnown === false) {
      hasUnverifiedShipping = true;
      allVerifiedFree = false;
    } else if (!product.fulfilmentSummary.freeDeliveryEligible) {
      allVerifiedFree = false;
    }
    if (product.fulfilmentSummary.shippingChargeInr > maxPartnerShipping) {
      maxPartnerShipping = product.fulfilmentSummary.shippingChargeInr;
    }
  }

  const discountSavings = Math.max(0, mrpTotal - subtotal);
  const hasExplicitOverride =
    typeof options?.shippingChargeOverrideInr === 'number' &&
    Number.isFinite(options.shippingChargeOverrideInr) &&
    options.shippingChargeOverrideInr >= 0;

  const deliveryCharge =
    itemCount === 0
      ? 0
      : hasExplicitOverride
        ? Math.round(options!.shippingChargeOverrideInr!)
        : hasUnverifiedShipping
          ? 0
          : allVerifiedFree
            ? 0
            : maxPartnerShipping;
  const effectiveUnverifiedShipping =
    itemCount > 0 &&
    options?.shippingChargeKnownOverride !== true &&
    !hasExplicitOverride &&
    hasUnverifiedShipping;
  const amountToFreeDelivery = 0;
  const codHandlingFee = itemCount > 0 && paymentMethod === 'cod' ? COD_HANDLING_FEE_INR : 0;
  const grandTotal = subtotal + deliveryCharge + codHandlingFee;

  return {
    itemCount,
    subtotal,
    mrpTotal,
    discountSavings,
    deliveryCharge,
    freeDeliveryThreshold: 0,
    amountToFreeDelivery,
    codHandlingFee,
    grandTotal,
    hasUnverifiedShipping: effectiveUnverifiedShipping,
  };
}

/**
 * COD is permitted ONLY when every item in the cart satisfies both:
 *   1. Product allows COD (codEligibleByProduct === true)
 *   2. Fulfilment partner supports COD (reflected in fulfilmentSummary.supportsCod === true)
 */
export function evaluateCodEligibility(cartItems: CartItem[], products: Product[]): CodEligibilityResult {
  if (cartItems.length === 0) {
    return {
      eligible: false,
      ineligibleItems: [],
      summaryMessage: 'Add items to check Cash on Delivery eligibility.',
    };
  }

  const productMap = new Map(products.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const ineligibleItems: CodEligibilityResult['ineligibleItems'] = [];

  for (const item of cartItems) {
    if (seen.has(item.productId)) continue;
    seen.add(item.productId);
    const product = productMap.get(item.productId);
    if (!product) continue;

    if (!product.fulfilmentSummary.supportsCod || !product.codEligibleByProduct) {
      ineligibleItems.push({
        productId: product.id,
        name: product.name,
        reason: product.fulfilmentSummary.codExplanation,
      });
    }
  }

  if (ineligibleItems.length > 0) {
    const names = ineligibleItems.map((i) => i.name).join(', ');
    return {
      eligible: false,
      ineligibleItems,
      summaryMessage: `Cash on Delivery is unavailable because ${names} require${ineligibleItems.length === 1 ? 's' : ''} prepaid UPI fulfilment.`,
    };
  }

  return {
    eligible: true,
    ineligibleItems: [],
    summaryMessage: 'All items and fulfilment partners in your cart support Cash on Delivery.',
  };
}

export function filterAndSortProducts(products: Product[], filters: ProductFilterState): Product[] {
  const query = filters.search.trim().toLowerCase();

  const filtered = products.filter((p) => {
    if (filters.category !== 'all' && p.category !== filters.category) return false;
    if (filters.collection !== 'all' && !p.collections.includes(filters.collection)) return false;
    if (filters.minPrice !== null && p.price < filters.minPrice) return false;
    if (filters.maxPrice !== null && p.price > filters.maxPrice) return false;
    if (filters.minRating > 0 && p.rating < filters.minRating) return false;
    if (filters.codOnly && !p.fulfilmentSummary.supportsCod) return false;
    if (filters.inStockOnly && !p.inStock) return false;

    if (query) {
      const haystack = `${p.name} ${p.brand} ${p.category} ${p.shortDescription} ${p.description}`.toLowerCase();
      return haystack.includes(query);
    }

    return true;
  });

  const sorted = [...filtered];
  switch (filters.sortBy) {
    case 'price-asc':
      sorted.sort((a, b) => a.price - b.price);
      break;
    case 'price-desc':
      sorted.sort((a, b) => b.price - a.price);
      break;
    case 'rating-desc':
      sorted.sort((a, b) => b.rating - a.rating || b.reviewCount - a.reviewCount);
      break;
    case 'discount-desc':
      sorted.sort(
        (a, b) =>
          getDiscountPercentage(b.price, b.originalPrice) -
          getDiscountPercentage(a.price, a.originalPrice)
      );
      break;
    case 'featured':
    default:
      sorted.sort((a, b) => {
        const aScore = (a.collections.includes('best-seller') ? 2 : 0) + (a.collections.includes('trending') ? 1 : 0);
        const bScore = (b.collections.includes('best-seller') ? 2 : 0) + (b.collections.includes('trending') ? 1 : 0);
        return bScore - aScore || b.reviewCount - a.reviewCount;
      });
      break;
  }

  return sorted;
}

export function formatEstimatedDeliveryWindow(minDays: number, maxDays: number, offsetDays = 0): string {
  const start = Math.max(1, minDays + offsetDays);
  const end = Math.max(start + 1, maxDays + offsetDays);
  return `${start}–${end} business days`;
}

export function validateEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function validateUpiId(upiId: string): boolean {
  return /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/.test(upiId.trim());
}

export function validateIndianPincode(pincode: string): boolean {
  return /^[1-8]\d{5}$/.test(pincode.trim());
}

export function validatePhone(phone: string): boolean {
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 13;
}

export function validateCheckoutAddress(address: CustomerAddress): Record<string, string> {
  const errors: Record<string, string> = {};
  if (address.fullName.trim().length < 2) {
    errors.fullName = 'Please enter your full name.';
  }
  if (!validatePhone(address.phone)) {
    errors.phone = 'Enter a valid 10-digit mobile number.';
  }
  if (!validateEmail(address.email)) {
    errors.email = 'Enter a valid email address.';
  }
  if (address.street.trim().length < 6) {
    errors.street = 'Enter house number, building, and street address.';
  }
  if (address.city.trim().length < 2) {
    errors.city = 'Enter your city.';
  }
  if (address.state.trim().length < 2) {
    errors.state = 'Enter your state.';
  }
  if (!validateIndianPincode(address.pincode)) {
    errors.pincode = 'Enter a valid 6-digit PIN code.';
  }
  return errors;
}

export interface StorefrontInventoryDecision {
  status: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'UNKNOWN';
  purchasable: boolean;
  label: string;
  /** Stock availability alone never promises a delivery date. */
  deliveryPromisedByStock: false;
}

/**
 * Customer storefront readiness guard for supplier-backed items (Phase 5D).
 * - Only verified IN_STOCK / LOW_STOCK (> 0) items are purchasable.
 * - OUT_OF_STOCK and UNKNOWN items are strictly blocked from purchase.
 * - Never presents UNKNOWN inventory as confirmed available.
 */
export function evaluateStorefrontInventoryAvailability(params: {
  status: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'UNKNOWN' | undefined;
  verifiedStock: number | null | undefined;
}): StorefrontInventoryDecision {
  const status = params.status ?? 'UNKNOWN';
  const verified =
    typeof params.verifiedStock === 'number' && Number.isFinite(params.verifiedStock)
      ? Math.floor(params.verifiedStock)
      : null;

  if (status === 'IN_STOCK' && verified !== null && verified > 0) {
    return {
      status: 'IN_STOCK',
      purchasable: true,
      label: `In stock (${verified} verified)`,
      deliveryPromisedByStock: false,
    };
  }
  if (status === 'LOW_STOCK' && verified !== null && verified > 0) {
    return {
      status: 'LOW_STOCK',
      purchasable: true,
      label: `Low stock — ${verified} verified left`,
      deliveryPromisedByStock: false,
    };
  }
  if (status === 'OUT_OF_STOCK') {
    return {
      status: 'OUT_OF_STOCK',
      purchasable: false,
      label: 'Out of stock',
      deliveryPromisedByStock: false,
    };
  }
  return {
    status: 'UNKNOWN',
    purchasable: false,
    label: 'Availability unverified — currently unavailable',
    deliveryPromisedByStock: false,
  };
}

export type ShippingVerificationStatus =
  | 'SHIPPING_AVAILABLE'
  | 'SHIPPING_UNAVAILABLE'
  | 'SHIPPING_UNKNOWN'
  | 'PINCODE_NOT_VERIFIED'
  | 'QUOTE_EXPIRED';

export interface CheckoutShippingEligibilityDecision {
  eligible: boolean;
  status: ShippingVerificationStatus;
  reason: string;
  shippingCost: number | null;
  currency: string;
  /** Never display an unverified delivery estimate at checkout. */
  deliveryPromiseAllowed: boolean;
  estimatedDeliveryLabel: string;
  /** COD stays strictly disabled unless separately verified for the supplier & PIN code. */
  codAllowed: boolean;
}

/**
 * Future checkout shipping eligibility guard (Phase 5E).
 * - Requires destination IN, matching product/variant, active method, and unexpired verified quote.
 * - Rejects unverified PIN codes and expired quotes.
 * - Never promises delivery based solely on warehouse stock.
 * - Keeps COD disabled unless separately verified.
 */
export function evaluateCheckoutShippingEligibility(params: {
  destinationCountry: string;
  productId: string;
  variantId?: string;
  quoteProductId?: string;
  quoteVariantId?: string;
  logisticsName?: string;
  shippingCost?: number | null;
  currency?: string;
  estimatedDelivery?: string;
  verificationStatus?: ShippingVerificationStatus;
  pincode?: string;
  pincodeVerified?: boolean;
  checkedAtIso?: string;
  quoteTtlMs?: number;
  codSeparatelyVerified?: boolean;
  nowMs?: number;
}): CheckoutShippingEligibilityDecision {
  const dest = params.destinationCountry.trim().toUpperCase();
  const baseBlock = {
    eligible: false,
    shippingCost: null,
    currency: params.currency || 'USD',
    deliveryPromiseAllowed: false,
    estimatedDeliveryLabel: '',
    codAllowed: false,
  };

  if (dest !== 'IN') {
    return {
      ...baseBlock,
      status: 'SHIPPING_UNAVAILABLE',
      reason: 'Only Indian (IN) delivery destinations are supported.',
    };
  }
  if (!params.productId.trim() || !params.quoteProductId || params.quoteProductId !== params.productId) {
    return {
      ...baseBlock,
      status: 'SHIPPING_UNKNOWN',
      reason: 'No matching shipping quote exists for this product.',
    };
  }
  if (params.variantId && params.quoteVariantId && params.variantId !== params.quoteVariantId) {
    return {
      ...baseBlock,
      status: 'SHIPPING_UNKNOWN',
      reason: 'Shipping quote does not match the selected variant.',
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = params.quoteTtlMs ?? 6 * 60 * 60 * 1000;
  if (!params.checkedAtIso) {
    return {
      ...baseBlock,
      status: 'SHIPPING_UNKNOWN',
      reason: 'Shipping quote timestamp is missing.',
    };
  }
  const checkedMs = Date.parse(params.checkedAtIso);
  if (!Number.isFinite(checkedMs) || nowMs - checkedMs > ttlMs) {
    return {
      ...baseBlock,
      status: 'QUOTE_EXPIRED',
      reason: 'Shipping quote has expired and must be recalculated.',
    };
  }

  if (params.verificationStatus === 'SHIPPING_UNAVAILABLE') {
    return {
      ...baseBlock,
      status: 'SHIPPING_UNAVAILABLE',
      reason: 'No shipping method is available for India.',
    };
  }
  if (params.verificationStatus === 'QUOTE_EXPIRED') {
    return {
      ...baseBlock,
      status: 'QUOTE_EXPIRED',
      reason: 'Shipping quote has expired.',
    };
  }
  if (params.verificationStatus === 'PINCODE_NOT_VERIFIED' || (params.pincode && params.pincodeVerified !== true)) {
    return {
      ...baseBlock,
      status: 'PINCODE_NOT_VERIFIED',
      reason: 'PIN-code-level delivery has not been verified for this Indian address.',
    };
  }
  if (
    params.verificationStatus !== 'SHIPPING_AVAILABLE' ||
    !params.logisticsName?.trim() ||
    typeof params.shippingCost !== 'number' ||
    !Number.isFinite(params.shippingCost) ||
    params.shippingCost < 0
  ) {
    return {
      ...baseBlock,
      status: 'SHIPPING_UNKNOWN',
      reason: 'A valid verified shipping quote is required before checkout.',
    };
  }

  const cleanEst = (params.estimatedDelivery ?? '').trim();
  return {
    eligible: true,
    status: 'SHIPPING_AVAILABLE',
    reason: 'Verified shipping quote is valid for India.',
    shippingCost: params.shippingCost,
    currency: (params.currency || 'USD').toUpperCase(),
    deliveryPromiseAllowed: cleanEst.length > 0,
    estimatedDeliveryLabel: cleanEst,
    codAllowed: params.codSeparatelyVerified === true,
  };
}


