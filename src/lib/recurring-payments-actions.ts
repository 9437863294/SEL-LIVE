'use client';

import {
  arrayUnion,
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  writeBatch,
  type DocumentReference,
  type Transaction,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { dispatchNotification, type NotificationPayload } from '@/lib/notifications';
import { addBusinessHours } from '@/lib/working-hours';
import {
  RP_COLLECTIONS,
  canSendToExpenses,
  currency,
  loadWorkingCalendar,
  mergeRecurringPaymentSettings,
  outstandingAmountOf,
  recurringDateOnly,
  routeRecurringWorkflow,
  type PaymentObligation,
  type PaymentTransaction,
  type RecurringPaymentSettings,
  type RecurringWorkflowHistoryEntry,
} from '@/lib/recurring-payments';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { loadRecurringWorkflow, syncRecurringPaymentApprovalInBackground } from '@/lib/recurring-payments-e-approval-service';
import { handOffToExpenses } from '@/lib/recurring-payments-expense-client';
import {
  REMINDER_AUDIT_ACTION,
  bulkApprovalBlock,
  cancelBlock,
  currentStepOf,
  deleteBlock,
  dueText,
  isApprovalStep,
  isReversed,
  millisOf,
  planReassignment,
  planReopen,
  planReversal,
  reminderBlock,
  reminderRecipients,
  reversalBlock,
  type RpActionFields,
  type RpTransaction,
  type StepHandover,
} from '@/lib/recurring-payments-action-rules';

/**
 * What an authorised person may do to a payment outside its workflow step: hand it to somebody else,
 * reopen it, remind whoever holds it, approve several at once, cancel or delete it, or reverse a
 * transaction recorded by hand before payments moved to Expenses. One implementation, used by the
 * register, the payment page and the approval centre, so each action checks, writes, audits and
 * notifies the same way wherever it is pressed.
 *
 * What is allowed and what changes is decided in `recurring-payments-action-rules.ts`, on the record
 * as it is inside the transaction — the row a screen holds may be minutes old. The caller checks the
 * role permission; the security rules check it again.
 *
 * Hand-overs and reopenings go to `auditLogs`, not to `workflowHistory`: the workflow queue's
 * "completed by me" list and the completion report both read every history entry as work done at that
 * step, and would credit it to whoever pressed the button.
 */

export interface RpActionActor {
  id: string;
  name: string;
  email?: string | null;
}

export interface RpPerson {
  id: string;
  name: string;
}

/** Each payment stands alone: one that cannot be done is reported and the rest carry on. */
export interface RpBulkResult {
  done: string[];
  failed: Array<{ id: string; title: string; reason: string }>;
  /** Done, with something still to see to: approved, but its expense request could not be raised. */
  notes?: Array<{ id: string; title: string; reason: string }>;
  /** Numbers of the expense requests raised along the way. */
  requestNos?: string[];
}

/** `owner` / `backup` change who the payment belongs to; `step` hands over the current step only. */
export type RpReassignTarget = 'owner' | 'backup' | 'step';

/* ── shared ─────────────────────────────────────────────────────────────────────────────────── */

const paymentRefOf = (paymentId: string) => doc(db, RP_COLLECTIONS.payments, paymentId);
const newAuditRef = (paymentId: string) => doc(collection(paymentRefOf(paymentId), RP_COLLECTIONS.auditLogs));
const pagePath = (paymentId: string) => `/recurring-payments/payments/${paymentId}`;

/** Firestore refuses `undefined` anywhere in a write. */
const defined = (fields: Record<string, unknown>) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

const isDenied = (error: unknown) => (error as { code?: string } | null)?.code === 'permission-denied';

function reasonOf(error: unknown): string {
  if (isDenied(error)) return 'Your role does not allow this change.';
  return error instanceof Error && error.message ? error.message : 'It could not be saved. Try again.';
}

async function each(payments: PaymentObligation[], work: (payment: PaymentObligation) => Promise<void>): Promise<RpBulkResult> {
  const result: RpBulkResult = { done: [], failed: [] };
  const byId = new Map(payments.map((payment) => [payment.id, payment]));
  // One at a time: each is a transaction with its own notifications, and a burst of them is how a
  // bulk action starts failing on contention.
  for (const payment of byId.values()) {
    try {
      await work(payment);
      result.done.push(payment.id);
    } catch (error) {
      result.failed.push({ id: payment.id, title: payment.title, reason: reasonOf(error) });
    }
  }
  return result;
}

async function loadSettings(organizationId: string): Promise<RecurringPaymentSettings> {
  const snapshot = await getDoc(doc(db, RP_COLLECTIONS.settings, organizationId.replace(/[^a-zA-Z0-9_-]/g, '_')));
  return mergeRecurringPaymentSettings(snapshot.data() as Partial<RecurringPaymentSettings> | undefined, organizationId);
}

async function readPayment(transaction: Transaction, ref: DocumentReference): Promise<PaymentObligation> {
  const snapshot = await transaction.get(ref);
  if (!snapshot.exists()) throw new Error('This payment no longer exists.');
  return { id: snapshot.id, ...snapshot.data() } as PaymentObligation;
}

function auditEntry(payment: PaymentObligation, actor: RpActionActor, action: string, summary: string, metadata: Record<string, unknown>) {
  return {
    organizationId: payment.organizationId,
    paymentId: payment.id,
    recordId: payment.id,
    page: pagePath(payment.id),
    action,
    summary,
    userId: actor.id,
    userName: actor.name,
    metadata: defined(metadata),
    createdAt: serverTimestamp(),
  };
}

/** Accounts for the configured working hours and holidays, as every other step deadline does. */
const deadlineFor = (tat: number, calendar: Awaited<ReturnType<typeof loadWorkingCalendar>>) =>
  Timestamp.fromMillis(addBusinessHours(new Date(), Math.max(1, tat), calendar.workingHours, calendar.holidays).getTime());

function notify(userIds: string[], payment: PaymentObligation, payload: Pick<NotificationPayload, 'title' | 'body' | 'severity' | 'stepName' | 'link'> & { type?: string }) {
  return dispatchNotification(
    { userIds: [...new Set(userIds)] },
    {
      type: 'recurring_payment_workflow',
      module: ACTIVITY_MODULES.RECURRING_PAYMENTS,
      itemId: payment.id,
      itemRef: payment.title,
      ...(defined(payload) as typeof payload),
    },
  );
}

const stageLink = (stepId?: string | null) => (stepId ? `/recurring-payments/stage/${stepId}` : '/recurring-payments/payments');

/** Names for the audit line; the obligation stores only ids. */
function nameLookup() {
  const known = new Map<string, string>();
  return async (userId: string | undefined): Promise<string> => {
    if (!userId) return 'nobody';
    if (!known.has(userId)) {
      const snapshot = await getDoc(doc(db, 'users', userId)).catch(() => null);
      known.set(userId, String(snapshot?.data()?.name || '') || 'a former user');
    }
    return known.get(userId)!;
  };
}

/* ── reassign ───────────────────────────────────────────────────────────────────────────────── */

const REASSIGN_AUDIT: Record<RpReassignTarget, string> = { owner: 'Owner changed', backup: 'Backup changed', step: 'Step handed over' };

export async function reassignPayments(
  payments: PaymentObligation[],
  input: { target: RpReassignTarget; to: RpPerson; reason: string },
  actor: RpActionActor,
): Promise<RpBulkResult> {
  const { target, to } = input;
  const reason = input.reason.trim();
  if (!to.id) throw new Error('Choose who takes over.');
  if (!reason) throw new Error('A reason is required.');
  const workflow = await loadRecurringWorkflow();
  const nameOf = nameLookup();

  return each(payments, async ({ id }) => {
    const paymentRef = paymentRefOf(id);
    const auditRef = newAuditRef(id);
    const outcome = await runTransaction(db, async (transaction) => {
      const current = await readPayment(transaction, paymentRef);
      const plan = planReassignment(current, workflow, { target, to, actorId: actor.id });
      const stepName = currentStepOf(current, workflow)?.name;
      const previousId = target === 'owner' ? current.assignedTo : target === 'backup' ? current.backupAssignedTo : undefined;
      const previous = target === 'step' ? (await Promise.all(plan.relieved.map(nameOf))).join(', ') || 'nobody' : await nameOf(previousId);
      const patch: Record<string, unknown> = { ...plan.patch, updatedAt: serverTimestamp() };
      if (target === 'step' && current.currentStepId) {
        const handover: StepHandover = {
          stepId: current.currentStepId, toId: to.id, toName: to.name, fromIds: plan.relieved,
          byId: actor.id, byName: actor.name, reason, at: Timestamp.now(),
        };
        patch.stepHandover = handover;
      }
      transaction.update(paymentRef, patch);
      const what = target === 'step' ? stepName || 'The current step' : target === 'owner' ? 'Owner' : 'Backup';
      transaction.set(auditRef, auditEntry(
        current, actor, REASSIGN_AUDIT[target],
        `${what}: ${previous} → ${to.name}.${target !== 'step' && plan.holdsStep ? ` ${stepName} moved with it.` : ''} Reason: ${reason}`,
        {
          reason, target, toUserId: to.id, fromUserIds: plan.relieved, step: stepName,
          before: defined({ assignedTo: current.assignedTo, backupAssignedTo: current.backupAssignedTo, assignees: current.assignees, approvalLevels: current.approvalLevels }),
          after: plan.patch,
        },
      ));
      return { current, plan, previous, stepName };
    });
    const { current, plan, previous, stepName } = outcome;

    await Promise.all([
      to.id === actor.id
        ? undefined
        : plan.holdsStep
          ? notify([to.id], current, {
              title: `Action required: ${stepName}`, severity: 'WARNING', stepName, link: stageLink(current.currentStepId),
              body: `${actor.name} handed ${current.title} to you. ${dueText(current, recurringDateOnly(new Date()))}. Reason: ${reason}`,
            })
          : notify([to.id], current, {
              type: 'record_assigned', title: target === 'owner' ? 'A payment is now yours' : 'You are now the backup for a payment', link: pagePath(id),
              body: `${actor.name} made you the ${target} of ${current.title}. Reason: ${reason}`,
            }),
      notify(plan.relieved.filter((userId) => userId !== actor.id), current, {
        type: 'record_assigned', title: 'A payment moved to somebody else', link: pagePath(id),
        body: `${current.title} is now with ${to.name}${target === 'step' ? '' : ` as its ${target}`}. No action is needed from you. Reason: ${reason}`,
      }),
    ]);
    syncRecurringPaymentApprovalInBackground(id, actor);
    logRecurringActivity(actor, REASSIGN_AUDIT[target], { from: previous, to: to.name, step: stepName, reason }, { recordId: id, recordRef: current.title });
  });
}

/* ── remind ─────────────────────────────────────────────────────────────────────────────────── */

export async function remindPayments(payments: PaymentObligation[], input: { message?: string }, actor: RpActionActor): Promise<RpBulkResult> {
  const message = input.message?.trim() || '';
  const workflow = await loadRecurringWorkflow();
  return each(payments, async ({ id }) => {
    const paymentRef = paymentRefOf(id);
    const [snapshot, earlier] = await Promise.all([
      getDoc(paymentRef),
      // The payment's own `lastReminderAt` is missing when the sender may remind but not change
      // payments, so the audit trail is asked as well.
      getDocs(query(collection(paymentRef, RP_COLLECTIONS.auditLogs), where('action', '==', REMINDER_AUDIT_ACTION))),
    ]);
    if (!snapshot.exists()) throw new Error('This payment no longer exists.');
    const current = { id: snapshot.id, ...snapshot.data() } as PaymentObligation;
    const lastReminder = Math.max(millisOf((current as RpActionFields).lastReminderAt), ...earlier.docs.map((entry) => millisOf(entry.data().createdAt)));
    const blocked = reminderBlock(current, actor.id, lastReminder, Date.now(), workflow);
    if (blocked) throw new Error(blocked);

    const step = currentStepOf(current, workflow);
    // Its bill steps are done and no request is live: what is left to do is on the payment's own page.
    const isToSend = canSendToExpenses(current, workflow);
    const stepName = step?.name || current.stage;
    const timing = dueText(current, recurringDateOnly(new Date()));
    const outstanding = outstandingAmountOf(current);
    const recipients = reminderRecipients(current).filter((userId) => userId !== actor.id);
    const sent = await notify(recipients, current, {
      type: 'recurring_payment_reminder',
      title: `Reminder: ${current.title}`,
      body: [
        `${timing}.`,
        outstanding > 0 ? `${currency(outstanding)} outstanding.` : '',
        step ? `It is waiting for you at ${step.name}.` : isToSend ? 'It has still to be sent to Expenses.' : '',
        message,
        `Sent by ${actor.name}.`,
      ].filter(Boolean).join(' '),
      severity: 'WARNING',
      stepName,
      link: step ? stageLink(step.id) : pagePath(id),
    });
    if (!sent) throw new Error('The reminder could not be delivered. Try again.');

    const audit = auditEntry(current, actor, REMINDER_AUDIT_ACTION, `${timing}.${message ? ` ${message}` : ''}`, { recipients, step: stepName, message: message || undefined });
    try {
      const batch = writeBatch(db);
      batch.update(paymentRef, { lastReminderAt: serverTimestamp(), lastReminderBy: actor.id });
      batch.set(newAuditRef(id), audit);
      await batch.commit();
    } catch (error) {
      // "Send Reminder" on its own may not change a payment; the audit entry records it instead.
      if (!isDenied(error)) console.warn('Reminder time could not be stored on the payment', error);
      await setDoc(newAuditRef(id), audit).catch((failure) => console.warn('Reminder was sent but not recorded', failure));
    }
    logRecurringActivity(actor, 'Send Payment Reminder', { timing, step: stepName, recipients: recipients.length, message: message || undefined }, { recordId: id, recordRef: current.title });
  });
}

/* ── approve ────────────────────────────────────────────────────────────────────────────────── */

/**
 * Approves each payment, then hands the ones whose workflow that finished to Expenses. The hand-off
 * comes after every approval, one at a time: requests of one department share a number series. An
 * approval stands whether or not its request could be raised — the payment keeps the reason.
 */
export async function approvePayments(payments: PaymentObligation[], input: { comment?: string }, actor: RpActionActor): Promise<RpBulkResult> {
  const comment = input.comment?.trim() || '';
  const organizationId = payments[0]?.organizationId || 'default';
  const [workflow, settings, calendar] = await Promise.all([loadRecurringWorkflow(), loadSettings(organizationId), loadWorkingCalendar()]);
  const finished: PaymentObligation[] = [];

  const result = await each(payments, async (payment) => {
    const paymentRef = paymentRefOf(payment.id);
    const auditRef = newAuditRef(payment.id);
    let outcome;
    try {
      outcome = await runTransaction(db, async (transaction) => {
        const current = await readPayment(transaction, paymentRef);
        const blocked = bulkApprovalBlock(current, workflow, settings.controls, actor.id, comment);
        if (blocked) throw new Error(blocked);
        const step = currentStepOf(current, workflow)!;
        const routed = routeRecurringWorkflow({ workflow, step, action: 'Approve', actorId: actor.id, payment: current });
        const history: RecurringWorkflowHistoryEntry = {
          action: 'Approve', comment, userId: actor.id, userName: actor.name, stepId: step.id, stepName: step.name, timestamp: Timestamp.now(),
        };
        transaction.update(paymentRef, {
          workflowHistory: arrayUnion(history),
          workflowStatus: routed.workflowStatus,
          status: routed.status,
          stage: routed.stage,
          currentStepId: routed.currentStepId,
          assignees: routed.assignees,
          currentApprovalLevel: routed.currentApprovalLevel,
          approvalCompletedBy: routed.approvalCompletedBy,
          stepEnteredAt: Timestamp.now(),
          workflowDeadline: routed.target ? deadlineFor(routed.target.tat, calendar) : current.workflowDeadline || null,
          updatedAt: Timestamp.now(),
        });
        transaction.set(auditRef, auditEntry(current, actor, 'Approve', `${step.name}: Approve`, { fromStep: step.name, destination: routed.stage, comment, source: 'Approved from a list' }));
        return { current, step, routed };
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      // The transaction wrote nothing, so without this entry a payment blocked by a missing
      // assignee leaves no trace once the message is dismissed. The workflow screen does the same.
      if (/No assignee is configured for/.test(message)) {
        await setDoc(newAuditRef(payment.id), auditEntry(payment, actor, 'Workflow action blocked', `Approve could not proceed. ${message} Set the people for that step, or an owner on the master.`, {})).catch(() => undefined);
        logRecurringActivity(actor, 'Workflow Action Blocked', { step: payment.stage, attempted: 'Approve', reason: message }, { recordId: payment.id, recordRef: payment.title });
      }
      throw error;
    }
    const { current, step, routed } = outcome;
    if (routed.workflowStatus === 'Completed') finished.push(current);
    await notify(routed.notify, current, {
      title: `Action required: ${routed.stage}`, severity: 'WARNING', stepName: routed.stage,
      body: `${current.title} has moved to your workflow queue.`, link: stageLink(routed.destinationStepId),
    });
    syncRecurringPaymentApprovalInBackground(current.id, actor);
    logRecurringActivity(actor, 'Workflow: Approve', { step: step.name, movedTo: routed.stage, comment: comment || undefined, source: 'Approved from a list' }, { recordId: current.id, recordRef: current.title });
  });

  const notes: NonNullable<RpBulkResult['notes']> = [];
  const requestNos: string[] = [];
  for (const payment of finished) {
    const outcome = await handOffToExpenses(payment.id);
    if (outcome?.ok) requestNos.push(outcome.requestNo);
    else if (outcome) notes.push({ id: payment.id, title: payment.title, reason: outcome.reason });
  }
  return { ...result, notes, requestNos };
}

/* ── reopen ─────────────────────────────────────────────────────────────────────────────────── */

export async function reopenPayment(payment: PaymentObligation, input: { stepId: string; reason: string }, actor: RpActionActor): Promise<void> {
  const reason = input.reason.trim();
  if (!reason) throw new Error('A reason is required.');
  const [workflow, settings, calendar] = await Promise.all([loadRecurringWorkflow(), loadSettings(payment.organizationId || 'default'), loadWorkingCalendar()]);
  if (!settings.controls.allowAuthorizedReopen) throw new Error('Reopening is switched off in Settings › Organization.');
  const paymentRef = paymentRefOf(payment.id);
  const auditRef = newAuditRef(payment.id);
  try {
    const { current, plan } = await runTransaction(db, async (transaction) => {
      const current = await readPayment(transaction, paymentRef);
      const plan = planReopen(current, workflow, input.stepId);
      const mirror = current.eApproval;
      const hasMirror = Boolean(mirror?.requestId && !mirror.detachedAt);
      transaction.update(paymentRef, {
        ...plan.patch,
        stepHandover: null,
        stepEnteredAt: Timestamp.now(),
        workflowDeadline: deadlineFor(plan.step.tat, calendar),
        reopenedAt: Timestamp.now(),
        reopenedBy: actor.id,
        updatedAt: Timestamp.now(),
        // Its E-Approval request is already decided. Left linked, the next sync would read that old
        // decision as a new one and close the payment again; unlinked, a fresh request is raised.
        ...(hasMirror ? { eApproval: deleteField() } : {}),
      });
      transaction.set(auditRef, auditEntry(current, actor, 'Payment reopened', `${current.status} → ${plan.step.name}. Reason: ${reason}`, {
        reason, step: plan.step.name, assignees: plan.patch.assignees,
        before: defined({ status: current.status, stage: current.stage, currentApprovalLevel: current.currentApprovalLevel, approvalCompletedBy: current.approvalCompletedBy }),
        earlierApproval: hasMirror ? mirror?.referenceNo || mirror?.requestId : undefined,
      }));
      return { current, plan };
    });
    await notify(plan.patch.assignees, current, {
      title: `Action required: ${plan.step.name}`, severity: 'WARNING', stepName: plan.step.name, link: stageLink(plan.step.id),
      body: `${actor.name} reopened ${current.title}. Reason: ${reason}`,
    });
    syncRecurringPaymentApprovalInBackground(payment.id, actor);
    logRecurringActivity(actor, 'Reopen Payment', { previousStatus: current.status, step: plan.step.name, reason }, { recordId: payment.id, recordRef: current.title });
  } catch (error) {
    throw new Error(reasonOf(error));
  }
}

/* ── cancel and delete ──────────────────────────────────────────────────────────────────────── */

/**
 * Ends a payment that is not to be paid. Decided on the record as it is now: a payment approved a
 * moment ago may already be with Expenses, where cancelling only here would leave it to be paid.
 */
export async function cancelPayment(payment: PaymentObligation, input: { reason: string }, actor: RpActionActor): Promise<void> {
  const reason = input.reason.trim();
  if (!reason) throw new Error('A reason is required.');
  const paymentRef = paymentRefOf(payment.id);
  const auditRef = newAuditRef(payment.id);
  try {
    const current = await runTransaction(db, async (transaction) => {
      const current = await readPayment(transaction, paymentRef);
      const blocked = cancelBlock(current);
      if (blocked) throw new Error(blocked);
      transaction.update(paymentRef, { status: 'Cancelled', workflowStatus: 'Completed', currentStepId: null, assignees: [], updatedAt: serverTimestamp() });
      transaction.set(auditRef, {
        ...auditEntry(current, actor, 'Payment cancelled', `${current.status} → Cancelled. Reason: ${reason}`, { reason, expenseRequestNo: current.expense?.requestNo }),
        reason, previousValue: { status: current.status }, newValue: { status: 'Cancelled' },
      });
      return current;
    });
    logRecurringActivity(actor, 'Cancel Payment', { previousStatus: current.status, reason }, { recordId: payment.id, recordRef: current.title });
  } catch (error) {
    throw new Error(reasonOf(error));
  }
  // Withdraws a mirrored E-Approval request, which would otherwise stay open on a dead payment.
  syncRecurringPaymentApprovalInBackground(payment.id, actor);
}

/**
 * Hides a payment (see `visibleObligations`), which is not the same as cancelling it: a cancelled one
 * stays on the register as a decision, while deleting withdraws a record that should never have
 * existed and keeps its trail.
 */
export async function deletePayment(payment: PaymentObligation, actor: RpActionActor): Promise<void> {
  const paymentRef = paymentRefOf(payment.id);
  const auditRef = newAuditRef(payment.id);
  try {
    const current = await runTransaction(db, async (transaction) => {
      const current = await readPayment(transaction, paymentRef);
      const blocked = deleteBlock(current);
      if (blocked) throw new Error(blocked);
      transaction.update(paymentRef, { deleted: true, deletedAt: serverTimestamp(), deletedBy: actor.id, updatedAt: serverTimestamp() });
      transaction.set(auditRef, {
        ...auditEntry(current, actor, 'Payment deleted', `${current.title} (${current.status}) hidden from registers and reports`, {}),
        previousValue: { deleted: false, status: current.status }, newValue: { deleted: true },
      });
      return current;
    });
    logRecurringActivity(actor, 'Delete Payment', { status: current.status, dueDate: current.dueDate }, { recordId: payment.id, recordRef: current.title });
  } catch (error) {
    throw new Error(reasonOf(error));
  }
  syncRecurringPaymentApprovalInBackground(payment.id, actor);
}

/* ── reverse a hand-recorded transaction ────────────────────────────────────────────────────── */

/**
 * Marks the transaction `reversed` and takes its money back out of the payment, in one transaction.
 * The security rules allow no deletes here, and the entry is worth keeping: it is shown struck
 * through, with who removed it and why. What is owed again then waits to be sent to Expenses.
 */
export async function deleteTransaction(payment: PaymentObligation, transaction: PaymentTransaction, input: { reason: string }, actor: RpActionActor): Promise<void> {
  const reason = input.reason.trim();
  if (!reason) throw new Error('A reason is required.');
  const paymentRef = paymentRefOf(payment.id);
  const transactions = collection(paymentRef, RP_COLLECTIONS.transactions);
  const auditRef = newAuditRef(payment.id);
  try {
    const [workflow, settings, before, listed] = await Promise.all([
      loadRecurringWorkflow(), loadSettings(payment.organizationId || 'default'), getDoc(paymentRef), getDocs(transactions),
    ]);
    const { current, target, plan } = await runTransaction(db, async (write) => {
      const current = await readPayment(write, paymentRef);
      const blocked = reversalBlock(current, settings.controls);
      if (blocked) throw new Error(blocked);
      // A Firestore transaction cannot run a query, so the list was read just before it. Totals that
      // moved since mean one was reversed or paid in between, which that list does not show.
      if (Number(current.settledAmount || 0) !== Number(before.data()?.settledAmount || 0)) throw new Error('This payment changed while you were reversing. Check it and try again.');
      const rows: RpTransaction[] = [];
      for (const item of listed.docs) {
        const snapshot = await write.get(item.ref);
        if (snapshot.exists()) rows.push({ id: snapshot.id, ...snapshot.data() } as RpTransaction);
      }
      const target = rows.find((item) => item.id === transaction.id);
      if (!target) throw new Error('This transaction no longer exists.');
      const plan = planReversal(current, target, rows.filter((item) => item.id !== target.id), workflow);
      write.update(doc(transactions, target.id), {
        reversed: true,
        reversedAt: Timestamp.now(),
        reversedBy: actor.id,
        reversedByName: actor.name,
        reversedReason: reason,
        reversedReference: target.transactionReference || '',
        transactionReference: '',
        updatedAt: Timestamp.now(),
        updatedBy: actor.id,
      });
      write.update(paymentRef, {
        ...plan.patch,
        ...(plan.isToSend ? { stepEnteredAt: Timestamp.now(), workflowDeadline: null } : {}),
        updatedAt: Timestamp.now(),
      });
      write.set(auditRef, auditEntry(current, actor, 'Transaction reversed',
        `${currency(target.amount)} paid on ${target.paymentDate} by ${target.mode}${target.transactionReference ? ` (${target.transactionReference})` : ''}.${plan.isToSend ? ' What is owed again waits to be sent to Expenses.' : ''} Reason: ${reason}`,
        {
          reason, transactionId: target.id,
          transaction: defined({
            amount: target.amount, mode: target.mode, paymentDate: target.paymentDate, transactionReference: target.transactionReference, chequeNumber: target.chequeNumber,
            bankAccount: target.bankAccount, tdsAmount: target.tdsAmount, gstAmount: target.gstAmount, deductionAmount: target.deductionAmount, adjustmentAmount: target.adjustmentAmount,
          }),
          before: defined({ status: current.status, paidAmount: current.paidAmount, settledAmount: current.settledAmount, outstandingAmount: current.outstandingAmount }),
          after: defined({ status: plan.patch.status, paidAmount: plan.patch.paidAmount, settledAmount: plan.patch.settledAmount, outstandingAmount: plan.patch.outstandingAmount }),
        },
      ));
      return { current, target, plan };
    });
    const owner = current.assignedTo || current.backupAssignedTo;
    if (plan.isToSend && owner && owner !== actor.id) {
      await notify([owner], current, {
        title: `To be paid again: ${current.title}`, severity: 'WARNING', link: pagePath(payment.id),
        body: `${actor.name} reversed a payment of ${currency(target.amount)}. ${currency(plan.patch.outstandingAmount || 0)} is outstanding and has still to be sent to Expenses.`,
      });
    }
    syncRecurringPaymentApprovalInBackground(payment.id, actor);
    logRecurringActivity(actor, 'Reverse Payment Transaction', {
      transactionAmount: target.amount, transactionDate: target.paymentDate, transactionReference: target.transactionReference || undefined, reason, waitsToBeSent: plan.isToSend || undefined,
    }, { recordId: payment.id, recordRef: current.title });
  } catch (error) {
    // The security rules know no "Delete Transaction" on a transaction; they ask for one of these.
    if (isDenied(error)) throw new Error('Your role also needs Edit Transaction (Payment Processing) to reverse a transaction.');
    throw new Error(reasonOf(error));
  }
}

/* ── for the screens ────────────────────────────────────────────────────────────────────────── */

/** A payment's transactions without the reversed ones: what every total is taken from. */
export const liveTransactions = <T extends object>(transactions: T[]): T[] => transactions.filter((transaction) => !isReversed(transaction));

/** Whether handing over this payment's current step hands over an approval. */
export function isAtApproval(payment: PaymentObligation, workflow: Parameters<typeof currentStepOf>[1]): boolean {
  const step = currentStepOf(payment, workflow);
  return Boolean(step && isApprovalStep(step));
}
