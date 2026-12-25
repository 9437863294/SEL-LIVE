/**
 * The Expenses registers' columns as values: what each column holds for one request. The department
 * and the consolidated register both export through it, so the two workbooks read the same and a
 * figure in a file is a figure, not text.
 *
 * Pure (no Firebase, no DOM), so it runs under plain node for tests.
 */

import { receptionOf } from './expenses-progress.ts';
import { requisitionProgress, type ProgressRequisition } from './requisition-progress.ts';

/** What a register knows about one of its rows. */
export interface RegisterEntry {
  expense: {
    requestNo?: string;
    createdAt?: string;
    generatedByDepartment?: string;
    generatedByUser?: string;
    amount?: unknown;
    headOfAccount?: string;
    subHeadOfAccount?: string;
    remarks?: string;
    description?: string;
    partyName?: string;
    receptionNo?: string;
    receptionDate?: string;
    statutory?: { invoiceNo?: string; gstAmount?: number; tdsAmount?: number; netPayable?: number };
  };
  /** The project's name. */
  project: string;
  /** The department's name as it is now; the one recorded on the request when absent. */
  department?: string;
  requisition?: ProgressRequisition & { date?: unknown };
}

/** Money columns: right-aligned, and written to a workbook as numbers. */
export const MONEY_COLUMNS: readonly string[] = ['Amount', 'Paid', 'Balance', 'Net payable', 'GST', 'TDS'];

/** Columns whose first click sorts the largest or the newest to the top. */
export const DESCENDING_FIRST_COLUMNS: readonly string[] = ['Timestamp', 'Reception Date', ...MONEY_COLUMNS];

/** Columns read from Daily Requisition: unknown, not zero, when it cannot be read. */
const DOWNSTREAM = new Set(['Stage', 'Paid', 'Balance']);

const day = /^\d{4}-\d{2}-\d{2}$/;

/** A stored date. `yyyy-MM-dd` is a calendar day, read in local time so no time zone moves it. */
export function storedDate(value: string | undefined): Date | null {
  const text = (value ?? '').trim();
  if (!text) return null;
  const date = day.test(text) ? new Date(Number(text.slice(0, 4)), Number(text.slice(5, 7)) - 1, Number(text.slice(8, 10))) : new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * What one column holds for one request: text, a number for money, a Date for a moment. Null where
 * nothing is recorded, or where Daily Requisition could not be read.
 */
export function registerValue(column: string, entry: RegisterEntry, unavailable = false): string | number | Date | null {
  if (unavailable && DOWNSTREAM.has(column)) return null;
  const { expense, requisition } = entry;
  const text = (value: string | undefined) => value?.trim() || null;
  switch (column) {
    case 'Request No': return text(expense.requestNo);
    case 'Timestamp': return storedDate(expense.createdAt) ?? text(expense.createdAt);
    case 'Department': return text(entry.department) ?? text(expense.generatedByDepartment);
    case 'Project Name': return text(entry.project);
    case 'Amount': return Number(expense.amount) || 0;
    case 'Stage': return requisitionProgress(requisition).label;
    case 'Paid': return requisition ? requisitionProgress(requisition).paid : null;
    // Not received yet: all of it is still to pay, as the figures above the register count it (dueOn).
    case 'Balance': return requisition ? requisitionProgress(requisition).balance : Number(expense.amount) || 0;
    case 'Head of A/c': return text(expense.headOfAccount);
    case 'Sub-Head of A/c': return text(expense.subHeadOfAccount);
    case 'Remarks': return text(expense.remarks);
    case 'Description': return text(expense.description);
    case 'Name of the party': return text(expense.partyName);
    case 'Reception No': return text(receptionOf(expense, requisition).receptionNo);
    case 'Reception Date': {
      const { receptionDate } = receptionOf(expense, requisition);
      return storedDate(receptionDate) ?? text(receptionDate);
    }
    case 'Raised by': return text(expense.generatedByUser);
    // Only what the bill recorded: a request raised without GST or TDS has none of these.
    case 'Net payable': return expense.statutory?.netPayable ?? null;
    case 'Invoice no': return text(expense.statutory?.invoiceNo);
    case 'GST': return expense.statutory?.gstAmount ?? null;
    case 'TDS': return expense.statutory?.tdsAmount ?? null;
    default: return null;
  }
}

/** A Date as Excel should show it. A workbook keeps no time zone, so the local clock is written as it reads. */
export const excelDate = (date: Date): Date =>
  new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()));

export interface RegisterSheetColumn {
  header: string;
  key: string;
  width: number;
  numFmt?: string;
}

const WIDTHS: Record<string, number> = {
  'Request No': 26, Timestamp: 19, Department: 20, 'Project Name': 28, Stage: 20, 'Head of A/c': 24, 'Sub-Head of A/c': 26,
  Remarks: 36, Description: 48, 'Name of the party': 30, 'Reception No': 18, 'Reception Date': 15, 'Raised by': 22, 'Invoice no': 18,
};

/** A money column's total over the rows shown, or null when no row has a figure in it. */
export function registerColumnTotal(column: string, entries: readonly RegisterEntry[], unavailable = false): number | null {
  let total: number | null = null;
  for (const entry of entries) {
    const value = registerValue(column, entry, unavailable);
    if (typeof value === 'number') total = (total ?? 0) + value;
  }
  return total === null ? null : Math.round(total * 100) / 100;
}

/** One worksheet of a register, holding the columns it shows, in the order it shows them. */
export function registerSheet(
  columns: readonly string[],
  entries: readonly RegisterEntry[],
  unavailable = false,
): { columns: RegisterSheetColumn[]; rows: Array<Record<string, string | number | Date | null>> } {
  return {
    columns: columns.map(column => ({
      header: MONEY_COLUMNS.includes(column) ? `${column} (₹)` : column,
      key: column,
      width: WIDTHS[column] ?? 16,
      ...(MONEY_COLUMNS.includes(column) ? { numFmt: '#,##0.00' } : {}),
      ...(column === 'Timestamp' ? { numFmt: 'dd mmm yyyy, hh:mm' } : {}),
      ...(column === 'Reception Date' ? { numFmt: 'dd mmm yyyy' } : {}),
    })),
    rows: entries.map(entry =>
      Object.fromEntries(
        columns.map(column => {
          const value = registerValue(column, entry, unavailable);
          return [column, value instanceof Date ? excelDate(value) : value];
        }),
      ),
    ),
  };
}
