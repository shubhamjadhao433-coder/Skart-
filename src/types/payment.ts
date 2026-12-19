export interface ShippingMethod {
  id: string;
  name: string;
  description: string;
  carrierLabel: string;
  supportsCod: boolean;
  baseChargeInr: number;
  freeAboveInr: number | null;
  estimatedDaysMin: number;
  estimatedDaysMax: number;
  isCrossBorder: boolean;
  active: boolean;
}

export interface PincodeRule {
  pincode: string;
  city: string;
  state: string;
  serviceable: boolean;
  supportsCod: boolean;
  codMaxAmountInr: number;
  deliveryDaysOffset: number;
  note?: string;
}

export interface AdminCodSettings {
  codEnabled: boolean;
  minOrderAmountInr: number;
  maxOrderAmountInr: number;
  codHandlingFeeInr: number;
  requireVerifiedPincode: boolean;
  blockedCategories: string[];
  blockedSupplierIds: string[];
  updatedAt: string;
}

export type EligibilityCheckId =
  | 'admin_policy'
  | 'pincode_serviceable'
  | 'pincode_cod'
  | 'supplier_cod'
  | 'product_cod'
  | 'shipping_method_cod'
  | 'order_value_limits';

export interface EligibilityCheckItem {
  id: EligibilityCheckId;
  label: string;
  passed: boolean;
  reason: string;
}

export interface PaymentEligibilityEvaluation {
  upiAllowed: boolean;
  upiReason: string;
  codAllowed: boolean;
  codSummary: string;
  checks: EligibilityCheckItem[];
  ineligibleItems: Array<{
    productId: string;
    name: string;
    failedChecks: string[];
  }>;
  codHandlingFeeInr: number;
  verifiedPincode: string | null;
  shippingMethodId: string | null;
}
