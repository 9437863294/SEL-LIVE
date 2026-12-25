import type { PaymentStatus } from '@/lib/recurring-payments';
// Explicit extensions: unit-tested directly under Node (tests/recurring-payments-calendar.test.mjs).
import { addDaysTo } from '../../../lib/recurring-payments-analytics.ts';
import { formatSpan, sumOwed, weekStartOf, type DueItem } from '../route-reports/due-items.ts';

/** What the payment calendar shows for a stretch of days, worked out apart from how it is drawn. */

export type CalendarView = 'month' | 'week' | 'agenda';
export const CALENDAR_VIEWS: CalendarView[] = ['month', 'week', 'agenda'];

export type CalendarTone = 'overdue' | 'due' | 'approval' | 'held' | 'planned' | 'paid' | 'voided';

const TONE_OF: Partial<Record<PaymentStatus | 'Planned', CalendarTone>> = {
  Overdue: 'overdue',
  Paid: 'paid',
  'Paid Receipt Pending': 'paid',
  Closed: 'paid',
  'Pending Approval': 'approval',
  'On Hold': 'held',
  Disputed: 'held',
  'Payment Failed': 'held',
  'Returned for Correction': 'held',
  Cancelled: 'voided',
  Waived: 'voided',
  Rejected: 'voided',
  Planned: 'planned',
};

export const toneOf = (item: Pick<DueItem, 'status'>): CalendarTone => TONE_OF[item.status] ?? 'due';

/** Within a day: what needs attention first, what is finished last. */
const TONE_ORDER: CalendarTone[] = ['overdue', 'held', 'approval', 'due', 'planned', 'paid', 'voided'];

export interface CalendarDay {
  date: string;
  items: DueItem[];
  /** Every payment due that day, paid or not, planned ones too; voided ones never. */
  total: number;
}

/** The days that have something on them, in date order. */
export function daysOf(items: readonly DueItem[]): CalendarDay[] {
  const byDate = new Map<string, DueItem[]>();
  for (const item of items) {
    if (!item.dueDate) continue;
    const list = byDate.get(item.dueDate);
    if (list) list.push(item);
    else byDate.set(item.dueDate, [item]);
  }
  return [...byDate]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => ({
      date,
      items: [...list].sort((a, b) => TONE_ORDER.indexOf(toneOf(a)) - TONE_ORDER.indexOf(toneOf(b)) || b.amount - a.amount || a.title.localeCompare(b.title)),
      total: list.reduce((sum, item) => sum + (toneOf(item) === 'voided' ? 0 : item.amount), 0),
    }));
}

export interface CalendarFigures {
  toPay: { amount: number; count: number };
  paid: { amount: number; count: number };
  overdue: { amount: number; count: number };
  planned: { amount: number; count: number };
  busiest: CalendarDay | null;
}

export function figuresOf(items: readonly DueItem[]): CalendarFigures {
  const raised = items.filter((item) => !item.planned && toneOf(item) !== 'voided');
  const owing = raised.filter((item) => item.owed > 0);
  const overdue = owing.filter((item) => toneOf(item) === 'overdue');
  const planned = items.filter((item) => item.planned);
  const paid = raised.filter((item) => Number(item.payment?.paidAmount) > 0);
  const busiest = daysOf(items).reduce<CalendarDay | null>((top, day) => (day.total > (top?.total ?? 0) ? day : top), null);
  return {
    toPay: { amount: sumOwed(owing), count: owing.length },
    paid: { amount: paid.reduce((sum, item) => sum + Number(item.payment?.paidAmount || 0), 0), count: paid.length },
    overdue: { amount: sumOwed(overdue), count: overdue.length },
    planned: { amount: sumOwed(planned), count: planned.length },
    busiest,
  };
}

/* ── the stretch of days shown ──────────────────────────────────────────────────────────────── */

export const monthStartOf = (date: string) => `${date.slice(0, 7)}-01`;

export function monthEndOf(date: string): string {
  const [year, month] = date.split('-').map(Number);
  return `${date.slice(0, 7)}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;
}

/** The first of the month `count` months from the one `date` is in. */
export function addMonthsTo(date: string, count: number): string {
  const [year, month] = date.split('-').map(Number);
  const target = new Date(year, month - 1 + count, 1);
  return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-01`;
}

export const monthTitle = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

export const dayTitle = (date: string) =>
  new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

export interface CalendarSpan {
  from: string;
  to: string;
  title: string;
}

/** The month, or the Sunday-to-Saturday week, that `date` is in. */
export function spanOf(unit: 'month' | 'week', date: string): CalendarSpan {
  if (unit === 'month') return { from: monthStartOf(date), to: monthEndOf(date), title: monthTitle(date) };
  const from = weekStartOf(date);
  const to = addDaysTo(from, 6);
  return { from, to, title: `${formatSpan(from, to)} ${to.slice(0, 4)}` };
}

export const stepSpan = (unit: 'month' | 'week', date: string, by: 1 | -1) => (unit === 'month' ? addMonthsTo(date, by) : addDaysTo(date, 7 * by));

/** Whole weeks, Sunday first, covering the span. Days outside it are `null`. */
export function weeksOf(span: { from: string; to: string }): Array<Array<string | null>> {
  const weeks: Array<Array<string | null>> = [];
  for (let start = weekStartOf(span.from); start <= span.to; start = addDaysTo(start, 7)) {
    weeks.push(
      Array.from({ length: 7 }, (_, index) => {
        const date = addDaysTo(start, index);
        return date < span.from || date > span.to ? null : date;
      }),
    );
  }
  return weeks;
}
