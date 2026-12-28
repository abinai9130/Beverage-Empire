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
