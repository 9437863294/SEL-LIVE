import type { PaymentObligation, RecurringPaymentMaster } from './recurring-payments';
// Explicit extensions: unit-tested directly under Node. See recurring-payments-analytics.ts.
import { isOpenObligation, obligationAmountOf, outstandingAmountOf } from './recurring-payments-obligation.ts';
import {
  daysBetween,
  daysOverdue,
  daysPaidLate,
  financialYearMonths,
  financialYearOf,
  financialYearRange,
  isVoided,
  percentOf,
  plannedCycles,
  type PlannedCycle,
} from './recurring-payments-analytics.ts';
import { recurringDateOnly, type RecurrenceOptions } from './recurring-payments-schedule.ts';

/**
 * The arithmetic of the four month-by-month reports: Payment Tracker, Budget vs Actual, Cost
 * Allocation and Year Comparison, and of the Budgets settings page.
 *
 * Pure: "today" is always an argument. In all four, a payment belongs to the month — and so to the
 * financial year — of its **due date**, as everywhere else in the module, so their totals agree.
 */

/* ── cycles not on the register ─────────────────────────────────────────────────────────────── */

/** What the reports filter on; a payment and a cycle not raised yet both carry these. */
export type ScopeRecord = Pick<PaymentObligation, 'category' | 'projectId' | 'projectName' | 'departmentId' | 'department' | 'assignedTo'>;

/** A cycle with no payment. `missing`: the day it should have been raised has passed. */
export interface UnraisedCycle extends PlannedCycle {
  missing: boolean;
}

/** The day a master was entered in the system, or '' when its record does not say. */
export function masterAddedOn(master: Pick<RecurringPaymentMaster, 'createdAt'>): string {
  const at = master.createdAt as { toDate?: () => Date } | undefined;
  return typeof at?.toDate === 'function' ? recurringDateOnly(at.toDate()) : '';
}

/**
 * Cycles of active masters due in the range that have no payment. `allPayments` must include deleted
 * and cancelled ones, so a cycle somebody withdrew is not reported as missing.
 *
 * Cycles that were due before the master was entered are left out: a rent running since 2022 and
 * added last month is not missing three years of payments.
 */
export function unraisedCycles(
  masters: RecurringPaymentMaster[],
  allPayments: PaymentObligation[],
  range: { from: string; to: string },
  today: string,
  options: RecurrenceOptions = {},
): UnraisedCycle[] {
  const addedOn = new Map(masters.map((master) => [master.id, masterAddedOn(master)]));
  return plannedCycles(masters, allPayments, range, options)
    .filter((cycle) => cycle.dueDate >= (addedOn.get(cycle.masterId) || ''))
    // Strictly before today: the daily run raises a cycle on its generation day, at some hour of it.
    .map((cycle) => ({ ...cycle, missing: cycle.generationDate < today }));
}

/* ── payment tracker ────────────────────────────────────────────────────────────────────────── */

export type TrackerState = 'overdue' | 'missing' | 'part-paid' | 'in-progress' | 'waiting' | 'planned' | 'paid-late' | 'paid' | 'cancelled';

/**
 * Most urgent first. A month with several cycles shows the first of these that any of them is in, so
 * a weekly bill reads as Paid only when every week of the month is.
 */
export const TRACKER_STATE_ORDER: readonly TrackerState[] = [
  'overdue', 'missing', 'part-paid', 'in-progress', 'waiting', 'planned', 'paid-late', 'paid', 'cancelled',
];

/** `short` has to fit a month column, beside its icon, with all twelve on screen: nine letters at most. */
export const TRACKER_STATE_TEXT: Record<TrackerState, { label: string; short: string; meaning: string }> = {
  paid: { label: 'Paid', short: 'Paid', meaning: 'Paid by the due date, or within the days of grace.' },
  'paid-late': { label: 'Paid late', short: 'Paid late', meaning: 'Paid after the days of grace ended.' },
  'part-paid': { label: 'Part paid', short: 'Part paid', meaning: 'Some of it is paid, the rest is not late yet.' },
  'in-progress': { label: 'In progress', short: 'Ongoing', meaning: 'The bill is in and is being verified, approved or paid.' },
  waiting: { label: 'Waiting for bill', short: 'Waiting', meaning: 'The payment is raised; the bill has not been received.' },
  overdue: { label: 'Overdue', short: 'Overdue', meaning: 'Not fully paid, and the days of grace are over.' },
  planned: { label: 'Planned', short: 'Planned', meaning: 'A coming cycle of a master, not raised yet.' },
  missing: { label: 'Missing', short: 'Missing', meaning: 'Should have been raised by now, but there is no payment.' },
  cancelled: { label: 'Cancelled', short: 'Cancelled', meaning: 'Cancelled, waived or rejected. Not counted in totals.' },
};

const WAITING_STATUSES: PaymentObligation['status'][] = ['Draft', 'Scheduled', 'Generated', 'Awaiting Bill'];

/** The state of one payment. Works on the stored status and on one already read as Overdue. */
export function trackerStateOf(payment: PaymentObligation, today: string): TrackerState {
  if (isVoided(payment)) return 'cancelled';
  if (!isOpenObligation(payment)) return (daysPaidLate(payment) ?? 0) > 0 ? 'paid-late' : 'paid';
  if (daysOverdue(payment, today) > 0) return 'overdue';
  if (payment.status === 'Partially Paid' || Number(payment.settledAmount || payment.paidAmount || 0) > 0) return 'part-paid';
  return WAITING_STATUSES.includes(payment.status) && !(Number(payment.billAmount) > 0) ? 'waiting' : 'in-progress';
}

export interface TrackerItem {
  id: string;
  state: TrackerState;
  /** `2026-12`, from the due date. */
  month: string;
  dueDate: string;
  cycleLabel: string;
  /** The bill once received, the expected amount before; 0 when cancelled. */
  amount: number;
  paid: number;
  outstanding: number;
  payment?: PaymentObligation;
  cycle?: UnraisedCycle;
}

export interface TrackerCell {
  state: TrackerState;
  amount: number;
  /** By due date. */
  items: TrackerItem[];
}

export interface TrackerRow {
  id: string;
  /** '' for a manual payment. */
  masterId: string;
  manual: boolean;
  title: string;
  vendorName: string;
  category: string;
  projectId?: string;
  projectName?: string;
  frequency?: string;
  assignedTo?: string;
  /** By month key; a month without a cycle has no entry. */
  cells: Record<string, TrackerCell>;
  total: number;
  /** Something in the row is overdue or missing. */
  problem: boolean;
}

const CYCLE_SEPARATOR = ' — ';
/** "Office rent — Dec 2026" is generated from "Office rent"; this takes the cycle off again. */
function splitTitle(title: string): { name: string; cycle: string } {
  const at = title.lastIndexOf(CYCLE_SEPARATOR);
  return at > 0 ? { name: title.slice(0, at), cycle: title.slice(at + CYCLE_SEPARATOR.length) } : { name: title, cycle: '' };
}

export function mostUrgentState(states: readonly TrackerState[]): TrackerState {
  return TRACKER_STATE_ORDER.find((state) => states.includes(state)) ?? 'cancelled';
}

/**
 * One row per master, plus one per manual payment title and vendor, with the year's cycles sorted
 * into months. `payments` are the visible ones; `allPayments` also has the deleted ones.
 * `accept` filters payments and cycles alike, on what each of them records.
 */
export function buildTracker(input: {
  masters: RecurringPaymentMaster[];
  payments: PaymentObligation[];
  allPayments: PaymentObligation[];
  financialYear: string;
  today: string;
  options?: RecurrenceOptions;
  accept?: (record: ScopeRecord) => boolean;
}): TrackerRow[] {
  const { masters, payments, allPayments, financialYear, today, options, accept = () => true } = input;
  const range = financialYearRange(financialYear);
  const masterById = new Map(masters.map((master) => [master.id, master]));
  const rows = new Map<string, { row: TrackerRow; items: TrackerItem[] }>();

  const rowFor = (id: string, make: () => Omit<TrackerRow, 'id' | 'cells' | 'total' | 'problem'>) => {
    const existing = rows.get(id);
    if (existing) return existing;
    const created = { row: { id, ...make(), cells: {}, total: 0, problem: false }, items: [] as TrackerItem[] };
    rows.set(id, created);
    return created;
  };
  const fromMaster = (master: RecurringPaymentMaster) => () => ({
    masterId: master.id,
    manual: false,
    title: master.title,
    vendorName: master.vendorName,
    category: master.category,
    projectId: master.projectId,
    projectName: master.projectName,
    frequency: master.frequency as string | undefined,
    assignedTo: master.assignedTo,
  });

  for (const payment of payments) {
    if (!payment.dueDate || payment.dueDate < range.from || payment.dueDate > range.to || !accept(payment)) continue;
    const master = payment.masterId ? masterById.get(payment.masterId) : undefined;
    const manual = !payment.masterId;
    const { name, cycle } = manual ? { name: payment.title, cycle: '' } : splitTitle(payment.title);
    const id = manual ? `manual:${payment.title.trim().toLowerCase()}|${(payment.vendorName || '').trim().toLowerCase()}` : payment.masterId;
    const entry = rowFor(id, master ? fromMaster(master) : () => ({
      masterId: payment.masterId || '',
      manual,
      title: name,
      vendorName: payment.vendorName,
      category: payment.category,
      projectId: payment.projectId,
      projectName: payment.projectName,
      assignedTo: payment.assignedTo,
    }));
    const state = trackerStateOf(payment, today);
    const counts = state !== 'cancelled';
    entry.items.push({
      id: payment.id,
      state,
      month: payment.dueDate.slice(0, 7),
      dueDate: payment.dueDate,
      cycleLabel: cycle,
      amount: counts ? obligationAmountOf(payment) : 0,
      paid: counts ? Number(payment.paidAmount || 0) : 0,
      outstanding: counts && isOpenObligation(payment) ? outstandingAmountOf(payment) : 0,
      payment,
    });
  }

  for (const cycle of unraisedCycles(masters, allPayments, range, today, options)) {
    const master = masterById.get(cycle.masterId);
    if (!master || !accept(cycle)) continue;
    rowFor(master.id, fromMaster(master)).items.push({
      id: cycle.id,
      state: cycle.missing ? 'missing' : 'planned',
      month: cycle.dueDate.slice(0, 7),
      dueDate: cycle.dueDate,
      cycleLabel: cycle.cycleLabel,
      amount: cycle.amount,
      paid: 0,
      outstanding: 0,
      cycle,
    });
  }

  return [...rows.values()]
    .map(({ row, items }) => {
      const cells: Record<string, TrackerCell> = {};
      for (const item of [...items].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id))) {
        const cell = (cells[item.month] ??= { state: item.state, amount: 0, items: [] });
        cell.items.push(item);
        cell.amount += item.amount;
        cell.state = mostUrgentState([cell.state, item.state]);
      }
      return {
        ...row,
        cells,
        total: items.reduce((sum, item) => sum + item.amount, 0),
        problem: items.some((item) => item.state === 'overdue' || item.state === 'missing'),
      };
    })
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

export interface TrackerFigure {
  count: number;
  amount: number;
}

export interface TrackerTotals {
  total: number;
  months: Record<string, number>;
  states: Record<TrackerState, TrackerFigure>;
  /** Money paid out, part payments included. `count` is the payments paid in full. */
  paid: TrackerFigure;
  /** Still owed on payments that are raised, overdue ones included. */
  toPay: TrackerFigure;
  /** Still owed on the overdue ones. */
  overdue: TrackerFigure;
}

export function trackerTotals(rows: readonly TrackerRow[]): TrackerTotals {
  const states = Object.fromEntries(TRACKER_STATE_ORDER.map((state) => [state, { count: 0, amount: 0 }])) as Record<TrackerState, TrackerFigure>;
  const totals: TrackerTotals = { total: 0, months: {}, states, paid: { count: 0, amount: 0 }, toPay: { count: 0, amount: 0 }, overdue: { count: 0, amount: 0 } };
  for (const row of rows) {
    totals.total += row.total;
    for (const [month, cell] of Object.entries(row.cells)) {
      totals.months[month] = (totals.months[month] || 0) + cell.amount;
      for (const item of cell.items) {
        states[item.state].count += 1;
        states[item.state].amount += item.amount;
        totals.paid.amount += item.paid;
        if (item.state === 'paid' || item.state === 'paid-late') totals.paid.count += 1;
        if (item.payment && item.state !== 'cancelled' && isOpenObligation(item.payment)) {
          totals.toPay.count += 1;
          totals.toPay.amount += item.outstanding;
        }
        if (item.state === 'overdue') {
          totals.overdue.count += 1;
          totals.overdue.amount += item.outstanding;
        }
      }
    }
  }
  return totals;
}

export interface TrackerGroup {
  name: string;
  manual: boolean;
  rows: TrackerRow[];
  totals: TrackerTotals;
}

/** Rows under headings, by name; manual payments always in a group of their own, last. */
export function groupTrackerRows(rows: readonly TrackerRow[], nameOf: (row: TrackerRow) => string | undefined): TrackerGroup[] {
  const groups = new Map<string, TrackerRow[]>();
  for (const row of rows) {
    const key = row.manual ? '\u0000manual' : nameOf(row)?.trim() || NOT_RECORDED;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups]
    .map(([key, members]) => ({ name: key === '\u0000manual' ? 'Manual payments' : key, manual: key === '\u0000manual', rows: members, totals: trackerTotals(members) }))
    .sort((a, b) => Number(a.manual) - Number(b.manual) || Number(a.name === NOT_RECORDED) - Number(b.name === NOT_RECORDED) || a.name.localeCompare(b.name));
}

/* ── what a year costs ──────────────────────────────────────────────────────────────────────── */

/**
 * `billed`: a bill was received, or the payment is settled. `open`: raised, no bill yet, at its
 * expected amount. `unraised`: a cycle with no payment yet, at its master's amount.
 * The three never overlap, so billed + open + unraised is the forecast for the year.
 */
export type CostKind = 'billed' | 'open' | 'unraised';

export interface CostItem extends ScopeRecord {
  id: string;
  kind: CostKind;
  month: string;
  amount: number;
  payment?: PaymentObligation;
  cycle?: UnraisedCycle;
}

/** Everything the year has cost and is still expected to. Cancelled payments are left out. */
export function yearCostItems(input: {
  masters: RecurringPaymentMaster[];
  payments: PaymentObligation[];
  allPayments: PaymentObligation[];
  financialYear: string;
  today: string;
  options?: RecurrenceOptions;
}): CostItem[] {
  const { masters, payments, allPayments, financialYear, today, options } = input;
  const range = financialYearRange(financialYear);
  const items: CostItem[] = payments
    .filter((payment) => payment.dueDate >= range.from && payment.dueDate <= range.to && !isVoided(payment))
    .map((payment) => ({
      id: payment.id,
      kind: Number(payment.billAmount) > 0 || !isOpenObligation(payment) ? 'billed' : 'open',
      month: payment.dueDate.slice(0, 7),
      amount: obligationAmountOf(payment),
      category: payment.category,
      projectId: payment.projectId,
      projectName: payment.projectName,
      departmentId: payment.departmentId,
      department: payment.department,
      assignedTo: payment.assignedTo,
      payment,
    }));
  // A year that is over costs what was billed: a cycle nobody raised is the tracker's business.
  if (range.to < today) return items;
  for (const cycle of unraisedCycles(masters, allPayments, range, today, options)) {
    items.push({
      id: cycle.id,
      kind: 'unraised',
      month: cycle.dueDate.slice(0, 7),
      amount: cycle.amount,
      category: cycle.category,
      projectId: cycle.projectId,
      projectName: cycle.projectName,
      departmentId: cycle.departmentId,
      department: cycle.department,
      assignedTo: cycle.assignedTo,
      cycle,
    });
  }
  return items;
}

export interface YearCost {
  billed: number;
  /** Open payments without a bill, and cycles not raised yet. */
  expected: number;
  forecast: number;
}

export function sumCost(items: readonly CostItem[]): YearCost {
  let billed = 0;
  let expected = 0;
  for (const item of items) {
    if (item.kind === 'billed') billed += item.amount;
    else expected += item.amount;
  }
  return { billed, expected, forecast: billed + expected };
}

/** How much of a financial year has passed at the end of today, 0–100. */
export function yearGonePercent(financialYear: string, today: string): number {
  const { from, to } = financialYearRange(financialYear);
  if (today < from) return 0;
  if (today >= to) return 100;
  return ((daysBetween(from, today) + 1) / (daysBetween(from, to) + 1)) * 100;
}

/* ── budgets ────────────────────────────────────────────────────────────────────────────────── */

export interface BudgetProjectSplit {
  projectId: string;
  projectName: string;
  amount: number;
}

/** A category's budget for one year. A category without one has no line; 0 means "spend nothing". */
export interface BudgetLine {
  category: string;
  amount: number;
  projects?: BudgetProjectSplit[];
}

export interface BudgetBook {
  warningPercent: number;
  /** Lines by financial year: `2026-27`. */
  years: Record<string, { lines: BudgetLine[] }>;
}

export const DEFAULT_BUDGET_WARNING_PERCENT = 80;
/** The budgets document of an organization, in `recurringPaymentSettings`. */
export const budgetDocId = (organizationId: string) => `budgets_${organizationId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

const NOT_NEGATIVE = (value: unknown) => {
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
};

/** The stored document made safe to read: anything that is not a budget line is dropped. */
export function readBudgetBook(data: unknown): BudgetBook {
  const source = (data ?? {}) as { warningPercent?: unknown; years?: Record<string, { lines?: unknown } | undefined> };
  const warning = Number(source.warningPercent);
  const years: BudgetBook['years'] = {};
  for (const [year, entry] of Object.entries(source.years ?? {})) {
    if (!/^\d{4}-\d{2}$/.test(year) || !Array.isArray(entry?.lines)) continue;
    const lines: BudgetLine[] = [];
    for (const raw of entry.lines as Array<Partial<BudgetLine> | null>) {
      const amount = NOT_NEGATIVE(raw?.amount);
      if (!raw?.category || amount === null) continue;
      const projects = (Array.isArray(raw.projects) ? raw.projects : [])
        .filter((project) => project?.projectId && NOT_NEGATIVE(project.amount) !== null)
        .map((project) => ({ projectId: String(project.projectId), projectName: String(project.projectName || ''), amount: Number(project.amount) }));
      lines.push({ category: String(raw.category), amount, ...(projects.length ? { projects } : {}) });
    }
    years[year] = { lines };
  }
  return { warningPercent: warning > 0 && warning <= 100 ? warning : DEFAULT_BUDGET_WARNING_PERCENT, years };
}

export const budgetTotal = (lines: readonly BudgetLine[]) => lines.reduce((sum, line) => sum + line.amount, 0);
export const splitTotal = (line: Pick<BudgetLine, 'projects'>) => (line.projects ?? []).reduce((sum, project) => sum + project.amount, 0);

/** An amount raised by a percentage, to the rupee. */
export const raisedBy = (amount: number, percent: number) => Math.max(0, Math.round(amount * (1 + percent / 100)));

/** What each category cost: its bills in a finished year, the forecast in one still running. */
export function costByCategory(items: readonly CostItem[], basis: 'billed' | 'forecast'): Map<string, number> {
  const costs = new Map<string, number>();
  for (const [category, members] of groupItems(items, categoryOf)) costs.set(category, sumCost(members)[basis]);
  return costs;
}

/** Budget lines from a year's costs, raised by a percentage. A category that cost nothing gets none. */
export function budgetFromCosts(costs: ReadonlyMap<string, number>, percent: number): BudgetLine[] {
  return [...costs]
    .filter(([category, amount]) => amount > 0 && category !== NOT_RECORDED)
    .map(([category, amount]) => ({ category, amount: raisedBy(amount, percent) }))
    .sort((a, b) => a.category.localeCompare(b.category));
}

export type BudgetStatus = 'over' | 'heading-over' | 'near' | 'within' | 'none';

export const BUDGET_STATUS_TEXT: Record<BudgetStatus, string> = {
  over: 'Over budget',
  'heading-over': 'Will go over',
  near: 'Near the limit',
  within: 'Within budget',
  none: 'No budget',
};

export function budgetStatusOf(budget: number | null, cost: YearCost, warningPercent: number): BudgetStatus {
  if (budget === null) return 'none';
  if (cost.billed > budget) return 'over';
  if (cost.forecast > budget) return 'heading-over';
  if (budget > 0 && (cost.billed / budget) * 100 >= warningPercent) return 'near';
  return 'within';
}

export interface BudgetFigures extends YearCost {
  /** `null` when none is set, or it cannot be compared under the filters. */
  budget: number | null;
  /** Budget less the forecast; negative when the year will go over. */
  left: number | null;
  /** Billed as a share of the budget. `null` without a budget, and for a budget of 0. */
  usedPercent: number | null;
  status: BudgetStatus;
}

export interface BudgetRow extends BudgetFigures {
  category: string;
  items: CostItem[];
  months: Record<string, YearCost>;
  /** Present when the category's budget is split: each project with a budget or a cost. */
  projects: Array<BudgetFigures & { name: string }>;
}

function budgetFigures(budget: number | null, cost: YearCost, warningPercent: number): BudgetFigures {
  return {
    ...cost,
    budget,
    left: budget === null ? null : budget - cost.forecast,
    usedPercent: budget === null ? null : percentOf(cost.billed, budget),
    status: budgetStatusOf(budget, cost, warningPercent),
  };
}

export const NOT_RECORDED = 'Not recorded';
const categoryOf = (record: { category?: string }) => record.category?.trim() || NOT_RECORDED;

function groupItems(items: readonly CostItem[], keyOf: (item: CostItem) => string): Map<string, CostItem[]> {
  const groups = new Map<string, CostItem[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

/**
 * Each category that has a cost or a budget, against that budget.
 *
 * `items` are already filtered. Say what they were filtered by, so a budget is only ever compared
 * with the spend it was set for:
 * - `project`: the project's name. The category's split for it is used; without one, no budget.
 * - `comparable: false`: filtered by something budgets are not set by (a department). No budgets.
 */
export function budgetRows(
  items: readonly CostItem[],
  lines: readonly BudgetLine[],
  options: {
    warningPercent: number;
    project?: string;
    comparable?: boolean;
    projectNameOf: (record: { projectId?: string; projectName?: string }) => string;
  },
): BudgetRow[] {
  const { warningPercent, project, comparable = true, projectNameOf } = options;
  const byCategory = groupItems(items, categoryOf);
  const lineOf = new Map(lines.map((line) => [line.category.trim(), line]));
  const budgetOf = (line: BudgetLine | undefined): number | null => {
    if (!comparable || !line) return null;
    if (!project) return line.amount;
    const splits = (line.projects ?? []).filter((split) => projectNameOf(split) === project);
    return splits.length ? splits.reduce((sum, split) => sum + split.amount, 0) : null;
  };
  const categories = new Set(byCategory.keys());
  for (const [category, line] of lineOf) if (budgetOf(line) !== null) categories.add(category);

  return [...categories]
    .map((category) => {
      const members = byCategory.get(category) ?? [];
      const line = lineOf.get(category);
      const months: Record<string, YearCost> = {};
      for (const [month, monthItems] of groupItems(members, (item) => item.month)) months[month] = sumCost(monthItems);

      const projects: BudgetRow['projects'] = [];
      if (comparable && !project && line?.projects?.length) {
        const spent = groupItems(members, (item) => projectNameOf(item) || NOT_RECORDED);
        const split = new Map<string, number>();
        for (const entry of line.projects) {
          const name = projectNameOf(entry) || NOT_RECORDED;
          split.set(name, (split.get(name) || 0) + entry.amount);
        }
        for (const name of new Set([...split.keys(), ...spent.keys()])) {
          projects.push({ name, ...budgetFigures(split.get(name) ?? null, sumCost(spent.get(name) ?? []), warningPercent) });
        }
        projects.sort((a, b) => (b.budget ?? 0) - (a.budget ?? 0) || b.forecast - a.forecast || a.name.localeCompare(b.name));
      }
      return { category, items: members, months, projects, ...budgetFigures(budgetOf(line), sumCost(members), warningPercent) };
    })
    .sort((a, b) => Math.max(b.budget ?? 0, b.forecast) - Math.max(a.budget ?? 0, a.forecast) || a.category.localeCompare(b.category));
}

/**
 * The figures over every row. `left` and `usedPercent` cover only the categories that have a budget:
 * spending nobody budgeted for is not measured against somebody else's budget, it is `unbudgeted`.
 */
export function budgetTotals(rows: readonly BudgetRow[], warningPercent: number): BudgetFigures & { unbudgeted: number; unbudgetedCount: number } {
  const all = { billed: 0, expected: 0, forecast: 0 };
  const budgeted = { billed: 0, expected: 0, forecast: 0 };
  let budget: number | null = null;
  let unbudgetedCount = 0;
  for (const row of rows) {
    for (const target of row.budget === null ? [all] : [all, budgeted]) {
      target.billed += row.billed;
      target.expected += row.expected;
      target.forecast += row.forecast;
    }
    if (row.budget === null) unbudgetedCount += 1;
    else budget = (budget ?? 0) + row.budget;
  }
  return { ...budgetFigures(budget, budgeted, warningPercent), ...all, unbudgeted: all.forecast - budgeted.forecast, unbudgetedCount };
}

/* ── cost allocation ────────────────────────────────────────────────────────────────────────── */

/** `value`: the bill once received, the expected amount before. `paid`: money paid out on it. */
export type CostMeasure = 'value' | 'paid';

export const measureOf = (payment: PaymentObligation, measure: CostMeasure) =>
  measure === 'paid' ? Number(payment.paidAmount || 0) : obligationAmountOf(payment);

export interface AllocationRow {
  id: string;
  name: string;
  /** False for the payments that do not say. */
  recorded: boolean;
  months: Record<string, number>;
  total: number;
  /** Of the whole report, not of the parent row. */
  share: number | null;
  payments: PaymentObligation[];
  children: AllocationRow[];
}

/**
 * The payments of the given months, split by the first name, then each part by the next. Largest
 * first, with what is not recorded last, so every level adds up to the one above it.
 */
export function allocateCost(
  payments: readonly PaymentObligation[],
  monthKeys: readonly string[],
  nameOfs: ReadonlyArray<(payment: PaymentObligation) => string | undefined>,
  measure: CostMeasure,
): { rows: AllocationRow[]; months: Record<string, number>; total: number; payments: PaymentObligation[] } {
  const inYear = new Set(monthKeys);
  // Under "paid" a payment with nothing paid has no part in the report, nor in the list a row opens.
  const counted = payments.filter((payment) => !isVoided(payment) && inYear.has((payment.dueDate || '').slice(0, 7)) && (measure === 'value' || measureOf(payment, 'paid') !== 0));
  const sums = (members: readonly PaymentObligation[]) => {
    const months: Record<string, number> = {};
    let total = 0;
    for (const payment of members) {
      const amount = measureOf(payment, measure);
      const month = payment.dueDate.slice(0, 7);
      months[month] = (months[month] || 0) + amount;
      total += amount;
    }
    return { months, total };
  };
  const whole = sums(counted);
  const split = (members: readonly PaymentObligation[], level: number, parentId: string): AllocationRow[] => {
    const nameOf = nameOfs[level];
    if (!nameOf) return [];
    const groups = new Map<string, PaymentObligation[]>();
    for (const payment of members) {
      const name = nameOf(payment)?.trim() || '';
      const group = groups.get(name);
      if (group) group.push(payment);
      else groups.set(name, [payment]);
    }
    return [...groups]
      .map(([name, group]) => {
        const id = `${parentId}/${name}`;
        const { months, total } = sums(group);
        return { id, name: name || NOT_RECORDED, recorded: Boolean(name), months, total, share: percentOf(total, whole.total), payments: group, children: split(group, level + 1, id) };
      })
      .sort((a, b) => Number(b.recorded) - Number(a.recorded) || b.total - a.total || a.name.localeCompare(b.name));
  };
  return { rows: split(counted, 0, ''), ...whole, payments: counted };
}

/* ── year against year ──────────────────────────────────────────────────────────────────────── */

/**
 * How many months, from April, two years can fairly be compared on. While one of them is running
 * that is the months already over: the current one still has bills to come. In April itself there is
 * nothing finished, so April is compared as it stands.
 */
export function comparableMonthCount(years: readonly string[], today: string, sameMonthsOnly: boolean): number {
  if (!sameMonthsOnly || !years.includes(financialYearOf(today))) return 12;
  const month = Number(today.slice(5, 7));
  return Math.max(1, (month + 8) % 12);
}

export type ComparisonMark = 'new' | 'stopped' | null;

export interface ComparisonRow {
  key: string;
  name: string;
  current: number;
  previous: number;
  difference: number;
  /** `null` when there is nothing to be a percentage of. */
  percent: number | null;
  mark: ComparisonMark;
  /** April first; only the compared months. */
  months: Array<{ current: number; previous: number }>;
  currentPayments: PaymentObligation[];
  previousPayments: PaymentObligation[];
}

const difference = (current: number, previous: number) => ({ current, previous, difference: current - previous, percent: percentOf(current - previous, previous) });

/** Payment value (the bill once received, the expected amount before) of two years, item by item. */
export function compareYears(
  payments: readonly PaymentObligation[],
  years: { current: string; previous: string },
  monthCount: number,
  keyOf: (payment: PaymentObligation) => { key: string; name: string },
): { rows: ComparisonRow[]; total: Omit<ComparisonRow, 'key' | 'name' | 'mark'> } {
  const monthIndex = (year: string) => new Map(financialYearMonths(year).slice(0, monthCount).map((month, index) => [month.key, index]));
  const current = monthIndex(years.current);
  const previous = monthIndex(years.previous);
  const blank = () => ({ months: Array.from({ length: monthCount }, () => ({ current: 0, previous: 0 })), currentPayments: [] as PaymentObligation[], previousPayments: [] as PaymentObligation[] });
  const groups = new Map<string, ReturnType<typeof blank> & { name: string }>();
  const all = blank();

  for (const payment of payments) {
    if (isVoided(payment) || !payment.dueDate) continue;
    const month = payment.dueDate.slice(0, 7);
    const side = current.has(month) ? 'current' : previous.has(month) ? 'previous' : null;
    if (!side) continue;
    const index = (side === 'current' ? current : previous).get(month) as number;
    const { key, name } = keyOf(payment);
    const group = groups.get(key) ?? { ...blank(), name };
    groups.set(key, group);
    for (const target of [group, all]) {
      target.months[index][side] += obligationAmountOf(payment);
      target[side === 'current' ? 'currentPayments' : 'previousPayments'].push(payment);
    }
  }

  const finish = (group: ReturnType<typeof blank>) => ({
    ...group,
    ...difference(group.months.reduce((sum, month) => sum + month.current, 0), group.months.reduce((sum, month) => sum + month.previous, 0)),
  });
  const rows = [...groups]
    .map(([key, group]) => {
      // By payments, not by amount: a zero-value bill still means the item was running.
      const mark: ComparisonMark = !group.previousPayments.length ? 'new' : !group.currentPayments.length ? 'stopped' : null;
      return { key, mark, ...finish(group), name: group.name };
    })
    .sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference) || b.current - a.current || a.name.localeCompare(b.name));
  return { rows, total: finish(all) };
}
