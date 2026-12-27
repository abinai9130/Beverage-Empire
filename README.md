# Beverage Empire

[![CI Checks](https://github.com/abinai9130/Beverage-Empire/actions/workflows/ci.yml/badge.svg)](https://github.com/abinai9130/Beverage-Empire/actions/workflows/ci.yml)

Full-stack coffee & tea storefront with **Google Sign-In**, **real-time cross-tab & cross-device cart synchronization**, **server-side checkout with authoritative price & discount verification**, **private per-user order history**, and persistent storage for **products, customers, carts, orders, and newsletter signups**.

**Live app (full stack):** <https://beverage-empire-dxla7iqyya-de.a.run.app>  
*(Also reachable at <https://beverage-empire-1077813548759.asia-east1.run.app>. Static GitHub Pages mirror does not host `/api/*` endpoints.)*

![Beverage Empire menu and cart preview](docs/menu-preview.png)

## Features & Security Fixes

- **Real Authentication (No Demo Password Form)** — Google Sign-In via Firebase Auth (`signInWithPopup`) on the header **Sign in** button, checkout prompt, and `/login` (`index1.html`). Backend routes verify Firebase ID tokens with `firebase-admin` `verifyIdToken`.
- **Authoritative Server-Side Pricing & Checkout** — `POST /api/orders` accepts only `productId` and integer `quantity` (`1..99`), ignores any client-submitted prices or discounts, reads authoritative prices straight from Firestore inside a transaction, computes totals/savings server-side, updates customer order counts, and clears the active cart atomically.
- **Persistent Database** — Dedicated Firestore Enterprise database (`beverage-empire-db`) storing `products`, `customers`, `carts`, `orders`, and server-only `subscribers`, protected by least-privilege `firestore.rules` (audited `4/5`).
- **Order History Privacy on Shared Devices** — Zero order history or customer PII is stored in `localStorage` (legacy `beverage-empire.orders.v1` is removed on load). Order history is fetched only inside `onAuthStateChanged`, strictly scoped to `ownerId == request.auth.uid`, and cleared immediately from memory/UI on sign-out.
- **Cross-Tab Cart Synchronization** — Instant updates across browser tabs via `BroadcastChannel` + `storage` event fallback, plus real-time Firestore `onSnapshot` sync across devices when signed in.
- **Interactive Menu (8 Items, 4 Categories)** — Loaded dynamically from `GET /api/products` with description search, category filters (`Coffee`, `Cold Coffee`, `Tea`, `Snacks`), sorting (`Featured`, `Price: Low to High`, `Price: High to Low`, `Name: A–Z`), and server-backed newsletter signup (`POST /api/newsletter`).

## API Endpoints

| Route | Auth | Purpose |
| :--- | :--- | :--- |
| `GET /api/health` | Public | Health check |
| `GET /api/config` | Public | Public Firebase Web SDK client config |
| `GET /api/products` | Public | Authoritative active menu catalog from Firestore |
| `POST /api/newsletter` | Public | Validated email signup stored in server-only `subscribers` |
| `GET /api/customer`, `PUT /api/customer` | Bearer ID token | Read/update signed-in customer profile (`displayName`, `phone`) |
| `GET /api/orders` | Bearer ID token | Read signed-in caller's orders (`ownerId == uid`) |
| `POST /api/orders` | Bearer ID token | Atomic server-verified checkout & receipt generation |

## Run Locally

```bash
npm install   # or: bun install
npm run check
npm start
```

> Local authenticated backend routes require Google Cloud Application Default Credentials for project `primordial-airship-34flp`. Test Google Sign-In directly on the live Cloud Run URL.
