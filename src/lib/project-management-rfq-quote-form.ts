/**
 * Entering a vendor's quote: from the stored quote to what is typed, what is wrong with it, what it
 * comes to while it is typed, and what is stored.
 *
 * An item left blank is stored with a rate of 0. That is a missing quote, so it comes back as an
 * empty box, not as a price of nothing.
 *
 * Pure (reads and writes nothing) so these rules stay unit-testable.
 */

import { toNumber } from "./quantity-format.ts";
import { computeCashOutflow, computeLandedCost, type RfqItem, type RfqQuote } from "./rfq.ts";

/** What a vendor quoted, as numbers. Everything but the rates is for the whole RFQ, in rupees. */
export interface QuoteInput {
  submittedDate: string;
  validityDate: string;
  paymentTerms: string;
  deliveryTime: string;
  remarks: string;
  /** RFQ item id → rate; an item without a price is left out. */
  rates: Readonly<Record<string, number>>;
  discountAmount: number;
  packingForwardingAmount: number;
  freightAmount: number;
  insuranceAmount: number;
  gstPct: number;
}

/** What a quote comes to: shown while it is typed in, and stored with it, from one calculation. */
export function quoteFigures(items: readonly RfqItem[], input: QuoteInput) {
  const lines = items.map((item) => {
    const rate = input.rates[item.rfqItemId] ?? 0;
    return { rfqItemId: item.rfqItemId, rate, amount: Math.round(rate * item.qty * 100) / 100 };
  });
  const totalAmount = lines.reduce((sum, line) => sum + line.amount, 0);
  const landedCost = computeLandedCost({ ...input, totalAmount });
  return {
    items: lines,
    totalAmount,
    landedCost,
    cashOutflowInclGst: computeCashOutflow(landedCost, input.gstPct),
  };
}

const QUOTE_AMOUNTS = [
  "discountAmount",
  "packingForwardingAmount",
  "freightAmount",
  "insuranceAmount",
  "gstPct",
] as const;
export type QuoteAmount = (typeof QUOTE_AMOUNTS)[number];

/** The form as it is typed. */
export type QuoteForm = Pick<
  QuoteInput,
  "submittedDate" | "validityDate" | "paymentTerms" | "deliveryTime" | "remarks"
> &
  Record<QuoteAmount, string> & { rates: Readonly<Record<string, string>> };

/** 0 and "not given" are stored alike; an empty box says neither wrongly. */
const typed = (value: unknown): string => (toNumber(value) > 0 ? String(toNumber(value)) : "");

/** The quote already recorded, to correct; or an empty one, dated today. */
export function quoteFormFrom(
  quote: RfqQuote | undefined,
  items: readonly RfqItem[],
  today: string,
): QuoteForm {
  const received = quote?.status === "Received" ? quote : undefined;
  return {
    submittedDate: received ? (received.submittedDate ?? "") : today,
    validityDate: received?.validityDate ?? "",
    paymentTerms: received?.paymentTerms ?? "",
    deliveryTime: received?.deliveryTime ?? "",
    remarks: received?.remarks ?? "",
    rates: Object.fromEntries(
      items.map((item) => [
        item.rfqItemId,
        typed(received?.items.find((entry) => entry.rfqItemId === item.rfqItemId)?.rate),
      ]),
    ),
    discountAmount: typed(received?.discountAmount),
    packingForwardingAmount: typed(received?.packingForwardingAmount),
    freightAmount: typed(received?.freightAmount),
    insuranceAmount: typed(received?.insuranceAmount),
    gstPct: typed(received?.gstPct),
  };
}

export function quoteInputOf(form: QuoteForm): QuoteInput {
  return {
    submittedDate: form.submittedDate,
    validityDate: form.validityDate,
    paymentTerms: form.paymentTerms.trim(),
    deliveryTime: form.deliveryTime.trim(),
    remarks: form.remarks.trim(),
    rates: Object.fromEntries(
      Object.entries(form.rates)
        .map(([rfqItemId, rate]) => [rfqItemId, toNumber(rate)] as const)
        .filter(([, rate]) => rate > 0),
    ),
    discountAmount: toNumber(form.discountAmount),
    packingForwardingAmount: toNumber(form.packingForwardingAmount),
    freightAmount: toNumber(form.freightAmount),
    insuranceAmount: toNumber(form.insuranceAmount),
    gstPct: toNumber(form.gstPct),
  };
}

export interface QuoteProblem {
  /** An RFQ item id for a rate, else the form's own field name. */
  field: string;
  message: string;
  /** Not filled in yet, rather than wrong: worth saying only once a save has been tried. */
  isMissing?: true;
}

/** What must be put right before the quote can be saved, in the order the form shows it. */
export function quoteProblems(form: QuoteForm, items: readonly RfqItem[]): QuoteProblem[] {
  const problems: QuoteProblem[] = [];
  if (form.validityDate && form.submittedDate && form.validityDate < form.submittedDate) {
    problems.push({ field: "validityDate", message: "This is before the quote date." });
  }
  for (const item of items) {
    if (toNumber(form.rates[item.rfqItemId]) < 0) {
      problems.push({ field: item.rfqItemId, message: "A rate cannot be less than zero." });
    }
  }
  const input = quoteInputOf(form);
  const firstItem = items[0];
  const hasRate = Object.keys(input.rates).length > 0;
  if (firstItem && !hasRate && !problems.some((problem) => problem.field === firstItem.rfqItemId)) {
    problems.push({
      field: firstItem.rfqItemId,
      message: "Enter the rate of at least one item.",
      isMissing: true,
    });
  }
  const { totalAmount } = quoteFigures(items, input);
  for (const field of QUOTE_AMOUNTS) {
    if (input[field] < 0) {
      problems.push({ field, message: "This cannot be less than zero." });
    } else if (field === "gstPct" && input.gstPct > 100) {
      problems.push({ field, message: "GST is a percentage, such as 18." });
    } else if (field === "discountAmount" && totalAmount > 0 && input.discountAmount > totalAmount) {
      problems.push({ field, message: "This is more than the items come to." });
    }
  }
  return problems;
}
