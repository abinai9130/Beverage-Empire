const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { afterEach, beforeEach, describe, test } = require('node:test');
const { createApp, SEED_PRODUCTS, SEED_COUPONS } = require('../server');
const { verifyRazorpaySignature } = require('../lib/commerce');

function createMemoryFirestore() {
  const store = new Map();
  let autoId = 0;
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const applyData = (existing, incoming, merge) => {
    const base = merge && existing ? clone(existing) : {};
    for (const [k, v] of Object.entries(incoming)) {
      if (v && typeof v === 'object' && v.__inc !== undefined) {
        base[k] = Number(base[k] || 0) + v.__inc;
      } else {
        base[k] = clone(v);
      }
    }
    return base;
  };
  function assertValidDocId(docId) {
    if (typeof docId !== 'string' || docId.length === 0 || docId.includes('/')) {
      throw new Error(`Invalid Firestore document ID: ${JSON.stringify(docId)}`);
    }
  }
  function makeRef(colName, docId) {
    assertValidDocId(docId);
    const key = `${colName}/${docId}`;
    return {
      colName,
      id: docId,
      key,
      async get() {
        const data = store.get(key);
        return { exists: data !== undefined, id: docId, data: () => clone(data) };
      },
      async set(data, options = {}) {
        store.set(key, applyData(store.get(key), data, Boolean(options.merge)));
      },
      async update(data) {
        if (!store.has(key)) throw new Error(`Document does not exist: ${key}`);
        store.set(key, applyData(store.get(key), data, true));
      },
      async delete() {
        store.delete(key);
      },
    };
  }
  function makeCollection(colName) {
    const filters = [];
    let limitN = Infinity;
    const q = {
      doc: (id) => makeRef(colName, id === undefined ? `auto_${++autoId}` : id),
      where(field, op, value) {
        assert.equal(op, '==');
        filters.push((d) => d[field] === value);
        return q;
      },
      limit(n) { limitN = n; return q; },
      async get() {
        const prefix = `${colName}/`;
        const docs = [];
        for (const [key, data] of store.entries()) {
          if (!key.startsWith(prefix)) continue;
          if (!filters.every((fn) => fn(data))) continue;
          docs.push({ id: key.slice(prefix.length), data: () => clone(data) });
          if (docs.length >= limitN) break;
        }
        return { empty: docs.length === 0, docs };
      },
    };
    return q;
  }
  let txChain = Promise.resolve();
  return {
    _store: store,
    collection: (n) => makeCollection(n),
    batch() {
      const ops = [];
      return {
        set: (ref, data, options = {}) => ops.push(() => ref.set(data, options)),
        async commit() { for (const op of ops) await op(); },
      };
    },
    runTransaction(fn) {
      const run = txChain.then(async () => {
        const pending = [];
        let hasWritten = false;
        const assertReadBeforeWrite = () => {
          if (hasWritten) {
            throw new Error('Firestore transactions require all reads to be executed before all writes.');
          }
        };
        const tx = {
          get(ref) {
            assertReadBeforeWrite();
            return ref.get();
          },
          getAll(...refs) {
            assertReadBeforeWrite();
            return Promise.all(refs.map((r) => r.get()));
          },
          set(ref, data, options = {}) {
            hasWritten = true;
            pending.push(() => ref.set(data, options));
          },
          update(ref, data) {
            hasWritten = true;
            pending.push(() => ref.update(data));
          },
          delete(ref) {
            hasWritten = true;
            pending.push(() => ref.delete());
          },
        };
        const out = await fn(tx);
        for (const op of pending) await op();
        return out;
      });
      txChain = run.catch(() => {});
      return run;
    },
  };
}

function createFakeAuth() {
  const tokens = {
    'valid-token-a': { uid: 'user-a', email: 'alice@example.com', name: 'Alice', email_verified: true },
    'valid-token-b': { uid: 'user-b', email: 'bob@example.com', name: 'Bob', email_verified: true },
    'admin-token': { uid: 'admin-1', email: 'admin@example.com', name: 'Admin', email_verified: true },
  };
  return {
    async verifyIdToken(token) {
      if (tokens[token]) return tokens[token];
      throw new Error('Invalid token');
    },
  };
}

describe('Beverage Empire full-stack integration tests', () => {
  let server;
  let baseUrl;
  let db;
  const rzpSecret = 'test_secret_123';

  beforeEach(async () => {
    db = createMemoryFirestore();
    const paymentAdapter = {
      mode: 'sandbox',
      razorpayKeyId: null,
      async createGatewayOrder({ amountInr }) {
        return { mode: 'sandbox', gatewayOrderId: 'sbx_ord_1', amount: amountInr, amountPaise: amountInr * 100, currency: 'INR', keyId: null };
      },
      verifyPayment: (args) => verifyRazorpaySignature({ ...args, secret: rzpSecret }),
      async refundPayment({ paymentId, amountInr }) {
        return { refundId: `ref_${paymentId}`, status: 'refunded', provider: 'sandbox', amount: amountInr };
      },
    };
    const app = createApp({
      adminAuth: createFakeAuth(),
      db,
      databaseId: 'test-db',
      adminEmail: 'admin@example.com',
      paymentAdapter,
      firebaseConfig: {
        apiKey: 'test-api-key',
        authDomain: 'test.firebaseapp.com',
        projectId: 'test-project',
        storageBucket: 'test.firebasestorage.app',
        messagingSenderId: '12345',
        appId: '1:12345:web:abc',
      },
      incrementValue: (n) => ({ __inc: n }),
    });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  test('serves storefront, login, privacy, admin, health, and config with no password inputs', async () => {
    for (const route of ['/', '/site/index.html', '/login', '/privacy', '/admin', '/site/admin.html']) {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 200, route);
      assert.ok(!(await res.text()).includes('<input type="password"'), `${route} no password`);
    }
    assert.deepEqual(await (await fetch(`${baseUrl}/api/health`)).json(), { ok: true });
    const cfg = await (await fetch(`${baseUrl}/api/config`)).json();
    assert.equal(cfg.paymentMode, 'sandbox');
  });

  test('allows CORS for GitHub Pages and rejects untrusted preflight', async () => {
    const ok = await fetch(`${baseUrl}/api/orders`, { method: 'OPTIONS', headers: { Origin: 'https://abinai9130.github.io' } });
    assert.equal(ok.status, 204);
    assert.equal(ok.headers.get('access-control-allow-origin'), 'https://abinai9130.github.io');
    const bad = await fetch(`${baseUrl}/api/orders`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example.com' } });
    assert.equal(bad.status, 403);
  });

  test('seeds products with stock and enforces 409 when stock is insufficient', async () => {
    const { products } = await (await fetch(`${baseUrl}/api/products`)).json();
    assert.equal(products.length, SEED_PRODUCTS.length);
    assert.ok(products[0].stock > 0);

    await db.collection('products').doc('butter-croissant').set({ stock: 1 }, { merge: true });
    const res = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'idem_stock_fail_01' },
      body: JSON.stringify({ pickupName: 'Alice', items: [{ productId: 'butter-croissant', quantity: 2 }] }),
    });
    assert.equal(res.status, 409);
  });

  test('decrements stock atomically, applies coupon, awards loyalty, and redeems points on next order', async () => {
    // First order: 2 x Cappuccino (₹500 ea = ₹1000) + WELCOME10 (10% max ₹100 off -> ₹900)
    const r1 = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'idem_coupon_order_01' },
      body: JSON.stringify({
        pickupName: 'Alice',
        paymentMethod: 'sandbox_card',
        couponCode: 'WELCOME10',
        total: 1, // forged, must be ignored
        items: [{ productId: 'cappuccino', quantity: 2, price: 1 }],
      }),
    });
    assert.equal(r1.status, 201);
    const { order: o1 } = await r1.json();
    assert.equal(o1.subtotal, 1000);
    assert.equal(o1.couponDiscount, 100);
    assert.equal(o1.total, 900);
    assert.equal(o1.loyaltyPointsEarned, 90);
    assert.equal(o1.payment.status, 'paid');

    const prodAfter = (await db.collection('products').doc('cappuccino').get()).data();
    assert.equal(prodAfter.stock, 28); // 30 - 2
    const couponAfter = (await db.collection('coupons').doc('WELCOME10').get()).data();
    assert.equal(couponAfter.usedCount, 1);

    // Second order: redeem 40 of 90 points on Classic Cold Brew (₹260) -> ₹220
    const r2 = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'idem_redeem_order_02' },
      body: JSON.stringify({
        pickupName: 'Alice',
        paymentMethod: 'pickup',
        redeemPoints: 40,
        items: [{ productId: 'classic-cold-brew', quantity: 1 }],
      }),
    });
    assert.equal(r2.status, 201);
    const { order: o2 } = await r2.json();
    assert.equal(o2.loyaltyPointsRedeemed, 40);
    assert.equal(o2.total, 220);
    assert.equal(o2.loyaltyPointsEarned, 22);

    const cust = (await db.collection('customers').doc('user-a').get()).data();
    assert.equal(cust.loyaltyPoints, 90 - 40 + 22); // 72
  });

  test('deduplicates concurrent checkouts with same Idempotency-Key without double-decrementing stock', async () => {
    const req = () =>
      fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'idem_dup_stock_01' },
        body: JSON.stringify({ pickupName: 'Alice', items: [{ productId: 'masala-chai', quantity: 3 }] }),
      });
    const [r1, r2] = await Promise.all([req(), req()]);
    const p1 = await r1.json();
    const p2 = await r2.json();
    assert.deepEqual([r1.status, r2.status].sort(), [200, 201]);
    assert.equal(p1.order.orderId, p2.order.orderId);
    assert.equal((await db.collection('products').doc('masala-chai').get()).data().stock, 47); // 50 - 3, NOT 44
  });

  test('supports customer cancellation with stock restock, coupon decrement, loyalty reversal, and sandbox refund', async () => {
    const createRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'idem_cancel_01' },
      body: JSON.stringify({
        pickupName: 'Alice',
        paymentMethod: 'sandbox_card',
        couponCode: 'COFFEE50',
        items: [{ productId: 'americano-roasted-coffee', quantity: 1 }], // ₹350 - ₹50 = ₹300
      }),
    });
    const { order } = await createRes.json();
    assert.equal((await db.collection('products').doc('americano-roasted-coffee').get()).data().stock, 39);

    // Other user cannot cancel Alice's order
    const forbidden = await fetch(`${baseUrl}/api/orders/${order.orderId}/cancel`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-b' },
    });
    assert.equal(forbidden.status, 403);

    const cancelRes = await fetch(`${baseUrl}/api/orders/${order.orderId}/cancel`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Changed mind' }),
    });
    assert.equal(cancelRes.status, 200);
    const { order: cancelled } = await cancelRes.json();
    assert.equal(cancelled.status, 'refunded');
    assert.equal(cancelled.payment.status, 'refunded');
    assert.equal((await db.collection('products').doc('americano-roasted-coffee').get()).data().stock, 40);
    assert.equal((await db.collection('coupons').doc('COFFEE50').get()).data().usedCount, 0);
    assert.equal((await db.collection('customers').doc('user-a').get()).data().loyaltyPoints, 0);
  });

  test('enforces admin RBAC, status transitions, inventory updates, coupon CRUD, and analytics', async () => {
    // Non-admin blocked from every admin route
    assert.equal((await fetch(`${baseUrl}/api/admin/orders`, { headers: { Authorization: 'Bearer valid-token-a' } })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/admin/analytics`, { headers: { Authorization: 'Bearer valid-token-a' } })).status, 403);
    assert.equal((await (await fetch(`${baseUrl}/api/me`, { headers: { Authorization: 'Bearer valid-token-a' } })).json()).isAdmin, false);
    assert.equal((await (await fetch(`${baseUrl}/api/me`, { headers: { Authorization: 'Bearer admin-token' } })).json()).isAdmin, true);

    // Place order as Alice
    const { order } = await (
      await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'idem_admin_flow_01' },
        body: JSON.stringify({ pickupName: 'Alice', items: [{ productId: 'iced-caramel-latte', quantity: 2 }] }),
      })
    ).json();

    // Admin transitions: confirmed -> preparing -> ready -> completed; invalid confirmed -> completed rejected
    const badTrans = await fetch(`${baseUrl}/api/admin/orders/${order.orderId}/status`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    });
    assert.equal(badTrans.status, 409);

    for (const s of ['preparing', 'ready', 'completed']) {
      const r = await fetch(`${baseUrl}/api/admin/orders/${order.orderId}/status`, {
        method: 'PATCH',
        headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: s }),
      });
      assert.equal(r.status, 200);
    }

    // Customer cannot cancel once no longer confirmed (completed)
    assert.equal(
      (await fetch(`${baseUrl}/api/orders/${order.orderId}/cancel`, { method: 'POST', headers: { Authorization: 'Bearer valid-token-a' } })).status,
      409
    );

    // Admin updates inventory to trigger low-stock alert
    const upd = await fetch(`${baseUrl}/api/admin/products/iced-caramel-latte`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ stock: 3, lowStockThreshold: 8 }),
    });
    assert.equal(upd.status, 200);

    // Admin creates a coupon
    const cp = await fetch(`${baseUrl}/api/admin/coupons`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'SAVE25', type: 'flat', value: 25, minOrderTotal: 100 }),
    });
    assert.equal(cp.status, 201);
    assert.ok(SEED_COUPONS.length >= 2);

    // Analytics reflects revenue & low-stock item
    const analytics = await (
      await fetch(`${baseUrl}/api/admin/analytics`, { headers: { Authorization: 'Bearer admin-token' } })
    ).json();
    assert.equal(analytics.summary.netRevenue, 580);
    assert.equal(analytics.summary.activeOrders, 1);
    assert.ok(analytics.lowStockProducts.some((p) => p.productId === 'iced-caramel-latte'));
  });

  test('verifies Razorpay HMAC-SHA256 signatures strictly', () => {
    const sig = crypto.createHmac('sha256', rzpSecret).update('order_123|pay_456').digest('hex');
    assert.equal(verifyRazorpaySignature({ razorpayOrderId: 'order_123', razorpayPaymentId: 'pay_456', razorpaySignature: sig, secret: rzpSecret }), true);
    assert.equal(verifyRazorpaySignature({ razorpayOrderId: 'order_123', razorpayPaymentId: 'pay_456', razorpaySignature: sig.replace(/^./, '0'), secret: rzpSecret }), false);
  });

  test('validates coupons and creates server-priced payment order', async () => {
    const vOk = await fetch(`${baseUrl}/api/coupons/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'COFFEE50', subtotal: 350 }),
    });
    assert.equal(vOk.status, 200);
    assert.equal((await vOk.json()).coupon.discount, 50);

    const vLow = await fetch(`${baseUrl}/api/coupons/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'COFFEE50', subtotal: 100 }),
    });
    assert.equal(vLow.status, 400);

    const pay = await fetch(`${baseUrl}/api/payments/create-order`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ productId: 'cappuccino', quantity: 1 }], couponCode: 'COFFEE50' }),
    });
    assert.equal(pay.status, 200);
    const payData = await pay.json();
    assert.equal(payData.amount, 450);
    assert.equal(payData.amountPaise, 45000);

    // Reject online payment orders whose discounted total drops below ₹1 (100 paise).
    await db.collection('customers').doc('user-a').set({ loyaltyPoints: 50 }, { merge: true });
    const payZero = await fetch(`${baseUrl}/api/payments/create-order`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ productId: 'regular-tea', quantity: 1 }], redeemPoints: 45 }),
    });
    assert.equal(payZero.status, 400);
    assert.match((await payZero.json()).error, /100 paise/i);
  });
});

describe('Concurrent refund safety and live Razorpay verification', () => {
  const rzpSecret = 'rzp_live_test_secret';
  const webhookSecret = 'whsec_test_secret';
  let server;
  let baseUrl;
  let db;
  let gatewayRefundCalls;
  let shouldFailRefundOnce;
  let fakePaymentRecord;

  beforeEach(async () => {
    db = createMemoryFirestore();
    gatewayRefundCalls = 0;
    shouldFailRefundOnce = false;
    fakePaymentRecord = null;

    const paymentAdapter = {
      mode: 'razorpay',
      razorpayKeyId: 'rzp_test_key',
      webhookConfigured: true,
      async createGatewayOrder({ amountInr }) {
        return {
          mode: 'razorpay',
          gatewayOrderId: 'order_rzp_001',
          amount: amountInr,
          amountPaise: amountInr * 100,
          currency: 'INR',
          keyId: 'rzp_test_key',
        };
      },
      verifyPayment: (args) => verifyRazorpaySignature({ ...args, secret: rzpSecret }),
      async fetchPayment() {
        return fakePaymentRecord;
      },
      async refundPayment({ paymentId, amountInr }) {
        gatewayRefundCalls += 1;
        await new Promise((r) => setTimeout(r, 40)); // Simulate slow Razorpay HTTP call
        if (shouldFailRefundOnce) {
          shouldFailRefundOnce = false;
          const err = new Error('Gateway timeout');
          err.statusCode = 502;
          throw err;
        }
        return {
          refundId: `rfnd_${gatewayRefundCalls}`,
          status: 'processed',
          provider: 'razorpay',
          amount: amountInr,
          amountPaise: amountInr * 100,
        };
      },
      verifyWebhook({ rawBody, signature }) {
        const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
        return expected === signature;
      },
    };

    const app = createApp({
      adminAuth: createFakeAuth(),
      db,
      databaseId: 'test-db',
      adminEmail: 'admin@example.com',
      paymentAdapter,
      firebaseConfig: {
        apiKey: 'test', authDomain: 'test.firebaseapp.com', projectId: 'test',
        storageBucket: 'test', messagingSenderId: '1', appId: '1',
      },
      incrementValue: (n) => ({ __inc: n }),
    });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  async function createCapturedRazorpayOrder() {
    const init = await (await fetch(`${baseUrl}/api/payments/create-order`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ productId: 'cappuccino', quantity: 1 }] }),
    })).json();
    const paymentId = 'pay_rzp_001';
    const sig = crypto.createHmac('sha256', rzpSecret).update(`${init.gatewayOrderId}|${paymentId}`).digest('hex');
    fakePaymentRecord = { id: paymentId, order_id: init.gatewayOrderId, amount: 50000, currency: 'INR', status: 'captured' };
    return { gatewayOrderId: init.gatewayOrderId, paymentId, sig };
  }

  test('verifies captured Razorpay payment, rejects mismatch/uncaptured, and blocks replay & cross-user theft', async () => {
    const { gatewayOrderId, paymentId, sig } = await createCapturedRazorpayOrder();

    // Uncaptured payment rejected
    fakePaymentRecord = { id: paymentId, order_id: gatewayOrderId, amount: 50000, currency: 'INR', status: 'authorized' };
    const uncaptured = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'idem_uncap_01' },
      body: JSON.stringify({
        pickupName: 'Alice', paymentMethod: 'razorpay', items: [{ productId: 'cappuccino', quantity: 1 }],
        razorpayOrderId: gatewayOrderId, razorpayPaymentId: paymentId, razorpaySignature: sig,
      }),
    });
    assert.equal(uncaptured.status, 400);

    // Amount mismatch rejected
    fakePaymentRecord = { id: paymentId, order_id: gatewayOrderId, amount: 100, currency: 'INR', status: 'captured' };
    const mismatch = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'idem_mismatch_01' },
      body: JSON.stringify({
        pickupName: 'Alice', paymentMethod: 'razorpay', items: [{ productId: 'cappuccino', quantity: 1 }],
        razorpayOrderId: gatewayOrderId, razorpayPaymentId: paymentId, razorpaySignature: sig,
      }),
    });
    assert.equal(mismatch.status, 400);

    // Cross-user theft blocked
    fakePaymentRecord = { id: paymentId, order_id: gatewayOrderId, amount: 50000, currency: 'INR', status: 'captured' };
    const theft = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-b', 'Content-Type': 'application/json', 'Idempotency-Key': 'idem_theft_01' },
      body: JSON.stringify({
        pickupName: 'Bob', paymentMethod: 'razorpay', items: [{ productId: 'cappuccino', quantity: 1 }],
        razorpayOrderId: gatewayOrderId, razorpayPaymentId: paymentId, razorpaySignature: sig,
      }),
    });
    assert.equal(theft.status, 403);

    // Valid captured payment succeeds
    const ok = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'idem_rzp_ok_01' },
      body: JSON.stringify({
        pickupName: 'Alice', paymentMethod: 'razorpay', items: [{ productId: 'cappuccino', quantity: 1 }],
        razorpayOrderId: gatewayOrderId, razorpayPaymentId: paymentId, razorpaySignature: sig,
      }),
    });
    assert.equal(ok.status, 201);
    const { order } = await ok.json();
    assert.equal(order.payment.status, 'paid');
    assert.equal(order.payment.paymentId, paymentId);

    // Replay with a new order Idempotency-Key must be rejected with 409
    const replay = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'idem_rzp_replay_02' },
      body: JSON.stringify({
        pickupName: 'Alice', paymentMethod: 'razorpay', items: [{ productId: 'cappuccino', quantity: 1 }],
        razorpayOrderId: gatewayOrderId, razorpayPaymentId: paymentId, razorpaySignature: sig,
      }),
    });
    assert.equal(replay.status, 409);
  });

  test('blocks concurrent duplicate refunds across cancel and admin refund routes and releases lock on failure', async () => {
    const { gatewayOrderId, paymentId, sig } = await createCapturedRazorpayOrder();
    const { order } = await (await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'idem_lock_order_01' },
      body: JSON.stringify({
        pickupName: 'Alice', paymentMethod: 'razorpay', items: [{ productId: 'cappuccino', quantity: 1 }],
        razorpayOrderId: gatewayOrderId, razorpayPaymentId: paymentId, razorpaySignature: sig,
      }),
    })).json();
    assert.equal((await db.collection('products').doc('cappuccino').get()).data().stock, 29);

    // First attempt fails at gateway -> lock released cleanly, order stays confirmed, stock NOT restored
    shouldFailRefundOnce = true;
    const failRes = await fetch(`${baseUrl}/api/admin/orders/${order.orderId}/refund`, {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json', 'Idempotency-Key': 'ref_key_try_01' },
      body: JSON.stringify({ reason: 'Test fail' }),
    });
    assert.equal(failRes.status, 502);
    const afterFail = (await db.collection('orders').doc(order.orderId).get()).data();
    assert.equal(afterFail.status, 'confirmed');
    assert.equal(afterFail.refund.state, 'failed');
    assert.equal((await db.collection('products').doc('cappuccino').get()).data().stock, 29);

    // Fire 3 concurrent requests (2 admin refunds + 1 customer cancel): EXACTLY 1 reaches gateway!
    gatewayRefundCalls = 0;
    const [rAdmin1, rAdmin2, rCancel] = await Promise.all([
      fetch(`${baseUrl}/api/admin/orders/${order.orderId}/refund`, {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json', 'Idempotency-Key': 'ref_key_win_01' },
        body: JSON.stringify({ reason: 'Admin refund' }),
      }),
      fetch(`${baseUrl}/api/admin/orders/${order.orderId}/refund`, {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json', 'Idempotency-Key': 'ref_key_win_02' },
        body: JSON.stringify({ reason: 'Admin refund dup' }),
      }),
      fetch(`${baseUrl}/api/orders/${order.orderId}/cancel`, {
        method: 'POST',
        headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'cancel_race_01' },
        body: JSON.stringify({ reason: 'Customer race cancel' }),
      }),
    ]);

    const statuses = [rAdmin1.status, rAdmin2.status, rCancel.status].sort();
    assert.deepEqual(statuses, [200, 409, 409]);
    assert.equal(gatewayRefundCalls, 1, 'Razorpay refund API must be invoked exactly once');
    assert.equal((await db.collection('products').doc('cappuccino').get()).data().stock, 30); // Restocked once

    // Replaying the winning Idempotency-Key returns 200 duplicate without calling gateway again
    const winnerKey = rAdmin1.status === 200 ? 'ref_key_win_01' : rAdmin2.status === 200 ? 'ref_key_win_02' : 'cancel_race_01';
    const winnerUrl = rCancel.status === 200
      ? `${baseUrl}/api/orders/${order.orderId}/cancel`
      : `${baseUrl}/api/admin/orders/${order.orderId}/refund`;
    const winnerTok = rCancel.status === 200 ? 'valid-token-a' : 'admin-token';
    const replay = await fetch(winnerUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${winnerTok}`, 'Content-Type': 'application/json', 'Idempotency-Key': winnerKey },
      body: JSON.stringify({ reason: 'Retry' }),
    });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).duplicate, true);
    assert.equal(gatewayRefundCalls, 1);
  });

  test('enforces strict Firestore read-before-write order and atomic rollback in test double', async () => {
    await db.collection('orders').doc('ord_tx_check').set({ orderId: 'ord_tx_check', status: 'confirmed' });
    await assert.rejects(
      () =>
        db.runTransaction(async (tx) => {
          const eventRef = db.collection('webhookEvents').doc('evt_bad');
          tx.set(eventRef, { eventId: 'evt_bad' });
          await tx.get(db.collection('orders').doc('ord_tx_check'));
        }),
      /all reads to be executed before all writes/
    );
    assert.equal((await db.collection('webhookEvents').doc('evt_bad').get()).exists, false);
  });

  test('verifies Razorpay webhook HMAC, updates real orders & paymentIntents with read-before-write safety, and deduplicates events', async () => {
    const { gatewayOrderId, paymentId, sig } = await createCapturedRazorpayOrder();
    const { order } = await (
      await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'idem_wh_order_01' },
        body: JSON.stringify({
          pickupName: 'Alice',
          paymentMethod: 'razorpay',
          items: [{ productId: 'cappuccino', quantity: 1 }],
          razorpayOrderId: gatewayOrderId,
          razorpayPaymentId: paymentId,
          razorpaySignature: sig,
        }),
      })
    ).json();

    const sign = (body) => crypto.createHmac('sha256', webhookSecret).update(body).digest('hex');

    // Forged signature rejected
    const badBody = JSON.stringify({
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_forged', status: 'processed', notes: { orderId: order.orderId } } } },
    });
    const bad = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': 'deadbeef' },
      body: badBody,
    });
    assert.equal(bad.status, 400);

    // refund.processed against REAL order (would have crashed real Firestore before the read-before-write fix!)
    const processedBody = JSON.stringify({
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_real_1', status: 'processed', notes: { orderId: order.orderId } } } },
    });
    const first = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': sign(processedBody), 'x-razorpay-event-id': 'evt_real_1' },
      body: processedBody,
    });
    assert.equal(first.status, 200);
    assert.equal((await first.json()).duplicate, false);

    const updatedOrder = (await db.collection('orders').doc(order.orderId).get()).data();
    assert.equal(updatedOrder.refund.refundId, 'rfnd_real_1');
    assert.equal(updatedOrder.refund.state, 'completed');
    assert.equal(updatedOrder.refund.status, 'processed');
    assert.equal(updatedOrder.payment.status, 'refunded');
    assert.ok(updatedOrder.refund.webhookUpdatedAt);

    // Replaying the same event ID is deduplicated and does not overwrite with newer data
    const replayBody = JSON.stringify({
      event: 'refund.failed',
      payload: { refund: { entity: { id: 'rfnd_should_ignore', status: 'failed', notes: { orderId: order.orderId } } } },
    });
    const dup = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': sign(replayBody), 'x-razorpay-event-id': 'evt_real_1' },
      body: replayBody,
    });
    assert.equal(dup.status, 200);
    assert.equal((await dup.json()).duplicate, true);
    assert.equal((await db.collection('orders').doc(order.orderId).get()).data().refund.refundId, 'rfnd_real_1');

    // A distinct late/out-of-order refund.failed event must NOT downgrade a completed refund.
    const lateFail = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': sign(replayBody), 'x-razorpay-event-id': 'evt_late_fail_1' },
      body: replayBody,
    });
    assert.equal(lateFail.status, 200);
    const afterLateFail = (await db.collection('orders').doc(order.orderId).get()).data();
    assert.equal(afterLateFail.refund.state, 'completed');
    assert.equal(afterLateFail.refund.status, 'processed');
    assert.equal(afterLateFail.payment.status, 'refunded');

    // payment.captured against REAL paymentIntent doc
    const capBody = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: paymentId, order_id: gatewayOrderId, status: 'captured' } } },
    });
    const capRes = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': sign(capBody), 'x-razorpay-event-id': 'evt_cap_1' },
      body: capBody,
    });
    assert.equal(capRes.status, 200);
    const updatedIntent = (await db.collection('paymentIntents').doc(gatewayOrderId).get()).data();
    assert.equal(updatedIntent.gatewayPaymentId, paymentId);
    assert.equal(updatedIntent.gatewayStatus, 'captured');

    // Malformed orderId containing "/" is safely ignored without crashing
    const slashBody = JSON.stringify({
      event: 'refund.failed',
      payload: { refund: { entity: { id: 'rfnd_slash', status: 'failed', notes: { orderId: 'bad/id' } } } },
    });
    const slashRes = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': sign(slashBody), 'x-razorpay-event-id': 'evt_slash_1' },
      body: slashBody,
    });
    assert.equal(slashRes.status, 200);
  });

  test('rolls back checkout atomically when second item is out of stock and rejects invalid phone/name formats', async () => {
    await fetch(`${baseUrl}/api/products`);
    await db.collection('products').doc('butter-croissant').set({ stock: 0 }, { merge: true });
    const stockFail = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'idem_atomic_rb_01' },
      body: JSON.stringify({
        pickupName: 'Alice',
        items: [
          { productId: 'cappuccino', quantity: 2 },
          { productId: 'butter-croissant', quantity: 1 },
        ],
      }),
    });
    assert.equal(stockFail.status, 409);
    // First item stock must remain untouched
    assert.equal((await db.collection('products').doc('cappuccino').get()).data().stock, 30);

    // Reject phone > 18 chars and multi-line displayName/pickupName (aligned with firestore.rules)
    const badPhone = await fetch(`${baseUrl}/api/customer`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Alice', phone: '+91 98 76 54 32 10 99' }),
    });
    assert.equal(badPhone.status, 400);

    const newlineName = await fetch(`${baseUrl}/api/customer`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Alice\nBob' }),
    });
    assert.equal(newlineName.status, 400);

    const newlinePickup = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'idem_nl_01' },
      body: JSON.stringify({ pickupName: 'Alice\nLine2', items: [{ productId: 'cappuccino', quantity: 1 }] }),
    });
    assert.equal(newlinePickup.status, 400);
  });

  test('validates drink customization options and applies server-verified Large (+₹50) surcharge', async () => {
    const badOpt = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'idem_cust_bad1' },
      body: JSON.stringify({
        pickupName: 'Alice',
        items: [{ productId: 'cappuccino', quantity: 1, customization: { size: 'Jumbo' } }],
      }),
    });
    assert.equal(badOpt.status, 400);

    const okRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json', 'Idempotency-Key': 'idem_cust_ok01' },
      body: JSON.stringify({
        pickupName: 'Alice',
        paymentMethod: 'pickup',
        items: [{ productId: 'cappuccino', quantity: 1, customization: { size: 'Large', milk: 'Oat', sweetness: 'Less Sugar', ice: 'No Ice' } }],
      }),
    });
    assert.equal(okRes.status, 201);
    const { order } = await okRes.json();
    assert.equal(order.total, 550);
    assert.equal(order.items[0].unitPrice, 550);
    assert.deepEqual(order.items[0].customization, { size: 'Large', milk: 'Oat', sweetness: 'Less Sugar', ice: 'No Ice' });
  });
});
