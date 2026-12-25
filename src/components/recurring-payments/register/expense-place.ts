/**
 * Where a payment is and who has it, in the words every list, report and the calendar use: at one of
 * the bill's own steps, on its way through Expenses, Daily Requisition and Bank Balance, or paid.
 * Pure, with explicit extensions, so it runs under `node --test`.
 */

import type { PaymentObligation, PaymentStatus, RecurringWorkflowStep } from '../../../lib/recurring-payments';
import type { ExpensePlace } from '../../../lib/recurring-payments-expense.ts';
import { paymentPlaceOf } from '../../../lib/recurring-payments-action-rules.ts';

export type { ExpensePlace };

/** A list lays "Overdue" over the stored status and keeps that one as `rawStatus`. */
export type PlacedPayment = PaymentObligation & { rawStatus?: PaymentStatus };

/** The payment with its stored status: what may be done to it, and where it is, are judged on that. */
export const asStored = <T extends PlacedPayment>(row: T): T =>
  row.rawStatus && row.rawStatus !== row.status ? { ...row, status: row.rawStatus } : row;

/** Somebody here has it, at one of the bill's own steps. */
export const isAtBillStep = (row: Pick<PaymentObligation, 'workflowStatus' | 'currentStepId'>, steps: readonly RecurringWorkflowStep[]) =>
  row.workflowStatus === 'In Progress' && steps.some((step) => step.id === row.currentStepId);

export function placeOf(row: PlacedPayment, steps: readonly RecurringWorkflowStep[]): ExpensePlace {
  const place = paymentPlaceOf(asStored(row), steps);
  // Settled in full, then reopened: it keeps reading Paid, but its bill is being worked again.
  return place === 'paid' && isAtBillStep(row, steps) ? 'bill' : place;
}

/* ── on the way to being paid ───────────────────────────────────────────────────────────────── */

/** The stretches between a bill's last step here and its payment, and the one that leads nowhere. */
export type PayingGroup = 'to-send' | 'expenses' | 'requisition' | 'awaiting-payment' | 'cancelled';

export const PAYING_GROUPS: ReadonlyArray<{ key: PayingGroup; label: string; holder: string }> = [
  { key: 'to-send', label: 'To send', holder: 'To be sent' },
  { key: 'expenses', label: 'With Expenses', holder: 'Expenses' },
  { key: 'requisition', label: 'In Daily Requisition', holder: 'Daily Requisition' },
  { key: 'awaiting-payment', label: 'Awaiting payment', holder: 'Daily Requisition' },
  // Its request came to nothing: somebody here has to send it again.
  { key: 'cancelled', label: 'Request cancelled', holder: 'To be sent again' },
];

const GROUP_OF: Partial<Record<ExpensePlace, PayingGroup>> = {
  'to-send': 'to-send',
  cancelled: 'cancelled',
  expenses: 'expenses',
  requisition: 'requisition',
  'awaiting-payment': 'awaiting-payment',
  'part-paid': 'awaiting-payment',
};

export const payingGroupOf = (place: ExpensePlace) => {
  const key = GROUP_OF[place];
  return key ? PAYING_GROUPS.find((group) => group.key === key) : undefined;
};

/** Whether its request may be raised now: never sent, or cancelled since. */
export const isSendablePlace = (place: ExpensePlace) => place === 'to-send' || place === 'cancelled';

/** The choices of a "Where it is" filter. */
export const PLACE_OPTIONS: ReadonlyArray<{ value: ExpensePlace; label: string }> = [
  { value: 'bill', label: 'Bill not finished' },
  { value: 'to-send', label: 'To send' },
  { value: 'expenses', label: 'With Expenses' },
  { value: 'requisition', label: 'In Daily Requisition' },
  { value: 'awaiting-payment', label: 'Awaiting payment' },
  { value: 'part-paid', label: 'Part paid' },
  { value: 'cancelled', label: 'Request cancelled' },
  { value: 'paid', label: 'Paid' },
];

/* ── in words ───────────────────────────────────────────────────────────────────────────────── */

/** Who has the payment: a person here, or the module it is in. Blank once nothing is left to do. */
export function holderText(row: PlacedPayment, place: ExpensePlace, personName: (id: string) => string): string {
  if (place === 'paid' || place === 'closed') return '';
  const group = payingGroupOf(place);
  if (group) return group.holder;
  if (row.currentStepId) return (row.assignees || []).map(personName).join(', ') || 'Nobody';
  return asStored(row).status === 'Draft' ? 'Not submitted' : 'Not started';
}

/** The step it is at, or how far its request has got: "At finance", "Awaiting payment". */
export function standingText(row: PlacedPayment, place: ExpensePlace, steps: readonly RecurringWorkflowStep[]): string {
  if (place === 'closed') return asStored(row).status;
  if (place === 'paid') return row.expense?.label || 'Paid';
  if (place === 'bill') {
    if (!row.currentStepId) return asStored(row).status === 'Draft' ? 'Not submitted' : 'Not started';
    return steps.find((step) => step.id === row.currentStepId)?.name || row.stage || 'Unknown step';
  }
  if (place === 'to-send') return 'To send';
  return row.expense?.label || payingGroupOf(place)?.label || '';
}

/** The same, coarse enough to group by: every stage inside Daily Requisition is one. */
export const standingGroup = (row: PlacedPayment, place: ExpensePlace, steps: readonly RecurringWorkflowStep[]) =>
  payingGroupOf(place)?.label ?? standingText(row, place, steps);

/* ── since when, and what is wrong ──────────────────────────────────────────────────────────── */

const stampMillis = (value?: string) => (value ? Date.parse(value) || 0 : 0);

/** When its request reached the stage it is at, in milliseconds; 0 when that is not recorded. */
export const placedSince = (row: Pick<PaymentObligation, 'expense'>) => stampMillis(row.expense?.stageSince) || stampMillis(row.expense?.raisedAt);

/** Days a request may wait in Expenses before it is called late. No deadline is set for it there. */
export const SLOW_EXPENSES_DAYS = 7;

/** How long past those days it is, in milliseconds; 0 when it is not, or is not with Expenses. */
export function lateAtExpenses(row: Pick<PaymentObligation, 'expense'>, place: ExpensePlace, now: number): number {
  const since = place === 'expenses' ? placedSince(row) : 0;
  return since ? Math.max(0, now - since - SLOW_EXPENSES_DAYS * 86_400_000) : 0;
}

/** Could not be sent: approved, and the last try left a reason. */
export const isNotSent = (row: Pick<PaymentObligation, 'expense'>, place: ExpensePlace) => place === 'to-send' && Boolean(row.expense?.problem);

/** Paid, and the money and deductions do not add up to the bill. */
export const hasDifference = (row: Pick<PaymentObligation, 'expense'>) => Math.abs(Number(row.expense?.difference) || 0) > 0;

/** The reason given most often, with how many share it. A repeated bill names its own request, so those count as one reason. */
export function commonestProblem(rows: ReadonlyArray<Pick<PaymentObligation, 'expense'>>): { reason: string; count: number } | null {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const reason = row.expense?.duplicateOf ? 'Its bill is already on another request' : row.expense?.problem?.trim().replace(/\.$/, '');
    if (reason) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  const [first] = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return first ? { reason: first[0], count: first[1] } : null;
}

/** The vouchers it was paid by, each number once. */
export const voucherNumbers = (row: Pick<PaymentObligation, 'expense'>) => [...new Set((row.expense?.vouchers ?? []).map((voucher) => voucher.voucherNo).filter(Boolean))];
