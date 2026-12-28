import React from 'react';
import { Coffee, ArrowLeft, ShieldCheck } from 'lucide-react';

export const PrivacyApp: React.FC = () => {
  return (
    <div className="min-h-screen bg-ivory text-charcoal">
      <header className="bg-espresso text-ivory">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <a href="index.html" className="inline-flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-caramel text-espresso">
              <Coffee className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="font-display text-sm font-semibold tracking-[0.06em]">BEVERAGE EMPIRE</span>
          </a>
          <a href="index.html#menu" className="inline-flex items-center gap-1.5 text-xs font-semibold text-latte hover:text-ivory">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Menu
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <article className="grid gap-8 rounded-3xl border border-line bg-ivory-surface p-7 shadow-sm sm:p-10">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-matcha/10 px-3 py-1 text-xs font-bold text-matcha">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Privacy &amp; Security
            </span>
            <h1 className="mt-3 font-display text-3xl font-semibold text-espresso sm:text-4xl">Privacy Policy</h1>
            <p className="mt-1 text-xs text-muted">Last updated: December 28, 2026</p>
          </div>

          <section className="grid gap-2">
            <h2 className="font-display text-xl font-semibold text-espresso">1. Information We Collect</h2>
            <p className="text-sm leading-relaxed text-muted">
              We collect only the information needed to operate your café account, process pickup orders, and send optional newsletter updates:
            </p>
            <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-charcoal">
              <li><strong>Account details (Google Sign-In):</strong> Your display name, verified email address, and unique account identifier. We do not collect or store passwords.</li>
              <li><strong>Customer &amp; order details:</strong> Pickup name, optional contact phone number, ordered items, drink customizations, server-verified prices/discounts, and timestamps.</li>
              <li><strong>Active shopping cart:</strong> Selected item identifiers and quantities synced across tabs and devices.</li>
              <li><strong>Newsletter email:</strong> Stored only when you submit the subscription form.</li>
            </ul>
          </section>

          <section className="grid gap-2">
            <h2 className="font-display text-xl font-semibold text-espresso">2. How We Use &amp; Verify Data</h2>
            <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-charcoal">
              <li>Product prices, size surcharges, coupons, and loyalty redemptions are verified exclusively on the server using our Firestore catalog.</li>
              <li>Checkout requests are deduplicated with idempotency keys to prevent accidental duplicate charges or orders.</li>
              <li>Order records are restricted so only the signed-in account that placed them (or an authorized store admin) can read them.</li>
            </ul>
          </section>

          <section className="grid gap-2">
            <h2 className="font-display text-xl font-semibold text-espresso">3. Shared-Device Privacy</h2>
            <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-charcoal">
              <li>Order history PII is never stored in browser <code>localStorage</code>.</li>
              <li>Signing out clears your visible order history, loyalty balance, and session tokens immediately.</li>
            </ul>
          </section>

          <div className="flex flex-wrap gap-3 border-t border-line pt-6">
            <a href="index.html#menu" className="rounded-full bg-caramel px-5 py-2.5 text-sm font-bold text-espresso hover:bg-caramel-hover">
              Back to Menu
            </a>
          </div>
        </article>
      </main>
    </div>
  );
};
