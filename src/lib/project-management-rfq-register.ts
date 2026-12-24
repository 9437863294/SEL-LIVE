/**
 * RFQs, vendor quotes and award requests as the RFQ screens read them, and how the RFQ register
 * searches, filters, sorts and exports.
 *
 * Every document is read through here, so a field an old one lacks becomes an empty value instead of
 * an error in the middle of a screen.
 *
 * Pure (no Firebase, no React) so these rules stay unit-testable.
 */

import { excelDate, excelDayOf, timestampMillis } from "./project-management-indent-register.ts";
import { isRfqEnded, itemsWithoutOrder } from "./project-management-rfq-closing.ts";
import type { RfqAwardApproval, RfqAwardApprovalItem } from "./project-management-rfq-workflow.ts";
import { toNumber } from "./quantity-format.ts";
import type { Rfq, RfqItem, RfqQuote } from "./rfq.ts";

type Stored = Record<string, unknown>;

export interface RfqRecord extends Rfq {
  dueDate: string;
  remarks: string;
  createdBy: string;
  createdByName: string;
  /** False on RFQs raised before awards went through approval: those order at once. */
  workflowEnrolled: boolean;
  closedReason: string;
  closedByName: string;
}

const text = (value: unknown): string => String(value ?? "").trim();
const list = (value: unknown): Stored[] => (Array.isArray(value) ? value.filter(Boolean) : []);
const names = (value: unknown): string[] => (Array.isArray(value) ? value.map(text) : []);
const optionalNumber = (value: unknown): number | undefined =>
  value === null || value === undefined || value === "" ? undefined : toNumber(value);

const readItem = (item: Stored): RfqItem => ({
  ...(item as unknown as RfqItem),
  rfqItemId: text(item.rfqItemId),
  sourceIndentId: text(item.sourceIndentId),
  sourceIndentNumber: text(item.sourceIndentNumber),
  boqItemId: text(item.boqItemId),
  boqSlNo: text(item.boqSlNo),
  description: text(item.description),
  unit: text(item.unit),
  qty: toNumber(item.qty),
});

export function readRfq(id: string, data: Stored): RfqRecord {
  return {
    ...(data as unknown as Rfq),
    id,
    rfqNumber: text(data.rfqNumber) || id,
    rfqDate: text(data.rfqDate),
    dueDate: text(data.dueDate),
    items: list(data.items).map(readItem),
    vendorIds: names(data.vendorIds),
    vendorNames: names(data.vendorNames),
    remarks: text(data.remarks),
    status: (text(data.status) || "Draft") as Rfq["status"],
    createdBy: text(data.createdBy),
    createdByName: text(data.createdByName),
    workflowEnrolled: data.workflowEnrolled === true,
    closedReason: text(data.closedReason),
    closedByName: text(data.closedByName),
  };
}

/** A quote document; its id is the vendor's. */
export function readQuote(id: string, data: Stored): RfqQuote {
  return {
    ...(data as unknown as RfqQuote),
    id,
    vendorId: text(data.vendorId) || id,
    vendorName: text(data.vendorName),
    status: data.status === "Received" ? "Received" : "Pending",
    items: list(data.items).map((item) => ({
      rfqItemId: text(item.rfqItemId),
      rate: toNumber(item.rate),
      amount: toNumber(item.amount),
    })),
    totalAmount: toNumber(data.totalAmount),
    discountAmount: optionalNumber(data.discountAmount),
    packingForwardingAmount: optionalNumber(data.packingForwardingAmount),
    freightAmount: optionalNumber(data.freightAmount),
    insuranceAmount: optionalNumber(data.insuranceAmount),
    gstPct: optionalNumber(data.gstPct),
    landedCost: optionalNumber(data.landedCost),
    cashOutflowInclGst: optionalNumber(data.cashOutflowInclGst),
  };
}

export function readAward(id: string, data: Stored): RfqAwardApproval {
  const items = list(data.items).map(
    (item): RfqAwardApprovalItem => ({
      ...(item as unknown as RfqAwardApprovalItem),
      rfqItemId: text(item.rfqItemId),
      boqSlNo: text(item.boqSlNo),
      description: text(item.description),
      unit: text(item.unit),
      qty: toNumber(item.qty),
      rate: toNumber(item.rate),
      amount: toNumber(item.amount),
      sourceIndentNumber: text(item.sourceIndentNumber),
    }),
  );
  return {
    ...(data as unknown as RfqAwardApproval),
    id,
    rfqId: text(data.rfqId),
    rfqNumber: text(data.rfqNumber),
    rfqDate: text(data.rfqDate),
    vendorId: text(data.vendorId),
    vendorName: text(data.vendorName) || "Vendor",
    items,
    totalAmount:
      typeof data.totalAmount === "number"
        ? toNumber(data.totalAmount)
        : items.reduce((sum, item) => sum + item.amount, 0),
    lowestLandedCost: optionalNumber(data.lowestLandedCost),
    requestedByName: text(data.requestedByName),
    status: (text(data.status) || "Pending") as RfqAwardApproval["status"],
    currentStepIndex: typeof data.currentStepIndex === "number" ? data.currentStepIndex : -1,
    currentStepName: text(data.currentStepName),
    assignees: names(data.assignees),
    actionLogs: Array.isArray(data.actionLogs) ? (data.actionLogs as RfqAwardApproval["actionLogs"]) : [],
  };
}

/* ── What an RFQ has come to ────────────────────────────────────────────────────────────────── */

/** What stands in the BOQ number's place on an item the BOQ does not list. */
export const rfqItemRef = (item: Pick<RfqItem, "nonBoq" | "boqSlNo">): string =>
  item.nonBoq ? "Non-BOQ" : item.boqSlNo || "—";

export const awardedItems = (rfq: Pick<Rfq, "items">): RfqItem[] =>
  rfq.items.filter((item) => item.awardedVendorId);

export const awardedValue = (rfq: Pick<Rfq, "items">): number =>
  awardedItems(rfq).reduce((sum, item) => sum + toNumber(item.awardedAmount), 0);

/** Still out with the vendors although the date they were given has passed. */
export const isQuoteOverdue = (rfq: Pick<RfqRecord, "status" | "dueDate">, today: string): boolean =>
  rfq.status === "Sent" && Boolean(rfq.dueDate) && rfq.dueDate < today;

/** How long the vendors still have: "3 days left", "Due today", "2 days late". Null once it no longer matters. */
export function quoteTimeLeft(
  rfq: Pick<RfqRecord, "status" | "dueDate">,
  today: string,
): { text: string; isLate: boolean } | null {
  // Both are plain dates, so both are read as midnight UTC and the difference is whole days.
  const days = (Date.parse(rfq.dueDate) - Date.parse(today)) / 86_400_000;
  if (rfq.status !== "Sent" || !Number.isInteger(days)) return null;
  if (days === 0) return { text: "Due today", isLate: false };
  const count = Math.abs(days);
  const span = `${count} day${count === 1 ? "" : "s"}`;
  return days < 0 ? { text: `${span} late`, isLate: true } : { text: `${span} left`, isLate: false };
}

/** The purchase orders an RFQ's items have gone to, each with what it took. */
export function purchaseOrdersOf(
  rfq: Pick<Rfq, "items">,
): Array<{ poId: string; vendorName: string; itemCount: number; amount: number }> {
  const orders = new Map<string, { poId: string; vendorName: string; itemCount: number; amount: number }>();
  for (const item of rfq.items) {
    if (!item.poId) continue;
    const order = orders.get(item.poId) ?? {
      poId: item.poId,
      vendorName: item.awardedVendorName || "Vendor",
      itemCount: 0,
      amount: 0,
    };
    order.itemCount += 1;
    order.amount += toNumber(item.awardedAmount);
    orders.set(item.poId, order);
  }
  return [...orders.values()];
}

/* ── Award requests ─────────────────────────────────────────────────────────────────────────── */

/** On its way through approval. One sent back for correction has stopped: a new request replaces it. */
export const isAwardInApproval = (award: Pick<RfqAwardApproval, "status">): boolean =>
  award.status === "Pending" || award.status === "In Progress";

/**
 * Whether a request keeps its RFQ from being closed: it is on its way through approval, and somebody
 * can decide on it. One that reached a stage without an approver, or whose stage was taken out of the
 * workflow since, would keep the RFQ open for good.
 */
export const holdsRfqOpen = (
  award: Pick<RfqAwardApproval, "status" | "currentStepIndex" | "assignees">,
  stageCount: number,
): boolean =>
  isAwardInApproval(award) &&
  award.assignees.length > 0 &&
  award.currentStepIndex >= 0 &&
  award.currentStepIndex < stageCount;

/**
 * Other requests on their way for some of the same items. An item can be ordered once, so only the
 * request approved first gets its purchase order.
 */
export function rivalAwards(award: RfqAwardApproval, awards: readonly RfqAwardApproval[]): RfqAwardApproval[] {
  const items = new Set(award.items.map((item) => item.rfqItemId));
  return awards.filter(
    (other) =>
      other.id !== award.id &&
      other.rfqId === award.rfqId &&
      isAwardInApproval(other) &&
      other.items.some((item) => items.has(item.rfqItemId)),
  );
}

/**
 * Approved, yet some of its items are on no order: the order could not be made at the time. Once the
 * RFQ has ended there is none to make any more.
 */
export function awardsWithoutOrder(
  awards: readonly RfqAwardApproval[],
  rfqs: ReadonlyArray<Pick<RfqRecord, "id" | "items" | "status">>,
): RfqAwardApproval[] {
  const openItems = new Map(
    rfqs
      .filter((rfq) => !isRfqEnded(rfq.status))
      .map((rfq) => [rfq.id, new Set(itemsWithoutOrder(rfq.items).map((item) => item.rfqItemId))]),
  );
  return awards.filter(
    (award) =>
      award.status === "Approved" &&
      !award.poCreatedAt &&
      award.items.some((item) => openItems.get(award.rfqId)?.has(item.rfqItemId)),
  );
}

/* ── The register: views, search, filters ───────────────────────────────────────────────────── */

/** The view that is not a status: RFQs whose vendors have run out of time to quote. */
export const RFQ_OVERDUE_VIEW = "overdue";

export interface RfqFilters {
  /** `all`, a status, or `RFQ_OVERDUE_VIEW`. */
  view: string;
  search: string;
  /** Only RFQs this vendor was invited to; empty for every vendor. */
  vendorId: string;
  /** RFQ dates, inclusive, `YYYY-MM-DD`; empty for no limit. */
  dateFrom: string;
  dateTo: string;
}

export function matchesRfqView(rfq: RfqRecord, view: string, today: string): boolean {
  if (view === "all" || !view) return true;
  return view === RFQ_OVERDUE_VIEW ? isQuoteOverdue(rfq, today) : rfq.status === view;
}

const itemWords = (items: ReadonlyArray<Pick<RfqItem, "nonBoq" | "boqSlNo" | "description" | "unit" | "sourceIndentNumber">>) =>
  items.flatMap((item) => [rfqItemRef(item), item.description, item.unit, item.sourceIndentNumber]);

/** Every word typed must be found somewhere in `values`. */
function hasEveryWord(search: string, values: () => readonly string[]): boolean {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = values().join(" ").toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** Looks in the RFQ's own fields, its vendors and its items. */
const matchesRfqSearch = (rfq: RfqRecord, search: string): boolean =>
  hasEveryWord(search, () => [
    rfq.rfqNumber,
    rfq.remarks,
    rfq.closedReason,
    rfq.createdByName,
    ...rfq.vendorNames,
    ...itemWords(rfq.items),
  ]);

/** Looks in the request's RFQ number, vendor, requester and items. */
export const matchesAwardSearch = (award: RfqAwardApproval, search: string): boolean =>
  hasEveryWord(search, () => [
    award.rfqNumber,
    award.vendorName,
    award.requestedByName,
    ...itemWords(award.items),
  ]);

export function filterRfqs(rfqs: readonly RfqRecord[], filters: RfqFilters, today: string): RfqRecord[] {
  return rfqs.filter(
    (rfq) =>
      matchesRfqView(rfq, filters.view, today) &&
      (!filters.vendorId || rfq.vendorIds.includes(filters.vendorId)) &&
      // Plain dates compare as text. An RFQ with no date cannot fall inside a range.
      (!filters.dateFrom || (Boolean(rfq.rfqDate) && rfq.rfqDate >= filters.dateFrom)) &&
      (!filters.dateTo || (Boolean(rfq.rfqDate) && rfq.rfqDate <= filters.dateTo)) &&
      matchesRfqSearch(rfq, filters.search),
  );
}

/** Everybody invited to one of these RFQs, by name, once each. */
export function invitedVendors(rfqs: readonly RfqRecord[]): Array<{ id: string; name: string }> {
  const byId = new Map<string, string>();
  for (const rfq of rfqs) {
    rfq.vendorIds.forEach((id, index) => {
      if (id && !byId.get(id)) byId.set(id, rfq.vendorNames[index] || "Name not recorded");
    });
  }
  return [...byId].map(([id, name]) => ({ id, name })).sort((left, right) => left.name.localeCompare(right.name));
}

export const RFQ_SORTS = [
  { key: "newest", label: "Newest first" },
  { key: "oldest", label: "Oldest first" },
  { key: "due", label: "Quotes due, soonest first" },
  { key: "value", label: "Awarded value, highest first" },
  { key: "number", label: "RFQ number" },
] as const;
export type RfqSort = (typeof RFQ_SORTS)[number]["key"];

/** Raised when: by RFQ date, and within a day by the moment it was saved. */
const byNewest = (left: RfqRecord, right: RfqRecord): number =>
  right.rfqDate.localeCompare(left.rfqDate) ||
  timestampMillis(right.createdAt) - timestampMillis(left.createdAt);

export function sortRfqs(rfqs: readonly RfqRecord[], sort: RfqSort): RfqRecord[] {
  const compare: Record<RfqSort, (left: RfqRecord, right: RfqRecord) => number> = {
    newest: byNewest,
    oldest: (left, right) => byNewest(right, left),
    // RFQs with no due date go last.
    due: (left, right) => (left.dueDate || "9999").localeCompare(right.dueDate || "9999") || byNewest(left, right),
    value: (left, right) => awardedValue(right) - awardedValue(left) || byNewest(left, right),
    number: (left, right) => left.rfqNumber.localeCompare(right.rfqNumber, undefined, { numeric: true }),
  };
  return [...rfqs].sort(compare[sort]);
}

/* ── Export ─────────────────────────────────────────────────────────────────────────────────── */

/** `quotesIn` is how many vendors have answered; an RFQ it does not know gets an empty cell. */
export function rfqExportRows(
  rfqs: readonly RfqRecord[],
  quotesIn: ReadonlyMap<string, number>,
): Array<Record<string, unknown>> {
  return rfqs.map((rfq) => ({
    rfqNumber: rfq.rfqNumber,
    rfqDate: excelDate(rfq.rfqDate),
    dueDate: excelDate(rfq.dueDate),
    status: rfq.status,
    itemCount: rfq.items.length,
    vendorCount: rfq.vendorIds.length,
    quoteCount: quotesIn.get(rfq.id) ?? "",
    vendors: rfq.vendorNames.join(", "),
    awardedCount: awardedItems(rfq).length,
    awardedValue: awardedValue(rfq),
    awardRoute: rfq.workflowEnrolled ? "With approval" : "Direct",
    raisedBy: rfq.createdByName,
    remarks: rfq.remarks,
    closedOn: excelDayOf(rfq.closedAt),
    closedBy: rfq.closedByName,
    closedReason: rfq.closedReason,
  }));
}

export function rfqLineExportRows(rfqs: readonly RfqRecord[]): Array<Record<string, unknown>> {
  return rfqs.flatMap((rfq) =>
    rfq.items.map((item) => ({
      rfqNumber: rfq.rfqNumber,
      rfqDate: excelDate(rfq.rfqDate),
      status: rfq.status,
      boqSlNo: rfqItemRef(item) === "—" ? "" : rfqItemRef(item),
      description: item.description,
      unit: item.unit,
      qty: item.qty,
      indentNumber: item.sourceIndentNumber,
      awardedTo: item.awardedVendorName ?? "",
      awardedRate: item.awardedVendorId ? toNumber(item.awardedRate) : "",
      awardedAmount: item.awardedVendorId ? toNumber(item.awardedAmount) : "",
    })),
  );
}
