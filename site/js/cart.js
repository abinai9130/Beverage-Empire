(() => {
  const cart = document.querySelector('#cart');
  const historyPanel = document.querySelector('#order-history');
  const storageKey = 'beverage-empire.cart.v1';
  const ordersKey = 'beverage-empire.orders.v1';
  const maxOrders = 10;
  const action = cart.querySelector('#cart-action');
  const details = cart.querySelector('details');
  const money = amount => '₹' + amount.toLocaleString('en-IN');
  const checkout = cart.querySelector('#checkout');
  const order = document.querySelector('#order');
  const form = order.querySelector('form');
  const pickup = form.elements.pickup;
  const closeOrder = order.querySelector('#close-order');
  let cleared;
  let saved;
  let orderHistory = [];

  try {
    saved = JSON.parse(localStorage.getItem(storageKey));
  } catch {
    // The cart still works when browser storage is unavailable.
  }

  try {
    const parsed = JSON.parse(localStorage.getItem(ordersKey));
    if (Array.isArray(parsed)) orderHistory = parsed.slice(0, maxOrders);
  } catch {
    orderHistory = [];
  }

  function saveOrders() {
    try {
      localStorage.setItem(ordersKey, JSON.stringify(orderHistory));
    } catch {
      // Keep order history in memory if storage is unavailable.
    }
  }

  function renderHistory() {
    if (!historyPanel) return;
    historyPanel.hidden = orderHistory.length === 0;
    if (!orderHistory.length) return;

    const summary = historyPanel.querySelector('summary');
    const list = historyPanel.querySelector('ul');
    summary.textContent = `Recent demo orders (${orderHistory.length})`;

    const cards = orderHistory.map(entry => {
      const li = document.createElement('li');
      li.className = 'order-history-item';

      const head = document.createElement('div');
      head.className = 'order-history-head';
      const nameEl = document.createElement('strong');
      nameEl.textContent = entry.pickup;
      const dateEl = document.createElement('span');
      dateEl.textContent = new Date(entry.timestamp).toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
      head.append(nameEl, dateEl);

      const itemsLine = document.createElement('p');
      itemsLine.className = 'order-history-items';
      itemsLine.textContent = entry.items
        .map(item => `${item.name} × ${item.count}`)
        .join(', ');

      const totalLine = document.createElement('p');
      totalLine.className = 'order-history-total';
      totalLine.textContent = `Total ${money(entry.total)}` +
        (entry.savings > 0 ? ` · Saved ${money(entry.savings)}` : '');

      li.append(head, itemsLine, totalLine);
      return li;
    });

    list.replaceChildren(...cards);
  }

  const clearHistoryBtn = historyPanel?.querySelector('#clear-history');
  if (clearHistoryBtn) {
    clearHistoryBtn.onclick = () => {
      orderHistory = [];
      saveOrders();
      renderHistory();
    };
  }

  const drinks = Array.from(document.querySelectorAll('.menu-item'), item => {
    const name = item.querySelector('.menuItem-topic').textContent.trim();
    const price = Number(item.querySelector('.discount-price').textContent.replace(/^(Rs\.|₹)\s*/, '').replace(/,/g, ''));
    const regularPrice = Number(item.querySelector('.real-price').textContent.replace(/^(Rs\.|₹)\s*/, '').replace(/,/g, ''));
    const quantity = saved?.[name];
    const drink = {
      name, price, regularPrice,
      count: Number.isInteger(quantity) && quantity >= 0 && quantity <= 99 ? quantity : 0
    };
    const controls = document.createElement('div');
    controls.className = 'quantity';
    function button(label, change) {
      const element = document.createElement('button');
      element.type = 'button';
      element.setAttribute('aria-label', label + name);
      element.onclick = () => {
        cleared = null;
        drink.count += change;
        render();
      };
      return element;
    }
    const minus = button('Remove one ', -1);
    minus.textContent = '−';
    const count = document.createElement('span');
    const plus = button('Add one ', 1);
    controls.append(minus, count, plus);
    item.querySelector('.menuItem-details').append(controls);
    drink.update = () => {
      minus.hidden = count.hidden = drink.count === 0;
      count.textContent = drink.count;
      plus.textContent = drink.count ? '+' : 'Add to cart';
      plus.disabled = drink.count >= 99;
    };
    return drink;
  });

  function render() {
    const rows = [];
    let savings = 0;
    let total = 0;
    let units = 0;
    const quantities = {};
    for (const drink of drinks) {
      drink.update();
      const subtotal = drink.count * drink.price;
      total += subtotal;
      savings += drink.count * (drink.regularPrice - drink.price);
      if (drink.count) {
        const row = document.createElement('li');
        const amount = document.createElement('b');
        amount.textContent = money(subtotal);
        row.append(drink.name + ' × ' + drink.count, amount);
        rows.push(row);
      }
      units += drink.count;
      quantities[drink.name] = drink.count;
    }
    cart.hidden = !units && !cleared;
    checkout.hidden = details.hidden = !units;
    if (units) {
      order.querySelector('ul').replaceChildren(...rows.map(row => row.cloneNode(true)));
      order.querySelector('strong').textContent = 'Total ' + money(total);
      order.querySelector('.cart-savings').textContent = 'You save ' + money(savings);
    }
    details.querySelector('ul').replaceChildren(...rows);
    details.querySelector('.cart-savings').textContent = 'You save ' + money(savings);
    action.textContent = cleared ? 'Undo clear' : 'Clear cart';
    cart.querySelector('strong').textContent = cleared ? 'Cart cleared' :
      'Cart · ' + units + (units === 1 ? ' item' : ' items') + ' · ' + money(total);
    try {
      localStorage.setItem(storageKey, JSON.stringify(quantities));
    } catch {
      // Keep in-memory quantities.
    }
  }

  checkout.onclick = () => {
    order.querySelector('h2').textContent = 'Review your order';
    closeOrder.textContent = 'Back to cart';
    pickup.parentElement.hidden = form.querySelector('[type=submit]').hidden = false;
    order.showModal();
  };
  closeOrder.onclick = () => order.close();
  order.onclose = () => {
    form.reset();
    if (cart.hidden) document.querySelector('#drink-search').focus();
  };
  form.onsubmit = event => {
    event.preventDefault();
    const customer = pickup.value.trim();
    if (cart.hidden || !customer) return;

    const items = drinks
      .filter(drink => drink.count > 0)
      .map(drink => ({ name: drink.name, count: drink.count, subtotal: drink.count * drink.price }));
    const total = items.reduce((sum, item) => sum + item.subtotal, 0);
    const savings = drinks.reduce(
      (sum, drink) => sum + drink.count * (drink.regularPrice - drink.price),
      0
    );

    orderHistory.unshift({
      id: Date.now(),
      pickup: customer,
      timestamp: new Date().toISOString(),
      items,
      total,
      savings,
    });
    orderHistory = orderHistory.slice(0, maxOrders);
    saveOrders();
    renderHistory();

    order.querySelector('h2').textContent = 'Demo order confirmed for ' + customer;
    pickup.parentElement.hidden = form.querySelector('[type=submit]').hidden = true;
    closeOrder.textContent = 'Done';
    drinks.forEach(drink => drink.count = 0);
    render();
    closeOrder.focus();
  };

  action.onclick = () => {
    if (cleared) {
      drinks.forEach((drink, index) => drink.count = cleared[index]);
      cleared = null;
    } else {
      cleared = drinks.map(drink => drink.count);
      drinks.forEach(drink => drink.count = 0);
    }
    render();
  };

  render();
  renderHistory();
})();
