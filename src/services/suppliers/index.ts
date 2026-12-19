import { SupplierAdapterRegistry } from './adapterRegistry';
import { createAdditionalSupplierAdapter, createAdditionalSupplierUnifiedAdapter } from './adapters/additionalSupplierAdapter';
import { createAuthorizedBrandAdapter } from './adapters/authorizedBrandAdapter';
import { createCjDropshippingAdapter } from './adapters/cjdropshippingAdapter';
import { createCustomSupplierAdapter, createCustomSupplierUnifiedAdapter } from './adapters/customSupplierAdapter';
import { createIndianDomesticAdapter } from './adapters/indianDomesticAdapter';
import { createPlaceholderUnifiedAdapter, type UnifiedSupplierAdapter } from './errors';

export const supplierRegistry = new SupplierAdapterRegistry();

// Register each independent supplier integration in isolation.
// New providers can be added here with zero storefront component changes.
supplierRegistry.register(createCjDropshippingAdapter());
supplierRegistry.register(createIndianDomesticAdapter());
supplierRegistry.register(createAuthorizedBrandAdapter());
supplierRegistry.register(createAdditionalSupplierAdapter());
supplierRegistry.register(createCustomSupplierAdapter());

/**
 * Phase 4 13-method Unified Supplier Adapter registry.
 * All 4 placeholders remain strictly unconfigured until authorized server credentials exist.
 */
export const unifiedSupplierAdapters: UnifiedSupplierAdapter[] = [
  createPlaceholderUnifiedAdapter({
    adapterKey: 'cjdropshipping',
    displayName: 'CJdropshipping (Placeholder)',
  }),
  createPlaceholderUnifiedAdapter({
    adapterKey: 'indian_domestic',
    displayName: 'Indian Supplier (Placeholder)',
  }),
  createAdditionalSupplierUnifiedAdapter(),
  createCustomSupplierUnifiedAdapter(),
];

export * from './types';
export * from './adapterRegistry';
export * from './integrationStatus';
export * from './errors';
export * from './productSyncEngine';
export * from './orderRoutingEngine';
