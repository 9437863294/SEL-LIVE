import test from 'node:test';
import assert from 'node:assert/strict';
import { stepStatus } from '../src/lib/recurring-payments-workflow.ts';
import { overlappingPairs, overlappingRule, uncoveredAmounts } from '../src/components/recurring-payments/settings/approval-rule-checks.ts';
import { masterPersonFor, retiredParts, stepProblem, stepWarnings, workflowGaps } from '../src/components/recurring-payments/settings/workflow-checks.ts';
import { billTotal, buildTaxRows, groupTaxRows, tdsQuarters } from '../src/components/recurring-payments/tax-register-rows.ts';
import { missingFrom, missingSince } from '../src/components/recurring-payments/missing-documents-rows.ts';

/* ── approval rules ─────────────────────────────────────────────────────────────────────────── */

const rule = (id, minAmount, maxAmount, over = {}) => ({ id, name: id, minAmount, maxAmount, category: '', project: '', active: true, approvers: ['u'], ...over });

test('rules overlap only within the same category and project', () => {
  const projects = [{ id: 'p1', projectName: 'Sample Project' }];
  const low = rule('low', 0, 50000);
  assert.equal(overlappingRule(rule('x', 40000, 90000), [low], projects)?.id, 'low');
  assert.equal(overlappingRule(rule('x', 50000, 90000), [low], projects), undefined, 'a shared endpoint is allowed');
  assert.equal(overlappingRule(rule('x', 0, null, { category: 'Rent' }), [low], projects), undefined);
  assert.equal(overlappingRule(rule('x', 0, 0), [low], projects)?.id, 'low', 'a maximum of 0 is no limit');
  assert.equal(overlappingRule(rule('low', 0, 10), [low], projects), undefined, 'never with itself');
  const byName = rule('n', 0, 100, { project: 'Sample Project' });
  assert.equal(overlappingPairs([byName, rule('i', 50, 200, { project: 'p1' })], projects).length, 1, 'a project stored by name is the same project');
  assert.equal(overlappingPairs([low, { ...rule('off', 0, null), active: false }], projects).length, 0);
});

test('gaps in the general rules', () => {
  assert.deepEqual(uncoveredAmounts([rule('a', 0, 50000), rule('b', 50001, null)]), []);
  assert.deepEqual(uncoveredAmounts([rule('a', 1000, 50000), rule('b', 100000, 200000)]), [
    { above: null, below: 1000 }, { above: 50000, below: 100000 }, { above: 200000, below: null },
  ]);
  assert.deepEqual(uncoveredAmounts([rule('a', 0, null, { category: 'Rent' })]), [{ above: null, below: null }]);
});

/* ── workflow ───────────────────────────────────────────────────────────────────────────────── */

const step = (over = {}) => ({ id: 's', name: 'Bill Verification', description: '', tat: 8, assignmentType: 'User-based', assignedTo: ['u1'], actions: ['Verify'], uploadRequired: false, ...over });

test('a step that cannot be saved says why', () => {
  assert.equal(stepProblem(step()), null);
  assert.match(stepProblem(step({ assignedTo: [''] })), /at least one person/);
  assert.match(stepProblem(step({ actions: [] })), /action/);
  const range = (id, minAmount, maxAmount) => ({ id, minAmount, maxAmount, userId: 'u' });
  assert.match(stepProblem(step({ assignmentType: 'Amount-based', assignedTo: [range('a', 0, 100), range('b', 50, null)] })), /overlap/);
  assert.equal(stepProblem(step({ assignmentType: 'Amount-based', assignedTo: [range('a', 0, 100), range('b', 100, null)] })), null);
  assert.equal(stepProblem(step({ assignmentType: 'Payment-owner', assignedTo: [] })), null);
});

test('a step worth a second look', () => {
  const twin = step({ id: 't', name: ' bill verification ' });
  assert.equal(stepWarnings(step(), [step(), twin]).length, 1);
  assert.equal(stepWarnings(step({ actions: ['On Hold'] }), [step()]).length, 1);
  assert.equal(masterPersonFor(step()), 'The verifier on the master');
  assert.equal(masterPersonFor(step({ name: 'Site check' })), null);
});

test('no step name makes an unpaid bill read as paid', () => {
  for (const name of ['Bill receipt', 'Final closure', 'Receipt & Closure']) assert.equal(stepStatus({ name }), 'Generated', name);
});

test('what a workflow from before payments moved to Expenses loses when it is saved', () => {
  const approve = step({ id: '3', name: 'Payment Approval', actions: ['Approve', 'Create Expense Request', 'On Hold'] });
  const pay = step({ id: '4', name: 'Payment Processing', actions: ['Record Payment', 'Payment Failed', 'On Hold'] });
  const close = step({ id: '5', name: 'Receipt & Closure', actions: ['Close', 'Return for Correction'] });
  const retired = retiredParts([step(), approve, pay, close]);
  assert.deepEqual(retired.steps.map((item) => item.name), ['Payment Processing', 'Receipt & Closure']);
  assert.deepEqual(retired.trimmed, ['Payment Approval']);
  assert.equal(retiredParts([step(), step({ id: '6', actions: ['On Hold'] })]), null, 'a step that only holds is not a payment step');
  assert.equal(retiredParts([]), null);
});

test('a workflow without a bill or an approval says so, and can still be saved', () => {
  const collect = step({ id: '1', name: 'Bill Collection', actions: ['Submit Bill'] });
  const approve = step({ id: '3', name: 'Payment Approval', actions: ['Approve'] });
  assert.deepEqual(workflowGaps([collect, step(), approve]), []);
  assert.deepEqual(workflowGaps([collect, step()]).map((gap) => gap.key), ['no-approval']);
  assert.deepEqual(workflowGaps([step()]).map((gap) => gap.key), ['no-bill', 'no-approval']);
});

/* ── TDS and GST register ───────────────────────────────────────────────────────────────────── */

const bill = (over = {}) => ({ id: 'p', masterId: 'm', title: 'Office rent', vendorName: 'Sample  Estates', category: 'Rent', status: 'Closed', billAmount: 11800, expectedAmount: 11800, settledAmount: 11800, paidAmount: 10800, ...over });
const paid = (id, over = {}) => ({ id, paymentId: 'p', paymentDate: '2026-06-10', amount: 10800, tdsAmount: 1000, gstAmount: 1800, ...over });
const vendor = { id: 'v', name: 'sample estates', pan: 'ABCDE1234F', gstin: '', status: 'Active' };
const build = (over = {}) => buildTaxRows({ instalments: [paid('1')], payments: [bill()], masters: [{ id: 'm', tdsApplicable: true, gstApplicable: true }], vendors: [vendor], ...over });

test('one row per instalment, with the vendor found by name', () => {
  const [row] = build();
  assert.deepEqual([row.pan, row.gstin, row.taxable, row.gst, row.tds, row.paid], ['ABCDE1234F', '', 10000, 1800, 1000, 10800]);
  assert.deepEqual([row.noTds, row.noPan, row.noGstin], [false, false, true]);
});

test('a bill paid in parts is counted once, and TDS on any part is TDS taken', () => {
  const rows = build({ instalments: [paid('1', { amount: 5000, tdsAmount: 0, gstAmount: 0 }), paid('2', { amount: 5800, paymentDate: '2026-07-02' })] });
  assert.equal(rows.length, 2);
  assert.equal(billTotal(rows, 'billAmount'), 11800);
  assert.ok(rows.every((row) => !row.noTds));
  assert.equal(groupTaxRows(rows, (row) => row.paymentDate.slice(0, 7)).length, 2);
});

test('the taxable value is left out where the GST of the bill is not known', () => {
  assert.equal(build({ instalments: [paid('1', { gstAmount: 0 })] })[0].taxable, null);
  assert.equal(build({ payments: [bill({ settledAmount: 5000 })] })[0].taxable, null, 'part paid: more GST may follow');
  assert.equal(build({ payments: [] })[0].billAmount, null);
  assert.equal(build({ payments: [bill({ deleted: true })] }).length, 0);
});

test('a manual bill states its GST once', () => {
  const manual = bill({ masterId: '', taxAmount: 1800, tdsAmount: 1000, netPayableAmount: 10800 });
  const rows = build({ payments: [manual], instalments: [paid('1', { gstAmount: 0, tdsAmount: 0 }), paid('2', { gstAmount: 0, tdsAmount: 0, paymentDate: '2026-08-01' })] });
  assert.equal(rows.reduce((sum, row) => sum + row.gst, 0), 1800);
  assert.equal(rows[0].taxable, 10000);
  assert.ok(rows.every((row) => row.noTds), 'the bill carries TDS and no payment took it');
  // Stored without its tax, as manual bills once were: 10,000 + 1,800 − 1,000.
  assert.equal(build({ payments: [{ ...manual, billAmount: 10000 }], instalments: [paid('1', { gstAmount: 0 })] })[0].taxable, 10000);
});

test('TDS quarters run April to March', () => {
  assert.deepEqual(tdsQuarters('2026-27').map((quarter) => [quarter.from, quarter.to]), [
    ['2026-04-01', '2026-06-30'], ['2026-07-01', '2026-09-30'], ['2026-10-01', '2026-12-31'], ['2027-01-01', '2027-03-31'],
  ]);
});

/* ── missing documents ──────────────────────────────────────────────────────────────────────── */

const RULES = { billRequired: true, proofRequired: true, referenceRequired: true };
const complete = bill({
  billNumber: 'B-1', billReceivedDate: '2026-06-01', paymentDate: '2026-06-10',
  documentReferences: [{ action: 'Submit Bill' }, { action: 'Record Payment' }],
});

test('nothing is missing from a complete payment, nor asked of one that has no bill yet', () => {
  assert.deepEqual(missingFrom(complete, [{ amount: 1, mode: 'NEFT', transactionReference: 'U1' }], RULES), []);
  assert.deepEqual(missingFrom(bill({ status: 'Awaiting Bill', billAmount: 0, paidAmount: 0 }), [], RULES), []);
  assert.deepEqual(missingFrom(bill({ status: 'On Hold', billAmount: 0, paidAmount: 0 }), [], RULES), []);
  assert.deepEqual(missingFrom(bill({ status: 'Cancelled' }), [], RULES), []);
});

test('what is missing, and since when', () => {
  const bare = bill({ status: 'Paid', paymentDate: '2026-06-10' });
  assert.deepEqual(missingFrom(bare, [{ amount: 1, mode: 'NEFT' }], RULES), ['bill-document', 'bill-number', 'bill-date', 'reference', 'proof']);
  assert.deepEqual(missingFrom(bare, [{ amount: 1, mode: 'Cash' }], { ...RULES, billRequired: false, proofRequired: false }), []);
  assert.deepEqual(missingFrom(bare, [{ amount: 1, mode: 'Cheque', chequeNumber: '12' }], { ...RULES, billRequired: false, proofRequired: false }), []);
  assert.deepEqual(missingFrom(bill({ status: 'Under Verification', paidAmount: 0 }), [], RULES), ['bill-document', 'bill-number', 'bill-date']);
  assert.equal(missingSince({ ...bare, billReceivedDate: '2026-06-01' }, ['proof']), '2026-06-10');
  assert.equal(missingSince({ ...bare, billReceivedDate: '2026-06-01' }, ['bill-number', 'proof']), '2026-06-01');
  assert.equal(missingSince(bare, ['bill-number']), '');
});
