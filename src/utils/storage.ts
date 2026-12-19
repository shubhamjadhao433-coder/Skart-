export const STORAGE_KEYS = {
  cart: 'skart_phase1_cart_v1',
  wishlist: 'skart_phase1_wishlist_v1',
  recentlyViewed: 'skart_phase1_recently_viewed_v1',
  location: 'skart_phase1_location_v1',
  users: 'skart_phase1_demo_users_v1',
  session: 'skart_phase1_demo_session_v1',
  orders: 'skart_phase1_demo_orders_v1',
  newsletter: 'skart_phase1_newsletter_v1',
} as const;

export function readFromStorage<T>(key: string, fallback: T): T {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeToStorage<T>(key: string, value: T): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota or private-mode errors safely in Phase 1 demo
  }
}

export function removeFromStorage(key: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(key);
  } catch {
    // Ignore errors safely
  }
}
