import test from 'node:test';
import assert from 'node:assert/strict';
import {
  copyOfRequest,
  copyRequestHref,
  filterMyRequests,
  requestedNo,
  requestsNumbered,
} from '../src/lib/expenses-my-requests.ts';

test('a notice opens exactly the request it names', () => {
  const mine = [{ requestNo: 'SEL/EXP/1' }, { requestNo: 'SEL/EXP/10' }, { requestNo: 'sel/exp/2 ' }, {}];
  assert.equal(requestedNo('  SEL/EXP/1 '), 'SEL/EXP/1');
  assert.equal(requestedNo(null), '');
  assert.deepEqual(requestsNumbered(mine, 'SEL/EXP/1'), [mine[0]], 'not SEL/EXP/10 as well');
  assert.deepEqual(requestsNumbered(mine, 'SEL/EXP/2'), [mine[2]], 'case and stray spaces do not matter');
  assert.deepEqual(requestsNumbered(mine, 'SEL/EXP/99'), [], 'somebody else’s request is not found');
  assert.deepEqual(requestsNumbered(mine, ''), [], 'no number is not a match for a request without one');
});

const LISTS = {
  departmentIds: ['d1'],
  projectIds: ['p1'],
  subHeads: [{ name: 'Site Consumables', head: 'Direct Expenses' }],
};
const SOURCE = {
  id: 'e1',
  departmentId: 'd1',
  projectId: 'p1',
  amount: 1180,
  headOfAccount: 'An old head',
  subHeadOfAccount: 'Site Consumables',
  partyName: ' Asha Traders ',
  description: 'Bolts',
  remarks: '',
  gstRegistrationId: 'g1',
  statutory: {
    invoiceNo: 'INV-7', invoiceDate: '2026-11-02', gstType: 'cgst-sgst', gstRate: 18, gstNo: '08AAACA1111A1Z5',
    panNo: 'AAACA1111A', tdsSection: '194C', tdsRate: 2, tdsOverride: 15,
  },
  bankDetails: {
    accountHolderName: 'ASHA TRADERS', accountNumber: '123456789', ifscCode: 'SBIN0001234', bankName: 'SBI',
    branch: 'JAIPUR', source: 'manual',
  },
};

test('a copy carries what the request was for, and not the bill that proved it', () => {
  const copy = copyOfRequest(SOURCE, LISTS);
  assert.deepEqual(copy.values, {
    departmentId: 'd1', projectId: 'p1', amount: 1180, headOfAccount: 'Direct Expenses',
    subHeadOfAccount: 'Site Consumables', partyName: 'ASHA TRADERS', description: 'BOLTS', remarks: '',
  });
  assert.equal(copy.statutory.invoiceNo, '');
  assert.equal(copy.statutory.invoiceDate, '');
  assert.equal(copy.statutory.tdsOverride, null, 'a tax figure typed for that bill is not this one’s');
  assert.equal(copy.statutory.gstNo, '08AAACA1111A1Z5');
  assert.equal(copy.statutory.gstRegistrationId, 'g1');
});

test('a copied request brings a typed account, and looks an employee’s up again', () => {
  const typed = copyOfRequest(SOURCE, LISTS).bank;
  assert.equal(typed.accountNumber, '123456789');
  assert.equal(typed.source, 'manual');

  const employee = copyOfRequest(
    { ...SOURCE, bankDetails: { ...SOURCE.bankDetails, source: 'employee', employeeId: 'emp1' } },
    LISTS,
  ).bank;
  assert.equal(employee.accountNumber, '', 'the account they were paid on last time may have changed');
  assert.equal(employee.source, '');
  assert.equal(copyOfRequest({ ...SOURCE, bankDetails: undefined }, LISTS).bank.accountNumber, '');
});

test('what is no longer on the lists is left to be chosen again', () => {
  const copy = copyOfRequest(
    { ...SOURCE, departmentId: 'gone', projectId: 'gone', subHeadOfAccount: 'Removed', amount: 'x' },
    LISTS,
  );
  assert.equal(copy.values.departmentId, '');
  assert.equal(copy.values.projectId, '');
  assert.equal(copy.values.headOfAccount, '');
  assert.equal(copy.values.subHeadOfAccount, '');
  assert.equal(copy.values.amount, 0);
  assert.equal(copyRequestHref('a/b'), '/expenses/new-request?copy=a%2Fb');
});

test('the list finds every word typed, within the stage picked', () => {
  const row = (requestNo, partyName, project, stageGroup) => ({ expense: { requestNo, partyName }, project, stageGroup });
  const rows = [
    row('A/1', 'ASHA TRADERS', 'Bhadla', 'paid'),
    row('A/2', 'ASHA TRADERS', 'Jaipur', 'awaiting'),
    row('A/3', 'BIMAL & CO', 'Bhadla', 'awaiting'),
  ];
  const found = (search, stage = 'all') => filterMyRequests(rows, { search, stage }).map(r => r.expense.requestNo);
  assert.deepEqual(found(''), ['A/1', 'A/2', 'A/3']);
  assert.deepEqual(found('bhadla asha'), ['A/1']);
  assert.deepEqual(found('asha', 'awaiting'), ['A/2']);
  assert.deepEqual(found('nobody'), []);
});
