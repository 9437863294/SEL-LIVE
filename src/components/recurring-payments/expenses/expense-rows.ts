/**
 * What the Expense Requests page and the send dialogs know about a payment: whether it is ready to
 * go to Expenses, what holds it back, where its request is and since when. Pure, with explicit
 * extensions, so it runs under `node --test`.
 */

import type { PaymentObligation, RecurringWorkflowStep } from '../../../lib/recurring-payments';
import { canSendToExpenses, isAutoSendable, isWithExpenses, type ExpenseDetails, type ExpensePlace } from '../../../lib/recurring-payments-expense.ts';
import { obligationAmountOf, outstandingAmountOf } from '../../../lib/recurring-payments-obligation.ts';
import { daysBetween, financialYearOf } from '../../../lib/recurring-payments-analytics.ts';
import { REQUISITION_STAGES } from '../../../lib/requisition-progress.ts';
import type { StatusTone } from '../../../lib/status-tone';
import { asStored, placeOf, SLOW_EXPENSES_DAYS, standingText, voucherNumbers, type PlacedPayment } from '../register/expense-place.ts';

export { asStored, voucherNumbers, type PlacedPayment };

/** Rupees, with paise only when there are any: what goes on a request has to read exactly. */
export function rupees(value: number): string {
  const digits = Math.abs(value % 1) > 0.004 ? 2 : 0;
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value || 0);
}

export const countOf = (count: number, one = 'payment') => `${count.toLocaleString('en-IN')} ${one}${count === 1 ? '' : 's'}`;

/* ── before it is sent ──────────────────────────────────────────────────────────────────────── */

/**
 * The request raised for it by the old "Create Expense Request" step, which left its number on the
 * payment and nothing else. Sending such a payment would raise a second request for the same bill.
 */
export const earlierRequestNo = (payment: Pick<PaymentObligation, 'expense' | 'expenseRequestNo'>) =>
  payment.expense?.requestNo ? '' : (payment.expenseRequestNo ?? '').trim();

/**
 * Left where payments used to be recorded by hand: at a step that no longer exists, or already part
 * paid. Somebody may have raised it in Expenses at the time, which nothing here records.
 */
export function isLeftBehind(row: PlacedPayment, steps: readonly RecurringWorkflowStep[]): boolean {
  const payment = asStored(row);
  if (payment.expense?.requestNo || !canSendToExpenses(payment, steps)) return false;
  return Boolean(payment.currentStepId) || payment.status !== 'Approved';
}

/** Raised under a number, cancelled since, and still in Expenses: that request is corrected and used again. */
export const isCancelled = (payment: Pick<PaymentObligation, 'expense'>) => payment.expense?.state === 'cancelled';

export type SendState = 'ready' | 'held' | 'check';

/** Whether a payment waiting to be sent can simply go, and why not. */
export function sendStateOf(row: PlacedPayment, steps: readonly RecurringWorkflowStep[], autoSend: boolean): { state: SendState; label: string; note: string } {
  const earlier = earlierRequestNo(row);
  if (earlier) return { state: 'check', label: 'Check Expenses', note: `Request ${earlier} was raised for it earlier. Link that one.` };
  const leftBehind = isLeftBehind(row, steps);
  if (row.expense?.problem) return { state: 'held', label: 'Held', note: leftBehind ? `${row.expense.problem} Check Expenses too: it may have been raised by hand.` : row.expense.problem };
  if (leftBehind) return { state: 'check', label: 'Check Expenses', note: 'Check Expenses first: it may have been raised by hand.' };
  return { state: 'ready', label: 'Ready', note: autoSend && isAutoSendable(asStored(row)) ? 'Goes by itself at the next check.' : 'Waits for somebody to send it.' };
}

/** Why a payment cannot go with several others, or `null`. What its request lacks is a separate question. */
export function bulkBlockOf(row: PlacedPayment, steps: readonly RecurringWorkflowStep[]): string | null {
  const payment = asStored(row);
  if (isWithExpenses(payment)) return `Already with Expenses${payment.expense?.requestNo ? ` as request ${payment.expense.requestNo}` : ''}.`;
  if (!canSendToExpenses(payment, steps)) return 'Its bill is still in the workflow, or it is already finished.';
  if (isCancelled(payment)) return 'Its request was cancelled. Correct it, then send it on its own.';
  const earlier = earlierRequestNo(payment);
  if (earlier) return `Request ${earlier} was raised for it earlier. Link that one.`;
  if (payment.expense?.duplicateOf) return `Its bill is already on request ${payment.expense.duplicateOf}. Link that one, or send it on its own.`;
  if (isLeftBehind(payment, steps)) return 'It may have been raised by hand. Check Expenses, then send it on its own.';
  if (!(Number(payment.billAmount) > 0)) return 'No bill amount is recorded.';
  return null;
}

/** The fields a person fills in, as text. `description` may stay blank: the server then writes its own. */
export type TypedDetails = Record<keyof ExpenseDetails, string>;

const NEEDED: ReadonlyArray<keyof TypedDetails> = ['departmentId', 'projectId', 'headOfAccount', 'subHeadOfAccount', 'partyName', 'amount'];

/** The fields still to be filled in. */
export const missingFields = (values: TypedDetails): Set<keyof TypedDetails> =>
  new Set(NEEDED.filter((key) => (key === 'amount' ? !(Number(values.amount) > 0) : !values[key].trim())));

/* ── the register ───────────────────────────────────────────────────────────────────────────── */

/** A payment on the page: approved, and not cancelled or waived here. */
export interface ExpenseRow {
  id: string;
  /** With its stored status; "Overdue" is `overdue`. */
  payment: PaymentObligation;
  place: ExpensePlace;
  amount: number;
  /** Still to be paid. */
  due: number;
  paid: number;
  /** `YYYY-MM-DD` it arrived where it is; blank when that was not recorded. */
  since: string;
  days: number | null;
  /** Waiting in one place for longer than it should. */
  slow: boolean;
  overdue: boolean;
  /** `YYYY-MM-DD` it was paid; blank while it is not, or when that was not recorded. */
  paidOn: string;
}

const dayText = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** The local day of a Firestore timestamp, an ISO time or a plain date; blank when it is none of them. */
export function localDay(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const time = Date.parse(value);
    return Number.isNaN(time) ? '' : dayText(new Date(time));
  }
  if (value instanceof Date) return dayText(value);
  const stamp = value as { toDate?: () => Date; seconds?: number };
  if (typeof stamp.toDate === 'function') return dayText(stamp.toDate());
  return stamp.seconds ? dayText(new Date(stamp.seconds * 1000)) : '';
}

function sinceOf(payment: PaymentObligation, place: ExpensePlace, paidOn: string): string {
  if (place === 'paid') return paidOn;
  if (place === 'to-send') return localDay(payment.workflowHistory?.at(-1)?.timestamp) || localDay(payment.stepEnteredAt);
  return localDay(payment.expense?.stageSince) || localDay(payment.expense?.raisedAt);
}

/** Every payment whose own steps are done: to be sent, on its way, cancelled there, or paid. */
export function expenseRows(rows: readonly PlacedPayment[], steps: readonly RecurringWorkflowStep[], today: string): ExpenseRow[] {
  return rows.flatMap((row) => {
    const place = placeOf(row, steps);
    if (row.deleted || place === 'bill' || place === 'closed') return [];
    const payment = asStored(row);
    const paidOn = place === 'paid' ? localDay(payment.expense?.paidOn) || localDay(payment.paymentDate) : '';
    const since = sinceOf(payment, place, paidOn);
    const days = since ? Math.max(0, daysBetween(since, today)) : null;
    return [{
      id: payment.id, payment, place, since, days, paidOn,
      amount: obligationAmountOf(payment),
      due: place === 'paid' ? 0 : outstandingAmountOf(payment),
      paid: Number(payment.paidAmount) || 0,
      slow: place !== 'paid' && days !== null && days >= SLOW_EXPENSES_DAYS,
      overdue: row.status === 'Overdue',
    }];
  });
}

/* ── tabs, places and the address ───────────────────────────────────────────────────────────── */

export type ExpenseTab = 'to-send' | 'progress' | 'cancelled' | 'paid' | 'all';
/**
 * "Awaiting payment" takes in the part paid, whose balance is also waiting to be paid. "Being paid" is
 * everything approved and not yet paid, to send or on its way: the dashboard's figure of that name.
 */
export type PlaceFilter = 'any' | 'being-paid' | Exclude<ExpensePlace, 'bill' | 'closed'>;
export type PaidPeriod = 'year' | 'month';

export interface ExpenseView {
  tab: ExpenseTab;
  place: PlaceFilter;
  period: PaidPeriod;
}

const PROGRESS: ReadonlyArray<ExpensePlace> = ['expenses', 'requisition', 'awaiting-payment', 'part-paid'];

export const PLACE_LABELS: Record<Exclude<PlaceFilter, 'any'>, string> = {
  'being-paid': 'Being paid',
  'to-send': 'To send',
  expenses: 'With Expenses',
  requisition: 'In Daily Requisition',
  'awaiting-payment': 'Awaiting payment',
  'part-paid': 'Part paid',
  cancelled: 'Cancelled',
  paid: 'Paid',
};

const TAB_NAMES = new Map<string, ExpenseTab>([
  ['to-send', 'to-send'], ['progress', 'progress'], ['in-progress', 'progress'], ['cancelled', 'cancelled'], ['paid', 'paid'], ['all', 'all'],
]);

export const isInProgress = (row: Pick<ExpenseRow, 'place'>) => PROGRESS.includes(row.place);

const tabOf = (place: PlaceFilter): ExpenseTab => (place === 'any' ? 'to-send' : place === 'being-paid' ? 'all' : PROGRESS.includes(place) ? 'progress' : (place as ExpenseTab));

/** The places a tab can be narrowed to. */
export function placesOf(tab: ExpenseTab): Array<Exclude<PlaceFilter, 'any'>> {
  const all = Object.keys(PLACE_LABELS) as Array<Exclude<PlaceFilter, 'any'>>;
  return tab === 'progress' ? all.filter((place) => place !== 'being-paid' && PROGRESS.includes(place)) : tab === 'all' ? all : [];
}

/** The view an address asks for. A place on its own opens the tab it is in. */
export function viewFromAddress(params: Pick<URLSearchParams, 'get'> | null): ExpenseView {
  const asked = params?.get('place') ?? '';
  const place = (Object.hasOwn(PLACE_LABELS, asked) ? asked : 'any') as PlaceFilter;
  const tab = TAB_NAMES.get(params?.get('tab') ?? '') ?? tabOf(place);
  return {
    tab,
    place: place !== 'any' && placesOf(tab).includes(place) ? place : 'any',
    period: params?.get('period') === 'month' ? 'month' : 'year',
  };
}

export const matchesPlace = (row: Pick<ExpenseRow, 'place'>, place: PlaceFilter) =>
  place === 'any' || row.place === place || (place === 'awaiting-payment' && row.place === 'part-paid') || (place === 'being-paid' && (row.place === 'to-send' || isInProgress(row)));

const inPeriod = (row: ExpenseRow, period: PaidPeriod, today: string) =>
  Boolean(row.paidOn) && (period === 'month' ? row.paidOn.slice(0, 7) === today.slice(0, 7) : financialYearOf(row.paidOn) === financialYearOf(today));

/** The rows of a tab before any filter: what its count says. "Paid" is this financial year. */
export function rowsOfTab(rows: readonly ExpenseRow[], tab: ExpenseTab, today: string): ExpenseRow[] {
  if (tab === 'all') return [...rows];
  if (tab === 'paid') return rows.filter((row) => row.place === 'paid' && inPeriod(row, 'year', today));
  return rows.filter((row) => (tab === 'progress' ? isInProgress(row) : row.place === tab));
}

export function matchesSearch(row: ExpenseRow, search: string): boolean {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const { payment } = row;
  const text = [
    payment.title, payment.vendorName, payment.category, payment.projectName, payment.billNumber,
    payment.expense?.requestNo || payment.expenseRequestNo, payment.expense?.receptionNo, payment.expense?.departmentName, ...voucherNumbers(payment),
  ].filter(Boolean).join(' ').toLowerCase();
  return words.every((word) => text.includes(word));
}

export interface ExpenseFilters extends ExpenseView {
  search: string;
  category: string;
  project: string;
}

export const ANY = 'all';

/** What a view shows, in the order it should be dealt with: soonest due first, the paid newest first. */
export function shownRows(rows: readonly ExpenseRow[], filters: ExpenseFilters, today: string): ExpenseRow[] {
  const { tab, place, period, category, project } = filters;
  const byDue = (a: ExpenseRow, b: ExpenseRow) => (a.payment.dueDate || '9999').localeCompare(b.payment.dueDate || '9999') || a.payment.title.localeCompare(b.payment.title);
  return rowsOfTab(rows, tab, today)
    .filter(
      (row) =>
        matchesPlace(row, place) &&
        (tab !== 'paid' || inPeriod(row, period, today)) &&
        (category === ANY || row.payment.category === category) &&
        (project === ANY || row.payment.projectName === project) &&
        matchesSearch(row, filters.search),
    )
    .sort(tab === 'paid' ? (a, b) => b.paidOn.localeCompare(a.paidOn) || byDue(a, b) : tab === 'all' ? (a, b) => byDue(b, a) : byDue);
}

export interface ExpenseFigure {
  count: number;
  amount: number;
}

/** The strip. Each figure counts exactly the rows its link opens. */
export function expenseFigures(rows: readonly ExpenseRow[], today: string): Record<'toSend' | 'expenses' | 'requisition' | 'awaiting' | 'paidThisMonth', ExpenseFigure> {
  const sum = (list: ExpenseRow[], read: (row: ExpenseRow) => number): ExpenseFigure => ({ count: list.length, amount: list.reduce((total, row) => total + read(row), 0) });
  const at = (place: PlaceFilter) => sum(rows.filter((row) => matchesPlace(row, place)), (row) => row.due);
  return {
    toSend: at('to-send'),
    expenses: at('expenses'),
    requisition: at('requisition'),
    awaiting: at('awaiting-payment'),
    paidThisMonth: sum(rows.filter((row) => row.place === 'paid' && inPeriod(row, 'month', today)), (row) => row.paid),
  };
}

/** Linked by mistake can be undone; a request raised from here, or one being paid, cannot. */
export const canUnlink = (payment: Pick<PaymentObligation, 'expense'>) =>
  Boolean(payment.expense?.linkedByHand && payment.expense.requestNo) && !(Number(payment.expense?.paid) > 0);

/* ── the badge ──────────────────────────────────────────────────────────────────────────────── */

const STAGE_TONE = new Map<string, StatusTone>(REQUISITION_STAGES.map(({ stage, tone }) => [stage, tone]));

/** Where a payment is, in a few words, and the tone it reads in. */
export function placeBadgeOf(row: PlacedPayment, steps: readonly RecurringWorkflowStep[]): { label: string; tone: StatusTone; title?: string } {
  const place = placeOf(row, steps);
  const label = standingText(row, place, steps);
  switch (place) {
    case 'to-send': {
      // Whether it goes by itself is the list's to say; the badge only says that it has not gone.
      const { state, note } = sendStateOf(row, steps, false);
      return state === 'ready' ? { label, tone: 'info' } : { label: state === 'held' ? 'Not sent' : label, tone: 'warning', title: note };
    }
    case 'cancelled':
      // Short, so the column stays narrow; where and why is on hover and in the Cancelled tab.
      return { label: 'Cancelled', tone: 'danger', title: [label, row.expense?.problem].filter(Boolean).join('. ') };
    case 'paid':
      return { label, tone: 'success' };
    case 'bill':
    case 'closed':
      return { label, tone: 'neutral' };
    default:
      return { label, tone: STAGE_TONE.get(row.expense?.stage ?? '') ?? 'info' };
  }
}
