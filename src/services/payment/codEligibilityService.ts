export type CodEligibilityStatus =
  | 'COD_AVAILABLE'
  | 'COD_UNAVAILABLE'
  | 'ELIGIBILITY_UNKNOWN';

export interface CentralCodCheckInput {
  supplierSupportsCod: boolean | null | undefined;
  productSupportsCod: boolean | null | undefined;
  shippingMethodSupportsCod: boolean | null | undefined;
  pincodeServiceable: boolean | null | undefined;
  supplierPermitsDestinationCod: boolean | null | undefined;
  orderSubtotalInr: number;
  supplierMinCodInr?: number;
  supplierMaxCodInr?: number;
  adminCodEnabled?: boolean;
}

export interface CentralCodCheckResult {
  status: CodEligibilityStatus;
  /** Strictly true ONLY when status === 'COD_AVAILABLE'. Never true for ELIGIBILITY_UNKNOWN. */
  displayCodOption: boolean;
  defaultPaymentMethod: 'upi';
  reasons: string[];
}

/**
 * Central Phase 4 COD Eligibility Service.
 *
 * Evaluates all 6 supplier/order dimensions and returns one of:
 *   - COD_AVAILABLE
 *   - COD_UNAVAILABLE
 *   - ELIGIBILITY_UNKNOWN
 *
 * SECURITY & UX RULE:
 * If ANY required check is missing/unknown, status becomes ELIGIBILITY_UNKNOWN,
 * COD MUST remain hidden (`displayCodOption: false`), and UPI/prepaid stays default.
 */
export function evaluateCentralCodEligibility(
  input: CentralCodCheckInput
): CentralCodCheckResult {
  const unavailableReasons: string[] = [];
  const unknownReasons: string[] = [];

  if (input.adminCodEnabled === false) {
    unavailableReasons.push('Store administrator has disabled COD globally.');
  }

  // 1. Supplier supports COD
  if (input.supplierSupportsCod === false) {
    unavailableReasons.push('Supplier does not support Cash on Delivery.');
  } else if (input.supplierSupportsCod !== true) {
    unknownReasons.push('Supplier COD support has not been verified.');
  }

  // 2. Product supports COD
  if (input.productSupportsCod === false) {
    unavailableReasons.push('Product is configured as prepaid UPI only.');
  } else if (input.productSupportsCod !== true) {
    unknownReasons.push('Product COD eligibility has not been specified.');
  }

  // 3. Selected shipping method supports COD
  if (input.shippingMethodSupportsCod === false) {
    unavailableReasons.push('Selected shipping method does not support COD.');
  } else if (input.shippingMethodSupportsCod !== true) {
    unknownReasons.push('Shipping method COD capability has not been verified.');
  }

  // 4. Customer PIN code is serviceable
  if (input.pincodeServiceable === false) {
    unavailableReasons.push('Delivery PIN code is currently unserviceable.');
  } else if (input.pincodeServiceable !== true) {
    unknownReasons.push('Delivery PIN code serviceability is not yet verified.');
  }

  // 5. Supplier permits COD for that destination
  if (input.supplierPermitsDestinationCod === false) {
    unavailableReasons.push('Supplier does not permit COD for this destination.');
  } else if (input.supplierPermitsDestinationCod !== true) {
    unknownReasons.push('Supplier destination COD permission is unknown.');
  }

  // 6. Order meets supplier restrictions
  if (!Number.isFinite(input.orderSubtotalInr) || input.orderSubtotalInr <= 0) {
    unknownReasons.push('Order subtotal is unavailable for COD limit checks.');
  } else {
    if (typeof input.supplierMinCodInr === 'number' && input.orderSubtotalInr < input.supplierMinCodInr) {
      unavailableReasons.push(`Order subtotal is below supplier COD minimum of ₹${input.supplierMinCodInr}.`);
    }
    if (typeof input.supplierMaxCodInr === 'number' && input.orderSubtotalInr > input.supplierMaxCodInr) {
      unavailableReasons.push(`Order subtotal exceeds supplier COD limit of ₹${input.supplierMaxCodInr}.`);
    }
  }

  if (unavailableReasons.length > 0) {
    return {
      status: 'COD_UNAVAILABLE',
      displayCodOption: false,
      defaultPaymentMethod: 'upi',
      reasons: unavailableReasons,
    };
  }

  if (unknownReasons.length > 0) {
    return {
      status: 'ELIGIBILITY_UNKNOWN',
      displayCodOption: false,
      defaultPaymentMethod: 'upi',
      reasons: unknownReasons,
    };
  }

  return {
    status: 'COD_AVAILABLE',
    displayCodOption: true,
    defaultPaymentMethod: 'upi',
    reasons: ['All supplier, product, shipping, destination, and limit checks passed for COD.'],
  };
}
