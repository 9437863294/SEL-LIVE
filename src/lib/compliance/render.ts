/**
 * Draws one register sheet from its extracted layout (layouts.json): heading rows as they are, a data
 * region that grows or shrinks with the number of rows, and footer rows that move down with it.
 *
 * Takes the workbook, so nothing here imports exceljs.
 */

import type { CellValue as ExcelValue, Style, Workbook, Worksheet } from 'exceljs';
import { excelDate } from './dates.ts';

export type LayoutValue = string | number | null | { d: string };
export interface SheetLayout {
  name: string;
  cols: Record<string, number>;
  rows: Record<string, number>;
  /** [top, left, bottom, right] */
  merges: number[][];
  /** [row, column, value, style index] */
  cells: Array<[number, number, LayoutValue, number | null]>;
  /** First and last data row in the template; null for a sheet with no data region. */
  ds: number | null;
  de: number | null;
  /** Style index by column for the first, middle and last data row. */
  d1?: Record<string, number>;
  dm?: Record<string, number>;
  dl?: Record<string, number>;
  /** Heights of the first and the other data rows. */
  dh?: number[];
  freeze?: string;
  hidden?: number[];
  page?: { orientation?: string; paperSize?: number; fitToWidth?: number | null; fitToHeight?: number; scale?: number };
  fit?: boolean;
  maxc: number;
}
export interface Layouts { books: Record<string, SheetLayout[]>; styles: unknown[] }

export interface FormulaCell { formula: string; result: number }
export type CellValue = string | number | Date | FormulaCell | null | undefined;
/** Column number → value. */
export type RowValues = Record<number, CellValue>;

export interface RenderOptions {
  name?: string;
  rows?: RowValues[];
  /** Keep at least the template's number of data rows: statutory forms are printed with blank ruled rows. */
  fixed?: boolean;
  /** `"row,column"` in template coordinates → value; rows below the data region move with it. '' clears. */
  set?: Record<string, CellValue>;
  /** Insert a copy of this column after itself: day 31 on a form with 30 day columns. */
  cloneColumn?: number;
  cloneValue?: (row: number) => CellValue;
}

export const formula = (text: string, result: number): FormulaCell => ({ formula: text, result });

export function columnName(column: number): string {
  let name = '';
  for (let rest = column; rest > 0; rest = Math.floor((rest - 1) / 26)) name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
  return name;
}
const columnNumber = (name: string) => [...name].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0);

export function renderSheet(workbook: Workbook, layout: SheetLayout, styles: readonly unknown[], options: RenderOptions = {}): Worksheet {
  const clone = options.cloneColumn ?? 0;
  const toColumn = (column: number) => (clone && column > clone ? column + 1 : column);
  const start = layout.ds ?? 0;
  const end = layout.de ?? 0;
  const hasData = start > 0;
  const template = hasData ? end - start + 1 : 0;
  const rows = options.rows ?? [];
  const count = hasData ? Math.max(rows.length, options.fixed ? template : 1) : 0;
  const shift = count - template;
  const toRow = (row: number) => (hasData && row > end ? row + shift : row);
  const inData = (row: number) => hasData && row >= start && row <= end;

  const sheet = workbook.addWorksheet(options.name || layout.name);
  const frozen = /^([A-Z]+)(\d+)$/.exec(layout.freeze ?? '');
  if (frozen) sheet.views = [{ state: 'frozen', xSplit: columnNumber(frozen[1]) - 1, ySplit: Number(frozen[2]) - 1 }];
  const page = layout.page ?? {};
  if (page.orientation) sheet.pageSetup.orientation = page.orientation as 'landscape' | 'portrait';
  if (page.paperSize) sheet.pageSetup.paperSize = page.paperSize;
  if (layout.fit) {
    sheet.pageSetup.fitToPage = true;
    sheet.pageSetup.fitToWidth = page.fitToWidth ?? 1;
    sheet.pageSetup.fitToHeight = page.fitToHeight || 0;
  } else if (page.scale) sheet.pageSetup.scale = page.scale;

  for (const [column, width] of Object.entries(layout.cols)) sheet.getColumn(toColumn(Number(column))).width = width;
  if (clone && layout.cols[clone]) sheet.getColumn(clone + 1).width = layout.cols[clone];
  for (const column of layout.hidden ?? []) sheet.getColumn(toColumn(column)).hidden = true;
  for (const [row, height] of Object.entries(layout.rows)) if (!inData(Number(row))) sheet.getRow(toRow(Number(row))).height = height;

  const applyStyle = (row: number, column: number, index: number | null | undefined) => {
    if (index !== null && index !== undefined && styles[index]) sheet.getCell(row, column).style = styles[index] as Style;
  };
  /** A footer formula's references move with the data region, including a range's last data row. */
  const moveFormula = (text: string) => text.replace(/(\$?)([A-Z]{1,3})(\$?)(\d+)/g, (_, a: string, column: string, b: string, row: string) => `${a}${column}${b}${hasData && Number(row) >= end ? Number(row) + shift : row}`);
  const put = (row: number, column: number, value: LayoutValue, style: number | null) => {
    applyStyle(row, column, style);
    if (value === null) return;
    const cell = sheet.getCell(row, column);
    if (typeof value === 'string' && value.startsWith('=')) cell.value = { formula: moveFormula(value.slice(1)) } as ExcelValue;
    else if (typeof value === 'object') cell.value = excelDate(value.d);
    else cell.value = value;
  };
  for (const [row, column, value, style] of layout.cells) {
    put(toRow(row), toColumn(column), value, style);
    if (clone && column === clone) {
      applyStyle(toRow(row), clone + 1, style);
      const cloned = options.cloneValue?.(row);
      if (cloned !== null && cloned !== undefined) sheet.getCell(toRow(row), clone + 1).value = cloned as ExcelValue;
    }
  }

  for (let index = 0; index < count; index += 1) {
    const row = start + index;
    const style = index === 0 ? layout.d1 : index === count - 1 ? layout.dl : layout.dm;
    const height = layout.dh?.[index === 0 ? 0 : 1];
    if (height) sheet.getRow(row).height = height;
    for (let column = 1; column <= layout.maxc; column += 1) {
      applyStyle(row, toColumn(column), style?.[column]);
      if (clone && column === clone) applyStyle(row, clone + 1, style?.[column]);
    }
    for (const [column, value] of Object.entries(rows[index] ?? {})) if (value !== null && value !== undefined && value !== '') sheet.getCell(row, Number(column)).value = value as ExcelValue;
  }

  for (const [top, left, bottom, right] of layout.merges) {
    const from = toColumn(left);
    const to = clone && left <= clone && right > clone ? right + 1 : toColumn(right);
    if (hasData && top >= start && bottom <= end) {
      // A merge inside the data region is one row's pattern: the first row's is repeated on every row.
      if (top === start && bottom === start) for (let index = 0; index < count; index += 1) sheet.mergeCells(start + index, from, start + index, to);
      continue;
    }
    sheet.mergeCells(toRow(top), from, toRow(bottom), to);
  }

  for (const [at, value] of Object.entries(options.set ?? {})) {
    const [row, column] = at.split(',').map(Number);
    sheet.getCell(toRow(row), column).value = value === '' || value === undefined ? null : (value as ExcelValue);
  }
  return sheet;
}
