import type { PaymentObligation } from '../../lib/recurring-payments';
// Explicit extensions so the arithmetic can be tested directly under Node.
import { addDaysTo, daysPaidLate } from '../../lib/recurring-payments-analytics.ts';
import type { PeriodColumn } from './dashboard/figures';

/** The On-Time Payment report's arithmetic. */

const SETTLED_STATUSES = ['Paid', 'Paid Receipt Pending', 'Closed'];

export interface JudgedPayment {
  payment: PaymentObligation;
  /** Days after the last acceptable date; 0 when paid by then. */
  daysLate: number;
}

export interface Punctuality {
  judged: JudgedPayment[];
  /** Paid, but with no payment date to judge by. */
  noDate: number;
  /** Closed or marked paid with no amount recorded as paid. */
  noAmount: number;
}

/**
 * Fully paid payments, judged by the date of the last payment on each. A part-paid one is still
 * open, so it has not been paid — in time or late — and is not among them.
 */
export function judgePayments(payments: readonly PaymentObligation[]): Punctuality {
  const result: Punctuality = { judged: [], noDate: 0, noAmount: 0 };
  for (const payment of payments) {
    if (!SETTLED_STATUSES.includes(payment.status)) continue;
    const days = daysPaidLate(payment);
    if (days !== null) result.judged.push({ payment, daysLate: Math.max(0, days) });
    else if (!payment.paymentDate) result.noDate += 1;
    else result.noAmount += 1;
  }
  return result;
}

export interface PunctualityGroup {
  name: string;
  paid: number;
  onTime: number;
  late: number;
  /** `null` when nothing was judged. */
  onTimePercent: number | null;
  /** Over the late ones only; `null` when none was. */
  averageDaysLate: number | null;
  longest: number;
}

export function punctualityOf(name: string, rows: readonly JudgedPayment[]): PunctualityGroup {
  const late = rows.filter((row) => row.daysLate > 0);
  return {
    name,
    paid: rows.length,
    onTime: rows.length - late.length,
    late: late.length,
    onTimePercent: rows.length ? ((rows.length - late.length) / rows.length) * 100 : null,
    averageDaysLate: late.length ? late.reduce((sum, row) => sum + row.daysLate, 0) / late.length : null,
    longest: Math.max(0, ...late.map((row) => row.daysLate)),
  };
}

/** By whatever `nameOf` returns, those with the most late payments first. */
export function punctualityBy(rows: readonly JudgedPayment[], nameOf: (payment: PaymentObligation) => string | undefined, blank: string): PunctualityGroup[] {
  const groups = new Map<string, JudgedPayment[]>();
  for (const row of rows) {
    const name = nameOf(row.payment)?.trim() || blank;
    groups.set(name, [...(groups.get(name) ?? []), row]);
  }
  return [...groups].map(([name, group]) => punctualityOf(name, group)).sort((a, b) => b.late - a.late || b.paid - a.paid || a.name.localeCompare(b.name));
}

export type PeriodPunctuality = PunctualityGroup & Pick<PeriodColumn, 'key' | 'phase'>;

/** By the month (or year) a payment was due in. */
export const punctualityByPeriod = (columns: readonly PeriodColumn[], rows: readonly JudgedPayment[]): PeriodPunctuality[] =>
  columns.map(({ key, label, from, to, phase }) => ({ key, phase, ...punctualityOf(label, rows.filter(({ payment }) => payment.dueDate >= from && payment.dueDate <= to)) }));

/** Named as a step beside the bill's own: from its approval to its payment. */
const BEING_PAID = 'Expenses and Daily Requisition';

const millisOf = (value: unknown): number => {
  const stamp = value as { toMillis?: () => number; seconds?: number } | null | undefined;
  return stamp?.toMillis?.() ?? Number(stamp?.seconds || 0) * 1000;
};

/**
 * The step a payment spent longest at before it was paid. Each entry of its history was made at a
 * step, so the time since the entry before it was spent there; the first is counted from the day
 * the payment entered the workflow. Time after the payment date is not counted: a payment recorded
 * a week late was not made a week late.
 *
 * A payment made through Expenses leaves the history at its last step here; the rest of the time went
 * on being paid.
 *
 * `null` when the history does not say — no entries, no times, or nothing before the payment.
 */
export function slowestStep(payment: PaymentObligation): { step: string; days: number } | null {
  const paidBy = payment.paymentDate ? new Date(`${addDaysTo(payment.paymentDate.slice(0, 10), 1)}T00:00:00`).getTime() : 0;
  let from = millisOf(payment.workflowStartedAt) || millisOf(payment.createdAt);
  if (!paidBy) return null;
  const spent = new Map<string, number>();
  const history = [...(payment.workflowHistory || [])].filter((entry) => millisOf(entry.timestamp)).sort((a, b) => millisOf(a.timestamp) - millisOf(b.timestamp));
  for (const entry of history) {
    const at = millisOf(entry.timestamp);
    if (from && entry.stepName) spent.set(entry.stepName, (spent.get(entry.stepName) ?? 0) + Math.max(0, Math.min(at, paidBy) - from));
    from = Math.max(from, at);
  }
  if (payment.expense?.requestNo && from) spent.set(BEING_PAID, Math.max(0, paidBy - from));
  const longest = [...spent].sort((a, b) => b[1] - a[1])[0];
  return longest && longest[1] > 0 ? { step: longest[0], days: longest[1] / 86_400_000 } : null;
}
