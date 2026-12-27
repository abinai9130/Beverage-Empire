const assert = require('node:assert/strict');
const http = require('node:http');
const { afterEach, beforeEach, describe, test } = require('node:test');
const { createApp, SEED_PRODUCTS } = require('../server');

// Lightweight deterministic in-memory Firestore double supporting collections,
// doc get/set(merge), where(==), limit(), batch(), and atomic runTransaction().
function createMemoryFirestore() {
  const store = new Map(); // "collection/docId" -> cloned object
  let autoId = 0;

  const clone = (val) => (val === undefined ? undefined : JSON.parse(JSON.stringify(val)));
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

  function makeRef(colName, docId) {
    const key = `${colName}/${docId}`;
    return {
      colName,
      id: docId,
      key,
      async get() {
        const data = store.get(key);
        return {
          exists: data !== undefined,
          id: docId,
          data: () => clone(data),
        };
      },
      async set(data, options = {}) {
        store.set(key, applyData(store.get(key), data, Boolean(options.merge)));
      },
    };
  }

  function makeCollection(colName) {
    const filters = [];
    let limitN = Infinity;

    const queryObj = {
      doc(id) {
        return makeRef(colName, id || `auto_${++autoId}`);
      },
      where(field, op, value) {
        assert.equal(op, '==', `Unsupported operator in test double: ${op}`);
        filters.push((d) => d[field] === value);
        return queryObj;
      },
      limit(n) {
        limitN = n;
        return queryObj;
      },
      async get() {
        const prefix = `${colName}/`;
        const docs = [];
        for (const [key, data] of store.entries()) {
          if (!key.startsWith(prefix)) continue;
          if (!filters.every((fn) => fn(data))) continue;
          const id = key.slice(prefix.length);
          docs.push({ id, data: () => clone(data) });
          if (docs.length >= limitN) break;
        }
        return { empty: docs.length === 0, docs };
      },
    };
    return queryObj;
  }

  // Serialized async queue simulates Firestore optimistic transaction atomicity.
  let txChain = Promise.resolve();

  return {
    _store: store,
    collection: (name) => makeCollection(name),
    batch() {
      const ops = [];
      return {
        set(ref, data, options = {}) {
          ops.push(() => ref.set(data, options));
        },
        async commit() {
          for (const op of ops) await op();
        },
      };
    },
    runTransaction(fn) {
      const run = txChain.then(async () => {
        const pending = [];
        const tx = {
          get: (ref) => ref.get(),
          getAll: (...refs) => Promise.all(refs.map((r) => r.get())),
          set: (ref, data, options = {}) => {
            pending.push({ ref, data, options });
          },
        };
        const out = await fn(tx);
        for (const op of pending) {
          await op.ref.set(op.data, op.options);
        }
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
  };
  return {
    async verifyIdToken(token) {
      if (tokens[token]) return tokens[token];
      throw new Error('Invalid token');
    },
  };
}

describe('Beverage Empire API integration tests', () => {
  let server;
  let baseUrl;
  let db;

  beforeEach(async () => {
    db = createMemoryFirestore();
    const app = createApp({
      adminAuth: createFakeAuth(),
      db,
      databaseId: 'test-db',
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
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  test('serves storefront, login, privacy policy, health, and public config', async () => {
    for (const route of ['/', '/site/index.html', '/login', '/privacy', '/site/privacy.html']) {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 200, `Expected 200 on ${route}`);
      const html = await res.text();
      assert.ok(!html.includes('<input type="password"'), `${route} must not contain password inputs`);
    }

    const health = await fetch(`${baseUrl}/api/health`);
    assert.deepEqual(await health.json(), { ok: true });

    const cfg = await (await fetch(`${baseUrl}/api/config`)).json();
    assert.equal(cfg.projectId, 'test-project');
    assert.equal(cfg.firestoreDatabaseId, 'test-db');
  });

  test('allows CORS for GitHub Pages origin and rejects unknown preflight origin', async () => {
    const okPreflight = await fetch(`${baseUrl}/api/orders`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://abinai9130.github.io' },
    });
    assert.equal(okPreflight.status, 204);
    assert.equal(okPreflight.headers.get('access-control-allow-origin'), 'https://abinai9130.github.io');

    const badPreflight = await fetch(`${baseUrl}/api/orders`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(badPreflight.status, 403);
    assert.equal(badPreflight.headers.get('access-control-allow-origin'), null);
  });

  test('GET /api/products seeds catalog once and hides inactive items', async () => {
    const first = await (await fetch(`${baseUrl}/api/products`)).json();
    assert.equal(first.products.length, SEED_PRODUCTS.length);
    assert.equal(first.products[0].productId, 'americano-roasted-coffee');
    assert.ok(!first.products[0].image.startsWith('/site/'), 'image path should be relative to site/');

    await db.collection('products').doc('cappuccino').set({ active: false }, { merge: true });
    const second = await (await fetch(`${baseUrl}/api/products`)).json();
    assert.equal(second.products.length, SEED_PRODUCTS.length - 1);
    assert.ok(!second.products.some((p) => p.productId === 'cappuccino'));
  });

  test('rejects unauthenticated and invalid tokens on protected endpoints', async () => {
    for (const [method, route] of [
      ['GET', '/api/orders'],
      ['POST', '/api/orders'],
      ['GET', '/api/customer'],
      ['PUT', '/api/customer'],
    ]) {
      const noToken = await fetch(`${baseUrl}${route}`, { method });
      assert.equal(noToken.status, 401, `${method} ${route} without token`);

      const badToken = await fetch(`${baseUrl}${route}`, {
        method,
        headers: { Authorization: 'Bearer forged-token' },
      });
      assert.equal(badToken.status, 401, `${method} ${route} with invalid token`);
    }
  });

  test('ignores forged client prices/discounts and computes authoritative totals server-side', async () => {
    await db.collection('carts').doc('user-a').set({
      ownerId: 'user-a',
      items: { cappuccino: 2 },
      updatedAt: new Date().toISOString(),
    });

    const res = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token-a',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem_price_test_01',
      },
      body: JSON.stringify({
        pickupName: 'Alice',
        phone: '+91 98765 43210',
        total: 1,
        discountTotal: 9999,
        items: [{ productId: 'cappuccino', quantity: 2, price: 1, unitPrice: 1, regularPrice: 1 }],
      }),
    });

    assert.equal(res.status, 201);
    const payload = await res.json();
    assert.equal(payload.duplicate, false);
    assert.equal(payload.order.ownerId, 'user-a');
    assert.equal(payload.order.total, 1000); // 2 × ₹500
    assert.equal(payload.order.regularTotal, 1500); // 2 × ₹750
    assert.equal(payload.order.discountTotal, 500);
    assert.equal(payload.order.status, 'confirmed');

    // Cart must be cleared atomically after checkout.
    const cartDoc = await db.collection('carts').doc('user-a').get();
    assert.deepEqual(cartDoc.data().items, {});

    // Customer orderCount incremented atomically.
    const custDoc = await db.collection('customers').doc('user-a').get();
    assert.equal(custDoc.data().orderCount, 1);
    assert.equal(custDoc.data().email, 'alice@example.com');
  });

  test('deduplicates repeated and concurrent checkout submissions with the same Idempotency-Key', async () => {
    const reqBody = JSON.stringify({
      pickupName: 'Alice',
      items: [{ productId: 'masala-chai', quantity: 3 }],
    });
    const makeReq = () =>
      fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-token-a',
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem_dup_guard_01',
        },
        body: reqBody,
      });

    const [r1, r2] = await Promise.all([makeReq(), makeReq()]);
    const p1 = await r1.json();
    const p2 = await r2.json();

    assert.deepEqual([r1.status, r2.status].sort(), [200, 201]);
    assert.equal(p1.order.orderId, p2.order.orderId);
    assert.equal([p1.duplicate, p2.duplicate].filter(Boolean).length, 1);

    const orders = await db.collection('orders').where('ownerId', '==', 'user-a').get();
    assert.equal(orders.docs.length, 1);

    const cust = await db.collection('customers').doc('user-a').get();
    assert.equal(cust.data().orderCount, 1);
  });

  test('validates order payloads and requires a valid Idempotency-Key', async () => {
    const badKey = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ pickupName: 'Alice', items: [{ productId: 'masala-chai', quantity: 1 }] }),
    });
    assert.equal(badKey.status, 400);

    const badQty = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token-a',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem_bad_qty_01',
      },
      body: JSON.stringify({ pickupName: 'Alice', items: [{ productId: 'masala-chai', quantity: -2 }] }),
    });
    assert.equal(badQty.status, 400);

    const missingProduct = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token-a',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem_missing_item_01',
      },
      body: JSON.stringify({ pickupName: 'Alice', items: [{ productId: 'does-not-exist', quantity: 1 }] }),
    });
    assert.equal(missingProduct.status, 400);
  });

  test('isolates orders and customer profiles per authenticated user', async () => {
    await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token-a',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem_alice_order_01',
      },
      body: JSON.stringify({ pickupName: 'Alice', items: [{ productId: 'regular-tea', quantity: 1 }] }),
    });

    const bobOrders = await (
      await fetch(`${baseUrl}/api/orders`, { headers: { Authorization: 'Bearer valid-token-b' } })
    ).json();
    assert.equal(bobOrders.orders.length, 0);

    const aliceOrders = await (
      await fetch(`${baseUrl}/api/orders`, { headers: { Authorization: 'Bearer valid-token-a' } })
    ).json();
    assert.equal(aliceOrders.orders.length, 1);

    // PUT /api/customer must not overwrite orderCount or email with forged values.
    await fetch(`${baseUrl}/api/customer`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer valid-token-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayName: 'Alice Updated',
        email: 'spoof@example.com',
        orderCount: 999,
      }),
    });
    const cust = await (
      await fetch(`${baseUrl}/api/customer`, { headers: { Authorization: 'Bearer valid-token-a' } })
    ).json();
    assert.equal(cust.customer.displayName, 'Alice Updated');
    assert.equal(cust.customer.email, 'alice@example.com');
    assert.equal(cust.customer.orderCount, 1);
  });

  test('validates and deduplicates newsletter subscriptions', async () => {
    const bad = await fetch(`${baseUrl}/api/newsletter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email' }),
    });
    assert.equal(bad.status, 400);

    const ok1 = await fetch(`${baseUrl}/api/newsletter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'Fan@Example.com' }),
    });
    const ok2 = await fetch(`${baseUrl}/api/newsletter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'fan@example.com' }),
    });
    assert.equal(ok1.status, 201);
    assert.equal(ok2.status, 201);

    const subs = await db.collection('subscribers').get();
    assert.equal(subs.docs.length, 1);
  });
});
