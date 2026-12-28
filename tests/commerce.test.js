const test = require('node:test');
const assert = require('node:assert/strict');
const commerce = require('../lib/commerce');

test('coupon eligibility includes the minimum spend but stops at the usage limit', () => {
  const coupon = { active: true, type: 'fixed', value: 50, minOrderTotal: 200, usageLimit: 2, usedCount: 1 };
  assert.equal(commerce.evaluateCoupon(coupon, 199).valid, false);
  assert.equal(commerce.evaluateCoupon(coupon, 200).discount, 50);
  const exhausted = commerce.evaluateCoupon({ ...coupon, usedCount: 2 }, 200);
  assert.equal(exhausted.valid, false);
  assert.equal(exhausted.discount, 0);
});

test('percentage discounts round to rupees and respect the promotional cap', () => {
  const promo = { active: true, type: 'percent', value: 10, maxDiscount: 25 };
  assert.equal(commerce.evaluateCoupon(promo, 155).discount, 16);
  assert.equal(commerce.evaluateCoupon(promo, 500).discount, 25);
  const fixed = { active: true, type: 'fixed', value: 100 };
  assert.equal(commerce.evaluateCoupon(fixed, 65).discount, 65);
});

test('loyalty rewards count only complete ten-rupee increments', () => {
  for (const [paid, expected] of [[-10, 0], [0, 0], [9, 0], [10, 1], [29, 2], [30, 3]]) {
    assert.equal(commerce.computeLoyaltyEarned(paid), expected, String(paid));
  }
});

test('sales averages exclude cancelled and refunded orders', () => {
  const orders = [
    { status: 'completed', total: 150 },
    { status: 'completed', total: 250 },
    { status: 'cancelled', total: 120 },
    { status: 'refunded', total: 90, refund: { amount: 60 } },
  ];
  const { summary } = commerce.buildAnalytics({ orders });
  assert.equal(summary.totalOrders, 4);
  assert.equal(summary.netRevenue, 400);
  assert.equal(summary.averageOrderValue, 200);
  assert.equal(summary.refundedTotal, 60);
});

test('the daily sales window crosses New Year without dropping empty days', () => {
  const now = new Date('2026-01-01T00:01:00Z');
  const orders = ['2025-12-18', '2025-12-19', '2026-01-01'].map(date => ({
    createdAt: date + 'T00:00:00Z', total: 80,
  }));
  const { dailySeries } = commerce.buildAnalytics({ orders, now });
  assert.equal(dailySeries.length, 14);
  assert.deepEqual(dailySeries[0], { date: '2025-12-19', orders: 1, revenue: 80 });
  assert.deepEqual(dailySeries[1], { date: '2025-12-20', orders: 0, revenue: 0 });
  assert.equal(dailySeries.at(-1).date, '2026-01-01');
  assert.equal(dailySeries.reduce((sum, day) => sum + day.orders, 0), 2);
});

test('inventory alerts include threshold matches and prioritize sold-out drinks', () => {
  const products = [
    { productId: 'tea', stock: 3, lowStockThreshold: 3 },
    { productId: 'coffee', stock: 4, lowStockThreshold: 3 },
    { productId: 'latte', stock: 0, lowStockThreshold: 0 },
  ];
  const { lowStockProducts } = commerce.buildAnalytics({ products });
  assert.deepEqual(lowStockProducts.map(p => p.productId), ['latte', 'tea']);
});
