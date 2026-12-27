/**
 * Bill Tracking's server flows, run on an in-memory database: what each rule of the 2026-12-27 review
 * does to the stored bills, receipts and releases, and to the figures the pages are given.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { FakeFirestore } from './helpers/fake-firestore.mjs';

const { createBill, updateBill, deleteBill, applyWorkflowAction, bulkUpdate } = await import('../src/lib/bill-tracking/server/bills.ts');
const { recordCertification } = await import('../src/lib/bill-tracking/server/certification.ts');
const { allocateHeld, changeCollectionStatus, createCollection } = await import('../src/lib/bill-tracking/server/collections.ts');
const { addFollowUp, addRetentionRelease, updateCommitment } = await import('../src/lib/bill-tracking/server/records.ts');
const { billDetail, dashboard, listBills, listCollections, report } = await import('../src/lib/bill-tracking/server/queries.ts');
const { invalidateConfig } = await import('../src/lib/bill-tracking/server/store.ts');
const { resolveBtAccess } = await import('../src/lib/bill-tracking/access.ts');
const { DEFAULT_BILL_TYPES, DEFAULT_CONFIG } = await import('../src/lib/bill-tracking/defaults.ts');
const { isoWeekOf } = await import('../src/lib/bill-tracking/calculations.ts');
const S = await import('../src/lib/bill-tracking/schemas.ts');

const ALL = { 'Bill Tracking': ['View Module'], 'Bill Tracking.All Projects': ['View'], ...Object.fromEntries(['Dashboard', 'Bills', 'Collections', 'Retention', 'Follow-ups', 'Targets', 'Reports', 'Settings'].map((name) => [`Bill Tracking.${name}`, ['View', 'Add', 'Edit', 'Submit', 'Delete', 'Verify', 'Approve', 'Raise', 'Override Status', 'Edit After Approval', 'Certify', 'Cancel', 'Hold Unallocated', 'Manage', 'Close Month']])) };
const TODAY = '2026-12-27';
const FULLY = { certificationBeforeReceipt: { enabled: false, transactionTypes: [], exemptImported: true } };
const TYPE = DEFAULT_BILL_TYPES.find((type) => type.name === 'ERECTION').id;
const RETENTION = DEFAULT_BILL_TYPES.find((type) => type.name === 'SUPPLY-10%').id;

/** A company with two projects, and a person holding these rights. */
function world(settings = {}, { permissions = ALL, projectIds = [], today = TODAY } = {}) {
  const db = new FakeFirestore();
  globalThis.__db = db;
  invalidateConfig('org');
  const config = structuredClone(DEFAULT_CONFIG);
  Object.assign(config.settings, FULLY, settings);
  db.seed('billTrackingConfig', 'org', config);
  for (const id of ['p1', 'p2']) db.seed('projects', id, { projectName: `Project ${id}`, clientId: 'c1', clientName: 'Sample Client' });
  db.seed('clients', 'c1', { name: 'Sample Client' });
  db.seed('users', 'u1', { name: 'Asha Sample' });
  const as = (rights, granted = []) => {
    const access = resolveBtAccess(rights, granted);
    const refuse = (text) => Object.assign(new Error(text), { status: 403 });
    return {
      userId: 'u1', userName: 'Asha Sample', userEmail: 'asha@example.com', organizationId: 'org', workflowOnly: false, today, ...access,
      require: (resource, action, projectId) => { if (!access.can(resource, action, projectId)) throw refuse(`${action} on ${resource} is required`); },
      requireProject: (projectId) => { if (!access.inScope(projectId)) throw refuse('outside'); },
    };
  };
  const set = (patch) => { const stored = db.read('billTrackingConfig', 'org'); Object.assign(stored.settings, patch); db.seed('billTrackingConfig', 'org', stored); invalidateConfig('org'); };
  return { db, context: as(permissions, projectIds), as, set, bill: (id) => ({ ...db.read('billTrackingBills', id), id }), all: async (name) => (await db.collection(name).get()).docs.map((doc) => ({ ...doc.data(), id: doc.id })) };
}
const billInput = (over = {}) => S.billInputSchema.parse({ transactionType: 'invoice', billDate: '2026-12-01', projectId: 'p1', billTypeId: TYPE, taxableAmount: 100000, gstType: 'none', ...over });
const receiptInput = (over) => S.collectionInputSchema.parse({ receiptDate: '2026-12-10', verifyNow: true, ...over });
const kept = (percentage, id = 'r') => [{ id, deductionTypeId: 'dt-ret-inv', percentage }];
const query = (over) => new URLSearchParams(over);

/** Takes a bill to Bill raised, as its steps would. */
const raise = (w, id) => w.db.collection('billTrackingBills').doc(id).update({ workflowStatus: 'raised' });
async function raised(w, over) {
  const { id } = await createBill(w.context, billInput(over));
  await raise(w, id);
  return id;
}
/** The warnings (or stops) a save is refused with. */
async function refusedFor(save) {
  try {
    await save();
  } catch (error) {
    return [error.status, ...(error.details?.warnings ?? error.details?.stops ?? []).map((finding) => finding.check)];
  }
  return ['saved'];
}

/* ── what counts as billed and owed ── */

test('a bill not yet raised is shown apart: not outstanding, not overdue, not awaiting certification', async () => {
  const w = world();
  await raised(w, { taxableAmount: 100000, billDate: '2026-09-01' });
  const draft = await createBill(w.context, billInput({ taxableAmount: 700000, billDate: '2026-09-01' }));
  const data = await dashboard(w.context, query({ fy: '2026-27' }));
  assert.equal(data.kpis.outstanding, 100000);
  assert.equal(data.kpis.overdue, 100000);
  assert.equal(data.kpis.gross, 100000);
  assert.deepEqual(data.unraised, { count: 1, net: 700000 });
  assert.equal(data.certification.awaiting, 1);
  const register = await listBills(w.context, query({ fy: '2026-27' }));
  assert.equal(register.total, 2, 'the register still lists it');
  assert.deepEqual([register.totals.outstanding, register.totals.unraisedCount, register.totals.unraisedNet], [100000, 1, 700000]);
  assert.equal((await listBills(w.context, query({ fy: '2026-27', raised: '0' }))).rows[0].id, draft.id);
  assert.equal((await listBills(w.context, query({ fy: '2026-27', open: '1' }))).total, 1);
});

test('Settings can count them; a certified, part-paid or numbered note counts whatever its step', async () => {
  const w = world();
  const { id } = await createBill(w.context, billInput());
  assert.equal((await dashboard(w.context, query({ fy: 'all' }))).kpis.outstanding, 0);
  w.set({ countUnraised: true });
  assert.equal((await dashboard(w.context, query({ fy: 'all' }))).kpis.outstanding, 100000);
  w.set({ countUnraised: false });
  await createCollection(w.context, receiptInput({ amount: 40000, allocations: [{ billId: id, amount: 40000 }] }));
  assert.equal((await dashboard(w.context, query({ fy: 'all' }))).kpis.outstanding, 60000, 'money came in on it, so it was raised');
  await createBill(w.context, billInput({ transactionType: 'credit_note', againstBillId: id, taxableAmount: -10000, gstInvoiceNumber: 'CN-1' }));
  assert.equal((await dashboard(w.context, query({ fy: 'all' }))).kpis.outstanding, 50000);
});

test('what is owed, what came in and the retention held reach past the year chosen', async () => {
  const w = world();
  const old = await raised(w, { billDate: '2026-02-10', taxableAmount: 1000000, deductions: kept(10) });
  await raised(w, { billDate: '2026-12-01', taxableAmount: 100000, deductions: kept(10) });
  await createCollection(w.context, receiptInput({ receiptDate: '2026-12-10', amount: 500000, allocations: [{ billId: old, amount: 500000 }] }));
  await addRetentionRelease(w.context, S.retentionReleaseSchema.parse({ projectId: 'p1', againstBillId: old, releaseDate: '2026-12-11', amount: 60000 }));
  const { kpis, monthly, targets } = await dashboard(w.context, query({ fy: '2026-27' }));
  assert.equal(kpis.gross, 100000, 'billed: the year');
  assert.equal(kpis.outstanding, 490000, 'owed: 4,00,000 of last year and 90,000 of this');
  assert.equal(kpis.collectionThisMonth, 500000);
  assert.equal(monthly.find((point) => point.month === '2026-12').collection, 500000);
  assert.equal(targets.find((row) => row.week === isoWeekOf('2026-12-10')).actual, 500000);
  assert.deepEqual([kpis.retentionReleased, kpis.retentionBalance], [60000, 50000]);
  for (const fy of ['2025-26', '2026-27', 'all']) {
    const { totals } = await report(w.context, 'retention', query({ fy }), ['Retention', 'View']);
    assert.deepEqual([totals.deducted, totals.released, totals.balance], [110000, 60000, 50000], `the same balance whatever year is chosen (${fy})`);
  }
  w.set({ balancesAllYears: false });
  assert.equal((await dashboard(w.context, query({ fy: '2026-27' }))).kpis.outstanding, 90000, 'unless Settings has the balances follow the year');
});

test('as on an earlier date, the tiles, the lists and the ageing report agree', async () => {
  const w = world();
  const a = await raised(w, { billDate: '2026-04-20', taxableAmount: 1000000 });
  await raised(w, { billDate: '2026-05-20', taxableAmount: 500000 });
  await raised(w, { billDate: '2026-11-05', taxableAmount: 300000 });
  await createCollection(w.context, receiptInput({ receiptDate: '2026-10-05', amount: 1000000, allocations: [{ billId: a, amount: 1000000 }] }));
  const on = { fy: '2026-27', asOf: '2026-08-31' };
  const data = await dashboard(w.context, query(on));
  assert.equal(data.kpis.outstanding, 1500000);
  assert.equal(data.ageing.grandTotal, 1500000);
  const list = await listBills(w.context, query({ ...on, open: '1', ageing: '91–180' }));
  assert.deepEqual([list.total, list.totals.outstanding], [2, 1500000]);
});

test('forecast: money already due is counted apart, not as expected this month', async () => {
  const w = world();
  const { id } = await createBill(w.context, billInput({ billDate: '2026-10-01', dueDate: '2026-12-05', taxableAmount: 700000 }));
  await raise(w, id);
  const { windows } = await report(w.context, 'forecast', query({ fy: 'all' }));
  const at = Object.fromEntries(windows.map((window) => [window.key, window.amount]));
  assert.deepEqual([at.overdue, at.thisMonth], [700000, 0]);
});

test('a ledger starts from what was owed before, and ends at what is owed', async () => {
  const w = world();
  await raised(w, { billDate: '2026-02-10', taxableAmount: 400000 });
  await raised(w, { billDate: '2026-06-10', taxableAmount: 100000 });
  const ledger = await report(w.context, 'project-ledger', query({ fy: '2026-27', project: 'p1' }));
  assert.deepEqual([ledger.opening, ledger.lines.length, ledger.debit, ledger.closing], [400000, 1, 100000, 500000]);
});

/* ── who sees what ── */

test('a grant for one project opens the module for that project and nothing else', async () => {
  const w = world();
  await raised(w, { projectId: 'p1' });
  const other = await raised(w, { projectId: 'p2' });
  const site = w.as({ 'Bill Tracking.p1': ['View Module'], 'Bill Tracking.Bills.p1': ['View'], 'Bill Tracking.Dashboard.p1': ['View'] }, ['p1', 'p2']);
  assert.equal(site.hasModule, true);
  assert.deepEqual((await listBills(site, query({ fy: 'all' }))).rows.map((bill) => bill.projectId), ['p1']);
  assert.equal((await dashboard(site, query({ fy: 'all' }))).kpis.outstanding, 100000);
  await assert.rejects(() => billDetail(site, other), /required/);
  assert.equal(site.can('Settings', 'Manage'), false);
  assert.equal(w.as({ 'Bill Tracking.Settings.p1': ['Manage'] }, ['p1']).can('Settings', 'Manage'), false, 'Settings belong to the whole module');
  assert.equal(w.as({}, ['p1']).hasModule, false);
});

test('a receipt paying two projects shows each its own part only', async () => {
  const w = world();
  const a = await raised(w, { projectId: 'p1' });
  const b = await raised(w, { projectId: 'p2', taxableAmount: 900000 });
  await createCollection(w.context, receiptInput({ amount: 950000, allocations: [{ billId: a, amount: 50000 }, { billId: b, amount: 900000 }] }));
  const site = w.as({ 'Bill Tracking': ['View Module'], 'Bill Tracking.Bills': ['View'], 'Bill Tracking.Collections': ['View'] }, ['p1']);
  const seen = await listCollections(site, query({ fy: 'all' }));
  assert.deepEqual([seen.totals.verified, seen.rows[0].amount, seen.rows[0].partOf, seen.rows[0].allocations.length], [50000, 50000, 1, 1]);
  assert.equal((await billDetail(site, a)).collections[0].allocations.length, 1);
  assert.equal((await listCollections(w.context, query({ fy: 'all', project: 'p2' }))).totals.verified, 900000, 'filtered by project, the same');
  assert.equal((await listCollections(w.context, query({ fy: 'all' }))).totals.verified, 950000);
});

/* ── receipts ── */

test('the same UTR warns once, then saves when accepted; a cancelled receipt frees it', async () => {
  const w = world();
  const id = await raised(w);
  const save = (over = {}) => createCollection(w.context, receiptInput({ amount: 1000, allocations: [{ billId: id, amount: 1000 }], utrNumber: 'SBIN 001', ...over }));
  const first = await save();
  assert.deepEqual(await refusedFor(() => save({ utrNumber: 'sbin001' })), [409, 'duplicateReceipt']);
  await changeCollectionStatus(w.context, first.id, 'cancel', 'typed twice');
  await save({ utrNumber: 'sbin001' });
  await save({ acknowledged: ['duplicateReceipt'] });
  w.set({ checks: { duplicateReceipt: 'stop' } });
  assert.deepEqual(await refusedFor(() => save({ acknowledged: ['duplicateReceipt'] })), [409, 'duplicateReceipt'], 'a stop cannot be accepted');
  w.set({ checks: { duplicateReceipt: 'off' } });
  await save();
});

test('a save sent twice is one receipt, and one bill', async () => {
  const w = world();
  const input = billInput({ requestId: 'request-0001' });
  const one = await createBill(w.context, input);
  assert.deepEqual(await createBill(w.context, input), one);
  assert.equal((await w.all('billTrackingBills')).length, 1);
  await raise(w, one.id);
  const receipt = receiptInput({ amount: 1000, allocations: [{ billId: one.id, amount: 1000 }], requestId: 'request-0002' });
  await createCollection(w.context, receipt);
  await createCollection(w.context, receipt);
  assert.equal(w.bill(one.id).totalReceived, 1000);
});

test('a receipt dated after today is refused, and an impossible date is no date', async () => {
  const w = world();
  const id = await raised(w);
  assert.deepEqual(await refusedFor(() => createCollection(w.context, receiptInput({ receiptDate: '2027-01-02', amount: 10, allocations: [{ billId: id, amount: 10 }] }))), [409, 'receiptInFuture']);
  for (const billDate of ['2026-02-31', '0026-12-01', '2206-12-01']) assert.equal(S.billInputSchema.safeParse({ transactionType: 'invoice', billDate, projectId: 'p1', billTypeId: TYPE, taxableAmount: 1 }).success, false, billDate);
});

test('an invoice covered by its credit note is settled by a receipt of nothing', async () => {
  const w = world();
  const invoice = await raised(w, { gstInvoiceNumber: 'INV-1' });
  const { id: credit } = await createBill(w.context, billInput({ transactionType: 'credit_note', againstBillId: invoice, taxableAmount: -100000, gstInvoiceNumber: 'CN-1' }));
  await createCollection(w.context, receiptInput({ amount: 0, paymentMode: 'ADJUSTMENT', allocations: [{ billId: invoice, amount: 100000 }, { billId: credit, amount: -100000 }] }));
  assert.deepEqual([w.bill(invoice).outstandingAmount, w.bill(credit).outstandingAmount, w.bill(invoice).paymentStatus], [0, 0, 'received']);
  assert.equal((await w.all('bankExpenses')).length, 0);
  const other = await raised(w);
  await assert.rejects(() => createCollection(w.context, receiptInput({ amount: 0, allocations: [{ billId: other, amount: 5 }] })), /Enter the amount received/);
});

test('money held on a receipt can be put to bills later, and no more than is held', async () => {
  const w = world();
  const a = await raised(w);
  const b = await raised(w);
  const { id } = await createCollection(w.context, receiptInput({ amount: 150000, allocations: [{ billId: a, amount: 60000 }], allowUnallocated: true }));
  await assert.rejects(() => allocateHeld(w.context, id, [{ billId: b, amount: 95000 }]), /more than/);
  assert.deepEqual(await allocateHeld(w.context, id, [{ billId: a, amount: 40000 }, { billId: b, amount: 30000 }]), { unallocated: 20000 });
  assert.deepEqual([w.bill(a).totalReceived, w.bill(a).collections.length, w.bill(b).totalReceived], [100000, 1, 30000]);
  const receipt = w.db.read('billTrackingCollections', id);
  assert.deepEqual([receipt.allocatedAmount, receipt.unallocatedAmount, receipt.billIds.length], [130000, 20000, 2]);
  await changeCollectionStatus(w.context, id, 'cancel', 'bounced');
  assert.deepEqual([w.bill(a).totalReceived, w.bill(b).totalReceived], [0, 0], 'cancelling undoes all of it');
});

test('a closed bill goes back to work when its receipt is cancelled', async () => {
  const w = world();
  const id = await raised(w);
  const { id: receipt } = await createCollection(w.context, receiptInput({ amount: 100000, allocations: [{ billId: id, amount: 100000 }] }));
  await w.db.collection('billTrackingBills').doc(id).update({ workflowStatus: 'closed' });
  await changeCollectionStatus(w.context, receipt, 'cancel', 'cheque bounced');
  assert.deepEqual([w.bill(id).workflowStatus, w.bill(id).outstandingAmount], ['payment_followup', 100000]);
  assert.ok((await w.all('billTrackingActivity')).some((entry) => entry.action === 'workflow_reopen'));
});

test('Bank Balance: a credit is refused in a month closed there, and into an account since deleted', async () => {
  const w = world();
  const id = await raised(w);
  w.db.seed('bankAccounts', 'b1', { accountName: 'Sample Current' });
  const input = receiptInput({ amount: 1000, allocations: [{ billId: id, amount: 1000 }], bankAccountId: 'b1', bankAccountName: 'Sample Current', verifyNow: false });
  const { id: posted } = await createCollection(w.context, { ...input, verifyNow: true });
  assert.equal((await w.all('bankExpenses')).length, 1);
  w.db.seed('bankBalanceSettings', 'monthClosure', { months: { '2026-12': { period: '2026-12', closed: true, closedBy: 'u1', closedByName: 'Asha Sample' } } });
  assert.deepEqual(await refusedFor(() => createCollection(w.context, { ...input, verifyNow: true })), [409, 'bankMonthClosed']);
  assert.deepEqual(await refusedFor(() => changeCollectionStatus(w.context, posted, 'cancel', 'wrong bill')), [409, 'bankMonthClosed']);
  assert.equal((await w.all('bankExpenses')).length, 1);
  w.db.collection('bankBalanceSettings').doc('monthClosure').delete();
  const { id: draft } = await createCollection(w.context, input);
  w.db.collection('bankAccounts').doc('b1').delete();
  await assert.rejects(() => changeCollectionStatus(w.context, draft, 'verify'), /deleted from Bank Balance/);
  assert.equal((await w.all('bankExpenses')).length, 1, 'only the first one');
});

/* ── retention ── */

test('retention: a release above what is held warns; the releases of receipts follow the bill', async () => {
  const w = world();
  const held = await raised(w, { deductions: kept(10) });
  const release = (amount, over = {}) => addRetentionRelease(w.context, S.retentionReleaseSchema.parse({ projectId: 'p1', againstBillId: held, releaseDate: '2026-12-11', amount, ...over }));
  await release(6000);
  assert.deepEqual(await refusedFor(() => release(6000)), [409, 'releaseOverBalance']);
  await release(4000);

  const bill = await raised(w, { transactionType: 'retention_bill', billTypeId: RETENTION, taxableAmount: 0, retentionClaimed: 100000 });
  await createCollection(w.context, receiptInput({ amount: 98000, allocations: [{ billId: bill, amount: 98000 }] }));
  const released = async () => (await w.all('billTrackingRetention')).filter((entry) => entry.retentionBillId === bill && entry.status === 'active').reduce((sum, entry) => sum + entry.amount, 0);
  assert.equal(await released(), 98000);
  await recordCertification(w.context, bill, S.certificationInputSchema.parse({ certifiedDate: '2026-12-12', taxableAmount: 0, gstType: 'none', retentionClaimed: 100000, deductions: [{ id: 't', deductionTypeId: 'dt-other', baseAmount: 2000 }] }));
  assert.deepEqual([w.bill(bill).paymentStatus, await released()], ['received', 100000], 'paid in full, the whole claim is released');
  await createCollection(w.context, receiptInput({ amount: 50000, allocations: [{ billId: bill, amount: 50000 }] }));
  assert.equal(await released(), 100000, 'never more than the claim');
});

/* ── bills and notes ── */

test('invoice and bill numbers: capitals and spaces are the same number, generated ones skip those in use', async () => {
  const w = world();
  await createBill(w.context, billInput({ gstInvoiceNumber: 'INV-9', billSerialNumber: 'SEL/BILL/2026-27/000001' }));
  assert.deepEqual(await refusedFor(() => createBill(w.context, billInput({ gstInvoiceNumber: 'inv- 9' }))), [409, 'duplicateInvoice']);
  await createBill(w.context, billInput({ gstInvoiceNumber: 'inv-9', projectId: 'p2', billSerialNumber: 'X-2' }));
  assert.deepEqual(await refusedFor(() => createBill(w.context, billInput({ billSerialNumber: 'X-2' }))), [409, 'duplicateBillNumber']);
  const { id } = await createBill(w.context, billInput({ autoNumber: true }));
  assert.equal(w.bill(id).billSerialNumber, 'SEL/BILL/2026-27/000002');
});

test('dates before the bill date, and a credit note above its invoice, are questioned', async () => {
  const w = world();
  assert.deepEqual(await refusedFor(() => createBill(w.context, billInput({ submissionDate: '2020-01-01' }))), [409, 'dateOrder']);
  const invoice = await raised(w, { gstInvoiceNumber: 'INV-1' });
  const credit = (amount, over = {}) => createBill(w.context, billInput({ transactionType: 'credit_note', againstBillId: invoice, taxableAmount: amount, ...over }));
  assert.deepEqual(await refusedFor(() => credit(-900000)), [409, 'noteOverInvoice']);
  assert.deepEqual(await refusedFor(() => credit(-10, { billDate: '2026-01-01' })), [409, 'noteOverInvoice']);
  await credit(-60000);
  assert.deepEqual(await refusedFor(() => credit(-60000)), [409, 'noteOverInvoice'], 'together they are more than the invoice');
});

test('a bill filed under another year stays there through other people’s edits', async () => {
  const w = world();
  const { id } = await createBill(w.context, billInput({ billDate: '2026-04-02', financialYear: '2025-26' }));
  const clerk = w.as({ ...ALL, 'Bill Tracking.Bills': ['View', 'Add', 'Edit'] });
  await updateBill(clerk, id, billInput({ billDate: '2026-04-02', remarks: 'checked' }));
  assert.equal(w.bill(id).financialYear, '2025-26');
  await assert.rejects(() => updateBill(clerk, id, billInput({ billDate: '2026-04-02', financialYear: '2026-27' })), /approver/);
  await updateBill(w.context, id, billInput({ billDate: '2026-04-02', financialYear: '2026-27' }));
  assert.equal(w.bill(id).financialYear, '2026-27');
});

test('a bill with a note or a receipt cannot turn into another kind of bill', async () => {
  const w = world();
  const invoice = await raised(w, { gstInvoiceNumber: 'INV-1' });
  await createBill(w.context, billInput({ transactionType: 'credit_note', againstBillId: invoice, taxableAmount: -10 }));
  await assert.rejects(() => updateBill(w.context, invoice, billInput({ transactionType: 'debit_note' })), /stays/);
});

const RULE = { id: 'r1', name: 'Balance', active: true, billTypeIds: [TYPE], deductionTypeIds: ['dt-ret-inv'], countInCertification: false };
const debit = (invoice, amount, number, over = {}) => billInput({ transactionType: 'debit_note', againstBillId: invoice, taxableAmount: amount, gstInvoiceNumber: number, deductions: kept(30), ...over });

test('a note rule switched off later does not reach a note already raised', async () => {
  const w = world({ noteRules: [RULE] });
  const invoice = await raised(w, { taxableAmount: 600000 });
  const { id } = await createBill(w.context, debit(invoice, 300000, 'DN-1'));
  assert.equal(w.bill(id).outsideCertification, true);
  w.set({ noteRules: [{ ...RULE, active: false }] });
  await updateBill(w.context, id, debit(invoice, 300000, 'DN-1', { remarks: 'only a remark' }));
  assert.equal(w.bill(id).outsideCertification, true);
});

test('changing what a balance debit note was worked out from names that note, and it can be worked out again', async () => {
  const w = world({ noteRules: [RULE] });
  const invoice = await raised(w, { taxableAmount: 600000 });
  const { id: first } = await createBill(w.context, debit(invoice, 200000, 'DN-1', { billDate: '2026-12-02' }));
  const { id: second } = await createBill(w.context, debit(invoice, 100000, 'DN-2', { billDate: '2026-12-03' }));
  assert.equal(w.bill(second).retentionDeducted, 30000);
  assert.deepEqual(await refusedFor(() => deleteBill(w.context, first, 'wrong note')), [409, 'balanceNoteStale']);
  await deleteBill(w.context, first, 'wrong note', ['balanceNoteStale']);
  await updateBill(w.context, second, debit(invoice, 100000, 'DN-2', { billDate: '2026-12-03' }));
  assert.equal(w.bill(second).retentionDeducted, 30000, 'an ordinary edit keeps the lines as issued');
  await updateBill(w.context, second, debit(invoice, 100000, 'DN-2', { billDate: '2026-12-03', reworkDeductions: true }));
  assert.equal(w.bill(second).retentionDeducted, 210000, '30% of 7,00,000');
});

test('a value basis changed on its own is on the record', async () => {
  const w = world();
  const basis = (valueShare) => ({ valueBasis: { executedValue: 100000, discountPercent: 0, taxableShare: 100, valueShare } });
  const { id } = await createBill(w.context, billInput(basis(90)));
  await updateBill(w.context, id, billInput({ ...basis(50), changeReason: 'agreed with the client' }));
  const entry = (await w.all('billTrackingActivity')).find((row) => row.action === 'bill_amount_changed');
  assert.equal(entry.next.valueBasis.valueShare, 50);
});

/* ── follow-ups and bulk changes ── */

test('a promise given again takes the place of the missed one, unless both stand', async () => {
  const w = world();
  const id = await raised(w);
  const promise = (date, over = {}) => addFollowUp(w.context, id, S.followUpInputSchema.parse({ followUpDate: TODAY, method: 'Phone', discussion: 'Promised', commitment: { date, amount: 5000 }, ...over }));
  await promise('2026-12-10');
  await promise('2026-12-30');
  assert.equal(w.bill(id).nextCommitmentDate, '2026-12-30');
  await promise('2027-01-15', { replacesEarlier: false });
  assert.equal(w.bill(id).nextCommitmentDate, '2026-12-30', 'the earlier of the two still open');
});

test('bulk changes: counted once done, a wrong person refused, and a date set for many survives', async () => {
  const w = world();
  const id = await raised(w);
  const { id: followUp } = await addFollowUp(w.context, id, S.followUpInputSchema.parse({ followUpDate: TODAY, method: 'Phone', discussion: 'Promised', commitment: { date: '2026-12-30', amount: 5000 } }));
  assert.deepEqual(await bulkUpdate(w.context, [id, id, 'gone'], 'set_next_follow_up', { date: '2027-01-05' }), { updated: 1, skipped: 1, failed: 0 });
  await updateCommitment(w.context, id, followUp, { status: 'fulfilled' });
  assert.equal(w.bill(id).nextFollowUpDate, '2027-01-05');
  await assert.rejects(() => bulkUpdate(w.context, [id], 'assign_owner', { ownerId: 'nobody' }), /user list/);
  assert.equal(S.bulkActionSchema.safeParse({ billIds: [id], action: 'set_target_week', targetWeek: 'banana' }).success, false);
});

test('a step moves a bill on, and only then is it owed', async () => {
  const w = world();
  const { id } = await createBill(w.context, billInput());
  for (const to of ['submitted', 'under_verification', 'verified', 'approved']) await applyWorkflowAction(w.context, id, 'advance', undefined, to);
  assert.equal((await dashboard(w.context, query({ fy: 'all' }))).kpis.outstanding, 0);
  await applyWorkflowAction(w.context, id, 'advance', undefined, 'raised');
  assert.equal((await dashboard(w.context, query({ fy: 'all' }))).kpis.outstanding, 100000);
});
