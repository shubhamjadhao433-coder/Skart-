import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  MapPin,
  Package,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Truck,
  Wallet,
  XCircle,
} from 'lucide-react';
import { Breadcrumb } from '../components/Breadcrumb';
import { useStore } from '../context/StoreContext';
import { evaluatePaymentEligibility } from '../services/payment/paymentEligibilityEngine';
import {
  createServerPaymentOrder,
  fetchRazorpayPublicConfig,
  fetchServerShippingQuote,
  openRazorpayStandardCheckout,
  verifyServerPayment,
  type ServerShippingQuoteResponse,
} from '../services/payment/razorpayClient';
import {
  evaluateCartShipping,
  validateIndiaPinCode,
} from '../services/shipping/shippingEngine';
import type { CustomerAddress, Order, PaymentMethod } from '../types/order';
import type { PublicPaymentRecord, RazorpayPublicConfig } from '../types/paymentGateway';
import {
  calculateCartPricing,
  formatInr,
  validateCheckoutAddress,
} from '../utils/commerce';

type CheckoutOutcome =
  | { kind: 'none' }
  | { kind: 'draft_placed'; order: Order }
  | { kind: 'payment_success'; payment: PublicPaymentRecord }
  | { kind: 'payment_pending'; paymentId: string; orderId: string; message: string }
  | { kind: 'payment_failed'; paymentId?: string; orderId?: string; reason: string };

export function CheckoutPage() {
  const {
    cartItems,
    cartSyncing,
    cartValidation,
    removeUnavailableCartItems,
    removeFromCart,
    products,
    location,
    shippingMethods,
    pincodeRules,
    codSettings,
    shippingConfig,
    currentUser,
    firebaseUser,
    navigate,
    placeOrderDraft,
    clearCart,
  } = useStore();
  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const validCartItems = cartValidation.validCartItems;
  const unavailableItems = cartValidation.unavailableItems;

  const availableShippingMethods = useMemo(() => {
    const cartProducts = validCartItems
      .map((item) => productMap.get(item.productId))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    if (cartProducts.length === 0) return shippingMethods;

    const compatible = shippingMethods.filter((method) =>
      cartProducts.every((p) => p.fulfilmentSummary.supportedShippingMethodIds.includes(method.id))
    );
    return compatible.length > 0 ? compatible : shippingMethods;
  }, [validCartItems, productMap, shippingMethods]);

  const [shippingMethodId, setShippingMethodId] = useState<string>(
    () => availableShippingMethods[0]?.id ?? 'ship-standard-ground'
  );
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('upi');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [gatewayConfig, setGatewayConfig] = useState<RazorpayPublicConfig | null>(null);
  const [gatewayConfigError, setGatewayConfigError] = useState('');
  const [serverQuote, setServerQuote] = useState<ServerShippingQuoteResponse | null>(null);
  const [serverQuoteLoading, setServerQuoteLoading] = useState(false);
  const [serverQuoteError, setServerQuoteError] = useState('');
  const [processingState, setProcessingState] = useState<
    'idle' | 'creating_order' | 'awaiting_checkout' | 'verifying_signature' | 'submitting_cod'
  >('idle');
  const [outcome, setOutcome] = useState<CheckoutOutcome>({ kind: 'none' });

  const [address, setAddress] = useState<CustomerAddress>({
    fullName: currentUser?.fullName ?? firebaseUser?.displayName ?? '',
    phone: currentUser?.phone ?? '',
    email: currentUser?.email ?? firebaseUser?.email ?? '',
    street: currentUser?.defaultAddress?.street ?? '',
    landmark: currentUser?.defaultAddress?.landmark ?? '',
    city: currentUser?.defaultAddress?.city ?? location.city,
    state: currentUser?.defaultAddress?.state ?? location.state,
    pincode: currentUser?.defaultAddress?.pincode ?? location.pincode,
  });

  useEffect(() => {
    let active = true;
    fetchRazorpayPublicConfig()
      .then((cfg) => {
        if (active) {
          setGatewayConfig(cfg);
          setGatewayConfigError('');
        }
      })
      .catch(() => {
        if (active) {
          setGatewayConfigError('Unable to check payment gateway availability right now.');
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!availableShippingMethods.some((m) => m.id === shippingMethodId)) {
      setShippingMethodId(availableShippingMethods[0]?.id ?? 'ship-standard-ground');
    }
  }, [availableShippingMethods, shippingMethodId]);

  const selectedShippingMethod =
    availableShippingMethods.find((m) => m.id === shippingMethodId) ?? availableShippingMethods[0];

  const validItemsSignature = useMemo(
    () => validCartItems.map((it) => `${it.productId}:${it.quantity}:${it.color}:${it.size}`).join('|'),
    [validCartItems]
  );

  useEffect(() => {
    const pinCheck = validateIndiaPinCode(address.pincode);
    if (!pinCheck.valid || validCartItems.length === 0) {
      setServerQuote(null);
      setServerQuoteLoading(false);
      setServerQuoteError('');
      return;
    }

    let active = true;
    setServerQuoteLoading(true);
    setServerQuoteError('');
    const timer = window.setTimeout(() => {
      fetchServerShippingQuote({
        pincode: pinCheck.pincode,
        shippingMethodId: selectedShippingMethod?.id,
        items: validCartItems.map((it) => ({
          productId: it.productId,
          color: it.color,
          size: it.size,
          quantity: it.quantity,
        })),
      })
        .then((quote) => {
          if (!active) return;
          setServerQuote(quote);
          setServerQuoteError('');
        })
        .catch((err) => {
          if (!active) return;
          setServerQuote(null);
          setServerQuoteError(
            err instanceof Error ? err.message : 'Unable to refresh server shipping quote.'
          );
        })
        .finally(() => {
          if (active) setServerQuoteLoading(false);
        });
    }, 320);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [address.pincode, selectedShippingMethod?.id, validItemsSignature, validCartItems]);

  const clientShippingEval = useMemo(
    () =>
      evaluateCartShipping({
        cartItems: validCartItems,
        products,
        pincode: address.pincode,
        selectedShippingMethod: selectedShippingMethod ?? null,
        shippingConfig,
        pincodeRules,
        codSettings,
      }),
    [address.pincode, codSettings, pincodeRules, products, selectedShippingMethod, shippingConfig, validCartItems]
  );

  const activeShippingEval = serverQuote ?? clientShippingEval;
  const effectiveDeliveryCharge =
    validCartItems.length > 0 && activeShippingEval.allShipmentsAvailable
      ? activeShippingEval.totalShippingInr
      : 0;

  const basePricing = useMemo(
    () =>
      calculateCartPricing(validCartItems, products, paymentMethod, {
        shippingChargeOverrideInr:
          validCartItems.length > 0 && activeShippingEval.allShipmentsAvailable
            ? effectiveDeliveryCharge
            : null,
        shippingChargeKnownOverride: activeShippingEval.allShipmentsAvailable,
      }),
    [activeShippingEval.allShipmentsAvailable, effectiveDeliveryCharge, paymentMethod, products, validCartItems]
  );

  // Live 7-Factor Payment & COD Eligibility Engine (strictly disables COD for CJ/demo/unverified suppliers)
  const eligibility = useMemo(
    () =>
      evaluatePaymentEligibility({
        cartItems: validCartItems,
        products,
        pincode: address.pincode,
        shippingMethodId: selectedShippingMethod?.id ?? null,
        subtotal: basePricing.subtotal,
        adminSettings: codSettings,
        shippingMethods,
        pincodeRules,
        shippingConfig,
      }),
    [
      validCartItems,
      products,
      address.pincode,
      selectedShippingMethod?.id,
      basePricing.subtotal,
      codSettings,
      shippingMethods,
      pincodeRules,
      shippingConfig,
    ]
  );

  useEffect(() => {
    if (!eligibility.codAllowed && paymentMethod === 'cod') {
      setPaymentMethod('upi');
    }
  }, [eligibility.codAllowed, paymentMethod]);

  const codFee = paymentMethod === 'cod' && eligibility.codAllowed ? eligibility.codHandlingFeeInr : 0;
  const grandTotal = basePricing.subtotal + effectiveDeliveryCharge + codFee;
  const submitting = processingState !== 'idle';
  const hasBlockingIssues =
    cartSyncing ||
    unavailableItems.length > 0 ||
    validCartItems.length === 0 ||
    !activeShippingEval.serviceability.serviceable ||
    !activeShippingEval.allShipmentsAvailable;

  const startOnlinePayment = async () => {
    if (!selectedShippingMethod || hasBlockingIssues) return;
    if (!firebaseUser) {
      setOutcome({
        kind: 'payment_failed',
        reason: 'Please sign in to your SKART account before paying online.',
      });
      return;
    }

    setProcessingState('creating_order');
    setOutcome({ kind: 'none' });
    try {
      const orderResp = await createServerPaymentOrder({
        items: validCartItems.map((it) => ({
          productId: it.productId,
          color: it.color,
          size: it.size,
          quantity: it.quantity,
        })),
        shippingMethodId: selectedShippingMethod.id,
        deliveryAddress: address,
        clientExpectedTotalInr: grandTotal,
      });

      setProcessingState('awaiting_checkout');
      await openRazorpayStandardCheckout({
        order: orderResp,
        onSuccess: (response) => {
          void (async () => {
            setProcessingState('verifying_signature');
            try {
              const verifiedResp = await verifyServerPayment({
                paymentId: orderResp.paymentId,
                orderId: orderResp.orderId,
                razorpayOrderId: response.razorpay_order_id,
                razorpayPaymentId: response.razorpay_payment_id,
                razorpaySignature: response.razorpay_signature,
              });
              if (verifiedResp.verified && verifiedResp.payment) {
                clearCart();
                setOutcome({ kind: 'payment_success', payment: verifiedResp.payment });
              } else {
                setOutcome({
                  kind: 'payment_failed',
                  paymentId: orderResp.paymentId,
                  orderId: orderResp.orderId,
                  reason: verifiedResp.message || 'Payment verification failed. Order was not marked paid.',
                });
              }
            } catch (verifyErr) {
              setOutcome({
                kind: 'payment_pending',
                paymentId: orderResp.paymentId,
                orderId: orderResp.orderId,
                message:
                  verifyErr instanceof Error
                    ? `${verifyErr.message} Your payment status will be reconciled via webhook.`
                    : 'Unable to verify payment signature right now. Please check your Account order history.',
              });
            } finally {
              setProcessingState('idle');
            }
          })();
        },
        onFailure: (failure) => {
          const reason =
            failure.error?.description ||
            failure.error?.reason ||
            'Payment was declined or could not be completed.';
          void verifyServerPayment({
            paymentId: orderResp.paymentId,
            orderId: orderResp.orderId,
            razorpayOrderId: orderResp.razorpayOrderId,
            razorpayPaymentId: '',
            razorpaySignature: '',
            clientReportedFailure: {
              code: failure.error?.code,
              description: failure.error?.description,
              reason: failure.error?.reason,
            },
          }).catch(() => {});
          setProcessingState('idle');
          setOutcome({
            kind: 'payment_failed',
            paymentId: orderResp.paymentId,
            orderId: orderResp.orderId,
            reason,
          });
        },
        onDismiss: () => {
          setProcessingState('idle');
          setOutcome({
            kind: 'payment_pending',
            paymentId: orderResp.paymentId,
            orderId: orderResp.orderId,
            message:
              'Checkout was closed before payment completed. No confirmed paid order was created. Your cart remains intact and you can retry below.',
          });
        },
      });
    } catch (err) {
      setProcessingState('idle');
      setOutcome({
        kind: 'payment_failed',
        reason: err instanceof Error ? err.message : 'Unable to initialize online payment.',
      });
    }
  };

  // Verified Online Payment Success Screen
  if (outcome.kind === 'payment_success') {
    const p = outcome.payment;
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="rounded-2xl border border-emerald-200 bg-white p-6 sm:p-10">
          <div className="flex items-center gap-3 text-emerald-700">
            <CheckCircle2 className="h-8 w-8 shrink-0" aria-hidden="true" />
            <div>
              <h1 className="font-heading text-2xl font-bold text-[#111827]">
                Payment Verified &amp; Order Confirmed
              </h1>
              <p className="text-sm text-gray-600">
                Order ID:{' '}
                <span className="tabular-nums font-semibold text-[#111827]">{p.orderId}</span> ·{' '}
                Payment ID:{' '}
                <span className="tabular-nums font-semibold text-[#111827]">{p.paymentId}</span>
              </p>
            </div>
          </div>

          <div className="mt-6 flex items-start gap-2.5 rounded-xl bg-emerald-50 p-4 text-xs leading-relaxed text-emerald-900">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
            <span>
              Razorpay payment signature verified on the server ({p.mode.toUpperCase()} mode).
              {p.hasCjItems
                ? ' Cross-border items are queued for separate server-side inventory and shipping review before supplier ordering.'
                : ' Your order is confirmed and queued for fulfilment review.'}
            </span>
          </div>

          <dl className="mt-6 grid grid-cols-1 gap-4 border-y border-gray-200 py-5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-gray-500">Razorpay Payment Reference</dt>
              <dd className="mt-0.5 font-mono text-xs font-semibold text-[#111827]">
                {p.razorpayPaymentId ?? 'Pending webhook sync'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Razorpay Order Reference</dt>
              <dd className="mt-0.5 font-mono text-xs font-semibold text-[#111827]">
                {p.razorpayOrderId}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Verified Status</dt>
              <dd className="mt-0.5 font-medium capitalize text-emerald-700">
                {p.status.replace('_', ' ')} · {p.orderStatus.replace('_', ' ')}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Verified Amount Paid</dt>
              <dd className="tabular-nums mt-0.5 font-heading text-lg font-bold text-[#111827]">
                {formatInr(p.amountInr)}
              </dd>
            </div>
          </dl>

          <div className="mt-6 space-y-2.5">
            <h2 className="font-heading text-sm font-semibold text-[#111827]">Order Items</h2>
            {p.itemSummary.map((item, idx) => (
              <div
                key={`${item.productId}-${idx}`}
                className="flex items-center justify-between gap-4 text-sm"
              >
                <div>
                  <p className="font-medium text-[#111827]">
                    {item.name} × {item.quantity}
                  </p>
                  <p className="text-xs text-gray-500">
                    {item.color} · {item.size}
                  </p>
                </div>
                <span className="tabular-nums font-medium text-[#111827]">
                  {formatInr(item.lineTotalInr)}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-8 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => navigate('/account')}
              className="rounded-lg bg-[#7C3AED] px-6 py-3 text-sm font-semibold text-white hover:bg-[#6D28D9]"
            >
              View Payment History
            </button>
            <button
              type="button"
              onClick={() => navigate('/products')}
              className="rounded-lg border border-gray-300 bg-white px-6 py-3 text-sm font-semibold text-[#111827] hover:bg-gray-50"
            >
              Continue Shopping
            </button>
          </div>
        </div>
      </div>
    );
  }

  // COD / Draft Order Submitted Screen
  if (outcome.kind === 'draft_placed') {
    const placedOrder = outcome.order;
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="rounded-2xl border border-gray-200 bg-white p-6 sm:p-10">
          <div className="flex items-center gap-3 text-emerald-700">
            <CheckCircle2 className="h-8 w-8 shrink-0" aria-hidden="true" />
            <div>
              <h1 className="font-heading text-2xl font-bold text-[#111827]">
                Order Request Submitted
              </h1>
              <p className="text-sm text-gray-600">
                Order ID:{' '}
                <span className="tabular-nums font-semibold text-[#111827]">
                  {placedOrder.orderId}
                </span>{' '}
                ·{' '}
                <span>
                  {placedOrder.storageSource === 'firestore'
                    ? 'Saved to your SKART account'
                    : 'Saved locally in this browser'}
                </span>
              </p>
            </div>
          </div>

          <div className="mt-6 rounded-xl bg-amber-50 p-4 text-xs leading-relaxed text-amber-900">
            Your order request is pending payment and stock verification before fulfilment dispatch.
          </div>

          <dl className="mt-6 grid grid-cols-1 gap-4 border-y border-gray-200 py-5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-gray-500">Customer</dt>
              <dd className="mt-0.5 font-medium text-[#111827]">{placedOrder.customer.fullName}</dd>
              <dd className="text-gray-600">{placedOrder.customer.phone}</dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Delivery Address</dt>
              <dd className="mt-0.5 text-gray-700">
                {placedOrder.customer.street}, {placedOrder.customer.city},{' '}
                {placedOrder.customer.state} - {placedOrder.customer.pincode}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Shipping &amp; Payment Preference</dt>
              <dd className="mt-0.5 font-medium text-[#111827]">
                {placedOrder.shippingMethodName ?? 'Standard Ground'} · Cash on Delivery
              </dd>
              <dd className="text-xs text-gray-500">Status: Pending Server Verification</dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Estimated Total</dt>
              <dd className="tabular-nums mt-0.5 font-heading text-lg font-bold text-[#111827]">
                {formatInr(placedOrder.pricing.grandTotal)}
              </dd>
            </div>
          </dl>

          <div className="mt-8 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => navigate(`/track-order?id=${encodeURIComponent(placedOrder.orderId)}`)}
              className="rounded-lg bg-[#7C3AED] px-6 py-3 text-sm font-semibold text-white hover:bg-[#6D28D9]"
            >
              Track Order
            </button>
            <button
              type="button"
              onClick={() => navigate('/products')}
              className="rounded-lg border border-gray-300 bg-white px-6 py-3 text-sm font-semibold text-[#111827] hover:bg-gray-50"
            >
              Continue Shopping
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (cartItems.length === 0) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <Package className="mx-auto h-10 w-10 text-gray-400" aria-hidden="true" />
        <h1 className="mt-4 font-heading text-2xl font-bold text-[#111827]">
          Nothing to check out yet
        </h1>
        <p className="mt-2 text-sm text-gray-600">
          Add items to your cart before proceeding to checkout.
        </p>
        <button
          type="button"
          onClick={() => navigate('/products')}
          className="mt-6 rounded-lg bg-[#7C3AED] px-6 py-3 text-sm font-semibold text-white hover:bg-[#6D28D9]"
        >
          Browse Products
        </button>
      </div>
    );
  }

  const updateField = (field: keyof CustomerAddress, value: string) => {
    setAddress((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const validation = validateCheckoutAddress(address);
    setErrors(validation);
    if (Object.keys(validation).length > 0 || !selectedShippingMethod || hasBlockingIssues) return;

    if (paymentMethod === 'cod') {
      if (!eligibility.codAllowed || !activeShippingEval.codAllowedForCart) return;
      setProcessingState('submitting_cod');
      try {
        const order = await placeOrderDraft({
          customer: address,
          paymentMethod: 'cod',
          shippingMethodId: selectedShippingMethod.id,
          shippingMethodName: selectedShippingMethod.name,
          deliveryChargeOverride: effectiveDeliveryCharge,
          estimatedDaysMinOverride: selectedShippingMethod.estimatedDaysMin,
          estimatedDaysMaxOverride: selectedShippingMethod.estimatedDaysMax,
        });
        setOutcome({ kind: 'draft_placed', order });
      } finally {
        setProcessingState('idle');
      }
      return;
    }

    await startOnlinePayment();
  };

  const passedCount = eligibility.checks.filter((c) => c.passed).length;
  const gatewayReady = Boolean(gatewayConfig?.configured && gatewayConfig.checkoutEnabled);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <Breadcrumb
        items={[
          { label: 'Home', href: '/' },
          { label: 'Cart', href: '/cart' },
          { label: 'Checkout' },
        ]}
      />

      <div className="mb-8">
        <h1 className="font-heading text-3xl font-bold text-[#111827]">Checkout</h1>
        <p className="mt-1 flex items-center gap-2 text-sm text-gray-600">
          {gatewayReady ? (
            <>
              <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              <span>
                Razorpay Checkout ready ({gatewayConfig?.mode.toUpperCase()} mode). Prices are
                re-verified on the server before payment.
              </span>
            </>
          ) : (
            <>
              <ShieldAlert className="h-4 w-4 text-[#F97316]" aria-hidden="true" />
              <span>
                {gatewayConfigError ||
                  gatewayConfig?.message ||
                  'Checking payment gateway availability…'}
              </span>
            </>
          )}
        </p>
      </div>

      {/* Stale / Deleted / Unpublished Product Recovery Alert */}
      {unavailableItems.length > 0 && (
        <div
          role="alert"
          data-testid="checkout-unavailable-banner"
          className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
              <div>
                <p className="font-semibold">
                  {unavailableItems.length} item(s) in your cart cannot be ordered
                </p>
                <p className="mt-0.5 text-xs text-red-800">
                  Remove unavailable items to continue checkout with your remaining valid products.
                </p>
              </div>
            </div>
            <button
              type="button"
              data-testid="checkout-remove-unavailable-all"
              onClick={removeUnavailableCartItems}
              className="rounded-lg bg-red-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-800"
            >
              Remove Unavailable Items
            </button>
          </div>
          <ul className="mt-3 space-y-1.5 border-t border-red-200 pt-2.5 text-xs">
            {unavailableItems.map((entry) => (
              <li key={entry.cartItem.key} className="flex items-center justify-between gap-3">
                <span>
                  <span className="font-semibold text-[#111827]">
                    {entry.product?.name ?? entry.canonicalProductId}
                  </span>{' '}
                  — {entry.message}
                </span>
                <button
                  type="button"
                  onClick={() => removeFromCart(entry.cartItem.key)}
                  className="inline-flex shrink-0 items-center gap-1 font-semibold text-red-700 hover:underline"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Remove</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {cartSyncing && (
        <p className="mb-4 text-xs text-gray-500">Verifying cart items against SKART catalogue…</p>
      )}

      {/* Inline Payment Failure / Pending Alerts with Retry */}
      {outcome.kind === 'payment_failed' && (
        <div
          role="alert"
          className="mb-6 flex flex-wrap items-start justify-between gap-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900"
        >
          <div className="flex items-start gap-2.5">
            <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
            <div>
              <p className="font-semibold">Payment Not Completed</p>
              <p className="mt-0.5 text-xs leading-relaxed">{outcome.reason}</p>
              {outcome.paymentId && (
                <p className="mt-1 font-mono text-[11px] text-red-800">
                  Ref: {outcome.paymentId} {outcome.orderId ? `· Order ${outcome.orderId}` : ''}
                </p>
              )}
            </div>
          </div>
          {gatewayReady && firebaseUser && !hasBlockingIssues && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void startOnlinePayment()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-60"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry Payment
            </button>
          )}
        </div>
      )}

      {outcome.kind === 'payment_pending' && (
        <div
          role="status"
          className="mb-6 flex flex-wrap items-start justify-between gap-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
        >
          <div className="flex items-start gap-2.5">
            <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
            <div>
              <p className="font-semibold">Payment Pending Verification</p>
              <p className="mt-0.5 text-xs leading-relaxed">{outcome.message}</p>
              <p className="mt-1 font-mono text-[11px] text-amber-800">
                Payment Ref: {outcome.paymentId} · Order {outcome.orderId}
              </p>
            </div>
          </div>
          {gatewayReady && firebaseUser && !hasBlockingIssues && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void startOnlinePayment()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#111827] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-60"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry Payment
            </button>
          )}
        </div>
      )}

      <form
        onSubmit={(e) => void handleSubmit(e)}
        noValidate
        className="grid grid-cols-1 gap-8 lg:grid-cols-12"
      >
        <div className="space-y-6 lg:col-span-8">
          {/* Customer Details */}
          <section className="rounded-2xl border border-gray-200 bg-white p-6">
            <h2 className="font-heading text-lg font-bold text-[#111827]">1. Customer Details</h2>
            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="chk-name" className="block text-sm font-medium text-[#111827]">
                  Full Name
                </label>
                <input
                  id="chk-name"
                  type="text"
                  value={address.fullName}
                  onChange={(e) => updateField('fullName', e.target.value)}
                  placeholder="Aarav Sharma"
                  className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
                {errors.fullName && <p className="mt-1 text-xs text-red-600">{errors.fullName}</p>}
              </div>

              <div>
                <label htmlFor="chk-phone" className="block text-sm font-medium text-[#111827]">
                  Mobile Number
                </label>
                <input
                  id="chk-phone"
                  type="tel"
                  value={address.phone}
                  onChange={(e) => updateField('phone', e.target.value)}
                  placeholder="9876543210"
                  className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
                {errors.phone && <p className="mt-1 text-xs text-red-600">{errors.phone}</p>}
              </div>

              <div>
                <label htmlFor="chk-email" className="block text-sm font-medium text-[#111827]">
                  Email Address
                </label>
                <input
                  id="chk-email"
                  type="email"
                  value={address.email}
                  onChange={(e) => updateField('email', e.target.value)}
                  placeholder="you@example.com"
                  className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
                {errors.email && <p className="mt-1 text-xs text-red-600">{errors.email}</p>}
              </div>
            </div>
          </section>

          {/* Delivery Address */}
          <section className="rounded-2xl border border-gray-200 bg-white p-6">
            <h2 className="font-heading text-lg font-bold text-[#111827]">2. Delivery Address</h2>
            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="chk-street" className="block text-sm font-medium text-[#111827]">
                  House No., Building &amp; Street
                </label>
                <input
                  id="chk-street"
                  type="text"
                  value={address.street}
                  onChange={(e) => updateField('street', e.target.value)}
                  placeholder="402, Crest Residency, Linking Road"
                  className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
                {errors.street && <p className="mt-1 text-xs text-red-600">{errors.street}</p>}
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="chk-landmark" className="block text-sm font-medium text-[#111827]">
                  Landmark (optional)
                </label>
                <input
                  id="chk-landmark"
                  type="text"
                  value={address.landmark ?? ''}
                  onChange={(e) => updateField('landmark', e.target.value)}
                  placeholder="Near Metro Station"
                  className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="chk-city" className="block text-sm font-medium text-[#111827]">
                  City
                </label>
                <input
                  id="chk-city"
                  type="text"
                  value={address.city}
                  onChange={(e) => updateField('city', e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
                {errors.city && <p className="mt-1 text-xs text-red-600">{errors.city}</p>}
              </div>

              <div>
                <label htmlFor="chk-state" className="block text-sm font-medium text-[#111827]">
                  State
                </label>
                <input
                  id="chk-state"
                  type="text"
                  value={address.state}
                  onChange={(e) => updateField('state', e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
                {errors.state && <p className="mt-1 text-xs text-red-600">{errors.state}</p>}
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="chk-pincode" className="block text-sm font-medium text-[#111827]">
                  Delivery PIN Code (India-wide shipping &amp; live COD check)
                </label>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <input
                    id="chk-pincode"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={address.pincode}
                    onChange={(e) => updateField('pincode', e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="400001"
                    className="tabular-nums w-40 rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
                  />
                  <span className="inline-flex items-center gap-1 text-xs text-gray-500">
                    <MapPin className="h-3.5 w-3.5 text-[#7C3AED]" aria-hidden="true" />
                    Any valid 6-digit Indian PIN code (e.g. 400001, 440001, 682001, 700001)
                  </span>
                </div>
                {errors.pincode && <p className="mt-1 text-xs text-red-600">{errors.pincode}</p>}
                {address.pincode.length === 6 && (
                  <p
                    data-testid="checkout-pincode-status"
                    className={`mt-1.5 text-xs ${
                      activeShippingEval.serviceability.serviceable ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {serverQuoteLoading
                      ? 'Checking authoritative shipping quote for this PIN code…'
                      : serverQuoteError
                        ? `${activeShippingEval.serviceability.reason} (${serverQuoteError})`
                        : activeShippingEval.serviceability.reason}
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* Shipping Method Selector & Supplier Shipment Breakdown */}
          <section className="rounded-2xl border border-gray-200 bg-white p-6">
            <div className="flex items-center gap-2">
              <Truck className="h-5 w-5 text-[#7C3AED]" aria-hidden="true" />
              <h2 className="font-heading text-lg font-bold text-[#111827]">
                3. Shipping Method &amp; Supplier Shipments
              </h2>
            </div>
            <p className="mt-1 text-xs text-gray-500">
              Your selected shipping lane applies to eligible domestic hubs; cross-border CJdropshipping orders ship separately via tracked international lines.
            </p>

            {activeShippingEval.isMixedSupplierCart && (
              <div className="mt-3 rounded-xl border border-purple-200 bg-[#F5F3FF] px-4 py-3 text-xs leading-relaxed text-[#5B21B6]">
                {activeShippingEval.mixedCartNotice}
              </div>
            )}

            <div className="mt-4 space-y-3">
              {availableShippingMethods.map((method) => {
                const isSelected = method.id === selectedShippingMethod?.id;
                const charge =
                  method.freeAboveInr !== null && basePricing.subtotal >= method.freeAboveInr
                    ? 0
                    : method.baseChargeInr;

                return (
                  <label
                    key={method.id}
                    className={`flex cursor-pointer items-start justify-between gap-4 rounded-xl border p-4 transition-colors ${
                      isSelected ? 'border-[#7C3AED] bg-[#F5F3FF]/50' : 'border-gray-200 hover:border-gray-300'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="radio"
                        name="shippingMethod"
                        value={method.id}
                        checked={isSelected}
                        onChange={() => setShippingMethodId(method.id)}
                        className="mt-1 h-4 w-4 text-[#7C3AED] focus:ring-[#7C3AED]"
                      />
                      <div>
                        <p className="text-sm font-semibold text-[#111827]">
                          {method.name}
                          <span className="ml-2 text-xs font-medium text-gray-500">
                            {method.supportsCod ? 'COD-capable lane' : 'Prepaid only'}
                          </span>
                        </p>
                        <p className="mt-0.5 text-xs text-gray-600">{method.description}</p>
                        <p className="mt-1 text-xs text-gray-500">
                          Base lane {method.estimatedDaysMin}–{method.estimatedDaysMax} business days ·{' '}
                          {method.carrierLabel}
                        </p>
                      </div>
                    </div>
                    <span className="tabular-nums shrink-0 text-sm font-semibold text-[#111827]">
                      {charge === 0 ? (
                        <span className="text-emerald-700">Free</span>
                      ) : (
                        formatInr(charge)
                      )}
                    </span>
                  </label>
                );
              })}
            </div>

            {activeShippingEval.shipments.length > 0 && (
              <div data-testid="checkout-shipment-breakdown" className="mt-5 space-y-2.5 border-t border-gray-200 pt-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                  Shipment Breakdown ({activeShippingEval.shipments.length})
                </p>
                {activeShippingEval.shipments.map((sh) => (
                  <div
                    key={sh.shipmentKey}
                    className={`rounded-xl border p-3.5 text-xs ${
                      sh.available ? 'border-gray-200 bg-[#F9FAFB]' : 'border-red-200 bg-red-50'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-[#111827]">{sh.supplierLabel}</p>
                      <span className="tabular-nums font-semibold text-[#111827]">
                        {!sh.available
                          ? 'Unavailable'
                          : sh.shippingChargeInr === 0
                            ? 'Free'
                            : formatInr(sh.shippingChargeInr)}
                      </span>
                    </div>
                    <p className="mt-1 text-gray-600">
                      {sh.items.map((i) => `${i.name} × ${i.quantity}`).join(', ')}
                    </p>
                    <p className={`mt-1 ${sh.available ? 'text-gray-600' : 'text-red-700'}`}>
                      {sh.available
                        ? `Est. ${sh.estimatedDeliveryLabel} · ${sh.carrierLabel} · ${
                            sh.prepaidOnly ? 'Prepaid Only' : 'COD Checked'
                          }`
                        : sh.reason}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Payment Options & 7-Factor COD Eligibility Engine */}
          <section className="rounded-2xl border border-gray-200 bg-white p-6">
            <h2 className="font-heading text-lg font-bold text-[#111827]">4. Payment Method</h2>
            <p className="mt-1 text-xs text-gray-500">
              Online payments are processed securely via Razorpay Standard Checkout and verified by
              our server with HMAC SHA-256 signatures.
            </p>

            <div className="mt-5 space-y-3">
              {/* Razorpay Online Payment */}
              <div
                data-testid="razorpay-option-card"
                className={`rounded-xl border p-4 transition-colors ${
                  paymentMethod === 'upi' ? 'border-[#7C3AED] bg-[#F5F3FF]/50' : 'border-gray-200'
                }`}
              >
                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="upi"
                    checked={paymentMethod === 'upi'}
                    onChange={() => setPaymentMethod('upi')}
                    className="mt-1 h-4 w-4 text-[#7C3AED] focus:ring-[#7C3AED]"
                  />
                  <div className="flex-1">
                    <div className="flex flex-wrap items-center gap-2 font-semibold text-[#111827]">
                      <CreditCard className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
                      <span>Pay Online via Razorpay</span>
                      <span
                        data-testid="razorpay-mode-label"
                        className={`text-xs font-semibold ${
                          gatewayReady ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {gatewayReady
                          ? `${gatewayConfig?.mode === 'test' ? 'Test Mode Ready' : 'Live Mode'}`
                          : 'Awaiting Credentials'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-gray-600">
                      Supports UPI, Debit Card, Credit Card, and Net Banking in INR.
                    </p>

                    {!firebaseUser && (
                      <p className="mt-2.5 rounded-lg bg-white/90 px-3 py-2 text-xs text-gray-700">
                        Please{' '}
                        <button
                          type="button"
                          onClick={() => navigate('/account')}
                          className="font-semibold text-[#7C3AED] underline"
                        >
                          sign in to your account
                        </button>{' '}
                        to initiate a verified online payment.
                      </p>
                    )}

                    {!gatewayReady && gatewayConfig && (
                      <p className="mt-2.5 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
                        {gatewayConfig.message}
                      </p>
                    )}
                  </div>
                </label>
              </div>

              {/* COD */}
              <div
                data-testid="cod-option-card"
                className={`rounded-xl border p-4 transition-colors ${
                  !eligibility.codAllowed
                    ? 'border-gray-200 bg-gray-50 opacity-95'
                    : paymentMethod === 'cod'
                      ? 'border-[#7C3AED] bg-[#F5F3FF]/50'
                      : 'border-gray-200'
                }`}
              >
                <label
                  className={`flex items-start gap-3 ${
                    eligibility.codAllowed ? 'cursor-pointer' : 'cursor-not-allowed'
                  }`}
                >
                  <input
                    id="chk-cod-radio"
                    type="radio"
                    name="paymentMethod"
                    value="cod"
                    disabled={!eligibility.codAllowed}
                    checked={paymentMethod === 'cod' && eligibility.codAllowed}
                    onChange={() => setPaymentMethod('cod')}
                    className="mt-1 h-4 w-4 text-[#7C3AED] focus:ring-[#7C3AED] disabled:opacity-50"
                  />
                  <div className="flex-1">
                    <div className="flex flex-wrap items-center gap-2 font-semibold text-[#111827]">
                      <Wallet className="h-4 w-4 text-[#F97316]" aria-hidden="true" />
                      <span>Cash on Delivery (COD)</span>
                      <span
                        data-testid="cod-status-label"
                        className={`text-xs font-semibold ${
                          eligibility.codAllowed ? 'text-emerald-700' : 'text-red-600'
                        }`}
                      >
                        {eligibility.codAllowed
                          ? 'Eligible'
                          : `Unavailable (${passedCount}/7 passed)`}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-gray-600">{eligibility.codSummary}</p>
                  </div>
                </label>

                <div className="mt-4 border-t border-gray-200 pt-3.5 pl-0 sm:pl-7">
                  <p className="text-xs font-semibold text-[#111827]">
                    7-Factor COD Eligibility Check ({passedCount}/7 passed)
                  </p>
                  <ul
                    data-testid="cod-checklist"
                    className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2"
                  >
                    {eligibility.checks.map((check) => (
                      <li
                        key={check.id}
                        className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[11px] leading-snug ${
                          check.passed
                            ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900'
                            : 'border-red-200 bg-red-50/60 text-red-900'
                        }`}
                      >
                        {check.passed ? (
                          <CheckCircle2
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600"
                            aria-hidden="true"
                          />
                        ) : (
                          <XCircle
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600"
                            aria-hidden="true"
                          />
                        )}
                        <div>
                          <p className="font-semibold">{check.label}</p>
                          <p className="opacity-85">{check.reason}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                {!eligibility.codAllowed && eligibility.ineligibleItems.length > 0 && (
                  <div className="mt-3 flex items-start gap-2 rounded-lg bg-orange-50 px-3 py-2 text-xs text-[#9A3412]">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#F97316]" aria-hidden="true" />
                    <ul className="list-disc space-y-0.5 pl-4">
                      {eligibility.ineligibleItems.map((i) => (
                        <li key={i.productId}>
                          <span className="font-semibold">{i.name}:</span> {i.failedChecks.join(' ')}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>

        {/* Right: Summary */}
        <aside aria-label="Checkout order summary" className="lg:col-span-4">
          <div className="sticky top-32 rounded-2xl border border-gray-200 bg-white p-6">
            <h2 className="font-heading text-lg font-bold text-[#111827]">Order Summary</h2>

            <ul className="mt-4 max-h-72 space-y-3 overflow-y-auto border-b border-gray-200 pb-4">
              {validCartItems.map((item) => {
                const p = productMap.get(item.productId);
                if (!p) return null;
                return (
                  <li key={item.key} className="flex items-start justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-[#111827]">{p.name}</p>
                      <p className="text-xs text-gray-500">
                        Qty {item.quantity} · {item.color} · {item.size}
                      </p>
                    </div>
                    <span className="tabular-nums shrink-0 font-medium text-[#111827]">
                      {formatInr(p.price * item.quantity)}
                    </span>
                  </li>
                );
              })}
            </ul>

            <dl className="mt-4 space-y-2.5 border-b border-gray-200 pb-4 text-sm">
              <div className="flex justify-between">
                <dt className="text-gray-600">Subtotal</dt>
                <dd className="tabular-nums font-medium text-[#111827]">
                  {formatInr(basePricing.subtotal)}
                </dd>
              </div>
              {basePricing.discountSavings > 0 && (
                <div className="flex justify-between">
                  <dt className="text-gray-600">Discounts / Savings</dt>
                  <dd className="tabular-nums font-medium text-emerald-700">
                    -{formatInr(basePricing.discountSavings)}
                  </dd>
                </div>
              )}
              <div className="flex justify-between">
                <dt className="text-gray-600">
                  Shipping (
                  {activeShippingEval.shipments.length > 1
                    ? `${activeShippingEval.shipments.length} shipments`
                    : selectedShippingMethod?.name ?? 'Standard'}
                  )
                </dt>
                <dd className="tabular-nums font-medium text-[#111827]">
                  {!activeShippingEval.allShipmentsAvailable ? (
                    <span className="text-red-600">Unavailable</span>
                  ) : effectiveDeliveryCharge === 0 &&
                    activeShippingEval.shipments.some((s) => s.shippingVerified) ? (
                    <span className="text-emerald-700">Free</span>
                  ) : (
                    formatInr(effectiveDeliveryCharge)
                  )}
                </dd>
              </div>
              {codFee > 0 && (
                <div className="flex justify-between">
                  <dt className="text-gray-600">COD Handling Fee</dt>
                  <dd className="tabular-nums font-medium text-[#111827]">{formatInr(codFee)}</dd>
                </div>
              )}
            </dl>

            <div className="mt-4 flex items-baseline justify-between">
              <span className="font-heading text-base font-bold text-[#111827]">Payable Total</span>
              <span className="tabular-nums font-heading text-2xl font-bold text-[#111827]">
                {formatInr(grandTotal)}
              </span>
            </div>

            <button
              type="submit"
              disabled={
                submitting ||
                cartSyncing ||
                hasBlockingIssues ||
                (paymentMethod === 'upi' && (!gatewayReady || !firebaseUser))
              }
              className="mt-6 flex w-full items-center justify-center gap-2 rounded-lg bg-[#7C3AED] px-6 py-3.5 text-sm font-semibold text-white transition-colors hover:bg-[#6D28D9] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              <span>
                {processingState === 'creating_order'
                  ? 'Validating Order & Price…'
                  : processingState === 'awaiting_checkout'
                    ? 'Complete Payment in Razorpay…'
                    : processingState === 'verifying_signature'
                      ? 'Verifying Payment Signature…'
                      : processingState === 'submitting_cod'
                        ? 'Submitting Order…'
                        : paymentMethod === 'upi'
                          ? `Pay ${formatInr(grandTotal)} via Razorpay`
                          : 'Place COD Order Request'}
              </span>
            </button>
            <p className="mt-2.5 text-center text-[11px] leading-relaxed text-gray-500">
              {paymentMethod === 'upi'
                ? 'Totals are recalculated and verified on the server before payment capture.'
                : 'Cash on Delivery requests undergo server verification before fulfilment.'}
            </p>
          </div>
        </aside>
      </form>
    </div>
  );
}
