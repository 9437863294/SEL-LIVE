import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ctcFromInputText,
  ctcInBasis,
  ctcInputText,
  ctcLabelInBasis,
  ctcRangeText,
  ctcText,
  ctcToAnnual,
  hrCtcBasis,
} from '../src/lib/hr-ctc.ts';

test('the basis falls back to annual for anything but "monthly"', () => {
  assert.equal(hrCtcBasis('monthly'), 'monthly');
  assert.equal(hrCtcBasis('annual'), 'annual');
  assert.equal(hrCtcBasis(undefined), 'annual');
  assert.equal(hrCtcBasis('Monthly'), 'annual');
});

test('stored annual figures read as a twelfth, to the rupee, on the monthly basis', () => {
  assert.equal(ctcInBasis(600000, 'annual'), 600000);
  assert.equal(ctcInBasis(600000, 'monthly'), 50000);
  assert.equal(ctcInBasis(700000, 'monthly'), 58333);
  assert.equal(ctcInBasis(undefined, 'monthly'), 0);
  assert.equal(ctcToAnnual('50000', 'monthly'), 600000);
  assert.equal(ctcToAnnual('600000', 'annual'), 600000);
  assert.equal(ctcToAnnual('', 'monthly'), 0);
});

test('an input keeps the exact stored figure when its rounded monthly view is saved back untouched', () => {
  assert.equal(ctcInputText(700000, 'monthly'), '58333');
  assert.equal(ctcInputText(0, 'monthly'), '');
  assert.equal(ctcFromInputText('58333', 'monthly', 700000), 700000);
  assert.equal(ctcFromInputText('58334', 'monthly', 700000), 700008);
  assert.equal(ctcFromInputText('58333', 'monthly'), 699996);
  assert.equal(ctcFromInputText('', 'monthly', 700000), undefined);
  assert.equal(ctcFromInputText('0', 'monthly'), 0);
  assert.equal(ctcFromInputText('abc', 'annual'), undefined);
  assert.equal(ctcFromInputText('650000', 'annual', 700000), 650000);
});

test('text names the period', () => {
  assert.equal(ctcText(540000, 'annual'), '₹5.4L a year');
  assert.equal(ctcText(540000, 'monthly'), '₹45,000 a month');
  assert.equal(ctcText(540000, 'monthly', { period: 'short' }), '₹45,000/mo');
  assert.equal(ctcText(540000, 'annual', { period: 'none', exact: true }), '₹5,40,000');
  assert.equal(ctcRangeText(480000, 600000, 'monthly'), '₹40,000 – ₹50,000 a month');
});

test('labels written for the annual figure are reworded only on the monthly basis', () => {
  assert.equal(ctcLabelInBasis('Proposed CTC (annual)', 'monthly'), 'Proposed CTC (monthly)');
  assert.equal(ctcLabelInBasis('Annual manpower cost', 'monthly'), 'Monthly manpower cost');
  assert.equal(ctcLabelInBasis('Expected annual CTC', 'monthly'), 'Expected monthly CTC');
  assert.equal(ctcLabelInBasis('Current CTC', 'monthly'), 'Current CTC');
  assert.equal(ctcLabelInBasis('Proposed CTC (annual)', 'annual'), 'Proposed CTC (annual)');
});
