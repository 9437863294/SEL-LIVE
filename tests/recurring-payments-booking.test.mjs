/** What a master's bills are booked to in Expenses, what would stop them, and the heads read from a file. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { bookingOf, chooseHead, headsInWords, readHeads, sendIssue, sendProblems, subHeadNames } from '../src/components/recurring-payments/masters/expense-booking.ts';
import { RP_FORM_KEYS, RP_FORM_REGISTRY } from '../src/lib/recurring-payments-field-registry.ts';

const NONE = { autoSend: true, departmentId: '', headOfAccount: '', subHeadOfAccount: '', categoryHeads: [] };
const SET = {
  ...NONE, departmentId: 'dx', headOfAccount: 'General', subHeadOfAccount: 'Sundry',
  categoryHeads: [{ category: 'Internet / Broadband', headOfAccount: 'Office', subHeadOfAccount: 'Internet' }],
};
const master = (over = {}) => ({ title: 'Leased line', category: 'internet / broadband ', vendorName: 'Fibre Sample', amount: 0, projectId: 'p1', departmentId: 'd1', ...over });

test('each value comes from the first place that names it, and says which', () => {
  const byCategory = bookingOf(master(), SET);
  assert.deepEqual([byCategory.departmentId, byCategory.departmentFrom, headsInWords(byCategory), byCategory.headFrom], ['d1', 'department', 'Office › Internet', 'category']);
  const own = bookingOf(master({ expenseDepartmentId: 'd2', headOfAccount: 'Site', subHeadOfAccount: 'Data' }), SET);
  assert.deepEqual([own.departmentId, own.departmentFrom, headsInWords(own), own.headFrom], ['d2', 'expense', 'Site › Data', 'master']);
  const byDefault = bookingOf(master({ category: 'Water', departmentId: '' }), SET);
  assert.deepEqual([byDefault.departmentId, byDefault.departmentFrom, headsInWords(byDefault), byDefault.headFrom], ['dx', 'settings', 'General › Sundry', 'settings']);
});

test('a head is never completed with a sub-head from somewhere else', () => {
  const half = bookingOf(master({ headOfAccount: 'Site' }), SET);
  assert.deepEqual([half.headOfAccount, half.subHeadOfAccount, half.missing], ['Site', '', ['sub-head of account']]);
});

test('what is missing leaves out the amount, which the bill brings', () => {
  const bare = bookingOf(master({ projectId: '', departmentId: '' }), NONE);
  assert.deepEqual(bare.missing, ['department', 'project', 'head of account']);
  assert.deepEqual([bare.departmentFrom, bare.headFrom], [null, null]);
  assert.equal(sendIssue(bare, { names: new Map(), hasSeries: new Map() }), 'Bills cannot be sent to Expenses: no department, project or head of account');
  assert.deepEqual(bookingOf(master(), SET).missing, []);
});

test('a department is judged only by what has loaded', () => {
  const booking = bookingOf(master(), SET);
  const names = new Map([['d1', 'Projects']]);
  assert.deepEqual(sendProblems(booking, { names: new Map(), hasSeries: new Map() }), []);
  assert.deepEqual(sendProblems(booking, { names, hasSeries: new Map([['d1', true]]) }), []);
  assert.deepEqual(sendProblems(booking, { names, hasSeries: new Map([['d1', false]]) }), ['Projects has no serial number in Expenses']);
  assert.deepEqual(sendProblems(booking, { names: new Map([['d9', 'Stores']]), hasSeries: new Map([['d1', false]]) }), ['its department is no longer in the list']);
});

const LISTS = {
  heads: [{ id: 'h1', name: 'Office' }, { id: 'h2', name: 'Site' }],
  subHeads: [{ id: 's1', name: 'Internet', headId: 'h1' }, { id: 's2', name: 'Rent', headId: 'h1' }, { id: 's3', name: 'Rent', headId: 'h2' }],
};

test('choosing a head keeps a sub-head only where it belongs', () => {
  assert.deepEqual(subHeadNames(LISTS, 'office'), ['Internet', 'Rent']);
  assert.deepEqual(chooseHead(LISTS, 'Office', 'Rent'), { headOfAccount: 'Office', subHeadOfAccount: 'Rent' });
  assert.deepEqual(chooseHead(LISTS, 'Office', 'Gone'), { headOfAccount: 'Office', subHeadOfAccount: '' });
  assert.deepEqual(chooseHead(LISTS, 'Site', 'Internet'), { headOfAccount: 'Site', subHeadOfAccount: 'Rent' }, 'the only one is filled in');
  assert.deepEqual(chooseHead(LISTS, '', 'Rent'), { headOfAccount: '', subHeadOfAccount: '' });
});

test('heads read from a file', () => {
  assert.deepEqual(readHeads(LISTS, '', ''), { headOfAccount: '', subHeadOfAccount: '' });
  assert.deepEqual(readHeads(LISTS, 'office', 'INTERNET'), { headOfAccount: 'Office', subHeadOfAccount: 'Internet' });
  assert.deepEqual(readHeads(LISTS, '', 'internet'), { headOfAccount: 'Office', subHeadOfAccount: 'Internet' });
  assert.match(readHeads(LISTS, '', 'Rent').problem, /more than one head: Office, Site/);
  assert.equal(readHeads(LISTS, 'Office', '').column, 'subHead');
  assert.equal(readHeads(LISTS, 'Plant', 'Rent').column, 'head');
  assert.match(readHeads(LISTS, 'Site', 'Internet').problem, /not under “Site”/);
  assert.match(readHeads({ heads: [], subHeads: [] }, 'Office', 'Rent').problem, /could not be read/);
  assert.deepEqual(readHeads({ heads: [], subHeads: [] }, '', ''), { headOfAccount: '', subHeadOfAccount: '' });
});

test('no form is left for recording a payment', () => {
  assert.ok(!RP_FORM_KEYS.includes('recordPayment') && !RP_FORM_KEYS.includes('expenseRequest'));
  const field = (form, key) => RP_FORM_REGISTRY[form].fields.find((item) => item.key === key);
  for (const [form, key] of [['submitBill', 'billDate'], ['submitBill', 'taxAmount'], ['master', 'expenseDepartmentId'], ['master', 'headOfAccount'], ['master', 'subHeadOfAccount']]) {
    assert.equal(field(form, key)?.defaultRequired, false, `${form}.${key}`);
    assert.ok(!field(form, key).locked);
  }
});
