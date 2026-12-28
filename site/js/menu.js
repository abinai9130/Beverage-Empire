import { apiUrl, resolveSiteAsset } from './api.js';

(() => {
  const search = document.querySelector('#drink-search');
  const category = document.querySelector('#drink-category');
  const sortSelect = document.querySelector('#drink-sort');
  const list = document.querySelector('#menu-list');
  const results = document.querySelector('#menu-results');
  const pills = Array.from(document.querySelectorAll('.category-pill'));
  const money = (amount) => '₹' + Number(amount).toLocaleString('en-IN');

  let meta = [];

  function syncCategoryPills() {
    const active = category.value;
    for (const pill of pills) {
      pill.classList.toggle('is-active', (pill.dataset.category || '') === active);
      pill.setAttribute('aria-pressed', String((pill.dataset.category || '') === active));
    }
  }

  function renderMenuItems(products) {
    const cards = products.map((product, index) => {
      const card = document.createElement('div');
      card.className = 'menu-item flex';
      card.dataset.category = product.category;
      card.dataset.productId = product.productId;
      if (product.stock === 0) card.classList.add('is-out-of-stock');

      const imgWrap = document.createElement('div');
      imgWrap.className = 'menu-img-wrap';

      const img = document.createElement('img');
      img.loading = 'lazy';
      img.decoding = 'async';
      img.src = resolveSiteAsset(product.image);
      img.alt = product.name;
      img.className = 'menu-img';

      const stockBadge = document.createElement('span');
      stockBadge.className = 'stock-badge';
      if (product.stock === 0) {
        stockBadge.classList.add('is-out');
        stockBadge.textContent = 'Out of stock';
      } else if (product.lowStock) {
        stockBadge.classList.add('is-low');
        stockBadge.textContent = `Only ${product.stock} left`;
      } else {
        stockBadge.textContent = 'In stock';
      }

      imgWrap.append(img, stockBadge);

      const details = document.createElement('div');
      details.className = 'menuItem-details';

      const head = document.createElement('div');
      head.className = 'menu-card-head';

      const titleGroup = document.createElement('div');
      const catTag = document.createElement('span');
      catTag.className = 'menu-category-tag';
      catTag.textContent = product.category;

      const title = document.createElement('h4');
      title.className = 'menuItem-topic';
      title.textContent = product.name;
      titleGroup.append(catTag, title);

      const priceBox = document.createElement('div');
      priceBox.className = 'menuItem-price';

      const discount = document.createElement('span');
      discount.className = 'discount-price';
      discount.textContent = money(product.price);

      const regular = document.createElement('span');
      regular.className = 'real-price';
      regular.textContent = money(product.regularPrice);

      priceBox.append(discount);
      if (product.regularPrice > product.price) {
        priceBox.append(regular);
      }

      head.append(titleGroup, priceBox);

      const desc = document.createElement('p');
      desc.className = 'menuItem-des';
      desc.textContent = product.description;

      details.append(head, desc);
      card.append(imgWrap, details);

      return {
        item: card,
        product,
        index,
        price: Number(product.price),
        name: product.name,
        searchText: [product.name, product.category, product.description].join(' ').toLowerCase(),
      };
    });

    meta = cards;
    list.replaceChildren(...cards.map((c) => c.item));
    update();

    window.__BEVERAGE_MENU__ = { products };
    window.dispatchEvent(new CustomEvent('beverage:menu-ready', { detail: { products } }));
    renderFavourites(products);
  }

  function renderFavourites(products) {
    const section = document.querySelector('#favourites');
    const grid = document.querySelector('#favourites-grid');
    if (!section || !grid) return;

    const favIds = ['iced-caramel-latte', 'cappuccino', 'classic-cold-brew'];
    const picks = favIds.map((id) => products.find((p) => p.productId === id)).filter(Boolean);
    if (!picks.length) {
      section.hidden = true;
      return;
    }

    const cards = picks.map((p) => {
      const card = document.createElement('article');
      card.className = 'fav-card';

      const imgWrap = document.createElement('div');
      imgWrap.className = 'fav-img-wrap';
      const img = document.createElement('img');
      img.src = resolveSiteAsset(p.image);
      img.alt = p.name;
      img.loading = 'lazy';
      img.decoding = 'async';
      img.className = 'fav-img';
      imgWrap.append(img);

      const body = document.createElement('div');
      body.className = 'fav-body';
      const name = document.createElement('h3');
      name.className = 'fav-name';
      name.textContent = p.name;

      const row = document.createElement('div');
      row.className = 'fav-row';
      const price = document.createElement('span');
      price.className = 'fav-price';
      price.textContent = money(p.price);

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'fav-add-btn';
      addBtn.setAttribute('aria-label', `Add ${p.name} to bag`);
      addBtn.textContent = '+';
      addBtn.disabled = Number(p.stock) === 0;
      addBtn.onclick = () => {
        const realBtn = document.querySelector(`.menu-item[data-product-id="${p.productId}"] .quantity button:last-child`);
        if (realBtn && !realBtn.disabled) realBtn.click();
      };

      row.append(price, addBtn);
      body.append(name, row);
      card.append(imgWrap, body);
      return card;
    });

    grid.replaceChildren(...cards);
    section.hidden = false;
  }

  function update() {
    syncCategoryPills();
    if (!meta.length) return;
    const terms = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const sortBy = sortSelect ? sortSelect.value : 'featured';

    const ordered = [...meta].sort((a, b) => {
      if (sortBy === 'price-asc') return a.price - b.price || a.index - b.index;
      if (sortBy === 'price-desc') return b.price - a.price || a.index - b.index;
      if (sortBy === 'name-asc') return a.name.localeCompare(b.name);
      return a.index - b.index;
    });

    let matches = 0;
    for (const entry of ordered) {
      const catOk = !category.value || category.value === entry.item.dataset.category;
      const searchOk = terms.every((term) => entry.searchText.includes(term));
      entry.item.hidden = !(catOk && searchOk);
      if (!entry.item.hidden) matches++;
      list.append(entry.item);
    }

    results.textContent = matches
      ? matches + (matches === 1 ? ' item' : ' items')
      : 'No items found. Try another search or reset the filters.';
  }

  async function loadProducts() {
    results.textContent = 'Loading menu…';
    try {
      const res = await fetch(apiUrl('/api/products'), { cache: 'no-store' });
      if (!res.ok) throw new Error('Menu service returned an error.');
      const payload = await res.json();
      if (!Array.isArray(payload.products) || payload.products.length === 0) {
        results.textContent = 'No menu items are currently available.';
        return;
      }
      renderMenuItems(payload.products);
    } catch (err) {
      console.error('Failed to load menu:', err);
      results.textContent = 'Unable to load the menu right now. Please refresh to try again.';
    }
  }

  window.addEventListener('beverage:refresh-menu', loadProducts);

  for (const pill of pills) {
    pill.addEventListener('click', () => {
      category.value = pill.dataset.category || '';
      update();
      document.querySelector('#menu')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  search.addEventListener('input', update);
  category.addEventListener('change', update);
  if (sortSelect) sortSelect.addEventListener('change', update);
  document.querySelector('#reset-menu').onclick = () => {
    search.value = category.value = '';
    if (sortSelect) sortSelect.value = 'featured';
    update();
    search.focus();
  };

  loadProducts();
})();
