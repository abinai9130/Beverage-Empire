# Beverage Empire

[![CI Checks](https://github.com/abinai9130/Beverage-Empire/actions/workflows/ci.yml/badge.svg)](https://github.com/abinai9130/Beverage-Empire/actions/workflows/ci.yml)
[![Deploy Beverage Empire to GitHub Pages](https://github.com/abinai9130/Beverage-Empire/actions/workflows/pages.yml/badge.svg)](https://github.com/abinai9130/Beverage-Empire/actions/workflows/pages.yml)

Full-stack coffee & tea storefront with **Google Sign-In**, **real-time cross-tab & cross-device cart synchronization**, **inventory & stock management**, **server-verified checkout with idempotency & Razorpay/sandbox payments**, **order status tracking**, **atomic cancellation & refund locking**, **coupons & loyalty rewards**, and an **Admin dashboard with sales analytics**.

- **Live App (Cloud Run):** <https://beverage-empire-dxla7iqyya-de.a.run.app>
- **Admin Dashboard:** <https://beverage-empire-dxla7iqyya-de.a.run.app/admin>
- **GitHub Pages (connected to Cloud Run API via CORS):** <https://abinai9130.github.io/Beverage-Empire/>
- **Privacy Policy:** <https://beverage-empire-dxla7iqyya-de.a.run.app/privacy>

![Beverage Empire menu and cart preview](docs/menu-preview.png)

## Features & Security

- **Real Authentication** — Google Sign-In via Firebase Auth (`signInWithPopup`) on the header **Sign in** button, checkout prompt, `/login` (`index1.html`), and `/admin`. No password inputs exist in the repository (enforced by CI). Backend routes verify Firebase ID tokens via `firebase-admin` `verifyIdToken`.
- **Authoritative Server-Side Pricing & Inventory** — `POST /api/orders` ignores any client-submitted prices or discounts, checks live Firestore `stock`, returns `409 Conflict` when insufficient, and atomically decrements stock inside a transaction. Storefront cards display `In stock`, `Only X left`, or `Out of stock`.
- **Checkout Idempotency & Retry Safety** — Persists a non-PII `Idempotency-Key` in `sessionStorage` keyed to the cart hash so page refreshes, retries, and double-clicks deduplicate safely (`sha256(uid:key)` deterministic order ID).
- **Razorpay & Sandbox Payments** — Provider-pluggable adapter supporting live Razorpay order creation, HMAC-SHA256 signature verification, live `GET /v1/payments/:id` capture/amount/currency checks, anti-replay (`paymentIntents` + `usedPayments`), and raw-body HMAC webhook verification with event deduplication (`POST /api/webhooks/razorpay`). Runs transparently in **Pay at Pickup / Test Card (Sandbox)** mode until live `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` secrets are mounted.
- **Atomic Refund Locking & Cancellations** — Shared claim/lease transaction (`executeProtectedRefundOrCancel`) guarantees concurrent cancel/refund requests trigger at most one gateway refund call, safely releasing the lock on gateway failure and restoring stock, coupon usage, and loyalty points atomically once.
- **Order Status Tracking** — Real-time timeline (`confirmed → preparing → ready → completed`, plus `cancelled`/`refunded`) with server-enforced transition rules and `statusHistory` audit trail.
- **Coupons & Loyalty Rewards** — Promotional coupons (`WELCOME10`, `COFFEE50` seeded in Firestore `coupons/{code}`) with server-side validation, expiry, minimum order, and usage limits. Customers earn **1 point per ₹10 paid** and can redeem points (**1 pt = ₹1 off**) atomically at checkout.
- **Admin Dashboard & Sales Analytics** — `/admin` (verified `ADMIN_EMAIL` + `email_verified === true`) provides **Sales Analytics** (net revenue, AOV, discounts, refunds, 14-day SVG revenue chart, top products, low-stock alerts), **Order Queue** (status updates + refunds), **Inventory & Pricing**, **Coupons CRUD**, and **Customers**.
- **Shared-Device Privacy & Cross-Tab Cart Sync** — No order history or PII is stored in `localStorage`; signing out clears private UI/memory state immediately. Active carts sync across tabs via `BroadcastChannel` + `storage` events and across devices via Firestore `onSnapshot`.
- **Database & Security Rules** — Named Firestore Enterprise database (`beverage-empire-db`) storing `products`, `customers`, `carts`, `orders`, and server-only `coupons`, `subscribers`, `paymentIntents`, `usedPayments`, and `webhookEvents`. Protected by least-privilege `firestore.rules` (independently audited **`4/5`**).

## API Endpoints

| Route | Auth | Purpose |
| :--- | :--- | :--- |
| `GET /api/health` | Public | Health check |
| `GET /api/config` | Public | Public Firebase client config & active `paymentMode` |
| `GET /api/products` | Public | Active catalog with live `stock` & `lowStock` flags |
| `POST /api/coupons/validate` | Public | Validate coupon code against subtotal |
| `POST /api/newsletter` | Public | Validated email signup (server-only `subscribers`) |
| `POST /api/webhooks/razorpay` | Razorpay HMAC | Deduplicated async payment/refund webhook handler |
| `GET /api/me` | Bearer ID token | Caller identity & `isAdmin` flag |
| `GET /api/customer`, `PUT /api/customer` | Bearer ID token | Read/update caller profile (`displayName`, `phone`) |
| `POST /api/payments/create-order` | Bearer ID token | Server-priced gateway order & `paymentIntent` creation |
| `GET /api/orders`, `POST /api/orders` | Bearer ID token | List caller orders; idempotent server-verified checkout |
| `POST /api/orders/:orderId/cancel` | Bearer ID token | Owner-only cancel (while `confirmed`) with atomic refund lock |
| `GET /api/admin/orders`, `PATCH /api/admin/orders/:orderId/status` | Admin | Order queue & validated status transitions |
| `POST /api/admin/orders/:orderId/refund` | Admin | Atomic refund with optional restocking |
| `GET /api/admin/products`, `PUT /api/admin/products/:productId` | Admin | Inventory & pricing updates |
| `GET/POST /api/admin/coupons`, `PATCH /api/admin/coupons/:code` | Admin | Coupon management |
| `GET /api/admin/customers`, `GET /api/admin/analytics` | Admin | Customer summaries & 14-day sales analytics |

## Local Development & Testing

```bash
npm ci              # Reproducible install from package-lock.json
npm run check       # Syntax check all server & client JS files
npm test            # 14 strict integration tests (read-before-write, idempotency, Razorpay, refund locking)
npm run test:e2e    # Headless Chromium E2E test suite (playwright-core)
npm start           # Start server on http://localhost:8080
```

> Local authenticated backend routes require Google Cloud Application Default Credentials for project `primordial-airship-34flp`. Test Google Sign-In directly on the live Cloud Run or GitHub Pages URL.

## Project Structure

```text
Beverage-Empire/
├── server.js                    # Express 5 API factory, webhooks, refund locks & static serving
├── lib/commerce.js              # Seeds, coupons, loyalty, Razorpay verification & analytics helpers
├── index.html / index1.html     # Root redirect & Google Sign-In page
├── style.css / valid.js         # Sign-In page styles & auth module
├── firestore.rules              # Audited least-privilege Firestore security rules (4/5)
├── firebase-blueprint.json      # Schema definitions for all 9 collections
├── package-lock.json            # Reproducible dependency lockfile (CI uses npm ci)
├── tests/
│   ├── integration.test.js      # 14 integration tests with strict read-before-write Firestore double
│   └── browser.e2e.js           # Automated Chromium E2E test suite
├── .github/workflows/
│   ├── ci.yml                   # npm ci, syntax, tests, asset/HTML/CSS/JSON/YAML hygiene checks
│   └── pages.yml                # GitHub Pages static deployment workflow
└── site/
    ├── index.html               # Customer storefront
    ├── admin.html               # Admin dashboard & sales analytics
    ├── privacy.html             # Dedicated Privacy Policy page
    ├── css/ & images/           # Responsive styles & optimized thumbnails
    └── js/                      # api.js, firebase-client.js, menu.js, cart.js, script.js, admin.js
```
