import type { PaymentObligation, RecurringPaymentMaster } from '../../lib/recurring-payments';
// Explicit extensions so the arithmetic can be tested directly under Node.
import { isVoided } from '../../lib/recurring-payments-analytics.ts';

/** The Bill Variance report's arithmetic: each bill against its estimate and the bill before it. */

export type VarianceBasis = 'expected' | 'previous';

export interface BillRow {
  payment: PaymentObligation;
  bill: number;
  /** What the payment was raised at; 0 when none was set. */
  expected: number;
  /** The same master's bill before this one, by due date; 0 when there is none. */
  previous: number;
  maximum: number;
  overMaximum: boolean;
}

export interface Difference {
  amount: number;
  percent: number;
}

const byDueDate = (a: BillRow, b: BillRow) => a.payment.dueDate.localeCompare(b.payment.dueDate) || a.payment.id.localeCompare(b.payment.id);

/**
 * Every bill received, with the figures it is judged against. Cancelled, waived and rejected
 * payments are left out, here and as anybody's "previous bill": nobody accepted those amounts.
 *
 * Pass every payment, not a year of them — the bill before April's is in March.
 */
export function billRows(payments: readonly PaymentObligation[]): BillRow[] {
  const rows = payments
    .filter((payment) => Number(payment.billAmount) > 0 && !isVoided(payment) && payment.dueDate)
    .map<BillRow>((payment) => {
      const bill = Number(payment.billAmount);
      const maximum = Number(payment.maximumAmount || 0);
      return { payment, bill, expected: Number(payment.expectedAmount || 0), previous: 0, maximum, overMaximum: maximum > 0 && bill > maximum };
    })
    .sort(byDueDate);
  const last = new Map<string, number>();
  for (const row of rows) {
    // A manual payment has no master, and so no bill before it.
    if (!row.payment.masterId) continue;
    row.previous = last.get(row.payment.masterId) ?? 0;
    last.set(row.payment.masterId, row.bill);
  }
  return rows;
}

/** How far a bill is from what it is compared with; `null` when there is nothing to compare it with. */
export function differenceOf(row: BillRow, basis: VarianceBasis): Difference | null {
  const base = basis === 'expected' ? row.expected : row.previous;
  if (!(base > 0)) return null;
  const amount = row.bill - base;
  return { amount, percent: (amount / base) * 100 };
}

export interface VarianceTotals {
  checked: number;
  /** Bills with nothing to compare them with. */
  unchecked: number;
  pastLimit: number;
  overCount: number;
  over: number;
  underCount: number;
  under: number;
  overMaximum: number;
}

export function varianceTotals(rows: readonly BillRow[], basis: VarianceBasis, limitPercent: number): VarianceTotals {
  const totals: VarianceTotals = { checked: 0, unchecked: 0, pastLimit: 0, overCount: 0, over: 0, underCount: 0, under: 0, overMaximum: 0 };
  for (const row of rows) {
    if (row.overMaximum) totals.overMaximum += 1;
    const difference = differenceOf(row, basis);
    if (!difference) {
      totals.unchecked += 1;
      continue;
    }
    totals.checked += 1;
    if (limitPercent > 0 && Math.abs(difference.percent) >= limitPercent) totals.pastLimit += 1;
    if (difference.amount > 0) {
      totals.overCount += 1;
      totals.over += difference.amount;
    } else if (difference.amount < 0) {
      totals.underCount += 1;
      totals.under -= difference.amount;
    }
  }
  return totals;
}

export interface VarianceLine extends BillRow {
  difference: Difference;
}

/** The bills that differ, the largest rupee difference first. */
export function varianceLines(rows: readonly BillRow[], options: { basis: VarianceBasis; direction: 'both' | 'over' | 'under'; minimumPercent: number }): VarianceLine[] {
  return rows
    .flatMap((row) => {
      const difference = differenceOf(row, options.basis);
      // Under half a rupee is rounding, not a difference.
      return difference && Math.abs(difference.amount) >= 0.5 ? [{ ...row, difference }] : [];
    })
    .filter(({ difference }) => (options.direction === 'both' || (options.direction === 'over') === difference.amount > 0) && Math.abs(difference.percent) >= options.minimumPercent)
    .sort((a, b) => Math.abs(b.difference.amount) - Math.abs(a.difference.amount) || byDueDate(a, b));
}

export interface RateChange {
  masterId: string;
  title: string;
  vendorName: string;
  category: string;
  amountType: string;
  first: number;
  firstDue: string;
  latest: number;
  latestDue: string;
  change: number;
  percent: number;
  bills: number;
}

/**
 * Each master's first bill among `rows` against its latest. Masters with one bill have nothing to
 * compare; those whose two bills are the same are only counted, as `steady`.
 */
export function rateChanges(rows: readonly BillRow[], masters: readonly RecurringPaymentMaster[]): { moved: RateChange[]; steady: number; single: number } {
  const known = new Map(masters.map((master) => [master.id, master]));
  const byMaster = new Map<string, BillRow[]>();
  for (const row of [...rows].sort(byDueDate)) {
    if (!row.payment.masterId) continue;
    byMaster.set(row.payment.masterId, [...(byMaster.get(row.payment.masterId) ?? []), row]);
  }
  const moved: RateChange[] = [];
  let steady = 0;
  let single = 0;
  for (const [masterId, bills] of byMaster) {
    if (bills.length < 2) {
      single += 1;
      continue;
    }
    const first = bills[0];
    const latest = bills[bills.length - 1];
    const change = latest.bill - first.bill;
    if (Math.abs(change) < 0.5) {
      steady += 1;
      continue;
    }
    const master = known.get(masterId);
    moved.push({
      masterId,
      // A payment's title is "<master> — <cycle>"; its master may have been deleted since.
      title: master?.title ?? latest.payment.title.replace(/ — [^—]*$/, ''),
      vendorName: latest.payment.vendorName,
      category: latest.payment.category,
      amountType: master?.amountType ?? latest.payment.amountType ?? 'Fixed',
      first: first.bill,
      firstDue: first.payment.dueDate,
      latest: latest.bill,
      latestDue: latest.payment.dueDate,
      change,
      percent: (change / first.bill) * 100,
      bills: bills.length,
    });
  }
  return { moved: moved.sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.title.localeCompare(b.title)), steady, single };
}
