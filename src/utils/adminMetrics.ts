import type {
  AdminCategoryRecord,
  AdminCustomerRecord,
  AdminOrderRecord,
  AdminProductRecord,
  DashboardMetrics,
  FirestoreOrderStatus,
  StorefrontSettings,
} from '../types/admin';

export const DEFAULT_STOREFRONT_SETTINGS: StorefrontSettings = {
  storeName: 'SKART',
  tagline: 'Shop Anything, Anywhere',
  logoUrl: '',
  contactEmail: 'support@skart.example',
  contactPhone: '+91 22 4000 0000',
  contactAddress: 'Mumbai, Maharashtra, India',
  standardDeliveryChargeInr: 79,
  freeDeliveryThresholdInr: 999,
  shippingPolicySummary:
    'Standard ground delivery typically takes 3–6 business days. Express air lanes are prepaid UPI only.',
  returnPolicySummary:
    'Eligible items can be requested for return within 7–14 days depending on category and supplier policy.',
  privacyPolicySummary:
    'Customer profile, cart, wishlist, and order data are isolated per account inside Cloud Firestore.',
  termsSummary:
    'Orders saved in this storefront remain pending verification until server-side payment and supplier integrations are enabled.',
  banners: [],
};

export const DEFAULT_CATEGORIES_SEED: Array<{
  categoryId: string;
  name: string;
  slug: string;
  description: string;
  accentHex: string;
  itemCountLabel: string;
}> = [
  {
    categoryId: 'electronics',
    name: 'Electronics',
    slug: 'electronics',
    description: 'Headphones, wearables, and everyday desk tech.',
    accentHex: '#7C3AED',
    itemCountLabel: 'Electronics',
  },
  {
    categoryId: 'fashion',
    name: 'Fashion',
    slug: 'fashion',
    description: 'Essential outerwear, knits, and daily layers.',
    accentHex: '#111827',
    itemCountLabel: 'Fashion',
  },
  {
    categoryId: 'shoes',
    name: 'Shoes',
    slug: 'shoes',
    description: 'Runners, court lows, and recovery slides.',
    accentHex: '#F97316',
    itemCountLabel: 'Shoes',
  },
  {
    categoryId: 'beauty',
    name: 'Beauty',
    slug: 'beauty',
    description: 'Botanical skincare serums, mists, and tools.',
    accentHex: '#9333EA',
    itemCountLabel: 'Beauty',
  },
  {
    categoryId: 'home-kitchen',
    name: 'Home & Kitchen',
    slug: 'home-kitchen',
    description: 'Kettles, stoneware, and counter essentials.',
    accentHex: '#0F766E',
    itemCountLabel: 'Home & Kitchen',
  },
  {
    categoryId: 'toys',
    name: 'Toys',
    slug: 'toys',
    description: 'STEM kits, wooden blocks, and puzzles.',
    accentHex: '#EA580C',
    itemCountLabel: 'Toys',
  },
  {
    categoryId: 'lifestyle',
    name: 'Lifestyle',
    slug: 'lifestyle',
    description: 'Carry totes, tumblers, and desk objects.',
    accentHex: '#4F46E5',
    itemCountLabel: 'Lifestyle',
  },
];

/**
 * Computes real dashboard metrics solely from Firestore records.
 * Revenue counts ONLY orders explicitly verified on the server (`serverVerified === true`)
 * with `paymentStatus === 'paid'`. Drafts or unverified orders NEVER inflate revenue.
 */
export function computeDashboardMetrics(input: {
  products: Pick<AdminProductRecord, 'isActive'>[];
  categories: Pick<AdminCategoryRecord, 'isActive'>[];
  customers: Pick<AdminCustomerRecord, 'role'>[];
  orders: Pick<AdminOrderRecord, 'orderStatus' | 'paymentStatus' | 'serverVerified' | 'totalAmount'>[];
}): DashboardMetrics {
  const totalProducts = input.products.length;
  const activeProducts = input.products.filter((p) => p.isActive).length;
  const totalCategories = input.categories.length;
  const totalCustomers = input.customers.filter((c) => c.role === 'customer').length;
  const totalOrders = input.orders.length;

  const pendingStatuses = new Set<FirestoreOrderStatus>([
    'pending_verification',
    'awaiting_fulfilment',
  ]);
  const pendingOrders = input.orders.filter((o) => pendingStatuses.has(o.orderStatus)).length;
  const cancelledOrders = input.orders.filter((o) => o.orderStatus === 'cancelled').length;

  const verifiedPaidOrders = input.orders.filter(
    (o) => o.paymentStatus === 'paid' && o.serverVerified === true
  );
  const verifiedPaidRevenue = verifiedPaidOrders.reduce(
    (sum, o) => sum + (Number.isFinite(o.totalAmount) ? o.totalAmount : 0),
    0
  );

  return {
    totalProducts,
    activeProducts,
    totalCategories,
    totalCustomers,
    totalOrders,
    pendingOrders,
    cancelledOrders,
    verifiedPaidRevenue,
    verifiedPaidOrderCount: verifiedPaidOrders.length,
  };
}

export interface MarginCalculation {
  hasValidCost: boolean;
  profitInr: number;
  grossMarginPct: number;
  markupPct: number;
  isLossMaking: boolean;
}

/**
 * Calculates gross margin, estimated profit, and markup for admin pricing management.
 * Keeps invalid/missing wholesale costs clearly flagged instead of assuming zero cost.
 */
export function computeMarginMetrics(
  sellingPrice: number,
  supplierCost: number | null | undefined
): MarginCalculation {
  if (
    typeof supplierCost !== 'number' ||
    !Number.isFinite(supplierCost) ||
    supplierCost < 0 ||
    !Number.isFinite(sellingPrice) ||
    sellingPrice <= 0
  ) {
    return {
      hasValidCost: false,
      profitInr: 0,
      grossMarginPct: 0,
      markupPct: 0,
      isLossMaking: false,
    };
  }

  const profitInr = Math.round((sellingPrice - supplierCost) * 100) / 100;
  const grossMarginPct = Math.round(((sellingPrice - supplierCost) / sellingPrice) * 1000) / 10;
  const markupPct =
    supplierCost > 0
      ? Math.round(((sellingPrice - supplierCost) / supplierCost) * 1000) / 10
      : 0;

  return {
    hasValidCost: true,
    profitInr,
    grossMarginPct,
    markupPct,
    isLossMaking: profitInr < 0,
  };
}

const ORDER_STATUS_TRANSITIONS: Record<FirestoreOrderStatus, FirestoreOrderStatus[]> = {
  pending_verification: ['awaiting_fulfilment', 'cancelled'],
  awaiting_fulfilment: ['confirmed', 'cancelled'],
  confirmed: ['shipped', 'cancelled'],
  shipped: ['delivered'],
  delivered: ['return_requested'],
  cancelled: [],
  return_requested: ['cancelled'],
};

export function getAllowedOrderTransitions(current: FirestoreOrderStatus): FirestoreOrderStatus[] {
  return ORDER_STATUS_TRANSITIONS[current] ?? [];
}

export function formatOrderStatusLabel(status: FirestoreOrderStatus): string {
  switch (status) {
    case 'pending_verification':
      return 'Pending Verification';
    case 'awaiting_fulfilment':
      return 'Awaiting Fulfilment';
    case 'confirmed':
      return 'Confirmed';
    case 'shipped':
      return 'Shipped';
    case 'delivered':
      return 'Delivered';
    case 'cancelled':
      return 'Cancelled';
    case 'return_requested':
      return 'Return Requested';
    default:
      return status;
  }
}

export function formatPaymentStatusLabel(status: string): string {
  switch (status) {
    case 'pending_verification':
      return 'Pending Verification';
    case 'awaiting_payment':
      return 'Awaiting Payment';
    case 'paid':
      return 'Verified Paid';
    case 'cod_pending_delivery':
      return 'COD Pending Delivery';
    case 'failed':
      return 'Failed';
    case 'refunded':
      return 'Refunded';
    default:
      return status;
  }
}

export function isSafeHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//');
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function slugifyText(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'item'
  );
}

export function validateStorefrontSettingsInput(
  input: StorefrontSettings
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (input.storeName.trim().length < 2) {
    errors.storeName = 'Store name must be at least 2 characters.';
  }
  if (!isSafeHttpUrl(input.logoUrl)) {
    errors.logoUrl = 'Logo URL must start with https://, http://, or /.';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.contactEmail.trim())) {
    errors.contactEmail = 'Enter a valid contact email address.';
  }
  if (
    !Number.isFinite(input.standardDeliveryChargeInr) ||
    input.standardDeliveryChargeInr < 0 ||
    input.standardDeliveryChargeInr > 50000
  ) {
    errors.standardDeliveryChargeInr = 'Delivery charge must be between ₹0 and ₹50,000.';
  }
  if (
    !Number.isFinite(input.freeDeliveryThresholdInr) ||
    input.freeDeliveryThresholdInr < 0 ||
    input.freeDeliveryThresholdInr > 1000000
  ) {
    errors.freeDeliveryThresholdInr = 'Free delivery threshold must be ₹0 or higher.';
  }
  for (const banner of input.banners) {
    if (banner.imageUrl && !isSafeHttpUrl(banner.imageUrl)) {
      errors[`banner_${banner.id}`] = `Banner "${banner.title || banner.id}" has an invalid image URL.`;
    }
    if (banner.ctaHref && !isSafeHttpUrl(banner.ctaHref)) {
      errors[`banner_href_${banner.id}`] = `Banner "${banner.title || banner.id}" has an invalid link URL.`;
    }
  }
  return errors;
}
