export interface CartItem {
  key: string; // `${productId}__${color}__${size}`
  productId: string;
  color: string;
  size: string;
  quantity: number;
  addedAt: string;
}

export interface DeliveryLocation {
  id: string;
  city: string;
  state: string;
  pincode: string;
  deliverySpeedDaysOffset: number;
}

export interface CustomerAddress {
  fullName: string;
  phone: string;
  email: string;
  street: string;
  landmark?: string;
  city: string;
  state: string;
  pincode: string;
}

export type PaymentMethod = 'upi' | 'cod';

export type OrderStatus =
  | 'Pending Verification'
  | 'Order Placed (Demo)'
  | 'Awaiting Fulfilment'
  | 'Packed at Partner Hub'
  | 'Shipped'
  | 'Out for Delivery'
  | 'Delivered'
  | 'Cancelled';

export interface OrderItemSnapshot {
  productId: string;
  slug: string;
  name: string;
  brand: string;
  color: string;
  size: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  partnerLabel: string;
  codSupported: boolean;
  thumbnailSrc?: string;
  artworkKey?: string;
}

export interface OrderTimelineEvent {
  status: string;
  timestamp: string;
  note: string;
  completed: boolean;
}

/**
 * Customer order draft record structure.
 * Financial totals and COD eligibility are re-verified server-side in Cloud Functions
 * before any order becomes active for supplier dispatch.
 */
export interface Order {
  orderId: string;
  createdAt: string;
  userId?: string;
  isDemoOrder: boolean;
  storageSource?: 'firestore' | 'local';
  serverVerified?: boolean;
  shippingMethodId?: string;
  shippingMethodName?: string;
  isMixedSupplierCart?: boolean;
  shipments?: Array<{
    shipmentKey: string;
    supplierId: string;
    supplierLabel: string;
    fulfilmentKind: 'cjdropshipping' | 'domestic_verified' | 'domestic_unverified';
    shippingChargeInr: number;
    estimatedDeliveryLabel: string;
    carrierLabel: string;
    prepaidOnly: boolean;
  }>;
  paymentMethod: PaymentMethod;
  paymentStatus:
    | 'Pending Verification'
    | 'Verified Paid'
    | 'Cash on Delivery'
    | 'Payment Failed'
    | 'Refund Pending'
    | 'Partially Refunded'
    | 'Refunded'
    | 'Draft — Pending Server Verification';
  paymentId?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  refundStatus?: 'none' | 'initiated' | 'processed' | 'failed';
  supplierFulfilmentStatus?: 'blocked_unpaid' | 'awaiting_server_review' | 'not_applicable';
  upiId?: string;
  status: OrderStatus;
  estimatedDeliveryRange: string;
  customer: CustomerAddress;
  items: OrderItemSnapshot[];
  pricing: {
    subtotal: number;
    mrpTotal: number;
    discountSavings: number;
    deliveryCharge: number;
    codHandlingFee: number;
    grandTotal: number;
  };
  timeline: OrderTimelineEvent[];
}

export interface DemoUser {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  role?: 'customer' | 'admin';
  emailVerified?: boolean;
  createdAt: string;
  defaultAddress?: Partial<CustomerAddress>;
}

export interface DemoUserRecord extends DemoUser {
  /** Demo-only obfuscated local field; never used for real authentication. */
  demoCredentialHash: string;
}

export interface CodEligibilityResult {
  eligible: boolean;
  ineligibleItems: Array<{
    productId: string;
    name: string;
    reason: string;
  }>;
  summaryMessage: string;
}

export interface CartPricingBreakdown {
  itemCount: number;
  subtotal: number;
  mrpTotal: number;
  discountSavings: number;
  deliveryCharge: number;
  freeDeliveryThreshold: number;
  amountToFreeDelivery: number;
  codHandlingFee: number;
  grandTotal: number;
  /** True when at least one cart item has an unverified/unknown actual shipping cost. */
  hasUnverifiedShipping?: boolean;
}
