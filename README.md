# Beverage Empire

[![CI Checks](https://github.com/abinai9130/Beverage-Empire/actions/workflows/ci.yml/badge.svg)](https://github.com/abinai9130/Beverage-Empire/actions/workflows/ci.yml)
[![Deploy Beverage Empire to GitHub Pages](https://github.com/abinai9130/Beverage-Empire/actions/workflows/pages.yml/badge.svg)](https://github.com/abinai9130/Beverage-Empire/actions/workflows/pages.yml)

Responsive static coffee & tea storefront featuring an interactive drink & snack menu, search and sorting, a persistent shopping cart with demo pickup checkout and order history, independent hero and review carousels, a demo newsletter form, and a client-side demo login page.

**Live demo:** <https://abinai9130.github.io/Beverage-Empire/> *(deployed automatically from `main` via GitHub Pages)*

![Beverage Empire menu and cart preview](docs/menu-preview.png)

## Features

- **Hero & Review Carousels** — Independent [Swiper](https://swiperjs.com/) sliders with navigation arrows, pagination dots, and direct **Explore menu** links on all slides.
- **Interactive Menu (8 Items, 4 Categories)** — Real-time search across name, category, and description; category filter (`Coffee`, `Cold Coffee`, `Tea`, `Snacks`); sorting (`Featured`, `Price: Low to High`, `Price: High to Low`, `Name: A–Z`); reset button; live result count; and opening hours table.
- **Persistent Cart, Checkout & Order History** — Quantity controls (`+` / `−`), itemized order summary, automatic discount/savings totals in `₹`, undo after clearing, an accessible `<dialog>` pickup confirmation flow, and a collapsible **Recent demo orders** history panel (stores the latest 10 demo orders in `localStorage` with a **Clear history** button).
- **Newsletter Form** — Email validation with inline status feedback *(demo only — no email is stored or sent)*.
- **Client-Side Login Page (`index1.html`)** — Accessible from the header **Login** button; validates email/10-digit phone and 6+ character passwords, redirecting to `site/index.html` without putting credentials in the URL.
- **Performance & Accessibility** — Optimized progressive JPEGs (`15.83 MB → 1.29 MB`, plus ~49 KB total for the 4 new menu thumbnails), inline SVG favicon, `scroll-padding-top` header clearance, descriptive `alt` and `aria-label` attributes, semantic mobile nav buttons, and `prefers-reduced-motion` support.

## Project Structure

```text
Beverage-Empire/
├── index.html                    # Root redirect to site/index.html
├── index1.html                   # Client-side demo login page
├── style.css                     # Responsive login page styles
├── valid.js                      # Login form validation & redirect
├── bg_img.jpg                    # Login page background image
├── docs/
│   └── menu-preview.png          # Verified menu & cart screenshot
├── .github/workflows/
│   ├── ci.yml                    # JS syntax, asset & HTML hygiene checks
│   └── pages.yml                 # GitHub Pages deployment workflow
└── site/
    ├── index.html                # Main storefront HTML
    ├── css/
    │   ├── style.css             # Storefront styles & responsive layout
    │   └── swiper-bundle.min.css
    ├── js/
    │   ├── script.js             # Swipers, nav drawer, scroll spy, newsletter, ScrollReveal
    │   ├── menu.js               # Search, category filter & sorting
    │   ├── cart.js               # Persistent cart, demo checkout & order history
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

- Storefront: `http://localhost:8080/` (redirects to `site/index.html`)
- Login demo: `http://localhost:8080/index1.html`

## CI Checks & Deployment

- **CI Checks** (`.github/workflows/ci.yml`) run on every push and pull request to `main`: `node --check` on app JavaScript files, local `src`/`href` and CSS `url()` asset verification, HTML hygiene checks (DOCTYPE, `<title>`, blocking stale login URLs, stylesheet-to-`.js` mistakes, and old folder/class typos), and workflow YAML validation.
- **GitHub Pages** (`.github/workflows/pages.yml`) automatically deploys the static site on pushes to `main` touching site files. You can also trigger it manually from the **Actions** tab (**Deploy Beverage Empire to GitHub Pages** → **Run workflow**).

## Notes & Known Limitations

- Checkout, order history, newsletter subscription, and login are **client-side demos only** (no backend, payment processing, or real authentication).
- Unused generic social login links were removed; the icon now links to the repository. Contact details in the live storefront use demo placeholders (`+91-00000-00000`, `Nagercoil, Tamil Nadu, India`) until business contact info is added.
