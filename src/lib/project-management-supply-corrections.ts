/**
 * Putting an MDCC, dispatch instruction, GRN or MVAC right after the fact: whether a recorded outcome
 * can be taken back, whether an observation can be closed, and where a stored balance no longer
 * agrees with the documents it is worked out from.
 *
 * Pure (no Firebase, no React), so the rules run under `node --test`. The writes are in
 * `project-management-supply-service.ts` and `project-management-supply-records.ts`.
 */

import {
  isDecidedSupplyItem,
  supplyPoLineKey,
  supplyRejectedQtyOf,
  supplyStage,
  type SupplyDocItem,
  type SupplyLedger,
  type SupplyLedgerStage,
  type SupplyPreviousOutcome,
} from "./project-management-supply-ledger.ts";
import type { PunchItem, PunchSeverity } from "./supply-gates.ts";

const EPSILON = 0.0005;
const toNumber = (value: unknown): number => {
  const parsed = typeof value === "number" ? value : Number(String(value ?? "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
};
const round3 = (value: number): number => Math.round(value * 1000) / 1000;
const text = (value: unknown): string => String(value ?? "").trim();
const quantity = (qty: number, unit: string): string =>
  `${round3(qty).toLocaleString("en-IN", { maximumFractionDigits: 3 })}${unit ? ` ${unit}` : ""}`;

/* ── Stored balances against the documents ──────────────────────────────────────────────────── */

export interface SupplyBalanceFigures {
  acceptedQty: number;
  inFlightQty: number;
}

/** A purchase order line whose stored balance is not what its documents add up to. */
export interface SupplyBalanceMismatch extends SupplyBalanceFigures {
  /** The line's key, under the name the lists key their rows by. */
  id: string;
  poId: string;
  poLineId: string;
  poNumber: string;
  itemDescription: string;
  unit: string;
  upstreamQty: number;
  /** What is stored; null when nothing is, although the documents hold or have passed something. */
  stored: SupplyBalanceFigures | null;
}

const isOff = (a: unknown, b: unknown): boolean => Math.abs(toNumber(a) - toNumber(b)) > EPSILON;

export const sameBalance = (
  a: Partial<SupplyBalanceFigures> | null | undefined,
  b: Partial<SupplyBalanceFigures> | null | undefined,
): boolean => !isOff(a?.acceptedQty, b?.acceptedQty) && !isOff(a?.inFlightQty, b?.inFlightQty);

/**
 * The lines whose stored balance is wrong. A line nothing was ever raised on has no stored balance,
 * and that is right: it is made with the first document.
 */
export function supplyBalanceMismatches(
  ledgers: Iterable<SupplyLedger>,
  stored: ReadonlyMap<string, Partial<SupplyBalanceFigures>>,
): SupplyBalanceMismatch[] {
  const wrong: SupplyBalanceMismatch[] = [];
  for (const ledger of ledgers) {
    const id = supplyPoLineKey(ledger.poId, ledger.poLineId);
    const balance = stored.get(id);
    if (sameBalance(balance, ledger)) continue;
    wrong.push({
      id,
      poId: ledger.poId,
      poLineId: ledger.poLineId,
      poNumber: ledger.poNumber,
      itemDescription: ledger.itemDescription,
      unit: ledger.unit,
      upstreamQty: ledger.upstreamQty,
      acceptedQty: ledger.acceptedQty,
      inFlightQty: ledger.inFlightQty,
      stored: balance
        ? { acceptedQty: toNumber(balance.acceptedQty), inFlightQty: toNumber(balance.inFlightQty) }
        : null,
    });
  }
  return wrong.sort(
    (a, b) =>
      a.poNumber.localeCompare(b.poNumber, "en", { numeric: true }) ||
      a.itemDescription.localeCompare(b.itemDescription, "en", { numeric: true }),
  );
}

/* ── Taking a recorded outcome back ─────────────────────────────────────────────────────────── */

/** The outcome of a line, to keep on it when it is taken back. */
export function previousOutcomeOf(
  item: SupplyDocItem,
  decidedDate: string | undefined,
): SupplyPreviousOutcome {
  return {
    acceptedQty: toNumber(item.acceptedQty),
    ...(item.shortQty !== undefined ? { shortQty: toNumber(item.shortQty) } : {}),
    ...(item.damagedQty !== undefined ? { damagedQty: toNumber(item.damagedQty) } : {}),
    ...(item.observations?.length ? { observations: item.observations } : {}),
    ...(item.serials?.length ? { serials: item.serials } : {}),
    ...(text(item.remarks) ? { remarks: text(item.remarks) } : {}),
    ...(text(decidedDate) ? { decidedDate: text(decidedDate) } : {}),
  };
}

const NEXT_STAGE: Record<SupplyLedgerStage, SupplyLedgerStage | null> = {
  mdcc: "di",
  di: "grn",
  grn: "mvac",
  mvac: null,
};

/**
 * The stage that draws on what this one passed on. None below MVAC, and none below the MDCC of a line
 * that skips inspection: its dispatches draw on the manufacturing clearance.
 */
export const stageDrawingOn = (
  stage: SupplyLedgerStage,
  { directPath = false }: { directPath?: boolean } = {},
): SupplyLedgerStage | null => (stage === "mdcc" && directPath ? null : NEXT_STAGE[stage]);

/** What is known of one purchase order line, by its key: on screen from the ledgers, in the save from
 *  the stored balances. */
export interface TakeBackFacts {
  /** The line's balance at this stage, with the outcomes still in it; null when none is stored. */
  balance: Partial<SupplyBalanceFigures> | null;
  /** What the stage above has passed on. */
  ceilingQty: number;
  /** What the next stage has accepted or holds. */
  usedNextQty: number;
  directPath?: boolean;
}

/**
 * Why the outcomes of a document cannot be taken back; undefined when they can.
 *
 * Two things can be in the way on a line: the next stage already works with what was passed on, or the
 * part that was not accepted went back to the balance and is on another document by now.
 */
export function takeBackProblem(
  stage: SupplyLedgerStage,
  items: readonly SupplyDocItem[],
  factsOf: (lineKey: string) => TakeBackFacts,
): string | undefined {
  const byLine = new Map<string, SupplyDocItem[]>();
  for (const item of items.filter(isDecidedSupplyItem)) {
    const key = supplyPoLineKey(item.poId, item.poLineId);
    byLine.set(key, [...(byLine.get(key) ?? []), item]);
  }
  if (!byLine.size) return "No outcome is recorded on this document.";

  for (const [key, own] of byLine) {
    const [{ poNumber, itemDescription, unit }] = own;
    const name = `${text(poNumber)} · ${text(itemDescription)}`;
    const { balance, ceilingQty, usedNextQty, directPath } = factsOf(key);
    if (!balance) return `${name}: its stored balance is missing. Use “Check balances” first.`;

    const accepted = toNumber(balance.acceptedQty);
    const takenBack = own.reduce((sum, item) => sum + toNumber(item.acceptedQty), 0);
    const next = stageDrawingOn(stage, { directPath });
    if (next && usedNextQty > Math.max(0, accepted - takenBack) + EPSILON) {
      return `${name}: ${quantity(usedNextQty, unit)} is already on ${supplyStage(next).label} documents. Take back or cancel those first.`;
    }
    const returned = own.reduce((sum, item) => sum + supplyRejectedQtyOf(item), 0);
    const free = Math.max(0, ceilingQty - accepted - toNumber(balance.inFlightQty));
    if (returned > free + EPSILON) {
      return `${name}: ${quantity(returned - free, unit)} of what was not accepted is on another ${supplyStage(stage).docNoun} by now. Cancel that one first.`;
    }
  }
  return undefined;
}

/** The earlier observation the outcome form shows again: the first one still open. */
export const openObservationOf = (previous: readonly PunchItem[] | undefined): PunchItem | undefined =>
  previous?.find((entry) => !entry.closed);

/**
 * The observations to store with a line's outcome.
 *
 * After an outcome was taken back, the form starts from the earlier observation that was still open,
 * so what is typed replaces that one, and emptying the box drops it. Any others are kept as they
 * were, with who closed them.
 */
export function observationsToRecord({
  itemId,
  previous = [],
  description,
  severity,
}: {
  itemId: string;
  previous?: readonly PunchItem[];
  description: string;
  severity: PunchSeverity;
}): PunchItem[] {
  const open = openObservationOf(previous);
  const kept = previous.filter((entry) => entry !== open);
  if (!text(description)) return kept;
  // Closing one finds it by this, so no two on a line may share it.
  const taken = new Set(kept.map((entry) => entry.punchId));
  let punchId = open?.punchId || `obs_${itemId}`;
  for (let next = 2; taken.has(punchId); next += 1) punchId = `obs_${itemId}_${next}`;
  return [{ ...open, punchId, description: text(description), severity, closed: false }, ...kept];
}

/* ── Closing an observation ─────────────────────────────────────────────────────────────────── */

export interface ClosingCheck {
  date?: string;
  remark?: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A critical or major observation holds the material up, so what was done about it has to be said. */
export const needsClosingRemark = (severity: PunchSeverity | undefined): boolean =>
  severity === "Critical" || severity === "Major";

/** What is wrong with a closing, field by field. Dates are `YYYY-MM-DD`. */
export function checkClosing({
  severity,
  date,
  remark,
  recordedOn,
  today,
}: {
  severity: PunchSeverity | undefined;
  date: string;
  remark: string;
  /** The day the outcome the observation belongs to was recorded for, when that is known. */
  recordedOn: string | undefined;
  today: string;
}): ClosingCheck {
  const check: ClosingCheck = {};
  if (!DAY.test(date)) check.date = "Choose the date it was put right.";
  else if (date > today) check.date = "The date cannot be in the future.";
  else if (DAY.test(text(recordedOn)) && date < text(recordedOn)) {
    check.date = "The date cannot be before the observation was recorded.";
  }
  if (!text(remark) && needsClosingRemark(severity)) check.remark = "Write what was done about it.";
  return check;
}

/** What is wrong with a new valid-until date for a certificate; undefined when nothing is. */
export function checkValidUntil(date: string, issuedOn: string | undefined): string | undefined {
  if (!DAY.test(date)) return "Choose the date.";
  if (DAY.test(text(issuedOn)) && date < text(issuedOn)) return "The date cannot be before the MDCC was issued.";
  return undefined;
}
