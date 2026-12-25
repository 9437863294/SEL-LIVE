/**
 * Matching a typed number to the Daily Requisitions that carry it: the pure half of
 * `GET /api/bank-balance/requisition-lookup` and its client, src/lib/requisition-lookup.ts.
 */

import { heldStep, placeSteps, type FlowStepLike } from './daily-requisition-flow.ts';
import { requisitionProgress } from './requisition-progress.ts';
import type { DailyRequisitionEntry } from './types';

/** What someone paying from Bank Balance is told of a requisition: enough to stop or link, no more. */
export interface RequisitionLookupMatch {
  id: string;
  receptionNo: string;
  depNo: string;
  partyName: string;
  /** The stored status ("Received for Payment"). */
  status: string;
  /** How the modules read it ("At Verification", "Awaiting payment", "Paid"). */
  stageLabel: string;
  net: number;
  paid: number;
  balance: number;
  /** The vouchers that have paid it, each once. */
  voucherNos: string[];
}

export interface RequisitionLookupResult {
  ref: string;
  matches: RequisitionLookupMatch[];
}

/** The most numbers one call answers; the client splits a longer list. */
export const MAX_LOOKUP_REFS = 30;
/** Longer than any number the module gives out, so a pasted paragraph is refused rather than searched. */
export const MAX_REF_LENGTH = 120;

/** How two numbers are compared: trimmed, inner spaces collapsed, case ignored. */
export const refKey = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').trim().toUpperCase();

/** The spellings worth asking Firestore for directly, as it compares exactly. */
export const refSpellings = (ref: string): string[] => {
  const typed = String(ref ?? '').trim();
  return [...new Set([typed, typed.toUpperCase(), typed.toLowerCase()])].filter(Boolean);
};

/** Whether a requisition carries this Reception No. or DEP No. */
export const carriesRef = (entry: { receptionNo?: unknown; depNo?: unknown }, key: string): boolean =>
  Boolean(key) && (refKey(entry.receptionNo) === key || refKey(entry.depNo) === key);

/** Only the fields above, whatever else the requisition holds. */
export function toLookupMatch(
  entry: Partial<DailyRequisitionEntry> & { id: string },
  steps: readonly FlowStepLike[] = [],
): RequisitionLookupMatch {
  const heldStepName = heldStep(placeSteps(steps), entry)?.step.name;
  const progress = requisitionProgress({ ...entry, ...(heldStepName ? { heldStepName } : {}) });
  return {
    id: entry.id,
    receptionNo: String(entry.receptionNo ?? '').trim(),
    depNo: String(entry.depNo ?? '').trim(),
    partyName: String(entry.partyName ?? '').trim(),
    status: entry.status || 'Pending',
    stageLabel: progress.label,
    net: progress.net,
    paid: progress.paid,
    balance: progress.balance,
    voucherNos: [...new Set((entry.payments ?? []).map((payment) => String(payment.voucherNo ?? '').trim()).filter(Boolean))],
  };
}

/** Live requisitions first, then the ones money has gone out on, then by number. */
export const orderMatches = (matches: readonly RequisitionLookupMatch[]): RequisitionLookupMatch[] =>
  [...matches].sort(
    (a, b) =>
      Number(a.status === 'Cancelled') - Number(b.status === 'Cancelled') ||
      Number(b.paid > 0) - Number(a.paid > 0) ||
      a.receptionNo.localeCompare(b.receptionNo),
  );
