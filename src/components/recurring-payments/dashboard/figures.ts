import type { PaymentObligation, RecurringPaymentMaster, RecurringWorkflowStep } from '../../../lib/recurring-payments';
// Explicit extensions, as `recurring-payments-analytics.ts` uses: this file is unit-tested directly
// under Node (`tests/recurring-payments-dashboard.test.mjs`), whose resolver will not guess them.
import {
  addDaysTo,
  daysBetween,
  financialYearMonths,
  financialYearOf,
  financialYearRange,
  formatDay,
  inrShort,
  isVoided,
  type PlannedCycle,
} from '../../../lib/recurring-payments-analytics.ts';
import { hasPaymentProof, isOpenObligation, obligationAmountOf, outstandingAmountOf } from '../../../lib/recurring-payments-obligation.ts';
import { pendingRecurringCycles, type RecurrenceOptions } from '../../../lib/recurring-payments-schedule.ts';
import { PAYING_GROUPS, SLOW_EXPENSES_DAYS, commonestProblem, hasDifference, isAtBillStep, isNotSent, lateAtExpenses, payingGroupOf, placeOf } from '../register/expense-place.ts';

/**
 * What the dashboard shows, worked out apart from how it is drawn. `today` and `now` are arguments;
 * nothing here reads the clock.
 *
 * Payments passed in have had "Overdue" laid over their status (`useObligations().rows`).
 */

export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-IN')} ${count === 1 ? one : many}`;
const sumOf = <T,>(items: readonly T[], amount: (item: T) => number) => items.reduce((total, item) => total + amount(item), 0);

/** A day as Excel stores one. Midnight UTC, because that is how the workbook writer reads a date. */
export const excelDay = (date?: string) => (date ? new Date(`${date.slice(0, 10)}T00:00:00Z`) : null);

/** The period the chosen filters cover, for a report's printed heading: "FY 2026-27 · Rent". */
export const periodLine = (year: string, ...rest: Array<string | false | undefined>) => [year === 'all' ? 'All years' : `FY ${year}`, ...rest.filter((part) => part && part !== 'all')].join(' · ');

/* ── scope: project, department, branch, category ───────────────────────────────────────────── */

/** Current names by id, so a project renamed since a payment was raised is still one project. */
export interface ScopeNames {
  projects: ReadonlyMap<string, string>;
  departments: ReadonlyMap<string, string>;
}

/** What a payment, a master and a planned cycle have in common. */
export interface ScopedRecord {
  projectId?: string;
  projectName?: string;
  departmentId?: string;
  department?: string;
  branchName?: string;
  category?: string;
}

export interface DashboardScope {
  project: string;
  department: string;
  branch: string;
  category: string;
}

export const projectNameOf = (record: ScopedRecord, names: ScopeNames) => (record.projectId && names.projects.get(record.projectId)) || record.projectName || '';
export const departmentNameOf = (record: ScopedRecord, names: ScopeNames) => (record.departmentId && names.departments.get(record.departmentId)) || record.department || '';

export function inScope(record: ScopedRecord, scope: DashboardScope, names: ScopeNames): boolean {
  return (
    (scope.project === 'all' || projectNameOf(record, names) === scope.project) &&
    (scope.department === 'all' || departmentNameOf(record, names) === scope.department) &&
    (scope.branch === 'all' || record.branchName === scope.branch) &&
    (scope.category === 'all' || record.category === scope.category)
  );
}

/** The names a filter offers: only those some payment or master carries. */
export const namesUsed = (records: readonly ScopedRecord[], nameOf: (record: ScopedRecord) => string | undefined) =>
  [...new Set(records.map(nameOf).filter((name): name is string => Boolean(name)))].sort((a, b) => a.localeCompare(b));

/* ── the figures at the top ─────────────────────────────────────────────────────────────────── */

export interface Tally {
  count: number;
  amount: number;
}

const tally = (payments: readonly PaymentObligation[], amount: (payment: PaymentObligation) => number): Tally => ({ count: payments.length, amount: sumOf(payments, amount) });

/** Its bill is done here and it is not paid yet: to be sent, or with Expenses, Daily Requisition or Bank Balance. */
export function isBeingPaid(payment: PaymentObligation, steps: readonly RecurringWorkflowStep[]): boolean {
  const group = payingGroupOf(placeOf(payment, steps))?.key;
  // A cancelled request pays nothing until it is sent again; it has its own line under "Needs attention".
  return group !== undefined && group !== 'cancelled';
}

export const isDueWithin = (payment: PaymentObligation, today: string, days: number) =>
  isOpenObligation(payment) && payment.status !== 'Overdue' && payment.dueDate >= today && payment.dueDate <= addDaysTo(today, days);

/** The latest payment on it was made in the month of `today`. Voided payments are never counted. */
export const isPaidInMonth = (payment: PaymentObligation, today: string) =>
  !isVoided(payment) && Number(payment.paidAmount) > 0 && payment.paymentDate?.slice(0, 7) === today.slice(0, 7);

/**
 * Whether Expense Summary, opened on this month by payment date, lists exactly the payments counted
 * as paid this month. It lists bills received, so a payment made without one would be missing there.
 */
export function isPaidMonthListed(payments: readonly PaymentObligation[], today: string): boolean {
  const listed = payments.filter((payment) => !isVoided(payment) && payment.billAmount != null && payment.paymentDate?.slice(0, 7) === today.slice(0, 7));
  const counted = payments.filter((payment) => isPaidInMonth(payment, today));
  return listed.length === counted.length && counted.every((payment) => payment.billAmount != null);
}

export function headlineFigures(payments: readonly PaymentObligation[], today: string, steps: readonly RecurringWorkflowStep[]) {
  const withStatus = (...statuses: string[]) => payments.filter((payment) => statuses.includes(payment.status));
  return {
    overdue: tally(withStatus('Overdue'), outstandingAmountOf),
    dueSoon: tally(payments.filter((payment) => isDueWithin(payment, today, 7)), outstandingAmountOf),
    awaitingBill: tally(withStatus('Awaiting Bill'), outstandingAmountOf),
    withApprovers: tally(withStatus('Pending Approval'), outstandingAmountOf),
    beingPaid: tally(payments.filter((payment) => isBeingPaid(payment, steps)), outstandingAmountOf),
    paidThisMonth: tally(payments.filter((payment) => isPaidInMonth(payment, today)), (payment) => Number(payment.paidAmount || 0)),
  };
}

/* ── money out, by month or by year ─────────────────────────────────────────────────────────── */

export interface PeriodColumn {
  key: string;
  label: string;
  from: string;
  to: string;
  phase: 'past' | 'current' | 'ahead';
}

export const lastDayOf = (monthKey: string) => {
  const [year, month] = monthKey.split('-').map(Number);
  return `${monthKey}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;
};

/** The twelve months of a financial year, or — for `all` — every financial year there is. */
export function periodColumns(financialYear: string, allYears: readonly string[], today: string): PeriodColumn[] {
  const columns =
    financialYear === 'all'
      ? [...allYears].sort().map((year) => ({ key: year, label: year, ...financialYearRange(year) }))
      : financialYearMonths(financialYear).map((month) => ({ ...month, from: `${month.key}-01`, to: lastDayOf(month.key) }));
  return columns.map((column) => ({ ...column, phase: column.to < today ? 'past' : column.from > today ? 'ahead' : 'current' }));
}

/** Whether a due date falls in the chosen year and between the chosen dates. */
export const isInPeriod = (date: string | undefined, period: { year: string; from: string; to: string }) =>
  Boolean(date) &&
  (period.year === 'all' || financialYearOf(date!) === period.year) &&
  (!period.from || date! >= period.from) &&
  (!period.to || date! <= period.to);

export interface PeriodMoney extends PeriodColumn {
  /** Payments raised: the bill, or the estimate until one is received. */
  raised: number;
  raisedCount: number;
  paid: number;
  /** Settled without money leaving: TDS, deductions and adjustments. */
  withheld: number;
  owed: number;
  /** Cycles their masters have not raised yet. */
  planned: number;
  plannedCount: number;
}

export function moneyByPeriod(columns: readonly PeriodColumn[], payments: readonly PaymentObligation[], planned: readonly PlannedCycle[]): PeriodMoney[] {
  const live = payments.filter((payment) => !isVoided(payment) && payment.dueDate);
  return columns.map((column) => {
    const inColumn = ({ dueDate }: { dueDate: string }) => dueDate >= column.from && dueDate <= column.to;
    const due = live.filter(inColumn);
    const ahead = planned.filter(inColumn);
    return {
      ...column,
      raised: sumOf(due, obligationAmountOf),
      raisedCount: due.length,
      paid: sumOf(due, (payment) => Number(payment.paidAmount || 0)),
      withheld: sumOf(due, (payment) => Math.max(0, Number(payment.settledAmount || 0) - Number(payment.paidAmount || 0))),
      owed: sumOf(due.filter(isOpenObligation), outstandingAmountOf),
      planned: sumOf(ahead, (cycle) => cycle.amount),
      plannedCount: ahead.length,
    };
  });
}

/* ── the days ahead ─────────────────────────────────────────────────────────────────────────── */

export const HORIZON_DAYS = [7, 15, 30, 60, 90] as const;

export interface Horizon {
  days: number;
  raised: number;
  raisedCount: number;
  planned: number;
  plannedCount: number;
  total: number;
  count: number;
}

/**
 * What falls due from today, for each stretch of days, with the cycles not raised yet — without
 * them the register, which holds a cycle or two ahead, gives 30, 60 and 90 days the same total.
 * `alreadyDue` is everything open whose due date has passed, inside its grace or not.
 */
export function daysAhead(payments: readonly PaymentObligation[], planned: readonly PlannedCycle[], today: string): { alreadyDue: Tally; horizons: Horizon[] } {
  const open = payments.filter((payment) => isOpenObligation(payment) && payment.dueDate);
  const horizons = HORIZON_DAYS.map((days) => {
    const last = addDaysTo(today, days);
    const inReach = ({ dueDate }: { dueDate: string }) => dueDate >= today && dueDate <= last;
    const due = open.filter(inReach);
    const cycles = planned.filter(inReach);
    const raised = sumOf(due, outstandingAmountOf);
    const expected = sumOf(cycles, (cycle) => cycle.amount);
    return { days, raised, raisedCount: due.length, planned: expected, plannedCount: cycles.length, total: raised + expected, count: due.length + cycles.length };
  });
  return { alreadyDue: tally(open.filter((payment) => payment.dueDate < today), outstandingAmountOf), horizons };
}

/* ── the workflow ───────────────────────────────────────────────────────────────────────────── */

const millisOf = (value: unknown): number => {
  const stamp = value as { toMillis?: () => number; seconds?: number } | null | undefined;
  return stamp?.toMillis?.() ?? Number(stamp?.seconds || 0) * 1000;
};

/**
 * Whether the step a payment sits at should have been done by now: past its stored deadline, which
 * already allows for working hours and holidays. One stored without a deadline is not called late.
 */
export function isPastStepDeadline(payment: PaymentObligation, now: number): boolean {
  const deadline = millisOf(payment.workflowDeadline);
  return payment.workflowStatus === 'In Progress' && Boolean(payment.currentStepId) && deadline > 0 && now > deadline;
}

export interface StepLoad {
  id: string;
  name: string;
  count: number;
  late: number;
  amount: number;
}

/**
 * Payments waiting at each step of the bill, in workflow order, then on their way to being paid.
 * One left at a step that paid or closed by hand is waiting to be sent, not at that step.
 */
export function stepLoads(payments: readonly PaymentObligation[], steps: readonly RecurringWorkflowStep[], now: number): { steps: StepLoad[]; notStarted: number } {
  const stop = ({ id, name }: { id: string; name: string }): [string, StepLoad] => [id, { id, name, count: 0, late: 0, amount: 0 }];
  const loads = new Map([...steps.map(stop), ...PAYING_GROUPS.map((group) => stop({ id: group.key, name: group.label }))]);
  let notStarted = 0;
  for (const payment of payments) {
    const place = placeOf(payment, steps);
    const atStep = place === 'bill' && isAtBillStep(payment, steps);
    const load = loads.get(payingGroupOf(place)?.key ?? (atStep ? (payment.currentStepId as string) : ''));
    if (!load) {
      notStarted += place === 'bill' && isOpenObligation(payment) ? 1 : 0;
      continue;
    }
    load.count += 1;
    load.late += (atStep ? isPastStepDeadline(payment, now) : lateAtExpenses(payment, place, now) > 0) ? 1 : 0;
    load.amount += outstandingAmountOf(payment);
  }
  // Always there but for the cancelled requests, which are a fault and not a stage.
  return { steps: [...loads.values()].filter((load) => load.id !== 'cancelled' || load.count > 0), notStarted };
}

/* ── what needs attention ───────────────────────────────────────────────────────────────────── */

export interface MissingCycle {
  master: RecurringPaymentMaster;
  dueDate: string;
  label: string;
}

/**
 * Cycles that should have been raised before today and were not, judged by the rule the daily run
 * itself follows (`pendingRecurringCycles`: up to three cycles back). A cycle whose turn comes today
 * is not missing yet; the run may still be ahead. `payments` must include deleted ones — a cycle
 * somebody removed was raised.
 */
export function missingCycles(masters: readonly RecurringPaymentMaster[], payments: readonly PaymentObligation[], today: string, options: RecurrenceOptions = {}): MissingCycle[] {
  const raised = new Map<string, Set<string>>();
  for (const payment of payments) {
    if (!payment.masterId || !payment.cycleKey) continue;
    const at = payment.cycleKey.lastIndexOf(`${payment.masterId}_`);
    const key = at >= 0 ? payment.cycleKey.slice(at + payment.masterId.length + 1) : payment.cycleKey;
    raised.set(payment.masterId, (raised.get(payment.masterId) ?? new Set()).add(key));
  }
  return masters
    .filter((master) => master.status === 'Active' && !master.deleted && master.startDate)
    .flatMap((master) =>
      pendingRecurringCycles(master, new Date(`${today}T00:00:00`), options)
        .filter((cycle) => cycle.generationDate < today && !raised.get(master.id)?.has(cycle.key))
        .map((cycle) => ({ master, dueDate: cycle.dueDate, label: cycle.label })),
    );
}

export interface AttentionItem {
  key: 'long-overdue' | 'missing-cycle' | 'cancelled' | 'not-sent' | 'past-step' | 'slow-expenses' | 'over-expected' | 'difference' | 'no-proof' | 'ending' | 'no-owner';
  tone: 'danger' | 'warning' | 'info';
  title: string;
  detail: string;
}

export const LONG_OVERDUE_DAYS = 30;
export const AGREEMENT_NOTICE_DAYS = 60;

/** The last due date that counts as long overdue: more than 30 days before today. */
export const longOverdueBefore = (today: string) => addDaysTo(today, -(LONG_OVERDUE_DAYS + 1));

/** How far a received bill is above its expected amount, in percent; `null` without both figures. */
export function percentOverExpected(payment: PaymentObligation): number | null {
  const expected = Number(payment.expectedAmount || 0);
  const bill = Number(payment.billAmount || 0);
  return expected > 0 && bill > 0 ? ((bill - expected) / expected) * 100 : null;
}

/** One line each, only those that apply, the most pressing first. */
export function attentionItems(input: {
  payments: readonly PaymentObligation[];
  masters: readonly RecurringPaymentMaster[];
  missing: readonly MissingCycle[];
  steps: readonly RecurringWorkflowStep[];
  variancePercent: number;
  today: string;
  now: number;
}): AttentionItem[] {
  const { payments, masters, missing, today, now, variancePercent } = input;
  const items: AttentionItem[] = [];
  const earliest = <T,>(rows: readonly T[], date: (row: T) => string) => [...rows].sort((a, b) => date(a).localeCompare(date(b)))[0];

  const old = payments.filter((payment) => payment.status === 'Overdue' && payment.dueDate <= longOverdueBefore(today));
  if (old.length) {
    const oldest = earliest(old, (payment) => payment.dueDate);
    items.push({
      key: 'long-overdue',
      tone: 'danger',
      title: `${plural(old.length, 'overdue payment')} due more than ${LONG_OVERDUE_DAYS} days ago`,
      detail: `${inrShort(sumOf(old, outstandingAmountOf))} still owed; the oldest, ${oldest.title}, was due on ${formatDay(oldest.dueDate)}`,
    });
  }

  if (missing.length) {
    const names = [...new Set(missing.map((cycle) => cycle.master.title))];
    items.push({
      key: 'missing-cycle',
      tone: 'danger',
      title: `${plural(names.length, 'active master')} missing a payment`,
      detail: `${plural(missing.length, 'cycle')} should have been raised by now: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`,
    });
  }

  const placed = payments.map((payment) => ({ payment, place: placeOf(payment, input.steps) }));
  const placedWhere = (test: (row: (typeof placed)[number]) => boolean) => placed.filter(test).map((row) => row.payment);

  const cancelled = placedWhere(({ place }) => place === 'cancelled');
  if (cancelled.length) {
    items.push({
      key: 'cancelled',
      tone: 'danger',
      title: `${plural(cancelled.length, 'request')} cancelled in Daily Requisition`,
      detail: `${inrShort(sumOf(cancelled, outstandingAmountOf))} still owed, and nothing will be paid until ${cancelled.length === 1 ? 'it is' : 'they are'} sent again`,
    });
  }

  const notSent = placedWhere(({ payment, place }) => isNotSent(payment, place));
  const reason = commonestProblem(notSent);
  if (reason) {
    items.push({
      key: 'not-sent',
      tone: 'danger',
      title: `${plural(notSent.length, 'approved bill')} could not be sent to Expenses`,
      detail: `${notSent.length === reason.count ? '' : `Most often (${reason.count}): `}${reason.reason}`,
    });
  }

  const steps = new Map(input.steps.map((step) => [step.id, step]));
  const late = placedWhere(({ payment, place }) => place === 'bill' && isPastStepDeadline(payment, now));
  if (late.length) {
    const byStep = new Map<string, number>();
    for (const payment of late) {
      const name = steps.get(payment.currentStepId as string)?.name || payment.stage || 'Another step';
      byStep.set(name, (byStep.get(name) ?? 0) + 1);
    }
    items.push({
      key: 'past-step',
      tone: 'warning',
      title: `${plural(late.length, 'payment')} past the deadline of ${late.length === 1 ? 'its' : 'their'} step`,
      detail: [...byStep].sort((a, b) => b[1] - a[1]).map(([name, count]) => `${name}: ${count}`).join(' · '),
    });
  }

  const slow = placedWhere(({ payment, place }) => lateAtExpenses(payment, place, now) > 0);
  if (slow.length) {
    items.push({
      key: 'slow-expenses',
      tone: 'warning',
      title: `${plural(slow.length, 'request')} with Expenses for more than ${SLOW_EXPENSES_DAYS} days`,
      detail: `${inrShort(sumOf(slow, outstandingAmountOf))} not yet received by Daily Requisition`,
    });
  }

  if (variancePercent > 0) {
    const over = payments.filter((payment) => isOpenObligation(payment) && (percentOverExpected(payment) ?? 0) >= variancePercent);
    if (over.length) {
      const extra = sumOf(over, (payment) => Number(payment.billAmount) - Number(payment.expectedAmount));
      items.push({
        key: 'over-expected',
        tone: 'warning',
        title: `${plural(over.length, 'unpaid bill')} above the expected amount by ${variancePercent}% or more`,
        detail: `${inrShort(extra)} more than expected in all`,
      });
    }
  }

  const different = payments.filter((payment) => hasDifference(payment));
  if (different.length) {
    items.push({
      key: 'difference',
      tone: 'warning',
      title: `${plural(different.length, 'payment')} ${different.length === 1 ? 'differs' : 'differ'} from ${different.length === 1 ? 'its bill' : 'their bills'}`,
      detail: `${inrShort(sumOf(different, (payment) => Math.abs(Number(payment.expense?.difference || 0))))} apart in all, after TDS and deductions`,
    });
  }

  const unproved = payments.filter((payment) => ['Paid', 'Closed'].includes(payment.status) && !hasPaymentProof(payment));
  if (unproved.length) {
    items.push({
      key: 'no-proof',
      tone: 'warning',
      title: `${plural(unproved.length, 'paid payment')} without proof of payment`,
      detail: `${inrShort(sumOf(unproved, (payment) => Number(payment.paidAmount || 0)))} recorded here by hand, with no receipt attached`,
    });
  }

  const active = masters.filter((master) => master.status === 'Active');
  const ending = active.filter((master) => master.endDate && master.endDate >= today && master.endDate <= addDaysTo(today, AGREEMENT_NOTICE_DAYS));
  if (ending.length) {
    const first = earliest(ending, (master) => master.endDate as string);
    const days = daysBetween(today, first.endDate as string);
    items.push({
      key: 'ending',
      tone: 'info',
      title: `${plural(ending.length, 'agreement')} ending within ${AGREEMENT_NOTICE_DAYS} days`,
      detail: `${ending.length === 1 ? '' : 'First: '}${first.title}, on ${formatDay(first.endDate)}${days === 0 ? ' (today)' : ''}`,
    });
  }

  const ownerless = active.filter((master) => !master.assignedTo);
  if (ownerless.length) {
    items.push({
      key: 'no-owner',
      tone: 'info',
      title: `${plural(ownerless.length, 'active master')} without an owner`,
      detail: `${ownerless.slice(0, 3).map((master) => master.title).join(', ')}${ownerless.length > 3 ? ` and ${ownerless.length - 3} more` : ''}`,
    });
  }
  return items;
}
