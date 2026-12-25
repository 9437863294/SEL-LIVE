/**
 * What the payment register shows: the quick views, the filters, the address that carries them, and
 * the totals of the rows left. Pure, with explicit extensions, so it runs under `node --test`.
 */

import type { PaymentObligation, PaymentStatus } from '../../../lib/recurring-payments';
import { hasPaymentProof, isOpenObligation, obligationAmountOf, outstandingAmountOf } from '../../../lib/recurring-payments-obligation.ts';
import { addDaysTo, daysPaidLate, isVoided } from '../../../lib/recurring-payments-analytics.ts';
import { paymentTiming } from '../../../lib/recurring-payments-schedule.ts';
import { hasDifference, holderText, type ExpensePlace } from './expense-place.ts';

/** `status` reads Overdue; `rawStatus` is the stored one, which decides what may be done. */
export interface RegisterRow extends PaymentObligation {
  rawStatus: PaymentStatus;
  /** At a step here, on its way through Expenses, or paid. */
  place: ExpensePlace;
}

/* ── quick views ────────────────────────────────────────────────────────────────────────────── */

export type RegisterView = 'open' | 'due7' | 'overdue' | 'waiting' | 'send' | 'paid' | 'all';

export const REGISTER_VIEWS: ReadonlyArray<{ key: RegisterView; label: string; hint: string }> = [
  { key: 'open', label: 'Open', hint: 'Still to be paid or worked on' },
  { key: 'due7', label: 'Due in 7 days', hint: 'Open and due from today to seven days ahead' },
  { key: 'overdue', label: 'Overdue', hint: 'Past the due date and any days of grace' },
  { key: 'waiting', label: 'Waiting for bill', hint: 'At bill collection: the bill has not been submitted' },
  { key: 'send', label: 'To send', hint: 'Approved, with no request in Expenses yet' },
  { key: 'paid', label: 'Paid', hint: 'Paid or closed' },
  { key: 'all', label: 'All', hint: 'Every payment, cancelled ones included' },
];

const PAID_STATUSES: PaymentStatus[] = ['Paid', 'Paid Receipt Pending', 'Closed'];

export function matchesView(row: RegisterRow, view: RegisterView, today: string): boolean {
  switch (view) {
    case 'open': return isOpenObligation(row);
    case 'due7': return isOpenObligation(row) && row.dueDate >= today && row.dueDate <= addDaysTo(today, 7);
    case 'overdue': return row.status === 'Overdue';
    // The stored status: a bill that is late as well as missing is still a bill to chase.
    case 'waiting': return row.rawStatus === 'Awaiting Bill';
    case 'send': return row.place === 'to-send';
    case 'paid': return PAID_STATUSES.includes(row.status);
    default: return true;
  }
}

/* ── filters ────────────────────────────────────────────────────────────────────────────────── */

export interface RegisterFilters {
  search: string;
  /** One status, or several separated by commas (a dashboard figure that counts more than one). */
  status: string;
  category: string;
  vendor: string;
  owner: string;
  project: string;
  department: string;
  /** Where it is: a place of `expense-place.ts`, or several separated by commas. */
  place: string;
  from: string;
  to: string;
  varianceOnly: boolean;
  /** Paid by hand with no receipt attached: the dashboard's missing payment proof. */
  missingReceipt: boolean;
  /** Paid through Expenses, for more or less than the bill. */
  difference: boolean;
}

export const EMPTY_FILTERS: RegisterFilters = {
  search: '',
  status: 'all',
  category: 'all',
  vendor: 'all',
  owner: 'all',
  project: 'all',
  department: 'all',
  place: 'all',
  from: '',
  to: '',
  varianceOnly: false,
  missingReceipt: false,
  difference: false,
};

/** Filter value for "this field is blank", worded as the reports' groups word it. */
export const NOT_RECORDED = 'Not recorded';
export const UNASSIGNED = 'unassigned';

const CHOICE_KEYS = ['status', 'category', 'vendor', 'owner', 'project', 'department', 'place'] as const;
const MORE_KEYS = ['vendor', 'owner', 'project', 'department', 'place', 'from', 'to', 'varianceOnly', 'missingReceipt', 'difference'] as const;

const isSet = (filters: RegisterFilters, key: keyof RegisterFilters) => filters[key] !== EMPTY_FILTERS[key];

/** Filters in force, not counting the search box, which counts itself. */
export const activeFilterCount = (filters: RegisterFilters) =>
  (Object.keys(EMPTY_FILTERS) as Array<keyof RegisterFilters>).filter((key) => key !== 'search' && isSet(filters, key)).length;

/** The ones behind "More filters". */
export const moreFilterCount = (filters: RegisterFilters) => MORE_KEYS.filter((key) => isSet(filters, key)).length;

const hasAnyFilter = (filters: RegisterFilters) => activeFilterCount(filters) > 0 || filters.search.trim() !== '';

export interface RegisterState {
  view: RegisterView;
  filters: RegisterFilters;
  page: number;
}

/**
 * The register as its address describes it. Dashboard figures and reports link here with their own
 * definition attached (`?status=Approved,Payment Processing`, `?from=&to=`, `?missingReceipt=1`), and
 * must open on exactly the rows they counted — so an address that carries a filter opens on All,
 * and one that carries none opens on what is still open.
 */
export function registerStateFromQuery(params: Pick<URLSearchParams, 'get'>): RegisterState {
  const read = (key: string) => (params.get(key) || '').trim();
  const filters: RegisterFilters = {
    ...EMPTY_FILTERS,
    search: read('search'),
    from: read('from'),
    to: read('to'),
    varianceOnly: read('varianceOnly') === '1',
    missingReceipt: read('missingReceipt') === '1',
    difference: read('difference') === '1',
  };
  for (const key of CHOICE_KEYS) filters[key] = read(key) || 'all';
  const asked = REGISTER_VIEWS.find((view) => view.key === read('view'))?.key;
  const page = Number(read('page'));
  return { view: asked ?? (hasAnyFilter(filters) ? 'all' : 'open'), filters, page: Number.isInteger(page) && page > 0 ? page : 1 };
}

/** The address of a register state: `registerStateFromQuery` reads the same state back from it. */
export function registerQuery({ view, filters, page }: RegisterState): string {
  const params = new URLSearchParams();
  if (view !== (hasAnyFilter(filters) ? 'all' : 'open')) params.set('view', view);
  for (const key of CHOICE_KEYS) if (isSet(filters, key)) params.set(key, filters[key]);
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  if (filters.varianceOnly) params.set('varianceOnly', '1');
  if (filters.missingReceipt) params.set('missingReceipt', '1');
  if (filters.difference) params.set('difference', '1');
  if (filters.search.trim()) params.set('search', filters.search.trim());
  if (page > 1) params.set('page', String(page));
  return params.toString();
}

/** The values of a filter that may hold several, separated by commas. */
export const statusesOf = (status: string) => status.split(',').map((value) => value.trim()).filter(Boolean);

/** Whether a paid or closed payment has no payment proof. The dashboard counts it the same way. A bank voucher is proof, so only payments once recorded here by hand can lack it. */
export const isMissingReceipt = (row: Pick<PaymentObligation, 'status' | 'documentReferences' | 'expense'>) =>
  ['Paid', 'Closed'].includes(row.status) && !hasPaymentProof(row);

/** Spaces around a name are ignored: an address drops them, and some vendors were typed with one. */
const matchesText = (wanted: string, value?: string) =>
  wanted === 'all' || (wanted === NOT_RECORDED ? !value?.trim() : value?.trim() === wanted.trim());

/**
 * A project or department by id or by name: records from before ids were stored hold the name only,
 * and a report may link here with either.
 */
const matchesScope = (wanted: string, id: string | undefined, name: string | undefined, names: ReadonlyMap<string, string>) => {
  if (wanted === 'all') return true;
  const own = name?.trim();
  if (wanted === NOT_RECORDED) return !id && !own;
  return id === wanted || own === wanted.trim() || (Boolean(own) && names.get(wanted)?.trim() === own);
};

export interface ScopeNames {
  projects: ReadonlyMap<string, string>;
  departments: ReadonlyMap<string, string>;
}

const searchText = (row: RegisterRow) =>
  [
    row.title, row.vendorName, row.category, row.cycleKey, row.billNumber, row.branchName, row.projectName, row.department,
    row.costCentre, row.transactionReference, row.expenseRequestNo, row.expense?.requestNo, row.expense?.receptionNo,
    ...(row.expense?.vouchers ?? []).flatMap((voucher) => [voucher.voucherNo, voucher.reference]),
  ].filter(Boolean).join(' ').toLowerCase();

/** Every filter but the quick view. */
export function filterRows(rows: RegisterRow[], filters: RegisterFilters, names: ScopeNames): RegisterRow[] {
  const statuses = filters.status === 'all' ? null : statusesOf(filters.status);
  const places = filters.place === 'all' ? null : statusesOf(filters.place);
  const words = filters.search.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (statuses && !statuses.includes(row.status)) return false;
    if (places && !places.includes(row.place)) return false;
    if (filters.missingReceipt && !isMissingReceipt(row)) return false;
    if (filters.difference && !hasDifference(row)) return false;
    if (filters.varianceOnly && !row.varianceWarning) return false;
    if (!matchesText(filters.category, row.category) || !matchesText(filters.vendor, row.vendorName)) return false;
    if (filters.owner !== 'all' && (filters.owner === UNASSIGNED ? Boolean(row.assignedTo) : row.assignedTo !== filters.owner)) return false;
    if (!matchesScope(filters.project, row.projectId, row.projectName, names.projects)) return false;
    if (!matchesScope(filters.department, row.departmentId, row.department, names.departments)) return false;
    if (filters.from && row.dueDate < filters.from) return false;
    if (filters.to && row.dueDate > filters.to) return false;
    if (!words.length) return true;
    const text = searchText(row);
    return words.every((word) => text.includes(word));
  });
}

/* ── figures ────────────────────────────────────────────────────────────────────────────────── */

/** Nothing is owed on a payment that is paid, closed, cancelled, waived or rejected. */
export const rowOutstanding = (row: PaymentObligation) => (isOpenObligation(row) ? outstandingAmountOf(row) : 0);

export interface RegisterTotals {
  count: number;
  /** Cancelled, waived and rejected payments: listed, but in none of the amounts. */
  voided: number;
  expected: number;
  /** The bill where one has come in, the expected amount before. */
  value: number;
  paid: number;
  outstanding: number;
  open: number;
  overdue: number;
  overdueCount: number;
  variance: number;
}

export function registerTotals(rows: readonly RegisterRow[]): RegisterTotals {
  const totals: RegisterTotals = { count: rows.length, voided: 0, expected: 0, value: 0, paid: 0, outstanding: 0, open: 0, overdue: 0, overdueCount: 0, variance: 0 };
  for (const row of rows) {
    if (isVoided(row)) {
      totals.voided += 1;
      continue;
    }
    const outstanding = rowOutstanding(row);
    totals.expected += Number(row.expectedAmount || 0);
    totals.value += obligationAmountOf(row);
    totals.paid += Number(row.paidAmount || 0);
    totals.outstanding += outstanding;
    if (isOpenObligation(row)) totals.open += 1;
    if (row.varianceWarning) totals.variance += 1;
    if (row.status === 'Overdue') {
      totals.overdue += outstanding;
      totals.overdueCount += 1;
    }
  }
  return totals;
}

export const plural = (count: number, noun: string) => `${count.toLocaleString('en-IN')} ${noun}${count === 1 ? '' : 's'}`;

/**
 * When a payment is due, in words. For an open one, counted to the due date and past the days of
 * grace; for a settled one, whether it was paid in time. Blank when there is nothing to say.
 */
export function timingOf(row: RegisterRow, today: string): { text: string; tone: 'late' | 'soon' | 'plain' } {
  if (!isOpenObligation(row)) {
    const late = daysPaidLate(row);
    if (late === null) return { text: '', tone: 'plain' };
    return late > 0 ? { text: `Paid ${plural(late, 'day')} late`, tone: 'plain' } : { text: 'Paid on time', tone: 'plain' };
  }
  if (!row.dueDate) return { text: '', tone: 'plain' };
  const timing = paymentTiming(row, new Date(`${today}T00:00:00`));
  if (timing.isOverdue) return { text: `${plural(timing.daysPastGrace, 'day')} overdue`, tone: 'late' };
  if (timing.withinGrace) return { text: `${plural(-timing.daysUntilDue, 'day')} past due, in grace`, tone: 'soon' };
  if (timing.daysUntilDue === 0) return { text: 'Due today', tone: 'soon' };
  if (timing.daysUntilDue === 1) return { text: 'Due tomorrow', tone: 'soon' };
  return { text: `Due in ${timing.daysUntilDue} days`, tone: timing.daysUntilDue <= 7 ? 'soon' : 'plain' };
}

/** Who a payment is waiting on, in words: people here, or the module that has it. */
export const holdersOf = (row: RegisterRow, personName: (id: string) => string): string => holderText(row, row.place, personName);

/* ── the same bill twice ────────────────────────────────────────────────────────────────────── */

export interface PaymentCandidate {
  /** The payment being edited, which is not a copy of itself. */
  id?: string;
  vendorName: string;
  /** Amounts to compare with; a manual bill is compared both with and without its tax. */
  amounts: number[];
  periodStart: string;
  periodEnd: string;
}

/**
 * Open payments to the same vendor, for the same amount, over an overlapping period: usually the
 * same bill entered a second time under another number. A warning, never a refusal.
 */
export function similarOpenPayments<T extends PaymentObligation>(rows: T[], candidate: PaymentCandidate): T[] {
  const vendor = candidate.vendorName.trim().toLowerCase();
  const amounts = candidate.amounts.filter((amount) => amount > 0);
  const start = candidate.periodStart || candidate.periodEnd;
  const end = candidate.periodEnd || candidate.periodStart;
  if (!vendor || !amounts.length || !start) return [];
  return rows.filter((row) => {
    if (row.id === candidate.id || !isOpenObligation(row) || (row.vendorName || '').trim().toLowerCase() !== vendor) return false;
    if (!amounts.some((amount) => Math.abs(amount - obligationAmountOf(row)) < 1)) return false;
    const rowStart = row.billingPeriodStart || row.dueDate;
    const rowEnd = row.billingPeriodEnd || row.billingPeriodStart || row.dueDate;
    return rowStart <= end && rowEnd >= start;
  });
}

/* ── what a form offers ─────────────────────────────────────────────────────────────────────── */

const nameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** Names split by whether they may still be chosen. One name kept twice counts as active if either is. */
export function splitByActive(records: ReadonlyArray<{ name?: string; active: boolean }>) {
  const names = (active: boolean) => {
    const found = new Map<string, string>();
    for (const record of records) if (record.active === active && record.name?.trim()) found.set(nameKey(record.name), record.name.trim());
    return found;
  };
  const active = names(true);
  const inactive = names(false);
  for (const key of active.keys()) inactive.delete(key);
  return { active: [...active.values()].sort((a, b) => a.localeCompare(b)), inactive: [...inactive.values()] };
}

/** Whether `name` is one of `names`, however it was typed. */
export const isNamed = (names: readonly string[], name: string) => names.some((item) => nameKey(item) === nameKey(name));

/** The names behind `offeredCategories`, for lists built from category records. */
export const offeredCategoryNames = (standard: readonly string[], records: ReadonlyArray<{ name?: string; active?: boolean }>, current = '') => {
  const named = (active: boolean) => records.filter((item) => (item.active !== false) === active).map((item) => String(item.name || '').trim()).filter(Boolean);
  return offeredCategories(standard, named(true), named(false), current).map((option) => option.value);
};

/**
 * The categories a form offers: the standard ones and the organization's own, without any it has
 * made inactive — a standard one included — and the payment's own category whatever became of it.
 */
export function offeredCategories(standard: readonly string[], active: readonly string[], inactive: readonly string[], current = '') {
  const own = current.trim();
  const offered = [...active, ...standard.filter((name) => !isNamed(active, name) && !isNamed(inactive, name))].sort((a, b) => a.localeCompare(b));
  const options = offered.map((name) => ({ value: name, label: name }));
  if (!own || offered.includes(own)) return options;
  return [{ value: own, label: isNamed(inactive, own) ? `${own} (inactive)` : own }, ...options];
}
