import test from 'node:test';
import assert from 'node:assert/strict';
import { NO_BILL, sanitizeBillScan } from '../src/lib/bill-scan.ts';
import { fillSubmitBill, submitBillFromScan } from '../src/lib/recurring-payments-bill-scan.ts';

const scan = (over = {}) => sanitizeBillScan({ isBill: true, vendorName: 'Fibre Sample Broadband Pvt Ltd', billNumber: 'INV-2041', billDate: '2026-12-05', totalAmount: '35400', gstAmount: '5400', unclear: [], ...over });
const payment = { vendorName: 'Fibre Sample Broadband', accountNumber: 'ACC004006', dueDate: '2027-01-10' };
const period = { generated: { start: '2026-12-01', end: '2026-12-31' }, days: 5 };

test('the bill’s own figures fill the form and an ordinary bill warns of nothing', () => {
  const { read, warnings } = submitBillFromScan(scan({ accountNumber: '4006', dueDate: '2027-01-10' }), payment, period);
  assert.deepEqual(read, { billNumber: 'INV-2041', billDate: '2026-12-05', billAmount: '35400', taxAmount: '5400' });
  assert.deepEqual(warnings, []);
});

test('a period inside the allowed days is filled; one outside is left and said', () => {
  const near = submitBillFromScan(scan({ periodStart: '2026-12-03', periodEnd: '2027-01-02' }), payment, period);
  assert.equal(near.read.billingPeriodStart, '2026-12-03');
  assert.equal(near.read.billingPeriodEnd, '2027-01-02');
  const far = submitBillFromScan(scan({ periodStart: '2026-11-01', periodEnd: '2026-11-30' }), payment, period);
  assert.equal(far.read.billingPeriodStart, undefined);
  assert.match(far.warnings[0], /covers 01 Nov 2026 to 30 Nov 2026/);
  const locked = submitBillFromScan(scan({ periodStart: '2026-12-01', periodEnd: '2026-12-31' }), payment, { ...period, days: 0 });
  assert.deepEqual(locked.warnings, [], 'the same period is fine even when it is locked');
});

test('another vendor, another account, old dues and an earlier due date are pointed out', () => {
  const { warnings } = submitBillFromScan(scan({ vendorName: 'Eastern Electricity', accountNumber: '99120', arrears: '1200', dueDate: '2026-12-28' }), payment, period);
  assert.equal(warnings.length, 4);
  assert.match(warnings[0], /from Eastern Electricity\. This payment is to Fibre Sample Broadband/);
  assert.match(warnings[1], /account 99120/);
  assert.match(warnings[2], /₹1,200 from earlier bills/);
  assert.match(warnings[3], /pay by 28 Dec 2026/);
});

test('a corrected bill never keeps the GST, number or date of the one sent before', () => {
  const opening = { billNumber: 'OLD-1', billDate: '2026-11-05', billAmount: '118000', taxAmount: '18000', billingPeriodStart: '2026-12-01', billingPeriodEnd: '2026-12-31' };
  const { read } = submitBillFromScan(scan({ billNumber: 'NEW-2', billDate: '', totalAmount: '50000', gstAmount: '' }), payment, period);
  const result = fillSubmitBill(opening, opening, read, {});
  assert.deepEqual([result.values.billNumber, result.values.billAmount, result.values.taxAmount, result.values.billDate], ['NEW-2', '50000', '', '']);
  assert.deepEqual(result.cleared, ['billDate', 'taxAmount']);
  assert.deepEqual(fillSubmitBill(result.values, opening, {}, result.last).values, opening, 'taking the bill off again brings the old submission back');
  const typed = fillSubmitBill({ ...opening, taxAmount: '900' }, opening, read, {});
  assert.equal(typed.values.taxAmount, '900', 'typed by the person');
});

test('a bill that cannot be read leaves nothing of the last one behind', () => {
  const opening = { billNumber: '', billDate: '', billAmount: '35400', taxAmount: '', billingPeriodStart: '', billingPeriodEnd: '' };
  const first = fillSubmitBill(opening, opening, submitBillFromScan(scan({ totalAmount: '40000' }), payment, period).read, {});
  assert.equal(first.values.billAmount, '40000');
  const none = submitBillFromScan(NO_BILL, payment, period);
  assert.deepEqual(none, { read: {}, warnings: [] });
  assert.deepEqual(fillSubmitBill(first.values, opening, none.read, first.last).values, opening);
});

test('a total that cannot be read is said, since the estimate is still in the box', () => {
  assert.match(submitBillFromScan(scan({ totalAmount: '' }), payment, period).warnings[0], /total could not be read/);
});
