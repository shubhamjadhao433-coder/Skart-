import { createPlaceholderUnifiedAdapter, type UnifiedSupplierAdapter } from '../errors';
import type { SupplierAdapter, SupplierVariantDto } from '../types';

const NOT_CONNECTED_MSG =
  'Custom Supplier integration is an optional placeholder and currently disabled (not configured).';

export function createCustomSupplierAdapter(): SupplierAdapter {
  return {
    adapterKey: 'custom_supplier',
    displayName: 'Custom Supplier (Placeholder)',
    mode: 'unconfigured_scaffold',
    isConnected: false,
    capabilities: {
      productSync: false,
      variantSkuMapping: true,
      inventorySync: false,
      pricingSync: false,
      shippingAvailability: false,
      shippingQuotes: false,
      orderCreation: false,
      orderStatusSync: false,
      shipmentTracking: false,
      cancellation: false,
      returns: false,
      codSupported: false,
    },
    async syncProducts() { throw new Error(NOT_CONNECTED_MSG); },
    mapVariantSku(skartProductId: string, variant: SupplierVariantDto) {
      return {
        skartSku: `${skartProductId}-CST-${variant.size}-${variant.color}`.toUpperCase().replace(/[^A-Z0-9-]/g, '-'),
        supplierSku: variant.supplierSku,
        supplierVariantId: variant.supplierVariantId,
      };
    },
    async syncInventory() { throw new Error(NOT_CONNECTED_MSG); },
    async fetchSupplierPricing() { throw new Error(NOT_CONNECTED_MSG); },
    async checkShippingAvailability() { throw new Error(NOT_CONNECTED_MSG); },
    async calculateShippingQuote() { throw new Error(NOT_CONNECTED_MSG); },
    async createSupplierOrder() { throw new Error(NOT_CONNECTED_MSG); },
    async syncOrderStatus() { throw new Error(NOT_CONNECTED_MSG); },
    async getShipmentTracking() { throw new Error(NOT_CONNECTED_MSG); },
    async cancelSupplierOrder() { throw new Error(NOT_CONNECTED_MSG); },
    async initiateSupplierReturn() { throw new Error(NOT_CONNECTED_MSG); },
  };
}

export function createCustomSupplierUnifiedAdapter(): UnifiedSupplierAdapter {
  return createPlaceholderUnifiedAdapter({
    adapterKey: 'custom_supplier',
    displayName: 'Custom Supplier (Placeholder)',
  });
}
