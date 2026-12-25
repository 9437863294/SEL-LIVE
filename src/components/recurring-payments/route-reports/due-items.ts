import type { PaymentObligation, PaymentStatus } from '@/lib/recurring-payments';
import type { PlannedCycle } from '@/lib/recurring-payments-analytics';
// Explicit extensions: unit-tested directly under Node (tests/recurring-payments-calendar.test.mjs).
import { isOpenObligation, obligationAmountOf, outstandingAmountOf } from '../../../lib/recurring-payments-obligation.ts';
import { addDaysTo } from '../../../lib/recurring-payments-analytics.ts';

/**
 * One line of the calendar, the Upcoming report or the forecast: a payment that has been raised, or
 * a cycle a master will raise later. Pure, so what is counted where can be tested without a screen.
 */

/** How sure the amount is: a bill in hand, a fixed amount, or an estimate. */
export type AmountBasis = 'Billed' | 'Fixed' | 'Estimated';
export const AMOUNT_BASES: AmountBasis[] = ['Billed', 'Fixed', 'Estimated'];

export type DuePayment = PaymentObligation & { rawStatus?: PaymentStatus };

export interface DueItem {
  id: string;
  /** Not raised yet: read from a master's schedule. */
  planned: boolean;
  title: string;
  vendorName: string;
  category: string;
  projectId?: string;
  projectName?: string;
  departmentId?: string;
  department?: string;
  branchName?: string;
  assignedTo?: string;
  sourceType: 'Recurring' | 'Manual';
  billNumber?: string;
  dueDate: string;
  status: PaymentStatus | 'Planned';
  /** The bill once received, the expected amount before. */
  amount: number;
  /** Still to be paid. Zero once settled or voided. */
  owed: number;
  basis: AmountBasis;
  payment?: DuePayment;
  cycle?: PlannedCycle;
}

export function amountBasisOf(payment: Pick<PaymentObligation, 'billAmount' | 'amountType'>): AmountBasis {
  if (Number(payment.billAmount) > 0) return 'Billed';
  return payment.amountType === 'Fixed' ? 'Fixed' : 'Estimated';
}

export function itemFromPayment(payment: DuePayment): DueItem {
  return {
    id: payment.id,
    planned: false,
    title: payment.title,
    vendorName: payment.vendorName || '',
    category: payment.category || '',
    projectId: payment.projectId,
    projectName: payment.projectName,
    departmentId: payment.departmentId,
    department: payment.department,
    branchName: payment.branchName,
    assignedTo: payment.assignedTo,
    sourceType: payment.sourceType || 'Recurring',
    billNumber: payment.billNumber,
    dueDate: payment.dueDate || '',
    status: payment.status,
    amount: obligationAmountOf(payment),
    owed: isOpenObligation(payment) ? outstandingAmountOf(payment) : 0,
    basis: amountBasisOf(payment),
    payment,
  };
}

export function itemFromCycle(cycle: PlannedCycle): DueItem {
  return {
    id: `planned:${cycle.id}`,
    planned: true,
    // The title the payment will get when it is raised.
    title: `${cycle.title} — ${cycle.cycleLabel}`,
    vendorName: cycle.vendorName || '',
    category: cycle.category || '',
    projectId: cycle.projectId,
    projectName: cycle.projectName,
    departmentId: cycle.departmentId,
    department: cycle.department,
    branchName: cycle.branchName,
    assignedTo: cycle.assignedTo,
    sourceType: 'Recurring',
    dueDate: cycle.dueDate,
    status: 'Planned',
    amount: cycle.amount,
    owed: cycle.amount,
    basis: cycle.amountType === 'Fixed' ? 'Fixed' : 'Estimated',
    cycle,
  };
}

export const paymentHref = (id: string) => `/recurring-payments/payments/${id}`;
export const masterHref = (id: string) => `/recurring-payments/masters/${id}`;

export const sumOwed = (items: readonly DueItem[]) => items.reduce((sum, item) => sum + item.owed, 0);

/* ── weeks ──────────────────────────────────────────────────────────────────────────────────── */

/** The Sunday a date's week begins on, as the calendar has always drawn its weeks. */
export function weekStartOf(date: string): string {
  return addDaysTo(date, -new Date(`${date}T00:00:00`).getDay());
}

const shortDay = (date: string, withMonth = true) =>
  new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', withMonth ? { day: 'numeric', month: 'short' } : { day: 'numeric' });

/** `27 Dec – 2 Jan`, `3–9 Jan`, or one day on its own. */
export function formatSpan(from: string, to: string): string {
  if (from === to) return shortDay(from);
  return from.slice(0, 7) === to.slice(0, 7) ? `${shortDay(from, false)}–${shortDay(to)}` : `${shortDay(from)} – ${shortDay(to)}`;
}

/* ── filters ────────────────────────────────────────────────────────────────────────────────── */

export const ALL = 'all';
/** Picks the records that leave the field blank. */
export const NOT_RECORDED = 'Not recorded';

export interface ScopeFilters {
  search: string;
  category: string;
  vendor: string;
  status: string;
  project: string;
  department: string;
  branch: string;
  owner: string;
  source: string;
  basis: string;
  min: string;
  max: string;
}

export const NO_SCOPE: ScopeFilters = {
  search: '', category: ALL, vendor: ALL, status: ALL, project: ALL, department: ALL, branch: ALL,
  owner: ALL, source: ALL, basis: ALL, min: '', max: '',
};

export interface NamedEntry {
  id: string;
  name: string;
}

export interface ScopeLookups {
  projects: readonly NamedEntry[];
  departments: readonly NamedEntry[];
  people: readonly NamedEntry[];
}

export type ScopeRecord = Pick<
  DueItem,
  'title' | 'vendorName' | 'category' | 'projectId' | 'projectName' | 'departmentId' | 'department' | 'branchName' | 'assignedTo' | 'sourceType' | 'billNumber' | 'status' | 'basis' | 'amount'
>;

/**
 * The value a record is filtered under: the master list's id where it can be found, by id or — for a
 * record that only stored the name — by name, else the name itself.
 */
export function scopeKeyOf(id: string | undefined, name: string | undefined, entries: readonly NamedEntry[]): string {
  if (id) return id;
  const text = name?.trim();
  if (!text) return NOT_RECORDED;
  return entries.find((entry) => entry.name === text)?.id ?? text;
}

/** A filter value may be an id (picked here) or a name (from another screen's link). */
function matchesNamed(filter: string, id: string | undefined, name: string | undefined, entries: readonly NamedEntry[]): boolean {
  if (filter === ALL) return true;
  const key = scopeKeyOf(id, name, entries);
  if (key === filter) return true;
  if (filter === NOT_RECORDED) return false;
  const picked = entries.find((entry) => entry.id === filter || entry.name === filter);
  return (!!picked && (picked.id === key || picked.name === name?.trim())) || name?.trim() === filter;
}

const matchesText = (filter: string, value: string | undefined) => filter === ALL || (value?.trim() || NOT_RECORDED) === filter;

export function matchesScope(record: ScopeRecord, filters: ScopeFilters, lookups: ScopeLookups): boolean {
  const needle = filters.search.trim().toLowerCase();
  if (needle) {
    const text = [record.title, record.vendorName, record.category, record.projectName, record.billNumber].filter(Boolean).join(' ').toLowerCase();
    if (!text.includes(needle)) return false;
  }
  if (!matchesText(filters.category, record.category)) return false;
  if (!matchesText(filters.vendor, record.vendorName)) return false;
  if (!matchesText(filters.status, record.status)) return false;
  if (!matchesText(filters.branch, record.branchName)) return false;
  if (!matchesText(filters.source, record.sourceType)) return false;
  if (!matchesText(filters.basis, record.basis)) return false;
  if (!matchesNamed(filters.project, record.projectId, record.projectName, lookups.projects)) return false;
  if (!matchesNamed(filters.department, record.departmentId, record.department, lookups.departments)) return false;
  if (!matchesNamed(filters.owner, record.assignedTo, undefined, lookups.people)) return false;
  if (filters.min && record.amount < Number(filters.min)) return false;
  if (filters.max && record.amount > Number(filters.max)) return false;
  return true;
}

/** The filters a link can carry: `?category=`, `?vendor=`, `?project=` (id or name) and so on. */
export function scopeFromQuery(params: URLSearchParams): ScopeFilters {
  const read = (key: string) => (params.get(key) || '').trim();
  return {
    search: read('search'),
    category: read('category') || ALL,
    vendor: read('vendor') || ALL,
    status: read('status') || ALL,
    project: read('project') || ALL,
    department: read('department') || ALL,
    branch: read('branch') || ALL,
    owner: read('owner') || ALL,
    source: read('source') || ALL,
    basis: read('basis') || ALL,
    min: read('min'),
    max: read('max'),
  };
}
