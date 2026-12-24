/**
 * What an order comes to beyond its items: the discount, the charges on top, GST, and the total the
 * vendor is paid. And how much of a quote's lump sums goes on an order made from it.
 *
 * `totalAmount` stays what it always was, the items added up, because commitments, costing and every
 * report read that. The rest is worked out here each time it is shown, from one calculation.
 *
 * The field names are the ones a vendor's quote uses, so an award carries them over as they are.
 * Pure (no Firebase, no React) so the arithmetic stays unit-testable.
 */

import type { PurchaseOrder } from "./purchase-orders.ts";
import { formatQuantity, toNumber } from "./quantity-format.ts";
import type { RfqQuote } from "./rfq.ts";

/**
 * To the paisa, half a paisa up. The first rounding takes off the crumb that multiplying fractions
 * leaves: 1.005 × 100 is 100.49999999999999 to a computer.
 */
export const toPaisa = (value: number): number => Math.round(Number((value * 100).toFixed(4))) / 100 || 0;

/* ── what the vendor is paid ────────────────────────────────────────────────────────────────── */

/** In the order they are worked out: the discount is taken off, the others are added. */
export const PO_AMOUNT_FIELDS = [
  "discountAmount",
  "packingForwardingAmount",
  "freightAmount",
  "insuranceAmount",
] as const;
export type PoAmountField = (typeof PO_AMOUNT_FIELDS)[number];

const AMOUNT_LABELS: Record<PoAmountField, string> = {
  discountAmount: "Less discount",
  packingForwardingAmount: "Packing and forwarding",
  freightAmount: "Freight",
  insuranceAmount: "Insurance",
};

export interface PoValue {
  /** The items added up: the order's `totalAmount`. */
  basic: number;
  amounts: Record<PoAmountField, number>;
  /** Basic less the discount plus the charges: what GST is worked out on. */
  taxable: number;
  /** Null when the order does not say. 0 is an answer: nothing is added for GST. */
  gstPct: number | null;
  gst: number;
  payable: number;
  /** Anything beyond the basic value is on record. An order from before these fields has nothing. */
  hasTerms: boolean;
}

export type PoMoney = Pick<PurchaseOrder, "totalAmount" | PoAmountField | "gstPct">;

export function poValue(po: PoMoney): PoValue {
  const amounts = Object.fromEntries(
    PO_AMOUNT_FIELDS.map((field) => [field, toPaisa(toNumber(po[field]))]),
  ) as Record<PoAmountField, number>;
  const basic = toPaisa(toNumber(po.totalAmount));
  const charges = amounts.packingForwardingAmount + amounts.freightAmount + amounts.insuranceAmount;
  const taxable = Math.max(0, toPaisa(basic - amounts.discountAmount + charges));
  const gstPct = po.gstPct === null || po.gstPct === undefined ? null : toNumber(po.gstPct);
  const gst = toPaisa((taxable * (gstPct ?? 0)) / 100);
  return {
    basic,
    amounts,
    taxable,
    gstPct,
    gst,
    payable: toPaisa(taxable + gst),
    hasTerms: gstPct !== null || PO_AMOUNT_FIELDS.some((field) => amounts[field] !== 0),
  };
}

/** What the last figure is called. Without GST on record, nobody can say it is all there is to pay. */
export const payableLabel = (gstPct: number | null | undefined): string =>
  gstPct === null || gstPct === undefined ? "Total, GST not stated" : "Total payable";

export interface PoValueRow {
  key: string;
  label: string;
  /** Below zero for the discount. */
  amount: number;
  /** `sum` is a total on the way, `total` the last one. */
  kind: "part" | "sum" | "total";
}

/** How the total is made up, line by line, what is nothing left out. Empty when there is only the basic value. */
export function poValueRows(value: PoValue, totalLabel = payableLabel(value.gstPct)): PoValueRow[] {
  if (!value.hasTerms) return [];
  const parts = PO_AMOUNT_FIELDS.filter((field) => value.amounts[field] !== 0).map((field): PoValueRow => ({
    key: field,
    label: AMOUNT_LABELS[field],
    amount: field === "discountAmount" ? -value.amounts[field] : value.amounts[field],
    kind: "part",
  }));
  const hasGst = value.gstPct !== null;
  return [
    { key: "basic", label: "Basic value", amount: value.basic, kind: "sum" },
    ...parts,
    // Said only where it is neither the line above it nor the total under it.
    ...(parts.length && hasGst
      ? [{ key: "taxable", label: "Taxable value", amount: value.taxable, kind: "sum" as const }]
      : []),
    ...(hasGst
      ? [{ key: "gst", label: `GST ${formatQuantity(value.gstPct ?? 0)}%`, amount: value.gst, kind: "part" as const }]
      : []),
    { key: "payable", label: totalLabel, amount: value.payable, kind: "total" },
  ];
}

/* ── what a quote brings along ──────────────────────────────────────────────────────────────── */

/** The terms of a quote an order can hold. One the vendor did not give is left out. */
export type PoQuotedTerms = Partial<Record<PoAmountField | "gstPct", number>> & {
  paymentTerms?: string;
  deliveryTime?: string;
};

type QuoteTerms = Pick<RfqQuote, PoAmountField | "gstPct" | "paymentTerms" | "deliveryTime"> & {
  items?: RfqQuote["items"];
};

/**
 * What of a quote's terms goes on an order for these of its items. The vendor quoted the discount
 * and the charges once, for every item it gave a rate for: an order with all of them has them whole,
 * and one with some has its share by the quoted value of its items, to the paisa. The GST percentage
 * and what was written are the same either way.
 */
export function termsFromQuote(quote: QuoteTerms, rfqItemIds: Iterable<string>): PoQuotedTerms {
  const wanted = new Set(rfqItemIds);
  const quoted = (quote.items ?? []).filter((item) => toNumber(item?.rate) > 0);
  const taken = quoted.filter((item) => wanted.has(item.rfqItemId));
  const valueOf = (items: typeof quoted) => items.reduce((sum, item) => sum + toNumber(item.amount), 0);
  const total = valueOf(quoted);
  const share = taken.length === quoted.length ? 1 : total > 0 ? valueOf(taken) / total : 0;

  const terms: PoQuotedTerms = {};
  for (const field of PO_AMOUNT_FIELDS) {
    const amount = toPaisa(toNumber(quote[field]) * share);
    if (amount > 0) terms[field] = amount;
  }
  // A quote stores 0 for a percentage nobody gave.
  if (toNumber(quote.gstPct) > 0) terms.gstPct = toNumber(quote.gstPct);
  if (quote.paymentTerms?.trim()) terms.paymentTerms = quote.paymentTerms.trim();
  if (quote.deliveryTime?.trim()) terms.deliveryTime = quote.deliveryTime.trim();
  return terms;
}

/** One text when all say the same, else each with its RFQ. */
function saidBy(texts: ReadonlyArray<{ rfqNumber: string; text: string | undefined }>): string {
  const given = texts.filter((entry) => entry.text);
  const different = new Set(given.map((entry) => entry.text));
  return different.size > 1
    ? given.map((entry) => `${entry.rfqNumber}: ${entry.text}`).join("; ")
    : (given[0]?.text ?? "");
}

/**
 * The terms of every quote behind an order together: the amounts added up, and what was written once
 * or, where the quotes differ, each with its RFQ. An order has one GST percentage, so quotes that
 * give different ones leave it to the buyer.
 */
export function termsFromQuotes(
  quotes: ReadonlyArray<{ rfqId: string; rfqNumber: string; quote: QuoteTerms }>,
  lines: ReadonlyArray<{ rfqId: string; rfqItemId: string }>,
): PoQuotedTerms {
  const each = quotes.map(({ rfqId, rfqNumber, quote }) => ({
    rfqNumber,
    terms: termsFromQuote(
      quote,
      lines.filter((line) => line.rfqId === rfqId).map((line) => line.rfqItemId),
    ),
  }));
  const together: PoQuotedTerms = {};
  for (const field of PO_AMOUNT_FIELDS) {
    const amount = toPaisa(each.reduce((sum, { terms }) => sum + (terms[field] ?? 0), 0));
    if (amount) together[field] = amount;
  }
  const rates = new Set(each.flatMap(({ terms }) => terms.gstPct ?? []));
  if (rates.size === 1) together.gstPct = [...rates][0];
  for (const field of ["paymentTerms", "deliveryTime"] as const) {
    const text = saidBy(each.map(({ rfqNumber, terms }) => ({ rfqNumber, text: terms[field] })));
    if (text) together[field] = text;
  }
  return together;
}
