import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANY, asStored, bulkBlockOf, canUnlink, earlierRequestNo, expenseFigures, expenseRows, isLeftBehind, localDay, missingFields, placeBadgeOf,
  placesOf, rowsOfTab, sendStateOf, shownRows, viewFromAddress,
} from '../src/components/recurring-payments/expenses/expense-rows.ts';

const today = '2026-12-25';
const steps = [
  { id: '1', name: 'Bill Collection', actions: ['Submit Bill'] },
  { id: '3', name: 'Payment Approval', actions: ['Approve'] },
  { id: '4', name: 'Payment Processing', actions: ['Record Payment'] },
];
const payment = (id, over = {}) => ({
  id, organizationId: 'default', masterId: 'm1', cycleKey: id, title: `Office rent ${id}`, vendorName: 'Sample Estates', category: 'Rent', projectName: 'Hillview',
  dueDate: '2026-12-28', expectedAmount: 1000, billAmount: 1000, paidAmount: 0, status: 'Approved', workflowStatus: 'Completed', currentStepId: null, ...over,
});
const sent = (id, stage, over = {}, link = {}) =>
  payment(id, { status: 'Payment Processing', expenseRequestNo: `S/${id}`, expense: { state: 'sent', open: true, requestNo: `S/${id}`, stage, label: stage, stageSince: '2026-12-24T05:00:00.000Z', ...link }, ...over });
const paid = (id, day, over = {}) => payment(id, { status: 'Paid', paidAmount: 900, paymentDate: day, ...over });
const view = (query) => viewFromAddress(new URLSearchParams(query));
const show = (rows, over = {}) => shownRows(rows, { tab: 'to-send', place: 'any', period: 'year', search: '', category: ANY, project: ANY, ...over }, today).map((row) => row.id);

const all = [
  payment('bill', { status: 'Pending Approval', workflowStatus: 'In Progress', currentStepId: '3' }),
  payment('draft', { status: 'Draft', workflowStatus: undefined }),
  payment('waived', { status: 'Waived' }),
  payment('gone', { deleted: true }),
  payment('ready', { workflowHistory: [{ action: 'Approve', timestamp: { seconds: Date.parse('2026-12-20T06:00:00Z') / 1000 } }] }),
  // As the lists hold it: read as Overdue, stored as Approved.
  payment('late', { status: 'Overdue', rawStatus: 'Approved', dueDate: '2026-12-01' }),
  payment('old', { status: 'Payment Processing', workflowStatus: 'In Progress', currentStepId: '4' }),
  sent('e', 'not-received', {}, { stageSince: '2026-12-10T05:00:00.000Z' }),
  sent('r', 'verified'),
  sent('a', 'awaiting-payment'),
  sent('p', 'part-paid', { status: 'Partially Paid', paidAmount: 400, settledAmount: 400 }),
  payment('c', { status: 'Payment Failed', expenseRequestNo: 'S/c', expense: { state: 'cancelled', open: true, requestNo: 'S/c', label: 'Cancelled in Daily Requisition' } }),
  paid('m', '2026-12-03'),
  paid('y', '2026-05-03'),
  paid('before', '2026-03-31'),
  paid('undated', ''),
];
const rows = expenseRows(all, steps, today);
const ids = (list) => list.map((row) => row.id).sort();

test('the page holds bills whose own steps are done, and nothing else', () => {
  assert.deepEqual(ids(rows), ['a', 'before', 'c', 'e', 'late', 'm', 'old', 'p', 'r', 'ready', 'undated', 'y']);
});

test('a payment read as Overdue is still ready to send', () => {
  const late = rows.find((row) => row.id === 'late');
  assert.deepEqual([late.place, late.payment.status, late.overdue], ['to-send', 'Approved', true]);
  assert.equal(asStored(all[5]).status, 'Approved');
});

test('each tab counts its own, and "paid" is this financial year', () => {
  const tab = (name) => ids(rowsOfTab(rows, name, today));
  assert.deepEqual(tab('to-send'), ['late', 'old', 'ready']);
  assert.deepEqual(tab('progress'), ['a', 'e', 'p', 'r']);
  assert.deepEqual(tab('cancelled'), ['c']);
  assert.deepEqual(tab('paid'), ['m', 'y']);
  assert.equal(tab('all').length, rows.length);
});

test('a figure counts exactly the rows its link opens', () => {
  const figures = expenseFigures(rows, today);
  const opened = {
    toSend: view(''),
    expenses: view('tab=progress&place=expenses'),
    requisition: view('tab=progress&place=requisition'),
    awaiting: view('tab=progress&place=awaiting-payment'),
    paidThisMonth: view('tab=paid&period=month'),
  };
  for (const [name, address] of Object.entries(opened)) assert.equal(show(rows, address).length, figures[name].count, name);
  // 1,000 waiting, and what is left of the part paid one.
  assert.deepEqual(figures.awaiting, { count: 2, amount: 1600 });
  assert.deepEqual(figures.paidThisMonth, { count: 1, amount: 900 });
});

test('the address: a place alone opens its tab, and one of another tab is ignored', () => {
  assert.deepEqual(view(''), { tab: 'to-send', place: 'any', period: 'year' });
  assert.deepEqual(view('place=requisition'), { tab: 'progress', place: 'requisition', period: 'year' });
  assert.deepEqual(view('place=cancelled'), { tab: 'cancelled', place: 'any', period: 'year' });
  assert.deepEqual(view('tab=in-progress&place=paid'), { tab: 'progress', place: 'any', period: 'year' });
  assert.deepEqual(view('tab=all&place=paid'), { tab: 'all', place: 'paid', period: 'year' });
  assert.deepEqual(view('tab=toString&place=constructor'), { tab: 'to-send', place: 'any', period: 'year' });
  assert.deepEqual(placesOf('to-send'), []);
});

test('filters, search and order', () => {
  assert.deepEqual(show(rows), ['late', 'old', 'ready']);
  assert.deepEqual(show(rows, { search: 'rent READY' }), ['ready']);
  assert.deepEqual(show(rows, { tab: 'progress', search: 's/r' }), ['r']);
  assert.deepEqual(show(rows, { category: 'Power' }), []);
  assert.deepEqual(show(rows, { tab: 'paid' }), ['m', 'y']);
  assert.deepEqual(show(rows, { tab: 'progress', place: 'part-paid' }), ['p']);
});

test('since when, and what has waited too long', () => {
  const at = (id) => rows.find((row) => row.id === id);
  assert.deepEqual([at('ready').since, at('ready').days, at('ready').slow], ['2026-12-20', 5, false]);
  assert.deepEqual([at('e').days, at('e').slow], [15, true]);
  assert.deepEqual([at('late').since, at('late').days, at('late').slow], ['', null, false]);
  assert.deepEqual([at('y').paidOn, at('y').slow, at('y').due], ['2026-05-03', false, 0]);
  assert.equal(localDay('not a date'), '');
  assert.equal(localDay('2026-12-08'), '2026-12-08');
});

test('what holds a payment back', () => {
  const state = (over, auto = true) => sendStateOf(payment('x', over), steps, auto);
  assert.deepEqual(state({}), { state: 'ready', label: 'Ready', note: 'Goes by itself at the next check.' });
  assert.equal(state({}, false).note, 'Waits for somebody to send it.');
  assert.deepEqual([state({ expense: { state: 'to-send', open: false, problem: 'Not known: project.' } }).state, state({ expense: { state: 'to-send', open: false, problem: 'Not known: project.' } }).note], ['held', 'Not known: project.']);
  const left = { status: 'Payment Processing', workflowStatus: 'In Progress', currentStepId: '4' };
  assert.equal(state(left).note, 'Check Expenses first: it may have been raised by hand.');
  assert.match(state({ ...left, expense: { state: 'to-send', open: false, problem: 'Not known: project.' } }).note, /^Not known: project\. Check Expenses too/);
  // The old step left a number and no link: a second request would be paid twice.
  assert.equal(earlierRequestNo(payment('x', { expenseRequestNo: ' S/1 ' })), 'S/1');
  assert.match(state({ expenseRequestNo: 'S/1' }).note, /^Request S\/1 was raised/);
  assert.equal(earlierRequestNo(sent('x', 'pending')), '');
});

test('several at once: only what can go as it is', () => {
  const block = (over) => bulkBlockOf(payment('x', over), steps);
  assert.equal(block({}), null);
  assert.equal(block({ status: 'Overdue', rawStatus: 'Approved' }), null);
  assert.match(block({ billAmount: 0 }), /No bill amount/);
  assert.match(block({ expenseRequestNo: 'S/1' }), /S\/1/);
  assert.match(block({ status: 'Payment Processing', workflowStatus: 'In Progress', currentStepId: '4' }), /by hand/);
  assert.match(block({ status: 'Partially Paid', paidAmount: 100 }), /by hand/);
  assert.match(block({ status: 'Pending Approval', workflowStatus: 'In Progress', currentStepId: '3' }), /still in the workflow/);
  assert.match(block({ expense: { state: 'to-send', open: false, duplicateOf: 'S/9', problem: 'Bill 1 is already on request S/9.' } }), /S\/9/);
  assert.match(bulkBlockOf(sent('x', 'pending'), steps), /Already with Expenses as request S\/x/);
  assert.match(bulkBlockOf(all[11], steps), /cancelled/);
});

test('left behind: at a removed step or part paid by hand, never one that has a request', () => {
  assert.equal(isLeftBehind(payment('x'), steps), false);
  assert.equal(isLeftBehind(payment('x', { status: 'Partially Paid' }), steps), true);
  assert.equal(isLeftBehind(all[11], steps), false);
});

test('unlinking is only for a request linked by hand and not paid', () => {
  assert.equal(canUnlink(sent('x', 'pending', {}, { linkedByHand: true })), true);
  assert.equal(canUnlink(sent('x', 'pending')), false);
  assert.equal(canUnlink(sent('x', 'part-paid', {}, { linkedByHand: true, paid: 10 })), false);
  assert.equal(canUnlink(payment('x')), false);
});

test('the badge', () => {
  const badge = (row) => { const { label, tone } = placeBadgeOf(row, steps); return [label, tone]; };
  assert.deepEqual(badge(payment('x')), ['To send', 'info']);
  assert.deepEqual(badge(payment('x', { expense: { state: 'to-send', open: false, problem: 'No bill amount is recorded.' } })), ['Not sent', 'warning']);
  assert.deepEqual(badge(sent('x', 'awaiting-payment', {}, { label: 'Awaiting payment' })), ['Awaiting payment', 'progress']);
  assert.deepEqual(badge(sent('x', 'not-received', {}, { label: 'With Expenses' })), ['With Expenses', 'info']);
  assert.deepEqual(badge(all[11]), ['Cancelled in Daily Requisition', 'danger']);
  assert.deepEqual(badge(paid('x', '2026-12-01')), ['Paid', 'success']);
  assert.deepEqual(badge(all[0]), ['Payment Approval', 'neutral']);
});

test('what is still to be filled in', () => {
  const values = { departmentId: 'd', projectId: 'p', headOfAccount: 'Office', subHeadOfAccount: 'Rent', partyName: 'Sample', description: '', amount: '100' };
  assert.deepEqual([...missingFields(values)], []);
  assert.deepEqual([...missingFields({ ...values, partyName: '  ', subHeadOfAccount: '', amount: '0' })].sort(), ['amount', 'partyName', 'subHeadOfAccount']);
});
