'use client';

/**
 * The table the due-date reports share: columns the reader can switch on and off, rows under group
 * headings with their own totals, tick boxes, 50 rows a page — and all of them on paper and in
 * Excel, with totals that always cover every filtered row.
 */

import { useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Columns3 } from 'lucide-react';
import { Pager } from '@/components/shared/pager';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { ExcelColumn, ExcelSheet } from '@/lib/report-excel';
import { cn } from '@/lib/utils';
import { RP_PIN_START, RP_PIN_START_HEAD, RP_TITLE } from '../rp-ui';
import { usePrinting } from './use-due-data';

const PAGE_SIZE = 50;

export type ExcelValue = string | number | Date | null;

export interface ReportColumn<T> {
  key: string;
  label: string;
  /** Right-aligned, for figures. */
  numeric?: boolean;
  /** Off until the reader switches it on. */
  optional?: boolean;
  /** Cannot be switched off, as the first column cannot. */
  always?: boolean;
  cell: (row: T) => ReactNode;
  /** What goes to Excel. Blank for anything not recorded. */
  excel: (row: T) => ExcelValue;
  excelFormat?: string;
  excelWidth?: number;
  /** The figure under the column, over every filtered row. */
  total?: (rows: readonly T[]) => ReactNode;
}

export const EXCEL_DATE = 'dd-mmm-yyyy';
export const EXCEL_MONEY = '#,##0.00';

/** A real Excel date. Built in UTC, which is how the writer reads it, so no time zone moves the day. */
export function excelDay(date?: string | null): Date | null {
  if (!date) return null;
  const value = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(value.getTime()) ? null : value;
}

/** Every column — also the ones switched off on screen — and every row given. */
export function sheetOf<T>(name: string, columns: readonly ReportColumn<T>[], rows: readonly T[], lead: Array<ExcelColumn & { value: (row: T) => ExcelValue }> = []): ExcelSheet {
  return {
    name,
    columns: [
      ...lead.map(({ value: _value, ...column }) => column),
      ...columns.map((column) => ({ header: column.label, key: column.key, width: column.excelWidth ?? 16, ...(column.excelFormat ? { numFmt: column.excelFormat } : {}) })),
    ],
    rows: rows.map((row) => Object.fromEntries([...lead.map((column) => [column.key, column.value(row)]), ...columns.map((column) => [column.key, column.excel(row)])])),
  };
}

/* ── columns ────────────────────────────────────────────────────────────────────────────────── */

const storageKey = (id: string) => `rp-report-columns:${id}`;

function readSaved(id: string): string[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(storageKey(id)) || 'null');
    return Array.isArray(saved) ? saved.filter((key): key is string => typeof key === 'string') : null;
  } catch {
    return null;
  }
}

/** Which columns are on, remembered in this browser. The first column always stays. */
export function useReportColumns<T>(id: string, columns: readonly ReportColumn<T>[]) {
  const [saved, setSaved] = useState<string[] | null>(() => readSaved(id));
  const isOn = (column: ReportColumn<T>, index: number) => index === 0 || column.always === true || (saved ? saved.includes(column.key) : !column.optional);
  const shown = columns.filter(isOn);
  const save = (next: string[] | null) => {
    setSaved(next);
    try {
      if (next) window.localStorage.setItem(storageKey(id), JSON.stringify(next));
      else window.localStorage.removeItem(storageKey(id));
    } catch {
      // Storage refused (private window): the choice still holds until the page is left.
    }
  };
  const toggle = (key: string, on: boolean) => save(columns.filter((column, index) => (column.key === key ? on : isOn(column, index))).map((column) => column.key));
  const picker = (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="gap-1.5">
          <Columns3 className="h-4 w-4" aria-hidden="true" />
          Columns
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[60vh] w-60 overflow-y-auto p-2">
        <div className="space-y-0.5">
          {columns.map((column, index) => index === 0 || column.always ? null : (
            <label key={column.key} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
              <Checkbox checked={isOn(column, index)} onCheckedChange={(on) => toggle(column.key, on === true)} />
              {column.label}
            </label>
          ))}
        </div>
        <Button type="button" variant="ghost" size="sm" className="mt-1 w-full" disabled={!saved} onClick={() => save(null)}>
          Back to the usual columns
        </Button>
      </PopoverContent>
    </Popover>
  );
  return { shown, picker };
}

/* ── the table ──────────────────────────────────────────────────────────────────────────────── */

export interface RowGroup<T> {
  key: string;
  label: string;
  /** Beside the label: the group's total, over all its rows. */
  figure?: ReactNode;
  rows: readonly T[];
}

export interface RowSelection {
  selected: ReadonlySet<string>;
  onChange: (selected: Set<string>) => void;
}

/** A long name held to one line on screen, whole on hover and on paper. */
export function CellText({ children, className }: { children: string | undefined; className?: string }) {
  const text = children?.trim();
  return (
    <span className={cn('block max-w-[8.5rem] truncate print:max-w-none print:whitespace-normal', className)} title={text || undefined}>
      {text || '—'}
    </span>
  );
}

/** The first column: the record's name as a real link, or plain text when there is nothing to open. */
export function CellLink({ href, children, className }: { href?: string; children: string; className?: string }) {
  const classes = cn(RP_TITLE, 'print:max-w-none', className);
  return href ? (
    <Link href={href} className={cn(classes, 'hover:underline')} title={children}>{children}</Link>
  ) : (
    <span className={classes} title={children}>{children}</span>
  );
}

export function ReportTable<T>({
  title,
  info,
  noun = 'payment',
  groups,
  columns,
  rowKey,
  rowHref,
  rowLabel,
  selection,
  actions,
  resetKey,
  empty,
  notes,
}: {
  title: string;
  info?: string;
  noun?: string;
  /** One group without a label for a plain list. */
  groups: readonly RowGroup<T>[];
  /** The columns to draw, already picked. */
  columns: readonly ReportColumn<T>[];
  rowKey: (row: T) => string;
  rowHref?: (row: T) => string | undefined;
  /** What a row is called, for its tick box. */
  rowLabel?: (row: T) => string;
  selection?: RowSelection;
  actions?: ReactNode;
  /** Changes with the filters: a new list starts on its first page. */
  resetKey: string;
  empty: string;
  /** What the list leaves out, said in the open. */
  notes?: ReactNode;
}) {
  const router = useRouter();
  const printing = usePrinting();
  const [paging, setPaging] = useState({ key: resetKey, page: 1 });
  const lines = useMemo(() => groups.flatMap((group) => group.rows.map((row, index) => ({ group, row, isFirst: index === 0 }))), [groups]);
  const all = useMemo(() => lines.map((line) => line.row), [lines]);
  const pages = Math.max(1, Math.ceil(lines.length / PAGE_SIZE));
  const page = paging.key === resetKey ? Math.min(paging.page, pages) : 1;
  const visible = printing ? lines : lines.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const span = columns.length + (selection ? 1 : 0);
  const totalled = columns.some((column) => column.total);

  const pageKeys = visible.map((line) => rowKey(line.row));
  const tickedHere = selection ? pageKeys.filter((key) => selection.selected.has(key)).length : 0;
  const tick = (keys: string[], on: boolean) => {
    if (!selection) return;
    const next = new Set(selection.selected);
    keys.forEach((key) => (on ? next.add(key) : next.delete(key)));
    selection.onChange(next);
  };

  const open = (event: MouseEvent<HTMLTableRowElement>, href: string) => {
    // The row is a convenience; its link, tick box and buttons keep their own click.
    if ((event.target as HTMLElement).closest('a,button,input,label,[role="checkbox"]') || window.getSelection()?.toString()) return;
    if (event.metaKey || event.ctrlKey) window.open(href, '_blank', 'noopener');
    else router.push(href);
  };

  return (
    <TableCard
      title={title}
      description={info}
      descriptionAs="info"
      count={lines.length}
      noun={noun}
      actions={actions}
      footer={
        notes || lines.length > PAGE_SIZE ? (
          <div className="space-y-2">
            {notes}
            {lines.length > PAGE_SIZE && (
              <div className="print:hidden">
                <Pager page={page} pages={pages} total={lines.length} pageSize={PAGE_SIZE} onPage={(next) => setPaging({ key: resetKey, page: next })} />
              </div>
            )}
          </div>
        ) : undefined
      }
    >
      <Table className="print:text-[10px]">
        <TableHeader>
          <TableRow>
            {selection && (
              <TableHead className="w-10 print:hidden">
                <Checkbox
                  aria-label="Tick every payment on this page"
                  checked={tickedHere > 0 && tickedHere === pageKeys.length ? true : tickedHere > 0 ? 'indeterminate' : false}
                  disabled={!pageKeys.length}
                  onCheckedChange={(on) => tick(pageKeys, on === true)}
                />
              </TableHead>
            )}
            {columns.map((column, index) => (
              <TableHead key={column.key} className={cn(index === 0 && RP_PIN_START_HEAD, column.numeric && 'text-right')}>{column.label}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {visible.map(({ group, row, isFirst }, index) => {
            const key = rowKey(row);
            const href = rowHref?.(row);
            const startsGroup = group.label && (index === 0 || visible[index - 1].group.key !== group.key);
            return [
              startsGroup ? (
                <TableRow key={`group-${group.key}`} className="bg-muted">
                  <TableCell colSpan={span} className="py-1.5">
                    <span className="sticky left-3 inline-flex flex-wrap items-baseline gap-x-2.5 text-xs">
                      <span className="font-semibold">{group.label}{isFirst ? '' : ' (continued)'}</span>
                      <span className="text-muted-foreground">{group.rows.length} {noun}{group.rows.length === 1 ? '' : 's'}</span>
                      {group.figure !== undefined && <span className="font-semibold tabular-nums">{group.figure}</span>}
                    </span>
                  </TableCell>
                </TableRow>
              ) : null,
              <TableRow key={key} data-state={selection?.selected.has(key) ? 'selected' : undefined} className={cn(href && 'cursor-pointer')} onClick={href ? (event) => open(event, href) : undefined}>
                {selection && (
                  <TableCell className="w-10 print:hidden">
                    <Checkbox aria-label={`Tick ${rowLabel?.(row) ?? 'this payment'}`} checked={selection.selected.has(key)} onCheckedChange={(on) => tick([key], on === true)} />
                  </TableCell>
                )}
                {columns.map((column, at) => (
                  <TableCell key={column.key} className={cn('whitespace-nowrap', at === 0 && RP_PIN_START, column.numeric && 'text-right')}>{column.cell(row)}</TableCell>
                ))}
              </TableRow>,
            ];
          })}
          {!lines.length && <TableEmpty colSpan={span}>{empty}</TableEmpty>}
        </TableBody>
        {totalled && lines.length > 0 && (
          <TableFooter>
            <TableRow>
              {selection && <TableCell className="print:hidden" />}
              {columns.map((column, index) => (
                <TableCell key={column.key} className={cn('whitespace-nowrap', index === 0 && 'bg-slate-50 sm:sticky sm:left-0', column.numeric && 'text-right')}>
                  {column.total ? column.total(all) : index === 0 ? `Total of ${lines.length} ${noun}${lines.length === 1 ? '' : 's'}` : null}
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        )}
      </Table>
    </TableCard>
  );
}

/** A line in the open under a filter card or a table: something was left out, or could not be read. */
export function ReportNote({ icon: Icon, children, action }: { icon?: typeof Columns3; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
      {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
      <span className="min-w-0">{children}</span>
      {action}
    </div>
  );
}
