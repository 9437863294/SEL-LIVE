/**
 * The BOQ register: what each line's columns say, how the lines are ordered and filtered, and what
 * the filtered lines add up to.
 *
 * BOQ Costing and the Operational BOQ draw the same lines with different columns. Both take their
 * cells, their totals and their Excel files from here, so a figure cannot read one way on the
 * screen and another in the file, and a total is always the sum of the cells above it.
 *
 * The arithmetic is the Costing page's own, moved here unchanged:
 *   - only indents that reserve quantity, and only issued or received orders, count;
 *   - rejected and cancelled measurements are not executed quantity;
 *   - F&I Price is Budget Price × F&I %, Total Budget Price is Budget Price × QTY;
 *   - a line's amount is its stored Total Amount, or QTY × Unit Rate where none is stored.
 *
 * A register that could not be read is `null` in `BoqRegisterSources`, never an empty list. The
 * columns drawn from it then say so, instead of showing a confident zero.
 *
 * Pure — no Firebase, no React — so it is tested with `node --experimental-strip-types --test`.
 */

import { reconcileBoqQuantities, type BoqQuantityInput, type QuantityLedger } from "./boq-quantity-control.ts";
import { approvedBeyondSurvey } from "./project-management-variations.ts";
import {
  aggregateSubcontractorBillsByBoqItem,
  aggregateWorkOrdersByBoqItem,
  civilBoqKey,
  readLooseScope,
  type SubcontractorBillLike,
  type WorkOrderLike,
} from "./civil-execution.ts";
import { isBoqSectionHeader, type BoqColumnDataType } from "./project-management-boq-columns.ts";
import { indentReservesQuantity, storedIndentLines } from "./project-management-indent-workflow.ts";

export type BoqRegisterItem = { id: string } & Record<string, unknown>;

type SourceRecord = Readonly<Record<string, unknown>>;

/** The registers a BOQ line's live columns are drawn from, in words for the person. */
export const BOQ_SOURCE_LABELS = {
  jmcEntries: "JMC entries",
  indents: "indents",
  purchaseOrders: "purchase orders",
  drawings: "drawings (MDL)",
  clearances: "manufacturing clearances",
  inspections: "inspections",
  mdccs: "MDCC records",
  dispatches: "dispatch instructions",
  receipts: "goods receipts",
  acceptances: "material acceptances",
  workOrders: "work orders",
  bills: "subcontractor bills",
  tolerance: "variation tolerance",
} as const;

export type BoqSourceKey = keyof typeof BOQ_SOURCE_LABELS;

export type BoqRegisterSources = Record<Exclude<BoqSourceKey, "tolerance">, readonly SourceRecord[] | null> & {
  /** Project Management › Settings › General; `null` when it could not be read. */
  tolerancePct: number | null;
};

export const EMPTY_BOQ_SOURCES: BoqRegisterSources = {
  jmcEntries: [],
  indents: [],
  purchaseOrders: [],
  drawings: [],
  clearances: [],
  inspections: [],
  mdccs: [],
  dispatches: [],
  receipts: [],
  acceptances: [],
  workOrders: [],
  bills: [],
  tolerancePct: 0,
};

const ALL_SOURCES = Object.keys(BOQ_SOURCE_LABELS) as BoqSourceKey[];

/** Which registers each live column needs. A column not listed here is stored on the line itself. */
const COLUMN_SOURCES: Readonly<Record<string, readonly BoqSourceKey[]>> = {
  "JMC/MVAC Executed Qty": ["jmcEntries"],
  "JMC/MVAC Certified Qty": ["jmcEntries"],
  "JMC/MVAC Amount": ["jmcEntries"],
  "Indent Qty": ["indents"],
  "PO Qty": ["purchaseOrders"],
  "MDL Status": ["drawings"],
  "MC Status": ["purchaseOrders", "clearances"],
  "Inspection Accepted Qty": ["purchaseOrders", "inspections"],
  "MDCC Status": ["purchaseOrders", "mdccs"],
  "DI Dispatch Qty": ["purchaseOrders", "dispatches"],
  "GRN Accepted Qty": ["purchaseOrders", "receipts"],
  "Material Acceptance Qty": ["purchaseOrders", "acceptances"],
  // The check compares every register with the one before it, so it needs them all but the drawings
  // and the two documents that carry a status rather than a quantity.
  "Qty Reconciliation": ALL_SOURCES.filter((key) => !["drawings", "clearances", "mdccs"].includes(key)),
};

/** A column counted from the project's registers, whatever is stored under its name. */
export const isBoqLiveColumn = (key: string): boolean => key in COLUMN_SOURCES;

/* ── The columns a page opens with ──────────────────────────────────────────────────────────── */

export type BoqRegisterView = "costing" | "operational";

const SERIALS = ["BOQ SL No", "ERP SL NO"] as const;

/** The column that numbers a line: the client's serial, or the ERP one where that is not shown. */
export const boqSerialColumn = (columns: ReadonlyArray<{ key: string }>): string | undefined =>
  SERIALS.find((key) => columns.some((column) => column.key === key));

/** With no more than this many switched on in Settings, a page opens with all of them. */
const COLUMNS_AT_ONCE = 12;

/**
 * Standard columns a page keeps folded away until somebody asks for them, so it opens with what the
 * page is for: rates and amounts in Costing, quantities in the Operational BOQ. A column the company
 * added, or switched on where the standard leaves it off, is not here and shows from the start.
 */
const FOLDED_AT_FIRST: Readonly<Record<BoqRegisterView, readonly string[]>> = {
  costing: [
    "ERP SL NO",
    "JMC/MVAC Executed Qty",
    "JMC/MVAC Certified Qty",
    "JMC/MVAC Amount",
    "Indent Qty",
    "PO Qty",
    "MC Status",
    "Inspection Accepted Qty",
    "MDCC Status",
    "DI Dispatch Qty",
    "GRN Accepted Qty",
    "Material Acceptance Qty",
    "Qty Reconciliation",
    "F&I %",
    "F&I Price",
    "Start Date",
    "End Date",
    "MDL",
    "MDL Status",
    "Inspection Required",
  ],
  operational: ["Start Date", "End Date", "MDL", "Inspection Required"],
};

export function boqColumnsFoldedAtFirst(
  view: BoqRegisterView,
  columns: ReadonlyArray<{ key: string }>,
): ReadonlySet<string> {
  if (columns.length <= COLUMNS_AT_ONCE) return new Set();
  const serial = boqSerialColumn(columns);
  return new Set(
    FOLDED_AT_FIRST[view].filter((key) => key !== serial && columns.some((column) => column.key === key)),
  );
}

/** The registers to read for a set of columns. */
export function boqSourcesForColumns(columnKeys: Iterable<string>): Set<BoqSourceKey> {
  const needed = new Set<BoqSourceKey>();
  for (const key of columnKeys) for (const source of COLUMN_SOURCES[key] ?? []) needed.add(source);
  return needed;
}

export function unreadBoqSources(sources: BoqRegisterSources): Set<BoqSourceKey> {
  return new Set(
    ALL_SOURCES.filter((key) => (key === "tolerance" ? sources.tolerancePct === null : sources[key] === null)),
  );
}

/** Whether a column's figures can be trusted: none of the registers it needs failed to load. */
export const isBoqColumnReadable = (key: string, unread: ReadonlySet<BoqSourceKey>): boolean =>
  !(COLUMN_SOURCES[key] ?? []).some((source) => unread.has(source));

/* ── Reading a stored line ──────────────────────────────────────────────────────────────────── */

/** A spreadsheet number ("1,200"), or null when the cell is blank or not a number. */
export function boqNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const text = value.replace(/[,\s]/g, "");
  if (!text) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * A scope or category reduced to what the reader actually sees.
 *
 * These come out of imported spreadsheets, which carry zero-width joiners, soft hyphens,
 * non-breaking spaces and doubled inner spaces. `trim()` and `toLowerCase()` leave all of those in
 * place and the screen shows none of them, so two values that read identically compare unequal: a
 * word picked from a dropdown filters correctly while the same word in a link (`?scope2=Supply`)
 * matches nothing.
 */
export const boqScopeKey = (value: unknown): string =>
  String(value ?? "")
    .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** The client's serial, under whichever of its names the line carries. */
export const boqSlNo = (record: SourceRecord): string =>
  String(record["BOQ SL No"] ?? record["SL. No."] ?? record.boqSlNo ?? "").trim();

/** How a measurement is joined to its BOQ line: both scopes and the client's serial. */
const measurementKey = (record: SourceRecord): string =>
  civilBoqKey(readLooseScope(record, 1), readLooseScope(record, 2), boqSlNo(record));

/**
 * A line's quantities checked against each other. The shared check calls what the scope is measured
 * from "BOQ" also when a survey has taken its place, and nobody finds that number in the BOQ. It
 * also adds the whole approved extra to the survey, which has counted its own excess already.
 */
export function reconcileBoqLine(input: BoqQuantityInput): QuantityLedger {
  const ledger = reconcileBoqQuantities({
    ...input,
    approvedVariationQty: approvedBeyondSurvey(input.boqQty, input.surveyedQty, input.approvedVariationQty ?? 0),
  });
  if (input.surveyedQty == null) return ledger;
  return {
    ...ledger,
    exceptions: ledger.exceptions.map((exception) => ({
      ...exception,
      message: exception.message.replace("(BOQ ", "(surveyed "),
    })),
  };
}

const IDENTITY_KEYS = ["ERP SL NO", "BOQ SL No", "SL. No."] as const;

/** A stored document as a register line: its serials found whatever casing the import gave them. */
export function readBoqItem(id: string, data: SourceRecord): BoqRegisterItem {
  const item: BoqRegisterItem = { ...data, id };
  for (const wanted of IDENTITY_KEYS) {
    // The exact name wins, or a serial corrected here would be hidden by the import's old spelling.
    if (wanted in data) continue;
    const needle = wanted.toLowerCase().replace(/\s+/g, "");
    const found = Object.keys(data).find((key) => key.toLowerCase().replace(/\s+/g, "") === needle);
    if (found) item[wanted] = data[found];
  }
  return item;
}

/** "2026-03-31" from a stored date string, `Date` or Firestore timestamp, else "". No UTC shift. */
export function boqIsoDate(value: unknown): string {
  if (typeof value === "string") return value.trim().match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? "";
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    const month = String(value.getMonth() + 1).padStart(2, "0");
    return `${value.getFullYear()}-${month}-${String(value.getDate()).padStart(2, "0")}`;
  }
  if (value && typeof value === "object" && "toDate" in value && typeof value.toDate === "function") {
    return boqIsoDate(value.toDate());
  }
  return "";
}

export function formatBoqDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

const NUMBER_FORMAT = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });
export const formatBoqNumber = (value: number): string => NUMBER_FORMAT.format(value);

/* ── Money ──────────────────────────────────────────────────────────────────────────────────── */

const roundMoney = (value: number) => Math.round(value * 100) / 100;

export function boqBudgetValues(item: SourceRecord) {
  const budgetPrice = boqNumber(item["Budget Price"]) ?? 0;
  const fiPercentage = boqNumber(item["F&I %"]) ?? 0;
  const quantity = boqNumber(item.QTY) ?? 0;
  return {
    budgetPrice,
    fiPercentage,
    fiPrice: roundMoney((budgetPrice * fiPercentage) / 100),
    totalBudgetPrice: roundMoney(budgetPrice * quantity),
  };
}

/** The stored Total Amount, else QTY × Unit Rate, else null: the line has no amount at all. */
export function boqLineAmount(item: SourceRecord): number | null {
  const stored = boqNumber(item["Total Amount"]);
  if (stored !== null) return stored;
  const quantity = boqNumber(item.QTY);
  const rate = boqNumber(item["Unit Rate"]);
  return quantity !== null && rate !== null ? quantity * rate : null;
}

/* ── One line's live figures ────────────────────────────────────────────────────────────────── */

export interface BoqLineFigures {
  /** A section heading ("14 BUS BAR"): groups the lines under it and carries no figures. */
  heading: boolean;
  executed: number;
  certified: number;
  jmcAmount: number;
  indentQty: number;
  poQty: number;
  /** Null when the line is not on the Master Drawing List. */
  drawingStatus: string | null;
  /* The supply gates — null until the line is on an issued order, when none of them applies. */
  clearanceStatus: string | null;
  inspectedQty: number | null;
  mdccStatus: string | null;
  dispatchedQty: number | null;
  receivedQty: number | null;
  acceptedQty: number | null;
  /** Every register's quantity against the one before it; null on a heading. */
  ledger: QuantityLedger | null;
}

const itemsOf = (record: SourceRecord): readonly SourceRecord[] =>
  Array.isArray(record.items) ? (record.items as SourceRecord[]) : [];

const addTo = (map: Map<string, number>, key: string, value: number) => map.set(key, (map.get(key) ?? 0) + value);

/** One value per BOQ line, from registers that keep one document per line. */
function byLine<T>(records: readonly SourceRecord[] | null, read: (record: SourceRecord) => T): Map<string, T> {
  const map = new Map<string, T>();
  for (const record of records ?? []) {
    const id = String(record.boqItemId ?? "");
    if (id) map.set(id, read(record));
  }
  return map;
}

const statusOf = (record: SourceRecord) => String(record.status ?? "Pending");

/** The registers added up per BOQ line, once, so no line re-reads them. */
export function aggregateBoqSources(sources: BoqRegisterSources) {
  const measured = new Map<string, { executed: number; certified: number }>();
  for (const entry of sources.jmcEntries ?? []) {
    if (["Rejected", "Cancelled"].includes(String(entry.status ?? ""))) continue;
    for (const line of itemsOf(entry)) {
      const key = measurementKey(line);
      const total = measured.get(key) ?? { executed: 0, certified: 0 };
      total.executed += boqNumber(line.executedQty) ?? 0;
      total.certified += boqNumber(line.certifiedQty) ?? 0;
      measured.set(key, total);
    }
  }

  const indented = new Map<string, number>();
  for (const indent of sources.indents ?? []) {
    // A draft in somebody's queue reserves nothing; see indentReservesQuantity.
    if (!indentReservesQuantity(indent as unknown as Parameters<typeof indentReservesQuantity>[0])) continue;
    for (const line of storedIndentLines(indent)) {
      if (line.boqItemId) addTo(indented, String(line.boqItemId), boqNumber(line.requestedQty) ?? 0);
    }
  }

  const ordered = new Map<string, number>();
  for (const order of sources.purchaseOrders ?? []) {
    // A draft order is not a commitment, and every gate after this one counts the same two.
    if (!["Issued", "Received"].includes(String(order.status ?? ""))) continue;
    for (const line of itemsOf(order)) {
      if (line.boqItemId) addTo(ordered, String(line.boqItemId), boqNumber(line.qty) ?? 0);
    }
  }

  return {
    measured,
    indented,
    ordered,
    drawings: byLine(sources.drawings, statusOf),
    clearances: byLine(sources.clearances, statusOf),
    inspected: byLine(sources.inspections, (record) => boqNumber(record.qtyAccepted) ?? 0),
    mdccs: byLine(sources.mdccs, statusOf),
    dispatched: byLine(sources.dispatches, (record) => boqNumber(record.dispatchQty) ?? 0),
    received: byLine(sources.receipts, (record) => boqNumber(record.acceptedQty) ?? 0),
    accepted: byLine(sources.acceptances, (record) => boqNumber(record.qtyAccepted) ?? 0),
    workOrders: aggregateWorkOrdersByBoqItem([...(sources.workOrders ?? [])] as WorkOrderLike[]),
    bills: aggregateSubcontractorBillsByBoqItem([...(sources.bills ?? [])] as SubcontractorBillLike[]),
    tolerancePct: sources.tolerancePct ?? 0,
  };
}

export type BoqSourceTotals = ReturnType<typeof aggregateBoqSources>;

export function boqLineFigures(item: BoqRegisterItem, totals: BoqSourceTotals): BoqLineFigures {
  const heading = isBoqSectionHeader({ Unit: item.Unit, QTY: item.QTY });
  // A measurement names its line by serial, so a line without one has none: every nameless
  // measurement of the scope would otherwise be counted as its own.
  const measured = boqSlNo(item) ? totals.measured.get(measurementKey(item)) : undefined;
  const certified = measured?.certified ?? 0;
  const poQty = totals.ordered.get(item.id) ?? 0;
  const onOrder = poQty > 0;
  const isCivil = ["civil", "erection"].includes(readLooseScope(item, 2).toLowerCase());

  return {
    heading,
    executed: measured?.executed ?? 0,
    certified,
    jmcAmount: certified * (boqNumber(item["Unit Rate"]) ?? 0),
    indentQty: totals.indented.get(item.id) ?? 0,
    poQty,
    drawingStatus:
      String(item.MDL ?? "").trim().toLowerCase() === "yes" ? (totals.drawings.get(item.id) ?? "Pending") : null,
    clearanceStatus: onOrder ? (totals.clearances.get(item.id) ?? "Pending") : null,
    inspectedQty: onOrder ? (totals.inspected.get(item.id) ?? 0) : null,
    mdccStatus: onOrder ? (totals.mdccs.get(item.id) ?? "Pending") : null,
    dispatchedQty: onOrder ? (totals.dispatched.get(item.id) ?? 0) : null,
    receivedQty: onOrder ? (totals.received.get(item.id) ?? 0) : null,
    acceptedQty: onOrder ? (totals.accepted.get(item.id) ?? 0) : null,
    // A register with nothing against the line is left out (undefined), not entered as zero: the
    // check would otherwise read "nothing recorded yet" as a quantity that does not agree.
    ledger: heading
      ? null
      : reconcileBoqLine({
          lane: isCivil ? "civil" : "supply",
          boqQty: boqNumber(item.QTY) ?? 0,
          surveyedQty: typeof item.surveyedQty === "number" ? item.surveyedQty : undefined,
          indentedQty: totals.indented.get(item.id),
          orderedQty: totals.ordered.get(item.id),
          inspectedAcceptedQty: totals.inspected.get(item.id),
          dispatchedQty: totals.dispatched.get(item.id),
          siteAcceptedQty: totals.received.get(item.id),
          clientAcceptedQty: totals.accepted.get(item.id),
          woOrderedQty: isCivil ? totals.workOrders.get(item.id)?.orderedQty : undefined,
          executedQty: isCivil ? measured?.executed : undefined,
          jmcQty: isCivil ? measured?.certified : undefined,
          subcontractorBilledQty: isCivil ? totals.bills.get(item.id)?.billedQty : undefined,
          approvedVariationQty: typeof item.variationApprovedQty === "number" ? item.variationApprovedQty : 0,
          tolerancePct: totals.tolerancePct,
        }),
  };
}

/* ── Rows, cells ────────────────────────────────────────────────────────────────────────────── */

export interface BoqRegisterRow {
  id: string;
  item: BoqRegisterItem;
  figures: BoqLineFigures;
  /** Everything the search box looks in, lower-cased once. */
  searchText: string;
}

const SEARCH_KEYS = [
  "ERP SL NO",
  "Description",
  "Category 1",
  "Category 2",
  "Category 3",
  "Sub-Division",
  "Site",
] as const;

export const boqRegisterRow = (item: BoqRegisterItem, totals: BoqSourceTotals): BoqRegisterRow => ({
  id: item.id,
  item,
  figures: boqLineFigures(item, totals),
  searchText: [boqSlNo(item), ...SEARCH_KEYS.map((key) => item[key])].map(boqScopeKey).join("\n"),
});

export interface BoqRegisterColumn {
  key: string;
  label: string;
  dataType: BoqColumnDataType;
}

export type BoqCell =
  /** Nothing to say here: a figure column on a section heading. */
  | { kind: "blank" }
  /** Not recorded, or does not apply to this line. */
  | { kind: "none" }
  /** The register this comes from could not be read. */
  | { kind: "unread" }
  | { kind: "text"; text: string }
  | { kind: "number"; value: number }
  | { kind: "percent"; value: number }
  | { kind: "date"; iso: string }
  | { kind: "status"; text: string }
  | { kind: "check"; severity: "critical" | "warning"; count: number; messages: string[] };

const BLANK: BoqCell = { kind: "blank" };
const NONE: BoqCell = { kind: "none" };

const numberCell = (value: number | null): BoqCell => (value === null ? NONE : { kind: "number", value });
const statusCell = (value: string | null): BoqCell => (value === null ? NONE : { kind: "status", text: value });

const textCell = (value: unknown): BoqCell => {
  if (typeof value === "boolean") return { kind: "text", text: value ? "Yes" : "No" };
  if (typeof value !== "string" && typeof value !== "number") return NONE;
  const words = String(value).trim();
  return words ? { kind: "text", text: words } : NONE;
};

/** A number column holding words ("As required") shows the words rather than hiding them. */
const storedNumber = (value: unknown): BoqCell => {
  const parsed = boqNumber(value);
  return parsed === null ? textCell(value) : { kind: "number", value: parsed };
};

const STORED_NUMBER_KEYS = new Set(["QTY", "Unit Rate"]);
const DATE_KEYS = new Set(["Start Date", "End Date"]);
const LIVE_STATUS_KEYS = new Set(["MDL Status", "MC Status", "MDCC Status", "Qty Reconciliation"]);

/** Whether a column holds figures, which are aligned to the right and never summed across units. */
export const isBoqFigureColumn = (column: Pick<BoqRegisterColumn, "key" | "dataType">): boolean => {
  if (LIVE_STATUS_KEYS.has(column.key) || DATE_KEYS.has(column.key)) return false;
  if (isBoqLiveColumn(column.key) || STORED_NUMBER_KEYS.has(column.key)) return true;
  return column.dataType === "number" || column.dataType === "percentage";
};

/** What one line says in one column. */
export function boqCell(
  row: BoqRegisterRow,
  column: Pick<BoqRegisterColumn, "key" | "dataType">,
  unread: ReadonlySet<BoqSourceKey>,
): BoqCell {
  const { item, figures } = row;
  const { key } = column;
  if (figures.heading) {
    // A heading's own words are worth showing; some sheets also put a subtotal on it, which would
    // read as a line of its own.
    if (isBoqLiveColumn(key) || isBoqFigureColumn(column) || DATE_KEYS.has(key)) return BLANK;
    const words = textCell(key === "BOQ SL No" ? boqSlNo(item) : item[key]);
    return words.kind === "none" ? BLANK : words;
  }
  if (!isBoqColumnReadable(key, unread)) return { kind: "unread" };

  switch (key) {
    case "BOQ SL No":
      return textCell(boqSlNo(item));
    case "QTY":
    case "Unit Rate":
      return storedNumber(item[key]);
    case "Total Amount":
      return numberCell(boqLineAmount(item));
    case "Budget Price":
      return boqNumber(item["Budget Price"]) === null ? NONE : numberCell(boqBudgetValues(item).budgetPrice);
    case "F&I %":
      return boqNumber(item["F&I %"]) === null ? NONE : { kind: "percent", value: boqBudgetValues(item).fiPercentage };
    case "F&I Price":
      return boqNumber(item["Budget Price"]) === null || boqNumber(item["F&I %"]) === null
        ? NONE
        : numberCell(boqBudgetValues(item).fiPrice);
    case "Total Budget Price":
      return boqNumber(item["Budget Price"]) === null ? NONE : numberCell(boqBudgetValues(item).totalBudgetPrice);
    case "JMC/MVAC Executed Qty":
      return numberCell(figures.executed);
    case "JMC/MVAC Certified Qty":
      return numberCell(figures.certified);
    case "JMC/MVAC Amount":
      return numberCell(figures.jmcAmount);
    case "Indent Qty":
      return numberCell(figures.indentQty);
    case "PO Qty":
      return numberCell(figures.poQty);
    case "MDL Status":
      return statusCell(figures.drawingStatus);
    case "MC Status":
      return statusCell(figures.clearanceStatus);
    case "Inspection Accepted Qty":
      return numberCell(figures.inspectedQty);
    case "MDCC Status":
      return statusCell(figures.mdccStatus);
    case "DI Dispatch Qty":
      return numberCell(figures.dispatchedQty);
    case "GRN Accepted Qty":
      return numberCell(figures.receivedQty);
    case "Material Acceptance Qty":
      return numberCell(figures.acceptedQty);
    case "Qty Reconciliation": {
      const ledger = figures.ledger;
      if (!ledger?.worstSeverity) return NONE;
      return {
        kind: "check",
        severity: ledger.worstSeverity,
        count: ledger.exceptions.length,
        messages: ledger.exceptions.map((exception) => exception.message),
      };
    }
    default:
      break;
  }

  const raw = item[key];
  if (DATE_KEYS.has(key) || column.dataType === "date") {
    const iso = boqIsoDate(raw);
    return iso ? { kind: "date", iso } : textCell(raw);
  }
  if (column.dataType === "number" || column.dataType === "percentage") return storedNumber(raw);
  return textCell(raw);
}

export const boqCheckLabel = (severity: "critical" | "warning"): string =>
  severity === "critical" ? "Breach" : "Check";

/** A cell in plain words — a card's line, a tooltip. */
export function boqCellText(cell: BoqCell): string {
  switch (cell.kind) {
    case "blank":
      return "";
    case "none":
      return "—";
    case "unread":
      return "Not read";
    case "text":
    case "status":
      return cell.text;
    case "number":
      return formatBoqNumber(cell.value);
    case "percent":
      return `${formatBoqNumber(cell.value)}%`;
    case "date":
      return formatBoqDate(cell.iso);
    case "check":
      return `${boqCheckLabel(cell.severity)} (${cell.count})`;
  }
}

/**
 * A cell as Excel should hold it: numbers as numbers, dates as dates. A date goes in at midnight
 * UTC, because the workbook writer reads UTC: local midnight in India would land on the day before.
 */
export function boqCellExport(cell: BoqCell): string | number | Date | null {
  switch (cell.kind) {
    case "blank":
    case "none":
      return null;
    case "number":
    case "percent":
      return cell.value;
    case "date": {
      const [year, month, day] = cell.iso.split("-").map(Number);
      return new Date(Date.UTC(year, month - 1, day));
    }
    case "check":
      return `${boqCheckLabel(cell.severity)}: ${cell.messages.join(" ")}`;
    default:
      return boqCellText(cell);
  }
}

const MONEY_KEYS = new Set([
  "Unit Rate",
  "Total Amount",
  "JMC/MVAC Amount",
  "Budget Price",
  "F&I Price",
  "Total Budget Price",
]);

/** The Excel number format of a column's cells; quantities keep whatever decimals they have. */
export const boqExcelFormat = (column: Pick<BoqRegisterColumn, "key" | "dataType">): string | undefined => {
  if (DATE_KEYS.has(column.key) || column.dataType === "date") return "dd-mmm-yyyy";
  if (MONEY_KEYS.has(column.key)) return "#,##0.00";
  return column.dataType === "percentage" ? 'General"%"' : undefined;
};

/* ── Order ──────────────────────────────────────────────────────────────────────────────────── */

const WORDS = new Intl.Collator("en-IN", { numeric: true, sensitivity: "base" });

/**
 * Serials compared segment by segment, so 14.5.10 follows 14.5.2 and a heading (14) comes before the
 * lines under it (14.1). As plain text or as one number, both come out wrong.
 */
export function compareBoqSlNo(a: string, b: string): number {
  const left = a.split(".");
  const right = b.split(".");
  const shared = Math.min(left.length, right.length);
  for (let index = 0; index < shared; index += 1) {
    const order = WORDS.compare(left[index].trim(), right[index].trim());
    if (order) return order;
  }
  return left.length - right.length;
}

const SL_NO_KEYS = new Set(["BOQ SL No", "ERP SL NO"]);

export type BoqSortDirection = "asc" | "desc";

/** The first click on a column: the quantity check opens on its worst lines, the rest ascending. */
export const boqFirstSortDirection = (key: string): BoqSortDirection =>
  key === "Qty Reconciliation" ? "desc" : "asc";

const sortValue = (cell: BoqCell): number | string | null => {
  switch (cell.kind) {
    case "number":
    case "percent":
      return cell.value;
    case "date":
      return cell.iso;
    case "text":
    case "status":
      return cell.text;
    case "check":
      return cell.severity === "critical" ? 2 : 1;
    default:
      return null;
  }
};

/** Sorted by one column. Lines with nothing in it stay at the end, whichever way it is sorted. */
export function sortBoqRows(
  rows: readonly BoqRegisterRow[],
  column: Pick<BoqRegisterColumn, "key" | "dataType">,
  direction: BoqSortDirection,
  unread: ReadonlySet<BoqSourceKey>,
): BoqRegisterRow[] {
  const turn = direction === "asc" ? 1 : -1;
  const bySerial = SL_NO_KEYS.has(column.key);
  return rows
    .map((row) => ({ row, value: sortValue(boqCell(row, column, unread)) }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) return Number(a.value === null) - Number(b.value === null);
      if (bySerial) return turn * compareBoqSlNo(String(a.value), String(b.value));
      if (typeof a.value === "number" && typeof b.value === "number") return turn * (a.value - b.value);
      return turn * WORDS.compare(String(a.value), String(b.value));
    })
    .map(({ row }) => row);
}

/* ── Filters ────────────────────────────────────────────────────────────────────────────────── */

export const BOQ_FILTER_COLUMNS = ["Scope 1", "Scope 2", "Category 1"] as const;
export type BoqFilterColumn = (typeof BOQ_FILTER_COLUMNS)[number];

/** Lines that want attention, for the register's "Show" filter. */
export type BoqAttention = "all" | "checks" | "unpriced" | "unbudgeted";

export type BoqFilters = Record<BoqFilterColumn, string> & { search: string; attention: BoqAttention };

export const NO_BOQ_FILTERS: BoqFilters = {
  search: "",
  "Scope 1": "all",
  "Scope 2": "all",
  "Category 1": "all",
  attention: "all",
};

const matchesAttention = (row: BoqRegisterRow, attention: BoqAttention): boolean => {
  if (attention === "all") return true;
  if (row.figures.heading) return false;
  if (attention === "checks") return Boolean(row.figures.ledger?.worstSeverity);
  if (attention === "unpriced") return !boqLineAmount(row.item);
  return boqBudgetValues(row.item).budgetPrice <= 0;
};

export function filterBoqRows(rows: readonly BoqRegisterRow[], filters: BoqFilters): BoqRegisterRow[] {
  const words = boqScopeKey(filters.search).split(" ").filter(Boolean);
  const wanted = BOQ_FILTER_COLUMNS.filter((key) => filters[key] !== "all").map(
    (key) => [key, boqScopeKey(filters[key])] as const,
  );
  return rows.filter(
    (row) =>
      words.every((word) => row.searchText.includes(word)) &&
      wanted.every(([key, value]) => boqScopeKey(row.item[key]) === value) &&
      matchesAttention(row, filters.attention),
  );
}

/** A changed filter clears the ones it narrows: Scope 1, then Scope 2, then Category 1. */
export function withBoqFilter(filters: BoqFilters, key: BoqFilterColumn, value: string): BoqFilters {
  const next = { ...filters, [key]: value };
  for (const narrower of BOQ_FILTER_COLUMNS.slice(BOQ_FILTER_COLUMNS.indexOf(key) + 1)) next[narrower] = "all";
  return next;
}

/** One entry per value as the reader sees it, spelt as the first line spells it. */
const distinctValues = (rows: readonly BoqRegisterRow[], key: string): string[] => {
  const seen = new Map<string, string>();
  for (const { item } of rows) {
    const value = String(item[key] ?? "").trim();
    const id = boqScopeKey(value);
    if (id && !seen.has(id)) seen.set(id, value);
  }
  return [...seen.values()].sort(WORDS.compare);
};

/** Each filter's choices, narrowed by the ones before it. */
export function boqFilterOptions(
  rows: readonly BoqRegisterRow[],
  filters: BoqFilters,
): Record<BoqFilterColumn, string[]> {
  const options = {} as Record<BoqFilterColumn, string[]>;
  let base = rows;
  for (const key of BOQ_FILTER_COLUMNS) {
    options[key] = distinctValues(base, key);
    if (filters[key] !== "all") {
      const value = boqScopeKey(filters[key]);
      base = base.filter((row) => boqScopeKey(row.item[key]) === value);
    }
  }
  return options;
}

/**
 * The lane (Supply, Civil, Erection) belongs in Scope 2: that is where the Supply and Civil pages,
 * Daily Progress and the links between them read it. Some sheets put it in Scope 1 instead, and
 * those links then open an empty register. True when the wanted lane is only there.
 */
export function isBoqLaneInScope1(rows: readonly BoqRegisterRow[], lane: string): boolean {
  if (lane === "all") return false;
  const wanted = boqScopeKey(lane);
  const holds = (key: string) => rows.some((row) => boqScopeKey(row.item[key]) === wanted);
  return !holds("Scope 2") && holds("Scope 1");
}

/* ── Totals ─────────────────────────────────────────────────────────────────────────────────── */

export interface BoqRegisterTotals {
  /** Lines that can be bought or built; section headings are counted on their own. */
  lines: number;
  headings: number;
  amount: number;
  /** Lines that add nothing to `amount`: no Total Amount, and no QTY or no Unit Rate. */
  unpriced: number;
  budget: number;
  budgeted: number;
  jmcAmount: number;
  breaches: number;
  checks: number;
}

/** What the given lines add up to: every one of them, not the page on screen. */
export function boqTotals(rows: readonly BoqRegisterRow[]): BoqRegisterTotals {
  const totals: BoqRegisterTotals = {
    lines: 0,
    headings: 0,
    amount: 0,
    unpriced: 0,
    budget: 0,
    budgeted: 0,
    jmcAmount: 0,
    breaches: 0,
    checks: 0,
  };
  for (const { item, figures } of rows) {
    if (figures.heading) {
      totals.headings += 1;
      continue;
    }
    totals.lines += 1;
    const amount = boqLineAmount(item) ?? 0;
    totals.amount += amount;
    if (!amount) totals.unpriced += 1;
    const { budgetPrice, totalBudgetPrice } = boqBudgetValues(item);
    totals.budget += totalBudgetPrice;
    if (budgetPrice > 0) totals.budgeted += 1;
    totals.jmcAmount += figures.jmcAmount;
    if (figures.ledger?.worstSeverity === "critical") totals.breaches += 1;
    else if (figures.ledger?.worstSeverity === "warning") totals.checks += 1;
  }
  return totals;
}

/** The columns that add up: money. Quantities do not, their units differ from line to line. */
export const boqColumnTotal = (key: string, totals: BoqRegisterTotals): number | null =>
  key === "Total Amount"
    ? totals.amount
    : key === "Total Budget Price"
      ? totals.budget
      : key === "JMC/MVAC Amount"
        ? totals.jmcAmount
        : null;

/* ── Editing a line ─────────────────────────────────────────────────────────────────────────── */

export interface BoqEditField {
  key: string;
  kind: "text" | "longText" | "number" | "percentage" | "date" | "yesno" | "calculated" | "fixed";
}

export const BOQ_EDIT_GROUPS: ReadonlyArray<{ title: string; fields: readonly BoqEditField[] }> = [
  {
    title: "Line",
    fields: [
      { key: "ERP SL NO", kind: "text" },
      { key: "BOQ SL No", kind: "text" },
      { key: "Description", kind: "longText" },
      { key: "Unit", kind: "text" },
      { key: "MDL", kind: "yesno" },
    ],
  },
  {
    title: "Quantity and rate",
    fields: [
      { key: "QTY", kind: "number" },
      { key: "Unit Rate", kind: "number" },
      { key: "Total Amount", kind: "number" },
    ],
  },
  {
    title: "Budget",
    fields: [
      { key: "Budget Price", kind: "number" },
      { key: "F&I %", kind: "percentage" },
      { key: "F&I Price", kind: "calculated" },
      { key: "Total Budget Price", kind: "calculated" },
    ],
  },
  {
    title: "Timeline",
    fields: [
      { key: "Start Date", kind: "date" },
      { key: "End Date", kind: "date" },
    ],
  },
  {
    title: "Where it belongs",
    fields: [
      { key: "Project Name", kind: "fixed" },
      { key: "Sub-Division", kind: "text" },
      { key: "Site", kind: "text" },
      { key: "Scope 1", kind: "text" },
      { key: "Scope 2", kind: "text" },
      { key: "Category 1", kind: "text" },
      { key: "Category 2", kind: "text" },
      { key: "Category 3", kind: "text" },
    ],
  },
];

const EDIT_FIELDS = BOQ_EDIT_GROUPS.flatMap((group) => group.fields);
const isEditable = (field: BoqEditField) => field.kind !== "calculated" && field.kind !== "fixed";
const isNumeric = (field: BoqEditField) => field.kind === "number" || field.kind === "percentage";

export type BoqEditDraft = Record<string, string>;

const draftValue = (item: SourceRecord, field: BoqEditField): string => {
  if (field.key === "BOQ SL No") return boqSlNo(item);
  const value = item[field.key];
  if (field.kind === "date") return boqIsoDate(value);
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
};

/** A line as the edit form holds it: every field as the text in its box. */
export const boqEditDraft = (item: SourceRecord): BoqEditDraft =>
  Object.fromEntries(EDIT_FIELDS.filter(isEditable).map((field) => [field.key, draftValue(item, field)]));

const isChanged = (item: SourceRecord, draft: BoqEditDraft, field: BoqEditField): boolean => {
  const before = draftValue(item, field).trim();
  const after = (draft[field.key] ?? "").trim();
  if (before === after) return false;
  // "1200" typed over a stored 1200 or "1,200" is the same quantity.
  if (!isNumeric(field)) return true;
  const [old, next] = [boqNumber(before), boqNumber(after)];
  return old === null || next === null || old !== next;
};

/** The fields whose box no longer says what is stored. */
export const boqChangedFields = (item: SourceRecord, draft: BoqEditDraft): string[] =>
  EDIT_FIELDS.filter((field) => isEditable(field) && isChanged(item, draft, field)).map((field) => field.key);

/** What the person changed, as it is stored: a number as a number, a cleared box as "". */
const typedChanges = (opened: SourceRecord, draft: BoqEditDraft): Record<string, unknown> =>
  Object.fromEntries(
    EDIT_FIELDS.filter((field) => isEditable(field) && isChanged(opened, draft, field)).map((field) => {
      const typed = (draft[field.key] ?? "").trim();
      return [field.key, isNumeric(field) ? (boqNumber(typed) ?? typed) : typed];
    }),
  );

/** The line as the form would leave it, for the calculated boxes. */
const mergedLine = (item: SourceRecord, draft: BoqEditDraft): SourceRecord => ({
  ...item,
  ...typedChanges(item, draft),
});

export const boqDraftBudget = (item: SourceRecord, draft: BoqEditDraft) => boqBudgetValues(mergedLine(item, draft));

/** What is wrong with the form, per field, in words. Only what the person changed is judged. */
export function validateBoqDraft(item: SourceRecord, draft: BoqEditDraft): Record<string, string> {
  const problems: Record<string, string> = {};
  for (const field of EDIT_FIELDS) {
    if (!isNumeric(field) || !isChanged(item, draft, field)) continue;
    const typed = (draft[field.key] ?? "").trim();
    if (typed && boqNumber(typed) === null) problems[field.key] = "Enter a number, for example 1200.5.";
  }
  const start = draft["Start Date"] ?? "";
  const end = draft["End Date"] ?? "";
  if (start && !end) problems["End Date"] = "Add the end date too, or clear the start date.";
  else if (end && !start) problems["Start Date"] = "Add the start date too, or clear the end date.";
  else if (start && end && end < start) problems["End Date"] = "The end date is before the start date.";
  return problems;
}

/**
 * What a save writes over `stored`, the line as it is now: the fields changed since it was opened,
 * and the two calculated prices where they no longer agree with it. Never the whole line — a
 * survey, an approved variation or a bill of materials recorded since the page was opened would be
 * put back to what it was then.
 */
export function boqEditPatch(
  opened: SourceRecord,
  draft: BoqEditDraft,
  stored: SourceRecord = opened,
): Record<string, unknown> {
  const patch = typedChanges(opened, draft);
  const { fiPrice, totalBudgetPrice } = boqBudgetValues({ ...stored, ...patch });
  if ((boqNumber(stored["F&I Price"]) ?? 0) !== fiPrice) patch["F&I Price"] = fiPrice;
  if ((boqNumber(stored["Total Budget Price"]) ?? 0) !== totalBudgetPrice) {
    patch["Total Budget Price"] = totalBudgetPrice;
  }
  return patch;
}

/** The changed fields somebody else has changed too since this copy was read. */
export const boqEditConflicts = (opened: SourceRecord, stored: SourceRecord, draft: BoqEditDraft): string[] =>
  EDIT_FIELDS.filter(
    (field) =>
      isEditable(field) &&
      isChanged(opened, draft, field) &&
      draftValue(opened, field).trim() !== draftValue(stored, field).trim(),
  ).map((field) => field.key);

/** The form carried over to a newer copy of the line: what was typed stays, the rest follows it. */
export const boqRebaseDraft = (opened: SourceRecord, stored: SourceRecord, draft: BoqEditDraft): BoqEditDraft =>
  Object.fromEntries(
    EDIT_FIELDS.filter(isEditable).map((field) => [
      field.key,
      isChanged(opened, draft, field) ? (draft[field.key] ?? "") : draftValue(stored, field),
    ]),
  );

/** QTY × Unit Rate where the form's Total Amount says something else; null when they agree. */
export function boqAmountMismatch(item: SourceRecord, draft: BoqEditDraft): number | null {
  const line = mergedLine(item, draft);
  const total = boqNumber(line["Total Amount"]);
  const quantity = boqNumber(line.QTY);
  const rate = boqNumber(line["Unit Rate"]);
  if (total === null || quantity === null || rate === null) return null;
  const expected = roundMoney(quantity * rate);
  return Math.abs(expected - total) >= 0.01 ? expected : null;
}

/** Another line with the same Scope 1, Scope 2 and ERP SL NO, which together name a line. */
export function boqSerialClash(
  rows: readonly BoqRegisterRow[],
  item: BoqRegisterItem,
  draft: BoqEditDraft,
): BoqRegisterRow | null {
  const nameOf = (record: SourceRecord) =>
    [record["Scope 1"], record["Scope 2"], record["ERP SL NO"]].map(boqScopeKey).join("__");
  if (!boqScopeKey(draft["ERP SL NO"])) return null;
  const wanted = nameOf(draft);
  if (wanted === nameOf(item)) return null;
  return rows.find((row) => row.id !== item.id && nameOf(row.item) === wanted) ?? null;
}

/* ── Deleting lines ─────────────────────────────────────────────────────────────────────────── */

/** The registers that name a BOQ line by its id, and would be left pointing at nothing without it. */
export const BOQ_REFERENCE_SOURCES = ["indents", "purchaseOrders", "drawings"] as const satisfies readonly BoqSourceKey[];

/** Lines an indent, a purchase order or a drawing names, which therefore cannot be deleted. */
export function boqLinesInUse(
  sources: Pick<Record<BoqSourceKey, readonly SourceRecord[] | null>, (typeof BOQ_REFERENCE_SOURCES)[number]>,
): Set<string> {
  const used = new Set<string>();
  const lines = [...(sources.indents ?? []).flatMap(storedIndentLines), ...(sources.purchaseOrders ?? []).flatMap(itemsOf)];
  for (const line of lines) if (line.boqItemId) used.add(String(line.boqItemId));
  for (const drawing of sources.drawings ?? []) {
    // A drawing's document id is its BOQ line's.
    for (const id of [drawing.id, drawing.boqItemId]) if (id) used.add(String(id));
  }
  return used;
}
