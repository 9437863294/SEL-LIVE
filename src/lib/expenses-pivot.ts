/**
 * The custom pivot's figures: the requests grouped by the fields picked down the side and across the
 * top. The screen and the export both read this, so a cell in the workbook is the cell on the page.
 *
 * Pure (no Firebase, no DOM), so it runs under plain node for tests.
 */

import { MONEY_NUMBER_FORMAT, formatReportMonth, monthKeyOf, type EnrichedExpense, type ReportSheet } from './expenses-reports.ts';
import type { PivotConfig } from './types';

export const PIVOT_ROW_FIELDS: readonly { value: string; label: string }[] = [
  { value: 'projectName', label: 'Project' },
  { value: 'departmentName', label: 'Department' },
  { value: 'headOfAccount', label: 'Head of Account' },
  { value: 'subHeadOfAccount', label: 'Sub-Head of Account' },
];

export const PIVOT_COLUMN_FIELDS: readonly { value: string; label: string }[] = [
  ...PIVOT_ROW_FIELDS,
  { value: 'month', label: 'Month' },
];

export const PIVOT_MEASURES: readonly { value: string; label: string }[] = [
  { value: 'amount', label: 'Amount raised' },
  { value: 'count', label: 'Number of requests' },
];

export const DEFAULT_PIVOT: PivotConfig = { rows: ['projectName'], columns: ['month'], value: 'amount' };

/** What a field is called on the page and in the workbook. */
export const pivotFieldLabel = (field: string): string =>
  PIVOT_COLUMN_FIELDS.find(option => option.value === field)?.label ?? field;

const knownFields = (raw: unknown, options: readonly { value: string }[]): string[] =>
  Array.isArray(raw)
    ? Array.from(new Set(raw.filter((field): field is string => options.some(option => option.value === field))))
    : [];

/** A saved layout, without fields the pivot does not have. Null when there is nothing usable in it. */
export function savedPivot(raw: unknown): PivotConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const saved = raw as Partial<PivotConfig>;
  if (!Array.isArray(saved.rows) && !Array.isArray(saved.columns)) return null;
  return {
    rows: knownFields(saved.rows, PIVOT_ROW_FIELDS),
    columns: knownFields(saved.columns, PIVOT_COLUMN_FIELDS),
    value: saved.value === 'count' ? 'count' : 'amount',
  };
}

/** One heading across the top, with the headings under it. */
export interface PivotHeading {
  id: string;
  label: string;
  /** How many columns it spans. */
  span: number;
  under: PivotHeading[];
}

/** A column of figures: one combination of the fields across the top. */
export interface PivotColumn {
  id: string;
  /** One heading per field across the top; empty when there are none, and the column is the total. */
  labels: string[];
}

export interface PivotRow {
  id: string;
  /** 0 for the first field down the side, 1 for the next, and so on. */
  level: number;
  label: string;
  /** The label at every level down to this one. */
  labels: string[];
  figures: Record<string, number>;
  total: number;
  under: PivotRow[];
}

export interface Pivot {
  headings: PivotHeading[];
  columns: PivotColumn[];
  rows: PivotRow[];
  figures: Record<string, number>;
  total: number;
}

const idOf = (path: readonly string[]) => JSON.stringify(path);

const fieldValue = (row: EnrichedExpense, field: string): string =>
  field === 'month' ? monthKeyOf(row.createdAt) : String((row as unknown as Record<string, unknown>)[field] ?? '').trim() || 'N/A';

const inOrder = (values: Iterable<string>) => Array.from(new Set(values)).sort((a, b) => a.localeCompare(b, 'en'));

export function buildPivot(expenses: readonly EnrichedExpense[], config: PivotConfig): Pivot {
  const measure = (rows: readonly EnrichedExpense[]) =>
    config.value === 'count' ? rows.length : Math.round(rows.reduce((sum, row) => sum + row.amount, 0) * 100) / 100;

  const group = (rows: readonly EnrichedExpense[], field: string): Array<[string, EnrichedExpense[]]> => {
    const grouped = new Map<string, EnrichedExpense[]>();
    for (const row of rows) {
      const key = fieldValue(row, field);
      const bucket = grouped.get(key);
      if (bucket) bucket.push(row);
      else grouped.set(key, [row]);
    }
    return inOrder(grouped.keys()).map(key => [key, grouped.get(key)!]);
  };

  const columns: PivotColumn[] = [];
  const headingsOf = (rows: readonly EnrichedExpense[], fields: readonly string[], path: string[], labels: string[]): PivotHeading[] =>
    fields.length === 0
      ? []
      : group(rows, fields[0]).map(([key, members]) => {
          const ownPath = [...path, key];
          const label = fields[0] === 'month' ? formatReportMonth(key) : key;
          const ownLabels = [...labels, label];
          const under = headingsOf(members, fields.slice(1), ownPath, ownLabels);
          if (!under.length) columns.push({ id: idOf(ownPath), labels: ownLabels });
          return { id: idOf(ownPath), label, span: under.reduce((sum, heading) => sum + heading.span, 0) || 1, under };
        });

  const headings = headingsOf(expenses, config.columns, [], []);
  if (!config.columns.length && expenses.length) columns.push({ id: idOf([]), labels: [] });

  const figuresOf = (rows: readonly EnrichedExpense[]): Record<string, number> => {
    const byColumn = new Map<string, EnrichedExpense[]>();
    for (const row of rows) {
      const id = idOf(config.columns.map(field => fieldValue(row, field)));
      const bucket = byColumn.get(id);
      if (bucket) bucket.push(row);
      else byColumn.set(id, [row]);
    }
    return Object.fromEntries(Array.from(byColumn, ([id, members]) => [id, measure(members)]));
  };

  const rowsOf = (rows: readonly EnrichedExpense[], level: number, labels: string[]): PivotRow[] =>
    level >= config.rows.length
      ? []
      : group(rows, config.rows[level]).map(([label, members]) => {
          const ownLabels = [...labels, label];
          return {
            id: idOf(ownLabels),
            level,
            label,
            labels: ownLabels,
            figures: figuresOf(members),
            total: measure(members),
            under: rowsOf(members, level + 1, ownLabels),
          };
        });

  return { headings, columns, rows: rowsOf(expenses, 0, []), figures: figuresOf(expenses), total: measure(expenses) };
}

/**
 * The pivot as a worksheet, row for row as the page shows it, with a column for each field down the
 * side so it can be filtered. A group's own line says "Total" in the columns below its level.
 */
export function pivotSheet(pivot: Pivot, config: PivotConfig): ReportSheet {
  const measure = PIVOT_MEASURES.find(option => option.value === config.value)?.label ?? 'Total';
  const isMoney = config.value !== 'count';
  const unit = (label: string) => (isMoney ? `${label} (₹)` : label);
  const numFmt = isMoney ? MONEY_NUMBER_FORMAT : '#,##0';
  const sides = config.rows.length ? config.rows : [''];
  const withTotal = pivot.columns.length > 1;

  const cells = (labels: readonly string[], figures: Record<string, number>, total: number) => ({
    ...Object.fromEntries(sides.map((_field, index) => [`side${index}`, labels[index] ?? 'Total'])),
    ...Object.fromEntries(pivot.columns.map((column, index) => [`figure${index}`, figures[column.id] ?? 0])),
    ...(withTotal ? { total } : {}),
  });
  const lines = (rows: readonly PivotRow[]): ReportSheet['rows'] =>
    rows.flatMap(row => [cells(row.labels, row.figures, row.total), ...lines(row.under)]);

  return {
    columns: [
      ...sides.map((field, index) => ({ header: field ? pivotFieldLabel(field) : 'Summary', key: `side${index}`, width: 32 })),
      ...pivot.columns.map((column, index) => {
        const header = unit(column.labels.join(' / ') || measure);
        return { header, key: `figure${index}`, width: Math.min(40, Math.max(16, header.length + 2)), numFmt };
      }),
      ...(withTotal ? [{ header: unit('Row total'), key: 'total', width: 18, numFmt }] : []),
    ],
    rows: [...lines(pivot.rows), cells(['Grand total'], pivot.figures, pivot.total)],
  };
}
