import type { SupplierAdapterKey } from '../../types/supplier';
import type { SupplierAdapter } from './types';

/**
 * Central registry allowing SKART to register, swap, or disable independent
 * supplier adapters without modifying any storefront UI or checkout components.
 */
export class SupplierAdapterRegistry {
  private readonly adapters = new Map<SupplierAdapterKey, SupplierAdapter>();

  register(adapter: SupplierAdapter): void {
    this.adapters.set(adapter.adapterKey, adapter);
  }

  get(adapterKey: SupplierAdapterKey): SupplierAdapter | undefined {
    return this.adapters.get(adapterKey);
  }

  getRequired(adapterKey: SupplierAdapterKey): SupplierAdapter {
    const adapter = this.adapters.get(adapterKey);
    if (!adapter) {
      throw new Error(`No supplier adapter registered for key "${adapterKey}".`);
    }
    return adapter;
  }

  listAll(): SupplierAdapter[] {
    return Array.from(this.adapters.values());
  }

  listConnected(): SupplierAdapter[] {
    return this.listAll().filter((a) => a.isConnected);
  }
}
