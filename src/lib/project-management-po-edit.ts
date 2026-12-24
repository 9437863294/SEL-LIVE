/**
 * A stored draft order while it is being changed: its lines as the form holds them and how far each
 * may go, the same lines as they are stored again, and what that gives back to the RFQs or takes
 * from them.
 *
 * Pure (no Firebase, no React) so the rules stay unit-testable. The form, its checks and its
 * arithmetic are the new order's own (`project-management-po-form.ts`).
 */

import {
  EMPTY_PO_LINE,
  boqLineId,
  buildPoItems,
  exactRate,
  indentLineId,
  isBlankPoLine,
  poLineAmount,
  poRfqAwards,
  rfqLineId,
  type PoFormLine,
  type PoIndentItem,
  type PoRfqAward,
} from "./project-management-po-form.ts";
import { poSources } from "./project-management-po-record.ts";
import { rfqItemKey, rfqLinesOf } from "./project-management-po-release.ts";
import {
  indentOfferKey,
  quoteOf,
  type PoIndentSource,
  type PoRfqSource,
} from "./project-management-po-sources.ts";
import { ensurePoLineIds, resolvePoLineId, type PurchaseOrder, type PurchaseOrderItem } from "./purchase-orders.ts";
import { formatQuantity, toNumber } from "./quantity-format.ts";
import type { RfqItem } from "./rfq.ts";

const tidy = (value: unknown): string => String(value ?? "").trim();
const round3 = (value: number): number => Math.round(value * 1000) / 1000 || 0;
const paise = (value: number): number => Math.round(value * 100);

/* ── the lines as the form holds them ───────────────────────────────────────────────────────── */

/** A figure put back into its box; nothing for none, so that it reads as still to fill in. */
const figureText = (value: unknown): string => {
  const figure = toNumber(value);
  return figure ? String(figure) : "";
};

/**
 * How far a line from an RFQ may go: the quantity and rate the RFQ awarded to this order. An award
 * keeps its rate and its amount, so the quantity is the RFQ's own unless the amount says that
 * another one was ordered. What the line has now is always within it.
 */
function awardedAtMost(
  line: { qty: number; rate: number },
  award: RfqItem | undefined,
  quotedRate: number,
): Pick<PoFormLine, "maxQty" | "maxRate"> {
  const asked = toNumber(award?.qty);
  const rate = toNumber(award?.awardedRate);
  const amount = toNumber(award?.awardedAmount);
  const qty = rate > 0 && paise(asked * rate) !== paise(amount) ? round3(amount / rate) : asked;
  const maxRate = Math.max(rate > 0 ? rate : quotedRate, line.rate);
  // An item that was ordered before anybody gave it a rate has none to be held to.
  return { maxQty: Math.max(qty, line.qty), ...(maxRate > 0 ? { maxRate } : {}) };
}

const isSameIndentItem = (item: PurchaseOrderItem, line: PoIndentItem): boolean => {
  const boqItemId = tidy(item.boqItemId);
  if (boqItemId || tidy(line.boqItemId)) return boqItemId === tidy(line.boqItemId);
  return tidy(item.description).toLowerCase() === tidy(line.description).toLowerCase();
};

/**
 * The lines of a stored order. Each has the id its item has in the lists items are added from, so
 * the lists can tell what is on the order already; the second line for one item gets its own.
 */
export function linesOfPo(
  po: PurchaseOrder,
  { rfqs, indents }: { rfqs: readonly PoRfqSource[]; indents: readonly PoIndentSource[] },
): PoFormLine[] {
  const rfqIds = new Map(rfqLinesOf(po).map((line) => [line.lineId, line.rfqId]));
  const rfqNumbers = new Map(poSources(po).rfqs.map((rfq) => [rfq.id, rfq.number]));
  const taken = new Set<string>();
  const idFor = (id: string, poLineId: string): string => {
    const own = taken.has(id) ? `${id}#${poLineId}` : id;
    taken.add(own);
    return own;
  };

  return (po.items ?? []).map((item, index): PoFormLine => {
    const poLineId = resolvePoLineId(item, index);
    const line: PoFormLine = {
      ...EMPTY_PO_LINE,
      poLineId,
      description: tidy(item.description),
      unit: tidy(item.unit),
      qty: figureText(item.qty),
      rate: figureText(item.rate),
      boqItemId: tidy(item.boqItemId),
      indentId: tidy(item.sourceIndentId),
      indentNumber: tidy(item.sourceIndentNumber),
    };

    const rfqId = rfqIds.get(poLineId);
    if (rfqId) {
      const rfqItemId = tidy(item.rfqItemId);
      const rfq = rfqs.find((entry) => entry.id === rfqId);
      const rfqItem = rfq?.items?.find((entry) => entry.rfqItemId === rfqItemId);
      const quote = rfq ? quoteOf(rfq, po.vendorId) : null;
      const quotedRate = toNumber(quote?.items?.find((entry) => entry.rfqItemId === rfqItemId)?.rate);
      return {
        ...line,
        id: idFor(rfqLineId(rfqId, rfqItemId), poLineId),
        source: "rfq",
        sourceNumber: tidy(item.sourceRfqNumber) || (rfqNumbers.get(rfqId) ?? ""),
        boqSlNo: tidy(rfqItem?.boqSlNo),
        askedQty: rfqItem ? toNumber(rfqItem.qty) : item.indentQty === undefined ? null : toNumber(item.indentQty),
        quotedRate: quotedRate || null,
        rfqId,
        rfqItemId,
        ...awardedAtMost(
          { qty: toNumber(item.qty), rate: toNumber(item.rate) },
          rfqItem?.poId === po.id ? rfqItem : undefined,
          quotedRate,
        ),
      };
    }

    if (line.indentId) {
      const matches = (indents.find((entry) => entry.id === line.indentId)?.items ?? [])
        .map((entry, place) => ({ entry, id: indentLineId(line.indentId, indentOfferKey(entry, place)) }))
        .filter(({ entry }) => isSameIndentItem(item, entry));
      const match = matches.find(({ id }) => !taken.has(id)) ?? matches[0];
      return {
        ...line,
        id: idFor(match?.id ?? indentLineId(line.indentId, line.boqItemId || line.description.toLowerCase()), poLineId),
        source: "indent",
        sourceNumber: line.indentNumber,
        boqSlNo: tidy(match?.entry.boqSlNo),
        askedQty: toNumber(match ? match.entry.requestedQty : item.indentQty),
      };
    }

    if (line.boqItemId) return { ...line, id: idFor(boqLineId(line.boqItemId), poLineId), source: "boq" };
    return { ...line, id: `manual:${poLineId}` };
  });
}

/* ── the lines as they are stored again ─────────────────────────────────────────────────────── */

/**
 * The items of a changed order. A line that stayed keeps everything it had, its id above all, and
 * takes the quantity and rate that were typed; one whose figures were left alone keeps its amount
 * to the paisa.
 */
export function editedPoItems(
  po: Pick<PurchaseOrder, "items">,
  lines: readonly PoFormLine[],
  boqQty: ReadonlyMap<string, number>,
): PurchaseOrderItem[] {
  const stored = new Map((po.items ?? []).map((item, index) => [resolvePoLineId(item, index), item]));
  const items = lines
    .filter((line) => !isBlankPoLine(line))
    .flatMap((line) => {
      const before = line.poLineId ? stored.get(line.poLineId) : undefined;
      if (!before) return buildPoItems([line], boqQty);
      const qty = toNumber(line.qty);
      const rate = toNumber(line.rate);
      const isSame = qty === toNumber(before.qty) && rate === toNumber(before.rate);
      return [
        {
          ...before,
          ...(line.source === "manual" ? { description: line.description.trim(), unit: line.unit.trim() } : {}),
          // The first orders made from an RFQ name it on the order only, which another RFQ would blur.
          ...(line.source === "rfq" ? { sourceRfqId: line.rfqId, sourceRfqNumber: line.sourceNumber } : {}),
          qty,
          rate,
          amount: isSame ? toNumber(before.amount) : poLineAmount(line),
        },
      ];
    });
  return ensurePoLineIds(items);
}

/* ── the RFQs behind it ─────────────────────────────────────────────────────────────────────── */

/** What changing an order does to one RFQ. */
export interface PoRfqMove {
  rfqId: string;
  /** Items the order let go of, by `rfqItemId`: they can be ordered again. */
  released: Set<string>;
  /** Items it has taken on. */
  awards: PoRfqAward[];
}

/** The RFQs a change touches. An item that stays on the order is not touched, whatever its figures. */
export function poRfqMoves(
  before: Pick<PurchaseOrder, "items" | "sourceRfqIds" | "sourceRfqNumbers">,
  items: readonly PurchaseOrderItem[],
  vendor: { id: string; vendorName: string },
): PoRfqMove[] {
  const held = rfqLinesOf(before);
  const heldKeys = new Set(held.map((line) => rfqItemKey(line.rfqId, line.rfqItemId)));
  const awards = poRfqAwards(items, vendor);
  const keptKeys = new Set(
    [...awards].flatMap(([rfqId, list]) => list.map((award) => rfqItemKey(rfqId, award.rfqItemId))),
  );

  const moves = new Map<string, PoRfqMove>();
  const moveOf = (rfqId: string): PoRfqMove => {
    const move = moves.get(rfqId) ?? { rfqId, released: new Set<string>(), awards: [] };
    moves.set(rfqId, move);
    return move;
  };
  for (const line of held) {
    if (!keptKeys.has(rfqItemKey(line.rfqId, line.rfqItemId))) moveOf(line.rfqId).released.add(line.rfqItemId);
  }
  for (const [rfqId, list] of awards) {
    for (const award of list) {
      if (!heldKeys.has(rfqItemKey(rfqId, award.rfqItemId))) moveOf(rfqId).awards.push(award);
    }
  }
  return [...moves.values()];
}

/* ── the history ────────────────────────────────────────────────────────────────────────────── */

const lineText = (item: PurchaseOrderItem): string =>
  `${`${formatQuantity(toNumber(item.qty))} ${tidy(item.unit)}`.trim()} at ${exactRate(toNumber(item.rate))}`;

function lineName(item: PurchaseOrderItem, index: number): string {
  const name = tidy(item.description).replace(/\s+/g, " ") || "without a description";
  return `Item ${index + 1}, ${name.length > 60 ? `${name.slice(0, 59).trimEnd()}…` : name}`;
}

/** The lines that differ, as the order's history shows a change: one entry each, before and after. */
export function poLineChanges(
  before: readonly PurchaseOrderItem[],
  after: readonly PurchaseOrderItem[],
): Record<string, { from: string | null; to: string | null }> {
  const old = new Map(before.map((item, index) => [resolvePoLineId(item, index), { item, index }]));
  const changes: Record<string, { from: string | null; to: string | null }> = {};
  const kept = new Set<string>();
  after.forEach((item, index) => {
    const id = resolvePoLineId(item, index);
    const was = old.get(id)?.item;
    if (!was) {
      changes[`${lineName(item, index)} (added)`] = { from: null, to: lineText(item) };
      return;
    }
    kept.add(id);
    const isRenamed = tidy(was.description) !== tidy(item.description);
    if (!isRenamed && lineText(was) === lineText(item)) return;
    changes[lineName(item, index)] = isRenamed
      ? { from: `${tidy(was.description)}, ${lineText(was)}`, to: `${tidy(item.description)}, ${lineText(item)}` }
      : { from: lineText(was), to: lineText(item) };
  });
  for (const [id, { item, index }] of old) {
    if (!kept.has(id)) changes[`${lineName(item, index)} (taken off)`] = { from: lineText(item), to: null };
  }
  return changes;
}
