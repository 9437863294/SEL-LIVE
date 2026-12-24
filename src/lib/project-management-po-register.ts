/**
 * How the purchase order register reads its orders: what a search looks at, which orders a filter
 * keeps, what "overdue" says in words, what the figures under the list add up, and the Excel rows.
 *
 * Pure (no Firebase, no React) so the reading rules stay unit-testable. Nothing here changes a
 * figure on an order: totals are the stored `totalAmount`s added up.
 */

import { effectivePoQty } from "./project-management-mc-quantity.ts";
import { poValue } from "./project-management-po-commercial.ts";
import {
  PO_STATUSES,
  toNumber,
  type POStatus,
  type PurchaseOrder,
  type PurchaseOrderItem,
} from "./purchase-orders.ts";

/* ── money and dates ────────────────────────────────────────────────────────────────────────── */

const MONEY = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * "₹1,23,456.50" — with its paise. A rate of ₹12.75 shown as ₹13 no longer multiplies out to the
 * amount beside it, so rates, amounts and totals on an order are never rounded for display.
 */
export const formatMoney = (value: unknown): string => MONEY.format(toNumber(value));

/** "₹12.4 L", "₹3.05 Cr" — for a chart's axis, where the whole figure does not fit. */
export function shortMoney(value: unknown): string {
  const amount = toNumber(value);
  const size = Math.abs(amount);
  const short = (divided: number) =>
    new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(divided);
  if (size >= 1e7) return `₹${short(amount / 1e7)} Cr`;
  if (size >= 1e5) return `₹${short(amount / 1e5)} L`;
  if (size >= 1e3) return `₹${short(amount / 1e3)} K`;
  return `₹${short(amount)}`;
}

const DAY_MS = 86_400_000;

/** A plain `YYYY-MM-DD` as a whole day number; `null` when it is not a real date. */
function dayNumber(iso: string | null | undefined): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  if (!match) return null;
  const month = Number(match[2]) - 1;
  const time = Date.UTC(Number(match[1]), month, Number(match[3]));
  return new Date(time).getUTCMonth() === month ? Math.round(time / DAY_MS) : null;
}

/** Whole days from one stored date to another; negative when `to` comes first. */
export function daysBetween(from: string | undefined, to: string | undefined): number | null {
  const start = dayNumber(from);
  const end = dayNumber(to);
  return start === null || end === null ? null : end - start;
}

/**
 * A stored date for an Excel cell. exceljs writes the UTC day of a `Date`, so the day that was
 * typed goes in as UTC midnight — a local midnight in India would open as the day before.
 */
export function excelDay(iso: string | undefined): Date | string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!match || dayNumber(iso) === null) return iso ?? "";
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

/** A Firestore timestamp, `Date`, epoch millis or ISO text in milliseconds; 0 when there is none. */
export function millisOf(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 0 : value.getTime();
  if (typeof value === "object") {
    const candidate = value as { toMillis?: () => number; seconds?: number };
    if (typeof candidate.toMillis === "function") return candidate.toMillis();
    if (typeof candidate.seconds === "number") return candidate.seconds * 1000;
    return 0;
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

/** "23 Dec 2026, 10:45 am" from any of the above; empty when there is no time. */
export function formatMoment(value: unknown): string {
  const millis = millisOf(value);
  if (!millis) return "";
  return new Date(millis).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

export interface PoDue {
  kind: "closed" | "none" | "overdue" | "today" | "upcoming";
  /** Days late when overdue, days left when upcoming. */
  days: number;
  /** "Overdue by 12 days", "Due today", "Due in 5 days"; empty once received or cancelled. */
  text: string;
}

/** Where an order stands against its planned end date, in words. */
export function poDue(po: Pick<PurchaseOrder, "endDate" | "status">, today: string): PoDue {
  if (po.status === "Received" || po.status === "Cancelled") return { kind: "closed", days: 0, text: "" };
  const days = daysBetween(today, po.endDate);
  if (days === null) return { kind: "none", days: 0, text: "No end date" };
  if (days < 0) return { kind: "overdue", days: -days, text: `Overdue by ${plural(-days, "day")}` };
  if (days === 0) return { kind: "today", days: 0, text: "Due today" };
  return { kind: "upcoming", days, text: `Due in ${plural(days, "day")}` };
}

/* ── vendors ────────────────────────────────────────────────────────────────────────────────── */

const tidy = (value: unknown): string => String(value ?? "").trim();

/** One vendor whatever its name is spelt as on an older order: the id, else the name. */
export const poVendorKey = (po: Pick<PurchaseOrder, "vendorId" | "vendorName">): string =>
  tidy(po.vendorId) || `name:${tidy(po.vendorName).toLowerCase()}`;

/** The vendors the orders are with, by name, for the register's filter. */
export function poVendors(
  orders: readonly PurchaseOrder[],
): Array<{ key: string; name: string; count: number }> {
  const vendors = new Map<string, { key: string; name: string; count: number }>();
  for (const po of orders) {
    const key = poVendorKey(po);
    const known = vendors.get(key);
    if (known) known.count += 1;
    else vendors.set(key, { key, name: tidy(po.vendorName) || "No vendor", count: 1 });
  }
  return [...vendors.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/* ── search, filter, sort ───────────────────────────────────────────────────────────────────── */

export const PO_DUE_FILTERS = [
  { value: "all", label: "Any delivery date" },
  { value: "overdue", label: "Overdue" },
  { value: "next7", label: "Due in 7 days" },
  { value: "next30", label: "Due in 30 days" },
  { value: "none", label: "No end date" },
] as const;

export type PoDueFilter = (typeof PO_DUE_FILTERS)[number]["value"];

/** `open` is every order still to be received; `in-approval` is a draft with a request waiting. */
export type PoStatusFilter = "all" | "open" | "in-approval" | POStatus;

export const PO_STATUS_FILTERS: ReadonlyArray<{ value: PoStatusFilter; label: string }> = [
  { value: "all", label: "All statuses" },
  { value: "open", label: "Open (draft or issued)" },
  { value: "in-approval", label: "In issue approval" },
  ...PO_STATUSES.map((status) => ({ value: status, label: status })),
];

export interface PoRegisterFilters {
  search: string;
  status: PoStatusFilter;
  /** A `poVendorKey`, or `all`. */
  vendor: string;
  due: PoDueFilter;
  /** PO date, both ends included. */
  dateFrom: string;
  dateTo: string;
  /** Order value, both ends included; as typed. */
  valueMin: string;
  valueMax: string;
}

export const NO_PO_FILTERS: PoRegisterFilters = {
  search: "",
  status: "all",
  vendor: "all",
  due: "all",
  dateFrom: "",
  dateTo: "",
  valueMin: "",
  valueMax: "",
};

/** How many filters are set, leaving the search out. A date range or a value range counts once. */
export const activePoFilterCount = (filters: PoRegisterFilters): number =>
  [
    filters.status !== "all",
    filters.vendor !== "all",
    filters.due !== "all",
    Boolean(filters.dateFrom || filters.dateTo),
    Boolean(filters.valueMin.trim() || filters.valueMax.trim()),
  ].filter(Boolean).length;

function searchText(po: PurchaseOrder): string {
  const parts: unknown[] = [po.poNumber, po.vendorName, po.vendorCode, ...(po.sourceRfqNumbers ?? [])];
  for (const item of po.items ?? []) parts.push(item.description, item.sourceIndentNumber);
  return parts.map(tidy).join(" ").toLowerCase();
}

export interface PoFilterContext {
  /** `YYYY-MM-DD`. */
  today: string;
  /** Drafts with an issue request still open. */
  inApproval: ReadonlySet<string>;
}

/** The orders that match every filter. Search words may come in any order. */
export function filterPurchaseOrders(
  orders: readonly PurchaseOrder[],
  filters: PoRegisterFilters,
  { today, inApproval }: PoFilterContext,
): PurchaseOrder[] {
  const words = filters.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const min = filters.valueMin.trim() ? toNumber(filters.valueMin) : null;
  const max = filters.valueMax.trim() ? toNumber(filters.valueMax) : null;

  return orders.filter((po) => {
    if (filters.status === "open") {
      if (po.status !== "Draft" && po.status !== "Issued") return false;
    } else if (filters.status === "in-approval") {
      if (po.status !== "Draft" || !inApproval.has(po.id)) return false;
    } else if (filters.status !== "all" && po.status !== filters.status) {
      return false;
    }

    if (filters.vendor !== "all" && poVendorKey(po) !== filters.vendor) return false;

    if (filters.due !== "all") {
      const due = poDue(po, today);
      if (filters.due === "overdue" && due.kind !== "overdue") return false;
      if (filters.due === "none" && due.kind !== "none") return false;
      if (filters.due === "next7" || filters.due === "next30") {
        const limit = filters.due === "next7" ? 7 : 30;
        if (due.kind !== "today" && !(due.kind === "upcoming" && due.days <= limit)) return false;
      }
    }

    // An order without a PO date cannot be said to fall inside a range.
    const poDate = tidy(po.poDate);
    if (filters.dateFrom && (!poDate || poDate < filters.dateFrom)) return false;
    if (filters.dateTo && (!poDate || poDate > filters.dateTo)) return false;

    const value = toNumber(po.totalAmount);
    if (min !== null && value < min) return false;
    if (max !== null && value > max) return false;

    if (!words.length) return true;
    const text = searchText(po);
    return words.every((word) => text.includes(word));
  });
}

export const PO_SORTS = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "due", label: "Delivery due first" },
  { value: "value-high", label: "Highest value" },
  { value: "value-low", label: "Lowest value" },
  { value: "vendor", label: "Vendor A to Z" },
] as const;

export type PoSort = (typeof PO_SORTS)[number]["value"];

/** What each filter is called in the register's address. */
const FILTER_PARAMS: Record<keyof PoRegisterFilters, string> = {
  search: "q",
  status: "status",
  vendor: "vendor",
  due: "due",
  dateFrom: "from",
  dateTo: "to",
  valueMin: "min",
  valueMax: "max",
};

const known = <T extends string>(options: ReadonlyArray<{ value: T }>, value: string | null, fallback: T): T =>
  options.find((option) => option.value === value)?.value ?? fallback;

/** The filters and order the register's address asks for; anything it does not know is left out. */
export function poFiltersFromQuery(query: { get(name: string): string | null }): {
  filters: PoRegisterFilters;
  sort: PoSort;
} {
  const read = (key: keyof PoRegisterFilters) => query.get(FILTER_PARAMS[key]) ?? "";
  const isoOrEmpty = (value: string) => (dayNumber(value) === null ? "" : value.slice(0, 10));
  return {
    filters: {
      search: read("search"),
      status: known(PO_STATUS_FILTERS, read("status"), "all"),
      vendor: read("vendor") || "all",
      due: known(PO_DUE_FILTERS, read("due"), "all"),
      dateFrom: isoOrEmpty(read("dateFrom")),
      dateTo: isoOrEmpty(read("dateTo")),
      valueMin: read("valueMin"),
      valueMax: read("valueMax"),
    },
    sort: known(PO_SORTS, query.get("sort"), "newest"),
  };
}

/**
 * The register's address with these filters in it, so Back from an order, a refresh or a shared link
 * finds the list as it was left. Everything else in the address (the project, the view) is kept.
 */
export function poQueryWithFilters(query: string, filters: PoRegisterFilters, sort: PoSort): string {
  const params = new URLSearchParams(query);
  for (const key of Object.keys(FILTER_PARAMS) as Array<keyof PoRegisterFilters>) {
    const value = filters[key].trim();
    if (value && value !== NO_PO_FILTERS[key]) params.set(FILTER_PARAMS[key], value);
    else params.delete(FILTER_PARAMS[key]);
  }
  if (sort === "newest") params.delete("sort");
  else params.set("sort", sort);
  return params.toString();
}

/** A sorted copy. Orders alike on the chosen measure stay newest first. */
export function sortPurchaseOrders(orders: readonly PurchaseOrder[], sort: PoSort): PurchaseOrder[] {
  const newest = (a: PurchaseOrder, b: PurchaseOrder) =>
    tidy(b.poDate).localeCompare(tidy(a.poDate)) ||
    millisOf(b.createdAt) - millisOf(a.createdAt) ||
    tidy(a.poNumber).localeCompare(tidy(b.poNumber));

  // An order that is closed or has no end date has nothing due, so it goes after the rest.
  const dueKey = (po: PurchaseOrder) =>
    po.status === "Received" || po.status === "Cancelled" || dayNumber(po.endDate) === null
      ? "9999-99-99"
      : tidy(po.endDate);

  const compare: Record<PoSort, (a: PurchaseOrder, b: PurchaseOrder) => number> = {
    newest,
    oldest: (a, b) => newest(b, a),
    due: (a, b) => dueKey(a).localeCompare(dueKey(b)) || newest(a, b),
    "value-high": (a, b) => toNumber(b.totalAmount) - toNumber(a.totalAmount) || newest(a, b),
    "value-low": (a, b) => toNumber(a.totalAmount) - toNumber(b.totalAmount) || newest(a, b),
    vendor: (a, b) => tidy(a.vendorName).localeCompare(tidy(b.vendorName)) || newest(a, b),
  };
  return [...orders].sort(compare[sort]);
}

/* ── the figures under the list ─────────────────────────────────────────────────────────────── */

export interface PoRegisterTotals {
  count: number;
  /** Every order given, cancelled ones included. */
  value: number;
  cancelledCount: number;
  cancelledValue: number;
  overdueCount: number;
}

export function poRegisterTotals(orders: readonly PurchaseOrder[], today: string): PoRegisterTotals {
  const totals: PoRegisterTotals = {
    count: orders.length,
    value: 0,
    cancelledCount: 0,
    cancelledValue: 0,
    overdueCount: 0,
  };
  for (const po of orders) {
    const amount = toNumber(po.totalAmount);
    totals.value += amount;
    if (po.status === "Cancelled") {
      totals.cancelledCount += 1;
      totals.cancelledValue += amount;
    }
    if (poDue(po, today).kind === "overdue") totals.overdueCount += 1;
  }
  return totals;
}

/* ── the BOQ view ───────────────────────────────────────────────────────────────────────────── */

export interface PoBoqQuantities {
  boqQty: number;
  indentQty: number;
  /** On every order that is not cancelled, drafts included. */
  orderedQty: number;
  /** Negative when more has been ordered than the BOQ holds. */
  leftQty: number;
}

/**
 * Three decimals, as quantities are shown, so 0.1 + 0.2 does not leave a crumb "to order". The
 * `|| 0` turns a rounded -0 into 0, which would otherwise print as "-0".
 */
const round3 = (value: number) => Math.round(value * 1000) / 1000 || 0;

export function poBoqQuantities(boqQty: unknown, indentQty: unknown, orderedQty: unknown): PoBoqQuantities {
  const boq = toNumber(boqQty);
  const ordered = toNumber(orderedQty);
  return { boqQty: boq, indentQty: toNumber(indentQty), orderedQty: ordered, leftQty: round3(boq - ordered) };
}

/** What a line still has on order: its quantity less what was cancelled of it. */
export const poItemQty = (item: Pick<PurchaseOrderItem, "qty" | "cancelledQty">): number =>
  effectivePoQty({ orderedQty: toNumber(item.qty), cancelledQty: toNumber(item.cancelledQty) });

/** Quantity on order against each BOQ line, over every order that is not cancelled. */
export function orderedQtyByBoqItem(orders: readonly PurchaseOrder[]): Map<string, number> {
  const ordered = new Map<string, number>();
  for (const po of orders) {
    if (po.status === "Cancelled") continue;
    for (const item of po.items ?? []) {
      if (!item.boqItemId) continue;
      ordered.set(item.boqItemId, (ordered.get(item.boqItemId) ?? 0) + poItemQty(item));
    }
  }
  return ordered;
}

/** Just what the BOQ view reads of a BOQ line; the sheet's own headings are its field names. */
export interface PoBoqItemLite {
  id: string;
  "ERP SL NO"?: string | number;
  "BOQ SL No"?: string | number;
  Description?: string;
  Unit?: string;
  QTY?: string | number;
  "Unit Rate"?: string | number;
  "Total Amount"?: string | number;
  "Scope 1"?: string;
  "Scope 2"?: string;
  "Budget Price"?: string | number;
}

export const PO_BOQ_VIEWS = [
  { value: "all", label: "All items" },
  { value: "left", label: "Still to order" },
  { value: "over", label: "Ordered above the BOQ" },
  { value: "none", label: "Nothing ordered yet" },
] as const;

export type PoBoqView = (typeof PO_BOQ_VIEWS)[number]["value"];

export interface PoBoqRow extends PoBoqQuantities {
  id: string;
  erpSlNo: string;
  boqSlNo: string;
  description: string;
  unit: string;
  unitRate: number;
  budgetPrice: number;
  totalBudget: number;
  totalAmount: number;
}

/** The supply lines of the BOQ, in BOQ order, with what is indented, ordered and left. */
export function poBoqRows(
  items: Iterable<PoBoqItemLite>,
  indentQty: ReadonlyMap<string, number>,
  orderedQty: ReadonlyMap<string, number>,
): PoBoqRow[] {
  return [...items]
    .filter((item) => tidy(item["Scope 2"]).toLowerCase() === "supply")
    .map((item) => {
      const quantities = poBoqQuantities(item.QTY, indentQty.get(item.id), orderedQty.get(item.id));
      const unitRate = toNumber(item["Unit Rate"]);
      const budgetPrice = toNumber(item["Budget Price"]);
      return {
        id: item.id,
        erpSlNo: tidy(item["ERP SL NO"]),
        boqSlNo: tidy(item["BOQ SL No"]),
        description: tidy(item.Description),
        unit: tidy(item.Unit),
        ...quantities,
        unitRate,
        budgetPrice,
        totalBudget: quantities.boqQty * budgetPrice,
        totalAmount: toNumber(item["Total Amount"]) || quantities.boqQty * unitRate,
      };
    })
    .sort((a, b) => a.boqSlNo.localeCompare(b.boqSlNo, undefined, { numeric: true }));
}

export function filterPoBoqRows(rows: readonly PoBoqRow[], search: string, view: PoBoqView): PoBoqRow[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (view === "left" && row.leftQty <= 0) return false;
    if (view === "over" && row.leftQty >= 0) return false;
    if (view === "none" && row.orderedQty > 0) return false;
    if (!words.length) return true;
    const text = `${row.erpSlNo} ${row.boqSlNo} ${row.description}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/* ── Excel ──────────────────────────────────────────────────────────────────────────────────── */

const MONEY_FORMAT = "#,##0.00";
const QTY_FORMAT = "#,##0.###";
const DATE_FORMAT = "dd-mmm-yyyy";

export const PO_EXPORT_COLUMNS = [
  { header: "PO Number", key: "poNumber", width: 24 },
  { header: "PO Date", key: "poDate", width: 13, numFmt: DATE_FORMAT },
  { header: "Vendor Code", key: "vendorCode", width: 14 },
  { header: "Vendor", key: "vendorName", width: 34 },
  { header: "Status", key: "status", width: 12 },
  { header: "Issue Approval", key: "approval", width: 28 },
  { header: "Items", key: "items", width: 8 },
  { header: "Order Value (INR)", key: "value", width: 18, numFmt: MONEY_FORMAT },
  { header: "Discount (INR)", key: "discount", width: 15, numFmt: MONEY_FORMAT },
  { header: "Packing and Forwarding (INR)", key: "packing", width: 18, numFmt: MONEY_FORMAT },
  { header: "Freight (INR)", key: "freight", width: 15, numFmt: MONEY_FORMAT },
  { header: "Insurance (INR)", key: "insurance", width: 15, numFmt: MONEY_FORMAT },
  { header: "Taxable Value (INR)", key: "taxable", width: 18, numFmt: MONEY_FORMAT },
  { header: "GST (%)", key: "gstPct", width: 9, numFmt: "0.##" },
  { header: "GST (INR)", key: "gst", width: 16, numFmt: MONEY_FORMAT },
  { header: "Total Payable (INR)", key: "payable", width: 18, numFmt: MONEY_FORMAT },
  { header: "Start Date", key: "startDate", width: 13, numFmt: DATE_FORMAT },
  { header: "End Date", key: "endDate", width: 13, numFmt: DATE_FORMAT },
  { header: "Delivery", key: "due", width: 20 },
  { header: "Payment Terms", key: "paymentTerms", width: 26 },
  { header: "Delivery Time", key: "deliveryTime", width: 22 },
  { header: "Billed To GSTIN", key: "billToGstin", width: 19 },
  { header: "Deliver To", key: "deliverTo", width: 34 },
  { header: "Source RFQ", key: "rfqs", width: 26 },
  { header: "Raised By", key: "raisedBy", width: 24 },
  { header: "Signed Copy", key: "signed", width: 12 },
];

/**
 * The discount, charges, GST and total of an order. A cell stays empty where the order says nothing:
 * a total without GST in this column would be taken for what the vendor is paid.
 */
function poValueCells(po: PurchaseOrder): Record<string, unknown> {
  const { amounts, taxable, gstPct, gst, payable, hasTerms } = poValue(po);
  if (!hasTerms) return {};
  return {
    discount: amounts.discountAmount || "",
    packing: amounts.packingForwardingAmount || "",
    freight: amounts.freightAmount || "",
    insurance: amounts.insuranceAmount || "",
    taxable,
    ...(gstPct === null ? {} : { gstPct, gst, payable }),
  };
}

/** `approvalText` is the state of each draft's open issue request, by order id. */
export function poExportRows(
  orders: readonly PurchaseOrder[],
  today: string,
  approvalText: ReadonlyMap<string, string>,
): Array<Record<string, unknown>> {
  return orders.map((po) => ({
    poNumber: po.poNumber,
    poDate: excelDay(po.poDate),
    vendorCode: tidy(po.vendorCode),
    vendorName: tidy(po.vendorName),
    status: po.status,
    approval: approvalText.get(po.id) ?? "",
    items: po.items?.length ?? 0,
    value: toNumber(po.totalAmount),
    ...poValueCells(po),
    startDate: excelDay(po.startDate),
    endDate: excelDay(po.endDate),
    due: poDue(po, today).text,
    paymentTerms: tidy(po.paymentTerms),
    deliveryTime: tidy(po.deliveryTime),
    billToGstin: tidy(po.billToGstin),
    deliverTo: tidy(po.deliverTo),
    rfqs: (po.sourceRfqNumbers ?? []).join(", "),
    raisedBy: tidy(po.createdByName),
    signed: po.approvedDocumentUrl ? "Yes" : "No",
  }));
}

export const PO_BOQ_EXPORT_COLUMNS = [
  { header: "ERP SL No", key: "erpSlNo", width: 13 },
  { header: "BOQ SL No", key: "boqSlNo", width: 14 },
  { header: "Description", key: "description", width: 50 },
  { header: "Unit", key: "unit", width: 9 },
  { header: "BOQ Qty", key: "boqQty", width: 13, numFmt: QTY_FORMAT },
  { header: "Indent Qty", key: "indentQty", width: 13, numFmt: QTY_FORMAT },
  { header: "Ordered Qty", key: "orderedQty", width: 13, numFmt: QTY_FORMAT },
  { header: "Left to Order", key: "leftQty", width: 14, numFmt: QTY_FORMAT },
  { header: "Unit Rate (INR)", key: "unitRate", width: 15, numFmt: MONEY_FORMAT },
  { header: "Budget Price (INR)", key: "budgetPrice", width: 17, numFmt: MONEY_FORMAT },
  { header: "Total Budget (INR)", key: "totalBudget", width: 18, numFmt: MONEY_FORMAT },
  { header: "Total Amount (INR)", key: "totalAmount", width: 18, numFmt: MONEY_FORMAT },
];

export const PO_LINE_EXPORT_COLUMNS = [
  { header: "PO Number", key: "poNumber", width: 24 },
  { header: "PO Date", key: "poDate", width: 13, numFmt: DATE_FORMAT },
  { header: "Vendor", key: "vendorName", width: 34 },
  { header: "Status", key: "status", width: 12 },
  { header: "Line", key: "line", width: 7 },
  { header: "BOQ SL No", key: "boqSlNo", width: 14 },
  { header: "Description", key: "description", width: 50 },
  { header: "Unit", key: "unit", width: 9 },
  { header: "Quantity", key: "qty", width: 13, numFmt: QTY_FORMAT },
  { header: "Rate (INR)", key: "rate", width: 14, numFmt: MONEY_FORMAT },
  { header: "Amount (INR)", key: "amount", width: 17, numFmt: MONEY_FORMAT },
  { header: "Source RFQ", key: "rfq", width: 24 },
  { header: "Source Indent", key: "indent", width: 24 },
];

/** One row per line of each order, in the order's own order. */
export function poLineExportRows(
  orders: readonly PurchaseOrder[],
  boqSlNoOf: (boqItemId: string) => string,
): Array<Record<string, unknown>> {
  return orders.flatMap((po) =>
    (po.items ?? []).map((item, index) => ({
      poNumber: po.poNumber,
      poDate: excelDay(po.poDate),
      vendorName: tidy(po.vendorName),
      status: po.status,
      line: index + 1,
      boqSlNo: item.boqItemId ? boqSlNoOf(item.boqItemId) : "",
      description: tidy(item.description),
      unit: tidy(item.unit),
      qty: toNumber(item.qty),
      rate: toNumber(item.rate),
      amount: toNumber(item.amount),
      rfq: tidy(item.sourceRfqNumber),
      indent: tidy(item.sourceIndentNumber),
    })),
  );
}
