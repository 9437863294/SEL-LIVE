import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attentionItems, daysAhead, headlineFigures, inScope, isInPeriod, isPaidMonthListed, missingCycles, moneyByPeriod,
  namesUsed, periodColumns, projectNameOf, stepLoads,
} from '../src/components/recurring-payments/dashboard/figures.ts';
import { billRows, differenceOf, rateChanges, varianceLines, varianceTotals } from '../src/components/recurring-payments/variance-figures.ts';
import { judgePayments, punctualityBy, punctualityByPeriod, punctualityOf, slowestStep } from '../src/components/recurring-payments/timeliness-figures.ts';
import { plannedCycles } from '../src/lib/recurring-payments-analytics.ts';

const today = '2026-12-25';
const master = (over = {}) => ({
  id: 'm1', organizationId: 'default', title: 'Office rent', vendorName: 'Sample Estates', category: 'Rent', status: 'Active',
  amountType: 'Fixed', amount: 1000, frequency: 'Monthly', startDate: '2026-04-01', billDateRule: 'End of billing period',
  dueDateRule: 'Days after bill date', dueDay: 5, gracePeriodDays: 0, generateLeadDays: 7, assignedTo: 'u1', ...over,
});
const payment = (over = {}) => ({
  id: 'x', organizationId: 'default', masterId: 'm1', cycleKey: 'default_m1_k', title: 'Office rent — Nov 2026', vendorName: 'Sample Estates',
  category: 'Rent', dueDate: '2026-12-28', expectedAmount: 1000, paidAmount: 0, status: 'Awaiting Bill', ...over,
});
const at = (iso) => ({ toMillis: () => new Date(iso).getTime() });
const names = { projects: new Map([['p1', 'Tower A (new name)']]), departments: new Map() };
const steps = [{ id: '1', name: 'Bill Collection', tat: 24, actions: ['Submit Bill'] }, { id: '2', name: 'Verification', tat: 8, actions: ['Verify'] }];
/** Its bill is done; `expense` says where it has got to. */
const done = (expense, over = {}) => payment({ status: 'Payment Processing', workflowStatus: 'Completed', currentStepId: null, expense, ...over });
const request = (stage, over = {}) => ({ state: 'sent', open: true, requestNo: 'S/1', stage, label: stage, stageSince: '2026-12-24T05:00:00.000Z', ...over });

test('scope follows a renamed project by id, and an old record by its name', () => {
  const renamed = { projectId: 'p1', projectName: 'Tower A' };
  const scope = { project: 'Tower A (new name)', department: 'all', branch: 'all', category: 'all' };
  assert.equal(projectNameOf(renamed, names), 'Tower A (new name)');
  assert.ok(inScope(renamed, scope, names));
  assert.ok(inScope({ projectName: 'Tower A (new name)' }, scope, names));
  assert.ok(!inScope({ projectName: 'Tower B' }, scope, names));
  assert.deepEqual(namesUsed([renamed, { projectName: 'Tower B' }, {}], (record) => projectNameOf(record, names)), ['Tower A (new name)', 'Tower B']);
});

test('headline figures count what is owed, and paid money by the month it was paid in', () => {
  const figures = headlineFigures([
    payment({ id: 'late', status: 'Overdue', dueDate: '2025-03-10', billAmount: 900, settledAmount: 400, paidAmount: 400 }),
    payment({ id: 'today', dueDate: today }),
    payment({ id: 'seventh', dueDate: '2027-01-01', status: 'Pending Approval' }),
    payment({ id: 'eighth', dueDate: '2027-01-02' }),
    done(request('part-paid'), { id: 'part', status: 'Partially Paid', dueDate: '2027-02-01', settledAmount: 300, paidAmount: 300, paymentDate: '2026-12-01' }),
    done(undefined, { id: 'approved', status: 'Approved', dueDate: '2027-02-01' }),
    done(request('cancelled', { state: 'cancelled' }), { id: 'cancelled', status: 'Payment Failed', dueDate: '2027-02-01' }),
    payment({ id: 'november', status: 'Closed', paidAmount: 1000, paymentDate: '2026-11-30' }),
    payment({ id: 'void', status: 'Cancelled', paidAmount: 50, paymentDate: '2026-12-02' }),
  ], today, steps);
  assert.deepEqual(figures.overdue, { count: 1, amount: 500 });
  assert.deepEqual(figures.dueSoon, { count: 2, amount: 2000 });
  assert.deepEqual(figures.awaitingBill, { count: 2, amount: 2000 });
  assert.deepEqual(figures.withApprovers, { count: 1, amount: 1000 });
  assert.deepEqual(figures.beingPaid, { count: 2, amount: 1700 }, 'a cancelled request pays nothing');
  assert.deepEqual(figures.paidThisMonth, { count: 1, amount: 300 });
});

test('paid this month links to the bills received only when they are the same payments', () => {
  const paid = payment({ status: 'Closed', billAmount: 1000, paidAmount: 1000, paymentDate: '2026-12-04' });
  assert.ok(isPaidMonthListed([paid, payment()], today));
  assert.ok(!isPaidMonthListed([paid, { ...paid, billAmount: undefined }], today));
  assert.ok(!isPaidMonthListed([paid, { ...paid, paidAmount: 0 }], today));
});

test('period columns are months of a year, or years, and know which are ahead', () => {
  const months = periodColumns('2026-27', [], today);
  assert.equal(months.length, 12);
  assert.deepEqual([months[8].from, months[8].to, months[8].phase], ['2026-12-01', '2026-12-31', 'current']);
  assert.deepEqual([months[7].phase, months[9].phase], ['past', 'ahead']);
  assert.equal(months[10].to, '2027-02-28');
  assert.deepEqual(periodColumns('all', ['2026-27', '2025-26'], today).map((year) => [year.key, year.phase]), [['2025-26', 'past'], ['2026-27', 'current']]);
  assert.ok(isInPeriod('2026-04-01', { year: '2026-27', from: '', to: '' }));
  assert.ok(!isInPeriod('2026-03-31', { year: '2026-27', from: '', to: '' }));
  assert.ok(!isInPeriod('2026-05-01', { year: 'all', from: '2026-05-02', to: '' }));
});

test('money by period: voided out, TDS apart from paid, planned beside raised', () => {
  const [december, january] = moneyByPeriod(periodColumns('2026-27', [], today).slice(8, 10), [
    payment({ status: 'Closed', billAmount: 1100, paidAmount: 1000, settledAmount: 1100 }),
    payment({ status: 'Rejected', billAmount: 5000 }),
  ], [{ dueDate: '2027-01-05', amount: 700 }]);
  assert.deepEqual([december.raised, december.raisedCount, december.paid, december.withheld, december.owed, december.planned], [1100, 1, 1000, 100, 0, 0]);
  assert.deepEqual([january.raised, january.planned, january.plannedCount], [0, 700, 1]);
});

test('the days ahead grow with cycles nobody has raised yet', () => {
  const planned = plannedCycles([master()], [], { from: today, to: '2027-03-31' });
  const { alreadyDue, horizons } = daysAhead([payment(), payment({ id: 'grace', dueDate: '2026-12-23', overdueDate: '2026-12-30' })], planned, today);
  assert.deepEqual(alreadyDue, { count: 1, amount: 1000 });
  assert.deepEqual(horizons.map((horizon) => [horizon.days, horizon.total, horizon.count]), [[7, 1000, 1], [15, 2000, 2], [30, 2000, 2], [60, 3000, 3], [90, 4000, 4]]);
});

test('a cycle that should have been raised is missing until it is raised, or removed', () => {
  const missing = missingCycles([master()], [], today);
  assert.ok(missing.length > 0);
  assert.ok(missing.every((cycle) => cycle.dueDate <= '2027-01-31'));
  const cycles = plannedCycles([master()], [], { from: '2026-04-01', to: '2027-01-31' });
  const raised = cycles.map((cycle) => payment({ id: cycle.id, cycleKey: `default_${cycle.id}`, deleted: true }));
  assert.equal(missingCycles([master()], raised, today).length, 0);
  assert.equal(missingCycles([master({ status: 'Paused' })], [], today).length, 0);
});

test('steps count what waits at them, what is past its deadline, and what is on its way to being paid', () => {
  const now = new Date('2026-12-25T10:00:00').getTime();
  const waiting = (over) => payment({ workflowStatus: 'In Progress', currentStepId: '1', ...over });
  const { steps: loads, notStarted } = stepLoads([
    waiting({ workflowDeadline: at('2026-12-24T10:00:00') }),
    waiting({ workflowDeadline: at('2026-12-26T10:00:00') }),
    waiting({ currentStepId: '2', stepEnteredAt: at('2026-12-25T01:00:00') }),
    // At a step that paid by hand and is gone: to be sent, whatever its old deadline said.
    waiting({ currentStepId: '9', stage: 'Payment Processing', status: 'Payment Processing', workflowDeadline: at('2026-12-01T10:00:00') }),
    done(request('not-received', { stageSince: '2026-12-01T05:00:00.000Z' })),
    done(request('not-received')),
    done(request('verified')),
    done(request('awaiting-payment')),
    payment({ status: 'Scheduled' }),
    payment({ status: 'Closed' }),
  ], steps, now);
  assert.deepEqual(loads.map((load) => [load.name, load.count, load.late]), [
    ['Bill Collection', 2, 1], ['Verification', 1, 0], ['To send', 1, 0], ['With Expenses', 2, 1], ['In Daily Requisition', 1, 0], ['Awaiting payment', 1, 0],
  ]);
  assert.equal(notStarted, 1);
  const withCancelled = stepLoads([done(request('cancelled', { state: 'cancelled' }), { status: 'Payment Failed' })], steps, now).steps;
  assert.equal(withCancelled.at(-1).name, 'Request cancelled');
});

test('attention lists only what applies', () => {
  const input = { masters: [], missing: [], steps, variancePercent: 20, today, now: Date.parse('2026-12-25T10:00:00') };
  assert.deepEqual(attentionItems({ ...input, payments: [payment()] }), []);
  const items = attentionItems({
    ...input,
    payments: [
      payment({ id: 'old', status: 'Overdue', dueDate: '2026-11-24' }),
      payment({ id: 'recent', status: 'Overdue', dueDate: '2026-11-25' }),
      payment({ id: 'over', status: 'Under Verification', billAmount: 1200 }),
      payment({ id: 'settled', status: 'Closed', billAmount: 5000, paidAmount: 5000 }),
    ],
    masters: [master({ endDate: '2027-01-10', assignedTo: '' }), master({ id: 'm2', endDate: '2027-06-01' })],
  });
  assert.deepEqual(items.map((item) => item.key), ['long-overdue', 'over-expected', 'no-proof', 'ending', 'no-owner']);
  assert.ok(items.every((item) => /^1 /.test(item.title)));
});

test('attention covers what goes wrong between approval and payment', () => {
  const now = Date.parse('2026-12-25T10:00:00');
  const unknown = 'Not known: department, head of account.';
  const items = attentionItems({
    masters: [], missing: [], steps, variancePercent: 20, today, now,
    payments: [
      done({ state: 'to-send', open: false, problem: unknown }, { status: 'Approved' }),
      done({ state: 'to-send', open: false, problem: unknown }, { status: 'Approved' }),
      done({ state: 'to-send', open: false, problem: 'No bill amount is recorded.' }, { status: 'Approved' }),
      done(undefined, { status: 'Approved' }),
      done(request('cancelled', { state: 'cancelled' }), { status: 'Payment Failed' }),
      done(request('not-received', { stageSince: '2026-12-10T05:00:00.000Z' })),
      done(request('paid', { difference: -40, vouchers: [{ id: 'v' }] }), { status: 'Paid', paidAmount: 1040 }),
    ],
  });
  assert.deepEqual(items.map((item) => item.key), ['cancelled', 'not-sent', 'slow-expenses', 'difference'], 'a voucher is proof');
  assert.match(items[1].title, /^3 approved bills could not/);
  assert.equal(items[1].detail, 'Most often (2): Not known: department, head of account');
});

test('bills are compared with their estimate and with the bill before them', () => {
  const bill = (id, dueDate, billAmount, over = {}) => payment({ id, dueDate, billAmount, status: 'Closed', ...over });
  const rows = billRows([
    bill('c', '2026-06-05', 1500, { maximumAmount: 1400 }),
    bill('a', '2026-03-05', 1000),
    bill('rejected', '2026-05-05', 9000, { status: 'Rejected' }),
    bill('b', '2026-04-05', 900),
    bill('manual', '2026-06-01', 700, { masterId: '', expectedAmount: 700 }),
    payment({ id: 'none' }),
  ]);
  assert.deepEqual(rows.map((row) => [row.payment.id, row.previous]), [['a', 0], ['b', 1000], ['manual', 0], ['c', 900]]);
  assert.deepEqual(differenceOf(rows[1], 'previous'), { amount: -100, percent: -10 });
  assert.equal(differenceOf(rows[0], 'previous'), null);
  assert.deepEqual(varianceTotals(rows, 'expected', 20), { checked: 4, unchecked: 0, pastLimit: 1, overCount: 1, over: 500, underCount: 1, under: 100, overMaximum: 1 });
  const lines = (over) => varianceLines(rows, { basis: 'expected', direction: 'both', minimumPercent: 0, ...over }).map((line) => line.payment.id);
  assert.deepEqual(lines(), ['c', 'b']);
  assert.deepEqual(lines({ direction: 'under' }), ['b']);
  assert.deepEqual(lines({ minimumPercent: 20 }), ['c']);
  const rates = rateChanges(rows, [master()]);
  assert.deepEqual(rates.moved.map((rate) => [rate.title, rate.first, rate.latest, rate.percent, rate.bills]), [['Office rent', 1000, 1500, 50, 3]]);
  assert.equal(rateChanges(rows, []).moved[0].title, 'Office rent');
});

test('only fully paid payments are judged, and the undated are counted apart', () => {
  const paid = (over) => payment({ status: 'Closed', paidAmount: 1000, dueDate: '2026-11-10', ...over });
  const result = judgePayments([
    paid({ paymentDate: '2026-11-08' }),
    paid({ paymentDate: '2026-11-12', overdueDate: '2026-11-13' }),
    paid({ paymentDate: '2026-11-16', vendorName: 'Late & Co' }),
    paid({}),
    paid({ paymentDate: '2026-11-10', paidAmount: 0 }),
    paid({ status: 'Partially Paid', paymentDate: '2026-11-20' }),
  ]);
  assert.deepEqual([result.judged.length, result.noDate, result.noAmount], [3, 1, 1]);
  const all = punctualityOf('All', result.judged);
  assert.deepEqual([all.onTime, all.late, all.averageDaysLate, all.longest], [2, 1, 6, 6]);
  assert.equal(punctualityOf('None', []).onTimePercent, null);
  assert.equal(punctualityBy(result.judged, (row) => row.vendorName, '—')[0].name, 'Late & Co');
  const months = punctualityByPeriod(periodColumns('2026-27', [], today), result.judged);
  assert.deepEqual([months[7].name, months[7].paid, months[6].onTimePercent], ['Nov 26', 3, null]);
});

test('the slowest step comes from the history, up to the day it was paid', () => {
  const entry = (stepName, iso) => ({ action: 'x', stepName, timestamp: at(iso) });
  const paid = payment({
    paymentDate: '2026-11-16', workflowStartedAt: at('2026-11-01T00:00:00'),
    workflowHistory: [entry('Processing', '2026-12-10T00:00:00'), entry('Collection', '2026-11-05T00:00:00'), entry('Approval', '2026-11-14T00:00:00')],
  });
  assert.deepEqual(slowestStep(paid), { step: 'Approval', days: 9 });
  assert.equal(slowestStep({ ...paid, workflowHistory: [] }), null);
  assert.equal(slowestStep({ ...paid, paymentDate: '2026-10-01' }), null);
  // Approved on the 14th and paid on the 28th: most of that was spent on being paid.
  const throughExpenses = { ...paid, paymentDate: '2026-11-28', workflowHistory: paid.workflowHistory.slice(1), expense: request('paid') };
  assert.deepEqual(slowestStep(throughExpenses), { step: 'Expenses and Daily Requisition', days: 15 });
});
