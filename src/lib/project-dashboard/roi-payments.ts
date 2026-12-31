/**
 * Which bank account each payment of a project came from. Daily Requisition says what was paid; the
 * entry in Bank Balance that settled it says from where and when. The amount is always Daily
 * Requisition's, so the spending on the ROI page is the spending on the dashboard.
 *
 * Pure.
 */

import type { RoiPayment } from './roi.ts';

export interface PaidRequisition {
  id: string;
  receptionNo: string;
  paid: number;
  /** Its last payment, or failing that its own date. */
  date: string;
}

/** A payment in Bank Balance. */
export interface BankDebit {
  requisitionId: string;
  /** The reception number typed on an entry made before they were linked. */
  reference: string;
  accountId: string;
  date: string;
  amount: number;
}

const round = (value: number): number => Math.round(value * 100) / 100;

/** `ccAccounts`: the ids of the Cash Credit accounts. */
export function paymentsByAccount(requisitions: readonly PaidRequisition[], debits: readonly BankDebit[], ccAccounts: ReadonlySet<string>): RoiPayment[] {
  const linked = new Map<string, BankDebit[]>();
  const named = new Map<string, BankDebit[]>();
  for (const debit of debits) {
    const [map, key] = debit.requisitionId ? [linked, debit.requisitionId] : [named, debit.reference.trim()];
    if (key) map.set(key, [...(map.get(key) ?? []), debit]);
  }
  return requisitions.flatMap((requisition) => {
    let left = requisition.paid;
    const found = [...(linked.get(requisition.id) ?? []), ...(requisition.receptionNo ? named.get(requisition.receptionNo.trim()) ?? [] : [])].sort((a, b) => a.date.localeCompare(b.date));
    const rows = found.flatMap((debit): RoiPayment[] => {
      const amount = round(Math.min(left, debit.amount));
      if (amount <= 0) return [];
      left = round(left - amount);
      return [{ date: debit.date || requisition.date, amount, from: ccAccounts.has(debit.accountId) ? { cc: debit.accountId } : debit.accountId ? 'other' : 'unknown' }];
    });
    // Paid by hand, or before Bank Balance was in use: nothing says which account.
    return left > 0 ? [...rows, { date: requisition.date, amount: left, from: 'unknown' }] : rows;
  });
}
