import {
  getFirebase,
  onAuthStateChanged,
  signInWithGoogle,
  authedFetch,
  handleFirestoreError,
  OperationType,
  doc,
  setDoc,
  onSnapshot,
  collection,
  query,
  where,
} from './firebase-client.js';
import { apiUrl } from './api.js';

(() => {
  const cart = document.querySelector('#cart');
  const historyPanel = document.querySelector('#order-history');
  const historyNote = document.querySelector('#order-history-note');
  const loyaltyBanner = document.querySelector('#loyalty-banner');
  const action = cart.querySelector('#cart-action');
  const details = cart.querySelector('details');
  const checkout = cart.querySelector('#checkout');
  const orderDialog = document.querySelector('#order');
  const form = orderDialog.querySelector('form');
  const pickupInput = form.elements.pickup;
  const phoneInput = form.elements.phone;
  const paymentSelect = form.elements.paymentMethod;
  const couponInput = form.elements.coupon;
  const applyCouponBtn = orderDialog.querySelector('#apply-coupon-btn');
  const couponStatus = orderDialog.querySelector('#coupon-status');
  const redeemInput = form.elements.redeemPoints;
  const redeemHint = orderDialog.querySelector('#redeem-hint');
  const closeOrder = orderDialog.querySelector('#close-order');
  const submitOrderBtn = form.querySelector('[type=submit]');
  const orderError = orderDialog.querySelector('#order-error');
  const orderAccount = orderDialog.querySelector('#order-account');
  const orderReceipt = orderDialog.querySelector('#order-receipt');
  const money = (amount) => '₹' + Number(amount).toLocaleString('en-IN');

  // Shared-device privacy: remove legacy order history PII from localStorage immediately.
  const CART_KEY = 'beverage-empire.cart.v2';
  const PREFS_KEY = 'beverage-empire.prefs.v1';
  const CHECKOUT_KEY = 'beverage-empire.checkout-key.v1'; // Non-PII idempotency key preserved across refreshes.
  try {
    localStorage.removeItem('beverage-empire.orders.v1');
    localStorage.removeItem('beverage-empire.cart.v1');
  } catch {
    // Ignore storage errors.
  }

  const channel = typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('beverage-empire-cart')
    : null;

  const STATUS_STEPS = ['confirmed', 'preparing', 'ready', 'completed'];

  let products = [];
  let controlsByProductId = new Map();
  let quantities = readLocalCart();
  let customizations = readLocalPrefs();
  let cleared = null;

  function readLocalPrefs() {
    try {
      const raw = JSON.parse(localStorage.getItem(PREFS_KEY));
      return raw && typeof raw === 'object' ? raw : {};
    } catch {
      return {};
    }
  }

  function writeLocalPrefs() {
    try {
      if (Object.keys(customizations).length === 0) localStorage.removeItem(PREFS_KEY);
      else localStorage.setItem(PREFS_KEY, JSON.stringify(customizations));
    } catch {
      // Ignore storage errors.
    }
  }

  function formatPrefs(pref) {
    if (!pref || typeof pref !== 'object') return '';
    return ['size', 'milk', 'sweetness', 'ice']
      .map((k) => pref[k])
      .filter((v) => v && v !== 'Whole' && !(v === 'Regular'))
      .join(' · ');
  }

  function triggerBump(el) {
    if (!el) return;
    el.classList.remove('is-bumped');
    void el.offsetWidth;
    el.classList.add('is-bumped');
    setTimeout(() => el.classList.remove('is-bumped'), 400);
  }

  function bumpCartUi() {
    triggerBump(document.querySelector('#nav-cart-btn'));
    triggerBump(cart);
  }
  let currentUser = null;
  let customerProfile = { loyaltyPoints: 0 };
  let appPaymentMode = 'sandbox';
  let razorpayKeyId = null;
  let appliedCoupon = null;
  let unsubCart = null;
  let unsubOrders = null;
  let unsubCustomer = null;
  let remoteSyncReady = false;
  let ignoreNextRemoteEcho = false;
  let isSubmittingOrder = false;
  let isPaymentModalOpen = false;

  function computeCartHash(qtyObj) {
    return Object.entries(sanitizeQuantities(qtyObj))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}:${v}`)
      .join('|');
  }

  function getOrCreateCheckoutKey() {
    const hash = computeCartHash(quantities);
    try {
      const saved = JSON.parse(sessionStorage.getItem(CHECKOUT_KEY) || 'null');
      if (saved && saved.cartHash === hash && typeof saved.key === 'string' && saved.key.length >= 8) {
        return saved.key;
      }
    } catch {
      // Fall through to generate a new key.
    }
    const key =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `ord_${crypto.randomUUID()}`
        : `ord_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    try {
      sessionStorage.setItem(CHECKOUT_KEY, JSON.stringify({ key, cartHash: hash }));
    } catch {
      // Ignore storage errors.
    }
    return key;
  }

  function clearCheckoutKey() {
    try {
      sessionStorage.removeItem(CHECKOUT_KEY);
    } catch {
      // Ignore storage errors.
    }
  }

  function sanitizeQuantities(raw) {
    const clean = {};
    if (!raw || typeof raw !== 'object') return clean;
    for (const [id, val] of Object.entries(raw)) {
      const qty = Number(val);
      if (/^[a-z0-9-]{1,64}$/.test(id) && Number.isInteger(qty) && qty > 0 && qty <= 99) {
        clean[id] = qty;
      }
    }
    return clean;
  }

  function readLocalCart() {
    try {
      return sanitizeQuantities(JSON.parse(localStorage.getItem(CART_KEY)));
    } catch {
      return {};
    }
  }

  function writeLocalCart(nextQty, broadcast = true) {
    const clean = sanitizeQuantities(nextQty);
    try {
      if (Object.keys(clean).length === 0) {
        localStorage.removeItem(CART_KEY);
      } else {
        localStorage.setItem(CART_KEY, JSON.stringify(clean));
      }
    } catch {
      // Ignore storage errors.
    }
    if (broadcast && channel) {
      channel.postMessage({ type: 'cart-updated', items: clean });
    }
  }

  async function writeRemoteCart(nextQty) {
    if (!currentUser) return;
    const { db } = await getFirebase();
    const path = `carts/${currentUser.uid}`;
    const clean = sanitizeQuantities(nextQty);
    ignoreNextRemoteEcho = true;
    try {
      await setDoc(doc(db, 'carts', currentUser.uid), {
        ownerId: currentUser.uid,
        items: clean,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    } finally {
      setTimeout(() => { ignoreNextRemoteEcho = false; }, 250);
    }
  }

  function applyCartChange(nextQty, { syncRemote = true, broadcast = true } = {}) {
    const prevHash = computeCartHash(quantities);
    quantities = sanitizeQuantities(nextQty);
    if (computeCartHash(quantities) !== prevHash) {
      appliedCoupon = null;
      if (couponStatus) couponStatus.textContent = '';
    }
    writeLocalCart(quantities, broadcast);
    render();
    if (syncRemote && currentUser) {
      writeRemoteCart(quantities).catch((err) => console.warn('Cart sync warning:', err.message));
    }
  }

  if (channel) {
    channel.addEventListener('message', (event) => {
      if (event.data?.type === 'cart-updated') {
        cleared = null;
        quantities = sanitizeQuantities(event.data.items);
        render();
      } else if (event.data?.type === 'sign-out') {
        clearPrivateUiState();
      }
    });
  }

  window.addEventListener('storage', (event) => {
    if (event.key === CART_KEY) {
      cleared = null;
      try {
        quantities = sanitizeQuantities(event.newValue ? JSON.parse(event.newValue) : {});
      } catch {
        quantities = {};
      }
      render();
    }
  });

  function clearPrivateUiState() {
    customerProfile = { loyaltyPoints: 0 };
    updateLoyaltyCard(0);
    appliedCoupon = null;
    clearCheckoutKey();
    if (loyaltyBanner) {
      loyaltyBanner.textContent = '';
      loyaltyBanner.hidden = true;
    }
    if (historyPanel) {
      historyPanel.hidden = true;
      historyPanel.open = false;
      const ul = historyPanel.querySelector('ul');
      if (ul) ul.replaceChildren();
    }
    if (historyNote) {
      historyNote.textContent = 'Sign in with Google to view your private order history and rewards.';
      historyNote.hidden = false;
    }
    if (pickupInput) pickupInput.value = '';
    if (phoneInput) phoneInput.value = '';
    if (couponInput) couponInput.value = '';
    if (redeemInput) redeemInput.value = '0';
    if (orderAccount) orderAccount.textContent = '';
    if (orderReceipt) orderReceipt.hidden = true;
  }

  function attachItemControls() {
    controlsByProductId = new Map();
    for (const product of products) {
      const card = document.querySelector(`.menu-item[data-product-id="${product.productId}"]`);
      if (!card) continue;
      const detailsEl = card.querySelector('.menuItem-details');
      if (!detailsEl || detailsEl.querySelector('.quantity')) continue;

      const controls = document.createElement('div');
      controls.className = 'quantity';

      const makeBtn = (label, delta) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.setAttribute('aria-label', `${label}${product.name}`);
        el.onclick = () => {
          cleared = null;
          const next = { ...quantities };
          const maxStock = Number.isFinite(Number(product.stock)) ? Number(product.stock) : 99;
          const updated = Math.max(0, Math.min(99, maxStock, (next[product.productId] || 0) + delta));
          if (updated === 0) { delete next[product.productId]; delete customizations[product.productId]; writeLocalPrefs(); }
          else next[product.productId] = updated;
          applyCartChange(next);
          if (delta > 0) bumpCartUi();
        };
        return el;
      };

      const minus = makeBtn('Remove one ', -1);
      minus.textContent = '−';
      const count = document.createElement('span');
      const plus = makeBtn('Add one ', 1);
      controls.append(minus, count, plus);
      detailsEl.append(controls);
      controlsByProductId.set(product.productId, { minus, count, plus });
    }
    render();
  }

  function computeCartTotals() {
    let subtotal = 0;
    let itemSavings = 0;
    let units = 0;
    const rows = [];

    for (const product of products) {
      const qty = quantities[product.productId] || 0;
      const stock = Number.isFinite(Number(product.stock)) ? Number(product.stock) : 99;
      const ctrl = controlsByProductId.get(product.productId);
      if (ctrl) {
        ctrl.minus.hidden = ctrl.count.hidden = qty === 0;
        ctrl.count.textContent = String(qty);
        if (stock === 0) {
          ctrl.plus.textContent = 'Out of stock';
          ctrl.plus.disabled = true;
        } else {
          ctrl.plus.textContent = qty ? '+' : 'Add to cart';
          ctrl.plus.disabled = qty >= Math.min(99, stock);
        }
      }
      if (qty > 0) {
        const pref = product.category !== 'Snacks' ? customizations[product.productId] || null : null;
        const surcharge = pref?.size === 'Large' ? 50 : 0;
        const lineSubtotal = qty * (product.price + surcharge);
        subtotal += lineSubtotal;
        itemSavings += qty * Math.max(0, product.regularPrice - product.price);
        units += qty;

        const row = document.createElement('li');
        const labelWrap = document.createElement('span');
        labelWrap.textContent = `${product.name} × ${qty}`;
        const prefText = formatPrefs(pref);
        if (prefText) {
          const note = document.createElement('small');
          note.className = 'item-pref-note';
          note.textContent = prefText;
          labelWrap.append(note);
        }
        const amount = document.createElement('b');
        amount.textContent = money(lineSubtotal);
        row.append(labelWrap, amount);
        rows.push(row);
      }
    }

    const couponDiscount = appliedCoupon ? Math.min(appliedCoupon.discount, subtotal) : 0;
    const afterCoupon = Math.max(0, subtotal - couponDiscount);
    const availablePts = Math.max(0, Math.floor(Number(customerProfile?.loyaltyPoints || 0)));
    const requestedPts = Math.max(0, Math.floor(Number(redeemInput?.value || 0)));
    const loyaltyDiscount = Math.min(requestedPts, availablePts, afterCoupon);
    const total = Math.max(0, afterCoupon - loyaltyDiscount);
    const totalSavings = itemSavings + couponDiscount + loyaltyDiscount;

    return { subtotal, itemSavings, couponDiscount, loyaltyDiscount, totalSavings, total, units, rows, availablePts };
  }

  function render() {
    const calc = computeCartTotals();
    cart.hidden = !calc.units && !cleared;
    checkout.hidden = details.hidden = !calc.units;
    details.querySelector('ul').replaceChildren(...calc.rows);
    details.querySelector('.cart-savings').textContent = `Estimated savings ${money(calc.itemSavings)}`;
    action.textContent = cleared ? 'Undo clear' : 'Clear cart';
    cart.querySelector('strong').textContent = cleared
      ? 'Cart cleared'
      : `Cart · ${calc.units} ${calc.units === 1 ? 'item' : 'items'} · ${money(calc.total)}`;

    const navCartCount = document.querySelector('#nav-cart-count');
    if (navCartCount) {
      navCartCount.textContent = String(calc.units);
      navCartCount.hidden = calc.units === 0;
    }
    const bottomCartCount = document.querySelector('#bottom-cart-count');
    if (bottomCartCount) {
      bottomCartCount.textContent = String(calc.units);
      bottomCartCount.hidden = calc.units === 0;
    }
    updateLoyaltyCard(calc.availablePts);

    if (redeemHint) {
      redeemHint.textContent = `${calc.availablePts} pts available (1 pt = ₹1 off)`;
    }
    if (redeemInput) {
      redeemInput.max = String(calc.availablePts);
    }

    if (loyaltyBanner) {
      if (currentUser) {
        loyaltyBanner.textContent = `Rewards balance: ${calc.availablePts} pts (earn 1 pt per ₹10 spent)`;
        loyaltyBanner.hidden = false;
      } else {
        loyaltyBanner.hidden = true;
      }
    }

    if (calc.units && orderReceipt.hidden) {
      orderDialog.querySelector('ul').replaceChildren(...calc.rows.map((r) => r.cloneNode(true)));
      orderDialog.querySelector('#order-total').textContent = `Estimated total ${money(calc.total)}`;
      const parts = [];
      if (calc.itemSavings > 0) parts.push(`Menu savings ${money(calc.itemSavings)}`);
      if (calc.couponDiscount > 0) parts.push(`Coupon ${appliedCoupon.code}: −${money(calc.couponDiscount)}`);
      if (calc.loyaltyDiscount > 0) parts.push(`Points redeemed: −${money(calc.loyaltyDiscount)}`);
      orderDialog.querySelector('.cart-savings').textContent = parts.length
        ? `${parts.join(' · ')} (verified at checkout)`
        : 'Final prices verified on order confirmation';
    }
  }

  function updateLoyaltyCard(pts) {
    const memberEl = document.querySelector('#loyalty-card-name');
    const tierEl = document.querySelector('#loyalty-card-tier');
    const ptsEl = document.querySelector('#loyalty-card-points');
    const barEl = document.querySelector('#loyalty-card-bar');
    const trackEl = document.querySelector('#loyalty-card-progress');
    const statusEl = document.querySelector('#loyalty-card-status');
    if (!ptsEl || !barEl || !statusEl) return;

    const safePts = Math.max(0, Math.floor(Number(pts || 0)));
    const goal = safePts >= 200 ? 500 : safePts >= 100 ? 200 : 100;
    const tier = safePts >= 200 ? 'Espresso Gold' : safePts >= 100 ? 'Matcha Silver' : 'Bronze';
    const pct = Math.min(100, Math.round((safePts / goal) * 100));

    if (memberEl) memberEl.textContent = currentUser ? (currentUser.displayName || currentUser.email || 'Member') : 'Guest Member';
    if (tierEl) tierEl.textContent = tier;
    ptsEl.textContent = String(safePts);
    barEl.style.width = `${pct}%`;
    if (trackEl) trackEl.setAttribute('aria-valuenow', String(pct));
    if (!currentUser) {
      statusEl.textContent = 'Sign in to track points toward your next ₹100 reward.';
    } else if (safePts >= 100) {
      statusEl.textContent = `Redeem ${safePts} pts for ${money(safePts)} off your next pickup!`;
    } else {
      statusEl.textContent = `${100 - safePts} more pts to unlock a ₹100 reward.`;
    }
  }

  function buildStatusTimeline(status) {
    const wrap = document.createElement('div');
    wrap.className = 'status-timeline';
    if (status === 'cancelled' || status === 'refunded') {
      const chip = document.createElement('span');
      chip.className = `status-pill is-${status}`;
      chip.textContent = status === 'refunded' ? 'Refunded' : 'Cancelled';
      wrap.append(chip);
      return wrap;
    }
    const activeIndex = STATUS_STEPS.indexOf(status);
    for (let i = 0; i < STATUS_STEPS.length; i++) {
      const step = document.createElement('span');
      step.className = 'status-step';
      if (i <= activeIndex) step.classList.add('is-done');
      if (i === activeIndex) step.classList.add('is-current');
      step.textContent = STATUS_STEPS[i];
      wrap.append(step);
    }
    return wrap;
  }

  function renderOrderHistory(orders) {
    if (!historyPanel) return;
    if (!currentUser) {
      clearPrivateUiState();
      return;
    }
    if (historyNote) historyNote.hidden = true;
    historyPanel.hidden = false;
    const summary = historyPanel.querySelector('summary');
    const ul = historyPanel.querySelector('ul');
    summary.textContent = `Your order history (${orders.length})`;

    if (!orders.length) {
      const empty = document.createElement('li');
      empty.className = 'order-history-empty';
      empty.textContent = 'No orders placed on this account yet.';
      ul.replaceChildren(empty);
      return;
    }

    const cards = orders.map((entry) => {
      const li = document.createElement('li');
      li.className = 'order-history-item';

      const head = document.createElement('div');
      head.className = 'order-history-head';
      const nameEl = document.createElement('strong');
      nameEl.textContent = `${entry.pickupName}`;
      const dateEl = document.createElement('span');
      dateEl.textContent = new Date(entry.createdAt).toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
      head.append(nameEl, dateEl);

      const timeline = buildStatusTimeline(entry.status || 'confirmed');

      const itemsLine = document.createElement('p');
      itemsLine.className = 'order-history-items';
      itemsLine.textContent = (entry.items || [])
        .map((item) => {
          const prefStr = formatPrefs(item.customization);
          return `${item.name} × ${item.quantity}${prefStr ? ` (${prefStr})` : ''}`;
        })
        .join(', ');

      const payLabel = entry.payment?.status ? ` · Payment: ${entry.payment.status.replace('_', ' ')}` : '';
      const totalLine = document.createElement('p');
      totalLine.className = 'order-history-total';
      totalLine.textContent =
        `Total ${money(entry.total)}` +
        (entry.discountTotal > 0 ? ` · Saved ${money(entry.discountTotal)}` : '') +
        (entry.loyaltyPointsEarned > 0 ? ` · +${entry.loyaltyPointsEarned} pts` : '') +
        payLabel +
        ` · #${String(entry.orderId || '').slice(0, 8)}`;

      li.append(head, timeline, itemsLine, totalLine);

      const actionsRow = document.createElement('div');
      actionsRow.className = 'order-card-actions';

      const reorderBtn = document.createElement('button');
      reorderBtn.type = 'button';
      reorderBtn.className = 'reorder-btn';
      reorderBtn.textContent = 'Order again';
      reorderBtn.onclick = () => {
        const next = { ...quantities };
        let added = 0;
        for (const item of entry.items || []) {
          const prod = products.find((p) => p.productId === item.productId);
          if (!prod || prod.stock === 0) continue;
          const desired = Math.min(99, prod.stock, (next[item.productId] || 0) + Number(item.quantity || 1));
          if (desired > 0) {
            next[item.productId] = desired;
            if (item.customization) customizations[item.productId] = item.customization;
            added++;
          }
        }
        if (added > 0) {
          cleared = null;
          writeLocalPrefs();
          applyCartChange(next);
          bumpCartUi();
          checkout.click();
        }
      };
      actionsRow.append(reorderBtn);

      if (entry.status === 'confirmed') {
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'cancel-order-btn';
        cancelBtn.textContent = 'Cancel order';
        cancelBtn.onclick = async () => {
          cancelBtn.disabled = true;
          cancelBtn.textContent = 'Cancelling…';
          try {
            const res = await authedFetch(`/api/orders/${encodeURIComponent(entry.orderId)}/cancel`, {
              method: 'POST',
              headers: { 'Idempotency-Key': `cancel_${entry.orderId}` },
              body: JSON.stringify({ reason: 'Cancelled by customer', idempotencyKey: `cancel_${entry.orderId}` }),
            });
            const payload = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(payload.error || 'Could not cancel order.');
            window.dispatchEvent(new CustomEvent('beverage:refresh-menu'));
          } catch (err) {
            cancelBtn.disabled = false;
            cancelBtn.textContent = err.message || 'Cancel failed';
          }
        };
        actionsRow.append(cancelBtn);
      }

      li.append(actionsRow);

      return li;
    });
    ul.replaceChildren(...cards);
  }

  function setError(message, openInBrowserUrl = null) {
    orderError.replaceChildren();
    if (!message) {
      orderError.hidden = true;
      return;
    }
    orderError.append(document.createTextNode(message + ' '));
    if (openInBrowserUrl) {
      const link = document.createElement('a');
      link.href = openInBrowserUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Open in Browser to Sign In';
      orderError.append(link);
    }
    orderError.hidden = false;
  }

  if (applyCouponBtn) {
    applyCouponBtn.onclick = async () => {
      const code = (couponInput?.value || '').trim().toUpperCase();
      if (!code) {
        appliedCoupon = null;
        couponStatus.textContent = '';
        render();
        return;
      }
      const { subtotal } = computeCartTotals();
      applyCouponBtn.disabled = true;
      couponStatus.textContent = 'Checking coupon…';
      couponStatus.classList.remove('is-error');
      try {
        const res = await fetch(apiUrl('/api/coupons/validate'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, subtotal }),
        });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(payload.error || 'Invalid coupon.');
        appliedCoupon = payload.coupon;
        couponStatus.textContent = `${appliedCoupon.code} applied: −${money(appliedCoupon.discount)}`;
        render();
      } catch (err) {
        appliedCoupon = null;
        couponStatus.textContent = err.message || 'Could not apply coupon.';
        couponStatus.classList.add('is-error');
        render();
      } finally {
        applyCouponBtn.disabled = false;
      }
    };
  }

  if (redeemInput) {
    redeemInput.addEventListener('input', render);
  }

  function configurePaymentOptions() {
    if (!paymentSelect) return;
    const rzpOpt = paymentSelect.querySelector('option[value="razorpay"]');
    const sbxOpt = paymentSelect.querySelector('option[value="sandbox_card"]');
    if (rzpOpt) rzpOpt.hidden = appPaymentMode !== 'razorpay';
    if (sbxOpt) sbxOpt.hidden = appPaymentMode === 'razorpay';
    if (appPaymentMode === 'razorpay' && paymentSelect.value === 'sandbox_card') {
      paymentSelect.value = 'razorpay';
    } else if (appPaymentMode !== 'razorpay' && paymentSelect.value === 'razorpay') {
      paymentSelect.value = 'pickup';
    }
  }

  async function loadRazorpayScript() {
    if (window.Razorpay) return;
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.onload = resolve;
      script.onerror = () => reject(new Error('Could not load Razorpay checkout.'));
      document.head.append(script);
    });
  }

  checkout.onclick = async () => {
    setError('');
    orderReceipt.hidden = true;
    if (!currentUser) {
      try {
        const res = await signInWithGoogle();
        if (res.redirected) return;
        currentUser = res.user;
      } catch (err) {
        orderDialog.querySelector('h2').textContent = 'Sign in required';
        orderAccount.textContent = 'Please sign in with Google to place an order.';
        pickupInput.parentElement.hidden = true;
        phoneInput.parentElement.hidden = true;
        submitOrderBtn.hidden = true;
        closeOrder.textContent = 'Close';
        setError(err.message, err.openInBrowserUrl || null);
        orderDialog.showModal();
        return;
      }
    }

    configurePaymentOptions();
    getOrCreateCheckoutKey();
    orderDialog.querySelector('h2').textContent = 'Review your order';
    orderAccount.textContent = `Signed in as ${currentUser.email || currentUser.displayName || 'your account'}`;
    if (!pickupInput.value && currentUser.displayName) {
      pickupInput.value = currentUser.displayName.slice(0, 60);
    }
    pickupInput.parentElement.hidden = false;
    phoneInput.parentElement.hidden = false;
    if (paymentSelect) paymentSelect.parentElement.hidden = false;
    const extras = orderDialog.querySelector('.checkout-extras');
    if (extras) extras.hidden = false;
    submitOrderBtn.hidden = false;
    submitOrderBtn.disabled = false;
    submitOrderBtn.textContent = 'Place order';
    closeOrder.textContent = 'Back to cart';
    render();
    orderDialog.showModal();
  };

  closeOrder.onclick = () => orderDialog.close();
  orderDialog.onclose = () => {
    if (isPaymentModalOpen || orderDialog.open) return;
    setError('');
    orderReceipt.hidden = true;
    isSubmittingOrder = false;
    if (cart.hidden) document.querySelector('#drink-search')?.focus();
  };

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (isSubmittingOrder) return;
    setError('');
    if (!currentUser) {
      setError('Please sign in with Google before placing an order.');
      return;
    }

    const pickupName = pickupInput.value.trim();
    const phone = phoneInput.value.trim();
    const paymentMethod = paymentSelect ? paymentSelect.value : 'pickup';
    const couponCode = appliedCoupon ? appliedCoupon.code : '';
    const redeemPoints = Math.max(0, Math.floor(Number(redeemInput?.value || 0)));
    const items = Object.entries(quantities)
      .filter(([, qty]) => qty > 0)
      .map(([productId, quantity]) => {
        const pref = customizations[productId];
        return pref ? { productId, quantity, customization: pref } : { productId, quantity };
      });

    if (!items.length) {
      setError('Your cart is empty.');
      return;
    }
    if (!pickupName) {
      setError('Please enter a pickup name.');
      pickupInput.focus();
      return;
    }

    const idempotencyKey = getOrCreateCheckoutKey();
    isSubmittingOrder = true;
    submitOrderBtn.disabled = true;
    submitOrderBtn.textContent = 'Verifying prices…';

    try {
      let razorpayPayload = {};
      if (paymentMethod === 'razorpay') {
        const initRes = await authedFetch('/api/payments/create-order', {
          method: 'POST',
          body: JSON.stringify({ items, couponCode, redeemPoints }),
        });
        const initData = await initRes.json().catch(() => ({}));
        if (!initRes.ok) throw new Error(initData.error || 'Could not initialize payment.');
        await loadRazorpayScript();

        submitOrderBtn.textContent = 'Waiting for payment…';
        isPaymentModalOpen = true;
        if (orderDialog.open) orderDialog.close();

        try {
          razorpayPayload = await new Promise((resolve, reject) => {
            let settled = false;
            let lastFailureReason = '';
            const rzp = new window.Razorpay({
              key: initData.keyId || razorpayKeyId,
              amount: initData.amountPaise,
              currency: initData.currency,
              name: 'Beverage Empire',
              description: 'Cafe order',
              order_id: initData.gatewayOrderId,
              prefill: { name: pickupName, email: currentUser.email || '', contact: phone },
              handler: (resp) => {
                if (settled) return;
                settled = true;
                resolve({
                  razorpayOrderId: resp.razorpay_order_id,
                  razorpayPaymentId: resp.razorpay_payment_id,
                  razorpaySignature: resp.razorpay_signature,
                });
              },
              modal: {
                ondismiss: () => {
                  if (settled) return;
                  settled = true;
                  reject(new Error(lastFailureReason || 'Payment cancelled.'));
                },
              },
            });
            if (typeof rzp.on === 'function') {
              rzp.on('payment.failed', (resp) => {
                lastFailureReason =
                  resp?.error?.description ||
                  resp?.error?.reason ||
                  'Payment failed. Please try another payment method.';
                setError(lastFailureReason);
              });
            }
            rzp.open();
          });
        } finally {
          isPaymentModalOpen = false;
          if (!orderDialog.open) orderDialog.showModal();
        }
        submitOrderBtn.textContent = 'Verifying payment…';
      }

      const res = await authedFetch('/api/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          items,
          pickupName,
          phone,
          paymentMethod,
          couponCode,
          redeemPoints,
          idempotencyKey,
          ...razorpayPayload,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || 'Could not place order.');

      const confirmed = payload.order;
      orderDialog.querySelector('h2').textContent = payload.duplicate
        ? `Order already confirmed for ${confirmed.pickupName}`
        : `Order confirmed for ${confirmed.pickupName}`;
      orderDialog.querySelector('ul').replaceChildren(
        ...confirmed.items.map((item) => {
          const li = document.createElement('li');
          const b = document.createElement('b');
          b.textContent = money(item.subtotal);
          li.append(`${item.name} × ${item.quantity} (${money(item.unitPrice)} ea)`, b);
          return li;
        })
      );
      orderDialog.querySelector('#order-total').textContent = `Verified total ${money(confirmed.total)}`;
      orderDialog.querySelector('.cart-savings').textContent =
        (confirmed.discountTotal > 0 ? `Verified savings ${money(confirmed.discountTotal)}` : 'No discounts applied') +
        (confirmed.loyaltyPointsEarned > 0 ? ` · Earned +${confirmed.loyaltyPointsEarned} pts` : '');
      orderReceipt.textContent =
        `Order ID: ${confirmed.orderId} · Status: ${confirmed.status} · Payment: ${confirmed.payment?.status || 'pending'}` +
        (payload.duplicate ? ' (duplicate request safely ignored)' : '');
      orderReceipt.hidden = false;

      pickupInput.parentElement.hidden = true;
      phoneInput.parentElement.hidden = true;
      if (paymentSelect) paymentSelect.parentElement.hidden = true;
      const extras = orderDialog.querySelector('.checkout-extras');
      if (extras) extras.hidden = true;
      submitOrderBtn.hidden = true;
      closeOrder.textContent = 'Done';

      clearCheckoutKey();
      customizations = {};
      writeLocalPrefs();
      appliedCoupon = null;
      if (couponInput) couponInput.value = '';
      if (couponStatus) couponStatus.textContent = '';
      if (redeemInput) redeemInput.value = '0';
      cleared = null;
      applyCartChange({}, { syncRemote: false, broadcast: true });
      window.dispatchEvent(new CustomEvent('beverage:refresh-menu'));
      closeOrder.focus();
    } catch (err) {
      setError(err.message || 'Unable to place order right now.');
      submitOrderBtn.disabled = false;
      submitOrderBtn.textContent = 'Place order';
    } finally {
      isSubmittingOrder = false;
    }
  };

  action.onclick = () => {
    if (cleared) {
      const restored = cleared;
      cleared = null;
      applyCartChange(restored);
    } else {
      cleared = { ...quantities };
      applyCartChange({});
    }
  };

  function hydrateMenu(nextProducts) {
    if (!Array.isArray(nextProducts) || nextProducts.length === 0) return;
    products = nextProducts;
    attachItemControls();
  }

  window.addEventListener('beverage:menu-ready', (event) => hydrateMenu(event.detail?.products));
  if (window.__BEVERAGE_MENU__?.products) hydrateMenu(window.__BEVERAGE_MENU__.products);

  // Product Customization Modal Controller
  const custModal = document.querySelector('#customize-modal');
  const custForm = document.querySelector('#customize-form');
  const custTitle = document.querySelector('#customize-title');
  const custDesc = document.querySelector('#customize-base-desc');
  const custSaveBtn = document.querySelector('#customize-save-btn');
  const custCloseBtn = document.querySelector('#close-customize');
  let activeCustProduct = null;

  function updateCustPriceLabel() {
    if (!activeCustProduct || !custForm || !custSaveBtn) return;
    const size = custForm.elements.size?.value || 'Regular';
    const extra = size === 'Large' ? 50 : 0;
    const total = Number(activeCustProduct.price) + extra;
    custSaveBtn.textContent = `Save & Add · ${money(total)}`;
  }

  if (custModal && custForm) {
    custForm.addEventListener('change', updateCustPriceLabel);
    if (custCloseBtn) custCloseBtn.addEventListener('click', () => custModal.close());
    custForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!activeCustProduct) return;
      const fd = new FormData(custForm);
      const pref = {
        size: String(fd.get('size') || 'Regular'),
        sweetness: String(fd.get('sweetness') || 'Regular'),
        milk: String(fd.get('milk') || 'Whole'),
        ice: String(fd.get('ice') || 'Regular'),
      };
      customizations[activeCustProduct.productId] = pref;
      writeLocalPrefs();
      const next = { ...quantities };
      const maxStock = Number.isFinite(Number(activeCustProduct.stock)) ? Number(activeCustProduct.stock) : 99;
      next[activeCustProduct.productId] = Math.max(1, Math.min(99, maxStock, next[activeCustProduct.productId] || 1));
      cleared = null;
      applyCartChange(next);
      bumpCartUi();
      custModal.close();
    });

    window.addEventListener('beverage:customize', (event) => {
      const product = event.detail?.product;
      if (!product) return;
      activeCustProduct = product;
      if (custTitle) custTitle.textContent = product.name;
      if (custDesc) custDesc.textContent = product.description || '';
      const saved = customizations[product.productId] || {};
      ['size', 'sweetness', 'milk', 'ice'].forEach((k) => {
        const val = saved[k] || (k === 'milk' ? 'Whole' : 'Regular');
        const radio = custForm.querySelector(`input[name="${k}"][value="${val}"]`);
        if (radio) radio.checked = true;
      });
      const iceGroup = document.querySelector('#cust-ice-group');
      if (iceGroup) iceGroup.hidden = product.category === 'Snacks';
      updateCustPriceLabel();
      custModal.showModal();
    });
  }

  window.addEventListener('beverage:sign-out', () => {
    writeLocalCart({}, true);
    quantities = {};
    cleared = null;
    if (channel) channel.postMessage({ type: 'sign-out' });
    clearPrivateUiState();
    render();
  });

  getFirebase()
    .then(({ auth, db, config }) => {
      appPaymentMode = config.paymentMode || 'sandbox';
      razorpayKeyId = config.razorpayKeyId || null;
      configurePaymentOptions();

      onAuthStateChanged(auth, (user) => {
        unsubCart?.();
        unsubCart = null;
        unsubOrders?.();
        unsubOrders = null;
        unsubCustomer?.();
        unsubCustomer = null;
        remoteSyncReady = false;
        currentUser = user;

        if (!user) {
          clearPrivateUiState();
          render();
          return;
        }

        unsubCustomer = onSnapshot(
          doc(db, 'customers', user.uid),
          (snap) => {
            customerProfile = snap.exists() ? snap.data() : { loyaltyPoints: 0 };
            render();
          },
          () => { /* Non-fatal if profile doc does not exist yet. */ }
        );

        const cartPath = `carts/${user.uid}`;
        unsubCart = onSnapshot(
          doc(db, 'carts', user.uid),
          (snap) => {
            if (ignoreNextRemoteEcho) return;
            const remoteItems = snap.exists() ? sanitizeQuantities(snap.data().items) : {};
            if (!remoteSyncReady) {
              remoteSyncReady = true;
              const merged = { ...remoteItems };
              for (const [id, qty] of Object.entries(quantities)) {
                merged[id] = Math.max(merged[id] || 0, qty);
              }
              const changed = JSON.stringify(merged) !== JSON.stringify(remoteItems);
              quantities = merged;
              writeLocalCart(quantities, true);
              render();
              if (changed && Object.keys(merged).length > 0) {
                writeRemoteCart(merged).catch((err) => console.warn(err.message));
              }
              return;
            }
            quantities = remoteItems;
            writeLocalCart(quantities, true);
            render();
          },
          (err) => handleFirestoreError(err, OperationType.GET, cartPath)
        );

        const ordersQuery = query(collection(db, 'orders'), where('ownerId', '==', user.uid));
        unsubOrders = onSnapshot(
          ordersQuery,
          (snap) => {
            const list = snap.docs
              .map((d) => d.data())
              .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
              .slice(0, 25);
            renderOrderHistory(list);
            window.dispatchEvent(new CustomEvent('beverage:orders-loaded', { detail: { orders: list } }));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
        );
      });
    })
    .catch((err) => console.error('Firebase initialization failed:', err));
})();
