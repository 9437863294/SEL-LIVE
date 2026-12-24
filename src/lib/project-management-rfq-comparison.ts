/**
 * The vendor comparison of an RFQ: what each vendor quoted for each item, which quote is lowest,
 * what each package comes to, and what a choice of vendors adds up to.
 *
 * Two rules keep the comparison honest. An item a vendor left blank is stored with a rate of 0:
 * that is a missing quote, never the lowest one. And a vendor who priced only some of the items
 * comes to less because it supplies less, so "lowest overall" (L1) is only between the vendors who
 * priced every item.
 *
 * Pure (reads and writes nothing) so these rules stay unit-testable.
 */

import { poValue, termsFromQuote, type PoQuotedTerms, type PoValue } from "./project-management-po-commercial.ts";
import type { AwardGroup } from "./project-management-rfq-awards.ts";
import { itemsWithoutOrder } from "./project-management-rfq-closing.ts";
import type { RfqAwardApproval } from "./project-management-rfq-workflow.ts";
import { toNumber } from "./quantity-format.ts";
import { computeCashOutflow, computeLandedCost, type Rfq, type RfqItem, type RfqQuote } from "./rfq.ts";

export interface ComparisonVendor {
  vendorId: string;
  vendorName: string;
  quote: RfqQuote;
  /** How many of the RFQ's items this vendor gave a rate for. */
  quotedItems: number;
  /** Priced every item, so its total can be ranked against the others. */
  isComplete: boolean;
  /** 1 for the lowest landed cost, 2 for the next…; equal costs share a rank. 0 when not complete. */
  rank: number;
  basicTotal: number;
  landedCost: number;
  cashOutflow: number;
  /** Landed cost over the lowest complete quote; null when not ranked. */
  aboveLowest: number | null;
  /** Landed cost over (or, negative, under) the BOQ value; null when the two do not cover the same items. */
  aboveBoq: number | null;
}

export interface ComparisonCell {
  rate: number;
  amount: number;
  isLowest: boolean;
}

export interface ComparisonLine {
  item: RfqItem;
  /** One per vendor, in the vendors' order; null where that vendor gave no rate. */
  cells: Array<ComparisonCell | null>;
  lowestRate: number | null;
  /** The BOQ's budget rate; null for an item the BOQ does not list or does not price. */
  boqRate: number | null;
}

export interface RfqComparison {
  /** The vendors whose quote is in: ranked ones first, lowest first, then those who priced only part. */
  vendors: ComparisonVendor[];
  /** The vendors still to answer. */
  awaiting: Array<{ vendorId: string; vendorName: string }>;
  lines: ComparisonLine[];
  /** The lowest landed cost among the vendors who priced every item. */
  lowestLandedCost: number | null;
  /** The package at BOQ rates, over the items the BOQ prices. */
  boq: { value: number; pricedItems: number; isComplete: boolean };
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** A quote's rate for an item, or 0 when it gave none. */
export const quotedRate = (quote: Pick<RfqQuote, "items">, rfqItemId: string): number =>
  Math.max(0, toNumber((quote.items ?? []).find((entry) => entry?.rfqItemId === rfqItemId)?.rate));

/** A quote's stored landed cost and cash outflow are used as they are; older quotes have none. */
export function compareQuotes({
  rfq,
  quotes,
  boqRateOf,
}: {
  rfq: Pick<Rfq, "items" | "vendorIds" | "vendorNames">;
  quotes: readonly RfqQuote[];
  boqRateOf: (boqItemId: string) => number;
}): RfqComparison {
  const { items } = rfq;
  const boqRates = items.map((item) => (item.boqItemId ? toNumber(boqRateOf(item.boqItemId)) : 0));
  const pricedItems = boqRates.filter((rate) => rate > 0).length;
  const boq = {
    value: items.reduce((sum, item, index) => sum + item.qty * (boqRates[index] ?? 0), 0),
    pricedItems,
    isComplete: items.length > 0 && pricedItems === items.length,
  };

  const received = quotes
    .filter((quote) => quote.status === "Received")
    .map((quote) => {
      const quotedItems = items.filter((item) => quotedRate(quote, item.rfqItemId) > 0).length;
      const landedCost = quote.landedCost ?? computeLandedCost(quote);
      return {
        vendorId: quote.vendorId,
        vendorName: quote.vendorName || "Vendor",
        quote,
        quotedItems,
        isComplete: items.length > 0 && quotedItems === items.length,
        basicTotal: toNumber(quote.totalAmount),
        landedCost,
        cashOutflow: quote.cashOutflowInclGst ?? computeCashOutflow(landedCost, quote.gstPct ?? 0),
      };
    });

  const complete = received.filter((vendor) => vendor.isComplete);
  const costs = [...new Set(complete.map((vendor) => vendor.landedCost))].sort((left, right) => left - right);
  const lowestLandedCost = costs[0] ?? null;

  const vendors = received
    .map((vendor): ComparisonVendor => ({
      ...vendor,
      rank: vendor.isComplete ? costs.indexOf(vendor.landedCost) + 1 : 0,
      aboveLowest:
        vendor.isComplete && lowestLandedCost !== null ? round2(vendor.landedCost - lowestLandedCost) : null,
      aboveBoq: vendor.isComplete && boq.isComplete ? round2(vendor.landedCost - boq.value) : null,
    }))
    .sort(
      (left, right) =>
        (left.rank || Infinity) - (right.rank || Infinity) ||
        right.quotedItems - left.quotedItems ||
        left.vendorName.localeCompare(right.vendorName),
    );

  const lines = items.map((item, index): ComparisonLine => {
    const rates = vendors.map((vendor) => quotedRate(vendor.quote, item.rfqItemId));
    const given = rates.filter((rate) => rate > 0);
    const lowestRate = given.length ? Math.min(...given) : null;
    return {
      item,
      lowestRate,
      boqRate: (boqRates[index] ?? 0) > 0 ? (boqRates[index] ?? null) : null,
      cells: rates.map((rate) =>
        rate > 0 ? { rate, amount: round2(rate * item.qty), isLowest: rate === lowestRate } : null,
      ),
    };
  });

  const answered = new Set(vendors.map((vendor) => vendor.vendorId));
  const names = new Map(quotes.map((quote) => [quote.vendorId, quote.vendorName]));
  const invited = rfq.vendorIds.length ? rfq.vendorIds : quotes.map((quote) => quote.vendorId);
  return {
    vendors,
    awaiting: invited
      .map((vendorId, index) => ({
        vendorId,
        vendorName: names.get(vendorId) || rfq.vendorNames[index] || "Vendor",
      }))
      .filter((vendor) => !answered.has(vendor.vendorId)),
    lines,
    lowestLandedCost,
    boq,
  };
}

/* ── Choosing who gets what ─────────────────────────────────────────────────────────────────── */

/** RFQ item id → the vendor chosen for it. */
export type AwardChoices = Readonly<Record<string, string>>;

/** Each open item to its lowest rate; where two vendors tie, to the one better placed overall. */
export function lowestChoices(comparison: RfqComparison): AwardChoices {
  const choices: Record<string, string> = {};
  for (const line of comparison.lines) {
    if (line.item.poId) continue;
    const position = line.cells.findIndex((cell) => cell?.isLowest);
    const vendor = comparison.vendors[position];
    if (vendor) choices[line.item.rfqItemId] = vendor.vendorId;
  }
  return choices;
}

/** Every open item a vendor gave a rate for, to that vendor. */
export function vendorChoices(comparison: RfqComparison, vendorId: string): AwardChoices {
  const position = comparison.vendors.findIndex((vendor) => vendor.vendorId === vendorId);
  const choices: Record<string, string> = {};
  for (const line of comparison.lines) {
    if (!line.item.poId && line.cells[position]) choices[line.item.rfqItemId] = vendorId;
  }
  return choices;
}

/**
 * What the choices come to, one group per vendor: the shape both a direct award and an approval
 * request are made from, so the two can never differ in rate, amount or terms.
 */
export function awardGroups(
  items: readonly RfqItem[],
  quotes: readonly RfqQuote[],
  choices: AwardChoices,
): AwardGroup[] {
  const groups = new Map<string, AwardGroup>();
  for (const item of itemsWithoutOrder(items)) {
    const vendorId = choices[item.rfqItemId];
    const quote = vendorId ? quotes.find((entry) => entry.vendorId === vendorId) : undefined;
    if (!vendorId || !quote) continue;
    const rate = quotedRate(quote, item.rfqItemId);
    // Chosen before the vendor's quote was corrected: there is no price to order it at.
    if (rate <= 0) continue;
    const group = groups.get(vendorId) ?? { vendorId, vendorName: quote.vendorName, items: [] };
    group.items.push({
      rfqItemId: item.rfqItemId,
      description: item.description,
      unit: item.unit,
      qty: item.qty,
      rate,
      amount: round2(rate * item.qty),
      sourceIndentId: item.sourceIndentId,
      sourceIndentNumber: item.sourceIndentNumber,
      boqItemId: item.boqItemId,
    });
    groups.set(vendorId, group);
  }
  return [...groups.values()].map((group) => ({ ...group, terms: quotedTerms(group, quotes) }));
}

type AwardedItems = Pick<AwardGroup, "vendorId"> & { items: ReadonlyArray<{ rfqItemId: string }> };

/** What a vendor's quote brings to an order for these items. Nothing when the quote is gone. */
export function quotedTerms({ vendorId, items }: AwardedItems, quotes: readonly RfqQuote[]): PoQuotedTerms {
  const quote = quotes.find((entry) => entry.vendorId === vendorId);
  return quote
    ? termsFromQuote(
        quote,
        items.map((item) => item.rfqItemId),
      )
    : {};
}

/**
 * The terms the order of an award request will have, and what it comes to with them. A request from
 * before the terms were kept with it takes them from the quote as it is on the day it is approved.
 */
export function awardOutcome(
  award: Pick<RfqAwardApproval, "vendorId" | "items" | "totalAmount" | "quoteTerms">,
  quotes: readonly RfqQuote[] | null,
): { terms: PoQuotedTerms; value: PoValue } {
  const terms = award.quoteTerms ?? quotedTerms(award, quotes ?? []);
  return { terms, value: poValue({ totalAmount: award.totalAmount, ...terms }) };
}

/** An award request against the quotes as they are now, item by item: the like-for-like comparison. */
export interface AwardCheck {
  /** Item id → the lowest rate anybody quoted for it, and who did. */
  lowest: ReadonlyMap<string, { rate: number; vendorNames: string[] }>;
  /** What the award costs over the lowest rate for each of its items, freight and GST aside. */
  extraCost: number;
  /** `extraCost` as a share of the award at those lowest rates. */
  extraPct: number;
  itemsAboveLowest: number;
}

export function checkAward(
  items: ReadonlyArray<{ rfqItemId: string; qty: number; rate: number }>,
  quotes: readonly RfqQuote[],
): AwardCheck {
  const received = quotes.filter((quote) => quote.status === "Received");
  const lowest = new Map<string, { rate: number; vendorNames: string[] }>();
  let extraCost = 0;
  let atLowest = 0;
  let itemsAboveLowest = 0;
  for (const item of items) {
    const rates = received
      .map((quote) => ({ vendorName: quote.vendorName || "Vendor", rate: quotedRate(quote, item.rfqItemId) }))
      .filter((entry) => entry.rate > 0);
    if (!rates.length) continue;
    const rate = Math.min(...rates.map((entry) => entry.rate));
    lowest.set(item.rfqItemId, {
      rate,
      vendorNames: rates.filter((entry) => entry.rate === rate).map((entry) => entry.vendorName),
    });
    atLowest += rate * item.qty;
    if (item.rate > rate) {
      itemsAboveLowest += 1;
      extraCost += (item.rate - rate) * item.qty;
    }
  }
  return {
    lowest,
    extraCost: round2(extraCost),
    extraPct: atLowest > 0 ? (extraCost / atLowest) * 100 : 0,
    itemsAboveLowest,
  };
}
