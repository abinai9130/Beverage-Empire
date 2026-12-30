const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const express = require('express');
const {
  ADMIN_EMAIL,
  SEED_PRODUCTS,
  SEED_COUPONS,
  ALLOWED_TRANSITIONS,
  VALID_STATUSES,
  normalizeCouponCode,
  evaluateCoupon,
  computeLoyaltyEarned,
  verifyRazorpaySignature,
  verifyRazorpayWebhookSignature,
  validateCapturedRazorpayPayment,
  validateRazorpayRefund,
  isAdminUser,
  buildAnalytics,
} = require('./lib/commerce');

const ROOT_DIR = __dirname;
const SITE_DIR = path.join(ROOT_DIR, 'site');
const CONFIG_PATH = path.join(ROOT_DIR, 'firebase-applet-config.json');

const ALLOWED_ORIGINS = new Set([
  'https://abinai9130.github.io',
  'https://beverage-empire-dxla7iqyya-de.a.run.app',
  'https://beverage-empire-1077813548759.asia-east1.run.app',
  'http://localhost:8080',
  'http://localhost:3000',
]);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[0-9](?:[ -]?[0-9]){7,14}$/;
const IDEMPOTENCY_KEY_RE = /^[a-zA-Z0-9_-]{8,100}$/;
const SLUG_RE = /^[a-z0-9-]{1,64}$/;
const COUPON_CODE_RE = /^[A-Z0-9_-]{3,24}$/;
const VALID_CATEGORIES = new Set(['Coffee', 'Cold Coffee', 'Tea', 'Snacks']);
const REFUND_LEASE_MS = 2 * 60 * 1000; // 2-minute lock lease before a crashed claim can be reclaimed.

function createDefaultPaymentAdapter(env = process.env) {
  const keyId = (env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = (env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = (env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  const liveRazorpay = Boolean(keyId && keySecret);
  const basicAuth = liveRazorpay ? Buffer.from(`${keyId}:${keySecret}`).toString('base64') : null;

  return {
    mode: liveRazorpay ? 'razorpay' : 'sandbox',
    razorpayKeyId: liveRazorpay ? keyId : null,
    webhookConfigured: Boolean(webhookSecret),
    async createGatewayOrder({ amountInr, receipt }) {
      const amountPaise = Math.round(Number(amountInr) * 100);
      if (!Number.isFinite(amountPaise) || amountPaise < 100) {
        const err = new Error('Minimum online payment amount is ₹1 (100 paise). Choose Pay at Pickup for ₹0 orders.');
        err.statusCode = 400;
        throw err;
      }
      if (!liveRazorpay) {
        return {
          mode: 'sandbox',
          gatewayOrderId: `sbx_ord_${crypto.randomBytes(8).toString('hex')}`,
          amount: amountInr,
          amountPaise,
          currency: 'INR',
          keyId: null,
        };
      }
      const res = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: 'INR',
          receipt: String(receipt).slice(0, 40),
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(payload?.error?.description || 'Payment gateway could not create order.');
        err.statusCode = res.status === 401 ? 401 : 502;
        throw err;
      }
      return {
        mode: 'razorpay',
        gatewayOrderId: payload.id,
        amount: amountInr,
        amountPaise: payload.amount,
        currency: payload.currency || 'INR',
        keyId,
      };
    },
    verifyPayment({ razorpayOrderId, razorpayPaymentId, razorpaySignature }) {
      if (!liveRazorpay) return false;
      return verifyRazorpaySignature({
        razorpayOrderId,
        razorpayPaymentId,
        razorpaySignature,
        secret: keySecret,
      });
    },
    async fetchPayment(paymentId) {
      if (!liveRazorpay) {
        const err = new Error('Live Razorpay payment lookup is not configured.');
        err.statusCode = 400;
        throw err;
      }
      const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
        headers: { Authorization: `Basic ${basicAuth}` },
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(payload?.error?.description || 'Unable to verify payment with gateway.');
        err.statusCode = res.status === 401 ? 401 : 502;
        throw err;
      }
      return payload;
    },
    async refundPayment({ paymentId, amountInr, idempotencyKey, notes }) {
      if (!liveRazorpay) {
        return {
          refundId: `sbx_ref_${crypto.randomBytes(6).toString('hex')}`,
          status: 'processed',
          provider: 'sandbox',
          amount: amountInr,
          amountPaise: amountInr * 100,
        };
      }
      const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: amountInr * 100,
          receipt: String(idempotencyKey || paymentId).slice(0, 40),
          notes: { ...(notes || {}), idempotencyKey: String(idempotencyKey || '') },
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(payload?.error?.description || 'Payment gateway refund failed.');
        err.statusCode = res.status === 401 ? 401 : 502;
        throw err;
      }
      const check = validateRazorpayRefund({
        refund: payload,
        expectedPaymentId: paymentId,
        expectedAmountPaise: amountInr * 100,
      });
      if (!check.valid) {
        const err = new Error(check.reason);
        err.statusCode = 502;
        throw err;
      }
      return {
        refundId: payload.id,
        status: payload.status,
        provider: 'razorpay',
        amount: amountInr,
        amountPaise: Number(payload.amount),
      };
    },
    verifyWebhook({ rawBody, signature }) {
      if (!webhookSecret) return false;
      return verifyRazorpayWebhookSignature({ rawBody, signature, secret: webhookSecret });
    },
  };
}

function createApp({
  adminAuth,
  db,
  firebaseConfig,
  databaseId,
  incrementValue,
  seedProducts = SEED_PRODUCTS,
  seedCoupons = SEED_COUPONS,
  adminEmail = ADMIN_EMAIL,
  paymentAdapter = createDefaultPaymentAdapter(),
  refundLeaseMs = REFUND_LEASE_MS,
}) {
  let seedPromise = null;
  async function ensureSeeded() {
    if (!seedPromise) {
      seedPromise = (async () => {
        const prodCol = db.collection('products');
        const prodSnap = await prodCol.limit(1).get();
        if (prodSnap.empty) {
          const batch = db.batch();
          for (const product of seedProducts) {
            batch.set(prodCol.doc(product.productId), product, { merge: true });
          }
          await batch.commit();
        }
        const couponCol = db.collection('coupons');
        const couponSnap = await couponCol.limit(1).get();
        if (couponSnap.empty) {
          const batch = db.batch();
          for (const coupon of seedCoupons) {
            batch.set(couponCol.doc(coupon.code), coupon, { merge: true });
          }
          await batch.commit();
        }
      })().catch((err) => {
        seedPromise = null;
        throw err;
      });
    }
    return seedPromise;
  }

  function normalizeProduct(doc) {
    const d = doc.data();
    const stock = Number.isFinite(Number(d.stock)) ? Math.max(0, Math.round(Number(d.stock))) : 50;
    const lowStockThreshold = Number.isFinite(Number(d.lowStockThreshold))
      ? Math.max(0, Math.round(Number(d.lowStockThreshold)))
      : 10;
    return {
      productId: d.productId || doc.id,
      name: d.name,
      category: d.category,
      description: d.description,
      price: Number(d.price),
      regularPrice: Number(d.regularPrice),
      image: typeof d.image === 'string' && d.image.startsWith('/site/') ? d.image.slice('/site/'.length) : d.image,
      active: Boolean(d.active),
      sortOrder: Number(d.sortOrder || 0),
      stock,
      lowStockThreshold,
      inStock: stock > 0,
      lowStock: stock > 0 && stock <= lowStockThreshold,
    };
  }

  const CUSTOMIZATION_OPTIONS = {
    size: new Set(['Regular', 'Large']),
    sweetness: new Set(['Regular', 'Less Sugar', 'Unsweetened']),
    milk: new Set(['Whole', 'Oat', 'Almond', 'None']),
    ice: new Set(['Regular', 'Less Ice', 'No Ice']),
  };

  function normalizeCustomization(raw) {
    if (!raw || typeof raw !== 'object') return { value: null };
    const clean = {};
    for (const [field, allowed] of Object.entries(CUSTOMIZATION_OPTIONS)) {
      if (raw[field] === undefined || raw[field] === null || raw[field] === '') continue;
      const val = String(raw[field]).trim();
      if (!allowed.has(val)) {
        return { error: `Invalid ${field} option "${val}".` };
      }
      clean[field] = val;
    }
    return { value: Object.keys(clean).length ? clean : null };
  }

  function parseOrderItems(rawItems) {
    if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 25) {
      return { error: 'Order must contain between 1 and 25 distinct items.' };
    }
    const quantityMap = new Map();
    const customizationMap = new Map();
    for (const entry of rawItems) {
      const productId = typeof entry?.productId === 'string' ? entry.productId.trim() : '';
      const quantity = Number(entry?.quantity);
      if (!SLUG_RE.test(productId)) {
        return { error: 'Invalid product identifier.' };
      }
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
        return { error: `Invalid quantity for "${productId}". Must be an integer from 1 to 99.` };
      }
      const nextQty = (quantityMap.get(productId) || 0) + quantity;
      if (nextQty > 99) {
        return { error: `Maximum quantity of 99 exceeded for "${productId}".` };
      }
      quantityMap.set(productId, nextQty);
      if (entry?.customization !== undefined) {
        const custRes = normalizeCustomization(entry.customization);
        if (custRes.error) return { error: custRes.error };
        if (custRes.value) customizationMap.set(productId, custRes.value);
      }
    }
    return { quantityMap, customizationMap };
  }

  async function computePricingInTx(tx, { quantityMap, customizationMap = new Map(), couponCode, redeemPoints, customerData }) {
    const productIds = [...quantityMap.keys()];
    const productRefs = productIds.map((id) => db.collection('products').doc(id));
    const productDocs = await tx.getAll(...productRefs);

    const pricedItems = [];
    const stockUpdates = [];
    let regularTotal = 0;
    let subtotal = 0;
    let itemDiscount = 0;

    for (let i = 0; i < productIds.length; i++) {
      const pid = productIds[i];
      const snap = productDocs[i];
      if (!snap.exists) {
        const err = new Error(`Menu item "${pid}" was not found.`);
        err.statusCode = 400;
        throw err;
      }
      const product = normalizeProduct(snap);
      if (!product.active) {
        const err = new Error(`"${product.name || pid}" is currently unavailable.`);
        err.statusCode = 400;
        throw err;
      }
      const qty = quantityMap.get(pid);
      if (product.stock < qty) {
        const err = new Error(
          product.stock === 0
            ? `"${product.name}" is currently out of stock.`
            : `Only ${product.stock} left in stock for "${product.name}".`
        );
        err.statusCode = 409;
        throw err;
      }

      const cust = product.category !== 'Snacks' ? customizationMap.get(pid) || null : null;
      const sizeSurcharge = cust?.size === 'Large' ? 50 : 0;
      const unitPrice = Math.round(product.price) + sizeSurcharge;
      const unitRegularPrice = Math.round(Math.max(product.regularPrice, product.price)) + sizeSurcharge;
      const lineSubtotal = unitPrice * qty;
      const lineRegular = unitRegularPrice * qty;
      const lineDiscount = lineRegular - lineSubtotal;

      regularTotal += lineRegular;
      subtotal += lineSubtotal;
      itemDiscount += lineDiscount;

      const pricedItem = {
        productId: pid,
        name: product.name,
        category: product.category,
        quantity: qty,
        unitPrice,
        unitRegularPrice,
        subtotal: lineSubtotal,
        discount: lineDiscount,
      };
      if (cust) pricedItem.customization = cust;
      pricedItems.push(pricedItem);
      stockUpdates.push({ ref: productRefs[i], nextStock: product.stock - qty });
    }

    let appliedCoupon = null;
    let couponDiscount = 0;
    let couponRef = null;
    const normalizedCode = normalizeCouponCode(couponCode);
    if (normalizedCode) {
      if (!COUPON_CODE_RE.test(normalizedCode)) {
        const err = new Error('Invalid coupon code format.');
        err.statusCode = 400;
        throw err;
      }
      couponRef = db.collection('coupons').doc(normalizedCode);
      const couponDoc = await tx.get(couponRef);
      const check = evaluateCoupon(couponDoc.exists ? couponDoc.data() : null, subtotal);
      if (!check.valid) {
        const err = new Error(check.reason);
        err.statusCode = 400;
        throw err;
      }
      appliedCoupon = couponDoc.data();
      couponDiscount = check.discount;
    }

    const afterCoupon = Math.max(0, subtotal - couponDiscount);
    const availablePoints = Math.max(0, Math.floor(Number(customerData?.loyaltyPoints || 0)));
    const requestedPoints = Math.floor(Number(redeemPoints || 0));
    if (requestedPoints < 0 || !Number.isFinite(requestedPoints)) {
      const err = new Error('Loyalty points to redeem must be a non-negative integer.');
      err.statusCode = 400;
      throw err;
    }
    if (requestedPoints > availablePoints) {
      const err = new Error(`You have ${availablePoints} loyalty points available.`);
      err.statusCode = 400;
      throw err;
    }
    const loyaltyPointsRedeemed = Math.min(requestedPoints, afterCoupon);
    const loyaltyDiscount = loyaltyPointsRedeemed;
    const total = Math.max(0, afterCoupon - loyaltyDiscount);
    const discountTotal = itemDiscount + couponDiscount + loyaltyDiscount;
    const loyaltyPointsEarned = computeLoyaltyEarned(total);

    return {
      pricedItems,
      stockUpdates,
      couponRef,
      appliedCoupon,
      regularTotal,
      subtotal,
      itemDiscount,
      couponCode: appliedCoupon ? appliedCoupon.code : null,
      couponDiscount,
      loyaltyPointsRedeemed,
      loyaltyDiscount,
      loyaltyPointsEarned,
      discountTotal,
      total,
      availablePoints,
    };
  }

  async function restockAndReverseRewards(tx, order, { actorUid, reason, nextStatus, restock = true, refundObj = null }) {
    const now = new Date().toISOString();
    const orderRef = db.collection('orders').doc(order.orderId);
    const customerRef = db.collection('customers').doc(order.ownerId);

    const customerDoc = await tx.get(customerRef);
    const shouldRestock = restock && !order.stockRestored;

    let productSnaps = [];
    if (shouldRestock) {
      const refs = (order.items || []).map((item) => db.collection('products').doc(item.productId));
      if (refs.length > 0) productSnaps = await tx.getAll(...refs);
    }

    let couponDoc = null;
    if (order.couponCode && !order.couponRestored) {
      couponDoc = await tx.get(db.collection('coupons').doc(order.couponCode));
    }

    if (shouldRestock) {
      for (let i = 0; i < (order.items || []).length; i++) {
        const snap = productSnaps[i];
        if (!snap || !snap.exists) continue;
        const currStock = Math.max(0, Math.round(Number(snap.data().stock || 0)));
        const ref = db.collection('products').doc(order.items[i].productId);
        tx.set(ref, { stock: currStock + Number(order.items[i].quantity || 0) }, { merge: true });
      }
    }

    if (couponDoc && couponDoc.exists && !order.couponRestored) {
      const nextUsed = Math.max(0, Number(couponDoc.data().usedCount || 0) - 1);
      tx.set(db.collection('coupons').doc(order.couponCode), { usedCount: nextUsed }, { merge: true });
    }

    if (customerDoc.exists && !order.loyaltyReversed) {
      const currPts = Math.max(0, Math.floor(Number(customerDoc.data().loyaltyPoints || 0)));
      const earned = Math.floor(Number(order.loyaltyPointsEarned || 0));
      const redeemed = Math.floor(Number(order.loyaltyPointsRedeemed || 0));
      const adjusted = Math.max(0, currPts - earned + redeemed);
      tx.set(customerRef, { loyaltyPoints: adjusted, updatedAt: now }, { merge: true });
    }

    const history = Array.isArray(order.statusHistory) ? [...order.statusHistory] : [];
    history.push({ status: nextStatus, at: now, by: actorUid, note: reason || nextStatus });

    const nextPayment = {
      ...(order.payment || {}),
      status: refundObj
        ? 'refunded'
        : order.payment?.status === 'pending_pickup'
          ? 'not_charged'
          : order.payment?.status || 'not_charged',
    };

    const updated = {
      ...order,
      status: nextStatus,
      statusHistory: history,
      payment: nextPayment,
      refund: refundObj || order.refund || null,
      stockRestored: Boolean(order.stockRestored || shouldRestock),
      couponRestored: Boolean(order.couponRestored || (couponDoc && couponDoc.exists)),
      loyaltyReversed: true,
      updatedAt: now,
    };

    tx.set(orderRef, updated);
    return updated;
  }

  // Atomic claim -> external gateway refund -> atomic finalize / fail-safe lock release.
  // Guarantees at most ONE refund call runs concurrently across /cancel and /refund routes.
  async function executeProtectedRefundOrCancel({
    orderId,
    actorUid,
    actorIsAdmin,
    mode, // 'cancel' | 'refund'
    reason,
    restock = true,
    idempotencyKey = '',
  }) {
    const orderRef = db.collection('orders').doc(orderId);
    const claimToken = crypto.randomBytes(12).toString('hex');
    const resolvedKey = IDEMPOTENCY_KEY_RE.test(idempotencyKey)
      ? idempotencyKey
      : `ref_${orderId.slice(0, 24)}`;

    // Phase 1: Atomically validate and claim exclusive refund/cancel lock.
    const claim = await db.runTransaction(async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists) {
        const err = new Error('Order not found.');
        err.statusCode = 404;
        throw err;
      }
      const curr = snap.data();

      if (mode === 'cancel' && curr.ownerId !== actorUid && !actorIsAdmin) {
        const err = new Error('You cannot cancel another customer’s order.');
        err.statusCode = 403;
        throw err;
      }

      // Idempotent replay: same completed refund/cancel returns 200 duplicate without calling gateway again.
      if (
        (curr.status === 'refunded' || curr.status === 'cancelled') &&
        curr.refund?.state === 'completed' &&
        curr.refund?.idempotencyKey === resolvedKey
      ) {
        return { duplicate: true, order: curr };
      }

      if (curr.status === 'refunded') {
        const err = new Error('Order has already been refunded.');
        err.statusCode = 409;
        throw err;
      }
      if (mode === 'cancel' && curr.status === 'cancelled') {
        const err = new Error('Order is already cancelled.');
        err.statusCode = 409;
        throw err;
      }
      if (mode === 'cancel' && !actorIsAdmin && curr.status !== 'confirmed') {
        const err = new Error('Orders can only be cancelled by customers before preparation begins.');
        err.statusCode = 409;
        throw err;
      }

      // Block concurrent refund/cancel attempts while an active lease exists.
      if (curr.refund?.state === 'in_progress') {
        const startedMs = Date.parse(curr.refund.startedAt || '');
        const ageMs = Number.isFinite(startedMs) ? Date.now() - startedMs : 0;
        if (ageMs < refundLeaseMs) {
          const err = new Error('A refund is already in progress for this order. Please wait and retry.');
          err.statusCode = 409;
          throw err;
        }
      }

      const needsGatewayRefund =
        (mode === 'refund' && Number(curr.total || 0) > 0 && curr.payment?.status === 'paid') ||
        (mode === 'cancel' && curr.payment?.status === 'paid' && Number(curr.total || 0) > 0);

      // Pure unpaid cancel can finalize atomically inside this single transaction!
      if (!needsGatewayRefund && mode === 'cancel') {
        const finalized = await restockAndReverseRewards(tx, curr, {
          actorUid,
          reason,
          nextStatus: 'cancelled',
          restock,
          refundObj: {
            state: 'completed',
            status: 'not_charged',
            provider: curr.payment?.provider || 'pickup',
            amount: 0,
            idempotencyKey: resolvedKey,
            reason,
            by: actorUid,
            at: new Date().toISOString(),
          },
        });
        return { done: true, order: finalized };
      }

      // Admin refund of an unpaid pickup order marks refunded atomically without calling Razorpay.
      if (!needsGatewayRefund && mode === 'refund') {
        const finalized = await restockAndReverseRewards(tx, curr, {
          actorUid,
          reason,
          nextStatus: 'refunded',
          restock,
          refundObj: {
            state: 'completed',
            status: 'not_charged',
            provider: curr.payment?.provider || 'pickup',
            amount: 0,
            idempotencyKey: resolvedKey,
            reason,
            by: actorUid,
            at: new Date().toISOString(),
          },
        });
        return { done: true, order: finalized };
      }

      const now = new Date().toISOString();
      const attemptCount = Number(curr.refund?.attemptCount || 0) + 1;
      tx.set(
        orderRef,
        {
          refund: {
            state: 'in_progress',
            claimToken,
            idempotencyKey: resolvedKey,
            startedAt: now,
            startedBy: actorUid,
            amount: Number(curr.total || 0),
            reason,
            attemptCount,
          },
          updatedAt: now,
        },
        { merge: true }
      );

      return { done: false, order: curr, attemptCount };
    });

    if (claim.duplicate) {
      return { order: claim.order, duplicate: true };
    }
    if (claim.done) {
      return { order: claim.order, duplicate: false };
    }

    // Phase 2: Call payment gateway OUTSIDE the DB transaction while holding exclusive lease.
    let gwRefund;
    try {
      gwRefund = await paymentAdapter.refundPayment({
        paymentId: claim.order.payment?.paymentId || claim.order.orderId,
        amountInr: Number(claim.order.total || 0),
        idempotencyKey: resolvedKey,
        notes: { orderId, reason },
      });
    } catch (gatewayErr) {
      // Phase 2b: Release lock safely only if we still own the claimToken.
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(orderRef);
        if (!snap.exists) return;
        const curr = snap.data();
        if (curr.refund?.claimToken !== claimToken) return;
        const now = new Date().toISOString();
        tx.set(
          orderRef,
          {
            refund: {
              state: 'failed',
              claimToken: null,
              idempotencyKey: resolvedKey,
              lastError: String(gatewayErr.message || 'Refund failed'),
              failedAt: now,
              attemptCount: claim.attemptCount,
              reason,
              amount: Number(curr.total || 0),
            },
            updatedAt: now,
          },
          { merge: true }
        );
      });
      throw gatewayErr;
    }

    // Phase 3: Finalize order state, restock, and reverse rewards atomically.
    const finalized = await db.runTransaction(async (tx) => {
      const snap = await tx.get(orderRef);
      const curr = snap.data();
      if (curr.status === 'refunded' && curr.refund?.state === 'completed') {
        return curr;
      }
      const refundObj = {
        ...gwRefund,
        state: 'completed',
        claimToken: null,
        idempotencyKey: resolvedKey,
        attemptCount: claim.attemptCount,
        reason,
        by: actorUid,
        at: new Date().toISOString(),
      };
      return restockAndReverseRewards(tx, curr, {
        actorUid,
        reason,
        nextStatus: 'refunded',
        restock,
        refundObj,
      });
    });

    return { order: finalized, duplicate: false };
  }

  const app = express();
  app.disable('x-powered-by');

  // Security headers + CORS allowlist.
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');

    const origin = req.headers.origin;
    if (origin && ALLOWED_ORIGINS.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key');
    }

    if (req.method === 'OPTIONS') {
      if (origin && ALLOWED_ORIGINS.has(origin)) {
        return res.status(204).end();
      }
      return res.status(403).end();
    }

    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    return next();
  });

  // ---- Razorpay Webhook (MUST mount express.raw BEFORE express.json for byte-exact HMAC) ----
  app.post('/api/webhooks/razorpay', express.raw({ type: 'application/json', limit: '256kb' }), async (req, res) => {
    const rawBody = req.body;
    const signature = String(req.headers['x-razorpay-signature'] || '').trim();
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      return res.status(400).json({ error: 'Empty webhook body.' });
    }
    if (!paymentAdapter.webhookConfigured) {
      return res.status(503).json({ error: 'Webhook secret is not configured.' });
    }
    if (!paymentAdapter.verifyWebhook({ rawBody, signature })) {
      return res.status(400).json({ error: 'Invalid webhook signature.' });
    }

    let event;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).json({ error: 'Malformed webhook JSON.' });
    }

    const eventId = String(req.headers['x-razorpay-event-id'] || crypto.createHash('sha256').update(rawBody).digest('hex')).slice(0, 80);
    const eventType = String(event?.event || '');
    const eventRef = db.collection('webhookEvents').doc(eventId);

    try {
      const outcome = await db.runTransaction(async (tx) => {
        // Firestore requires ALL reads to execute before ANY writes in a transaction.
        const seen = await tx.get(eventRef);
        if (seen.exists) {
          return { duplicate: true };
        }

        let orderRef = null;
        let orderSnap = null;
        let refundEntity = null;
        let intentRef = null;
        let intentSnap = null;
        let paymentEntity = null;

        if (eventType === 'refund.processed' || eventType === 'refund.failed') {
          refundEntity = event?.payload?.refund?.entity || {};
          const orderId = String(refundEntity?.notes?.orderId || '').trim();
          if (orderId && orderId.length <= 128 && !orderId.includes('/')) {
            orderRef = db.collection('orders').doc(orderId);
            orderSnap = await tx.get(orderRef);
          }
        } else if (eventType === 'payment.captured' || eventType === 'payment.failed') {
          paymentEntity = event?.payload?.payment?.entity || {};
          const gatewayOrderId = String(paymentEntity?.order_id || '').trim();
          if (gatewayOrderId && gatewayOrderId.length <= 128 && !gatewayOrderId.includes('/')) {
            intentRef = db.collection('paymentIntents').doc(gatewayOrderId);
            intentSnap = await tx.get(intentRef);
          }
        }

        // All writes execute strictly after all reads complete.
        const now = new Date().toISOString();
        tx.set(eventRef, { eventId, eventType, receivedAt: now });

        if (orderRef && orderSnap && orderSnap.exists) {
          const curr = orderSnap.data();
          const alreadyCompleted = curr.refund?.state === 'completed' || curr.payment?.status === 'refunded';
          if (!(eventType === 'refund.failed' && alreadyCompleted)) {
            const nextState = eventType === 'refund.processed' ? 'completed' : 'failed';
            tx.set(
              orderRef,
              {
                refund: {
                  ...(curr.refund || {}),
                  refundId: refundEntity.id || curr.refund?.refundId || null,
                  status: refundEntity.status || (eventType === 'refund.processed' ? 'processed' : 'failed'),
                  state: nextState,
                  webhookUpdatedAt: now,
                },
                payment:
                  eventType === 'refund.processed'
                    ? { ...(curr.payment || {}), status: 'refunded' }
                    : curr.payment,
                updatedAt: now,
              },
              { merge: true }
            );
          }
        }

        if (intentRef && intentSnap && intentSnap.exists) {
          tx.set(
            intentRef,
            {
              gatewayPaymentId: paymentEntity.id || null,
              gatewayStatus: paymentEntity.status || eventType,
              webhookUpdatedAt: now,
            },
            { merge: true }
          );
        }

        return { duplicate: false };
      });

      return res.json({ ok: true, ...outcome });
    } catch (err) {
      console.error('POST /api/webhooks/razorpay failed:', err);
      return res.status(500).json({ error: 'Unable to process webhook.' });
    }
  });

  app.use(express.json({ limit: '64kb' }));

  async function requireAuth(req, res, next) {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Authentication required. Please sign in with Google.' });
    }
    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      return res.status(401).json({ error: 'Missing authentication token.' });
    }
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      if (!decoded || !decoded.uid) {
        return res.status(401).json({ error: 'Invalid authentication token.' });
      }
      req.user = decoded;
      return next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
    }
  }

  function requireAdmin(req, res, next) {
    if (!isAdminUser(req.user, adminEmail)) {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    return next();
  }

  // ---- Public & Config Routes ----
  app.get('/api/health', (req, res) => res.json({ ok: true }));

  app.get('/api/config', (req, res) => {
    res.json({
      apiKey: firebaseConfig.apiKey,
      authDomain: firebaseConfig.authDomain,
      projectId: firebaseConfig.projectId,
      storageBucket: firebaseConfig.storageBucket,
      messagingSenderId: firebaseConfig.messagingSenderId,
      appId: firebaseConfig.appId,
      firestoreDatabaseId: databaseId,
      paymentMode: paymentAdapter.mode,
      razorpayKeyId: paymentAdapter.razorpayKeyId,
    });
  });

  app.get('/api/me', requireAuth, (req, res) => {
    res.json({
      uid: req.user.uid,
      email: req.user.email || '',
      displayName: req.user.name || '',
      isAdmin: isAdminUser(req.user, adminEmail),
    });
  });

  app.get('/api/products', async (req, res) => {
    try {
      await ensureSeeded();
      const snap = await db.collection('products').where('active', '==', true).get();
      const products = snap.docs
        .map(normalizeProduct)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      return res.json({ products });
    } catch (err) {
      console.error('GET /api/products failed:', err);
      return res.status(500).json({ error: 'Unable to load menu items right now.' });
    }
  });

  // ---- Coupons Validation ----
  app.post('/api/coupons/validate', async (req, res) => {
    const code = normalizeCouponCode(req.body?.code);
    const subtotal = Number(req.body?.subtotal || 0);
    if (!COUPON_CODE_RE.test(code)) {
      return res.status(400).json({ error: 'Please enter a valid coupon code.' });
    }
    if (!Number.isFinite(subtotal) || subtotal < 0) {
      return res.status(400).json({ error: 'Invalid subtotal.' });
    }
    try {
      await ensureSeeded();
      const doc = await db.collection('coupons').doc(code).get();
      const check = evaluateCoupon(doc.exists ? doc.data() : null, subtotal);
      if (!check.valid) {
        return res.status(400).json({ error: check.reason });
      }
      const c = doc.data();
      return res.json({
        coupon: {
          code: c.code,
          description: c.description,
          type: c.type,
          value: c.value,
          maxDiscount: c.maxDiscount || 0,
          minOrderTotal: c.minOrderTotal || 0,
          discount: check.discount,
        },
      });
    } catch (err) {
      console.error('POST /api/coupons/validate failed:', err);
      return res.status(500).json({ error: 'Unable to validate coupon right now.' });
    }
  });

  // ---- Customer Profile ----
  app.get('/api/customer', requireAuth, async (req, res) => {
    try {
      const ref = db.collection('customers').doc(req.user.uid);
      const doc = await ref.get();
      if (!doc.exists) {
        return res.json({
          customer: {
            ownerId: req.user.uid,
            displayName: (req.user.name || '').slice(0, 60),
            email: req.user.email || '',
            phone: '',
            orderCount: 0,
            loyaltyPoints: 0,
            lastOrderAt: null,
          },
        });
      }
      const data = doc.data();
      return res.json({
        customer: {
          ...data,
          loyaltyPoints: Math.max(0, Math.floor(Number(data.loyaltyPoints || 0))),
        },
      });
    } catch (err) {
      console.error('GET /api/customer failed:', err);
      return res.status(500).json({ error: 'Unable to load account details.' });
    }
  });

  app.put('/api/customer', requireAuth, async (req, res) => {
    const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';

    if (!displayName || displayName.length > 60 || /[\r\n\t\x00-\x1f]/.test(displayName)) {
      return res.status(400).json({ error: 'Display name must be a single line between 1 and 60 characters.' });
    }
    if (phone && (phone.length > 18 || !PHONE_RE.test(phone))) {
      return res.status(400).json({ error: 'Please enter a valid phone number or leave it blank.' });
    }

    try {
      const ref = db.collection('customers').doc(req.user.uid);
      const now = new Date().toISOString();
      await db.runTransaction(async (tx) => {
        const existing = await tx.get(ref);
        const data = {
          ownerId: req.user.uid,
          displayName,
          email: req.user.email || '',
          phone,
          updatedAt: now,
        };
        if (!existing.exists) {
          data.orderCount = 0;
          data.loyaltyPoints = 0;
        }
        tx.set(ref, data, { merge: true });
      });
      const updated = await ref.get();
      return res.json({ customer: updated.data() });
    } catch (err) {
      console.error('PUT /api/customer failed:', err);
      return res.status(500).json({ error: 'Unable to update account details.' });
    }
  });

  // ---- Payment Gateway Order Creation (persists paymentIntent for anti-replay binding) ----
  app.post('/api/payments/create-order', requireAuth, async (req, res) => {
    const parsed = parseOrderItems(req.body?.items);
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    try {
      await ensureSeeded();
      const customerRef = db.collection('customers').doc(req.user.uid);
      const pricing = await db.runTransaction(async (tx) => {
        const customerDoc = await tx.get(customerRef);
        return computePricingInTx(tx, {
          quantityMap: parsed.quantityMap,
          customizationMap: parsed.customizationMap,
          couponCode: req.body?.couponCode || '',
          redeemPoints: req.body?.redeemPoints || 0,
          customerData: customerDoc.exists ? customerDoc.data() : {},
        });
      });

      if (Math.round(Number(pricing.total) * 100) < 100) {
        return res.status(400).json({
          error: 'Minimum online payment amount is ₹1 (100 paise). Choose Pay at Pickup for ₹0 orders.',
        });
      }

      const gatewayOrder = await paymentAdapter.createGatewayOrder({
        amountInr: pricing.total,
        receipt: `be_${req.user.uid.slice(0, 8)}_${Date.now()}`,
      });

      await db.collection('paymentIntents').doc(gatewayOrder.gatewayOrderId).set({
        gatewayOrderId: gatewayOrder.gatewayOrderId,
        ownerId: req.user.uid,
        amount: pricing.total,
        amountPaise: pricing.total * 100,
        currency: 'INR',
        mode: gatewayOrder.mode,
        status: 'created',
        createdAt: new Date().toISOString(),
      });

      return res.json({
        ...gatewayOrder,
        pricing: {
          subtotal: pricing.subtotal,
          itemDiscount: pricing.itemDiscount,
          couponCode: pricing.couponCode,
          couponDiscount: pricing.couponDiscount,
          loyaltyPointsRedeemed: pricing.loyaltyPointsRedeemed,
          loyaltyDiscount: pricing.loyaltyDiscount,
          loyaltyPointsEarned: pricing.loyaltyPointsEarned,
          total: pricing.total,
        },
      });
    } catch (err) {
      if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
      console.error('POST /api/payments/create-order failed:', err);
      return res.status(500).json({ error: 'Unable to initialize payment.' });
    }
  });

  // ---- Orders (Customer) ----
  app.get('/api/orders', requireAuth, async (req, res) => {
    try {
      const snap = await db.collection('orders').where('ownerId', '==', req.user.uid).get();
      const orders = snap.docs
        .map((doc) => doc.data())
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
        .slice(0, 25);
      return res.json({ orders });
    } catch (err) {
      console.error('GET /api/orders failed:', err);
      return res.status(500).json({ error: 'Unable to load order history.' });
    }
  });

  app.post('/api/orders', requireAuth, async (req, res) => {
    const parsed = parseOrderItems(req.body?.items);
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    const pickupName = typeof req.body?.pickupName === 'string' ? req.body.pickupName.trim() : '';
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    const paymentMethod = typeof req.body?.paymentMethod === 'string' ? req.body.paymentMethod : 'pickup';

    const rawKey = (req.headers['idempotency-key'] || req.body?.idempotencyKey || '').toString().trim();
    if (!IDEMPOTENCY_KEY_RE.test(rawKey)) {
      return res.status(400).json({
        error: 'A valid Idempotency-Key (8-100 alphanumeric, underscore, or hyphen characters) is required.',
      });
    }
    if (!pickupName || pickupName.length > 60 || /[\r\n\t\x00-\x1f]/.test(pickupName)) {
      return res.status(400).json({ error: 'Pickup name must be a single line between 1 and 60 characters.' });
    }
    if (phone && (phone.length > 18 || !PHONE_RE.test(phone))) {
      return res.status(400).json({ error: 'Please enter a valid contact phone number or leave it blank.' });
    }
    if (!['pickup', 'sandbox_card', 'razorpay'].includes(paymentMethod)) {
      return res.status(400).json({ error: 'Unsupported payment method.' });
    }

    const orderId = crypto
      .createHash('sha256')
      .update(`${req.user.uid}:${rawKey}`)
      .digest('hex')
      .slice(0, 32);

    try {
      await ensureSeeded();
      const orderRef = db.collection('orders').doc(orderId);
      const customerRef = db.collection('customers').doc(req.user.uid);
      const cartRef = db.collection('carts').doc(req.user.uid);

      // Early idempotency check before external Razorpay fetchPayment call.
      const preSnap = await orderRef.get();
      if (preSnap.exists) {
        const preData = preSnap.data();
        if (preData.ownerId !== req.user.uid) {
          return res.status(409).json({ error: 'Idempotency key conflict.' });
        }
        return res.status(200).json({ order: preData, duplicate: true });
      }

      // Live Razorpay signature + gateway capture lookup OUTSIDE transaction.
      let verifiedGatewayPayment = null;
      if (paymentMethod === 'razorpay') {
        if (paymentAdapter.mode !== 'razorpay') {
          return res.status(400).json({ error: 'Live Razorpay payment gateway is not configured on this server.' });
        }
        const razorpayOrderId = String(req.body?.razorpayOrderId || '').trim();
        const razorpayPaymentId = String(req.body?.razorpayPaymentId || '').trim();
        const razorpaySignature = String(req.body?.razorpaySignature || '').trim();
        if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
          return res.status(400).json({ error: 'Incomplete Razorpay payment verification fields.' });
        }
        const sigOk = paymentAdapter.verifyPayment({ razorpayOrderId, razorpayPaymentId, razorpaySignature });
        if (!sigOk) {
          return res.status(400).json({ error: 'Payment signature verification failed.' });
        }
        verifiedGatewayPayment = await paymentAdapter.fetchPayment(razorpayPaymentId);
      }

      const result = await db.runTransaction(async (tx) => {
        const existingOrder = await tx.get(orderRef);
        if (existingOrder.exists) {
          const data = existingOrder.data();
          if (data.ownerId !== req.user.uid) {
            const err = new Error('Idempotency key conflict.');
            err.statusCode = 409;
            throw err;
          }
          return { order: data, duplicate: true };
        }

        const customerDoc = await tx.get(customerRef);
        const customerData = customerDoc.exists ? customerDoc.data() : {};

        const pricing = await computePricingInTx(tx, {
          quantityMap: parsed.quantityMap,
          customizationMap: parsed.customizationMap,
          couponCode: req.body?.couponCode || '',
          redeemPoints: req.body?.redeemPoints || 0,
          customerData,
        });

        const now = new Date().toISOString();
        let paymentInfo;
        if (paymentMethod === 'razorpay') {
          const razorpayOrderId = String(req.body.razorpayOrderId).trim();
          const razorpayPaymentId = String(req.body.razorpayPaymentId).trim();

          // Bind strictly to server-created paymentIntent & prevent replay across orders/users.
          const intentRef = db.collection('paymentIntents').doc(razorpayOrderId);
          const usedPayRef = db.collection('usedPayments').doc(razorpayPaymentId);
          const [intentSnap, usedPaySnap] = await tx.getAll(intentRef, usedPayRef);

          if (!intentSnap.exists) {
            const err = new Error('Payment order was not created by this server.');
            err.statusCode = 400;
            throw err;
          }
          const intent = intentSnap.data();
          if (intent.ownerId !== req.user.uid) {
            const err = new Error('Payment order belongs to a different account.');
            err.statusCode = 403;
            throw err;
          }
          if (intent.status === 'consumed' || usedPaySnap.exists) {
            const err = new Error('This payment has already been used for another order.');
            err.statusCode = 409;
            throw err;
          }
          if (Number(intent.amountPaise) !== pricing.total * 100) {
            const err = new Error('Order total changed after payment creation. Please retry checkout.');
            err.statusCode = 409;
            throw err;
          }

          const liveCheck = validateCapturedRazorpayPayment({
            payment: verifiedGatewayPayment,
            expectedOrderId: razorpayOrderId,
            expectedAmountPaise: pricing.total * 100,
            expectedCurrency: 'INR',
          });
          if (!liveCheck.valid) {
            const err = new Error(liveCheck.reason);
            err.statusCode = 400;
            throw err;
          }

          tx.set(intentRef, { status: 'consumed', consumedByOrderId: orderId, consumedPaymentId: razorpayPaymentId, consumedAt: now }, { merge: true });
          tx.set(usedPayRef, { paymentId: razorpayPaymentId, orderId, ownerId: req.user.uid, amountPaise: pricing.total * 100, usedAt: now });

          paymentInfo = {
            method: 'razorpay',
            provider: 'razorpay',
            status: 'paid',
            amount: pricing.total,
            orderId: razorpayOrderId,
            paymentId: razorpayPaymentId,
            verifiedAt: now,
          };
        } else if (paymentMethod === 'sandbox_card') {
          paymentInfo = {
            method: 'sandbox_card',
            provider: 'sandbox',
            status: 'paid',
            amount: pricing.total,
            paymentId: `sbx_pay_${crypto.randomBytes(6).toString('hex')}`,
            verifiedAt: now,
          };
        } else {
          paymentInfo = {
            method: 'pickup',
            provider: 'pickup',
            status: pricing.total === 0 ? 'paid' : 'pending_pickup',
            amount: pricing.total,
            paymentId: null,
            verifiedAt: null,
          };
        }

        const record = {
          orderId,
          ownerId: req.user.uid,
          customerEmail: req.user.email || '',
          pickupName,
          items: pricing.pricedItems,
          regularTotal: pricing.regularTotal,
          subtotal: pricing.subtotal,
          itemDiscount: pricing.itemDiscount,
          couponCode: pricing.couponCode,
          couponDiscount: pricing.couponDiscount,
          loyaltyPointsRedeemed: pricing.loyaltyPointsRedeemed,
          loyaltyDiscount: pricing.loyaltyDiscount,
          loyaltyPointsEarned: pricing.loyaltyPointsEarned,
          discountTotal: pricing.discountTotal,
          total: pricing.total,
          currency: 'INR',
          status: 'confirmed',
          statusHistory: [{ status: 'confirmed', at: now, by: req.user.uid, note: 'Order placed' }],
          payment: paymentInfo,
          refund: null,
          stockRestored: false,
          createdAt: now,
          updatedAt: now,
        };

        for (const u of pricing.stockUpdates) {
          tx.set(u.ref, { stock: u.nextStock }, { merge: true });
        }
        if (pricing.couponRef) {
          tx.set(pricing.couponRef, { usedCount: incrementValue(1) }, { merge: true });
        }
        tx.set(orderRef, record);

        const pointsDelta = pricing.loyaltyPointsEarned - pricing.loyaltyPointsRedeemed;
        const customerUpdate = {
          ownerId: req.user.uid,
          displayName: pickupName,
          email: req.user.email || '',
          lastOrderAt: now,
          updatedAt: now,
          orderCount: customerDoc.exists ? incrementValue(1) : 1,
          loyaltyPoints: customerDoc.exists
            ? Math.max(0, pricing.availablePoints + pointsDelta)
            : Math.max(0, pointsDelta),
        };
        if (phone) customerUpdate.phone = phone;
        tx.set(customerRef, customerUpdate, { merge: true });

        tx.set(cartRef, { ownerId: req.user.uid, items: {}, updatedAt: now });

        return { order: record, duplicate: false };
      });

      return res.status(result.duplicate ? 200 : 201).json(result);
    } catch (err) {
      if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
      console.error('POST /api/orders failed:', err);
      return res.status(500).json({ error: 'Unable to process order right now. Please try again.' });
    }
  });

  app.post('/api/orders/:orderId/cancel', requireAuth, async (req, res) => {
    const orderId = String(req.params.orderId || '').trim();
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 140) : 'Cancelled by customer';
    const idempotencyKey = (req.headers['idempotency-key'] || req.body?.idempotencyKey || '').toString().trim();
    if (!orderId) return res.status(400).json({ error: 'Order ID is required.' });

    try {
      const outcome = await executeProtectedRefundOrCancel({
        orderId,
        actorUid: req.user.uid,
        actorIsAdmin: isAdminUser(req.user, adminEmail),
        mode: 'cancel',
        reason,
        restock: true,
        idempotencyKey,
      });
      return res.json(outcome);
    } catch (err) {
      if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
      console.error('POST /api/orders/:orderId/cancel failed:', err);
      return res.status(500).json({ error: 'Unable to cancel order right now.' });
    }
  });

  // ---- Newsletter ----
  app.post('/api/newsletter', async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email || email.length > 160 || !EMAIL_RE.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    try {
      const id = crypto.createHash('sha256').update(email).digest('hex').slice(0, 32);
      await db.collection('subscribers').doc(id).set(
        { email, subscribedAt: new Date().toISOString() },
        { merge: true }
      );
      return res.status(201).json({ ok: true, message: `Thanks! ${email} is subscribed.` });
    } catch (err) {
      console.error('POST /api/newsletter failed:', err);
      return res.status(500).json({ error: 'Unable to save subscription right now.' });
    }
  });

  // ---- Admin Routes ----
  app.get('/api/admin/orders', requireAuth, requireAdmin, async (req, res) => {
    try {
      const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const snap = await db.collection('orders').get();
      let orders = snap.docs
        .map((d) => d.data())
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      if (statusFilter && VALID_STATUSES.includes(statusFilter)) {
        orders = orders.filter((o) => o.status === statusFilter);
      }
      return res.json({ orders: orders.slice(0, 100) });
    } catch (err) {
      console.error('GET /api/admin/orders failed:', err);
      return res.status(500).json({ error: 'Unable to load orders.' });
    }
  });

  app.patch('/api/admin/orders/:orderId/status', requireAuth, requireAdmin, async (req, res) => {
    const orderId = String(req.params.orderId || '').trim();
    const nextStatus = typeof req.body?.status === 'string' ? req.body.status.trim() : '';
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 140) : '';
    if (!VALID_STATUSES.includes(nextStatus)) {
      return res.status(400).json({ error: 'Invalid order status.' });
    }
    if (nextStatus === 'refunded') {
      return res.status(400).json({ error: 'Use POST /api/admin/orders/:orderId/refund to issue a refund.' });
    }

    try {
      const orderRef = db.collection('orders').doc(orderId);
      const updated = await db.runTransaction(async (tx) => {
        const snap = await tx.get(orderRef);
        if (!snap.exists) {
          const err = new Error('Order not found.');
          err.statusCode = 404;
          throw err;
        }
        const curr = snap.data();
        if (curr.refund?.state === 'in_progress') {
          const err = new Error('Cannot change order status while a refund is in progress.');
          err.statusCode = 409;
          throw err;
        }
        const allowed = ALLOWED_TRANSITIONS[curr.status] || [];
        if (curr.status !== nextStatus && !allowed.includes(nextStatus)) {
          const err = new Error(`Cannot transition order from "${curr.status}" to "${nextStatus}".`);
          err.statusCode = 409;
          throw err;
        }
        if (nextStatus === 'cancelled') {
          return restockAndReverseRewards(tx, curr, {
            actorUid: req.user.uid,
            reason: note || 'Cancelled by admin',
            nextStatus: 'cancelled',
            restock: true,
          });
        }
        const now = new Date().toISOString();
        const history = Array.isArray(curr.statusHistory) ? [...curr.statusHistory] : [];
        history.push({ status: nextStatus, at: now, by: req.user.uid, note: note || `Marked ${nextStatus}` });
        const nextPayment =
          nextStatus === 'completed' && curr.payment?.status === 'pending_pickup'
            ? { ...curr.payment, status: 'paid', verifiedAt: now }
            : curr.payment;
        const nextOrder = { ...curr, status: nextStatus, statusHistory: history, payment: nextPayment, updatedAt: now };
        tx.set(orderRef, nextOrder);
        return nextOrder;
      });
      return res.json({ order: updated });
    } catch (err) {
      if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
      console.error('PATCH /api/admin/orders/:orderId/status failed:', err);
      return res.status(500).json({ error: 'Unable to update order status.' });
    }
  });

  app.post('/api/admin/orders/:orderId/refund', requireAuth, requireAdmin, async (req, res) => {
    const orderId = String(req.params.orderId || '').trim();
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 140) : 'Refund issued by admin';
    const restock = req.body?.restock !== false;
    const idempotencyKey = (req.headers['idempotency-key'] || req.body?.idempotencyKey || '').toString().trim();

    try {
      const outcome = await executeProtectedRefundOrCancel({
        orderId,
        actorUid: req.user.uid,
        actorIsAdmin: true,
        mode: 'refund',
        reason,
        restock,
        idempotencyKey,
      });
      return res.json(outcome);
    } catch (err) {
      if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
      console.error('POST /api/admin/orders/:orderId/refund failed:', err);
      return res.status(500).json({ error: 'Unable to process refund.' });
    }
  });

  app.get('/api/admin/products', requireAuth, requireAdmin, async (req, res) => {
    try {
      await ensureSeeded();
      const snap = await db.collection('products').get();
      const products = snap.docs
        .map(normalizeProduct)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      return res.json({ products });
    } catch (err) {
      console.error('GET /api/admin/products failed:', err);
      return res.status(500).json({ error: 'Unable to load inventory.' });
    }
  });

  app.put('/api/admin/products/:productId', requireAuth, requireAdmin, async (req, res) => {
    const productId = String(req.params.productId || '').trim();
    if (!SLUG_RE.test(productId)) {
      return res.status(400).json({ error: 'Invalid product identifier.' });
    }
    const patch = {};
    if (req.body?.stock !== undefined) {
      const stock = Number(req.body.stock);
      if (!Number.isInteger(stock) || stock < 0 || stock > 10000) {
        return res.status(400).json({ error: 'Stock must be an integer between 0 and 10000.' });
      }
      patch.stock = stock;
    }
    if (req.body?.lowStockThreshold !== undefined) {
      const threshold = Number(req.body.lowStockThreshold);
      if (!Number.isInteger(threshold) || threshold < 0 || threshold > 1000) {
        return res.status(400).json({ error: 'Low stock threshold must be an integer between 0 and 1000.' });
      }
      patch.lowStockThreshold = threshold;
    }
    if (req.body?.price !== undefined) {
      const price = Number(req.body.price);
      if (!Number.isFinite(price) || price < 1 || price > 50000) {
        return res.status(400).json({ error: 'Price must be between 1 and 50000.' });
      }
      patch.price = Math.round(price);
    }
    if (req.body?.regularPrice !== undefined) {
      const reg = Number(req.body.regularPrice);
      if (!Number.isFinite(reg) || reg < 1 || reg > 50000) {
        return res.status(400).json({ error: 'Regular price must be between 1 and 50000.' });
      }
      patch.regularPrice = Math.round(reg);
    }
    if (req.body?.active !== undefined) {
      patch.active = Boolean(req.body.active);
    }
    if (req.body?.category !== undefined) {
      if (!VALID_CATEGORIES.has(req.body.category)) {
        return res.status(400).json({ error: 'Invalid category.' });
      }
      patch.category = req.body.category;
    }
    if (Object.keys(patch).length === 0) {
      return res.status(400).json({ error: 'No valid fields to update.' });
    }

    try {
      const ref = db.collection('products').doc(productId);
      const snap = await ref.get();
      if (!snap.exists) return res.status(404).json({ error: 'Product not found.' });
      await ref.set(patch, { merge: true });
      const updated = await ref.get();
      return res.json({ product: normalizeProduct(updated) });
    } catch (err) {
      console.error('PUT /api/admin/products/:productId failed:', err);
      return res.status(500).json({ error: 'Unable to update product.' });
    }
  });

  app.get('/api/admin/coupons', requireAuth, requireAdmin, async (req, res) => {
    try {
      await ensureSeeded();
      const snap = await db.collection('coupons').get();
      const coupons = snap.docs.map((d) => d.data()).sort((a, b) => a.code.localeCompare(b.code));
      return res.json({ coupons });
    } catch (err) {
      console.error('GET /api/admin/coupons failed:', err);
      return res.status(500).json({ error: 'Unable to load coupons.' });
    }
  });

  app.post('/api/admin/coupons', requireAuth, requireAdmin, async (req, res) => {
    const code = normalizeCouponCode(req.body?.code);
    const type = req.body?.type === 'percent' ? 'percent' : req.body?.type === 'flat' ? 'flat' : '';
    const value = Number(req.body?.value);
    const maxDiscount = Math.max(0, Math.round(Number(req.body?.maxDiscount || 0)));
    const minOrderTotal = Math.max(0, Math.round(Number(req.body?.minOrderTotal || 0)));
    const usageLimit = Math.max(0, Math.floor(Number(req.body?.usageLimit || 0)));
    const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 120) : '';
    const expiresAt = typeof req.body?.expiresAt === 'string' && req.body.expiresAt.trim()
      ? req.body.expiresAt.trim()
      : '2028-12-31T23:59:59.000Z';

    if (!COUPON_CODE_RE.test(code)) return res.status(400).json({ error: 'Code must be 3-24 chars (A-Z, 0-9, -, _).' });
    if (!type) return res.status(400).json({ error: 'Coupon type must be "percent" or "flat".' });
    if (!Number.isFinite(value) || value <= 0 || (type === 'percent' && value > 90)) {
      return res.status(400).json({ error: 'Invalid coupon value.' });
    }

    try {
      const ref = db.collection('coupons').doc(code);
      const record = {
        code,
        description: description || (type === 'percent' ? `${value}% off` : `₹${value} off`),
        type,
        value: Math.round(value),
        maxDiscount,
        minOrderTotal,
        usageLimit,
        usedCount: 0,
        active: req.body?.active !== false,
        expiresAt,
      };
      await ref.set(record, { merge: true });
      return res.status(201).json({ coupon: record });
    } catch (err) {
      console.error('POST /api/admin/coupons failed:', err);
      return res.status(500).json({ error: 'Unable to save coupon.' });
    }
  });

  app.patch('/api/admin/coupons/:code', requireAuth, requireAdmin, async (req, res) => {
    const code = normalizeCouponCode(req.params.code);
    if (!COUPON_CODE_RE.test(code)) return res.status(400).json({ error: 'Invalid coupon code.' });
    try {
      const ref = db.collection('coupons').doc(code);
      const snap = await ref.get();
      if (!snap.exists) return res.status(404).json({ error: 'Coupon not found.' });
      const active = req.body?.active !== undefined ? Boolean(req.body.active) : snap.data().active;
      await ref.set({ active }, { merge: true });
      const updated = await ref.get();
      return res.json({ coupon: updated.data() });
    } catch (err) {
      console.error('PATCH /api/admin/coupons/:code failed:', err);
      return res.status(500).json({ error: 'Unable to update coupon.' });
    }
  });

  app.get('/api/admin/customers', requireAuth, requireAdmin, async (req, res) => {
    try {
      const snap = await db.collection('customers').get();
      const customers = snap.docs
        .map((d) => d.data())
        .sort((a, b) => Number(b.orderCount || 0) - Number(a.orderCount || 0))
        .slice(0, 100);
      return res.json({ customers });
    } catch (err) {
      console.error('GET /api/admin/customers failed:', err);
      return res.status(500).json({ error: 'Unable to load customers.' });
    }
  });

  app.get('/api/admin/analytics', requireAuth, requireAdmin, async (req, res) => {
    try {
      await ensureSeeded();
      const [orderSnap, prodSnap] = await Promise.all([
        db.collection('orders').get(),
        db.collection('products').get(),
      ]);
      const orders = orderSnap.docs.map((d) => d.data());
      const products = prodSnap.docs.map(normalizeProduct);
      return res.json(buildAnalytics({ orders, products }));
    } catch (err) {
      console.error('GET /api/admin/analytics failed:', err);
      return res.status(500).json({ error: 'Unable to compute analytics.' });
    }
  });

  // ---- Static Routes (prefer Vite build in dist/, fall back to site/) ----
  const DIST_DIR = path.join(ROOT_DIR, 'dist');
  const ACTIVE_SITE_DIR = fs.existsSync(path.join(DIST_DIR, 'index.html')) ? DIST_DIR : SITE_DIR;
  const gzipCache = new Map();
  const GZIP_MIME = {
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml; charset=utf-8',
  };
  app.use('/assets', (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const ext = path.extname(req.path);
    const mimeType = GZIP_MIME[ext];
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    if (!mimeType || !/\bgzip\b/i.test(acceptEnc)) return next();
    const relPath = req.path.replace(/^\/+/, '');
    const fullPath = path.resolve(ACTIVE_SITE_DIR, 'assets', relPath);
    if (!fullPath.startsWith(path.resolve(ACTIVE_SITE_DIR, 'assets') + path.sep)) return next();
    if (!fs.existsSync(fullPath)) return next();
    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) return next();
      const cacheKey = `${fullPath}:${stat.mtimeMs}:${stat.size}`;
      let gz = gzipCache.get(cacheKey);
      if (!gz) {
        gz = zlib.gzipSync(fs.readFileSync(fullPath), { level: 6 });
        if (gzipCache.size > 64) gzipCache.clear();
        gzipCache.set(cacheKey, gz);
      }
      res.setHeader('Content-Type', mimeType);
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Content-Length', String(gz.length));
      if (req.method === 'HEAD') return res.status(200).end();
      return res.status(200).send(gz);
    } catch {
      return next();
    }
  });
  app.use('/assets', express.static(path.join(ACTIVE_SITE_DIR, 'assets'), { maxAge: '365d', immutable: true }));
  app.use('/images', express.static(path.join(ACTIVE_SITE_DIR, 'images'), { maxAge: '7d' }));
  app.use('/site', express.static(ACTIVE_SITE_DIR));
  if (ACTIVE_SITE_DIR !== SITE_DIR) {
    app.use('/site', express.static(SITE_DIR));
  }
  app.use(express.static(ACTIVE_SITE_DIR, { index: false }));
  app.get('/', (req, res) => res.sendFile(path.join(ACTIVE_SITE_DIR, 'index.html')));
  app.get('/index.html', (req, res) => res.sendFile(path.join(ACTIVE_SITE_DIR, 'index.html')));
  app.get('/privacy', (req, res) => res.sendFile(path.join(ACTIVE_SITE_DIR, 'privacy.html')));
  app.get('/privacy.html', (req, res) => res.sendFile(path.join(ACTIVE_SITE_DIR, 'privacy.html')));
  app.get('/admin', (req, res) => res.sendFile(path.join(ACTIVE_SITE_DIR, 'admin.html')));
  app.get('/admin.html', (req, res) => res.sendFile(path.join(ACTIVE_SITE_DIR, 'admin.html')));
  app.get('/login', (req, res) => res.sendFile(path.join(ROOT_DIR, 'index1.html')));
  app.get('/index1.html', (req, res) => res.sendFile(path.join(ROOT_DIR, 'index1.html')));
  app.get('/style.css', (req, res) => res.sendFile(path.join(ROOT_DIR, 'style.css')));
  app.get('/valid.js', (req, res) => res.sendFile(path.join(ROOT_DIR, 'valid.js')));
  app.get('/bg_img.jpg', (req, res) => res.sendFile(path.join(ROOT_DIR, 'bg_img.jpg')));

  return app;
}

if (require.main === module) {
  const envPath = path.join(ROOT_DIR, '.env');
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath);
  }
  const { initializeApp, applicationDefault } = require('firebase-admin/app');
  const { getAuth } = require('firebase-admin/auth');
  const { getFirestore, FieldValue } = require('firebase-admin/firestore');

  const firebaseConfig = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  const databaseId = firebaseConfig.firestoreDatabaseId || 'beverage-empire-db';
  const adminApp = initializeApp({
    credential: applicationDefault(),
    projectId: firebaseConfig.projectId,
  });
  const app = createApp({
    adminAuth: getAuth(adminApp),
    db: getFirestore(adminApp, databaseId),
    firebaseConfig,
    databaseId,
    incrementValue: (n) => FieldValue.increment(n),
  });

  const port = Number(process.env.PORT || 8080);
  const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
  app.listen(port, host, () => {
    console.log(`Beverage Empire running at http://localhost:${port}`);
  });
}

module.exports = { createApp, SEED_PRODUCTS, SEED_COUPONS, ALLOWED_ORIGINS };
