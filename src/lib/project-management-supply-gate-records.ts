/**
 * What each BOQ item's MDCC, dispatch, GRN and MVAC record should say, worked out from the documents.
 *
 * Those records (`mdccRecords`, `dispatchInstructions`, `grns`, `mvacRecords`, one per BOQ item) are
 * the registers the module had before documents. The BOQ item page and register, the project
 * dashboard, the earned value figures and the reports still read them, so every save on a document
 * brings them up to date.
 *
 * A record also goes back: when the only document on an item is cancelled, or its outcome is taken
 * back, the record stops saying what is no longer true. A record somebody typed on the old screens
 * (`source` is not ours) is never touched, whatever the documents say.
 *
 * Pure (no Firebase, no React), so the rules run under `node --test`.
 */

import {
  isDecidedSupplyItem,
  settleSupplyDocs,
  supplyPoLineKey,
  supplyRejectedQtyOf,
  type SupplyDoc,
  type SupplyDocItem,
  type SupplyLedgerStage,
  type SupplyPoLine,
} from "./project-management-supply-ledger.ts";
import { computeDiPath, computeGrnStatus, type PunchItem } from "./supply-gates.ts";

/** Marks a gate record as owned by the document projection rather than the old per-item screen. */
export const SUPPLY_GATE_SOURCE_DOCUMENT = "supplyDocument";

/** The fields beside `status` that belong to the projection. One without a value today is removed. */
const OWNED_FIELDS: Record<SupplyLedgerStage, readonly string[]> = {
  mdcc: ["mdccNumber", "requestedDate", "mdccDate"],
  di: ["path", "diNumber", "issuedOn", "dispatchedOn", "dispatchQty", "dispatchSerials"],
  grn: [
    "grnNumber",
    "receivedDate",
    "receivedQty",
    "acceptedQty",
    "rejectedQty",
    "shortQty",
    "damagedQty",
    "receivedSerials",
  ],
  mvac: [
    "requestedDate",
    "signedOn",
    "clientRepName",
    "qtyAccepted",
    "qtyHeld",
    "outcome",
    "observations",
    "verifiedSerials",
  ],
};

/** What a record says when no document holds or has passed anything for the item. */
const NOTHING_RAISED: Record<SupplyLedgerStage, string> = {
  mdcc: "Pending",
  di: "Pending",
  grn: "Not Received",
  mvac: "Pending",
};

export interface SupplyGateRecordChange {
  boqItemId: string;
  /** Fields to store. */
  set: Record<string, unknown>;
  /** Fields the record still carries and no longer has a value for. */
  remove: string[];
}

export interface SupplyGateRecordInput {
  stage: SupplyLedgerStage;
  poLines: readonly SupplyPoLine[];
  docs: readonly SupplyDoc[];
  items: readonly SupplyDocItem[];
  boqSlNoByBoqItemId: ReadonlyMap<string, string>;
  /** The stage's records as stored, by BOQ item id. */
  existing: ReadonlyMap<string, Record<string, unknown>>;
}

const toNumber = (value: unknown): number => {
  const parsed = typeof value === "number" ? value : Number(String(value ?? "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
};
const round3 = (value: number): number => Math.round(value * 1000) / 1000;
const text = (value: unknown): string => String(value ?? "").trim();

/** One order: a database hands an object's fields back in whatever order it likes. */
const inOneOrder = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(inOneOrder);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, entry]) => [key, inOneOrder(entry)]),
  );
};

const isSame = (a: unknown, b: unknown): boolean =>
  typeof a === "number" && typeof b === "number"
    ? Math.abs(a - b) < 0.0005
    : JSON.stringify(inOneOrder(a)) === JSON.stringify(inOneOrder(b));

interface LiveLine {
  item: SupplyDocItem;
  doc: SupplyDoc;
  directPath: boolean;
}

const sum = (lines: readonly LiveLine[], of: (item: SupplyDocItem) => unknown): number =>
  round3(lines.reduce((total, { item }) => total + toNumber(of(item)), 0));

const byDate = (dateOf: (line: LiveLine) => string) => (a: LiveLine, b: LiveLine) =>
  dateOf(a).localeCompare(dateOf(b)) || text(a.doc.docNumber).localeCompare(text(b.doc.docNumber));

/**
 * The line whose document the record names. Number, dates and order come from this one document, so
 * the record never shows the number of one beside the date of another: the newest that passed
 * something, else the one that has waited longest, else the newest that was turned down.
 */
function leadingLine(lines: readonly LiveLine[]): LiveLine {
  const decidedOn = byDate(({ doc }) => text(doc.decidedDate) || text(doc.docDate));
  const passed = lines.filter(({ item }) => item.status === "Accepted").sort(decidedOn);
  if (passed.length) return passed[passed.length - 1];
  const waiting = lines.filter(({ item }) => item.status === "Pending");
  if (waiting.length) return waiting.sort(byDate(({ doc }) => text(doc.docDate)))[0];
  return [...lines].sort(decidedOn)[lines.length - 1];
}

function wantedRecord(
  stage: SupplyLedgerStage,
  lines: readonly LiveLine[],
): Record<string, unknown> {
  const lead = leadingLine(lines);
  const accepted = sum(lines, (item) => item.acceptedQty);
  const rejected = sum(lines, supplyRejectedQtyOf);
  const isWaiting = lines.some(({ item }) => item.status === "Pending");
  const serials = lines.flatMap(({ item }) => item.serials ?? []);
  const raisedOn = text(lead.doc.docDate);
  const decidedOn = isDecidedSupplyItem(lead.item) ? text(lead.doc.decidedDate) : "";
  /** Nothing passed and nothing waits: everything was turned down, so it has to be raised again. */
  const reached = (passed: string, waiting: string): string =>
    accepted > 0 ? passed : isWaiting ? waiting : NOTHING_RAISED[stage];

  switch (stage) {
    case "mdcc":
      return {
        status: reached("Issued", "Requested"),
        mdccNumber: text(lead.doc.docNumber),
        requestedDate: raisedOn,
        mdccDate: decidedOn,
      };
    case "di":
      return {
        status: reached("Dispatched", "Issued"),
        path: computeDiPath(!lead.directPath),
        diNumber: text(lead.doc.docNumber),
        issuedOn: raisedOn,
        dispatchedOn: decidedOn,
        dispatchQty: accepted,
        dispatchSerials: serials,
      };
    case "grn": {
      const received = sum(lines, (item) => item.presentedQty);
      const short = sum(lines, (item) => item.shortQty);
      const damaged = sum(lines, (item) => item.damagedQty);
      return {
        // Derived, never chosen: see `computeGrnStatus`.
        status: computeGrnStatus(received, rejected, short, damaged),
        grnNumber: text(lead.doc.docNumber),
        receivedDate: decidedOn,
        receivedQty: received,
        acceptedQty: accepted,
        rejectedQty: rejected,
        shortQty: short,
        damagedQty: damaged,
        receivedSerials: serials,
      };
    }
    default: {
      const observations: PunchItem[] = lines.flatMap(({ item }) => item.observations ?? []);
      // A critical observation holds the acceptance outright: `canSignMvac`'s own rule.
      const isHeld = observations.some((entry) => !entry.closed && entry.severity === "Critical");
      return {
        status: isHeld ? "Held" : reached("Signed", "Requested"),
        requestedDate: raisedOn,
        signedOn: decidedOn,
        clientRepName: text(lead.doc.counterparty),
        qtyAccepted: accepted,
        qtyHeld: rejected,
        outcome: isHeld
          ? "Held"
          : accepted > 0
            ? observations.length
              ? "Accepted with Observations"
              : "Accepted"
            : "",
        observations,
        verifiedSerials: serials,
      };
    }
  }
}

const isEmpty = (value: unknown): boolean =>
  value === undefined || value === "" || (Array.isArray(value) && value.length === 0);

/** The records that have to change; one that already says the right thing is not in the list. */
export function supplyGateRecordChanges({
  stage,
  poLines,
  docs,
  items,
  boqSlNoByBoqItemId,
  existing,
}: SupplyGateRecordInput): SupplyGateRecordChange[] {
  const lineByKey = new Map(poLines.map((line) => [supplyPoLineKey(line.poId, line.poLineId), line]));
  const docById = new Map(settleSupplyDocs(docs, items).map((doc) => [doc.id, doc]));

  const byBoqItem = new Map<string, LiveLine[]>();
  /** Items with something on a line of an order that is no longer live: what they say is left alone. */
  const elsewhere = new Set<string>();
  for (const item of items) {
    const doc = docById.get(item.docId);
    if (!doc || doc.status === "Cancelled" || doc.status === "Draft" || item.status === "Cancelled") continue;
    const line = lineByKey.get(supplyPoLineKey(item.poId, item.poLineId));
    if (!line) {
      if (item.boqItemId) elsewhere.add(item.boqItemId);
      continue;
    }
    if (!line.boqItemId) continue;
    const live = { item, doc, directPath: Boolean(line.directPath) };
    const list = byBoqItem.get(line.boqItemId);
    if (list) list.push(live);
    else byBoqItem.set(line.boqItemId, [live]);
  }

  const owned = OWNED_FIELDS[stage];
  const changes: SupplyGateRecordChange[] = [];
  const compare = (boqItemId: string, wanted: Record<string, unknown>) => {
    const stored = existing.get(boqItemId);
    const set = Object.fromEntries(
      Object.entries(wanted).filter(([field, value]) => !owned.includes(field) || !isEmpty(value)),
    );
    // The path is the one the instruction was issued under, whatever the BOQ item says by now.
    if (stored?.path && set.path && stored.diNumber === set.diNumber) set.path = stored.path;
    const remove = stored
      ? owned.filter((field) => stored[field] !== undefined && set[field] === undefined)
      : [];
    const isUpToDate =
      stored && !remove.length && Object.entries(set).every(([field, value]) => isSame(stored[field], value));
    if (!isUpToDate) changes.push({ boqItemId, set, remove });
  };

  for (const [boqItemId, lines] of byBoqItem) {
    const stored = existing.get(boqItemId);
    // Typed on the old screen: its status was chosen by a person, not worked out.
    if (stored && stored.source !== SUPPLY_GATE_SOURCE_DOCUMENT) continue;
    const { item } = leadingLine(lines);
    compare(boqItemId, {
      boqItemId,
      boqSlNo: text(boqSlNoByBoqItemId.get(boqItemId)),
      description: text(item.itemDescription),
      poId: item.poId,
      poNumber: text(item.poNumber),
      source: SUPPLY_GATE_SOURCE_DOCUMENT,
      ...wantedRecord(stage, lines),
    });
  }

  for (const [boqItemId, stored] of existing) {
    if (stored.source !== SUPPLY_GATE_SOURCE_DOCUMENT) continue;
    if (byBoqItem.has(boqItemId) || elsewhere.has(boqItemId)) continue;
    compare(boqItemId, { status: NOTHING_RAISED[stage] });
  }

  return changes;
}
