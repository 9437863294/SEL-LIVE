/**
 * A purchase order while it is being written: its lines, what is wrong with them, what each leaves
 * to order, what the order comes to, and the lines as they are stored.
 *
 * Pure (no Firebase, no React) so the rules stay unit-testable. The arithmetic is the one orders
 * have always used: a line is quantity × rate to the paisa, and the order's value is its lines added
 * up. Discount, charges and GST come on top of that value and are worked out in
 * project-management-po-commercial.ts.
 */

import { formatIsoDate } from "./iso-date.ts";
import type { PoQuotedTerms } from "./project-management-po-commercial.ts";
import { formatMoney, poItemQty } from "./project-management-po-register.ts";
import type { PurchaseOrder, PurchaseOrderItem } from "./purchase-orders.ts";
import { formatQuantity, toNumber } from "./quantity-format.ts";
import { rfqStatusByItems, type RfqItem, type RfqQuote, type RfqStatus } from "./rfq.ts";

const tidy = (value: unknown): string => String(value ?? "").trim();

/** Three decimals, as quantities are shown; `|| 0` turns a rounded -0 into 0. */
const round3 = (value: number): number => Math.round(value * 1000) / 1000 || 0;

const withUnit = (qty: number, unit: string): string => `${formatQuantity(round3(qty))} ${tidy(unit)}`.trim();

/** A rate as it was given, not cut to the paisa: somebody may type it again. */
export const exactRate = (rate: number): string =>
  `₹${rate.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`;

/* ── lines ──────────────────────────────────────────────────────────────────────────────────── */

export type PoLineSource = "rfq" | "indent" | "boq" | "manual";

/** A line of the order. Plain values only: it is also what the kept draft holds. */
export interface PoFormLine {
  /** Unique on this order, and the same whenever the same item is picked again. */
  id: string;
  source: PoLineSource;
  /** The RFQ or indent number; empty for a line from the BOQ or one that was typed in. */
  sourceNumber: string;
  description: string;
  unit: string;
  /** As typed. */
  qty: string;
  rate: string;
  /** Empty for something the BOQ does not list. */
  boqItemId: string;
  boqSlNo: string;
  /** What the RFQ or the indent asks for. */
  askedQty: number | null;
  /** The vendor's own rate, on a line from an RFQ. */
  quotedRate: number | null;
  rfqId: string;
  rfqItemId: string;
  /** The indent behind the line: directly, or through its RFQ. */
  indentId: string;
  indentNumber: string;
  /** The stored line this one is, on a draft that is being changed. */
  poLineId?: string;
  /** How much of an item the RFQ awarded to this order, and at what rate: it can go below, not above. */
  maxQty?: number;
  maxRate?: number;
}

export const EMPTY_PO_LINE: PoFormLine = {
  id: "",
  source: "manual",
  sourceNumber: "",
  description: "",
  unit: "",
  qty: "",
  rate: "",
  boqItemId: "",
  boqSlNo: "",
  askedQty: null,
  quotedRate: null,
  rfqId: "",
  rfqItemId: "",
  indentId: "",
  indentNumber: "",
};

export const PO_SOURCE_LABELS: Record<PoLineSource, string> = {
  rfq: "RFQ quotes",
  indent: "Indents",
  boq: "BOQ",
  manual: "Typed in",
};

/** Where a line came from, as its row names it. */
export const poLineSourceText = (line: Pick<PoFormLine, "source" | "sourceNumber">): string =>
  line.sourceNumber || (line.source === "boq" ? "BOQ" : "Typed in");

/** An indent line, as the form reads it. */
export interface PoIndentItem {
  boqItemId?: string;
  boqSlNo?: string;
  nonBoq?: boolean;
  description?: string;
  unit?: string;
  requestedQty?: number | string;
  budgetPrice?: number | string;
}

export interface PoBoqSource {
  id: string;
  Description?: unknown;
  Unit?: unknown;
  "BOQ SL No"?: unknown;
  "Budget Price"?: unknown;
  "Unit Rate"?: unknown;
}

export const rfqLineId = (rfqId: string, rfqItemId: string): string => `rfq:${rfqId}:${rfqItemId}`;
export const indentLineId = (indentId: string, lineKey: string): string => `indent:${indentId}:${lineKey}`;
export const boqLineId = (boqItemId: string): string => `boq:${boqItemId}`;

/** A rate put into a box. Nothing rather than "0" when there is none, so it reads as still to fill in. */
const rateText = (value: unknown): string => {
  const rate = toNumber(value);
  return rate ? String(rate) : "";
};

export function lineFromRfq(
  rfq: { id: string; rfqNumber: string },
  item: RfqItem,
  quotedRate: number,
): PoFormLine {
  return {
    ...EMPTY_PO_LINE,
    id: rfqLineId(rfq.id, item.rfqItemId),
    source: "rfq",
    sourceNumber: tidy(rfq.rfqNumber),
    description: tidy(item.description),
    unit: tidy(item.unit),
    qty: String(item.qty ?? ""),
    rate: rateText(quotedRate),
    boqItemId: tidy(item.boqItemId),
    boqSlNo: tidy(item.boqSlNo),
    askedQty: toNumber(item.qty),
    quotedRate: toNumber(quotedRate),
    rfqId: rfq.id,
    rfqItemId: item.rfqItemId,
    indentId: tidy(item.sourceIndentId),
    indentNumber: tidy(item.sourceIndentNumber),
  };
}

/** `alreadyOrdered` is what other orders took of this indent line; the rest of it is filled in. */
export function lineFromIndent(
  indent: { id: string; indentNumber: string },
  lineKey: string,
  item: PoIndentItem,
  alreadyOrdered = 0,
): PoFormLine {
  const asked = toNumber(item.requestedQty);
  const left = round3(asked - alreadyOrdered);
  return {
    ...EMPTY_PO_LINE,
    id: indentLineId(indent.id, lineKey),
    source: "indent",
    sourceNumber: tidy(indent.indentNumber),
    description: tidy(item.description),
    unit: tidy(item.unit),
    qty: String(left > 0 ? left : asked),
    rate: rateText(item.budgetPrice),
    boqItemId: tidy(item.boqItemId),
    boqSlNo: tidy(item.boqSlNo),
    askedQty: asked,
    indentId: indent.id,
    indentNumber: tidy(indent.indentNumber),
  };
}

export function lineFromBoq(item: PoBoqSource): PoFormLine {
  return {
    ...EMPTY_PO_LINE,
    id: boqLineId(item.id),
    source: "boq",
    description: tidy(item.Description),
    unit: tidy(item.Unit),
    rate: rateText(item["Budget Price"] ?? item["Unit Rate"]),
    boqItemId: item.id,
    boqSlNo: tidy(item["BOQ SL No"]),
  };
}

export const manualLine = (key: string): PoFormLine => ({ ...EMPTY_PO_LINE, id: `manual:${key}` });

/** A typed line nothing has been typed into. It is left out of the order rather than reported. */
export const isBlankPoLine = (line: PoFormLine): boolean =>
  line.source === "manual" && ![line.description, line.unit, line.qty, line.rate].some((value) => value.trim());

export const poLineAmount = (line: Pick<PoFormLine, "qty" | "rate">): number =>
  Math.round(toNumber(line.qty) * toNumber(line.rate) * 100) / 100;

export const poOrderTotal = (lines: readonly PoFormLine[]): number =>
  lines.reduce((sum, line) => sum + poLineAmount(line), 0);

/* ── what is already on order ───────────────────────────────────────────────────────────────── */

/** An indent line by its indent and its item; one the BOQ does not list goes by its description. */
const indentItemKey = (indentId: string, boqItemId: string, description: string): string =>
  `${indentId}|${boqItemId || description.toLowerCase()}`;

/** What orders that stand have taken of each indent's items, whether directly or through an RFQ. */
export function orderedFromIndents(orders: readonly PurchaseOrder[]): Map<string, number> {
  const ordered = new Map<string, number>();
  for (const po of orders) {
    if (po.status === "Cancelled") continue;
    for (const item of po.items ?? []) {
      if (!item.sourceIndentId) continue;
      const key = indentItemKey(item.sourceIndentId, tidy(item.boqItemId), tidy(item.description));
      ordered.set(key, (ordered.get(key) ?? 0) + poItemQty(item));
    }
  }
  return ordered;
}

export const orderedFromIndent = (
  ordered: ReadonlyMap<string, number>,
  indentId: string,
  item: Pick<PoIndentItem, "boqItemId" | "description">,
): number => round3(ordered.get(indentItemKey(indentId, tidy(item.boqItemId), tidy(item.description))) ?? 0);

/**
 * The lines of a draft being changed that take more of an indent line than its order may: what the
 * other orders left of it, or what this order had of it already, whichever is more. By line id, with
 * that quantity.
 */
export function linesOverIndent(
  lines: readonly PoFormLine[],
  /** `orderedFromIndents` of the project's other orders, and of this one as it is stored. */
  others: ReadonlyMap<string, number>,
  held: ReadonlyMap<string, number>,
): Map<string, number> {
  const keyOf = (line: PoFormLine) => indentItemKey(line.indentId, line.boqItemId, line.description);
  const here = new Map<string, number>();
  for (const line of lines) {
    if (line.indentId) here.set(keyOf(line), (here.get(keyOf(line)) ?? 0) + toNumber(line.qty));
  }
  const over = new Map<string, number>();
  for (const line of lines) {
    if (line.source !== "indent" || line.askedQty === null) continue;
    const room = Math.max(
      round3(line.askedQty - orderedFromIndent(others, line.indentId, line)),
      orderedFromIndent(held, line.indentId, line),
    );
    if (round3(here.get(keyOf(line)) ?? 0) > room) over.set(line.id, room);
  }
  return over;
}

/* ── checking the lines ─────────────────────────────────────────────────────────────────────── */

/** `line` is the line as a whole: something only removing it puts right. */
export type PoLineField = "line" | "description" | "qty" | "rate";

export interface PoLineNote {
  /** `warning` is worth stopping for; `info` is only worth knowing. Neither stops the order. */
  tone: "warning" | "info";
  text: string;
}

export interface PoLineCheck {
  /** What must be put right before the order can be saved. */
  errors: Partial<Record<PoLineField, string>>;
  notes: PoLineNote[];
  /** Null for something the BOQ does not list. */
  boqQty: number | null;
  /** On the project's other orders, drafts included. */
  otherQty: number;
  /** On this order, over every line for the same BOQ item. */
  thisQty: number;
  /** What the BOQ quantity still leaves after this order; below zero when it is exceeded. */
  leftQty: number | null;
}

export interface PoLineContext {
  boqQty: ReadonlyMap<string, number>;
  /** Quantity on the project's other orders, by BOQ item (`orderedQtyByBoqItem`). */
  orderedQty: ReadonlyMap<string, number>;
  /** `orderedFromIndents` of the project's other orders. */
  fromIndents: ReadonlyMap<string, number>;
  /** The line ids of the RFQ items that can still be ordered from the chosen vendor. */
  openRfqLines: ReadonlySet<string>;
  /**
   * `orderedFromIndents` of the order itself, while a stored draft is changed. Its indent lines are
   * then held to what is left of them; on a new order, taking more is only pointed out.
   */
  heldFromIndents?: ReadonlyMap<string, number>;
}

const listOf = (numbers: readonly number[]): string =>
  numbers.length < 2 ? String(numbers[0] ?? "") : `${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`;

/** What two lines have in common when they are for the same thing. */
const sameThingKey = (line: PoFormLine): string =>
  line.boqItemId ? `boq:${line.boqItemId}` : `text:${line.description.trim().toLowerCase().replace(/\s+/g, " ")}|${line.unit.trim().toLowerCase()}`;

/** Every line's problems and figures, by line id. The figures follow what is being typed. */
export function checkPoLines(lines: readonly PoFormLine[], context: PoLineContext): Map<string, PoLineCheck> {
  const overIndent = context.heldFromIndents
    ? linesOverIndent(lines, context.fromIndents, context.heldFromIndents)
    : new Map<string, number>();
  const onThisOrder = new Map<string, number>();
  const positions = new Map<string, number[]>();
  lines.forEach((line, index) => {
    if (line.boqItemId) onThisOrder.set(line.boqItemId, (onThisOrder.get(line.boqItemId) ?? 0) + toNumber(line.qty));
    if (line.boqItemId || line.description.trim()) {
      const key = sameThingKey(line);
      positions.set(key, [...(positions.get(key) ?? []), index + 1]);
    }
  });

  return new Map(
    lines.map((line, index) => {
      const boqQty = line.boqItemId ? (context.boqQty.get(line.boqItemId) ?? null) : null;
      const otherQty = line.boqItemId ? round3(context.orderedQty.get(line.boqItemId) ?? 0) : 0;
      const thisQty = line.boqItemId ? round3(onThisOrder.get(line.boqItemId) ?? 0) : toNumber(line.qty);
      const leftQty = boqQty === null ? null : round3(boqQty - otherQty - thisQty);
      const check: PoLineCheck = { errors: {}, notes: [], boqQty, otherQty, thisQty, leftQty };
      if (isBlankPoLine(line)) return [line.id, check] as const;

      const qty = toNumber(line.qty);
      const rate = toNumber(line.rate);
      if (line.source === "rfq" && !context.openRfqLines.has(line.id)) {
        check.errors.line =
          "This RFQ item can no longer be ordered from this vendor: another order has it, or the RFQ was closed. Remove this line.";
      }
      if (!line.description.trim() && line.source === "manual") {
        check.errors.description = "Describe the item, or remove this line.";
      }
      const awardedBy = line.sourceNumber || "The RFQ";
      const room = overIndent.get(line.id);
      if (qty <= 0) check.errors.qty = "Enter a quantity above zero.";
      else if (line.maxQty !== undefined && qty > line.maxQty) {
        check.errors.qty = `${awardedBy} awarded ${withUnit(line.maxQty, line.unit)}. Enter that quantity or less.`;
      } else if (room !== undefined) {
        const taken = orderedFromIndent(context.fromIndents, line.indentId, line);
        const why = `the indent asks for ${withUnit(line.askedQty ?? 0, line.unit)}${taken ? ` and ${withUnit(taken, line.unit)} of it is on other orders` : ""}`;
        check.errors.qty = room
          ? `This order can take ${withUnit(room, line.unit)} of this indent line at most: ${why}.`
          : `Nothing of this indent line is left for this order: ${why}.`;
      }
      if (line.maxRate !== undefined && rate > line.maxRate) {
        check.errors.rate = `${awardedBy} awarded it at ${exactRate(line.maxRate)}. Enter that rate or less.`;
      }

      const warn = (text: string) => check.notes.push({ tone: "warning", text });
      const inform = (text: string) => check.notes.push({ tone: "info", text });

      if (leftQty !== null && leftQty < 0 && qty > 0) {
        const parts = [
          `${withUnit(boqQty ?? 0, "")} in the BOQ`,
          ...(otherQty ? [`${withUnit(otherQty, "")} on other orders`] : []),
          `${withUnit(thisQty, "")} on this one`,
        ];
        warn(`${withUnit(-leftQty, line.unit)} more than the BOQ has: ${parts.join(", ")}.`);
      }

      const others = (positions.get(sameThingKey(line)) ?? []).filter((position) => position !== index + 1);
      if (others.length) {
        const where = `line${others.length === 1 ? "" : "s"} ${listOf(others)}`;
        if (line.boqItemId) warn(`The same BOQ item is also on ${where}. Keep both only if they are separate lots or rates.`);
        else warn(`Reads the same as ${where}. Remove one if it was added twice.`);
      }

      if (qty > 0) {
        if (!rate) warn("No rate yet, so this line adds nothing to the order value.");
        else if (rate < 0) warn("A rate below zero takes this line off the order value.");
      }

      const asked = line.askedQty;
      if (line.source === "rfq" && asked !== null && qty > 0) {
        if (qty < asked) {
          warn(
            `The RFQ asks for ${withUnit(asked, line.unit)}. Ordering part of it closes the RFQ line, so the other ${withUnit(asked - qty, line.unit)} cannot be ordered from it later.`,
          );
        } else if (qty > asked) {
          inform(`The vendor quoted for ${withUnit(asked, line.unit)}.`);
        }
        if (line.quotedRate !== null && rate && rate !== line.quotedRate) {
          inform(`The vendor quoted ${formatMoney(line.quotedRate)}.`);
        }
      }
      if (line.source === "indent" && asked !== null && qty > 0 && room === undefined) {
        const taken = orderedFromIndent(context.fromIndents, line.indentId, line);
        const over = round3(taken + qty - asked);
        if (taken && over > 0) {
          warn(
            `${withUnit(taken, line.unit)} of this indent line is already on other orders. With this one it comes to ${withUnit(over, line.unit)} more than the indent asks for.`,
          );
        } else if (taken) {
          inform(`${withUnit(taken, line.unit)} of this indent line is already on other orders.`);
        } else if (over > 0) {
          warn(`The indent asks for ${withUnit(asked, line.unit)}.`);
        }
      }

      check.notes.sort((a, b) => Number(b.tone === "warning") - Number(a.tone === "warning"));
      return [line.id, check] as const;
    }),
  );
}

/** The first field, down the list, that stops the order from being saved. */
export function firstPoLineError(
  lines: readonly PoFormLine[],
  checks: ReadonlyMap<string, PoLineCheck>,
): { lineId: string; field: PoLineField } | null {
  const fields: PoLineField[] = ["line", "description", "qty", "rate"];
  for (const line of lines) {
    const field = fields.find((name) => checks.get(line.id)?.errors[name]);
    if (field) return { lineId: line.id, field };
  }
  return null;
}

/* ── what the order comes to ────────────────────────────────────────────────────────────────── */

export interface PoOrderBreakdown {
  groups: Array<{ source: PoLineSource; label: string; count: number; amount: number }>;
  count: number;
  total: number;
}

const SOURCE_ORDER: PoLineSource[] = ["rfq", "indent", "boq", "manual"];

/** The order value by where its lines came from. Sources with no line are left out. */
export function poOrderBreakdown(lines: readonly PoFormLine[]): PoOrderBreakdown {
  const filled = lines.filter((line) => !isBlankPoLine(line));
  return {
    groups: SOURCE_ORDER.map((source) => {
      const own = filled.filter((line) => line.source === source);
      return { source, label: PO_SOURCE_LABELS[source], count: own.length, amount: poOrderTotal(own) };
    }).filter((group) => group.count > 0),
    count: filled.length,
    total: poOrderTotal(filled),
  };
}

export interface PoQuoteFact {
  label: string;
  value: string;
  /** The field an order keeps it in. Its validity is the quote's own, and has none. */
  field?: keyof PoQuotedTerms;
}

type QuoteTerms = Pick<
  RfqQuote,
  | "paymentTerms"
  | "deliveryTime"
  | "validityDate"
  | "discountAmount"
  | "packingForwardingAmount"
  | "freightAmount"
  | "insuranceAmount"
  | "gstPct"
>;

/** What the vendor quoted besides the rates. The amounts are for the whole RFQ, not for a line. */
export function poQuoteFacts(quote: QuoteTerms): PoQuoteFact[] {
  const facts: PoQuoteFact[] = [];
  const text = (label: string, field: "paymentTerms" | "deliveryTime") => {
    if (tidy(quote[field])) facts.push({ label, value: tidy(quote[field]), field });
  };
  const money = (label: string, field: Exclude<keyof PoQuotedTerms, "paymentTerms" | "deliveryTime" | "gstPct">) => {
    if (toNumber(quote[field])) facts.push({ label, value: formatMoney(quote[field]), field });
  };
  text("Payment", "paymentTerms");
  text("Delivery", "deliveryTime");
  if (tidy(quote.validityDate)) facts.push({ label: "Valid until", value: formatIsoDate(tidy(quote.validityDate)) });
  money("Discount", "discountAmount");
  money("Packing and forwarding", "packingForwardingAmount");
  money("Freight", "freightAmount");
  money("Insurance", "insuranceAmount");
  if (toNumber(quote.gstPct)) {
    facts.push({ label: "GST", value: `${formatQuantity(toNumber(quote.gstPct))}%`, field: "gstPct" });
  }
  return facts;
}

/** The quote's validity ran out before the order's date. */
export const isPoQuoteExpired = (quote: Pick<RfqQuote, "validityDate">, poDate: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(tidy(quote.validityDate)) && Boolean(poDate) && tidy(quote.validityDate) < poDate;

/**
 * The same facts as lines for the order's terms, without the ones the form has a field for. The date
 * is left out: it was the quote's, not the order's. Empty when that leaves nothing to say.
 */
export function poQuoteTerms(
  rfqNumber: string,
  quote: QuoteTerms,
  hasField: (field: keyof PoQuotedTerms) => boolean = () => false,
): string {
  const facts = poQuoteFacts(quote).filter((fact) => fact.field && !hasField(fact.field));
  return facts.length
    ? [`As quoted for ${rfqNumber}:`, ...facts.map((fact) => `${fact.label}: ${fact.value}`)].join("\n")
    : "";
}

/** Adds a block to the terms once; pressing again does not repeat it. */
export const addToTerms = (terms: string, block: string): string => {
  const current = terms.trimEnd();
  if (current.includes(block)) return terms;
  return current ? `${current}\n\n${block}` : block;
};

/** Takes a block out again, for a quote that is no longer behind the order. Anything reworded stays. */
export const withoutTerms = (terms: string, block: string): string =>
  block && terms.includes(block)
    ? terms
        .split(block)
        .map((part) => part.trim())
        .filter(Boolean)
        .join("\n\n")
    : terms;

/* ── the header ─────────────────────────────────────────────────────────────────────────────── */

/** Everything but the lines, as typed. The names are the ones Field Control uses. */
export interface PoFormHeader {
  vendorId: string;
  poDate: string;
  startDate: string;
  endDate: string;
  billToGstin: string;
  deliverTo: string;
  discountAmount: string;
  packingForwardingAmount: string;
  freightAmount: string;
  insuranceAmount: string;
  gstPct: string;
  paymentTerms: string;
  deliveryTime: string;
  warrantyMonths: string;
  ldRatePct: string;
  ldCapPct: string;
  performanceSecurityPct: string;
  terms: string;
}

export type PoHeaderField = keyof PoFormHeader;

/** An empty form, for whatever is filled in on top of it. */
export const EMPTY_PO_HEADER: PoFormHeader = {
  vendorId: "",
  poDate: "",
  startDate: "",
  endDate: "",
  billToGstin: "",
  deliverTo: "",
  discountAmount: "",
  packingForwardingAmount: "",
  freightAmount: "",
  insuranceAmount: "",
  gstPct: "",
  paymentTerms: "",
  deliveryTime: "",
  warrantyMonths: "",
  ldRatePct: "",
  ldCapPct: "",
  performanceSecurityPct: "",
  terms: "",
};

/** By the section they are in, each in the order it is on the page: that is how they are put right. */
export const PO_DETAIL_FIELDS = ["vendorId", "poDate", "startDate", "endDate", "billToGstin", "deliverTo"] as const;
export const PO_VALUE_FIELDS = [
  "discountAmount",
  "packingForwardingAmount",
  "freightAmount",
  "insuranceAmount",
  "gstPct",
] as const;
export const PO_TERM_FIELDS = [
  "paymentTerms",
  "deliveryTime",
  "warrantyMonths",
  "ldRatePct",
  "ldCapPct",
  "performanceSecurityPct",
  "terms",
] as const;

export const PO_HEADER_FIELDS: readonly PoHeaderField[] = [
  ...PO_DETAIL_FIELDS,
  ...PO_VALUE_FIELDS,
  ...PO_TERM_FIELDS,
];

const PERCENT_FIELDS: ReadonlySet<PoHeaderField> = new Set([
  "gstPct",
  "ldRatePct",
  "ldCapPct",
  "performanceSecurityPct",
]);
const NUMBER_FIELDS: ReadonlySet<PoHeaderField> = new Set([...PO_VALUE_FIELDS, ...PERCENT_FIELDS, "warrantyMonths"]);

/**
 * What stops the order from being saved, beside the field it is about. `setting` is the field's
 * Field Control entry: a field an administrator hid is never asked for. `basic` is what the items
 * come to, for a discount to be held against.
 */
export function checkPoHeader(
  header: PoFormHeader,
  setting: (field: PoHeaderField) => { visible: boolean; required: boolean; label: string },
  basic = 0,
): Partial<Record<PoHeaderField, string>> {
  const problems: Partial<Record<PoHeaderField, string>> = {};
  for (const field of PO_HEADER_FIELDS) {
    const { visible, required, label } = setting(field);
    if (!visible) continue;
    const value = header[field].trim();
    if (!value) {
      if (required) problems[field] = `${label} is required.`;
      continue;
    }
    if (NUMBER_FIELDS.has(field)) {
      const number = toNumber(value);
      if (number < 0) problems[field] = "This cannot be below zero.";
      else if (PERCENT_FIELDS.has(field) && number > 100) problems[field] = "This cannot be above 100%.";
      else if (field === "discountAmount" && basic > 0 && number > basic) {
        problems[field] = "This is more than the items come to.";
      }
    }
  }
  if (!problems.endDate && header.startDate && header.endDate && header.endDate < header.startDate) {
    problems.endDate = `This is before the ${setting("startDate").label.toLowerCase()}.`;
  }
  return problems;
}

/** A typed term as it is stored: a number, or null when the box is empty. */
export const poTermValue = (value: string): number | null => (value.trim() ? toNumber(value) : null);

/** The header as an order stores it. The vendor is stored by the caller, with its name and code. */
export const storedPoHeader = (header: PoFormHeader) => ({
  poDate: header.poDate,
  startDate: header.startDate,
  endDate: header.endDate,
  billToGstin: header.billToGstin,
  deliverTo: header.deliverTo.trim(),
  discountAmount: poTermValue(header.discountAmount),
  packingForwardingAmount: poTermValue(header.packingForwardingAmount),
  freightAmount: poTermValue(header.freightAmount),
  insuranceAmount: poTermValue(header.insuranceAmount),
  gstPct: poTermValue(header.gstPct),
  paymentTerms: header.paymentTerms.trim(),
  deliveryTime: header.deliveryTime.trim(),
  terms: header.terms.trim(),
  warrantyMonths: poTermValue(header.warrantyMonths),
  ldRatePct: poTermValue(header.ldRatePct),
  ldCapPct: poTermValue(header.ldCapPct),
  performanceSecurityPct: poTermValue(header.performanceSecurityPct),
});

export type StoredPoHeader = ReturnType<typeof storedPoHeader>;

/** What of the header was changed, as an order stores it. A field that is not on the form never is. */
export function changedPoHeader(before: PoFormHeader, after: PoFormHeader): Partial<StoredPoHeader> {
  const isChanged = ([field]: [string, unknown]) =>
    before[field as PoHeaderField].trim() !== after[field as PoHeaderField].trim();
  return Object.fromEntries(Object.entries(storedPoHeader(after)).filter(isChanged));
}

/** The header of a stored order, as its form holds it. */
export const headerOfPo = (po: PurchaseOrder): PoFormHeader =>
  Object.fromEntries(PO_HEADER_FIELDS.map((field) => [field, String(po[field] ?? "")])) as Record<
    PoHeaderField,
    string
  >;

/** What was quoted, as the form holds it. A term nobody gave is not there. */
export const headerOfQuote = (terms: PoQuotedTerms): Partial<PoFormHeader> =>
  Object.fromEntries(Object.entries(terms).map(([field, value]) => [field, String(value)]));

/** Empties every field that still says what one of these gave it. What was typed over stays. */
export const withoutQuoted = (header: PoFormHeader, given: ReadonlyArray<Partial<PoFormHeader>>): PoFormHeader =>
  Object.fromEntries(
    PO_HEADER_FIELDS.map((field) => {
      const value = header[field];
      return [field, value && given.some((terms) => terms[field] === value) ? "" : value];
    }),
  ) as Record<PoHeaderField, string>;

/* ── what is stored ─────────────────────────────────────────────────────────────────────────── */

/** The lines as an order stores them, in the order they are listed. Line ids are added by the caller. */
export function buildPoItems(
  lines: readonly PoFormLine[],
  boqQty: ReadonlyMap<string, number>,
): PurchaseOrderItem[] {
  return lines
    .filter((line) => !isBlankPoLine(line))
    .map((line) => {
      const inBoq = boqQty.get(line.boqItemId);
      return {
        description: line.description.trim(),
        unit: line.unit.trim(),
        qty: toNumber(line.qty),
        rate: toNumber(line.rate),
        amount: poLineAmount(line),
        ...(line.source === "rfq"
          ? { rfqItemId: line.rfqItemId, sourceRfqId: line.rfqId, sourceRfqNumber: line.sourceNumber }
          : {}),
        ...(line.source === "rfq" || line.source === "indent"
          ? {
              sourceIndentId: line.indentId,
              sourceIndentNumber: line.indentNumber,
              indentQty: line.askedQty ?? 0,
            }
          : {}),
        ...(line.source !== "manual" ? { boqItemId: line.boqItemId } : {}),
        ...(line.source !== "manual" && inBoq !== undefined ? { boqQty: inBoq } : {}),
      };
    });
}

/** The RFQs behind the items, each once, as an order names them. */
export function rfqsOfItems(
  items: readonly PurchaseOrderItem[],
): Required<Pick<PurchaseOrder, "sourceRfqIds" | "sourceRfqNumbers">> {
  const numbers = new Map(
    items.flatMap((item) => (item.sourceRfqId && item.rfqItemId ? [[item.sourceRfqId, item.sourceRfqNumber ?? ""]] : [])),
  );
  return { sourceRfqIds: [...numbers.keys()], sourceRfqNumbers: [...numbers.values()] };
}

/** Whether items of an RFQ in this state may be put on an order at all. */
export const isRfqOpenForOrders = (rfq: { status: RfqStatus }): boolean =>
  rfq.status !== "Draft" && rfq.status !== "Cancelled" && rfq.status !== "Closed";

/** What an RFQ item records about the order it went to. */
export interface PoRfqAward {
  rfqItemId: string;
  awardedVendorId: string;
  awardedVendorName: string;
  awardedRate: number;
  awardedAmount: number;
}

/** What each RFQ records about the items an order takes from it, by RFQ. */
export function poRfqAwards(
  items: readonly PurchaseOrderItem[],
  vendor: { id: string; vendorName: string },
): Map<string, PoRfqAward[]> {
  const awards = new Map<string, PoRfqAward[]>();
  for (const item of items) {
    if (!item.sourceRfqId || !item.rfqItemId) continue;
    const award: PoRfqAward = {
      rfqItemId: item.rfqItemId,
      awardedVendorId: vendor.id,
      awardedVendorName: vendor.vendorName,
      awardedRate: item.rate,
      awardedAmount: item.amount,
    };
    awards.set(item.sourceRfqId, [...(awards.get(item.sourceRfqId) ?? []), award]);
  }
  return awards;
}

/**
 * An RFQ with the chosen items awarded to an order, by the rule every award follows
 * (`markRfqItemsAwarded`): an item that already has an order is never given another one, and the RFQ
 * is Awarded once each of its items has a vendor. `taken` lists the chosen items (by `rfqItemId`)
 * that somebody else ordered first, or that are gone; nothing may be written while there are any.
 */
export function awardRfqItems(
  rfq: { items?: RfqItem[]; status: RfqStatus },
  awards: readonly PoRfqAward[],
  poId: string,
): { items: RfqItem[]; status: RfqStatus; taken: string[] } {
  const byItem = new Map(awards.map((award) => [award.rfqItemId, award]));
  const current = rfq.items ?? [];
  const open = new Set(current.filter((item) => !item.poId).map((item) => item.rfqItemId));
  const items = current.map((item) => {
    const award = byItem.get(item.rfqItemId);
    return award ? { ...item, ...award, poId } : item;
  });
  return {
    items,
    status: rfqStatusByItems(items, rfq.status),
    taken: awards.map((award) => award.rfqItemId).filter((rfqItemId) => !open.has(rfqItemId)),
  };
}

/* ── the draft kept on this computer ────────────────────────────────────────────────────────── */

export interface PoKeptDraft {
  savedAt: number;
  header: PoFormHeader;
  lines: PoFormLine[];
  /** BOQ items whose approved drawing should be reviewed again. */
  reviewIds: string[];
}

const DRAFT_VERSION = 1;

/** One per person and project, so two people on one computer do not see each other's order. */
export const poDraftKey = (userId: string, mappingId: string): string => `pm-po-draft:${userId}:${mappingId}`;

export const writePoDraft = (draft: PoKeptDraft): string => JSON.stringify({ version: DRAFT_VERSION, ...draft });

/** The kept draft, or null when there is none that can be read or it holds nothing. */
export function readPoDraft(stored: string | null): PoKeptDraft | null {
  if (!stored) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(stored);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || (raw as { version?: unknown }).version !== DRAFT_VERSION) return null;
  const draft = raw as { savedAt?: unknown; header?: Record<string, unknown>; lines?: unknown; reviewIds?: unknown };
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const numberOrNull = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  const lines = (Array.isArray(draft.lines) ? (draft.lines as Array<Record<string, unknown> | null>) : []).flatMap(
    (line): PoFormLine[] => {
      const source = SOURCE_ORDER.find((name) => name === line?.source);
      if (!line || !source || !text(line.id)) return [];
      return [
        {
          id: text(line.id),
          source,
          sourceNumber: text(line.sourceNumber),
          description: text(line.description),
          unit: text(line.unit),
          qty: text(line.qty),
          rate: text(line.rate),
          boqItemId: text(line.boqItemId),
          boqSlNo: text(line.boqSlNo),
          askedQty: numberOrNull(line.askedQty),
          quotedRate: numberOrNull(line.quotedRate),
          rfqId: text(line.rfqId),
          rfqItemId: text(line.rfqItemId),
          indentId: text(line.indentId),
          indentNumber: text(line.indentNumber),
        },
      ];
    },
  );
  const header = Object.fromEntries(
    PO_HEADER_FIELDS.map((field) => [field, text(draft.header?.[field])]),
  ) as Record<PoHeaderField, string>;
  return {
    savedAt: numberOrNull(draft.savedAt) ?? 0,
    header,
    lines,
    reviewIds: Array.isArray(draft.reviewIds) ? draft.reviewIds.filter((id) => typeof id === "string") : [],
  };
}

/** What makes this order different from an untouched form: everything typed, blank lines left out. */
export const poFormContent = (
  header: PoFormHeader,
  lines: readonly PoFormLine[],
  reviewIds: Iterable<string>,
): string =>
  JSON.stringify([
    PO_HEADER_FIELDS.map((field) => header[field].trim()),
    lines
      .filter((line) => !isBlankPoLine(line))
      .map((line) => [line.id, line.description.trim(), line.unit.trim(), line.qty.trim(), line.rate.trim()]),
    [...reviewIds].sort(),
  ]);
