/**
 * The totals every Daily Requisition report adds up: count, gross, net, paid and still due, for a
 * list of requisitions or for each group of them. Paid and due always come from `paidOf` /
 * `balanceOf` (src/lib/requisition-progress.ts), as on the Entry Sheet.
 *
 * A cancelled requisition is in none of them: nothing is payable on it, and one cancelled and then
 * received again would otherwise count twice. With it left out, net = paid + still due.
 *
 * Runs under plain node (tests/daily-requisition-report-totals.test.mjs).
 */

import { isCancelled } from './daily-requisition-report-hub.ts';
import { balanceOf, paidOf } from './requisition-progress.ts';

/** What the totals read of a requisition. */
export interface TotalsEntry {
  status: string;
  grossAmount?: number;
  netAmount: number;
  paidAmount?: number;
}

export interface RequisitionTotals {
  count: number;
  gross: number;
  net: number;
  /** Σ paidOf: what vouchers have paid, and a Paid requisition in full. */
  paid: number;
  /** Σ balanceOf: what is still to pay. */
  outstanding: number;
  /** How many are Partially Paid. */
  partPaid: number;
}

export const emptyTotals = (): RequisitionTotals => ({ count: 0, gross: 0, net: 0, paid: 0, outstanding: 0, partPaid: 0 });

/**
 * Adds one requisition to running totals, whatever its status, and returns them. Only for a row that
 * is *about* a status (Status Overview's Cancelled row); a total goes through `totalsOf`.
 */
export function addTo(totals: RequisitionTotals, entry: TotalsEntry): RequisitionTotals {
  totals.count += 1;
  totals.gross += Number(entry.grossAmount) || 0;
  totals.net += Number(entry.netAmount) || 0;
  totals.paid += paidOf(entry);
  totals.outstanding += balanceOf(entry);
  if (entry.status === 'Partially Paid') totals.partPaid += 1;
  return totals;
}

/** A list's totals, cancelled left out. */
export const totalsOf = (entries: readonly TotalsEntry[]): RequisitionTotals =>
  entries.reduce((totals, entry) => (isCancelled(entry.status) ? totals : addTo(totals, entry)), emptyTotals());

export interface GroupTotals extends RequisitionTotals {
  key: string;
  name: string;
}

/** Requisitions grouped by department, project or party, each group with its totals. Cancelled left out. */
export function groupTotals<E extends TotalsEntry>(
  entries: readonly E[],
  keyOf: (entry: E) => string,
  nameOf: (key: string) => string,
): GroupTotals[] {
  const groups = new Map<string, GroupTotals>();
  for (const entry of entries) {
    if (isCancelled(entry.status)) continue;
    const key = keyOf(entry);
    let group = groups.get(key);
    if (!group) {
      group = { key, name: nameOf(key), ...emptyTotals() };
      groups.set(key, group);
    }
    addTo(group, entry);
  }
  return Array.from(groups.values());
}
