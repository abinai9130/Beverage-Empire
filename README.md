# Beverage Empire

[![CI Checks](https://github.com/abinai9130/Beverage-Empire/actions/workflows/ci.yml/badge.svg)](https://github.com/abinai9130/Beverage-Empire/actions/workflows/ci.yml)
[![Deploy Beverage Empire to GitHub Pages](https://github.com/abinai9130/Beverage-Empire/actions/workflows/pages.yml/badge.svg)](https://github.com/abinai9130/Beverage-Empire/actions/workflows/pages.yml)

Order coffee and tea for pickup, apply rewards and track your order. Café staff can update inventory, handle refunds and review sales from one dashboard.

![Beverage Empire menu and cart](docs/menu-preview.png)

## How it works

Customers can sign in with Google and sync their carts across devices. The Express server checks prices, discounts and stock before recording orders in Firestore. Checkout supports simulated payments and Razorpay.

## Testing

Use Node.js 22 or later and Chrome or Chromium. The browser suite simulates sign-in and payments.

```sh
npm ci
npm run check
npm test
npm run test:e2e
```

### What the tests cover

- [Integration tests](tests/integration.test.js) check pricing, duplicate checkout requests and inventory rollback when an item sells out.
- [Browser tests](tests/browser.e2e.js) follow a customer from adding a drink to cancelling a paid order. They check that stock returns to its original level and the staff dashboard shows the refund.

A passing browser run verifies the simulated checkout flow. Verify Google sign-in and Razorpay Test Mode separately before deploying payment changes.

## Local development

Use a dedicated Firebase development project and configure its web app and Google Cloud Application Default Credentials. Review [.env.example](.env.example) for local settings. Keep secrets out of Git and use sandbox payments during development.

Run `npm start` and open [localhost:8080](http://localhost:8080).
