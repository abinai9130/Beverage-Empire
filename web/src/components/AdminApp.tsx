import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  BarChart3,
  Coffee,
  LogOut,
  Package,
  ReceiptText,
  RefreshCw,
  ShieldAlert,
  Tag,
  Users,
} from 'lucide-react';
import { money } from '../lib/api';
import {
  authedFetch,
  getFirebase,
  onAuthStateChanged,
  signInWithGoogle,
  signOutUser,
} from '../lib/firebase-client';
import type { AdminAnalytics, Coupon, CustomerProfile, FirebaseUserLike, Order, Product } from '../lib/types';

type TabKey = 'analytics' | 'orders' | 'inventory' | 'coupons' | 'customers';

const TABS: Array<{ key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'analytics', label: 'Analytics', icon: BarChart3 },
  { key: 'orders', label: 'Orders', icon: ReceiptText },
  { key: 'inventory', label: 'Inventory', icon: Package },
  { key: 'coupons', label: 'Coupons', icon: Tag },
  { key: 'customers', label: 'Customers', icon: Users },
];

export const AdminApp: React.FC = () => {
  const [user, setUser] = useState<FirebaseUserLike | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [gateTitle, setGateTitle] = useState('Admin Sign In');
  const [gateMessage, setGateMessage] = useState('Sign in with your authorized admin Google account to manage Beverage Empire.');
  const [tab, setTab] = useState<TabKey>('analytics');
  const [status, setStatus] = useState<{ text: string; isError: boolean }>({ text: '', isError: false });

  const [analytics, setAnalytics] = useState<AdminAnalytics | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [orderFilter, setOrderFilter] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [customers, setCustomers] = useState<CustomerProfile[]>([]);

  const [newCoupon, setNewCoupon] = useState({
    code: '',
    type: 'percent',
    value: '10',
    minOrderTotal: '100',
    maxDiscount: '100',
    usageLimit: '100',
  });

  const loadTab = useCallback(async (target: TabKey, filter = orderFilter) => {
    setStatus({ text: '', isError: false });
    try {
      if (target === 'analytics') {
        const res = await authedFetch('/api/admin/analytics');
        const data = (await res.json()) as AdminAnalytics & { error?: string };
        if (!res.ok) throw new Error(data.error || 'Failed to load analytics.');
        setAnalytics(data);
      } else if (target === 'orders') {
        const url = filter ? `/api/admin/orders?status=${encodeURIComponent(filter)}` : '/api/admin/orders';
        const res = await authedFetch(url);
        const data = (await res.json()) as { orders?: Order[]; error?: string };
        if (!res.ok) throw new Error(data.error || 'Failed to load orders.');
        setOrders(data.orders || []);
      } else if (target === 'inventory') {
        const res = await authedFetch('/api/admin/products');
        const data = (await res.json()) as { products?: Product[]; error?: string };
        if (!res.ok) throw new Error(data.error || 'Failed to load inventory.');
        setProducts(data.products || []);
      } else if (target === 'coupons') {
        const res = await authedFetch('/api/admin/coupons');
        const data = (await res.json()) as { coupons?: Coupon[]; error?: string };
        if (!res.ok) throw new Error(data.error || 'Failed to load coupons.');
        setCoupons(data.coupons || []);
      } else if (target === 'customers') {
        const res = await authedFetch('/api/admin/customers');
        const data = (await res.json()) as { customers?: CustomerProfile[]; error?: string };
        if (!res.ok) throw new Error(data.error || 'Failed to load customers.');
        setCustomers(data.customers || []);
      }
    } catch (err) {
      setStatus({ text: err instanceof Error ? err.message : 'Error loading data.', isError: true });
    }
  }, [orderFilter]);

  useEffect(() => {
    let unsub: (() => void) | null = null;
    getFirebase()
      .then(({ auth }) => {
        unsub = onAuthStateChanged(auth, async (nextUser: FirebaseUserLike | null) => {
          setUser(nextUser);
          if (!nextUser) {
            setIsAdmin(false);
            setGateTitle('Admin Sign In');
            setGateMessage('Sign in with your authorized admin Google account to manage Beverage Empire.');
            return;
          }
          try {
            const res = await authedFetch('/api/me');
            const me = (await res.json().catch(() => ({}))) as { isAdmin?: boolean };
            if (!me.isAdmin) {
              setIsAdmin(false);
              setGateTitle('Access Denied');
              setGateMessage(`${nextUser.email || 'This account'} is not authorized to access the admin dashboard.`);
              return;
            }
            setIsAdmin(true);
            await loadTab('analytics');
          } catch (err) {
            setIsAdmin(false);
            setGateTitle('Unable to Verify Access');
            setGateMessage(err instanceof Error ? err.message : 'Please try again.');
          }
        });
      })
      .catch((err) => {
        setGateTitle('Configuration Error');
        setGateMessage(err instanceof Error ? err.message : 'Unable to initialize.');
      });
    return () => unsub?.();
  }, [loadTab]);

  const handleOrderStatus = async (orderId: string, nextStatus: string) => {
    try {
      const res = await authedFetch(`/api/admin/orders/${encodeURIComponent(orderId)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error);
      setStatus({ text: `Order #${orderId.slice(0, 8)} updated to ${nextStatus}.`, isError: false });
      loadTab('orders');
    } catch (err) {
      setStatus({ text: err instanceof Error ? err.message : 'Update failed.', isError: true });
    }
  };

  const handleRefund = async (order: Order) => {
    try {
      const res = await authedFetch(`/api/admin/orders/${encodeURIComponent(order.orderId)}/refund`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Admin refund', restock: order.status !== 'completed' }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error);
      setStatus({ text: `Order #${order.orderId.slice(0, 8)} refunded.`, isError: false });
      loadTab('orders');
    } catch (err) {
      setStatus({ text: err instanceof Error ? err.message : 'Refund failed.', isError: true });
    }
  };

  const handleSaveProduct = async (prod: Product) => {
    const id = prod.productId || prod.id;
    try {
      const res = await authedFetch(`/api/admin/products/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          price: Number(prod.price),
          regularPrice: Number(prod.regularPrice),
          stock: Number(prod.stock),
          lowStockThreshold: Number(prod.lowStockThreshold || 5),
          active: Boolean(prod.active),
        }),
      });
      const data = (await res.json()) as { error?: string; product?: Product };
      if (!res.ok) throw new Error(data.error);
      setStatus({
        text: `Saved ${prod.name} (stock: ${data.product?.stock ?? prod.stock}, price: ${money(data.product?.price ?? prod.price)}).`,
        isError: false,
      });
    } catch (err) {
      setStatus({ text: err instanceof Error ? err.message : 'Save failed.', isError: true });
    }
  };

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await authedFetch('/api/admin/coupons', {
        method: 'POST',
        body: JSON.stringify(newCoupon),
      });
      const data = (await res.json()) as { error?: string; coupon?: Coupon };
      if (!res.ok) throw new Error(data.error);
      setNewCoupon({ code: '', type: 'percent', value: '10', minOrderTotal: '100', maxDiscount: '100', usageLimit: '100' });
      setStatus({ text: `Saved coupon ${data.coupon?.code || newCoupon.code}.`, isError: false });
      loadTab('coupons');
    } catch (err) {
      setStatus({ text: err instanceof Error ? err.message : 'Could not create coupon.', isError: true });
    }
  };

  const handleToggleCoupon = async (c: Coupon) => {
    try {
      const res = await authedFetch(`/api/admin/coupons/${encodeURIComponent(c.code)}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !c.active }),
      });
      const data = (await res.json()) as { error?: string; coupon?: Coupon };
      if (!res.ok) throw new Error(data.error);
      setStatus({ text: `Coupon ${c.code} ${data.coupon?.active ? 'enabled' : 'disabled'}.`, isError: false });
      loadTab('coupons');
    } catch (err) {
      setStatus({ text: err instanceof Error ? err.message : 'Update failed.', isError: true });
    }
  };

  const nextStatusMap: Record<string, [string, string]> = {
    confirmed: ['preparing', 'Mark Preparing'],
    preparing: ['ready', 'Mark Ready'],
    ready: ['completed', 'Complete'],
  };

  return (
    <div className="min-h-screen bg-ivory text-charcoal">
      <header className="bg-espresso text-ivory">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <a href="index.html" className="inline-flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-caramel text-espresso">
              <Coffee className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="font-display text-lg font-semibold">Beverage Empire · Staff</span>
          </a>
          <div className="flex flex-wrap items-center gap-3 text-xs font-semibold">
            <span id="admin-user-email" className="text-latte">{user?.email || ''}</span>
            <a href="index.html" className="rounded-full border border-latte/25 px-3.5 py-1.5 hover:border-caramel">
              Storefront
            </a>
            {user && (
              <button
                type="button"
                id="admin-signout-btn"
                onClick={() => signOutUser()}
                className="inline-flex items-center gap-1 rounded-full bg-caramel px-3.5 py-1.5 text-espresso hover:bg-caramel-hover"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Sign out
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {!user || isAdmin !== true ? (
          <motion.section
            id="admin-gate"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="mx-auto my-12 grid max-w-md justify-items-center gap-4 rounded-3xl border border-line bg-ivory-surface p-8 text-center shadow-lg"
          >
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-latte-soft text-espresso">
              <ShieldAlert className="h-6 w-6" aria-hidden="true" />
            </span>
            <h1 id="gate-title" className="font-display text-2xl font-semibold text-espresso">
              {gateTitle}
            </h1>
            <p id="gate-message" className="text-sm text-muted">
              {gateMessage}
            </p>
            {(!user || gateTitle === 'Unable to Verify Access') && (
              <button
                type="button"
                id="admin-signin-btn"
                onClick={async () => {
                  try {
                    await signInWithGoogle();
                  } catch (err) {
                    setGateMessage(err instanceof Error ? err.message : 'Sign-in failed.');
                  }
                }}
                className="rounded-full bg-caramel px-6 py-3 text-sm font-bold text-espresso transition hover:bg-caramel-hover"
              >
                Sign in with Google
              </button>
            )}
          </motion.section>
        ) : (
          <div id="admin-app">
            <div className="mb-6 flex flex-wrap gap-2">
              {TABS.map(({ key, label, icon: Icon }) => {
                const active = tab === key;
                return (
                  <button
                    key={key}
                    type="button"
                    data-tab={key}
                    onClick={() => {
                      setTab(key);
                      loadTab(key);
                    }}
                    className={`admin-tab inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold transition ${
                      active
                        ? 'is-active border-caramel bg-caramel text-espresso shadow-xs'
                        : 'border-line bg-ivory-surface text-espresso hover:border-caramel'
                    }`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    {label}
                  </button>
                );
              })}
            </div>

            <p
              id="admin-status"
              role="status"
              className={`mb-4 min-h-5 text-sm font-semibold ${status.isError ? 'text-[#b42318]' : 'text-matcha'}`}
            >
              {status.text}
            </p>

            {/* Analytics */}
            {tab === 'analytics' && analytics && (
              <div className="grid gap-6">
                <div id="kpi-grid" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {[
                    ['Net Revenue', money(analytics.summary.netRevenue)],
                    ['Active Orders', String(analytics.summary.activeOrders)],
                    ['Avg Order Value', money(analytics.summary.averageOrderValue)],
                    ['Discounts Given', money(analytics.summary.discountsTotal)],
                    ['Refunded Total', money(analytics.summary.refundedTotal)],
                    ['Cancelled Orders', String(analytics.summary.cancelledOrders)],
                  ].map(([label, val]) => (
                    <div key={label} className="kpi-card rounded-2xl border border-line bg-ivory-surface p-5 shadow-xs">
                      <p className="text-xs font-semibold text-muted">{label}</p>
                      <p className="mt-1 font-display text-3xl font-semibold text-espresso">{val}</p>
                    </div>
                  ))}
                </div>

                <div className="rounded-3xl border border-line bg-ivory-surface p-6 shadow-xs">
                  <h2 className="mb-4 font-display text-xl font-semibold text-espresso">14-Day Revenue Trend</h2>
                  <div id="revenue-chart">
                    {(() => {
                      const series = analytics.dailySeries || [];
                      const maxRev = Math.max(100, ...series.map((d) => d.revenue));
                      const w = 700;
                      const h = 210;
                      const pad = 28;
                      const barW = (w - pad * 2) / Math.max(1, series.length);
                      return (
                        <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} role="img" aria-label="14-day revenue bar chart">
                          {series.map((point, i) => {
                            const barH = Math.max(2, Math.round(((h - pad * 2) * point.revenue) / maxRev));
                            const x = pad + i * barW + 4;
                            const y = h - pad - barH;
                            return (
                              <g key={point.date}>
                                <rect
                                  x={x}
                                  y={y}
                                  width={Math.max(8, barW - 8)}
                                  height={barH}
                                  rx={4}
                                  fill={point.revenue > 0 ? '#B87544' : '#E8D5C0'}
                                >
                                  <title>{`${point.date}: ${money(point.revenue)} (${point.orders} orders)`}</title>
                                </rect>
                                {(i % 2 === 0 || i === series.length - 1) && (
                                  <text
                                    x={x + Math.max(8, barW - 8) / 2}
                                    y={h - 8}
                                    textAnchor="middle"
                                    fontSize={10}
                                    fill="#5C4E45"
                                  >
                                    {point.date.slice(5)}
                                  </text>
                                )}
                              </g>
                            );
                          })}
                        </svg>
                      );
                    })()}
                  </div>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                  <div className="rounded-3xl border border-line bg-ivory-surface p-6 shadow-xs">
                    <h2 className="mb-3 font-display text-lg font-semibold text-espresso">Top Products</h2>
                    {!analytics.topProducts.length ? (
                      <p className="text-sm text-muted">No completed sales yet.</p>
                    ) : (
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-line text-xs text-muted">
                          <tr><th className="py-2">Item</th><th className="py-2">Units</th><th className="py-2">Revenue</th></tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {analytics.topProducts.map((p) => (
                            <tr key={p.name}>
                              <td className="py-2.5 font-semibold text-espresso">{p.name}</td>
                              <td className="py-2.5">{p.unitsSold}</td>
                              <td className="py-2.5">{money(p.revenue)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>

                  <div className="rounded-3xl border border-line bg-ivory-surface p-6 shadow-xs">
                    <h2 className="mb-3 font-display text-lg font-semibold text-espresso">Low Stock Alerts</h2>
                    {!analytics.lowStockProducts.length ? (
                      <p className="text-sm text-muted">All items are comfortably stocked.</p>
                    ) : (
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-line text-xs text-muted">
                          <tr><th className="py-2">Item</th><th className="py-2">Stock</th><th className="py-2">Threshold</th></tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {analytics.lowStockProducts.map((p) => (
                            <tr key={p.name}>
                              <td className="py-2.5 font-semibold text-espresso">{p.name}</td>
                              <td className="py-2.5 font-bold text-[#b42318]">{p.stock}</td>
                              <td className="py-2.5">{p.lowStockThreshold}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Orders */}
            {tab === 'orders' && (
              <div className="rounded-3xl border border-line bg-ivory-surface p-6 shadow-xs">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-xl font-semibold text-espresso">Orders</h2>
                  <div className="flex items-center gap-2">
                    <select
                      id="admin-order-filter"
                      value={orderFilter}
                      onChange={(e) => {
                        setOrderFilter(e.target.value);
                        loadTab('orders', e.target.value);
                      }}
                      className="rounded-full border border-line bg-ivory px-3.5 py-1.5 text-xs font-semibold text-espresso"
                    >
                      <option value="">All statuses</option>
                      <option value="confirmed">Confirmed</option>
                      <option value="preparing">Preparing</option>
                      <option value="ready">Ready</option>
                      <option value="completed">Completed</option>
                      <option value="cancelled">Cancelled</option>
                      <option value="refunded">Refunded</option>
                    </select>
                    <button
                      type="button"
                      id="refresh-orders-btn"
                      onClick={() => loadTab('orders')}
                      className="inline-flex items-center gap-1 rounded-full bg-espresso px-3.5 py-1.5 text-xs font-semibold text-ivory"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      Refresh
                    </button>
                  </div>
                </div>

                <div id="orders-table-wrap" className="overflow-x-auto">
                  {!orders.length ? (
                    <p className="text-sm text-muted">No orders found.</p>
                  ) : (
                    <table className="w-full min-w-[700px] text-left text-sm">
                      <thead className="border-b border-line text-xs text-muted">
                        <tr>
                          <th className="py-2 pr-3">Order</th>
                          <th className="py-2 pr-3">Customer</th>
                          <th className="py-2 pr-3">Items</th>
                          <th className="py-2 pr-3">Total</th>
                          <th className="py-2 pr-3">Payment</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {orders.map((order) => (
                          <tr key={order.orderId}>
                            <td className="py-3 pr-3 font-mono text-xs">#{String(order.orderId).slice(0, 8)}</td>
                            <td className="py-3 pr-3">
                              <p className="font-semibold text-espresso">{order.pickupName}</p>
                              <p className="text-xs text-muted">{order.customerEmail || ''}</p>
                            </td>
                            <td className="py-3 pr-3 text-xs">{(order.items || []).map((i) => `${i.name} × ${i.quantity}`).join(', ')}</td>
                            <td className="py-3 pr-3 font-semibold">{money(order.total)}</td>
                            <td className="py-3 pr-3 text-xs">{order.payment?.status || 'pending'}</td>
                            <td className="py-3 pr-3"><span className="rounded-full bg-latte px-2.5 py-0.5 text-xs font-bold capitalize">{order.status}</span></td>
                            <td className="py-3">
                              <div className="flex flex-wrap gap-1.5">
                                {nextStatusMap[order.status] && (
                                  <button
                                    type="button"
                                    onClick={() => handleOrderStatus(order.orderId, nextStatusMap[order.status][0])}
                                    className="rounded-full bg-espresso px-3 py-1 text-xs font-semibold text-ivory hover:bg-caramel hover:text-espresso"
                                  >
                                    {nextStatusMap[order.status][1]}
                                  </button>
                                )}
                                {order.status !== 'refunded' && (
                                  <button
                                    type="button"
                                    onClick={() => handleRefund(order)}
                                    className="rounded-full border border-[#b42318]/30 px-3 py-1 text-xs font-semibold text-[#b42318] hover:bg-[#fdf3f2]"
                                  >
                                    Refund
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            )}

            {/* Inventory */}
            {tab === 'inventory' && (
              <div className="rounded-3xl border border-line bg-ivory-surface p-6 shadow-xs">
                <h2 className="mb-4 font-display text-xl font-semibold text-espresso">Inventory</h2>
                <div id="inventory-table-wrap" className="overflow-x-auto">
                  <table className="w-full min-w-[740px] text-left text-sm">
                    <thead className="border-b border-line text-xs text-muted">
                      <tr>
                        <th className="py-2 pr-2">Item</th>
                        <th className="py-2 pr-2">Category</th>
                        <th className="py-2 pr-2">Price (₹)</th>
                        <th className="py-2 pr-2">Regular (₹)</th>
                        <th className="py-2 pr-2">Stock</th>
                        <th className="py-2 pr-2">Low Alert</th>
                        <th className="py-2 pr-2">Active</th>
                        <th className="py-2">Save</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {products.map((prod, idx) => {
                        const patch = (fields: Partial<Product>) =>
                          setProducts((list) => list.map((p, i) => (i === idx ? { ...p, ...fields } : p)));
                        return (
                          <tr key={prod.productId || prod.id}>
                            <td className="py-2.5 pr-2 font-semibold text-espresso">{prod.name}</td>
                            <td className="py-2.5 pr-2 text-xs text-muted">{prod.category}</td>
                            <td className="py-2.5 pr-2">
                              <input type="number" value={prod.price} onChange={(e) => patch({ price: Number(e.target.value) })} className="w-20 rounded-lg border border-line px-2 py-1 text-xs" />
                            </td>
                            <td className="py-2.5 pr-2">
                              <input type="number" value={prod.regularPrice} onChange={(e) => patch({ regularPrice: Number(e.target.value) })} className="w-20 rounded-lg border border-line px-2 py-1 text-xs" />
                            </td>
                            <td className="py-2.5 pr-2">
                              <input type="number" value={prod.stock} onChange={(e) => patch({ stock: Number(e.target.value) })} className="w-16 rounded-lg border border-line px-2 py-1 text-xs" />
                            </td>
                            <td className="py-2.5 pr-2">
                              <input type="number" value={prod.lowStockThreshold ?? 5} onChange={(e) => patch({ lowStockThreshold: Number(e.target.value) })} className="w-16 rounded-lg border border-line px-2 py-1 text-xs" />
                            </td>
                            <td className="py-2.5 pr-2">
                              <input type="checkbox" checked={Boolean(prod.active)} onChange={(e) => patch({ active: e.target.checked })} />
                            </td>
                            <td className="py-2.5">
                              <button type="button" onClick={() => handleSaveProduct(prod)} className="rounded-full bg-caramel px-3 py-1 text-xs font-bold text-espresso hover:bg-caramel-hover">
                                Save
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Coupons */}
            {tab === 'coupons' && (
              <div className="grid gap-6">
                <form id="coupon-create-form" onSubmit={handleCreateCoupon} className="grid gap-3 rounded-3xl border border-line bg-ivory-surface p-6 shadow-xs sm:grid-cols-3 lg:grid-cols-7">
                  <input placeholder="CODE" required value={newCoupon.code} onChange={(e) => setNewCoupon((c) => ({ ...c, code: e.target.value }))} className="rounded-xl border border-line px-3 py-2 text-xs uppercase" />
                  <select value={newCoupon.type} onChange={(e) => setNewCoupon((c) => ({ ...c, type: e.target.value }))} className="rounded-xl border border-line px-3 py-2 text-xs">
                    <option value="percent">Percent %</option>
                    <option value="flat">Flat ₹</option>
                  </select>
                  <input type="number" placeholder="Value" required value={newCoupon.value} onChange={(e) => setNewCoupon((c) => ({ ...c, value: e.target.value }))} className="rounded-xl border border-line px-3 py-2 text-xs" />
                  <input type="number" placeholder="Min order" value={newCoupon.minOrderTotal} onChange={(e) => setNewCoupon((c) => ({ ...c, minOrderTotal: e.target.value }))} className="rounded-xl border border-line px-3 py-2 text-xs" />
                  <input type="number" placeholder="Max disc" value={newCoupon.maxDiscount} onChange={(e) => setNewCoupon((c) => ({ ...c, maxDiscount: e.target.value }))} className="rounded-xl border border-line px-3 py-2 text-xs" />
                  <input type="number" placeholder="Usage limit" value={newCoupon.usageLimit} onChange={(e) => setNewCoupon((c) => ({ ...c, usageLimit: e.target.value }))} className="rounded-xl border border-line px-3 py-2 text-xs" />
                  <button type="submit" className="rounded-full bg-espresso px-4 py-2 text-xs font-bold text-ivory hover:bg-caramel hover:text-espresso">
                    Save Coupon
                  </button>
                </form>

                <div id="coupons-table-wrap" className="overflow-x-auto rounded-3xl border border-line bg-ivory-surface p-6 shadow-xs">
                  <table className="w-full min-w-[600px] text-left text-sm">
                    <thead className="border-b border-line text-xs text-muted">
                      <tr><th className="py-2">Code</th><th className="py-2">Offer</th><th className="py-2">Min Order</th><th className="py-2">Used</th><th className="py-2">Active</th><th className="py-2">Action</th></tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {coupons.map((c) => (
                        <tr key={c.code}>
                          <td className="py-3 font-mono font-bold text-espresso">{c.code}</td>
                          <td className="py-3">{c.type === 'percent' ? `${c.value}% (max ${money(c.maxDiscount || 0)})` : money(c.value)}</td>
                          <td className="py-3">{money(c.minOrderTotal || 0)}</td>
                          <td className="py-3">{c.usedCount || 0} / {c.usageLimit || '∞'}</td>
                          <td className="py-3">{c.active ? 'Yes' : 'No'}</td>
                          <td className="py-3">
                            <button type="button" onClick={() => handleToggleCoupon(c)} className="rounded-full border border-line px-3 py-1 text-xs font-semibold hover:border-caramel">
                              {c.active ? 'Disable' : 'Enable'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Customers */}
            {tab === 'customers' && (
              <div id="customers-table-wrap" className="overflow-x-auto rounded-3xl border border-line bg-ivory-surface p-6 shadow-xs">
                <h2 className="mb-4 font-display text-xl font-semibold text-espresso">Customers</h2>
                {!customers.length ? (
                  <p className="text-sm text-muted">No customers yet.</p>
                ) : (
                  <table className="w-full min-w-[600px] text-left text-sm">
                    <thead className="border-b border-line text-xs text-muted">
                      <tr><th className="py-2">Name</th><th className="py-2">Email</th><th className="py-2">Phone</th><th className="py-2">Orders</th><th className="py-2">Loyalty Pts</th></tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {customers.map((c, i) => (
                        <tr key={c.email || c.uid || i}>
                          <td className="py-3 font-semibold text-espresso">{c.displayName || '—'}</td>
                          <td className="py-3">{c.email || '—'}</td>
                          <td className="py-3">{c.phone || '—'}</td>
                          <td className="py-3">{c.orderCount || 0}</td>
                          <td className="py-3 font-bold text-matcha">{c.loyaltyPoints || 0}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
};
