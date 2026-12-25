import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPayment,
  applyPayments,
  canBounce,
  instrumentKey,
  instrumentKeyForms,
  lineAmount,
  monthsBefore,
  displayStatus,
  financialYear,
  modeConfig,
  nextVoucherNo,
  paymentModes,
  requisitionBalance,
  reversePayment,
  sameInstrument,
  statusForPaid,
  voucherTotal,
} from '../src/lib/bank-payments.ts';

const ref = (amount, extra = {}) => ({
  bankPaymentId: 'v1',
  voucherNo: 'BP/2026-27/0001',
  lineId: 'l1',
  amount,
  mode: 'Cheque',
  instrumentNo: '000123',
  instrumentDate: '2026-10-05',
  accountId: 'acc',
  ...extra,
});

test('a part payment leaves the requisition partially paid with the rest still due', () => {
  const after = applyPayment({ netAmount: 1000 }, ref(400));
  assert.equal(after.status, 'Partially Paid');
  assert.equal(after.paidAmount, 400);
  assert.equal(requisitionBalance({ netAmount: 1000, ...after }), 600);
});

test('paying the balance settles the requisition', () => {
  const first = applyPayment({ netAmount: 1000 }, ref(400));
  const second = applyPayment({ netAmount: 1000, ...first }, ref(600, { bankPaymentId: 'v2', lineId: 'l9' }));
  assert.equal(second.status, 'Paid');
  assert.equal(second.payments.length, 2);
});

test('paying more than is due is refused', () => {
  assert.throws(() => applyPayment({ netAmount: 1000, paidAmount: 900 }, ref(200)), /Only 100.00 is still due/);
});

test('cancelling a voucher line gives the amount back', () => {
  const paid = applyPayment({ netAmount: 1000 }, ref(1000));
  const back = reversePayment({ netAmount: 1000, ...paid }, 'v1', 'l1');
  assert.equal(back.status, 'Received for Payment');
  assert.equal(back.paidAmount, 0);
  assert.equal(back.payments.length, 0);
});

test('statuses and rounding', () => {
  assert.equal(statusForPaid(1000, 999.995), 'Paid');
  assert.equal(statusForPaid(1000, 0), 'Received for Payment');
});

test('an issued cheque dated after today is post-dated', () => {
  assert.equal(displayStatus({ status: 'Issued', instrumentDate: '2026-10-05' }, '2026-09-29'), 'Post-dated');
  assert.equal(displayStatus({ status: 'Issued', instrumentDate: '2026-09-29' }, '2026-09-29'), 'Issued');
  assert.equal(displayStatus({ status: 'Cleared', instrumentDate: '2026-10-05' }, '2026-09-29'), 'Cleared');
});

test('voucher numbers run per financial year', () => {
  assert.equal(financialYear('2026-09-29'), '2026-27');
  assert.equal(financialYear('2027-03-31'), '2026-27');
  assert.equal(financialYear('2027-04-01'), '2027-28');
  assert.deepEqual(nextVoucherNo(undefined, '2026-09-29'), { voucherNo: 'BP/2026-27/0001', counter: { fy: '2026-27', next: 2 } });
  assert.equal(nextVoucherNo({ fy: '2026-27', next: 42 }, '2026-09-29').voucherNo, 'BP/2026-27/0042');
  assert.equal(nextVoucherNo({ fy: '2025-26', next: 42 }, '2026-09-29').voucherNo, 'BP/2026-27/0001');
});

test('custom payment methods join the standard modes once', () => {
  const modes = paymentModes(['NEFT', 'UPI', 'upi', ' Cheque ']);
  assert.equal(modes.filter((m) => m.mode === 'UPI').length, 1);
  assert.equal(modes.filter((m) => m.mode.toLowerCase() === 'cheque').length, 1);
  assert.equal(modeConfig('e-Cheque').allowsFutureDate, true);
  assert.equal(modeConfig('RTGS').utrPerLine, true);
});

test('two voucher lines for one requisition add up, and overpaying across them is refused', () => {
  const after = applyPayments({ netAmount: 1000 }, [ref(300), ref(200, { lineId: 'l2' })]);
  assert.equal(after.paidAmount, 500);
  assert.equal(after.payments.length, 2);
  assert.equal(after.status, 'Partially Paid');
  assert.throws(() => applyPayments({ netAmount: 1000 }, [ref(600), ref(600, { lineId: 'l2' })]), /still due/);
});

test('a reversal never un-cancels a requisition moved on in Daily Requisition', () => {
  const paid = applyPayment({ netAmount: 1000 }, ref(1000));
  assert.equal(reversePayment({ netAmount: 1000, ...paid, status: 'Cancelled' }, 'v1', 'l1').status, 'Cancelled');
  assert.equal(reversePayment({ netAmount: 1000, ...paid, status: 'Paid' }, 'v1', 'l1').status, 'Received for Payment');
});

test('stale cheques and bounce rules', () => {
  assert.equal(monthsBefore('2026-09-29', 3), '2026-06-29');
  assert.equal(monthsBefore('2026-05-31', 3), '2026-02-28');
  assert.equal(displayStatus({ status: 'Issued', instrumentDate: '2026-06-01', mode: 'Cheque' }, '2026-09-29'), 'Stale');
  assert.equal(displayStatus({ status: 'Issued', instrumentDate: '2026-06-01', mode: 'RTGS' }, '2026-09-29'), 'Issued');
  assert.equal(canBounce('Cheque'), true);
  assert.equal(canBounce('Demand Draft'), true);
  assert.equal(canBounce('NEFT'), false);
});

test('instrument numbers are reserved per account and series', () => {
  assert.equal(instrumentKey('acc', 'Cheque', ' 000451 '), 'acc_cheque_000451');
  assert.equal(instrumentKey('acc', 'e-Cheque', '000451'), 'acc_cheque_000451');
  assert.equal(instrumentKey('acc', 'Demand Draft', '451'), 'acc_draft_451');
  assert.equal(instrumentKey('acc', 'RTGS', 'BATCH-1'), null);
  assert.equal(instrumentKey('acc', 'Cheque', ''), null);
});

test('cheque 451 and 000451 are one number, under whichever form it was reserved', () => {
  // Reserved in the past as typed; the other way of typing it must still find it taken.
  const reserved = new Set(['acc_cheque_000451', 'acc_cheque_77', 'acc_draft_DD-9']);
  const taken = (mode, no) => instrumentKeyForms('acc', mode, no).filter((key) => reserved.has(key));
  assert.deepEqual(taken('Cheque', '451'), ['acc_cheque_000451']);
  assert.deepEqual(taken('Cheque', '000451'), ['acc_cheque_000451']);
  assert.deepEqual(taken('e-Cheque', '0451'), ['acc_cheque_000451']);
  assert.deepEqual(taken('Cheque', '000077'), ['acc_cheque_77']);
  assert.deepEqual(taken('Cheque', '4510'), []);
  assert.deepEqual(taken('Demand Draft', '451'), []);
  // Letters are part of the number: only an all-digit one has zeros to drop.
  assert.deepEqual(instrumentKeyForms('acc', 'Demand Draft', 'dd-9'), ['acc_draft_DD-9']);
  // The number as typed is always one of the forms, so cancelling an old voucher frees its own key.
  for (const no of ['451', '000451', '0000000451', '000']) {
    assert.ok(instrumentKeyForms('acc', 'Cheque', no).includes(instrumentKey('acc', 'Cheque', no)));
  }
  assert.deepEqual(instrumentKeyForms('acc', 'NEFT', '451'), []);
  const cheque = (instrumentNo, extra = {}) => ({ accountId: 'acc', mode: 'Cheque', instrumentNo, ...extra });
  assert.equal(sameInstrument(cheque('451'), cheque('000451')), true);
  assert.equal(sameInstrument(cheque('451'), cheque('000451', { accountId: 'other' })), false);
  assert.equal(sameInstrument(cheque(''), cheque('')), false);
});

test('a voucher total is the sum of its lines as stored', () => {
  assert.equal(voucherTotal([33.335, 33.335, 33.335]), voucherTotal([33.335, 33.335, 33.335].map(lineAmount)));
  assert.equal(voucherTotal([100.005, 100.005]), Math.round((lineAmount(100.005) + lineAmount(100.005)) * 100) / 100);
  assert.equal(voucherTotal([0.1, 0.2]), 0.3);
  assert.equal(voucherTotal([]), 0);
  // Under half a paisa is nothing: a line of it must be refused, not issued at ₹0.
  assert.equal(lineAmount(0.004), 0);
});

test('reversing two lines gives back exactly their amounts, even stored as strings', () => {
  // `sum + p.amount` concatenated a string amount: 0 + '100' + '100' read as 100100, which zeroed
  // the paid amount and made the whole requisition payable again instead of just these two lines.
  const line = (lineId, amount) => ({
    bankPaymentId: 'v1',
    voucherNo: 'BP/2026-27/0001',
    lineId,
    amount,
    mode: 'Cheque',
    instrumentNo: '451',
    instrumentDate: '2026-10-05',
    accountId: 'a',
  });
  const req = { netAmount: 1000, paidAmount: 200, payments: [line('l1', '100'), line('l2', '100')], status: 'Partially Paid' };
  const once = reversePayment(req, 'v1', 'l1');
  assert.equal(once.paidAmount, 100);
  assert.equal(once.status, 'Partially Paid');
  const twice = reversePayment({ ...req, ...once }, 'v1', 'l2');
  assert.equal(twice.paidAmount, 0);
  assert.equal(twice.status, 'Received for Payment');
});

test('voucher numbering never runs backwards across 1 April', () => {
  // The guard lives in the save transaction (a device whose date is behind would renumber into the
  // closed year and reset the shared counter); this records what the function itself does, so the
  // guard is not quietly dropped.
  assert.equal(nextVoucherNo({ fy: '2025-26', next: 400 }, '2026-04-01').voucherNo, 'BP/2026-27/0001');
  const backwards = nextVoucherNo({ fy: '2026-27', next: 5 }, '2026-03-31');
  assert.equal(backwards.voucherNo, 'BP/2025-26/0001');
  assert.equal(backwards.counter.fy, '2025-26');
  assert.ok(financialYear('2026-03-31') < '2026-27', 'the save transaction refuses exactly this case');
});
