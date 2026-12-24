/**
 * The lower half of an RFQ comparison, in words: what each quote comes to, what was added to its
 * rates, and on what terms. One wording for the table, the phone's cards and the paper copy.
 *
 * Pure (no Firebase, no React) so the wording is unit-tested.
 */

import { formatIsoDate } from "./iso-date.ts";
import {
  checkAward,
  quotedRate,
  type ComparisonCell,
  type ComparisonLine,
  type ComparisonVendor,
  type RfqComparison,
} from "./project-management-rfq-comparison.ts";
import { formatRupees } from "./project-management-supply-money.ts";
import { toNumber } from "./quantity-format.ts";
import type { RfqQuote } from "./rfq.ts";

export interface TermCell {
  text: string;
  /** `best`: the lowest. `warn`: worth a look. `missing`: the vendor gave nothing here. */
  tone?: "best" | "warn" | "missing";
}

export interface TermRow {
  key: string;
  label: string;
  /** Where the figure comes from, for the tip beside the label. */
  help?: string;
  /** The figure the vendors are ranked on. */
  isMain?: boolean;
  /** Words, set to the left, where a figure is set to the right. */
  isText?: boolean;
  /** One per vendor, in the comparison's order. */
  cells: TermCell[];
}

const NOT_GIVEN: TermCell = { text: "Not given", tone: "missing" };
const NOT_COMPARED: TermCell = { text: "Not compared", tone: "missing" };

const percent = (value: number): string => `${(Math.round(value * 10) / 10).toLocaleString("en-IN")}%`;

const rankedCount = (comparison: RfqComparison): number =>
  comparison.vendors.filter((vendor) => vendor.isComplete).length;

/** Where a vendor stands overall: "L1, lowest", "L2", or how much of the RFQ a part quote covers. */
export function rankLabel(comparison: RfqComparison, vendor: ComparisonVendor): string {
  if (!vendor.isComplete) return `${vendor.quotedItems} of ${comparison.lines.length} items`;
  if (rankedCount(comparison) === 1) return "Only full quote";
  return vendor.rank === 1 ? "L1, lowest" : `L${vendor.rank}`;
}

/** Best placed overall, with somebody to be better than. */
export const isLowestOverall = (comparison: RfqComparison, vendor: ComparisonVendor): boolean =>
  vendor.rank === 1 && rankedCount(comparison) > 1;

/** What stands beside a rate: that it is the lowest, or that there is no other to compare it with. */
export function rateNote(comparison: RfqComparison, line: ComparisonLine, cell: ComparisonCell): string {
  if (comparison.vendors.length < 2 || !cell.isLowest) return "";
  return line.cells.filter(Boolean).length > 1 ? "Lowest" : "Only quote";
}

/** What to look at before these items are awarded to this vendor, against the quotes as they are now. */
export function awardCautions({
  vendorId,
  items,
  quotes,
  today,
}: {
  vendorId: string;
  items: ReadonlyArray<{ rfqItemId: string; qty: number; rate: number }>;
  quotes: readonly RfqQuote[];
  today: string;
}): string[] {
  const { itemsAboveLowest, extraCost, extraPct } = checkAward(items, quotes);
  const quote = quotes.find((entry) => entry.vendorId === vendorId);
  const changed = quote ? items.filter((item) => quotedRate(quote, item.rfqItemId) !== item.rate).length : 0;
  return [
    itemsAboveLowest
      ? `${itemsAboveLowest === 1 ? "1 item is" : `${itemsAboveLowest} items are`} above the lowest rate quoted: ${formatRupees(extraCost)} (${percent(extraPct)}) more in all.`
      : "",
    changed
      ? `The vendor's quote was changed after this was asked for: ${changed === 1 ? "1 item now has" : `${changed} items now have`} another rate.`
      : "",
    quote?.validityDate && quote.validityDate < today
      ? `This quote was valid until ${formatIsoDate(quote.validityDate)}. Check that the rates still hold.`
      : "",
  ].filter(Boolean);
}

export function comparisonTerms(comparison: RfqComparison, today: string): TermRow[] {
  const { vendors, lines, boq, lowestLandedCost } = comparison;
  const row = (
    key: string,
    label: string,
    cell: (vendor: ComparisonVendor) => TermCell,
    more: Omit<Partial<TermRow>, "cells"> = {},
  ): TermRow => ({ key, label, cells: vendors.map(cell), ...more });

  const charge = (amount: unknown): TermCell =>
    toNumber(amount) > 0 ? { text: formatRupees(amount) } : { text: "None added", tone: "missing" };
  const said = (value: string | undefined): TermCell => (value?.trim() ? { text: value.trim() } : NOT_GIVEN);

  return [
    row("quoted", "Items quoted", (vendor) => ({
      text: `${vendor.quotedItems} of ${lines.length}`,
      ...(vendor.isComplete ? {} : { tone: "warn" as const }),
    })),
    row("basic", "Basic total", (vendor) => ({ text: formatRupees(vendor.basicTotal) })),
    row("discount", "Discount", ({ quote }) =>
      toNumber(quote.discountAmount) > 0
        ? { text: `− ${formatRupees(quote.discountAmount)}` }
        : { text: "None", tone: "missing" },
    ),
    row("packing", "Packing and forwarding", ({ quote }) => charge(quote.packingForwardingAmount)),
    row("freight", "Freight", ({ quote }) => charge(quote.freightAmount), {
      help: "What the vendor charges for the whole RFQ on top of its rates. “None added” can also mean that freight is already in the rates, so check the quote itself.",
    }),
    row("insurance", "Insurance", ({ quote }) => charge(quote.insuranceAmount)),
    row(
      "landed",
      "Landed cost, without GST",
      (vendor) =>
        vendor.isComplete
          ? {
              text: formatRupees(vendor.landedCost),
              ...(isLowestOverall(comparison, vendor) ? { tone: "best" as const } : {}),
            }
          : { text: `${formatRupees(vendor.landedCost)} for ${vendor.quotedItems} of ${lines.length} items` },
      {
        isMain: true,
        help: "Basic total less discount, plus packing and forwarding, freight and insurance. GST is left out because it comes back as input credit. Vendors are ranked on this figure, L1 being the lowest; one who did not quote every item is not ranked.",
      },
    ),
    ...(rankedCount(comparison) > 1
      ? [
          row("above", "Above the lowest", ({ aboveLowest }) => {
            if (aboveLowest === null) return NOT_COMPARED;
            if (aboveLowest === 0) return { text: "Lowest", tone: "best" };
            const share = lowestLandedCost ? ` (${percent((aboveLowest / lowestLandedCost) * 100)})` : "";
            return { text: `${formatRupees(aboveLowest)}${share}` };
          }),
        ]
      : []),
    ...(boq.pricedItems
      ? [
          row(
            "boq",
            "Against the BOQ",
            ({ aboveBoq }) => {
              if (aboveBoq === null) return NOT_COMPARED;
              // Under half a rupee either way prints as ₹0.
              if (Math.abs(aboveBoq) < 0.5) return { text: "Same as the BOQ" };
              return aboveBoq > 0
                ? { text: `${formatRupees(aboveBoq)} above`, tone: "warn" }
                : { text: `${formatRupees(-aboveBoq)} below` };
            },
            {
              help: boq.isComplete
                ? `Landed cost against the same items at BOQ rates, which come to ${formatRupees(boq.value)}.`
                : `The BOQ has a rate for ${boq.pricedItems} of these ${lines.length} items, so a whole quote cannot be compared with it.`,
            },
          ),
        ]
      : []),
    row("gst", "GST", ({ quote }) =>
      toNumber(quote.gstPct) > 0 ? { text: percent(toNumber(quote.gstPct)) } : NOT_GIVEN,
    ),
    row(
      "cash",
      "To pay, with GST",
      ({ quote, cashOutflow }) =>
        toNumber(quote.gstPct) > 0
          ? { text: formatRupees(cashOutflow) }
          : { text: `${formatRupees(cashOutflow)}, no GST given`, tone: "missing" },
      { help: "Landed cost with the vendor's GST added: what will be paid. Where no GST was given, it is the landed cost." },
    ),
    row("payment", "Payment terms", ({ quote }) => said(quote.paymentTerms), { isText: true }),
    row("delivery", "Delivery", ({ quote }) => said(quote.deliveryTime), { isText: true }),
    row(
      "dated",
      "Quote date",
      ({ quote }) => (quote.submittedDate ? { text: formatIsoDate(quote.submittedDate) } : NOT_GIVEN),
      { isText: true },
    ),
    row(
      "validity",
      "Valid until",
      ({ quote }) => {
        if (!quote.validityDate) return NOT_GIVEN;
        const date = formatIsoDate(quote.validityDate);
        return quote.validityDate < today ? { text: `${date}, expired`, tone: "warn" } : { text: date };
      },
      { isText: true },
    ),
    ...(vendors.some((vendor) => vendor.quote.remarks?.trim())
      ? [
          row(
            "remarks",
            "Remarks",
            ({ quote }) => (quote.remarks?.trim() ? { text: quote.remarks.trim() } : { text: "—", tone: "missing" }),
            { isText: true },
          ),
        ]
      : []),
  ];
}
