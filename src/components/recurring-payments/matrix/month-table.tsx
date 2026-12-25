'use client';

import type { ReactNode } from 'react';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { currency } from '@/lib/recurring-payments';
import { inrShort, type MonthColumn } from '@/lib/recurring-payments-analytics';
import { cn } from '@/lib/utils';
import { RP_PIN_START, RP_PIN_START_HEAD } from '../rp-ui';

/** Twelve months, a name and a total on one 1440px screen; on paper, on one sheet. */
export const MONTH_TABLE = 'min-w-[66rem] table-fixed text-xs print:min-w-0 print:text-[6.5pt]';
/** Printed once, after the last row: a browser repeats a `tfoot` on every sheet, as if it were that sheet's total. */
export const PRINT_ONCE_FOOTER = 'print:static print:table-row-group';

export interface MonthTableRow {
  id: string;
  name: ReactNode;
  /** The full name, for a name that is cut short. */
  title?: string;
  /** 1 for a part of the row above it. */
  level?: 0 | 1;
  months: Record<string, number>;
  total: number;
  /** `null` reads as a dash. */
  share?: number | null;
}

/**
 * A figure in a month column, without the rupee sign: "99,999" and "12.35 Cr" both fit whole at
 * 11px, with it they do not. The table's first heading says the figures are in rupees (`InRupees`).
 */
export const shortFigure = (value: number) => inrShort(value).replace('₹', '');
export const FIGURE_TEXT = 'whitespace-nowrap text-[11px] tabular-nums print:text-[6.5pt]';
export const InRupees = () => <span className="ml-1 font-normal normal-case text-muted-foreground">in ₹</span>;

/** A rupee figure in a narrow column: short on screen, in full on hover. Nothing there is a dash. */
export function ShortAmount({ value }: { value: number }) {
  if (!value) return <span className="text-muted-foreground">–</span>;
  return <span title={currency(value)}>{shortFigure(value)}</span>;
}

export const shareText = (share: number | null | undefined) =>
  share === null || share === undefined ? '—' : share > 0 && share < 0.1 ? '<0.1%' : `${share.toFixed(1)}%`;

/** Rows down, months across, a total at the end, and optionally each row's share of the whole. */
export function MonthTable({
  nameHead,
  months,
  rows,
  footer,
  showShare = false,
  currentMonth,
  empty = 'Nothing to show.',
}: {
  nameHead: string;
  months: readonly MonthColumn[];
  rows: readonly MonthTableRow[];
  /** The totals row; must cover every row, not only a page of them. */
  footer?: MonthTableRow;
  showShare?: boolean;
  /** `2026-12`: its heading is marked as this month. */
  currentMonth?: string;
  empty?: string;
}) {
  const number = cn('px-0.5 text-right', FIGURE_TEXT);
  return (
    <Table className={MONTH_TABLE}>
      <colgroup>
        <col className={showShare ? 'w-[18%]' : 'w-[19%]'} />
        {months.map((month) => <col key={month.key} />)}
        <col className="w-[8%]" />
        {showShare && <col className="w-[6%]" />}
      </colgroup>
      <TableHeader>
        <TableRow>
          <TableHead className={cn('px-3', RP_PIN_START_HEAD)}>{nameHead}<InRupees /></TableHead>
          {months.map((month) => (
            <TableHead key={month.key} className="px-0.5 text-right" aria-current={month.key === currentMonth ? 'date' : undefined}>
              <span className={cn(month.key === currentMonth && 'rounded bg-foreground px-1 py-0.5 text-background')}>{month.label}</span>
            </TableHead>
          ))}
          <TableHead className="px-1.5 text-right">Total</TableHead>
          {showShare && <TableHead className="px-1.5 text-right">Share</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.id}>
            <TableCell className={cn('truncate px-3', RP_PIN_START, row.level ? 'pl-7 text-muted-foreground' : 'font-medium')} title={row.title}>{row.name}</TableCell>
            {months.map((month) => (
              <TableCell key={month.key} className={cn(number, row.level && 'text-muted-foreground')}>
                <ShortAmount value={row.months[month.key] || 0} />
              </TableCell>
            ))}
            <TableCell className={cn(number, 'px-1.5', !row.level && 'font-semibold')}><ShortAmount value={row.total} /></TableCell>
            {showShare && <TableCell className={cn(number, 'px-1.5 text-muted-foreground')}>{shareText(row.share)}</TableCell>}
          </TableRow>
        ))}
        {!rows.length && <TableEmpty colSpan={months.length + (showShare ? 3 : 2)}>{empty}</TableEmpty>}
      </TableBody>
      {footer && rows.length > 0 && (
        <TableFooter className={PRINT_ONCE_FOOTER}>
          <TableRow>
            <TableCell className={cn('px-3', RP_PIN_START, 'bg-muted')}>{footer.name}</TableCell>
            {months.map((month) => (
              <TableCell key={month.key} className={number}><ShortAmount value={footer.months[month.key] || 0} /></TableCell>
            ))}
            <TableCell className={cn(number, 'px-1.5')}><ShortAmount value={footer.total} /></TableCell>
            {showShare && <TableCell className={cn(number, 'px-1.5')}>{shareText(footer.share)}</TableCell>}
          </TableRow>
        </TableFooter>
      )}
    </Table>
  );
}

/** Excel columns for the same shape: a name, the months, a total. */
export const monthSheetColumns = (nameHead: string, months: readonly MonthColumn[]) => [
  { header: nameHead, key: 'name', width: 32 },
  ...months.map((month) => ({ header: month.label, key: month.key, width: 12, numFmt: '#,##0' })),
  { header: 'Total', key: 'total', width: 15, numFmt: '#,##0' },
];

export const monthSheetRow = (name: string, months: readonly MonthColumn[], values: Record<string, number>, total: number): Record<string, unknown> => ({
  name,
  ...Object.fromEntries(months.map((month) => [month.key, values[month.key] || 0])),
  total,
});
