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
  let currentProducts = [];

  function syncCategoryPills() {
    const active = category.value;
    for (const pill of pills) {
      const isMatch = (pill.dataset.category || '') === active;
      pill.classList.toggle('is-active', isMatch);
      pill.setAttribute('aria-pressed', String(isMatch));
    }
  }

  function renderSkeletons(count = 4) {
    if (!list) return;
    const cards = Array.from({ length: count }, () => {
      const card = document.createElement('div');
      card.className = 'skeleton-card';
      card.setAttribute('aria-hidden', 'true');
      card.innerHTML =
        '<div class="skeleton-block skeleton-img"></div>' +
        '<div class="skeleton-body">' +
        '<div class="skeleton-block skeleton-line w-40"></div>' +
        '<div class="skeleton-block skeleton-line w-60"></div>' +
        '<div class="skeleton-block skeleton-line w-90"></div>' +
        '<div class="skeleton-block skeleton-btn"></div>' +
        '</div>';
      return card;
    });
    list.replaceChildren(...cards);
  }

  function flashButton(btn, originalText) {
    btn.classList.add('is-added');
    btn.textContent = '✓';
    setTimeout(() => {
      btn.classList.remove('is-added');
      btn.textContent = originalText;
    }, 900);
  }

  function renderMenuItems(products) {
    currentProducts = products;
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

      if (product.category !== 'Snacks' && product.stock > 0) {
        const custBtn = document.createElement('button');
        custBtn.type = 'button';
        custBtn.className = 'card-customize-btn';
        custBtn.textContent = 'Customize size, milk & sugar';
        custBtn.onclick = () => {
          window.dispatchEvent(new CustomEvent('beverage:customize', { detail: { product } }));
        };
        details.append(custBtn);
      }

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
        if (realBtn && !realBtn.disabled) {
          realBtn.click();
          flashButton(addBtn, '+');
        }
      };

      row.append(price, addBtn);
      body.append(name, row);
      card.append(imgWrap, body);
      return card;
    });

    grid.replaceChildren(...cards);
    section.hidden = false;
  }

  function renderRecommendations(orders) {
    const strip = document.querySelector('#recommendations');
    const grid = document.querySelector('#recommendations-grid');
    if (!strip || !grid) return;

    if (!Array.isArray(orders) || orders.length === 0 || currentProducts.length === 0) {
      strip.hidden = true;
      grid.replaceChildren();
      return;
    }

    const orderedIds = new Set();
    const categoryCounts = new Map();
    for (const order of orders) {
      for (const item of order.items || []) {
        orderedIds.add(item.productId);
        const prod = currentProducts.find((p) => p.productId === item.productId);
        if (prod) {
          categoryCounts.set(prod.category, (categoryCounts.get(prod.category) || 0) + Number(item.quantity || 1));
        }
      }
    }

    const topCategory = [...categoryCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    const candidates = currentProducts.filter((p) => p.stock > 0 && !orderedIds.has(p.productId));
    candidates.sort((a, b) => {
      const aMatch = a.category === topCategory ? 2 : a.category === 'Snacks' ? 1 : 0;
      const bMatch = b.category === topCategory ? 2 : b.category === 'Snacks' ? 1 : 0;
      return bMatch - aMatch || a.sortOrder - b.sortOrder;
    });

    const picks = candidates.slice(0, 3);
    if (!picks.length) {
      strip.hidden = true;
      return;
    }

    const cards = picks.map((p) => {
      const card = document.createElement('div');
      card.className = 'rec-card';

      const img = document.createElement('img');
      img.src = resolveSiteAsset(p.image);
      img.alt = p.name;
      img.loading = 'lazy';
      img.decoding = 'async';
      img.className = 'rec-img';

      const info = document.createElement('div');
      info.className = 'rec-info';
      const name = document.createElement('p');
      name.className = 'rec-name';
      name.textContent = p.name;
      const price = document.createElement('p');
      price.className = 'rec-price';
      price.textContent = `${p.category} · ${money(p.price)}`;
      info.append(name, price);

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'fav-add-btn';
      addBtn.setAttribute('aria-label', `Add recommended ${p.name} to bag`);
      addBtn.textContent = '+';
      addBtn.onclick = () => {
        const realBtn = document.querySelector(`.menu-item[data-product-id="${p.productId}"] .quantity button:last-child`);
        if (realBtn && !realBtn.disabled) {
          realBtn.click();
          flashButton(addBtn, '+');
        }
      };

      card.append(img, info, addBtn);
      return card;
    });

    grid.replaceChildren(...cards);
    strip.hidden = false;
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
    if (!meta.length) renderSkeletons(4);
    try {
      const res = await fetch(apiUrl('/api/products'), { cache: 'no-store' });
      if (!res.ok) throw new Error('Menu service returned an error.');
      const payload = await res.json();
      if (!Array.isArray(payload.products) || payload.products.length === 0) {
        list.replaceChildren();
        results.textContent = 'No menu items are currently available.';
        return;
      }
      renderMenuItems(payload.products);
    } catch (err) {
      console.error('Failed to load menu:', err);
      list.replaceChildren();
      results.textContent = 'Unable to load the menu right now. Please refresh to try again.';
    }
  }

  window.addEventListener('beverage:refresh-menu', loadProducts);
  window.addEventListener('beverage:orders-loaded', (event) => renderRecommendations(event.detail?.orders || []));
  window.addEventListener('beverage:sign-out', () => renderRecommendations([]));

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
