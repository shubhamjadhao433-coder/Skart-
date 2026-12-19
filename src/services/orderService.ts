import type {
  CartItem,
  CustomerAddress,
  DeliveryLocation,
  Order,
  OrderItemSnapshot,
  PaymentMethod,
} from '../types/order';
import type { Product } from '../types/product';
import { calculateCartPricing, formatEstimatedDeliveryWindow } from '../utils/commerce';
import { evaluatePaymentEligibility } from './payment/paymentEligibilityEngine';

export interface CreateDemoOrderInput {
  cartItems: CartItem[];
  products: Product[];
  customer: CustomerAddress;
  location: DeliveryLocation;
  paymentMethod: PaymentMethod;
  shippingMethodId?: string;
  shippingMethodName?: string;
  deliveryChargeOverride?: number;
  estimatedDaysMinOverride?: number;
  estimatedDaysMaxOverride?: number;
  storageSource?: 'firestore' | 'local';
  upiId?: string;
  userId?: string;
}

export function generateDemoOrderId(): string {
  const num = 100000 + Math.floor(Math.random() * 899999);
  return `SKT-${num}`;
}

export function buildDemoOrder(input: CreateDemoOrderInput): Order {
  const {
    cartItems,
    products,
    customer,
    location,
    paymentMethod,
    shippingMethodId = 'ship-standard-ground',
    shippingMethodName = 'Standard Ground',
    deliveryChargeOverride,
    estimatedDaysMinOverride,
    estimatedDaysMaxOverride,
    storageSource = 'local',
    upiId,
    userId,
  } = input;
  const productMap = new Map(products.map((p) => [p.id, p]));

  const pricing = calculateCartPricing(cartItems, products, paymentMethod);

  // Enforce all 7 eligibility checks before accepting a COD draft.
  const eligibility = evaluatePaymentEligibility({
    cartItems,
    products,
    pincode: customer.pincode,
    shippingMethodId,
    subtotal: pricing.subtotal,
  });
  if (paymentMethod === 'cod' && !eligibility.codAllowed) {
    throw new Error(eligibility.codSummary);
  }

  const effectiveDeliveryCharge =
    typeof deliveryChargeOverride === 'number'
      ? Math.max(0, deliveryChargeOverride)
      : pricing.deliveryCharge;
  const effectiveCodFee =
    paymentMethod === 'cod' ? eligibility.codHandlingFeeInr : 0;
  const effectiveGrandTotal = pricing.subtotal + effectiveDeliveryCharge + effectiveCodFee;

  const now = new Date();
  const formattedNow = now.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const maxMinDays =
    estimatedDaysMinOverride ??
    cartItems.reduce((acc, item) => {
      const p = productMap.get(item.productId);
      return Math.max(acc, p?.fulfilmentSummary.estimatedDaysMin ?? 3);
    }, 2);
  const maxMaxDays =
    estimatedDaysMaxOverride ??
    cartItems.reduce((acc, item) => {
      const p = productMap.get(item.productId);
      return Math.max(acc, p?.fulfilmentSummary.estimatedDaysMax ?? 5);
    }, 4);

  const items: OrderItemSnapshot[] = cartItems
    .map((item): OrderItemSnapshot | null => {
      const p = productMap.get(item.productId);
      if (!p) return null;
      const firstMedia = p.media[0];
      return {
        productId: p.id,
        slug: p.slug,
        name: p.name,
        brand: p.brand,
        color: item.color,
        size: item.size,
        quantity: item.quantity,
        unitPrice: p.price,
        lineTotal: p.price * item.quantity,
        partnerLabel: p.fulfilmentSummary.partnerLabel,
        codSupported: p.fulfilmentSummary.supportsCod,
        thumbnailSrc: firstMedia?.type === 'photo' ? firstMedia.src : undefined,
        artworkKey: firstMedia?.type === 'artwork' ? firstMedia.artworkKey : undefined,
      };
    })
    .filter((x): x is OrderItemSnapshot => x !== null);

  return {
    orderId: generateDemoOrderId(),
    createdAt: now.toISOString(),
    userId,
    isDemoOrder: true,
    storageSource,
    serverVerified: false,
    shippingMethodId,
    shippingMethodName,
    paymentMethod,
    paymentStatus: 'Draft — Pending Server Verification',
    upiId: paymentMethod === 'upi' ? upiId?.trim() : undefined,
    status: 'Pending Verification',
    estimatedDeliveryRange: formatEstimatedDeliveryWindow(
      maxMinDays,
      maxMaxDays,
      location.deliverySpeedDaysOffset
    ),
    customer,
    items,
    pricing: {
      subtotal: pricing.subtotal,
      mrpTotal: pricing.mrpTotal,
      discountSavings: pricing.discountSavings,
      deliveryCharge: effectiveDeliveryCharge,
      codHandlingFee: effectiveCodFee,
      grandTotal: effectiveGrandTotal,
    },
    timeline: [
      {
        status: 'Pending Verification',
        timestamp: formattedNow,
        note:
          storageSource === 'firestore'
            ? 'Order request draft saved to your account. No payment was charged and no live supplier order was sent.'
            : 'Local preview draft recorded in this browser. Sign in with Google to save order drafts to your account.',
        completed: true,
      },
      {
        status: 'Awaiting Fulfilment',
        timestamp: 'Pending Server Verification',
        note: 'Server-side Cloud Functions will re-verify prices, inventory, and COD eligibility before supplier dispatch.',
        completed: false,
      },
      {
        status: 'Shipped',
        timestamp: 'Pending',
        note: 'Multi-supplier tracking updates activate once external supplier APIs are connected.',
        completed: false,
      },
      {
        status: 'Delivered',
        timestamp: 'Estimated',
        note: formatEstimatedDeliveryWindow(maxMinDays, maxMaxDays, location.deliverySpeedDaysOffset),
        completed: false,
      },
    ],
  };
}
