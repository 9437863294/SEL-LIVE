import test from 'node:test';
import assert from 'node:assert/strict';
import {
  approvalConflictOf, bulkApprovalBlock, cancelBlock, currentHandoverOf, deleteBlock, dueText, durationText, expenseJourney, expenseLockOf, isBillCorrectable, isEnded,
  isFromBank, isReopenable, isReversed, mentionedIn, millisOf, paymentPlaceOf, planReassignment, planReopen, planReversal, reminderBlock, reminderRecipients, reversalBlock, workflowProgress,
} from '../src/lib/recurring-payments-action-rules.ts';
import { billSteps, canSendToExpenses, isAutoSendable } from '../src/lib/recurring-payments-expense.ts';
import { routeRecurringWorkflow } from '../src/lib/recurring-payments-workflow.ts';
import { effectiveStatus, hasPaymentProof, outstandingAmountOf } from '../src/lib/recurring-payments-obligation.ts';

const HOUR = 3_600_000;
const at = (hours) => ({ seconds: (Date.UTC(2026, 11, 1) + hours * HOUR) / 1000 });
/** As an organization saved it before payments moved to Expenses; `workflow` is what a bill goes through now. */
const saved = [
  { id: '1', name: 'Bill Collection', tat: 24, assignmentType: 'Payment-owner', assignedTo: [], actions: ['Submit Bill', 'On Hold'], uploadRequired: true },
  { id: '2', name: 'Bill Verification', tat: 16, assignmentType: 'User-based', assignedTo: ['verifier'], actions: ['Verify', 'Reject'], uploadRequired: false },
  { id: '3', name: 'Payment Approval', tat: 8, assignmentType: 'Amount-based', assignedTo: [{ id: 'a', minAmount: 0, maxAmount: null, userId: 'approver' }], actions: ['Approve', 'Reject', 'On Hold'], uploadRequired: false },
  { id: '4', name: 'Payment Processing', tat: 8, assignmentType: 'User-based', assignedTo: ['cashier'], actions: ['Record Payment', 'Payment Failed'], uploadRequired: false },
  { id: '5', name: 'Receipt & Closure', tat: 8, assignmentType: 'User-based', assignedTo: ['closer'], actions: ['Close', 'Return for Correction'], uploadRequired: true },
];
const workflow = billSteps(saved);
const names = Object.fromEntries(saved.map((step) => [step.id, step.name]));
const did = (stepId, action, userId, hours, comment = '') => ({ stepId, stepName: names[stepId], action, userId, userName: userId, comment, timestamp: at(hours) });
const payment = (over = {}) => ({
  id: 'p1', organizationId: 'default', masterId: 'm1', cycleKey: 'k', title: 'Office rent', vendorName: 'Sample Estates', category: 'Rent',
  dueDate: '2026-12-05', overdueDate: '2026-12-08', expectedAmount: 1000, paidAmount: 0, status: 'Awaiting Bill', workflowStatus: 'In Progress',
  currentStepId: '1', stage: 'Bill Collection', assignees: ['owner'], assignedTo: 'owner', backupAssignedTo: 'backup', workflowHistory: [], ...over,
});
const atApproval = (over = {}) => payment({ currentStepId: '3', stage: 'Payment Approval', status: 'Pending Approval', assignees: ['approver'], billAmount: 1000, ...over });
/** Paid by hand, and left at the closing step that is gone now. */
const paidUp = (over = {}) => payment({ currentStepId: '5', stage: 'Receipt & Closure', status: 'Paid', assignees: ['closer'], billAmount: 1000, paidAmount: 900, settledAmount: 1000, outstandingAmount: 0, paymentDate: '2026-12-04', transactionReference: 'UTR1', ...over });
const expense = (over = {}) => ({ state: 'sent', open: true, requestNo: 'S/PRJ/0007', stage: 'pending', label: 'At finance', receptionNo: 'REC/1', raisedAt: '2026-12-03T05:00:00.000Z', raisedByName: 'approver', stageSince: '2026-12-04T05:00:00.000Z', net: 1000, paid: 0, balance: 1000, vouchers: [], ...over });
const sent = (over = {}, link = {}) => payment({ currentStepId: null, workflowStatus: 'Completed', status: 'Payment Processing', stage: 'At finance', assignees: [], billAmount: 1000, expense: expense(link), expenseRequestNo: 'S/PRJ/0007', ...over });
const cameBack = (over = {}, link = {}) => sent({ status: 'Payment Failed', ...over }, { state: 'cancelled', stage: 'cancelled', label: 'Cancelled in Daily Requisition', problem: 'Daily Requisition cancelled or rejected it.', ...link });
const tx = (over = {}) => ({ id: 't1', paymentId: 'p1', paymentDate: '2026-12-04', amount: 900, tdsAmount: 100, gstAmount: 0, deductionAmount: 0, adjustmentAmount: 0, mode: 'NEFT', transactionReference: 'UTR1', createdAt: at(1), ...over });
const to = (id) => ({ id, name: id });
const reassign = (item, target, person, actorId = 'admin') => planReassignment(item, workflow, { target, to: to(person), actorId });

test('changing the owner moves a step the owner holds, and no other', () => {
  assert.deepEqual(reassign(payment(), 'owner', 'new'), { patch: { assignedTo: 'new', assignees: ['new'] }, holdsStep: true, relieved: ['owner'] });
  assert.deepEqual(reassign(atApproval(), 'owner', 'new').patch, { assignedTo: 'new' });
  // Handed to somebody by name: it stays with them.
  assert.deepEqual(reassign(payment({ assignees: ['stand-in'] }), 'owner', 'new').patch, { assignedTo: 'new' });
  assert.deepEqual(reassign(payment({ assignees: [] }), 'owner', 'new').patch, { assignedTo: 'new', assignees: ['new'] });
});

test('an entry step that names nobody is the owner’s too', () => {
  const steps = [{ ...workflow[0], assignmentType: 'User-based', assignedTo: [] }, ...workflow.slice(1)];
  assert.deepEqual(planReassignment(payment(), steps, { target: 'owner', to: to('new'), actorId: 'admin' }).patch.assignees, ['new']);
  const staffed = [{ ...workflow[0], assignmentType: 'User-based', assignedTo: ['clerk'] }, ...workflow.slice(1)];
  assert.equal(planReassignment(payment({ assignees: ['clerk'] }), staffed, { target: 'owner', to: to('new'), actorId: 'admin' }).patch.assignees, undefined);
});

test('the backup takes the step along only where the payment has no owner', () => {
  assert.deepEqual(reassign(payment(), 'backup', 'new').patch, { backupAssignedTo: 'new' });
  assert.deepEqual(reassign(payment({ assignedTo: '', assignees: ['backup'] }), 'backup', 'new').patch, { backupAssignedTo: 'new', assignees: ['new'] });
  assert.throws(() => reassign(payment(), 'backup', 'owner'), /already owns/);
});

test('ended, deleted and unstarted payments are refused with a reason', () => {
  assert.throws(() => reassign(payment({ status: 'Closed', currentStepId: null }), 'owner', 'new'), /closed/);
  assert.throws(() => reassign(payment({ deleted: true }), 'owner', 'new'), /deleted/);
  assert.throws(() => reassign(payment({ status: 'Scheduled', currentStepId: null, assignees: [] }), 'step', 'new'), /owner instead/);
  assert.throws(() => reassign(payment(), 'owner', 'owner'), /already the owner/);
  // Paid by hand and left at the closing step: that step is gone, so nobody holds it.
  assert.equal(isEnded(paidUp(), workflow), true);
  assert.throws(() => reassign(paidUp(), 'step', 'new'), /is paid, so nobody holds it/);
  // Paid, but reopened to a bill step: somebody does.
  assert.equal(isEnded(paidUp({ currentStepId: '2' }), workflow), false);
  assert.deepEqual(reassign(paidUp({ currentStepId: '2', assignees: ['verifier'] }), 'step', 'new').patch, { assignees: ['new'] });
  // Unpaid at a step that paid by hand, or approved: its owner can change, a step that is not there cannot.
  assert.throws(() => reassign(payment({ currentStepId: '4', status: 'Payment Processing' }), 'step', 'new'), /Send it to Expenses/);
  assert.throws(() => reassign(payment({ currentStepId: null, status: 'Approved', workflowStatus: 'Completed' }), 'step', 'new'), /bill steps are done/);
  assert.equal(reassign(payment({ currentStepId: null, status: 'Approved', workflowStatus: 'Completed', assignees: [] }), 'owner', 'new').patch.assignedTo, 'new');
});

test('an approval cannot be handed to the owner, the biller or the verifier', () => {
  assert.throws(() => reassign(atApproval(), 'step', 'owner', 'owner'), /owns this payment/);
  const history = [did('1', 'Submit Bill', 'clerk', 1), did('2', 'Verify', 'verifier', 2)];
  assert.throws(() => reassign(atApproval({ workflowHistory: history }), 'step', 'verifier'), /verified its bill/);
  assert.throws(() => reassign(atApproval({ workflowHistory: history }), 'step', 'clerk'), /submitted its bill/);
  assert.equal(approvalConflictOf(atApproval({ workflowHistory: history }), 'approver'), null);
  // Nor may the current approver be made the owner, which comes to the same.
  assert.throws(() => reassign(atApproval(), 'owner', 'approver'), /approving this payment now/);
  // Verification is not an approval: the owner may stand in there.
  assert.equal(reassign(payment({ currentStepId: '2', assignees: ['verifier'] }), 'step', 'owner').holdsStep, true);
});

test('a sequential approval stays with the new approver when it is routed on', () => {
  const item = atApproval({ approvalMode: 'Sequential', approvalLevels: ['a', 'b', 'c'], currentApprovalLevel: 2, assignees: ['b'], approvalCompletedBy: ['a'] });
  const plan = reassign(item, 'step', 'new');
  assert.deepEqual(plan.patch, { approvalLevels: ['a', 'new', 'c'], assignees: ['new'] });
  assert.deepEqual(plan.relieved, ['b']);
  const after = { ...item, ...plan.patch };
  const routed = routeRecurringWorkflow({ workflow, step: workflow[2], action: 'Approve', actorId: 'new', payment: after });
  assert.deepEqual(routed.assignees, ['c']);
  assert.throws(() => reassign(item, 'step', 'c'), /already an approver/);
  assert.throws(() => reassign(item, 'step', 'a'), /already an approver/);
});

test('a parallel approval hands over one signature, never all of them', () => {
  const item = atApproval({ approvalMode: 'Parallel', approvalLevels: ['a', 'b', 'c'], assignees: ['b', 'c'], approvalCompletedBy: ['a'] });
  const plan = reassign(item, 'step', 'new', 'b');
  assert.deepEqual(plan.patch, { approvalLevels: ['a', 'new', 'c'], assignees: ['new', 'c'] });
  assert.deepEqual(plan.relieved, ['b']);
  assert.throws(() => reassign(item, 'step', 'new', 'admin'), /2 approvers still have to sign/);
  assert.deepEqual(reassign({ ...item, assignees: ['c'], approvalCompletedBy: ['a', 'b'] }, 'step', 'new', 'admin').patch.assignees, ['new']);
});

test('reminders go to the holders, not twice within four hours, and not to oneself', () => {
  const now = Date.UTC(2026, 11, 1);
  assert.deepEqual(reminderRecipients(payment()), ['owner']);
  assert.deepEqual(reminderRecipients(payment({ status: 'Scheduled', currentStepId: null, assignees: [] })), ['owner']);
  assert.equal(reminderBlock(payment(), 'admin', 0, now), null);
  assert.match(reminderBlock(payment(), 'admin', now - HOUR, now), /1 hour ago/);
  assert.equal(reminderBlock(payment(), 'admin', now - 4 * HOUR, now), null);
  assert.match(reminderBlock(payment(), 'owner', 0, now), /waiting for you/);
  assert.match(reminderBlock(payment({ assignees: [] }), 'admin', 0, now), /Nobody holds/);
  assert.match(reminderBlock(payment({ status: 'Cancelled', currentStepId: null }), 'admin', 0, now), /cancelled/);
});

test('due text counts late from the end of grace', () => {
  assert.equal(dueText(payment(), '2026-12-04'), 'Due in 1 day');
  assert.equal(dueText(payment(), '2026-12-05'), 'Due today');
  assert.equal(dueText(payment(), '2026-12-07'), '2 days past due, in grace');
  assert.equal(dueText(payment(), '2026-12-10'), '2 days overdue');
});

test('approving from a list keeps every check of the workflow screen', () => {
  const controls = { requireBillBeforeApproval: true };
  const block = (item, actor = 'approver', comment = '') => bulkApprovalBlock(item, workflow, controls, actor, comment);
  assert.equal(block(atApproval()), null);
  assert.match(block(atApproval(), 'somebody'), /not assigned to you/);
  assert.match(block(atApproval({ billAmount: 0 })), /bill has not been submitted/);
  assert.match(block(atApproval({ varianceWarning: true })), /comment is needed/);
  assert.equal(block(atApproval({ varianceWarning: true }), 'approver', 'Tariff went up'), null);
  assert.match(block(payment(), 'owner'), /not an approval/);
  const withDocument = workflow.map((step) => (step.id === '3' ? { ...step, uploadRequired: true } : step));
  assert.match(bulkApprovalBlock(atApproval(), withDocument, controls, 'approver', ''), /needs a document/);
});

test('nothing is changed here while Expenses has the payment', () => {
  const lock = /With Expenses as request S\/PRJ\/0007\. Cancel it in Daily Requisition first\.$/;
  assert.match(expenseLockOf(sent()), lock);
  for (const target of ['owner', 'backup', 'step']) assert.throws(() => reassign(sent(), target, 'new'), lock);
  assert.equal(isReopenable(sent()), false);
  assert.throws(() => planReopen(sent(), workflow, '2'), lock);
  assert.match(cancelBlock(sent()), lock);
  assert.match(deleteBlock(sent()), lock);
  assert.match(reminderBlock(sent(), 'admin', 0, 0, workflow), /With Expenses as request S\/PRJ\/0007\. Nobody here holds it/);
  assert.equal(isBillCorrectable(sent()), false);
  // Paid that way: still not to be reopened or cancelled, and the reason names where to go.
  const paid = sent({ status: 'Paid', paidAmount: 1000, settledAmount: 1000 }, { stage: 'paid', label: 'Paid', open: false });
  assert.match(cancelBlock(paid), /Paid through Expenses as request S\/PRJ\/0007.*Bank Balance/);
  assert.match(expenseLockOf({ ...paid, expense: { ...paid.expense, manualPaid: true } }), /Daily Requisition/);
  assert.throws(() => planReopen(paid, workflow, '1'), /Paid through Expenses/);
});

test('cancelled in Daily Requisition, it can be corrected, reopened to a bill step or cancelled', () => {
  const item = cameBack();
  assert.equal(expenseLockOf(item), null);
  assert.equal(cancelBlock(item), null);
  assert.equal(isBillCorrectable(item), true);
  assert.equal(isReopenable(item), true);
  assert.equal(paymentPlaceOf(item, workflow), 'cancelled');
  assert.equal(planReopen(item, workflow, '2').patch.status, 'Under Verification');
  assert.equal(reassign(item, 'owner', 'new').patch.assignedTo, 'new');
  assert.equal(reminderBlock(item, 'admin', 0, 0, workflow), null);
  // Taken up again, the old cancellation is no longer where it stands.
  assert.equal(paymentPlaceOf({ ...item, ...planReopen(item, workflow, '2').patch }, workflow), 'bill');
  assert.equal(paymentPlaceOf({ ...item, status: 'Approved' }, workflow), 'to-send');
  assert.equal(isBillCorrectable({ ...item, status: 'Cancelled' }), false);
});

test('reopening goes to a step about the bill, and to no other', () => {
  const closed = paidUp({ status: 'Closed', workflowStatus: 'Completed', currentStepId: null, assignees: [], approvalLevels: ['a', 'b'], approvalMode: 'Sequential', currentApprovalLevel: 2, approvalCompletedBy: ['a'] });
  assert.equal(isReopenable(closed), true);
  assert.equal(isReopenable(payment()), false);
  const verify = planReopen(closed, workflow, '2').patch;
  assert.deepEqual(verify.assignees, ['verifier']);
  assert.equal(verify.workflowStatus, 'In Progress');
  // The approvals were given to figures that may now change.
  assert.equal(verify.currentApprovalLevel, 1);
  assert.deepEqual(verify.approvalCompletedBy, []);
  assert.deepEqual(planReopen(closed, workflow, '3').patch.assignees, ['a']);
  // Settled in full: it keeps reading Paid, so it never turns Overdue with nothing owed.
  assert.equal(verify.status, 'Paid');
  assert.equal(effectiveStatus({ ...closed, ...verify }), 'Paid');
  // The steps that paid and closed are refused even from a workflow that still holds them.
  for (const id of ['4', '5', 'gone']) assert.throws(() => planReopen(closed, saved, id), /no longer exists/);
});

test('a reopened payment that still owes money reads as its step, with what was paid still counted', () => {
  const cancelled = payment({ status: 'Cancelled', workflowStatus: 'Completed', currentStepId: null, assignees: [], billAmount: 1000 });
  assert.equal(planReopen(cancelled, workflow, '1').patch.status, 'Awaiting Bill');
  assert.deepEqual(planReopen(cancelled, workflow, '1').patch.assignees, ['owner']);
  const partPaid = { ...cancelled, paidAmount: 400, settledAmount: 400 };
  const { patch } = planReopen(partPaid, workflow, '3');
  assert.equal(patch.status, 'Pending Approval');
  assert.equal('paidAmount' in patch || 'settledAmount' in patch, false);
  assert.equal(outstandingAmountOf({ ...partPaid, ...patch }), 600);
  const nobody = workflow.map((step) => (step.id === '2' ? { ...step, assignedTo: [] } : step));
  assert.throws(() => planReopen(cancelled, nobody, '2'), /Nobody is set to work/);
  assert.throws(() => planReopen(payment(), workflow, '2'), /still in its workflow/);
  // A bill step that happens to be called a receipt is not a paid one.
  const named = workflow.map((step) => (step.id === '1' ? { ...step, name: 'Bill receipt' } : step));
  assert.equal(planReopen(cancelled, named, '1').patch.status, 'Generated');
});

test('reversing a hand-recorded transaction takes its money out and leaves the payment to be sent', () => {
  const receipt = { stepId: '4', action: 'Record Payment', reference: 'https://files/receipt.pdf', addedBy: 'cashier', addedAt: at(1), category: 'Payment Proof' };
  const item = paidUp({ documentReferences: [receipt] });
  const { patch, isToSend } = planReversal(item, tx({ receiptUrl: receipt.reference }), [], workflow);
  assert.equal(isToSend, true);
  assert.deepEqual(
    [patch.paidAmount, patch.settledAmount, patch.outstandingAmount, patch.status, patch.currentStepId, patch.assignees, patch.workflowStatus, patch.paymentDate, patch.transactionReference],
    [0, 0, 1000, 'Payment Processing', null, [], 'Completed', '', ''],
  );
  const after = { ...item, ...patch };
  assert.equal(outstandingAmountOf(after), 1000);
  assert.equal(hasPaymentProof(after), false);
  assert.equal(patch.documentReferences.length, 1);
  assert.equal('tdsAmount' in patch, false);
  // A person can send it; automation does not, because the money may only have been written down wrongly.
  assert.equal(canSendToExpenses(after, workflow), true);
  assert.equal(isAutoSendable(after), false);
  // The same with no step at all.
  const done = planReversal(paidUp({ currentStepId: null, workflowStatus: 'Completed' }), tx(), [], workflow).patch;
  assert.equal(canSendToExpenses({ ...paidUp(), ...done }, workflow), true);
});

test('reversing one instalment keeps the others', () => {
  const item = payment({ currentStepId: '4', status: 'Partially Paid', assignees: ['cashier'], billAmount: 1000, paidAmount: 600, settledAmount: 650, paymentDate: '2026-12-06', transactionReference: 'B' });
  const first = tx({ id: 'a', amount: 200, tdsAmount: 50, paymentDate: '2026-12-02', transactionReference: 'A' });
  const second = tx({ id: 'b', amount: 400, tdsAmount: 0, paymentDate: '2026-12-06', transactionReference: 'B' });
  const gone = tx({ id: 'c', paymentDate: '2026-12-09', transactionReference: '', reversed: true });
  const { patch, isToSend } = planReversal(item, second, [first, gone], workflow);
  assert.equal(isToSend, true);
  assert.deepEqual([patch.paidAmount, patch.settledAmount, patch.outstandingAmount, patch.status, patch.paymentDate, patch.transactionReference], [200, 250, 750, 'Partially Paid', '2026-12-02', 'A']);
  assert.equal(canSendToExpenses({ ...item, ...patch }, workflow), true);
  assert.throws(() => planReversal(item, gone, [first, second], workflow), /already reversed/);
  assert.equal(isReversed(gone), true);
});

test('a payment reopened to a bill step stays there when a transaction is reversed', () => {
  const { patch, isToSend } = planReversal(paidUp({ currentStepId: '3', assignees: ['approver'] }), tx(), [], workflow);
  assert.equal(isToSend, false);
  assert.deepEqual([patch.status, patch.outstandingAmount, 'currentStepId' in patch], ['Pending Approval', 1000, false]);
});

test('what Bank Balance paid is reversed there, and never what a request was raised after', () => {
  const voucher = tx({ source: 'Bank Balance' });
  assert.equal(isFromBank(voucher), true);
  assert.equal(isFromBank(tx()), false);
  assert.throws(() => planReversal(paidUp(), voucher, [], workflow), /Reverse its voucher in Bank Balance/);
  const unlocked = { lockClosedPayments: false };
  assert.match(reversalBlock(sent(), unlocked), /Request S\/PRJ\/0007 was raised for what was left/);
  assert.match(reversalBlock(cameBack(), unlocked), /can no longer be reversed/);
  assert.equal(reversalBlock(paidUp({ expense: { state: 'to-send', open: false } }), unlocked), null);
});

test('a cancelled payment stays cancelled; a closed one has to be reopened first', () => {
  assert.equal(planReversal(paidUp({ status: 'Cancelled', currentStepId: null }), tx(), [], workflow).patch.status, undefined);
  assert.match(reversalBlock({ status: 'Closed' }, { lockClosedPayments: false }), /Reopen it first/);
  assert.match(reversalBlock({ status: 'Cancelled' }, { lockClosedPayments: true }), /locked/);
  assert.equal(reversalBlock({ status: 'Paid' }, { lockClosedPayments: true }), null);
  assert.match(cancelBlock(paidUp({ status: 'Closed' })), /already closed/);
  assert.equal(cancelBlock(payment()), null);
  assert.match(deleteBlock(paidUp()), /Money is recorded/);
  assert.equal(deleteBlock(payment()), null);
});

test('the workflow line says who did each step and how long it took', () => {
  const now = Date.UTC(2026, 11, 1) + 30 * HOUR;
  const item = atApproval({
    workflowStartedAt: at(0), stepEnteredAt: at(26), workflowDeadline: at(34),
    workflowHistory: [did('1', 'Submit Bill', 'owner', 6), did('2', 'Verify', 'verifier', 26)],
  });
  const steps = workflowProgress(item, workflow, now);
  assert.deepEqual(steps.map((step) => step.state), ['done', 'done', 'current']);
  assert.deepEqual([steps[0].by, steps[0].tookMs], [['owner'], 6 * HOUR]);
  assert.equal(steps[1].tookMs, 20 * HOUR);
  assert.deepEqual([steps[2].holders, steps[2].tookMs, steps[2].deadline], [['approver'], 4 * HOUR, at(34).seconds * 1000]);
});

test('a step sent back or reopened is not shown as done', () => {
  const history = [did('1', 'Submit Bill', 'owner', 1), did('2', 'Verify', 'verifier', 2), did('3', 'Approve', 'approver', 3), did('4', 'Record Payment', 'cashier', 4), did('5', 'Close', 'closer', 5)];
  const states = (over) => workflowProgress(payment({ workflowStartedAt: at(0), workflowHistory: history, ...over }), workflow, 0).map((step) => step.state);
  assert.deepEqual(states({ currentStepId: '2' }), ['done', 'current', 'waiting']);
  assert.deepEqual(states({ currentStepId: null, status: 'Closed', workflowStatus: 'Completed' }), ['done', 'done', 'done']);
  assert.deepEqual(states({ currentStepId: null, status: 'Closed', workflowStatus: 'Completed', workflowHistory: [history[0], ...history.slice(2)] }), ['done', 'skipped', 'done']);
  // Left at a step that paid by hand: all of the bill's steps are behind it.
  assert.deepEqual(states({ currentStepId: '4', status: 'Payment Processing', workflowHistory: [history[0], history[2]] }), ['done', 'skipped', 'done']);
  assert.deepEqual(states({ currentStepId: null, status: 'Payment Failed', workflowStatus: 'Completed', workflowHistory: history.slice(0, 3) }), ['done', 'done', 'done']);
  const rejected = [history[0], did('2', 'Reject', 'verifier', 2, 'Wrong vendor')];
  assert.deepEqual(states({ currentStepId: null, status: 'Rejected', workflowStatus: 'Rejected', workflowHistory: rejected }), ['done', 'stopped', 'waiting']);
  assert.deepEqual(states({ currentStepId: null, status: 'Cancelled', workflowStatus: 'Completed', workflowHistory: history.slice(0, 1) }), ['done', 'waiting', 'waiting']);
  // A step that once approved and paid in one go: the old payment entry still says it was done.
  const joined = [...workflow.slice(0, 2), { ...workflow[2], actions: ['Approve', 'Record Payment'] }];
  const byHand = [...history.slice(0, 2), did('3', 'Record Payment', 'cashier', 3)];
  assert.equal(workflowProgress(payment({ currentStepId: null, status: 'Closed', workflowStatus: 'Completed', workflowHistory: byHand }), joined, 0)[2].state, 'done');
});

test('after its bill steps the line follows the payment through Expenses to paid', () => {
  const line = (item) => expenseJourney(item, workflow).map((stop) => `${stop.id}:${stop.state}:${stop.label}`);
  const approved = payment({ status: 'Approved', workflowStatus: 'Completed', currentStepId: null, assignees: [], billAmount: 1000 });
  assert.deepEqual(line(payment()), ['expenses:waiting:Not started', 'requisition:waiting:Not started', 'paid:waiting:Not paid yet']);
  assert.equal(line(approved)[0], 'expenses:current:Waiting to be sent');
  assert.equal(line({ ...approved, expense: { state: 'to-send', open: false, problem: 'Not known: project.' } })[0], 'expenses:current:Not sent yet');
  assert.deepEqual(line(sent({}, { stage: 'not-received', label: 'With Expenses', receptionNo: '' })), ['expenses:current:Not received yet', 'requisition:waiting:Not started', 'paid:waiting:Not paid yet']);
  assert.deepEqual(line(sent()), ['expenses:done:Request raised', 'requisition:current:At finance', 'paid:waiting:Not paid yet']);
  assert.equal(line(sent({ status: 'Partially Paid' }, { stage: 'part-paid', label: 'Part paid' }))[2], 'paid:waiting:Part paid');
  assert.deepEqual(line(sent({ status: 'Paid' }, { stage: 'paid', label: 'Paid', paidOn: '2026-12-08', linkedByHand: true })), ['expenses:done:Request linked', 'requisition:done:Sent for payment', 'paid:done:Paid']);
  assert.equal(expenseJourney(sent({ status: 'Paid' }, { stage: 'paid', label: 'Paid', paidOn: '2026-12-08' }), workflow)[2].day, '2026-12-08');
  assert.deepEqual(line(cameBack()), ['expenses:done:Request raised', 'requisition:stopped:Cancelled', 'paid:waiting:Not paid yet']);
  assert.equal(line(cameBack({}, { receptionNo: '', label: 'Request not found' }))[0], 'expenses:stopped:Request not found');
  assert.equal(line(cameBack({ status: 'Cancelled' }))[1], 'requisition:stopped:Cancelled', 'cancelled here as well: how far it got is not forgotten');
  assert.equal(line(cameBack({ currentStepId: '2', status: 'Under Verification', workflowStatus: 'In Progress' }))[0], 'expenses:waiting:Not started');
  // Paid here by hand, before any of this: no request to show.
  assert.deepEqual(line(paidUp({ status: 'Closed' })), ['paid:done:Recorded by hand']);
});

test('the server’s times are read as well as Firestore’s', () => {
  assert.equal(millisOf('2026-12-04T05:00:00.000Z'), Date.UTC(2026, 11, 4, 5));
  assert.equal(millisOf(at(1)), Date.UTC(2026, 11, 1, 1));
  assert.equal(millisOf(''), 0);
});

test('a hand-over is current only while its step is', () => {
  const stepHandover = { stepId: '3', toId: 'new', fromIds: ['approver'] };
  assert.equal(currentHandoverOf(atApproval({ assignees: ['new'], stepHandover })), stepHandover);
  assert.equal(currentHandoverOf(atApproval({ currentStepId: '4', assignees: ['cashier'], stepHandover })), null);
  assert.equal(currentHandoverOf(atApproval()), null);
});

test('a mention reaches the person named, not a shorter namesake', () => {
  const people = [{ id: '1', name: 'Asha' }, { id: '2', name: 'Asha Sample' }, { id: '3', name: 'Ravi' }];
  assert.deepEqual(mentionedIn('Please check @Asha Sample', people).map((person) => person.id), ['2']);
  assert.deepEqual(mentionedIn('@asha and @RAVI', people).map((person) => person.id), ['1', '3']);
  assert.deepEqual(mentionedIn('no one', people), []);
});

test('durations read in one unit', () => {
  assert.equal(durationText(5 * 60_000), '5 min');
  assert.equal(durationText(6 * HOUR), '6 h');
  assert.equal(durationText(72 * HOUR), '3 days');
});
