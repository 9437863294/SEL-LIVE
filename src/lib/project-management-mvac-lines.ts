/**
 * The items a joint acceptance (MVAC) can take: every ordered item, whoever supplied it, with the
 * GRNs that brought it to site and, for one that cannot be chosen, the reason.
 *
 * What is free, and every verdict on a quantity, is the supply ledger's own; this only adds what a
 * certificate across vendors needs. Pure (no Firebase, no React), so it runs under `node --test`.
 */

import { parseQtyInput } from "./project-management-mc-register.ts";
import {
  isMvacLive,
  mvacDate,
  mvacGrnSourcesByLine,
  type MvacGrnDocLike,
  type MvacGrnItemLike,
  type MvacGrnSource,
} from "./project-management-mvac-dashboard.ts";
import {
  supplyPoLineKey,
  type SupplyDoc,
  type SupplyDocItem,
  type SupplyLedger,
  type SupplyPoLine,
} from "./project-management-supply-ledger.ts";
import {
  addUnitTotals,
  checkSupplyLineQty,
  supplyLineChoices,
  type SupplyLineChoice,
  type SupplyUnitTotal,
} from "./project-management-supply-register.ts";
import { toNumber } from "./quantity-format.ts";

/** One ordered item, as the form and its picker show it. `id` is the purchase-order line's key. */
export interface MvacLine extends SupplyLineChoice {
  grns: MvacGrnSource[];
  /** What the picker searches: the item, its BOQ number, its order, its vendor and its GRNs. */
  searchText: string;
}

const byName = (a: string, b: string): number =>
  a.localeCompare(b, "en", { sensitivity: "base", numeric: true });

/** Every ordered item, by name; a person at site looks for the material, not for its order. */
export function mvacLines({
  mvac,
  grn,
  vendorByPoId,
  boqSlNoByBoqItemId,
}: {
  mvac: { poLines: readonly SupplyPoLine[]; ledgers: ReadonlyMap<string, SupplyLedger> };
  grn: { docs: readonly MvacGrnDocLike[]; items: readonly MvacGrnItemLike[] };
  vendorByPoId: ReadonlyMap<string, { vendorId: string; vendorName: string }>;
  boqSlNoByBoqItemId?: ReadonlyMap<string, string>;
}): MvacLine[] {
  const sources = mvacGrnSourcesByLine(grn.items, grn.docs);
  return supplyLineChoices("mvac", mvac, vendorByPoId)
    .map((choice): MvacLine => {
      const grns = sources.get(choice.id) ?? [];
      const boqSlNo = choice.boqItemId ? boqSlNoByBoqItemId?.get(choice.boqItemId) : "";
      return {
        ...choice,
        grns,
        searchText: [
          choice.ledger.itemDescription,
          boqSlNo,
          choice.ledger.poNumber,
          choice.vendorName,
          ...grns.map((entry) => entry.grnNumber),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase(),
      };
    })
    .sort(
      (a, b) =>
        byName(a.ledger.itemDescription, b.ledger.itemDescription) ||
        byName(a.ledger.poNumber, b.ledger.poNumber),
    );
}

export type MvacLineView = "available" | "unavailable" | "all";

export interface MvacLineFilters {
  search: string;
  /** A `vendorKey`, or "" for every vendor. */
  vendorKey: string;
  view: MvacLineView;
}

/** Why an item cannot be ticked now, or "" when it can. */
export const mvacLineRefusal = (line: MvacLine, onForm: ReadonlySet<string>): string =>
  onForm.has(line.id) ? "Already on this certificate." : line.availability.reason;

export function filterMvacLines(
  lines: readonly MvacLine[],
  { search, vendorKey, view }: MvacLineFilters,
  onForm: ReadonlySet<string>,
): MvacLine[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return lines.filter((line) => {
    if (vendorKey && line.vendorKey !== vendorKey) return false;
    if (view !== "all" && Boolean(mvacLineRefusal(line, onForm)) !== (view === "unavailable")) return false;
    return words.every((word) => line.searchText.includes(word));
  });
}

/** An item on the form: which one, and the quantity as it was typed. */
export interface MvacFormRow {
  id: string;
  qty: string;
}

/** What is wrong with one item on the form, or "" when nothing is. */
export function mvacRowProblem(row: MvacFormRow, line: MvacLine | undefined): string {
  if (!line) return "This item is no longer on an issued order. Take it off.";
  if (!row.qty.trim()) return "Enter the quantity, or take this item off.";
  return checkSupplyLineQty("mvac", row.qty, line.ledger) ?? "";
}

/** What the form comes to, one figure for each unit: metres and numbers do not add up to anything. */
export function mvacFormTotals(
  rows: readonly MvacFormRow[],
  lineById: ReadonlyMap<string, MvacLine>,
): SupplyUnitTotal[] {
  return addUnitTotals(
    rows.map((row) => [
      {
        unit: lineById.get(row.id)?.ledger.unit ?? "",
        presentedQty: Math.max(0, parseQtyInput(row.qty) ?? 0),
        acceptedQty: 0,
        notAcceptedQty: 0,
        shortQty: 0,
        damagedQty: 0,
      },
    ]),
  );
}

/**
 * What the certificates before this one accepted of each item, by purchase-order line key: the "up to
 * previous" a printed certificate states. Earlier is by the certificate's own date, then by when it
 * was made; drafts and cancelled certificates accepted nothing.
 */
export function acceptedEarlier(
  certificate: Pick<SupplyDoc, "id" | "docDate" | "createdAt">,
  docs: readonly Pick<SupplyDoc, "id" | "docDate" | "createdAt" | "status">[],
  items: readonly Pick<SupplyDocItem, "docId" | "poId" | "poLineId" | "acceptedQty" | "status">[],
): Map<string, number> {
  const madeAt = (doc: { createdAt?: unknown }) => mvacDate(doc.createdAt)?.getTime() ?? 0;
  const day = String(certificate.docDate ?? "");
  const earlier = new Set(
    docs
      .filter((doc) => {
        if (doc.id === certificate.id || !isMvacLive(doc)) return false;
        const other = String(doc.docDate ?? "");
        return other === day ? madeAt(doc) < madeAt(certificate) : other < day;
      })
      .map((doc) => doc.id),
  );
  const accepted = new Map<string, number>();
  for (const item of items) {
    if (!earlier.has(item.docId) || item.status !== "Accepted") continue;
    const key = supplyPoLineKey(item.poId, item.poLineId);
    const total = (accepted.get(key) ?? 0) + toNumber(item.acceptedQty);
    accepted.set(key, Math.round(total * 1000) / 1000);
  }
  return accepted;
}

/** One line of a printed certificate. */
export interface MvacSheetRow<Item> {
  item: Item;
  earlier: number;
  submitted: number;
  /** Null until it is recorded: the sheet leaves the space blank for a pen. */
  accepted: number | null;
  /** Accepted to date, this certificate included; null with `accepted`. */
  toDate: number | null;
}

export interface MvacSheetTotal {
  unit: string;
  earlier: number;
  submitted: number;
  accepted: number | null;
  toDate: number | null;
}

/** The figures of a printed certificate, and one total for each unit on it. */
export function mvacSheet<
  Item extends Pick<SupplyDocItem, "poId" | "poLineId" | "unit" | "presentedQty" | "acceptedQty" | "status">,
>(
  items: readonly Item[],
  earlier: ReadonlyMap<string, number>,
): { rows: MvacSheetRow<Item>[]; totals: MvacSheetTotal[] } {
  const round = (value: number) => Math.round(value * 1000) / 1000;
  const rows = items.map((item): MvacSheetRow<Item> => {
    const before = earlier.get(supplyPoLineKey(item.poId, item.poLineId)) ?? 0;
    const isRecorded = item.status === "Accepted" || item.status === "Rejected";
    const accepted = isRecorded ? toNumber(item.acceptedQty) : null;
    return {
      item,
      earlier: before,
      submitted: toNumber(item.presentedQty),
      accepted,
      toDate: accepted === null ? null : round(before + accepted),
    };
  });

  const byUnit = new Map<string, MvacSheetTotal>();
  for (const row of rows) {
    const unit = String(row.item.unit ?? "").trim();
    const key = unit.toLowerCase();
    const total = byUnit.get(key) ?? { unit, earlier: 0, submitted: 0, accepted: 0, toDate: 0 };
    total.earlier = round(total.earlier + row.earlier);
    total.submitted = round(total.submitted + row.submitted);
    // One line still open leaves the unit's total open: a part of it is not the total.
    total.accepted = total.accepted === null || row.accepted === null ? null : round(total.accepted + row.accepted);
    total.toDate = total.toDate === null || row.toDate === null ? null : round(total.toDate + row.toDate);
    byUnit.set(key, total);
  }
  return { rows, totals: [...byUnit.values()] };
}
