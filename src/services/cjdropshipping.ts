/**
 * Compatibility re-export pointing to the modular multi-supplier adapter layer.
 * Prefer importing from `./suppliers` directly so SKART never couples to a single supplier.
 */
export { supplierRegistry, type SupplierAdapter } from './suppliers';
export { createCjDropshippingAdapter } from './suppliers/adapters/cjdropshippingAdapter';
