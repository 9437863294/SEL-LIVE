import test from 'node:test';
import assert from 'node:assert/strict';
import { compareInterest, enteredLabel, storedInterest } from '../src/lib/bank-balance-interest.ts';

test('storedInterest: a blank entry was saved as 0 and is not an actual', () => {
  assert.equal(storedInterest(1250.5), 1250.5);
  assert.equal(storedInterest('980'), 980);
  assert.equal(storedInterest(0), null);
  assert.equal(storedInterest(undefined), null);
  assert.equal(storedInterest(''), null);
  assert.equal(storedInterest('abc'), null);
});

test('compareInterest compares only the accounts with an actual', () => {
  const month = compareInterest([
    { projected: 1000, actual: 1100 },
    { projected: 500, actual: 450 },
    { projected: 9000, actual: null },
    { projected: 7000, actual: null },
    { projected: 2000, actual: null },
  ]);
  assert.equal(month.projected, 19500);
  assert.equal(month.actual, 1550);
  assert.equal(month.projectedOfEntered, 1500);
  // Not 1,550 − 19,500: the three accounts with nothing entered are no saving.
  assert.equal(month.diff, 50);
  assert.equal(enteredLabel(month), '2 of 5 entered');
});

test('compareInterest: nothing entered has no actual and no difference', () => {
  const month = compareInterest([{ projected: 1000, actual: null }]);
  assert.deepEqual([month.actual, month.diff, month.entered, month.of], [null, null, 0, 1]);
  assert.deepEqual([compareInterest([]).projected, enteredLabel(compareInterest([]))], [0, '0 of 0 entered']);
});
