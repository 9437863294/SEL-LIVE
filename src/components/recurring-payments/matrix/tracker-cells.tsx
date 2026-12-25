'use client';

/** The pieces of the Payment Tracker: how a state looks, a month's cell, and the list a cell opens. */

import { useMemo, type MouseEvent } from 'react';
import Link from 'next/link';
import { PopoverAnchor } from '@radix-ui/react-popover';
import { AlertTriangle, Ban, CalendarClock, CheckCircle2, CircleDot, Clock3, FileClock, Hourglass, SearchX, type LucideIcon } from 'lucide-react';
import { Popover, PopoverContent } from '@/components/ui/popover';
import { currency, isOpenObligation, type PaymentObligation } from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { TRACKER_STATE_ORDER, TRACKER_STATE_TEXT, type TrackerCell, type TrackerItem, type TrackerRow, type TrackerState, type TrackerTotals } from '@/lib/recurring-payments-budgets';
import { cn } from '@/lib/utils';
import { FIGURE_TEXT, shortFigure } from './month-table';

/** Each state has its own icon and word; the soft colour only repeats them. */
const LOOK: Record<TrackerState, { icon: LucideIcon; tone: string }> = {
  paid: { icon: CheckCircle2, tone: 'border-transparent bg-emerald-50 text-emerald-800' },
  'paid-late': { icon: Clock3, tone: 'border-transparent bg-lime-50 text-lime-800' },
  'part-paid': { icon: CircleDot, tone: 'border-transparent bg-sky-50 text-sky-800' },
  'in-progress': { icon: Hourglass, tone: 'border-transparent bg-violet-50 text-violet-800' },
  waiting: { icon: FileClock, tone: 'border-transparent bg-amber-50 text-amber-800' },
  overdue: { icon: AlertTriangle, tone: 'border-transparent bg-rose-100 text-rose-800 font-semibold' },
  planned: { icon: CalendarClock, tone: 'border-dashed border-slate-300 text-muted-foreground' },
  missing: { icon: SearchX, tone: 'border-dashed border-orange-200 bg-orange-50 text-orange-800 font-semibold' },
  cancelled: { icon: Ban, tone: 'border-transparent bg-muted text-muted-foreground' },
};

export function TrackerStatePill({ state, className }: { state: TrackerState; className?: string }) {
  const { icon: Icon, tone } = LOOK[state];
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] leading-tight', tone, className)}>
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      {TRACKER_STATE_TEXT[state].label}
    </span>
  );
}

/** What each state means, with how many cycles of the rows on screen are in it. */
export function TrackerLegend({ totals }: { totals: TrackerTotals }) {
  return (
    <ul aria-label="States" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
      {[...TRACKER_STATE_ORDER].reverse().sort((a, b) => Number(a === 'cancelled') - Number(b === 'cancelled')).map((state) => (
        <li key={state} className="inline-flex items-center gap-1" title={TRACKER_STATE_TEXT[state].meaning}>
          <TrackerStatePill state={state} />
          <span className="tabular-nums">{totals.states[state].count}</span>
        </li>
      ))}
    </ul>
  );
}

const amountText = (state: TrackerState, amount: number) => (state === 'cancelled' ? '' : amount ? shortFigure(amount) : '—');

const itemLink = (item: TrackerItem) => (item.payment ? `/recurring-payments/payments/${item.payment.id}` : `/recurring-payments/masters/${item.cycle?.masterId}`);

/** Where a payment is, in the register's words. */
export type StepOf = (payment?: PaymentObligation) => string;

/** The step an unpaid payment is at, or how far its request has got; blank for one paid or not raised. */
export const whereNow = (item: TrackerItem, stepOf: StepOf) => (item.payment && isOpenObligation(item.payment) ? stepOf(item.payment) : '');

export interface OpenCell {
  row: TrackerRow;
  monthLabel: string;
  cell: TrackerCell;
  anchor: HTMLElement;
}

/** One month of one row. A single payment opens straight away; anything else lists what is behind it. */
export function TrackerMonthCell({ row, cell, monthLabel, stepOf, onOpen }: { row: TrackerRow; cell: TrackerCell; monthLabel: string; stepOf: StepOf; onOpen: (open: OpenCell) => void }) {
  const { icon: Icon, tone } = LOOK[cell.state];
  const { short, label } = TRACKER_STATE_TEXT[cell.state];
  const [only] = cell.items;
  const several = cell.items.length > 1;
  const amount = amountText(cell.state, cell.amount);
  const about = [
    `${row.title}, ${monthLabel}: ${label}`,
    cell.state === 'cancelled' ? '' : cell.amount ? currency(cell.amount) : 'no amount set',
    several ? `${cell.items.length} cycles` : `due ${formatDay(only.dueDate)}`,
    several ? '' : whereNow(only, stepOf),
  ].filter(Boolean).join(', ');
  const className = cn(
    'block w-full rounded border px-0.5 py-0.5 text-left outline-none transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring',
    tone,
  );
  const face = (
    <>
      {/* The amount has the first line to itself, so it is never cut: the figure is what is read. */}
      <span className={cn(FIGURE_TEXT, 'block min-h-4 text-right leading-4 print:min-h-0 print:leading-tight')}>{amount}</span>
      <span className="flex items-center gap-px text-[10px] leading-3 tracking-tight print:text-[5.5pt] print:leading-tight">
        {several
          ? <span className="shrink-0 rounded-sm bg-foreground px-0.5 text-[9px] font-bold leading-3 text-background print:text-[5.5pt]">{cell.items.length}</span>
          : <Icon className="h-2.5 w-2.5 shrink-0 print:h-2 print:w-2" aria-hidden="true" />}
        <span className="min-w-0 truncate">{short}</span>
      </span>
    </>
  );
  if (!several && only.payment) return <Link prefetch={false} href={itemLink(only)} title={about} aria-label={about} className={className}>{face}</Link>;
  return (
    <button
      type="button"
      title={about}
      aria-label={about}
      aria-haspopup="dialog"
      className={className}
      onClick={(event: MouseEvent<HTMLButtonElement>) => onOpen({ row, cell, monthLabel, anchor: event.currentTarget })}
    >
      {face}
    </button>
  );
}

const cycleNote = (item: TrackerItem) =>
  item.cycle
    ? item.cycle.missing
      ? `Should have been raised on ${formatDay(item.cycle.generationDate)}.`
      : `Will be raised on ${formatDay(item.cycle.generationDate)}.`
    : '';

/**
 * One pop-over for the whole table, attached to whichever cell was pressed. `opened` stays the last
 * cell while it closes, so it does not jump away on its way out.
 */
export function TrackerCellPopover({ opened, stepOf, open, onClose }: { opened: OpenCell; stepOf: StepOf; open: boolean; onClose: () => void }) {
  const { row, monthLabel, cell, anchor } = opened;
  const attach = useMemo(() => ({ current: anchor }), [anchor]);
  return (
    <Popover open={open} onOpenChange={(next) => !next && onClose()}>
      <PopoverAnchor virtualRef={attach} />
      <PopoverContent
        align="start"
        className="w-[min(92vw,22rem)] p-3"
        aria-label={`${row.title}, ${monthLabel}`}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          anchor.focus();
        }}
      >
        <p className="truncate text-sm font-semibold" title={row.title}>{row.title}</p>
        <p className="mb-2 text-xs text-muted-foreground">Due in {monthLabel}</p>
        <ul className="max-h-72 divide-y overflow-y-auto">
          {cell.items.map((item) => (
            <li key={item.id} className="space-y-1 py-2 text-[13px] first:pt-0 last:pb-0">
              <span className="flex items-center justify-between gap-3">
                <TrackerStatePill state={item.state} />
                <span className="font-medium tabular-nums">{item.state === 'cancelled' ? 'Not counted' : item.amount ? currency(item.amount) : 'No amount set'}</span>
              </span>
              <span className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate text-muted-foreground" title={item.cycleLabel}>Due {formatDay(item.dueDate)}</span>
                <Link className="shrink-0 font-medium underline-offset-2 hover:underline" href={itemLink(item)}>{item.payment ? 'Open payment' : 'Open master'}</Link>
              </span>
              {item.cycle && <span className="block text-xs text-muted-foreground">{cycleNote(item)}</span>}
              {whereNow(item, stepOf) && <span className="block text-xs text-muted-foreground">{whereNow(item, stepOf)}</span>}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/** The phone's view: the same rows, one month at a time. */
export function TrackerMonthList({ rows, month }: { rows: readonly TrackerRow[]; month: string }) {
  return (
    <ul className="divide-y">
      {rows.flatMap((row) => (row.cells[month]?.items ?? []).map((item) => (
        <li key={`${row.id}-${item.id}`}>
          <Link prefetch={false} href={itemLink(item)} className="block space-y-1 px-4 py-2.5 outline-none focus-visible:bg-muted">
            <span className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-sm font-medium">{row.title}</span>
              <span className="shrink-0 text-sm font-semibold tabular-nums">{item.state === 'cancelled' ? '—' : item.amount ? currency(item.amount) : 'No amount'}</span>
            </span>
            <span className="flex items-center justify-between gap-3">
              <TrackerStatePill state={item.state} />
              <span className="text-xs text-muted-foreground">Due {formatDay(item.dueDate)}</span>
            </span>
          </Link>
        </li>
      )))}
    </ul>
  );
}
