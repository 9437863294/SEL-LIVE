/**
 * What the dashboards of MDCC, Dispatch Instructions and GRN count, from the documents and balances
 * their registers read, so the two agree. Quantities stay apart by unit, and a cancelled document
 * counts for nothing but its own number.
 *
 * Pure (no Firebase, no React), so it runs under `node --test`.
 */

import {
  supplyPoLineKey,
  type SupplyDoc,
  type SupplyDocItem,
  type SupplyLedger,
  type SupplyLedgerStage,
} from "./project-management-supply-ledger.ts";
import {
  addUnitTotals,
  buildSupplyRegister,
  isAwaitingDecision,
  needsNoClearance,
  supplyDaysWaiting,
  supplyLineAvailability,
  supplyMetaValue,
  type SupplyUnitTotal,
} from "./project-management-supply-register.ts";
import type { LineAvailability } from "./project-management-mc-register.ts";
import { toNumber } from "./quantity-format.ts";

const EPSILON = 0.0005;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const round3 = (value: number): number => Math.round(value * 1000) / 1000;
const day = (value: unknown): string => {
  const text = String(value ?? "").trim();
  return DAY.test(text) ? text : "";
};

/** A decision, or a delivery, that has taken longer than this is worth asking after. */
export const LONG_WAIT_DAYS = 7;

/** One stage as the chain holds it. */
export interface SupplyStageRecords {
  docs: readonly SupplyDoc[];
  items: readonly SupplyDocItem[];
  ledgers: ReadonlyMap<string, SupplyLedger>;
}

export interface SupplyMonth {
  /** `2026-12`. */
  key: string;
  label: string;
  /** Documents dated in the month, drafts and cancelled ones left out. */
  raised: number;
  /** Order lines accepted on documents decided in the month. */
  linesAccepted: number;
}

/** What the stage above has handed down in one unit, and what has become of it here. */
export interface SupplyGateUnit {
  unit: string;
  handedDownQty: number;
  acceptedQty: number;
  /** On documents still awaiting a decision. */
  heldQty: number;
  /** Free to go on a new document. */
  availableQty: number;
}

export interface SupplyDashboard {
  /** Raised and still standing. */
  raised: number;
  drafts: number;
  cancelled: number;
  awaiting: number;
  completed: number;
  /** Days the longest-waiting document has waited; null when nothing waits or none has a date. */
  oldestWait: number | null;
  /** Documents that have waited longer than `LONG_WAIT_DAYS`. */
  longWaits: number;
  /** Everything on the raised documents, by unit. */
  totals: SupplyUnitTotal[];
  /** Every order line is in exactly one of these; one that needs no MDCC is in none on that stage. */
  lines: Record<LineAvailability["state"], number>;
  units: SupplyGateUnit[];
  openObservations: number;
  months: SupplyMonth[];
}

/** The last `count` months, the running one last. */
function lastMonths(today: string, count: number): SupplyMonth[] {
  const [year, month] = today.split("-").map(Number);
  return Array.from({ length: count }, (_, index) => {
    const first = new Date(Date.UTC(year, month - count + index, 1));
    return {
      key: first.toISOString().slice(0, 7),
      label: first.toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" }),
      raised: 0,
      linesAccepted: 0,
    };
  });
}

export function buildSupplyDashboard(
  stage: SupplyLedgerStage,
  state: SupplyStageRecords,
  today: string,
  monthCount = 6,
): SupplyDashboard {
  const records = buildSupplyRegister(state.docs, state.items);
  const standing = records.filter((record) => record.status !== "Draft" && record.status !== "Cancelled");
  const waits = standing
    .map((record) => supplyDaysWaiting(record, today))
    .filter((days): days is number => days !== null);

  const lines: SupplyDashboard["lines"] = { ready: 0, held: 0, done: 0, waiting: 0 };
  const units = new Map<string, SupplyGateUnit>();
  for (const ledger of state.ledgers.values()) {
    if (needsNoClearance(stage, ledger)) continue;
    lines[supplyLineAvailability(stage, ledger).state] += 1;
    if (ledger.upstreamQty <= 0) continue;
    const unit = ledger.unit.trim();
    const sum = units.get(unit.toLowerCase()) ?? {
      unit,
      handedDownQty: 0,
      acceptedQty: 0,
      heldQty: 0,
      availableQty: 0,
    };
    units.set(unit.toLowerCase(), {
      unit: sum.unit,
      handedDownQty: round3(sum.handedDownQty + ledger.upstreamQty),
      acceptedQty: round3(sum.acceptedQty + ledger.acceptedQty),
      heldQty: round3(sum.heldQty + ledger.inFlightQty),
      availableQty: round3(sum.availableQty + ledger.availableQty),
    });
  }

  const months = lastMonths(today, monthCount);
  const monthOf = (iso: string | undefined) =>
    months.find((entry) => entry.key === day(iso).slice(0, 7));
  for (const record of standing) {
    const raisedIn = monthOf(record.docDate);
    if (raisedIn) raisedIn.raised += 1;
    const decidedIn = monthOf(record.decidedDate);
    if (decidedIn) {
      decidedIn.linesAccepted += record.items.filter(
        (item) => item.status === "Accepted" && toNumber(item.acceptedQty) > 0,
      ).length;
    }
  }

  return {
    raised: standing.length,
    drafts: records.filter((record) => record.status === "Draft").length,
    cancelled: records.filter((record) => record.status === "Cancelled").length,
    awaiting: standing.filter((record) => isAwaitingDecision(record.status)).length,
    completed: standing.filter((record) => record.status === "Completed").length,
    oldestWait: waits.length ? Math.max(...waits) : null,
    longWaits: waits.filter((days) => days > LONG_WAIT_DAYS).length,
    totals: addUnitTotals(standing.map((record) => record.totals)),
    lines,
    units: [...units.values()],
    openObservations: standing.reduce((sum, record) => sum + record.openObservationCount, 0),
    months,
  };
}

const numberOf = (doc: SupplyDoc): string => String(doc.docNumber ?? "").trim() || "No number";
const numbered = (docs: readonly SupplyDoc[]): string[] => docs.map(numberOf).sort();

/** A document by its number, for naming it and for opening it. */
export interface SupplyDocName {
  id: string;
  docNumber: string;
}

/**
 * Certificates whose "Valid until" has passed with something on them still to be dispatched.
 *
 * What has gone is taken to have gone on the oldest certificate first, so one that was used up
 * before a later one was raised is not called lapsed because the later one still has a balance.
 */
export function lapsedClearances(
  clearances: Pick<SupplyStageRecords, "docs" | "items">,
  dispatches: Pick<SupplyStageRecords, "ledgers">,
  today: string,
): SupplyDocName[] {
  const docById = new Map(clearances.docs.map((doc) => [doc.id, doc]));
  const byLine = new Map<string, Array<{ doc: SupplyDoc; since: string; qty: number }>>();
  for (const item of clearances.items) {
    const doc = docById.get(item.docId);
    const qty = toNumber(item.acceptedQty);
    if (!doc || doc.status === "Draft" || doc.status === "Cancelled") continue;
    if (item.status !== "Accepted" || qty <= 0) continue;
    const key = supplyPoLineKey(item.poId, item.poLineId);
    const since = day(doc.decidedDate) || day(doc.docDate);
    byLine.set(key, [...(byLine.get(key) ?? []), { doc, since, qty }]);
  }

  const lapsed = new Set<SupplyDoc>();
  for (const [key, cleared] of byLine) {
    const ledger = dispatches.ledgers.get(key);
    let used = ledger ? ledger.acceptedQty + ledger.inFlightQty : 0;
    for (const { doc, qty } of cleared.sort((a, b) => a.since.localeCompare(b.since))) {
      const left = qty - Math.min(qty, used);
      used = Math.max(0, used - qty);
      const validUntil = day(supplyMetaValue(doc, "validUntil"));
      if (left > EPSILON && validUntil && validUntil < today) lapsed.add(doc);
    }
  }
  return [...lapsed]
    .map((doc) => ({ id: doc.id, docNumber: numberOf(doc) }))
    .sort((a, b) => a.docNumber.localeCompare(b.docNumber, "en", { numeric: true }));
}

/** Dispatch instructions still to go after the date they were to go by. */
export const overdueDispatches = (docs: readonly SupplyDoc[], today: string): string[] =>
  numbered(
    docs.filter((doc) => {
      const by = day(supplyMetaValue(doc, "dispatchBy"));
      return isAwaitingDecision(doc.status) && by !== "" && by < today;
    }),
  );
