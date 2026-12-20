export type PaymentGatewayStatus =
  | 'created'
  | 'authorized'
  | 'captured'
  | 'failed'
  | 'refund_pending'
  | 'partially_refunded'
  | 'refunded';

export type RefundGatewayStatus =
  | 'initiated'
  | 'processed'
  | 'failed';

export type VerifiedOrderStatus =
  | 'awaiting_payment'
  | 'confirmed'
  | 'failed'
  | 'refund_pending'
  | 'partially_refunded'
  | 'refunded';

export type SupplierFulfilmentGateStatus =
  | 'blocked_unpaid'
  | 'awaiting_server_review'
  | 'not_applicable';

export type RazorpayMode = 'test' | 'live' | 'unconfigured';

export interface RazorpayPublicConfig {
  configured: boolean;
  mode: RazorpayMode;
  checkoutEnabled: boolean;
  liveRefundsEnabled: boolean;
  currency: 'INR';
  supportedMethods: Array<'upi' | 'card' | 'netbanking'>;
  message: string;
}

export interface ServerOrderLineItemInput {
  productId: string;
  color: string;
  size: string;
  quantity: number;
}

export interface ServerVerifiedOrderLineItem {
  productId: string;
  name: string;
  color: string;
  size: string;
  quantity: number;
  unitPriceInr: number;
  compareAtPriceInr: number;
  lineTotalInr: number;
  supplierId: string;
  isCjProduct: boolean;
}

export interface ServerShipmentSummary {
  shipmentKey: string;
  supplierId: string;
  supplierLabel: string;
  fulfilmentKind: 'cjdropshipping' | 'domestic_verified' | 'domestic_unverified';
  carrierLabel: string;
  estimatedDeliveryLabel: string;
  shippingChargeInr: number;
  shippingSource: string;
  shippingVerified: boolean;
  prepaidOnly: boolean;
  codAllowed: boolean;
  itemIds: string[];
}

export interface ServerPricingSummary {
  currency: 'INR';
  subtotalInr: number;
  mrpTotalInr: number;
  discountSavingsInr: number;
  shippingChargeInr: number;
  totalAmountInr: number;
  totalAmountPaise: number;
  shippingMethodId: string;
  shippingMethodName: string;
  hasCjItems: boolean;
  isMixedSupplierCart?: boolean;
  mixedCartNotice?: string | null;
  shipments?: ServerShipmentSummary[];
  codAllowedForOrder: boolean;
  items: ServerVerifiedOrderLineItem[];
}

export interface CustomerDeliveryAddressInput {
  fullName: string;
  phone: string;
  email: string;
  street: string;
  landmark?: string;
  city: string;
  state: string;
  pincode: string;
}

export interface CreatePaymentOrderRequest {
  items: ServerOrderLineItemInput[];
  shippingMethodId: string;
  deliveryAddress: CustomerDeliveryAddressInput;
  clientExpectedTotalInr?: number;
  idempotencyKey?: string;
}

export interface CreatePaymentOrderResponse {
  ok: true;
  paymentId: string;
  orderId: string;
  razorpayOrderId: string;
  keyId: string;
  amountPaise: number;
  amountInr: number;
  currency: 'INR';
  mode: 'test' | 'live';
  idempotentReplay: boolean;
  pricing: Omit<ServerPricingSummary, 'items'> & {
    itemCount: number;
    items: Array<Omit<ServerVerifiedOrderLineItem, 'supplierId'>>;
  };
  prefill: {
    name: string;
    email: string;
    contact: string;
  };
}

export interface VerifyPaymentRequest {
  paymentId: string;
  orderId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  clientReportedFailure?: {
    code?: string;
    description?: string;
    reason?: string;
  };
}

export interface PublicPaymentRecord {
  paymentId: string;
  orderId: string;
  customerUid: string;
  customerName: string;
  customerEmail: string;
  razorpayOrderId: string;
  razorpayPaymentId: string | null;
  amountInr: number;
  amountPaise: number;
  refundedAmountInr: number;
  refundedAmountPaise: number;
  currency: 'INR';
  method: string | null;
  status: PaymentGatewayStatus;
  orderStatus: VerifiedOrderStatus;
  supplierFulfilmentStatus: SupplierFulfilmentGateStatus;
  hasCjItems: boolean;
  mode: 'test' | 'live';
  failureReason: string | null;
  pricing: {
    subtotalInr: number;
    discountSavingsInr: number;
    shippingChargeInr: number;
    totalAmountInr: number;
  };
  itemSummary: Array<{
    productId: string;
    name: string;
    color: string;
    size: string;
    quantity: number;
    unitPriceInr: number;
    lineTotalInr: number;
  }>;
  refundIds: string[];
  createdAtIso: string;
  updatedAtIso: string;
  verifiedAtIso: string | null;
}

export interface PublicRefundRecord {
  refundId: string;
  razorpayRefundId: string | null;
  paymentId: string;
  orderId: string;
  razorpayPaymentId: string;
  amountInr: number;
  amountPaise: number;
  currency: 'INR';
  status: RefundGatewayStatus;
  reason: string;
  initiatedByUid: string;
  idempotencyKey: string;
  failureReason: string | null;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface PaymentStatusResponse {
  ok: true;
  payment: PublicPaymentRecord;
  refunds: PublicRefundRecord[];
}

export interface VerifyPaymentResponse {
  ok: boolean;
  verified: boolean;
  idempotentReplay: boolean;
  payment: PublicPaymentRecord;
  message: string;
  errorCode?: string;
}

export interface RefundPaymentRequest {
  paymentId: string;
  amountInr?: number;
  reason: string;
  idempotencyKey?: string;
}

export interface RefundPaymentResponse {
  ok: true;
  refund: PublicRefundRecord;
  payment: PublicPaymentRecord;
  idempotentReplay: boolean;
  message: string;
}

export interface AdminPaymentsListResponse {
  ok: true;
  mode: RazorpayMode;
  configured: boolean;
  liveRefundsEnabled: boolean;
  summary: {
    totalTransactions: number;
    successfulCount: number;
    failedCount: number;
    pendingCount: number;
    refundedCount: number;
    capturedVolumeInr: number;
    refundedVolumeInr: number;
  };
  payments: PublicPaymentRecord[];
  refunds: PublicRefundRecord[];
  webhookEventCount: number;
  durabilityNotice: string;
}

export type RazorpayWebhookEventName =
  | 'payment.authorized'
  | 'payment.captured'
  | 'payment.failed'
  | 'order.paid'
  | 'refund.created'
  | 'refund.processed'
  | 'refund.failed';

export interface RazorpayWebhookProcessResult {
  ok: boolean;
  duplicate: boolean;
  ignored: boolean;
  eventId: string;
  eventType: string;
  paymentId: string | null;
  orderId: string | null;
  refundId: string | null;
  message: string;
}
