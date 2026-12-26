/**
 * The tables and charts under an answer. They are made by the app from the rows a lookup found, never
 * from what Claude typed, so a figure on screen is the figure in the record. Claude only says which
 * lookups to show, and gives each a title.
 *
 * Shared by the server, which builds them, and the browser, which sorts, groups and exports them.
 */

import { stepOf, type DateStep } from './engine.ts';
import type { DataValue, FieldType } from './types.ts';

export interface ViewColumn {
  key: string;
  label: string;
  type: FieldType;
}

export interface ViewRow {
  /** The record's ref, for a follow-up question. Empty on a grouped row. */
  ref: string;
  href?: string;
  values: Record<string, DataValue>;
}

interface ViewBase {
  id: string;
  title: string;
  /** What the rows are: "Recurring payments (each bill)". */
  source: string;
}

export interface TableView extends ViewBase {
  kind: 'table';
  /** What to open on. */
  first: 'table' | 'chart';
  /** The column that names a row and links to its record. */
  name: string;
  columns: ViewColumn[];
  /** The columns shown until the person asks for more. */
  shown: string[];
  rows: ViewRow[];
  /** How many there are in all; more than `rows` when the table was cut. */
  matched: number;
  /** Sum of each money column over all of them. */
  totals: Record<string, number>;
  /** Rows are groups already added up (per month, vendor…): the column with the group's name, and whether it is a time. */
  grouped?: { by: string; dated: boolean };
}

export interface RecordView extends ViewBase {
  kind: 'record';
  href?: string;
  fields: { label: string; type: FieldType; value: DataValue }[];
}

export type AnswerView = TableView | RecordView;

/** The most rows sent for one table. Beyond it the table says how many there are and links to the page. */
export const VIEW_ROWS_MAX = 300;
export const VIEWS_MAX = 4;

/* ── Writing a value ─────────────────────────────────────────────────────────────────────────── */

const RUPEES = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const DAY = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const MONTH = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

export function valueText(value: DataValue | undefined, type: FieldType): string {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.join(', ') || '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return type === 'money' ? `₹${RUPEES.format(value)}` : RUPEES.format(value);
  if (type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return DAY.format(new Date(`${value}T00:00:00Z`));
  return value;
}

/** "₹1.25 Cr", "₹3.4 L", "₹12,000": for an axis and the end of a bar, where the whole figure will not fit. The space is one that never breaks a line. */
export function shortValue(value: number, type: FieldType): string {
  const size = Math.abs(value);
  const one = (number: number) => String(Math.round(number * 100) / 100);
  const body = size >= 1e7 ? `${one(value / 1e7)}\u00a0Cr` : size >= 1e5 ? `${one(value / 1e5)}\u00a0L` : RUPEES.format(Math.round(value));
  return type === 'money' ? `₹${body}` : body;
}

/** "Dec 2026" for 2026-12; other groups already read as they should. */
export const groupText = (group: string): string => {
  if (/^\d{4}-\d{2}$/.test(group)) return MONTH.format(new Date(`${group}-01T00:00:00Z`));
  return /^\d{4}-\d{2}-\d{2}$/.test(group) ? DAY.format(new Date(`${group}T00:00:00Z`)) : group;
};

export const cellText = (view: TableView, row: ViewRow, column: ViewColumn): string =>
  view.grouped?.by === column.key ? groupText(String(row.values[column.key] ?? '')) : valueText(row.values[column.key], column.type);

/* ── The table ───────────────────────────────────────────────────────────────────────────────── */

export const isNumeric = (type: FieldType) => type === 'money' || type === 'number';

const compare = (a: DataValue | undefined, b: DataValue | undefined): number => {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'en', { numeric: true });
};

/** Sorted by a column; rows without the value stay at the end either way round. */
export function sortRows(rows: readonly ViewRow[], key: string, descending: boolean): ViewRow[] {
  const empty = (row: ViewRow) => row.values[key] === null || row.values[key] === undefined || row.values[key] === '';
  return [...rows].sort((a, b) => {
    if (empty(a) || empty(b)) return Number(empty(a)) - Number(empty(b));
    return descending ? compare(b.values[key], a.values[key]) : compare(a.values[key], b.values[key]);
  });
}

/** Rows with every word typed, in any column, as they read on screen. */
export function filterRows(view: TableView, rows: readonly ViewRow[], typed: string): ViewRow[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...rows];
  return rows.filter((row) => {
    const all = view.columns.map((column) => cellText(view, row, column)).join(' ').toLowerCase();
    return words.every((word) => all.includes(word));
  });
}

/** Sums of the money columns over some of the rows, for a narrowed table. */
export function sumRows(view: TableView, rows: readonly ViewRow[]): Record<string, number> {
  const sums: Record<string, number> = {};
  for (const { key, type } of view.columns) {
    if (type !== 'money') continue;
    const values = rows.map((row) => row.values[key]).filter((value): value is number => typeof value === 'number');
    if (values.length) sums[key] = Math.round(values.reduce((sum, value) => sum + value, 0) * 100) / 100;
  }
  return sums;
}

/**
 * The few columns that fit a narrow drawer: the name, then a date, an amount and the status, in the
 * table's own order. Full screen has the rest.
 */
export function compactColumns(view: TableView, most: number): ViewColumn[] {
  const shown = view.columns.filter((column) => view.shown.includes(column.key) || column.key === view.name);
  const picked = new Set([view.name]);
  const take = (test: (column: ViewColumn) => boolean) => { const found = shown.find((column) => !picked.has(column.key) && test(column)); if (found && picked.size < most) picked.add(found.key); };
  take((column) => column.type === 'date');
  take((column) => column.type === 'money');
  take((column) => column.key === 'status');
  for (const column of shown) if (picked.size < most) picked.add(column.key);
  const name = shown.find((column) => column.key === view.name);
  return [...(name ? [name] : []), ...shown.filter((column) => column.key !== view.name && picked.has(column.key))];
}

/* ── The chart ───────────────────────────────────────────────────────────────────────────────── */

export const COUNT: ViewColumn = { key: 'count', label: 'Number of records', type: 'number' };

export interface ChartPoint {
  label: string;
  value: number;
  /** Share of the whole, 0 to 100. Only for a comparison. */
  share?: number;
}

export interface ChartData {
  dated: boolean;
  measure: ViewColumn;
  points: ChartPoint[];
}

/** What the rows can be compared by, and what can be measured. Empty `by`: there is nothing to draw. */
export function chartChoices(view: TableView): { by: ViewColumn[]; measures: ViewColumn[] } {
  if (view.grouped) {
    const by = view.columns.filter((column) => column.key === view.grouped!.by);
    const measures = view.columns.filter((column) => column.key !== view.grouped!.by && isNumeric(column.type));
    return { by: view.rows.length > 1 ? by : [], measures: [...measures.filter((column) => column.key !== 'count'), ...measures.filter((column) => column.key === 'count')] };
  }
  // A total over part of the rows would be a wrong total, so a cut table draws nothing.
  if (view.rows.length < view.matched || view.rows.length < 3) return { by: [], measures: [] };
  const kinds = (column: ViewColumn) => new Set(view.rows.map((row) => String(row.values[column.key] ?? ''))).size;
  const by = view.columns.filter((column) =>
    column.type === 'date' ? view.rows.filter((row) => row.values[column.key]).length > 1
    : (column.type === 'text' || column.type === 'yesno') && kinds(column) > 1 && kinds(column) <= Math.max(2, view.rows.length * 0.7),
  );
  const measures = view.columns.filter((column) => column.type === 'money' && view.rows.some((row) => typeof row.values[column.key] === 'number'));
  return { by: [...by.filter((column) => column.type !== 'date'), ...by.filter((column) => column.type === 'date')], measures: [...measures, COUNT] };
}

/** Months with nothing in them are drawn as nothing, not skipped. */
function everyMonth(points: ChartPoint[]): ChartPoint[] {
  if (points.length < 2 || !points.every((point) => /^\d{4}-\d{2}$/.test(point.label))) return points;
  const value = new Map(points.map((point) => [point.label, point.value]));
  const all: ChartPoint[] = [];
  let [year, month] = points[0]!.label.split('-').map(Number) as [number, number];
  const last = points.at(-1)!.label;
  for (let label = points[0]!.label; label <= last; label = `${year}-${String(month).padStart(2, '0')}`) {
    all.push({ label, value: value.get(label) ?? 0 });
    if (all.length > 120) return points;
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  return all;
}

export function chartData(view: TableView, by: string, measure: ViewColumn, step: DateStep, most: number): ChartData {
  const column = view.columns.find((entry) => entry.key === by);
  const dated = view.grouped ? view.grouped.dated : column?.type === 'date';
  const sums = new Map<string, number>();
  for (const row of view.rows) {
    const raw = row.values[by];
    const group = raw === null || raw === undefined || raw === '' ? '(not set)' : typeof raw === 'boolean' ? (raw ? 'Yes' : 'No') : dated && !view.grouped ? stepOf(String(raw), step) : String(raw);
    // A row with no date has no place on a time axis.
    if (dated && group === '(not set)') continue;
    const value = measure.key === 'count' && !view.grouped ? 1 : row.values[measure.key];
    sums.set(group, (sums.get(group) ?? 0) + (typeof value === 'number' ? value : 0));
  }
  const points = [...sums].map(([label, value]) => ({ label, value: Math.round(value * 100) / 100 }));
  if (dated) {
    return { dated: true, measure, points: everyMonth(points.sort((a, b) => a.label.localeCompare(b.label))).map((point) => ({ ...point, label: groupText(point.label) })) };
  }
  points.sort((a, b) => b.value - a.value);
  const kept = points.length > most ? points.slice(0, most - 1) : points;
  const rest = points.slice(kept.length);
  if (rest.length) kept.push({ label: `Other (${rest.length})`, value: Math.round(rest.reduce((sum, point) => sum + point.value, 0) * 100) / 100 });
  const whole = points.every((point) => point.value >= 0) ? points.reduce((sum, point) => sum + point.value, 0) : 0;
  return { dated: false, measure, points: kept.map((point) => (whole > 0 ? { ...point, share: Math.round((point.value / whole) * 1000) / 10 } : point)) };
}

/* ── Taking it away ──────────────────────────────────────────────────────────────────────────── */

/** The table as an Excel sheet: real dates and numbers, so it can be sorted and added up there. */
export function excelSheet(view: TableView, columns: readonly ViewColumn[], rows: readonly ViewRow[]) {
  const cell = (row: ViewRow, column: ViewColumn) => {
    const value = row.values[column.key];
    if (value === null || value === undefined) return '';
    if (column.type === 'date' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T00:00:00Z`);
    return typeof value === 'number' ? value : cellText(view, row, column);
  };
  return {
    name: view.title.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Sheet1',
    columns: columns.map((column) => ({
      header: column.label, key: column.key, width: isNumeric(column.type) || column.type === 'date' ? 16 : 28,
      ...(column.type === 'money' ? { numFmt: '#,##0.00' } : column.type === 'date' ? { numFmt: 'dd-mmm-yyyy' } : {}),
    })),
    rows: rows.map((row) => Object.fromEntries(columns.map((column) => [column.key, cell(row, column)]))),
  };
}

/** What a table said, in short, for the next question: "the second one" has to mean something. */
export function viewNote(view: AnswerView): string {
  if (view.kind === 'record') return `[Shown: ${view.title}. ${view.fields.slice(0, 12).map((field) => `${field.label}: ${valueText(field.value, field.type)}`).join('; ')}]`;
  const columns = compactColumns(view, 5);
  const lines = view.rows.slice(0, 10).map((row, index) => `${index + 1}. ${row.ref ? `${row.ref} | ` : ''}${columns.map((column) => cellText(view, row, column)).join(' | ')}`);
  return `[Shown as a table: ${view.title}, ${view.matched} in all\n${lines.join('\n')}]`;
}
