import { eachMonthOfInterval, endOfDay, format, startOfDay } from 'date-fns';
import type { AccountLedger, LedgerAccount, LedgerTxn } from './bank-balance-ledger.ts';

/**
 * What was paid out of the bank, by department and month.
 *
 * A payment is a Debit that is not a transfer leg, on the day it leaves the account: a cheque on the
 * date written on it. The entries are the ledger's, so a payment dated before its account's opening
 * date (already inside the opening figure) is not counted here either, and the total agrees with the
 * Transaction Summary for the same months.
 *
 * The department is the one stored on the payment when it was issued. Payments entered before
 * departments were kept, and bank charges, have none: they are "Not recorded", a row of their own,
 * never a guess.
 *
 * Kept free of Firebase and React imports so plain node can test it
 * (tests/bank-balance-departments.test.mjs).
 */

export interface DepartmentTxn extends LedgerTxn {
  id: string;
  departmentId?: string;
  departmentName?: string;
}

/** The key of the payments that carry no department. */
export const NO_DEPARTMENT = '';
export const NOT_RECORDED_LABEL = 'Not recorded';

export interface PaymentCell {
  amount: number;
  count: number;
}

export interface DepartmentPayment<A extends LedgerAccount = LedgerAccount, T extends DepartmentTxn = DepartmentTxn> {
  txn: T;
  account: A;
  at: Date;
  amount: number;
  /** `NO_DEPARTMENT` when none is stored. */
  departmentId: string;
  /** yyyy-MM */
  month: string;
}

export interface DepartmentRow {
  departmentId: string;
  name: string;
  months: Record<string, PaymentCell>;
  total: PaymentCell;
}

export interface DepartmentPayments<A extends LedgerAccount = LedgerAccount, T extends DepartmentTxn = DepartmentTxn> {
  /** The range up to today as yyyy-MM, first and last month; null when it starts after today. */
  range: { first: string; last: string } | null;
  /** The months to show, oldest first: from the first one with a payment to the end of the range, gaps included. */
  months: string[];
  /** Departments by amount paid, the largest first; "Not recorded" last. */
  rows: DepartmentRow[];
  monthTotals: Record<string, PaymentCell>;
  total: PaymentCell;
  /** Dated after `today`: not paid yet, and in no figure above. */
  datedAhead: PaymentCell;
  /** Every payment counted, newest first. */
  payments: Array<DepartmentPayment<A, T>>;
}

const text = (value: unknown) => String(value ?? '').trim();
const cell = (): PaymentCell => ({ amount: 0, count: 0 });
const add = (to: PaymentCell, amount: number) => {
  to.amount += amount;
  to.count += 1;
};

/** Payments between two days inclusive, never past `today`. `names` are today's department names by id. */
export function departmentPayments<A extends LedgerAccount, T extends DepartmentTxn>(
  ledgers: Iterable<AccountLedger<A, T>>,
  { from, to, today, names }: { from: Date; to: Date; today: Date; names?: ReadonlyMap<string, string> },
): DepartmentPayments<A, T> {
  const first = startOfDay(from);
  const todayEnd = endOfDay(today);
  const last = endOfDay(to) < todayEnd ? endOfDay(to) : todayEnd;
  const inRange = first <= last ? eachMonthOfInterval({ start: first, end: last }).map((month) => format(month, 'yyyy-MM')) : [];

  const datedAhead = cell();
  const payments: Array<DepartmentPayment<A, T>> = [];
  for (const ledger of ledgers) {
    for (const { txn, at } of ledger.entries) {
      if (txn.type !== 'Debit' || txn.isContra) continue;
      const amount = Number(txn.amount) || 0;
      if (at > todayEnd) {
        add(datedAhead, amount);
        continue;
      }
      if (at < first || at > last) continue;
      payments.push({ txn, account: ledger.account, at, amount, departmentId: text(txn.departmentId), month: format(at, 'yyyy-MM') });
    }
  }
  payments.sort((a, b) => b.at.getTime() - a.at.getTime() || a.txn.id.localeCompare(b.txn.id));

  // Newest first, so the last one is the earliest payment.
  const firstPaid = payments[payments.length - 1]?.month;
  const months = firstPaid ? inRange.filter((month) => month >= firstPaid) : [];
  const monthCells = () => Object.fromEntries(months.map((month) => [month, cell()]));
  const monthTotals: Record<string, PaymentCell> = monthCells();
  const total = cell();
  const byId = new Map<string, DepartmentRow>();
  for (const payment of payments) {
    let row = byId.get(payment.departmentId);
    if (!row) {
      row = { departmentId: payment.departmentId, name: '', months: monthCells(), total: cell() };
      byId.set(payment.departmentId, row);
    }
    // Newest first, so a renamed department takes the name on its latest payment.
    if (!row.name) row.name = text(payment.txn.departmentName);
    add(row.months[payment.month], payment.amount);
    add(row.total, payment.amount);
    add(monthTotals[payment.month], payment.amount);
    add(total, payment.amount);
  }

  const rows = [...byId.values()].map((row) =>
    row.departmentId === NO_DEPARTMENT
      ? { ...row, name: NOT_RECORDED_LABEL }
      : { ...row, name: row.name || text(names?.get(row.departmentId)) || 'Name not available' },
  );
  rows.sort(
    (a, b) =>
      Number(a.departmentId === NO_DEPARTMENT) - Number(b.departmentId === NO_DEPARTMENT) ||
      b.total.amount - a.total.amount ||
      a.name.localeCompare(b.name),
  );
  const range = inRange.length ? { first: inRange[0], last: inRange[inRange.length - 1] } : null;
  return { range, months, rows, monthTotals, total, datedAhead, payments };
}

/** The payments behind one figure: a department's (`NO_DEPARTMENT` for "Not recorded") or everyone's, in one month or all. */
export const paymentsBehind = <P extends { departmentId: string; month: string }>(
  payments: readonly P[],
  { departmentId, month }: { departmentId?: string; month?: string },
): P[] => payments.filter((p) => (departmentId === undefined || p.departmentId === departmentId) && (month === undefined || p.month === month));
