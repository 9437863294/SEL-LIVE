import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ageingOf, daysOverdue, daysPaidLate, financialYearMonths, financialYearOf, financialYearRange,
  forecastByMonth, groupPayments, inrShort, monthlyCommitment, monthsFrom, plannedCycles,
} from '../src/lib/recurring-payments-analytics.ts';
import { effectiveStatus } from '../src/lib/recurring-payments-obligation.ts';

const today = '2026-12-25';
const master = (over = {}) => ({
  id: 'm1', organizationId: 'default', title: 'Office rent', vendorName: 'Sample Estates', category: 'Rent', status: 'Active',
  amountType: 'Fixed', amount: 1000, frequency: 'Monthly', startDate: '2026-04-01', billDateRule: 'End of billing period',
  dueDateRule: 'Days after bill date', dueDay: 5, gracePeriodDays: 0, generateLeadDays: 7, ...over,
});
const payment = (over = {}) => ({
  id: 'x', organizationId: 'default', masterId: 'm1', cycleKey: 'default_m1_2026-11', title: 'Office rent', vendorName: 'Sample Estates',
  category: 'Rent', dueDate: '2026-12-05', expectedAmount: 1000, paidAmount: 0, status: 'Awaiting Bill', ...over,
});

test('financial years run April to March', () => {
  assert.equal(financialYearOf('2026-03-31'), '2025-26');
  assert.equal(financialYearOf('2026-04-01'), '2026-27');
  assert.equal(financialYearOf('2099-04-01'), '2099-00');
  assert.deepEqual(financialYearRange('2026-27'), { from: '2026-04-01', to: '2027-03-31' });
  const months = financialYearMonths('2026-27');
  assert.equal(months.length, 12);
  assert.equal(months[0].key, '2026-04');
  assert.equal(months[11].key, '2027-03');
  assert.deepEqual(monthsFrom(today, 2).map((month) => month.key), ['2026-12', '2027-01']);
});

test('short rupee figures', () => {
  assert.equal(inrShort(12258), '₹12,258');
  assert.equal(inrShort(169000), '₹1.69\u00a0L');
  assert.equal(inrShort(-33410000), '−₹3.34\u00a0Cr');
});

test('planned cycles run past what the register holds, and skip every generated cycle', () => {
  const range = { from: today, to: '2027-03-31' };
  const all = plannedCycles([master()], [], range);
  assert.deepEqual(all.map((cycle) => cycle.dueDate), ['2027-01-05', '2027-02-05', '2027-03-05']);
  const key = all[0].id.slice('m1_'.length);
  const generated = payment({ cycleKey: `default_m1_${key}`, dueDate: '2027-01-05' });
  assert.deepEqual(plannedCycles([master()], [generated], range).map((cycle) => cycle.dueDate), ['2027-02-05', '2027-03-05']);
  // A cancelled or deleted cycle was dealt with; it is not a forecast.
  assert.equal(plannedCycles([master()], [{ ...generated, status: 'Cancelled', deleted: true }], range).length, 2);
});

test('paused, deleted and ended masters plan nothing beyond their end', () => {
  const range = { from: today, to: '2027-06-30' };
  assert.equal(plannedCycles([master({ status: 'Paused' })], [], range).length, 0);
  assert.equal(plannedCycles([master({ deleted: true })], [], range).length, 0);
  const ending = plannedCycles([master({ endDate: '2027-01-31' })], [], range);
  assert.ok(ending.length > 0 && ending.length < plannedCycles([master()], [], range).length);
});

test('every frequency reaches a year ahead', () => {
  const range = { from: today, to: '2027-12-24' };
  const count = (frequency, over = {}) => plannedCycles([master({ frequency, ...over })], [], range).length;
  assert.ok(count('Weekly') >= 51 && count('Weekly') <= 53);
  assert.equal(count('Monthly'), 12);
  assert.equal(count('Quarterly'), 4);
  assert.equal(count('Half-yearly'), 2);
  assert.equal(count('Yearly'), 1);
});

test('the forecast adds open balances and planned cycles month by month', () => {
  const open = payment({ dueDate: '2027-01-05', billAmount: 1500, settledAmount: 500, status: 'Partially Paid' });
  const planned = [{ dueDate: '2027-01-20', amount: 200 }, { dueDate: '2027-02-05', amount: 1000 }];
  const [december, january, february] = forecastByMonth([open, payment({ status: 'Closed', dueDate: '2027-01-09' })], planned, today, 3);
  assert.equal(december.total, 0);
  assert.deepEqual([january.generated, january.planned, january.total, january.count], [1000, 200, 1200, 2]);
  assert.equal(february.total, 1000);
});

test('ageing counts from the end of grace and only what is still owed', () => {
  const rows = [
    payment({ id: 'a', dueDate: '2026-12-20', overdueDate: '2026-12-23' }),
    payment({ id: 'b', dueDate: '2026-12-24', overdueDate: '2026-12-27' }),
    payment({ id: 'c', dueDate: '2026-10-01', billAmount: 900, settledAmount: 400, status: 'Partially Paid' }),
    payment({ id: 'd', dueDate: '2026-10-01', status: 'Closed' }),
  ];
  assert.equal(daysOverdue(rows[0], today), 2);
  assert.equal(daysOverdue(rows[1], today), 0);
  const ageing = ageingOf(rows, today);
  assert.deepEqual(ageing.map((bucket) => bucket.count), [1, 0, 0, 0, 1]);
  assert.equal(ageing[4].amount, 500);
});

test('groups add up, leave out voided rows and keep unnamed ones', () => {
  const groups = groupPayments([
    payment({ billAmount: 500, paidAmount: 500, settledAmount: 500, status: 'Closed' }), payment({ category: '' }), payment({ status: 'Cancelled' }),
  ], (row) => row.category);
  assert.deepEqual(groups.map(({ name, count, amount, outstanding }) => [name, count, amount, outstanding]), [['Not recorded', 1, 1000, 1000], ['Rent', 1, 500, 0]]);
});

test('punctuality is judged against the end of grace', () => {
  const paid = { paidAmount: 1000, settledAmount: 1000, status: 'Closed' };
  assert.equal(daysPaidLate(payment({ ...paid, overdueDate: '2026-12-08', paymentDate: '2026-12-08' })), 0);
  assert.equal(daysPaidLate(payment({ ...paid, paymentDate: '2026-12-10' })), 5);
  assert.equal(daysPaidLate(payment()), null);
});

test('monthly commitment evens out the billing frequency', () => {
  assert.equal(monthlyCommitment(master({ frequency: 'Quarterly', amount: 3000 })), 1000);
  assert.equal(monthlyCommitment(master({ frequency: 'Yearly', amount: 12000 })), 1000);
});

test('an obligation reads as overdue only once grace has passed', () => {
  assert.equal(effectiveStatus(payment({ dueDate: '2000-01-01' })), 'Overdue');
  assert.equal(effectiveStatus(payment({ dueDate: '2999-01-01' })), 'Awaiting Bill');
  assert.equal(effectiveStatus(payment({ dueDate: '2000-01-01', status: 'Closed' })), 'Closed');
});
