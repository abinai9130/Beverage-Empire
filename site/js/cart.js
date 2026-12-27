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

(() => {
  const cart = document.querySelector('#cart');
  const historyPanel = document.querySelector('#order-history');
  const historyNote = document.querySelector('#order-history-note');
  const action = cart.querySelector('#cart-action');
  const details = cart.querySelector('details');
  const checkout = cart.querySelector('#checkout');
  const orderDialog = document.querySelector('#order');
  const form = orderDialog.querySelector('form');
  const pickupInput = form.elements.pickup;
  const phoneInput = form.elements.phone;
  const closeOrder = orderDialog.querySelector('#close-order');
  const submitOrderBtn = form.querySelector('[type=submit]');
  const orderError = orderDialog.querySelector('#order-error');
  const orderAccount = orderDialog.querySelector('#order-account');
  const orderReceipt = orderDialog.querySelector('#order-receipt');
  const money = (amount) => '₹' + Number(amount).toLocaleString('en-IN');

  // Shared-device privacy: remove legacy order history PII from localStorage immediately.
  const CART_KEY = 'beverage-empire.cart.v2';
  try {
    localStorage.removeItem('beverage-empire.orders.v1');
    localStorage.removeItem('beverage-empire.cart.v1');
  } catch {
    // Ignore storage errors.
  }

  // Real-time cross-tab cart synchronization (BroadcastChannel + storage event fallback).
  const channel = typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('beverage-empire-cart')
    : null;

  let products = [];
  let controlsByProductId = new Map();
  let quantities = readLocalCart();
  let cleared = null;
  let currentUser = null;
  let unsubCart = null;
  let unsubOrders = null;
  let remoteSyncReady = false;
  let ignoreNextRemoteEcho = false;
  let checkoutIdempotencyKey = null;
  let isSubmittingOrder = false;

  function createIdempotencyKey() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `ord_${crypto.randomUUID()}`;
    }
    return `ord_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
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
      // Storage may be unavailable.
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
    quantities = sanitizeQuantities(nextQty);
    writeLocalCart(quantities, broadcast);
    render();
    if (syncRemote && currentUser) {
      writeRemoteCart(quantities).catch((err) => console.warn('Cart sync warning:', err.message));
    }
  }

  // Listen to other browser tabs on the same device.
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
    if (historyPanel) {
      historyPanel.hidden = true;
      historyPanel.open = false;
      const ul = historyPanel.querySelector('ul');
      if (ul) ul.replaceChildren();
    }
    if (historyNote) {
      historyNote.textContent = 'Sign in with Google to view your private order history.';
      historyNote.hidden = false;
    }
    if (pickupInput) pickupInput.value = '';
    if (phoneInput) phoneInput.value = '';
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
          const updated = Math.max(0, Math.min(99, (next[product.productId] || 0) + delta));
          if (updated === 0) delete next[product.productId];
          else next[product.productId] = updated;
          applyCartChange(next);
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

  function render() {
    const rows = [];
    let savings = 0;
    let total = 0;
    let units = 0;

    for (const product of products) {
      const qty = quantities[product.productId] || 0;
      const ctrl = controlsByProductId.get(product.productId);
      if (ctrl) {
        ctrl.minus.hidden = ctrl.count.hidden = qty === 0;
        ctrl.count.textContent = String(qty);
        ctrl.plus.textContent = qty ? '+' : 'Add to cart';
        ctrl.plus.disabled = qty >= 99;
      }
      if (qty > 0) {
        const subtotal = qty * product.price;
        total += subtotal;
        savings += qty * Math.max(0, product.regularPrice - product.price);
        units += qty;

        const row = document.createElement('li');
        const amount = document.createElement('b');
        amount.textContent = money(subtotal);
        row.append(`${product.name} × ${qty}`, amount);
        rows.push(row);
      }
    }

    cart.hidden = !units && !cleared;
    checkout.hidden = details.hidden = !units;
    details.querySelector('ul').replaceChildren(...rows);
    details.querySelector('.cart-savings').textContent = `Estimated savings ${money(savings)}`;
    action.textContent = cleared ? 'Undo clear' : 'Clear cart';
    cart.querySelector('strong').textContent = cleared
      ? 'Cart cleared'
      : `Cart · ${units} ${units === 1 ? 'item' : 'items'} · ${money(total)}`;

    if (units && !orderReceipt.hidden) {
      // Keep confirmation visible only until reopened.
    } else if (units) {
      orderDialog.querySelector('ul').replaceChildren(...rows.map((r) => r.cloneNode(true)));
      orderDialog.querySelector('#order-total').textContent = `Estimated total ${money(total)}`;
      orderDialog.querySelector('.cart-savings').textContent =
        `Estimated savings ${money(savings)} (final prices verified on order confirmation)`;
    }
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
      nameEl.textContent = `${entry.pickupName} · ${entry.status}`;
      const dateEl = document.createElement('span');
      dateEl.textContent = new Date(entry.createdAt).toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
      head.append(nameEl, dateEl);

      const itemsLine = document.createElement('p');
      itemsLine.className = 'order-history-items';
      itemsLine.textContent = (entry.items || [])
        .map((item) => `${item.name} × ${item.quantity}`)
        .join(', ');

      const totalLine = document.createElement('p');
      totalLine.className = 'order-history-total';
      totalLine.textContent =
        `Total ${money(entry.total)}` +
        (entry.discountTotal > 0 ? ` · Saved ${money(entry.discountTotal)}` : '') +
        ` · #${String(entry.orderId || '').slice(0, 8)}`;

      li.append(head, itemsLine, totalLine);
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
    const text = document.createTextNode(message + ' ');
    orderError.append(text);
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

    checkoutIdempotencyKey = checkoutIdempotencyKey || createIdempotencyKey();
    orderDialog.querySelector('h2').textContent = 'Review your order';
    orderAccount.textContent = `Signed in as ${currentUser.email || currentUser.displayName || 'your account'}`;
    if (!pickupInput.value && currentUser.displayName) {
      pickupInput.value = currentUser.displayName.slice(0, 60);
    }
    pickupInput.parentElement.hidden = false;
    phoneInput.parentElement.hidden = false;
    submitOrderBtn.hidden = false;
    submitOrderBtn.disabled = false;
    submitOrderBtn.textContent = 'Place order';
    closeOrder.textContent = 'Back to cart';
    render();
    orderDialog.showModal();
  };

  closeOrder.onclick = () => orderDialog.close();
  orderDialog.onclose = () => {
    setError('');
    orderReceipt.hidden = true;
    checkoutIdempotencyKey = null;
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
    const items = Object.entries(quantities)
      .filter(([, qty]) => qty > 0)
      .map(([productId, quantity]) => ({ productId, quantity }));

    if (!items.length) {
      setError('Your cart is empty.');
      return;
    }
    if (!pickupName) {
      setError('Please enter a pickup name.');
      pickupInput.focus();
      return;
    }

    if (!checkoutIdempotencyKey) {
      checkoutIdempotencyKey = createIdempotencyKey();
    }

    isSubmittingOrder = true;
    submitOrderBtn.disabled = true;
    submitOrderBtn.textContent = 'Verifying prices…';
    try {
      // Send ONLY product IDs and quantities — server verifies every price and discount.
      // Idempotency-Key prevents duplicate orders on retries or accidental double-clicks.
      const res = await authedFetch('/api/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': checkoutIdempotencyKey },
        body: JSON.stringify({
          items,
          pickupName,
          phone,
          idempotencyKey: checkoutIdempotencyKey,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload.error || 'Could not place order.');
      }

      const confirmed = payload.order;
      const heading = payload.duplicate
        ? `Order already confirmed for ${confirmed.pickupName}`
        : `Order confirmed for ${confirmed.pickupName}`;
      orderDialog.querySelector('h2').textContent = heading;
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
        confirmed.discountTotal > 0 ? `Verified savings ${money(confirmed.discountTotal)}` : 'No discounts applied';
      orderReceipt.textContent =
        `Order ID: ${confirmed.orderId} · Status: ${confirmed.status}` +
        (payload.duplicate ? ' (duplicate request safely ignored)' : '');
      orderReceipt.hidden = false;

      pickupInput.parentElement.hidden = true;
      phoneInput.parentElement.hidden = true;
      submitOrderBtn.hidden = true;
      closeOrder.textContent = 'Done';

      checkoutIdempotencyKey = null;
      cleared = null;
      applyCartChange({}, { syncRemote: false, broadcast: true });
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

  window.addEventListener('beverage:menu-ready', (event) => {
    hydrateMenu(event.detail?.products);
  });

  // Fix loading race: if menu.js finished before this module loaded, hydrate immediately.
  if (window.__BEVERAGE_MENU__?.products) {
    hydrateMenu(window.__BEVERAGE_MENU__.products);
  }

  window.addEventListener('beverage:sign-out', () => {
    writeLocalCart({}, true);
    quantities = {};
    cleared = null;
    if (channel) channel.postMessage({ type: 'sign-out' });
    clearPrivateUiState();
    render();
  });

  // Wire auth-gated Firestore listeners for cross-device cart and private order history.
  getFirebase()
    .then(({ auth, db }) => {
      onAuthStateChanged(auth, (user) => {
        unsubCart?.();
        unsubCart = null;
        unsubOrders?.();
        unsubOrders = null;
        remoteSyncReady = false;
        currentUser = user;

        if (!user) {
          clearPrivateUiState();
          render();
          return;
        }

        // Sync active cart from Firestore (and push local guest items on first sign-in if remote is empty).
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

        // Private order history listener strictly filtered by ownerId == user.uid.
        const ordersQuery = query(
          collection(db, 'orders'),
          where('ownerId', '==', user.uid)
        );
        unsubOrders = onSnapshot(
          ordersQuery,
          (snap) => {
            const list = snap.docs
              .map((d) => d.data())
              .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
              .slice(0, 25);
            renderOrderHistory(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
        );
      });
    })
    .catch((err) => {
      console.error('Firebase initialization failed:', err);
    });
})();
