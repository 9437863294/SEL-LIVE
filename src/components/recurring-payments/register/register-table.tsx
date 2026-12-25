'use client';

import type { MouseEvent, ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { currency } from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { cn } from '@/lib/utils';
import { RP_PIN_END, RP_PIN_END_HEAD, RP_PIN_START, RP_PIN_START_HEAD } from '../rp-ui';
import type { ListSortControl } from '../use-sort-control';
import { DEFAULT_COLUMNS, type ColumnKey } from './column-keys';
import { BillAmount, paymentHref, REGISTER_COLUMNS, RowStatus, TimingText, type RegisterColumn, type RegisterContext } from './columns';
import { RequestNo, requestNoOf } from './expense-links';
import { holdersOf, plural, rowOutstanding, type RegisterRow, type RegisterTotals } from './register-model';

export interface RegisterListProps {
  /** One page of rows. */
  rows: RegisterRow[];
  context: RegisterContext;
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
  menu: (row: RegisterRow) => ReactNode;
}

/**
 * True for a click on the row itself. React bubbles clicks out of portals (the row's menu, a dialog)
 * through the row, so only a click inside its own cells counts, and never one on a control in them.
 */
function isRowClick(event: MouseEvent<HTMLElement>) {
  const target = event.target as HTMLElement;
  return event.currentTarget.contains(target) && !target.closest('a, button, input, label, [data-row-control]') && !window.getSelection()?.toString();
}

function HeadLabel({ column, sort }: { column: RegisterColumn; sort: ListSortControl }) {
  if (!column.sortField || !sort.fields.some((field) => field.key === column.sortField)) return <>{column.label}</>;
  const active = sort.sort.field === column.sortField;
  const Arrow = sort.sort.direction === 'asc' ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      onClick={() => (active ? sort.toggleDirection() : sort.setField(column.sortField!))}
      className="inline-flex items-center gap-1 rounded-sm uppercase tracking-wide hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {column.label}
      {active && <Arrow className="h-3 w-3" aria-hidden="true" />}
    </button>
  );
}

const CELL = 'px-2';
const FOOT = 'sticky bottom-0 z-[6] whitespace-nowrap bg-slate-50';

/** The register from `sm` up. Payment stays in view on the left and the menu on the right. */
export function RegisterTable({
  rows, context, selected, onToggle, menu, columns, sort, totals, onTogglePage,
}: RegisterListProps & {
  columns: ColumnKey[];
  sort: ListSortControl;
  /** Of every filtered row, not of the page. */
  totals: RegisterTotals;
  onTogglePage: (select: boolean) => void;
}) {
  const router = useRouter();
  const shown = REGISTER_COLUMNS.filter((column) => column.key === 'payment' || columns.includes(column.key));
  const ticked = rows.filter((row) => selected.has(row.id)).length;
  const extra = shown.filter((column) => !DEFAULT_COLUMNS.includes(column.key)).length;

  return (
    <div className="hidden sm:block">
      {/* As wide as the card for the usual columns; each one switched on adds to it and scrolls. */}
      <Table style={{ minWidth: `${62 + extra * 9}rem` }}>
        <TableHeader>
          <TableRow>
            <TableHead className={cn(RP_PIN_START_HEAD, 'w-10 p-0')}>
              <div className="flex w-10 justify-center">
                <Checkbox
                  aria-label="Select every payment on this page"
                  checked={ticked > 0 && (ticked === rows.length || 'indeterminate')}
                  onCheckedChange={(checked) => onTogglePage(checked === true)}
                />
              </div>
            </TableHead>
            {shown.map((column) => (
              <TableHead
                key={column.key}
                aria-sort={column.sortField === sort.sort.field ? (sort.sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}
                className={cn(CELL, column.width, column.align === 'right' && 'text-right', column.key === 'payment' && cn(RP_PIN_START_HEAD, 'sm:left-10'))}
              >
                <HeadLabel column={column} sort={sort} />
              </TableHead>
            ))}
            <TableHead className={cn(RP_PIN_END_HEAD, 'w-12 px-2')}><span className="sr-only">Actions</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow
              key={row.id}
              data-state={selected.has(row.id) ? 'selected' : undefined}
              className="cursor-pointer"
              onClick={(event) => { if (isRowClick(event)) router.push(paymentHref(row.id)); }}
            >
              <TableCell data-row-control="" className={cn(RP_PIN_START, 'w-10 p-0 sm:shadow-none')}>
                <div className="flex w-10 justify-center">
                  <Checkbox aria-label={`Select ${row.title}`} checked={selected.has(row.id)} onCheckedChange={() => onToggle(row.id)} />
                </div>
              </TableCell>
              {shown.map((column) => (
                <TableCell
                  key={column.key}
                  className={cn(
                    CELL,
                    column.width ? cn(column.width, 'max-w-0') : 'whitespace-nowrap',
                    column.align === 'right' && 'text-right tabular-nums',
                    column.key === 'payment' && cn(RP_PIN_START, 'sm:left-10'),
                  )}
                >
                  {column.cell(row, context)}
                </TableCell>
              ))}
              <TableCell data-row-control="" className={cn(RP_PIN_END, 'w-12 px-2 py-1')}>{menu(row)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell className={cn(FOOT, 'z-[7] w-10 p-0 sm:left-0')} />
            {shown.map((column) => (
              <TableCell key={column.key} className={cn(FOOT, CELL, column.align === 'right' && 'text-right', column.key === 'payment' && 'z-[7] sm:left-10')}>
                {column.key === 'payment' ? `Total of ${plural(totals.count, 'payment')}` : column.total?.(totals)}
              </TableCell>
            ))}
            <TableCell className={cn(FOOT, 'right-0 z-[7]')} />
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}

function Fact({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn('min-w-0', wide && 'col-span-2')}>
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="break-words tabular-nums">{children}</dd>
    </div>
  );
}

/** The register on a phone: a card for each payment, with everything the default columns say. */
export function RegisterCards({ rows, context, selected, onToggle, menu }: RegisterListProps) {
  return (
    <ul className="divide-y sm:hidden">
      {rows.map((row) => {
        const holders = holdersOf(row, context.personName);
        return (
          <li key={row.id} className={cn('px-4 py-3', selected.has(row.id) && 'bg-muted')}>
            <div className="flex items-start gap-3">
              <Checkbox className="mt-1" aria-label={`Select ${row.title}`} checked={selected.has(row.id)} onCheckedChange={() => onToggle(row.id)} />
              <Link href={paymentHref(row.id)} className="min-w-0 flex-1 break-words text-sm font-semibold">{row.title}</Link>
              {menu(row)}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 pl-7 text-xs">
              <RowStatus row={row} steps={context.steps} />
              <TimingText row={row} today={context.today} />
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 pl-7 text-[13px]">
              <Fact label="Vendor" wide>{row.vendorName || '—'}</Fact>
              <Fact label="Bill amount"><BillAmount row={row} /></Fact>
              <Fact label="Outstanding">{currency(rowOutstanding(row))}</Fact>
              <Fact label="Due date">{formatDay(row.dueDate)}</Fact>
              <Fact label="With">{holders || '—'}</Fact>
              {requestNoOf(row) && <Fact label="Request no." wide><RequestNo payment={row} access={context.access} /></Fact>}
            </dl>
          </li>
        );
      })}
    </ul>
  );
}
