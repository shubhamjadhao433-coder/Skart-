import crypto from 'node:crypto';
import type {
  AdminPaymentsListResponse,
  CustomerDeliveryAddressInput,
  PaymentGatewayStatus,
  PublicPaymentRecord,
  PublicRefundRecord,
  RazorpayMode,
  RazorpayPublicConfig,
  RazorpayWebhookProcessResult,
  RefundGatewayStatus,
  ServerOrderLineItemInput,
  ServerPricingSummary,
  ServerShipmentSummary,
  ServerVerifiedOrderLineItem,
  SupplierFulfilmentGateStatus,
  VerifiedOrderStatus,
} from '../../types/paymentGateway.ts';
import type { AdminCodSettings, PincodeRule, ShippingMethod } from '../../types/payment.ts';
import type { Product } from '../../types/product.ts';
import type { SupplierPartner } from '../../types/supplier.ts';
import { isCjSupplier } from '../suppliers/supplierEligibility.ts';
import {
  DEFAULT_SHIPPING_CONFIG_SETTINGS,
  evaluateCartShipping,
  type CjServerFreightQuote,
  type ShippingConfigSettings,
} from '../shipping/shippingEngine.ts';

export const MIN_PAYMENT_AMOUNT_INR = 1;
export const MAX_PAYMENT_AMOUNT_INR = 500000;
export const MAX_ORDER_ITEMS = 25;
export const MAX_ITEM_QUANTITY = 20;

export const SUPPORTED_WEBHOOK_EVENTS = new Set([
  'payment.authorized',
  'payment.captured',
  'payment.failed',
  'order.paid',
  'refund.created',
  'refund.processed',
  'refund.failed',
]);

export function deriveWebhookEventId(rawBody: Buffer | string, headerEventId?: string): string {
  const cleanHeader = (headerEventId ?? '').trim();
  if (cleanHeader) return cleanHeader.slice(0, 128);
  const digest = crypto.createHash('sha256').update(rawBody).digest('hex');
  return `sha256:${digest}`;
}

export class PaymentGatewayError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, message: string, httpStatus = 400) {
    super(message);
    this.name = 'PaymentGatewayError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface ResolvedRazorpayConfig {
  configured: boolean;
  mode: RazorpayMode;
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  enableLiveRefunds: boolean;
  missingVars: string[];
  reason: string;
}

export function resolveRazorpayConfig(
  env: Record<string, string | undefined>
): ResolvedRazorpayConfig {
  const keyId = (env.RAZORPAY_KEY_ID ?? '').trim();
  const keySecret = (env.RAZORPAY_KEY_SECRET ?? '').trim();
  const webhookSecret = (env.RAZORPAY_WEBHOOK_SECRET ?? '').trim();
  const requestedMode = (env.RAZORPAY_MODE ?? '').trim().toLowerCase();
  const enableLiveRefundsFlag = (env.ENABLE_LIVE_REFUNDS ?? '').trim().toLowerCase() === 'true';

  const missingVars: string[] = [];
  if (!keyId) missingVars.push('RAZORPAY_KEY_ID');
  if (!keySecret) missingVars.push('RAZORPAY_KEY_SECRET');

  if (missingVars.length > 0) {
    return {
      configured: false,
      mode: 'unconfigured',
      keyId: '',
      keySecret: '',
      webhookSecret,
      enableLiveRefunds: false,
      missingVars,
      reason: `Razorpay credentials are missing on the server (${missingVars.join(', ')}). Online payment checkout is unavailable until test-mode credentials are configured.`,
    };
  }

  const isLiveKey = keyId.startsWith('rzp_live_');
  const isTestKey = keyId.startsWith('rzp_test_');
  if (!isLiveKey && !isTestKey) {
    return {
      configured: false,
      mode: 'unconfigured',
      keyId: '',
      keySecret: '',
      webhookSecret,
      enableLiveRefunds: false,
      missingVars: ['RAZORPAY_KEY_ID'],
      reason: 'RAZORPAY_KEY_ID must start with rzp_test_ (test mode) or rzp_live_ (live mode).',
    };
  }

  if (isLiveKey && requestedMode !== 'live') {
    return {
      configured: false,
      mode: 'unconfigured',
      keyId: '',
      keySecret: '',
      webhookSecret,
      enableLiveRefunds: false,
      missingVars: [],
      reason:
        'A live Razorpay key was detected while RAZORPAY_MODE is not set to "live". Production payments stay blocked until explicitly approved.',
    };
  }

  const mode: RazorpayMode = isLiveKey ? 'live' : 'test';
  return {
    configured: true,
    mode,
    keyId,
    keySecret,
    webhookSecret,
    enableLiveRefunds: mode === 'live' ? enableLiveRefundsFlag : false,
    missingVars: webhookSecret ? [] : ['RAZORPAY_WEBHOOK_SECRET'],
    reason:
      mode === 'test'
        ? webhookSecret
          ? 'Razorpay test mode is configured with webhook verification enabled.'
          : 'Razorpay test mode is configured. Set RAZORPAY_WEBHOOK_SECRET to enable webhook verification.'
        : 'Razorpay live mode is explicitly enabled.',
  };
}

export function toPublicRazorpayConfig(config: ResolvedRazorpayConfig): RazorpayPublicConfig {
  return {
    configured: config.configured,
    mode: config.mode,
    checkoutEnabled: config.configured,
    liveRefundsEnabled: config.enableLiveRefunds,
    currency: 'INR',
    supportedMethods: ['upi', 'card', 'netbanking'],
    message: config.reason,
  };
}

export function redactRazorpaySecrets(text: string): string {
  return text
    .replace(/rzp_(?:test|live)_[A-Za-z0-9]+/g, '[RAZORPAY_KEY_REDACTED]')
    .replace(/Basic\s+[A-Za-z0-9+/=]+/gi, 'Basic [REDACTED]')
    .slice(0, 400);
}

export function toPaise(amountInr: number): number {
  if (!Number.isFinite(amountInr)) {
    throw new PaymentGatewayError('INVALID_AMOUNT', 'Amount must be a finite number.', 400);
  }
  return Math.round(amountInr * 100);
}

export function fromPaise(amountPaise: number): number {
  if (!Number.isFinite(amountPaise)) return 0;
  return Math.round(amountPaise) / 100;
}

export function validatePaymentAmountInr(amountInr: number): void {
  if (!Number.isFinite(amountInr) || amountInr <= 0) {
    throw new PaymentGatewayError(
      'INVALID_AMOUNT',
      'Payment amount must be a positive INR value.',
      400
    );
  }
  if (amountInr < MIN_PAYMENT_AMOUNT_INR) {
    throw new PaymentGatewayError(
      'AMOUNT_BELOW_MINIMUM',
      `Minimum payable amount is ₹${MIN_PAYMENT_AMOUNT_INR}.`,
      400
    );
  }
  if (amountInr > MAX_PAYMENT_AMOUNT_INR) {
    throw new PaymentGatewayError(
      'AMOUNT_ABOVE_MAXIMUM',
      `Maximum single-transaction payable amount is ₹${MAX_PAYMENT_AMOUNT_INR.toLocaleString('en-IN')}.`,
      400
    );
  }
}

export function generateInternalOrderId(): string {
  const token = crypto.randomBytes(4).toString('hex').toUpperCase();
  const stamp = Date.now().toString(36).toUpperCase().slice(-5);
  return `SKT-${stamp}-${token}`;
}

export function generateInternalPaymentId(): string {
  const token = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `PAY-${token}`;
}

export function generateInternalRefundId(): string {
  const token = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `RFD-${token}`;
}

export function buildPaymentOrderIdempotencyKey(params: {
  customerUid: string;
  explicitKey?: string;
  pricing: ServerPricingSummary;
  deliveryPincode: string;
}): string {
  const cleanExplicit = (params.explicitKey ?? '').trim();
  if (cleanExplicit && /^[A-Za-z0-9:_-]{8,128}$/.test(cleanExplicit)) {
    return `${params.customerUid}:${cleanExplicit}`;
  }
  const canonicalItems = params.pricing.items
    .map((it) => `${it.productId}|${it.color}|${it.size}|${it.quantity}|${it.unitPriceInr}`)
    .sort()
    .join(';');
  const digest = crypto
    .createHash('sha256')
    .update(
      `${params.customerUid}|${canonicalItems}|${params.pricing.shippingMethodId}|${params.pricing.totalAmountPaise}|${params.deliveryPincode}`
    )
    .digest('hex')
    .slice(0, 24);
  return `${params.customerUid}:auto:${digest}`;
}

export function computeHmacSha256Hex(payload: string | Buffer, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const cleanA = a.trim().toLowerCase();
  const cleanB = b.trim().toLowerCase();
  if (!/^[a-f0-9]+$/.test(cleanA) || !/^[a-f0-9]+$/.test(cleanB)) {
    return false;
  }
  if (cleanA.length !== cleanB.length) return false;
  return crypto.timingSafeEqual(Buffer.from(cleanA, 'hex'), Buffer.from(cleanB, 'hex'));
}

export function verifyRazorpayPaymentSignature(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  signature: string;
  keySecret: string;
}): boolean {
  if (
    !params.razorpayOrderId ||
    !params.razorpayPaymentId ||
    !params.signature ||
    !params.keySecret
  ) {
    return false;
  }
  const expected = computeHmacSha256Hex(
    `${params.razorpayOrderId}|${params.razorpayPaymentId}`,
    params.keySecret
  );
  return timingSafeHexEqual(expected, params.signature);
}

export function verifyRazorpayWebhookSignature(params: {
  rawBody: Buffer | string;
  signature: string;
  webhookSecret: string;
}): boolean {
  if (!params.rawBody || !params.signature || !params.webhookSecret) {
    return false;
  }
  const expected = computeHmacSha256Hex(params.rawBody, params.webhookSecret);
  return timingSafeHexEqual(expected, params.signature);
}

export interface CatalogProductForPricing {
  productId: string;
  name: string;
  sellingPrice: number;
  compareAtPrice?: number;
  isActive: boolean;
  publicationStatus?: string;
  inStock?: boolean;
  stockQuantity?: number;
  categoryId?: string;
  supplierId?: string;
  adapterKey?: string;
  supportedShippingMethodIds?: string[];
  colors?: Array<{ name: string }>;
  sizes?: string[];
  variants?: Array<{ color?: string; size?: string; inStock?: boolean }>;
  isDemoData?: boolean;
  shippingChargeInr?: number;
  freeDeliveryEligible?: boolean;
  shippingVerified?: boolean;
  estimatedDaysMin?: number;
  estimatedDaysMax?: number;
  fulfilmentPartnerLabel?: string;
  codEligibleByProduct?: boolean;
  supplierSupportsCod?: boolean;
}

export function validateDeliveryAddress(
  input: Partial<CustomerDeliveryAddressInput> | undefined
): CustomerDeliveryAddressInput {
  if (!input || typeof input !== 'object') {
    throw new PaymentGatewayError('INVALID_ADDRESS', 'Delivery address is required.', 400);
  }
  const fullName = String(input.fullName ?? '').trim();
  const phone = String(input.phone ?? '').replace(/\D/g, '');
  const email = String(input.email ?? '').trim().toLowerCase();
  const street = String(input.street ?? '').trim();
  const landmark = input.landmark ? String(input.landmark).trim().slice(0, 160) : undefined;
  const city = String(input.city ?? '').trim();
  const state = String(input.state ?? '').trim();
  const pincode = String(input.pincode ?? '').replace(/\D/g, '');

  if (fullName.length < 2) {
    throw new PaymentGatewayError('INVALID_ADDRESS', 'Full name is required.', 400);
  }
  if (!/^[6-9][0-9]{9}$/.test(phone) && !/^[0-9]{10,12}$/.test(phone)) {
    throw new PaymentGatewayError('INVALID_ADDRESS', 'A valid 10-digit mobile number is required.', 400);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new PaymentGatewayError('INVALID_ADDRESS', 'A valid email address is required.', 400);
  }
  if (street.length < 5) {
    throw new PaymentGatewayError('INVALID_ADDRESS', 'Street address is required.', 400);
  }
  if (city.length < 2 || state.length < 2) {
    throw new PaymentGatewayError('INVALID_ADDRESS', 'City and state are required.', 400);
  }
  if (!/^[1-8][0-9]{5}$/.test(pincode)) {
    throw new PaymentGatewayError('INVALID_PINCODE', 'A valid 6-digit Indian PIN code (starting 1-8) is required.', 400);
  }

  return {
    fullName: fullName.slice(0, 120),
    phone: phone.slice(-10),
    email: email.slice(0, 200),
    street: street.slice(0, 240),
    ...(landmark ? { landmark } : {}),
    city: city.slice(0, 80),
    state: state.slice(0, 80),
    pincode,
  };
}

export function computeServerOrderPricing(params: {
  items: ServerOrderLineItemInput[];
  catalogProducts: Map<string, CatalogProductForPricing>;
  shippingMethod: ShippingMethod | null;
  clientExpectedTotalInr?: number;
  pincode?: string;
  shippingConfig?: ShippingConfigSettings;
  pincodeRules?: Record<string, PincodeRule>;
  codSettings?: AdminCodSettings;
  suppliers?: Record<string, SupplierPartner>;
  cjFreightQuotes?: Record<string, CjServerFreightQuote>;
}): ServerPricingSummary {
  if (!Array.isArray(params.items) || params.items.length === 0) {
    throw new PaymentGatewayError('EMPTY_CART', 'At least one item is required to create a payment order.', 400);
  }
  if (params.items.length > MAX_ORDER_ITEMS) {
    throw new PaymentGatewayError(
      'TOO_MANY_ITEMS',
      `Maximum ${MAX_ORDER_ITEMS} line items allowed per payment order.`,
      400
    );
  }
  if (!params.shippingMethod || !params.shippingMethod.active) {
    throw new PaymentGatewayError(
      'INVALID_SHIPPING_METHOD',
      'Selected shipping method is unavailable or invalid.',
      400
    );
  }

  const verifiedItems: ServerVerifiedOrderLineItem[] = [];
  const storefrontProductsForShipping: Product[] = [];
  const shippingCartItems: Array<{
    key: string;
    productId: string;
    color: string;
    size: string;
    quantity: number;
    addedAt: string;
  }> = [];

  let subtotalInr = 0;
  let mrpTotalInr = 0;
  let hasCjItems = false;

  for (const rawItem of params.items) {
    const productId = typeof rawItem.productId === 'string' ? rawItem.productId.trim() : '';
    if (!productId || !/^[A-Za-z0-9_-]{1,120}$/.test(productId)) {
      throw new PaymentGatewayError('INVALID_PRODUCT_ID', 'Invalid product ID format.', 400);
    }

    const quantity = Number(rawItem.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ITEM_QUANTITY) {
      throw new PaymentGatewayError(
        'INVALID_QUANTITY',
        `Quantity for product ${productId} must be a whole number between 1 and ${MAX_ITEM_QUANTITY}.`,
        400
      );
    }

    const product = params.catalogProducts.get(productId);
    if (!product) {
      throw new PaymentGatewayError(
        'PRODUCT_NOT_FOUND',
        `Product "${productId}" does not exist in the SKART catalogue.`,
        404
      );
    }
    if (product.isDemoData === true) {
      throw new PaymentGatewayError(
        'DEMO_PRODUCT_BLOCKED',
        `Product "${product.name}" is a demo item and cannot be purchased.`,
        409
      );
    }
    if (
      !product.isActive ||
      (product.publicationStatus !== undefined && product.publicationStatus !== 'PUBLISHED')
    ) {
      throw new PaymentGatewayError(
        'PRODUCT_INACTIVE',
        `Product "${product.name}" is no longer available for purchase.`,
        409
      );
    }
    if (product.inStock === false) {
      throw new PaymentGatewayError(
        'OUT_OF_STOCK',
        `Product "${product.name}" is currently out of stock.`,
        409
      );
    }
    if (
      typeof product.stockQuantity === 'number' &&
      Number.isFinite(product.stockQuantity) &&
      product.stockQuantity >= 0 &&
      product.stockQuantity < quantity
    ) {
      throw new PaymentGatewayError(
        'INSUFFICIENT_STOCK',
        `Only ${product.stockQuantity} unit(s) available for "${product.name}".`,
        409
      );
    }

    if (
      typeof product.sellingPrice !== 'number' ||
      !Number.isFinite(product.sellingPrice) ||
      product.sellingPrice <= 0
    ) {
      throw new PaymentGatewayError(
        'INVALID_PRODUCT_PRICE',
        `Product "${product.name}" does not have a valid server price configured.`,
        409
      );
    }

    const color = String(rawItem.color ?? 'Standard').trim().slice(0, 60) || 'Standard';
    const size = String(rawItem.size ?? 'One Size').trim().slice(0, 40) || 'One Size';

    if (Array.isArray(product.variants) && product.variants.length > 0) {
      const matchedVariant = product.variants.find(
        (v) =>
          (v.color ?? 'Standard').toLowerCase() === color.toLowerCase() &&
          (v.size ?? 'One Size').toLowerCase() === size.toLowerCase()
      );
      if (matchedVariant && matchedVariant.inStock === false) {
        throw new PaymentGatewayError(
          'VARIANT_OUT_OF_STOCK',
          `Selected variant (${color} / ${size}) for "${product.name}" is out of stock.`,
          409
        );
      }
      if (!matchedVariant && (product.colors?.length || product.sizes?.length)) {
        const validColor =
          !product.colors?.length ||
          product.colors.some((c) => c.name.toLowerCase() === color.toLowerCase());
        const validSize =
          !product.sizes?.length ||
          product.sizes.some((s) => s.toLowerCase() === size.toLowerCase());
        if (!validColor || !validSize) {
          throw new PaymentGatewayError(
            'INVALID_VARIANT',
            `Selected variant (${color} / ${size}) is not available for "${product.name}".`,
            400
          );
        }
      }
    }

    if (
      !params.pincode &&
      Array.isArray(product.supportedShippingMethodIds) &&
      product.supportedShippingMethodIds.length > 0 &&
      !product.supportedShippingMethodIds.includes(params.shippingMethod.id)
    ) {
      throw new PaymentGatewayError(
        'SHIPPING_METHOD_NOT_SUPPORTED',
        `"${product.name}" does not support shipping method "${params.shippingMethod.name}".`,
        400
      );
    }

    const unitPriceInr = Math.round(product.sellingPrice * 100) / 100;
    const compareAtPriceInr =
      typeof product.compareAtPrice === 'number' &&
      Number.isFinite(product.compareAtPrice) &&
      product.compareAtPrice >= unitPriceInr
        ? Math.round(product.compareAtPrice * 100) / 100
        : unitPriceInr;
    const lineTotalInr = Math.round(unitPriceInr * quantity * 100) / 100;

    const isCj = isCjSupplier(product.supplierId, product.adapterKey);
    if (isCj) hasCjItems = true;

    subtotalInr += lineTotalInr;
    mrpTotalInr += Math.round(compareAtPriceInr * quantity * 100) / 100;

    verifiedItems.push({
      productId: product.productId,
      name: product.name.slice(0, 160),
      color,
      size,
      quantity,
      unitPriceInr,
      compareAtPriceInr,
      lineTotalInr,
      supplierId: (product.supplierId ?? 'unknown').slice(0, 80),
      isCjProduct: isCj,
    });

    if (params.pincode) {
      const canonicalSupplierId = isCj ? 'cjdropshipping' : product.supplierId || 'domestic_default';
      if (!storefrontProductsForShipping.some((p) => p.id === product.productId)) {
        storefrontProductsForShipping.push({
          id: product.productId,
          slug: product.productId,
          name: product.name,
          brand: 'SKART',
          category: (product.categoryId ?? 'electronics') as Product['category'],
          shortDescription: '',
          description: '',
          highlights: [],
          price: unitPriceInr,
          originalPrice: compareAtPriceInr,
          rating: 0,
          reviewCount: 0,
          inStock: true,
          stockCount: product.stockQuantity ?? 10,
          colors: [{ name: color, hex: '#111827' }],
          sizes: [size],
          media: [],
          collections: [],
          codEligibleByProduct: Boolean(product.codEligibleByProduct),
          supplierId: canonicalSupplierId,
          isDemoData: false,
          dataSource: 'firestore',
          fulfilmentSummary: {
            partnerLabel: product.fulfilmentPartnerLabel || (isCj ? 'CJdropshipping' : 'Domestic Partner'),
            fulfilmentTypeLabel: isCj ? 'Cross-Border Supplier' : 'Domestic Fulfilment',
            supportedShippingMethodIds: product.supportedShippingMethodIds ?? ['ship-standard-ground'],
            estimatedDaysMin: product.estimatedDaysMin ?? (isCj ? 8 : 3),
            estimatedDaysMax: product.estimatedDaysMax ?? (isCj ? 15 : 6),
            supportsCod: !isCj && product.supplierSupportsCod === true && product.codEligibleByProduct === true,
            codExplanation: '',
            returnWindowDays: 7,
            freeDeliveryEligible: Boolean(product.freeDeliveryEligible),
            shippingChargeInr: typeof product.shippingChargeInr === 'number' ? product.shippingChargeInr : 0,
            shippingChargeKnown: product.shippingVerified === true && typeof product.shippingChargeInr === 'number',
          },
        });
      }
      shippingCartItems.push({
        key: `${product.productId}__${color}__${size}`,
        productId: product.productId,
        color,
        size,
        quantity,
        addedAt: '',
      });
    }
  }

  subtotalInr = Math.round(subtotalInr * 100) / 100;
  mrpTotalInr = Math.round(mrpTotalInr * 100) / 100;
  const discountSavingsInr = Math.max(0, Math.round((mrpTotalInr - subtotalInr) * 100) / 100);

  let shippingChargeInr = 0;
  let isMixedSupplierCart = false;
  let mixedCartNotice: string | null = null;
  let shipments: ServerShipmentSummary[] | undefined;

  if (params.pincode) {
    const shipEval = evaluateCartShipping({
      cartItems: shippingCartItems,
      products: storefrontProductsForShipping,
      pincode: params.pincode,
      selectedShippingMethod: params.shippingMethod,
      shippingConfig: params.shippingConfig ?? DEFAULT_SHIPPING_CONFIG_SETTINGS,
      pincodeRules: params.pincodeRules,
      codSettings: params.codSettings,
      suppliers: params.suppliers,
      cjFreightQuotes: params.cjFreightQuotes,
    });

    if (!shipEval.pincodeValid) {
      throw new PaymentGatewayError('PINCODE_INVALID', shipEval.serviceability.reason, 400);
    }
    if (!shipEval.serviceability.serviceable) {
      throw new PaymentGatewayError('PINCODE_UNSERVICEABLE', shipEval.serviceability.reason, 400);
    }
    if (!shipEval.allShipmentsAvailable) {
      throw new PaymentGatewayError(
        'SHIPPING_UNAVAILABLE',
        shipEval.unavailableReasons[0] || 'Shipping is unavailable for one or more items in your cart.',
        400
      );
    }

    shippingChargeInr = shipEval.totalShippingInr;
    isMixedSupplierCart = shipEval.isMixedSupplierCart;
    mixedCartNotice = shipEval.mixedCartNotice;
    shipments = shipEval.shipments.map((s) => ({
      shipmentKey: s.shipmentKey,
      supplierId: s.supplierId,
      supplierLabel: s.supplierLabel,
      fulfilmentKind: s.fulfilmentKind,
      carrierLabel: s.carrierLabel,
      estimatedDeliveryLabel: s.estimatedDeliveryLabel,
      shippingChargeInr: s.shippingChargeInr,
      shippingSource: s.shippingSource,
      shippingVerified: s.shippingVerified,
      prepaidOnly: s.prepaidOnly,
      codAllowed: s.codAllowed,
      itemIds: s.items.map((it) => it.productId),
    }));
  } else {
    const freeAbove = params.shippingMethod.freeAboveInr;
    shippingChargeInr =
      freeAbove !== null && subtotalInr >= freeAbove
        ? 0
        : Math.max(0, Math.round(params.shippingMethod.baseChargeInr * 100) / 100);
  }

  const totalAmountInr = Math.round((subtotalInr + shippingChargeInr) * 100) / 100;
  validatePaymentAmountInr(totalAmountInr);
  const totalAmountPaise = toPaise(totalAmountInr);

  if (
    params.clientExpectedTotalInr !== undefined &&
    params.clientExpectedTotalInr !== null
  ) {
    const clientPaise = toPaise(Number(params.clientExpectedTotalInr));
    if (Math.abs(clientPaise - totalAmountPaise) > 0) {
      throw new PaymentGatewayError(
        'AMOUNT_MISMATCH',
        `Order total mismatch: server calculated ₹${totalAmountInr.toFixed(2)}, received ₹${Number(params.clientExpectedTotalInr).toFixed(2)}. Refresh your cart and try again.`,
        409
      );
    }
  }

  return {
    currency: 'INR',
    subtotalInr,
    mrpTotalInr,
    discountSavingsInr,
    shippingChargeInr,
    totalAmountInr,
    totalAmountPaise,
    shippingMethodId: params.shippingMethod.id,
    shippingMethodName: params.shippingMethod.name,
    hasCjItems,
    ...(isMixedSupplierCart ? { isMixedSupplierCart: true, mixedCartNotice } : {}),
    ...(shipments ? { shipments } : {}),
    codAllowedForOrder: !hasCjItems && params.shippingMethod.supportsCod,
    items: verifiedItems,
  };
}

export interface RazorpayCreateOrderApiResponse {
  id: string;
  amount: number;
  currency: string;
  receipt?: string;
  status: string;
}

export interface RazorpayRefundApiResponse {
  id: string;
  payment_id: string;
  amount: number;
  currency: string;
  status: string;
}

export interface RazorpayGatewayClient {
  createOrder(input: {
    amountPaise: number;
    currency: 'INR';
    receipt: string;
    notes: Record<string, string>;
  }): Promise<RazorpayCreateOrderApiResponse>;
  createRefund(input: {
    razorpayPaymentId: string;
    amountPaise: number;
    notes: Record<string, string>;
  }): Promise<RazorpayRefundApiResponse>;
}

export function createRazorpayGatewayClient(params: {
  config: ResolvedRazorpayConfig;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
}): RazorpayGatewayClient {
  const fetchFn = params.fetchImpl ?? fetch;
  const baseUrl = (params.baseUrl ?? 'https://api.razorpay.com/v1').replace(/\/+$/, '');
  const timeoutMs = params.timeoutMs ?? 15000;

  const getAuthHeader = () => {
    if (!params.config.configured || !params.config.keyId || !params.config.keySecret) {
      throw new PaymentGatewayError('RAZORPAY_NOT_CONFIGURED', params.config.reason, 503);
    }
    const token = Buffer.from(`${params.config.keyId}:${params.config.keySecret}`).toString('base64');
    return `Basic ${token}`;
  };

  async function requestJson<T>(path: string, body: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchFn(`${baseUrl}${path}`, {
        method: 'POST',
        headers: {
          Authorization: getAuthHeader(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const text = await response.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        parsed = {};
      }

      if (!response.ok) {
        const errObj = (parsed.error ?? {}) as { description?: string; code?: string };
        const safeMsg = redactRazorpaySecrets(
          errObj.description || `Razorpay API returned HTTP ${response.status}.`
        );
        const mappedStatus =
          response.status === 401
            ? 401
            : response.status >= 400 && response.status < 500
              ? 400
              : 500;
        throw new PaymentGatewayError(
          errObj.code ? `RAZORPAY_${errObj.code.toUpperCase()}` : 'RAZORPAY_API_ERROR',
          safeMsg,
          mappedStatus
        );
      }

      return parsed as T;
    } catch (err) {
      if (err instanceof PaymentGatewayError) throw err;
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'Payment gateway request timed out. Please retry.'
          : 'Unable to reach Razorpay API. Please retry.';
      throw new PaymentGatewayError('RAZORPAY_NETWORK_ERROR', msg, 502);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    createOrder(input) {
      return requestJson<RazorpayCreateOrderApiResponse>('/orders', {
        amount: input.amountPaise,
        currency: input.currency,
        receipt: input.receipt.slice(0, 40),
        payment_capture: 1,
        notes: input.notes,
      });
    },
    createRefund(input) {
      return requestJson<RazorpayRefundApiResponse>(
        `/payments/${encodeURIComponent(input.razorpayPaymentId)}/refund`,
        {
          amount: input.amountPaise,
          notes: input.notes,
        }
      );
    },
  };
}

interface InternalPaymentRecord extends PublicPaymentRecord {
  deliveryAddress: CustomerDeliveryAddressInput;
  idempotencyKey: string;
}

export class PaymentLedgerStore {
  private readonly paymentsById = new Map<string, InternalPaymentRecord>();
  private readonly paymentIdByRazorpayOrderId = new Map<string, string>();
  private readonly paymentIdByRazorpayPaymentId = new Map<string, string>();
  private readonly paymentIdByOrderId = new Map<string, string>();
  private readonly paymentIdByIdempotencyKey = new Map<string, string>();
  private readonly refundsById = new Map<string, PublicRefundRecord>();
  private readonly refundIdByRazorpayRefundId = new Map<string, string>();
  private readonly refundIdByIdempotencyKey = new Map<string, string>();
  private readonly processedWebhookEventIds = new Set<string>();
  private readonly activeOrderLocks = new Set<string>();

  private toPublic(record: InternalPaymentRecord): PublicPaymentRecord {
    return {
      paymentId: record.paymentId,
      orderId: record.orderId,
      customerUid: record.customerUid,
      customerName: record.customerName,
      customerEmail: record.customerEmail,
      razorpayOrderId: record.razorpayOrderId,
      razorpayPaymentId: record.razorpayPaymentId,
      amountInr: record.amountInr,
      amountPaise: record.amountPaise,
      refundedAmountInr: record.refundedAmountInr,
      refundedAmountPaise: record.refundedAmountPaise,
      currency: record.currency,
      method: record.method,
      status: record.status,
      orderStatus: record.orderStatus,
      supplierFulfilmentStatus: record.supplierFulfilmentStatus,
      hasCjItems: record.hasCjItems,
      mode: record.mode,
      failureReason: record.failureReason,
      pricing: { ...record.pricing },
      itemSummary: record.itemSummary.map((it) => ({ ...it })),
      refundIds: [...record.refundIds],
      createdAtIso: record.createdAtIso,
      updatedAtIso: record.updatedAtIso,
      verifiedAtIso: record.verifiedAtIso,
    };
  }

  findExistingByIdempotencyKey(idempotencyKey: string): PublicPaymentRecord | null {
    const paymentId = this.paymentIdByIdempotencyKey.get(idempotencyKey);
    if (!paymentId) return null;
    const existing = this.paymentsById.get(paymentId);
    if (!existing) return null;
    if (existing.status === 'failed') return null; // allow retry with fresh Razorpay order after failure
    return this.toPublic(existing);
  }

  acquireIdempotencyLock(idempotencyKey: string): boolean {
    if (this.activeOrderLocks.has(idempotencyKey)) return false;
    this.activeOrderLocks.add(idempotencyKey);
    return true;
  }

  releaseIdempotencyLock(idempotencyKey: string): void {
    this.activeOrderLocks.delete(idempotencyKey);
  }

  recordCreatedPaymentOrder(params: {
    paymentId: string;
    orderId: string;
    customerUid: string;
    deliveryAddress: CustomerDeliveryAddressInput;
    razorpayOrderId: string;
    pricing: ServerPricingSummary;
    mode: 'test' | 'live';
    idempotencyKey: string;
    nowIso?: string;
  }): PublicPaymentRecord {
    const now = params.nowIso ?? new Date().toISOString();
    const record: InternalPaymentRecord = {
      paymentId: params.paymentId,
      orderId: params.orderId,
      customerUid: params.customerUid,
      customerName: params.deliveryAddress.fullName,
      customerEmail: params.deliveryAddress.email,
      deliveryAddress: params.deliveryAddress,
      razorpayOrderId: params.razorpayOrderId,
      razorpayPaymentId: null,
      amountInr: params.pricing.totalAmountInr,
      amountPaise: params.pricing.totalAmountPaise,
      refundedAmountInr: 0,
      refundedAmountPaise: 0,
      currency: 'INR',
      method: null,
      status: 'created',
      orderStatus: 'awaiting_payment',
      supplierFulfilmentStatus: 'blocked_unpaid',
      hasCjItems: params.pricing.hasCjItems,
      mode: params.mode,
      failureReason: null,
      pricing: {
        subtotalInr: params.pricing.subtotalInr,
        discountSavingsInr: params.pricing.discountSavingsInr,
        shippingChargeInr: params.pricing.shippingChargeInr,
        totalAmountInr: params.pricing.totalAmountInr,
      },
      itemSummary: params.pricing.items.map((it) => ({
        productId: it.productId,
        name: it.name,
        color: it.color,
        size: it.size,
        quantity: it.quantity,
        unitPriceInr: it.unitPriceInr,
        lineTotalInr: it.lineTotalInr,
      })),
      refundIds: [],
      idempotencyKey: params.idempotencyKey,
      createdAtIso: now,
      updatedAtIso: now,
      verifiedAtIso: null,
    };

    this.paymentsById.set(record.paymentId, record);
    this.paymentIdByRazorpayOrderId.set(record.razorpayOrderId, record.paymentId);
    this.paymentIdByOrderId.set(record.orderId, record.paymentId);
    this.paymentIdByIdempotencyKey.set(record.idempotencyKey, record.paymentId);
    return this.toPublic(record);
  }

  getPaymentForViewer(params: {
    paymentId: string;
    viewerUid: string;
    isAdmin: boolean;
  }): { payment: PublicPaymentRecord; refunds: PublicRefundRecord[] } {
    const record =
      this.paymentsById.get(params.paymentId) ??
      (this.paymentIdByOrderId.has(params.paymentId)
        ? this.paymentsById.get(this.paymentIdByOrderId.get(params.paymentId)!)
        : undefined);

    if (!record) {
      throw new PaymentGatewayError('PAYMENT_NOT_FOUND', 'Payment record not found.', 404);
    }
    if (!params.isAdmin && record.customerUid !== params.viewerUid) {
      throw new PaymentGatewayError(
        'FORBIDDEN',
        'You do not have permission to view this payment record.',
        403
      );
    }
    const refunds = record.refundIds
      .map((id) => this.refundsById.get(id))
      .filter((r): r is PublicRefundRecord => Boolean(r))
      .map((r) => ({ ...r }));
    return { payment: this.toPublic(record), refunds };
  }

  listPaymentsForCustomer(customerUid: string): PublicPaymentRecord[] {
    return Array.from(this.paymentsById.values())
      .filter((p) => p.customerUid === customerUid)
      .sort((a, b) => (a.createdAtIso < b.createdAtIso ? 1 : -1))
      .map((p) => this.toPublic(p));
  }

  getAdminList(config: ResolvedRazorpayConfig): AdminPaymentsListResponse {
    const payments = Array.from(this.paymentsById.values())
      .sort((a, b) => (a.createdAtIso < b.createdAtIso ? 1 : -1))
      .map((p) => this.toPublic(p));
    const refunds = Array.from(this.refundsById.values())
      .sort((a, b) => (a.createdAtIso < b.createdAtIso ? 1 : -1))
      .map((r) => ({ ...r }));

    let successfulCount = 0;
    let failedCount = 0;
    let pendingCount = 0;
    let refundedCount = 0;
    let capturedVolumePaise = 0;
    let refundedVolumePaise = 0;

    for (const p of payments) {
      if (p.status === 'captured') {
        successfulCount += 1;
        capturedVolumePaise += p.amountPaise;
      } else if (p.status === 'failed') {
        failedCount += 1;
      } else if (p.status === 'refunded' || p.status === 'partially_refunded' || p.status === 'refund_pending') {
        refundedCount += 1;
        capturedVolumePaise += p.amountPaise;
      } else {
        pendingCount += 1;
      }
      refundedVolumePaise += p.refundedAmountPaise;
    }

    return {
      ok: true,
      mode: config.mode,
      configured: config.configured,
      liveRefundsEnabled: config.enableLiveRefunds,
      summary: {
        totalTransactions: payments.length,
        successfulCount,
        failedCount,
        pendingCount,
        refundedCount,
        capturedVolumeInr: fromPaise(capturedVolumePaise),
        refundedVolumeInr: fromPaise(refundedVolumePaise),
      },
      payments,
      refunds,
      webhookEventCount: this.processedWebhookEventIds.size,
      durabilityNotice:
        'Live server payment ledger tracks verified transactions in this server session. Connect Firebase Cloud Functions with Secret Manager for multi-instance durable webhook persistence.',
    };
  }

  verifyAndFinalizePayment(params: {
    paymentId: string;
    orderId: string;
    customerUid: string;
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
    keySecret: string;
    clientReportedFailure?: { code?: string; description?: string; reason?: string };
    nowIso?: string;
  }): {
    verified: boolean;
    idempotentReplay: boolean;
    payment: PublicPaymentRecord;
    errorCode?: string;
    message: string;
  } {
    const now = params.nowIso ?? new Date().toISOString();
    if (!params.paymentId || !params.orderId) {
      throw new PaymentGatewayError(
        'MISSING_FIELDS',
        'paymentId and orderId are required to verify payment.',
        400
      );
    }
    if (
      !params.clientReportedFailure &&
      (!params.razorpayOrderId || !params.razorpayPaymentId || !params.razorpaySignature)
    ) {
      throw new PaymentGatewayError(
        'MISSING_FIELDS',
        'razorpayOrderId, razorpayPaymentId, and razorpaySignature are required.',
        400
      );
    }

    const record = this.paymentsById.get(params.paymentId);
    if (!record) {
      throw new PaymentGatewayError('PAYMENT_NOT_FOUND', 'Payment record not found.', 404);
    }
    if (record.customerUid !== params.customerUid) {
      throw new PaymentGatewayError(
        'FORBIDDEN',
        'You do not have permission to verify this payment.',
        403
      );
    }
    if (record.orderId !== params.orderId) {
      throw new PaymentGatewayError(
        'ORDER_REF_MISMATCH',
        'Internal order reference does not match this payment record.',
        400
      );
    }

    // Handle explicit failure callback from Checkout modal (never creates a paid order)
    if (params.clientReportedFailure && !params.razorpaySignature) {
      if (record.status === 'captured' || record.status === 'refunded' || record.status === 'partially_refunded') {
        return {
          verified: true,
          idempotentReplay: true,
          payment: this.toPublic(record),
          message: 'Payment was already verified and confirmed.',
        };
      }
      const desc = redactRazorpaySecrets(
        params.clientReportedFailure.description ||
          params.clientReportedFailure.reason ||
          'Payment was cancelled or declined.'
      );
      record.status = 'failed';
      record.orderStatus = 'failed';
      record.supplierFulfilmentStatus = 'blocked_unpaid';
      record.failureReason = desc;
      record.updatedAtIso = now;
      return {
        verified: false,
        idempotentReplay: false,
        payment: this.toPublic(record),
        errorCode: 'PAYMENT_FAILED',
        message: desc,
      };
    }

    if (record.razorpayOrderId !== params.razorpayOrderId) {
      throw new PaymentGatewayError(
        'RAZORPAY_ORDER_MISMATCH',
        'Razorpay order ID does not match the server-created payment order.',
        400
      );
    }

    // Idempotent duplicate callback handling
    if (
      (record.status === 'captured' ||
        record.status === 'partially_refunded' ||
        record.status === 'refunded' ||
        record.status === 'refund_pending') &&
      record.razorpayPaymentId === params.razorpayPaymentId
    ) {
      return {
        verified: true,
        idempotentReplay: true,
        payment: this.toPublic(record),
        message: 'Payment already verified. Returning existing confirmed order.',
      };
    }

    const signatureValid = verifyRazorpayPaymentSignature({
      razorpayOrderId: record.razorpayOrderId,
      razorpayPaymentId: params.razorpayPaymentId,
      signature: params.razorpaySignature,
      keySecret: params.keySecret,
    });

    if (!signatureValid) {
      record.status = 'failed';
      record.orderStatus = 'failed';
      record.supplierFulfilmentStatus = 'blocked_unpaid';
      record.failureReason = 'HMAC SHA-256 payment signature verification failed.';
      record.updatedAtIso = now;
      return {
        verified: false,
        idempotentReplay: false,
        payment: this.toPublic(record),
        errorCode: 'INVALID_SIGNATURE',
        message: 'Payment signature verification failed. Order was NOT marked paid.',
      };
    }

    record.razorpayPaymentId = params.razorpayPaymentId;
    record.status = 'captured';
    record.orderStatus = 'confirmed';
    // CRITICAL: NEVER trigger CJ supplier fulfilment automatically from payment verification.
    record.supplierFulfilmentStatus = record.hasCjItems
      ? 'awaiting_server_review'
      : 'awaiting_server_review';
    record.failureReason = null;
    record.verifiedAtIso = now;
    record.updatedAtIso = now;
    this.paymentIdByRazorpayPaymentId.set(params.razorpayPaymentId, record.paymentId);

    return {
      verified: true,
      idempotentReplay: false,
      payment: this.toPublic(record),
      message: 'Payment signature verified and order confirmed.',
    };
  }

  processWebhookEvent(params: {
    eventId: string;
    eventType: string;
    payload: Record<string, unknown>;
    nowIso?: string;
  }): RazorpayWebhookProcessResult {
    const now = params.nowIso ?? new Date().toISOString();
    const cleanEventId = params.eventId.trim();
    if (!cleanEventId) {
      throw new PaymentGatewayError('MISSING_EVENT_ID', 'Webhook event ID header is required.', 400);
    }

    if (this.processedWebhookEventIds.has(cleanEventId)) {
      return {
        ok: true,
        duplicate: true,
        ignored: false,
        eventId: cleanEventId,
        eventType: params.eventType,
        paymentId: null,
        orderId: null,
        refundId: null,
        message: 'Duplicate webhook event ignored idempotently.',
      };
    }

    this.processedWebhookEventIds.add(cleanEventId);

    if (!SUPPORTED_WEBHOOK_EVENTS.has(params.eventType)) {
      return {
        ok: true,
        duplicate: false,
        ignored: true,
        eventId: cleanEventId,
        eventType: params.eventType,
        paymentId: null,
        orderId: null,
        refundId: null,
        message: `Event type "${params.eventType}" acknowledged and ignored.`,
      };
    }

    const payloadObj = (params.payload.payload ?? {}) as Record<
      string,
      { entity?: Record<string, unknown> }
    >;

    if (params.eventType === 'order.paid') {
      const orderEntity = payloadObj.order?.entity ?? {};
      const paymentEntity = payloadObj.payment?.entity ?? {};
      const razorpayOrderId = String(orderEntity.id ?? paymentEntity.order_id ?? '');
      const razorpayPaymentId = String(paymentEntity.id ?? '');
      const amountPaise = Number(orderEntity.amount_paid ?? orderEntity.amount ?? paymentEntity.amount ?? 0);
      const currency = String(orderEntity.currency ?? paymentEntity.currency ?? 'INR').toUpperCase();
      const method = typeof paymentEntity.method === 'string' ? paymentEntity.method : null;

      const internalId =
        this.paymentIdByRazorpayOrderId.get(razorpayOrderId) ??
        this.paymentIdByRazorpayPaymentId.get(razorpayPaymentId);
      const record = internalId ? this.paymentsById.get(internalId) : undefined;

      if (!record) {
        return {
          ok: true,
          duplicate: false,
          ignored: true,
          eventId: cleanEventId,
          eventType: params.eventType,
          paymentId: null,
          orderId: null,
          refundId: null,
          message: 'No matching SKART payment record found for order.paid webhook.',
        };
      }

      if (currency !== 'INR' || (amountPaise > 0 && amountPaise !== record.amountPaise)) {
        record.failureReason = 'Webhook order.paid amount or currency mismatch.';
        record.updatedAtIso = now;
        return {
          ok: false,
          duplicate: false,
          ignored: false,
          eventId: cleanEventId,
          eventType: params.eventType,
          paymentId: record.paymentId,
          orderId: record.orderId,
          refundId: null,
          message: 'Webhook order.paid amount/currency mismatch detected; state not promoted to paid.',
        };
      }

      if (razorpayPaymentId) {
        record.razorpayPaymentId = razorpayPaymentId;
        this.paymentIdByRazorpayPaymentId.set(razorpayPaymentId, record.paymentId);
      }
      if (method) record.method = method;

      if (
        record.status !== 'refunded' &&
        record.status !== 'partially_refunded' &&
        record.status !== 'refund_pending'
      ) {
        record.status = 'captured';
        record.orderStatus = 'confirmed';
        record.supplierFulfilmentStatus = 'awaiting_server_review';
        record.failureReason = null;
        record.verifiedAtIso = record.verifiedAtIso ?? now;
      }

      record.updatedAtIso = now;
      return {
        ok: true,
        duplicate: false,
        ignored: false,
        eventId: cleanEventId,
        eventType: params.eventType,
        paymentId: record.paymentId,
        orderId: record.orderId,
        refundId: null,
        message: `Processed order.paid for ${record.orderId}.`,
      };
    }

    if (params.eventType.startsWith('payment.')) {
      const entity = payloadObj.payment?.entity ?? {};
      const razorpayOrderId = String(entity.order_id ?? '');
      const razorpayPaymentId = String(entity.id ?? '');
      const amountPaise = Number(entity.amount ?? 0);
      const currency = String(entity.currency ?? 'INR').toUpperCase();
      const method = typeof entity.method === 'string' ? entity.method : null;

      const internalId =
        this.paymentIdByRazorpayOrderId.get(razorpayOrderId) ??
        this.paymentIdByRazorpayPaymentId.get(razorpayPaymentId);
      const record = internalId ? this.paymentsById.get(internalId) : undefined;

      if (!record) {
        return {
          ok: true,
          duplicate: false,
          ignored: true,
          eventId: cleanEventId,
          eventType: params.eventType,
          paymentId: null,
          orderId: null,
          refundId: null,
          message: 'No matching SKART payment record found for webhook event.',
        };
      }

      if (currency !== 'INR' || (amountPaise > 0 && amountPaise !== record.amountPaise)) {
        record.failureReason = 'Webhook amount or currency mismatch.';
        record.updatedAtIso = now;
        return {
          ok: false,
          duplicate: false,
          ignored: false,
          eventId: cleanEventId,
          eventType: params.eventType,
          paymentId: record.paymentId,
          orderId: record.orderId,
          refundId: null,
          message: 'Webhook amount/currency mismatch detected; state not promoted to paid.',
        };
      }

      if (razorpayPaymentId) {
        record.razorpayPaymentId = razorpayPaymentId;
        this.paymentIdByRazorpayPaymentId.set(razorpayPaymentId, record.paymentId);
      }
      if (method) record.method = method;

      if (params.eventType === 'payment.authorized') {
        if (record.status === 'created' || record.status === 'failed') {
          record.status = 'authorized';
          record.orderStatus = 'awaiting_payment';
          record.supplierFulfilmentStatus = 'blocked_unpaid';
        }
      } else if (params.eventType === 'payment.captured') {
        if (
          record.status !== 'refunded' &&
          record.status !== 'partially_refunded' &&
          record.status !== 'refund_pending'
        ) {
          record.status = 'captured';
          record.orderStatus = 'confirmed';
          record.supplierFulfilmentStatus = 'awaiting_server_review';
          record.failureReason = null;
          record.verifiedAtIso = record.verifiedAtIso ?? now;
        }
      } else if (params.eventType === 'payment.failed') {
        if (
          record.status !== 'captured' &&
          record.status !== 'refunded' &&
          record.status !== 'partially_refunded'
        ) {
          record.status = 'failed';
          record.orderStatus = 'failed';
          record.supplierFulfilmentStatus = 'blocked_unpaid';
          record.failureReason = redactRazorpaySecrets(
            String(entity.error_description ?? entity.error_reason ?? 'Payment failed at gateway.')
          );
        }
      }

      record.updatedAtIso = now;
      return {
        ok: true,
        duplicate: false,
        ignored: false,
        eventId: cleanEventId,
        eventType: params.eventType,
        paymentId: record.paymentId,
        orderId: record.orderId,
        refundId: null,
        message: `Processed ${params.eventType} for ${record.paymentId}.`,
      };
    }

    // Refund webhook lifecycle
    const refundEntity = payloadObj.refund?.entity ?? {};
    const razorpayRefundId = String(refundEntity.id ?? '');
    const razorpayPaymentId = String(refundEntity.payment_id ?? '');
    const refundAmountPaise = Number(refundEntity.amount ?? 0);

    const internalPaymentId = this.paymentIdByRazorpayPaymentId.get(razorpayPaymentId);
    const payment = internalPaymentId ? this.paymentsById.get(internalPaymentId) : undefined;
    if (!payment) {
      return {
        ok: true,
        duplicate: false,
        ignored: true,
        eventId: cleanEventId,
        eventType: params.eventType,
        paymentId: null,
        orderId: null,
        refundId: null,
        message: 'No matching SKART payment record found for refund webhook.',
      };
    }

    let refundId = this.refundIdByRazorpayRefundId.get(razorpayRefundId);
    let refund = refundId ? this.refundsById.get(refundId) : undefined;

    if (!refund) {
      refundId = generateInternalRefundId();
      refund = {
        refundId,
        razorpayRefundId: razorpayRefundId || null,
        paymentId: payment.paymentId,
        orderId: payment.orderId,
        razorpayPaymentId,
        amountInr: fromPaise(refundAmountPaise),
        amountPaise: refundAmountPaise,
        currency: 'INR',
        status: 'initiated',
        reason: 'Webhook-synced refund',
        initiatedByUid: 'razorpay_webhook',
        idempotencyKey: `webhook:${razorpayRefundId || cleanEventId}`,
        failureReason: null,
        createdAtIso: now,
        updatedAtIso: now,
      };
      this.refundsById.set(refundId, refund);
      if (razorpayRefundId) this.refundIdByRazorpayRefundId.set(razorpayRefundId, refundId);
      if (!payment.refundIds.includes(refundId)) payment.refundIds.push(refundId);
    }

    if (params.eventType === 'refund.created') {
      if (refund.status !== 'processed') {
        refund.status = 'initiated';
        if (payment.status === 'captured') {
          payment.status = 'refund_pending';
          payment.orderStatus = 'refund_pending';
        }
      }
    } else if (params.eventType === 'refund.processed') {
      refund.status = 'processed';
      refund.failureReason = null;
      this.recomputePaymentRefundTotals(payment, now);
    } else if (params.eventType === 'refund.failed') {
      refund.status = 'failed';
      refund.failureReason = redactRazorpaySecrets(
        String(refundEntity.error_description ?? 'Refund failed at Razorpay.')
      );
      this.recomputePaymentRefundTotals(payment, now);
    }

    refund.updatedAtIso = now;
    payment.updatedAtIso = now;
    return {
      ok: true,
      duplicate: false,
      ignored: false,
      eventId: cleanEventId,
      eventType: params.eventType,
      paymentId: payment.paymentId,
      orderId: payment.orderId,
      refundId: refund.refundId,
      message: `Processed ${params.eventType} for refund ${refund.refundId}.`,
    };
  }

  private recomputePaymentRefundTotals(payment: InternalPaymentRecord, nowIso: string): void {
    let processedPaise = 0;
    let hasInitiated = false;
    for (const rid of payment.refundIds) {
      const r = this.refundsById.get(rid);
      if (!r) continue;
      if (r.status === 'processed') processedPaise += r.amountPaise;
      if (r.status === 'initiated') hasInitiated = true;
    }
    payment.refundedAmountPaise = Math.min(payment.amountPaise, processedPaise);
    payment.refundedAmountInr = fromPaise(payment.refundedAmountPaise);

    if (payment.refundedAmountPaise >= payment.amountPaise && payment.amountPaise > 0) {
      payment.status = 'refunded';
      payment.orderStatus = 'refunded';
    } else if (payment.refundedAmountPaise > 0) {
      payment.status = 'partially_refunded';
      payment.orderStatus = 'partially_refunded';
    } else if (hasInitiated) {
      payment.status = 'refund_pending';
      payment.orderStatus = 'refund_pending';
    } else {
      payment.status = 'captured';
      payment.orderStatus = 'confirmed';
    }
    payment.updatedAtIso = nowIso;
  }

  prepareRefund(params: {
    paymentId: string;
    amountInr?: number;
    reason: string;
    initiatedByUid: string;
    idempotencyKey?: string;
    config: ResolvedRazorpayConfig;
  }): {
    idempotentReplay: boolean;
    existingRefund?: PublicRefundRecord;
    payment: PublicPaymentRecord;
    amountPaise: number;
    amountInr: number;
    idempotencyKey: string;
    reason: string;
  } {
    const payment = this.paymentsById.get(params.paymentId);
    if (!payment) {
      throw new PaymentGatewayError('PAYMENT_NOT_FOUND', 'Payment record not found.', 404);
    }

    if (params.config.mode === 'live' && !params.config.enableLiveRefunds) {
      throw new PaymentGatewayError(
        'LIVE_REFUNDS_DISABLED',
        'Live refunds are disabled for safety. Set ENABLE_LIVE_REFUNDS=true only after explicit approval.',
        403
      );
    }

    if (!payment.razorpayPaymentId) {
      throw new PaymentGatewayError(
        'NOT_CAPTURED',
        'Cannot refund a payment that has not been captured by Razorpay.',
        409
      );
    }

    const refundableStatuses: PaymentGatewayStatus[] = [
      'captured',
      'partially_refunded',
      'refund_pending',
    ];
    if (!refundableStatuses.includes(payment.status)) {
      throw new PaymentGatewayError(
        'PAYMENT_NOT_REFUNDABLE',
        `Payment in status "${payment.status}" cannot be refunded.`,
        409
      );
    }

    const cleanReason = params.reason.trim();
    if (cleanReason.length < 4 || cleanReason.length > 240) {
      throw new PaymentGatewayError(
        'INVALID_REFUND_REASON',
        'Refund reason must be between 4 and 240 characters.',
        400
      );
    }

    const reservedPaise = payment.refundIds.reduce((sum, rid) => {
      const r = this.refundsById.get(rid);
      if (!r) return sum;
      return r.status === 'processed' || r.status === 'initiated' ? sum + r.amountPaise : sum;
    }, 0);
    const remainingPaise = Math.max(0, payment.amountPaise - reservedPaise);

    const requestedPaise =
      params.amountInr === undefined || params.amountInr === null
        ? remainingPaise
        : toPaise(Number(params.amountInr));

    const idemKey =
      params.idempotencyKey?.trim() ||
      `refund:${payment.paymentId}:${requestedPaise}:${crypto
        .createHash('sha256')
        .update(cleanReason.toLowerCase())
        .digest('hex')
        .slice(0, 10)}`;

    const existingRefundId = this.refundIdByIdempotencyKey.get(idemKey);
    if (existingRefundId) {
      const existingRefund = this.refundsById.get(existingRefundId);
      if (existingRefund && existingRefund.status !== 'failed') {
        return {
          idempotentReplay: true,
          existingRefund: { ...existingRefund },
          payment: this.toPublic(payment),
          amountPaise: existingRefund.amountPaise,
          amountInr: existingRefund.amountInr,
          idempotencyKey: idemKey,
          reason: existingRefund.reason,
        };
      }
    }

    if (remainingPaise <= 0) {
      throw new PaymentGatewayError(
        'ALREADY_REFUNDED',
        'This payment has already been fully refunded or has a full refund pending.',
        409
      );
    }
    if (requestedPaise <= 0) {
      throw new PaymentGatewayError(
        'INVALID_REFUND_AMOUNT',
        'Refund amount must be greater than ₹0.',
        400
      );
    }
    if (requestedPaise > remainingPaise) {
      throw new PaymentGatewayError(
        'REFUND_EXCEEDS_BALANCE',
        `Refund amount ₹${fromPaise(requestedPaise).toFixed(2)} exceeds remaining refundable balance ₹${fromPaise(remainingPaise).toFixed(2)}.`,
        400
      );
    }

    return {
      idempotentReplay: false,
      payment: this.toPublic(payment),
      amountPaise: requestedPaise,
      amountInr: fromPaise(requestedPaise),
      idempotencyKey: idemKey,
      reason: cleanReason,
    };
  }

  recordInitiatedRefund(params: {
    paymentId: string;
    razorpayRefundId: string;
    amountPaise: number;
    reason: string;
    initiatedByUid: string;
    idempotencyKey: string;
    status?: RefundGatewayStatus;
    nowIso?: string;
  }): { refund: PublicRefundRecord; payment: PublicPaymentRecord } {
    const now = params.nowIso ?? new Date().toISOString();
    const payment = this.paymentsById.get(params.paymentId);
    if (!payment || !payment.razorpayPaymentId) {
      throw new PaymentGatewayError('PAYMENT_NOT_FOUND', 'Captured payment not found.', 404);
    }

    const refundId = generateInternalRefundId();
    const refund: PublicRefundRecord = {
      refundId,
      razorpayRefundId: params.razorpayRefundId,
      paymentId: payment.paymentId,
      orderId: payment.orderId,
      razorpayPaymentId: payment.razorpayPaymentId,
      amountInr: fromPaise(params.amountPaise),
      amountPaise: params.amountPaise,
      currency: 'INR',
      status: params.status ?? 'initiated',
      reason: params.reason,
      initiatedByUid: params.initiatedByUid,
      idempotencyKey: params.idempotencyKey,
      failureReason: null,
      createdAtIso: now,
      updatedAtIso: now,
    };

    this.refundsById.set(refundId, refund);
    if (params.razorpayRefundId) {
      this.refundIdByRazorpayRefundId.set(params.razorpayRefundId, refundId);
    }
    this.refundIdByIdempotencyKey.set(params.idempotencyKey, refundId);
    payment.refundIds.push(refundId);
    this.recomputePaymentRefundTotals(payment, now);

    return { refund: { ...refund }, payment: this.toPublic(payment) };
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

export function createSlidingWindowRateLimiter(params: {
  windowMs: number;
  maxRequests: number;
}) {
  const buckets = new Map<string, number[]>();

  return {
    check(key: string, nowMs = Date.now()): RateLimitResult {
      const cutoff = nowMs - params.windowMs;
      const recent = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);
      if (recent.length >= params.maxRequests) {
        const oldest = recent[0] ?? nowMs;
        const retryAfterSec = Math.max(1, Math.ceil((oldest + params.windowMs - nowMs) / 1000));
        buckets.set(key, recent);
        return { allowed: false, remaining: 0, retryAfterSec };
      }
      recent.push(nowMs);
      buckets.set(key, recent);
      return {
        allowed: true,
        remaining: Math.max(0, params.maxRequests - recent.length),
        retryAfterSec: 0,
      };
    },
  };
}

export type {
  SupplierFulfilmentGateStatus,
  VerifiedOrderStatus,
};
