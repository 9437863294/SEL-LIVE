/**
 * What the Manufacturing Clearance screens work out about the clearances they show: quantities by
 * unit, filters and sorting, who decided a clearance and why, why a purchase order line cannot be
 * chosen, what is wrong with a typed quantity, and the rows of the Excel file.
 *
 * Every verdict on a quantity is the ledger's own (`project-management-mc-quantity.ts`); this file
 * only says it in plainer words. The general parts — units, typed numbers, days, timestamps — are
 * shared with `project-management-inspection-register.ts`.
 *
 * Pure (no Firebase, no React), so it runs under `node --test`.
 */

import { isSentBack, stageIndexNow } from "./project-management-decision-stages.ts";
import {
  buildMcRegisterRows,
  canSelectPoLine,
  poLineKey,
  validateMcItemQty,
  type McHeader,
  type McHeaderStatus,
  type McItem,
  type McItemStatus,
  type McRegisterRow,
  type PoLineLedger,
} from "./project-management-mc-quantity.ts";
import { formatQuantity, toNumber } from "./quantity-format.ts";
import type { ExcelColumn } from "./report-excel.ts";
import type { WorkflowStep } from "./types.ts";

const EPSILON = 0.0005;
export const round3 = (value: number): number => Math.round(value * 1000) / 1000;
export const cleanText = (value: unknown): string => String(value ?? "").trim();
export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${formatQuantity(count)} ${count === 1 ? one : many}`;

/* ── Quantities ─────────────────────────────────────────────────────────────────────────────── */

/** "1,250.5 MT"; just the number when the line has no unit. */
export const qtyWithUnit = (value: number, unit?: string): string =>
  `${formatQuantity(round3(value))} ${cleanText(unit)}`.trim();

/** One unit's share of a document. Tonnes and numbers are never added together. */
export interface UnitQty {
  unit: string;
  qty: number;
}

export function sumByUnit(entries: Iterable<UnitQty>): UnitQty[] {
  const byUnit = new Map<string, UnitQty>();
  for (const entry of entries) {
    const unit = cleanText(entry.unit);
    const known = byUnit.get(unit.toLowerCase());
    if (known) known.qty = round3(known.qty + toNumber(entry.qty));
    else byUnit.set(unit.toLowerCase(), { unit, qty: round3(toNumber(entry.qty)) });
  }
  return [...byUnit.values()];
}

/**
 * "120 Nos + 3.5 MT". No entries at all means nothing is known yet and reads "—"; entries that come
 * to nothing read "0", so an accepted quantity of zero never looks like a result still awaited.
 */
export function unitTotalText(totals: readonly UnitQty[], max = Number.POSITIVE_INFINITY): string {
  if (!totals.length) return "—";
  const parts = totals.filter((total) => total.qty > 0).map((total) => qtyWithUnit(total.qty, total.unit));
  if (!parts.length) return "0";
  if (parts.length <= max) return parts.join(" + ");
  return `${parts.slice(0, max).join(" + ")} + ${plural(parts.length - max, "more unit")}`;
}

/**
 * A quantity as somebody typed it: "1,250.5" → 1250.5. Null when the box is blank or holds something
 * that is not a number, so an empty box is never taken for a zero.
 */
export function parseQtyInput(value: string | undefined): number | null {
  const typed = cleanText(value).replace(/,/g, "");
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(typed)) return null;
  const parsed = Number(typed);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Quantities are kept to three decimals; a fourth would be rounded away without a word. */
export const hasTooManyDecimals = (value: number): boolean => Math.abs(value - round3(value)) > 1e-9;

/* ── Days and moments ───────────────────────────────────────────────────────────────────────── */

const DAY_MS = 86_400_000;

/** A stored `YYYY-MM-DD` as a whole day number; null when it is not a real calendar day. */
function dayNumber(iso: string | undefined): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleanText(iso));
  if (!match) return null;
  const month = Number(match[2]) - 1;
  const time = Date.UTC(Number(match[1]), month, Number(match[3]));
  return new Date(time).getUTCMonth() === month ? Math.round(time / DAY_MS) : null;
}

/** Whole days from one stored day to another, negative when `to` comes first; null when unusable. */
export function daysBetweenIso(from: string | undefined, to: string | undefined): number | null {
  const start = dayNumber(from);
  const end = dayNumber(to);
  return start === null || end === null ? null : end - start;
}

/**
 * What is wrong with a date in a form, or undefined when nothing is. A date box accepts the year
 * "0026" while somebody is typing 2026, and that year ends up inside the document number.
 */
export function checkDay(value: string, label = "date"): string | undefined {
  if (!cleanText(value)) return `Choose the ${label}.`;
  if (dayNumber(value) === null) return `The ${label} is not a real date.`;
  const year = Number(value.slice(0, 4));
  return year < 2000 || year > 2100 ? "Check the year." : undefined;
}

/** A Firestore timestamp, `Date` or epoch milliseconds; 0 when there is none. */
export function stampMillis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 0 : value.getTime();
  if (typeof value === "object") {
    const stamp = value as { toMillis?: () => number; seconds?: number };
    if (typeof stamp.toMillis === "function") return stamp.toMillis();
    if (typeof stamp.seconds === "number") return stamp.seconds * 1000;
  }
  return 0;
}

/** "23 Dec 2026, 10:45 am"; empty when there is no time. */
export function stampText(value: unknown): string {
  const millis = stampMillis(value);
  if (!millis) return "";
  return new Date(millis).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** "23 Dec 2026"; empty when there is no time. */
export function stampDayText(value: unknown): string {
  const millis = stampMillis(value);
  if (!millis) return "";
  return new Date(millis).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

/** The calendar day a moment fell on here, as the forms store a day: "2026-12-23"; empty when there is no time. */
export function stampIsoDay(value: unknown): string {
  const millis = stampMillis(value);
  if (!millis) return "";
  const local = new Date(millis);
  const [month, day] = [local.getMonth() + 1, local.getDate()].map((part) => String(part).padStart(2, "0"));
  return `${local.getFullYear()}-${month}-${day}`;
}

/**
 * A stored day for an Excel cell. The workbook takes the UTC day of a `Date`, so the day that was
 * typed goes in as UTC midnight: a local midnight in India would open as the day before.
 */
export function excelDay(iso: string | undefined): Date | string {
  const day = dayNumber(iso);
  return day === null ? cleanText(iso) : new Date(day * DAY_MS);
}

/** The same for a timestamp: the calendar day it fell on here. */
export function excelStampDay(value: unknown): Date | string {
  const millis = stampMillis(value);
  if (!millis) return "";
  const local = new Date(millis);
  return new Date(Date.UTC(local.getFullYear(), local.getMonth(), local.getDate()));
}

export const EXCEL_DATE = "dd-mmm-yyyy";
export const EXCEL_QTY = "#,##0.###";

/* ── Statuses and views ─────────────────────────────────────────────────────────────────────── */

export type StatusTone = "neutral" | "info" | "progress" | "success" | "warning" | "danger";

export const MC_STATUS_TEXT: Record<McHeaderStatus, string> = {
  Draft: "Draft",
  Submitted: "Awaiting decision",
  "Partially Approved": "Partly approved",
  Approved: "Approved",
  Rejected: "Rejected",
  Cancelled: "Withdrawn",
};

export const MC_STATUS_TONE: Record<McHeaderStatus, StatusTone> = {
  Draft: "neutral",
  Submitted: "warning",
  "Partially Approved": "warning",
  Approved: "success",
  Rejected: "danger",
  Cancelled: "neutral",
};

const MC_ITEM_TEXT: Record<McItemStatus, string> = {
  Pending: "Awaiting decision",
  Approved: "Approved",
  Returned: "Returned",
  Rejected: "Rejected",
  Cancelled: "Withdrawn",
};

const MC_ITEM_TONE: Record<McItemStatus, StatusTone> = {
  Pending: "warning",
  Approved: "success",
  Returned: "warning",
  Rejected: "danger",
  Cancelled: "neutral",
};

/** A line's own state. A line of a draft is stored as Pending, but nobody has been asked yet. */
export function mcLineStatus(
  item: Pick<McItem, "status">,
  header: Pick<McHeader, "status">,
): { text: string; tone: StatusTone } {
  if (header.status === "Draft") return { text: "Not submitted", tone: "neutral" };
  return {
    text: MC_ITEM_TEXT[item.status] ?? cleanText(item.status),
    tone: MC_ITEM_TONE[item.status] ?? "neutral",
  };
}

export const MC_VIEWS = [
  { key: "all", label: "All clearances" },
  { key: "Draft", label: "Drafts" },
  { key: "Submitted", label: "Awaiting decision" },
  { key: "Approved", label: "Approved" },
  { key: "Rejected", label: "Rejected" },
  { key: "Cancelled", label: "Withdrawn" },
] as const;
export type McView = (typeof MC_VIEWS)[number]["key"];

/** The view an address names. One it does not know is the whole register, never a blank one. */
export const parseMcView = (value: string | null | undefined): McView =>
  MC_VIEWS.find((view) => view.key === value)?.key ?? "all";

export const isMcAwaitingDecision = (status: McHeaderStatus): boolean =>
  status === "Submitted" || status === "Partially Approved";

export const matchesMcView = (status: McHeaderStatus, view: McView): boolean =>
  view === "all" || (view === "Submitted" ? isMcAwaitingDecision(status) : status === view);

/* ── The register ───────────────────────────────────────────────────────────────────────────── */

/** What a clearance document holds besides the fields the ledger reads. */
export interface McHeaderRecord extends McHeader {
  submittedAt?: unknown;
  submittedByName?: string;
  decidedAt?: unknown;
  decidedByName?: string;
  decisionRemarks?: string;
}

/** One clearance as the register lists it. */
export interface McRegisterRecord extends McRegisterRow {
  /** The clearance id again, under the name the responsive list keys its rows by. */
  id: string;
  header: McHeaderRecord;
  items: McItem[];
  vendorKey: string;
  poIds: string[];
  poNumbers: string[];
  /** "Tower Structure", or "Tower Structure and 3 more". */
  itemLabel: string;
  totals: UnitQty[];
  searchText: string;
}

/** "Tower Structure and 3 more", from the descriptions of a document's lines. */
export function itemLabelOf(items: readonly { itemDescription: string }[]): string {
  const names = items.map((item) => cleanText(item.itemDescription)).filter(Boolean);
  return names.length > 1 ? `${names[0]} and ${names.length - 1} more` : (names[0] ?? "");
}

const naturally = (a: unknown, b: unknown): number =>
  cleanText(a).localeCompare(cleanText(b), "en", { numeric: true, sensitivity: "base" });

/** By purchase order, then by item, as the forms list them. They are stored in no order at all. */
export const inLineOrder = <T extends { poNumber: string; itemDescription: string }>(
  lines: readonly T[],
): T[] =>
  [...lines].sort(
    (a, b) => naturally(a.poNumber, b.poNumber) || naturally(a.itemDescription, b.itemDescription),
  );

export function buildMcRegister(
  headers: readonly McHeader[],
  items: readonly McItem[],
): McRegisterRecord[] {
  const itemsByMc = new Map<string, McItem[]>();
  for (const item of items) {
    const list = itemsByMc.get(item.mcId);
    if (list) list.push(item);
    else itemsByMc.set(item.mcId, [item]);
  }
  const headerById = new Map(headers.map((header) => [header.id, header]));

  return buildMcRegisterRows(headers, items).map((row) => {
    const header = headerById.get(row.mcId)!;
    const own = itemsByMc.get(row.mcId) ?? [];
    // Withdrawing a clearance cancels its lines. The register still says what it had asked for.
    const live = own.filter((item) => item.status !== "Cancelled");
    const shown = inLineOrder(header.status === "Cancelled" || !live.length ? own : live);
    const vendorName = cleanText(row.vendorName);
    const poNumbers = [...new Set(shown.map((item) => cleanText(item.poNumber)).filter(Boolean))];
    return {
      ...row,
      // An older record may lack either; a missing one must not stop the register from sorting.
      mcNumber: cleanText(row.mcNumber) || "No number",
      mcDate: cleanText(row.mcDate),
      vendorName,
      poCount: new Set(shown.map((item) => item.poId)).size,
      itemCount: shown.length,
      id: row.mcId,
      header,
      items: shown,
      vendorKey: cleanText(header.vendorId) || vendorName.toLowerCase(),
      poIds: [...new Set(shown.map((item) => item.poId))],
      poNumbers,
      itemLabel: itemLabelOf(shown),
      totals: sumByUnit(shown.map((item) => ({ unit: item.unit, qty: item.currentMcQty }))),
      searchText: [
        row.mcNumber,
        vendorName,
        ...poNumbers,
        ...shown.map((item) => item.itemDescription),
        header.remarks,
        header.createdByName,
      ]
        .map(cleanText)
        .join(" ")
        .toLowerCase(),
    };
  });
}

/**
 * The day each order line was first cleared, among the clearances that stand; by `poLineKey`. A line
 * whose decision has no date on record is left out.
 */
export function firstClearedDays(
  headers: readonly McHeaderRecord[],
  items: readonly McItem[],
): Map<string, string> {
  const headerById = new Map(headers.map((header) => [header.id, header]));
  const days = new Map<string, string>();
  for (const item of items) {
    const header = headerById.get(item.mcId);
    if (item.status !== "Approved" || !header) continue;
    if (header.status === "Rejected" || header.status === "Cancelled") continue;
    const day = stampIsoDay(header.decidedAt);
    const key = poLineKey(item.poId, item.poLineId);
    const known = days.get(key);
    if (day && (!known || day < known)) days.set(key, day);
  }
  return days;
}

export function mcViewCounts(records: readonly McRegisterRecord[]): Record<McView, number> {
  const counts = Object.fromEntries(MC_VIEWS.map((view) => [view.key, 0])) as Record<McView, number>;
  for (const record of records) {
    for (const view of MC_VIEWS) if (matchesMcView(record.status, view.key)) counts[view.key] += 1;
  }
  return counts;
}

/** The filters both registers share; each adds its own view. */
export interface DocumentFilters {
  search: string;
  /** A `vendorKey`; empty for every vendor. */
  vendor: string;
  /** A purchase order id; empty for every order. */
  po: string;
  /** Document dates, `YYYY-MM-DD`; either end may be left open. */
  from: string;
  to: string;
}

export const NO_DOCUMENT_FILTERS: DocumentFilters = { search: "", vendor: "", po: "", from: "", to: "" };

/** How many filters are set, leaving the search out. A date range counts once. */
export const activeDocumentFilters = (filters: DocumentFilters): number =>
  [Boolean(filters.vendor), Boolean(filters.po), Boolean(filters.from || filters.to)].filter(Boolean).length;

/** Whether one document passes the shared filters. `day` is the document's own date. */
export function matchesDocumentFilters(
  record: { vendorKey: string; poIds: readonly string[]; searchText: string },
  day: string,
  filters: DocumentFilters,
): boolean {
  // The two dates are the ends of a range, whichever was picked first.
  const [from, to] =
    filters.from && filters.to && filters.from > filters.to
      ? [filters.to, filters.from]
      : [filters.from, filters.to];
  return (
    (!filters.vendor || record.vendorKey === filters.vendor) &&
    (!filters.po || record.poIds.includes(filters.po)) &&
    // A document with no date cannot fall inside a range.
    (!from || (day !== "" && day >= from)) &&
    (!to || (day !== "" && day <= to)) &&
    filters.search
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .every((word) => record.searchText.includes(word))
  );
}

export const filterMcRegister = (
  records: readonly McRegisterRecord[],
  view: McView,
  filters: DocumentFilters,
): McRegisterRecord[] =>
  records.filter(
    (record) =>
      matchesMcView(record.status, view) && matchesDocumentFilters(record, record.mcDate, filters),
  );

export const DOCUMENT_SORTS = [
  { key: "newest", label: "Newest first" },
  { key: "oldest", label: "Oldest first" },
  { key: "vendor", label: "Vendor, A to Z" },
] as const;
export type DocumentSort = (typeof DOCUMENT_SORTS)[number]["key"];

/** Orders documents by their date, then number; a document with no vendor goes last, not first. */
export function sortDocuments<T extends { vendorName: string }>(
  records: readonly T[],
  sort: DocumentSort,
  read: (record: T) => { day: string; number: string },
): T[] {
  const newest = (a: T, b: T) => {
    const [left, right] = [read(a), read(b)];
    return right.day.localeCompare(left.day) || right.number.localeCompare(left.number);
  };
  return [...records].sort((a, b) => {
    if (sort === "oldest") return newest(b, a);
    if (sort === "vendor") {
      return (
        Number(!a.vendorName) - Number(!b.vendorName) ||
        a.vendorName.localeCompare(b.vendorName, "en", { sensitivity: "base" }) ||
        newest(a, b)
      );
    }
    return newest(a, b);
  });
}

export const sortMcRegister = (
  records: readonly McRegisterRecord[],
  sort: DocumentSort,
): McRegisterRecord[] =>
  sortDocuments(records, sort, (record) => ({ day: record.mcDate, number: record.mcNumber }));

export interface FilterOption {
  value: string;
  label: string;
}

/** The vendors and purchase orders the listed documents name, for the filters. */
export function documentOptions(
  records: readonly {
    vendorKey: string;
    vendorName: string;
    items: readonly { poId: string; poNumber: string }[];
  }[],
): { vendors: FilterOption[]; purchaseOrders: FilterOption[] } {
  const vendors = new Map<string, string>();
  const purchaseOrders = new Map<string, string>();
  for (const record of records) {
    if (record.vendorKey) vendors.set(record.vendorKey, record.vendorName || "Unnamed vendor");
    for (const item of record.items) {
      if (item.poId) purchaseOrders.set(item.poId, cleanText(item.poNumber) || "No PO number");
    }
  }
  const options = (map: Map<string, string>): FilterOption[] =>
    [...map]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base", numeric: true }));
  return { vendors: options(vendors), purchaseOrders: options(purchaseOrders) };
}

/** Whole days a clearance has waited for its decision; null once decided, or with no usable date. */
export function mcDaysWaiting(
  record: Pick<McRegisterRecord, "status" | "mcDate">,
  today: string,
): number | null {
  if (!isMcAwaitingDecision(record.status)) return null;
  const days = daysBetweenIso(record.mcDate, today);
  return days !== null && days >= 0 ? days : null;
}

export const waitingText = (days: number | null): string =>
  days === null ? "" : days === 0 ? "Raised today" : `Waiting ${plural(days, "day")}`;

/** "Rejected by A. Kumar on 23 Dec 2026"; empty while no decision is recorded. */
export function mcDecisionText(header: McHeaderRecord): string {
  const word: Partial<Record<McHeaderStatus, string>> = {
    Approved: "Approved",
    "Partially Approved": "Partly approved",
    Rejected: "Rejected",
    Cancelled: "Withdrawn",
  };
  const verb = word[header.status];
  if (!verb) return "";
  const by = cleanText(header.decidedByName);
  const on = stampDayText(header.decidedAt);
  return [verb, by ? `by ${by}` : "", on ? `on ${on}` : ""].filter(Boolean).join(" ");
}

/* ── Choosing purchase order lines ──────────────────────────────────────────────────────────── */

export interface LineAvailability {
  /**
   * `ready` can be chosen. `held` is waiting on documents already raised, `done` has nothing left,
   * and `waiting` needs the step before this one.
   */
  state: "ready" | "held" | "done" | "waiting";
  /** A few words for a badge. */
  label: string;
  /** Why the line cannot be chosen; empty when it can. */
  reason: string;
}

/** Whether a line can go on a new clearance and, when it cannot, why. */
export function mcLineAvailability(ledger: PoLineLedger): LineAvailability {
  if (canSelectPoLine(ledger)) return { state: "ready", label: "Available", reason: "" };
  if (ledger.effectiveQty <= EPSILON) {
    return {
      state: "done",
      label: "Cancelled on the PO",
      reason: "This quantity is cancelled on the purchase order, so there is nothing to clear.",
    };
  }
  if (ledger.fullyCleared) {
    return {
      state: "done",
      label: "Fully cleared",
      reason: `All ${qtyWithUnit(ledger.effectiveQty, ledger.unit)} is already cleared.`,
    };
  }
  return {
    state: "held",
    label: "Awaiting decision",
    reason: `The remaining ${qtyWithUnit(ledger.reservedQty, ledger.unit)} is on clearances still awaiting a decision.`,
  };
}

/** The mistakes a quantity box can hold whatever the ledger says. */
export function checkTypedQty(input: string): string | undefined {
  const qty = parseQtyInput(input);
  if (qty === null) return cleanText(input) ? "Enter a number." : "Enter the quantity, or untick this line.";
  if (qty <= 0) return "The quantity must be more than zero.";
  return hasTooManyDecimals(qty) ? "Use three decimals at most." : undefined;
}

/** What is wrong with the quantity typed against a chosen line, or undefined when nothing is. */
export function checkMcLineQty(input: string, ledger: PoLineLedger): string | undefined {
  const typed = checkTypedQty(input);
  if (typed) return typed;
  const verdict = validateMcItemQty(parseQtyInput(input)!, ledger);
  if (verdict.ok) return undefined;
  const { reason } = mcLineAvailability(ledger);
  return reason || `Only ${qtyWithUnit(ledger.availableQty, ledger.unit)} is left to clear on this line.`;
}

/** One thing wrong with a form; `field` names the box it belongs to. */
export interface FormProblem {
  field: string;
  message: string;
}

/** What stands in the way of saving a clearance, in the order the form shows it. */
export function checkMcForm(input: {
  vendorId: string;
  mcDate: string;
  lines: ReadonlyArray<{ key: string; qty: string }>;
  ledgers: ReadonlyMap<string, PoLineLedger>;
}): FormProblem[] {
  const problems: FormProblem[] = [];
  if (!input.vendorId) problems.push({ field: "vendor", message: "Choose the vendor." });
  const date = checkDay(input.mcDate, "clearance date");
  if (date) problems.push({ field: "date", message: date });
  if (!input.lines.length) {
    problems.push({ field: "lines", message: "Tick at least one line to clear." });
  }
  for (const line of input.lines) {
    const ledger = input.ledgers.get(line.key);
    const message = ledger
      ? checkMcLineQty(line.qty, ledger)
      : "This line is no longer on the purchase order. Untick it.";
    if (message) problems.push({ field: `qty-${line.key}`, message });
  }
  return problems;
}

/** What stays free on a line once the typed quantity is taken off; null while nothing usable is typed. */
export function leftAfter(input: string | undefined, availableQty: number): number | null {
  const qty = parseQtyInput(input);
  return qty === null || qty < 0 ? null : Math.max(0, round3(availableQty - qty));
}

/* ── Excel ──────────────────────────────────────────────────────────────────────────────────── */

/**
 * One row per line, so every quantity stands beside its own unit. `waitingAt` says at which approval
 * stage a clearance waits, and with whom; the column is left out while none does.
 */
export function mcRegisterExport(
  records: readonly McRegisterRecord[],
  waitingAt: (record: McRegisterRecord) => string = () => "",
): {
  columns: ExcelColumn[];
  rows: Array<Record<string, unknown>>;
} {
  const hasStages = records.some((record) => waitingAt(record));
  const columns: ExcelColumn[] = [
    { header: "MC no.", key: "number", width: 24 },
    { header: "MC date", key: "date", width: 13, numFmt: EXCEL_DATE },
    { header: "Status", key: "status", width: 18 },
    ...(hasStages ? [{ header: "Waiting at", key: "waitingAt", width: 36 }] : []),
    { header: "Vendor", key: "vendor", width: 32 },
    { header: "Purchase order", key: "po", width: 22 },
    { header: "Item", key: "item", width: 50 },
    { header: "Unit", key: "unit", width: 9 },
    { header: "Quantity", key: "qty", width: 13, numFmt: EXCEL_QTY },
    { header: "Line status", key: "lineStatus", width: 18 },
    { header: "Raised by", key: "raisedBy", width: 24 },
    { header: "Submitted on", key: "submitted", width: 14, numFmt: EXCEL_DATE },
    { header: "Decided by", key: "decidedBy", width: 24 },
    { header: "Decided on", key: "decided", width: 13, numFmt: EXCEL_DATE },
    { header: "Reason", key: "reason", width: 40 },
    { header: "Remarks", key: "remarks", width: 40 },
  ];
  const rows = records.flatMap((record): Array<Record<string, unknown>> => {
    const { header } = record;
    const shared = {
      number: record.mcNumber,
      date: excelDay(record.mcDate),
      status: MC_STATUS_TEXT[record.status] ?? record.status,
      ...(hasStages ? { waitingAt: waitingAt(record) } : {}),
      vendor: record.vendorName,
      raisedBy: cleanText(header.createdByName),
      submitted: excelStampDay(header.submittedAt),
      decidedBy: cleanText(header.decidedByName),
      decided: excelStampDay(header.decidedAt),
      reason: cleanText(header.decisionRemarks),
      remarks: cleanText(header.remarks),
    };
    if (!record.items.length) return [{ ...shared, po: "", item: "", unit: "", qty: "", lineStatus: "" }];
    return record.items.map((item) => ({
      ...shared,
      po: cleanText(item.poNumber),
      item: cleanText(item.itemDescription),
      unit: cleanText(item.unit),
      qty: round3(toNumber(item.currentMcQty)),
      lineStatus: mcLineStatus(item, header).text,
    }));
  });
  return { columns, rows };
}

/* ── The dashboard ──────────────────────────────────────────────────────────────────────────── */

/** How far the order lines sharing one unit have come. */
export interface UnitProgress {
  unit: string;
  lines: number;
  /** What there is to do: ordered for a clearance, cleared for an inspection. */
  total: number;
  /** Cleared, or accepted. */
  done: number;
  /** On documents still awaiting their decision or result. */
  waiting: number;
  /** Free for a new document. */
  left: number;
  /** Rejected so far and back among what is left; always zero for a clearance. */
  rejected: number;
}

/** Adds lines up by unit, the most used unit first. A line with nothing to do is left out. */
export function progressByUnit(lines: Iterable<Omit<UnitProgress, "lines">>): UnitProgress[] {
  const byUnit = new Map<string, UnitProgress>();
  for (const line of lines) {
    if (line.total <= EPSILON) continue;
    const key = cleanText(line.unit).toLowerCase();
    let sum = byUnit.get(key);
    if (!sum) {
      sum = { unit: cleanText(line.unit), lines: 0, total: 0, done: 0, waiting: 0, left: 0, rejected: 0 };
      byUnit.set(key, sum);
    }
    sum.lines += 1;
    sum.total = round3(sum.total + line.total);
    sum.done = round3(sum.done + line.done);
    sum.waiting = round3(sum.waiting + line.waiting);
    sum.left = round3(sum.left + line.left);
    sum.rejected = round3(sum.rejected + line.rejected);
  }
  return [...byUnit.values()].sort((a, b) => b.lines - a.lines || naturally(a.unit, b.unit));
}

/** One month of a dashboard chart. */
export interface TrendMonth {
  /** "2026-12". */
  key: string;
  label: string;
  count: number;
  value: number;
}

/** The six calendar months up to the one `today` falls in, oldest first, with nothing in them yet. */
export function lastSixMonths(today: string): TrendMonth[] {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7)) - 1;
  return Array.from({ length: 6 }, (_, index) => {
    const start = new Date(Date.UTC(year, month - 5 + index, 1));
    return {
      key: start.toISOString().slice(0, 7),
      label: start.toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" }),
      count: 0,
      value: 0,
    };
  });
}

/** The calendar month a moment fell in here, as "2026-12"; empty when there is no time. */
export const stampMonth = (value: unknown): string => stampIsoDay(value).slice(0, 7);

export interface McDashboard {
  counts: Record<McView, number>;
  vendors: number;
  /** How long the oldest undecided clearance has waited; null when none is waiting. */
  longestWait: number | null;
  /** Purchase order lines, leaving out any cancelled on the order. */
  lines: { total: number; cleared: number; partly: number; untouched: number };
  units: UnitProgress[];
  /** Lines whose drafts together ask for more than is left to clear. */
  overdrafted: number;
  /** Lines cleared for more than is on the order now. */
  overcleared: number;
  thisMonth: {
    raised: number;
    raisedQty: UnitQty[];
    approved: number;
    approvedQty: UnitQty[];
    rejected: number;
    withdrawn: number;
  };
  /** `count` is clearances raised, `value` the order lines cleared. */
  months: TrendMonth[];
}

export function readMcDashboard(
  records: readonly McRegisterRecord[],
  ledgers: readonly PoLineLedger[],
  today: string,
): McDashboard {
  const month = today.slice(0, 7);
  const ordered = ledgers.filter((ledger) => ledger.effectiveQty > EPSILON);
  const raised = records.filter((record) => record.status !== "Draft");
  const raisedNow = raised.filter((record) => record.mcDate.startsWith(month));
  const decidedNow = (status: McHeaderStatus) =>
    records.filter((record) => record.status === status && stampMonth(record.header.decidedAt) === month);
  const clearedItems = (record: McRegisterRecord) => record.items.filter((item) => item.status === "Approved");
  const quantities = (items: readonly McItem[]) =>
    sumByUnit(items.map((item) => ({ unit: item.unit, qty: item.currentMcQty })));
  const approvedNow = decidedNow("Approved");

  const months = lastSixMonths(today);
  const monthByKey = new Map(months.map((entry) => [entry.key, entry]));
  for (const record of raised) {
    const raisedIn = monthByKey.get(record.mcDate.slice(0, 7));
    if (raisedIn) raisedIn.count += 1;
    if (record.status !== "Approved" && record.status !== "Partially Approved") continue;
    const decidedIn = monthByKey.get(stampMonth(record.header.decidedAt));
    if (decidedIn) decidedIn.value += clearedItems(record).length;
  }

  const waits = records.flatMap((record) => mcDaysWaiting(record, today) ?? []);
  const linesWith = (status: PoLineLedger["status"]) => ordered.filter((ledger) => ledger.status === status).length;

  return {
    counts: mcViewCounts(records),
    vendors: new Set(records.map((record) => record.vendorKey).filter(Boolean)).size,
    longestWait: waits.length ? Math.max(...waits) : null,
    lines: {
      total: ordered.length,
      cleared: linesWith("Fully Cleared"),
      partly: linesWith("Partially Cleared"),
      untouched: linesWith("Not Cleared"),
    },
    units: progressByUnit(
      ordered.map((ledger) => ({
        unit: ledger.unit,
        total: ledger.effectiveQty,
        done: ledger.approvedQty,
        waiting: ledger.reservedQty,
        left: ledger.availableQty,
        rejected: 0,
      })),
    ),
    overdrafted: ordered.filter((ledger) => ledger.draftQty > ledger.availableQty + EPSILON).length,
    overcleared: ledgers.filter((ledger) => ledger.approvedQty > ledger.effectiveQty + EPSILON).length,
    thisMonth: {
      raised: raisedNow.length,
      raisedQty: quantities(raisedNow.flatMap((record) => record.items)),
      approved: approvedNow.length,
      approvedQty: quantities(approvedNow.flatMap(clearedItems)),
      rejected: decidedNow("Rejected").length,
      withdrawn: decidedNow("Cancelled").length,
    },
    months,
  };
}

/** Requests waiting in an approval that runs in stages. */
export interface ApprovalQueue {
  /** At a stage. */
  open: number;
  /** How many wait at each stage, by its place. */
  byStage: number[];
  /** Back with whoever submitted them, to be corrected and submitted again. */
  sentBack: number;
  overdue: number;
  /** Nobody is set to act on them. */
  unowned: number;
  /** Still open although every stage was taken away, so no stage page lists them. */
  stranded: number;
}

export function readApprovalQueue(
  requests: readonly {
    status: string;
    currentStepIndex: number;
    currentStepId?: string;
    assignees?: readonly string[];
    deadline?: unknown;
  }[],
  steps: readonly WorkflowStep[],
  now: number,
): ApprovalQueue {
  const waiting = requests.filter((request) => !isSentBack(request));
  const stages = waiting.map((request) => stageIndexNow(request, steps));
  return {
    open: waiting.length,
    byStage: steps.map((_, index) => stages.filter((stage) => stage === index).length),
    sentBack: requests.length - waiting.length,
    overdue: waiting.filter((request) => {
      const due = stampMillis(request.deadline);
      return due > 0 && due < now;
    }).length,
    unowned: waiting.filter((request, index) => stages[index] >= 0 && !request.assignees?.length).length,
    stranded: stages.filter((stage) => stage < 0).length,
  };
}
