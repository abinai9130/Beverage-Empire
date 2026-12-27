# Beverage Empire

[![CI Checks](https://github.com/abinai9130/Beverage-Empire/actions/workflows/ci.yml/badge.svg)](https://github.com/abinai9130/Beverage-Empire/actions/workflows/ci.yml)
[![Deploy Beverage Empire to GitHub Pages](https://github.com/abinai9130/Beverage-Empire/actions/workflows/pages.yml/badge.svg)](https://github.com/abinai9130/Beverage-Empire/actions/workflows/pages.yml)

Responsive static coffee & tea storefront featuring an interactive drink menu, search and category filters, a persistent shopping cart with demo pickup checkout, independent hero and review carousels, a demo newsletter form, and a client-side demo login page.

**Live demo:** <https://abinai9130.github.io/Beverage-Empire/> *(deployed automatically from `main` via GitHub Pages)*

![Beverage Empire menu and cart preview](docs/menu-preview.png)

## Features

- **Hero & Review Carousels** — Independent [Swiper](https://swiperjs.com/) sliders with navigation arrows, pagination dots, and direct **Explore menu** links on all slides.
- **Interactive Drink Menu** — Real-time search by drink name, category filter (`Coffee`, `Tea`), reset button, live result count, and opening hours table.
- **Persistent Shopping Cart & Demo Checkout** — Quantity controls (`+` / `−`), itemized order summary, automatic discount/savings totals in `₹`, undo after clearing, `localStorage` persistence, and an accessible `<dialog>` pickup confirmation flow *(demo only — no payment or backend submission)*.
- **Newsletter Form** — Email validation with inline status feedback *(demo only — no email is stored or sent)*.
- **Client-Side Login Page (`index1.html`)** — Responsive form validating email/10-digit phone and 6+ character passwords, redirecting to the main cafe site without putting credentials in the URL.
- **Performance & Accessibility** — Optimized progressive JPEGs (`15.83 MB → 1.29 MB`), inline SVG favicon, `scroll-padding-top` header clearance, descriptive `alt` and `aria-label` attributes, semantic mobile nav buttons, and `prefers-reduced-motion` support.

## Project Structure

```text
Beverage-Empire/
├── index.html                    # Root redirect to Coffe Website/index.html
├── index1.html                   # Client-side demo login page
├── style.css                     # Responsive login page styles
├── valid.js                      # Login form validation & redirect
├── bg_img.jpg                    # Login page background image
├── home.html                     # Legacy login confirmation page
├── docs/
│   └── menu-preview.png          # Current verified menu & cart screenshot
├── .github/workflows/
│   ├── ci.yml                    # JS syntax, asset & HTML hygiene checks
│   └── pages.yml                 # GitHub Pages deployment workflow
└── Coffe Website/
    ├── index.html                # Main storefront HTML
    ├── css/
    │   ├── style.css             # Storefront styles & responsive layout
    │   └── swiper-bundle.min.css
    ├── js/
    │   ├── script.js             # Swipers, nav drawer, scroll spy, newsletter, ScrollReveal
    │   ├── menu.js               # Search & category filter
    │   ├── cart.js               # Persistent cart & demo checkout modal
    │   ├── scrollreveal.js
    │   └── swiper-bundle.min.js
    └── images/                   # Optimized hero, about, menu, brand, and review images
```

## Run Locally

No build step or dependencies are required. Serve the repository root with any static HTTP server:

```bash
python3 -m http.server 8080
```

Then open:

- Storefront: `http://localhost:8080/` (redirects to `Coffe%20Website/index.html`)
- Login demo: `http://localhost:8080/index1.html`

## CI Checks & Deployment

- **CI Checks** (`.github/workflows/ci.yml`) run on every push and pull request to `main`: `node --check` on app JavaScript files, local `src`/`href` and CSS `url()` asset verification, HTML hygiene checks (DOCTYPE, `<title>`, blocking stale login URLs and stylesheet-to-`.js` mistakes), and workflow YAML validation.
- **GitHub Pages** (`.github/workflows/pages.yml`) automatically deploys the static site on pushes to `main` touching site files. You can also trigger it manually from the **Actions** tab (**Deploy Beverage Empire to GitHub Pages** → **Run workflow**).

## Notes & Known Limitations

- Checkout, newsletter subscription, and login are **client-side demos only** (no backend, payment processing, or real authentication).
- Unused generic social login links were removed; the icon now links to the repository. Contact details in the live storefront use demo placeholders (`+91-00000-00000`, `Nagercoil, Tamil Nadu, India`) until business contact info is added.
