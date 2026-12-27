import {
  getFirebase,
  onAuthStateChanged,
  signInWithGoogle,
  signOutUser,
  authedFetch,
} from './firebase-client.js';

const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

const gate = document.querySelector('#admin-gate');
const gateTitle = document.querySelector('#gate-title');
const gateMessage = document.querySelector('#gate-message');
const signInBtn = document.querySelector('#admin-signin-btn');
const signOutBtn = document.querySelector('#admin-signout-btn');
const userEmailEl = document.querySelector('#admin-user-email');
const appShell = document.querySelector('#admin-app');
const statusEl = document.querySelector('#admin-status');

function setStatus(msg, isError = false) {
  statusEl.textContent = msg || '';
  statusEl.classList.toggle('is-error', isError);
}

function el(tag, text = '', className = '') {
  const node = document.createElement(tag);
  if (text !== '') node.textContent = text;
  if (className) node.className = className;
  return node;
}

// Tab switching
document.querySelectorAll('.admin-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.admin-tab').forEach((b) => b.classList.remove('is-active'));
    document.querySelectorAll('.tab-panel').forEach((p) => { p.hidden = true; });
    btn.classList.add('is-active');
    document.querySelector(`#tab-${btn.dataset.tab}`).hidden = false;
    loadTab(btn.dataset.tab);
  });
});

async function loadAnalytics() {
  const res = await authedFetch('/api/admin/analytics');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load analytics.');

  const s = data.summary;
  const kpiGrid = document.querySelector('#kpi-grid');
  const cards = [
    ['Net Revenue', money(s.netRevenue)],
    ['Active Orders', String(s.activeOrders)],
    ['Avg Order Value', money(s.averageOrderValue)],
    ['Discounts Given', money(s.discountsTotal)],
    ['Refunded Total', money(s.refundedTotal)],
    ['Cancelled Orders', String(s.cancelledOrders)],
  ];
  kpiGrid.replaceChildren(
    ...cards.map(([label, val]) => {
      const card = el('div', '', 'kpi-card');
      card.append(el('p', label, 'kpi-label'), el('p', val, 'kpi-value'));
      return card;
    })
  );

  // Clean inline SVG 14-day revenue bar chart
  const chartWrap = document.querySelector('#revenue-chart');
  const series = data.dailySeries || [];
  const maxRev = Math.max(100, ...series.map((d) => d.revenue));
  const svgNS = 'http://www.w3.org/2000/svg';
  const w = 700;
  const h = 210;
  const pad = 28;
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', String(h));
  const barW = (w - pad * 2) / Math.max(1, series.length);

  series.forEach((point, i) => {
    const barH = Math.max(2, Math.round(((h - pad * 2) * point.revenue) / maxRev));
    const x = pad + i * barW + 4;
    const y = h - pad - barH;
    const rect = document.createElementNS(svgNS, 'rect');
    rect.setAttribute('x', String(x));
    rect.setAttribute('y', String(y));
    rect.setAttribute('width', String(Math.max(8, barW - 8)));
    rect.setAttribute('height', String(barH));
    rect.setAttribute('rx', '4');
    rect.setAttribute('fill', point.revenue > 0 ? '#c87e4f' : '#e6dcd2');
    const title = document.createElementNS(svgNS, 'title');
    title.textContent = `${point.date}: ${money(point.revenue)} (${point.orders} orders)`;
    rect.append(title);
    svg.append(rect);

    if (i % 2 === 0 || i === series.length - 1) {
      const label = document.createElementNS(svgNS, 'text');
      label.setAttribute('x', String(x + Math.max(8, barW - 8) / 2));
      label.setAttribute('y', String(h - 8));
      label.setAttribute('text-anchor', 'middle');
      label.setAttribute('font-size', '10');
      label.setAttribute('fill', '#6b584b');
      label.textContent = point.date.slice(5);
      svg.append(label);
    }
  });
  chartWrap.replaceChildren(svg);

  // Top products
  const topWrap = document.querySelector('#top-products');
  if (!data.topProducts.length) {
    topWrap.replaceChildren(el('p', 'No completed sales yet.'));
  } else {
    const tbl = el('table');
    const thead = el('thead');
    const hr = el('tr');
    hr.append(el('th', 'Item'), el('th', 'Units'), el('th', 'Revenue'));
    thead.append(hr);
    const tbody = el('tbody');
    for (const p of data.topProducts) {
      const tr = el('tr');
      tr.append(el('td', p.name), el('td', String(p.unitsSold)), el('td', money(p.revenue)));
      tbody.append(tr);
    }
    tbl.append(thead, tbody);
    topWrap.replaceChildren(tbl);
  }

  // Low stock alerts
  const lowWrap = document.querySelector('#low-stock-alerts');
  if (!data.lowStockProducts.length) {
    lowWrap.replaceChildren(el('p', 'All items are comfortably stocked.'));
  } else {
    const tbl = el('table');
    const thead = el('thead');
    const hr = el('tr');
    hr.append(el('th', 'Item'), el('th', 'Stock'), el('th', 'Threshold'));
    thead.append(hr);
    const tbody = el('tbody');
    for (const p of data.lowStockProducts) {
      const tr = el('tr');
      tr.append(el('td', p.name), el('td', String(p.stock), 'low-stock-tag'), el('td', String(p.lowStockThreshold)));
      tbody.append(tr);
    }
    tbl.append(thead, tbody);
    lowWrap.replaceChildren(tbl);
  }
}

async function loadOrders() {
  const filter = document.querySelector('#admin-order-filter').value;
  const url = filter ? `/api/admin/orders?status=${encodeURIComponent(filter)}` : '/api/admin/orders';
  const res = await authedFetch(url);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load orders.');

  const wrap = document.querySelector('#orders-table-wrap');
  if (!data.orders.length) {
    wrap.replaceChildren(el('p', 'No orders found.'));
    return;
  }

  const tbl = el('table');
  const thead = el('thead');
  const hr = el('tr');
  ['Order', 'Customer', 'Items', 'Total', 'Payment', 'Status', 'Actions'].forEach((h) => hr.append(el('th', h)));
  thead.append(hr);
  const tbody = el('tbody');

  for (const order of data.orders) {
    const tr = el('tr');
    tr.append(
      el('td', `#${String(order.orderId).slice(0, 8)}`),
      el('td', `${order.pickupName}\n${order.customerEmail || ''}`),
      el('td', (order.items || []).map((i) => `${i.name} × ${i.quantity}`).join(', ')),
      el('td', money(order.total)),
      el('td', order.payment?.status || 'pending'),
      el('td', order.status)
    );

    const actions = el('td');
    const nextMap = {
      confirmed: ['preparing', 'Mark Preparing'],
      preparing: ['ready', 'Mark Ready'],
      ready: ['completed', 'Complete'],
    };
    if (nextMap[order.status]) {
      const [nextStatus, label] = nextMap[order.status];
      const btn = el('button', label, 'mini-btn');
      btn.onclick = async () => {
        try {
          const r = await authedFetch(`/api/admin/orders/${encodeURIComponent(order.orderId)}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status: nextStatus }),
          });
          const p = await r.json();
          if (!r.ok) throw new Error(p.error);
          setStatus(`Order #${order.orderId.slice(0, 8)} updated to ${nextStatus}.`);
          loadOrders();
        } catch (err) {
          setStatus(err.message, true);
        }
      };
      actions.append(btn);
    }
    if (order.status !== 'refunded') {
      const refBtn = el('button', 'Refund', 'mini-btn danger');
      refBtn.onclick = async () => {
        try {
          const r = await authedFetch(`/api/admin/orders/${encodeURIComponent(order.orderId)}/refund`, {
            method: 'POST',
            body: JSON.stringify({ reason: 'Admin refund', restock: order.status !== 'completed' }),
          });
          const p = await r.json();
          if (!r.ok) throw new Error(p.error);
          setStatus(`Order #${order.orderId.slice(0, 8)} refunded.`);
          loadOrders();
        } catch (err) {
          setStatus(err.message, true);
        }
      };
      actions.append(refBtn);
    }
    tr.append(actions);
    tbody.append(tr);
  }
  tbl.append(thead, tbody);
  wrap.replaceChildren(tbl);
}

async function loadInventory() {
  const res = await authedFetch('/api/admin/products');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load inventory.');

  const wrap = document.querySelector('#inventory-table-wrap');
  const tbl = el('table');
  const thead = el('thead');
  const hr = el('tr');
  ['Item', 'Category', 'Price (₹)', 'Regular (₹)', 'Stock', 'Low Alert', 'Active', 'Save'].forEach((h) => hr.append(el('th', h)));
  thead.append(hr);
  const tbody = el('tbody');

  for (const prod of data.products) {
    const tr = el('tr');
    const priceIn = el('input', '', 'inline-input');
    priceIn.type = 'number';
    priceIn.value = String(prod.price);
    const regIn = el('input', '', 'inline-input');
    regIn.type = 'number';
    regIn.value = String(prod.regularPrice);
    const stockIn = el('input', '', 'inline-input');
    stockIn.type = 'number';
    stockIn.value = String(prod.stock);
    const lowIn = el('input', '', 'inline-input');
    lowIn.type = 'number';
    lowIn.value = String(prod.lowStockThreshold);
    const activeChk = el('input');
    activeChk.type = 'checkbox';
    activeChk.checked = Boolean(prod.active);
    const saveBtn = el('button', 'Save', 'mini-btn');
    saveBtn.onclick = async () => {
      try {
        const r = await authedFetch(`/api/admin/products/${encodeURIComponent(prod.productId)}`, {
          method: 'PUT',
          body: JSON.stringify({
            price: Number(priceIn.value),
            regularPrice: Number(regIn.value),
            stock: Number(stockIn.value),
            lowStockThreshold: Number(lowIn.value),
            active: activeChk.checked,
          }),
        });
        const p = await r.json();
        if (!r.ok) throw new Error(p.error);
        setStatus(`Saved ${prod.name} (stock: ${p.product.stock}, price: ${money(p.product.price)}).`);
      } catch (err) {
        setStatus(err.message, true);
      }
    };

    const td = (node) => { const c = el('td'); c.append(node); return c; };
    tr.append(
      el('td', prod.name),
      el('td', prod.category),
      td(priceIn),
      td(regIn),
      td(stockIn),
      td(lowIn),
      td(activeChk),
      td(saveBtn)
    );
    tbody.append(tr);
  }
  tbl.append(thead, tbody);
  wrap.replaceChildren(tbl);
}

async function loadCoupons() {
  const res = await authedFetch('/api/admin/coupons');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load coupons.');

  const wrap = document.querySelector('#coupons-table-wrap');
  const tbl = el('table');
  const thead = el('thead');
  const hr = el('tr');
  ['Code', 'Offer', 'Min Order', 'Used', 'Active', 'Action'].forEach((h) => hr.append(el('th', h)));
  thead.append(hr);
  const tbody = el('tbody');

  for (const c of data.coupons) {
    const tr = el('tr');
    const offer = c.type === 'percent' ? `${c.value}% (max ${money(c.maxDiscount || 0)})` : money(c.value);
    const toggleBtn = el('button', c.active ? 'Disable' : 'Enable', 'mini-btn secondary');
    toggleBtn.onclick = async () => {
      try {
        const r = await authedFetch(`/api/admin/coupons/${encodeURIComponent(c.code)}`, {
          method: 'PATCH',
          body: JSON.stringify({ active: !c.active }),
        });
        const p = await r.json();
        if (!r.ok) throw new Error(p.error);
        setStatus(`Coupon ${c.code} ${p.coupon.active ? 'enabled' : 'disabled'}.`);
        loadCoupons();
      } catch (err) {
        setStatus(err.message, true);
      }
    };
    const actTd = el('td');
    actTd.append(toggleBtn);
    tr.append(
      el('td', c.code),
      el('td', offer),
      el('td', money(c.minOrderTotal || 0)),
      el('td', `${c.usedCount || 0} / ${c.usageLimit || '∞'}`),
      el('td', c.active ? 'Yes' : 'No'),
      actTd
    );
    tbody.append(tr);
  }
  tbl.append(thead, tbody);
  wrap.replaceChildren(tbl);
}

async function loadCustomers() {
  const res = await authedFetch('/api/admin/customers');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load customers.');

  const wrap = document.querySelector('#customers-table-wrap');
  if (!data.customers.length) {
    wrap.replaceChildren(el('p', 'No customers yet.'));
    return;
  }
  const tbl = el('table');
  const thead = el('thead');
  const hr = el('tr');
  ['Name', 'Email', 'Phone', 'Orders', 'Loyalty Pts'].forEach((h) => hr.append(el('th', h)));
  thead.append(hr);
  const tbody = el('tbody');
  for (const c of data.customers) {
    const tr = el('tr');
    tr.append(
      el('td', c.displayName || '—'),
      el('td', c.email || '—'),
      el('td', c.phone || '—'),
      el('td', String(c.orderCount || 0)),
      el('td', String(c.loyaltyPoints || 0))
    );
    tbody.append(tr);
  }
  tbl.append(thead, tbody);
  wrap.replaceChildren(tbl);
}

async function loadTab(tab) {
  setStatus('');
  try {
    if (tab === 'analytics') await loadAnalytics();
    else if (tab === 'orders') await loadOrders();
    else if (tab === 'inventory') await loadInventory();
    else if (tab === 'coupons') await loadCoupons();
    else if (tab === 'customers') await loadCustomers();
  } catch (err) {
    setStatus(err.message || 'Error loading data.', true);
  }
}

document.querySelector('#admin-order-filter').addEventListener('change', () => loadTab('orders'));
document.querySelector('#refresh-orders-btn').addEventListener('click', () => loadTab('orders'));
document.querySelector('#coupon-create-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const fd = new FormData(event.target);
  try {
    const r = await authedFetch('/api/admin/coupons', {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(fd.entries())),
    });
    const p = await r.json();
    if (!r.ok) throw new Error(p.error);
    event.target.reset();
    setStatus(`Saved coupon ${p.coupon.code}.`);
    loadCoupons();
  } catch (err) {
    setStatus(err.message, true);
  }
});

signInBtn.addEventListener('click', async () => {
  try {
    await signInWithGoogle();
  } catch (err) {
    gateMessage.textContent = err.message || 'Sign-in failed.';
  }
});

signOutBtn.addEventListener('click', async () => {
  await signOutUser();
});

getFirebase().then(({ auth }) => {
  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      gate.hidden = false;
      appShell.hidden = true;
      signOutBtn.hidden = true;
      userEmailEl.textContent = '';
      gateTitle.textContent = 'Admin Sign In';
      gateMessage.textContent = 'Sign in with your authorized admin Google account to manage Beverage Empire.';
      signInBtn.hidden = false;
      return;
    }

    userEmailEl.textContent = user.email || '';
    signOutBtn.hidden = false;
    try {
      const res = await authedFetch('/api/me');
      const me = await res.json();
      if (!me.isAdmin) {
        gate.hidden = false;
        appShell.hidden = true;
        gateTitle.textContent = 'Access Denied';
        gateMessage.textContent = `${user.email || 'This account'} is not authorized to access the admin dashboard.`;
        signInBtn.hidden = true;
        return;
      }
      gate.hidden = true;
      appShell.hidden = false;
      await loadTab('analytics');
    } catch (err) {
      gate.hidden = false;
      appShell.hidden = true;
      gateTitle.textContent = 'Unable to Verify Access';
      gateMessage.textContent = err.message || 'Please try again.';
    }
  });
});
