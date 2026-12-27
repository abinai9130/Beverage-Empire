(() => {
  const search = document.querySelector('#drink-search');
  const category = document.querySelector('#drink-category');
  const sortSelect = document.querySelector('#drink-sort');
  const list = document.querySelector('#menu-list');
  const items = [...document.querySelectorAll('.menu-item')];
  const results = document.querySelector('#menu-results');

  const getPrice = item =>
    Number(
      item.querySelector('.discount-price').textContent
        .replace(/^(Rs\.|₹)\s*/, '')
        .replace(/,/g, '')
    );

  const getName = item => item.querySelector('.menuItem-topic').textContent.trim();

  const meta = items.map((item, index) => ({
    item,
    index,
    price: getPrice(item),
    name: getName(item),
    searchText: [
      getName(item),
      item.dataset.category,
      item.querySelector('.menuItem-des')?.textContent || ''
    ].join(' ').toLowerCase(),
  }));

  function update() {
    const terms = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const sortBy = sortSelect ? sortSelect.value : 'featured';

    const ordered = [...meta].sort((a, b) => {
      if (sortBy === 'price-asc') return a.price - b.price || a.index - b.index;
      if (sortBy === 'price-desc') return b.price - a.price || a.index - b.index;
      if (sortBy === 'name-asc') return a.name.localeCompare(b.name);
      return a.index - b.index;
    });

    let matches = 0;
    const container = list || items[0]?.parentElement;
    for (const entry of ordered) {
      const catOk = !category.value || category.value === entry.item.dataset.category;
      const searchOk = terms.every(term => entry.searchText.includes(term));
      entry.item.hidden = !(catOk && searchOk);
      if (!entry.item.hidden) matches++;
      if (container) container.append(entry.item);
    }

    results.textContent = matches
      ? matches + (matches === 1 ? ' item' : ' items')
      : 'No items found. Try another search or reset the filters.';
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
  update();
})();
