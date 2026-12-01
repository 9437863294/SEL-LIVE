/**
 * The rules behind Add towers' ways of adding several towers at once: a numbered series, and a block
 * pasted from Excel or Google Sheets. Kept apart from the screen so they read as rules, not as
 * event handlers.
 */

import { TOWER_IMPORT_COLUMNS, parseDelimitedText } from "@/lib/project-management-tower-import";
import {
  emptyTowerFormValues,
  towerFormInput,
  withTowerFormValue,
  type TowerFormColumn,
  type TowerFormValues,
} from "./tower-form-fields";

export interface AddTowerRow {
  id: string;
  values: TowerFormValues;
}

let rowCounter = 0;

/** A blank row, optionally pre-filled. Ids only need to be unique on this page. */
export function newTowerRow(values: TowerFormValues = emptyTowerFormValues()): AddTowerRow {
  rowCounter += 1;
  return { id: `row-${Date.now().toString(36)}-${rowCounter}`, values };
}

export const newTowerRows = (count: number): AddTowerRow[] =>
  Array.from({ length: count }, () => newTowerRow());

/* ── Series ─────────────────────────────────────────────────────────────────────────────────── */

export interface TowerSeriesSpec {
  prefix: string;
  suffix: string;
  start: number;
  count: number;
  step: number;
  /** Zero-padded to this many digits; 0 or 1 means no padding. */
  digits: number;
}

/** The largest series one fill may add — a long line is several hundred towers, not thousands. */
export const MAX_SERIES = 500;

/** "T-" + 1…10, padded to 3 → T-001 … T-010. */
export function seriesTowerNumbers(spec: TowerSeriesSpec): string[] {
  const count = Math.min(Math.max(Math.floor(spec.count) || 0, 0), MAX_SERIES);
  const step = Math.floor(spec.step) || 1;
  const digits = Math.min(Math.max(Math.floor(spec.digits) || 0, 0), 8);
  const numbers: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const value = Math.floor(spec.start) + index * step;
    if (value < 0) break;
    numbers.push(`${spec.prefix}${String(value).padStart(digits, "0")}${spec.suffix}`);
  }
  return numbers;
}

/* ── Paste ──────────────────────────────────────────────────────────────────────────────────── */

const normalise = (value: string) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Splits clipboard text from a spreadsheet into rows of cells. Excel and Sheets copy tab-separated,
 * quoting a cell that holds a line break; a trailing line break is dropped, and so are wholly empty
 * rows at the end.
 */
export function parsePastedGrid(text: string): string[][] {
  const rows = parseDelimitedText(text.replace(/\r\n/g, "\n"), "\t");
  while (rows.length && rows[rows.length - 1].every((cell) => !cell.trim())) rows.pop();
  return rows;
}

/** Whether a paste carries more than one cell — a single value is left to the input itself. */
export const isMultiCellPaste = (text: string) => /[\t\n]/.test(text.replace(/\r?\n$/, ""));

/**
 * When the first pasted row is a heading row, the column each cell belongs to; otherwise null. A
 * heading matches a column's label, a built-in column's import aliases ("Loc No", "Lat"), or its
 * key. It counts as a heading row when most of its filled cells match and the Tower No column is
 * among them — "T-001" never matches a heading, so a data row is not mistaken for one.
 */
export function matchPastedHeadings(
  row: readonly string[],
  columns: readonly TowerFormColumn[],
): Array<TowerFormColumn | null> | null {
  const filled = row.filter((cell) => cell.trim()).length;
  if (!filled) return null;
  const taken = new Set<string>();
  const mapping = row.map((cell) => {
    const heading = normalise(cell);
    if (!heading) return null;
    const column = columns.find((candidate) => {
      if (taken.has(candidate.key)) return false;
      if (normalise(candidate.label) === heading || normalise(candidate.key) === heading) return true;
      if (!candidate.builtIn) return false;
      const builtIn = TOWER_IMPORT_COLUMNS.find((entry) => entry.key === candidate.builtIn);
      return Boolean(
        builtIn && (normalise(builtIn.label) === heading || builtIn.aliases.includes(heading)),
      );
    });
    if (column) taken.add(column.key);
    return column ?? null;
  });
  const matched = mapping.filter(Boolean).length;
  return taken.has("towerNo") && matched * 2 >= filled ? mapping : null;
}

/**
 * Writes pasted cells into the rows from a starting row: by heading when the block has a heading
 * row, otherwise column by column from `startColumn`. Rows are added as the block needs them.
 * Returns the new rows and how many were filled.
 */
export function applyPastedGrid(
  rows: readonly AddTowerRow[],
  grid: readonly (readonly string[])[],
  columns: readonly TowerFormColumn[],
  start: { row: number; column: number },
  options: { headings?: "detect" | "yes" | "no" } = {},
): { rows: AddTowerRow[]; filled: number; byHeading: boolean } {
  const headingMode = options.headings ?? "detect";
  const detected = grid.length ? matchPastedHeadings(grid[0], columns) : null;
  const byHeading = headingMode === "yes" ? Boolean(detected) : headingMode === "detect" && Boolean(detected);
  const body = headingMode === "yes" || byHeading ? grid.slice(1) : grid;
  const next = [...rows];
  let filled = 0;
  body.forEach((cells, offset) => {
    if (cells.every((cell) => !cell.trim())) return;
    const index = start.row + offset;
    while (next.length <= index) next.push(newTowerRow());
    let values = next[index].values;
    cells.forEach((cell, cellIndex) => {
      const column = byHeading && detected ? detected[cellIndex] : columns[start.column + cellIndex];
      if (!column) return;
      values = withTowerFormValue(values, column, towerFormInput(column, cell));
    });
    next[index] = { ...next[index], values };
    filled += 1;
  });
  return { rows: next, filled, byHeading };
}
