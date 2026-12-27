import test from 'node:test';
import assert from 'node:assert/strict';
import { BILLING_SOURCES } from '../src/lib/app-data/sources/billing.ts';
import { findRows, moneyTotals } from '../src/lib/app-data/engine.ts';
import { reader, seen, viewer } from './helpers/app-data-kit.mjs';
import { checkSources } from './helpers/app-data-rules.mjs';

checkSources(BILLING_SOURCES);

const source = (id) => BILLING_SOURCES.find((entry) => entry.id === id);
const india = (date) => new Date(`${date}T00:00:00+05:30`);
const values = (rows) => Object.fromEntries(rows.map((row) => [row.id, row.values]));
const ids = (rows) => rows && rows.map((row) => row.id).sort();
/** Asks a source as somebody holding these rights. */
const ask = (id, docs, permissions, over) => seen(source(id), viewer(permissions, over), reader(docs));
const org = { organizationId: 'default' };

/* ── Bill Tracking ── */

const bill = (over) => ({
  ...org, isDeleted: false, transactionType: 'invoice', billTypeName: 'SUPPLY', projectId: 'p1', projectNameSnapshot: 'Line Sample', clientNameSnapshot: 'Grid Sample', billDate: '2026-09-01',
  taxableAmount: 1000, grossAmount: 1180, totalDeduction: 180, retentionDeducted: 100, netReceivable: 1000, totalReceived: 0, outstandingAmount: 1000, paymentStatus: 'not_received',
  workflowStatus: 'payment_followup', createdBy: 'u7', ...over,
});
const BILLS = {
  'users/u9': { name: 'Vikram Sample' },
  'billTrackingBills/late': bill({ gstInvoiceNumber: 'INV/26-27/001', billSerialNumber: 'B-1', dueDate: '2026-12-16', certification: { certifiedDate: '2026-09-20', netAmount: 1000, deductions: [] } }),
  'billTrackingBills/paid': bill({ gstInvoiceNumber: 'INV/26-27/002', dueDate: '2026-12-01', totalReceived: 999.5, outstandingAmount: 0.5, paymentStatus: 'received' }),
  'billTrackingBills/held': bill({ gstInvoiceNumber: 'DN/1', transactionType: 'debit_note', netReceivable: 0, outstandingAmount: 0, paymentStatus: 'received' }),
  'billTrackingBills/far': bill({ gstInvoiceNumber: 'INV/26-27/003', projectId: 'p2', projectNameSnapshot: 'Substation Sample', workflowStatus: 'submitted' }),
  'billTrackingBills/gone': bill({ isDeleted: true, deleteReason: 'Typed twice' }),
  'billTrackingBills/else': bill({ organizationId: 'other' }),
  'billTrackingBills/lost': bill({ projectId: undefined }),
};
const BT_ALL = { 'Bill Tracking': ['View Module'], 'Bill Tracking.Bills': ['View'], 'Bill Tracking.All Projects': ['View'] };

test('client bills: what is outstanding, overdue and held, as the register shows it', async () => {
  const rows = await ask('client_bills', BILLS, BT_ALL);
  assert.deepEqual(ids(rows), ['far', 'held', 'late', 'paid'], 'deleted bills, another company and a bill without a project are left out');
  const at = values(rows);
  assert.equal(at.late.outstanding, 1000);
  assert.equal(at.late.days_left, -10);
  assert.equal(at.late.age_days, 116, 'counted from the bill date, the default of the settings');
  assert.equal(at.late.certified_on, '2026-09-20');
  assert.equal(at.late.status, 'Not Received');
  assert.equal(at.late.step, 'Payment Follow-up');
  assert.equal(at.late.kind, 'Invoice');
  assert.equal(at.paid.outstanding, 0, 'a settled bill owes nothing, whatever paise are left');
  assert.equal(at.paid.days_left, undefined);
  assert.equal(at.held.status, 'Held as retention');
  assert.deepEqual([at.far.raised, at.far.outstanding, at.far.days_left], ['No', 0, undefined], 'a bill the client has not been sent is not owed yet');
  assert.equal(at.late.raised, 'Yes');
  assert.equal(moneyTotals(source('client_bills'), rows).outstanding, 1000);
  const overdue = findRows(source('client_bills'), rows, { filters: [{ field: 'days_left', test: 'to', values: ['-1'] }] });
  assert.deepEqual(ids(overdue), ['late']);
});

test('client bills: only the projects granted, and none without a grant', async () => {
  const rights = { 'Bill Tracking': ['View Module'], 'Bill Tracking.Bills': ['View'] };
  assert.deepEqual(ids(await ask('client_bills', BILLS, rights, { projectIds: ['p2'] })), ['far']);
  assert.deepEqual(await ask('client_bills', BILLS, rights), []);
  assert.deepEqual(await ask('client_bills', BILLS, { 'Bill Tracking': ['View Module'], 'Bill Tracking.All Projects': ['View'] }), [], 'the module without Bills');
  assert.deepEqual(await ask('client_bills', BILLS, { 'Bill Tracking': ['View Module'], 'Bill Tracking.Bills.p1': ['View'] }, { projectIds: ['p1', 'p2'] }).then(ids), ['held', 'late', 'paid'], 'a grant for one project shows that project, and no other');
});

test('client bills: named on the next step, a person sees the bills waiting for them and no others', async () => {
  const docs = { ...BILLS, 'billTrackingConfig/default': { settings: { workflowSteps: [{ status: 'under_verification', assignment: 'users', userIds: ['u9'] }] } } };
  const rows = await ask('client_bills', docs, {}, { userId: 'u9' });
  assert.deepEqual(ids(rows), ['far']);
  assert.deepEqual(rows[0].values.waiting_with, ['Vikram Sample']);
  assert.deepEqual(await ask('client_bills', docs, {}, { userId: 'u3' }), []);
  const returned = { ...docs, 'billTrackingBills/back': bill({ workflowStatus: 'returned', returnedFrom: 'verified' }) };
  assert.deepEqual(await ask('client_bills', returned, {}, { userId: 'u7' }), [], 'who made a returned bill still needs the module');
  assert.deepEqual(ids(await ask('client_bills', returned, { 'Bill Tracking': ['View Module'] }, { userId: 'u7' })), ['back']);
});

const RECEIPTS = {
  'billTrackingCollections/r1': { ...org, projectIds: ['p1'], receiptDate: '2026-12-02', amount: 500, unallocatedAmount: 0, allocations: [{ billId: 'late', gstInvoiceNumber: 'INV/26-27/001', projectId: 'p1', projectNameSnapshot: 'Line Sample', amount: 500 }], clientNameSnapshot: 'Grid Sample', paymentMode: 'RTGS', utrNumber: 'UTR-SAMPLE-1', status: 'verified' },
  'billTrackingCollections/r2': { ...org, projectIds: ['p2'], receiptDate: '2026-12-03', amount: 70, allocations: [], status: 'draft' },
  'billTrackingCollections/r3': { ...org, projectIds: ['p1'], receiptDate: '2026-12-03', amount: 9, status: 'cancelled' },
  'billTrackingCollections/r4': { organizationId: 'other', projectIds: ['p1'], receiptDate: '2026-12-03', amount: 9, status: 'verified' },
  'billTrackingCollections/r5': { ...org, projectIds: [], receiptDate: '2026-12-03', amount: 9, status: 'verified' },
};

test('receipts: verified money only counts as collected, and projects are kept apart', async () => {
  const rights = { 'Bill Tracking': ['View Module'], 'Bill Tracking.Collections': ['View'] };
  const rows = await ask('client_receipts', RECEIPTS, { ...rights, 'Bill Tracking.All Projects': ['View'] });
  assert.deepEqual(ids(rows), ['r1', 'r2']);
  const at = values(rows);
  assert.deepEqual(at.r1.bills, ['INV/26-27/001']);
  assert.equal(at.r1.reference, 'UTR-SAMPLE-1');
  assert.equal(at.r2.verified, undefined);
  assert.equal(at.r2.status, 'Awaiting verification');
  assert.deepEqual(ids(await ask('client_receipts', RECEIPTS, rights, { projectIds: ['p2'] })), ['r2']);
  assert.deepEqual(await ask('client_receipts', RECEIPTS, rights), []);
  assert.equal(await ask('client_receipts', RECEIPTS, BT_ALL), null, 'the bills right is not the receipts right');
  assert.deepEqual(await ask('client_receipts', RECEIPTS, { 'Bill Tracking.Collections': ['View'], 'Bill Tracking.All Projects': ['View'] }), [], 'without the module');
});

test('retention: held and due by project, over every year', async () => {
  const line = (kind, amount) => ({ id: kind, kind, amount });
  const docs = {
    'billTrackingBills/a': bill({ retentionDeducted: 100, deductions: [line('retention_cpbg', 100)], retentionExpectedReleaseDate: '2026-12-16' }),
    'billTrackingBills/b': bill({ retentionDeducted: 60, deductions: [line('retention_cpbg', 99)], certification: { certifiedDate: '2026-10-01', deductions: [line('retention_invoice', 60)] } }),
    'billTrackingBills/c': bill({ projectId: 'p2', projectNameSnapshot: 'Substation Sample', retentionDeducted: 40 }),
    'billTrackingBills/d': bill({ isDeleted: true, retentionDeducted: 1000 }),
    'billTrackingBills/e': bill({ organizationId: 'other', projectId: 'p9', retentionDeducted: 5 }),
    'billTrackingRetention/x': { ...org, projectId: 'p1', amount: 50, status: 'active' },
    'billTrackingRetention/y': { ...org, projectId: 'p1', amount: 20, status: 'cancelled' },
    'billTrackingRetention/z': { ...org, projectId: 'p2', amount: 40, status: 'active' },
  };
  const rights = { 'Bill Tracking': ['View Module'], 'Bill Tracking.Retention': ['View'] };
  const rows = await ask('client_retention', docs, { ...rights, 'Bill Tracking.All Projects': ['View'] });
  assert.deepEqual(ids(rows), ['p1', 'p2']);
  const at = values(rows);
  assert.deepEqual([at.p1.deducted, at.p1.released, at.p1.held, at.p1.cpbg, at.p1.invoice], [160, 50, 110, 100, 60], 'the certified deductions replace the raised ones');
  assert.deepEqual([at.p1.status, at.p1.days_left], ['Overdue', -10]);
  assert.equal(at.p2.status, 'Fully Released');
  assert.deepEqual(ids(await ask('client_retention', docs, rights, { projectIds: ['p1'] })), ['p1']);
  assert.deepEqual(await ask('client_retention', docs, rights), []);
  assert.equal(await ask('client_retention', docs, BT_ALL), null);
});

/* ── Billing Recon ── */

const entry = (over) => ({
  woNo: 'WO-1', status: 'In Progress', stage: 'Certification', assignees: ['u9'], deadline: india('2026-12-20'),
  items: [{ unit: 'Cum', rate: 10, executedQty: 12, certifiedQty: 5 }, { unit: 'Cum', rate: 1, executedQty: 8 }, { unit: 'MT', rate: 100, executedQty: '2', certifiedQty: 1 }], ...over,
});
const RECON = {
  'users/u9': { name: 'Vikram Sample' },
  'projects/p1': { projectName: 'Line / Sample', billingRequired: true },
  'projects/p2': { projectName: 'Own Register', billingRequired: true, billingReconSeparation: { separatedAt: '2026-10-01T00:00:00Z' } },
  'projects/p3': { projectName: 'No Billing' },
  'projects/p1/jmcEntries/j1': entry({ jmcNo: 'JMC-1', jmcDate: '2026-12-01' }),
  'projects/p1/mvacEntries/m1': entry({ mvacNo: 'MVAC-1', mvacDate: '2026-12-05', status: 'Certified' }),
  'projects/p1/jmcEntries/j2': entry({ jmcNo: 'JMC-2', status: 'Rejected' }),
  'projects/p2/jmcEntries/pm': entry({ jmcNo: 'PM-1' }),
  'projects/p2/billingReconJmcEntries/own': entry({ jmcNo: 'JMC-9' }),
  'projects/p1/billingReconJmcEntries/early': entry({ jmcNo: 'NOT-YET' }),
  'projects/p3/jmcEntries/x': entry({ jmcNo: 'JMC-X' }),
  'archive/p1/jmcEntries/z': entry({ jmcNo: 'JMC-Z' }),
};

test('JMC and MVAC entries: quantities by unit, value and stage, from the register the project uses', async () => {
  const rows = await ask('jmc_mvac_entries', RECON, { 'Billing Recon': ['View Module'], 'Billing Recon.JMC': ['View', 'View Log'], 'Billing Recon.MVAC': ['View', 'View Log'] });
  assert.deepEqual(ids(rows), ['p1.j1', 'p1.j2', 'p1.m1', 'p2.own']);
  const at = values(rows);
  assert.deepEqual(at['p1.j1'].executed, ['20 Cum', '2 MT']);
  assert.deepEqual(at['p1.j1'].certified, ['5 Cum', '1 MT']);
  assert.deepEqual([at['p1.j1'].executed_value, at['p1.j1'].certified_value], [328, 150]);
  assert.deepEqual([at['p1.j1'].stage, at['p1.j1'].days_left], ['Certification', -6]);
  assert.deepEqual(at['p1.j1'].waiting_with, ['Vikram Sample']);
  assert.equal(at['p1.m1'].waiting_with, undefined, 'a certified entry waits for nobody');
  assert.equal(at['p1.m1'].entry_no, 'MVAC-1');
  assert.equal(at['p1.j2'].executed_value, undefined, 'a rejected entry counts for nothing');
  assert.equal(rows.find((row) => row.id === 'p1.m1').href, '/billing-recon/line-sample/mvac/log');
});

test('JMC and MVAC entries: each register has its own right, and the log its own', async () => {
  assert.deepEqual(ids(await ask('jmc_mvac_entries', RECON, { 'Billing Recon.JMC': ['View', 'View Log'] })), ['p1.j1', 'p1.j2', 'p2.own']);
  assert.equal(await ask('jmc_mvac_entries', RECON, { 'Billing Recon.JMC': ['View'] }), null, 'View without View Log');
  assert.equal(await ask('jmc_mvac_entries', RECON, { 'Billing Recon.Billing': ['View'] }), null);
  assert.deepEqual(ids(await ask('jmc_mvac_entries', RECON, { 'Billing Recon': ['View Module'], 'Billing Recon.MVAC.line-sample': ['View', 'View Log'] })), ['p1.m1']);
  assert.deepEqual(await ask('jmc_mvac_entries', RECON, { 'Billing Recon': ['View Module'], 'Billing Recon.MVAC.own-register': ['View', 'View Log'] }), [], 'another project');
  assert.equal(await ask('jmc_mvac_entries', RECON, { 'Project Management.JMC': ['View', 'View Log'] }), null, 'Project Management is another module');
});

test('RA bills', async () => {
  const docs = {
    ...RECON,
    'projects/p1/billingReconBills/b1': { billNo: 'RA-01', raSequence: 1, billDate: '2026-12-10', items: [{ unit: 'Cum', billedQty: 5 }], totalAmount: 50, status: 'Submitted', billTrackingRef: 'INV/26-27/001' },
    'projects/p1/billingReconBills/b2': { billNo: 'RA-02', raSequence: 2, billDate: '2026-12-11', items: [], totalAmount: 70, status: 'Cancelled' },
    'projects/p3/billingReconBills/b3': { billNo: 'RA-01', totalAmount: 1, status: 'Draft' },
    'projects/p1/bills/s1': { billNo: 'SUB-1', netPayable: 5 },
  };
  const rows = await ask('ra_bills', docs, { 'Billing Recon.Billing': ['View'] });
  assert.deepEqual(ids(rows), ['b1', 'b2'], 'not the bills of subcontractors, nor a project without billing');
  const at = values(rows);
  assert.deepEqual(at.b1.billed, ['5 Cum']);
  assert.equal(at.b1.bill_tracking_no, 'INV/26-27/001');
  assert.equal(moneyTotals(source('ra_bills'), rows).value, 50, 'a cancelled bill counts for nothing');
  assert.equal(await ask('ra_bills', docs, { 'Billing Recon': ['View Module'], 'Billing Recon.JMC': ['View', 'View Log'] }), null);
});

/* ── Subcontractors ── */

const SUBS = {
  'users/u9': { name: 'Vikram Sample' },
  'projects/p1': { projectName: 'Line Sample' },
  'projects/p2': { projectName: 'Substation Sample' },
  'subcontractors/s1': { legalName: 'Builder Sample' },
  'projects/p1/workOrders/w1': { workOrderNo: 'WO-1', subcontractorId: 's1', totalAmount: 1000, date: '2026-08-01', status: 'Active' },
  'projects/p2/workOrders/w2': { workOrderNo: 'WO-2', subcontractorName: 'Painter Sample', totalAmount: 300, date: '2026-08-02', status: 'Cancelled' },
  'archive/p1/workOrders/w3': { workOrderNo: 'WO-3', totalAmount: 1 },
  'projects/p1/bills/b1': { billNo: 'SB-1', billDate: '2026-11-01', workOrderId: 'w1', workOrderNo: 'WO-1', subcontractorId: 's1', subtotal: 400, gstAmount: 72, grossAmount: 472, retentionAmount: 40, advanceDeductions: [{ amount: 30 }], netPayable: 402, status: 'In Progress', stage: 'Checking', assignees: ['u9'], deadline: india('2026-12-28') },
  'projects/p1/bills/b2': { billNo: 'SB-2', billDate: '2026-11-02', workOrderId: 'w1', subcontractorId: 's1', subtotal: 200, netPayable: 200, status: 'Rejected', assignees: ['u9'] },
  'projects/p1/bills/b3': { billNo: 'RB-1', billDate: '2026-11-03', workOrderId: 'w1', subcontractorId: 's1', subtotal: 40, netPayable: 40, isRetentionBill: true, status: 'Completed' },
  'projects/p2/proformaBills/f1': { proformaNo: 'PF-1', date: '2026-11-04', subcontractorName: 'Painter Sample', payableAmount: 90, status: 'Pending' },
  'projects/gone/bills/b4': { billNo: 'SB-9', netPayable: 1 },
};

test('work orders: value, billed and what is left to bill', async () => {
  const rows = await ask('subcontract_work_orders', SUBS, { 'Subcontractors Management.Work Order': ['View'] });
  assert.deepEqual(ids(rows), ['w1', 'w2']);
  const at = values(rows);
  assert.deepEqual([at.w1.subcontractor, at.w1.value, at.w1.billed, at.w1.balance, at.w1.bills], ['Builder Sample', 1000, 400, 600, 1], 'rejected and retention bills are not work billed');
  assert.equal(at.w2.value, undefined, 'a cancelled work order counts for nothing');
  assert.equal(rows.find((row) => row.id === 'w1').href, '/subcontractors-management/line-sample/work-order/w1');
  assert.deepEqual(ids(await ask('subcontract_work_orders', SUBS, { 'Subcontractors Management.Work Order.p2': ['View'] })), ['w2'], 'a right on one project');
  assert.equal(await ask('subcontract_work_orders', SUBS, { 'Subcontractors Management': ['View Module'], 'Subcontractors Management.Billing': ['View', 'View Log'] }), null);
});

test('subcontractor bills: kinds, amounts, the stage and who has it', async () => {
  const rows = await ask('subcontractor_bills', SUBS, { 'Subcontractors Management.Billing': ['View', 'View Log'] });
  assert.deepEqual(ids(rows), ['b1', 'b2', 'b3', 'f1'], 'a bill of a project that no longer exists is left out');
  const at = values(rows);
  assert.deepEqual([at.b1.kind, at.b3.kind, at.f1.kind], ['Regular', 'Retention', 'Proforma']);
  assert.deepEqual([at.b1.subcontractor, at.b1.net_payable, at.b1.retention_held, at.b1.advance_recovered, at.b1.days_left], ['Builder Sample', 402, 40, 30, 2]);
  assert.deepEqual(at.b1.waiting_with, ['Vikram Sample']);
  assert.equal(at.b2.net_payable, undefined, 'a rejected bill counts for nothing');
  assert.equal(at.b2.waiting_with, undefined);
  assert.equal(at.f1.net_payable, 90);
  assert.deepEqual(ids(await ask('subcontractor_bills', SUBS, { 'Subcontractors Management.Billing.p2': ['View', 'View Log'] })), ['f1']);
  assert.equal(await ask('subcontractor_bills', SUBS, { 'Subcontractors Management.Billing': ['View'] }), null, 'the billing log has a right of its own');
  assert.equal(await ask('subcontractor_bills', SUBS, { 'Subcontractors Management.Work Order': ['View'] }), null);
});

/* ── Fixed deposits, bank guarantees, letters of credit ── */

test('fixed deposits: maturity, what is free and what it is assigned to', async () => {
  const fd = (over) => ({ ...org, isDeleted: false, fdNumber: '00112233', bankName: 'Bank Sample', holderName: 'Company Sample', principalAmount: 1000, eligibleMarginPercentage: 90, currency: 'INR', status: 'ACTIVE', maturityDate: india('2027-01-05'), ...over });
  const docs = {
    'fixedDeposits/a': fd({ referenceNumber: 'FD/S/26-27/0001' }),
    'fixedDeposits/b': fd({ referenceNumber: 'FD/S/26-27/0002', maturityDate: india('2026-12-20') }),
    'fixedDeposits/c': fd({ referenceNumber: 'FD/S/26-27/0003', status: 'CLOSED' }),
    'fixedDeposits/d': fd({ isDeleted: true }),
    'fixedDeposits/e': fd({ organizationId: 'other' }),
    'fdAssignments/1': { ...org, fdId: 'a', instrumentType: 'BG', instrumentNumber: 'BANK-NO', partyName: 'Grid Sample', assignmentAmount: 300, releasedAmount: 0, activeAmount: 300, status: 'ACTIVE' },
    'fdAssignments/2': { ...org, fdId: 'a', instrumentType: 'LC', projectName: 'Line Sample', assignmentAmount: 100, activeAmount: 100, status: 'RESERVED' },
    'fdAssignments/3': { ...org, fdId: 'a', instrumentType: 'LC', assignmentAmount: 500, activeAmount: 500, status: 'RELEASED' },
  };
  const rows = await ask('fixed_deposits', docs, { 'Fixed Deposit Management.FD Register': ['View'] });
  assert.deepEqual(ids(rows), ['a', 'b', 'c']);
  const at = values(rows);
  assert.deepEqual([at.a.eligible, at.a.bg_used, at.a.reserved, at.a.available], [900, 300, 100, 500]);
  assert.deepEqual(at.a.assigned_to, ['BG: Grid Sample', 'LC: Line Sample']);
  assert.deepEqual([at.a.status, at.a.days_left, at.a.in_force], ['Partially Utilized', 10, true]);
  assert.deepEqual([at.b.status, at.b.days_left, at.b.available], ['Matured', -6, undefined], 'a matured FD is not free to assign');
  assert.equal(at.c.days_left, undefined);
  assert.ok(!JSON.stringify(rows).includes('00112233') && !JSON.stringify(rows).includes('BANK-NO'), 'no bank number leaves the source');
  assert.equal(await ask('fixed_deposits', docs, { 'Fixed Deposit Management': ['View Module'], 'Fixed Deposit Management.Settings': ['View'] }), null);
});

test('bank guarantees: expiry and claim dates; a request until it is issued', async () => {
  const bg = (over) => ({ ...org, isDeleted: false, bankBgNumber: 'BANK-BG-7', purpose: 'PERFORMANCE_BANK_GUARANTEE', beneficiaryName: 'Grid Sample', projectName: 'Line Sample', currency: 'INR', exchangeRate: 1, currentAmount: 500, currentExpiryDate: india('2027-01-05'), currentClaimExpiryDate: india('2027-04-05'), status: 'ACTIVE', ...over });
  const request = (over) => ({ ...org, isDeleted: false, purpose: 'ADVANCE_BANK_GUARANTEE', currency: 'INR', requestedAmount: 80, proposedExpiryDate: india('2027-06-01'), requestedByName: 'Asha Sample', ...over });
  const docs = {
    'bankGuarantees/a': bg({ internalReferenceNumber: 'BG/S/1' }),
    'bankGuarantees/b': bg({ internalReferenceNumber: 'BG/S/2', status: 'CLOSED' }),
    'bankGuarantees/usd': bg({ internalReferenceNumber: 'BG/S/3', currency: 'USD', exchangeRate: 80 }),
    'bankGuarantees/nor': bg({ internalReferenceNumber: 'BG/S/4', currency: 'USD', exchangeRate: 1 }),
    'bankGuarantees/d': bg({ isDeleted: true }),
    'bankGuarantees/e': bg({ organizationId: 'other' }),
    'bgRequests/r': request({ referenceNumber: 'BG/S/5', status: 'PENDING_FINANCE_APPROVAL' }),
    'bgRequests/done': request({ referenceNumber: 'BG/S/1', status: 'ISSUED' }),
  };
  const rows = await ask('bank_guarantees', docs, { 'Bank Guarantee Management.BG Register': ['View'] });
  assert.deepEqual(ids(rows), ['a', 'b', 'nor', 'r', 'usd']);
  const at = values(rows);
  assert.deepEqual([at.a.days_left, at.a.claim_days_left, at.a.purpose, at.a.status], [10, 100, 'Performance Bank Guarantee', 'Active']);
  assert.deepEqual([at.b.days_left, at.b.running], [undefined, false]);
  assert.deepEqual([at.usd.amount, at.usd.currency, at.nor.amount], [40000, 'USD', undefined], 'dollars are never added up as rupees');
  assert.deepEqual([at.r.kind, at.r.amount, at.r.status, at.r.days_left], ['Request', 80, 'Pending Finance Approval', undefined]);
  assert.ok(rows.some((row) => row.values.bank_bg_no === 'BANK-BG-7'), 'people ask by the number the bank gave');
  assert.equal(await ask('bank_guarantees', docs, { 'Bank Guarantee Management': ['View Module'] }), null);
});

const LCS = {
  'lettersOfCredit/a': { ...org, isDeleted: false, internalReferenceNumber: 'LC/S/1', bankLcNumber: 'BANK-LC-9', lcType: 'USANCE', vendorName: 'Steel Sample', projectName: 'Line Sample', bankName: 'Bank Sample', currency: 'INR', exchangeRate: 1, openedAmount: 1000, totalAcceptedAmount: 600, totalPaidAmount: 200, outstandingAmount: 400, unutilizedAmount: 400, expiryDate: india('2027-03-31'), expectedDueDate: india('2027-02-01'), actualDueDate: india('2026-12-20'), status: 'PARTIALLY_PAID' },
  'lettersOfCredit/b': { ...org, internalReferenceNumber: 'LC/S/2', currency: 'INR', openedAmount: 50, outstandingAmount: 0, expectedDueDate: india('2026-12-20'), expiryDate: india('2026-12-31'), status: 'HUNDI_AWAITED' },
  'lettersOfCredit/gone': { ...org, isDeleted: true, internalReferenceNumber: 'LC/S/3', currency: 'INR', openedAmount: 9 },
  'lettersOfCredit/else': { organizationId: 'other', internalReferenceNumber: 'LC/S/4', currency: 'INR', openedAmount: 9 },
  'lcRequests/r': { ...org, referenceNumber: 'LC/S/5', currency: 'INR', requestedAmount: 70, status: 'DRAFT' },
  'lcRequests/done': { ...org, referenceNumber: 'LC/S/1', currency: 'INR', requestedAmount: 1000, status: 'OPENED' },
  'lcHundis/h1': { ...org, lcId: 'a', lcNumber: 'BANK-LC-9', hundiNumber: 'H-1', invoiceNumber: 'SI-1', currency: 'INR', acceptedAmount: 600, paidAmount: 200, approvedDueDate: india('2026-12-20'), status: 'ACCEPTED' },
  'lcHundis/h2': { ...org, lcId: 'a', hundiNumber: 'H-2', currency: 'INR', acceptedAmount: 10, paidAmount: 10, calculatedDueDate: india('2026-12-20'), status: 'PAID' },
  'lcHundis/h3': { ...org, lcId: 'gone', hundiNumber: 'H-3', currency: 'INR', acceptedAmount: 10 },
  'lcHundis/h4': { organizationId: 'other', lcId: 'else', hundiNumber: 'H-4', currency: 'INR', acceptedAmount: 10 },
  'lcPayments/p1': { ...org, lcId: 'a', lcNumber: 'BANK-LC-9', hundiNumber: 'H-1', vendorName: 'Steel Sample', paidAmount: 200, bankCommission: 5, gstAmount: 1, otherCharges: 0, netDebitAmount: 206, paymentDate: india('2026-12-10'), utrNumber: 'UTR-SAMPLE-2', status: 'PAID' },
  'lcPayments/p2': { ...org, lcId: 'gone', paidAmount: 1, status: 'PAID' },
  'lcPayments/p3': { organizationId: 'other', lcId: 'else', paidAmount: 1, status: 'PAID' },
};

test('letters of credit: the payment due while money is outstanding', async () => {
  const rows = await ask('letters_of_credit', LCS, { 'Letter of Credit Management.LC Register': ['View'] });
  assert.deepEqual(ids(rows), ['a', 'b', 'r']);
  const at = values(rows);
  assert.deepEqual([at.a.payment_due, at.a.days_left, at.a.payment_status, at.a.outstanding], ['2026-12-20', -6, 'Overdue', 400], 'the actual due date before the expected one');
  assert.deepEqual([at.b.days_left, at.b.payment_status, at.b.expiry_days_left], [undefined, undefined, 5], 'nothing accepted, nothing due');
  assert.deepEqual([at.r.kind, at.r.status], ['Request', 'Draft']);
  assert.ok(rows.some((row) => row.values.bank_lc_no === 'BANK-LC-9'), 'people ask by the number the bank gave');
  assert.equal(await ask('letters_of_credit', LCS, { 'Letter of Credit Management.Hundis & Bills': ['View'] }), null);
  assert.deepEqual(ids(await ask('letters_of_credit', LCS, { 'LC Module.LC Detail': ['View'] })), ['a', 'b', 'r'], 'the older name of the right still works');
});

test('bills and payments under an LC go with their own rights, and with their LC', async () => {
  const bills = await ask('lc_bills', LCS, { 'Letter of Credit Management.Hundis & Bills': ['View'] });
  assert.deepEqual(ids(bills), ['h1', 'h2']);
  const at = values(bills);
  assert.deepEqual([at.h1.lc_reference, at.h1.vendor, at.h1.outstanding, at.h1.days_left], ['LC/S/1', 'Steel Sample', 400, -6]);
  assert.deepEqual([at.h2.outstanding, at.h2.days_left], [0, undefined]);
  assert.equal(await ask('lc_bills', LCS, { 'Letter of Credit Management.LC Register': ['View'] }), null);
  const payments = await ask('lc_payments', LCS, { 'Letter of Credit Management.Payment Processing': ['View'] });
  assert.deepEqual(ids(payments), ['p1']);
  assert.deepEqual([payments[0].values.reference, payments[0].values.charges, payments[0].values.net_debit], ['UTR-SAMPLE-2', 6, 206]);
  assert.ok(!JSON.stringify([bills, payments]).includes('BANK-LC-9'));
  assert.equal(await ask('lc_payments', LCS, { 'Letter of Credit Management.LC Register': ['View'] }), null);
});

test('bank limits: a dashboard shows the limits of its own module, Settings shows them all', async () => {
  const limit = (over) => ({ ...org, bankName: 'Bank Sample', sanctionedAmount: 1000, temporaryLimit: 100, utilizedAmount: 300, reservedAmount: 50, validityDate: '2027-01-05', status: 'ACTIVE', ...over });
  const docs = {
    'bankLimits/bg': limit({ limitType: 'BG', projectName: 'Line Sample' }),
    'bankLimits/lc': limit({ limitType: 'LC', availableAmount: 700 }),
    'bankLimits/both': limit({ limitType: 'COMBINED_BG_LC' }),
    'bankLimits/else': limit({ limitType: 'LC', organizationId: 'other' }),
  };
  const all = await ask('bank_limits', docs, { 'Bank Guarantee Management.Settings': ['View'] });
  assert.deepEqual(ids(all), ['bg', 'both', 'lc']);
  const at = values(all);
  assert.deepEqual([at.bg.available, at.lc.available, at.bg.only_for, at.lc.days_left], [750, 700, 'Line Sample', 10]);
  assert.deepEqual(ids(await ask('bank_limits', docs, { 'Letter of Credit Management.Dashboard': ['View'] })), ['both', 'lc']);
  assert.deepEqual(ids(await ask('bank_limits', docs, { 'Bank Guarantee Management.Dashboard': ['View'] })), ['bg', 'both']);
  assert.equal(await ask('bank_limits', docs, { 'Letter of Credit Management.LC Register': ['View'] }), null);
});

test('vendors: the name, category and status, and nothing else', async () => {
  const docs = { 'vendors/v': { vendorName: 'Steel Sample', category: 'Material Supplier', status: 'Active', phone: '000', accountNumber: '00112233', gstin: 'X' } };
  const rows = await ask('vendors', docs, { 'Vendor Management.Vendors': ['View'] });
  assert.deepEqual(rows[0].values, { vendor: 'Steel Sample', category: 'Material Supplier', status: 'Active' });
  assert.equal(await ask('vendors', docs, { 'Vendor Management': ['View Module'] }), null);
});
