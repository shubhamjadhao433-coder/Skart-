import { evaluateCentralCodEligibility, type CodEligibilityStatus } from '../payment/codEligibilityService';

export interface RoutingSupplierRecord {
  supplierId: string;
  name: string;
  status: 'active' | 'disabled' | 'paused';
  integrationStatus: 'disabled_not_configured' | 'configured_inactive' | 'connected' | 'error';
  supportedCountries: string[];
  supportsCod: boolean;
  codAllowedDestinations?: string[];
  maxCodOrderAmountInr?: number;
}

export interface RoutingMappingRecord {
  skartProductId: string;
  supplierId: string;
  supplierProductId: string;
  supplierVariantId: string;
  supplierSKU: string;
  priority: number; // Lower number = higher priority
  isActive: boolean;
}

export interface RoutingInventoryRecord {
  skartProductId: string;
  supplierId: string;
  supplierSKU: string;
  availableQuantity: number;
}

export interface RoutingShippingOption {
  supplierId: string;
  shippingMethodId: string;
  destinationCountries: string[];
  supportedPINCodes: string[]; // Empty array means unverified unless explicitly listed
  estimatedDelivery: string;
  shippingCost: number;
  codSupported: boolean;
  status: 'active' | 'inactive';
}

export interface OrderRoutingLineInput {
  skartProductId: string;
  productName: string;
  quantity: number;
  unitSellingPrice: number;
  productSupportsCod: boolean;
}

export interface SupplierFulfilmentOrderPlan {
  idempotencyKey: string;
  skartOrderId: string;
  supplierId: string;
  supplierName: string;
  shippingMethodId: string;
  estimatedShippingCost: number;
  estimatedDelivery: string;
  codStatus: CodEligibilityStatus;
  lines: Array<{
    skartProductId: string;
    supplierProductId: string;
    supplierVariantId: string;
    supplierSKU: string;
    quantity: number;
    lineSellingTotal: number;
  }>;
  submissionGuard: 'manual_review_only_not_submitted';
  orderStatus: 'planned_pending_verification';
}

export interface UnroutableLineError {
  skartProductId: string;
  productName: string;
  errorCode: 'OUT_OF_STOCK' | 'SHIPPING_UNAVAILABLE' | 'NO_ACTIVE_SUPPLIER';
  reason: string;
}

export interface OrderRoutingResult {
  skartOrderId: string;
  destinationCountry: string;
  deliveryPincode: string;
  canRouteCompletely: boolean;
  isMultiSupplierSplit: boolean;
  supplierOrderPlans: SupplierFulfilmentOrderPlan[];
  unroutableLines: UnroutableLineError[];
  overallCodStatus: CodEligibilityStatus;
  defaultPaymentMethod: 'upi';
  totalEstimatedShippingCost: number;
  autoSubmitEnabled: false;
  warnings: string[];
}

export function buildOrderIdempotencyKey(
  skartOrderId: string,
  supplierId: string,
  lines: Array<{ skartProductId: string; quantity: number }>
): string {
  const signature = [...lines]
    .sort((a, b) => a.skartProductId.localeCompare(b.skartProductId))
    .map((l) => `${l.skartProductId}x${l.quantity}`)
    .join('_');
  return `${skartOrderId}__${supplierId}__${signature}`.slice(0, 128);
}

/**
 * Multi-Supplier Order Routing Engine.
 *
 * Evaluates every line against active supplier mappings (priority order),
 * real-time inventory quantities, destination countries, delivery PIN codes,
 * shipping methods, and COD eligibility.
 *
 * IMPORTANT:
 * - Splits multi-supplier orders into separate fulfilment order plans under ONE SKART order.
 * - NEVER auto-submits real supplier orders while integrations remain unverified.
 */
export function routeMultiSupplierOrder(input: {
  skartOrderId: string;
  destinationCountry: string;
  deliveryPincode: string;
  lines: OrderRoutingLineInput[];
  suppliers: RoutingSupplierRecord[];
  mappings: RoutingMappingRecord[];
  inventory: RoutingInventoryRecord[];
  shippingMethods: RoutingShippingOption[];
  existingIdempotencyKeys?: Set<string>;
}): OrderRoutingResult {
  const country = input.destinationCountry.trim().toUpperCase();
  const pin = input.deliveryPincode.trim();
  const supplierMap = new Map(input.suppliers.map((s) => [s.supplierId, s]));

  const planBySupplier = new Map<
    string,
    {
      supplier: RoutingSupplierRecord;
      shipping: RoutingShippingOption;
      lines: SupplierFulfilmentOrderPlan['lines'];
      codStatuses: CodEligibilityStatus[];
    }
  >();
  const unroutableLines: UnroutableLineError[] = [];
  const warnings: string[] = [];

  for (const line of input.lines) {
    const candidates = input.mappings
      .filter((m) => m.skartProductId === line.skartProductId && m.isActive)
      .sort((a, b) => a.priority - b.priority);

    if (candidates.length === 0) {
      unroutableLines.push({
        skartProductId: line.skartProductId,
        productName: line.productName,
        errorCode: 'NO_ACTIVE_SUPPLIER',
        reason: 'No active supplier mapping exists for this product.',
      });
      continue;
    }

    let chosen: {
      mapping: RoutingMappingRecord;
      supplier: RoutingSupplierRecord;
      shipping: RoutingShippingOption;
      codStatus: CodEligibilityStatus;
    } | null = null;
    let sawOutOfStock = false;
    let sawShippingIssue = false;

    for (const mapping of candidates) {
      const supplier = supplierMap.get(mapping.supplierId);
      if (!supplier || supplier.status !== 'active') continue;

      const inv = input.inventory.find(
        (i) =>
          i.skartProductId === line.skartProductId &&
          i.supplierId === mapping.supplierId &&
          i.supplierSKU === mapping.supplierSKU
      );
      if (!inv || inv.availableQuantity < line.quantity) {
        sawOutOfStock = true;
        continue;
      }

      const countrySupported = supplier.supportedCountries
        .map((c) => c.toUpperCase())
        .includes(country);
      if (!countrySupported) {
        sawShippingIssue = true;
        continue;
      }

      const shipping = input.shippingMethods
        .filter(
          (sm) =>
            sm.supplierId === mapping.supplierId &&
            sm.status === 'active' &&
            sm.destinationCountries.map((c) => c.toUpperCase()).includes(country) &&
            sm.supportedPINCodes.includes(pin)
        )
        .sort((a, b) => a.shippingCost - b.shippingCost)[0];

      if (!shipping) {
        sawShippingIssue = true;
        continue;
      }

      const codCheck = evaluateCentralCodEligibility({
        supplierSupportsCod: supplier.supportsCod,
        productSupportsCod: line.productSupportsCod,
        shippingMethodSupportsCod: shipping.codSupported,
        pincodeServiceable: true,
        supplierPermitsDestinationCod: supplier.codAllowedDestinations
          ? supplier.codAllowedDestinations.includes(pin) ||
            supplier.codAllowedDestinations.includes(country)
          : null,
        orderSubtotalInr: line.unitSellingPrice * line.quantity,
        supplierMaxCodInr: supplier.maxCodOrderAmountInr,
      });

      chosen = {
        mapping,
        supplier,
        shipping,
        codStatus: codCheck.status,
      };
      break;
    }

    if (!chosen) {
      unroutableLines.push({
        skartProductId: line.skartProductId,
        productName: line.productName,
        errorCode: sawOutOfStock
          ? 'OUT_OF_STOCK'
          : sawShippingIssue
            ? 'SHIPPING_UNAVAILABLE'
            : 'NO_ACTIVE_SUPPLIER',
        reason: sawOutOfStock
          ? 'Insufficient supplier inventory for the requested quantity.'
          : sawShippingIssue
            ? `No active supplier shipping option delivers to ${country} / ${pin}.`
            : 'No active supplier available for fulfilment.',
      });
      continue;
    }

    if (chosen.supplier.integrationStatus !== 'connected') {
      warnings.push(
        `Supplier "${chosen.supplier.name}" is not API-connected (${chosen.supplier.integrationStatus}); fulfilment order prepared for manual review only.`
      );
    }

    const bucket = planBySupplier.get(chosen.supplier.supplierId) ?? {
      supplier: chosen.supplier,
      shipping: chosen.shipping,
      lines: [],
      codStatuses: [],
    };
    bucket.lines.push({
      skartProductId: line.skartProductId,
      supplierProductId: chosen.mapping.supplierProductId,
      supplierVariantId: chosen.mapping.supplierVariantId,
      supplierSKU: chosen.mapping.supplierSKU,
      quantity: line.quantity,
      lineSellingTotal: line.unitSellingPrice * line.quantity,
    });
    bucket.codStatuses.push(chosen.codStatus);
    planBySupplier.set(chosen.supplier.supplierId, bucket);
  }

  const supplierOrderPlans: SupplierFulfilmentOrderPlan[] = [];
  for (const bucket of planBySupplier.values()) {
    const idempotencyKey = buildOrderIdempotencyKey(
      input.skartOrderId,
      bucket.supplier.supplierId,
      bucket.lines
    );
    if (input.existingIdempotencyKeys?.has(idempotencyKey)) {
      warnings.push(`Duplicate fulfilment order skipped by idempotency key: ${idempotencyKey}`);
      continue;
    }
    const planCod: CodEligibilityStatus = bucket.codStatuses.includes('COD_UNAVAILABLE')
      ? 'COD_UNAVAILABLE'
      : bucket.codStatuses.includes('ELIGIBILITY_UNKNOWN')
        ? 'ELIGIBILITY_UNKNOWN'
        : 'COD_AVAILABLE';

    supplierOrderPlans.push({
      idempotencyKey,
      skartOrderId: input.skartOrderId,
      supplierId: bucket.supplier.supplierId,
      supplierName: bucket.supplier.name,
      shippingMethodId: bucket.shipping.shippingMethodId,
      estimatedShippingCost: bucket.shipping.shippingCost,
      estimatedDelivery: bucket.shipping.estimatedDelivery,
      codStatus: planCod,
      lines: bucket.lines,
      submissionGuard: 'manual_review_only_not_submitted',
      orderStatus: 'planned_pending_verification',
    });
  }

  const overallCodStatus: CodEligibilityStatus =
    supplierOrderPlans.length === 0 || unroutableLines.length > 0
      ? 'ELIGIBILITY_UNKNOWN'
      : supplierOrderPlans.some((p) => p.codStatus === 'COD_UNAVAILABLE')
        ? 'COD_UNAVAILABLE'
        : supplierOrderPlans.some((p) => p.codStatus === 'ELIGIBILITY_UNKNOWN')
          ? 'ELIGIBILITY_UNKNOWN'
          : 'COD_AVAILABLE';

  return {
    skartOrderId: input.skartOrderId,
    destinationCountry: country,
    deliveryPincode: pin,
    canRouteCompletely: unroutableLines.length === 0 && supplierOrderPlans.length > 0,
    isMultiSupplierSplit: supplierOrderPlans.length > 1,
    supplierOrderPlans,
    unroutableLines,
    overallCodStatus,
    defaultPaymentMethod: 'upi',
    totalEstimatedShippingCost: supplierOrderPlans.reduce(
      (sum, p) => sum + p.estimatedShippingCost,
      0
    ),
    autoSubmitEnabled: false,
    warnings: Array.from(new Set(warnings)),
  };
}
