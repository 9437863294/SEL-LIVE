/**
 * The same bill on two requests: one invoice number from one supplier. The supplier is the party
 * name or the GSTIN, whichever the two share, since one bill is typed as "Ramesh Traders" once and
 * "RAMESH TRADERS (HYD)" the next time while its GSTIN stays put.
 *
 * What is done about it is a setting (Expenses › Settings › Data Control): off, warn or stop.
 *
 * Pure (no Firebase, no DOM), so it runs under plain node for tests.
 */

export interface BilledRequest {
  id?: string;
  requestNo?: string;
  partyName?: string;
  amount?: unknown;
  createdAt?: string;
  statutory?: { invoiceNo?: string; gstNo?: string };
}

export interface DuplicateBill<T extends BilledRequest> {
  request: T;
  /** What the two bills share besides the invoice number. */
  sameBy: 'party' | 'gstin';
}

/**
 * An invoice number to compare by: "INV-0042/26-27", "inv 0042/26-27" and "INV/0042/26-27" are one
 * number, so case and every separator go. Digits are kept as typed: 042 and 42 may be two bills.
 */
export function invoiceKey(value: unknown): string {
  return String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

const partyKey = (value: unknown) => String(value ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
const gstinKey = (value: unknown) => String(value ?? '').replace(/\s+/g, '').toUpperCase();

/**
 * The requests already carrying this bill, newest first. `isDead` names requests that no longer
 * count: a bill whose requisition was cancelled may be raised again.
 */
export function findDuplicateBills<T extends BilledRequest>(
  existing: readonly T[],
  draft: { id?: string; partyName?: string; invoiceNo?: string; gstNo?: string },
  isDead: (request: T) => boolean = () => false,
): DuplicateBill<T>[] {
  const invoice = invoiceKey(draft.invoiceNo);
  if (!invoice) return [];
  const party = partyKey(draft.partyName);
  const gstin = gstinKey(draft.gstNo);
  const found: DuplicateBill<T>[] = [];
  for (const request of existing) {
    if (draft.id && request.id === draft.id) continue;
    if (invoiceKey(request.statutory?.invoiceNo) !== invoice) continue;
    const sameGstin = !!gstin && gstinKey(request.statutory?.gstNo) === gstin;
    const sameParty = !!party && partyKey(request.partyName) === party;
    if ((!sameGstin && !sameParty) || isDead(request)) continue;
    found.push({ request, sameBy: sameGstin ? 'gstin' : 'party' });
  }
  const raised = (entry: DuplicateBill<T>) => Date.parse(entry.request.createdAt ?? '') || 0;
  return found.sort((a, b) => raised(b) - raised(a));
}
