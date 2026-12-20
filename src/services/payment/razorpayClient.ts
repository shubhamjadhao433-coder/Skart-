import { auth } from '../../lib/firebase';
import type {
  AdminPaymentsListResponse,
  CreatePaymentOrderRequest,
  CreatePaymentOrderResponse,
  PaymentStatusResponse,
  PublicPaymentRecord,
  RazorpayPublicConfig,
  RefundPaymentRequest,
  RefundPaymentResponse,
  ServerOrderLineItemInput,
  VerifyPaymentRequest,
  VerifyPaymentResponse,
} from '../../types/paymentGateway';
import type { CartShippingEvaluation } from '../shipping/shippingEngine';

export interface ServerShippingQuoteResponse extends CartShippingEvaluation {
  ok: true;
  unavailableItems: Array<{ productId: string; reason: string; message: string }>;
  subtotalInr: number;
  estimatedTotalInr: number;
}

export interface RazorpayCheckoutHandlerResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

export interface RazorpayCheckoutErrorResponse {
  error?: {
    code?: string;
    description?: string;
    reason?: string;
    source?: string;
    step?: string;
  };
}

interface RazorpayInstance {
  open(): void;
  on(event: 'payment.failed', handler: (res: RazorpayCheckoutErrorResponse) => void): void;
}

interface RazorpayWindow extends Window {
  Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
}

let razorpayScriptPromise: Promise<boolean> | null = null;

/**
 * Dynamically loads the official Razorpay Standard Checkout script on demand.
 * Never embeds API keys in HTML or frontend bundles.
 */
export function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  const w = window as RazorpayWindow;
  if (w.Razorpay) return Promise.resolve(true);

  if (razorpayScriptPromise) return razorpayScriptPromise;

  razorpayScriptPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean((window as RazorpayWindow).Razorpay)));
      existing.addEventListener('error', () => resolve(false));
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(Boolean((window as RazorpayWindow).Razorpay));
    script.onerror = () => {
      razorpayScriptPromise = null;
      resolve(false);
    };
    document.head.appendChild(script);
  });

  return razorpayScriptPromise;
}

async function getBearerHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to your SKART account to continue with online payment.');
  }
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
  };
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as T & {
    error?: string;
    message?: string;
    errorCode?: string;
  };
  if (!res.ok) {
    const msg = body.error || body.message || `Payment request failed (HTTP ${res.status}).`;
    const err = new Error(msg) as Error & { code?: string; status?: number };
    err.code = body.errorCode;
    err.status = res.status;
    throw err;
  }
  return body;
}

export async function fetchRazorpayPublicConfig(): Promise<RazorpayPublicConfig> {
  const res = await fetch('/api/payments/config', { method: 'GET' });
  return parseJsonOrThrow<RazorpayPublicConfig>(res);
}

export async function fetchServerShippingQuote(input: {
  pincode: string;
  shippingMethodId?: string;
  items: ServerOrderLineItemInput[];
}): Promise<ServerShippingQuoteResponse> {
  const user = auth.currentUser;
  const authHeaders: Record<string, string> = {};
  if (user) {
    try {
      const token = await user.getIdToken();
      authHeaders.Authorization = `Bearer ${token}`;
    } catch {
      // Guest storefront preview remains non-blocking
    }
  }
  const res = await fetch('/api/shipping/quote', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<ServerShippingQuoteResponse>(res);
}

export async function createServerPaymentOrder(
  input: CreatePaymentOrderRequest
): Promise<CreatePaymentOrderResponse> {
  const authHeaders = await getBearerHeader();
  const res = await fetch('/api/payments/create-order', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<CreatePaymentOrderResponse>(res);
}

export async function verifyServerPayment(
  input: VerifyPaymentRequest
): Promise<VerifyPaymentResponse> {
  const authHeaders = await getBearerHeader();
  const res = await fetch('/api/payments/verify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify(input),
  });
  const body = (await res.json().catch(() => ({}))) as VerifyPaymentResponse & {
    error?: string;
  };
  if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 503 || res.status >= 500) {
    throw new Error(body.error || body.message || `Verification failed (HTTP ${res.status}).`);
  }
  return body;
}

export async function fetchCustomerPayments(): Promise<PublicPaymentRecord[]> {
  const authHeaders = await getBearerHeader();
  const res = await fetch('/api/payments/mine', {
    method: 'GET',
    headers: authHeaders,
  });
  const data = await parseJsonOrThrow<{ ok: true; payments: PublicPaymentRecord[] }>(res);
  return data.payments ?? [];
}

export async function fetchPaymentStatus(paymentId: string): Promise<PaymentStatusResponse> {
  const authHeaders = await getBearerHeader();
  const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}/status`, {
    method: 'GET',
    headers: authHeaders,
  });
  return parseJsonOrThrow<PaymentStatusResponse>(res);
}

export async function fetchAdminPaymentsList(): Promise<AdminPaymentsListResponse> {
  const authHeaders = await getBearerHeader();
  const res = await fetch('/api/payments/admin/list', {
    method: 'GET',
    headers: authHeaders,
  });
  return parseJsonOrThrow<AdminPaymentsListResponse>(res);
}

export async function initiateAdminRefund(
  input: RefundPaymentRequest
): Promise<RefundPaymentResponse> {
  const authHeaders = await getBearerHeader();
  const res = await fetch('/api/payments/refund', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<RefundPaymentResponse>(res);
}

export async function openRazorpayStandardCheckout(params: {
  order: CreatePaymentOrderResponse;
  onSuccess: (response: RazorpayCheckoutHandlerResponse) => void;
  onFailure: (failure: RazorpayCheckoutErrorResponse) => void;
  onDismiss: () => void;
}): Promise<void> {
  const loaded = await loadRazorpayCheckoutScript();
  const RazorpayCtor = (window as RazorpayWindow).Razorpay;
  if (!loaded || !RazorpayCtor) {
    throw new Error('Could not load Razorpay Checkout. Check your connection and try again.');
  }

  const instance = new RazorpayCtor({
    key: params.order.keyId,
    amount: params.order.amountPaise,
    currency: params.order.currency,
    name: 'SKART',
    description: `Order ${params.order.orderId}`,
    order_id: params.order.razorpayOrderId,
    prefill: params.order.prefill,
    notes: {
      skartOrderId: params.order.orderId,
      skartPaymentId: params.order.paymentId,
    },
    theme: {
      color: '#7C3AED',
    },
    method: {
      upi: true,
      card: true,
      netbanking: true,
      wallet: false,
    },
    modal: {
      ondismiss: () => params.onDismiss(),
    },
    handler: (response: RazorpayCheckoutHandlerResponse) => {
      params.onSuccess(response);
    },
  });

  instance.on('payment.failed', (response: RazorpayCheckoutErrorResponse) => {
    params.onFailure(response);
  });

  instance.open();
}
