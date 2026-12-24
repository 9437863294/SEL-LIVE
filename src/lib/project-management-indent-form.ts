/**
 * The New indent / Edit draft form, as data: its lines, what is still available for each, and what
 * is wrong with them.
 *
 * A line used to be dropped without a word when its quantity was missing, so an indent could be
 * saved with fewer items than were on the screen. Every line that has been started is now either
 * complete or named as a problem.
 *
 * Pure (no Firebase, no React) so these rules stay unit-testable.
 */

import { isBoqSectionHeader } from "./project-management-boq-columns.ts";
import { formatQuantity, toNumber } from "./quantity-format.ts";
import {
  DEFAULT_VARIATION_TOLERANCE_PCT,
  approvedBeyondSurvey,
  computeAvailableQty,
  computeNetRequirement,
} from "./project-management-variations.ts";
import {
  indentReservesQuantity,
  newIndentLineId,
  storedIndentLines,
  type IndentLike,
} from "./project-management-indent-workflow.ts";
import type { IndentLine } from "./project-management-indent-register.ts";

export interface IndentFormRow {
  rowId: string;
  /** The stored line's id when a draft is edited — an RFQ may already point at it. */
  lineId?: string;
  /** Read from a stored indent. An old line without an id is known by its BOQ item, and stays so. */
  stored?: boolean;
  /**
   * A line against a BOQ item, or an item the BOQ does not list (consumables, tools, a spare). A
   * non-BOQ item is typed in — description, unit, an estimated rate — and reserves no BOQ quantity.
   */
  kind: "boq" | "free";
  boqItemId: string;
  boqSlNo: string;
  description: string;
  unit: string;
  boqQty: number;
  budgetPrice: number;
  /** Non-BOQ items: the estimated rate, as typed. */
  rateInput: string;
  /** As typed. */
  requestedQty: string;
}

/** The fields of a BOQ item document this form reads. */
export interface IndentBoqItem {
  id: string;
  surveyedQty?: unknown;
  variationApprovedQty?: unknown;
  [key: string]: unknown;
}

let rowSequence = 0;
/** Unique on the page; never stored. */
const newRowId = (): string => `row${(rowSequence += 1)}`;

export const emptyIndentRow = (kind: IndentFormRow["kind"] = "boq"): IndentFormRow => ({
  rowId: newRowId(),
  kind,
  boqItemId: "",
  boqSlNo: "",
  description: "",
  unit: "",
  boqQty: 0,
  budgetPrice: 0,
  rateInput: "",
  requestedQty: "",
});

export const boqItemSlNo = (item: IndentBoqItem): string =>
  String(item["BOQ SL No"] ?? item["SL. No."] ?? "");

/** A heading of the BOQ ("14 BUS BAR"): no unit and no quantity from any source, so nothing to indent. */
export const isBoqHeading = (item: IndentBoqItem): boolean =>
  isBoqSectionHeader({ Unit: item["Unit"], QTY: item["QTY"] }) &&
  !toNumber(item.surveyedQty) &&
  !toNumber(item.variationApprovedQty);

/** A line for a BOQ item; `rowId` keeps the line in place when its item is changed. */
export const indentRowForBoqItem = (
  item: IndentBoqItem,
  { rowId, requestedQty = "" }: { rowId?: string; requestedQty?: string } = {},
): IndentFormRow => ({
  ...emptyIndentRow("boq"),
  ...(rowId ? { rowId } : {}),
  boqItemId: item.id,
  boqSlNo: boqItemSlNo(item),
  description: String(item["Description"] ?? ""),
  unit: String(item["Unit"] ?? ""),
  boqQty: toNumber(item["QTY"]),
  budgetPrice: toNumber(item["Budget Price"]),
  requestedQty,
});

/** A stored line back in the form, for editing a draft. */
export const indentRowForLine = (line: IndentLine): IndentFormRow => ({
  ...emptyIndentRow(line.nonBoq || !line.boqItemId ? "free" : "boq"),
  ...(line.lineId ? { lineId: line.lineId } : {}),
  stored: true,
  boqItemId: line.boqItemId,
  boqSlNo: line.boqSlNo,
  description: line.description,
  unit: line.unit,
  boqQty: line.boqQty,
  budgetPrice: line.budgetPrice,
  rateInput: line.budgetPrice ? String(line.budgetPrice) : "",
  requestedQty: line.requestedQty ? String(line.requestedQty) : "",
});

/** A non-BOQ item is priced at the rate typed for it; a BOQ line at its budget price. */
export const indentRowRate = (row: IndentFormRow): number =>
  row.kind === "free" ? toNumber(row.rateInput) : row.budgetPrice;

export const indentRowTotal = (row: IndentFormRow): number =>
  Math.round(indentRowRate(row) * toNumber(row.requestedQty) * 100) / 100;

/** A line nobody has started: it is left out on saving, not reported. */
export const isBlankIndentRow = (row: IndentFormRow): boolean =>
  row.kind === "free"
    ? !row.description.trim() && !row.unit.trim() && !row.requestedQty && !row.rateInput
    : !row.boqItemId;

/* ── Availability ───────────────────────────────────────────────────────────────────────────── */

export interface StoredIndent {
  id: string;
  data: IndentLike & { items?: unknown };
}

const addLines = (totals: Map<string, number>, indent: StoredIndent["data"]): void => {
  for (const line of storedIndentLines(indent)) {
    const id = String(line.boqItemId ?? "");
    if (id) totals.set(id, (totals.get(id) ?? 0) + toNumber(line.requestedQty));
  }
};

/**
 * Quantity already taken per BOQ item, by the indents that reserve it (approved ones, and those
 * from before approvals existed). `exceptIndentId` leaves out the draft being edited, which would
 * otherwise compete with itself.
 */
export function reservedByBoqItem(
  indents: readonly StoredIndent[],
  exceptIndentId = "",
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const { id, data } of indents) {
    if (id !== exceptIndentId && indentReservesQuantity(data)) addLines(totals, data);
  }
  return totals;
}

/**
 * Quantity on every indent that is not rejected or cancelled, drafts included — what the
 * Requirement Planner subtracts, so a line opened from it can start from the same figure.
 */
export function indentedByBoqItem(
  indents: readonly StoredIndent[],
  exceptIndentId = "",
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const { id, data } of indents) {
    const status = String(data.status ?? "");
    if (id === exceptIndentId || status === "Rejected" || status === "Cancelled") continue;
    addLines(totals, data);
  }
  return totals;
}

/** How far over the BOQ or surveyed quantity an indent may go, from Project Management's settings. */
export function indentTolerancePct(settings: Record<string, unknown> | undefined): number {
  const stored = settings?.variationTolerancePct;
  return typeof stored === "number" ? stored : DEFAULT_VARIATION_TOLERANCE_PCT;
}

export interface IndentAvailability {
  boqQty: number;
  /** Null when the item has not been surveyed; the survey replaces the BOQ quantity once there is one. */
  surveyedQty: number | null;
  tolerancePct: number;
  /** The approved extra that comes on top: without what a survey above the BOQ counts already. */
  approvedVariationQty: number;
  /** What may be indented on the item in all, whatever has been taken already. */
  allowedQty: number;
  reservedQty: number;
  available: number;
}

/** What is left to indent on a BOQ item, with the figures it is made of. */
export function indentAvailability(
  item: IndentBoqItem,
  reservedQty: number,
  tolerancePct: number,
): IndentAvailability {
  const boqQty = toNumber(item["QTY"]);
  const surveyedQty = typeof item.surveyedQty === "number" ? item.surveyedQty : null;
  const approvedVariationQty = approvedBeyondSurvey(boqQty, surveyedQty, toNumber(item.variationApprovedQty));
  const leftAfter = (takenQty: number) =>
    computeAvailableQty(surveyedQty ?? boqQty, tolerancePct, approvedVariationQty, takenQty);
  return {
    boqQty,
    surveyedQty,
    tolerancePct,
    approvedVariationQty,
    allowedQty: leftAfter(0),
    reservedQty,
    available: leftAfter(reservedQty),
  };
}

/**
 * What the Requirement Planner shows as still required for an item, as the quantity a line opened
 * from it starts with. Cut to three decimals, never rounded up past the requirement.
 */
export function plannedQuantity(item: IndentBoqItem, indentedQty: number): string {
  const boqQty = toNumber(item["QTY"]);
  const surveyedQty = typeof item.surveyedQty === "number" ? item.surveyedQty : null;
  const required = computeNetRequirement(
    surveyedQty ?? boqQty,
    approvedBeyondSurvey(boqQty, surveyedQty, toNumber(item.variationApprovedQty)),
    indentedQty,
  );
  const quantity = Math.floor(required * 1000 + ROUNDING) / 1000;
  return quantity > 0 ? String(quantity) : "";
}

/** Where the planner leaves a selection too long for a web address, for the form to pick up. */
export const PLANNER_SELECTION_KEY = "sel.pm.requirement-planner.selection";

/** 100 × 1.05 is 105.00000000000001 to a computer; a typed quantity is not held to that. */
const ROUNDING = 1e-6;

export const exceedsAvailable = (requestedQty: number, available: number): boolean =>
  requestedQty > available + ROUNDING;

/* ── Problems ───────────────────────────────────────────────────────────────────────────────── */

export type IndentRowField = "item" | "description" | "unit" | "qty" | "rate";

export interface IndentRowProblem {
  rowId: string;
  field: IndentRowField;
  message: string;
}

/**
 * What is wrong with one line, or null. `available` is null for a non-BOQ item, which nothing
 * limits, and for a BOQ item that is no longer in the BOQ.
 */
export function indentRowProblem(
  row: IndentFormRow,
  available: number | null,
): IndentRowProblem | null {
  if (isBlankIndentRow(row)) return null;
  const problem = (field: IndentRowField, message: string): IndentRowProblem => ({
    rowId: row.rowId,
    field,
    message,
  });
  if (row.kind === "free") {
    if (!row.description.trim()) return problem("description", "Say what is needed.");
    if (!row.unit.trim()) return problem("unit", "Give the unit, such as Nos or Kg.");
    if (toNumber(row.rateInput) < 0) return problem("rate", "The rate cannot be below zero.");
  }
  const unit = row.unit ? ` ${row.unit}` : "";
  const requested = toNumber(row.requestedQty);
  if (row.kind === "boq" && available === null) {
    return problem("item", "This item is no longer in the BOQ. Choose another one, or remove the line.");
  }
  if (row.kind === "boq" && available !== null && available <= 0) {
    return problem("qty", "Nothing is left to indent on this BOQ item.");
  }
  if (requested <= 0) return problem("qty", "Enter the quantity needed.");
  if (row.kind === "boq" && available !== null && exceedsAvailable(requested, available)) {
    return problem(
      "qty",
      `Over by ${formatQuantity(requested - available)}${unit}: only ${formatQuantity(available)}${unit} can be indented.`,
    );
  }
  return null;
}

/** Every line's problem, in the order of the lines. */
export function indentRowProblems(
  rows: readonly IndentFormRow[],
  availableOf: (row: IndentFormRow) => number | null,
): IndentRowProblem[] {
  return rows
    .map((row) => indentRowProblem(row, row.kind === "boq" && row.boqItemId ? availableOf(row) : null))
    .filter((problem): problem is IndentRowProblem => problem !== null);
}

const sameText = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Non-BOQ lines typed twice: the row's id → the number of the earlier line it repeats. A remark on
 * the line, not an error — two sizes of the same thing are often described alike.
 */
export function repeatedFreeRows(rows: readonly IndentFormRow[]): Map<string, number> {
  const firstAt = new Map<string, number>();
  const repeats = new Map<string, number>();
  rows.forEach((row, index) => {
    if (row.kind !== "free" || !row.description.trim()) return;
    const key = `${sameText(row.description)}|${sameText(row.unit)}`;
    const first = firstAt.get(key);
    if (first === undefined) firstAt.set(key, index + 1);
    else repeats.set(row.rowId, first);
  });
  return repeats;
}

/* ── Saving ─────────────────────────────────────────────────────────────────────────────────── */

/** Every new line gets an id, so RFQ and PO can tell two non-BOQ lines apart; a stored line keeps what it had. */
const lineIdOf = (row: IndentFormRow): { lineId?: string } => {
  if (row.lineId) return { lineId: row.lineId };
  return row.stored && row.boqItemId ? {} : { lineId: newIndentLineId() };
};

/** The lines as an indent stores them. */
export function indentLinesToStore(rows: readonly IndentFormRow[]): IndentLine[] {
  return rows
    .filter((row) => !isBlankIndentRow(row))
    .map((row) =>
      row.kind === "free"
        ? {
            ...lineIdOf(row),
            nonBoq: true,
            boqItemId: "",
            boqSlNo: "",
            description: row.description.trim(),
            unit: row.unit.trim(),
            boqQty: 0,
            requestedQty: toNumber(row.requestedQty),
            budgetPrice: indentRowRate(row),
            lineTotal: indentRowTotal(row),
          }
        : {
            ...lineIdOf(row),
            boqItemId: row.boqItemId,
            boqSlNo: row.boqSlNo,
            description: row.description,
            unit: row.unit,
            boqQty: row.boqQty,
            requestedQty: toNumber(row.requestedQty),
            budgetPrice: row.budgetPrice,
            lineTotal: indentRowTotal(row),
          },
    );
}
