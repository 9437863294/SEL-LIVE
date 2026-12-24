/**
 * One row for each line of a placed order, with what every gate has done to it: what the Supply hub
 * and the Supply reports are worked out from.
 *
 * Pure, so the join can be tested without Firestore; `project-management-supply-lines.ts` reads the
 * registers and hands them over. The quantities are the ledgers' own (`buildPoLineLedger`,
 * `buildInspectionLedger`, `buildSupplyLedger`), the ones the working screens show. What this adds is
 * when things happened, which a ledger does not carry.
 *
 * A gate whose register could not be read is left out of the input, and each line then simply has
 * nothing for it. That looks the same as a gate nobody has used yet, so whoever reads the registers
 * has to say which ones are missing.
 */

import {
  buildInspectionLedger,
  type InspectionCall,
  type InspectionCallItem,
} from "./project-management-inspection-quantity.ts";
import {
  buildPoLineLedger,
  type McHeader,
  type McItem,
} from "./project-management-mc-quantity.ts";
import type {
  SupplyChainGate,
  SupplyChainLine,
  SupplyPipelineStage,
} from "./project-management-supply-analytics.ts";
import {
  SUPPLY_LEDGER_STAGES,
  buildSupplyLedger,
  settleSupplyDocs,
  supplyPoLineKey,
  type SupplyDoc,
  type SupplyDocItem,
  type SupplyLedgerStage,
} from "./project-management-supply-ledger.ts";
import { resolvePoLineId, type PurchaseOrder } from "./purchase-orders.ts";
import { toNumber } from "./quantity-format.ts";
import { isInspectionRequired } from "./supply-gates.ts";

/** A figure of the pipeline: the BOQ, the indents, or one of the gates an order line passes. */
export type SupplyFigure = SupplyPipelineStage["key"];

/** The registers by the name their screens carry, in the order of the pipeline. */
const REGISTERS: ReadonlyArray<{ figure: SupplyFigure; name: string; needs?: SupplyFigure }> = [
  { figure: "boq", name: "the BOQ" },
  // An indent is valued at the BOQ's rate, and every gate is counted on the lines of the orders.
  { figure: "indent", name: "the indents", needs: "boq" },
  { figure: "ordered", name: "the purchase orders" },
  { figure: "mc", name: "the manufacturing clearances", needs: "ordered" },
  { figure: "inspection", name: "the inspections", needs: "ordered" },
  { figure: "mdcc", name: "the MDCCs", needs: "ordered" },
  { figure: "di", name: "the dispatch instructions", needs: "ordered" },
  { figure: "grn", name: "the GRNs", needs: "ordered" },
  { figure: "mvac", name: "the MVACs", needs: "ordered" },
];

/**
 * "The indents and the MVACs", for saying what could not be read. A figure that is missing only
 * because the register it is counted on is missing is not named as well.
 */
export function unreadRegisterNames(unread: ReadonlySet<SupplyFigure>): string {
  const names = REGISTERS.filter(
    ({ figure, needs }) => unread.has(figure) && !(needs && unread.has(needs)),
  ).map(({ name }) => name);
  const last = names.pop() ?? "";
  const list = names.length ? `${names.join(", ")} and ${last}` : last;
  return list.charAt(0).toUpperCase() + list.slice(1);
}

/** A BOQ or indent row as it is stored, under whichever column names its import used. */
export type SupplyRecord = Record<string, unknown>;

export interface SupplyChainRecords {
  purchaseOrders: readonly PurchaseOrder[];
  boqItems: readonly SupplyRecord[];
  mc?: { headers: readonly McHeader[]; items: readonly McItem[] };
  inspection?: { headers: readonly InspectionCall[]; items: readonly InspectionCallItem[] };
  stages?: Partial<
    Record<SupplyLedgerStage, { headers: readonly SupplyDoc[]; items: readonly SupplyDocItem[] }>
  >;
}

/** An order counts once it is placed: a draft is not one yet, and a cancelled one never will be. */
const PLACED = new Set(["Issued", "Received"]);

const byId = <T extends { id: string }>(headers: readonly T[] = []): Map<string, T> =>
  new Map(headers.map((header) => [header.id, header]));

/** Each order line's own items, so a line is not looked for among everybody else's. */
function byLine<T extends { poId: string; poLineId: string }>(items: readonly T[] = []): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const item of items) {
    const key = supplyPoLineKey(item.poId, item.poLineId);
    const own = grouped.get(key);
    if (own) own.push(item);
    else grouped.set(key, [item]);
  }
  return grouped;
}

/** The earliest date noted against each gate of each line. */
function earliestDates() {
  const dates = new Map<string, Partial<Record<SupplyChainGate, string>>>();
  return {
    note(key: string, gate: SupplyChainGate, date?: string) {
      if (!date) return;
      const line = dates.get(key) ?? {};
      const known = line[gate];
      if (!known || date < known) line[gate] = date;
      dates.set(key, line);
    },
    of: (key: string) => dates.get(key),
  };
}

export function buildSupplyChainLines({
  purchaseOrders,
  boqItems,
  mc,
  inspection,
  stages = {},
}: SupplyChainRecords): SupplyChainLine[] {
  const firstAccepted = earliestDates();
  const oldestOpen = earliestDates();
  const count = (counts: Map<string, number>, key: string, more: number) => {
    if (more) counts.set(key, (counts.get(key) ?? 0) + more);
  };
  const blockingByLine = new Map<string, number>();
  const shortByLine = new Map<string, number>();
  const damagedByLine = new Map<string, number>();

  /* ---- when each gate first passed something, and since when something has waited there ---- */

  // Only what is out for a decision is waiting on somebody: a draft has not been sent to anyone, and
  // a line that was turned down has been decided. The ledgers read the same statuses the same way.
  const mcHeaders = byId(mc?.headers);
  for (const item of mc?.items ?? []) {
    const header = mcHeaders.get(item.mcId);
    if (!header || header.status === "Cancelled" || header.status === "Rejected") continue;
    const key = supplyPoLineKey(item.poId, item.poLineId);
    if (item.status === "Approved") firstAccepted.note(key, "mc", header.mcDate);
    else if (header.status !== "Draft" && (item.status === "Pending" || item.status === "Returned")) {
      oldestOpen.note(key, "mc", header.mcDate);
    }
  }

  const calls = byId(inspection?.headers);
  for (const item of inspection?.items ?? []) {
    const call = calls.get(item.callId);
    if (!call || call.status === "Cancelled") continue;
    const key = supplyPoLineKey(item.poId, item.poLineId);
    if (item.status === "Passed" || item.status === "Passed with Punch Items") {
      firstAccepted.note(key, "inspection", call.inspectionDate || call.callDate);
    } else if (call.status !== "Draft" && item.status === "Pending") {
      oldestOpen.note(key, "inspection", call.callDate);
    }
  }

  const docsByStage = new Map<SupplyLedgerStage, Map<string, SupplyDoc>>();
  const itemsByStage = new Map<SupplyLedgerStage, Map<string, SupplyDocItem[]>>();
  for (const stage of SUPPLY_LEDGER_STAGES) {
    const records = stages[stage];
    if (!records) continue;
    const docs = byId(settleSupplyDocs(records.headers, records.items));
    docsByStage.set(stage, docs);
    itemsByStage.set(stage, byLine(records.items));
    for (const item of records.items) {
      const doc = docs.get(item.docId);
      if (!doc || doc.status === "Cancelled" || item.status === "Cancelled") continue;
      const key = supplyPoLineKey(item.poId, item.poLineId);
      if (item.status === "Accepted") {
        firstAccepted.note(key, stage, doc.decidedDate || doc.docDate);
      } else if (item.status === "Pending" && doc.status !== "Draft") {
        oldestOpen.note(key, stage, doc.docDate);
      }
      if (stage === "grn") {
        count(shortByLine, key, toNumber(item.shortQty));
        count(damagedByLine, key, toNumber(item.damagedQty));
      }
      count(
        blockingByLine,
        key,
        (item.observations ?? []).filter(
          (observation) =>
            !observation.closed &&
            (observation.severity === "Critical" || observation.severity === "Major"),
        ).length,
      );
    }
  }

  /* ---- one row for each order line ---- */

  const boqById = new Map(boqItems.map((item) => [String(item.id ?? ""), item]));
  const mcItems = byLine(mc?.items);
  const callItems = byLine(inspection?.items);
  const lines: SupplyChainLine[] = [];

  for (const po of purchaseOrders) {
    if (!PLACED.has(String(po.status ?? ""))) continue;
    (po.items ?? []).forEach((item, index) => {
      const poLineId = resolvePoLineId(item, index);
      const key = supplyPoLineKey(po.id, poLineId);
      const orderedQty = toNumber(item.qty);
      const cancelledQty = toNumber(item.cancelledQty);
      const boqItem = item.boqItemId ? boqById.get(item.boqItemId) : undefined;
      const accepted: Partial<Record<SupplyChainGate, number>> = {};
      const inFlight: Partial<Record<SupplyChainGate, number>> = {};
      const rejected: Partial<Record<SupplyChainGate, number>> = {};

      // A line ordered at nothing has nothing to clear, so no gate has a figure for it.
      if (orderedQty > 0) {
        // What a gate may still take is not asked here, so the ledgers are not told what the gate
        // above handed down: what they accepted, hold and turned down does not depend on it.
        const line = {
          poId: po.id,
          poNumber: po.poNumber,
          poLineId,
          itemDescription: item.description,
          unit: item.unit ?? "",
          orderedQty,
        };
        if (mc) {
          const ledger = buildPoLineLedger({ ...line, cancelledQty }, mcItems.get(key) ?? [], mcHeaders);
          accepted.mc = ledger.approvedQty;
          inFlight.mc = ledger.reservedQty;
        }
        if (inspection) {
          const ledger = buildInspectionLedger({ ...line, mcApprovedQty: 0 }, callItems.get(key) ?? [], calls);
          accepted.inspection = ledger.acceptedQty;
          inFlight.inspection = ledger.offeredPendingQty;
          rejected.inspection = ledger.rejectedQty;
        }
        for (const [stage, docs] of docsByStage) {
          const own = itemsByStage.get(stage)?.get(key) ?? [];
          const ledger = buildSupplyLedger(stage, { ...line, upstreamQty: 0 }, own, docs);
          accepted[stage] = ledger.acceptedQty;
          inFlight[stage] = ledger.inFlightQty;
          rejected[stage] = ledger.rejectedQty;
        }
      }

      lines.push({
        poId: po.id,
        poNumber: po.poNumber,
        poLineId,
        boqItemId: item.boqItemId,
        boqSlNo: boqItem ? String(boqItem["BOQ SL No"] ?? boqItem["SL. No."] ?? "") : undefined,
        directPath: boqItem ? !isInspectionRequired(boqItem["Inspection Required"]) : false,
        itemDescription: item.description,
        unit: item.unit,
        vendorId: po.vendorId,
        vendorName: po.vendorName,
        rate: toNumber(item.rate),
        orderedQty,
        cancelledQty,
        acceptedQtyByGate: accepted,
        inFlightQtyByGate: inFlight,
        rejectedQtyByGate: rejected,
        firstAcceptedDateByGate: firstAccepted.of(key),
        oldestOpenDateByGate: oldestOpen.of(key),
        poDate: po.poDate,
        poEndDate: po.endDate,
        blockingObservationCount: blockingByLine.get(key) ?? 0,
        shortQty: shortByLine.get(key) ?? 0,
        damagedQty: damagedByLine.get(key) ?? 0,
      });
    });
  }

  return lines;
}
