// Automated headless browser E2E test suite (100% CDN-independent).
// Intercepts all external Firebase/font/icon CDN requests and serves local
// in-memory ESM stubs so tests run reliably offline and in CI.
// Run with: npm run test:e2e (uses preinstalled Chrome/Chromium via playwright-core)
const assert = require('node:assert/strict');
const { execSync } = require('node:child_process');
const http = require('node:http');
const { chromium } = require('playwright-core');
const { createApp, SEED_PRODUCTS, SEED_COUPONS } = require('../server');

const TEST_USERS = {
  customer: {
    uid: 'e2e-user-1',
    email: 'customer@example.com',
    displayName: 'Test Customer',
    token: 'e2e-user-token',
  },
  admin: {
    uid: 'e2e-admin-1',
    email: 'admin@example.com',
    displayName: 'Admin User',
    token: 'e2e-admin-token',
  },
};

function findChromeExecutable() {
  for (const bin of ['google-chrome', 'chromium', 'chromium-browser']) {
    try {
      const p = execSync(`which ${bin}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
      if (p) return p;
    } catch {
      // keep looking
    }
  }
  return undefined;
}

function createMemoryDb() {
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
  function queryDocs(colName, filters = [], limitN = Infinity) {
    const prefix = `${colName}/`;
    const docs = [];
    for (const [key, data] of store.entries()) {
      if (!key.startsWith(prefix)) continue;
      const matched = filters.every((f) => {
        if (typeof f === 'function') return f(data);
        if (f && f.op === '==') return data[f.field] === f.value;
        return false;
      });
      if (!matched) continue;
      docs.push({ id: key.slice(prefix.length), data: clone(data) });
      if (docs.length >= limitN) break;
    }
    return docs;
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
        const docs = queryDocs(colName, filters, limitN).map((d) => ({ id: d.id, data: () => d.data }));
        return { empty: docs.length === 0, docs };
      },
    };
    return q;
  }
  let txChain = Promise.resolve();
  return {
    _store: store,
    readDoc(colName, docId) {
      const data = store.get(`${colName}/${docId}`);
      return { exists: data !== undefined, id: docId, data: clone(data) };
    },
    writeDoc(colName, docId, data, merge = false) {
      assertValidDocId(docId);
      const key = `${colName}/${docId}`;
      store.set(key, applyData(store.get(key), data, Boolean(merge)));
    },
    queryDocs,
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

function createFirebaseAppStub() {
  return `
export function initializeApp(config) {
  return { name: '[DEFAULT]', options: config || {} };
}
`;
}

function createFirebaseAuthStub() {
  return `
const STORAGE_KEY = '__e2e_auth_profile__';
const authListeners = new Set();

function readProfile() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function toFirebaseUser(profile) {
  if (!profile) return null;
  return {
    uid: profile.uid,
    email: profile.email,
    displayName: profile.displayName,
    emailVerified: true,
    isAnonymous: false,
    tenantId: null,
    providerData: [{ providerId: 'google.com', email: profile.email }],
    async getIdToken() {
      return profile.token;
    },
  };
}

let cachedAuth = null;

function notify() {
  if (!cachedAuth) return;
  cachedAuth.currentUser = toFirebaseUser(readProfile());
  for (const cb of authListeners) {
    try { cb(cachedAuth.currentUser); } catch (err) { console.error(err); }
  }
}

window.addEventListener('storage', (event) => {
  if (event.key === STORAGE_KEY) notify();
});

export function getAuth(app) {
  if (!cachedAuth) {
    cachedAuth = { app, currentUser: toFirebaseUser(readProfile()) };
  }
  return cachedAuth;
}

export class GoogleAuthProvider {
  constructor() { this.params = {}; }
  setCustomParameters(params) { this.params = { ...this.params, ...params }; }
}

export async function signInWithPopup(auth) {
  const nextProfile = window.__E2E_NEXT_USER__ || ${JSON.stringify(TEST_USERS.customer)};
  localStorage.setItem(STORAGE_KEY, JSON.stringify(nextProfile));
  auth.currentUser = toFirebaseUser(nextProfile);
  notify();
  return { user: auth.currentUser };
}

export async function signOut(auth) {
  localStorage.removeItem(STORAGE_KEY);
  auth.currentUser = null;
  notify();
}

export function onAuthStateChanged(auth, callback) {
  authListeners.add(callback);
  queueMicrotask(() => {
    auth.currentUser = toFirebaseUser(readProfile());
    callback(auth.currentUser);
  });
  return () => authListeners.delete(callback);
}
`;
}

function createFirebaseFirestoreStub() {
  return `
export function getFirestore(app, databaseId) {
  return { app, databaseId };
}

export function doc(db, col, id) {
  return { __type: 'doc', col, id };
}

export function collection(db, col) {
  return { __type: 'collection', col };
}

export function where(field, op, value) {
  return { field, op, value };
}

export function query(colRef, ...constraints) {
  return { __type: 'query', col: colRef.col, filters: constraints };
}

export async function setDoc(docRef, data, options = {}) {
  const res = await fetch('/__e2e__/doc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      col: docRef.col,
      id: docRef.id,
      data,
      merge: Boolean(options && options.merge),
    }),
  });
  if (!res.ok) throw new Error('Stub setDoc failed');
}

export function onSnapshot(target, onNext, onError) {
  let stopped = false;
  let lastJson = null;

  async function poll() {
    if (stopped) return;
    try {
      if (target.__type === 'doc') {
        const url = '/__e2e__/doc?col=' + encodeURIComponent(target.col) + '&id=' + encodeURIComponent(target.id);
        const res = await fetch(url, { cache: 'no-store' });
        const payload = await res.json();
        const serialized = JSON.stringify(payload);
        if (!stopped && serialized !== lastJson) {
          lastJson = serialized;
          onNext({
            id: payload.id,
            exists: () => Boolean(payload.exists),
            data: () => payload.data,
          });
        }
      } else {
        const res = await fetch('/__e2e__/query', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ col: target.col, filters: target.filters || [] }),
        });
        const payload = await res.json();
        const serialized = JSON.stringify(payload);
        if (!stopped && serialized !== lastJson) {
          lastJson = serialized;
          const docs = (payload.docs || []).map((d) => ({ id: d.id, data: () => d.data }));
          onNext({ empty: docs.length === 0, docs });
        }
      }
    } catch (err) {
      if (!stopped && onError) onError(err);
    }
  }

  poll();
  const timer = setInterval(poll, 100);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
`;
}

async function installOfflineRoutes(context, baseUrl, db, unexpectedExternalRequests) {
  const firebaseAppStub = createFirebaseAppStub();
  const firebaseAuthStub = createFirebaseAuthStub();
  const firebaseFirestoreStub = createFirebaseFirestoreStub();

  await context.route('**/*', async (route) => {
    const req = route.request();
    const rawUrl = req.url();

    if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) {
      await route.continue();
      return;
    }

    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      await route.abort();
      return;
    }

    // In-memory Firestore stub bridge (never hits the Express server or external network).
    if (parsed.origin === baseUrl && parsed.pathname === '/__e2e__/doc') {
      if (req.method() === 'GET') {
        const col = parsed.searchParams.get('col') || '';
        const id = parsed.searchParams.get('id') || '';
        const snap = db.readDoc(col, id);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(snap),
        });
        return;
      }
      if (req.method() === 'POST') {
        const body = JSON.parse(req.postData() || '{}');
        db.writeDoc(body.col, body.id, body.data || {}, Boolean(body.merge));
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true }),
        });
        return;
      }
    }

    if (parsed.origin === baseUrl && parsed.pathname === '/__e2e__/query' && req.method() === 'POST') {
      const body = JSON.parse(req.postData() || '{}');
      const docs = db.queryDocs(body.col, body.filters || []);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ docs }),
      });
      return;
    }

    // Allow all local app traffic directly to the test Express server.
    if (parsed.origin === baseUrl) {
      await route.continue();
      return;
    }

    // Stub Firebase ESM SDK modules locally (zero external CDN traffic).
    if (parsed.hostname === 'www.gstatic.com' && parsed.pathname.includes('/firebasejs/')) {
      if (parsed.pathname.endsWith('/firebase-app.js')) {
        await route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body: firebaseAppStub });
        return;
      }
      if (parsed.pathname.endsWith('/firebase-auth.js')) {
        await route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body: firebaseAuthStub });
        return;
      }
      if (parsed.pathname.endsWith('/firebase-firestore.js')) {
        await route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body: firebaseFirestoreStub });
        return;
      }
    }

    // Stub cosmetic external font/icon CDNs with empty responses.
    if (
      parsed.hostname === 'fonts.googleapis.com' ||
      parsed.hostname === 'unpkg.com'
    ) {
      await route.fulfill({ status: 200, contentType: 'text/css; charset=utf-8', body: '' });
      return;
    }
    if (parsed.hostname === 'fonts.gstatic.com') {
      await route.fulfill({ status: 200, contentType: 'font/woff2', body: Buffer.alloc(0) });
      return;
    }

    // Fail the test if any unexpected external origin is requested.
    unexpectedExternalRequests.push(rawUrl);
    await route.abort();
  });
}

(async () => {
  const db = createMemoryDb();
  const app = createApp({
    adminAuth: {
      async verifyIdToken(token) {
        if (token === TEST_USERS.customer.token) {
          return {
            uid: TEST_USERS.customer.uid,
            email: TEST_USERS.customer.email,
            name: TEST_USERS.customer.displayName,
            email_verified: true,
          };
        }
        if (token === TEST_USERS.admin.token) {
          return {
            uid: TEST_USERS.admin.uid,
            email: TEST_USERS.admin.email,
            name: TEST_USERS.admin.displayName,
            email_verified: true,
          };
        }
        throw new Error('Unauthorized');
      },
    },
    db,
    databaseId: 'e2e-db',
    adminEmail: TEST_USERS.admin.email,
    seedProducts: SEED_PRODUCTS,
    seedCoupons: SEED_COUPONS,
    firebaseConfig: {
      apiKey: 'fake-key',
      authDomain: 'fake.firebaseapp.com',
      projectId: 'fake-proj',
      storageBucket: 'fake.firebasestorage.app',
      messagingSenderId: '1',
      appId: '1:1:web:1',
    },
    incrementValue: (n) => ({ __inc: n }),
  });

  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://localhost:${server.address().port}`;
  const browser = await chromium.launch({
    executablePath: findChromeExecutable(),
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const pageErrors = [];
  const consoleErrors = [];
  const unexpectedExternalRequests = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await installOfflineRoutes(context, baseUrl, db, unexpectedExternalRequests);

    const tab1 = await context.newPage();
    const tab2 = await context.newPage();
    for (const p of [tab1, tab2]) {
      p.on('pageerror', (err) => pageErrors.push(err.message));
      p.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
    }

    // 1. Menu loads with 8 items, stock badges, and 8 Add to cart buttons (no loading race).
    await tab1.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await tab1.waitForSelector('.menu-item .quantity button:has-text("Add to cart")', { timeout: 10000 });
    assert.equal(await tab1.locator('.menu-item').count(), 8);
    assert.equal(await tab1.locator('.stock-badge').count(), 8);
    assert.equal(await tab1.locator('.menu-item .quantity button:has-text("Add to cart")').count(), 8);

    // 2. Cross-tab cart sync: add Cappuccino in tab1, verify tab2 updates automatically.
    await tab2.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await tab2.waitForSelector('.menu-item .quantity button:has-text("Add to cart")', { timeout: 10000 });
    await tab1.bringToFront();
    await tab1.locator('.menu-item[data-product-id="cappuccino"] button:has-text("Add to cart")').click();
    await tab2.waitForFunction(() => document.querySelector('#cart strong')?.textContent.includes('₹500'), { timeout: 5000 });

    // 3. Reload keeps cart and shows no legacy order history key in localStorage.
    await tab1.reload({ waitUntil: 'domcontentloaded' });
    await tab1.waitForSelector('#cart:not([hidden])', { timeout: 10000 });
    const legacyKey = await tab1.evaluate(() => localStorage.getItem('beverage-empire.orders.v1'));
    assert.equal(legacyKey, null);

    // 4. Footer Privacy Policy link is visible and clickable at desktop height.
    await tab1.locator('footer').scrollIntoViewIfNeeded();
    const privLink = tab1.locator('footer a[href="privacy.html"]');
    assert.equal(await privLink.isVisible(), true);
    await privLink.click();
    await tab1.waitForSelector('h1:has-text("Privacy Policy")');

    // 5. Login & Admin pages render cleanly with zero password inputs.
    await tab1.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded' });
    assert.equal(await tab1.locator('input[type="password"]').count(), 0);
    assert.equal(await tab1.locator('#google-signin-btn').isVisible(), true);

    await tab1.goto(`${baseUrl}/admin`, { waitUntil: 'domcontentloaded' });
    assert.equal(await tab1.locator('#admin-signin-btn').isVisible(), true);

    // 6. Authenticated customer checkout (stubbed Google auth), idempotency key persistence,
    //    coupon WELCOME10, sandbox payment, stock decrement, order history, cancel/refund & sign-out privacy.
    await tab1.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await tab1.waitForSelector('.menu-item .quantity button:has-text("Add to cart")', { timeout: 10000 });
    await tab1.evaluate((user) => { window.__E2E_NEXT_USER__ = user; }, TEST_USERS.customer);
    await tab1.locator('#auth-action-btn').click();
    await tab1.waitForFunction(() => document.querySelector('#auth-action-btn')?.textContent === 'Sign out', { timeout: 5000 });
    assert.equal(await tab1.locator('#auth-user-label').textContent(), 'Test');
    assert.equal(await tab1.locator('#admin-nav-link').isHidden(), true);

    // Cart should still hold Cappuccino (₹500) after sign-in.
    await tab1.waitForFunction(() => document.querySelector('#cart strong')?.textContent.includes('₹500'), { timeout: 5000 });
    await tab1.locator('#checkout').click();
    await tab1.waitForSelector('#order[open]', { timeout: 5000 });
    assert.ok((await tab1.locator('#order-account').textContent()).includes(TEST_USERS.customer.email));

    // Checkout retry key is stored in sessionStorage and survives page reload while cart is unchanged.
    const savedKeyBeforeReload = await tab1.evaluate(() =>
      JSON.parse(sessionStorage.getItem('beverage-empire.checkout-key.v1') || 'null')
    );
    assert.ok(savedKeyBeforeReload && savedKeyBeforeReload.key && savedKeyBeforeReload.cartHash === 'cappuccino:1');
    await tab1.reload({ waitUntil: 'domcontentloaded' });
    await tab1.waitForSelector('#checkout:not([hidden])', { timeout: 10000 });
    const savedKeyAfterReload = await tab1.evaluate(() =>
      JSON.parse(sessionStorage.getItem('beverage-empire.checkout-key.v1') || 'null')
    );
    assert.equal(savedKeyAfterReload?.key, savedKeyBeforeReload.key);

    // Re-open checkout, verify empty #order-error stays hidden, apply WELCOME10, pay with sandbox card.
    await tab1.locator('#checkout').click();
    await tab1.waitForSelector('#order[open]', { timeout: 5000 });
    assert.equal(await tab1.locator('#order-error').isHidden(), true);
    await tab1.locator('#order input[name="coupon"]').fill('WELCOME10');
    await tab1.locator('#apply-coupon-btn').click();
    await tab1.waitForFunction(
      () => document.querySelector('#coupon-status')?.textContent.includes('WELCOME10 applied: −₹50'),
      { timeout: 5000 }
    );
    assert.ok((await tab1.locator('#order-total').textContent()).includes('₹450'));

    await tab1.locator('#order input[name="pickup"]').fill('Test Customer');
    await tab1.locator('#order select[name="paymentMethod"]').selectOption('sandbox_card');
    await tab1.locator('#order button[type="submit"]').click();
    await tab1.waitForSelector('#order-receipt:not([hidden])', { timeout: 5000 });
    assert.equal(await tab1.locator('#order .checkout-extras').isHidden(), true);
    const receiptText = await tab1.locator('#order-receipt').textContent();
    assert.ok(receiptText.includes('Order ID:'));
    assert.ok(receiptText.includes('Status: confirmed'));
    assert.ok(receiptText.includes('Payment: paid'));
    assert.ok((await tab1.locator('#order-total').textContent()).includes('₹450'));

    // Idempotency key clears once order is confirmed.
    assert.equal(
      await tab1.evaluate(() => sessionStorage.getItem('beverage-empire.checkout-key.v1')),
      null
    );
    await tab1.locator('#close-order').click();

    // 6b. Razorpay modal suspension regression: #order <dialog> must close before rzp.open()
    //     so the browser Top Layer never blocks Razorpay's iframe, and reopen on dismiss.
    const rzpPage = await context.newPage();
    rzpPage.on('pageerror', (err) => pageErrors.push(err.message));
    await rzpPage.route(`${baseUrl}/api/config`, async (route) => {
      const resp = await route.fetch();
      const json = await resp.json();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...json, paymentMode: 'razorpay', razorpayKeyId: 'rzp_test_stub' }),
      });
    });
    await rzpPage.route(`${baseUrl}/api/payments/create-order`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          mode: 'razorpay',
          gatewayOrderId: 'order_stub_top_layer',
          amount: 500,
          amountPaise: 50000,
          currency: 'INR',
          keyId: 'rzp_test_stub',
        }),
      });
    });
    await rzpPage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await rzpPage.waitForSelector('.menu-item .quantity button:has-text("Add to cart")', { timeout: 10000 });
    await rzpPage.locator('.menu-item[data-product-id="cappuccino"] button:has-text("Add to cart")').click();
    await rzpPage.evaluate(() => {
      window.__E2E_RZP_STATE__ = { dialogOpenDuringRzp: null };
      window.Razorpay = function StubRazorpay(opts) {
        this.open = () => {
          window.__E2E_RZP_STATE__.dialogOpenDuringRzp = document.querySelector('#order').open;
          setTimeout(() => opts.modal.ondismiss(), 20);
        };
        this.on = () => {};
      };
    });
    await rzpPage.locator('#checkout').click();
    await rzpPage.waitForSelector('#order[open]', { timeout: 5000 });
    await rzpPage.locator('#order select[name="paymentMethod"]').selectOption('razorpay');
    await rzpPage.locator('#order input[name="pickup"]').fill('Test Customer');
    await rzpPage.locator('#order button[type="submit"]').click();
    await rzpPage.waitForFunction(
      () => document.querySelector('#order')?.open && document.querySelector('#order-error')?.textContent.includes('Payment cancelled.'),
      { timeout: 5000 }
    );
    const dialogOpenDuringRzp = await rzpPage.evaluate(() => window.__E2E_RZP_STATE__.dialogOpenDuringRzp);
    assert.equal(dialogOpenDuringRzp, false, '#order <dialog> must close while Razorpay Checkout is open');
    assert.equal(await rzpPage.locator('#order-error').isVisible(), true);
    await rzpPage.close();
    // Clear the cart item added by rzpPage so later checks stay tidy.
    await tab1.bringToFront();
    await tab1.evaluate(() => { localStorage.removeItem('beverage-empire.cart.v2'); });

    // Verify stock decremented (30 -> 29) on server.
    const stockAfterOrder = await tab1.evaluate(async () => {
      const r = await fetch('/api/products');
      const d = await r.json();
      return d.products.find((p) => p.productId === 'cappuccino')?.stock;
    });
    assert.equal(stockAfterOrder, 29);

    // Order history updates live from stubbed Firestore snapshot; cancel restores stock & refunds.
    await tab1.waitForFunction(
      () => document.querySelector('#order-history summary')?.textContent.includes('Your order history (1)'),
      { timeout: 5000 }
    );
    await tab1.locator('#order-history summary').click();
    const orderCard = tab1.locator('#order-history .order-history-item').first();
    assert.ok((await orderCard.textContent()).includes('Total ₹450'));
    assert.ok((await orderCard.textContent()).includes('+45 pts'));
    assert.equal(await orderCard.locator('.reorder-btn').isVisible(), true);
    assert.equal(await tab1.locator('#recommendations').isVisible(), true);
    assert.equal(await tab1.locator('#loyalty-card').isVisible(), true);
    await orderCard.locator('.cancel-order-btn').click();
    await tab1.waitForFunction(
      () => document.querySelector('#order-history .status-pill')?.textContent === 'Refunded',
      { timeout: 5000 }
    );
    const stockAfterCancel = await tab1.evaluate(async () => {
      const r = await fetch('/api/products');
      const d = await r.json();
      return d.products.find((p) => p.productId === 'cappuccino')?.stock;
    });
    assert.equal(stockAfterCancel, 30);

    // 6c. Product customization modal adds server-verified Large (+₹50) surcharge cleanly.
    await tab1.locator('.menu-item[data-product-id="cappuccino"] .card-customize-btn').click();
    await tab1.waitForSelector('#customize-modal[open]', { timeout: 5000 });
    await tab1.locator('#customize-form label:has(input[name="size"][value="Large"])').click();
    await tab1.locator('#customize-form label:has(input[name="milk"][value="Oat"])').click();
    assert.ok((await tab1.locator('#customize-save-btn').textContent()).includes('₹550'));
    await tab1.locator('#customize-save-btn').click();
    await tab1.waitForFunction(() => document.querySelector('#cart strong')?.textContent.includes('₹550'), { timeout: 5000 });
    await tab1.locator('#cart-action').click();

    // 7. Admin gate denies non-admin customer; allows admin stub & loads Analytics / Orders / Inventory.
    await tab1.goto(`${baseUrl}/admin`, { waitUntil: 'domcontentloaded' });
    await tab1.waitForFunction(
      () => document.querySelector('#gate-title')?.textContent === 'Access Denied',
      { timeout: 5000 }
    );
    await tab1.locator('#admin-signout-btn').click();
    await tab1.waitForSelector('#admin-signin-btn:not([hidden])', { timeout: 5000 });
    await tab1.evaluate((user) => { window.__E2E_NEXT_USER__ = user; }, TEST_USERS.admin);
    await tab1.locator('#admin-signin-btn').click();
    await tab1.waitForSelector('#admin-app:not([hidden])', { timeout: 5000 });
    await tab1.waitForSelector('#kpi-grid .kpi-card', { timeout: 5000 });
    assert.ok(await tab1.locator('#revenue-chart svg').isVisible());
    await tab1.locator('.admin-tab[data-tab="orders"]').click();
    await tab1.waitForSelector('#orders-table-wrap tbody tr', { timeout: 5000 });
    assert.ok((await tab1.locator('#orders-table-wrap').textContent()).includes('refunded'));
    await tab1.locator('.admin-tab[data-tab="inventory"]').click();
    await tab1.waitForSelector('#inventory-table-wrap tbody tr', { timeout: 5000 });
    assert.equal(await tab1.locator('#inventory-table-wrap tbody tr').count(), 8);

    // Sign out clears private UI immediately on storefront.
    await tab1.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await tab1.waitForFunction(() => document.querySelector('#auth-action-btn')?.textContent === 'Sign out', { timeout: 5000 });
    await tab1.locator('#auth-action-btn').click();
    await tab1.waitForFunction(() => document.querySelector('#auth-action-btn')?.textContent === 'Sign in', { timeout: 5000 });
    assert.equal(await tab1.locator('#order-history').isHidden(), true);

    // 8. Mobile horizontal overflow & bottom navigation check at 375x812 and 320x568.
    for (const vp of [{ width: 375, height: 812 }, { width: 320, height: 568 }]) {
      await tab1.setViewportSize(vp);
      await tab1.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await tab1.waitForSelector('.menu-item', { timeout: 10000 });
      assert.equal(await tab1.locator('.mobile-bottom-nav').isVisible(), true);
      const overflow = await tab1.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `Horizontal overflow at ${vp.width}px: ${overflow}px`);
    }

    assert.deepEqual(unexpectedExternalRequests, [], `Unexpected external CDN requests: ${unexpectedExternalRequests.join(', ')}`);
    assert.deepEqual(pageErrors, [], `Uncaught page errors: ${pageErrors.join(' | ')}`);
    assert.deepEqual(consoleErrors, [], `Console errors: ${consoleErrors.join(' | ')}`);

    console.log(
      'E2E PASS: offline CDN independence, menu/cart race, cross-tab sync, privacy page, ' +
      'stubbed auth checkout (WELCOME10 + sandbox + stock + refund), customize modal, ' +
      'recommendations, order again, digital loyalty card, mobile bottom nav, admin dashboard, mobile overflow.'
    );
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }
})();
