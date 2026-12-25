import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocateCost, budgetDocId, budgetFromCosts, budgetRows, budgetStatusOf, budgetTotals, buildTracker, comparableMonthCount,
  compareYears, costByCategory, groupTrackerRows, mostUrgentState, raisedBy, readBudgetBook, sumCost, trackerStateOf,
  trackerTotals, unraisedCycles, yearCostItems, yearGonePercent,
} from '../src/lib/recurring-payments-budgets.ts';

const today = '2026-12-25';
const financialYear = '2026-27';
const master = (over = {}) => ({
  id: 'm1', organizationId: 'default', title: 'Office rent', vendorName: 'Sample Estates', category: 'Rent', status: 'Active',
  amountType: 'Fixed', amount: 1000, frequency: 'Monthly', startDate: '2026-04-01', billDateRule: 'End of billing period',
  dueDateRule: 'Days after bill date', dueDay: 5, gracePeriodDays: 0, generateLeadDays: 7, projectId: 'p1', projectName: 'Site A', ...over,
});
const payment = (over = {}) => ({
  id: 'x', organizationId: 'default', masterId: 'm1', cycleKey: 'default_m1_2026-11', title: 'Office rent — Nov 2026', vendorName: 'Sample Estates',
  category: 'Rent', dueDate: '2026-12-05', expectedAmount: 1000, paidAmount: 0, status: 'Awaiting Bill', projectId: 'p1', projectName: 'Site A', ...over,
});
const tracker = (masters, payments, over = {}) => buildTracker({ masters, payments, allPayments: payments, financialYear, today, ...over });

/* ── states ── */

test('a payment made inside its grace is paid, after it is paid late', () => {
  const paid = { status: 'Closed', billAmount: 1000, paidAmount: 1000, settledAmount: 1000, dueDate: '2026-12-05', overdueDate: '2026-12-10' };
  assert.equal(trackerStateOf(payment({ ...paid, paymentDate: '2026-12-05' }), today), 'paid');
  assert.equal(trackerStateOf(payment({ ...paid, paymentDate: '2026-12-10' }), today), 'paid');
  assert.equal(trackerStateOf(payment({ ...paid, paymentDate: '2026-12-11' }), today), 'paid-late');
  // No payment date recorded: nothing says it was late.
  assert.equal(trackerStateOf(payment(paid), today), 'paid');
});

test('a part payment reads as part paid until its grace ends, then as overdue', () => {
  const part = { status: 'Partially Paid', billAmount: 1000, paidAmount: 400, settledAmount: 400 };
  assert.equal(trackerStateOf(payment({ ...part, dueDate: '2026-12-30' }), today), 'part-paid');
  assert.equal(trackerStateOf(payment({ ...part, dueDate: '2026-12-20', overdueDate: '2026-12-25' }), today), 'part-paid');
  assert.equal(trackerStateOf(payment({ ...part, dueDate: '2026-12-20', overdueDate: '2026-12-24' }), today), 'overdue');
  // The rows of useObligations already read as Overdue; the answer is the same.
  assert.equal(trackerStateOf(payment({ ...part, status: 'Overdue', dueDate: '2026-12-20' }), today), 'overdue');
});

test('open payments: waiting for the bill, then in progress; voided ones are cancelled', () => {
  const due = { dueDate: '2026-12-30' };
  for (const status of ['Scheduled', 'Generated', 'Awaiting Bill']) assert.equal(trackerStateOf(payment({ ...due, status }), today), 'waiting');
  assert.equal(trackerStateOf(payment({ ...due, status: 'Pending Approval', billAmount: 1100 }), today), 'in-progress');
  assert.equal(trackerStateOf(payment({ ...due, status: 'On Hold' }), today), 'in-progress');
  for (const status of ['Cancelled', 'Waived', 'Rejected']) assert.equal(trackerStateOf(payment({ status }), today), 'cancelled');
});

test('the most urgent state stands for a month with several cycles', () => {
  assert.equal(mostUrgentState(['paid', 'planned', 'paid']), 'planned');
  assert.equal(mostUrgentState(['paid', 'overdue', 'missing']), 'overdue');
  assert.equal(mostUrgentState(['paid', 'paid-late']), 'paid-late');
  assert.equal(mostUrgentState(['cancelled', 'paid']), 'paid');
});

/* ── tracker ── */

test('a monthly master: paid, missing, planned, and the month its first bill is due', () => {
  const paid = payment({ id: 'apr', cycleKey: 'default_m1_2026-04', dueDate: '2026-05-05', status: 'Paid', billAmount: 1200, paidAmount: 1200, settledAmount: 1200, paymentDate: '2026-05-01' });
  const [row] = tracker([master()], [paid]);
  assert.equal(row.cells['2026-04'], undefined, 'April’s bill is due in May');
  assert.equal(row.cells['2026-05'].state, 'paid');
  assert.equal(row.cells['2026-05'].amount, 1200);
  assert.equal(row.cells['2026-06'].state, 'missing');
  assert.equal(row.cells['2026-12'].state, 'missing');
  // December’s bill is raised from 24 Dec, so on the 25th it should be there; January’s should not.
  assert.equal(row.cells['2027-01'].state, 'missing');
  assert.equal(row.cells['2027-02'].state, 'planned');
  assert.equal(row.cells['2027-03'].state, 'planned');
  assert.equal(row.total, 1200 + 10 * 1000);
  assert.equal(row.problem, true);
});

test('a cancelled cycle shows as cancelled, counts for nothing and is not missing', () => {
  const cancelled = payment({ id: 'nov', status: 'Cancelled', billAmount: 5000 });
  const [row] = tracker([master({ startDate: '2026-11-01', endDate: '2026-11-30' })], [cancelled]);
  assert.equal(row.cells['2026-12'].state, 'cancelled');
  assert.equal(row.cells['2026-12'].items.length, 1);
  assert.equal(row.total, 0);
  assert.equal(row.problem, false);
  const totals = trackerTotals([row]);
  assert.deepEqual([totals.total, totals.toPay.count, totals.paid.count, totals.states.cancelled.count], [0, 0, 0, 1]);
});

test('a deleted payment is not shown, and its cycle does not come back as missing', () => {
  const rows = buildTracker({
    masters: [master({ startDate: '2026-11-01', endDate: '2026-11-30' })], payments: [], allPayments: [payment({ deleted: true })], financialYear, today,
  });
  assert.deepEqual(rows, []);
});

test('a weekly master puts each week in the month it is due', () => {
  const weekly = master({ frequency: 'Weekly', startDate: '2026-12-07', endDate: '2027-01-10', amount: 100, dueDay: 2, generateLeadDays: 0 });
  const [row] = tracker([weekly], [payment({ id: 'w50', cycleKey: 'default_m1_2026-W50', dueDate: '2026-12-15', status: 'Paid', paidAmount: 100, settledAmount: 100, expectedAmount: 100, paymentDate: '2026-12-14' })]);
  // Weeks end on Sundays 13, 20, 27 Dec and 3, 10 Jan; each is due two days later.
  assert.deepEqual(row.cells['2026-12'].items.map((item) => [item.dueDate, item.state]), [['2026-12-15', 'paid'], ['2026-12-22', 'missing'], ['2026-12-29', 'planned']]);
  assert.equal(row.cells['2026-12'].state, 'missing');
  assert.equal(row.cells['2026-12'].amount, 300);
  assert.equal(row.cells['2027-01'].items.length, 2);
  assert.equal(row.total, 500);
});

test('a yearly master has one cell in the year', () => {
  const [row] = tracker([master({ frequency: 'Yearly', startDate: '2025-07-01', amount: 9000 })], []);
  assert.deepEqual(Object.keys(row.cells), ['2026-07']);
  assert.equal(row.cells['2026-07'].amount, 9000);
});

test('a master that ended has no cycles after its end, and a paused one none unless raised', () => {
  const [ended] = tracker([master({ endDate: '2026-06-30' })], []);
  assert.deepEqual(Object.keys(ended.cells).sort(), ['2026-05', '2026-06', '2026-07']);
  assert.deepEqual(tracker([master({ status: 'Paused' })], []), []);
  const [paused] = tracker([master({ status: 'Paused' })], [payment()]);
  assert.deepEqual(Object.keys(paused.cells), ['2026-12']);
});

test('cycles due before the master was entered are not missing', () => {
  const createdAt = { toDate: () => new Date(2026, 9, 10) };
  const cycles = unraisedCycles([master({ createdAt })], [], { from: '2026-04-01', to: '2027-03-31' }, today);
  assert.equal(cycles[0].dueDate, '2026-11-05');
  assert.equal(cycles[0].missing, true);
});

test('manual payments and payments of a deleted master keep a row', () => {
  const rows = tracker([], [
    payment({ id: 'a', masterId: '', cycleKey: '', title: 'Site cleaning — extra', dueDate: '2026-12-20' }),
    payment({ id: 'b', masterId: '', cycleKey: '', title: 'Site cleaning — extra', dueDate: '2027-01-20' }),
    payment({ id: 'c', masterId: 'gone', cycleKey: 'default_gone_2026-11', title: 'Old rent — Nov 2026' }),
  ]);
  assert.equal(rows.length, 2);
  const manual = rows.find((row) => row.manual);
  assert.equal(manual.title, 'Site cleaning — extra');
  assert.deepEqual(Object.keys(manual.cells).sort(), ['2026-12', '2027-01']);
  assert.equal(rows.find((row) => row.masterId === 'gone').title, 'Old rent');
  const groups = groupTrackerRows(rows, (row) => row.category);
  assert.deepEqual(groups.map((group) => [group.name, group.rows.length]), [['Rent', 1], ['Manual payments', 1]]);
});

test('tracker figures add up: overdue is part of what is still to pay', () => {
  const rows = tracker([], [
    payment({ id: 'a', status: 'Paid', billAmount: 1000, paidAmount: 900, settledAmount: 1000, paymentDate: '2026-12-01' }),
    payment({ id: 'b', cycleKey: 'b', status: 'Partially Paid', billAmount: 1000, paidAmount: 400, settledAmount: 400, dueDate: '2026-12-10' }),
    payment({ id: 'c', cycleKey: 'c', status: 'Awaiting Bill', dueDate: '2026-12-30' }),
  ]);
  const totals = trackerTotals(rows);
  assert.deepEqual(totals.paid, { count: 1, amount: 1300 });
  assert.deepEqual(totals.toPay, { count: 2, amount: 1600 });
  assert.deepEqual(totals.overdue, { count: 1, amount: 600 });
  assert.equal(totals.months['2026-12'], 3000);
  assert.equal(totals.total, 3000);
});

test('filters apply to payments and to cycles not raised', () => {
  const masters = [master({ endDate: '2026-04-30' }), master({ id: 'm2', title: 'Site rent', projectId: 'p2', projectName: 'Site B', endDate: '2026-04-30' })];
  const rows = tracker(masters, [], { accept: (record) => record.projectId === 'p2' });
  assert.deepEqual(rows.map((row) => row.id), ['m2']);
});

/* ── cost of a year ── */

const items = (masters, payments, over = {}) => yearCostItems({ masters, payments, allPayments: payments, financialYear, today, ...over });

test('billed, open and unraised never overlap', () => {
  const costs = items([master({ startDate: '2026-10-01' })], [
    payment({ id: 'oct', cycleKey: 'default_m1_2026-10', dueDate: '2026-11-05', status: 'Paid', billAmount: 1500, paidAmount: 1500 }),
    payment({ id: 'nov', status: 'Awaiting Bill' }),
    payment({ id: 'void', masterId: '', cycleKey: '', status: 'Cancelled', billAmount: 700 }),
  ]);
  // Cycles due Nov and Dec exist; Jan, Feb and Mar are still to be raised.
  assert.deepEqual(sumCost(costs), { billed: 1500, expected: 4000, forecast: 5500 });
  assert.equal(costs.filter((item) => item.kind === 'open').length, 1);
});

test('a finished year is what was billed: cycles nobody raised are not forecast', () => {
  const costs = items([master({ startDate: '2025-04-01' })], [payment({ id: 'old', cycleKey: 'default_m1_2025-05', dueDate: '2025-06-05', status: 'Closed', billAmount: 800 })], { financialYear: '2025-26' });
  assert.deepEqual(sumCost(costs), { billed: 800, expected: 0, forecast: 800 });
});

test('a weekly and a yearly master in the forecast', () => {
  const weekly = items([master({ frequency: 'Weekly', startDate: '2027-01-04', endDate: '2027-01-31', amount: 100, dueDay: 0 })], []);
  assert.equal(sumCost(weekly).forecast, 400);
  const yearly = items([master({ frequency: 'Yearly', startDate: '2025-07-01', amount: 9000 })], []);
  assert.equal(sumCost(yearly).forecast, 9000);
});

test('share of the year gone', () => {
  assert.equal(yearGonePercent('2026-27', '2026-03-31'), 0);
  assert.equal(yearGonePercent('2026-27', '2027-03-31'), 100);
  assert.ok(Math.abs(yearGonePercent('2026-27', '2026-09-30') - (183 / 365) * 100) < 0.001);
});

/* ── budgets ── */

test('a stored budget document is read safely', () => {
  assert.deepEqual(readBudgetBook(undefined), { warningPercent: 80, years: {} });
  const book = readBudgetBook({
    warningPercent: 90,
    years: {
      '2026-27': { lines: [{ category: 'Office / Site Rent', amount: 0 }, { category: 'Water', amount: -5 }, { category: '', amount: 5 }, null, { category: 'AMC', amount: '500', projects: [{ projectId: 'p1', amount: 200 }, { amount: 5 }] }] },
      junk: { lines: [] }, '2025-26': {},
    },
  });
  assert.equal(book.warningPercent, 90);
  assert.deepEqual(Object.keys(book.years), ['2026-27']);
  assert.deepEqual(book.years['2026-27'].lines, [{ category: 'Office / Site Rent', amount: 0 }, { category: 'AMC', amount: 500, projects: [{ projectId: 'p1', projectName: '', amount: 200 }] }]);
  assert.equal(budgetDocId('sel/main org'), 'budgets_sel_main_org');
});

test('budget status', () => {
  const cost = (billed, expected) => ({ billed, expected, forecast: billed + expected });
  assert.equal(budgetStatusOf(null, cost(10, 0), 80), 'none');
  assert.equal(budgetStatusOf(100, cost(101, 0), 80), 'over');
  assert.equal(budgetStatusOf(100, cost(50, 51), 80), 'heading-over');
  assert.equal(budgetStatusOf(100, cost(80, 20), 80), 'near');
  assert.equal(budgetStatusOf(100, cost(79, 0), 80), 'within');
  assert.equal(budgetStatusOf(0, cost(0, 0), 80), 'within');
  assert.equal(budgetStatusOf(0, cost(1, 0), 80), 'over');
});

const cost = (over = {}) => ({ id: 'i', kind: 'billed', month: '2026-05', amount: 100, category: 'Rent', projectId: 'p1', projectName: 'Site A', ...over });
const names = { warningPercent: 80, projectNameOf: (record) => record.projectName || '' };
const lines = [
  { category: 'Rent', amount: 1000, projects: [{ projectId: 'p1', projectName: 'Site A', amount: 600 }] },
  { category: 'Water', amount: 300 },
];

test('budget rows: figures, months, the split, and a category with a budget but no cost', () => {
  const rows = budgetRows([cost({ amount: 500 }), cost({ kind: 'open', month: '2026-06', amount: 200, projectId: 'p2', projectName: 'Site B' }), cost({ category: 'AMC', amount: 50 })], lines, names);
  assert.deepEqual(rows.map((row) => row.category), ['Rent', 'Water', 'AMC']);
  const [rent, water, amc] = rows;
  assert.deepEqual([rent.budget, rent.billed, rent.expected, rent.forecast, rent.left, rent.usedPercent], [1000, 500, 200, 700, 300, 50]);
  assert.deepEqual(rent.months['2026-06'], { billed: 0, expected: 200, forecast: 200 });
  assert.deepEqual(rent.projects.map((project) => [project.name, project.budget, project.forecast]), [['Site A', 600, 500], ['Site B', null, 200]]);
  assert.deepEqual([water.budget, water.forecast, water.left], [300, 0, 300]);
  assert.deepEqual([amc.budget, amc.left, amc.status], [null, null, 'none']);
  const totals = budgetTotals(rows, 80);
  assert.deepEqual([totals.budget, totals.forecast, totals.left, totals.unbudgeted, totals.unbudgetedCount], [1300, 750, 600, 50, 1]);
  assert.equal(totals.left, rows.reduce((sum, row) => sum + (row.left ?? 0), 0));
});

test('a project filter compares only the split set for it; a department filter nothing', () => {
  const siteA = budgetRows([cost({ amount: 500 })], lines, { ...names, project: 'Site A' });
  assert.deepEqual(siteA.map((row) => [row.category, row.budget]), [['Rent', 600]]);
  const siteB = budgetRows([cost({ projectId: 'p2', projectName: 'Site B' })], lines, { ...names, project: 'Site B' });
  assert.deepEqual(siteB.map((row) => [row.category, row.budget]), [['Rent', null]]);
  const department = budgetRows([cost()], lines, { ...names, comparable: false });
  assert.deepEqual(department.map((row) => [row.category, row.budget]), [['Rent', null]]);
  assert.equal(budgetTotals(department, 80).budget, null);
});

test('copying a year: its bills when over, its forecast while running', () => {
  const costs = [cost({ amount: 1000 }), cost({ kind: 'unraised', amount: 500 }), cost({ category: 'Water', kind: 'open', amount: 40 }), cost({ category: '', amount: 9 })];
  assert.deepEqual(budgetFromCosts(costByCategory(costs, 'billed'), 10), [{ category: 'Rent', amount: 1100 }]);
  assert.deepEqual(budgetFromCosts(costByCategory(costs, 'forecast'), 0), [{ category: 'Rent', amount: 1500 }, { category: 'Water', amount: 40 }]);
  assert.equal(raisedBy(999, 7.5), 1074);
  assert.equal(raisedBy(100, -200), 0);
});

/* ── allocation ── */

test('allocation adds up both ways, with what is not recorded last', () => {
  const months = ['2026-11', '2026-12'];
  const payments = [
    payment({ id: 'a', billAmount: 1500, paidAmount: 500, costCentre: 'CC1' }),
    payment({ id: 'b', dueDate: '2026-11-05', projectName: 'Site B', costCentre: '' }),
    payment({ id: 'c', projectName: '', projectId: '', expectedAmount: 9000 }),
    payment({ id: 'd', status: 'Waived', expectedAmount: 400 }),
    payment({ id: 'e', dueDate: '2026-10-05' }),
  ];
  const byProject = (item) => item.projectName;
  const value = allocateCost(payments, months, [byProject, (item) => item.costCentre], 'value');
  assert.deepEqual(value.rows.map((row) => [row.name, row.recorded, row.total]), [['Site A', true, 1500], ['Site B', true, 1000], ['Not recorded', false, 9000]]);
  assert.equal(value.total, 11500);
  assert.deepEqual(value.months, { '2026-11': 1000, '2026-12': 10500 });
  assert.deepEqual(value.rows[0].children.map((row) => [row.name, row.total]), [['CC1', 1500]]);
  assert.deepEqual(value.rows[2].payments.map((item) => item.id), ['c']);
  const paid = allocateCost(payments, months, [byProject], 'paid');
  assert.deepEqual(paid.rows.map((row) => [row.name, row.total, row.share]), [['Site A', 500, 100]]);
});

/* ── year against year ── */

test('only finished months are compared while a year is running', () => {
  assert.equal(comparableMonthCount(['2026-27', '2025-26'], '2026-12-25', true), 8);
  assert.equal(comparableMonthCount(['2026-27', '2025-26'], '2026-12-25', false), 12);
  assert.equal(comparableMonthCount(['2025-26', '2024-25'], '2026-12-25', true), 12);
  assert.equal(comparableMonthCount(['2026-27', '2025-26'], '2026-04-10', true), 1);
  assert.equal(comparableMonthCount(['2026-27', '2025-26'], '2027-03-31', true), 11);
});

test('years compared item by item, with new and stopped ones marked', () => {
  const payments = [
    payment({ id: 'a', dueDate: '2026-05-05', billAmount: 1200 }),
    payment({ id: 'b', dueDate: '2025-05-05', billAmount: 1000 }),
    payment({ id: 'c', masterId: 'm2', dueDate: '2026-06-05', billAmount: 300 }),
    payment({ id: 'd', masterId: 'm3', dueDate: '2025-06-05', billAmount: 700 }),
    payment({ id: 'e', masterId: 'm3', dueDate: '2026-12-05', billAmount: 700 }),
    payment({ id: 'f', dueDate: '2026-05-05', billAmount: 99, status: 'Rejected' }),
  ];
  const { rows, total } = compareYears(payments, { current: '2026-27', previous: '2025-26' }, 8, (item) => ({ key: item.masterId, name: item.masterId }));
  assert.deepEqual(rows.map((row) => [row.key, row.current, row.previous, row.difference, row.mark]), [['m3', 0, 700, -700, 'stopped'], ['m2', 300, 0, 300, 'new'], ['m1', 1200, 1000, 200, null]]);
  assert.equal(rows[2].percent, 20);
  assert.equal(rows[1].percent, null);
  assert.deepEqual([total.current, total.previous, total.difference], [1500, 1700, -200]);
  assert.deepEqual(total.months[1], { current: 1200, previous: 1000 });
  assert.equal(total.months.length, 8);
});
