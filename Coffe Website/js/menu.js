(() => {
  const search = document.querySelector('#drink-search');
  const category = document.querySelector('#drink-category');
  const items = [...document.querySelectorAll('.menu-item')];
  const results = document.querySelector('#menu-results');

  function filter() {
    const terms = search.value.toLowerCase().trim().split(/\s+/);
    let matches = 0;
    for (const item of items) {
      const name = item.querySelector('.menuItem-topic').textContent;
      const text = (name + ' ' + item.dataset.category).toLowerCase();
      item.hidden = (category.value && category.value !== item.dataset.category)
        || !terms.every(term => text.includes(term));
      if (!item.hidden) matches++;
    }
    results.textContent = matches
      ? matches + (matches === 1 ? ' drink' : ' drinks')
      : 'No drinks found. Try another search or reset the filters.';
  }

  search.addEventListener('input', filter);
  category.addEventListener('change', filter);
  document.querySelector('#reset-menu').onclick = () => {
    search.value = category.value = '';
    filter();
    search.focus();
  };
  filter();
})();
