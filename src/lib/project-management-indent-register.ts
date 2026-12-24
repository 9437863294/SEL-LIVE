/**
 * An indent as the register, its paper copy and its approval stages read it — and how the register
 * searches, filters, sorts and exports those records.
 *
 * Pure (no Firebase, no React) so the reading rules stay unit-testable: what an old flat indent
 * turns into, what a search looks at, and what "waiting for me" means.
 */

import { toNumber } from "./quantity-format.ts";
import {
  canActOnIndent,
  indentReservesQuantity,
  isLegacyIndent,
  type IndentStatus,
  type IndentWorkflowFields,
} from "./project-management-indent-workflow.ts";

/** One line, as stored on the indent. */
export interface IndentLine {
  lineId?: string;
  /** Empty on a non-BOQ item. */
  boqItemId: string;
  /** An item the BOQ does not list. */
  nonBoq?: boolean;
  boqSlNo: string;
  description: string;
  unit: string;
  boqQty: number;
  requestedQty: number;
  budgetPrice: number;
  lineTotal: number;
}

export interface IndentRecord extends IndentWorkflowFields {
  id: string;
  indentNumber: string;
  indentDate: string;
  requiredDate: string;
  remarks: string;
  status: IndentStatus;
  items: IndentLine[];
  totalAmount: number;
  createdAt?: unknown;
  createdBy: string;
  createdByName: string;
  /** Why, when and by whom it was cancelled; empty on one cancelled before that was asked for. */
  cancelledReason: string;
  cancelledAt?: unknown;
  cancelledByName: string;
}

const text = (value: unknown): string => String(value ?? "").trim();

/** A Firestore timestamp, a `Date` or `{ seconds }` in milliseconds; 0 when there is none. */
export function timestampMillis(value: unknown): number {
  if (!value) return 0;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 0 : value.getTime();
  if (typeof value === "object") {
    const candidate = value as { toMillis?: () => number; seconds?: number };
    if (typeof candidate.toMillis === "function") return candidate.toMillis();
    if (typeof candidate.seconds === "number") return candidate.seconds * 1000;
  }
  return 0;
}

/**
 * An indent document as a record. Older indents were stored as one flat item instead of an `items`
 * array, with no price of their own: they are priced from the BOQ item, through `budgetPriceOf`.
 */
export function normalizeIndent(
  id: string,
  data: Record<string, unknown>,
  budgetPriceOf: (boqItemId: string) => number = () => 0,
): IndentRecord {
  const items: IndentLine[] = Array.isArray(data.items)
    ? (data.items as Array<Record<string, unknown>>).filter(Boolean).map((item) => ({
        ...(item.lineId ? { lineId: text(item.lineId) } : {}),
        boqItemId: text(item.boqItemId),
        ...(item.nonBoq ? { nonBoq: true } : {}),
        boqSlNo: text(item.boqSlNo),
        description: text(item.description),
        unit: text(item.unit),
        boqQty: toNumber(item.boqQty),
        requestedQty: toNumber(item.requestedQty),
        budgetPrice: toNumber(item.budgetPrice),
        lineTotal: toNumber(item.lineTotal),
      }))
    : [flatLine(data, budgetPriceOf)];

  return {
    id,
    indentNumber: text(data.indentNumber) || id,
    indentDate: text(data.indentDate),
    requiredDate: text(data.requiredDate),
    remarks: text(data.remarks),
    status: (text(data.status) || "Draft") as IndentStatus,
    items,
    totalAmount:
      typeof data.totalAmount === "number"
        ? toNumber(data.totalAmount)
        : items.reduce((total, item) => total + item.lineTotal, 0),
    createdAt: data.createdAt,
    createdBy: text(data.createdBy),
    createdByName: text(data.createdByName),
    workflowEnrolled: data.workflowEnrolled === true,
    currentStepIndex: typeof data.currentStepIndex === "number" ? data.currentStepIndex : -1,
    currentStepName: text(data.currentStepName),
    assignees: Array.isArray(data.assignees) ? data.assignees.map(String) : [],
    deadline: data.deadline,
    actionLogs: Array.isArray(data.actionLogs)
      ? (data.actionLogs as IndentRecord["actionLogs"])
      : [],
    approvedAt: data.approvedAt,
    cancelledReason: text(data.cancelledReason),
    cancelledAt: data.cancelledAt,
    cancelledByName: text(data.cancelledByName),
  };
}

function flatLine(
  data: Record<string, unknown>,
  budgetPriceOf: (boqItemId: string) => number,
): IndentLine {
  const boqItemId = text(data.boqItemId);
  const requestedQty = toNumber(data.requestedQty);
  const budgetPrice = toNumber(budgetPriceOf(boqItemId));
  return {
    boqItemId,
    boqSlNo: text(data.boqSlNo),
    description: text(data.description),
    unit: text(data.unit),
    boqQty: toNumber(data.boqQty),
    requestedQty,
    budgetPrice,
    lineTotal: Math.round(budgetPrice * requestedQty * 100) / 100,
  };
}

/** What stands in the BOQ number's place on a line the BOQ does not list. */
export const indentLineRef = (line: Pick<IndentLine, "nonBoq" | "boqSlNo">): string =>
  line.nonBoq ? "Non-BOQ" : line.boqSlNo || "—";

/**
 * The quantity asked for over all lines, and the unit it is in. Lines in different units have a sum
 * but no unit, so it reads "Mixed" rather than letting 5 Nos and 100 Kg pass for 105 of something.
 */
export function indentQuantity(indent: Pick<IndentRecord, "items">): { qty: number; unit: string } {
  const units = new Set(indent.items.map((item) => item.unit).filter(Boolean));
  return {
    qty: indent.items.reduce((sum, item) => sum + item.requestedQty, 0),
    unit: units.size > 1 ? "Mixed" : ([...units][0] ?? "—"),
  };
}

/** The approval stage an indent is waiting at, or why it is at none. */
export function indentStageLabel(indent: IndentRecord): string {
  if (indent.status === "Submitted" && indent.currentStepName) return indent.currentStepName;
  return isLegacyIndent(indent) ? "Legacy" : "—";
}

/* ── The register: views, search, filters ───────────────────────────────────────────────────── */

/** The view that is not a status: submitted indents waiting for the person looking at the list. */
export const INDENT_MINE_VIEW = "mine";

export interface IndentFilters {
  /** `all`, a status, or `INDENT_MINE_VIEW`. */
  view: string;
  search: string;
  /** A person's id (or name on records that hold no id); empty for everybody. */
  requester: string;
  /** Indent dates, inclusive, `YYYY-MM-DD`; empty for no limit. */
  dateFrom: string;
  dateTo: string;
}

/** Who raised it, as the requester filter tells people apart. */
const indentRequesterKey = (indent: Pick<IndentRecord, "createdBy" | "createdByName">): string =>
  indent.createdBy || indent.createdByName;

/** Everybody who raised one of these indents, by name, once each. */
export function indentRequesters(indents: readonly IndentRecord[]): Array<{ key: string; name: string }> {
  const byKey = new Map<string, string>();
  for (const indent of indents) {
    const key = indentRequesterKey(indent);
    if (key && !byKey.get(key)) byKey.set(key, indent.createdByName || "Name not recorded");
  }
  return [...byKey]
    .map(([key, name]) => ({ key, name }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

export function matchesIndentView(indent: IndentRecord, view: string, userId: string): boolean {
  if (view === "all" || !view) return true;
  if (view === INDENT_MINE_VIEW) return Boolean(userId) && canActOnIndent(indent, userId);
  return indent.status === view;
}

/** Every word typed must be found: in the indent's own fields or in one of its lines. */
export function matchesIndentSearch(indent: IndentRecord, search: string): boolean {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = [
    indent.indentNumber,
    indent.remarks,
    indent.createdByName,
    indent.currentStepName ?? "",
    indent.cancelledReason,
    ...indent.items.flatMap((item) => [indentLineRef(item), item.description, item.unit]),
  ]
    .join(" ")
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export function filterIndents(
  indents: readonly IndentRecord[],
  filters: IndentFilters,
  userId: string,
): IndentRecord[] {
  return indents.filter(
    (indent) =>
      matchesIndentView(indent, filters.view, userId) &&
      (!filters.requester || indentRequesterKey(indent) === filters.requester) &&
      // Plain dates compare as text. An indent with no date cannot fall inside a range.
      (!filters.dateFrom || (Boolean(indent.indentDate) && indent.indentDate >= filters.dateFrom)) &&
      (!filters.dateTo || (Boolean(indent.indentDate) && indent.indentDate <= filters.dateTo)) &&
      matchesIndentSearch(indent, filters.search),
  );
}

export const INDENT_SORTS = [
  { key: "newest", label: "Newest first" },
  { key: "oldest", label: "Oldest first" },
  { key: "required", label: "Required date, soonest first" },
  { key: "value", label: "Value, highest first" },
  { key: "number", label: "Indent number" },
] as const;
export type IndentSort = (typeof INDENT_SORTS)[number]["key"];

/** Raised when; the indent date stands in on records with no timestamp. */
const raisedAt = (indent: IndentRecord): number =>
  timestampMillis(indent.createdAt) || Date.parse(indent.indentDate) || 0;

export function sortIndents(indents: readonly IndentRecord[], sort: IndentSort): IndentRecord[] {
  const byNewest = (left: IndentRecord, right: IndentRecord) => raisedAt(right) - raisedAt(left);
  const compare: Record<IndentSort, (left: IndentRecord, right: IndentRecord) => number> = {
    newest: byNewest,
    oldest: (left, right) => raisedAt(left) - raisedAt(right),
    // Indents with no required date go last, whichever way the rest reads.
    required: (left, right) =>
      (left.requiredDate || "9999").localeCompare(right.requiredDate || "9999") || byNewest(left, right),
    value: (left, right) => right.totalAmount - left.totalAmount || byNewest(left, right),
    number: (left, right) =>
      left.indentNumber.localeCompare(right.indentNumber, undefined, { numeric: true }),
  };
  return [...indents].sort(compare[sort]);
}

/* ── Export ─────────────────────────────────────────────────────────────────────────────────── */

/** A stored `YYYY-MM-DD` as the `Date` Excel shows as that same day, wherever the PC is. */
export function excelDate(value: string | undefined): Date | string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  if (!match) return value ?? "";
  // exceljs writes the UTC day of a Date, so the day typed is written as UTC midnight.
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

/** The day of a moment, on the PC's own calendar, as Excel shows it; empty when there is none. */
export function excelDayOf(value: unknown): Date | string {
  const milliseconds = timestampMillis(value);
  if (!milliseconds) return "";
  const at = new Date(milliseconds);
  return new Date(Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()));
}

export function indentExportRows(indents: readonly IndentRecord[]): Array<Record<string, unknown>> {
  return indents.map((indent) => ({
    indentNumber: indent.indentNumber,
    indentDate: excelDate(indent.indentDate),
    requiredDate: excelDate(indent.requiredDate),
    status: indent.status,
    stage: indentStageLabel(indent) === "—" ? "" : indentStageLabel(indent),
    reservation: indentReservesQuantity(indent) ? "Reserves quantity" : "None",
    itemCount: indent.items.length,
    totalAmount: indent.totalAmount,
    raisedBy: indent.createdByName,
    remarks: indent.remarks,
    cancelledOn: excelDayOf(indent.cancelledAt),
    cancelledBy: indent.cancelledByName,
    cancelledReason: indent.cancelledReason,
  }));
}

export function indentLineExportRows(
  indents: readonly IndentRecord[],
): Array<Record<string, unknown>> {
  return indents.flatMap((indent) =>
    indent.items.map((item) => ({
      indentNumber: indent.indentNumber,
      indentDate: excelDate(indent.indentDate),
      status: indent.status,
      boqSlNo: indentLineRef(item) === "—" ? "" : indentLineRef(item),
      description: item.description,
      unit: item.unit,
      boqQty: item.nonBoq ? "" : item.boqQty,
      requestedQty: item.requestedQty,
      budgetPrice: item.budgetPrice,
      lineTotal: item.lineTotal,
    })),
  );
}
