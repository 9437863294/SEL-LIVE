/**
 * How the step pages and the approval centre word a payment: its timing, the step's deadline, how
 * long it has waited, its variance and its approval level. Pure functions over one payment; "now" is
 * always passed in.
 */

import {
  isOpenObligation,
  isWithExpenses,
  obligationAmountOf,
  paymentTiming,
  recurringDateOnly,
  type PaymentObligation,
  type RecurringWorkflowHistoryEntry,
} from '@/lib/recurring-payments';
import { daysBetween, isVoided } from '@/lib/recurring-payments-analytics';
import type { StatusTone } from '@/lib/status-tone';

export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-IN')} ${count === 1 ? one : many}`;

/** A Firestore timestamp in either of the shapes it reaches the browser in, or a date as it is. */
export function toDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  const stamp = value as { toDate?: () => Date; seconds?: number } | null | undefined;
  if (stamp?.toDate) return stamp.toDate();
  return stamp?.seconds ? new Date(stamp.seconds * 1000) : null;
}

export const dayOf = (value: unknown): string => {
  const date = toDate(value);
  return date ? recurringDateOnly(date) : '';
};

export function formatMoment(value: unknown): string {
  const date = toDate(value);
  return date ? date.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Not recorded';
}

/** Rupees with paise only when there are any: what somebody typing an amount needs to see. */
export function money(value: number): string {
  const paise = Math.abs(value % 1) > 0.004;
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: paise ? 2 : 0, maximumFractionDigits: paise ? 2 : 0 }).format(value || 0);
}

/* ── timing ─────────────────────────────────────────────────────────────────────────────────── */

const at = (today: string) => new Date(`${today}T00:00:00`);

/**
 * Where a payment stands against its due date, or null once it has none left to miss: one already
 * paid is shown by its status instead.
 */
export function timingOf(payment: PaymentObligation, today: string): { text: string; tone: StatusTone; overdue: boolean; daysUntilDue: number } | null {
  if (!isOpenObligation(payment) || !payment.dueDate) return null;
  const timing = paymentTiming(payment, at(today));
  const text = timing.isOverdue
    ? `${plural(timing.daysPastGrace, 'day')} overdue`
    : timing.withinGrace
      ? `${plural(-timing.daysUntilDue, 'day')} past, in grace`
      : timing.daysUntilDue === 0
        ? 'Due today'
        : `Due in ${plural(timing.daysUntilDue, 'day')}`;
  const tone: StatusTone = timing.isOverdue ? 'danger' : timing.withinGrace || timing.daysUntilDue <= 3 ? 'warning' : 'neutral';
  return { text, tone, overdue: timing.isOverdue, daysUntilDue: timing.daysUntilDue };
}

/** The step's own deadline (`workflowDeadline`, set in working hours): "4 h left", "2 days late". */
export function deadlineOf(payment: PaymentObligation, now: number): { text: string; late: boolean; when: string } | null {
  const deadline = toDate(payment.workflowDeadline);
  if (!deadline) return null;
  const difference = deadline.getTime() - now;
  const minutes = Math.max(1, Math.round(Math.abs(difference) / 60_000));
  const span = minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.floor(minutes / 60)} h` : plural(Math.floor(minutes / 1440), 'day');
  return { text: difference < 0 ? `${span} late` : `${span} left`, late: difference < 0, when: formatMoment(payment.workflowDeadline) };
}

const PARKING_ACTIONS = ['On Hold', 'Dispute', 'Payment Failed'];

/**
 * When the payment reached whoever holds it now.
 *
 * `stepEnteredAt` is rewritten by every action, including the ones that leave a payment where it is,
 * so putting one on hold made it read as if it had arrived that minute. Those entries are skipped
 * here, back to the action that actually brought it.
 */
export function waitingSince(payment: PaymentObligation): Date | null {
  const history = payment.workflowHistory || [];
  let index = history.length - 1;
  while (index >= 0 && history[index].stepId === payment.currentStepId && PARKING_ACTIONS.includes(history[index].action)) index -= 1;
  if (index === history.length - 1) return toDate(payment.stepEnteredAt) ?? toDate(payment.workflowStartedAt);
  return toDate(index >= 0 ? history[index].timestamp : payment.workflowStartedAt) ?? toDate(payment.stepEnteredAt);
}

/** Whole days since then; null when nothing recorded when it arrived. */
export function daysWaiting(payment: PaymentObligation, today: string): number | null {
  const since = waitingSince(payment);
  return since ? Math.max(0, daysBetween(recurringDateOnly(since), today)) : null;
}

export const waitText = (days: number | null) => (days === null ? 'Not recorded' : days === 0 ? 'Since today' : plural(days, 'day'));

/* ── variance ───────────────────────────────────────────────────────────────────────────────── */

export const signedPercent = (value: number) => `${value > 0.05 ? '+' : value < -0.05 ? '−' : ''}${Math.abs(value).toFixed(1)}%`;

/** The bill against its baseline; null until a bill has been compared. */
export function varianceText(payment: PaymentObligation): string | null {
  if (payment.variancePercent === undefined || payment.variancePercent === null) return payment.varianceWarning ? 'Check' : null;
  return signedPercent(Number(payment.variancePercent));
}

/* ── approvals ──────────────────────────────────────────────────────────────────────────────── */

/**
 * At an approval step and still running. A cancelled or finished payment can keep an approval in its
 * stage text, so what has ended is left out whatever that text says.
 */
export const isAwaitingApproval = (payment: PaymentObligation) =>
  (payment.status === 'Pending Approval' || Boolean(payment.stage?.toLowerCase().includes('approval'))) &&
  !isVoided(payment) &&
  !['Completed', 'Rejected'].includes(payment.workflowStatus || '');

/**
 * How far through its approval levels a payment is, and who signs after the people holding it now.
 * Without a matched rule one signature is enough: "1 of 1".
 */
export function approvalLevelOf(payment: PaymentObligation): { text: string; laterSigners: string[]; anyOrder: boolean } {
  const levels = payment.approvalLevels || [];
  if (!levels.length) return { text: '1 of 1', laterSigners: [], anyOrder: false };
  if (payment.approvalMode === 'Parallel') {
    const signed = levels.filter((id) => (payment.approvalCompletedBy || []).includes(id)).length;
    return { text: `${Math.min(levels.length, signed + 1)} of ${levels.length}`, laterSigners: [], anyOrder: true };
  }
  const level = Math.min(levels.length, Math.max(1, Number(payment.currentApprovalLevel || 1)));
  return { text: `${level} of ${levels.length}`, laterSigners: levels.slice(level), anyOrder: false };
}

/* ── what somebody did ──────────────────────────────────────────────────────────────────────── */

/** One action somebody took on a payment. */
export interface Decision {
  id: string;
  payment: PaymentObligation;
  entry: RecurringWorkflowHistoryEntry;
  /** Local date it was taken, `YYYY-MM-DD`; blank if not recorded. */
  day: string;
}

/** The actions in every payment's history that `match` accepts, newest first — one row per action. */
export function decisionsOf(payments: PaymentObligation[], match: (entry: RecurringWorkflowHistoryEntry) => boolean): Decision[] {
  return payments
    .flatMap((payment) => (payment.workflowHistory || []).map((entry, index) => ({ id: `${payment.id}:${index}`, payment, entry, day: dayOf(entry.timestamp) })).filter(({ entry }) => match(entry)))
    .sort((a, b) => (toDate(b.entry.timestamp)?.getTime() ?? 0) - (toDate(a.entry.timestamp)?.getTime() ?? 0));
}

/** A stored stage name as it should read: the router writes "2 approval(s) remaining" into it. */
export const stageText = (stage: string) => stage.replace(/(\d+) approval\(s\)/, (_, count: string) => plural(Number(count), 'approval'));

/** Where a payment is now, for a list of past actions: in Expenses' own words once it is there. */
export const whereNow = (payment: PaymentObligation) => (isWithExpenses(payment) && payment.expense?.label) || stageText(payment.stage || payment.status);

/** What an action did, for the message that follows it. */
const DONE_WORDS: Record<string, string> = {
  'Submit Bill': 'Bill submitted',
  Verify: 'Verified',
  Approve: 'Approved',
  'Return for Correction': 'Returned for correction',
  Reject: 'Rejected',
  Dispute: 'Marked as disputed',
  'On Hold': 'Put on hold',
};

export const doneWords = (action: string) => DONE_WORDS[action] ?? `${action} done`;

/** Finds the search words in what names a payment. */
export function matchesSearch(payment: PaymentObligation, search: string): boolean {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [payment.title, payment.vendorName, payment.category, payment.projectName, payment.billNumber, payment.accountNumber].filter(Boolean).join(' ').toLowerCase();
  return words.every((word) => text.includes(word));
}

export const sumAmounts = (payments: PaymentObligation[]) => payments.reduce((sum, payment) => sum + obligationAmountOf(payment), 0);

/** The distinct, non-blank values of a field, for a filter's list. */
export const valuesOf = (payments: PaymentObligation[], read: (payment: PaymentObligation) => string | undefined) =>
  [...new Set(payments.map((payment) => read(payment)?.trim()).filter((value): value is string => Boolean(value)))].sort((a, b) => a.localeCompare(b));
