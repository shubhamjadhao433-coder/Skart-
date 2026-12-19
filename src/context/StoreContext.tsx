import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { CATEGORIES as DEMO_CATEGORIES } from '../data/categories';
import { DEFAULT_LOCATION, DELIVERY_LOCATIONS } from '../data/locations';
import { auth, db, handleFirestoreError, OperationType, testConnection } from '../lib/firebase';
import { catalogService } from '../services/catalogService';
import {
  fetchCatalogFromFirestore,
  seedDemoCatalogAsAdmin,
} from '../services/firestoreCatalogService';
import { buildDemoOrder } from '../services/orderService';
import type {
  CartItem,
  CustomerAddress,
  DeliveryLocation,
  DemoUser,
  Order,
  OrderItemSnapshot,
  PaymentMethod,
} from '../types/order';
import type { Category, Product } from '../types/product';
import {
  buildCartItemKey,
  sanitizeFirestoreDocId,
  validateEmail,
  validateIndianPincode,
} from '../utils/commerce';
import { readFromStorage, STORAGE_KEYS, writeToStorage } from '../utils/storage';

export interface ToastMessage {
  id: number;
  text: string;
  tone: 'success' | 'info' | 'error';
  actionLabel?: string;
  actionHref?: string;
}

export interface PlaceOrderDraftParams {
  customer: CustomerAddress;
  paymentMethod: PaymentMethod;
  shippingMethodId: string;
  shippingMethodName: string;
  deliveryChargeOverride: number;
  estimatedDaysMinOverride: number;
  estimatedDaysMaxOverride: number;
  upiId?: string;
}

export interface RegisterEmailInput {
  fullName: string;
  email: string;
  phone: string;
  password: string;
}

export interface ProfileUpdateInput {
  displayName?: string;
  preferredCity?: string;
  preferredPincode?: string;
  phone?: string;
  street?: string;
  city?: string;
  state?: string;
  pincode?: string;
}

interface StoreContextValue {
  categories: Category[];
  products: Product[];
  catalogSource: 'firestore' | 'demo';
  catalogLoading: boolean;
  refreshCatalog: () => Promise<void>;
  seedDemoCatalog: () => Promise<{ ok: boolean; message: string }>;
  pathname: string;
  searchQuery: string;
  navigate: (to: string) => void;
  location: DeliveryLocation;
  locations: DeliveryLocation[];
  setLocationById: (id: string) => void;
  cartItems: CartItem[];
  cartCount: number;
  addToCart: (productId: string, color?: string, size?: string, quantity?: number, silent?: boolean) => void;
  updateCartQuantity: (key: string, quantity: number) => void;
  removeFromCart: (key: string) => void;
  clearCart: () => void;
  wishlistIds: string[];
  toggleWishlist: (productId: string) => void;
  isWishlisted: (productId: string) => boolean;
  moveWishlistToCart: (productId: string) => void;
  recentlyViewedIds: string[];
  recordProductView: (productId: string) => void;
  firebaseUser: FirebaseUser | null;
  authReady: boolean;
  isFirebaseAdmin: boolean;
  currentUser: DemoUser | null;
  registerWithEmail: (input: RegisterEmailInput) => Promise<{ ok: boolean; error?: string }>;
  loginWithEmail: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  sendPasswordReset: (email: string) => Promise<{ ok: boolean; message?: string; error?: string }>;
  signInWithGoogle: () => Promise<{ ok: boolean; error?: string }>;
  signOutUser: () => Promise<void>;
  updateProfileDetails: (patch: ProfileUpdateInput) => Promise<{ ok: boolean; error?: string }>;
  orders: Order[];
  placeOrderDraft: (params: PlaceOrderDraftParams) => Promise<Order>;
  cancelOrderDraft: (orderId: string) => Promise<void>;
  findOrderById: (orderId: string) => Order | undefined;
  newsletterEmails: string[];
  subscribeNewsletter: (email: string) => { ok: boolean; message: string };
  toast: ToastMessage | null;
  dismissToast: () => void;
  showToast: (text: string, tone?: ToastMessage['tone'], actionLabel?: string, actionHref?: string) => void;
}

const StoreContext = createContext<StoreContextValue | null>(null);
const ADMIN_EMAIL = 'shubhamjadhao433@gmail.com';

function mapAuthErrorMessage(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not yet enabled in the Firebase Console (Authentication → Sign-in method → Email/Password). You can sign in immediately with Google instead.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in or resetting your password.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please double-check your details.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before completing.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Please allow popups and try again.';
    case 'auth/unauthorized-domain':
      return 'This preview domain is not yet authorized in Firebase Authentication.';
    default:
      return err instanceof Error ? err.message : 'Unable to complete authentication. Please try again.';
  }
}

function mapFirestoreOrderStatusToDisplay(status: string): Order['status'] {
  switch (status) {
    case 'cancelled':
      return 'Cancelled';
    case 'delivered':
      return 'Delivered';
    case 'shipped':
      return 'Shipped';
    case 'confirmed':
    case 'awaiting_fulfilment':
      return 'Awaiting Fulfilment';
    default:
      return 'Pending Verification';
  }
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const fallbackProducts = useMemo(
    () =>
      catalogService.getAllProducts().map((p) => ({
        ...p,
        isDemoData: true,
        dataSource: 'demo' as const,
      })),
    []
  );

  const [categories, setCategories] = useState<Category[]>(DEMO_CATEGORIES);
  const [products, setProducts] = useState<Product[]>(fallbackProducts);
  const [catalogSource, setCatalogSource] = useState<'firestore' | 'demo'>('demo');
  const [catalogLoading, setCatalogLoading] = useState<boolean>(true);

  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const [fullUrl, setFullUrl] = useState<string>(() => {
    if (typeof window === 'undefined') return '/';
    return `${window.location.pathname}${window.location.search}`;
  });

  const [locationId, setLocationId] = useState<string>(() =>
    readFromStorage<string>(STORAGE_KEYS.location, DEFAULT_LOCATION.id)
  );
  const [cartItems, setCartItems] = useState<CartItem[]>(() =>
    readFromStorage<CartItem[]>(STORAGE_KEYS.cart, [])
  );
  const [wishlistIds, setWishlistIds] = useState<string[]>(() =>
    readFromStorage<string[]>(STORAGE_KEYS.wishlist, [])
  );
  const [recentlyViewedIds, setRecentlyViewedIds] = useState<string[]>(() =>
    readFromStorage<string[]>(STORAGE_KEYS.recentlyViewed, [])
  );
  const [orders, setOrders] = useState<Order[]>(() =>
    readFromStorage<Order[]>(STORAGE_KEYS.orders, [])
  );
  const [newsletterEmails, setNewsletterEmails] = useState<string[]>(() =>
    readFromStorage<string[]>(STORAGE_KEYS.newsletter, [])
  );
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isFirebaseAdmin, setIsFirebaseAdmin] = useState(false);
  const [profileRecord, setProfileRecord] = useState<DemoUser | null>(null);

  const refreshCatalog = useCallback(async () => {
    setCatalogLoading(true);
    try {
      const result = await fetchCatalogFromFirestore();
      setCategories(result.categories);
      setProducts(result.products);
      setCatalogSource(result.source);
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  // Verify Firestore connectivity and fetch catalog from Firestore on boot
  useEffect(() => {
    void testConnection();
    void refreshCatalog();
  }, [refreshCatalog]);

  // Persist user's entire cart array into top-level `carts/{uid}`
  const persistCartToFirestore = useCallback(
    async (uid: string, nextItems: CartItem[]) => {
      try {
        const sanitized = nextItems.slice(0, 50).map((item) => ({
          key: sanitizeFirestoreDocId(item.key),
          productId: sanitizeFirestoreDocId(item.productId),
          color: item.color.slice(0, 60),
          size: item.size.slice(0, 40),
          quantity: Math.max(1, Math.min(20, Math.round(item.quantity))),
          addedAt: item.addedAt || new Date().toISOString(),
        }));
        await setDoc(doc(db, 'carts', uid), {
          userId: uid,
          items: sanitized,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `carts/${uid}`);
      }
    },
    []
  );

  // Persist user's wishlist productIds array into top-level `wishlists/{uid}`
  const persistWishlistToFirestore = useCallback(
    async (uid: string, nextIds: string[]) => {
      try {
        const sanitized = Array.from(
          new Set(nextIds.map((id) => sanitizeFirestoreDocId(id)))
        ).slice(0, 100);
        await setDoc(doc(db, 'wishlists', uid), {
          userId: uid,
          productIds: sanitized,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `wishlists/${uid}`);
      }
    },
    []
  );

  // Load signed-in customer profile, cart, wishlist, and bounded order drafts from Firestore
  const loadSignedInUserData = useCallback(
    async (user: FirebaseUser) => {
      const uid = user.uid;
      try {
        // 1. Check /admins/{uid} safely
        try {
          const adminSnap = await getDoc(doc(db, 'admins', uid));
          setIsFirebaseAdmin(
            Boolean(user.emailVerified) && (adminSnap.exists() || user.email === ADMIN_EMAIL)
          );
        } catch {
          setIsFirebaseAdmin(Boolean(user.emailVerified) && user.email === ADMIN_EMAIL);
        }

        // 2. Ensure `users/{uid}` document exists (immutable role: 'customer')
        const userRef = doc(db, 'users', uid);
        const userSnap = await getDoc(userRef);
        const fallbackName = (user.displayName || user.email?.split('@')[0] || 'SKART Customer').slice(0, 120);
        const fallbackEmail = (user.email || '').slice(0, 200);

        let name = fallbackName;
        let email = fallbackEmail;
        let phone = '';
        let role: 'customer' | 'admin' = 'customer';
        let preferredCity: string | undefined;
        let preferredPincode: string | undefined;
        let createdAtIso = new Date().toISOString();

        if (!userSnap.exists() && fallbackEmail) {
          await setDoc(userRef, {
            uid,
            userId: uid,
            name: fallbackName,
            displayName: fallbackName,
            email: fallbackEmail,
            phone: '',
            role: 'customer',
            ...(user.photoURL && user.photoURL.length <= 500 ? { photoUrl: user.photoURL } : {}),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else if (userSnap.exists()) {
          const data = userSnap.data();
          name = typeof data.name === 'string' ? data.name : (typeof data.displayName === 'string' ? data.displayName : fallbackName);
          email = typeof data.email === 'string' ? data.email : fallbackEmail;
          phone = typeof data.phone === 'string' ? data.phone : '';
          role = data.role === 'admin' ? 'admin' : 'customer';
          preferredCity = typeof data.preferredCity === 'string' ? data.preferredCity : undefined;
          preferredPincode = typeof data.preferredPincode === 'string' ? data.preferredPincode : undefined;
          if (data.createdAt?.toDate) {
            createdAtIso = data.createdAt.toDate().toISOString();
          }
        }

        // 3. Read isolated private delivery address document
        const privateRef = doc(db, 'users', uid, 'private', 'info');
        const privateSnap = await getDoc(privateRef);
        let street = '';
        let city = preferredCity ?? '';
        let state = '';
        let pincode = preferredPincode ?? '';

        if (!privateSnap.exists() && fallbackEmail) {
          await setDoc(privateRef, {
            userId: uid,
            email: fallbackEmail,
            phone,
            updatedAt: serverTimestamp(),
          });
        } else if (privateSnap.exists()) {
          const pData = privateSnap.data();
          if (!phone && typeof pData.phone === 'string') phone = pData.phone;
          street = typeof pData.street === 'string' ? pData.street : '';
          city = typeof pData.city === 'string' ? pData.city : city;
          state = typeof pData.state === 'string' ? pData.state : '';
          pincode = typeof pData.pincode === 'string' ? pData.pincode : pincode;
        }

        setProfileRecord({
          id: uid,
          fullName: name,
          email,
          phone,
          role,
          emailVerified: user.emailVerified,
          createdAt: createdAtIso,
          defaultAddress: {
            street: street || undefined,
            city: city || undefined,
            state: state || undefined,
            pincode: pincode || undefined,
          },
        });

        // 4. Load top-level `wishlists/{uid}`
        const wishSnap = await getDoc(doc(db, 'wishlists', uid));
        if (wishSnap.exists()) {
          const wData = wishSnap.data();
          if (Array.isArray(wData.productIds)) {
            const remoteIds = wData.productIds.filter((id): id is string => typeof id === 'string');
            setWishlistIds((prev) => Array.from(new Set([...remoteIds, ...prev])));
          }
        }

        // 5. Load top-level `carts/{uid}`
        const cartSnap = await getDoc(doc(db, 'carts', uid));
        if (cartSnap.exists()) {
          const cData = cartSnap.data();
          if (Array.isArray(cData.items) && cData.items.length > 0) {
            const remoteCart: CartItem[] = cData.items
              .map((raw): CartItem | null => {
                if (!raw || typeof raw !== 'object') return null;
                const obj = raw as Record<string, unknown>;
                if (typeof obj.productId !== 'string') return null;
                return {
                  key:
                    typeof obj.key === 'string'
                      ? obj.key
                      : buildCartItemKey(
                          obj.productId,
                          String(obj.color ?? 'Standard'),
                          String(obj.size ?? 'One Size')
                        ),
                  productId: obj.productId,
                  color: typeof obj.color === 'string' ? obj.color : 'Standard',
                  size: typeof obj.size === 'string' ? obj.size : 'One Size',
                  quantity:
                    typeof obj.quantity === 'number'
                      ? Math.max(1, Math.min(20, Math.round(obj.quantity)))
                      : 1,
                  addedAt: typeof obj.addedAt === 'string' ? obj.addedAt : new Date().toISOString(),
                };
              })
              .filter((x): x is CartItem => x !== null);
            setCartItems(remoteCart);
          }
        }

        // 6. Load customer's own order drafts (bounded)
        const orderSnap = await getDocs(
          query(collection(db, 'orders'), where('userId', '==', uid), limit(25))
        );
        const remoteOrders: Order[] = [];
        for (const oDoc of orderSnap.docs) {
          const data = oDoc.data();
          let itemSnapshots: OrderItemSnapshot[] = [];

          if (Array.isArray(data.items) && data.items.length > 0) {
            itemSnapshots = data.items.map((raw) => {
              const obj = (raw ?? {}) as Record<string, unknown>;
              const prod = productMap.get(String(obj.productId ?? ''));
              const qty = typeof obj.quantity === 'number' ? obj.quantity : 1;
              const unit = typeof obj.unitPrice === 'number' ? obj.unitPrice : (prod?.price ?? 0);
              const firstMedia = prod?.media[0];
              return {
                productId: String(obj.productId ?? ''),
                slug: prod?.slug ?? '',
                name: typeof obj.name === 'string' ? obj.name : (prod?.name ?? 'Product'),
                brand: prod?.brand ?? 'SKART',
                color: String(obj.color ?? 'Standard'),
                size: String(obj.size ?? 'One Size'),
                quantity: qty,
                unitPrice: unit,
                lineTotal: unit * qty,
                partnerLabel: prod?.fulfilmentSummary.partnerLabel ?? 'SKART Partner Hub',
                codSupported: prod?.fulfilmentSummary.supportsCod ?? false,
                thumbnailSrc: firstMedia?.type === 'photo' ? firstMedia.src : undefined,
                artworkKey: firstMedia?.type === 'artwork' ? firstMedia.artworkKey : undefined,
              };
            });
          } else {
            const itemsSnap = await getDocs(
              query(collection(db, 'orders', oDoc.id, 'items'), limit(30))
            );
            itemSnapshots = itemsSnap.docs.map((iDoc) => {
              const iData = iDoc.data();
              const prod = productMap.get(String(iData.skartProductId ?? ''));
              const qty = typeof iData.quantity === 'number' ? iData.quantity : 1;
              const unit = typeof iData.unitPriceDisplayed === 'number' ? iData.unitPriceDisplayed : (prod?.price ?? 0);
              const firstMedia = prod?.media[0];
              return {
                productId: String(iData.skartProductId ?? ''),
                slug: prod?.slug ?? '',
                name: prod?.name ?? String(iData.skartProductId ?? 'Product'),
                brand: prod?.brand ?? 'SKART',
                color: String(iData.color ?? 'Standard'),
                size: String(iData.size ?? 'One Size'),
                quantity: qty,
                unitPrice: unit,
                lineTotal: unit * qty,
                partnerLabel: prod?.fulfilmentSummary.partnerLabel ?? 'SKART Partner Hub',
                codSupported: prod?.fulfilmentSummary.supportsCod ?? false,
                thumbnailSrc: firstMedia?.type === 'photo' ? firstMedia.src : undefined,
                artworkKey: firstMedia?.type === 'artwork' ? firstMedia.artworkKey : undefined,
              };
            });
          }

          const createdAtStr = data.createdAt?.toDate
            ? data.createdAt.toDate().toISOString()
            : new Date().toISOString();
          const statusLabel = mapFirestoreOrderStatusToDisplay(
            String(data.orderStatus ?? data.status ?? 'pending_verification')
          );
          const subtotal =
            typeof data.subtotal === 'number'
              ? data.subtotal
              : itemSnapshots.reduce((s, it) => s + it.lineTotal, 0);
          const deliveryCharge = typeof data.deliveryCharge === 'number' ? data.deliveryCharge : 0;
          const totalAmount =
            typeof data.totalAmount === 'number'
              ? data.totalAmount
              : typeof data.clientEstimatedTotal === 'number'
                ? data.clientEstimatedTotal
                : subtotal + deliveryCharge;
          const addr = (data.deliveryAddress ?? {}) as Record<string, unknown>;

          remoteOrders.push({
            orderId: oDoc.id,
            createdAt: createdAtStr,
            userId: uid,
            isDemoOrder: true,
            storageSource: 'firestore',
            serverVerified: Boolean(data.serverVerified),
            shippingMethodId: typeof data.shippingMethodId === 'string' ? data.shippingMethodId : undefined,
            paymentMethod: data.paymentMethod === 'cod' ? 'cod' : 'upi',
            paymentStatus: 'Draft — Pending Server Verification',
            status: statusLabel,
            estimatedDeliveryRange: 'Verified at fulfilment',
            customer: {
              fullName: typeof addr.fullName === 'string' ? addr.fullName : name,
              phone: typeof addr.phone === 'string' ? addr.phone : phone,
              email: typeof addr.email === 'string' ? addr.email : email,
              street: typeof addr.street === 'string' ? addr.street : street,
              city: typeof addr.city === 'string' ? addr.city : city,
              state: typeof addr.state === 'string' ? addr.state : state,
              pincode:
                typeof data.deliveryPincode === 'string'
                  ? data.deliveryPincode
                  : typeof addr.pincode === 'string'
                    ? addr.pincode
                    : pincode,
            },
            items: itemSnapshots,
            pricing: {
              subtotal,
              mrpTotal: subtotal,
              discountSavings: 0,
              deliveryCharge,
              codHandlingFee: 0,
              grandTotal: totalAmount,
            },
            timeline: [
              {
                status: statusLabel,
                timestamp: new Date(createdAtStr).toLocaleString('en-IN'),
                note:
                  statusLabel === 'Cancelled'
                    ? 'Draft order cancelled by customer.'
                    : 'Saved in your account as a pending-verification draft. No payment was charged.',
                completed: true,
              },
              {
                status: 'Awaiting Fulfilment',
                timestamp: 'Pending Server Verification',
                note: 'Cloud Functions will verify price, stock, and COD eligibility before supplier dispatch.',
                completed: false,
              },
            ],
          });
        }

        if (remoteOrders.length > 0) {
          remoteOrders.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
          setOrders((prev) => {
            const ids = new Set(remoteOrders.map((o) => o.orderId));
            const localOnly = prev.filter((o) => !ids.has(o.orderId));
            return [...remoteOrders, ...localOnly];
          });
        }
      } catch (err) {
        console.error('Failed loading user data:', err);
      }
    },
    [productMap]
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        void loadSignedInUserData(user);
      } else {
        setIsFirebaseAdmin(false);
        setProfileRecord(null);
      }
    });
    return () => unsubscribe();
  }, [loadSignedInUserData]);

  useEffect(() => {
    const onPopState = () => {
      setFullUrl(`${window.location.pathname}${window.location.search}`);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    writeToStorage(STORAGE_KEYS.cart, cartItems);
  }, [cartItems]);

  useEffect(() => {
    writeToStorage(STORAGE_KEYS.wishlist, wishlistIds);
  }, [wishlistIds]);

  useEffect(() => {
    writeToStorage(STORAGE_KEYS.recentlyViewed, recentlyViewedIds);
  }, [recentlyViewedIds]);

  useEffect(() => {
    writeToStorage(STORAGE_KEYS.location, locationId);
  }, [locationId]);

  useEffect(() => {
    writeToStorage(STORAGE_KEYS.orders, orders);
  }, [orders]);

  useEffect(() => {
    writeToStorage(STORAGE_KEYS.newsletter, newsletterEmails);
  }, [newsletterEmails]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const parsedUrl = useMemo(() => {
    const idx = fullUrl.indexOf('?');
    if (idx === -1) return { pathname: fullUrl || '/', searchQuery: '' };
    return {
      pathname: fullUrl.slice(0, idx) || '/',
      searchQuery: fullUrl.slice(idx + 1),
    };
  }, [fullUrl]);

  const navigate = useCallback((to: string) => {
    if (typeof window === 'undefined') return;
    const target = to.startsWith('/') ? to : `/${to}`;
    if (target !== `${window.location.pathname}${window.location.search}`) {
      window.history.pushState({}, '', target);
    }
    setFullUrl(target);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const showToast = useCallback(
    (text: string, tone: ToastMessage['tone'] = 'success', actionLabel?: string, actionHref?: string) => {
      setToast({ id: Date.now(), text, tone, actionLabel, actionHref });
    },
    []
  );

  const dismissToast = useCallback(() => setToast(null), []);

  const location = useMemo(
    () => DELIVERY_LOCATIONS.find((l) => l.id === locationId) ?? DEFAULT_LOCATION,
    [locationId]
  );

  const setLocationById = useCallback(
    (id: string) => {
      const next = DELIVERY_LOCATIONS.find((l) => l.id === id);
      if (!next) return;
      setLocationId(next.id);
      showToast(`Delivery location updated to ${next.city} (${next.pincode})`, 'info');
    },
    [showToast]
  );

  const addToCart = useCallback(
    (productId: string, color?: string, size?: string, quantity = 1, silent = false) => {
      const product = productMap.get(productId);
      if (!product) return;
      if (!product.inStock) {
        showToast(`${product.name} is currently out of stock.`, 'error');
        return;
      }

      const chosenColor = color || product.colors[0]?.name || 'Standard';
      const chosenSize = size || product.sizes[0] || 'One Size';
      const cap = Math.min(20, product.stockCount || 10);
      const safeQty = Math.max(1, Math.min(cap, Math.floor(quantity)));
      const key = buildCartItemKey(productId, chosenColor, chosenSize);

      setCartItems((prev) => {
        const existing = prev.find((i) => i.key === key);
        const next = existing
          ? prev.map((i) =>
              i.key === key ? { ...i, quantity: Math.min(cap, i.quantity + safeQty) } : i
            )
          : [
              ...prev,
              {
                key,
                productId,
                color: chosenColor,
                size: chosenSize,
                quantity: safeQty,
                addedAt: new Date().toISOString(),
              },
            ];
        if (firebaseUser) void persistCartToFirestore(firebaseUser.uid, next);
        return next;
      });

      if (!silent) {
        showToast(`Added ${product.name} to cart`, 'success', 'View Cart', '/cart');
      }
    },
    [firebaseUser, persistCartToFirestore, productMap, showToast]
  );

  const updateCartQuantity = useCallback(
    (key: string, quantity: number) => {
      setCartItems((prev) => {
        const next =
          quantity <= 0
            ? prev.filter((i) => i.key !== key)
            : prev.map((i) => {
                if (i.key !== key) return i;
                const product = productMap.get(i.productId);
                const cap = Math.min(20, product?.stockCount || 10);
                return { ...i, quantity: Math.max(1, Math.min(cap, quantity)) };
              });
        if (firebaseUser) void persistCartToFirestore(firebaseUser.uid, next);
        return next;
      });
    },
    [firebaseUser, persistCartToFirestore, productMap]
  );

  const removeFromCart = useCallback(
    (key: string) => {
      setCartItems((prev) => {
        const next = prev.filter((i) => i.key !== key);
        if (firebaseUser) void persistCartToFirestore(firebaseUser.uid, next);
        return next;
      });
      showToast('Item removed from cart', 'info');
    },
    [firebaseUser, persistCartToFirestore, showToast]
  );

  const clearCart = useCallback(() => {
    setCartItems([]);
    if (firebaseUser) void persistCartToFirestore(firebaseUser.uid, []);
  }, [firebaseUser, persistCartToFirestore]);

  const cartCount = useMemo(
    () => cartItems.reduce((sum, item) => sum + item.quantity, 0),
    [cartItems]
  );

  const toggleWishlist = useCallback(
    (productId: string) => {
      const product = productMap.get(productId);
      const exists = wishlistIds.includes(productId);
      setWishlistIds((prev) => {
        const next = prev.includes(productId)
          ? prev.filter((id) => id !== productId)
          : [productId, ...prev];
        if (firebaseUser) void persistWishlistToFirestore(firebaseUser.uid, next);
        return next;
      });

      if (exists) {
        showToast(product ? `Removed ${product.name} from wishlist` : 'Removed from wishlist', 'info');
      } else {
        showToast(
          product ? `Saved ${product.name} to wishlist` : 'Saved to wishlist',
          'success',
          'Wishlist',
          '/wishlist'
        );
      }
    },
    [firebaseUser, persistWishlistToFirestore, productMap, showToast, wishlistIds]
  );

  const isWishlisted = useCallback(
    (productId: string) => wishlistIds.includes(productId),
    [wishlistIds]
  );

  const moveWishlistToCart = useCallback(
    (productId: string) => {
      const product = productMap.get(productId);
      if (!product) return;
      if (!product.inStock) {
        showToast(`${product.name} is currently out of stock.`, 'error');
        return;
      }
      addToCart(productId, product.colors[0]?.name, product.sizes[0], 1, true);
      setWishlistIds((prev) => {
        const next = prev.filter((id) => id !== productId);
        if (firebaseUser) void persistWishlistToFirestore(firebaseUser.uid, next);
        return next;
      });
      showToast(`Moved ${product.name} to cart`, 'success', 'View Cart', '/cart');
    },
    [addToCart, firebaseUser, persistWishlistToFirestore, productMap, showToast]
  );

  const recordProductView = useCallback((productId: string) => {
    setRecentlyViewedIds((prev) => [productId, ...prev.filter((id) => id !== productId)].slice(0, 8));
  }, []);

  const registerWithEmail = useCallback(
    async (input: RegisterEmailInput) => {
      const cleanName = input.fullName.trim();
      const cleanEmail = input.email.trim().toLowerCase();
      if (cleanName.length < 2) return { ok: false, error: 'Please enter your full name.' };
      if (!validateEmail(cleanEmail)) return { ok: false, error: 'Please enter a valid email address.' };
      if (input.password.length < 6) return { ok: false, error: 'Password must be at least 6 characters.' };

      try {
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, input.password);
        await updateProfile(cred.user, { displayName: cleanName });

        // Strictly create customer role (rules reject admin self-assignment)
        await setDoc(doc(db, 'users', cred.user.uid), {
          uid: cred.user.uid,
          userId: cred.user.uid,
          name: cleanName.slice(0, 120),
          displayName: cleanName.slice(0, 120),
          email: cleanEmail.slice(0, 200),
          phone: input.phone.trim().slice(0, 20),
          role: 'customer',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await setDoc(doc(db, 'users', cred.user.uid, 'private', 'info'), {
          userId: cred.user.uid,
          email: cleanEmail.slice(0, 200),
          phone: input.phone.trim().slice(0, 20),
          updatedAt: serverTimestamp(),
        });

        void sendEmailVerification(cred.user).catch(() => {});
        showToast(`Welcome to SKART, ${cleanName.split(' ')[0]}!`, 'success');
        return { ok: true };
      } catch (err) {
        return { ok: false, error: mapAuthErrorMessage(err) };
      }
    },
    [showToast]
  );

  const loginWithEmail = useCallback(
    async (rawEmail: string, password: string) => {
      const cleanEmail = rawEmail.trim().toLowerCase();
      if (!validateEmail(cleanEmail)) return { ok: false, error: 'Please enter a valid email address.' };
      try {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
        showToast(`Signed in as ${cred.user.displayName || cred.user.email}`, 'success');
        return { ok: true };
      } catch (err) {
        return { ok: false, error: mapAuthErrorMessage(err) };
      }
    },
    [showToast]
  );

  const sendPasswordReset = useCallback(async (rawEmail: string) => {
    const cleanEmail = rawEmail.trim().toLowerCase();
    if (!validateEmail(cleanEmail)) {
      return { ok: false, error: 'Please enter a valid email address.' };
    }
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      return {
        ok: true,
        message: `Password reset email sent to ${cleanEmail}. Check your inbox and spam folder.`,
      };
    } catch (err) {
      return { ok: false, error: mapAuthErrorMessage(err) };
    }
  }, []);

  const signInWithGoogle = useCallback(async () => {
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const result = await signInWithPopup(auth, provider);
      showToast(`Signed in as ${result.user.displayName || result.user.email}`, 'success');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: mapAuthErrorMessage(err) };
    }
  }, [showToast]);

  const signOutUser = useCallback(async () => {
    try {
      await signOut(auth);
      setProfileRecord(null);
      setIsFirebaseAdmin(false);
      showToast('Signed out of your SKART account', 'info');
    } catch (err) {
      showToast(mapAuthErrorMessage(err), 'error');
    }
  }, [showToast]);

  const updateProfileDetails = useCallback(
    async (patch: ProfileUpdateInput) => {
      if (!firebaseUser) {
        return { ok: false, error: 'Please sign in to save profile changes.' };
      }
      const uid = firebaseUser.uid;
      try {
        const userPatch: Record<string, unknown> = {
          updatedAt: serverTimestamp(),
        };
        if (patch.displayName && patch.displayName.trim().length >= 1) {
          const clean = patch.displayName.trim().slice(0, 120);
          userPatch.name = clean;
          userPatch.displayName = clean;
        }
        if (patch.phone !== undefined) {
          userPatch.phone = patch.phone.trim().slice(0, 20);
        }
        if (patch.preferredCity !== undefined) {
          userPatch.preferredCity = patch.preferredCity.trim().slice(0, 80);
        }
        if (patch.preferredPincode && validateIndianPincode(patch.preferredPincode)) {
          userPatch.preferredPincode = patch.preferredPincode.trim();
        }
        await updateDoc(doc(db, 'users', uid), userPatch);

        const privatePatch: Record<string, unknown> = {
          email: (firebaseUser.email || profileRecord?.email || '').slice(0, 200),
          updatedAt: serverTimestamp(),
        };
        if (patch.phone !== undefined) privatePatch.phone = patch.phone.trim().slice(0, 20);
        if (patch.street !== undefined) privatePatch.street = patch.street.trim().slice(0, 240);
        if (patch.city !== undefined) privatePatch.city = patch.city.trim().slice(0, 80);
        if (patch.state !== undefined) privatePatch.state = patch.state.trim().slice(0, 80);
        if (patch.pincode && validateIndianPincode(patch.pincode)) {
          privatePatch.pincode = patch.pincode.trim();
        }
        await updateDoc(doc(db, 'users', uid, 'private', 'info'), privatePatch);

        setProfileRecord((prev) =>
          prev
            ? {
                ...prev,
                fullName: patch.displayName?.trim() || prev.fullName,
                phone: patch.phone !== undefined ? patch.phone.trim() : prev.phone,
                defaultAddress: {
                  ...prev.defaultAddress,
                  street: patch.street !== undefined ? patch.street.trim() : prev.defaultAddress?.street,
                  city: patch.city !== undefined ? patch.city.trim() : prev.defaultAddress?.city,
                  state: patch.state !== undefined ? patch.state.trim() : prev.defaultAddress?.state,
                  pincode:
                    patch.pincode && validateIndianPincode(patch.pincode)
                      ? patch.pincode.trim()
                      : prev.defaultAddress?.pincode,
                },
              }
            : prev
        );
        showToast('Profile saved securely to Firestore', 'success');
        return { ok: true };
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
        return { ok: false, error: 'Could not save profile changes. Please try again.' };
      }
    },
    [firebaseUser, profileRecord?.email, showToast]
  );

  const seedDemoCatalog = useCallback(async () => {
    if (!isFirebaseAdmin) {
      return { ok: false, message: 'Only authorized administrators can seed catalog data.' };
    }
    try {
      const summary = await seedDemoCatalogAsAdmin();
      await refreshCatalog();
      return {
        ok: true,
        message: `Seeded ${summary.categoriesSeeded} demo categories, ${summary.productsSeeded} demo products, and ${summary.suppliersSeeded} disabled supplier records in Firestore.`,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to seed catalog data.',
      };
    }
  }, [isFirebaseAdmin, refreshCatalog]);

  const placeOrderDraft = useCallback(
    async (params: PlaceOrderDraftParams): Promise<Order> => {
      const canPersistFirestore = Boolean(firebaseUser);
      const order = buildDemoOrder({
        cartItems,
        products,
        customer: params.customer,
        location,
        paymentMethod: params.paymentMethod,
        shippingMethodId: params.shippingMethodId,
        shippingMethodName: params.shippingMethodName,
        deliveryChargeOverride: params.deliveryChargeOverride,
        estimatedDaysMinOverride: params.estimatedDaysMinOverride,
        estimatedDaysMaxOverride: params.estimatedDaysMaxOverride,
        storageSource: canPersistFirestore ? 'firestore' : 'local',
        upiId: params.upiId,
        userId: firebaseUser?.uid,
      });

      if (canPersistFirestore && firebaseUser) {
        const orderRef = doc(db, 'orders', order.orderId);
        try {
          await setDoc(orderRef, {
            orderId: order.orderId,
            userId: firebaseUser.uid,
            items: order.items.map((it) => ({
              productId: sanitizeFirestoreDocId(it.productId),
              name: it.name.slice(0, 140),
              color: it.color.slice(0, 60),
              size: it.size.slice(0, 40),
              quantity: Math.max(1, Math.min(20, Math.round(it.quantity))),
              unitPrice: it.unitPrice,
            })),
            deliveryAddress: {
              fullName: params.customer.fullName.slice(0, 120),
              phone: params.customer.phone.slice(0, 20),
              email: params.customer.email.slice(0, 200),
              street: params.customer.street.slice(0, 240),
              city: params.customer.city.slice(0, 80),
              state: params.customer.state.slice(0, 80),
              pincode: params.customer.pincode.trim(),
            },
            deliveryPincode: params.customer.pincode.trim(),
            shippingMethodId: sanitizeFirestoreDocId(params.shippingMethodId),
            subtotal: order.pricing.subtotal,
            deliveryCharge: order.pricing.deliveryCharge,
            totalAmount: order.pricing.grandTotal,
            itemCount: order.items.reduce((acc, it) => acc + it.quantity, 0),
            paymentMethod: order.paymentMethod,
            paymentStatus: 'pending_verification',
            orderStatus: 'pending_verification',
            serverVerified: false,
            isDemoOrder: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          const batch = writeBatch(db);
          order.items.forEach((item, idx) => {
            const itemId = sanitizeFirestoreDocId(`item_${idx + 1}_${item.productId}`);
            batch.set(doc(db, 'orders', order.orderId, 'items', itemId), {
              itemId,
              orderId: order.orderId,
              skartProductId: sanitizeFirestoreDocId(item.productId),
              color: item.color.slice(0, 60),
              size: item.size.slice(0, 40),
              quantity: Math.max(1, Math.min(20, Math.round(item.quantity))),
              unitPriceDisplayed: item.unitPrice,
            });
          });
          batch.set(doc(db, 'carts', firebaseUser.uid), {
            userId: firebaseUser.uid,
            items: [],
            updatedAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (err) {
          console.error('Order draft remote save failed:', err);
          order.storageSource = 'local';
        }
      }

      setOrders((prev) => [order, ...prev]);
      setCartItems([]);
      return order;
    },
    [cartItems, firebaseUser, location, products]
  );

  const cancelOrderDraft = useCallback(
    async (orderId: string) => {
      const target = orders.find((o) => o.orderId === orderId);
      if (!target) return;
      if (target.storageSource === 'firestore' && firebaseUser) {
        try {
          await updateDoc(doc(db, 'orders', orderId), {
            orderStatus: 'cancelled',
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `orders/${orderId}`);
          showToast('Unable to cancel order draft right now.', 'error');
          return;
        }
      }
      setOrders((prev) =>
        prev.map((o) =>
          o.orderId === orderId
            ? {
                ...o,
                status: 'Cancelled',
                timeline: [
                  {
                    status: 'Cancelled',
                    timestamp: new Date().toLocaleString('en-IN'),
                    note: 'Draft order cancelled by customer before fulfilment.',
                    completed: true,
                  },
                  ...o.timeline,
                ],
              }
            : o
        )
      );
      showToast(`Order draft ${orderId} cancelled`, 'info');
    },
    [firebaseUser, orders, showToast]
  );

  const findOrderById = useCallback(
    (orderId: string) => {
      const cleaned = orderId.trim().toUpperCase();
      return orders.find((o) => o.orderId.toUpperCase() === cleaned);
    },
    [orders]
  );

  const subscribeNewsletter = useCallback(
    (rawEmail: string) => {
      const email = rawEmail.trim().toLowerCase();
      if (!validateEmail(email)) {
        return { ok: false, message: 'Please enter a valid email address.' };
      }
      if (newsletterEmails.includes(email)) {
        return { ok: true, message: 'You are already subscribed to SKART updates (saved locally).' };
      }
      setNewsletterEmails((prev) => [email, ...prev]);
      return { ok: true, message: 'Subscribed to SKART updates and seasonal drops (saved locally).' };
    },
    [newsletterEmails]
  );

  const value: StoreContextValue = {
    categories,
    products,
    catalogSource,
    catalogLoading,
    refreshCatalog,
    seedDemoCatalog,
    pathname: parsedUrl.pathname,
    searchQuery: parsedUrl.searchQuery,
    navigate,
    location,
    locations: DELIVERY_LOCATIONS,
    setLocationById,
    cartItems,
    cartCount,
    addToCart,
    updateCartQuantity,
    removeFromCart,
    clearCart,
    wishlistIds,
    toggleWishlist,
    isWishlisted,
    moveWishlistToCart,
    recentlyViewedIds,
    recordProductView,
    firebaseUser,
    authReady,
    isFirebaseAdmin,
    currentUser: profileRecord,
    registerWithEmail,
    loginWithEmail,
    sendPasswordReset,
    signInWithGoogle,
    signOutUser,
    updateProfileDetails,
    orders,
    placeOrderDraft,
    cancelOrderDraft,
    findOrderById,
    newsletterEmails,
    subscribeNewsletter,
    toast,
    dismissToast,
    showToast,
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreContextValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
