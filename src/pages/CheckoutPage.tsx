import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Package,
  ShieldAlert,
  Smartphone,
  Truck,
  Wallet,
  XCircle,
} from 'lucide-react';
import { Breadcrumb } from '../components/Breadcrumb';
import { useStore } from '../context/StoreContext';
import { SHIPPING_METHODS } from '../data/shippingAndCod';
import { evaluatePaymentEligibility } from '../services/payment/paymentEligibilityEngine';
import type { CustomerAddress, Order, PaymentMethod } from '../types/order';
import {
  calculateCartPricing,
  formatInr,
  validateCheckoutAddress,
  validateUpiId,
} from '../utils/commerce';

export function CheckoutPage() {
  const {
    cartItems,
    products,
    location,
    currentUser,
    firebaseUser,
    navigate,
    placeOrderDraft,
  } = useStore();
  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  // Determine which shipping methods are supported across ALL cart items
  const availableShippingMethods = useMemo(() => {
    const cartProducts = cartItems
      .map((item) => productMap.get(item.productId))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    if (cartProducts.length === 0) return SHIPPING_METHODS;

    const compatible = SHIPPING_METHODS.filter((method) =>
      cartProducts.every((p) => p.fulfilmentSummary.supportedShippingMethodIds.includes(method.id))
    );
    return compatible.length > 0 ? compatible : SHIPPING_METHODS;
  }, [cartItems, productMap]);

  const [shippingMethodId, setShippingMethodId] = useState<string>(
    () => availableShippingMethods[0]?.id ?? 'ship-standard-ground'
  );
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('upi');
  const [upiId, setUpiId] = useState('');
  const [upiError, setUpiError] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [placedOrder, setPlacedOrder] = useState<Order | null>(null);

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
    if (!availableShippingMethods.some((m) => m.id === shippingMethodId)) {
      setShippingMethodId(availableShippingMethods[0]?.id ?? 'ship-standard-ground');
    }
  }, [availableShippingMethods, shippingMethodId]);

  const selectedShippingMethod =
    availableShippingMethods.find((m) => m.id === shippingMethodId) ?? availableShippingMethods[0];

  const basePricing = useMemo(
    () => calculateCartPricing(cartItems, products, paymentMethod),
    [cartItems, products, paymentMethod]
  );

  // Live 7-Factor Payment & COD Eligibility Engine
  const eligibility = useMemo(
    () =>
      evaluatePaymentEligibility({
        cartItems,
        products,
        pincode: address.pincode,
        shippingMethodId: selectedShippingMethod?.id ?? null,
        subtotal: basePricing.subtotal,
        shippingMethods: SHIPPING_METHODS,
      }),
    [cartItems, products, address.pincode, selectedShippingMethod?.id, basePricing.subtotal]
  );

  // Force back to prepaid UPI whenever ANY of the 7 checks fails
  useEffect(() => {
    if (!eligibility.codAllowed && paymentMethod === 'cod') {
      setPaymentMethod('upi');
    }
  }, [eligibility.codAllowed, paymentMethod]);

  const effectiveDeliveryCharge = useMemo(() => {
    if (cartItems.length === 0 || !selectedShippingMethod) return 0;
    if (
      selectedShippingMethod.freeAboveInr !== null &&
      basePricing.subtotal >= selectedShippingMethod.freeAboveInr
    ) {
      return 0;
    }
    return selectedShippingMethod.baseChargeInr;
  }, [basePricing.subtotal, cartItems.length, selectedShippingMethod]);

  const codFee = paymentMethod === 'cod' && eligibility.codAllowed ? eligibility.codHandlingFeeInr : 0;
  const grandTotal = basePricing.subtotal + effectiveDeliveryCharge + codFee;

  if (placedOrder) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="rounded-2xl border border-gray-200 bg-white p-6 sm:p-10">
          <div className="flex items-center gap-3 text-emerald-700">
            <CheckCircle2 className="h-8 w-8 shrink-0" aria-hidden="true" />
            <div>
              <h1 className="font-heading text-2xl font-bold text-[#111827]">
                Order Request Draft Saved
              </h1>
              <p className="text-sm text-gray-600">
                Draft ID:{' '}
                <span className="tabular-nums font-semibold text-[#111827]">
                  {placedOrder.orderId}
                </span>{' '}
                ·{' '}
                <span>
                  {placedOrder.storageSource === 'firestore'
                    ? 'Saved to your account'
                    : 'Saved locally in this browser'}
                </span>
              </p>
            </div>
          </div>

          <div className="mt-6 rounded-xl bg-amber-50 p-4 text-xs leading-relaxed text-amber-900">
            No payment was charged, and no live supplier order was transmitted. Server-side Cloud
            Functions will re-verify prices, stock, and all 7 COD eligibility rules once external
            supplier APIs and payment gateways are connected.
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
                {placedOrder.shippingMethodName ?? 'Standard Ground'} ·{' '}
                {placedOrder.paymentMethod === 'upi' ? 'UPI (Prepaid)' : 'Cash on Delivery'}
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

          <div className="mt-6 space-y-2.5">
            <h2 className="font-heading text-sm font-semibold text-[#111827]">Items in Draft</h2>
            {placedOrder.items.map((item, idx) => (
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
                  {formatInr(item.lineTotal)}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-8 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => navigate(`/track-order?id=${encodeURIComponent(placedOrder.orderId)}`)}
              className="rounded-lg bg-[#7C3AED] px-6 py-3 text-sm font-semibold text-white hover:bg-[#6D28D9]"
            >
              Track Order Draft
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
    let hasError = Object.keys(validation).length > 0;
    setErrors(validation);

    if (paymentMethod === 'upi') {
      if (!validateUpiId(upiId)) {
        setUpiError('Enter a valid UPI ID format (for example: name@bank).');
        hasError = true;
      } else {
        setUpiError('');
      }
    } else {
      setUpiError('');
    }

    if (paymentMethod === 'cod' && !eligibility.codAllowed) {
      return;
    }

    if (hasError || !selectedShippingMethod) return;

    setSubmitting(true);
    try {
      const order = await placeOrderDraft({
        customer: address,
        paymentMethod,
        shippingMethodId: selectedShippingMethod.id,
        shippingMethodName: selectedShippingMethod.name,
        deliveryChargeOverride: effectiveDeliveryCharge,
        estimatedDaysMinOverride: selectedShippingMethod.estimatedDaysMin,
        estimatedDaysMaxOverride: selectedShippingMethod.estimatedDaysMax,
        upiId: paymentMethod === 'upi' ? upiId : undefined,
      });
      setPlacedOrder(order);
    } finally {
      setSubmitting(false);
    }
  };

  const passedCount = eligibility.checks.filter((c) => c.passed).length;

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
          <ShieldAlert className="h-4 w-4 text-[#F97316]" aria-hidden="true" />
          <span>
            No live payment gateway or supplier dispatch is connected yet. Submitting saves a
            pending-verification order draft only.
          </span>
        </p>
      </div>

      <form
        onSubmit={(e) => void handleSubmit(e)}
        noValidate
        className="grid grid-cols-1 gap-8 lg:grid-cols-12"
      >
        {/* Left: Customer + Address + Shipping + Payment Eligibility */}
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
                  Delivery PIN Code (drives live COD verification)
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
                  <span className="text-xs text-gray-500">
                    Try: 400001 (Mumbai, ₹10k cap) · 302001 (Jaipur, ₹5k cap) · 700001 (Kolkata, UPI only)
                  </span>
                </div>
                {errors.pincode && <p className="mt-1 text-xs text-red-600">{errors.pincode}</p>}
              </div>
            </div>
          </section>

          {/* Shipping Method Selector */}
          <section className="rounded-2xl border border-gray-200 bg-white p-6">
            <div className="flex items-center gap-2">
              <Truck className="h-5 w-5 text-[#7C3AED]" aria-hidden="true" />
              <h2 className="font-heading text-lg font-bold text-[#111827]">3. Shipping Method</h2>
            </div>
            <p className="mt-1 text-xs text-gray-500">
              Your selected shipping lane determines delivery speed, charges, and whether Cash on
              Delivery is supported.
            </p>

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
                            {method.supportsCod ? 'COD-capable lane' : 'Prepaid UPI only'}
                          </span>
                        </p>
                        <p className="mt-0.5 text-xs text-gray-600">{method.description}</p>
                        <p className="mt-1 text-xs text-gray-500">
                          Est. {method.estimatedDaysMin}–{method.estimatedDaysMax} business days ·{' '}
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
          </section>

          {/* Payment Options & 7-Factor COD Eligibility Engine */}
          <section className="rounded-2xl border border-gray-200 bg-white p-6">
            <h2 className="font-heading text-lg font-bold text-[#111827]">4. Payment Eligibility</h2>
            <p className="mt-1 text-xs text-gray-500">
              No payment is charged here. Cash on Delivery is unlocked strictly after verifying all
              7 rules across store policy, PIN code, supplier, product, shipping method, and order
              value limits.
            </p>

            <div className="mt-5 space-y-3">
              {/* UPI */}
              <div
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
                    <div className="flex items-center gap-2 font-semibold text-[#111827]">
                      <Smartphone className="h-4 w-4 text-[#7C3AED]" aria-hidden="true" />
                      <span>UPI / Prepaid (Format Preview)</span>
                    </div>
                    <p className="mt-0.5 text-xs text-gray-600">{eligibility.upiReason}</p>
                  </div>
                </label>

                {paymentMethod === 'upi' && (
                  <div className="mt-4 pl-7">
                    <label htmlFor="chk-upi" className="block text-xs font-medium text-[#111827]">
                      Enter UPI ID (format preview only — no transaction is initiated)
                    </label>
                    <input
                      id="chk-upi"
                      type="text"
                      value={upiId}
                      onChange={(e) => {
                        setUpiId(e.target.value);
                        if (upiError) setUpiError('');
                      }}
                      placeholder="yourname@okaxis"
                      className="mt-1.5 w-full max-w-sm rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-sm focus:border-[#7C3AED] focus:outline-none"
                    />
                    {upiError && <p className="mt-1 text-xs text-red-600">{upiError}</p>}
                  </div>
                )}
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
                          ? 'Eligible (Preview)'
                          : `Unavailable (${passedCount}/7 passed)`}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-gray-600">{eligibility.codSummary}</p>
                  </div>
                </label>

                {/* Live 7-Point Verification Checklist */}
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
              {cartItems.map((item) => {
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
              <div className="flex justify-between">
                <dt className="text-gray-600">
                  Shipping ({selectedShippingMethod?.name ?? 'Standard'})
                </dt>
                <dd className="tabular-nums font-medium text-[#111827]">
                  {effectiveDeliveryCharge === 0 ? (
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
              <span className="font-heading text-base font-bold text-[#111827]">Estimated Total</span>
              <span className="tabular-nums font-heading text-2xl font-bold text-[#111827]">
                {formatInr(grandTotal)}
              </span>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="mt-6 w-full rounded-lg bg-[#7C3AED] px-6 py-3.5 text-sm font-semibold text-white transition-colors hover:bg-[#6D28D9] disabled:opacity-60"
            >
              {submitting ? 'Saving Draft…' : 'Save Order Request Draft'}
            </button>
            <p className="mt-2.5 text-center text-[11px] leading-relaxed text-gray-500">
              {firebaseUser
                ? 'Saves as a pending-verification draft in your SKART account. No payment is charged.'
                : 'Saves locally as a guest preview draft. Sign in with Google on Account to sync drafts.'}
            </p>
          </div>
        </aside>
      </form>
    </div>
  );
}
