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
