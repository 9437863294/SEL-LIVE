/**
 * What a purchase order can be made from: the vendor's quoted RFQ items, the lines of approved
 * indents, and the BOQ's supply items. Each comes as the line it would become, with the figures the
 * buyer chooses by.
 *
 * Pure (no Firebase, no React) so the rules stay unit-testable.
 */

import { indentLineKey } from "./project-management-indent-workflow.ts";
import {
  isRfqOpenForOrders,
  lineFromBoq,
  lineFromIndent,
  lineFromRfq,
  orderedFromIndent,
  type PoBoqSource,
  type PoFormLine,
  type PoIndentItem,
  type PoKeptDraft,
} from "./project-management-po-form.ts";
import { toNumber } from "./quantity-format.ts";
import type { RfqItem, RfqQuote, RfqStatus } from "./rfq.ts";

const tidy = (value: unknown): string => String(value ?? "").trim();
const round3 = (value: number): number => Math.round(value * 1000) / 1000 || 0;

export interface PoRfqSource {
  id: string;
  rfqNumber: string;
  status: RfqStatus;
  items: RfqItem[];
  quotes: RfqQuote[];
}

export interface PoIndentSource {
  id: string;
  indentNumber: string;
  items: Array<PoIndentItem & { lineId?: string }>;
}

/** A BOQ item, as far as an order reads it. */
export interface PoBoqItem extends PoBoqSource {
  "ERP SL NO"?: unknown;
  QTY?: unknown;
  "Scope 2"?: unknown;
  MDL?: unknown;
}

/** Something that can be put on the order. */
export interface PoOffer {
  /** The id of the line it becomes, so what is already on the order can be told. */
  id: string;
  line: PoFormLine;
  erpSlNo: string;
  /** Null for something the BOQ does not list. */
  boqQty: number | null;
  /** On approved indents. Worked out for a BOQ item only. */
  indentedQty: number;
  /** On the project's other orders: of the indent line, or of the BOQ item. */
  orderedQty: number;
  /** What the indent line, or the BOQ item, still has to be ordered. Never below zero. */
  leftQty: number;
  budgetPrice: number;
  unitRate: number;
  /** The quote's own last day; empty when it gave none, and for anything but an RFQ item. */
  validUntil: string;
  /** The text a search looks in. */
  search: string;
}

const offer = (line: PoFormLine, rest: Partial<PoOffer>): PoOffer => ({
  id: line.id,
  line,
  erpSlNo: "",
  boqQty: null,
  indentedQty: 0,
  orderedQty: 0,
  leftQty: 0,
  budgetPrice: 0,
  unitRate: 0,
  validUntil: "",
  ...rest,
  search: [rest.erpSlNo, line.sourceNumber, line.indentNumber, line.boqSlNo, line.description]
    .filter(Boolean)
    .join(" ")
    .toLowerCase(),
});

const newestFirst = (a: { number: string }, b: { number: string }): number => b.number.localeCompare(a.number);

/** The vendor's quote for an RFQ, once it is in. */
export const quoteOf = (rfq: PoRfqSource, vendorId: string): RfqQuote | null =>
  rfq.quotes.find((quote) => quote.vendorId === vendorId && quote.status === "Received") ?? null;

/** The items of an RFQ that no order has yet and this quote gives a rate for, with that rate. */
function openItems(rfq: PoRfqSource, quote: RfqQuote): Array<{ item: RfqItem; rate: number }> {
  if (!isRfqOpenForOrders(rfq)) return [];
  const rates = new Map((quote.items ?? []).map((item) => [item.rfqItemId, toNumber(item.rate)]));
  return rfq.items.flatMap((item) => {
    const rate = rates.get(item.rfqItemId) ?? 0;
    return !item.poId && rate > 0 ? [{ item, rate }] : [];
  });
}

/** What the vendor quoted and no order has yet, newest RFQ first. */
export function poRfqOffers(
  rfqs: readonly PoRfqSource[],
  vendorId: string,
  boqQty: ReadonlyMap<string, number>,
): PoOffer[] {
  if (!vendorId) return [];
  return rfqs
    .map((rfq) => ({ rfq, number: tidy(rfq.rfqNumber) }))
    .sort(newestFirst)
    .flatMap(({ rfq }) => {
      const quote = quoteOf(rfq, vendorId);
      if (!quote) return [];
      return openItems(rfq, quote).map(({ item, rate }) =>
        offer(lineFromRfq(rfq, item, rate), {
          boqQty: boqQty.get(tidy(item.boqItemId)) ?? null,
          leftQty: toNumber(item.qty),
          validUntil: tidy(quote.validityDate),
        }),
      );
    });
}

/**
 * The RFQ items a draft held when it was opened to be changed. Nobody else can order them while it
 * does, so one that was taken off can be put back, as the line it was.
 */
export function ownRfqOffers(
  lines: readonly PoFormLine[],
  rfqs: readonly PoRfqSource[],
  vendorId: string,
  boqQty: ReadonlyMap<string, number>,
): PoOffer[] {
  return lines
    .filter((line) => line.source === "rfq")
    .map((line) => {
      const rfq = rfqs.find((entry) => entry.id === line.rfqId);
      return offer(line, {
        boqQty: boqQty.get(line.boqItemId) ?? null,
        leftQty: line.askedQty ?? 0,
        validUntil: tidy(rfq && quoteOf(rfq, vendorId)?.validityDate),
      });
    });
}

/** How many items each vendor has quoted that can still be ordered. */
export function quotedItemCounts(rfqs: readonly PoRfqSource[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const rfq of rfqs) {
    for (const vendorId of new Set(rfq.quotes.map((quote) => quote.vendorId))) {
      const quote = quoteOf(rfq, vendorId);
      const open = quote ? openItems(rfq, quote).length : 0;
      if (open) counts.set(vendorId, (counts.get(vendorId) ?? 0) + open);
    }
  }
  return counts;
}

/** What names a line of an indent among its others. */
export const indentOfferKey = (item: PoIndentItem & { lineId?: string }, index: number): string =>
  indentLineKey({ lineId: item.lineId, boqItemId: item.boqItemId }) || `line${index}`;

/** The lines of the approved indents, newest indent first, with what other orders took of each. */
export function poIndentOffers(
  indents: readonly PoIndentSource[],
  fromIndents: ReadonlyMap<string, number>,
  boqQty: ReadonlyMap<string, number>,
): PoOffer[] {
  return indents
    .map((indent) => ({ indent, number: tidy(indent.indentNumber) }))
    .sort(newestFirst)
    .flatMap(({ indent }) =>
      indent.items.map((item, index) => {
        const orderedQty = orderedFromIndent(fromIndents, indent.id, item);
        return offer(lineFromIndent(indent, indentOfferKey(item, index), item, orderedQty), {
          boqQty: boqQty.get(tidy(item.boqItemId)) ?? null,
          orderedQty,
          leftQty: Math.max(0, round3(toNumber(item.requestedQty) - orderedQty)),
        });
      }),
    );
}

/** Nothing is left of it. An item without a quantity of its own is not "fully" anything. */
export const isFullyOrdered = (entry: Pick<PoOffer, "orderedQty" | "leftQty">): boolean =>
  entry.orderedQty > 0 && entry.leftQty <= 0;

const byNumber = new Intl.Collator("en-IN", { numeric: true });

/** Orders are raised for supply only, so only the BOQ's Scope 2 = Supply items are offered. */
export function poBoqOffers(
  boqItems: readonly PoBoqItem[],
  orderedQty: ReadonlyMap<string, number>,
  indentedQty: ReadonlyMap<string, number>,
): PoOffer[] {
  return boqItems
    .filter((item) => tidy(item["Scope 2"]).toLowerCase() === "supply")
    .map((item) => {
      const boqQty = toNumber(item.QTY);
      const ordered = round3(orderedQty.get(item.id) ?? 0);
      return offer(lineFromBoq(item), {
        erpSlNo: tidy(item["ERP SL NO"]),
        boqQty,
        indentedQty: round3(indentedQty.get(item.id) ?? 0),
        orderedQty: ordered,
        leftQty: Math.max(0, round3(boqQty - ordered)),
        budgetPrice: toNumber(item["Budget Price"]),
        unitRate: toNumber(item["Unit Rate"]),
      });
    })
    .sort((a, b) => byNumber.compare(a.erpSlNo, b.erpSlNo));
}

/** What the approved indents ask for of each BOQ item. */
export function indentedQtyByBoqItem(indents: readonly PoIndentSource[]): Map<string, number> {
  const quantities = new Map<string, number>();
  for (const indent of indents) {
    for (const item of indent.items) {
      const boqItemId = tidy(item.boqItemId);
      if (boqItemId) quantities.set(boqItemId, (quantities.get(boqItemId) ?? 0) + toNumber(item.requestedQty));
    }
  }
  return quantities;
}

/** The BOQ items that need an approved drawing. */
export const drawingBoqItemIds = (boqItems: readonly PoBoqItem[]): Set<string> =>
  new Set(boqItems.filter((item) => tidy(item.MDL).toLowerCase() === "yes").map((item) => item.id));

/** Every word has to be somewhere in the number, the description or the source. */
export function searchOffers(offers: readonly PoOffer[], search: string): readonly PoOffer[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? offers.filter((entry) => words.every((word) => entry.search.includes(word))) : offers;
}

/** The quotes behind the order's RFQ lines, once each, in the order the lines are listed. */
export function quotesOnOrder(
  lines: readonly Pick<PoFormLine, "source" | "rfqId">[],
  rfqs: readonly PoRfqSource[],
  vendorId: string,
): Array<{ rfqId: string; rfqNumber: string; quote: RfqQuote }> {
  const ids = new Set(lines.filter((line) => line.source === "rfq").map((line) => line.rfqId));
  return [...ids].flatMap((rfqId) => {
    const rfq = rfqs.find((entry) => entry.id === rfqId);
    const quote = rfq ? quoteOf(rfq, vendorId) : null;
    return rfq && quote ? [{ rfqId, rfqNumber: tidy(rfq.rfqNumber), quote }] : [];
  });
}

/**
 * A kept draft as it can be continued now. A vendor who is no longer active is cleared, and a line
 * whose source is gone (ordered since, most often) is left out and counted. The rest keep their typed
 * quantity and rate, and take everything else from the source as it stands today.
 */
export function revivePoDraft(
  draft: PoKeptDraft,
  vendorIds: ReadonlySet<string>,
  offered: (vendorId: string) => ReadonlyMap<string, PoFormLine>,
): { draft: PoKeptDraft; dropped: number } {
  const vendorId = vendorIds.has(draft.header.vendorId) ? draft.header.vendorId : "";
  const now = offered(vendorId);
  const lines = draft.lines.flatMap((line) => {
    if (line.source === "manual") return [line];
    const current = now.get(line.id);
    return current ? [{ ...current, qty: line.qty, rate: line.rate }] : [];
  });
  return {
    draft: { ...draft, header: { ...draft.header, vendorId }, lines },
    dropped: draft.lines.length - lines.length,
  };
}
