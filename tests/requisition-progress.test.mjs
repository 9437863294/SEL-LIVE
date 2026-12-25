import test from 'node:test';
import assert from 'node:assert/strict';
import {
  balanceOf,
  duplicateRequisitions,
  isPaymentLocked,
  paidOf,
  payRequisitionsHref,
  postDatedUntil,
  requisitionHref,
  requisitionProgress,
  requisitionsByRequestNo,
  voucherHref,
} from '../src/lib/requisition-progress.ts';

test('an expense request with no requisition reads as not received', () => {
  const p = requisitionProgress(undefined);
  assert.equal(p.stage, 'not-received');
  assert.equal(p.balance, 0);
});

test('paid, part paid and balance', () => {
  assert.equal(paidOf({ status: 'Paid', netAmount: 1000 }), 1000);
  assert.equal(paidOf({ status: 'Partially Paid', netAmount: 1000, paidAmount: 400 }), 400);
  assert.equal(balanceOf({ status: 'Partially Paid', netAmount: 1000, paidAmount: 400 }), 600);
  assert.equal(balanceOf({ status: 'Cancelled', netAmount: 1000 }), 0);
  const p = requisitionProgress({ status: 'Partially Paid', netAmount: 1000, paidAmount: 400 });
  assert.equal(p.stage, 'part-paid');
  assert.equal(p.tone, 'warning');
});

test('a requisition held at an approval step is named by it, its stage unchanged', () => {
  const held = requisitionProgress({ status: 'Pending', heldStepName: 'Verification', netAmount: 5000 });
  assert.equal(held.label, 'At Verification');
  assert.equal(held.stage, 'pending');
  assert.equal(held.net, 5000);
  assert.equal(requisitionProgress({ status: 'Pending' }).label, 'At finance');
  assert.equal(requisitionProgress({ status: 'Pending', heldStepName: '  ' }).label, 'At finance');
  assert.equal(requisitionProgress({ status: 'Cancelled', heldStepName: 'Verification' }).label, 'Cancelled');
});

test('any payment locks a requisition', () => {
  assert.equal(isPaymentLocked({ status: 'Received for Payment' }), false);
  assert.equal(isPaymentLocked({ status: 'Received for Payment', paidAmount: 10 }), true);
  assert.equal(isPaymentLocked({ status: 'Paid' }), true);
  assert.equal(isPaymentLocked({ status: 'Received', payments: [{}] }), true);
});

test('each request maps to its live requisition over a cancelled one', () => {
  const map = requisitionsByRequestNo([
    { depNo: 'DEP/1', status: 'Cancelled', createdAt: '2026-09-01T00:00:00Z', id: 'old' },
    { depNo: 'DEP/1', status: 'Pending', createdAt: '2026-08-01T00:00:00Z', id: 'live' },
    { depNo: '', status: 'Pending', id: 'none' },
  ]);
  assert.equal(map.get('DEP/1').id, 'live');
  assert.equal(map.size, 1);
});

test('a paid requisition speaks for its request over a newer unpaid one, whatever the order read', () => {
  const paid = { depNo: 'DEP/1', status: 'Paid', netAmount: 500, paidAmount: 500, payments: [{}], createdAt: '2026-08-01T00:00:00Z', id: 'paid' };
  const again = { depNo: ' DEP/1 ', status: 'Received for Payment', netAmount: 500, createdAt: '2026-09-01T00:00:00Z', id: 'again' };
  assert.equal(requisitionsByRequestNo([paid, again]).get('DEP/1').id, 'paid');
  assert.equal(requisitionsByRequestNo([again, paid]).get('DEP/1').id, 'paid');
  // Neither paid: the newest, as before.
  const older = { ...again, id: 'older', createdAt: '2026-07-01T00:00:00Z' };
  assert.equal(requisitionsByRequestNo([again, older]).get('DEP/1').id, 'again');
});

test('requests with two live requisitions are found, the one that counts first', () => {
  const duplicates = duplicateRequisitions([
    { depNo: 'DEP/1', status: 'Pending', createdAt: '2026-09-01T00:00:00Z', id: 'new' },
    { depNo: 'DEP/1', status: 'Partially Paid', paidAmount: 5, createdAt: '2026-08-01T00:00:00Z', id: 'part' },
    { depNo: 'DEP/2', status: 'Pending', id: 'only' },
    { depNo: 'DEP/2', status: 'Cancelled', id: 'gone' },
    { depNo: '', status: 'Pending', id: 'x' },
    { depNo: '', status: 'Pending', id: 'y' },
  ]);
  assert.deepEqual([...duplicates.keys()], ['DEP/1']);
  assert.deepEqual(duplicates.get('DEP/1').map((r) => r.id), ['part', 'new']);
});

test('a post-dated cheque is named until its date, and the stage stays paid', () => {
  const req = { status: 'Paid', netAmount: 100, paidAmount: 100, payments: [{ instrumentDate: '2027-02-01' }, { instrumentDate: '2026-12-01' }] };
  const before = requisitionProgress(req, new Date(2027, 0, 31));
  assert.equal(before.label, 'Paid · cheque dated 01 Feb 2027');
  assert.equal(before.stage, 'paid');
  assert.equal(before.postDated, '2027-02-01');
  const onTheDay = requisitionProgress(req, new Date(2027, 1, 1));
  assert.equal(onTheDay.label, 'Paid');
  assert.equal('postDated' in onTheDay, false);
  assert.equal(requisitionProgress({ ...req, status: 'Partially Paid' }, new Date(2027, 0, 1)).label, 'Part paid · cheque dated 01 Feb 2027');
  assert.equal(postDatedUntil({ payments: [{}, { instrumentDate: 'soon' }] }), '');
  assert.equal(postDatedUntil({}), '');
});

test('cross-module links', () => {
  assert.equal(requisitionHref('SEL/2026-27/1'), '/daily-requisition/entry-sheet?q=SEL%2F2026-27%2F1');
  assert.equal(voucherHref('abc'), '/bank-balance/cheques?voucher=abc');
  assert.equal(payRequisitionsHref(['a', 'b']), '/bank-balance/expenses/new?requisitions=a,b');
  assert.equal(payRequisitionsHref([]), '/bank-balance/expenses/new');
});
