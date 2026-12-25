'use client';

/**
 * Cells and the Excel file both Expenses registers share. What a column holds is
 * src/lib/expenses-register.ts; this draws it, and says why a cell is blank.
 */

import type { ReactNode } from 'react';
import { format } from 'date-fns';
import { formatExpenseTimestamp, formatReceptionDate } from '@/components/expenses/expense-details-dialog';
import { ClampedText } from '@/components/shared/clamped-text';
import { formatInr } from '@/lib/bank-balance-ledger';
import { exportWorkbook } from '@/lib/report-excel';
import { registerSheet, registerValue, type RegisterEntry } from '@/lib/expenses-register';
import { cn } from '@/lib/utils';

const DOWNSTREAM_COLUMNS: readonly string[] = ['Paid', 'Balance'];

/** Columns of words that wrap in a column of their own width instead of pushing the figures away. */
const WRAPPING_COLUMNS: readonly string[] = ['Department', 'Head of A/c', 'Sub-Head of A/c', 'Raised by'];

/** A name this short fits two lines of any column that uses `NameCell`. */
const SHORT_NAME = 28;

/**
 * A project or a party: two lines at most in a column no wider than `className` allows (14rem when
 * it says nothing), the whole of it on hover or a tap. On a phone's card it takes the card's width.
 */
export function NameCell({ text, className, children }: { text: string | undefined; className?: string; children?: ReactNode }) {
  const name = text?.trim() ?? '';
  return (
    <div className={cn('whitespace-normal leading-snug [overflow-wrap:anywhere] sm:w-max sm:max-w-[14rem]', className)}>
      {/* Every row has these: only one that can be cut carries a tooltip. */}
      {name.length > SHORT_NAME ? <ClampedText text={name} lines={2} /> : name || '—'}
      {children}
    </div>
  );
}

/** When a request was raised. The time goes under the date when the column is narrow. */
export function TimestampCell({ value }: { value: string | undefined }) {
  const [day, time] = formatExpenseTimestamp(value).split(', ');
  return (
    <span className="block max-w-[5.75rem] whitespace-normal leading-snug">
      <span className="whitespace-nowrap">{time ? `${day},` : day}</span>
      {time && <> <span className="whitespace-nowrap">{time}</span></>}
    </span>
  );
}

/** The day alone; the time is on hover. */
export function DayCell({ value }: { value: string | undefined }) {
  return (
    <span className="whitespace-nowrap" title={formatExpenseTimestamp(value)}>
      {formatReceptionDate(value)}
    </span>
  );
}

/** A figure or a word read off the request or its requisition; a dash, with the reason, when there is none. */
export function RegisterCell({ column, entry, unavailable = false }: { column: string; entry: RegisterEntry; unavailable?: boolean }) {
  const value = registerValue(column, entry, unavailable);
  if (value === null || value === '') {
    const reason = !DOWNSTREAM_COLUMNS.includes(column)
      ? 'Not recorded on this request'
      : unavailable
        ? 'Daily Requisition could not be loaded'
        : 'Not yet received in Daily Requisition';
    return (
      <span className="text-muted-foreground/60" title={reason}>
        —
      </span>
    );
  }
  if (typeof value === 'number') return <span className="tabular-nums">{formatInr(value)}</span>;
  if (WRAPPING_COLUMNS.includes(column)) {
    return <span className="block whitespace-normal leading-snug sm:w-max sm:max-w-[12rem]">{String(value)}</span>;
  }
  return <>{value instanceof Date ? format(value, 'dd MMM yyyy') : value}</>;
}

/** The description: two lines, the whole of it on hover or a tap. */
export function DescriptionCell({ text }: { text: string | undefined }) {
  return (
    <div className="w-[260px] whitespace-normal text-xs leading-snug">
      <ClampedText text={text} lines={2} />
    </div>
  );
}

/** Downloads a register as an .xlsx of the columns and rows it shows. */
export async function exportRegister({
  name,
  columns,
  entries,
  unavailable,
}: {
  /** The file's name without its date, also the sheet's. */
  name: string;
  columns: readonly string[];
  entries: readonly RegisterEntry[];
  unavailable: boolean;
}): Promise<string> {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'expenses';
  const fileName = `${slug}-${format(new Date(), 'yyyy-MM-dd')}.xlsx`;
  const sheetName = name.replace(/[^\w &.-]+/g, ' ').trim().slice(0, 31) || 'Expenses';
  await exportWorkbook(fileName, [{ name: sheetName, ...registerSheet(columns, entries, unavailable) }]);
  return fileName;
}
