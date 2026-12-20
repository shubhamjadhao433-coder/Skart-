import type { CartItem } from '../types/order.ts';
import type { Product } from '../types/product.ts';

export type CartItemIssueReason =
  | 'deleted_or_missing'
  | 'unpublished_or_inactive'
  | 'demo_product'
  | 'out_of_stock'
  | 'insufficient_stock';

export interface RemoteProductLookupIssue {
  reason: CartItemIssueReason;
  message: string;
  product?: Product | null;
}

export interface CartItemResolution {
  cartItem: CartItem;
  canonicalProductId: string;
  valid: boolean;
  product: Product | null;
  reason?: CartItemIssueReason;
  message?: string;
}

export interface CartPartitionResult {
  validItems: CartItemResolution[];
  unavailableItems: CartItemResolution[];
  validCartItems: CartItem[];
  totalValidUnits: number;
  hasUnavailableItems: boolean;
}

/**
 * Resolves a canonical SKU/product key from a cart item and catalog map.
 * Never creates fake product fallbacks or silently swaps another item.
 */
export function resolveProductForCartItem(
  item: CartItem,
  productMap: Map<string, Product>
): Product | null {
  const direct = productMap.get(item.productId);
  if (direct) return direct;
  for (const candidate of productMap.values()) {
    if (candidate.slug === item.productId) {
      return candidate;
    }
  }
  return null;
}

/**
 * Partitions cart items into valid purchasable Firestore items vs unavailable/stale items.
 * Preserves all valid items when one or more stale/deleted IDs (e.g. legacy local IDs) exist.
 */
export function partitionCartItems(
  cartItems: CartItem[],
  products: Product[],
  remoteIssues: Record<string, RemoteProductLookupIssue> = {}
): CartPartitionResult {
  const productMap = new Map<string, Product>();
  for (const p of products) {
    if (p.id) productMap.set(p.id, p);
  }

  const validItems: CartItemResolution[] = [];
  const unavailableItems: CartItemResolution[] = [];
  const validCartItems: CartItem[] = [];
  let totalValidUnits = 0;

  for (const cartItem of cartItems) {
    const rawId = typeof cartItem.productId === 'string' ? cartItem.productId.trim() : '';
    const qty = Number(cartItem.quantity);
    const remoteIssue = remoteIssues[rawId];
    const matchedProduct = resolveProductForCartItem(cartItem, productMap);

    if (remoteIssue && !matchedProduct) {
      unavailableItems.push({
        cartItem,
        canonicalProductId: rawId,
        valid: false,
        product: remoteIssue.product ?? null,
        reason: remoteIssue.reason,
        message: remoteIssue.message,
      });
      continue;
    }

    if (!matchedProduct) {
      unavailableItems.push({
        cartItem,
        canonicalProductId: rawId,
        valid: false,
        product: null,
        reason: 'deleted_or_missing',
        message: `Product "${rawId}" no longer exists in the SKART catalogue. Remove it to continue.`,
      });
      continue;
    }

    if (matchedProduct.isDemoData === true) {
      unavailableItems.push({
        cartItem,
        canonicalProductId: matchedProduct.id,
        valid: false,
        product: matchedProduct,
        reason: 'demo_product',
        message: `"${matchedProduct.name}" is a legacy demo item and cannot be checked out.`,
      });
      continue;
    }

    if (matchedProduct.price <= 0 || !Number.isFinite(matchedProduct.price)) {
      unavailableItems.push({
        cartItem,
        canonicalProductId: matchedProduct.id,
        valid: false,
        product: matchedProduct,
        reason: 'unpublished_or_inactive',
        message: `"${matchedProduct.name}" is currently unavailable because pricing is not finalized.`,
      });
      continue;
    }

    if (!matchedProduct.inStock || matchedProduct.stockCount <= 0) {
      unavailableItems.push({
        cartItem,
        canonicalProductId: matchedProduct.id,
        valid: false,
        product: matchedProduct,
        reason: 'out_of_stock',
        message: `"${matchedProduct.name}" is currently out of stock.`,
      });
      continue;
    }

    if (!Number.isInteger(qty) || qty <= 0 || qty > matchedProduct.stockCount) {
      unavailableItems.push({
        cartItem,
        canonicalProductId: matchedProduct.id,
        valid: false,
        product: matchedProduct,
        reason: 'insufficient_stock',
        message: `Only ${matchedProduct.stockCount} unit(s) of "${matchedProduct.name}" are available.`,
      });
      continue;
    }

    validItems.push({
      cartItem: { ...cartItem, productId: matchedProduct.id },
      canonicalProductId: matchedProduct.id,
      valid: true,
      product: matchedProduct,
    });
    validCartItems.push({ ...cartItem, productId: matchedProduct.id });
    totalValidUnits += qty;
  }

  return {
    validItems,
    unavailableItems,
    validCartItems,
    totalValidUnits,
    hasUnavailableItems: unavailableItems.length > 0,
  };
}

/**
 * Removes unavailable items while preserving every valid cart item untouched.
 */
export function removeUnavailableItemsFromCart(
  cartItems: CartItem[],
  unavailableKeysOrProductIds: ReadonlySet<string>
): CartItem[] {
  return cartItems.filter(
    (item) =>
      !unavailableKeysOrProductIds.has(item.key) &&
      !unavailableKeysOrProductIds.has(item.productId)
  );
}
