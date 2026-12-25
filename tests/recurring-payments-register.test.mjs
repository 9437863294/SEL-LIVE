import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_FILTERS, activeFilterCount, filterRows, holdersOf, matchesView, moreFilterCount, registerQuery, registerStateFromQuery,
  registerTotals, offeredCategories, similarOpenPayments, splitByActive, timingOf,
} from '../src/components/recurring-payments/register/register-model.ts';

const today = '2026-12-25';
const row = (over = {}) => ({
  id: 'x', organizationId: 'default', masterId: 'm1', cycleKey: 'k', title: 'Office rent — Dec 2026', vendorName: 'Sample Estates',
  category: 'Rent', dueDate: '2026-12-28', billingPeriodStart: '2026-12-01', billingPeriodEnd: '2026-12-31', expectedAmount: 1000,
  paidAmount: 0, status: 'Awaiting Bill', rawStatus: 'Awaiting Bill', ...over,
});
const names = { projects: new Map([['p1', 'Hillview']]), departments: new Map() };
const read = (query) => registerStateFromQuery(new URLSearchParams(query));
const only = (over) => ({ ...EMPTY_FILTERS, ...over });

test('a plain address opens on Open; one with a filter opens on All', () => {
  assert.equal(read('').view, 'open');
  assert.equal(read('status=Approved,Payment%20Processing').view, 'all');
  assert.equal(read('missingReceipt=1').view, 'all');
  assert.equal(read('search=rent').view, 'all');
  assert.equal(read('view=overdue').view, 'overdue');
  assert.equal(read('view=nonsense').view, 'open');
});

test('an address reads back as the state it was written from', () => {
  for (const state of [
    { view: 'open', filters: only({}), page: 1 },
    { view: 'open', filters: only({ category: 'Rent' }), page: 2 },
    { view: 'all', filters: only({}), page: 1 },
    { view: 'all', filters: only({ status: 'Approved,Payment Processing', vendor: 'A & B', from: '2026-12-01', varianceOnly: true }), page: 1 },
    { view: 'paid', filters: only({ search: 'gen set', owner: 'u1', project: 'p1', department: 'd1', missingReceipt: true }), page: 4 },
  ]) assert.deepEqual(read(registerQuery(state)), state);
  assert.equal(registerQuery({ view: 'open', filters: only({}), page: 1 }), '');
});

test('filter counts leave out the search', () => {
  const filters = only({ search: 'a', category: 'Rent', vendor: 'V', to: '2026-12-31' });
  assert.equal(activeFilterCount(filters), 3);
  assert.equal(moreFilterCount(filters), 2);
});

test('the quick views', () => {
  const overdue = row({ dueDate: '2026-12-01', status: 'Overdue' });
  assert.ok(matchesView(overdue, 'open', today));
  assert.ok(matchesView(overdue, 'overdue', today));
  assert.ok(matchesView(overdue, 'waiting', today), 'late and still without a bill');
  assert.ok(!matchesView(overdue, 'due7', today));
  assert.ok(matchesView(row({ dueDate: '2027-01-01' }), 'due7', today));
  assert.ok(!matchesView(row({ dueDate: '2027-01-02' }), 'due7', today));
  const closed = row({ status: 'Closed', rawStatus: 'Closed' });
  assert.ok(matchesView(closed, 'paid', today) && !matchesView(closed, 'open', today));
});

test('filters match a project by id, by name, and by the name of the id', () => {
  const byId = row({ id: 'a', projectId: 'p1', projectName: 'Hillview' });
  const byName = row({ id: 'b', projectId: '', projectName: 'Hillview' });
  const none = row({ id: 'c' });
  const ids = (filters) => filterRows([byId, byName, none], only(filters), names).map((item) => item.id);
  assert.deepEqual(ids({ project: 'p1' }), ['a', 'b']);
  assert.deepEqual(ids({ project: 'Hillview' }), ['a', 'b']);
  assert.deepEqual(ids({ project: 'Not recorded' }), ['c']);
  assert.equal(filterRows([row({ vendorName: 'Sample Estates ' })], read('vendor=Sample%20Estates%20').filters, names).length, 1, 'a name typed with a space after it');
  assert.deepEqual(ids({ status: 'Paid, Awaiting Bill' }), ['a', 'b', 'c']);
  assert.deepEqual(ids({ search: 'estates RENT' }), ['a', 'b', 'c']);
  assert.deepEqual(ids({ owner: 'unassigned' }), ['a', 'b', 'c']);
  assert.deepEqual(ids({ from: '2026-12-29' }), []);
});

test('totals leave voided payments out and owe nothing on a paid one', () => {
  const totals = registerTotals([
    row({ billAmount: 1200, settledAmount: 200, paidAmount: 200, status: 'Overdue' }),
    row({ status: 'Closed', rawStatus: 'Closed', billAmount: 900, paidAmount: 890, settledAmount: 890 }),
    row({ status: 'Cancelled', rawStatus: 'Cancelled', billAmount: 5000 }),
  ]);
  assert.deepEqual(totals, { count: 3, voided: 1, expected: 2000, value: 2100, paid: 1090, outstanding: 1000, open: 1, overdue: 1000, overdueCount: 1, variance: 0 });
});

test('timing in words', () => {
  assert.equal(timingOf(row({ dueDate: '2026-12-24' }), today).text, '1 day overdue');
  assert.equal(timingOf(row({ dueDate: '2026-12-22', overdueDate: '2026-12-30' }), today).text, '3 days past due, in grace');
  assert.equal(timingOf(row({ dueDate: today }), today).text, 'Due today');
  assert.equal(timingOf(row({ dueDate: '2026-12-26' }), today).text, 'Due tomorrow');
  assert.equal(timingOf(row(), today).text, 'Due in 3 days');
  assert.equal(timingOf(row({ status: 'Paid', paidAmount: 1000, paymentDate: '2026-12-30' }), today).text, 'Paid 2 days late');
  assert.equal(timingOf(row({ status: 'Cancelled' }), today).text, '');
});

test('who a payment is with', () => {
  const name = (id) => ({ u1: 'Asha', u2: 'Anita' })[id];
  assert.equal(holdersOf(row({ currentStepId: '2', assignees: ['u1', 'u2'] }), name), 'Asha, Anita');
  assert.equal(holdersOf(row({ currentStepId: '2', assignees: [] }), name), 'Nobody');
  assert.equal(holdersOf(row({ status: 'Closed', rawStatus: 'Closed' }), name), '');
  assert.equal(holdersOf(row({ rawStatus: 'Draft' }), name), 'Not submitted');
  assert.equal(holdersOf(row({ rawStatus: 'Scheduled' }), name), 'Not started');
});

test('a second bill for the same vendor, amount and period is spotted', () => {
  const candidate = { vendorName: ' sample estates ', amounts: [1000], periodStart: '2026-12-15', periodEnd: '2027-01-14' };
  assert.equal(similarOpenPayments([row()], candidate).length, 1);
  assert.equal(similarOpenPayments([row()], { ...candidate, id: 'x' }).length, 0);
  assert.equal(similarOpenPayments([row({ status: 'Closed' })], candidate).length, 0);
  assert.equal(similarOpenPayments([row({ expectedAmount: 1001 })], candidate).length, 0);
  assert.equal(similarOpenPayments([row()], { ...candidate, periodStart: '2027-01-01' }).length, 0);
  assert.equal(similarOpenPayments([row()], { ...candidate, vendorName: '' }).length, 0);
});

test('forms offer active categories only, and keep a payment’s own', () => {
  const { active, inactive } = splitByActive([
    { name: 'Water', active: false }, { name: 'Guest House', active: true }, { name: 'Tea ', active: false }, { name: 'tea', active: true }, { active: true },
  ]);
  assert.deepEqual([active, inactive], [['Guest House', 'tea'], ['Water']]);
  const values = (current) => offeredCategories(['Electricity', 'Water'], active, inactive, current).map((option) => option.value);
  assert.deepEqual(values(''), ['Electricity', 'Guest House', 'tea'], 'an inactive standard category is not offered');
  assert.deepEqual(values('Electricity'), ['Electricity', 'Guest House', 'tea']);
  assert.deepEqual(offeredCategories(['Water'], active, inactive, 'Water')[0], { value: 'Water', label: 'Water (inactive)' });
  assert.deepEqual(offeredCategories([], [], [], 'Old name'), [{ value: 'Old name', label: 'Old name' }]);
});
