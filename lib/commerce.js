const crypto = require('node:crypto');

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'abinainatraj@gmail.com').trim().toLowerCase();

const SEED_PRODUCTS = [
  {
    productId: 'americano-roasted-coffee',
    name: 'Americano Roasted Coffee',
    category: 'Coffee',
    description: 'Medium roast coffees reach 400-430 degrees Fahrenheit and are typically roasted a little beyond first crack, but not all the way to second crack.',
    price: 350,
    regularPrice: 420,
    image: 'images/menuImg1.png',
    active: true,
    sortOrder: 1,
    stock: 40,
    lowStockThreshold: 10,
  },
  {
    productId: 'regular-black-tea',
    name: 'Regular Black Tea',
    category: 'Tea',
    description: 'Black tea is a type of tea that is more oxidized than oolong, yellow, white and green teas. Black tea is generally stronger in flavour than other teas.',
    price: 50,
    regularPrice: 75,
    image: 'images/menuImg2.png',
    active: true,
    sortOrder: 2,
    stock: 60,
    lowStockThreshold: 10,
  },
  {
    productId: 'cappuccino',
    name: 'Cappuccino',
    category: 'Coffee',
    description: 'A cappuccino is an espresso-based coffee drink and is traditionally prepared with steamed milk foam (microfoam).',
    price: 500,
    regularPrice: 750,
    image: 'images/menuImg3.png',
    active: true,
    sortOrder: 3,
    stock: 30,
    lowStockThreshold: 8,
  },
  {
    productId: 'regular-tea',
    name: 'Regular Tea',
    category: 'Tea',
    description: 'Tea, a beverage produced by steeping in freshly boiled water the young leaves and leaf buds of the tea plant.',
    price: 45,
    regularPrice: 60,
    image: 'images/menuImg4.png',
    active: true,
    sortOrder: 4,
    stock: 80,
    lowStockThreshold: 15,
  },
  {
    productId: 'iced-caramel-latte',
    name: 'Iced Caramel Latte',
    category: 'Cold Coffee',
    description: 'Chilled double espresso layered over cold milk and ice, finished with a smooth buttery caramel swirl.',
    price: 290,
    regularPrice: 340,
    image: 'images/menuImg5.jpg',
    active: true,
    sortOrder: 5,
    stock: 25,
    lowStockThreshold: 8,
  },
  {
    productId: 'classic-cold-brew',
    name: 'Classic Cold Brew',
    category: 'Cold Coffee',
    description: 'Slow-steeped for 16 hours in cold water for low acidity, rich cocoa notes, and a crisp refreshing finish over ice.',
    price: 260,
    regularPrice: 320,
    image: 'images/menuImg6.jpg',
    active: true,
    sortOrder: 6,
    stock: 20,
    lowStockThreshold: 6,
  },
  {
    productId: 'masala-chai',
    name: 'Masala Chai',
    category: 'Tea',
    description: 'Full-bodied Assam black tea simmered with milk, crushed cardamom, ginger, and warm cinnamon spice.',
    price: 80,
    regularPrice: 100,
    image: 'images/menuImg7.jpg',
    active: true,
    sortOrder: 7,
    stock: 50,
    lowStockThreshold: 10,
  },
  {
    productId: 'butter-croissant',
    name: 'Butter Croissant',
    category: 'Snacks',
    description: 'Freshly baked golden pastry with flaky, laminated butter layers — crafted to pair with espresso or chai.',
    price: 160,
    regularPrice: 200,
    image: 'images/menuImg8.jpg',
    active: true,
    sortOrder: 8,
    stock: 18,
    lowStockThreshold: 6,
  },
];

const SEED_COUPONS = [
  {
    code: 'WELCOME10',
    description: '10% off up to ₹100 on your order',
    type: 'percent',
    value: 10,
    maxDiscount: 100,
    minOrderTotal: 100,
    active: true,
    usageLimit: 500,
    usedCount: 0,
    expiresAt: '2028-12-31T23:59:59.000Z',
  },
  {
    code: 'COFFEE50',
    description: '₹50 off orders of ₹300 or more',
    type: 'flat',
    value: 50,
    maxDiscount: 50,
    minOrderTotal: 300,
    active: true,
    usageLimit: 300,
    usedCount: 0,
    expiresAt: '2028-12-31T23:59:59.000Z',
  },
];

const ALLOWED_TRANSITIONS = {
  confirmed: ['preparing', 'cancelled', 'refunded'],
  preparing: ['ready', 'cancelled', 'refunded'],
  ready: ['completed', 'cancelled', 'refunded'],
  completed: ['refunded'],
  cancelled: ['refunded'],
  refunded: [],
};

const VALID_STATUSES = Object.keys(ALLOWED_TRANSITIONS);

function normalizeCouponCode(code) {
  return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

function evaluateCoupon(coupon, subtotal, nowMs = Date.now()) {
  if (!coupon) return { valid: false, reason: 'Coupon code not found.', discount: 0 };
  if (!coupon.active) return { valid: false, reason: 'This coupon is no longer active.', discount: 0 };
  if (coupon.expiresAt && Date.parse(coupon.expiresAt) < nowMs) {
    return { valid: false, reason: 'This coupon has expired.', discount: 0 };
  }
  const usageLimit = Number(coupon.usageLimit || 0);
  const usedCount = Number(coupon.usedCount || 0);
  if (usageLimit > 0 && usedCount >= usageLimit) {
    return { valid: false, reason: 'This coupon has reached its usage limit.', discount: 0 };
  }
  const minOrderTotal = Number(coupon.minOrderTotal || 0);
  if (subtotal < minOrderTotal) {
    return { valid: false, reason: `Minimum order of ₹${minOrderTotal} required for ${coupon.code}.`, discount: 0 };
  }
  let discount = 0;
  if (coupon.type === 'percent') {
    discount = Math.round((subtotal * Number(coupon.value || 0)) / 100);
    if (Number(coupon.maxDiscount || 0) > 0) {
      discount = Math.min(discount, Math.round(Number(coupon.maxDiscount)));
    }
  } else {
    discount = Math.round(Number(coupon.value || 0));
  }
  discount = Math.max(0, Math.min(discount, subtotal));
  return { valid: true, reason: null, discount };
}

function computeLoyaltyEarned(totalPaid) {
  // Earn 1 loyalty point for every ₹10 paid (1 point = ₹1 redemption value).
  return Math.max(0, Math.floor(Number(totalPaid || 0) / 10));
}

function timingSafeHexMatch(expectedHex, providedHex) {
  if (!expectedHex || !providedHex) return false;
  const a = Buffer.from(String(expectedHex), 'utf8');
  const b = Buffer.from(String(providedHex), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function verifyRazorpaySignature({ razorpayOrderId, razorpayPaymentId, razorpaySignature, secret }) {
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature || !secret) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');
  return timingSafeHexMatch(expected, razorpaySignature);
}

function verifyRazorpayWebhookSignature({ rawBody, signature, secret }) {
  if (!rawBody || !signature || !secret) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');
  return timingSafeHexMatch(expected, signature);
}

function validateCapturedRazorpayPayment({
  payment,
  expectedOrderId,
  expectedAmountPaise,
  expectedCurrency = 'INR',
}) {
  if (!payment || typeof payment !== 'object') {
    return { valid: false, reason: 'Payment record could not be fetched from gateway.' };
  }
  if (payment.order_id !== expectedOrderId) {
    return { valid: false, reason: 'Payment does not match the expected order ID.' };
  }
  if (Number(payment.amount) !== Number(expectedAmountPaise)) {
    return { valid: false, reason: 'Captured payment amount does not match the server-verified total.' };
  }
  if (String(payment.currency || '').toUpperCase() !== expectedCurrency.toUpperCase()) {
    return { valid: false, reason: `Unexpected payment currency "${payment.currency}".` };
  }
  if (payment.status !== 'captured') {
    return {
      valid: false,
      reason: `Payment is not captured (current status: "${payment.status || 'unknown'}").`,
    };
  }
  return { valid: true, reason: null };
}

function validateRazorpayRefund({ refund, expectedPaymentId, expectedAmountPaise }) {
  if (!refund || typeof refund !== 'object' || !refund.id) {
    return { valid: false, reason: 'Invalid refund response from payment gateway.' };
  }
  if (refund.payment_id && refund.payment_id !== expectedPaymentId) {
    return { valid: false, reason: 'Refund payment_id mismatch from payment gateway.' };
  }
  if (refund.amount !== undefined && Number(refund.amount) !== Number(expectedAmountPaise)) {
    return { valid: false, reason: 'Refund amount mismatch from payment gateway.' };
  }
  if (!['processed', 'pending'].includes(refund.status)) {
    return { valid: false, reason: `Unexpected refund status "${refund.status}".` };
  }
  return { valid: true, reason: null };
}

function isAdminUser(decodedToken, adminEmail = ADMIN_EMAIL) {
  if (!decodedToken || !decodedToken.email) return false;
  return (
    String(decodedToken.email).trim().toLowerCase() === adminEmail &&
    decodedToken.email_verified === true
  );
}

function buildAnalytics({ orders = [], products = [], now = new Date() }) {
  const statusCounts = {};
  for (const s of VALID_STATUSES) statusCounts[s] = 0;

  let grossRevenue = 0;
  let itemDiscounts = 0;
  let couponDiscounts = 0;
  let loyaltyDiscounts = 0;
  let refundedTotal = 0;
  let cancelledCount = 0;
  let activeOrdersCount = 0;
  const productTotals = new Map();

  const dayBuckets = new Map();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    const key = d.toISOString().slice(0, 10);
    dayBuckets.set(key, { date: key, revenue: 0, orders: 0 });
  }

  for (const order of orders) {
    const status = order.status || 'confirmed';
    statusCounts[status] = (statusCounts[status] || 0) + 1;

    if (status === 'cancelled') {
      cancelledCount += 1;
      continue;
    }
    if (status === 'refunded') {
      refundedTotal += Number(order.refund?.amount ?? order.total ?? 0);
      continue;
    }

    activeOrdersCount += 1;
    const total = Number(order.total || 0);
    grossRevenue += total;
    itemDiscounts += Number(order.itemDiscount ?? order.discountTotal ?? 0);
    couponDiscounts += Number(order.couponDiscount || 0);
    loyaltyDiscounts += Number(order.loyaltyDiscount || 0);

    const dayKey = String(order.createdAt || '').slice(0, 10);
    if (dayBuckets.has(dayKey)) {
      const bucket = dayBuckets.get(dayKey);
      bucket.revenue += total;
      bucket.orders += 1;
    }

    for (const item of order.items || []) {
      const prev = productTotals.get(item.productId) || {
        productId: item.productId,
        name: item.name,
        unitsSold: 0,
        revenue: 0,
      };
      prev.unitsSold += Number(item.quantity || 0);
      prev.revenue += Number(item.subtotal || 0);
      productTotals.set(item.productId, prev);
    }
  }

  const averageOrderValue = activeOrdersCount > 0 ? Math.round(grossRevenue / activeOrdersCount) : 0;
  const topProducts = [...productTotals.values()]
    .sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold)
    .slice(0, 5);

  const lowStockProducts = products
    .filter((p) => Number(p.stock ?? 0) <= Number(p.lowStockThreshold ?? 10))
    .map((p) => ({
      productId: p.productId,
      name: p.name,
      stock: Number(p.stock ?? 0),
      lowStockThreshold: Number(p.lowStockThreshold ?? 10),
      active: Boolean(p.active),
    }))
    .sort((a, b) => a.stock - b.stock);

  return {
    summary: {
      totalOrders: orders.length,
      activeOrders: activeOrdersCount,
      cancelledOrders: cancelledCount,
      refundedOrders: statusCounts.refunded || 0,
      netRevenue: grossRevenue,
      averageOrderValue,
      refundedTotal,
      discountsTotal: itemDiscounts + couponDiscounts + loyaltyDiscounts,
      itemDiscounts,
      couponDiscounts,
      loyaltyDiscounts,
    },
    statusCounts,
    topProducts,
    lowStockProducts,
    dailySeries: [...dayBuckets.values()],
  };
}

module.exports = {
  ADMIN_EMAIL,
  SEED_PRODUCTS,
  SEED_COUPONS,
  ALLOWED_TRANSITIONS,
  VALID_STATUSES,
  normalizeCouponCode,
  evaluateCoupon,
  computeLoyaltyEarned,
  verifyRazorpaySignature,
  verifyRazorpayWebhookSignature,
  validateCapturedRazorpayPayment,
  validateRazorpayRefund,
  isAdminUser,
  buildAnalytics,
};
