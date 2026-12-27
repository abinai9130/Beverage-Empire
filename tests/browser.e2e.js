// Automated headless browser E2E test suite.
// Run with: npm run test:e2e (uses preinstalled Chrome/Chromium via playwright-core)
const assert = require('node:assert/strict');
const { execSync } = require('node:child_process');
const http = require('node:http');
const { chromium } = require('playwright-core');
const { createApp, SEED_PRODUCTS, SEED_COUPONS } = require('../server');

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
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const apply = (existing, data, merge) => {
    const base = merge && existing ? clone(existing) : {};
    for (const [k, v] of Object.entries(data)) base[k] = clone(v);
    return base;
  };
  const makeRef = (col, id) => ({
    async get() {
      const d = store.get(`${col}/${id}`);
      return { exists: d !== undefined, id, data: () => clone(d) };
    },
    async set(data, opts = {}) { store.set(`${col}/${id}`, apply(store.get(`${col}/${id}`), data, Boolean(opts.merge))); },
  });
  return {
    collection(col) {
      const filters = [];
      let lim = Infinity;
      const q = {
        doc: (id) => makeRef(col, id || `id_${store.size + 1}`),
        where(f, op, v) { filters.push((d) => d[f] === v); return q; },
        limit(n) { lim = n; return q; },
        async get() {
          const docs = [];
          for (const [k, v] of store.entries()) {
            if (!k.startsWith(`${col}/`)) continue;
            if (!filters.every((fn) => fn(v))) continue;
            docs.push({ id: k.slice(col.length + 1), data: () => clone(v) });
            if (docs.length >= lim) break;
          }
          return { empty: docs.length === 0, docs };
        },
      };
      return q;
    },
    batch() {
      const ops = [];
      return { set: (r, d, o) => ops.push(() => r.set(d, o)), async commit() { for (const op of ops) await op(); } };
    },
    async runTransaction(fn) {
      const pending = [];
      const res = await fn({
        get: (r) => r.get(),
        getAll: (...rs) => Promise.all(rs.map((r) => r.get())),
        set: (r, d, o) => pending.push(() => r.set(d, o)),
      });
      for (const op of pending) await op();
      return res;
    },
  };
}

(async () => {
  const app = createApp({
    adminAuth: { async verifyIdToken() { throw new Error('Unauthorized'); } },
    db: createMemoryDb(),
    databaseId: 'e2e-db',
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
    incrementValue: (n) => n,
  });

  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://localhost:${server.address().port}`;
  const browser = await chromium.launch({
    executablePath: findChromeExecutable(),
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const tab1 = await context.newPage();
    const tab2 = await context.newPage();

    // Stub external CDN requests only if unreachable; keep all local app requests real.
    await tab1.route('https://fonts.googleapis.com/**', (r) => r.abort());
    await tab2.route('https://fonts.googleapis.com/**', (r) => r.abort());

    // 1. Menu loads with 8 items, stock badges, and 8 Add to cart buttons (no loading race).
    await tab1.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await tab1.waitForSelector('.menu-item .quantity button:has-text("Add to cart")', { timeout: 10000 });
    assert.equal(await tab1.locator('.menu-item').count(), 8);
    assert.equal(await tab1.locator('.stock-badge').count(), 8);
    assert.equal(await tab1.locator('.menu-item .quantity button:has-text("Add to cart")').count(), 8);

    // 2. Cross-tab cart sync: add Cappuccino in tab1, verify tab2 updates automatically.
    await tab2.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await tab2.waitForSelector('.menu-item .quantity button:has-text("Add to cart")', { timeout: 10000 });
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

    // 6. Mobile horizontal overflow check at 375x812 and 320x568.
    for (const vp of [{ width: 375, height: 812 }, { width: 320, height: 568 }]) {
      await tab1.setViewportSize(vp);
      await tab1.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await tab1.waitForSelector('.menu-item', { timeout: 10000 });
      const overflow = await tab1.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `Horizontal overflow at ${vp.width}px: ${overflow}px`);
    }

    console.log('E2E PASS: menu/cart race, stock badges, cross-tab sync, privacy page, login/admin gates, mobile overflow.');
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }
})();
