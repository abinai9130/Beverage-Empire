// Swiper js — initialize hero and review carousels independently so controls don't clash
document.querySelectorAll(".mySwiper").forEach((el) => {
  new Swiper(el, {
    slidesPerView: 1,
    loop: true,
    pagination: {
      el: el.querySelector(".swiper-pagination"),
      clickable: true,
    },
    navigation: {
      nextEl: el.querySelector(".swiper-button-next"),
      prevEl: el.querySelector(".swiper-button-prev"),
    },
  });
});

// Nav open close
const body = document.querySelector("body"),
      header = document.querySelector("header"),
      scrollUpBtn = document.querySelector(".scrollUp-btn"),
      navMenu = body.querySelector(".menu-content"),
      navOpenBtn = body.querySelector(".navOpen-btn"),
      navCloseBtn = navMenu ? navMenu.querySelector(".navClose-btn") : null,
      sections = document.querySelectorAll("section[id]");

const closeNav = () => {
  if (!navMenu) return;
  navMenu.classList.remove("open");
  body.style.overflowY = "";
};

if (navMenu && navOpenBtn) {
  navOpenBtn.addEventListener("click", () => {
    navMenu.classList.add("open");
    body.style.overflowY = "hidden";
  });
}

if (navMenu && navCloseBtn) {
  navCloseBtn.addEventListener("click", closeNav);
}

// Attach mobile nav close listener once per link (not on every scroll event)
document.querySelectorAll(".menu-content .nav-link").forEach((link) => {
  link.addEventListener("click", closeNav);
});

// Header background, scroll-up button, and active nav indicator
const updateOnScroll = () => {
  const scrollY = window.pageYOffset;

  if (header) {
    header.classList.toggle("header-active", scrollY > 5);
  }

  if (scrollUpBtn) {
    scrollUpBtn.classList.toggle("scrollUpBtn-active", scrollY > 250);
  }

  sections.forEach((section) => {
    const sectionHeight = section.offsetHeight;
    const sectionTop = section.offsetTop - 120;
    const navId = document.querySelector(`.menu-content a[href='#${section.id}']`);
    if (!navId) return;

    navId.classList.toggle(
      "active-navlink",
      scrollY > sectionTop && scrollY <= sectionTop + sectionHeight
    );
  });
};

window.addEventListener("scroll", updateOnScroll, { passive: true });
updateOnScroll();

// Newsletter demo form feedback
const newsletterForm = document.querySelector("#newsletter-form");
const newsletterStatus = document.querySelector("#newsletter-status");
if (newsletterForm && newsletterStatus) {
  const emailInput = newsletterForm.querySelector("input[type='email']");
  newsletterForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const email = emailInput ? emailInput.value.trim() : "";
    if (!email || !emailInput.checkValidity()) {
      newsletterStatus.textContent = "Please enter a valid email address.";
      newsletterStatus.classList.add("is-error");
      if (emailInput) emailInput.focus();
      return;
    }
    newsletterStatus.textContent = `Thanks! ${email} is noted (demo only — no email is stored or sent).`;
    newsletterStatus.classList.remove("is-error");
    newsletterForm.reset();
  });
}

// Scroll Reveal Animation (snappy and respects reduced-motion preferences)
const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
if (!prefersReducedMotion && typeof ScrollReveal !== "undefined") {
  const sr = ScrollReveal({
    origin: "top",
    distance: "24px",
    duration: 500,
    delay: 50,
  });

  sr.reveal(
    `.section-title, .section-subtitle, .section-description, .brand-image, .tesitmonial, .newsletter .logo-content, .newsletter-inputBox, .footer-content, .footer-links`,
    { interval: 60 }
  );

  sr.reveal(`.about-imageContent, .menu-items`, { origin: "left" });
  sr.reveal(`.about-details, .time-table`, { origin: "right" });
}