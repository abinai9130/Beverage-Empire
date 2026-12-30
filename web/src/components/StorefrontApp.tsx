import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  ArrowUp,
  BadgeCheck,
  Check,
  ChevronDown,
  Clock,
  Coffee,
  Home,
  MapPin,
  Menu,
  Minus,
  Moon,
  Plus,
  ReceiptText,
  RotateCcw,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Star,
  Sun,
  User,
  X,
} from 'lucide-react';
import {
  apiUrl,
  formatPrefs,
  formatTimestamp,
  money,
  orderTimeMs,
  resolveSiteAsset,
} from '../lib/api';
import {
  authedFetch,
  collection,
  doc,
  getFirebase,
  onAuthStateChanged,
  onSnapshot,
  query,
  setDoc,
  signInWithGoogle,
  signOutUser,
  where,
} from '../lib/firebase-client';
import { computeStoreStatus } from '../lib/store-hours';
import type { DrinkCustomization, FirebaseUserLike, Order, Product } from '../lib/types';
import { BrandLogo } from './BrandLogo';
import { CheckoutDrawer } from './CheckoutDrawer';
import { CustomizeModal } from './CustomizeModal';

const CART_KEY = 'beverage-empire.cart.v2';
const PREFS_KEY = 'beverage-empire.prefs.v1';
const CHECKOUT_KEY = 'beverage-empire.checkout-key.v1';
const THEME_KEY = 'beverage-empire.theme.v1';
const STATUS_STEPS = ['confirmed', 'preparing', 'ready', 'completed'] as const;
const CATEGORIES = ['All', 'Coffee', 'Cold Coffee', 'Tea', 'Snacks'] as const;

const TASTING_NOTES: Record<string, string> = {
  'americano-roasted-coffee': 'Dark cocoa · Crisp crema · Clean finish',
  'cappuccino': 'Velvety microfoam · Toasted hazelnut · Rich',
  'regular-black-tea': 'Single-origin Assam · Bright citrus · Floral',
  'regular-tea': 'Silky milk tea · Malty warmth · Smooth',
  'iced-caramel-latte': 'House caramel · Chilled espresso · Silky',
  'classic-cold-brew': '16hr steep · Low acidity · Dark chocolate',
  'masala-chai': 'Green cardamom · Fresh ginger · Spiced',
  'butter-croissant': 'Cultured butter · Crisp honeycomb layers',
};

const SEASONAL_BANNERS: Record<string, string> = {
  'iced-caramel-latte': 'Seasonal · Signature',
  'classic-cold-brew': '16hr Cold Steep',
  'masala-chai': 'Winter Spice',
  'butter-croissant': 'Fresh Morning Bake',
};

function getTastingNote(product: Product): string {
  if (TASTING_NOTES[product.id]) return TASTING_NOTES[product.id];
  const short = (product.description || '').split('.')[0].trim();
  return short.length > 52 ? `${short.slice(0, 49).trimEnd()}…` : short;
}

const SEASONAL_ITEMS = [
  {
    id: 'iced-caramel-latte',
    eyebrow: 'House Signature',
    title: 'Iced Caramel Latte',
    desc: 'Double espresso over silky chilled milk and slow-cooked house caramel syrup.',
    price: 290,
    image: 'images/menuImg6.jpg',
  },
  {
    id: 'classic-cold-brew',
    eyebrow: 'Small Batch · 16hr',
    title: 'Classic Cold Brew',
    desc: 'Coarse-ground single-origin steep with dark cocoa sweetness and crisp finish.',
    price: 240,
    image: 'images/menuImg5.jpg',
  },
  {
    id: 'masala-chai',
    eyebrow: 'Seasonal Spice',
    title: 'Masala Chai',
    desc: 'Assam leaf tea simmered with crushed green cardamom, ginger, and clove.',
    price: 160,
    image: 'images/menuImg7.jpg',
  },
];

const REVIEWS = [
  {
    name: 'Gunaalan',
    drink: 'Regular · Cappuccino',
    image: 'images/IMG_20221107_143548.jpg',
    quote:
      'Your coffee hits the spot every time. Pure, smooth, masterfully roasted espresso — I pick up a cup here before every morning start.',
  },
  {
    name: 'Naveen Kumar',
    drink: 'Regular · Iced Caramel Latte',
    image: 'images/IMG_20221203_153607.jpg',
    quote:
      'Calm atmosphere, consistently good coffee, and a thoughtful interior. Ideal for catching up with friends or getting focused work done.',
  },
  {
    name: 'Abijith',
    drink: 'Regular · Classic Cold Brew',
    image: 'images/IMG_20230330_140424.jpg',
    quote:
      'Warm hospitality, fast Wi-Fi, and a quiet air-conditioned space. Easily my favorite spot in town to slow down with a cup of chai or cold brew.',
  },
];

function sanitizeQuantities(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object') return {};
  const next: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const n = Math.floor(Number(v));
    if (k && Number.isFinite(n) && n > 0 && n <= 99) next[k] = n;
  }
  return next;
}

function readLocalCart(): Record<string, number> {
  try {
    localStorage.removeItem('beverage-empire.orders.v1');
    localStorage.removeItem('beverage-empire.cart.v1');
    return sanitizeQuantities(JSON.parse(localStorage.getItem(CART_KEY) || '{}'));
  } catch {
    return {};
  }
}

function readLocalPrefs(): Record<string, DrinkCustomization> {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function computeCartHash(q: Record<string, number>): string {
  return Object.entries(sanitizeQuantities(q))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}:${v}`)
    .join('|');
}

export const StorefrontApp: React.FC = () => {
  const [products, setProducts] = useState<Product[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('featured');

  const [quantities, setQuantities] = useState<Record<string, number>>(readLocalCart);
  const [customizations, setCustomizations] = useState<Record<string, DrinkCustomization>>(readLocalPrefs);
  const [justAddedId, setJustAddedId] = useState<string | null>(null);
  const [cartBumpTick, setCartBumpTick] = useState(0);

  const [user, setUser] = useState<FirebaseUserLike | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loyaltyPoints, setLoyaltyPoints] = useState(0);
  const [orders, setOrders] = useState<Order[]>([]);
  const [paymentMode, setPaymentMode] = useState<'sandbox' | 'razorpay'>('sandbox');
  const [razorpayKeyId, setRazorpayKeyId] = useState<string | null>(null);

  const [navOpen, setNavOpen] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
      return false;
    } catch {
      return false;
    }
  });
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? 'dark' : 'light';
    try {
      localStorage.setItem(THEME_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [darkMode]);
  const [showScrollUp, setShowScrollUp] = useState(false);
  const [storeStatus, setStoreStatus] = useState(() => computeStoreStatus());
  const [customizeProduct, setCustomizeProduct] = useState<Product | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [ordersExpanded, setOrdersExpanded] = useState(false);
  const [clearedBackup, setClearedBackup] = useState<Record<string, number> | null>(null);
  const [authNote, setAuthNote] = useState('');
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [newsletterStatus, setNewsletterStatus] = useState<{ text: string; isError: boolean }>({ text: '', isError: false });
  const [newsletterBusy, setNewsletterBusy] = useState(false);

  const channelRef = useRef<BroadcastChannel | null>(null);
  const fbDbRef = useRef<unknown>(null);
  const ignoreNextRemoteEchoRef = useRef(false);
  const remoteReadyRef = useRef(false);
  const userRef = useRef<FirebaseUserLike | null>(null);
  const ordersSectionRef = useRef<HTMLDetailsElement | null>(null);
  const ordersNoteRef = useRef<HTMLParagraphElement | null>(null);

  userRef.current = user;

  const persistCart = useCallback(
    (next: Record<string, number>, options: { broadcast?: boolean; syncRemote?: boolean } = {}) => {
      const clean = sanitizeQuantities(next);
      try {
        if (Object.keys(clean).length === 0) localStorage.removeItem(CART_KEY);
        else localStorage.setItem(CART_KEY, JSON.stringify(clean));
      } catch {
        // Ignore storage errors
      }
      if (options.broadcast !== false) {
        channelRef.current?.postMessage({ type: 'cart-updated', quantities: clean });
      }
      const activeUser = userRef.current;
      if (options.syncRemote !== false && activeUser && fbDbRef.current && remoteReadyRef.current) {
        ignoreNextRemoteEchoRef.current = true;
        setDoc(doc(fbDbRef.current, 'carts', activeUser.uid), {
          ownerId: activeUser.uid,
          items: clean,
          updatedAt: new Date().toISOString(),
        }).catch((err: unknown) => {
          console.error('Cart sync failed:', err);
        });
      }
    },
    []
  );

  const updateCart = useCallback(
    (updater: (prev: Record<string, number>) => Record<string, number>, shouldBump = false) => {
      setQuantities((prev) => {
        const next = sanitizeQuantities(updater(prev));
        persistCart(next);
        return next;
      });
      setClearedBackup(null);
      if (shouldBump) setCartBumpTick((t) => t + 1);
    },
    [persistCart]
  );

  const persistPrefs = useCallback((next: Record<string, DrinkCustomization>) => {
    try {
      if (Object.keys(next).length === 0) localStorage.removeItem(PREFS_KEY);
      else localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const flashAdded = useCallback((id: string) => {
    setJustAddedId(id);
    setTimeout(() => {
      setJustAddedId((curr) => (curr === id ? null : curr));
    }, 900);
  }, []);

  const quickAdd = useCallback(
    (product: Product) => {
      if (product.stock <= 0) return;
      updateCart((prev) => ({
        ...prev,
        [product.id]: Math.min(product.stock, (prev[product.id] || 0) + 1),
      }), true);
      flashAdded(product.id);
    },
    [updateCart, flashAdded]
  );

  const setItemQty = useCallback(
    (product: Product, qty: number) => {
      const clamped = Math.max(0, Math.min(product.stock, qty));
      updateCart((prev) => {
        const next = { ...prev };
        if (clamped <= 0) delete next[product.id];
        else next[product.id] = clamped;
        return next;
      }, clamped > (quantities[product.id] || 0));
    },
    [updateCart, quantities]
  );

  const getOrCreateCheckoutKey = useCallback((): string => {
    const cartHash = computeCartHash(quantities);
    try {
      const saved = JSON.parse(sessionStorage.getItem(CHECKOUT_KEY) || 'null') as { key?: string; cartHash?: string } | null;
      if (saved?.key && saved.cartHash === cartHash) return saved.key;
    } catch {
      // Ignore
    }
    const key =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `chk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    try {
      sessionStorage.setItem(CHECKOUT_KEY, JSON.stringify({ key, cartHash }));
    } catch {
      // Ignore
    }
    return key;
  }, [quantities]);

  const clearCheckoutKey = useCallback(() => {
    try {
      sessionStorage.removeItem(CHECKOUT_KEY);
    } catch {
      // Ignore
    }
  }, []);

  // Load products
  const loadProducts = useCallback(async () => {
    setLoadingProducts(true);
    setCatalogError('');
    try {
      const res = await fetch(apiUrl('/api/products'), { cache: 'no-store' });
      if (!res.ok) throw new Error('Could not load menu.');
      const data = (await res.json()) as { products?: Product[] };
      setProducts((data.products || []).map((p) => ({ ...p, id: p.id || p.productId || '' })));
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : 'Unable to load menu right now.');
    } finally {
      setLoadingProducts(false);
    }
  }, []);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  // Store hours ticker & scroll spy
  useEffect(() => {
    const timer = setInterval(() => setStoreStatus(computeStoreStatus()), 60000);
    const onScroll = () => {
      const y = window.scrollY;
      setScrolled(y > 8);
      setShowScrollUp(y > 300);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => {
      clearInterval(timer);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  // Cross-tab cart sync via BroadcastChannel + storage event
  useEffect(() => {
    const ch = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('beverage-empire-cart') : null;
    channelRef.current = ch;
    const onMsg = (ev: MessageEvent) => {
      if (ev.data?.type === 'cart-updated') {
        setQuantities(sanitizeQuantities(ev.data.quantities));
      }
    };
    ch?.addEventListener('message', onMsg);
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === CART_KEY) {
        setQuantities(sanitizeQuantities(JSON.parse(ev.newValue || '{}')));
      }
      if (ev.key === PREFS_KEY) {
        setCustomizations(readLocalPrefs());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      ch?.removeEventListener('message', onMsg);
      ch?.close();
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Firebase Auth + Firestore live sync
  useEffect(() => {
    let unsubAuth: (() => void) | null = null;
    let unsubCart: (() => void) | null = null;
    let unsubOrders: (() => void) | null = null;
    let unsubCustomer: (() => void) | null = null;

    const cleanupUserSubs = () => {
      unsubCart?.();
      unsubOrders?.();
      unsubCustomer?.();
      unsubCart = null;
      unsubOrders = null;
      unsubCustomer = null;
      remoteReadyRef.current = false;
    };

    getFirebase()
      .then(({ auth, db, config }) => {
        fbDbRef.current = db;
        setPaymentMode(config.paymentMode === 'razorpay' ? 'razorpay' : 'sandbox');
        setRazorpayKeyId(config.razorpayKeyId || null);

        unsubAuth = onAuthStateChanged(auth, async (nextUser: FirebaseUserLike | null) => {
          cleanupUserSubs();
          setUser(nextUser);
          setAuthNote('');

          if (!nextUser) {
            setIsAdmin(false);
            setOrders([]);
            setLoyaltyPoints(0);
            return;
          }

          // Check admin badge
          try {
            const token = await nextUser.getIdToken();
            const meRes = await fetch(apiUrl('/api/me'), {
              headers: { Authorization: `Bearer ${token}` },
            });
            const me = (await meRes.json().catch(() => ({}))) as { isAdmin?: boolean };
            setIsAdmin(Boolean(me.isAdmin));
          } catch {
            setIsAdmin(false);
          }

          // Subscribe to cart
          const cartRef = doc(db, 'carts', nextUser.uid);
          unsubCart = onSnapshot(
            cartRef,
            (snap: { exists: () => boolean; data: () => { items?: Record<string, number> } | undefined }) => {
              if (!remoteReadyRef.current) {
                remoteReadyRef.current = true;
                const localNow = readLocalCart();
                const remoteItems = snap.exists() ? sanitizeQuantities(snap.data()?.items) : {};
                if (Object.keys(localNow).length > 0 && Object.keys(remoteItems).length === 0) {
                  persistCart(localNow, { broadcast: false, syncRemote: true });
                } else if (Object.keys(remoteItems).length > 0) {
                  setQuantities(remoteItems);
                  persistCart(remoteItems, { broadcast: true, syncRemote: false });
                }
                return;
              }
              if (ignoreNextRemoteEchoRef.current) {
                ignoreNextRemoteEchoRef.current = false;
                return;
              }
              const remoteItems = snap.exists() ? sanitizeQuantities(snap.data()?.items) : {};
              setQuantities(remoteItems);
              persistCart(remoteItems, { broadcast: true, syncRemote: false });
            },
            (err: unknown) => console.error('Cart snapshot error:', err)
          );

          // Subscribe to orders
          const ordersQ = query(collection(db, 'orders'), where('ownerId', '==', nextUser.uid));
          unsubOrders = onSnapshot(
            ordersQ,
            (snap: { docs: Array<{ id: string; data: () => Partial<Order> }> }) => {
              const list = snap.docs
                .map((d) => ({ ...(d.data() as Order), orderId: d.data()?.orderId || d.id }))
                .sort((a, b) => orderTimeMs(b.createdAt) - orderTimeMs(a.createdAt));
              setOrders(list);
            },
            (err: unknown) => console.error('Orders snapshot error:', err)
          );

          // Subscribe to customer loyalty
          const custRef = doc(db, 'customers', nextUser.uid);
          unsubCustomer = onSnapshot(
            custRef,
            (snap: { exists: () => boolean; data: () => { loyaltyPoints?: number } | undefined }) => {
              if (snap.exists()) {
                setLoyaltyPoints(Number(snap.data()?.loyaltyPoints || 0));
              }
            },
            () => {
              // Fall back to /api/customer if needed
            }
          );
        });
      })
      .catch((err) => console.error('Firebase init error:', err));

    return () => {
      cleanupUserSubs();
      unsubAuth?.();
    };
  }, [persistCart]);

  const handleAuthAction = async () => {
    setNavOpen(false);
    if (user) {
      await signOutUser();
      setOrders([]);
      setLoyaltyPoints(0);
      setIsAdmin(false);
      return;
    }
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in could not complete.';
      setAuthNote(msg);
      if ((err as { openInBrowserUrl?: string }).openInBrowserUrl) {
        window.location.href = 'index1.html';
      }
    }
  };

  const handleSaveCustomization = (product: Product, prefs: DrinkCustomization) => {
    const nextPrefs = { ...customizations, [product.id]: prefs };
    setCustomizations(nextPrefs);
    persistPrefs(nextPrefs);
    setCustomizeProduct(null);
    updateCart((prev) => ({
      ...prev,
      [product.id]: Math.max(1, Math.min(product.stock, prev[product.id] || 1)),
    }), true);
    flashAdded(product.id);
  };

  const handleClearOrUndo = () => {
    if (clearedBackup) {
      updateCart(() => clearedBackup, false);
      setClearedBackup(null);
    } else {
      setClearedBackup(quantities);
      updateCart(() => ({}), false);
    }
  };

  const handleReorder = (order: Order) => {
    const nextPrefs = { ...customizations };
    let added = 0;
    updateCart((prev) => {
      const next = { ...prev };
      for (const item of order.items || []) {
        const product = products.find((p) => p.id === item.productId);
        if (!product || product.stock <= 0) continue;
        next[product.id] = Math.min(product.stock, (next[product.id] || 0) + item.quantity);
        if (item.customization && product.category !== 'Snacks') {
          nextPrefs[product.id] = {
            size: item.customization.size || 'Regular',
            sweetness: item.customization.sweetness || 'Regular',
            milk: item.customization.milk || 'Whole',
            ice: item.customization.ice || 'Regular',
          };
        }
        added += item.quantity;
      }
      return next;
    }, added > 0);
    if (added > 0) {
      setCustomizations(nextPrefs);
      persistPrefs(nextPrefs);
      setCheckoutOpen(true);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    try {
      const res = await authedFetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
        method: 'POST',
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'Could not cancel order.');
      }
      loadProducts();
    } catch (err) {
      setAuthNote(err instanceof Error ? err.message : 'Unable to cancel order.');
    }
  };

  const handleNewsletter = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = newsletterEmail.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setNewsletterStatus({ text: 'Please enter a valid email address.', isError: true });
      return;
    }
    setNewsletterBusy(true);
    setNewsletterStatus({ text: 'Saving…', isError: false });
    try {
      const res = await fetch(apiUrl('/api/newsletter'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) throw new Error(data.error || 'Could not save subscription.');
      setNewsletterStatus({ text: data.message || `Thanks! ${email} is subscribed.`, isError: false });
      setNewsletterEmail('');
    } catch (err) {
      setNewsletterStatus({ text: err instanceof Error ? err.message : 'Unable to subscribe right now.', isError: true });
    } finally {
      setNewsletterBusy(false);
    }
  };

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = products.filter((p) => {
      if (activeCategory !== 'All' && p.category !== activeCategory) return false;
      if (q && !`${p.name} ${p.description} ${p.category}`.toLowerCase().includes(q)) return false;
      return true;
    });
    if (sortBy === 'price-asc') return [...list].sort((a, b) => a.price - b.price);
    if (sortBy === 'price-desc') return [...list].sort((a, b) => b.price - a.price);
    if (sortBy === 'name') return [...list].sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [products, activeCategory, searchQuery, sortBy]);

  const favouriteProducts = useMemo(() => products.slice(0, 3), [products]);

  const recommendations = useMemo(() => {
    if (!user || !orders.length || !products.length) return [];
    const orderedIds = new Set<string>();
    const orderedCategories = new Set<string>();
    for (const order of orders) {
      for (const item of order.items || []) {
        orderedIds.add(item.productId);
        if (item.category) orderedCategories.add(item.category);
        const match = products.find((p) => p.id === item.productId);
        if (match) orderedCategories.add(match.category);
      }
    }
    const candidates = products.filter(
      (p) => p.stock > 0 && !orderedIds.has(p.id) && (orderedCategories.has(p.category) || p.category === 'Snacks')
    );
    return (candidates.length ? candidates : products.filter((p) => p.stock > 0 && !orderedIds.has(p.id))).slice(0, 3);
  }, [user, orders, products]);

  const cartSummary = useMemo(() => {
    let count = 0;
    let total = 0;
    let savings = 0;
    const lines: Array<{ product: Product; qty: number; subtotal: number; pref?: DrinkCustomization }> = [];
    for (const p of products) {
      const qty = quantities[p.id] || 0;
      if (qty <= 0) continue;
      const pref = p.category !== 'Snacks' ? customizations[p.id] : undefined;
      const unitPrice = p.price + (pref?.size === 'Large' ? 50 : 0);
      count += qty;
      total += unitPrice * qty;
      savings += Math.max(0, (p.regularPrice || p.price) - p.price) * qty;
      lines.push({ product: p, qty, subtotal: unitPrice * qty, pref });
    }
    return { count, total, savings, lines };
  }, [products, quantities, customizations]);

  const loyaltyTier = loyaltyPoints >= 200 ? 'Espresso Gold' : loyaltyPoints >= 100 ? 'Matcha Silver' : 'Bronze';
  const nextMilestone = loyaltyPoints >= 200 ? 200 : loyaltyPoints >= 100 ? 200 : 100;
  const progressPct = Math.min(100, Math.round((loyaltyPoints / nextMilestone) * 100));

  const scrollToProduct = (productId: string) => {
    setActiveCategory('All');
    setSearchQuery('');
    setTimeout(() => {
      document.querySelector(`.menu-item[data-product-id="${productId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  };

  const openOrders = () => {
    if (user && ordersSectionRef.current) {
      setOrdersExpanded(true);
      ordersSectionRef.current.open = true;
      ordersSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      ordersNoteRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const openCartOrMenu = () => {
    if (cartSummary.count > 0) setCheckoutOpen(true);
    else document.querySelector('#menu')?.scrollIntoView({ behavior: 'smooth' });
  };

  const firstName = user ? (user.displayName || user.email || 'Account').split(' ')[0] : '';

  return (
    <>
      {/* Sticky Minimal Navigation */}
      <header
        className={`sticky top-0 z-50 bg-espresso text-ivory transition-shadow duration-200 ${
          scrolled ? 'shadow-[0_6px_24px_rgba(30,16,11,0.28)]' : ''
        }`}
      >
        <nav className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 sm:px-6">
          <a href="#home" className="flex shrink-0 items-center gap-2.5">
            <BrandLogo />
            <span className="font-display text-[13px] font-semibold tracking-[0.03em] text-ivory sm:text-base sm:tracking-[0.05em]">
              BEVERAGE EMPIRE
            </span>
          </a>

          {/* Desktop nav links */}
          <ul className="hidden items-center gap-7 text-sm font-medium text-latte md:flex">
            <li><a href="#menu" className="transition hover:text-ivory">Menu</a></li>
            <li><a href="#about" className="transition hover:text-ivory">Our Story</a></li>
            <li><a href="#rewards" className="transition hover:text-ivory">Rewards</a></li>
            <li><a href="#review" className="transition hover:text-ivory">Reviews</a></li>
            {isAdmin && (
              <li id="admin-nav-link">
                <a href="admin.html" className="text-caramel transition hover:text-ivory">Staff</a>
              </li>
            )}
          </ul>

          {/* Right actions */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              id="theme-toggle"
              onClick={() => setDarkMode((d) => !d)}
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              title={darkMode ? 'Light theme' : 'Dark Roast theme'}
              className="hidden h-9 w-9 items-center justify-center rounded-full border border-latte/25 bg-espresso-deep/40 text-latte transition hover:border-caramel hover:text-caramel sm:inline-flex"
            >
              {darkMode ? <Sun className="h-4 w-4 text-caramel" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            </button>
            {user && (
              <span id="auth-user-label" className="hidden max-w-[110px] truncate text-xs font-semibold text-latte lg:inline">
                {firstName}
              </span>
            )}
            <button
              type="button"
              id="auth-action-btn"
              onClick={handleAuthAction}
              className="rounded-full border border-latte/25 bg-espresso-deep/40 px-3 py-1.5 text-xs font-semibold text-ivory transition hover:border-caramel hover:bg-espresso-deep sm:px-4 sm:py-2"
            >
              {user ? 'Sign out' : 'Sign in'}
            </button>
            <motion.button
              key={`bag-${cartBumpTick}`}
              initial={cartBumpTick > 0 ? { scale: 1.18 } : false}
              animate={{ scale: 1 }}
              transition={{ type: 'spring', stiffness: 450, damping: 18 }}
              type="button"
              id="nav-cart-btn"
              onClick={openCartOrMenu}
              aria-label="Open cart"
              className="hidden items-center gap-2 rounded-full bg-caramel px-3.5 py-2 text-xs font-bold text-espresso shadow-sm transition hover:bg-caramel-hover md:inline-flex"
            >
              <ShoppingBag className="h-4 w-4" aria-hidden="true" />
              <span>Bag</span>
              {cartSummary.count > 0 && (
                <span
                  id="nav-cart-count"
                  className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-matcha px-1.5 text-[11px] font-bold text-white"
                >
                  {cartSummary.count}
                </span>
              )}
            </motion.button>
            <button
              type="button"
              className="navOpen-btn inline-flex shrink-0 items-center justify-center rounded-lg p-1.5 text-ivory transition hover:bg-white/10 md:hidden"
              onClick={() => setNavOpen(true)}
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </nav>

        {/* Mobile slide-over nav */}
        <AnimatePresence>
          {navOpen && (
            <>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setNavOpen(false)}
                className="fixed inset-0 z-50 bg-espresso-deep/50 backdrop-blur-xs md:hidden"
              />
              <motion.div
                initial={{ x: '100%' }}
                animate={{ x: 0 }}
                exit={{ x: '100%' }}
                transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                className="fixed inset-y-0 right-0 z-50 flex w-[min(300px,84vw)] flex-col bg-ivory px-7 py-6 text-espresso shadow-2xl md:hidden"
              >
                <div className="flex items-center justify-between border-b border-line pb-4">
                  <span className="font-display text-lg font-semibold">Navigate</span>
                  <button
                    type="button"
                    onClick={() => setNavOpen(false)}
                    aria-label="Close navigation menu"
                    className="rounded-lg p-1.5 text-espresso hover:bg-latte-soft"
                  >
                    <X className="h-5 w-5" aria-hidden="true" />
                  </button>
                </div>
                <ul className="mt-6 grid gap-5 text-lg font-medium">
                  <li><a href="#home" onClick={() => setNavOpen(false)}>Home</a></li>
                  <li><a href="#menu" onClick={() => setNavOpen(false)}>Menu</a></li>
                  <li><a href="#about" onClick={() => setNavOpen(false)}>Our Story</a></li>
                  <li><a href="#rewards" onClick={() => setNavOpen(false)}>Rewards</a></li>
                  <li><a href="#review" onClick={() => setNavOpen(false)}>Reviews</a></li>
                  {isAdmin && (
                    <li><a href="admin.html" className="text-matcha">Staff Portal</a></li>
                  )}
                </ul>
                <button
                  type="button"
                  onClick={() => setDarkMode((d) => !d)}
                  className="mt-auto inline-flex items-center justify-center gap-2 rounded-full border border-line bg-ivory-surface px-4 py-3 text-sm font-semibold text-espresso transition hover:border-caramel"
                >
                  {darkMode ? <Sun className="h-4 w-4 text-caramel" aria-hidden="true" /> : <Moon className="h-4 w-4 text-espresso" aria-hidden="true" />}
                  {darkMode ? 'Light Ivory Theme' : 'Dark Roast Theme'}
                </button>
              </motion.div>
            </>
          )}
        </AnimatePresence>
      </header>

      <main className="pb-28 md:pb-8">
        {authNote && (
          <div className="mx-auto mt-3 max-w-6xl px-4 sm:px-6">
            <p className="rounded-xl border border-[#b42318]/25 bg-[#fdf3f2] px-4 py-2.5 text-sm font-medium text-[#b42318]">
              {authNote}
            </p>
          </div>
        )}

        {/* Editorial Hero (compact on mobile so menu is reached faster) */}
        <section id="home" className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10 md:py-16">
          <div className="grid items-center gap-6 md:grid-cols-[1.05fr_1fr] md:gap-12">
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="grid justify-items-start gap-4 sm:gap-6"
            >
              <details className="group relative">
                <summary
                  id="store-status"
                  className="inline-flex cursor-pointer list-none items-center gap-2 rounded-full border border-line bg-ivory-surface px-3.5 py-1.5 text-xs font-semibold text-espresso shadow-xs transition hover:border-caramel sm:px-4 sm:py-2"
                >
                  <span
                    className={`h-2 w-2 rounded-full ${storeStatus.isOpen ? 'bg-matcha' : 'bg-caramel'}`}
                    aria-hidden="true"
                  />
                  <span>{storeStatus.label}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-muted transition group-open:rotate-180" aria-hidden="true" />
                </summary>
                <div className="absolute left-0 top-11 z-20 w-72 rounded-2xl border border-line bg-ivory-surface p-4 shadow-xl">
                  <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.1em] text-matcha">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" /> Store hours (IST)
                  </p>
                  <ul className="mt-3 grid gap-1.5 text-xs text-charcoal">
                    <li className="flex justify-between"><span>Mon – Fri</span><span className="font-semibold">7:00 AM – 3:00 PM</span></li>
                    <li className="flex justify-between"><span>Saturday</span><span className="font-semibold">9:00 AM – 2:00 PM</span></li>
                    <li className="flex justify-between"><span>Sunday</span><span className="font-semibold text-muted">Closed</span></li>
                  </ul>
                  <p className="mt-3 flex items-center gap-1.5 border-t border-line pt-2.5 text-xs text-muted">
                    <MapPin className="h-3.5 w-3.5 text-caramel" aria-hidden="true" />
                    Nagercoil, Tamil Nadu
                  </p>
                </div>
              </details>

              <h1 className="font-display text-3xl font-semibold leading-[1.08] tracking-[-0.025em] text-espresso sm:text-5xl md:text-[3.5rem]">
                Your daily ritual, freshly brewed.
              </h1>

              <p className="max-w-lg text-sm leading-relaxed text-muted sm:text-base">
                Small-batch espresso, 16-hour cold brew, spiced chai, and flaky bakes — ready for pickup when you walk in.
              </p>

              <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                <motion.a
                  whileTap={{ scale: 0.97 }}
                  href="#menu"
                  className="inline-flex items-center gap-2 rounded-full bg-caramel px-5 py-3 text-sm font-bold text-espresso shadow-sm transition hover:bg-caramel-hover sm:px-6 sm:py-3.5"
                >
                  Order Now <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </motion.a>
                <a
                  href="#about"
                  className="inline-flex items-center rounded-full border border-espresso/20 bg-ivory-surface px-5 py-3 text-sm font-semibold text-espresso transition hover:border-espresso sm:px-6 sm:py-3.5"
                >
                  Our Story
                </a>
              </div>
            </motion.div>

            <motion.figure
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.5, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
              className="relative overflow-hidden rounded-[1.5rem] bg-latte shadow-[0_20px_50px_rgba(44,24,16,0.12)] sm:rounded-[2rem]"
            >
              <img
                src="images/hero-editorial.jpg"
                alt="Iced caramel latte, rosetta cappuccino, and matcha bowl on warm cream travertine stone"
                fetchPriority="high"
                decoding="async"
                className="aspect-[16/10] w-full object-cover sm:aspect-[4/3] md:aspect-[5/4]"
              />
              <figcaption className="absolute bottom-3 left-3 rounded-xl bg-ivory/95 px-3.5 py-2 shadow-md backdrop-blur-sm sm:bottom-4 sm:left-4 sm:rounded-2xl sm:px-4 sm:py-2.5">
                <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-matcha sm:text-[10px]">Poured fresh daily</p>
                <p className="text-xs font-semibold text-espresso sm:text-sm">Pickup ready in Nagercoil</p>
              </figcaption>
            </motion.figure>
          </div>
        </section>

        {/* Category Filter Strip (single-line scrollable on mobile with clean clearance) */}
        <div className="border-y border-line bg-latte-soft py-3 sm:py-3.5">
          <div className="be-scroll-x mx-auto flex max-w-6xl items-center gap-1.5 overflow-x-auto px-3 pb-0.5 sm:flex-wrap sm:justify-center sm:gap-2 sm:px-6">
            {CATEGORIES.map((cat) => {
              const active = activeCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setActiveCategory(cat);
                    document.querySelector('#menu')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold transition sm:px-4 sm:py-2 sm:text-sm ${
                    active
                      ? 'bg-espresso text-ivory shadow-xs'
                      : 'border border-line bg-ivory-surface text-charcoal hover:border-caramel'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        {/* Customer Favourites (compact horizontal snap strip on mobile to minimize scrolling before menu) */}
        <section id="favourites" className="scroll-mt-20 mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-14">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3 sm:mb-8">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-matcha">Signature Picks</p>
              <h2 className="mt-1 font-display text-2xl font-semibold text-espresso sm:text-4xl">Customer Favourites</h2>
            </div>
            <a href="#menu" className="inline-flex items-center gap-1 text-xs font-semibold text-espresso hover:text-caramel sm:text-sm">
              Full menu <ArrowRight className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
            </a>
          </div>

          <div className="be-scroll-x -mx-4 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-6 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-3">
            {loadingProducts
              ? [0, 1, 2].map((i) => <div key={i} className="be-skeleton h-64 w-[76vw] shrink-0 rounded-3xl sm:h-80 sm:w-auto" />)
              : favouriteProducts.map((product, idx) => {
                  const added = justAddedId === product.id;
                  return (
                    <motion.article
                      key={product.id}
                      initial={{ opacity: 0, y: 14 }}
                      whileInView={{ opacity: 1, y: 0 }}
                      viewport={{ once: true, amount: 0.15 }}
                      transition={{ duration: 0.3, delay: idx * 0.05 }}
                      className="group w-[76vw] max-w-[290px] shrink-0 snap-start overflow-hidden rounded-3xl border border-line bg-ivory-surface shadow-xs transition hover:-translate-y-1 hover:shadow-lg sm:w-auto sm:max-w-none"
                    >
                      <div className="aspect-[16/10] overflow-hidden bg-latte-soft sm:aspect-[4/3]">
                        <img
                          src={resolveSiteAsset(product.image)}
                          alt={product.name}
                          className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                          loading="lazy"
                        />
                      </div>
                      <div className="flex items-center justify-between gap-3 p-4 sm:p-5">
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-matcha sm:text-[11px]">{product.category}</p>
                          <h3 className="truncate font-display text-lg font-semibold text-espresso sm:text-xl">{product.name}</h3>
                          <p className="mt-0.5 text-sm font-semibold text-muted">{money(product.price)}</p>
                        </div>
                        <motion.button
                          whileTap={{ scale: 0.9 }}
                          type="button"
                          onClick={() => quickAdd(product)}
                          disabled={product.stock <= 0}
                          aria-label={`Quick add ${product.name}`}
                          className={`fav-add-btn inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-bold transition sm:h-11 sm:w-11 ${
                            added
                              ? 'bg-matcha text-white'
                              : 'bg-caramel text-espresso hover:bg-caramel-hover disabled:opacity-40'
                          }`}
                        >
                          {added ? <Check className="h-5 w-5" aria-hidden="true" /> : <Plus className="h-5 w-5" aria-hidden="true" />}
                        </motion.button>
                      </div>
                    </motion.article>
                  );
                })}
          </div>
        </section>

        {/* Full Menu Section */}
        <section id="menu" className="scroll-mt-20 border-t border-line bg-latte-soft/45 py-10 sm:py-14">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mb-6 flex flex-col gap-4 lg:mb-8 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-matcha">Full Menu</p>
                <h2 className="mt-1 font-display text-3xl font-semibold text-espresso sm:text-4xl">Poured to order</h2>
              </div>

              {/* Separate full-width search row on mobile; inline row on sm+ */}
              <div className="flex w-full flex-col gap-2.5 sm:w-auto sm:flex-row sm:items-center">
                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
                  <input
                    id="menu-search"
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search drinks or tasting notes…"
                    className="w-full rounded-full border border-line bg-ivory-surface py-2.5 pl-10 pr-4 text-sm text-charcoal outline-none focus:border-caramel"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <select
                    id="menu-sort"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value)}
                    aria-label="Sort menu"
                    className="flex-1 rounded-full border border-line bg-ivory-surface px-4 py-2.5 text-sm font-medium text-charcoal outline-none focus:border-caramel sm:flex-none"
                  >
                    <option value="featured">Featured</option>
                    <option value="price-asc">Price: Low to High</option>
                    <option value="price-desc">Price: High to Low</option>
                    <option value="name">Name: A–Z</option>
                  </select>
                  <button
                    type="button"
                    id="reset-menu"
                    onClick={() => {
                      setActiveCategory('All');
                      setSearchQuery('');
                      setSortBy('featured');
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line bg-ivory-surface px-4 py-2.5 text-xs font-semibold text-espresso hover:border-caramel"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Reset
                  </button>
                </div>
              </div>
            </div>

            {/* Personalized Recommendations */}
            <AnimatePresence>
              {recommendations.length > 0 && (
                <motion.div
                  id="recommendations"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="mb-8 rounded-3xl border border-matcha/25 bg-ivory-surface p-5 shadow-xs"
                >
                  <div className="mb-4 flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-matcha" aria-hidden="true" />
                    <p className="text-xs font-bold uppercase tracking-[0.12em] text-matcha">Picked for you</p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {recommendations.map((item) => (
                      <div key={item.id} className="flex items-center justify-between gap-3 rounded-2xl bg-latte-soft/70 p-3">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-espresso">{item.name}</p>
                          <p className="text-xs text-muted">{money(item.price)}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => quickAdd(item)}
                          className="shrink-0 rounded-full bg-espresso px-3 py-1.5 text-xs font-semibold text-ivory hover:bg-caramel hover:text-espresso"
                        >
                          Add
                        </button>
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {catalogError && (
              <div className="mb-6 rounded-2xl border border-[#b42318]/25 bg-[#fdf3f2] p-4 text-sm text-[#b42318]">
                {catalogError}
              </div>
            )}

            {/* Menu Grid */}
            <div id="menu-list" className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {loadingProducts
                ? [0, 1, 2, 3].map((i) => (
                    <div key={i} className="be-skeleton h-88 rounded-3xl" aria-hidden="true" />
                  ))
                : filteredProducts.map((product) => {
                    const qty = quantities[product.id] || 0;
                    const pref = product.category !== 'Snacks' ? customizations[product.id] : undefined;
                    const prefText = formatPrefs(pref);
                    const soldOut = product.stock <= 0;
                    const lowStock = !soldOut && product.stock <= (product.lowStockThreshold || 5);
                    const added = justAddedId === product.id;

                    return (
                      <motion.article
                        key={product.id}
                        layout
                        data-product-id={product.id}
                        className="menu-item flex flex-col overflow-hidden rounded-3xl border border-line bg-ivory-surface shadow-xs transition hover:-translate-y-0.5 hover:shadow-md"
                      >
                        <div className="relative aspect-[4/3] overflow-hidden bg-latte-soft">
                          <img
                            src={resolveSiteAsset(product.image)}
                            alt={product.name}
                            className="h-full w-full object-cover transition duration-500 hover:scale-105"
                            loading="lazy"
                          />
                          <span
                            className={`stock-badge absolute left-3 top-3 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${
                              soldOut
                                ? 'bg-espresso text-ivory'
                                : lowStock
                                ? 'bg-caramel text-espresso'
                                : 'bg-ivory/90 text-matcha backdrop-blur-xs'
                            }`}
                          >
                            {soldOut ? 'Sold out' : lowStock ? 'Limited' : 'Available'}
                          </span>
                          {SEASONAL_BANNERS[product.id] && !soldOut && (
                            <span className="absolute bottom-3 left-3 rounded-full border border-white/20 bg-espresso/85 px-2.5 py-1 text-[9px] font-bold uppercase tracking-[0.12em] text-latte backdrop-blur-xs">
                              {SEASONAL_BANNERS[product.id]}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-1 flex-col p-4">
                          <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-matcha">{product.category}</p>
                          <h3 className="mt-0.5 font-display text-lg font-semibold text-espresso">{product.name}</h3>
                          <p className="mt-1 flex-1 text-xs font-medium leading-relaxed text-muted">{getTastingNote(product)}</p>

                          {prefText && (
                            <p className="mt-2 text-[11px] font-semibold text-matcha">{prefText}</p>
                          )}

                          <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3">
                            <div>
                              <span className="text-base font-bold text-espresso">{money(product.price)}</span>
                              {product.regularPrice > product.price && (
                                <span className="ml-1.5 text-xs text-muted line-through">{money(product.regularPrice)}</span>
                              )}
                            </div>

                            <div className="quantity">
                              {qty > 0 ? (
                                <div className="inline-flex items-center gap-1 rounded-full border border-line bg-ivory p-1">
                                  <button
                                    type="button"
                                    aria-label={`Remove one ${product.name}`}
                                    onClick={() => setItemQty(product, qty - 1)}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-full text-espresso hover:bg-latte-soft"
                                  >
                                    <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                  <span className="min-w-5 text-center text-xs font-bold text-espresso">{qty}</span>
                                  <button
                                    type="button"
                                    aria-label={`Add one more ${product.name}`}
                                    onClick={() => setItemQty(product, qty + 1)}
                                    disabled={qty >= product.stock}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-caramel text-espresso hover:bg-caramel-hover disabled:opacity-40"
                                  >
                                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                </div>
                              ) : (
                                <motion.button
                                  whileTap={{ scale: 0.92 }}
                                  type="button"
                                  disabled={soldOut}
                                  onClick={() => quickAdd(product)}
                                  className={`inline-flex items-center gap-1 rounded-full px-3.5 py-2 text-xs font-bold transition ${
                                    added
                                      ? 'bg-matcha text-white'
                                      : 'bg-caramel text-espresso hover:bg-caramel-hover disabled:opacity-40'
                                  }`}
                                >
                                  {added ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                                  {added ? 'Added' : 'Add to cart'}
                                </motion.button>
                              )}
                            </div>
                          </div>

                          {!soldOut && product.category !== 'Snacks' && (
                            <button
                              type="button"
                              onClick={() => setCustomizeProduct(product)}
                              className="card-customize-btn mt-2.5 inline-flex items-center justify-center gap-1.5 rounded-xl border border-line bg-ivory px-3 py-1.5 text-[11px] font-semibold text-espresso transition hover:border-caramel"
                            >
                              <SlidersHorizontal className="h-3 w-3 text-matcha" aria-hidden="true" />
                              Customize size, milk &amp; sugar
                            </button>
                          )}
                        </div>
                      </motion.article>
                    );
                  })}
            </div>

            {!loadingProducts && filteredProducts.length === 0 && (
              <p className="mt-8 text-center text-sm text-muted">No drinks matched your search. Try resetting filters.</p>
            )}

            {/* Order History */}
            <div className="mt-10">
              {!user ? (
                <p
                  id="order-history-note"
                  ref={ordersNoteRef}
                  className="rounded-2xl border border-line bg-ivory-surface px-5 py-4 text-center text-sm text-muted"
                >
                  Sign in with Google to sync your cart across devices, earn loyalty points, and view order history.
                </p>
              ) : (
                <details
                  id="order-history"
                  ref={ordersSectionRef}
                  open={ordersExpanded}
                  onToggle={(e) => setOrdersExpanded((e.target as HTMLDetailsElement).open)}
                  className="rounded-3xl border border-line bg-ivory-surface p-5 shadow-xs"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-espresso">
                    <span className="inline-flex items-center gap-2">
                      <ReceiptText className="h-4 w-4 text-caramel" aria-hidden="true" />
                      Your order history ({orders.length})
                    </span>
                    <ChevronDown className="h-4 w-4 text-muted" aria-hidden="true" />
                  </summary>

                  <div className="mt-5 grid gap-4">
                    {orders.length === 0 ? (
                      <p className="text-sm text-muted">No orders yet. Your first pickup order will appear here live.</p>
                    ) : (
                      orders.map((order) => {
                        const stepIdx = STATUS_STEPS.indexOf(order.status as (typeof STATUS_STEPS)[number]);
                        const canCancel = order.status === 'confirmed';
                        const statusLabel = order.status ? order.status.charAt(0).toUpperCase() + order.status.slice(1) : 'Confirmed';
                        return (
                          <article key={order.orderId} className="order-history-item rounded-2xl border border-line bg-ivory p-4">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <p className="text-sm font-bold text-espresso">
                                  Order #{order.orderId.slice(0, 8)} · Total {money(order.total)}
                                </p>
                                <p className="text-xs text-muted">
                                  {formatTimestamp(order.createdAt)} · {order.payment?.status || 'pending'}
                                  {(order.loyaltyPointsEarned || 0) > 0 ? ` · +${order.loyaltyPointsEarned} pts` : ''}
                                </p>
                              </div>
                              <span className="status-pill rounded-full bg-latte px-3 py-1 text-xs font-bold text-espresso">
                                {statusLabel}
                              </span>
                            </div>

                            <ul className="mt-3 grid gap-1 text-xs text-charcoal">
                              {(order.items || []).map((item) => {
                                const prefText = formatPrefs(item.customization);
                                return (
                                  <li key={`${order.orderId}-${item.productId}`}>
                                    {item.name} × {item.quantity} ({money(item.subtotal)})
                                    {prefText && <span className="ml-1.5 font-medium text-matcha">· {prefText}</span>}
                                  </li>
                                );
                              })}
                            </ul>

                            {/* Connected Live Order Timeline */}
                            {stepIdx >= 0 && (
                              <ol className="mt-4 grid grid-cols-4 gap-2" aria-label="Order progress">
                                {STATUS_STEPS.map((step, i) => {
                                  const done = i <= stepIdx;
                                  return (
                                    <li key={step} className="grid gap-1.5">
                                      <div
                                        className={`h-1.5 rounded-full transition-colors ${
                                          done ? 'bg-matcha' : 'bg-line'
                                        }`}
                                      />
                                      <span
                                        className={`text-[10px] font-bold uppercase tracking-wider ${
                                          done ? 'text-espresso' : 'text-muted'
                                        }`}
                                      >
                                        {step}
                                      </span>
                                    </li>
                                  );
                                })}
                              </ol>
                            )}

                            <div className="mt-4 flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => handleReorder(order)}
                                className="reorder-btn inline-flex items-center gap-1.5 rounded-full bg-espresso px-3.5 py-1.5 text-xs font-semibold text-ivory transition hover:bg-caramel hover:text-espresso"
                              >
                                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                                Order again
                              </button>
                              {canCancel && (
                                <button
                                  type="button"
                                  onClick={() => handleCancelOrder(order.orderId)}
                                  className="cancel-order-btn rounded-full border border-[#b42318]/30 bg-ivory-surface px-3.5 py-1.5 text-xs font-semibold text-[#b42318] transition hover:bg-[#fdf3f2]"
                                >
                                  Cancel order
                                </button>
                              )}
                            </div>
                          </article>
                        );
                      })
                    )}
                  </div>
                </details>
              )}
            </div>
          </div>
        </section>

        {/* Seasonal Collection */}
        <section id="seasonal" className="scroll-mt-20 mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3 sm:mb-8">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-matcha">Seasonal Collection</p>
              <h2 className="mt-1 font-display text-3xl font-semibold text-espresso sm:text-4xl">Crafted for the season</h2>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-caramel/35 bg-latte-soft px-3.5 py-1.5 text-[11px] font-bold text-espresso">
              <Sparkles className="h-3.5 w-3.5 text-caramel" aria-hidden="true" />
              Limited Winter Roast &amp; Spice Menu
            </span>
          </div>
          <div className="grid gap-6 md:grid-cols-3">
            {SEASONAL_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToProduct(item.id)}
                className="group flex flex-col overflow-hidden rounded-3xl border border-line bg-ivory-surface text-left shadow-xs transition hover:-translate-y-1 hover:shadow-md"
              >
                <div className="aspect-[16/10] w-full overflow-hidden bg-latte-soft">
                  <img
                    src={item.image}
                    alt={item.title}
                    className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                    loading="lazy"
                  />
                </div>
                <div className="p-5">
                  <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-matcha">{item.eyebrow}</p>
                  <h3 className="mt-1 font-display text-xl font-semibold text-espresso">{item.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted">{item.desc}</p>
                  <p className="mt-3 inline-flex items-center gap-1 text-sm font-bold text-[#8C5328] dark:text-[#E2A472]">
                    {money(item.price)} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </p>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Loyalty Rewards & Digital Loyalty Card */}
        <section id="rewards" className="bg-espresso py-14 text-ivory">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:items-center">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#E2A472]">Loyalty Rewards</p>
              <h2 className="mt-1 font-display text-3xl font-semibold sm:text-4xl">Every cup brings your next one closer.</h2>
              <p className="mt-3 max-w-md text-sm leading-relaxed text-latte">
                Sign in with Google before checkout to earn rewards automatically on every pickup order — no punch cards needed.
              </p>

              <motion.div
                id="loyalty-card"
                whileHover={{ y: -3 }}
                transition={{ duration: 0.25 }}
                aria-label="Digital loyalty card"
                className="mt-7 max-w-md rounded-3xl border border-caramel/40 bg-gradient-to-br from-[#3B2117] via-espresso-deep to-[#180C08] p-6 shadow-[0_20px_50px_rgba(0,0,0,0.35)]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-bold tracking-[0.18em] text-[#E2A472]">BEVERAGE EMPIRE</p>
                    <p id="loyalty-card-name" className="mt-1 font-display text-xl font-semibold text-ivory">
                      {user ? user.displayName || user.email || 'Member' : 'Guest Member'}
                    </p>
                  </div>
                  <span
                    id="loyalty-card-tier"
                    className="rounded-full border border-caramel/50 bg-caramel/15 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-latte"
                  >
                    {loyaltyTier}
                  </span>
                </div>

                <div className="mt-6 flex items-baseline gap-2">
                  <span id="loyalty-card-points" className="font-display text-4xl font-semibold text-ivory">
                    {loyaltyPoints}
                  </span>
                  <span className="text-xs font-medium text-latte">pts available</span>
                </div>

                <div
                  id="loyalty-card-progress"
                  role="progressbar"
                  aria-label="Loyalty tier progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progressPct}
                  className="mt-4 h-2 overflow-hidden rounded-full bg-white/10"
                >
                  <motion.div
                    id="loyalty-card-bar"
                    initial={{ width: 0 }}
                    animate={{ width: `${progressPct}%` }}
                    transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                    className="h-full rounded-full bg-caramel"
                  />
                </div>

                <p id="loyalty-card-status" className="mt-3 text-xs text-latte/90">
                  {user
                    ? loyaltyPoints >= 200
                      ? 'Espresso Gold unlocked — redeem points anytime at checkout.'
                      : `${Math.max(0, nextMilestone - loyaltyPoints)} more pts to reach ${
                          nextMilestone === 100 ? 'Matcha Silver' : 'Espresso Gold'
                        }.`
                    : 'Sign in to track points toward your next ₹100 reward.'}
                </p>

                {user && (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3 text-[11px] text-latte">
                    <span className="truncate max-w-[210px]">{user.email || user.displayName}</span>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-semibold text-ivory">
                        {orders.length} {orders.length === 1 ? 'order' : 'orders'}
                      </span>
                      <button
                        type="button"
                        onClick={openOrders}
                        className="inline-flex items-center gap-1 font-semibold text-caramel hover:text-ivory transition"
                      >
                        View orders <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}
              </motion.div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {[
                ['1 pt / ₹10', 'Earned on every verified order'],
                ['1 pt = ₹1', 'Redeem directly inside checkout'],
                ['WELCOME10', '10% off up to ₹100 (min ₹100)'],
                ['COFFEE50', '₹50 off orders of ₹300 or more'],
              ].map(([val, label]) => (
                <div key={val} className="rounded-2xl border border-latte/15 bg-white/5 p-5">
                  <p className="font-display text-xl font-semibold text-[#E2A472]">{val}</p>
                  <p className="mt-1 text-xs text-latte">{label}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Our Story */}
        <section id="about" className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
          <div className="grid items-center gap-10 md:grid-cols-2">
            <img
              src="images/aboutImg.jpg"
              alt="Sunlit Beverage Empire espresso bar with warm oak counter and indoor greenery"
              className="aspect-[4/3] w-full rounded-[2rem] object-cover shadow-[0_18px_45px_rgba(44,24,16,0.12)]"
              loading="lazy"
            />
            <div className="grid gap-5">
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-matcha">Our Story</p>
              <h2 className="font-display text-3xl font-semibold text-espresso sm:text-4xl">Classic craft, quiet pace.</h2>
              <p className="text-sm leading-relaxed text-muted sm:text-base">
                We pair medium-roast espresso and 16-hour cold brew with whole-leaf Assam teas and golden laminated pastries —
                designed for unhurried mornings or quick pickup orders in Nagercoil.
              </p>
              <div className="grid grid-cols-2 gap-3">
                {[
                  ['Small-batch roast', 'Balanced cocoa & nutty crema'],
                  ['16hr cold brew', 'Low acidity, crisp finish'],
                  ['Whole-leaf teas', 'Spiced chai & amber black tea'],
                  ['Ready for pickup', 'Order ahead & skip the wait'],
                ].map(([title, sub]) => (
                  <div key={title} className="rounded-2xl border border-line bg-ivory-surface p-4">
                    <p className="text-xs font-bold text-espresso">{title}</p>
                    <p className="mt-0.5 text-[11px] text-muted">{sub}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Customer Reviews */}
        <section id="review" className="border-t border-line bg-latte-soft/45 py-14">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mb-8 text-center">
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-matcha">Customer Reviews</p>
              <h2 className="mt-1 font-display text-3xl font-semibold text-espresso sm:text-4xl">Loved by our regulars</h2>
            </div>
            <div className="grid gap-6 md:grid-cols-3">
              {REVIEWS.map((r) => (
                <article key={r.name} className="flex flex-col rounded-3xl border border-line bg-ivory-surface p-6 shadow-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex text-caramel" role="img" aria-label="5 out of 5 stars">
                      {[0, 1, 2, 3, 4].map((s) => (
                        <Star key={s} className="h-4 w-4 fill-caramel text-caramel" aria-hidden="true" />
                      ))}
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-matcha/10 px-2.5 py-1 text-[10px] font-bold text-matcha">
                      <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" /> Verified
                    </span>
                  </div>
                  <p className="mt-4 flex-1 text-sm leading-relaxed text-charcoal">“{r.quote}”</p>
                  <div className="mt-5 flex items-center gap-3 border-t border-line pt-4">
                    <img src={r.image} alt={r.name} className="h-10 w-10 rounded-full object-cover" loading="lazy" />
                    <div>
                      <p className="text-sm font-bold text-espresso">{r.name}</p>
                      <p className="text-xs text-muted">{r.drink}</p>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Newsletter */}
        <section className="mx-auto max-w-4xl px-4 py-14 sm:px-6">
          <div className="rounded-[2rem] bg-espresso px-6 py-10 text-center text-ivory shadow-xl sm:px-12">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#E2A472]">Stay in the loop</p>
            <h2 className="mt-1 font-display text-3xl font-semibold">Seasonal roasts &amp; member offers</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-latte">
              Get occasional notes when we release small-batch beans, seasonal teas, or café offers.
            </p>
            <form id="newsletter-form" onSubmit={handleNewsletter} noValidate className="mx-auto mt-6 flex max-w-md flex-col gap-2 sm:flex-row">
              <input
                type="email"
                required
                value={newsletterEmail}
                onChange={(e) => setNewsletterEmail(e.target.value)}
                placeholder="you@example.com"
                aria-label="Email address"
                className="flex-1 rounded-full border border-latte/20 bg-white/10 px-5 py-3 text-sm text-ivory placeholder:text-latte/60 outline-none focus:border-caramel"
              />
              <button
                type="submit"
                disabled={newsletterBusy}
                className="rounded-full bg-caramel px-6 py-3 text-sm font-bold text-espresso transition hover:bg-caramel-hover disabled:opacity-60"
              >
                Subscribe
              </button>
            </form>
            {newsletterStatus.text && (
              <p
                id="newsletter-status"
                role="status"
                className={`mt-3 text-xs font-semibold ${newsletterStatus.isError ? 'text-[#fca5a5]' : 'text-latte'}`}
              >
                {newsletterStatus.text}
              </p>
            )}
          </div>
        </section>
      </main>

      {/* Minimal Footer */}
      <footer className="bg-espresso-deep pb-32 pt-12 text-latte md:pb-8">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <a href="#home" className="inline-flex items-center gap-2.5 text-ivory">
              <BrandLogo size="sm" />
              <span className="font-display text-sm font-semibold tracking-[0.06em]">BEVERAGE EMPIRE</span>
            </a>
            <p className="mt-3 max-w-xs text-xs leading-relaxed text-latte/80">
              Small-batch coffee, whole-leaf teas, and fresh bakes prepared to order in Nagercoil, Tamil Nadu, India.
            </p>
          </div>
          <div>
            <h3 className="font-sans text-xs font-bold uppercase tracking-[0.12em] text-ivory">Explore</h3>
            <ul className="mt-3 grid gap-2 text-xs">
              <li><a href="#favourites" className="hover:text-ivory">Favourites</a></li>
              <li><a href="#menu" className="hover:text-ivory">Full Menu</a></li>
              <li><a href="#seasonal" className="hover:text-ivory">Seasonal</a></li>
            </ul>
          </div>
          <div>
            <h3 className="font-sans text-xs font-bold uppercase tracking-[0.12em] text-ivory">Cafe</h3>
            <ul className="mt-3 grid gap-2 text-xs">
              <li><a href="#about" className="hover:text-ivory">Our Story</a></li>
              <li><a href="#rewards" className="hover:text-ivory">Rewards</a></li>
              <li><a href="#review" className="hover:text-ivory">Reviews</a></li>
            </ul>
          </div>
          <div>
            <h3 className="font-sans text-xs font-bold uppercase tracking-[0.12em] text-ivory">Info</h3>
            <ul className="mt-3 grid gap-2 text-xs">
              <li><a href="privacy.html" className="hover:text-ivory">Privacy Policy</a></li>
              <li><a href="admin.html" className="hover:text-ivory">Staff Portal</a></li>
              <li><a href="https://github.com/abinai9130/Beverage-Empire" target="_blank" rel="noopener noreferrer" className="hover:text-ivory">GitHub</a></li>
            </ul>
          </div>
        </div>
        <div className="mx-auto mt-10 max-w-6xl border-t border-white/10 px-4 pt-6 text-center text-xs text-latte/60 sm:px-6">
          © Abinai_9130. All rights reserved.
        </div>
      </footer>

      {/* Floating Cart Dock */}
      <AnimatePresence>
        {(cartSummary.count > 0 || clearedBackup) && (
          <motion.aside
            id="cart"
            key="cart-dock"
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            aria-label="Shopping cart"
            className="fixed bottom-[5.25rem] left-3 right-3 z-40 rounded-2xl border border-caramel/30 bg-espresso p-4 text-ivory shadow-[0_18px_40px_rgba(30,16,11,0.38)] md:bottom-5 md:left-auto md:right-5 md:w-88"
          >
            <div className="flex items-center justify-between gap-3">
              <strong aria-live="polite" className="text-sm font-semibold">
                {cartSummary.count > 0
                  ? `Cart · ${cartSummary.count} item${cartSummary.count === 1 ? '' : 's'} · ${money(cartSummary.total)}`
                  : 'Cart cleared'}
              </strong>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  id="cart-action"
                  onClick={handleClearOrUndo}
                  className="text-xs font-medium text-latte underline hover:text-ivory"
                >
                  {clearedBackup ? 'Undo' : 'Clear'}
                </button>
                {cartSummary.count > 0 && (
                  <button
                    type="button"
                    id="checkout"
                    onClick={() => setCheckoutOpen(true)}
                    className="rounded-full bg-caramel px-4 py-2 text-xs font-bold text-espresso transition hover:bg-caramel-hover"
                  >
                    Checkout
                  </button>
                )}
              </div>
            </div>
            {cartSummary.lines.length > 0 && (
              <details className="mt-2.5 border-t border-white/10 pt-2">
                <summary className="cursor-pointer text-xs text-latte">Order summary</summary>
                <ul aria-label="Items in cart" className="mt-2 grid gap-1 text-xs">
                  {cartSummary.lines.map(({ product, qty, subtotal, pref }) => {
                    const prefText = formatPrefs(pref);
                    return (
                      <li key={product.id} className="flex justify-between gap-2">
                        <span className="truncate">
                          {product.name} × {qty}
                          {prefText && <em className="ml-1 text-latte/80">({prefText})</em>}
                        </span>
                        <span className="font-semibold">{money(subtotal)}</span>
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Scroll Up */}
      {showScrollUp && (
        <a
          href="#home"
          aria-label="Scroll to top"
          className="fixed bottom-6 left-6 z-30 hidden h-10 w-10 items-center justify-center rounded-full border border-line bg-ivory-surface text-espresso shadow-md transition hover:bg-latte-soft md:inline-flex"
        >
          <ArrowUp className="h-4 w-4" aria-hidden="true" />
        </a>
      )}

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile quick navigation"
        className="mobile-bottom-nav fixed bottom-0 left-0 right-0 z-50 grid grid-cols-5 border-t border-latte/15 bg-espresso px-1 py-2 text-latte md:hidden"
      >
        <a href="#home" className="flex flex-col items-center gap-0.5 text-[10px] font-semibold hover:text-caramel">
          <Home className="h-5 w-5" aria-hidden="true" />
          <span>Home</span>
        </a>
        <a href="#menu" className="flex flex-col items-center gap-0.5 text-[10px] font-semibold hover:text-caramel">
          <Coffee className="h-5 w-5" aria-hidden="true" />
          <span>Menu</span>
        </a>
        <button type="button" id="mbn-orders-btn" onClick={openOrders} className="flex flex-col items-center gap-0.5 text-[10px] font-semibold hover:text-caramel">
          <ReceiptText className="h-5 w-5" aria-hidden="true" />
          <span>Orders</span>
        </button>
        <button
          type="button"
          id="mbn-profile-btn"
          onClick={() => document.querySelector('#rewards')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
          className="flex flex-col items-center gap-0.5 text-[10px] font-semibold hover:text-caramel"
        >
          <User className="h-5 w-5" aria-hidden="true" />
          <span>Profile</span>
        </button>
        <button type="button" id="mbn-cart-btn" onClick={openCartOrMenu} className="flex flex-col items-center gap-0.5 text-[10px] font-semibold hover:text-caramel">
          <span className="relative inline-flex">
            <ShoppingBag className="h-5 w-5" aria-hidden="true" />
            {cartSummary.count > 0 && (
              <span
                id="bottom-cart-count"
                className="absolute -right-2 -top-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-caramel px-1 text-[9px] font-bold text-espresso"
              >
                {cartSummary.count}
              </span>
            )}
          </span>
          <span>Cart</span>
        </button>
      </nav>

      {/* Modals */}
      <CustomizeModal
        product={customizeProduct}
        initial={customizeProduct ? customizations[customizeProduct.id] : undefined}
        onClose={() => setCustomizeProduct(null)}
        onSave={handleSaveCustomization}
      />

      <CheckoutDrawer
        open={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        products={products}
        quantities={quantities}
        customizations={customizations}
        user={user}
        loyaltyPoints={loyaltyPoints}
        paymentMode={paymentMode}
        razorpayKeyId={razorpayKeyId}
        getOrCreateCheckoutKey={getOrCreateCheckoutKey}
        clearCheckoutKey={clearCheckoutKey}
        onRequireSignIn={async () => {
          await signInWithGoogle();
        }}
        onOrderConfirmed={() => {
          updateCart(() => ({}), false);
          setCustomizations({});
          persistPrefs({});
          loadProducts();
        }}
      />
    </>
  );
};
