/** ROI end to end on an in-memory database: which bank account paid, whose rate, the rights, and the settings. */

import assert from 'node:assert/strict';
import { before, beforeEach, test } from 'node:test';

import { FakeFirestore } from './helpers/fake-firestore.mjs';

const db = new FakeFirestore();
globalThis.__db = db;

const person = (permissions, over = {}) => ({ userId: 'u1', userName: 'Asha', userEmail: null, role: '', organizationId: 'default', permissions, access: { permissions }, roleNames: [], projectIds: [], departmentIds: [], ...over });
const BOTH = { 'Project Dashboard': ['View Module'], 'Bill Tracking': ['View Module'], 'Bill Tracking.All Projects': ['View'], 'Bill Tracking.Dashboard': ['View'], 'Daily Requisition.Reports': ['View'] };
const OWNER = person({ ...BOTH, 'Project Dashboard.ROI': ['View'], 'Project Dashboard.Settings': ['View', 'Edit'] });

let section;
let settings;
let preview;
let who = OWNER;
globalThis.__authenticate = async () => who;
const read = async (response) => ({ status: response.status, body: await response.json() });
const roi = async (project, as = OWNER, more = '') => {
  who = as;
  return read(await section.GET(new Request(`http://x/api/project-dashboard/roi?project=${project}${more}`), { params: Promise.resolve({ section: 'roi' }) }));
};
const getSettings = async (as = OWNER) => { who = as; return read(await settings.GET(new Request('http://x/s'))); };
const putSettings = async (body, as = OWNER) => { who = as; return read(await settings.PUT(new Request('http://x/s', { method: 'PUT', body: JSON.stringify(body) }))); };

const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const at = (offset) => `${day(offset)}T06:00:00.000Z`;

before(async () => {
  const put = (path, data) => db.doc(path).set(data);
  const org = { organizationId: 'default', isDeleted: false };
  await Promise.all([
    put('projects/p1', { projectName: 'BOUDH-PHULBANI', status: 'Active' }),
    put('projects/p2', { projectName: 'Vijaypura', status: 'Active' }),
    put('bankAccounts/sbi', { shortName: 'SBI CC', accountType: 'Cash Credit', status: 'Active', interestRateLog: [{ id: '1', fromDate: '2020-01-01', toDate: null, rate: 12 }] }),
    put('bankAccounts/cur', { shortName: 'SBI Current', accountType: 'Current Account', status: 'Active', interestRateLog: [] }),
    // Paid in two parts, from two accounts; one paid before entries were linked; one paid by hand; one of another project.
    put('dailyRequisitions/r1', { receptionNo: 'R1', projectId: 'p1', status: 'Paid', netAmount: 1000, paidAmount: 1000, paidAt: at(-40) }),
    put('dailyRequisitions/r2', { receptionNo: 'R2', projectId: 'p1', status: 'Paid', netAmount: 200, paidAmount: 200, paidAt: at(-20) }),
    put('dailyRequisitions/r3', { receptionNo: 'R3', projectId: 'p1', status: 'Paid', netAmount: 50, paidAmount: 50, paidAt: at(-20) }),
    put('dailyRequisitions/r7', { receptionNo: 'R7', projectId: 'p1', status: 'Received for Payment', netAmount: 70 }),
    put('dailyRequisitions/r9', { receptionNo: 'R9', projectId: 'p2', status: 'Paid', netAmount: 7000, paidAmount: 7000, paidAt: at(-20) }),
    put('bankExpenses/e1', { requisitionId: 'r1', accountId: 'sbi', amount: 600, type: 'Debit', isContra: false, date: at(-50) }),
    put('bankExpenses/e2', { requisitionId: 'r1', accountId: 'cur', amount: 400, type: 'Debit', isContra: false, date: at(-40) }),
    put('bankExpenses/e3', { paymentRequestRefNo: 'r2', accountId: 'sbi', amount: 200, type: 'Debit', isContra: false, date: at(-20) }),
    put('bankExpenses/e9', { requisitionId: 'r9', accountId: 'sbi', amount: 7000, type: 'Debit', isContra: false, date: at(-20) }),
    put('billTrackingBills/b1', {
      ...org, projectId: 'p1', projectNameSnapshot: 'p1', clientNameSnapshot: 'OPTCL', financialYear: '2026-27', transactionType: 'invoice', gstInvoiceNumber: 'b1', billSerialNumber: 'b1', billTypeName: 'CIVIL', billCategory: 'civil', billDate: day(-60),
      submissionDate: day(-60), dueDate: day(-30), taxableAmount: 1525.42, gstAmount: 274.58, grossAmount: 1800, totalDeduction: 0, retentionDeducted: 0, netReceivable: 1800, totalReceived: 350, outstandingAmount: 1450, paymentStatus: 'partially_received', workflowStatus: 'submitted', deductions: [],
      collections: [{ collectionId: 'c1', receiptDate: day(-10), amount: 100, status: 'verified' }, { collectionId: 'c2', receiptDate: day(-10), amount: 200, status: 'verified' }, { collectionId: 'c3', receiptDate: day(-10), amount: 999, status: 'draft' }, { collectionId: 'c2', receiptDate: day(-10), amount: 50, status: 'verified' }],
    }),
    // A note the client set off in receipt c2, as Bill Tracking stores it.
    put('billTrackingBills/b2', {
      ...org, projectId: 'p1', projectNameSnapshot: 'p1', clientNameSnapshot: 'OPTCL', financialYear: '2026-27', transactionType: 'credit_note', gstInvoiceNumber: 'cn1', billSerialNumber: 'cn1', billTypeName: 'CIVIL', billCategory: 'civil', billDate: day(-20),
      taxableAmount: -42.37, gstAmount: -7.63, grossAmount: -50, totalDeduction: 0, retentionDeducted: 0, netReceivable: -50, totalReceived: -50, outstandingAmount: 0, paymentStatus: 'received', workflowStatus: 'submitted', deductions: [],
      collections: [{ collectionId: 'c2', receiptDate: day(-10), amount: -50, status: 'verified' }],
    }),
    put('billTrackingCollections/c1', { ...org, bankAccountId: 'sbi', amount: 100, status: 'verified' }),
    put('billTrackingCollections/c2', { ...org, bankAccountId: 'cur', amount: 200, status: 'verified' }),
  ]);
  [section, settings, preview] = await Promise.all(['[section]', 'settings', 'settings/preview'].map((path) => import(`../src/app/api/project-dashboard/${path}/route.ts`)));
});
// Only what a CC account paid, so the figures show which entry was found for which payment.
beforeEach(() => db.doc('settings/projectRoi').set({ rules: { counts: 'cc' } }));

test('the bank’s money in the project: what Cash Credit paid, less what the client paid, at the bank’s rate', async () => {
  const { status, body } = await roi('p1');
  assert.equal(status, 200);
  const { statement, isOwn } = body.roi.figures;
  assert.deepEqual([statement.spent, statement.received, statement.ccSpent, statement.unknownSpent, isOwn], [1250, 300, 800, 50, false]);
  assert.deepEqual([statement.accounts.map((account) => [account.name, account.spent]), statement.unrated], [[['SBI CC', 800]], []]);
  // ₹600 for 30 days, ₹800 for 10 and ₹500 for 11 up to today, at 12% over 365; a little more where a month's interest was added.
  const simple = ((600 * 30 + 800 * 10 + 500 * 11) * 0.12) / 365;
  assert.ok(statement.interest >= simple - 0.02 && statement.interest < simple * 1.03, `${statement.interest} against ${simple}`);
  assert.equal(statement.after, Math.round((300 - 1250 - statement.interest) * 100) / 100);
  assert.deepEqual(statement.days, [], 'the dashboard shows no days, and is sent none');
  const days = (await roi('p1', OWNER, '&days=1')).body.roi.figures.statement.days;
  assert.deepEqual([days.length, days.at(-1).interestSoFar], [51, statement.interest]);
  assert.ok(!JSON.stringify(body).includes('R1') && !JSON.stringify(body).includes('e1'), 'no bank entry leaves the server');
});

test('as it comes, all that was spent is Cash Credit money and all that was received pays it back', async () => {
  await db.doc('settings/projectRoi').delete();
  const { statement } = (await roi('p1', OWNER, '&days=1')).body.roi.figures;
  assert.deepEqual([statement.ccSpent, statement.spent, statement.days.reduce((so, row) => so + row.paidBack, 0)], [1250, 1250, statement.received]);
  assert.deepEqual(statement.accounts.map((account) => [account.name, account.spent]), [['SBI CC', 800], ['Other payments', 450]]);
});

test('another project’s payments stay with it', async () => {
  const { statement } = (await roi('p2')).body.roi.figures;
  assert.deepEqual([statement.spent, statement.ccSpent, statement.received], [7000, 7000, 0]);
});

test('ROI takes its own right, and the rights of both sides', async () => {
  const without = (key) => person(Object.fromEntries(Object.entries(OWNER.permissions).filter(([name]) => name !== key)));
  assert.deepEqual((await roi('p1', without('Project Dashboard.ROI'))).body.roi, { state: 'closed', needs: 'Project Dashboard › ROI' });
  assert.deepEqual((await roi('p1', without('Bill Tracking.Dashboard'))).body.roi, { state: 'closed', needs: 'Bill Tracking › Dashboard' });
  assert.deepEqual((await roi('p1', without('Daily Requisition.Reports'))).body.roi, { state: 'closed', needs: 'Daily Requisition › Reports' });
  assert.equal((await roi('p1', person({ ...OWNER.permissions, 'Project Dashboard': [] }))).status, 403);
  const onP1 = person({ ...BOTH, 'Project Dashboard.ROI.p1': ['View'] });
  assert.deepEqual([(await roi('p1', onP1)).body.roi.state, (await roi('p2', onP1)).body.roi.state], ['shown', 'closed']);
});

test('settings: read and saved with their own rights, a part at a time, and logged', async () => {
  const bare = person(BOTH);
  const viewer = person({ ...BOTH, 'Project Dashboard.Settings': ['View'] });
  assert.equal((await getSettings(bare)).status, 403);
  const seen = await getSettings(viewer);
  assert.deepEqual([seen.status, seen.body.mayEdit, seen.body.accounts], [200, false, [{ id: 'sbi', name: 'SBI CC', pct: 12 }]], 'current accounts are not offered');
  assert.equal((await putSettings({ onDashboard: false }, viewer)).status, 403);
  globalThis.__logs = [];
  assert.equal((await putSettings({ onDashboard: false })).status, 200);
  assert.equal((await putSettings({ rules: { charge: false }, own: { p1: { lowers: 'cc' } } })).status, 200);
  assert.equal((await putSettings({ rules: { against: 'flow' }, own: { p1: { unknown: 'cc' } } })).status, 200);
  const now = (await getSettings()).body.settings;
  assert.deepEqual([now.onDashboard, now.rules.charge, now.rules.against, now.own.p1.lowers, now.own.p1.unknown, now.own.p1.charge], [false, false, 'flow', 'cc', 'cc', false], 'one save does not undo another');
  assert.deepEqual(globalThis.__logs.map((entry) => [entry.module, entry.action, entry.userName]), Array(3).fill(['Project Dashboard', 'Edit ROI Settings', 'Asha']));
  assert.equal((await putSettings({ rules: { ...seen.body.settings.rules, rateFrom: 'own', rates: [{ from: '', pct: 400 }] } })).status, 400);
  assert.equal((await putSettings({ nothing: 1 })).status, 400);
  assert.equal((await putSettings(null)).status, 400);
});

test('the settings change the figures: receipts into CC alone, one rate for all, and rules of one project', async () => {
  const { rules } = (await getSettings()).body.settings;
  await putSettings({ rules: { ...rules, lowers: 'cc' } });
  assert.equal(Math.round((await roi('p1', OWNER, '&days=1')).body.roi.figures.statement.days.reduce((so, row) => so + row.paidBack, 0)), 100, 'the ₹200 went to the current account');
  await putSettings({ rules: { ...rules, charge: false }, own: { p2: { ...rules, rateFrom: 'own', rates: [{ from: '', pct: 2 }], ratePer: 'month' } } });
  const [first, second] = [(await roi('p1')).body.roi.figures, (await roi('p2')).body.roi.figures];
  assert.deepEqual([first.isOwn, first.statement.interest, first.statement.isCharged], [false, 0, false]);
  assert.ok(second.isOwn && second.statement.interest > 80 && second.statement.interest < 110, `₹7,000 at 2% a month for 21 days: ${second.statement.interest}`);
});

test('what is still to come: billed and not received, and waiting to be paid', async () => {
  const { toCome } = (await roi('p1')).body.roi.figures;
  assert.deepEqual(toCome, { toReceive: 1450, retention: 0, toPay: 70 });
  // An invoice with ₹1,000 kept back, all the rest received; then the client is billed for ₹600 of it.
  const bill = (over) => ({ organizationId: 'default', isDeleted: false, projectId: 'p2', projectNameSnapshot: 'p2', clientNameSnapshot: 'OPTCL', financialYear: '2026-27', transactionType: 'invoice', billTypeName: 'CIVIL', billCategory: 'civil', billDate: day(-60), submissionDate: day(-60), dueDate: day(-30), workflowStatus: 'raised', gstAmount: 0, ...over });
  await db.doc('billTrackingBills/i1').set(bill({ gstInvoiceNumber: 'i1', billSerialNumber: 'i1', taxableAmount: 10000, grossAmount: 10000, totalDeduction: 1000, retentionDeducted: 1000, deductions: [{ typeId: 'ret', label: 'Retention', kind: 'retention_invoice', amount: 1000 }], netReceivable: 9000, totalReceived: 9000, outstandingAmount: 0, paymentStatus: 'received', collections: [{ collectionId: 'k1', receiptDate: day(-20), amount: 9000, status: 'verified' }] }));
  const kept = (await roi('p2')).body.roi.figures;
  assert.deepEqual([kept.toCome.toReceive, kept.toCome.retention], [0, 1000]);
  await db.doc('billTrackingBills/i2').set(bill({ gstInvoiceNumber: 'i2', billSerialNumber: 'i2', isRetentionBill: true, transactionType: 'retention_bill', taxableAmount: 600, grossAmount: 600, totalDeduction: 0, retentionDeducted: 0, deductions: [], netReceivable: 600, totalReceived: 0, outstandingAmount: 600, paymentStatus: 'not_received', collections: [] }));
  const billed = (await roi('p2')).body.roi.figures;
  assert.deepEqual([billed.toCome.toReceive, billed.toCome.retention], [600, 400], 'what is billed is not counted as held too');
  assert.equal(billed.ifs.settled.left, kept.ifs.settled.left, 'and what it all comes to is the same');
  await Promise.all([db.doc('billTrackingBills/i1').delete(), db.doc('billTrackingBills/i2').delete()]);
});

test('the preview: one project by the rules it has and by rules not saved, which it does not save', async () => {
  const ask = async (rules, as = OWNER, project = 'p1') => { who = as; return read(await preview.GET(new Request(`http://x/p?project=${project}&rules=${encodeURIComponent(typeof rules === 'string' ? rules : JSON.stringify(rules))}`))); };
  const before = (await getSettings()).body.settings;
  const { status, body } = await ask({ ...before.rules, rateFrom: 'own', rates: [{ from: '', pct: 5 }], ratePer: 'month' });
  assert.equal(status, 200);
  const { statement } = (await roi('p1')).body.roi.figures;
  assert.deepEqual([body.now.interest, body.now.roiPct, body.now.after], [statement.interest, statement.roiAfter, statement.after]);
  assert.ok(body.then.interest > body.now.interest * 3 && body.then.roiPct < body.now.roiPct);
  assert.deepEqual((await getSettings()).body.settings, before);
  assert.equal((await ask({ target: 0 })).status, 400);
  assert.equal((await ask('{nonsense')).status, 400);
  assert.equal((await ask({}, OWNER, 'nowhere')).status, 404);
  assert.equal((await ask({}, person({ ...BOTH, 'Project Dashboard.ROI': ['View'] }))).status, 403, 'it takes the right to the settings');
  assert.equal((await ask({}, person({ ...BOTH, 'Project Dashboard.Settings': ['View'] }))).status, 403, 'and the right to ROI');
});

test('who changed the settings last, and when', async () => {
  assert.equal((await getSettings()).body.changed, null);
  await putSettings({ rules: { target: 15 } });
  const { changed, settings: now } = (await getSettings()).body;
  assert.deepEqual([changed.by, now.rules.target, Date.now() - Date.parse(changed.at) < 60000], ['Asha', 15, true]);
});
