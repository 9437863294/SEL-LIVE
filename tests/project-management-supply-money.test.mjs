import assert from 'node:assert/strict';
import test from 'node:test';

const { formatRate, formatRupees } = await import('../src/lib/project-management-supply-money.ts');

test('a total is shown to the rupee, a unit rate to the paisa', () => {
  assert.equal(formatRupees(427872.4), '₹4,27,872');
  assert.equal(formatRate(12.5), '₹12.50');
});

test('an amount stored as text, or not at all, is still a figure', () => {
  assert.equal(formatRupees('1,00,000'), '₹1,00,000');
  assert.equal(formatRate(undefined), '₹0.00');
});
