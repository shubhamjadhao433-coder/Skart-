import { DEFAULT_ADMIN_COD_SETTINGS, PINCODE_RULES, SHIPPING_METHODS } from '../../data/shippingAndCod';
import { SUPPLIER_PARTNERS } from '../../data/suppliers';
import type { CartItem } from '../../types/order';
import type {
  AdminCodSettings,
  EligibilityCheckItem,
  PaymentEligibilityEvaluation,
  PincodeRule,
  ShippingMethod,
} from '../../types/payment';
import type { Product } from '../../types/product';

export interface EvaluatePaymentEligibilityInput {
  cartItems: CartItem[];
  products: Product[];
  pincode: string;
  shippingMethodId: string | null;
  subtotal: number;
  adminSettings?: AdminCodSettings;
  shippingMethods?: ShippingMethod[];
  pincodeRules?: Record<string, PincodeRule>;
}

/**
 * 7-Factor Payment Eligibility Engine (Client Preview Mirror).
 *
 * CRITICAL SECURITY INVARIANT:
 * This frontend check guides UX only. Every order MUST be re-evaluated server-side
 * inside Firebase Cloud Functions against authoritative Firestore records before
 * accepting COD or charging prepaid payments.
 *
 * COD is displayed as selectable ONLY when ALL 7 checks pass simultaneously:
 *   1. Admin global COD policy enabled & category/supplier not blocked
 *   2. Delivery PIN code is 6 digits & verified serviceable
 *   3. Delivery PIN code explicitly supports COD (never assumed!)
 *   4. Every item's supplier supports COD
 *   5. Every product explicitly allows COD
 *   6. Selected shipping method supports COD
 *   7. Cart subtotal falls within admin & PIN-code COD min/max order limits
 */
export function evaluatePaymentEligibility(
  input: EvaluatePaymentEligibilityInput
): PaymentEligibilityEvaluation {
  const {
    cartItems,
    products,
    pincode,
    shippingMethodId,
    subtotal,
    adminSettings = DEFAULT_ADMIN_COD_SETTINGS,
    shippingMethods = SHIPPING_METHODS,
    pincodeRules = PINCODE_RULES,
  } = input;

  const cleanedPin = pincode.replace(/\D/g, '').trim();
  const productMap = new Map(products.map((p) => [p.id, p]));
  const shippingMethod = shippingMethods.find((m) => m.id === shippingMethodId && m.active) ?? null;
  const pinRule = cleanedPin.length === 6 ? pincodeRules[cleanedPin] : undefined;

  const uniqueItems: Product[] = [];
  const seen = new Set<string>();
  for (const item of cartItems) {
    if (seen.has(item.productId)) continue;
    seen.add(item.productId);
    const p = productMap.get(item.productId);
    if (p) uniqueItems.push(p);
  }

  const ineligibleItemsMap = new Map<string, { productId: string; name: string; failedChecks: string[] }>();
  const addItemFailure = (p: Product, reason: string) => {
    const existing = ineligibleItemsMap.get(p.id) ?? {
      productId: p.id,
      name: p.name,
      failedChecks: [],
    };
    if (!existing.failedChecks.includes(reason)) existing.failedChecks.push(reason);
    ineligibleItemsMap.set(p.id, existing);
  };

  // Check 1: Admin-controlled COD settings
  let adminPassed = adminSettings.codEnabled;
  let adminReason = adminSettings.codEnabled
    ? 'COD is enabled in store policy.'
    : 'Cash on Delivery is currently disabled by store administrators.';
  if (adminPassed) {
    for (const p of uniqueItems) {
      if (adminSettings.blockedCategories.includes(p.category)) {
        adminPassed = false;
        adminReason = `Category "${p.category}" is excluded from COD by admin policy.`;
        addItemFailure(p, adminReason);
      }
      if (adminSettings.blockedSupplierIds.includes(p.supplierId)) {
        adminPassed = false;
        adminReason = `Supplier for ${p.name} is excluded from COD by admin policy.`;
        addItemFailure(p, adminReason);
      }
    }
  }

  // Check 2: PIN code serviceability
  let pinServiceablePassed = false;
  let pinServiceableReason = 'Enter a valid 6-digit delivery PIN code to verify serviceability.';
  if (cleanedPin.length === 6) {
    if (pinRule && pinRule.serviceable) {
      pinServiceablePassed = true;
      pinServiceableReason = `Delivery verified for ${pinRule.city}, ${pinRule.state} (${cleanedPin}).`;
    } else if (pinRule && !pinRule.serviceable) {
      pinServiceableReason = `PIN code ${cleanedPin} is currently unserviceable.`;
    } else {
      pinServiceableReason = adminSettings.requireVerifiedPincode
        ? `PIN code ${cleanedPin} is not yet verified in the COD directory (server check required).`
        : `PIN code ${cleanedPin} accepted with standard service check pending.`;
      pinServiceablePassed = !adminSettings.requireVerifiedPincode;
    }
  }

  // Check 3: PIN-code-specific COD support
  let pinCodPassed = false;
  let pinCodReason = 'PIN code COD check requires a verified serviceable PIN code.';
  if (cleanedPin.length === 6 && pinRule && pinRule.serviceable) {
    if (pinRule.supportsCod) {
      pinCodPassed = true;
      pinCodReason = `Courier COD supported at ${cleanedPin} (max ₹${pinRule.codMaxAmountInr.toLocaleString('en-IN')}).`;
    } else {
      pinCodReason = pinRule.note ?? `COD is unavailable at PIN code ${cleanedPin}; prepaid UPI required.`;
    }
  }

  // Check 4: Supplier-specific COD eligibility
  let supplierCodPassed = uniqueItems.length > 0;
  let supplierCodReason =
    uniqueItems.length > 0
      ? 'All fulfilment partners for your cart support COD.'
      : 'Add items to evaluate supplier COD support.';
  for (const p of uniqueItems) {
    const partner = SUPPLIER_PARTNERS[p.supplierId];
    if (!partner || !partner.active || !partner.supportsCod) {
      supplierCodPassed = false;
      const msg = partner?.codNote ?? 'Supplier fulfilment partner requires prepaid UPI.';
      supplierCodReason = `${p.name}: ${msg}`;
      addItemFailure(p, msg);
    }
  }

  // Check 5: Product-specific COD eligibility
  let productCodPassed = uniqueItems.length > 0;
  let productCodReason =
    uniqueItems.length > 0
      ? 'Every product in your cart allows COD.'
      : 'Add items to evaluate product COD eligibility.';
  for (const p of uniqueItems) {
    if (!p.codEligibleByProduct) {
      productCodPassed = false;
      const msg = 'Product itself is configured as prepaid UPI only.';
      productCodReason = `${p.name}: ${msg}`;
      addItemFailure(p, msg);
    }
  }

  // Check 6: Shipping-method-specific COD eligibility
  let shippingCodPassed = false;
  let shippingCodReason = 'Select a shipping method to verify COD support.';
  if (shippingMethod) {
    if (shippingMethod.supportsCod) {
      shippingCodPassed = true;
      shippingCodReason = `${shippingMethod.name} supports Cash on Delivery.`;
    } else {
      shippingCodReason = `${shippingMethod.name} does not support COD (prepaid UPI only).`;
    }
  }

  // Check 7: Order value limits (Admin + PIN-code caps)
  const effectiveMaxCod =
    pinRule && pinRule.supportsCod
      ? Math.min(adminSettings.maxOrderAmountInr, pinRule.codMaxAmountInr)
      : adminSettings.maxOrderAmountInr;
  let limitsPassed = false;
  let limitsReason = 'Add items to verify COD order value limits.';
  if (uniqueItems.length > 0) {
    if (subtotal < adminSettings.minOrderAmountInr) {
      limitsReason = `Minimum order subtotal for COD is ₹${adminSettings.minOrderAmountInr.toLocaleString('en-IN')}.`;
    } else if (subtotal > effectiveMaxCod) {
      limitsReason = `Order subtotal exceeds the COD cap of ₹${effectiveMaxCod.toLocaleString('en-IN')} for this PIN code.`;
    } else {
      limitsPassed = true;
      limitsReason = `Subtotal fits COD limits (₹${adminSettings.minOrderAmountInr.toLocaleString('en-IN')} – ₹${effectiveMaxCod.toLocaleString('en-IN')}).`;
    }
  }

  const checks: EligibilityCheckItem[] = [
    { id: 'admin_policy', label: 'Admin COD policy', passed: adminPassed, reason: adminReason },
    { id: 'pincode_serviceable', label: 'PIN code serviceable', passed: pinServiceablePassed, reason: pinServiceableReason },
    { id: 'pincode_cod', label: 'PIN code COD enabled', passed: pinCodPassed, reason: pinCodReason },
    { id: 'supplier_cod', label: 'Supplier COD support', passed: supplierCodPassed, reason: supplierCodReason },
    { id: 'product_cod', label: 'Product COD eligibility', passed: productCodPassed, reason: productCodReason },
    { id: 'shipping_method_cod', label: 'Shipping method COD support', passed: shippingCodPassed, reason: shippingCodReason },
    { id: 'order_value_limits', label: 'COD order value limits', passed: limitsPassed, reason: limitsReason },
  ];

  const codAllowed = uniqueItems.length > 0 && checks.every((c) => c.passed);
  const firstFailure = checks.find((c) => !c.passed);

  return {
    upiAllowed: uniqueItems.length > 0,
    upiReason: 'Prepaid UPI is supported across all active SKART suppliers and shipping methods (payment capture deferred to Phase 2).',
    codAllowed,
    codSummary: codAllowed
      ? 'All 7 eligibility checks passed for COD preview (server re-verification runs at order fulfilment).'
      : firstFailure?.reason ?? 'Cash on Delivery is unavailable for this selection.',
    checks,
    ineligibleItems: Array.from(ineligibleItemsMap.values()),
    codHandlingFeeInr: codAllowed ? adminSettings.codHandlingFeeInr : 0,
    verifiedPincode: pinServiceablePassed ? cleanedPin : null,
    shippingMethodId: shippingMethod?.id ?? null,
  };
}
