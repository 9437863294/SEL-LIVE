import test from 'node:test';
import assert from 'node:assert/strict';
import {
  approvalConflictOf, bulkApprovalBlock, currentHandoverOf, dueText, durationText, isEnded, isReopenable, isReversed,
  mentionedIn, planReassignment, planReopen, planReversal, reminderBlock, reminderRecipients, reversalBlock, workflowProgress,
} from '../src/lib/recurring-payments-action-rules.ts';
import { routeRecurringWorkflow } from '../src/lib/recurring-payments-workflow.ts';
import { effectiveStatus, hasPaymentProof, outstandingAmountOf } from '../src/lib/recurring-payments-obligation.ts';

const HOUR = 3_600_000;
const at = (hours) => ({ seconds: (Date.UTC(2026, 11, 1) + hours * HOUR) / 1000 });
const workflow = [
  { id: '1', name: 'Bill Collection', tat: 24, assignmentType: 'Payment-owner', assignedTo: [], actions: ['Submit Bill', 'On Hold'], uploadRequired: true },
  { id: '2', name: 'Bill Verification', tat: 16, assignmentType: 'User-based', assignedTo: ['verifier'], actions: ['Verify', 'Reject'], uploadRequired: false },
  { id: '3', name: 'Payment Approval', tat: 8, assignmentType: 'Amount-based', assignedTo: [{ id: 'a', minAmount: 0, maxAmount: null, userId: 'approver' }], actions: ['Approve', 'Reject', 'On Hold'], uploadRequired: false },
  { id: '4', name: 'Payment Processing', tat: 8, assignmentType: 'User-based', assignedTo: ['cashier'], actions: ['Record Payment', 'Payment Failed'], uploadRequired: false },
  { id: '5', name: 'Receipt & Closure', tat: 8, assignmentType: 'User-based', assignedTo: ['closer'], actions: ['Close', 'Return for Correction'], uploadRequired: true },
];
const names = Object.fromEntries(workflow.map((step) => [step.id, step.name]));
const did = (stepId, action, userId, hours, comment = '') => ({ stepId, stepName: names[stepId], action, userId, userName: userId, comment, timestamp: at(hours) });
const payment = (over = {}) => ({
  id: 'p1', organizationId: 'default', masterId: 'm1', cycleKey: 'k', title: 'Office rent', vendorName: 'Sample Estates', category: 'Rent',
  dueDate: '2026-12-05', overdueDate: '2026-12-08', expectedAmount: 1000, paidAmount: 0, status: 'Awaiting Bill', workflowStatus: 'In Progress',
  currentStepId: '1', stage: 'Bill Collection', assignees: ['owner'], assignedTo: 'owner', backupAssignedTo: 'backup', workflowHistory: [], ...over,
});
const atApproval = (over = {}) => payment({ currentStepId: '3', stage: 'Payment Approval', status: 'Pending Approval', assignees: ['approver'], billAmount: 1000, ...over });
const paidUp = (over = {}) => payment({ currentStepId: '5', stage: 'Receipt & Closure', status: 'Paid', assignees: ['closer'], billAmount: 1000, paidAmount: 900, settledAmount: 1000, outstandingAmount: 0, paymentDate: '2026-12-04', transactionReference: 'UTR1', ...over });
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
  // Paid, but still waiting for somebody to close it.
  assert.equal(isEnded(paidUp()), false);
  assert.deepEqual(reassign(paidUp(), 'step', 'new').patch, { assignees: ['new'] });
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

test('reopening puts the payment back in somebody’s hands', () => {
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
  const processing = planReopen(closed, workflow, '4').patch;
  assert.equal(processing.currentApprovalLevel, 2);
  assert.deepEqual(processing.approvalCompletedBy, ['a']);
  // Settled in full: it keeps reading Paid, so it never turns Overdue with nothing owed.
  assert.equal(verify.status, 'Paid');
  assert.equal(effectiveStatus({ ...closed, ...verify }), 'Paid');
});

test('a reopened payment that still owes money reads as its step', () => {
  const cancelled = payment({ status: 'Cancelled', workflowStatus: 'Completed', currentStepId: null, assignees: [] });
  assert.equal(planReopen(cancelled, workflow, '1').patch.status, 'Awaiting Bill');
  assert.deepEqual(planReopen(cancelled, workflow, '1').patch.assignees, ['owner']);
  assert.equal(planReopen({ ...cancelled, paidAmount: 400, settledAmount: 400 }, workflow, '4').patch.status, 'Partially Paid');
  assert.throws(() => planReopen(cancelled, workflow, '5'), /still outstanding/);
  assert.throws(() => planReopen(cancelled, workflow, 'gone'), /no longer exists/);
  const nobody = workflow.map((step) => (step.id === '4' ? { ...step, assignedTo: [] } : step));
  assert.throws(() => planReopen(cancelled, nobody, '4'), /Nobody is set to work/);
  assert.throws(() => planReopen(payment(), workflow, '2'), /still in its workflow/);
});

test('reversing a transaction takes its money out and sends the payment back to be paid', () => {
  const receipt = { stepId: '4', action: 'Record Payment', reference: 'https://files/receipt.pdf', addedBy: 'cashier', addedAt: at(1), category: 'Payment Proof' };
  const item = paidUp({ documentReferences: [receipt] });
  const { patch, movedTo } = planReversal(item, tx({ receiptUrl: receipt.reference }), [], workflow);
  assert.equal(movedTo.id, '4');
  assert.deepEqual(
    [patch.paidAmount, patch.settledAmount, patch.outstandingAmount, patch.status, patch.currentStepId, patch.assignees, patch.paymentDate, patch.transactionReference],
    [0, 0, 1000, 'Payment Processing', '4', ['cashier'], '', ''],
  );
  assert.equal(outstandingAmountOf({ ...item, ...patch }), 1000);
  assert.equal(hasPaymentProof({ ...item, ...patch }), false);
  assert.equal(patch.documentReferences.length, 1);
  assert.equal('tdsAmount' in patch, false);
});

test('reversing one instalment keeps the others', () => {
  const item = payment({ currentStepId: '4', status: 'Partially Paid', assignees: ['cashier'], billAmount: 1000, paidAmount: 600, settledAmount: 650, paymentDate: '2026-12-06', transactionReference: 'B' });
  const first = tx({ id: 'a', amount: 200, tdsAmount: 50, paymentDate: '2026-12-02', transactionReference: 'A' });
  const second = tx({ id: 'b', amount: 400, tdsAmount: 0, paymentDate: '2026-12-06', transactionReference: 'B' });
  const gone = tx({ id: 'c', paymentDate: '2026-12-09', transactionReference: '', reversed: true });
  const { patch, movedTo } = planReversal(item, second, [first, gone], workflow);
  assert.equal(movedTo, undefined);
  assert.deepEqual([patch.paidAmount, patch.settledAmount, patch.outstandingAmount, patch.status, patch.paymentDate, patch.transactionReference], [200, 250, 750, 'Partially Paid', '2026-12-02', 'A']);
  assert.throws(() => planReversal(item, gone, [first, second], workflow), /already reversed/);
  assert.equal(isReversed(gone), true);
});

test('a cancelled payment stays cancelled; a closed one has to be reopened first', () => {
  assert.equal(planReversal(paidUp({ status: 'Cancelled', currentStepId: null }), tx(), [], workflow).patch.status, undefined);
  assert.match(reversalBlock({ status: 'Closed' }, { lockClosedPayments: false }), /Reopen it/);
  assert.match(reversalBlock({ status: 'Cancelled' }, { lockClosedPayments: true }), /locked/);
  assert.equal(reversalBlock({ status: 'Paid' }, { lockClosedPayments: true }), null);
  // No workflow at all: it becomes payable again rather than keeping "Paid" with money owed.
  assert.equal(planReversal(paidUp({ currentStepId: null }), tx(), [], workflow).patch.status, 'Approved');
});

test('the workflow line says who did each step and how long it took', () => {
  const now = Date.UTC(2026, 11, 1) + 30 * HOUR;
  const item = atApproval({
    workflowStartedAt: at(0), stepEnteredAt: at(26), workflowDeadline: at(34),
    workflowHistory: [did('1', 'Submit Bill', 'owner', 6), did('2', 'Verify', 'verifier', 26)],
  });
  const steps = workflowProgress(item, workflow, now);
  assert.deepEqual(steps.map((step) => step.state), ['done', 'done', 'current', 'waiting', 'waiting']);
  assert.deepEqual([steps[0].by, steps[0].tookMs], [['owner'], 6 * HOUR]);
  assert.equal(steps[1].tookMs, 20 * HOUR);
  assert.deepEqual([steps[2].holders, steps[2].tookMs, steps[2].deadline], [['approver'], 4 * HOUR, at(34).seconds * 1000]);
});

test('a step sent back or reopened is not shown as done', () => {
  const history = [did('1', 'Submit Bill', 'owner', 1), did('2', 'Verify', 'verifier', 2), did('3', 'Approve', 'approver', 3), did('4', 'Record Payment', 'cashier', 4), did('5', 'Close', 'closer', 5)];
  const states = (over) => workflowProgress(payment({ workflowStartedAt: at(0), workflowHistory: history, ...over }), workflow, 0).map((step) => step.state);
  assert.deepEqual(states({ currentStepId: '2' }), ['done', 'current', 'waiting', 'waiting', 'waiting']);
  assert.deepEqual(states({ currentStepId: null, status: 'Closed', workflowStatus: 'Completed' }), ['done', 'done', 'done', 'done', 'done']);
  assert.deepEqual(states({ currentStepId: null, status: 'Closed', workflowStatus: 'Completed', workflowHistory: history.slice(0, 4) }), ['done', 'done', 'done', 'done', 'skipped']);
  const rejected = [history[0], did('2', 'Reject', 'verifier', 2, 'Wrong vendor')];
  assert.deepEqual(states({ currentStepId: null, status: 'Rejected', workflowStatus: 'Rejected', workflowHistory: rejected }), ['done', 'stopped', 'waiting', 'waiting', 'waiting']);
  assert.deepEqual(states({ currentStepId: null, status: 'Cancelled', workflowStatus: 'Completed', workflowHistory: history.slice(0, 1) }), ['done', 'waiting', 'waiting', 'waiting', 'waiting']);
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
