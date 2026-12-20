import type { AdminCodSettings, PincodeRule, ShippingMethod } from '../types/payment';

/**
 * Public shipping methods defining delivery SLA, charges, and shipping-method-level COD support.
 * Syncs from Firestore `shippingMethods/{methodId}` when provisioned/populated by Admin.
 */
export const SHIPPING_METHODS: ShippingMethod[] = [
  {
    id: 'ship-standard-ground',
    name: 'Standard Ground',
    description: 'Domestic surface courier. COD is available only for verified domestic suppliers and eligible PIN codes.',
    carrierLabel: 'Domestic Surface Partners',
    supportsCod: true,
    baseChargeInr: 79,
    freeAboveInr: null,
    estimatedDaysMin: 3,
    estimatedDaysMax: 6,
    isCrossBorder: false,
    active: true,
  },
  {
    id: 'ship-express-air',
    name: 'Express Air Priority',
    description: 'Faster air dispatch. Prepaid UPI only — COD is not supported on priority air lanes.',
    carrierLabel: 'Domestic Priority Air',
    supportsCod: false,
    baseChargeInr: 149,
    freeAboveInr: null,
    estimatedDaysMin: 1,
    estimatedDaysMax: 3,
    isCrossBorder: false,
    active: true,
  },
  {
    id: 'ship-crossborder-eco',
    name: 'Cross-Border Tracked Economy',
    description: 'International customs-cleared parcel service. Prepaid UPI required (no COD).',
    carrierLabel: 'Global Tracked Line',
    supportsCod: false,
    baseChargeInr: 129,
    freeAboveInr: null,
    estimatedDaysMin: 7,
    estimatedDaysMax: 12,
    isCrossBorder: true,
    active: true,
  },
];

/**
 * Sample PIN-code serviceability & COD eligibility directory.
 * Only explicitly verified PIN codes in this directory (or Firestore `pincodeRules/{pincode}`)
 * unlock COD — unknown PIN codes are NEVER assumed COD-eligible.
 */
export const PINCODE_RULES: Record<string, PincodeRule> = {
  '400001': {
    pincode: '400001',
    city: 'Mumbai',
    state: 'Maharashtra',
    serviceable: true,
    supportsCod: true,
    codMaxAmountInr: 10000,
    deliveryDaysOffset: 0,
  },
  '400013': {
    pincode: '400013',
    city: 'Mumbai',
    state: 'Maharashtra',
    serviceable: true,
    supportsCod: true,
    codMaxAmountInr: 10000,
    deliveryDaysOffset: 0,
  },
  '560001': {
    pincode: '560001',
    city: 'Bengaluru',
    state: 'Karnataka',
    serviceable: true,
    supportsCod: true,
    codMaxAmountInr: 10000,
    deliveryDaysOffset: 0,
  },
  '110001': {
    pincode: '110001',
    city: 'New Delhi',
    state: 'Delhi',
    serviceable: true,
    supportsCod: true,
    codMaxAmountInr: 10000,
    deliveryDaysOffset: 0,
  },
  '411001': {
    pincode: '411001',
    city: 'Pune',
    state: 'Maharashtra',
    serviceable: true,
    supportsCod: true,
    codMaxAmountInr: 8000,
    deliveryDaysOffset: 0,
  },
  '500001': {
    pincode: '500001',
    city: 'Hyderabad',
    state: 'Telangana',
    serviceable: true,
    supportsCod: true,
    codMaxAmountInr: 10000,
    deliveryDaysOffset: 1,
  },
  '600001': {
    pincode: '600001',
    city: 'Chennai',
    state: 'Tamil Nadu',
    serviceable: true,
    supportsCod: true,
    codMaxAmountInr: 8000,
    deliveryDaysOffset: 1,
  },
  '700001': {
    pincode: '700001',
    city: 'Kolkata',
    state: 'West Bengal',
    serviceable: true,
    supportsCod: false,
    codMaxAmountInr: 0,
    deliveryDaysOffset: 1,
    note: 'Courier partner currently supports prepaid UPI only for this PIN code.',
  },
  '302001': {
    pincode: '302001',
    city: 'Jaipur',
    state: 'Rajasthan',
    serviceable: true,
    supportsCod: true,
    codMaxAmountInr: 5000,
    deliveryDaysOffset: 1,
  },
  '795001': {
    pincode: '795001',
    city: 'Imphal',
    state: 'Manipur',
    serviceable: true,
    supportsCod: false,
    codMaxAmountInr: 0,
    deliveryDaysOffset: 3,
    note: 'Remote lane serviceable via prepaid UPI only.',
  },
};

/**
 * Default Admin-controlled COD policy settings (read-only on customer frontend).
 * In production, Admin modifies `settings/cod_policy` in Firestore and Cloud Functions
 * re-verify every rule authoritatively before order acceptance.
 */
export const DEFAULT_ADMIN_COD_SETTINGS: AdminCodSettings = {
  codEnabled: true,
  minOrderAmountInr: 199,
  maxOrderAmountInr: 10000,
  codHandlingFeeInr: 0,
  requireVerifiedPincode: true,
  blockedCategories: [],
  blockedSupplierIds: [],
  updatedAt: '2026-12-10T08:00:00Z',
};
