import type {
  PaymentObligation,
  PaymentStatus,
  PaymentTransaction,
  RecurringPaymentSettings,
  RecurringWorkflowHistoryEntry,
  RecurringWorkflowStep,
} from './recurring-payments';
// Explicit extensions, as `recurring-payments-analytics.ts` uses: this module is unit-tested directly
// under Node, whose ESM resolver will not guess them.
import { isOpenObligation, obligationAmountOf, outstandingAmountOf } from './recurring-payments-obligation.ts';
import { RECURRING_FORWARD_ACTIONS, resolveAssignees, resolveEntryAssignees, stepStatus } from './recurring-payments-workflow.ts';
import { daysBetween } from './recurring-payments-analytics.ts';

/**
 * What may be done to a payment outside its workflow step, and exactly what each action changes:
 * hand it over, remind, approve in bulk, reopen, reverse a transaction. Pure, so every rule here has a
 * test; `recurring-payments-actions.ts` reads, writes and notifies around it.
 *
 * A `plan…` function returns the fields to write, or throws an Error whose message is the reason a
 * person reads. It is always run on the record as it is inside the Firestore transaction.
 */

const HOUR_MS = 3_600_000;
const CENT = 0.01;
function refuse(reason: string): never {
  throw new Error(reason);
}
const round = (value: number) => Math.round(value * 100) / 100;
const unique = (ids: Array<string | undefined>) => [...new Set(ids.filter(Boolean))] as string[];

/** A Firestore timestamp, a `Date` or a plain `{ seconds }`, in milliseconds. 0 when there is none. */
export function millisOf(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  const data = value as { toMillis?: () => number; seconds?: number } | null | undefined;
  if (data?.toMillis) return data.toMillis();
  return data?.seconds ? data.seconds * 1000 : 0;
}

/* ── fields these actions add ───────────────────────────────────────────────────────────────── */

/**
 * What a reversed transaction carries. It is never removed: it stays on the payment, struck through,
 * and every total leaves it out. Test it with `isReversed`.
 */
export interface TransactionReversal {
  reversed?: boolean;
  reversedAt?: unknown;
  reversedBy?: string;
  reversedByName?: string;
  reversedReason?: string;
  /**
   * The reference it was recorded with. `transactionReference` is emptied, because "this reference
   * has already been recorded" is asked of that field, and the correct entry usually carries the
   * same UTR as the wrong one.
   */
  reversedReference?: string;
}

export type RpTransaction = PaymentTransaction & TransactionReversal;

export const isReversed = (transaction: object): boolean => (transaction as TransactionReversal).reversed === true;

/** What a transaction settled: the money paid plus TDS, deductions and adjustments. */
export const settledByTransaction = (transaction: Pick<PaymentTransaction, 'amount' | 'tdsAmount' | 'deductionAmount' | 'adjustmentAmount'>) =>
  Number(transaction.amount || 0) + Number(transaction.tdsAmount || 0) + Number(transaction.deductionAmount || 0) + Number(transaction.adjustmentAmount || 0);

/** The most recent payment made, leaving reversed ones out: its date and reference are the obligation's own. */
export function latestTransaction<T extends RpTransaction>(transactions: readonly T[]): T | undefined {
  return transactions
    .filter((item) => !isReversed(item))
    .sort((a, b) => String(b.paymentDate || '').localeCompare(String(a.paymentDate || '')) || millisOf(b.createdAt) - millisOf(a.createdAt))[0];
}

/** Who the current step was handed to by hand. Only current while `stepId` is still the payment's step. */
export interface StepHandover {
  stepId: string;
  toId: string;
  toName: string;
  fromIds: string[];
  byId: string;
  byName: string;
  reason: string;
  at: unknown;
}

/** Fields the actions write on the obligation beyond `PaymentObligation`. */
export interface RpActionFields {
  lastReminderAt?: unknown;
  lastReminderBy?: string;
  stepHandover?: StepHandover | null;
}

/** The hand-over of the step the payment is on now, or `null`. */
export function currentHandoverOf(payment: Pick<PaymentObligation, 'currentStepId' | 'assignees'>): StepHandover | null {
  const handover = (payment as RpActionFields).stepHandover;
  return handover && handover.stepId === payment.currentStepId && (payment.assignees || []).includes(handover.toId) ? handover : null;
}

/* ── where a payment stands ─────────────────────────────────────────────────────────────────── */

const ENDED: PaymentStatus[] = ['Closed', 'Cancelled', 'Waived', 'Rejected'];

/**
 * Nobody has anything left to do on it. Not the same as "nothing owed": a paid payment waiting at
 * Receipt & Closure still has a holder, who can be reminded or replaced.
 */
export function isEnded(payment: Pick<PaymentObligation, 'status' | 'currentStepId'>): boolean {
  return ENDED.includes(payment.status) || (!payment.currentStepId && !isOpenObligation(payment));
}

export const isApprovalStep = (step: Pick<RecurringWorkflowStep, 'name'>) => step.name.toLowerCase().includes('approval');

export const currentStepOf = (payment: Pick<PaymentObligation, 'currentStepId'>, workflow: RecurringWorkflowStep[]) =>
  workflow.find((step) => step.id === payment.currentStepId);

/** Whether the step is held by the payment's owner: by its own setting, or because an entry step names nobody. */
function belongsToOwner(step: RecurringWorkflowStep, workflow: RecurringWorkflowStep[], payment: PaymentObligation) {
  if (isApprovalStep(step) && payment.approvalLevels?.length) return false;
  if (step.assignmentType === 'Payment-owner') return true;
  return workflow[0]?.id === step.id && !resolveAssignees(step, payment).length;
}

/**
 * Why a person may not approve a payment, or `null`. An approval is a second pair of eyes: whoever
 * owns the payment, raised it, submitted its bill or verified it cannot also be handed its approval.
 * The module never routes an approval to the owner by itself (`resolveEntryAssignees`), so a
 * hand-over must not be the way round that.
 */
export function approvalConflictOf(payment: PaymentObligation, personId: string): string | null {
  if (payment.assignedTo === personId) return 'owns this payment';
  const did = (...actions: string[]) => (payment.workflowHistory || []).some((entry) => entry.userId === personId && actions.includes(entry.action));
  if (did('Created and submitted', 'Saved as draft')) return 'raised this payment';
  if (did('Submit Bill')) return 'submitted its bill';
  if (did('Verify')) return 'verified its bill';
  return null;
}

/* ── reassign ───────────────────────────────────────────────────────────────────────────────── */

export interface ReassignmentPlan {
  patch: Partial<Pick<PaymentObligation, 'assignedTo' | 'backupAssignedTo' | 'assignees' | 'approvalLevels'>>;
  /** Whether the current step's task now sits with the new person. */
  holdsStep: boolean;
  /** People who had it and no longer do. */
  relieved: string[];
}

export function planReassignment(
  payment: PaymentObligation,
  workflow: RecurringWorkflowStep[],
  input: { target: 'owner' | 'backup' | 'step'; to: { id: string; name: string }; actorId: string },
): ReassignmentPlan {
  const { target, to, actorId } = input;
  if (payment.deleted) refuse('This payment was deleted.');
  if (isEnded(payment)) refuse(`This payment is ${payment.status.toLowerCase()}, so nobody holds it.`);
  const step = currentStepOf(payment, workflow);
  const holders = payment.assignees || [];

  if (target === 'step') {
    if (!payment.currentStepId) refuse('It has not entered its workflow yet. Change its owner instead.');
    if (!step) return refuse('Its workflow step no longer exists. An administrator has to correct the workflow.');
    if (holders.length === 1 && holders[0] === to.id) refuse(`${to.name} already holds it.`);
    if (isApprovalStep(step)) {
      const conflict = approvalConflictOf(payment, to.id);
      if (conflict) refuse(`${to.name} ${conflict}, so cannot also approve it.`);
      const levels = payment.approvalLevels || [];
      if (levels.length) return planApprovalHandover(payment, levels, holders, to, actorId);
    }
    return { patch: { assignees: [to.id] }, holdsStep: true, relieved: holders.filter((id) => id !== to.id) };
  }

  const previous = target === 'owner' ? payment.assignedTo : payment.backupAssignedTo;
  if (previous === to.id) refuse(`${to.name} is already the ${target}.`);
  if (target === 'backup' && payment.assignedTo === to.id) refuse(`${to.name} already owns this payment.`);
  if (target === 'owner' && step && isApprovalStep(step) && holders.includes(to.id)) {
    refuse(`${to.name} is approving this payment now, so cannot become its owner until that is done.`);
  }
  const patch: ReassignmentPlan['patch'] = target === 'owner' ? { assignedTo: to.id } : { backupAssignedTo: to.id };
  // The backup holds the owner's step only where the payment has no owner. A step somebody was
  // handed by name stays with them, whoever owns the payment.
  const holdsByRole = target === 'owner' ? payment.assignedTo || payment.backupAssignedTo : payment.backupAssignedTo;
  const moves = Boolean(
    step && belongsToOwner(step, workflow, payment)
      && (target === 'owner' || !payment.assignedTo)
      && (!holders.length || (holdsByRole && holders.includes(holdsByRole))),
  );
  if (moves) patch.assignees = unique(holders.length ? holders.map((id) => (id === holdsByRole ? to.id : id)) : [to.id]);
  return { patch, holdsStep: moves, relieved: unique([previous, moves ? holdsByRole : undefined]).filter((id) => id !== to.id) };
}

/**
 * An approval governed by a rule keeps its approvers in `approvalLevels`, and every later decision is
 * routed from that list — so the entry has to change with the holder, or the next one would send the
 * payment back to the person it was taken from.
 */
function planApprovalHandover(payment: PaymentObligation, levels: string[], holders: string[], to: { id: string; name: string }, actorId: string): ReassignmentPlan {
  // One person signing two levels, or signing twice in parallel, is one approval fewer than the rule asks for.
  if (levels.includes(to.id)) refuse(`${to.name} is already an approver of this payment.`);
  let leaving: string;
  if (payment.approvalMode === 'Parallel') {
    const waiting = levels.filter((id) => !(payment.approvalCompletedBy || []).includes(id));
    if (waiting.includes(actorId)) leaving = actorId;
    else if (waiting.length === 1) leaving = waiting[0];
    else return refuse(`${waiting.length} approvers still have to sign. Each of them hands over their own approval.`);
  } else {
    leaving = levels[Math.max(0, Number(payment.currentApprovalLevel || 1) - 1)];
  }
  const at = levels.indexOf(leaving, payment.approvalMode === 'Parallel' ? 0 : Math.max(0, Number(payment.currentApprovalLevel || 1) - 1));
  if (at < 0) refuse('Its approval rule does not name a current approver.');
  return {
    patch: {
      approvalLevels: levels.map((id, index) => (index === at ? to.id : id)),
      assignees: payment.approvalMode === 'Parallel' ? unique(holders.map((id) => (id === leaving ? to.id : id)).concat(to.id)) : [to.id],
    },
    holdsStep: true,
    relieved: payment.approvalMode === 'Parallel' ? [leaving] : unique([leaving, ...holders]).filter((id) => id !== to.id),
  };
}

/* ── remind ─────────────────────────────────────────────────────────────────────────────────── */

export const REMINDER_GAP_HOURS = 4;
/** The audit entry a reminder leaves, and the one the four-hour limit is judged by. */
export const REMINDER_AUDIT_ACTION = 'Reminder sent';

/** Who to chase: the step's holders, or the owner while the payment is not at a step. */
export function reminderRecipients(payment: PaymentObligation): string[] {
  if (payment.currentStepId) return unique(payment.assignees || []);
  return unique([payment.assignedTo || payment.backupAssignedTo]);
}

/** Why a reminder cannot go out, or `null`. `lastReminder` is the latest one known, in milliseconds. */
export function reminderBlock(payment: PaymentObligation, actorId: string, lastReminder: number, now: number): string | null {
  if (payment.deleted) return 'This payment was deleted.';
  if (isEnded(payment)) return `This payment is ${payment.status.toLowerCase()}, so there is nothing to remind about.`;
  const recipients = reminderRecipients(payment);
  if (!recipients.length) return 'Nobody holds this payment. Reassign it first.';
  if (recipients.every((id) => id === actorId)) return 'It is waiting for you.';
  const since = now - lastReminder;
  if (lastReminder && since < REMINDER_GAP_HOURS * HOUR_MS) {
    const minutes = Math.max(1, Math.round(since / 60_000));
    const ago = minutes < 60 ? `${minutes} minute${minutes === 1 ? '' : 's'}` : `${Math.floor(minutes / 60)} hour${Math.floor(minutes / 60) === 1 ? '' : 's'}`;
    return `A reminder went out ${ago} ago. Wait ${REMINDER_GAP_HOURS} hours between two.`;
  }
  return null;
}

const days = (count: number) => `${count} day${count === 1 ? '' : 's'}`;

/** "Due today", "Due in 3 days", "2 days past due, in grace", "5 days overdue" — late once grace has run out. */
export function dueText(payment: Pick<PaymentObligation, 'dueDate' | 'overdueDate'>, today: string): string {
  if (!payment.dueDate) return 'No due date';
  const until = daysBetween(today, payment.dueDate);
  const pastGrace = daysBetween(payment.overdueDate || payment.dueDate, today);
  if (pastGrace > 0) return `${days(pastGrace)} overdue`;
  if (until < 0) return `${days(-until)} past due, in grace`;
  return until === 0 ? 'Due today' : `Due in ${days(until)}`;
}

/* ── bulk approval ──────────────────────────────────────────────────────────────────────────── */

/**
 * Why a payment cannot be approved from a list, or `null` when it can. The same checks the workflow
 * screen makes for "Approve", plus the ones only that screen can satisfy (a document to attach).
 */
export function bulkApprovalBlock(
  payment: PaymentObligation,
  workflow: RecurringWorkflowStep[],
  controls: Pick<RecurringPaymentSettings['controls'], 'requireBillBeforeApproval'>,
  actorId: string,
  comment: string,
): string | null {
  if (payment.deleted) return 'This payment was deleted.';
  const step = currentStepOf(payment, workflow);
  if (!step || ['Completed', 'Rejected'].includes(payment.workflowStatus || '')) return 'It is not waiting for an approval.';
  if (!step.actions.includes('Approve')) return `It is at ${step.name}, which is not an approval.`;
  if (!(payment.assignees || []).includes(actorId)) return 'This approval is not assigned to you.';
  if (step.uploadRequired) return 'This step needs a document. Open the task to attach it.';
  if (controls.requireBillBeforeApproval && !payment.billAmount) return 'Its bill has not been submitted.';
  if (payment.varianceWarning && !comment.trim()) return 'Its amount differs from earlier bills, so a comment is needed.';
  return null;
}

/* ── reopen ─────────────────────────────────────────────────────────────────────────────────── */

/**
 * Whether a payment's workflow is over and can be started again: closed, cancelled, rejected or
 * waived, or finished with money still owed (a transaction reversed after the last step).
 */
export function isReopenable(payment: Pick<PaymentObligation, 'status' | 'currentStepId' | 'workflowStatus' | 'deleted'>): boolean {
  if (payment.deleted) return false;
  return ENDED.includes(payment.status) || (!payment.currentStepId && ['Completed', 'Rejected'].includes(payment.workflowStatus || ''));
}

export function planReopen(payment: PaymentObligation, workflow: RecurringWorkflowStep[], stepId: string) {
  if (!isReopenable(payment)) refuse(payment.deleted ? 'This payment was deleted.' : 'This payment is still in its workflow.');
  const index = workflow.findIndex((item) => item.id === stepId);
  const step = workflow[index];
  if (!step) return refuse('That workflow step no longer exists.');
  // Back at or before an approval, the decisions given earlier no longer stand: they were given to
  // figures that may now change. Later than that, they do.
  const lastApproval = workflow.reduce((last, item, at) => (isApprovalStep(item) ? at : last), -1);
  const approval =
    index <= lastApproval
      ? { currentApprovalLevel: payment.approvalLevels?.length ? 1 : Number(payment.currentApprovalLevel || 0), approvalCompletedBy: [] as string[] }
      : { currentApprovalLevel: Number(payment.currentApprovalLevel || 0), approvalCompletedBy: payment.approvalCompletedBy || [] };
  const routed = { ...payment, ...approval };
  const assignees = index === 0 ? resolveEntryAssignees(step, routed) : resolveAssignees(step, routed);
  if (!assignees.length) refuse(`Nobody is set to work ${step.name} for this payment. Set the step's people first, or choose another step.`);

  const settled = Number(payment.settledAmount || payment.paidAmount || 0);
  const owes = outstandingAmountOf(payment) > CENT;
  const natural = stepStatus(step);
  if (owes && natural === 'Paid') refuse(`An amount is still outstanding, so it cannot wait at ${step.name}. Choose an earlier step.`);
  // A payment already settled in full keeps reading Paid while it is worked again. The step's own
  // status ("Awaiting Bill") would make it open, and so Overdue, with nothing owed on it.
  const status: PaymentStatus = settled > CENT && !owes ? 'Paid' : settled > CENT && natural === 'Payment Processing' ? 'Partially Paid' : natural;
  return { step, patch: { ...approval, status, workflowStatus: 'In Progress' as const, stage: step.name, currentStepId: step.id, assignees } };
}

/* ── reverse a transaction ──────────────────────────────────────────────────────────────────── */

/** Statuses that say money was recorded, and so stop being true when it is taken back out. */
const PAID_STATUSES: PaymentStatus[] = ['Paid', 'Partially Paid', 'Paid Receipt Pending'];

/** Why this payment's transactions cannot be reversed, or `null`. */
export function reversalBlock(payment: Pick<PaymentObligation, 'status' | 'deleted'>, controls: Pick<RecurringPaymentSettings['controls'], 'lockClosedPayments'>): string | null {
  if (payment.deleted) return 'This payment was deleted.';
  if (payment.status === 'Closed') return 'This payment is closed. Reopen it at the step that records payments, then reverse the transaction.';
  if (controls.lockClosedPayments && ['Cancelled', 'Waived'].includes(payment.status)) return `This payment is ${payment.status.toLowerCase()} and its transactions are locked.`;
  return null;
}

/**
 * Takes a transaction's money back out of the payment's totals. `others` are the payment's remaining
 * transactions (reversed ones are ignored): the latest of them supplies the payment date and reference.
 *
 * `tdsAmount` on the obligation is the bill's own TDS, entered with a manual bill and never added to
 * by a recorded payment, so it is left alone; the transaction's TDS goes out through `settledAmount`.
 */
export function planReversal(payment: PaymentObligation, transaction: RpTransaction, others: RpTransaction[], workflow: RecurringWorkflowStep[]) {
  if (isReversed(transaction)) refuse('This transaction was already reversed.');
  const settledBefore = Number(payment.settledAmount || payment.paidAmount || 0);
  const settledAmount = Math.max(0, round(settledBefore - settledByTransaction(transaction)));
  const paidAmount = Math.max(0, round(Number(payment.paidAmount || 0) - Number(transaction.amount || 0)));
  const outstandingAmount = Math.max(0, round(obligationAmountOf(payment) - settledAmount));
  const latest = latestTransaction(others);
  const patch: Partial<PaymentObligation> = {
    paidAmount,
    settledAmount,
    outstandingAmount,
    paymentDate: latest?.paymentDate || '',
    transactionReference: latest?.transactionReference || '',
  };
  // Its receipt stays on file, but no longer counts as proof of payment (`hasPaymentProof`).
  if (transaction.receiptUrl && (payment.documentReferences || []).some((item) => item.reference === transaction.receiptUrl)) {
    patch.documentReferences = payment.documentReferences!.map((item) =>
      item.reference === transaction.receiptUrl ? { ...item, action: 'Transaction reversed', category: 'Receipt of a reversed transaction' } : item,
    );
  }
  let movedTo: RecurringWorkflowStep | undefined;
  if (outstandingAmount > CENT && PAID_STATUSES.includes(payment.status)) {
    // Past the step that records payments, nobody could enter the money again: Receipt & Closure
    // refuses to close while an amount is owed. So it goes back to that step.
    const at = workflow.findIndex((step) => step.id === payment.currentStepId);
    const recordAt = workflow.findIndex((step) => step.actions.includes('Record Payment'));
    let step = workflow[at] as RecurringWorkflowStep | undefined;
    if (recordAt >= 0 && at > recordAt) {
      const assignees = resolveAssignees(workflow[recordAt], payment);
      if (assignees.length) {
        step = movedTo = workflow[recordAt];
        Object.assign(patch, { currentStepId: step.id, stage: step.name, assignees, workflowStatus: 'In Progress' as const });
      }
    }
    const natural = step ? stepStatus(step) : 'Approved';
    patch.status = settledAmount > CENT ? 'Partially Paid' : natural === 'Paid' || natural === 'Generated' ? 'Payment Processing' : natural;
  }
  return { patch, movedTo };
}

/* ── the workflow, step by step ─────────────────────────────────────────────────────────────── */

export interface ProgressStep {
  id: string;
  name: string;
  state: 'done' | 'current' | 'waiting' | 'skipped' | 'stopped';
  /** Who completed it (or stopped it there), latest first. */
  by: string[];
  /** When it was completed, in milliseconds. */
  at?: number;
  /** How long it took, or how long it has been waiting so far. */
  tookMs?: number;
  /** The last word on it: a rejection, a hold, a dispute. */
  note?: string;
  /** Current step only: who holds it, and until when. */
  holders: string[];
  deadline?: number;
}

/** Actions that end or park a step rather than complete it. */
const PARKING_ACTIONS = ['On Hold', 'Dispute', 'Payment Failed'];

/**
 * Every configured step with who did it, when and how long it took. Which steps are done follows from
 * where the payment stands, not from the history alone: a payment sent back or reopened has entries
 * for steps it has to go through again.
 */
export function workflowProgress(payment: PaymentObligation, workflow: RecurringWorkflowStep[], now: number): ProgressStep[] {
  const history = [...(payment.workflowHistory || [])].sort((a, b) => millisOf(a.timestamp) - millisOf(b.timestamp));
  const completions = (stepId: string) => history.filter((entry) => entry.stepId === stepId && RECURRING_FORWARD_ACTIONS.includes(entry.action));
  const lastOf = (entries: RecurringWorkflowHistoryEntry[]) => entries[entries.length - 1];
  const currentAt = workflow.findIndex((step) => step.id === payment.currentStepId);
  const rejection = payment.status === 'Rejected' ? lastOf(history.filter((entry) => entry.action === 'Reject')) : undefined;
  const stoppedAt = rejection ? workflow.findIndex((step) => step.id === rejection.stepId) : -1;
  const finished = payment.status === 'Closed' || (payment.workflowStatus === 'Completed' && payment.status !== 'Cancelled');

  let enteredAt = millisOf(payment.workflowStartedAt) || millisOf(payment.createdAt);
  return workflow.map((step, index): ProgressStep => {
    const entries = completions(step.id);
    const base = { id: step.id, name: step.name, by: [] as string[], holders: [] as string[] };
    if (index === currentAt) {
      const since = millisOf(payment.stepEnteredAt) || enteredAt;
      const last = lastOf(history.filter((entry) => entry.stepId === step.id));
      const parked = last && PARKING_ACTIONS.includes(last.action) ? last : undefined;
      return {
        ...base,
        state: 'current',
        holders: payment.assignees || [],
        deadline: millisOf(payment.workflowDeadline) || undefined,
        tookMs: since ? Math.max(0, now - since) : undefined,
        note: parked ? `${parked.action}${parked.comment ? `: ${parked.comment}` : ''}` : undefined,
      };
    }
    if (index === stoppedAt && rejection) {
      return { ...base, state: 'stopped', by: [rejection.userName], at: millisOf(rejection.timestamp), note: rejection.comment || undefined };
    }
    const passed = currentAt >= 0 ? index < currentAt : stoppedAt >= 0 ? index < stoppedAt : finished || entries.length > 0;
    if (!passed) return { ...base, state: 'waiting' };
    if (!entries.length) return { ...base, state: 'skipped' };
    // Several people sign a rule's approval; each belongs to this pass only if signed after it began.
    const thisPass = entries.filter((entry) => millisOf(entry.timestamp) >= enteredAt);
    const signed = thisPass.length ? thisPass : [lastOf(entries)];
    const at = millisOf(lastOf(signed).timestamp);
    const tookMs = enteredAt && at >= enteredAt ? at - enteredAt : undefined;
    enteredAt = Math.max(enteredAt, at);
    return { ...base, state: 'done', by: unique(signed.map((entry) => entry.userName).reverse()), at: at || undefined, tookMs };
  });
}

/** "40 min", "6 h", "3 days" — calendar time. */
export function durationText(ms: number): string {
  if (ms < HOUR_MS) return `${Math.max(1, Math.round(ms / 60_000))} min`;
  if (ms < 48 * HOUR_MS) return `${Math.round(ms / HOUR_MS)} h`;
  return days(Math.round(ms / (24 * HOUR_MS)));
}

/* ── comments ───────────────────────────────────────────────────────────────────────────────── */

/**
 * The people a comment names with `@Name`. Longest name first, and each mention is taken once, so
 * "@Asha Sample" does not also reach a colleague called "Asha".
 */
export function mentionedIn<T extends { id: string; name: string }>(text: string, people: readonly T[]): T[] {
  let rest = text.toLowerCase();
  const found: T[] = [];
  for (const person of [...people].filter((item) => item.name?.trim()).sort((a, b) => b.name.length - a.name.length)) {
    const mention = `@${person.name.trim().toLowerCase()}`;
    if (!rest.includes(mention)) continue;
    found.push(person);
    rest = rest.split(mention).join(' ');
  }
  return found;
}
