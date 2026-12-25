// node --experimental-strip-types --test tests/payment-reconciliation.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PAYMENT_CHECKS, checkPayments, checkSheets, dayOf } from '../src/lib/payment-reconciliation.ts';

const names = { department: (id) => ({ fin: 'Finance', site: 'Site' })[id], project: (id) => ({ p1: 'Tower A', p2: 'Tower B' })[id] };
const run = (input) => checkPayments({ requests: [], requisitions: [], debits: [], from: '2026-12-01', to: '2026-12-31', names, ...input });
const brief = (result) => result.findings.map((f) => [f.check, f.problem, f.left, f.right]);

const request = (over = {}) => ({ id: 'q1', requestNo: 'FIN/1', receptionNo: 'REC/0001', partyName: 'ACME', projectId: 'p1', departmentId: 'fin', amount: 1000, createdAt: '2026-12-02T05:00:00.000Z', ...over });
const requisition = (over = {}) => ({
  id: 'r1', receptionNo: 'REC/0001', depNo: 'FIN/1', date: '2026-12-03', partyName: 'ACME', projectId: 'p1', departmentId: 'fin',
  grossAmount: 1000, netAmount: 1000, status: 'Received for Payment', ...over,
});
const debit = (over = {}) => ({ id: 'd1', type: 'Debit', isContra: false, date: '2026-12-10', amount: 1000, bankPaymentId: 'v1', voucherNo: 'BP/1', ...over });
const paid = (over = {}) => requisition({ status: 'Paid', paidAmount: 1000, payments: [{ bankPaymentId: 'v1', voucherNo: 'BP/1', lineId: 'l', amount: 1000, instrumentDate: '2026-12-10' }], ...over });

test('a payment that agrees all the way through is not reported', () => {
  const result = run({ requests: [request()], requisitions: [paid()], debits: [debit({ requisitionId: 'r1', paymentRequestRefNo: 'REC/0001' })] });
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.checked, { payments: 1, requisitions: 1, requests: 1 });
});

test('a direct payment naming an unpaid requisition, by reference in any case or in its description', () => {
  const byRef = run({ requisitions: [requisition()], debits: [debit({ paymentRequestRefNo: ' rec/0001 ' })] });
  assert.deepEqual(brief(byRef), [['direct', 'The requisition still reads “Awaiting payment”', 1000, 1000]]);
  assert.equal(byRef.findings[0].bankPaymentId, 'v1');
  const byText = run({ requisitions: [requisition()], debits: [debit({ description: 'ACME — cement (REC/0001).' })] });
  assert.equal(byText.findings[0].check, 'direct');
  // A reference that is no requisition's, a bank charge and a transfer say nothing.
  const quiet = run({
    requisitions: [requisition()],
    debits: [debit({ paymentRequestRefNo: 'ELECTRICITY' }), debit({ paymentRequestRefNo: 'REC/0001', entryKind: 'bankCharge' }), debit({ paymentRequestRefNo: 'REC/0001', isContra: true })],
  });
  assert.deepEqual(quiet.findings, []);
});

test('a requisition paid by voucher and again directly', () => {
  const result = run({ requisitions: [paid()], debits: [debit({ requisitionId: 'r1' }), debit({ id: 'd2', bankPaymentId: 'v2', voucherNo: 'BP/2', paymentRequestRefNo: 'FIN/1' })] });
  assert.deepEqual(brief(result), [['direct', 'Also paid by voucher BP/1', 0, 1000]]);
  assert.equal(result.findings[0].voucherNo, 'BP/2');
});

test('marked paid by hand: reported until a payment in Bank Balance names it', () => {
  const byHand = requisition({ status: 'Paid', manualPaid: true, paidAmount: 1000, paidAt: '2026-12-11' });
  assert.deepEqual(brief(run({ requisitions: [byHand] })), [['by-hand', 'Marked paid by hand', 1000, null]]);
  assert.deepEqual(run({ requisitions: [byHand], debits: [debit({ description: 'NEFT REC/0001' })] }).findings, []);
  assert.deepEqual(brief(run({ requisitions: [byHand], debits: [debit({ paymentRequestRefNo: 'REC/0001', amount: 400 })] })), [
    ['by-hand', 'Bank Balance shows a different amount', 1000, 400],
  ]);
  // One payment for two requisitions: the amount of each cannot be judged.
  const other = { ...byHand, id: 'r2', receptionNo: 'REC/0002', depNo: 'FIN/2' };
  assert.deepEqual(run({ requisitions: [byHand, other], debits: [debit({ paymentRequestRefNo: 'REC/0001, REC/0002', amount: 2000 })] }).findings, []);
  // Imported as paid, with no paid total at all.
  assert.deepEqual(brief(run({ requisitions: [requisition({ status: 'Paid' })] })), [['by-hand', 'Imported or set as paid', 1000, null]]);
});

test('voucher and requisition: missing on either side, different, cancelled, or gone', () => {
  const problems = (requisitions, debits) => run({ requisitions, debits }).findings.filter((f) => f.check === 'voucher').map((f) => [f.problem, f.left, f.right]);
  assert.deepEqual(problems([paid()], []), [['No entry in Bank Balance', 1000, null]]);
  assert.deepEqual(problems([requisition()], [debit({ requisitionId: 'r1' })]), [['Not recorded on the requisition', null, 1000]]);
  assert.deepEqual(problems([paid()], [debit({ requisitionId: 'r1', amount: 900 })]), [['The amounts differ', 1000, 900]]);
  assert.deepEqual(problems([paid({ status: 'Cancelled' })], [debit({ requisitionId: 'r1' })]), [['Paid, but the requisition is cancelled', 1000, 1000]]);
  assert.deepEqual(problems([], [debit({ requisitionId: 'r1' })]), [['The requisition it paid no longer exists', null, 1000]]);
  // Two lines of one voucher on one requisition add up.
  const split = paid({ payments: [{ bankPaymentId: 'v1', lineId: 'a', amount: 600 }, { bankPaymentId: 'v1', lineId: 'b', amount: 400 }] });
  assert.deepEqual(problems([split], [debit({ requisitionId: 'r1', amount: 600 }), debit({ id: 'd2', requisitionId: 'r1', amount: 400 })]), []);
});

test('a paid total or status that its payments do not support', () => {
  const totals = (over, amount = 1000) => {
    const req = paid({ payments: [{ bankPaymentId: 'v1', lineId: 'l', amount }], ...over });
    return run({ requisitions: [req], debits: [debit({ requisitionId: 'r1', amount })] }).findings.map((f) => [f.check, f.problem]);
  };
  assert.deepEqual(totals({ paidAmount: 700 }), [['total', 'The paid total is not the sum of its payments']]);
  assert.deepEqual(totals({ netAmount: 800 }), [['total', 'Paid ₹200.00 more than its net payable']]);
  assert.deepEqual(totals({ netAmount: 1500 }), [['total', 'Reads “Paid” with ₹500.00 still due']]);
  assert.deepEqual(totals({ status: 'Partially Paid' }), [['total', 'Fully paid, but reads “Part paid”']]);
  assert.deepEqual(totals({ status: 'Received for Payment', netAmount: 1500 }), [['total', 'Part paid, but reads “Awaiting payment”']]);
  assert.deepEqual(totals({ status: 'Partially Paid', netAmount: 1500 }), []);
});

test('the second live requisition of a request is reported, not the one that counts', () => {
  const result = run({
    requisitions: [paid(), requisition({ id: 'r2', receptionNo: 'REC/0009' }), requisition({ id: 'r3', receptionNo: 'REC/0010', status: 'Cancelled' })],
    debits: [debit({ requisitionId: 'r1' })],
  });
  assert.deepEqual(brief(result), [['twice', 'Also received as REC/0001 (Paid)', 1000, 0]]);
  assert.equal(result.findings[0].receptionNo, 'REC/0009');
});

test('a received request with no live requisition', () => {
  assert.deepEqual(brief(run({ requests: [request({ receptionDate: '2026-12-04' })] })), [['not-on-sheet', 'No requisition carries its number', 1000, null]]);
  assert.deepEqual(brief(run({ requests: [request()], requisitions: [requisition({ status: 'Cancelled' })] })), [['not-on-sheet', 'Its requisition was cancelled', 1000, null]]);
  assert.deepEqual(run({ requests: [request({ receptionNo: '' })] }).findings, []);
});

test('a request that differs from its requisition, field by field', () => {
  const result = run({ requests: [request({ partyName: ' acme ', departmentId: 'site', projectId: 'p2', amount: 1200 })], requisitions: [requisition()] });
  assert.deepEqual(brief(result), [
    ['differs', 'Department', 'Site', 'Finance'],
    ['differs', 'Project', 'Tower B', 'Tower A'],
    ['differs', 'Gross amount', 1200, 1000],
    ['differs', 'Net payable', 1200, 1000],
  ]);
});

test('a net explained by the GST and deductions verified on it is not a difference', () => {
  const verified = { verifiedAt: '2026-12-05', cgstAmount: 90, sgstAmount: 90, tdsAmount: 20, netAmount: 1160 };
  assert.deepEqual(run({ requests: [request()], requisitions: [requisition(verified)] }).findings, []);
  assert.equal(run({ requests: [request()], requisitions: [requisition({ ...verified, netAmount: 1100 })] }).findings.length, 1);
  assert.equal(run({ requests: [request()], requisitions: [requisition({ ...verified, verifiedAt: null })] }).findings.length, 1);
  // GST inside the gross, and GST the company pays itself.
  const inside = { verifiedAt: 'x', gstInclusive: true, taxableValue: 847.46, igstAmount: 152.54, tdsAmount: 16.95, netAmount: 983.05 };
  assert.deepEqual(run({ requests: [request()], requisitions: [requisition(inside)] }).findings, []);
  assert.deepEqual(run({ requests: [request()], requisitions: [requisition({ verifiedAt: 'x', reverseCharge: true, igstAmount: 180, tdsAmount: 10, netAmount: 990 })] }).findings, []);
});

test('two requests with one number: only the one received as this requisition is compared', () => {
  const twin = request({ id: 'q2', receptionNo: '', amount: 5000 });
  assert.deepEqual(run({ requests: [request(), twin], requisitions: [requisition()] }).findings, []);
});

test('the period cuts the findings, not the records compared; undated ones always show', () => {
  // Received in November, paid in December: matched, though its reception is outside the period.
  const settled = run({ requisitions: [paid({ date: '2026-11-20' })], debits: [debit({ requisitionId: 'r1' })] });
  assert.deepEqual(settled.findings, []);
  assert.equal(settled.checked.requisitions, 0);
  const old = debit({ paymentRequestRefNo: 'REC/0001', date: '2026-11-30' });
  assert.equal(run({ requisitions: [requisition()], debits: [old] }).findings.length, 0);
  assert.equal(run({ requisitions: [requisition()], debits: [old], from: '', to: '' }).findings.length, 1);
  assert.equal(run({ requisitions: [requisition()], debits: [{ ...old, date: null }] }).findings.length, 1);
});

test('days are read from every way a date is stored', () => {
  const noon = new Date(2026, 11, 5, 12);
  assert.equal(dayOf('2026-12-05'), '2026-12-05');
  assert.equal(dayOf(noon), '2026-12-05');
  assert.equal(dayOf({ toDate: () => noon }), '2026-12-05');
  assert.equal(dayOf({ seconds: noon.getTime() / 1000 }), '2026-12-05');
  assert.equal(dayOf(noon.toISOString()), '2026-12-05');
  assert.equal(dayOf('soon'), '');
  assert.equal(dayOf(undefined), '');
});

test('the workbook: a summary of every check and a sheet per check with findings', () => {
  const { findings } = run({ requisitions: [requisition()], debits: [debit({ paymentRequestRefNo: 'REC/0001' })] });
  const [summary, ...sheets] = checkSheets(findings, (id) => names.department(id) ?? id);
  assert.equal(summary.rows.length, PAYMENT_CHECKS.length);
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].rows[0].right, 1000);
  assert.equal(sheets[0].rows[0].department, 'Finance');
  assert.ok(sheets[0].rows[0].date instanceof Date);
  for (const check of PAYMENT_CHECKS) assert.ok(check.title.length <= 31 && !/[[\]:*?/\\]/.test(check.title), `${check.title} is a sheet name`);
});
