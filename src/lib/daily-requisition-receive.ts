/**
 * Receiving several expense requests (DEPs) into Daily Requisition at once.
 *
 * The requests are numbered in DEP order: within a department the lowest serial (…/0001) takes the
 * first reception number of the block and the highest takes the last, so the register reads in the
 * same order as the department's own series. Departments group by their DEP prefix.
 *
 * Pure — no Firebase — so the ordering is unit-testable with `node --test`.
 */

import { allocateReceptionNos, type RequisitionSerialConfig } from './daily-requisition-import.ts';

/** How many requests one receipt may take: each costs three writes (entry, request, log) of a transaction's 500. */
export const MAX_RECEIVE_AT_ONCE = 100;

/**
 * DEP numbers in natural order: `SEL/EXP/FIN/2026-27/0002` before `…/0010`, and one department's
 * series together (its prefix sorts as text, its serial as a number).
 */
export function compareRequestNos(a: string, b: string): number {
  return String(a ?? '').localeCompare(String(b ?? ''), 'en', { numeric: true, sensitivity: 'base' });
}

export function orderForReception<T extends { requestNo?: string }>(requests: readonly T[]): T[] {
  return [...requests].sort((x, y) => compareRequestNos(x.requestNo ?? '', y.requestNo ?? ''));
}

export interface ReceptionPlanItem<T> {
  request: T;
  receptionNo: string;
}

/**
 * The requests in DEP order, each with the reception number it will take, where the counter is left,
 * and the fields to write back to the series document.
 */
export function planReception<T extends { requestNo?: string }>(
  requests: readonly T[],
  config: RequisitionSerialConfig,
  on: Date = new Date(),
): { items: Array<ReceptionPlanItem<T>>; nextIndex: number; update: { startingIndex: number; counterFy?: number } } {
  const ordered = orderForReception(requests);
  const { receptionNos, nextIndex, update } = allocateReceptionNos(config, ordered.length, on);
  return { items: ordered.map((request, index) => ({ request, receptionNo: receptionNos[index] })), nextIndex, update };
}

/* ── What a requisition takes from its request, and whether the request may still be received ── */

/** An expense request, as far as receiving it goes. */
export interface ReceivableRequest {
  requestNo?: string;
  receptionNo?: string;
  partyName?: string;
  projectId?: string;
  departmentId?: string;
  description?: string;
  amount?: number;
  statutory?: { taxableAmount?: number; netPayable?: number } | null;
}

export interface ReceivedFigures {
  partyName: string;
  projectId: string;
  departmentId: string;
  description: string;
  grossAmount: number;
  netAmount: number;
}

const text = (value: unknown) => String(value ?? '').trim();
const money = (value: unknown) => Math.round((Number(value) || 0) * 100) / 100;

/** The requisition's own fields as the request gives them: gross is its taxable value and net what is payable, when GST & TDS were captured on it. */
export function receivedFigures(request: ReceivableRequest): ReceivedFigures {
  return {
    partyName: text(request.partyName),
    projectId: text(request.projectId),
    departmentId: text(request.departmentId),
    description: text(request.description),
    grossAmount: money(request.statutory?.taxableAmount ?? request.amount),
    netAmount: money(request.statutory?.netPayable ?? request.amount),
  };
}

const FIGURE_LABELS: Array<[keyof ReceivedFigures, string]> = [
  ['partyName', 'party'],
  ['projectId', 'project'],
  ['departmentId', 'department'],
  ['description', 'description'],
  ['grossAmount', 'gross amount'],
  ['netAmount', 'net amount'],
];

/** What was edited on a request since `seen` was loaded, by name; empty when nothing the receiver looked at has changed. */
export function requestChanges(seen: ReceivableRequest, now: ReceivableRequest): string[] {
  const before = receivedFigures(seen);
  const after = receivedFigures(now);
  return FIGURE_LABELS.filter(([key]) => before[key] !== after[key]).map(([, label]) => label);
}

export type ReceiveProblem =
  | { kind: 'gone' }
  | { kind: 'received'; receptionNo: string }
  | { kind: 'changed'; fields: string[] };

/**
 * Why a request, as it stands at the moment of saving, cannot be received the way the screen showed
 * it — or null. Asked inside the transaction that receives it, so two people cannot both receive one
 * request, and nobody receives an amount or a party that was corrected while their form was open.
 */
export function receiveProblem(seen: ReceivableRequest, now: ReceivableRequest | null | undefined): ReceiveProblem | null {
  if (!now) return { kind: 'gone' };
  const receptionNo = text(now.receptionNo);
  if (receptionNo) return { kind: 'received', receptionNo };
  const fields = requestChanges(seen, now);
  return fields.length ? { kind: 'changed', fields } : null;
}

/** A requisition, as far as telling which request it came from goes. */
export interface SheetEntry {
  depNo?: string;
  receptionNo?: string;
  status?: string;
}

/**
 * Requisitions on the sheet that carry a request's number without the request knowing it was
 * received (an import, or a number typed by hand), by that number: DEP No → Reception No. Receiving
 * such a request again would put the same bill up for payment twice. A cancelled one does not count,
 * and neither does one another request of the same number was received as.
 */
export function unlinkedEntries(requests: readonly ReceivableRequest[], entries: readonly SheetEntry[]): Map<string, string> {
  const receivedAs = new Map<string, Set<string>>();
  for (const request of requests) {
    const receptionNo = text(request.receptionNo);
    if (!receptionNo) continue;
    const key = text(request.requestNo);
    receivedAs.set(key, (receivedAs.get(key) ?? new Set()).add(receptionNo));
  }
  const found = new Map<string, string>();
  for (const entry of entries) {
    const key = text(entry.depNo);
    if (!key || entry.status === 'Cancelled' || found.has(key)) continue;
    const receptionNo = text(entry.receptionNo);
    if (receivedAs.get(key)?.has(receptionNo)) continue;
    found.set(key, receptionNo);
  }
  return found;
}

/** The requests still to receive: not received, and with no requisition of their number already on the sheet. */
export function requestsToReceive<T extends ReceivableRequest>(requests: readonly T[], entries: readonly SheetEntry[]): T[] {
  const onSheet = unlinkedEntries(requests, entries);
  return requests.filter((request) => !text(request.receptionNo) && !onSheet.has(text(request.requestNo)));
}
