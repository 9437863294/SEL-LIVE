/**
 * Reading a BOQ workbook and judging its rows before anything is written.
 *
 * What a line is called, what is refused and what is stored are the import page's own rules, moved
 * here unchanged:
 *   - Scope 1 + Scope 2 + ERP SL NO names a line. One the BOQ already holds, or that an earlier row
 *     of the file holds, is left out; nothing already in the BOQ is changed.
 *   - A blank number is stored as 0, and a line may have no quantity: section headings have none.
 *   - F&I Price and Total Budget Price are worked out, whatever the file says.
 *   - A column of the file that is not matched to a field is kept under its own heading.
 *
 * Pure — no Firebase, no React, no exceljs — so it is tested with
 * `node --experimental-strip-types --test`.
 */

import type { BoqColumnConfig, BoqColumnDataType } from "./project-management-boq-columns.ts";
import { boqIsoDate, boqNumber, boqScopeKey, formatBoqNumber, isBoqLiveColumn } from "./project-management-boq-register.ts";
import type { ExcelColumn } from "./report-excel.ts";

/* ── Fields ─────────────────────────────────────────────────────────────────────────────────── */

export interface BoqImportField {
  key: string;
  /** What the company calls it. */
  label: string;
  type: BoqColumnDataType;
  required: boolean;
  aliases: readonly string[];
  hint?: string;
}

const FIELD_RULES: Readonly<Record<string, { required?: true; aliases?: readonly string[]; hint?: string }>> = {
  "Project Name": { aliases: ["Project"], hint: "Filled with this project’s name where it is blank." },
  "Sub-Division": { aliases: ["Subdivision"] },
  Site: { aliases: ["Project Site", "Location"] },
  "Scope 2": {
    hint: "Supply, Civil or Erection. The pages of those names list the lines that carry the word here.",
  },
  "ERP SL NO": {
    aliases: ["ERP Serial No"],
    hint: "Names the line within its Scope 1 and Scope 2. Without it, a repeated line cannot be recognised.",
  },
  "BOQ SL No": { required: true, aliases: ["BOQ Serial No", "SL No", "SL. No."] },
  Description: { required: true },
  Unit: { aliases: ["UOM"] },
  QTY: { required: true, aliases: ["Quantity"], hint: "The column is needed; a blank cell is stored as 0." },
  "Unit Rate": { aliases: ["Rate", "Unit Price"] },
  "Total Amount": { aliases: ["Amount"], hint: "Worked out as QTY × Unit Rate where it is blank." },
  "F&I %": { aliases: ["F&I Percentage", "FI %"], hint: "From 0 to 100. Type 5 for five per cent." },
  "Start Date": { hint: "Like 2026-03-31 or 31/03/2026. Give both dates or neither." },
  "End Date": { hint: "Like 2026-03-31 or 31/03/2026, on or after the start date." },
  MDL: { hint: "Master Drawing List: Yes or No." },
};

const squash = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Worked out from the other columns, whatever the file says. */
const CALCULATED = new Set(["F&I Price", "Total Budget Price"].map(squash));
const isCalculated = (heading: string) => CALCULATED.has(squash(heading));

/** The fields a file can fill: neither worked out here nor counted from the project's registers. */
export const boqImportFields = (columns: readonly BoqColumnConfig[]): BoqImportField[] =>
  columns
    .filter((column) => !isCalculated(column.key) && !isBoqLiveColumn(column.key))
    .map((column) => ({
      key: column.key,
      label: column.label,
      type: column.dataType,
      required: FIELD_RULES[column.key]?.required ?? false,
      aliases: FIELD_RULES[column.key]?.aliases ?? [],
      hint: FIELD_RULES[column.key]?.hint,
    }));

/** The headings of the blank template. */
export const boqTemplateHeaders = (columns: readonly BoqColumnConfig[]): string[] =>
  columns.filter((column) => !isBoqLiveColumn(column.key)).map((column) => column.key);

/* ── Cells ──────────────────────────────────────────────────────────────────────────────────── */

/** A cell with no usable value: an Excel error, or a formula whose result the file does not hold. */
export interface BoqCellFault {
  fault: "error" | "uncalculated";
  text: string;
}
export type BoqSheetCell = string | number | boolean | Date | BoqCellFault;

const isFault = (value: BoqSheetCell | undefined): value is BoqCellFault =>
  typeof value === "object" && value !== null && !(value instanceof Date);

function readCell(raw: unknown, resultOf: () => unknown): BoqSheetCell {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean") return raw;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? "" : raw;
  const value = raw as Record<string, unknown>;
  if ("formula" in value || "sharedFormula" in value) {
    // exceljs leaves a result of 0 out of the value; the cell itself still has it.
    const result = "result" in value ? value.result : resultOf();
    return result === null || result === undefined
      ? { fault: "uncalculated", text: "" }
      : readCell(result, () => undefined);
  }
  if ("error" in value) return { fault: "error", text: String(value.error) };
  if (Array.isArray(value.richText)) {
    return value.richText.map((part) => String((part as { text?: unknown }).text ?? "")).join("");
  }
  // A link: its words, which may be formatted in parts themselves.
  return "text" in value ? readCell(value.text, () => undefined) : "";
}

/** A cell as words. Excel holds a date as midnight UTC, so it is read in UTC too. */
export function boqCellWords(value: BoqSheetCell | undefined): string {
  if (value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return (isFault(value) ? value.text : String(value)).trim();
}

/* ── Sheets ─────────────────────────────────────────────────────────────────────────────────── */

/** What is used of an exceljs worksheet. */
export interface BoqSheetLike {
  rowCount: number;
  getRow(row: number): { values: unknown; getCell(column: number): { result?: unknown } };
}

export interface BoqSheetRow {
  /** Its number in Excel. */
  rowNumber: number;
  cells: Record<string, BoqSheetCell>;
}

export interface BoqSheetData {
  headers: string[];
  rows: BoqSheetRow[];
  /** Columns ("E") holding values under no heading, which cannot be imported. */
  headless: string[];
}

const columnLetter = (column: number): string => {
  let letters = "";
  for (let rest = column; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    letters = String.fromCharCode(65 + ((rest - 1) % 26)) + letters;
  }
  return letters;
};

/** A row's cells by column number, from 1. */
function rowCells(sheet: BoqSheetLike, rowNumber: number): Map<number, BoqSheetCell> {
  const row = sheet.getRow(rowNumber);
  const cells = new Map<number, BoqSheetCell>();
  if (Array.isArray(row.values)) {
    row.values.forEach((raw, column) => {
      if (column > 0) cells.set(column, readCell(raw, () => row.getCell(column).result));
    });
  }
  return cells;
}

/** The rows under a heading row. Rows with nothing in them are passed over. */
export function readBoqSheet(sheet: BoqSheetLike, headerRow = 1): BoqSheetData {
  const headings = new Map<number, string>();
  const used = new Map<string, number>();
  for (const [column, cell] of rowCells(sheet, headerRow)) {
    const heading = boqCellWords(cell);
    if (!heading) continue;
    const count = (used.get(heading) ?? 0) + 1;
    used.set(heading, count);
    headings.set(column, count === 1 ? heading : `${heading} (${count})`);
  }

  const rows: BoqSheetRow[] = [];
  const headless = new Set<number>();
  for (let rowNumber = headerRow + 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const cells = rowCells(sheet, rowNumber);
    const row: BoqSheetRow = { rowNumber, cells: {} };
    let isEmpty = true;
    for (const [column, heading] of headings) {
      const cell = cells.get(column) ?? "";
      row.cells[heading] = cell;
      if (boqCellWords(cell)) isEmpty = false;
    }
    for (const [column, cell] of cells) if (!headings.has(column) && boqCellWords(cell)) headless.add(column);
    if (!isEmpty) rows.push(row);
  }
  return {
    headers: [...headings.values()],
    rows,
    headless: [...headless].sort((a, b) => a - b).map(columnLetter),
  };
}

const namesOf = (field: BoqImportField): string[] =>
  [field.key, field.label, ...field.aliases].map(squash).filter(Boolean);

/** How far down a sheet its headings are looked for: a title or two often stands above them. */
export const BOQ_HEADER_SEARCH = 30;

/** The row naming the most BOQ fields, and how many it names; the first row when none name two. */
export function findBoqHeaderRow(sheet: BoqSheetLike, fields: readonly BoqImportField[]): { row: number; found: number } {
  let best = { row: 1, found: 0 };
  for (let row = 1; row <= Math.min(sheet.rowCount, BOQ_HEADER_SEARCH); row += 1) {
    const words = new Set([...rowCells(sheet, row).values()].map((cell) => squash(boqCellWords(cell))));
    const found = fields.filter((field) => namesOf(field).some((name) => words.has(name))).length;
    if (found > best.found) best = { row, found };
  }
  return best.found >= 2 ? best : { row: 1, found: best.found };
}

/* ── Matching columns to fields ─────────────────────────────────────────────────────────────── */

/** Field key → the heading it is filled from. A field left out is not filled. */
export type BoqColumnMap = Record<string, string>;

/**
 * Every field's own name is looked for first, then headings that only contain one ("Unit Rate (₹)")
 * or are part of one. In a single pass "SL. No." went to ERP SL NO, which merely contains it, and
 * left BOQ SL No, which it names, without a column.
 */
export function matchBoqColumns(headers: readonly string[], fields: readonly BoqImportField[]): BoqColumnMap {
  const map: BoqColumnMap = {};
  const used = new Set<string>();
  const fill = (fits: (heading: string, names: readonly string[]) => boolean) => {
    for (const field of fields) {
      if (map[field.key]) continue;
      const names = namesOf(field);
      const match = headers.find((header) => !used.has(header) && fits(squash(header), names));
      if (!match) continue;
      map[field.key] = match;
      used.add(match);
    }
  };
  fill((heading, names) => names.includes(heading));
  fill((heading, names) =>
    names.some(
      (name) => name.length >= 5 && (heading.includes(name) || (heading.length >= 4 && name.includes(heading))),
    ),
  );
  return map;
}

/** The headings kept under their own names, because no field uses them. */
export function unmatchedBoqHeaders(headers: readonly string[], map: BoqColumnMap): string[] {
  const used = new Set(Object.values(map));
  return headers.filter((header) => !used.has(header) && !isCalculated(header) && !NOTE_HEADINGS.has(squash(header)));
}

/** One heading filling two fields, which would store one figure as both. */
export function repeatedBoqMatches(map: BoqColumnMap): Set<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const header of Object.values(map)) {
    if (!header) continue;
    if (seen.has(header)) repeated.add(header);
    seen.add(header);
  }
  return repeated;
}

/* ── Judging rows ───────────────────────────────────────────────────────────────────────────── */

/** `changed` is a line the BOQ already holds with other values than the file's. */
export type BoqImportVerdict = "new" | "changed" | "existing" | "repeated" | "problem";
export type BoqImportWarningKind = "noSerial" | "noLane" | "budget" | "percent" | "uncalculated";

export interface BoqImportRow {
  rowNumber: number;
  /** Only `new` rows are written. */
  verdict: BoqImportVerdict;
  /** Why the row is left out. */
  problems: string[];
  /** What to know about a row that is written all the same. */
  warnings: Array<{ kind: BoqImportWarningKind; text: string }>;
  /** The line as it will be stored. */
  data: Record<string, unknown>;
  /** The row as the file has it, for the file of rows to correct. */
  cells: Record<string, BoqSheetCell>;
}

const LANES = new Set(["supply", "civil", "erection"]);

/** What names a line; empty when it has no ERP SL NO, and so nothing to be recognised by. */
export function boqImportKey(record: Readonly<Record<string, unknown>>): string {
  const part = (value: unknown) => String(value ?? "").trim().toLowerCase();
  const serial = part(record["ERP SL NO"] ?? record["ERP Serial No"]);
  return serial ? `${part(record["Scope 1"])}__${part(record["Scope 2"])}__${serial}` : "";
}

/** Excel arithmetic leaves values like 200.70000000000002; these two are snapped to what is meant. */
const FIELD_DECIMALS: Readonly<Record<string, number>> = { QTY: 4, "Budget Price": 2 };

const roundTo = (value: number, decimals: number): number => {
  const factor = 10 ** decimals;
  return Number.isFinite(value) ? Math.round(value * factor) / factor : 0;
};

const dateOf = (year: number, month: number, day: number): string => {
  const date = new Date(year, month - 1, day);
  const exists = date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  return exists ? `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` : "";
};

/** "2026-03-31" from an Excel date, a date serial, 2026-03-31 or 31/03/2026; else "". */
export function boqImportDate(value: BoqSheetCell): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.round(value * 86_400_000));
    return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
  }
  const words = boqCellWords(value);
  const yearFirst = words.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (yearFirst) return dateOf(Number(yearFirst[1]), Number(yearFirst[2]), Number(yearFirst[3]));
  const dayFirst = words.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  return dayFirst ? dateOf(Number(dayFirst[3]), Number(dayFirst[2]), Number(dayFirst[1])) : "";
}

const YES = new Set(["yes", "y", "true", "1"]);
const NO = new Set(["no", "n", "false", "0"]);

/** "Yes" or "No" however it was written, or the words as they are. */
const yesOrNo = (words: string): string => {
  const answer = words.toLowerCase();
  return YES.has(answer) ? "Yes" : NO.has(answer) ? "No" : words;
};

const blankOf = (type: BoqColumnDataType): string | number => (type === "number" || type === "percentage" ? 0 : "");

type BoqImportWarning = BoqImportRow["warnings"][number];

interface FieldReading {
  /** What is stored. */
  value: string | number;
  problem?: string;
  warning?: BoqImportWarning;
  /** The cell held a value and it was understood; only then can it differ from what the BOQ holds. */
  understood: boolean;
}

/** One field's cell, as every import has read it: blank numbers are 0, and only the reasons are new. */
function readField(field: BoqImportField, cell: BoqSheetCell): FieldReading {
  const { key, label, type } = field;
  const words = boqCellWords(cell);
  const blank = blankOf(type);
  if (isFault(cell) && cell.fault === "error") {
    return { value: blank, problem: `${label} holds the Excel error ${words}.`, understood: false };
  }
  if (!words) {
    return {
      value: blank,
      // A blank quantity is a section heading, or a provisional line not measured yet.
      problem: field.required && key !== "QTY" ? `${label} is missing.` : undefined,
      warning: isFault(cell)
        ? {
            kind: "uncalculated",
            text: `${label} is a formula with no result saved in the file, so ${blank === 0 ? "0 is stored" : "it is stored blank"}.`,
          }
        : undefined,
      understood: false,
    };
  }

  if (type === "number" || type === "percentage") {
    const number = typeof cell === "number" ? cell : Number(words.replace(/,/g, ""));
    if (!Number.isFinite(number)) {
      const text = `${label} “${words}” is not a number`;
      return key === "Budget Price"
        ? { value: 0, warning: { kind: "budget", text: `${text}, so 0 is stored.` }, understood: false }
        : { value: 0, problem: `${text}.`, understood: false };
    }
    const decimals = FIELD_DECIMALS[key];
    const reading: FieldReading = {
      value: decimals === undefined ? number : roundTo(number, decimals),
      understood: true,
    };
    if (number < 0) reading.problem = `${label} cannot be below zero.`;
    else if (type === "percentage" && number > 100) reading.problem = `${label} cannot be more than 100.`;
    else if (type === "percentage" && number > 0 && number < 1) {
      const meant = roundTo(number * 100, 2);
      reading.warning = {
        kind: "percent",
        text: `${label} is stored as ${number} per cent. For ${meant} per cent the cell should hold ${meant}.`,
      };
    }
    return reading;
  }

  if (type === "yesno") {
    const value = yesOrNo(words);
    return value === "Yes" || value === "No"
      ? { value, understood: true }
      : { value, problem: `${label} “${words}” must be Yes or No.`, understood: false };
  }

  if (type === "date") {
    const value = boqImportDate(cell);
    return value
      ? { value, understood: true }
      : {
          value,
          problem: `${label} “${words}” is not a date. Write it like 2026-03-31 or 31/03/2026.`,
          understood: false,
        };
  }
  return { value: words, understood: true };
}

/** What names a line; a held line's own differ in case at most. */
const IDENTITY = new Set(["Scope 1", "Scope 2", "ERP SL NO"]);

/** A field the file fills otherwise than the line the BOQ holds, in words; null when they agree. */
function differenceIn(field: BoqImportField, held: unknown, value: string | number): string | null {
  let before: string;
  let now: string;
  if (typeof value === "number") {
    const was = boqNumber(held) ?? 0;
    if (Math.abs(was - value) <= 1e-6 * Math.max(1, Math.abs(was), Math.abs(value))) return null;
    before = formatBoqNumber(was);
    now = formatBoqNumber(value);
  } else {
    const words = String(held ?? "").trim();
    before = field.type === "date" ? boqIsoDate(held) : field.type === "yesno" ? yesOrNo(words) : words;
    now = value;
    if (boqScopeKey(before) === boqScopeKey(now)) return null;
    // Two long descriptions side by side say less than that they differ.
    if (before.length + now.length > 60) return `${field.label}: worded differently`;
  }
  return `${field.label}: ${before || "blank"} in the BOQ, ${now} in the file`;
}

export function checkBoqRows({
  rows,
  headers,
  columns,
  map,
  projectName,
  existing,
}: {
  rows: readonly BoqSheetRow[];
  headers: readonly string[];
  columns: readonly BoqColumnConfig[];
  map: BoqColumnMap;
  /** Stored where the file names no project. */
  projectName: string;
  /** Every line the BOQ holds, by `boqImportKey`. */
  existing: ReadonlyMap<string, Readonly<Record<string, unknown>>>;
}): BoqImportRow[] {
  const fields = boqImportFields(columns);
  const kept = unmatchedBoqHeaders(headers, map);
  // Not the file's to fill. Every import has stored them blank, so lines stay alike.
  const live = columns.filter((column) => LIVE_STORED_BLANK.has(column.key));
  const labels = new Map(columns.map((column) => [column.key, column.label]));
  const labelOf = (key: string) => labels.get(key) ?? key;
  const identity = `${labelOf("Scope 1")}, ${labelOf("Scope 2")} and ${labelOf("ERP SL NO")}`;
  const seen = new Map<string, number>();

  return rows.map(({ rowNumber, cells }) => {
    const data: Record<string, unknown> = {};
    const problems: string[] = [];
    const warnings: BoqImportWarning[] = [];
    const readings = new Map<string, FieldReading>();

    for (const column of live) data[column.key] = blankOf(column.dataType);
    for (const header of kept) {
      const cell = cells[header];
      data[header] = typeof cell === "number" || typeof cell === "boolean" ? cell : boqCellWords(cell);
    }
    for (const field of fields) {
      const header = map[field.key];
      const reading = readField(field, (header ? cells[header] : undefined) ?? "");
      readings.set(field.key, reading);
      data[field.key] = reading.value;
      if (reading.problem) problems.push(reading.problem);
      if (reading.warning) warnings.push(reading.warning);
    }

    if (!data["Project Name"]) data["Project Name"] = projectName;

    const figure = (key: string) => {
      const value = Number(data[key] ?? 0);
      return Number.isFinite(value) ? value : 0;
    };
    const quantity = figure("QTY");
    const rate = figure("Unit Rate");
    if (!data["Total Amount"] && quantity && rate) data["Total Amount"] = roundTo(quantity * rate, 2);
    const budget = figure("Budget Price");
    data["F&I Price"] = roundTo((budget * figure("F&I %")) / 100, 2);
    data["Total Budget Price"] = roundTo(budget * quantity, 2);

    const start = String(data["Start Date"] ?? "");
    const end = String(data["End Date"] ?? "");
    // One that could not be read has been named already, and is not missing.
    const datesRead = !readings.get("Start Date")?.problem && !readings.get("End Date")?.problem;
    if (datesRead && Boolean(start) !== Boolean(end)) {
      problems.push(`${labelOf("Start Date")} and ${labelOf("End Date")} must both be filled, or both left blank.`);
    } else if (start && end && end < start) {
      problems.push(`${labelOf("End Date")} is before ${labelOf("Start Date")}.`);
    }

    let verdict: BoqImportVerdict = problems.length ? "problem" : "new";
    const key = boqImportKey(data);
    if (key) {
      const held = existing.get(key);
      const earlier = seen.get(key);
      if (held) {
        const differences = fields.flatMap((field) => {
          const reading = readings.get(field.key);
          if (!reading?.understood || IDENTITY.has(field.key)) return [];
          return differenceIn(field, held[field.key], reading.value) ?? [];
        });
        verdict = differences.length ? "changed" : "existing";
        problems.unshift(
          `Already in the BOQ, with the same ${identity}.`,
          ...(differences.length ? [`${differences.join("; ")}.`] : []),
        );
      } else if (earlier !== undefined) {
        verdict = "repeated";
        problems.unshift(`Same ${identity} as row ${earlier}.`);
      }
      if (earlier === undefined) seen.set(key, rowNumber);
    } else {
      warnings.push({
        kind: "noSerial",
        text: `No ${labelOf("ERP SL NO")}, so it cannot be recognised if it is imported again.`,
      });
    }

    const lane = String(data["Scope 2"] ?? "").trim();
    // A heading belongs to no lane, and has no quantity to be followed there.
    if (quantity && !LANES.has(lane.toLowerCase())) {
      warnings.push({
        kind: "noLane",
        text: `${labelOf("Scope 2")} is ${lane ? `“${lane}”` : "blank"}, not Supply, Civil or Erection.`,
      });
    }

    return { rowNumber, verdict, problems, warnings, data, cells };
  });
}

/** Live columns that imports have always stored blank, beside the ones they never stored. */
const LIVE_STORED_BLANK = new Set([
  "MC Status",
  "Inspection Accepted Qty",
  "MDCC Status",
  "DI Dispatch Qty",
  "GRN Accepted Qty",
  "Material Acceptance Qty",
  "Qty Reconciliation",
]);

/**
 * The rows still new against the BOQ as it is now, and how many somebody else has added since they
 * were checked. Asked again right before writing, so pressing twice adds nothing twice.
 */
export function stillNewBoqRows(
  rows: readonly BoqImportRow[],
  existing: { has(key: string): boolean },
): { rows: BoqImportRow[]; added: number } {
  const wanted = rows.filter((row) => row.verdict === "new");
  const left = wanted.filter((row) => !existing.has(boqImportKey(row.data)));
  return { rows: left, added: wanted.length - left.length };
}

/* ── Saying what was found ──────────────────────────────────────────────────────────────────── */

export function boqImportCounts(rows: readonly BoqImportRow[]): Record<BoqImportVerdict, number> {
  const counts: Record<BoqImportVerdict, number> = { new: 0, changed: 0, existing: 0, repeated: 0, problem: 0 };
  for (const row of rows) counts[row.verdict] += 1;
  return counts;
}

/** "3, 5–9, 12 and 40 more": the rows of a finding, short enough for one line. */
export function formatRowNumbers(numbers: readonly number[], shown = 6): string {
  const sorted = [...numbers].sort((a, b) => a - b);
  const runs: Array<[number, number]> = [];
  for (const number of sorted) {
    const last = runs[runs.length - 1];
    if (last && number <= last[1] + 1) last[1] = number;
    else runs.push([number, number]);
  }
  const named = runs.slice(0, shown);
  const text = named.map(([from, to]) => (from === to ? String(from) : `${from}–${to}`)).join(", ");
  const rest = runs.slice(shown).reduce((sum, [from, to]) => sum + to - from + 1, 0);
  return rest ? `${text} and ${rest} more` : text;
}

const WARNING_TITLES: Readonly<Record<BoqImportWarningKind, { title: string; detail: string }>> = {
  noSerial: {
    title: "No ERP SL NO",
    detail: "They cannot be told from lines already imported, so importing them again would add them twice.",
  },
  noLane: {
    title: "Scope 2 is not Supply, Civil or Erection",
    detail: "The Supply, Civil and Erection pages will not list them.",
  },
  budget: { title: "Budget Price is not a number", detail: "0 is stored instead." },
  percent: {
    title: "A percentage is below 1",
    detail: "A cell Excel shows as 5% holds 0.05, and is stored as 0.05 per cent. Type 5 instead.",
  },
  uncalculated: {
    title: "A formula has no result saved",
    detail: "It is stored as 0 or blank. Open the file in Excel, save it and choose it again to bring the values.",
  },
};

/** The warnings on the rows that will be written, one finding per kind with its row numbers. */
export function boqImportFindings(
  rows: readonly BoqImportRow[],
): Array<{ kind: BoqImportWarningKind; title: string; detail: string; rows: number[] }> {
  const byKind = new Map<BoqImportWarningKind, Set<number>>();
  for (const row of rows) {
    if (row.verdict !== "new") continue;
    for (const { kind } of row.warnings) {
      const numbers = byKind.get(kind) ?? new Set<number>();
      numbers.add(row.rowNumber);
      byKind.set(kind, numbers);
    }
  }
  return (Object.keys(WARNING_TITLES) as BoqImportWarningKind[])
    .filter((kind) => byKind.has(kind))
    .map((kind) => ({ kind, ...WARNING_TITLES[kind], rows: [...(byKind.get(kind) ?? [])] }));
}

/** Added to the file of rows to correct, and passed over when that file is chosen again. */
const ROW_HEADING = "Row in the first file";
const REASON_HEADING = "Why it was left out";
const NOTE_HEADINGS = new Set([ROW_HEADING, REASON_HEADING].map(squash));

/** The rows left out, as the file had them, with the reason beside each: correct it and choose it. */
export function boqLeftOutSheet(
  rows: readonly BoqImportRow[],
  headers: readonly string[],
): { columns: ExcelColumn[]; rows: Array<Record<string, unknown>> } {
  const left = rows.filter((row) => row.verdict !== "new");
  const own = headers.filter((header) => !NOTE_HEADINGS.has(squash(header)));
  const holdsDates = (header: string) => left.some((row) => row.cells[header] instanceof Date);
  return {
    columns: [
      ...own.map((header) => ({
        header,
        key: header,
        width: Math.min(60, Math.max(12, header.length + 4)),
        numFmt: holdsDates(header) ? "dd-mmm-yyyy" : undefined,
      })),
      { header: ROW_HEADING, key: ROW_HEADING, width: 20 },
      { header: REASON_HEADING, key: REASON_HEADING, width: 70 },
    ],
    rows: left.map((row) => ({
      ...Object.fromEntries(
        own.map((header) => {
          const value = row.cells[header];
          return [header, isFault(value) ? value.text : value];
        }),
      ),
      [ROW_HEADING]: row.rowNumber,
      [REASON_HEADING]: row.problems.join(" "),
    })),
  };
}
