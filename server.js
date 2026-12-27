const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

const ROOT_DIR = __dirname;
const SITE_DIR = path.join(ROOT_DIR, 'site');
const CONFIG_PATH = path.join(ROOT_DIR, 'firebase-applet-config.json');

const firebaseConfig = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
const DATABASE_ID = firebaseConfig.firestoreDatabaseId || 'beverage-empire-db';

const adminApp = initializeApp({
  credential: applicationDefault(),
  projectId: firebaseConfig.projectId,
});
const adminAuth = getAuth(adminApp);
const db = getFirestore(adminApp, DATABASE_ID);

const SEED_PRODUCTS = [
  {
    productId: 'americano-roasted-coffee',
    name: 'Americano Roasted Coffee',
    category: 'Coffee',
    description: 'Medium roast coffees reach 400-430 degrees Fahrenheit and are typically roasted a little beyond first crack, but not all the way to second crack.',
    price: 350,
    regularPrice: 420,
    image: '/site/images/menuImg1.png',
    active: true,
    sortOrder: 1,
  },
  {
    productId: 'regular-black-tea',
    name: 'Regular Black Tea',
    category: 'Tea',
    description: 'Black tea is a type of tea that is more oxidized than oolong, yellow, white and green teas. Black tea is generally stronger in flavour than other teas.',
    price: 50,
    regularPrice: 75,
    image: '/site/images/menuImg2.png',
    active: true,
    sortOrder: 2,
  },
  {
    productId: 'cappuccino',
    name: 'Cappuccino',
    category: 'Coffee',
    description: 'A cappuccino is an espresso-based coffee drink and is traditionally prepared with steamed milk foam (microfoam).',
    price: 500,
    regularPrice: 750,
    image: '/site/images/menuImg3.png',
    active: true,
    sortOrder: 3,
  },
  {
    productId: 'regular-tea',
    name: 'Regular Tea',
    category: 'Tea',
    description: 'Tea, a beverage produced by steeping in freshly boiled water the young leaves and leaf buds of the tea plant.',
    price: 45,
    regularPrice: 60,
    image: '/site/images/menuImg4.png',
    active: true,
    sortOrder: 4,
  },
  {
    productId: 'iced-caramel-latte',
    name: 'Iced Caramel Latte',
    category: 'Cold Coffee',
    description: 'Chilled double espresso layered over cold milk and ice, finished with a smooth buttery caramel swirl.',
    price: 290,
    regularPrice: 340,
    image: '/site/images/menuImg5.jpg',
    active: true,
    sortOrder: 5,
  },
  {
    productId: 'classic-cold-brew',
    name: 'Classic Cold Brew',
    category: 'Cold Coffee',
    description: 'Slow-steeped for 16 hours in cold water for low acidity, rich cocoa notes, and a crisp refreshing finish over ice.',
    price: 260,
    regularPrice: 320,
    image: '/site/images/menuImg6.jpg',
    active: true,
    sortOrder: 6,
  },
  {
    productId: 'masala-chai',
    name: 'Masala Chai',
    category: 'Tea',
    description: 'Full-bodied Assam black tea simmered with milk, crushed cardamom, ginger, and warm cinnamon spice.',
    price: 80,
    regularPrice: 100,
    image: '/site/images/menuImg7.jpg',
    active: true,
    sortOrder: 7,
  },
  {
    productId: 'butter-croissant',
    name: 'Butter Croissant',
    category: 'Snacks',
    description: 'Freshly baked golden pastry with flaky, laminated butter layers — crafted to pair with espresso or chai.',
    price: 160,
    regularPrice: 200,
    image: '/site/images/menuImg8.jpg',
    active: true,
    sortOrder: 8,
  },
];

let seedPromise = null;
async function ensureProductsSeeded() {
  if (!seedPromise) {
    seedPromise = (async () => {
      const col = db.collection('products');
      const snap = await col.limit(1).get();
      if (!snap.empty) return;
      const batch = db.batch();
      for (const product of SEED_PRODUCTS) {
        batch.set(col.doc(product.productId), product, { merge: true });
      }
      await batch.commit();
      console.log(`Seeded ${SEED_PRODUCTS.length} products into Firestore (${DATABASE_ID}).`);
    })().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

// Security headers for shared-device safety
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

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
    req.user = decoded;
    return next();
  } catch (err) {
    console.warn('Token verification failed:', err.message);
    return res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[\d\s-]{8,18}$/;

app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

app.get('/api/config', (req, res) => {
  res.json({
    apiKey: firebaseConfig.apiKey,
    authDomain: firebaseConfig.authDomain,
    projectId: firebaseConfig.projectId,
    storageBucket: firebaseConfig.storageBucket,
    messagingSenderId: firebaseConfig.messagingSenderId,
    appId: firebaseConfig.appId,
    firestoreDatabaseId: DATABASE_ID,
  });
});

app.get('/api/products', async (req, res) => {
  try {
    await ensureProductsSeeded();
    const snap = await db.collection('products').where('active', '==', true).get();
    const products = snap.docs
      .map((doc) => {
        const d = doc.data();
        return {
          productId: d.productId || doc.id,
          name: d.name,
          category: d.category,
          description: d.description,
          price: Number(d.price),
          regularPrice: Number(d.regularPrice),
          image: d.image,
          active: Boolean(d.active),
          sortOrder: Number(d.sortOrder || 0),
        };
      })
      .sort((a, b) => a.sortOrder - b.sortOrder);
    return res.json({ products });
  } catch (err) {
    console.error('GET /api/products failed:', err);
    return res.status(500).json({ error: 'Unable to load menu items right now.' });
  }
});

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
          lastOrderAt: null,
        },
      });
    }
    return res.json({ customer: doc.data() });
  } catch (err) {
    console.error('GET /api/customer failed:', err);
    return res.status(500).json({ error: 'Unable to load account details.' });
  }
});

app.put('/api/customer', requireAuth, async (req, res) => {
  const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';

  if (!displayName || displayName.length > 60) {
    return res.status(400).json({ error: 'Display name must be between 1 and 60 characters.' });
  }
  if (phone && !PHONE_RE.test(phone)) {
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

app.get('/api/orders', requireAuth, async (req, res) => {
  try {
    const snap = await db
      .collection('orders')
      .where('ownerId', '==', req.user.uid)
      .get();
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
  const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
  const pickupName = typeof req.body?.pickupName === 'string' ? req.body.pickupName.trim() : '';
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';

  if (!pickupName || pickupName.length > 60) {
    return res.status(400).json({ error: 'Pickup name must be between 1 and 60 characters.' });
  }
  if (phone && !PHONE_RE.test(phone)) {
    return res.status(400).json({ error: 'Please enter a valid contact phone number or leave it blank.' });
  }
  if (rawItems.length === 0 || rawItems.length > 25) {
    return res.status(400).json({ error: 'Order must contain between 1 and 25 distinct items.' });
  }

  // Merge duplicate productIds and validate strictly (ignoring any client-sent prices/discounts)
  const quantityMap = new Map();
  for (const entry of rawItems) {
    const productId = typeof entry?.productId === 'string' ? entry.productId.trim() : '';
    const quantity = Number(entry?.quantity);
    if (!/^[a-z0-9-]{1,64}$/.test(productId)) {
      return res.status(400).json({ error: 'Invalid product identifier.' });
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      return res.status(400).json({ error: `Invalid quantity for "${productId}". Must be an integer from 1 to 99.` });
    }
    const nextQty = (quantityMap.get(productId) || 0) + quantity;
    if (nextQty > 99) {
      return res.status(400).json({ error: `Maximum quantity of 99 exceeded for "${productId}".` });
    }
    quantityMap.set(productId, nextQty);
  }

  try {
    await ensureProductsSeeded();
    const orderRef = db.collection('orders').doc();
    const customerRef = db.collection('customers').doc(req.user.uid);
    const cartRef = db.collection('carts').doc(req.user.uid);
    const productIds = [...quantityMap.keys()];
    const productRefs = productIds.map((id) => db.collection('products').doc(id));

    const orderRecord = await db.runTransaction(async (tx) => {
      const productDocs = await tx.getAll(...productRefs);
      const customerDoc = await tx.get(customerRef);

      const pricedItems = [];
      let regularTotal = 0;
      let total = 0;

      for (let i = 0; i < productIds.length; i++) {
        const pid = productIds[i];
        const snap = productDocs[i];
        if (!snap.exists) {
          const err = new Error(`Menu item "${pid}" was not found.`);
          err.statusCode = 400;
          throw err;
        }
        const product = snap.data();
        if (!product.active) {
          const err = new Error(`"${product.name || pid}" is currently unavailable.`);
          err.statusCode = 400;
          throw err;
        }

        const unitPrice = Math.round(Number(product.price));
        const unitRegularPrice = Math.round(Math.max(Number(product.regularPrice), unitPrice));
        const qty = quantityMap.get(pid);
        const subtotal = unitPrice * qty;
        const lineRegular = unitRegularPrice * qty;
        const lineDiscount = lineRegular - subtotal;

        regularTotal += lineRegular;
        total += subtotal;

        pricedItems.push({
          productId: pid,
          name: product.name,
          quantity: qty,
          unitPrice,
          unitRegularPrice,
          subtotal,
          discount: lineDiscount,
        });
      }

      const discountTotal = regularTotal - total;
      const now = new Date().toISOString();
      const record = {
        orderId: orderRef.id,
        ownerId: req.user.uid,
        customerEmail: req.user.email || '',
        pickupName,
        items: pricedItems,
        regularTotal,
        discountTotal,
        total,
        currency: 'INR',
        status: 'confirmed',
        createdAt: now,
      };

      tx.set(orderRef, record);

      const customerUpdate = {
        ownerId: req.user.uid,
        displayName: pickupName,
        email: req.user.email || '',
        lastOrderAt: now,
        updatedAt: now,
        orderCount: customerDoc.exists ? FieldValue.increment(1) : 1,
      };
      if (phone) {
        customerUpdate.phone = phone;
      }
      tx.set(customerRef, customerUpdate, { merge: true });

      tx.set(cartRef, {
        ownerId: req.user.uid,
        items: {},
        updatedAt: now,
      });

      return record;
    });

    return res.status(201).json({ order: orderRecord });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('POST /api/orders failed:', err);
    return res.status(500).json({ error: 'Unable to process order right now. Please try again.' });
  }
});

app.post('/api/newsletter', async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!email || email.length > 160 || !EMAIL_RE.test(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  try {
    const id = crypto.createHash('sha256').update(email).digest('hex').slice(0, 32);
    await db.collection('subscribers').doc(id).set(
      {
        email,
        subscribedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    return res.status(201).json({ ok: true, message: `Thanks! ${email} is subscribed.` });
  } catch (err) {
    console.error('POST /api/newsletter failed:', err);
    return res.status(500).json({ error: 'Unable to save subscription right now.' });
  }
});

// Serve static assets
app.use('/site', express.static(SITE_DIR));
app.get('/', (req, res) => res.sendFile(path.join(SITE_DIR, 'index.html')));
app.get('/login', (req, res) => res.sendFile(path.join(ROOT_DIR, 'index1.html')));
app.get('/index1.html', (req, res) => res.sendFile(path.join(ROOT_DIR, 'index1.html')));
app.get('/index.html', (req, res) => res.sendFile(path.join(SITE_DIR, 'index.html')));
app.get('/style.css', (req, res) => res.sendFile(path.join(ROOT_DIR, 'style.css')));
app.get('/valid.js', (req, res) => res.sendFile(path.join(ROOT_DIR, 'valid.js')));
app.get('/bg_img.jpg', (req, res) => res.sendFile(path.join(ROOT_DIR, 'bg_img.jpg')));

const port = Number(process.env.PORT || 8080);
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
app.listen(port, host, () => {
  console.log(`Beverage Empire running at http://localhost:${port}`);
});
