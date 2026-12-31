/**
 * Which bank account each payment of a project came from. Daily Requisition says what was paid; the
 * entry in Bank Balance that settled it says from where and when. The amount is always Daily
 * Requisition's, so the spending on the ROI page is the spending on the dashboard.
 *
 * Pure.
 */

import { refKey } from '../requisition-lookup-core.ts';
import type { RoiPayment, RoiReceipt } from './roi.ts';

export interface PaidRequisition {
  id: string;
  receptionNo: string;
  /** Its expense request number. */
  requestNo: string;
  paid: number;
  /** Its last payment, or failing that its own date. */
  date: string;
}

/** A payment in Bank Balance. */
export interface BankDebit {
  /** The requisition it settles, on an entry made through a voucher. */
  requisitionId: string;
  /** On one that was typed instead: every number it names (`namedRefs`), as Requisition Check reads it. */
  names: readonly string[];
  /** The project it was entered for, where it says. */
  projectId: string;
  accountId: string;
  date: string;
  amount: number;
}

const round = (value: number): number => Math.round(value * 100) / 100;
const byDate = (a: BankDebit, b: BankDebit): number => a.date.localeCompare(b.date);

/** `ccAccounts`: the ids of the Cash Credit accounts. */
export function paymentsByAccount(projectId: string, requisitions: readonly PaidRequisition[], debits: readonly BankDebit[], ccAccounts: ReadonlySet<string>): RoiPayment[] {
  const linked = new Map<string, BankDebit[]>();
  const named = new Map<string, BankDebit[]>();
  /** What is left of a typed entry: two requisitions of one number do not both take it. */
  const left = new Map<BankDebit, number>();
  for (const debit of [...debits].sort(byDate)) {
    left.set(debit, debit.amount);
    if (debit.requisitionId) linked.set(debit.requisitionId, [...(linked.get(debit.requisitionId) ?? []), debit]);
    else if (!debit.projectId || debit.projectId === projectId) for (const name of new Set(debit.names)) named.set(name, [...(named.get(name) ?? []), debit]);
  }
  const wanted = new Map(requisitions.map((requisition) => [requisition, requisition.paid]));
  const rows: RoiPayment[] = [];
  const take = (requisition: PaidRequisition, debit: BankDebit) => {
    const amount = round(Math.min(wanted.get(requisition)!, left.get(debit) ?? 0));
    if (amount <= 0) return;
    wanted.set(requisition, round(wanted.get(requisition)! - amount));
    left.set(debit, round(left.get(debit)! - amount));
    rows.push({ date: debit.date || requisition.date, amount, from: ccAccounts.has(debit.accountId) ? { cc: debit.accountId } : debit.accountId ? 'other' : 'unknown' });
  };
  for (const requisition of requisitions) for (const debit of linked.get(requisition.id) ?? []) take(requisition, debit);
  // A typed entry only settles what no voucher has.
  for (const requisition of requisitions) {
    const names = new Set([requisition.receptionNo, requisition.requestNo].map(refKey).filter(Boolean));
    for (const name of names) for (const debit of named.get(name) ?? []) take(requisition, debit);
  }
  // Paid by hand, or before Bank Balance was in use: nothing says which account.
  for (const [requisition, amount] of wanted) if (amount > 0) rows.push({ date: requisition.date, amount, from: 'unknown' });
  return rows;
}

/** A line of a receipt: Bill Tracking keeps one for each bill it pays, and a negative one for a note the client set off. */
export interface ReceiptLine {
  id: string;
  date: string;
  amount: number;
  isCash: boolean;
}

/** The lines of each receipt added up: what reached the bank, once, whatever was set off in it. */
export function wholeReceipts(lines: readonly ReceiptLine[], toCc: ReadonlySet<string> | null): RoiReceipt[] {
  const found = new Map<string, RoiReceipt>();
  lines.forEach((line, index) => {
    const key = line.id || `line ${index}`;
    const held = found.get(key);
    if (held) held.amount = round(held.amount + line.amount);
    else found.set(key, { date: line.date, amount: line.amount, isToCc: toCc?.has(line.id) ?? false, isCash: line.isCash });
  });
  return [...found.values()];
}
