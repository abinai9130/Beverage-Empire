(() => {
  const cart = document.querySelector('#cart');
  const storageKey = 'beverage-empire.cart.v1';
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey));
  } catch {
    // The cart still works when browser storage is unavailable.
  }

  const drinks = Array.from(document.querySelectorAll('.menu-item'), item => {
    const name = item.querySelector('.menuItem-topic').textContent.trim();
    const price = Number(item.querySelector('.discount-price').textContent.replace('Rs.', ''));
    const quantity = saved?.[name];
    const drink = {
      name, price,
      count: Number.isInteger(quantity) && quantity >= 0 && quantity <= 99 ? quantity : 0
    };
    const controls = document.createElement('div');
    controls.className = 'quantity';
    function button(label, change) {
      const element = document.createElement('button');
      element.type = 'button';
      element.setAttribute('aria-label', label + name);
      element.onclick = () => {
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
    let total = 0;
    let units = 0;
    const quantities = {};
    for (const drink of drinks) {
      drink.update();
      total += drink.count * drink.price;
      units += drink.count;
      quantities[drink.name] = drink.count;
    }
    cart.hidden = !units;
    cart.querySelector('strong').textContent =
      'Cart · ' + units + (units === 1 ? ' drink' : ' drinks') + ' · ₹' + total.toLocaleString('en-IN');
    try {
      localStorage.setItem(storageKey, JSON.stringify(quantities));
    } catch {
      // Keep in-memory quantities.
    }
  }
  cart.querySelector('button').onclick = () => {
    drinks.forEach(drink => drink.count = 0);
    render();
  };
  render();
})();
