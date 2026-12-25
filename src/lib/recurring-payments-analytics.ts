import type { PaymentObligation, PaymentStatus, RecurringPaymentMaster } from './recurring-payments';
// Explicit extensions, as `recurring-payments-e-approval.ts` uses: this module is unit-tested
// directly under Node, whose ESM resolver will not guess them. See the note in tsconfig.json.
import { isOpenObligation, obligationAmountOf, outstandingAmountOf } from './recurring-payments-obligation.ts';
import {
  buildRecurringCycleSchedule,
  paymentTiming,
  recurringDateOnly,
  type RecurrenceOptions,
} from './recurring-payments-schedule.ts';

/**
 * The arithmetic every Recurring Payments report and dashboard shares: financial years, months,
 * grouping, ageing, on-time figures, and the forecast of cycles that have not been generated yet.
 *
 * Pure and dependency-free, so the figures can be tested without Firestore and two screens cannot
 * disagree about what "overdue 31–60 days" or "next 90 days" means. Dates are `YYYY-MM-DD` strings
 * throughout; every function that needs "today" takes it as an argument.
 */

const DAY_MS = 86_400_000;
const localDate = (date: string) => new Date(`${date}T00:00:00`);

/** Statuses under which nothing is, or ever will be, owed. Left out of every money total. */
export const VOIDED_PAYMENT_STATUSES: PaymentStatus[] = ['Cancelled', 'Waived', 'Rejected'];
export const isVoided = (payment: Pick<PaymentObligation, 'status'>) => VOIDED_PAYMENT_STATUSES.includes(payment.status);

/* ── dates ──────────────────────────────────────────────────────────────────────────────────── */

export function addDaysTo(date: string, days: number): string {
  const next = localDate(date);
  next.setDate(next.getDate() + days);
  return recurringDateOnly(next);
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((localDate(to).getTime() - localDate(from).getTime()) / DAY_MS);
}

/** `25 Dec 2026`, or an em dash for no date. The one date format of the module's screens. */
export function formatDay(date?: string | null): string {
  if (!date) return '—';
  const value = localDate(date.slice(0, 10));
  return Number.isNaN(value.getTime()) ? '—' : value.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** The Indian financial year (April–March) a date falls in: `2026-27`. */
export function financialYearOf(date: string): string {
  const [year, month] = date.split('-').map(Number);
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function financialYearRange(financialYear: string): { from: string; to: string } {
  const start = Number(financialYear.slice(0, 4));
  return { from: `${start}-04-01`, to: `${start + 1}-03-31` };
}

export interface MonthColumn {
  /** `2026-04` */
  key: string;
  /** `Apr 26` */
  label: string;
}

const monthColumn = (year: number, monthIndex: number): MonthColumn => {
  const date = new Date(year, monthIndex, 1);
  return {
    key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`,
    label: `${date.toLocaleString('en-IN', { month: 'short' }).slice(0, 3)} ${String(date.getFullYear()).slice(-2)}`,
  };
};

/** The twelve months of a financial year, April first. */
export function financialYearMonths(financialYear: string): MonthColumn[] {
  const start = Number(financialYear.slice(0, 4));
  return Array.from({ length: 12 }, (_, index) => monthColumn(start, 3 + index));
}

/** `count` consecutive months beginning with the one `from` falls in. */
export function monthsFrom(from: string, count: number): MonthColumn[] {
  const [year, month] = from.split('-').map(Number);
  return Array.from({ length: count }, (_, index) => monthColumn(year, month - 1 + index));
}

/** Every financial year the obligations fall in plus the current one, newest first. */
export function financialYearsOf(payments: Array<Pick<PaymentObligation, 'dueDate'>>, today: string): string[] {
  return [...new Set([financialYearOf(today), ...payments.filter((payment) => payment.dueDate).map((payment) => financialYearOf(payment.dueDate))])]
    .sort()
    .reverse();
}

/* ── money ──────────────────────────────────────────────────────────────────────────────────── */

/** ₹33.41 Cr · ₹1.69 L · ₹12,258 — for figures and axes, where the full rupee amount is noise.
 * The space is a no-break one: chart labels wrap at an ordinary space. */
export function inrShort(value: number): string {
  const amount = Number(value) || 0;
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '−' : '';
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)}\u00a0Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)}\u00a0L`;
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
}

/** `part` as a percentage of `whole`; `null` when there is nothing to be a percentage of. */
export const percentOf = (part: number, whole: number): number | null => (whole ? (part / whole) * 100 : null);

/* ── grouping ───────────────────────────────────────────────────────────────────────────────── */

export interface PaymentGroup {
  name: string;
  count: number;
  amount: number;
  paid: number;
  outstanding: number;
  payments: PaymentObligation[];
}

/**
 * Totals by whatever `nameOf` returns, largest first. Voided obligations are left out. A blank name
 * is kept under "Not recorded" rather than dropped, so the groups always add up to the whole.
 */
export function groupPayments(payments: PaymentObligation[], nameOf: (payment: PaymentObligation) => string | undefined): PaymentGroup[] {
  const groups = new Map<string, PaymentGroup>();
  for (const payment of payments) {
    if (isVoided(payment)) continue;
    const name = nameOf(payment)?.trim() || 'Not recorded';
    const group = groups.get(name) ?? { name, count: 0, amount: 0, paid: 0, outstanding: 0, payments: [] };
    group.count += 1;
    group.amount += obligationAmountOf(payment);
    group.paid += Number(payment.paidAmount || 0);
    group.outstanding += isOpenObligation(payment) ? outstandingAmountOf(payment) : 0;
    group.payments.push(payment);
    groups.set(name, group);
  }
  return [...groups.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}

/* ── ageing and punctuality ─────────────────────────────────────────────────────────────────── */

export const AGEING_BUCKETS = [
  { key: '1-7', label: '1–7 days', min: 1, max: 7 },
  { key: '8-15', label: '8–15 days', min: 8, max: 15 },
  { key: '16-30', label: '16–30 days', min: 16, max: 30 },
  { key: '31-60', label: '31–60 days', min: 31, max: 60 },
  { key: '60+', label: 'Over 60 days', min: 61, max: Number.POSITIVE_INFINITY },
] as const;

/**
 * Days past the end of grace — the point at which an obligation starts to read as Overdue. Zero for
 * anything concluded, not yet due, or still inside its grace period.
 */
export function daysOverdue(payment: PaymentObligation, today: string): number {
  if (!isOpenObligation(payment) || !payment.dueDate) return 0;
  return Math.max(0, paymentTiming(payment, localDate(today)).daysPastGrace);
}

export function ageingOf(payments: PaymentObligation[], today: string) {
  const late = payments.map((payment) => ({ payment, days: daysOverdue(payment, today) })).filter((row) => row.days > 0);
  return AGEING_BUCKETS.map((bucket) => {
    const rows = late.filter((row) => row.days >= bucket.min && row.days <= bucket.max).map((row) => row.payment);
    return { ...bucket, count: rows.length, amount: rows.reduce((sum, payment) => sum + outstandingAmountOf(payment), 0), payments: rows };
  });
}

/**
 * How punctually a settled obligation was paid, counted from the end of grace: 0 or less is on time.
 * `null` when it has no payment date to judge by, or was never paid.
 */
export function daysPaidLate(payment: PaymentObligation): number | null {
  if (!payment.paymentDate || isVoided(payment) || !(Number(payment.settledAmount || payment.paidAmount) > 0)) return null;
  const lastAcceptable = payment.overdueDate || payment.dueDate;
  return lastAcceptable ? daysBetween(lastAcceptable, payment.paymentDate.slice(0, 10)) : null;
}

/* ── commitments and forecast ───────────────────────────────────────────────────────────────── */

/** How many times a year a master bills. A `Renewable` master is counted once a year. */
export function cyclesPerYear(master: Pick<RecurringPaymentMaster, 'frequency' | 'customIntervalDays'>): number {
  switch (master.frequency) {
    case 'Weekly': return 365 / 7;
    case 'Monthly': return 12;
    case 'Bi-monthly': return 6;
    case 'Quarterly': return 4;
    case 'Half-yearly': return 2;
    case 'Custom': return Number(master.customIntervalDays) > 0 ? 365 / Number(master.customIntervalDays) : 12;
    default: return 1;
  }
}

/** What a master costs in an average month, whatever its billing frequency. */
export const monthlyCommitment = (master: Pick<RecurringPaymentMaster, 'frequency' | 'customIntervalDays' | 'amount'>) =>
  (Number(master.amount || 0) * cyclesPerYear(master)) / 12;

/** A cycle a master will raise that has no obligation yet. */
export interface PlannedCycle {
  id: string;
  masterId: string;
  title: string;
  cycleLabel: string;
  vendorName: string;
  category: string;
  projectId?: string;
  projectName?: string;
  departmentId?: string;
  department?: string;
  branchName?: string;
  assignedTo?: string;
  amountType: RecurringPaymentMaster['amountType'];
  amount: number;
  billingPeriodStart: string;
  billingPeriodEnd: string;
  generationDate: string;
  dueDate: string;
}

const cycleRef = (masterId: string, cycleKey: string) => `${masterId}|${cycleKey}`;

/**
 * The cycles active masters will raise with a due date between `from` and `to` that have no
 * obligation yet.
 *
 * The register only ever holds what has been generated — a cycle or two ahead — so a forecast read
 * from it alone shows the same total for "next 30 days" and "next 90 days". `payments` must be every
 * obligation *including deleted and cancelled ones*: a cycle somebody withdrew has been dealt with
 * and must not come back as a forecast.
 */
export function plannedCycles(
  masters: RecurringPaymentMaster[],
  payments: PaymentObligation[],
  range: { from: string; to: string },
  options: RecurrenceOptions = {},
): PlannedCycle[] {
  const generated = new Set<string>();
  for (const payment of payments) {
    if (!payment.masterId || !payment.cycleKey) continue;
    // Stored as `<organization>_<master>_<cycle>`; the cycle's own key is what follows the master.
    const at = payment.cycleKey.lastIndexOf(`${payment.masterId}_`);
    generated.add(cycleRef(payment.masterId, at >= 0 ? payment.cycleKey.slice(at + payment.masterId.length + 1) : payment.cycleKey));
  }
  const planned: PlannedCycle[] = [];
  for (const master of masters) {
    if (master.deleted || master.status !== 'Active' || !master.startDate) continue;
    // A due date can trail its billing period by a month or two, so start looking well before `from`.
    const start = addDaysTo(range.from, -Math.ceil(365 / cyclesPerYear(master)) - 62);
    const count = Math.ceil((daysBetween(start, range.to) / 365) * cyclesPerYear(master)) + 3;
    for (const cycle of buildRecurringCycleSchedule(master, { ...options, from: localDate(start), count })) {
      if (cycle.dueDate < range.from || cycle.dueDate > range.to || generated.has(cycleRef(master.id, cycle.key))) continue;
      planned.push({
        id: `${master.id}_${cycle.key}`,
        masterId: master.id,
        title: master.title,
        cycleLabel: cycle.label,
        vendorName: master.vendorName,
        category: master.category,
        projectId: master.projectId,
        projectName: master.projectName,
        departmentId: master.departmentId,
        department: master.department,
        branchName: master.branchName,
        assignedTo: master.assignedTo,
        amountType: master.amountType || 'Fixed',
        amount: Number(master.amount || 0),
        billingPeriodStart: cycle.billingPeriodStart,
        billingPeriodEnd: cycle.billingPeriodEnd,
        generationDate: cycle.generationDate,
        dueDate: cycle.dueDate,
      });
    }
  }
  return planned.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title));
}

export interface ForecastMonth extends MonthColumn {
  /** Still owed on obligations already generated and due in the month. */
  generated: number;
  /** Master amounts of cycles not generated yet. */
  planned: number;
  total: number;
  count: number;
}

/** Month by month, what is still to be paid from `today`: open obligations plus planned cycles. */
export function forecastByMonth(payments: PaymentObligation[], planned: PlannedCycle[], today: string, months: number): ForecastMonth[] {
  const open = payments.filter((payment) => isOpenObligation(payment) && payment.dueDate >= today);
  return monthsFrom(today, months).map((month) => {
    const due = open.filter((payment) => payment.dueDate.startsWith(month.key));
    const ahead = planned.filter((cycle) => cycle.dueDate >= today && cycle.dueDate.startsWith(month.key));
    const generated = due.reduce((sum, payment) => sum + outstandingAmountOf(payment), 0);
    const expected = ahead.reduce((sum, cycle) => sum + cycle.amount, 0);
    return { ...month, generated, planned: expected, total: generated + expected, count: due.length + ahead.length };
  });
}
