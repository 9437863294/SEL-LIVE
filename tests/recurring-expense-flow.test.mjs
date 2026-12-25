/**
 * Paying a recurring bill through Expenses, end to end: the real server code against an in-memory
 * Firestore. Run with the server-module hooks: `npm run test:recurring-payments`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeFirestore } from './helpers/fake-firestore.mjs';

globalThis.__db = new FakeFirestore();
const db = globalThis.__db;
const { sendToExpenses, linkExpenseRequest, unlinkExpenseRequest, syncPayments, sweepExpenses } = await import('../src/lib/recurring-payments-expense-server.ts');
const { applyPayment, reversePayment } = await import('../src/lib/bank-payments.ts');

const actor = { id: 'u1', name: 'Asha Sample' };
const put = (path, data) => { const at = path.lastIndexOf('/'); return db.collection(path.slice(0, at)).doc(path.slice(at + 1)).set(data); };
const read = async (path) => { const at = path.lastIndexOf('/'); return (await db.collection(path.slice(0, at)).doc(path.slice(at + 1)).get()).data(); };
const rows = async (path) => (await db.collection(path).get()).docs.map((item) => ({ id: item.id, ...item.data() }));
const STEPS = [
  { id: '1', name: 'Bill Collection', assignmentType: 'Payment-owner', assignedTo: [], tat: 24, actions: ['Submit Bill'] }, { id: '2', name: 'Bill Verification', actions: ['Verify'] }, { id: '3', name: 'Payment Approval', actions: ['Approve', 'Reject'] },
  { id: '4', name: 'Payment Processing', actions: ['Record Payment', 'Payment Failed'] }, { id: '5', name: 'Receipt & Closure', actions: ['Close'] },
];

async function seed(payment = {}) {
  db._store.clear(); globalThis.__notices = [];
  await put('workflows/recurring-payments-workflow', { steps: STEPS });
  await put('departments/d1', { name: 'Projects' });
  await put('departmentSerialConfigs/d1', { prefix: 'S/PRJ/', format: '', suffix: '', startingIndex: 7 });
  await put('recurringPaymentSettings/default', { organizationId: 'default' });
  await put('recurringPaymentMasters/m1', { title: 'Leased line', departmentId: 'd1', projectId: 'p1', headOfAccount: 'Office', subHeadOfAccount: 'Internet' });
  await put('recurringPaymentVendors/v1', { organizationId: 'default', name: 'Fibre Sample', pan: 'ABCDE1213F' });
  await put('paymentObligations/x', {
    organizationId: 'default', masterId: 'm1', cycleKey: 'default_m1_2026-11', title: 'Leased line — Nov 2026', category: 'Internet', vendorName: 'Fibre Sample', dueDate: '2026-12-10', expectedAmount: 11800, billAmount: 11800,
    taxAmount: 1800, billNumber: 'INV-9', billDate: '2026-11-30', paidAmount: 0, status: 'Approved', workflowStatus: 'Completed', stage: 'Ready to send to Expenses', currentStepId: null, assignees: [], assignedTo: 'owner', ...payment,
  });
}
const receive = async (over = {}) => put('dailyRequisitions/r1', { depNo: 'S/PRJ/0007', receptionNo: 'REC/1', status: 'Pending', netAmount: 11600, tdsAmount: 200, cgstAmount: 900, sgstAmount: 900, ...over });
const pay = async (amount, id, over = {}) => {
  const requisition = await read('dailyRequisitions/r1');
  const ref = { bankPaymentId: id, voucherNo: `BPV/${id}`, lineId: 'l1', amount, mode: 'NEFT', instrumentNo: '', instrumentDate: '2026-12-08', accountId: 'a1', ...over };
  await put(`bankPayments/${id}`, { lines: [{ lineId: 'l1', utrNumber: `UTR${id}` }], transferCopyUrl: 'https://example.com/copy.pdf' });
  await put('bankAccounts/a1', { shortName: 'SNB CC' });
  await db.collection('dailyRequisitions').doc('r1').update(applyPayment(requisition, ref));
};

test('an approved bill becomes one expense request, with its GST split out', async () => {
  await seed();
  const sent = await sendToExpenses(db, 'x', { actor });
  assert.equal(sent.ok, true, sent.reason);
  const [request, ...others] = await rows('expenseRequests');
  assert.equal(others.length, 0);
  assert.equal(request.requestNo, sent.requestNo);
  assert.deepEqual([request.departmentId, request.projectId, request.headOfAccount, request.subHeadOfAccount, request.partyName], ['d1', 'p1', 'Office', 'Internet', 'FIBRE SAMPLE']);
  assert.equal(request.amount, 10000, 'the taxable value, as the Expenses form saves it');
  assert.deepEqual([request.statutory.gstRate, request.statutory.gstAmount, request.statutory.netPayable, request.statutory.invoiceNo], [18, 1800, 11800, 'INV-9']);
  assert.deepEqual(request.source, { module: 'Recurring Payments', recordId: 'x', title: 'Leased line — Nov 2026' });
  const payment = await read('paymentObligations/x');
  assert.deepEqual([payment.status, payment.stage, payment.expenseRequestNo, payment.expense.state, payment.expense.open], ['Payment Processing', 'With Expenses', sent.requestNo, 'sent', true]);
  // Pressed twice, or automation at the same moment: still one request.
  assert.equal((await sendToExpenses(db, 'x', { actor })).already, true);
  assert.equal((await sweepExpenses(db)).raised, 0);
  assert.equal((await rows('expenseRequests')).length, 1);
  assert.equal((await read('departmentSerialConfigs/d1')).startingIndex, 8);
});

test('the payment follows its requisition to paid without anybody touching it here', async () => {
  await seed();
  const { requestNo } = await sendToExpenses(db, 'x', { actor });
  assert.equal((await syncPayments(db, { requestNos: [requestNo] })).changed, 0, 'nothing has happened yet');
  await receive({ depNo: requestNo, status: 'Received for Payment' });
  await syncPayments(db, { requestNos: [requestNo] });
  let payment = await read('paymentObligations/x');
  assert.deepEqual([payment.status, payment.stage, payment.expense.receptionNo, payment.outstandingAmount], ['Payment Processing', 'Awaiting payment', 'REC/1', 11800]);

  await pay(5000, 'b1');
  await syncPayments(db, { requestNos: [requestNo] });
  payment = await read('paymentObligations/x');
  assert.deepEqual([payment.status, payment.paidAmount, payment.outstandingAmount], ['Partially Paid', 5000, 6600]);

  await pay(6600, 'b2', { instrumentDate: '2026-12-09' });
  const done = await syncPayments(db, { requestNos: [requestNo] });
  payment = await read('paymentObligations/x');
  assert.equal(done.paid, 1);
  assert.deepEqual([payment.status, payment.paidAmount, payment.settledAmount, payment.outstandingAmount, payment.tdsAmount, payment.paymentDate, payment.transactionReference], ['Paid', 11600, 11800, 0, 200, '2026-12-09', 'UTRb2']);
  assert.equal(payment.expense.open, false);
  assert.equal(payment.expense.difference, undefined, 'bill 11,800 = paid 11,600 + TDS 200');
  const transactions = await rows('paymentObligations/x/transactions');
  assert.deepEqual(transactions.map((item) => [item.amount, item.mode, item.bankAccount, item.transactionReference, item.tdsAmount, item.source]), [[5000, 'NEFT', 'SNB CC', 'UTRb1', 200, 'Bank Balance'], [6600, 'NEFT', 'SNB CC', 'UTRb2', 0, 'Bank Balance']]);
  assert.deepEqual(globalThis.__notices.map((notice) => [notice.title.split(':')[0], notice.userIds[0]]), [['Part paid', 'owner'], ['Paid', 'owner']]);
  // Read again: nothing to write, nobody told twice.
  assert.equal((await syncPayments(db, { paymentIds: ['x'] })).changed, 0);
  assert.equal(globalThis.__notices.length, 2);
});

test('a bounced cheque takes the payment back, and the daily look finds it unprompted', async () => {
  await seed();
  const { requestNo } = await sendToExpenses(db, 'x', { actor });
  await receive({ depNo: requestNo, status: 'Received for Payment' });
  await pay(11600, 'b1', { mode: 'Cheque', instrumentNo: '000123', instrumentDate: new Date().toISOString().slice(0, 10) });
  await sweepExpenses(db);
  assert.equal((await read('paymentObligations/x')).status, 'Paid');
  await db.collection('dailyRequisitions').doc('r1').update(reversePayment(await read('dailyRequisitions/r1'), 'b1', 'l1'));
  assert.equal((await sweepExpenses(db)).changed, 0, 'a paid one is not read on every tick');
  await sweepExpenses(db, { full: true });
  const payment = await read('paymentObligations/x');
  assert.deepEqual([payment.status, payment.paidAmount, payment.outstandingAmount, payment.paymentDate, payment.expense.open], ['Payment Processing', 0, 11800, '', true]);
  assert.equal((await rows('paymentObligations/x/transactions'))[0].reversed, true, 'kept, but out of every total');
});

test('marked paid by hand in Daily Requisition counts as paid', async () => {
  await seed();
  const { requestNo } = await sendToExpenses(db, 'x', { actor });
  await receive({ depNo: requestNo, status: 'Paid', paidAmount: 11600, manualPaid: true, paidAt: '2026-12-07T20:30:00.000Z' });
  await syncPayments(db, { paymentIds: ['x'] });
  const payment = await read('paymentObligations/x');
  assert.deepEqual([payment.status, payment.expense.manualPaid, payment.paymentDate], ['Paid', true, '2026-12-08'], 'the day in India, not UTC');
});

test('a cancelled requisition comes back, and sending again reuses its request', async () => {
  await seed();
  const { requestNo } = await sendToExpenses(db, 'x', { actor });
  await receive({ depNo: requestNo, status: 'Cancelled' });
  await syncPayments(db, { requestNos: [requestNo] });
  let payment = await read('paymentObligations/x');
  assert.deepEqual([payment.status, payment.expense.state, payment.expense.open], ['Payment Failed', 'cancelled', true]);
  await db.collection('paymentObligations').doc('x').update({ billAmount: 9440, taxAmount: 1440 });
  const again = await sendToExpenses(db, 'x', { actor });
  assert.deepEqual([again.ok, again.requestNo], [true, requestNo]);
  const requests = await rows('expenseRequests');
  assert.deepEqual([requests.length, requests[0].amount], [1, 8000], 'a second request could be paid as well');
  // Received again under a new requisition: the live one speaks for it.
  await put('dailyRequisitions/r2', { depNo: requestNo, receptionNo: 'REC/2', status: 'Received', netAmount: 9440 });
  await syncPayments(db, { requestNos: [requestNo] });
  payment = await read('paymentObligations/x');
  assert.deepEqual([payment.status, payment.expense.state, payment.expense.receptionNo], ['Payment Processing', 'sent', 'REC/2']);
});

test('what is missing is said on the payment, and typed details fill it', async () => {
  await seed();
  await put('recurringPaymentMasters/m1', { title: 'Leased line', departmentId: 'd1' });
  const held = await sweepExpenses(db);
  assert.deepEqual([held.raised, held.held], [0, 1]);
  let payment = await read('paymentObligations/x');
  assert.equal(payment.status, 'Approved');
  assert.equal(payment.expense.problem, 'Not known: project, head of account, sub-head of account.');
  assert.equal((await rows('expenseRequests')).length, 0);
  const sent = await sendToExpenses(db, 'x', { actor, details: { projectId: 'p2', headOfAccount: 'Office', subHeadOfAccount: 'Rent' } });
  assert.equal(sent.ok, true, sent.reason);
  payment = await read('paymentObligations/x');
  assert.equal(payment.expense.problem, undefined);
});

test('the heads come as a pair from one place: master, then category, then the settings', async () => {
  await seed({ masterId: '', projectId: 'p1', departmentId: 'd1' });
  await put('recurringPaymentSettings/default', { expense: { headOfAccount: 'General', subHeadOfAccount: 'Other', categoryHeads: [{ category: 'internet', headOfAccount: 'Office', subHeadOfAccount: 'Broadband' }] } });
  await sendToExpenses(db, 'x', { actor });
  const [request] = await rows('expenseRequests');
  assert.deepEqual([request.headOfAccount, request.subHeadOfAccount], ['Office', 'Broadband']);
});

test('a bill already on a request in Expenses is held, and can be linked instead', async () => {
  await seed();
  await put('expenseRequests/e9', { requestNo: 'S/PRJ/0003', partyName: 'FIBRE SAMPLE', departmentId: 'd1', generatedByDepartment: 'Projects', statutory: { invoiceNo: 'inv 9' }, createdAt: '2026-12-01T05:00:00.000Z' });
  const held = await sendToExpenses(db, 'x', { actor });
  assert.deepEqual([held.ok, held.duplicateOf], [false, 'S/PRJ/0003']);
  await put('dailyRequisitions/r1', { depNo: 'S/PRJ/0003', receptionNo: 'REC/3', status: 'Paid', netAmount: 11800, paidAmount: 11800, manualPaid: true, paidAt: '2026-12-05' });
  const linked = await linkExpenseRequest(db, 'x', 's/prj/0003', actor);
  assert.equal(linked.ok, true, linked.reason);
  assert.equal((await read('paymentObligations/x')).status, 'Paid', 'read back at once');
  await put('paymentObligations/y', { ...(await read('paymentObligations/x')), status: 'Approved', expense: { state: 'to-send', open: false }, expenseRequestNo: '' });
  assert.match((await linkExpenseRequest(db, 'y', 'S/PRJ/0003', actor)).reason, /already linked/);
  assert.match((await unlinkExpenseRequest(db, 'x', actor)).reason, /already been paid/);
});

test('a duplicate whose requisition was cancelled does not count, and "off" asks nothing', async () => {
  await seed();
  await put('expenseRequests/e9', { requestNo: 'S/PRJ/0003', partyName: 'FIBRE SAMPLE', statutory: { invoiceNo: 'INV-9' } });
  await put('dailyRequisitions/r9', { depNo: 'S/PRJ/0003', status: 'Cancelled' });
  assert.equal((await sendToExpenses(db, 'x', { actor })).ok, true);
  await seed();
  await put('expenseRequests/e9', { requestNo: 'S/PRJ/0003', partyName: 'FIBRE SAMPLE', statutory: { invoiceNo: 'INV-9' } });
  await put('expensesSettings/module-config', { data: { duplicateBillCheck: 'off' } });
  assert.equal((await sendToExpenses(db, 'x', { actor })).ok, true);
});

test('payments caught at the old payment steps wait for a person; paid ones are finished', async () => {
  await seed({ status: 'Payment Processing', workflowStatus: 'In Progress', currentStepId: '4', assignees: ['u1'], paidAmount: 1800, settledAmount: 1800 });
  await put('paymentObligations/done', { organizationId: 'default', title: 'Rent', status: 'Paid', workflowStatus: 'In Progress', currentStepId: '5', assignees: ['u1'], dueDate: '2026-12-01' });
  await put('paymentObligations/bill', { organizationId: 'default', title: 'Water', status: 'Under Verification', workflowStatus: 'In Progress', currentStepId: '2', assignees: ['u1'], dueDate: '2026-12-01' });
  const swept = await sweepExpenses(db, { full: true });
  assert.equal(swept.raised, 0, 'somebody may have raised it in Expenses already');
  assert.deepEqual([(await read('paymentObligations/done')).workflowStatus, (await read('paymentObligations/done')).assignees.length], ['Completed', 0]);
  assert.equal((await read('paymentObligations/bill')).currentStepId, '2', 'a bill still being checked is left alone');
  assert.match((await sendToExpenses(db, 'bill', { actor })).reason, /still in the workflow/);
  const sent = await sendToExpenses(db, 'x', { actor });
  assert.equal(sent.ok, true, sent.reason);
  const [request] = await rows('expenseRequests');
  assert.deepEqual([request.amount, request.statutory.gstAmount], [10000, 0], 'only the balance, with no share of GST guessed');
  await receive({ depNo: sent.requestNo, status: 'Paid', netAmount: 10000, paidAmount: 10000, tdsAmount: 0, cgstAmount: 0, sgstAmount: 0 });
  await syncPayments(db, { paymentIds: ['x'] });
  const payment = await read('paymentObligations/x');
  assert.deepEqual([payment.status, payment.paidAmount, payment.outstandingAmount], ['Paid', 11800, 0], 'what was recorded by hand before still counts');
});

test('switched off, nothing is raised until somebody sends it', async () => {
  await seed();
  await put('recurringPaymentSettings/default', { expense: { autoSend: false } });
  assert.equal((await sweepExpenses(db)).raised, 0);
  assert.equal((await sendToExpenses(db, 'x', { actor })).ok, true);
});

test('a request deleted in Expenses is reported, not waited for', async () => {
  await seed();
  const { requestNo } = await sendToExpenses(db, 'x', { actor });
  db._store.delete(`expenseRequests/${(await rows('expenseRequests'))[0].id}`);
  await syncPayments(db, { requestNos: [requestNo] });
  const payment = await read('paymentObligations/x');
  assert.deepEqual([payment.expense.state, payment.expense.problem], ['cancelled', `Request ${requestNo} is no longer in Expenses.`]);
  const again = await sendToExpenses(db, 'x', { actor });
  assert.equal(again.ok, true, again.reason);
  assert.notEqual(again.requestNo, requestNo);
});

test('with no workflow saved, a bill still being collected is not taken for finished', async () => {
  await seed({ status: 'Awaiting Bill', workflowStatus: 'In Progress', currentStepId: '1', assignees: ['u1'] });
  db._store.delete('workflows/recurring-payments-workflow');
  assert.match((await sendToExpenses(db, 'x', { actor })).reason, /still in the workflow/);
  assert.equal((await rows('expenseRequests')).length, 0);
});

test('the old payment steps are recognised after the workflow was saved without them', async () => {
  await seed({ status: 'Paid', workflowStatus: 'In Progress', currentStepId: '5', assignees: ['u1'] });
  await put('workflows/recurring-payments-workflow', { steps: STEPS.slice(0, 3) });
  await sweepExpenses(db, { full: true });
  assert.deepEqual([(await read('paymentObligations/x')).workflowStatus, (await read('paymentObligations/x')).currentStepId], ['Completed', null]);
});

test('a request raised by the old action is followed, never raised again', async () => {
  const request = { requestNo: 'S/PRJ/0002', partyName: 'SOMEBODY ELSE', departmentId: 'd1', generatedByDepartment: 'Projects' };
  await seed({ expenseRequestNo: 'S/PRJ/0002', billNumber: '' });
  await put('expenseRequests/e2', request);
  assert.equal((await sweepExpenses(db)).raised, 1);
  assert.equal((await rows('expenseRequests')).length, 1);
  assert.deepEqual([(await read('paymentObligations/x')).expense.requestNo, (await read('paymentObligations/x')).expense.state], ['S/PRJ/0002', 'sent']);
  // Still at the removed step: the daily look picks its number up.
  await seed({ expenseRequestNo: 'S/PRJ/0002', status: 'Payment Processing', workflowStatus: 'In Progress', currentStepId: '4', assignees: ['u1'] });
  await put('expenseRequests/e2', request);
  await sweepExpenses(db, { full: true });
  assert.equal((await read('paymentObligations/x')).expense.requestNo, 'S/PRJ/0002');
  // Its request was deleted since: only then is a new one raised.
  await seed({ expenseRequestNo: 'S/PRJ/0002' });
  assert.equal((await sendToExpenses(db, 'x', { actor })).requestNo, 'S/PRJ/0007');
});

test('the real daily run starts new bills and leaves finished ones alone', async () => {
  await seed({ expense: { state: 'sent', open: true, requestNo: 'S/PRJ/0007' }, expenseRequestNo: 'S/PRJ/0007', status: 'Payment Processing' });
  await put('recurringPaymentSettings/default', { organizationId: 'default', automation: { runTime: '00:00' }, expense: { autoSend: false }, notifications: { inApp: false, push: false } });
  await put('expenseRequests/e7', { requestNo: 'S/PRJ/0007', departmentId: 'd1' });
  const base = { organizationId: 'default', dueDate: '2099-01-10', assignedTo: 'owner', currentStepId: null, assignees: [], billAmount: 500, expectedAmount: 500 };
  await put('paymentObligations/new', { ...base, title: 'New', status: 'Scheduled', workflowStatus: 'Scheduled' });
  await put('paymentObligations/approved', { ...base, title: 'Approved', status: 'Approved', workflowStatus: 'Completed' });
  await put('paymentObligations/failed', { ...base, title: 'Cancelled there', status: 'Payment Failed', workflowStatus: 'Completed', expense: { state: 'cancelled', open: true, requestNo: 'S/PRJ/0008' }, expenseRequestNo: 'S/PRJ/0008' });
  await put('dailyRequisitions/r8', { depNo: 'S/PRJ/0008', status: 'Cancelled', netAmount: 500 });
  await put('paymentObligations/draft', { ...base, title: 'Draft', status: 'Draft', workflowStatus: 'Scheduled' });
  const { GET } = await import('../src/app/api/recurring-payments/generate/route.ts');
  const answer = await (await GET(new Request('http://localhost/api/recurring-payments/generate'))).json();
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.ran[0]?.result.workflowTriggered, 1, `only the new one: ${JSON.stringify(answer)}`);
  const at = async (id) => { const payment = await read(`paymentObligations/${id}`); return [payment.status, payment.currentStepId]; };
  assert.deepEqual(await at('new'), ['Awaiting Bill', '1']);
  assert.deepEqual(await at('approved'), ['Approved', null]);
  assert.deepEqual(await at('x'), ['Payment Processing', null], 'already with Expenses');
  assert.deepEqual(await at('failed'), ['Payment Failed', null]);
  assert.deepEqual(await at('draft'), ['Draft', null]);
});

/** Sent, then cancelled in Daily Requisition. */
async function cancelledThere() {
  await seed();
  const { requestNo } = await sendToExpenses(db, 'x', { actor });
  await receive({ depNo: requestNo, status: 'Cancelled' });
  await syncPayments(db, { requestNos: [requestNo] });
  globalThis.__notices = [];
  return requestNo;
}
const change = (fields) => db.collection('paymentObligations').doc('x').update(fields);

test('what is decided here after a cancellation there is not undone by the next look', async () => {
  await cancelledThere();
  await change({ status: 'Under Verification', workflowStatus: 'In Progress', currentStepId: '2', stage: 'Bill Verification', assignees: ['u1'] });
  await sweepExpenses(db, { full: true });
  let payment = await read('paymentObligations/x');
  assert.deepEqual([payment.status, payment.currentStepId, payment.assignees], ['Under Verification', '2', ['u1']], 'reopened stays reopened');
  await change({ status: 'Cancelled', workflowStatus: 'Completed', currentStepId: null, assignees: [] });
  await sweepExpenses(db, { full: true });
  assert.equal((await read('paymentObligations/x')).status, 'Cancelled', 'cancelled stays cancelled');
});

test('a bill cancelled here whose request is taken up again warns its owner once, and money paid wins', async () => {
  const requestNo = await cancelledThere();
  await change({ status: 'Cancelled', workflowStatus: 'Completed' });
  await put('dailyRequisitions/r2', { depNo: requestNo, receptionNo: 'REC/2', status: 'Received for Payment', netAmount: 11800 });
  await sweepExpenses(db);
  await sweepExpenses(db);
  assert.equal((await read('paymentObligations/x')).status, 'Cancelled');
  assert.deepEqual(globalThis.__notices.map((notice) => notice.title), ['Request taken up again: Leased line — Nov 2026']);
  await put('dailyRequisitions/r2', { depNo: requestNo, receptionNo: 'REC/2', status: 'Paid', netAmount: 11800, paidAmount: 11800, manualPaid: true, paidAt: '2026-12-08' });
  await sweepExpenses(db);
  assert.equal((await read('paymentObligations/x')).status, 'Paid', 'the money has gone: saying cancelled would be false');
});

test('corrected and approved again, it goes by itself on the same request', async () => {
  const requestNo = await cancelledThere();
  await change({ status: 'Approved', workflowStatus: 'Completed', currentStepId: null, billAmount: 5900, taxAmount: 900 });
  assert.equal((await sweepExpenses(db)).raised, 1);
  const requests = await rows('expenseRequests');
  assert.deepEqual([requests.length, requests[0].requestNo, requests[0].amount], [1, requestNo, 5000]);
});

test('a request unlinked by a person is not replaced by automation', async () => {
  await seed({ billNumber: '' });
  await put('expenseRequests/e9', { requestNo: 'S/PRJ/0003', partyName: 'FIBRE SAMPLE', departmentId: 'd1' });
  assert.equal((await linkExpenseRequest(db, 'x', 'S/PRJ/0003', actor)).ok, true);
  assert.equal((await unlinkExpenseRequest(db, 'x', actor)).ok, true);
  assert.equal((await sweepExpenses(db)).raised, 0);
  assert.equal((await rows('expenseRequests')).length, 1);
  const sent = await sendToExpenses(db, 'x', { actor });
  assert.equal(sent.ok, true, sent.reason);
  assert.equal((await read('paymentObligations/x')).expense.waitsForPerson, undefined);
});
