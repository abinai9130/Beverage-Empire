import { apiUrl } from './api.js';
import {
  getFirebase,
  onAuthStateChanged,
  signInWithGoogle,
  signOutUser,
} from './firebase-client.js';

// Nav open / close
const body = document.querySelector('body');
const header = document.querySelector('header');
const scrollUpBtn = document.querySelector('.scrollUp-btn');
const navMenu = body.querySelector('.menu-content');
const navOpenBtn = body.querySelector('.navOpen-btn');
const navCloseBtn = navMenu ? navMenu.querySelector('.navClose-btn') : null;
const sections = document.querySelectorAll('section[id]');

const closeNav = () => {
  if (!navMenu) return;
  navMenu.classList.remove('open');
  body.style.overflowY = '';
};

if (navMenu && navOpenBtn) {
  navOpenBtn.addEventListener('click', () => {
    navMenu.classList.add('open');
    body.style.overflowY = 'hidden';
  });
}

if (navMenu && navCloseBtn) {
  navCloseBtn.addEventListener('click', closeNav);
}

document.querySelectorAll('.menu-content .nav-link').forEach((link) => {
  link.addEventListener('click', closeNav);
});

// Sticky header hairline, scroll-up button, and active nav indicator
const updateOnScroll = () => {
  const scrollY = window.pageYOffset;
  if (header) header.classList.toggle('header-active', scrollY > 8);
  if (scrollUpBtn) scrollUpBtn.classList.toggle('scrollUpBtn-active', scrollY > 300);

  sections.forEach((section) => {
    const sectionHeight = section.offsetHeight;
    const sectionTop = section.offsetTop - 140;
    const navId = document.querySelector(`.menu-content a[href='#${section.id}']`);
    if (!navId) return;
    navId.classList.toggle(
      'active-navlink',
      scrollY > sectionTop && scrollY <= sectionTop + sectionHeight
    );
  });
};

window.addEventListener('scroll', updateOnScroll, { passive: true });
updateOnScroll();

// Compact live store availability indicator (IST — Nagercoil, Tamil Nadu)
const statusChip = document.querySelector('#store-status');
const statusText = document.querySelector('#store-status-text');
if (statusChip && statusText) {
  const schedule = {
    Sun: null,
    Mon: { open: 7 * 60, close: 15 * 60, closeLabel: '3:00 PM' },
    Tue: { open: 7 * 60, close: 15 * 60, closeLabel: '3:00 PM' },
    Wed: { open: 7 * 60, close: 15 * 60, closeLabel: '3:00 PM' },
    Thu: { open: 7 * 60, close: 15 * 60, closeLabel: '3:00 PM' },
    Fri: { open: 7 * 60, close: 15 * 60, closeLabel: '3:00 PM' },
    Sat: { open: 9 * 60, close: 14 * 60, closeLabel: '2:00 PM' },
  };
  const order = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const updateStoreStatus = () => {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(new Date());
      const day = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
      const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0) % 24;
      const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
      const mins = hour * 60 + minute;
      const today = schedule[day];

      if (today && mins >= today.open && mins < today.close) {
        statusChip.classList.add('is-open');
        statusChip.classList.remove('is-closed');
        statusText.textContent = `Open now · Closes ${today.closeLabel}`;
        return;
      }

      statusChip.classList.remove('is-open');
      statusChip.classList.add('is-closed');
      if (today && mins < today.open) {
        const openLabel = day === 'Sat' ? '9:00 AM' : '7:00 AM';
        statusText.textContent = `Closed · Opens today ${openLabel}`;
        return;
      }
      const idx = order.indexOf(day);
      for (let step = 1; step <= 7; step++) {
        const nextDay = order[(idx + step) % 7];
        if (schedule[nextDay]) {
          const openLabel = nextDay === 'Sat' ? '9:00 AM' : '7:00 AM';
          statusText.textContent = `Closed · Opens ${nextDay} ${openLabel}`;
          return;
        }
      }
    } catch {
      statusText.textContent = 'Mon–Fri 7 AM – 3 PM IST';
    }
  };
  updateStoreStatus();
  setInterval(updateStoreStatus, 60000);
}

// Header & mobile bottom bag button opens checkout drawer if cart has items, else jumps to menu
const openCartOrMenu = () => {
  const checkoutBtn = document.querySelector('#checkout');
  if (checkoutBtn && !checkoutBtn.hidden) {
    checkoutBtn.click();
  } else {
    document.querySelector('#menu')?.scrollIntoView({ behavior: 'smooth' });
  }
};
const navCartBtn = document.querySelector('#nav-cart-btn');
if (navCartBtn) navCartBtn.addEventListener('click', openCartOrMenu);
const mbnCartBtn = document.querySelector('#mbn-cart-btn');
if (mbnCartBtn) mbnCartBtn.addEventListener('click', openCartOrMenu);

const mbnOrdersBtn = document.querySelector('#mbn-orders-btn');
if (mbnOrdersBtn) {
  mbnOrdersBtn.addEventListener('click', () => {
    const history = document.querySelector('#order-history');
    if (history && !history.hidden) {
      history.open = true;
      history.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      document.querySelector('#order-history-note')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });
}

const mbnProfileBtn = document.querySelector('#mbn-profile-btn');
if (mbnProfileBtn) {
  mbnProfileBtn.addEventListener('click', () => {
    const rewards = document.querySelector('#rewards');
    if (rewards) {
      rewards.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });
}

// Product jump links (Seasonal Collection, etc.) scroll smoothly to their menu card
document.querySelectorAll('[data-focus-product]').forEach((link) => {
  link.addEventListener('click', (event) => {
    const id = link.dataset.focusProduct;
    const card = document.querySelector(`.menu-item[data-product-id="${id}"]`);
    if (card) {
      event.preventDefault();
      document.querySelector('#reset-menu')?.click();
      setTimeout(() => card.scrollIntoView({ behavior: 'smooth', block: 'center' }), 40);
    }
  });
});

// Header auth controls (Google Sign-In / Sign out)
const authBtn = document.querySelector('#auth-action-btn');
const authStatus = document.querySelector('#auth-user-label');
if (authBtn) {
  let signedInUser = null;

  authBtn.addEventListener('click', async () => {
    closeNav();
    if (signedInUser) {
      authBtn.disabled = true;
      try {
        await signOutUser();
        window.dispatchEvent(new CustomEvent('beverage:sign-out'));
      } finally {
        authBtn.disabled = false;
      }
      return;
    }

    authBtn.disabled = true;
    try {
      await signInWithGoogle();
    } catch (err) {
      if (authStatus) {
        authStatus.textContent = err.message || 'Sign-in could not complete.';
        authStatus.hidden = false;
      }
      if (err.openInBrowserUrl) {
        window.location.href = window.location.pathname.includes('/site/') ? '../index1.html' : 'index1.html';
      }
    } finally {
      authBtn.disabled = false;
    }
  });

  getFirebase()
    .then(({ auth }) => {
      const adminLink = document.querySelector('#admin-nav-link');
      onAuthStateChanged(auth, async (user) => {
        signedInUser = user;
        if (user) {
          const shortName = (user.displayName || user.email || 'Account').split(' ')[0];
          authBtn.textContent = 'Sign out';
          authBtn.setAttribute('aria-label', `Sign out of ${user.email || 'your account'}`);
          if (authStatus) {
            authStatus.textContent = shortName;
            authStatus.title = user.email || shortName;
            authStatus.hidden = false;
          }
          if (adminLink) {
            try {
              const token = await user.getIdToken();
              const res = await fetch(apiUrl('/api/me'), {
                headers: { Authorization: `Bearer ${token}` },
              });
              const me = await res.json().catch(() => ({}));
              adminLink.hidden = !me.isAdmin;
            } catch {
              adminLink.hidden = true;
            }
          }
        } else {
          authBtn.textContent = 'Sign in';
          authBtn.setAttribute('aria-label', 'Sign in with Google');
          if (authStatus) {
            authStatus.textContent = '';
            authStatus.hidden = true;
          }
          if (adminLink) adminLink.hidden = true;
        }
      });
    })
    .catch((err) => console.error('Auth setup error:', err));
}

// Newsletter server-backed form submission
const newsletterForm = document.querySelector('#newsletter-form');
const newsletterStatus = document.querySelector('#newsletter-status');
if (newsletterForm && newsletterStatus) {
  const emailInput = newsletterForm.querySelector("input[type='email']");
  const submitBtn = newsletterForm.querySelector("button[type='submit']");

  newsletterForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = emailInput ? emailInput.value.trim() : '';
    if (!email || !emailInput.checkValidity()) {
      newsletterStatus.textContent = 'Please enter a valid email address.';
      newsletterStatus.classList.add('is-error');
      if (emailInput) emailInput.focus();
      return;
    }

    if (submitBtn) submitBtn.disabled = true;
    newsletterStatus.textContent = 'Saving…';
    newsletterStatus.classList.remove('is-error');
    try {
      const res = await fetch(apiUrl('/api/newsletter'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || 'Could not save subscription.');
      newsletterStatus.textContent = payload.message || `Thanks! ${email} is subscribed.`;
      newsletterForm.reset();
    } catch (err) {
      newsletterStatus.textContent = err.message || 'Unable to subscribe right now.';
      newsletterStatus.classList.add('is-error');
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}
