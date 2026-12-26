import test from 'node:test';
import assert from 'node:assert/strict';
import { MONEY_SOURCES } from '../src/lib/app-data/sources/money.ts';
import { findRows, moneyTotals } from '../src/lib/app-data/engine.ts';
import { reader, seen, viewer } from './helpers/app-data-kit.mjs';
import { checkSources } from './helpers/app-data-rules.mjs';

checkSources(MONEY_SOURCES);

const source = (id) => MONEY_SOURCES.find((entry) => entry.id === id);
/** Midnight in India, as the forms save a date. */
const india = (date) => new Date(`${date}T00:00:00+05:30`);
const values = (rows) => Object.fromEntries(rows.map((row) => [row.id, row.values]));
const ids = (rows) => rows && rows.map((row) => row.id).sort();
const sees = async (id, permissions, docs, over) => ids(await seen(source(id), viewer(permissions, over), reader(docs)));

const NAMES = {
  'projects/p1': { projectName: 'Sample Line' },
  'projects/p2': { projectName: 'Other Line' },
  'departments/d1': { name: 'Stores' },
  'departments/d2': { name: 'Accounts' },
  'users/u1': { name: 'Asha Sample' },
  'users/u2': { name: 'Ravi Sample' },
  'users/u9': { name: 'Vikram Sample' },
};

/** An approval step before Finance, Finance's two steps, and an approval step before payment. */
const WORKFLOW = {
  'workflows/daily-requisition-workflow': {
    steps: [
      { id: '1', key: 'check', name: 'Checking', kind: 'verification', actions: ['Approve'], assignmentType: 'User-based', assignedTo: ['u9'] },
      { id: '2', key: 'recv', name: 'Finance Desk', actions: ['Mark as Received'], assignmentType: 'Department-based', assignedTo: { d1: { primary: 'u2' } } },
      { id: '3', key: 'gst', name: 'Tax Desk', actions: ['Verify', 'Send for Payment'], assignmentType: 'User-based', assignedTo: [] },
      { id: '4', key: 'final', name: 'Final Approval', kind: 'verification', actions: ['Approve'], assignmentType: 'User-based', assignedTo: ['u9'] },
    ],
  },
};

const REQUISITIONS = {
  ...NAMES,
  ...WORKFLOW,
  'dailyRequisitions/held': { receptionNo: 'R-101', depNo: 'ST/26-27/001', date: india('2026-12-20'), createdAt: india('2026-12-20'), partyName: 'Steel Sample', projectId: 'p1', departmentId: 'd1', grossAmount: 1000, netAmount: 1000, status: 'Pending', heldAt: 'check', heldAssignees: ['u9'], heldSince: india('2026-12-21') },
  'dailyRequisitions/desk': { receptionNo: 'R-102', depNo: 'ST/26-27/002', date: '2026-12-22', createdAt: india('2026-12-22'), partyName: 'Cement Sample', projectId: 'p1', departmentId: 'd1', grossAmount: 500, netAmount: 500, status: 'Pending' },
  'dailyRequisitions/given': { receptionNo: 'R-103', depNo: 'AC/26-27/001', date: '2026-12-10', receivedAt: india('2026-12-11'), partyName: 'Audit Sample', projectId: 'p2', departmentId: 'd2', netAmount: 700, status: 'Received', assignedStage: 'gst', assignedTo: ['u7'], assignedSince: india('2026-12-12') },
  'dailyRequisitions/due': { receptionNo: 'R-104', depNo: 'ST/26-27/003', date: '2026-12-01', receivedAt: india('2026-12-02'), verifiedAt: india('2026-12-03'), partyName: 'Rent Sample', projectId: 'p1', departmentId: 'd1', grossAmount: 10000, cgstAmount: 900, sgstAmount: 900, tdsAmount: 200, netAmount: 11600, status: 'Received for Payment' },
  'dailyRequisitions/late': { receptionNo: 'R-105', depNo: 'ST/26-27/004', date: '2026-12-01', partyName: 'Held Sample', projectId: 'p1', departmentId: 'd1', netAmount: 90, status: 'Received for Payment', heldAt: 'final', heldAssignees: ['u9'] },
  'dailyRequisitions/part': { receptionNo: 'R-106', depNo: 'AC/26-27/002', date: '2026-11-01', partyName: 'Part Sample', projectId: 'p2', departmentId: 'd2', netAmount: 1000, paidAmount: 400, status: 'Partially Paid', lastPaidAt: india('2026-12-15'), payments: [{ bankPaymentId: 'v1', voucherNo: 'BP/2026-27/0001', mode: 'Cheque', instrumentNo: '000451', instrumentDate: '2027-01-05', amount: 400 }] },
  'dailyRequisitions/paid': { receptionNo: 'R-107', depNo: 'ST/26-27/005', date: '2026-11-01', partyName: 'Paid Sample', projectId: 'p1', departmentId: 'd1', netAmount: 300, paidAmount: 300, status: 'Paid', paidAt: india('2026-11-09'), heldAssignees: ['u9'] },
  'dailyRequisitions/off': { receptionNo: 'R-108', depNo: 'ST/26-27/006', date: '2026-11-01', partyName: 'Off Sample', projectId: 'p1', departmentId: 'd1', netAmount: 300, status: 'Cancelled' },
};
const EVERY_REQUISITION = ['desk', 'due', 'given', 'held', 'late', 'off', 'paid', 'part'];

test('a requisition: its step, whose turn it is, and what is paid and owed', async () => {
  const rows = await seen(source('daily_requisitions'), viewer({ 'Daily Requisition.Entry Sheet': ['View'] }), reader(REQUISITIONS));
  const at = values(rows);
  assert.deepEqual(Object.keys(at).sort(), EVERY_REQUISITION);
  assert.deepEqual([at.held.status, at.held.step, at.held.waiting_with, at.held.waiting_since], ['At Checking', 'Checking', ['Vikram Sample'], '2026-12-21']);
  assert.deepEqual([at.desk.status, at.desk.step, at.desk.waiting_with, at.desk.waiting_since], ['At finance', 'Finance Desk', ['Ravi Sample'], '2026-12-22']);
  assert.deepEqual([at.due.status, at.due.step, at.due.gst, at.due.tds, at.due.balance], ['Awaiting payment', 'Processed for Payment', 1800, 200, 11600]);
  assert.equal(at.late.status, 'At Final Approval');
  assert.deepEqual([at.part.paid, at.part.balance, at.part.status, at.part.open], [400, 600, 'Part paid', true]);
  assert.deepEqual([at.part.payments, at.part.paid_on, at.part.cheque_date], [['BP/2026-27/0001 · Cheque · 000451'], '2026-12-15', '2027-01-05']);
  assert.deepEqual([at.paid.status, at.paid.open, at.paid.balance, at.paid.paid_on, at.paid.step], ['Paid', false, 0, '2026-11-09', undefined]);
  assert.equal(at.off.balance, 0, 'a cancelled requisition owes nothing');
  assert.equal(at.held.project, 'Sample Line');
  assert.deepEqual(ids(findRows(source('daily_requisitions'), rows, { text: 'st 26-27 003' })), ['due']);
});

test('requisitions: each page of the register opens it whole, and nothing else does', async () => {
  for (const page of ['Entry Sheet', 'Reports', 'Receiving at Finance', 'GST & TDS Verification', 'Processed for Payment', 'Manage Documents']) {
    assert.deepEqual(await sees('daily_requisitions', { [`Daily Requisition.${page}`]: ['View'] }, REQUISITIONS), EVERY_REQUISITION, page);
  }
  assert.deepEqual(await sees('daily_requisitions', { 'Daily Requisition': ['View Module'], 'Daily Requisition.Settings': ['View'], 'Daily Requisition.Entry Sheet': ['Add'] }, REQUISITIONS), []);
  // An Expenses right reads the register in firestore.rules, but no Expenses screen lists it.
  assert.deepEqual(await sees('daily_requisitions', { Expenses: ['View Module'], 'Expenses.Departments': ['View'] }, REQUISITIONS), []);
});

test('requisitions: a step\'s people see what waits for them, and lose it once it moves on', async () => {
  assert.deepEqual(await sees('daily_requisitions', {}, REQUISITIONS, { userId: 'u9' }), ['held', 'late'], 'held by them; not the paid one that still names them');
  assert.deepEqual(await sees('daily_requisitions', {}, REQUISITIONS, { userId: 'u2' }), ['desk'], 'named on the step for that department, and no approval step holds it');
  assert.deepEqual(await sees('daily_requisitions', {}, REQUISITIONS, { userId: 'u7' }), ['given'], 'handed to them');
  assert.deepEqual(await sees('daily_requisitions', {}, REQUISITIONS, { userId: 'u3' }), []);
});

test('requisitions: whoever makes bank payments sees what New Payment lists', async () => {
  assert.deepEqual(await sees('daily_requisitions', { 'Bank Balance.Expenses': ['View', 'Add'] }, REQUISITIONS), ['due', 'part'], 'not one an approval step still holds');
  assert.deepEqual(await sees('daily_requisitions', { 'Bank Balance.Expenses': ['View'] }, REQUISITIONS), []);
});

const EXPENSES = {
  ...REQUISITIONS,
  'expenseRequests/new': { requestNo: 'ST/26-27/009', createdAt: '2026-12-24T20:00:00.000Z', generatedByUser: 'Asha Sample', generatedByUserId: 'u1', departmentId: 'd1', projectId: 'p1', partyName: 'New Sample', amount: 250, statutory: { invoiceNo: 'INV/77', panNo: 'AAAAA0000A' }, bankDetails: { accountNumber: '1' } },
  'expenseRequests/held': { requestNo: 'ST/26-27/001', createdAt: '2026-12-19T05:00:00.000Z', generatedByUserId: 'u2', departmentId: 'd1', projectId: 'p1', partyName: 'Steel Sample', amount: 1000 },
  'expenseRequests/due': { requestNo: ' ST/26-27/003 ', createdAt: '2026-11-30T05:00:00.000Z', generatedByUserId: 'u2', departmentId: 'd1', projectId: 'p1', partyName: 'Rent Sample', amount: 10000, receptionNo: 'R-104', receptionDate: '2026-12-01' },
  'expenseRequests/part': { requestNo: 'AC/26-27/002', createdAt: '2026-10-30T05:00:00.000Z', generatedByUserId: 'u2', departmentId: 'd2', projectId: 'p2', partyName: 'Part Sample', amount: 1000 },
  'expenseRequests/paid': { requestNo: 'ST/26-27/005', createdAt: '2026-10-30T05:00:00.000Z', generatedByUserId: 'u2', departmentId: 'd1', projectId: 'p1', partyName: 'Paid Sample', amount: 300 },
  'expenseRequests/loose': { requestNo: 'X/1', createdAt: '2026-10-30T05:00:00.000Z', generatedByUserId: 'u2', partyName: 'No Department', amount: 5 },
};
const EVERY_REQUEST = ['due', 'held', 'loose', 'new', 'paid', 'part'];

test('an expense request carries the payment of the requisition it became', async () => {
  const rows = await seen(source('expense_requests'), viewer({ 'Expenses.Expense Requests': ['View All'] }), reader(EXPENSES));
  const at = values(rows);
  assert.deepEqual(Object.keys(at).sort(), EVERY_REQUEST);
  assert.deepEqual([at.new.status, at.new.outstanding, at.new.open, at.new.raised_on, at.new.invoice_no], ['Not received', 250, true, '2026-12-25', 'INV/77']);
  assert.equal(at.new.net, undefined, 'no net amount before finance has worked it out');
  assert.equal(at.held.status, 'At Checking');
  assert.deepEqual([at.held.reception_no, at.held.reception_date], ['R-101', '2026-12-20'], 'the requisition\'s own number and day stand in for a blank one');
  assert.deepEqual([at.due.status, at.due.net, at.due.outstanding, at.due.department], ['Awaiting payment', 11600, 11600, 'Stores']);
  assert.deepEqual([at.part.status, at.part.paid, at.part.outstanding, at.part.payments], ['Part paid', 400, 600, ['BP/2026-27/0001 · Cheque · 000451']]);
  assert.deepEqual([at.paid.status, at.paid.outstanding, at.paid.open, at.paid.paid_on], ['Paid', 0, false, '2026-11-09']);
  const unpaid = findRows(source('expense_requests'), rows, { filters: [{ field: 'open', test: 'is', values: ['yes'] }, { field: 'department', test: 'is', values: ['Stores'] }] });
  assert.equal(moneyTotals(source('expense_requests'), unpaid).outstanding, 250 + 1000 + 11600);
});

test('expense requests: a department\'s viewer sees that department, and everybody their own', async () => {
  assert.deepEqual(await sees('expense_requests', {}, EXPENSES), ['new'], 'My Requests needs no right');
  assert.deepEqual(await sees('expense_requests', {}, EXPENSES, { userId: 'u3' }), []);
  assert.deepEqual(await sees('expense_requests', { 'Expenses.Departments.d2': ['View'] }, EXPENSES, { userId: 'u3' }), ['part']);
  assert.deepEqual(await sees('expense_requests', { 'Expenses.Departments.d2': ['Create'] }, EXPENSES, { userId: 'u3' }), [], 'raising in a department does not open its register');
  assert.deepEqual(await sees('expense_requests', { 'Expenses.Departments': ['View'] }, EXPENSES, { userId: 'u3' }), EVERY_REQUEST);
  assert.deepEqual(await sees('expense_requests', { Expenses: ['View Module'], 'Expenses.Reports': ['View'], 'Daily Requisition.Entry Sheet': ['View'] }, EXPENSES, { userId: 'u3' }), []);
});

test('expense requests: User Roles keeps somebody named for a department to it', async () => {
  const roles = (actions, more = {}) => ({ ...EXPENSES, 'expensesSettings/user-roles': { actions, ...more }, 'roles/r1': { name: 'Finance Head' } });
  const toAccounts = { 'raise-request': { mode: 'roles-only', type: 'department', byDepartment: { d2: { primary: ['u3'], alternates: [] } } } };
  const all = { 'Expenses.Departments': ['View'] };
  assert.deepEqual(await sees('expense_requests', all, roles(toAccounts), { userId: 'u3' }), ['part']);
  assert.deepEqual(await sees('expense_requests', all, roles(toAccounts), { userId: 'u4' }), EVERY_REQUEST, 'somebody it does not name is not limited');
  assert.deepEqual(await sees('expense_requests', all, roles(toAccounts, { limitViewToAssignedDepartments: false }), { userId: 'u3' }), EVERY_REQUEST);
  assert.deepEqual(await sees('expense_requests', { 'Expenses.Expense Requests': ['View All'] }, roles(toAccounts), { userId: 'u3' }), EVERY_REQUEST);
  assert.deepEqual(await sees('expense_requests', {}, roles(toAccounts), { userId: 'u3' }), [], 'being named never widens what the role allows');
  // Named for every department through a role: the assignment holds the role's id, the session its name.
  const byRole = { ...toAccounts, 'edit-request': { mode: 'assigned-too', type: 'roles', roles: { primary: ['r1'], alternates: [] } } };
  assert.deepEqual(await sees('expense_requests', all, roles(byRole), { userId: 'u3', roleNames: ['finance head'] }), EVERY_REQUEST);
  assert.deepEqual(await sees('expense_requests', all, roles(byRole), { userId: 'u3', roleNames: ['Clerk'] }), ['part']);
});

const BANK = {
  ...NAMES,
  'bankAccounts/ca': { shortName: 'SBI Current', bankName: 'State Bank', accountNumber: '12345678', ifsc: 'X', accountType: 'Current Account', status: 'Active', openingBalance: 1000, openingDate: '2026-12-01' },
  'bankAccounts/cc': { shortName: 'PNB CC', bankName: 'Punjab National', accountType: 'Cash Credit', status: 'Active', openingUtilization: 5000, openingDate: '2026-12-01', drawingPower: [{ fromDate: '2026-12-20', toDate: null, amount: 9000, odAmount: '1000' }, { fromDate: '2026-04-01', toDate: '2026-12-19', amount: 1 }] },
  'bankExpenses/before': { accountId: 'ca', date: india('2026-11-30'), amount: 99, type: 'Debit', isContra: false, description: 'Before the opening day' },
  'bankExpenses/pay': { accountId: 'ca', date: india('2026-12-26'), amount: 300, type: 'Debit', isContra: false, partyName: 'Rent Sample', description: 'Rent Sample — Office rent', departmentId: 'd1', projectId: 'p1', bankPaymentId: 'v2', voucherNo: 'BP/2026-27/0002', paymentMethod: 'NEFT', utrNumber: 'UTR900', paymentRequestRefNo: 'R-104' },
  'bankExpenses/ahead': { accountId: 'ca', date: india('2027-01-05'), amount: 400, type: 'Debit', isContra: false, description: 'PART SAMPLE — Bill 3', bankPaymentId: 'v1', voucherNo: 'BP/2026-27/0001', paymentMethod: 'Cheque', paymentRefNo: '000451' },
  'bankExpenses/got': { accountId: 'cc', date: india('2026-12-24'), amount: 2000, type: 'Credit', isContra: false, description: 'Receipt from Client Sample · RA 4', billCollectionId: 'b1' },
  'bankExpenses/out': { accountId: 'cc', date: india('2026-12-23'), amount: 500, type: 'Debit', isContra: true, contraId: 't1', description: 'To current', transferMode: 'RTGS' },
  'bankExpenses/in': { accountId: 'ca', date: india('2026-12-23'), amount: 500, type: 'Credit', isContra: true, contraId: 't1', description: 'From CC', transferMode: 'RTGS' },
  'bankExpenses/lost': { accountId: 'ca', date: india('2026-12-23'), amount: 7, type: 'Credit', isContra: true, contraId: 't2' },
  'bankExpenses/undated': { accountId: 'ca', amount: 8, type: 'Debit', isContra: false },
  'bankPayments/v1': { voucherNo: 'BP/2026-27/0001', mode: 'Cheque', accountId: 'ca', instrumentNo: '000451', instrumentDate: '2027-01-05', issueDate: '2026-12-15', total: 400, status: 'Issued', lines: [{ payTo: { accountNumber: '9' } }] },
  'bankPayments/v2': { voucherNo: 'BP/2026-27/0002', mode: 'NEFT', accountId: 'ca', instrumentDate: '2026-12-26', issueDate: '2026-12-26', total: 300, status: 'Cleared', clearedDate: '2026-12-26' },
  'bankPayments/v3': { voucherNo: 'BP/2026-27/0003', mode: 'Cheque', accountId: 'cc', instrumentNo: '000452', instrumentDate: '2026-09-01', total: 60, status: 'Issued' },
  'bankPayments/v4': { voucherNo: 'BP/2026-27/0004', mode: 'Cheque', accountId: 'cc', instrumentNo: '000453', instrumentDate: '2026-12-01', total: 60, status: 'Bounced', closedAt: '2026-12-05', closedReason: 'Signature differs' },
};

test('bank balance today: money held, money drawn and what can be spent, kept apart', async () => {
  const rows = await seen(source('bank_accounts'), viewer({ 'Bank Balance.Reports': ['View'] }), reader(BANK));
  const at = values(rows);
  // 1000 + 500 in + 7 (the ledger counts a transfer leg even when the other is lost) − 300; not the undated entry, nor the cheque dated ahead.
  assert.deepEqual([at.ca.balance, at.ca.available, at.ca.utilised], [1207, 1207, undefined]);
  // 5000 drawn + 500 out − 2000 received, against DP 9000 + OD 1000.
  assert.deepEqual([at.cc.utilised, at.cc.limit, at.cc.available, at.cc.utilised_percent, at.cc.balance], [3500, 10000, 6500, 35, undefined]);
  assert.equal(moneyTotals(source('bank_accounts'), rows).available, 7707);
  assert.deepEqual(await sees('bank_accounts', { 'Bank Balance': ['View Module'] }, BANK), ['ca', 'cc']);
  assert.equal(await sees('bank_accounts', { 'Bank Balance.Accounts': ['View'], 'Bank Balance.Expenses': ['View', 'Add'] }, BANK), null, 'no page shows them a balance');
});

test('no source reads an account number, or a voucher\'s lines, which hold the payees\' accounts', async () => {
  const read = reader({ ...BANK, ...EXPENSES });
  for (const entry of MONEY_SOURCES) await entry.load(read, '2026-12-26');
  assert.deepEqual(read.asked.filter(([, fields]) => fields.some((field) => /bankDetails|^lines|accountNumber|statutory$/.test(field))), []);
});

test('bank entries: a transfer is one row, and an entry names its party, reference and voucher', async () => {
  const rows = await seen(source('bank_entries'), viewer({ 'Bank Balance.Reports': ['View'] }), reader(BANK));
  const at = values(rows);
  assert.deepEqual(Object.keys(at).sort(), ['ahead', 'before', 'got', 'pay', 't1'], 'no undated entry, and no transfer that lost a leg');
  assert.deepEqual([at.t1.kind, at.t1.account, at.t1.to_account, at.t1.amount, at.t1.method], ['Transfer', 'PNB CC', 'SBI Current', 500, 'RTGS']);
  assert.deepEqual([at.pay.party, at.pay.description, at.pay.department, at.pay.project, at.pay.reference, at.pay.post_dated], ['Rent Sample', 'Office rent', 'Stores', 'Sample Line', ['UTR900'], false]);
  assert.deepEqual([at.got.kind, at.got.party], ['Receipt', 'Client Sample']);
  assert.equal(at.ahead.post_dated, true);
  assert.deepEqual(ids(findRows(source('bank_entries'), rows, { text: 'utr 900' })), ['pay']);
});

test('bank entries: payments, receipts and transfers each on their own right', async () => {
  assert.deepEqual(await sees('bank_entries', { 'Bank Balance.Expenses': ['View'] }, BANK), ['ahead', 'before', 'pay']);
  assert.deepEqual(await sees('bank_entries', { 'Bank Balance.Receipts Log': ['View'] }, BANK), ['got'], 'by the page\'s older name too');
  assert.deepEqual(await sees('bank_entries', { 'Bank Balance.Internal Transaction': ['View'] }, BANK), ['t1']);
  assert.equal(await sees('bank_entries', { 'Bank Balance': ['View Module'], 'Bank Balance.Daily Log': ['View'], 'Bank Balance.Expenses': ['Add'] }, BANK), null);
});

test('vouchers: the Cheque Register\'s standing, with the payees from the ledger', async () => {
  const at = values(await seen(source('bank_vouchers'), viewer({ 'Bank Balance.Expenses': ['View'] }), reader(BANK)));
  assert.deepEqual([at.v1.status, at.v1.payees, at.v1.cheque_no, at.v1.account], ['Post-dated', ['PART SAMPLE'], '000451', 'SBI Current']);
  assert.deepEqual([at.v2.status, at.v2.payees, at.v2.reception_nos, at.v2.utrs], ['Cleared', ['Rent Sample'], ['R-104'], ['UTR900']]);
  assert.equal(at.v3.status, 'Stale');
  assert.deepEqual([at.v4.status, at.v4.closed_on, at.v4.closed_reason], ['Bounced', '2026-12-05', 'Signature differs']);
  assert.equal(await sees('bank_vouchers', { 'Bank Balance': ['View Module'], 'Bank Balance.Reports': ['View'], 'Bank Balance.Receipts': ['View'] }, BANK), null);
});

const fund = (over) => ({ projectId: 'p1', departmentId: 'd1', raisedBy: 'Ravi Sample', raisedById: 'u2', partyName: 'Site Sample', amount: 100, date: '2026-12-01T05:00:00.000Z', status: 'In Progress', stage: 'Head Office', assignees: ['u9'], deadline: india('2026-12-24'), ...over });
const siteFunds = (collection) => ({
  ...NAMES,
  'expenseRequests/e': { requestNo: 'ST/26-27/003', receptionNo: 'R-104', receptionDate: '2026-12-01' },
  [`${collection}/f1`]: fund({ requisitionId: 'SF-1' }),
  [`${collection}/f2`]: fund({ requisitionId: 'SF-2', projectId: 'p2', raisedById: 'u1', assignees: ['u8'] }),
  [`${collection}/f3`]: fund({ requisitionId: 'SF-3', projectId: 'p2', status: 'Completed', stage: 'Completed', expenseRequestNo: 'ST/26-27/003' }),
  'siteFundRequestProjects/a1': { centralProjectId: 'p1', status: 'Active', assignedPersonId: 'u5', altUserId: 'u6', viewerId: 'u7' },
  'siteFundRequestProjects/a2': { centralProjectId: 'p2', status: 'Inactive', assignedPersonId: 'u5' },
});

for (const [id, collection, all] of [
  ['site_fund_requests', 'siteFundRequests', { 'Site Fund Request': ['View Module'], 'Site Fund Request.Requests': ['View All'] }],
  ['site_fund_requisitions', 'requisitions', { 'Site Fund Requisition 2.Requests': ['View All'] }],
]) {
  test(`${id}: where it is, who has it and the expense request it became`, async () => {
    const at = values(await seen(source(id), viewer(all, { userId: 'u3' }), reader(siteFunds(collection))));
    assert.deepEqual(Object.keys(at).sort(), ['f1', 'f2', 'f3']);
    assert.deepEqual([at.f1.request_no, at.f1.step, at.f1.waiting_with, at.f1.days_left, at.f1.raised_by], ['SF-1', 'Head Office', ['Vikram Sample'], -2, 'Ravi Sample']);
    assert.deepEqual([at.f3.open, at.f3.step, at.f3.waiting_with, at.f3.days_left], [false, undefined, undefined, undefined]);
    assert.deepEqual([at.f3.expense_no, at.f3.reception_no, at.f3.reception_date], ['ST/26-27/003', 'R-104', '2026-12-01']);
  });

  test(`${id}: otherwise one's own, and what waits for one`, async () => {
    const docs = siteFunds(collection);
    assert.deepEqual(await sees(id, {}, docs), ['f2'], 'raised by them');
    assert.deepEqual(await sees(id, {}, docs, { userId: 'u9' }), ['f1'], 'waiting with them; not the completed one that still names them');
    assert.deepEqual(await sees(id, {}, docs, { userId: 'u3' }), []);
    // The module and its pages alone show one's own: the register's "My Requests Only" cannot be switched off.
    const module = source(id).module;
    assert.deepEqual(await sees(id, { [module]: ['View Module'], [`${module}.Requests`]: ['View', 'Add'], [`${module}.Reports`]: ['View'] }, docs, { userId: 'u3' }), []);
  });
}

test('site fund requests: a project\'s people see its requests, while the access is active', async () => {
  const docs = siteFunds('siteFundRequests');
  for (const userId of ['u5', 'u6', 'u7']) assert.deepEqual(await sees('site_fund_requests', {}, docs, { userId }), ['f1'], userId);
  assert.deepEqual(await sees('site_fund_requisitions', {}, siteFunds('requisitions'), { userId: 'u5' }), [], 'Project Access is Site Fund Request\'s alone');
  assert.deepEqual(await sees('site_fund_requests', { 'Site Fund Request.Requests': ['View All'] }, docs, { userId: 'u3' }), [], 'the module does not open on View All alone');
});

test('site fund requisitions: the older View All and the summary report open the whole register', async () => {
  const docs = siteFunds('requisitions');
  assert.deepEqual(await sees('site_fund_requisitions', { 'Site Fund Requisition': ['View All'] }, docs, { userId: 'u3' }), ['f1', 'f2', 'f3']);
  assert.deepEqual(await sees('site_fund_requisitions', { 'Site Fund Requisition 2.Reports.Site Fund Summary': ['View'] }, docs, { userId: 'u3' }), ['f1', 'f2', 'f3']);
});

const SITES = {
  'siteAccountProjects/s1': { projectName: 'Hill Site', projectCode: 'HS', enabledForSiteAccount: true, status: 'Active', assignedPersonId: 'u1', assignedPersonName: 'Asha Sample', altUserId: 'u5', viewerId: 'u6' },
  'siteAccountProjects/s2': { projectName: 'River Site', enabledForSiteAccount: true, status: 'Active', assignedPersonId: 'u2' },
  'siteAccountProjects/s3': { projectName: 'Closed Site', enabledForSiteAccount: false, status: 'Active', assignedPersonId: 'u1' },
  'siteAccountPayments/r1': { projectId: 's1', receiptDate: '2026-12-01', receivedAmount: 1000, paymentMode: 'Bank', referenceNo: 'N-1', receivedBy: 'Asha Sample' },
  'siteAccountPayments/r2': { projectId: 's2', receiptDate: '2026-12-02', receivedAmount: 50 },
  'siteAccountPayments/r3': { projectId: 's3', receiptDate: '2026-12-02', receivedAmount: 5 },
  'siteAccountExpenses/x1': { projectId: 's1', expenseDate: '2026-12-03', expenseAmount: 700, expenseCategory: 'Labour Payment', vendorPartyName: 'Crew Sample', billNo: 'B-9', expensedBy: 'Asha Sample' },
  'siteAccountExpenses/x2': { projectId: 's1', expenseDate: '2026-12-10', expenseAmount: 400.5, expenseCategory: 'Accommodation' },
  'siteAccountExpenses/x3': { projectId: 's2', expenseDate: '2026-12-10', expenseAmount: 20 },
  'siteAccountExpenses/x4': { projectId: 's3', expenseDate: '2026-12-10', expenseAmount: 1 },
  'siteAccountExpenses/x5': { projectId: 'gone', projectName: 'Deleted Site', expenseDate: '2026-12-10', expenseAmount: 2 },
};
const SAS = 'Site Account Statement';

test('a site account: received, spent and what is in hand', async () => {
  const at = values(await seen(source('site_account_balances'), viewer({ [`${SAS}.All Projects`]: ['View'] }, { userId: 'u3' }), reader(SITES)));
  assert.deepEqual(Object.keys(at).sort(), ['s1', 's2'], 'only projects enabled for site accounts');
  assert.deepEqual([at.s1.received, at.s1.spent, at.s1.balance, at.s1.last_spent, at.s1.in_charge], [1000, 1100.5, -100.5, '2026-12-10', 'Asha Sample']);
  const spent = values(await seen(source('site_expenses'), viewer({}), reader(SITES)));
  assert.deepEqual([spent.x1.project, spent.x1.category, spent.x1.party, spent.x1.bill_no, spent.x1.amount], ['Hill Site', 'Labour Payment', 'Crew Sample', 'B-9', 700]);
});

test('site accounts: people attached to a site see that site, whatever their pages\' rights', async () => {
  for (const userId of ['u1', 'u5', 'u6']) {
    assert.deepEqual(await sees('site_account_balances', {}, SITES, { userId }), ['s1'], userId);
    assert.deepEqual(await sees('site_expenses', {}, SITES, { userId }), ['x1', 'x2'], `${userId}: not the disabled site`);
    assert.deepEqual(await sees('site_receipts', {}, SITES, { userId }), ['r1'], userId);
  }
  const pages = { [SAS]: ['View Module'], [`${SAS}.Expenses`]: ['View'], [`${SAS}.Payments`]: ['View'], [`${SAS}.Reports`]: ['View'], [`${SAS}.Dashboard`]: ['View'], [`${SAS}.Month Closure`]: ['View'] };
  for (const id of ['site_account_balances', 'site_expenses', 'site_receipts']) assert.deepEqual(await sees(id, pages, SITES, { userId: 'u3' }), [], `${id}: a page's right shows only one's own sites`);
});

test('site accounts: All Projects lifts the limit, on the pages the person may open', async () => {
  const all = { [`${SAS}.All Projects`]: ['View'] };
  const every = ['x1', 'x2', 'x3', 'x4', 'x5'];
  assert.deepEqual(await sees('site_expenses', all, SITES, { userId: 'u3' }), []);
  assert.deepEqual(await sees('site_expenses', { ...all, [`${SAS}.Expenses`]: ['View'] }, SITES, { userId: 'u3' }), every);
  assert.deepEqual(await sees('site_expenses', { ...all, [`${SAS}.Reports`]: ['View'] }, SITES, { userId: 'u3' }), every);
  assert.deepEqual(await sees('site_receipts', { ...all, [`${SAS}.Expenses`]: ['View'] }, SITES, { userId: 'u3' }), []);
  assert.deepEqual(await sees('site_receipts', { ...all, [`${SAS}.Payments`]: ['View'] }, SITES, { userId: 'u3' }), ['r1', 'r2', 'r3']);
});
