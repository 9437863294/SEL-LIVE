/**
 * Editing an expense request: the locks, the party and its bank account, and the server's save end
 * to end on an in-memory Firestore.
 *
 * Run: node --experimental-strip-types --import ./tests/helpers/server-module-hooks.mjs --test tests/expenses-edit.test.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { FakeFirestore } from './helpers/fake-firestore.mjs';
import {
  EMPTY_BANK_VALUE,
  bankChanged,
  bankForParty,
  bankIsForParty,
  bankValueOf,
  toStoredBank,
} from '../src/lib/expenses-bank.ts';

const { EditRefused, REMOVE_FIELD, bankForLog, editLockOf, planExpenseEdit, readExpenseEditInput } = await import('../src/lib/expenses-edit.ts');
const { saveExpenseEdit } = await import('../src/lib/expenses-edit-server.ts');

const ramesh = {
  accountHolderName: 'RAMESH KUMAR',
  accountNumber: '111122223333',
  ifscCode: 'SBIN0001234',
  bankName: 'STATE BANK OF INDIA',
  branchName: 'SAMBALPUR',
  source: 'manual',
};
const sita = { ...ramesh, accountHolderName: 'SITA DEVI', accountNumber: '999988887777', source: 'employee', employeeId: '42', employeeNo: 'E42', edited: false };

const request = (extra = {}) => ({
  requestNo: 'ACC/0001',
  departmentId: 'acc',
  projectId: 'p1',
  amount: 1000,
  partyName: 'RAMESH KUMAR',
  headOfAccount: 'H',
  subHeadOfAccount: 'S',
  description: 'CEMENT',
  remarks: '',
  receptionNo: '',
  receptionDate: '',
  generatedByDepartment: 'Accounts',
  generatedByUserId: 'someone',
  createdAt: '2026-12-01T05:00:00.000Z',
  bankDetails: ramesh,
  ...extra,
});
const RULES = { allowEditAfterReception: false, allowStatutoryEditAfterReception: false, maxRequestAmount: 0 };
const refused = (match) => (error) => error instanceof EditRefused && match.test(error.message);

/* ── the form's account follows its party ─────────────────────────────────── */

test('changing the party takes its account off the form at once, and choosing it again brings it back', () => {
  const opened = { value: bankValueOf(ramesh, 'Ramesh Kumar'), setAside: null };
  assert.equal(bankForParty(opened, 'RAMESH  KUMAR'), opened, 'case and spacing are the same party');

  const changed = bankForParty(opened, 'SITA DEVI');
  assert.deepEqual(changed.value, EMPTY_BANK_VALUE);
  assert.equal(changed.setAside.accountNumber, '111122223333');

  const back = bankForParty(changed, 'RAMESH KUMAR');
  assert.equal(back.value.accountNumber, '111122223333');
  assert.equal(back.setAside, null);
});

test('going from one filled party to another swaps their accounts, never mixes them', () => {
  const first = { value: bankValueOf(ramesh, 'RAMESH KUMAR'), setAside: null };
  const second = { ...bankForParty(first, 'SITA DEVI'), value: bankValueOf(sita, 'SITA DEVI') };
  const back = bankForParty(second, 'RAMESH KUMAR');
  assert.equal(back.value.accountNumber, '111122223333');
  assert.equal(back.setAside.accountNumber, '999988887777');
  const third = bankForParty(back, 'SOMEBODY ELSE');
  assert.deepEqual(third.value, EMPTY_BANK_VALUE);
});

test('an account typed before a party is chosen belongs to the party then chosen', () => {
  const typed = { ...EMPTY_BANK_VALUE, ...ramesh, forParty: '' };
  const chosen = bankForParty({ value: typed, setAside: null }, 'RAMESH KUMAR');
  assert.equal(chosen.value.accountNumber, '111122223333');
  assert.ok(bankIsForParty(chosen.value, 'Ramesh Kumar'));
  assert.ok(!bankIsForParty(chosen.value, 'SITA DEVI'));
  assert.ok(bankIsForParty(EMPTY_BANK_VALUE, 'ANYONE'));
});

test('forParty is never saved, and an untouched account is not a change', () => {
  const value = bankValueOf(ramesh, 'RAMESH KUMAR');
  assert.ok(!('forParty' in toStoredBank(value)));
  assert.equal(bankChanged(ramesh, toStoredBank(value)), false);
  assert.equal(bankChanged(ramesh, null), true);
  assert.equal(bankChanged(undefined, null), false);
  assert.equal(bankChanged(ramesh, { ...ramesh, accountNumber: '111122223334' }), true);
});

/* ── what a save may write ────────────────────────────────────────────────── */

const plan = (input, { live = request(), requisition, rules = RULES } = {}) =>
  planExpenseEdit({ live, requisition, rules, input: { changes: {}, ...input } }).write;

test('a new party cannot be saved over the old party’s account', () => {
  assert.throws(() => plan({ changes: { partyName: 'SITA DEVI' } }), refused(/carries the bank account of RAMESH KUMAR/));
  assert.throws(
    () => plan({ changes: { partyName: 'SITA DEVI' }, bank: { party: 'RAMESH KUMAR', details: { ...ramesh, accountNumber: '123456789' } } }),
    refused(/entered for RAMESH KUMAR/),
  );
  assert.deepEqual(plan({ changes: { partyName: 'SITA DEVI' }, bank: { party: 'SITA DEVI', details: sita } }), {
    partyName: 'SITA DEVI',
    bankDetails: sita,
  });
  assert.deepEqual(plan({ changes: { partyName: 'SITA DEVI' }, bank: { party: 'SITA DEVI', details: null } }), {
    partyName: 'SITA DEVI',
    bankDetails: REMOVE_FIELD,
  });
});

test('an old account sent back unchanged with a new party is refused too', () => {
  assert.throws(
    () => plan({ changes: { partyName: 'SITA DEVI' }, bank: { party: 'RAMESH KUMAR', details: ramesh } }),
    refused(/entered for RAMESH KUMAR/),
  );
});

test('a party spelt differently keeps its account; a request without one may change party', () => {
  assert.deepEqual(plan({ changes: { partyName: 'Ramesh  Kumar' } }), { partyName: 'Ramesh  Kumar' });
  assert.deepEqual(plan({ changes: { partyName: 'SITA DEVI' } }, { live: request({ bankDetails: undefined }) }), { partyName: 'SITA DEVI' });
});

test('a wrong account number can be corrected, and must look like one', () => {
  const corrected = { ...ramesh, accountNumber: '111122229999' };
  assert.deepEqual(plan({ bank: { party: 'RAMESH KUMAR', details: corrected } }), { bankDetails: corrected });
  assert.throws(() => plan({ bank: { party: 'RAMESH KUMAR', details: { ...ramesh, accountNumber: '12' } } }), refused(/6 to 20 digits/));
});

test('received requests are closed unless Data Control opens them; paid ones keep party, account and amount', () => {
  const received = { receptionNo: 'R-9', depNo: 'ACC/0001', status: 'Received' };
  assert.throws(() => plan({ changes: { remarks: 'X' } }, { requisition: received }), refused(/Locked — received in Daily Requisition as R-9/));
  const open = { ...RULES, allowEditAfterReception: true };
  assert.deepEqual(plan({ changes: { remarks: 'X' } }, { requisition: received, rules: open }), { remarks: 'X' });

  const paid = { ...received, status: 'Paid', paidAmount: 1000, payments: [{}] };
  assert.throws(
    () => plan({ bank: { party: 'RAMESH KUMAR', details: { ...ramesh, accountNumber: '111122229999' } } }, { requisition: paid, rules: open }),
    refused(/bank account/),
  );
  assert.throws(() => plan({ changes: { amount: 900 } }, { requisition: paid, rules: open }), refused(/amount/));
  assert.deepEqual(plan({ changes: { remarks: 'X' } }, { requisition: paid, rules: open }), { remarks: 'X' });
  assert.equal(editLockOf(request(), paid, open).statutoryLocked, true);
});

test('changing the amount works the GST and net payable out again', () => {
  const live = request({ statutory: { gstType: 'igst', gstRate: 18, gstNo: '', panNo: '', tdsSection: 'none', netPayable: 1180, taxableAmount: 1000 } });
  const write = plan({ changes: { amount: 2000 } }, { live });
  assert.equal(write.amount, 2000);
  assert.equal(write.statutory.taxableAmount, 2000);
  assert.equal(write.statutory.netPayable, 2360);
});

test('the largest amount applies to a new figure only', () => {
  const rules = { ...RULES, maxRequestAmount: 500 };
  assert.throws(() => plan({ changes: { amount: 900 } }, { rules }), refused(/cannot be more than/));
  assert.deepEqual(plan({ changes: { amount: 1000, remarks: 'X' } }, { rules }), { remarks: 'X' });
});

test('the body is read strictly', () => {
  assert.throws(() => readExpenseEditInput(null), refused(/Nothing to save/));
  assert.throws(() => readExpenseEditInput({ changes: { requestNo: 'X' } }), refused(/cannot be changed here/));
  assert.throws(() => readExpenseEditInput({ changes: { amount: 0 } }), refused(/above zero/));
  assert.throws(() => readExpenseEditInput({ changes: { projectId: ' ' } }), refused(/cannot be blank/));
  assert.deepEqual(readExpenseEditInput({ changes: { amount: 10.006, remarks: ' x ' } }), { changes: { amount: 10.01, remarks: 'x' } });
  const unfinished = readExpenseEditInput({ changes: {}, statutory: { tdsSection: '' } });
  assert.throws(() => plan(unfinished), refused(/Choose the TDS section/));
});

test('the log never holds the whole account number', () => {
  assert.equal(bankForLog(ramesh), 'RAMESH KUMAR · ••••3333 · SBIN0001234');
  assert.equal(bankForLog(undefined), null);
});

/* ── the server ───────────────────────────────────────────────────────────── */

const access = (map) => ({ permissions: map, map });
const person = (userId, permissions, roleNames = []) => ({ userId, userName: userId, userEmail: `${userId}@example.com`, access: access(permissions), permissions, roleNames });
const EDITOR = { 'Expenses.Departments.acc': ['View', 'Edit'] };

function setUp({ expense = {}, requisition, settings, roles } = {}) {
  const db = new FakeFirestore();
  db.seed('expenseRequests', 'e1', request(expense));
  if (requisition) db.seed('dailyRequisitions', 'r1', { depNo: 'ACC/0001', receptionNo: 'R-9', status: 'Received', netAmount: 1000, ...requisition });
  if (settings) db.seed('expensesSettings', 'module-config', { data: settings });
  if (roles) db.seed('expensesSettings', 'user-roles', roles);
  globalThis.__logs = [];
  return db;
}
const swap = { changes: { partyName: 'SITA DEVI' }, bank: { party: 'SITA DEVI', details: sita } };
const denied = (error) => error.name === 'AccessDeniedError';

test('party and account are saved together and logged without the account number', async () => {
  const db = setUp();
  await saveExpenseEdit(db, person('anil', EDITOR), 'e1', swap);
  const after = db.read('expenseRequests', 'e1');
  assert.equal(after.partyName, 'SITA DEVI');
  assert.equal(after.bankDetails.accountNumber, '999988887777');
  assert.equal(after.requestNo, 'ACC/0001');
  const [log] = globalThis.__logs;
  assert.equal(log.action, 'Update Expense Request');
  assert.equal(log.recordId, 'e1');
  assert.deepEqual(log.details.changes.partyName, { from: 'RAMESH KUMAR', to: 'SITA DEVI' });
  assert.ok(!JSON.stringify(log).includes('999988887777') && !JSON.stringify(log).includes('111122223333'));
});

test('removing the account removes the field, and a refusal writes nothing', async () => {
  const db = setUp();
  await saveExpenseEdit(db, person('anil', EDITOR), 'e1', { changes: { partyName: 'SITA DEVI' }, bank: { party: 'SITA DEVI', details: null } });
  assert.ok(!('bankDetails' in db.read('expenseRequests', 'e1')));

  const other = setUp();
  await assert.rejects(saveExpenseEdit(other, person('anil', EDITOR), 'e1', { changes: { partyName: 'SITA DEVI' } }), refused(/bank account/));
  assert.deepEqual(other.read('expenseRequests', 'e1'), request());
  assert.equal(globalThis.__logs.length, 0);
});

test('a request received or paid while the dialog was open is refused', async () => {
  await assert.rejects(saveExpenseEdit(setUp({ requisition: {} }), person('anil', EDITOR), 'e1', swap), refused(/Locked/));
  await assert.rejects(
    saveExpenseEdit(setUp({ requisition: { status: 'Partially Paid', paidAmount: 10 }, settings: { allowEditAfterReception: true } }), person('anil', EDITOR), 'e1', swap),
    refused(/Paid against R-9/),
  );
});

test('only someone who may edit this department’s requests may save', async () => {
  await assert.rejects(saveExpenseEdit(setUp(), person('anil', {}), 'e1', swap), denied);
  await assert.rejects(saveExpenseEdit(setUp(), person('anil', { 'Expenses.Departments.acc': ['View'] }), 'e1', swap), denied);
  await assert.rejects(saveExpenseEdit(setUp(), person('anil', { 'Expenses.Departments.hr': ['View', 'Edit'] }), 'e1', swap), denied);
});

const assignment = (mode, byDepartment) => ({ 'edit-request': { type: 'department', mode, byDepartment } });
const pair = (...primary) => ({ primary, alternates: [] });

test('User Roles widens and narrows who may edit, and keeps people to their departments', async () => {
  const all = { 'Expenses.Departments': ['View', 'Edit'] };
  const named = { actions: assignment('assigned-only', { acc: pair('anil'), hr: pair('bina') }) };
  await saveExpenseEdit(setUp({ roles: named }), person('anil', all), 'e1', swap);
  await assert.rejects(saveExpenseEdit(setUp({ roles: named }), person('bina', all), 'e1', swap), denied);
  // Named for this department without the role's Edit: "assigned too" lets them.
  const too = { actions: assignment('assigned-too', { acc: pair('chitra') }) };
  await saveExpenseEdit(setUp({ roles: too }), person('chitra', { 'Expenses.Departments': ['View'] }), 'e1', swap);
});

test('an allowance by amount is asked of the old figure and the new one', async () => {
  const bands = [
    { id: 'low', from: null, to: 5000, ...pair('anil') },
    { id: 'high', from: 5000.01, to: null, ...pair('bina') },
  ];
  const roles = { actions: { 'edit-request': { type: 'amount', mode: 'assigned-only', bands } } };
  const viewer = { 'Expenses.Departments': ['View'] };
  await saveExpenseEdit(setUp({ roles }), person('anil', viewer), 'e1', { changes: { amount: 4000 } });
  await assert.rejects(saveExpenseEdit(setUp({ roles }), person('anil', viewer), 'e1', { changes: { amount: 9000 } }), denied);
  await assert.rejects(saveExpenseEdit(setUp({ roles, expense: { amount: 9000 } }), person('anil', viewer), 'e1', { changes: { amount: 4000 } }), denied);
});

test('a by-role assignment stored by role id matches the role name in force', async () => {
  const roles = { actions: { 'edit-request': { type: 'roles', mode: 'assigned-only', roles: { primary: ['role-7'], alternates: [] } } } };
  const db = setUp({ roles });
  db.seed('roles', 'role-7', { name: 'Accounts Officer' });
  await saveExpenseEdit(db, person('anil', { 'Expenses.Departments': ['View'] }, ['accounts officer']), 'e1', swap);
  assert.equal(db.read('expenseRequests', 'e1').partyName, 'SITA DEVI');
});
