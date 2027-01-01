# Beverage Empire

[![CI Checks](https://github.com/abinai9130/Beverage-Empire/actions/workflows/ci.yml/badge.svg)](https://github.com/abinai9130/Beverage-Empire/actions/workflows/ci.yml)
[![Deploy Beverage Empire to GitHub Pages](https://github.com/abinai9130/Beverage-Empire/actions/workflows/pages.yml/badge.svg)](https://github.com/abinai9130/Beverage-Empire/actions/workflows/pages.yml)

A modern luxury café storefront and staff portal for **Beverage Empire** (Nagercoil, Tamil Nadu). Customers can customize drinks, order ahead for pickup, earn and redeem loyalty points, and track preparation live — while staff manage orders, inventory, coupons, refunds, and revenue analytics from one dashboard.

- **Live Storefront (GitHub Pages):** https://abinai9130.github.io/Beverage-Empire/
- **Live Backend & Full Stack (Cloud Run):** https://beverage-empire-1077813548759.asia-east1.run.app

![Beverage Empire editorial storefront](docs/hero-preview.png)

[Features](#features) · [Local setup](#local-development) · [Tests](#testing) · [Operations](docs/operations.md)

## Tech Stack

| Layer | Technology |
|---|---|
| **Frontend** | React + TypeScript (`strict: true`) |
| **Build Tool** | Vite (multi-page build: storefront, admin, privacy) |
| **Styling** | Tailwind CSS v4 (`@tailwindcss/vite`) |
| **Animations** | Motion (`motion/react`, respects `prefers-reduced-motion`) |
| **Icons** | Lucide (`lucide-react`) |
| **Backend** | Express.js (`server.js`) |
| **Database** | Google Cloud Firestore |
| **Authentication** | Firebase Auth (Google Sign-In, no passwords stored) |
| **Payments** | Razorpay Standard Checkout + Sandbox test mode |
| **Deployment** | GitHub Pages (frontend) & Google Cloud Run (full stack) |

## Features

See the [pickup guide](docs/ordering.md) for customization and rewards, or the [staff guide](docs/staff.md) for orders and sales reports. The [two-minute walkthrough](docs/demo-script.md) covers the demo flow.

### Storefront & Ordering
- **Editorial Modern Luxury Café UI:** Custom crown-and-cup brand logo (`BrandLogo.tsx`), warm Espresso (`#2C1810`), Ivory (`#FAF7F2`), Caramel (`#B87544`), Matcha (`#657B58`), Latte (`#E8D5C0`), and Charcoal (`#242424`) palette, `Fraunces` + `Plus Jakarta Sans` typography, and an opt-in **Dark Roast theme** toggle.
- **Product Catalogue:** Live IST store availability popover, scrollable category strip (`All`, `Coffee`, `Cold Coffee`, `Tea`, `Snacks`), full-width mobile search row, sorting, availability indicators (`Available`, `Limited`, `Sold out`), concise tasting notes, subtle seasonal banners, and shimmer skeleton loading.
- **Drink Customization:** Modal pill selectors for **Size** (`Regular` / `Large +₹50`), **Sweetness**, **Milk**, and **Ice** — validated and priced server-side.
- **Quick Add & Micro-Interactions:** One-tap `+` quick add with `✓` confirmation and spring cart animations.
- **Floating Cart & Slide-Out Checkout Drawer:** Persistent cross-tab cart sync (`BroadcastChannel` + Firestore), coupon codes (`WELCOME10`, `COFFEE50`), loyalty point redemption, `sessionStorage` idempotency retry protection, and verified order receipts.

![Beverage Empire menu with tasting notes, availability indicators, and seasonal banners](docs/menu-v2.png)

![Beverage Empire Dark Roast theme](docs/dark-theme.png)

### Customer Profile & Rewards
- **Digital Loyalty Card:** Member name, tier badge (`Bronze` → `Matcha Silver` at 100 pts → `Espresso Gold` at 200 pts), live points progress bar, email, order count, and quick jump to orders.
- **Personalized Recommendations:** Suggested drinks and snack pairings generated from past orders.
- **Live Order Timeline & Order Again:** Visual step-by-step preparation tracker (`confirmed` → `preparing` → `ready` → `completed`), one-click repeat ordering, and customer cancellation with stock restock and refund handling.
- **Mobile-First Experience:** Compact mobile hero & horizontal favourites carousel, fixed bottom navigation (`Home`, `Menu`, `Orders`, `Profile`, `Cart` badge), slide-over mobile drawer with theme toggle, and overflow-free layout down to `320px`.
- **Brand-Matched Pages:** Consistent Espresso/Ivory styling across the storefront, `/login` (`index1.html`), `/privacy`, and `/admin`.

### Staff Admin Dashboard (`/admin`)
- Protected by Firebase Auth + server-side admin RBAC.
- **Analytics:** KPI cards, 14-day revenue bar chart, top products, and low-stock alerts.
- **Operations:** Live order status transitions, safe idempotent refunds, inventory/pricing editor, coupon CRUD, and customer directory.

![Beverage Empire Staff Admin Dashboard](docs/admin-dashboard.png)

## Project Structure

```text
web/
  index.html, admin.html, privacy.html   # Vite multi-page HTML shells
  public/images/                         # Editorial studio product photography
  src/
    components/                          # StorefrontApp, CheckoutDrawer, CustomizeModal, AdminApp, PrivacyApp
    entries/                             # main.tsx, admin.tsx, privacy.tsx
    lib/                                 # api.ts, firebase-client.ts, store-hours.ts, types.ts
    index.css                            # Tailwind CSS v4 theme tokens
server.js                                # Express API, pricing/coupon/stock verification, static serving (dist/ with site/ fallback)
lib/commerce.js                          # Shared commerce & analytics calculations
index1.html, style.css, valid.js         # Brand-matched standalone /login page
tests/                                   # Unit, integration, and offline browser E2E tests
```

## Local Development

Use Node.js 22 or later. The [CI workflow](.github/workflows/ci.yml) uses Node.js 22. Check your installation with `node --version` and `npm --version` from the repository root. Only the browser tests require Chrome or Chromium.

1. Install dependencies:
   ```sh
   npm ci
   ```
2. Configure environment variables using [.env.example](.env.example) (keep `.env` out of Git). Use a dedicated Firebase project and sandbox payments during development.
3. Build and run the Express server serving the React app:
   ```sh
   npm run build
   npm start
   ```
   Open [http://localhost:8080](http://localhost:8080).

### Edit the storefront with hot reload

Keep `npm start` running in one terminal. In a second terminal at the repository root, run `npm run dev`. Open the URL Vite prints, usually [localhost:5173](http://localhost:5173).

The [Vite configuration](vite.config.mts) forwards API calls to Express on port 8080. If you change the Express port, update the proxy target too.

### If the storefront looks outdated

Express serves the built React app when `dist/index.html` exists and otherwise falls back to the older `site/` storefront. After editing `web/`, run `npm run build` and restart Express to check the production layout. Make lasting changes in `web/` because Vite replaces the contents of `dist/` on each build.

## Testing

Use the [manual release checklist](docs/release-checks.md) to review keyboard navigation, shared devices, checkout and asset refreshes alongside the automated tests.

```sh
npm run typecheck   # TypeScript strict check (tsc --noEmit)
npm run build       # Vite production build -> dist/
npm run check       # Node syntax check on backend & legacy modules
npm test            # commerce and API integration tests
npm run test:e2e    # Offline CDN-independent browser E2E suite
```

To run a single suite while editing, use `node --test tests/commerce.test.js` for pricing and rewards or `node --test tests/integration.test.js` for API behavior. Run `npm test` before submitting changes.

### Browser test setup

Build the frontend first so the browser suite exercises the React storefront. The suite starts its own local server and simulates Firebase and payment interactions. If Chromium is missing, run `npx playwright-core install chromium` and retry `npm run test:e2e`.

### What the Tests Cover
- **[`tests/commerce.test.js`](tests/commerce.test.js):** Coupon eligibility, percentage rounding/caps, loyalty accrual, sales averages, New Year daily windows, and inventory alert sorting.
- **[`tests/integration.test.js`](tests/integration.test.js):** Server-verified pricing, drink customization validation (`Large +₹50` & invalid-option `400`), concurrent idempotent checkouts, atomic stock rollback, Razorpay signature & webhook verification, concurrent duplicate-refund locks, and admin RBAC.
- **[`tests/browser.e2e.js`](tests/browser.e2e.js):** Cross-tab cart sync, checkout with `WELCOME10` and idempotency key persistence, Razorpay `<dialog>` Top Layer handoff, cancel/refund restocking, customization modal, recommendations, order again, digital loyalty card, mobile bottom navigation (`375px` & `320px`), and admin dashboard views.

## Deployment Notes

- **GitHub Pages** rebuilds the static storefront on pushes to `main` that match the [workflow path filters](.github/workflows/pages.yml). Documentation-only edits skip deployment. To rebuild manually, select the Pages deployment workflow under Actions and choose **Run workflow**.
- **Cloud Run** serves the Express API and the built storefront. A successful Pages deployment does not update Cloud Run. After a release, compare the main JavaScript filename in each storefront’s page source with the one in `dist/index.html` from the same build.
- Verify real Google Sign-In and Razorpay Test Mode transactions separately before enabling live commercial payments.
