import { apiUrl } from './api.js';
import {
  getFirebase,
  onAuthStateChanged,
  signInWithGoogle,
  signOutUser,
} from './firebase-client.js';

// Swiper js — initialize hero and review carousels independently so controls don't clash
document.querySelectorAll('.mySwiper').forEach((el) => {
  new Swiper(el, {
    slidesPerView: 1,
    loop: true,
    pagination: {
      el: el.querySelector('.swiper-pagination'),
      clickable: true,
    },
    navigation: {
      nextEl: el.querySelector('.swiper-button-next'),
      prevEl: el.querySelector('.swiper-button-prev'),
    },
  });
});

// Nav open close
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

// Attach mobile nav close listener once per link (not on every scroll event)
document.querySelectorAll('.menu-content .nav-link').forEach((link) => {
  link.addEventListener('click', closeNav);
});

// Header background, scroll-up button, and active nav indicator
const updateOnScroll = () => {
  const scrollY = window.pageYOffset;

  if (header) {
    header.classList.toggle('header-active', scrollY > 5);
  }

  if (scrollUpBtn) {
    scrollUpBtn.classList.toggle('scrollUpBtn-active', scrollY > 250);
  }

  sections.forEach((section) => {
    const sectionHeight = section.offsetHeight;
    const sectionTop = section.offsetTop - 120;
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

// Scroll Reveal Animation (snappy and respects reduced-motion preferences)
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
if (!prefersReducedMotion && typeof ScrollReveal !== 'undefined') {
  const sr = ScrollReveal({
    origin: 'top',
    distance: '24px',
    duration: 500,
    delay: 50,
  });

  sr.reveal(
    `.section-title, .section-subtitle, .section-description, .brand-image, .testimonial, .newsletter .logo-content, .newsletter-inputBox`,
    { interval: 60 }
  );

  sr.reveal(`.about-imageContent, .menu-items`, { origin: 'left' });
  sr.reveal(`.about-details, .time-table`, { origin: 'right' });
}
