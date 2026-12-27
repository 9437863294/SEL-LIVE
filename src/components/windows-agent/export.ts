/**
 * The module's Excel export: the register on one sheet, and on a second what it covers — the
 * period, the filters, who made it and when (§49). Times are written as the office's clock and
 * durations as real Excel durations, so both can be added up and sorted.
 */

import { exportWorkbook, type ExcelColumn } from '@/lib/report-excel';

const INDIA_OFFSET_MS = 330 * 60_000;

/** An instant as Excel shows it: Excel has no time zones, so it is given India's wall clock. */
export function excelTime(value: string | null | undefined): Date | null {
  const ms = value ? Date.parse(value) : Number.NaN;
  return Number.isNaN(ms) ? null : new Date(ms + INDIA_OFFSET_MS);
}

/** Seconds as a part of a day, which `[h]:mm` prints as hours and minutes past 24. */
export const excelDuration = (seconds: number | null | undefined): number => Math.max(0, Number(seconds) || 0) / 86_400;

export const EXCEL_TIME = 'dd-mmm-yyyy hh:mm';
export const EXCEL_DURATION = '[h]:mm';

export async function exportRegister(options: {
  /** Without `.xlsx`. */
  file: string;
  title: string;
  columns: ExcelColumn[];
  rows: Array<Record<string, unknown>>;
  /** What the rows cover: the period, each filter that was on. */
  covers: Record<string, string>;
  madeBy: string;
  note?: string;
}): Promise<void> {
  const about: Array<Record<string, unknown>> = [
    { item: 'Report', detail: options.title },
    ...Object.entries(options.covers).map(([item, detail]) => ({ item, detail })),
    { item: 'Rows', detail: String(options.rows.length) },
    { item: 'Made by', detail: options.madeBy },
    { item: 'Made at', detail: new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) },
    { item: 'Reading it', detail: 'These figures measure computer use, not contribution. Durations are hours and minutes.' },
    ...(options.note ? [{ item: 'Note', detail: options.note }] : []),
  ];
  await exportWorkbook(`${options.file}.xlsx`, [
    { name: options.title.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31), columns: options.columns, rows: options.rows },
    { name: 'About', columns: [{ header: 'Item', key: 'item', width: 18 }, { header: 'Detail', key: 'detail', width: 80 }], rows: about },
  ]);
}
