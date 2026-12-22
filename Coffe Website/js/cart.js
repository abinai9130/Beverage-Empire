(() => {
  const cart = document.querySelector('#cart');
  const storageKey = 'beverage-empire.cart.v1';
  const action = cart.querySelector('#cart-action');
  const details = cart.querySelector('details');
  const money = amount => '₹' + amount.toLocaleString('en-IN');
  let cleared;
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey));
  } catch {
    // The cart still works when browser storage is unavailable.
  }

  const drinks = Array.from(document.querySelectorAll('.menu-item'), item => {
    const name = item.querySelector('.menuItem-topic').textContent.trim();
    const price = Number(item.querySelector('.discount-price').textContent.replace('Rs.', ''));
    const regularPrice = Number(item.querySelector('.real-price').textContent.replace('Rs.', ''));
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
    details.hidden = !units;
    details.querySelector('ul').replaceChildren(...rows);
    details.querySelector('.cart-savings').textContent = 'You save ' + money(savings);
    action.textContent = cleared ? 'Undo clear' : 'Clear cart';
    cart.querySelector('strong').textContent = cleared ? 'Cart cleared' :
      'Cart · ' + units + (units === 1 ? ' drink' : ' drinks') + ' · ' + money(total);
    try {
      localStorage.setItem(storageKey, JSON.stringify(quantities));
    } catch {
      // Keep in-memory quantities.
    }
  }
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
})();
