/**
 * The figures of a set of expense requests: raised, not received, awaiting payment, paid, still to
 * pay, by department, by head of A/c, month by month, and how long the unpaid ones have waited.
 * The dashboard (/expenses) and the consolidated register (/expenses/all) both draw these, so the
 * two pages cannot give different answers for the same requests.
 *
 * Pure (no Firebase, no DOM), so it runs under plain node for tests.
 */

import { stageFilterOf, testEntryReason, type StageFilter } from './expenses-progress.ts';
import { requisitionProgress, type ProgressRequisition, type RequisitionProgress } from './requisition-progress.ts';

export type StageGroup = Exclude<StageFilter, 'all'>;

/** The parts of a request the figures read. */
export interface FigureRequest {
  requestNo?: string;
  departmentId?: string;
  generatedByDepartment?: string;
  projectId?: string;
  partyName?: string;
  description?: string;
  headOfAccount?: string;
  amount?: unknown;
  createdAt?: string;
}

/** A request with everything the pages read about it worked out once. */
export interface FigureRow<E extends FigureRequest = FigureRequest, R extends ProgressRequisition = ProgressRequisition> {
  expense: E;
  amount: number;
  project: string;
  departmentId: string;
  department: string;
  requisition: R | undefined;
  progress: RequisitionProgress;
  /** The stage as the Stage filter folds it. */
  stageGroup: StageGroup;
  createdMs: number;
  test: boolean;
}

export const UNKNOWN_PROJECT = 'Unknown Project';
export const NO_DEPARTMENT = 'Unassigned';

/**
 * One request as a row. A department goes by its name today (the id is the lasting link), so a
 * renamed one is not counted as two; the name recorded on the request stands in when the
 * department no longer exists.
 */
export function figureRow<E extends FigureRequest, R extends ProgressRequisition>(
  expense: E,
  requisition: R | undefined,
  names: { projects: ReadonlyMap<string, string>; departments: ReadonlyMap<string, string> },
): FigureRow<E, R> {
  const project = names.projects.get(expense.projectId ?? '') || UNKNOWN_PROJECT;
  const progress = requisitionProgress(requisition);
  return {
    expense,
    amount: Number(expense.amount) || 0,
    project,
    departmentId: expense.departmentId ?? '',
    department: names.departments.get(expense.departmentId ?? '') || (expense.generatedByDepartment || '').trim() || NO_DEPARTMENT,
    requisition,
    progress,
    stageGroup: stageFilterOf(progress.stage),
    createdMs: expense.createdAt ? new Date(expense.createdAt).getTime() || 0 : 0,
    test: testEntryReason(expense, project) !== null,
  };
}

/* ── period ──────────────────────────────────────────────────────────────── */

export type FigurePeriod = 'week' | 'month' | 'all';

/** The first moment of a period, or 0 for all of them. Weeks start on Monday. */
export function periodStart(period: FigurePeriod, now: Date): number {
  if (period === 'week') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7)).getTime();
  }
  return period === 'month' ? new Date(now.getFullYear(), now.getMonth(), 1).getTime() : 0;
}

/* ── the figures ─────────────────────────────────────────────────────────── */

export interface Tally {
  count: number;
  amount: number;
}

export interface DepartmentTally extends Tally {
  departmentId: string;
  name: string;
  /** Still to pay on this department's requests. */
  due: number;
}

export interface RegisterFigures {
  raised: Tally;
  largest: number;
  /** Raised, and Daily Requisition has not received it. */
  notReceived: Tally;
  /** Verified and with Bank Balance to pay: what is due on them. */
  awaitingPayment: Tally;
  /** Paid so far, part payments included; `count` is the requests paid in full. */
  paid: Tally;
  /** Not paid in full and not cancelled: what is still to pay on them. */
  unpaid: Tally;
  /** Requests at each stage, by the amount requested. */
  stages: Record<StageGroup, Tally>;
  departments: DepartmentTally[];
  heads: { name: string; amount: number }[];
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * What is still to pay on a request. Once received it is the requisition's balance, which has the
 * tax and deductions in it; before that nobody has worked those out, so it is the amount asked for.
 */
export function dueOn(row: Pick<FigureRow, 'stageGroup' | 'requisition' | 'progress' | 'amount'>): number {
  if (row.stageGroup === 'paid' || row.stageGroup === 'cancelled') return 0;
  return row.requisition ? row.progress.balance : row.amount;
}

const emptyTally = (): Tally => ({ count: 0, amount: 0 });

const add = (tally: Tally, amount: number) => {
  tally.count += 1;
  tally.amount += amount;
};

export function registerFigures(rows: readonly FigureRow[]): RegisterFigures {
  const raised = emptyTally();
  const paid = emptyTally();
  const unpaid = emptyTally();
  const awaitingPayment = emptyTally();
  const stages: Record<StageGroup, Tally> = {
    'not-received': emptyTally(),
    'in-workflow': emptyTally(),
    'awaiting-payment': emptyTally(),
    'part-paid': emptyTally(),
    paid: emptyTally(),
    cancelled: emptyTally(),
  };
  const departments = new Map<string, DepartmentTally>();
  const heads = new Map<string, number>();
  let largest = 0;

  for (const row of rows) {
    add(raised, row.amount);
    largest = Math.max(largest, row.amount);
    add(stages[row.stageGroup], row.amount);
    const due = dueOn(row);
    if (row.stageGroup !== 'paid' && row.stageGroup !== 'cancelled') add(unpaid, due);
    if (row.stageGroup === 'awaiting-payment') add(awaitingPayment, due);
    paid.amount += row.progress.paid;
    if (row.stageGroup === 'paid') paid.count += 1;

    // By name, not id: two records of one department read as the one line a person knows it by.
    const department = departments.get(row.department) ?? { departmentId: row.departmentId, name: row.department, count: 0, amount: 0, due: 0 };
    add(department, row.amount);
    department.due += due;
    departments.set(row.department, department);

    const head = (row.expense.headOfAccount || '').trim() || 'No head of A/c';
    heads.set(head, (heads.get(head) ?? 0) + row.amount);
  }

  const tidy = (tally: Tally): Tally => ({ count: tally.count, amount: round2(tally.amount) });
  return {
    raised: tidy(raised),
    largest,
    notReceived: tidy(stages['not-received']),
    awaitingPayment: tidy(awaitingPayment),
    paid: tidy(paid),
    unpaid: tidy(unpaid),
    stages: Object.fromEntries(Object.entries(stages).map(([key, tally]) => [key, tidy(tally)])) as Record<StageGroup, Tally>,
    departments: [...departments.values()]
      .map(entry => ({ ...entry, amount: round2(entry.amount), due: round2(entry.due) }))
      .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name)),
    heads: [...heads.entries()].map(([name, amount]) => ({ name, amount: round2(amount) })).sort((a, b) => b.amount - a.amount),
  };
}

/** The largest heads, the rest folded into one line once there are more than `shown`. */
export function foldHeads(heads: RegisterFigures['heads'], shown = 6): RegisterFigures['heads'] {
  if (heads.length <= shown) return heads;
  const rest = heads.slice(shown - 1);
  return [
    ...heads.slice(0, shown - 1),
    { name: `${rest.length} other heads`, amount: round2(rest.reduce((sum, head) => sum + head.amount, 0)) },
  ];
}

/**
 * Every department in `offered`, with nothing against the ones that raised nothing, then any other
 * the figures hold. The dashboard lists them all, because its chart is how a register is opened.
 */
export function withEveryDepartment(
  departments: readonly DepartmentTally[],
  offered: readonly { id: string; name: string }[],
): DepartmentTally[] {
  const named = new Set(departments.map(entry => entry.name));
  return [
    ...departments,
    ...offered
      .filter(entry => !named.has(entry.name))
      .map(entry => ({ departmentId: entry.id, name: entry.name, count: 0, amount: 0, due: 0 }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  ];
}

/* ── month by month ──────────────────────────────────────────────────────── */

export interface MonthFigure {
  /** `yyyy-MM`. */
  key: string;
  /** "Dec", or "Jan 27" where the year turns. */
  label: string;
  raised: Tally;
  /** Paid so far on the requests raised in this month, whenever the payment was made. */
  paid: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The last `months` calendar months, the quiet ones included. Cancelled requests are left out. */
export function monthlyFigures(rows: readonly FigureRow[], now: Date, months = 12): MonthFigure[] {
  const out: MonthFigure[] = [];
  const byKey = new Map<string, MonthFigure>();
  for (let back = months - 1; back >= 0; back -= 1) {
    const first = new Date(now.getFullYear(), now.getMonth() - back, 1);
    const key = `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}`;
    const month = MONTHS[first.getMonth()];
    const label = out.length === 0 || first.getMonth() === 0 ? `${month} ${String(first.getFullYear()).slice(2)}` : month;
    const figure: MonthFigure = { key, label, raised: emptyTally(), paid: 0 };
    out.push(figure);
    byKey.set(key, figure);
  }
  for (const row of rows) {
    if (!row.createdMs || row.stageGroup === 'cancelled') continue;
    const raised = new Date(row.createdMs);
    const figure = byKey.get(`${raised.getFullYear()}-${String(raised.getMonth() + 1).padStart(2, '0')}`);
    if (!figure) continue;
    add(figure.raised, row.amount);
    figure.paid += row.progress.paid;
  }
  return out.map(figure => ({ ...figure, raised: { ...figure.raised, amount: round2(figure.raised.amount) }, paid: round2(figure.paid) }));
}

/* ── how long the unpaid ones have waited ────────────────────────────────── */

/** The Reception Ageing report's bands, so the chart and the report cut the days in one place. */
export const AGE_BANDS: readonly { label: string; upTo: number }[] = [
  { label: '0–7 days', upTo: 7 },
  { label: '8–15 days', upTo: 15 },
  { label: '16–30 days', upTo: 30 },
  { label: '31–60 days', upTo: 60 },
  { label: 'Over 60 days', upTo: Infinity },
];

const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** Unpaid requests by the days since each was raised, with what is still to pay on them. */
export function ageingFigures(rows: readonly FigureRow[], now: Date): Array<Tally & { label: string }> {
  const bands = AGE_BANDS.map(band => ({ label: band.label, ...emptyTally() }));
  const undated = { label: 'No date', ...emptyTally() };
  for (const row of rows) {
    if (row.stageGroup === 'paid' || row.stageGroup === 'cancelled') continue;
    if (!row.createdMs) {
      add(undated, dueOn(row));
      continue;
    }
    const days = Math.max(0, Math.round((midnight(now) - midnight(new Date(row.createdMs))) / 86_400_000));
    add(bands[AGE_BANDS.findIndex(band => days <= band.upTo)], dueOn(row));
  }
  return [...bands, ...(undated.count ? [undated] : [])].map(band => ({ ...band, amount: round2(band.amount) }));
}
