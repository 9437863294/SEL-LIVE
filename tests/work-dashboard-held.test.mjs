// node --experimental-strip-types --test tests/work-dashboard-held.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { heldCountsToSubtract } from '../src/lib/work-dashboard-held.ts';

const steps = [
  { id: 'a', key: 'k-approve', name: 'Approval', kind: 'verification', actions: ['Approve'] },
  { id: 'b', key: 'k-recv', name: 'Receiving at Finance', actions: ['Mark as Received'] },
  { id: 'c', key: 'k-check', name: 'Audit check', kind: 'verification', actions: ['Approve'] },
  { id: 'd', key: 'k-gst', name: 'GST & TDS Verification', actions: ['Verify', 'Send for Payment'] },
];

test('each approval step is taken off the status it holds in', () => {
  assert.deepEqual(heldCountsToSubtract(steps, ['Pending', 'Received', 'Verified']), [
    { heldAt: 'k-approve', status: 'Pending' },
    { heldAt: 'k-check', status: 'Received' },
  ]);
});

test('only the statuses this person was counted for', () => {
  assert.deepEqual(heldCountsToSubtract(steps, ['Received']), [{ heldAt: 'k-check', status: 'Received' }]);
  assert.deepEqual(heldCountsToSubtract(steps, ['Verified']), []);
  assert.deepEqual(heldCountsToSubtract([], ['Pending']), []);
});
