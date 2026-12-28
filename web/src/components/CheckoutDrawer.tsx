import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowLeft, CheckCircle2, ShieldCheck, Tag } from 'lucide-react';
import { apiUrl, formatPrefs, money } from '../lib/api';
import { authedFetch } from '../lib/firebase-client';
import type { DrinkCustomization, FirebaseUserLike, Order, Product } from '../lib/types';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on?: (event: string, handler: (resp: { error?: { description?: string; reason?: string } }) => void) => void;
    };
  }
}

interface AppliedCoupon {
  code: string;
  discountAmount: number;
  label?: string;
}

interface CheckoutDrawerProps {
  open: boolean;
  onClose: () => void;
  products: Product[];
  quantities: Record<string, number>;
  customizations: Record<string, DrinkCustomization>;
  user: FirebaseUserLike | null;
  loyaltyPoints: number;
  paymentMode: 'sandbox' | 'razorpay';
  razorpayKeyId: string | null;
  onOrderConfirmed: (order: Order, duplicate: boolean) => void;
  getOrCreateCheckoutKey: () => string;
  clearCheckoutKey: () => void;
  onRequireSignIn: () => Promise<void>;
}

function loadRazorpayScript(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src*="checkout.razorpay.com"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Could not load Razorpay Checkout.')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Could not load Razorpay Checkout.'));
    document.head.appendChild(script);
  });
}

export const CheckoutDrawer: React.FC<CheckoutDrawerProps> = ({
  open,
  onClose,
  products,
  quantities,
  customizations,
  user,
  loyaltyPoints,
  paymentMode,
  razorpayKeyId,
  onOrderConfirmed,
  getOrCreateCheckoutKey,
  clearCheckoutKey,
  onRequireSignIn,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [pickupName, setPickupName] = useState('');
  const [phone, setPhone] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'pickup' | 'sandbox_card' | 'razorpay'>('pickup');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<AppliedCoupon | null>(null);
  const [couponStatus, setCouponStatus] = useState<{ text: string; isError: boolean }>({ text: '', isError: false });
  const [redeemPoints, setRedeemPoints] = useState(0);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitLabel, setSubmitLabel] = useState('Place order');
  const [confirmed, setConfirmed] = useState<{ order: Order; duplicate: boolean } | null>(null);
  const paymentModalOpenRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!confirmed) {
        setError('');
        setSubmitLabel('Place order');
        if (user?.displayName && !pickupName) {
          setPickupName(user.displayName);
        }
        if (Object.values(quantities).some((q) => q > 0)) {
          getOrCreateCheckoutKey();
        }
      }
      if (!dialog.open && !paymentModalOpenRef.current) {
        dialog.showModal();
      }
    } else if (dialog.open && !paymentModalOpenRef.current) {
      dialog.close();
    }
  }, [open, user, confirmed, pickupName, quantities, getOrCreateCheckoutKey]);

  useEffect(() => {
    if (!open && confirmed) {
      setConfirmed(null);
      setCouponInput('');
      setAppliedCoupon(null);
      setCouponStatus({ text: '', isError: false });
      setRedeemPoints(0);
    }
  }, [open, confirmed]);

  const cartLines = products
    .filter((p) => (quantities[p.id] || 0) > 0)
    .map((p) => {
      const qty = quantities[p.id] || 0;
      const pref = p.category !== 'Snacks' ? customizations[p.id] : undefined;
      const surcharge = pref?.size === 'Large' ? 50 : 0;
      const unitPrice = p.price + surcharge;
      return {
        product: p,
        qty,
        pref,
        unitPrice,
        subtotal: unitPrice * qty,
        regularSubtotal: Math.max(p.regularPrice || p.price, p.price) * qty,
      };
    });

  const subtotal = cartLines.reduce((sum, l) => sum + l.subtotal, 0);
  const catalogSavings = cartLines.reduce((sum, l) => sum + Math.max(0, l.regularSubtotal - l.subtotal), 0);
  const maxRedeemable = Math.min(loyaltyPoints, Math.max(0, subtotal - (appliedCoupon?.discountAmount || 0)));
  const clampedRedeem = Math.max(0, Math.min(Math.floor(redeemPoints || 0), maxRedeemable));
  const totalDiscount = (appliedCoupon?.discountAmount || 0) + clampedRedeem;
  const finalTotal = Math.max(0, subtotal - totalDiscount);

  const handleApplyCoupon = async () => {
    const code = couponInput.trim().toUpperCase();
    if (!code) {
      setAppliedCoupon(null);
      setCouponStatus({ text: 'Enter a coupon code.', isError: true });
      return;
    }
    setCouponStatus({ text: 'Checking coupon…', isError: false });
    try {
      const res = await fetch(apiUrl('/api/coupons/validate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, subtotal }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        coupon?: { code: string; discount?: number; discountAmount?: number };
        discountAmount?: number;
      };
      if (!res.ok) {
        setAppliedCoupon(null);
        setCouponStatus({ text: data.error || 'Invalid coupon.', isError: true });
        return;
      }
      const discount = data.coupon?.discount ?? data.discountAmount ?? data.coupon?.discountAmount ?? 0;
      const appliedCode = data.coupon?.code || code;
      setAppliedCoupon({ code: appliedCode, discountAmount: discount });
      setCouponStatus({ text: `${appliedCode} applied: −${money(discount)}`, isError: false });
    } catch {
      setAppliedCoupon(null);
      setCouponStatus({ text: 'Unable to validate coupon right now.', isError: true });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (confirmed) {
      setConfirmed(null);
      onClose();
      return;
    }
    setError('');
    if (!user) {
      try {
        await onRequireSignIn();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Please sign in with Google to place an order.');
      }
      return;
    }

    const trimmedName = pickupName.trim();
    const trimmedPhone = phone.trim();
    const items = Object.entries(quantities)
      .filter(([, qty]) => qty > 0)
      .map(([productId, quantity]) => {
        const product = products.find((p) => p.id === productId);
        const pref = product?.category !== 'Snacks' ? customizations[productId] : undefined;
        return pref ? { productId, quantity, customization: pref } : { productId, quantity };
      });

    if (!items.length) {
      setError('Your cart is empty.');
      return;
    }
    if (!trimmedName) {
      setError('Please enter a pickup name.');
      return;
    }

    const idempotencyKey = getOrCreateCheckoutKey();
    setSubmitting(true);
    setSubmitLabel('Verifying prices…');

    try {
      let razorpayPayload: Record<string, string> = {};
      if (paymentMethod === 'razorpay') {
        const initRes = await authedFetch('/api/payments/create-order', {
          method: 'POST',
          body: JSON.stringify({
            items,
            couponCode: appliedCoupon?.code || '',
            redeemPoints: clampedRedeem,
          }),
        });
        const initData = (await initRes.json().catch(() => ({}))) as {
          error?: string;
          keyId?: string;
          amountPaise?: number;
          currency?: string;
          gatewayOrderId?: string;
        };
        if (!initRes.ok) throw new Error(initData.error || 'Could not initialize payment.');
        await loadRazorpayScript();

        setSubmitLabel('Waiting for payment…');
        paymentModalOpenRef.current = true;
        const dialog = dialogRef.current;
        if (dialog?.open) dialog.close();

        try {
          razorpayPayload = await new Promise<Record<string, string>>((resolve, reject) => {
            let settled = false;
            let lastFailureReason = '';
            if (!window.Razorpay) {
              reject(new Error('Razorpay Checkout failed to load.'));
              return;
            }
            const rzp = new window.Razorpay({
              key: initData.keyId || razorpayKeyId,
              amount: initData.amountPaise,
              currency: initData.currency,
              name: 'Beverage Empire',
              description: 'Cafe order',
              order_id: initData.gatewayOrderId,
              prefill: { name: trimmedName, email: user.email || '', contact: trimmedPhone },
              handler: (resp: Record<string, string>) => {
                if (settled) return;
                settled = true;
                resolve({
                  razorpayOrderId: resp.razorpay_order_id,
                  razorpayPaymentId: resp.razorpay_payment_id,
                  razorpaySignature: resp.razorpay_signature,
                });
              },
              modal: {
                ondismiss: () => {
                  if (settled) return;
                  settled = true;
                  reject(new Error(lastFailureReason || 'Payment cancelled.'));
                },
              },
            });
            if (typeof rzp.on === 'function') {
              rzp.on('payment.failed', (resp) => {
                lastFailureReason =
                  resp?.error?.description ||
                  resp?.error?.reason ||
                  'Payment failed. Please try another payment method.';
                setError(lastFailureReason);
              });
            }
            rzp.open();
          });
        } finally {
          paymentModalOpenRef.current = false;
          if (dialog && !dialog.open) dialog.showModal();
        }
        setSubmitLabel('Verifying payment…');
      }

      const res = await authedFetch('/api/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          items,
          pickupName: trimmedName,
          phone: trimmedPhone,
          paymentMethod,
          couponCode: appliedCoupon?.code || '',
          redeemPoints: clampedRedeem,
          idempotencyKey,
          ...razorpayPayload,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        order?: Order;
        duplicate?: boolean;
      };
      if (!res.ok || !payload.order) throw new Error(payload.error || 'Could not place order.');

      clearCheckoutKey();
      setConfirmed({ order: payload.order, duplicate: Boolean(payload.duplicate) });
      onOrderConfirmed(payload.order, Boolean(payload.duplicate));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete checkout.');
    } finally {
      setSubmitting(false);
      setSubmitLabel('Place order');
    }
  };

  return (
    <dialog
      ref={dialogRef}
      id="order"
      className="checkout-drawer"
      aria-labelledby="order-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!submitting) onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current && !submitting) onClose();
      }}
    >
      <motion.form
        onSubmit={handleSubmit}
        noValidate
        initial={{ x: 24, opacity: 0.9 }}
        animate={{ x: 0, opacity: 1 }}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        className="flex h-full flex-col"
      >
        <div className="flex items-start justify-between gap-4 border-b border-line bg-ivory-surface px-6 py-5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-matcha">Checkout</p>
            <h2 id="order-title" className="font-display text-2xl font-semibold text-espresso">
              {confirmed
                ? `${confirmed.duplicate ? 'Order already confirmed' : 'Order confirmed'} for ${confirmed.order.pickupName}`
                : 'Review your order'}
            </h2>
          </div>
          <button
            type="button"
            id="close-order"
            onClick={onClose}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-ivory px-3.5 py-2 text-xs font-semibold text-espresso transition hover:bg-latte-soft"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            {confirmed ? 'Done' : 'Back to cart'}
          </button>
        </div>

        <div className="grid flex-1 content-start gap-4 overflow-y-auto px-6 py-5">
          <p id="order-account" className="text-xs font-medium text-muted">
            {user ? `Signed in as ${user.email || user.displayName}` : 'Sign in with Google before placing your order.'}
          </p>

          {error && (
            <div
              id="order-error"
              role="alert"
              className="rounded-xl border border-[#b42318]/25 bg-[#fdf3f2] px-4 py-3 text-sm font-medium text-[#b42318]"
            >
              {error}
            </div>
          )}

          {confirmed ? (
            <>
              <div
                id="order-receipt"
                className="flex items-start gap-3 rounded-2xl border border-matcha/30 bg-matcha/10 px-4 py-3.5 text-sm text-espresso"
              >
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-matcha" aria-hidden="true" />
                <div>
                  <p className="font-semibold">
                    Order ID: {confirmed.order.orderId}
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    Status: {confirmed.order.status} · Payment: {confirmed.order.payment?.status || 'pending'}
                    {confirmed.duplicate ? ' (duplicate request safely ignored)' : ''}
                  </p>
                </div>
              </div>
              <ul aria-label="Order items" className="divide-y divide-line rounded-2xl border border-line bg-ivory-surface px-4">
                {confirmed.order.items.map((item) => {
                  const prefText = formatPrefs(item.customization);
                  return (
                    <li key={item.productId} className="flex items-center justify-between gap-3 py-3 text-sm">
                      <div>
                        <p className="font-semibold text-espresso">
                          {item.name} × {item.quantity}{' '}
                          <span className="font-normal text-muted">({money(item.unitPrice)} ea)</span>
                        </p>
                        {prefText && <p className="text-xs font-medium text-matcha">{prefText}</p>}
                      </div>
                      <b className="text-espresso">{money(item.subtotal)}</b>
                    </li>
                  );
                })}
              </ul>
              <p className="text-xs font-medium text-matcha">
                {confirmed.order.discountTotal > 0 ? `Verified savings ${money(confirmed.order.discountTotal)}` : 'No discounts applied'}
                {(confirmed.order.loyaltyPointsEarned || 0) > 0 ? ` · Earned +${confirmed.order.loyaltyPointsEarned} pts` : ''}
              </p>
              <strong id="order-total" className="font-display text-xl font-semibold text-espresso">
                Verified total {money(confirmed.order.total)}
              </strong>
            </>
          ) : (
            <>
              <ul aria-label="Order items" className="divide-y divide-line rounded-2xl border border-line bg-ivory-surface px-4">
                {cartLines.map(({ product, qty, pref, unitPrice, subtotal: lineTotal }) => {
                  const prefText = formatPrefs(pref);
                  return (
                    <li key={product.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                      <div>
                        <p className="font-semibold text-espresso">
                          {product.name} × {qty}{' '}
                          <span className="font-normal text-muted">({money(unitPrice)} ea)</span>
                        </p>
                        {prefText && <p className="text-xs font-medium text-matcha">{prefText}</p>}
                      </div>
                      <b className="text-espresso">{money(lineTotal)}</b>
                    </li>
                  );
                })}
              </ul>

              <p className="text-xs font-medium text-matcha">
                {totalDiscount + catalogSavings > 0
                  ? `Estimated savings ${money(totalDiscount + catalogSavings)}`
                  : 'Server verifies prices & discounts at checkout'}
              </p>
              <strong id="order-total" className="font-display text-xl font-semibold text-espresso">
                Total {money(finalTotal)}
              </strong>

              <div className="checkout-extras grid gap-3 rounded-2xl border border-line bg-latte-soft/60 p-4">
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Tag className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
                    <input
                      name="coupon"
                      type="text"
                      maxLength={24}
                      value={couponInput}
                      onChange={(e) => setCouponInput(e.target.value)}
                      placeholder="Coupon code (WELCOME10)"
                      aria-label="Coupon code"
                      className="w-full rounded-xl border border-line bg-ivory-surface py-2.5 pl-9 pr-3 text-sm text-charcoal outline-none focus:border-caramel"
                    />
                  </div>
                  <button
                    type="button"
                    id="apply-coupon-btn"
                    onClick={handleApplyCoupon}
                    className="rounded-xl bg-espresso px-4 py-2.5 text-sm font-semibold text-ivory transition hover:bg-espresso-deep"
                  >
                    Apply
                  </button>
                </div>
                {couponStatus.text && (
                  <p
                    id="coupon-status"
                    role="status"
                    className={`text-xs font-semibold ${couponStatus.isError ? 'text-[#b42318]' : 'text-matcha'}`}
                  >
                    {couponStatus.text}
                  </p>
                )}

                <label className="grid gap-1 text-xs font-semibold text-espresso">
                  Redeem loyalty points
                  <input
                    name="redeemPoints"
                    type="number"
                    min={0}
                    max={maxRedeemable}
                    step={1}
                    value={clampedRedeem}
                    onChange={(e) => setRedeemPoints(Number(e.target.value || 0))}
                    className="rounded-xl border border-line bg-ivory-surface px-3 py-2 text-sm text-charcoal outline-none focus:border-caramel"
                  />
                  <span id="redeem-hint" className="font-normal text-muted">
                    {loyaltyPoints} pts available (1 pt = ₹1 off)
                  </span>
                </label>
              </div>

              <label className="grid gap-1.5 text-xs font-semibold text-espresso">
                Payment method
                <select
                  name="paymentMethod"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as 'pickup' | 'sandbox_card' | 'razorpay')}
                  className="rounded-xl border border-line bg-ivory-surface px-3.5 py-2.5 text-sm font-medium text-charcoal outline-none focus:border-caramel"
                >
                  <option value="pickup">Pay at Pickup</option>
                  <option value="sandbox_card">Test Card Payment (Sandbox)</option>
                  {paymentMode === 'razorpay' && <option value="razorpay">Online Payment (Razorpay)</option>}
                </select>
              </label>

              <label className="grid gap-1.5 text-xs font-semibold text-espresso">
                Pickup name
                <input
                  name="pickup"
                  required
                  maxLength={60}
                  value={pickupName}
                  onChange={(e) => setPickupName(e.target.value)}
                  placeholder="Your name"
                  autoComplete="name"
                  className="rounded-xl border border-line bg-ivory-surface px-3.5 py-2.5 text-sm text-charcoal outline-none focus:border-caramel"
                />
              </label>

              <label className="grid gap-1.5 text-xs font-semibold text-espresso">
                Phone number (optional)
                <input
                  name="phone"
                  type="tel"
                  maxLength={18}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  autoComplete="tel"
                  className="rounded-xl border border-line bg-ivory-surface px-3.5 py-2.5 text-sm text-charcoal outline-none focus:border-caramel"
                />
              </label>

              <p className="flex items-center gap-1.5 text-[11px] text-muted">
                <ShieldCheck className="h-3.5 w-3.5 text-matcha" aria-hidden="true" />
                Prices, discounts, stock &amp; signatures are verified server-side.
              </p>
            </>
          )}
        </div>

        <div className="border-t border-line bg-ivory-surface px-6 py-4">
          <motion.button
            whileTap={{ scale: 0.98 }}
            type="submit"
            disabled={submitting}
            className="w-full rounded-full bg-caramel px-6 py-3.5 text-sm font-bold text-espresso shadow-sm transition hover:bg-caramel-hover disabled:opacity-60"
          >
            {confirmed ? 'Close receipt' : submitLabel}
          </motion.button>
        </div>
      </motion.form>
    </dialog>
  );
};
