import type { SupplierAdapter, SupplierVariantDto } from '../types';

const NOT_CONNECTED_MSG =
  'Indian domestic supplier integration is optional and currently disabled (credentials not configured). It is not required to run the SKART storefront.';

/**
 * Isolated Indian domestic dropshipping supplier adapter scaffold (Phase 1 — NOT connected).
 * Designed for plugging in regional Indian hubs & courier aggregators independently of CJdropshipping.
 */
export function createIndianDomesticAdapter(): SupplierAdapter {
  return {
    adapterKey: 'indian_domestic',
    displayName: 'Indian Domestic Dropshipping Hubs',
    mode: 'unconfigured_scaffold',
    isConnected: false,
    capabilities: {
      productSync: true,
      variantSkuMapping: true,
      inventorySync: true,
      pricingSync: true,
      shippingAvailability: true,
      shippingQuotes: true,
      orderCreation: true,
      orderStatusSync: true,
      shipmentTracking: true,
      cancellation: true,
      returns: true,
      codSupported: true, // Eligible only when shipping method, product & PIN code also pass
    },
    async syncProducts() {
      throw new Error(NOT_CONNECTED_MSG);
    },
    mapVariantSku(skartProductId: string, variant: SupplierVariantDto) {
      return {
        skartSku: `${skartProductId}-IN-${variant.size}-${variant.color}`
          .toUpperCase()
          .replace(/[^A-Z0-9-]/g, '-'),
        supplierSku: variant.supplierSku,
        supplierVariantId: variant.supplierVariantId,
      };
    },
    async syncInventory() {
      throw new Error(NOT_CONNECTED_MSG);
    },
    async fetchSupplierPricing() {
      throw new Error(NOT_CONNECTED_MSG);
    },
    async checkShippingAvailability() {
      throw new Error(NOT_CONNECTED_MSG);
    },
    async calculateShippingQuote() {
      throw new Error(NOT_CONNECTED_MSG);
    },
    async createSupplierOrder() {
      throw new Error(NOT_CONNECTED_MSG);
    },
    async syncOrderStatus() {
      throw new Error(NOT_CONNECTED_MSG);
    },
    async getShipmentTracking() {
      throw new Error(NOT_CONNECTED_MSG);
    },
    async cancelSupplierOrder() {
      throw new Error(NOT_CONNECTED_MSG);
    },
    async initiateSupplierReturn() {
      throw new Error(NOT_CONNECTED_MSG);
    },
  };
}
