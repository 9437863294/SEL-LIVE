'use client';

/** The two lists of a step page: what waits for me here, and what I have done here. */

import { MoreHorizontal } from 'lucide-react';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { currency, obligationAmountOf, type PaymentObligation, type RecurringWorkflowStep } from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { cn } from '@/lib/utils';
import { RP_PIN_END, RP_PIN_END_HEAD, RP_PIN_START, RP_PIN_START_HEAD } from '../rp-ui';
import { DeadlineValue, FLEX_CELL, PageCheckbox, RowCheckbox, TimingBadge, VarianceValue } from './cells';
import type { ApprovalSelection } from './selection-bar';
import { primaryActionOf } from './step-action';
import { formatMoment, whereNow, type Decision } from './stage-format';

/**
 * Statuses a payment can sit at a step under without being ordinary work: worth a column of its own.
 * "Payment Failed" and "Partially Paid" are left from when payments were recorded here.
 */
export const HELD_STATUSES = ['On Hold', 'Disputed', 'Payment Failed', 'Partially Paid', 'Returned for Correction'];

const titleButton = 'line-clamp-2 w-full whitespace-normal text-left font-medium leading-snug hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function RowActions({ payment, stage, onOpen, selection, wide = false }: { payment: PaymentObligation; stage: RecurringWorkflowStep; onOpen: (payment: PaymentObligation, action: string | null) => void; selection: ApprovalSelection; wide?: boolean }) {
  const primary = primaryActionOf(stage);
  const others = stage.actions.filter((action) => action !== primary);
  return (
    <span className={cn('inline-flex items-center gap-1', wide && 'w-full')}>
      <Button type="button" size="sm" className={wide ? 'flex-1' : undefined} onClick={() => onOpen(payment, primary)}>{primary ?? 'Open'}</Button>
      {(others.length > 0 || selection.canDelegate) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="icon" variant={wide ? 'outline' : 'ghost'} className={wide ? 'h-11 w-11 !flex-none' : 'h-8 w-8'} aria-label={`More actions for ${payment.title}`}>
              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {others.map((action) => <DropdownMenuItem key={action} onSelect={() => onOpen(payment, action)}>{action}</DropdownMenuItem>)}
            {others.length > 0 && selection.canDelegate && <DropdownMenuSeparator />}
            {selection.canDelegate && <DropdownMenuItem onSelect={() => selection.delegate(payment)}>Delegate to someone else</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </span>
  );
}

export function StepQueueList({ rows, stage, today, now, selection, onOpen }: { rows: PaymentObligation[]; stage: RecurringWorkflowStep; today: string; now: number; selection: ApprovalSelection; onOpen: (payment: PaymentObligation, action: string | null) => void }) {
  const showState = rows.some((payment) => HELD_STATUSES.includes(payment.status));
  const { selectable, ids, setIds } = selection;
  const cards: Array<ListColumn<PaymentObligation>> = [
    { header: 'Payment', mobile: 'title', cell: (payment) => <button type="button" className={titleButton} onClick={() => onOpen(payment, null)}>{payment.title}</button> },
    { header: 'Timing', mobile: 'aside', cell: (payment) => <TimingBadge payment={payment} today={today} /> },
    { header: 'Vendor', cell: (payment) => payment.vendorName },
    { header: 'Amount', align: 'right', cell: (payment) => <span className="font-semibold tabular-nums">{currency(obligationAmountOf(payment))}</span> },
    { header: 'Due', cell: (payment) => formatDay(payment.dueDate) },
    { header: 'Step deadline', align: 'right', cell: (payment) => <DeadlineValue payment={payment} now={now} /> },
    { header: 'Variance', cell: (payment) => <VarianceValue payment={payment} /> },
    ...(showState ? [{ header: 'State', align: 'right' as const, cell: (payment: PaymentObligation) => <StatusBadge status={payment.status} /> }] : []),
    ...(selectable ? [{ header: 'Select', cell: (payment: PaymentObligation) => <RowCheckbox payment={payment} selected={ids} onChange={setIds} /> }] : []),
    { header: 'Actions', mobile: 'footer', cell: (payment) => <RowActions payment={payment} stage={stage} onOpen={onOpen} selection={selection} wide /> },
  ];

  return (
    <>
      <div className="p-3 sm:hidden"><DataList rows={rows} columns={cards} cardsOnly /></div>
      <div className="hidden sm:block">
        <Table className={showState ? 'min-w-[68rem]' : 'min-w-[60rem]'}>
          <TableHeader>
            <TableRow>
              {selectable && <TableHead className="w-10"><PageCheckbox ids={rows.map((payment) => payment.id)} selected={ids} onChange={setIds} /></TableHead>}
              <TableHead className={cn('w-[28%]', RP_PIN_START_HEAD)}>Payment</TableHead>
              <TableHead className="w-[20%]">Vendor</TableHead>
              <TableHead>Due</TableHead>
              <TableHead>Timing</TableHead>
              {showState && <TableHead>State</TableHead>}
              <TableHead className="text-right">Amount</TableHead>
              <TableHead className="text-right">Variance</TableHead>
              <TableHead>Step deadline</TableHead>
              <TableHead className={RP_PIN_END_HEAD}>Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((payment) => (
              <TableRow key={payment.id} className="cursor-pointer" data-state={ids.has(payment.id) ? 'selected' : undefined} onClick={() => onOpen(payment, null)}>
                {selectable && <TableCell onClick={(event) => event.stopPropagation()}><RowCheckbox payment={payment} selected={ids} onChange={setIds} /></TableCell>}
                <TableCell className={cn(FLEX_CELL, RP_PIN_START)}>
                  <button type="button" className={titleButton} title={payment.title} onClick={(event) => { event.stopPropagation(); onOpen(payment, null); }}>{payment.title}</button>
                </TableCell>
                <TableCell className={FLEX_CELL} title={payment.vendorName}>{payment.vendorName}</TableCell>
                <TableCell className="whitespace-nowrap">{formatDay(payment.dueDate)}</TableCell>
                <TableCell className="whitespace-nowrap"><TimingBadge payment={payment} today={today} /></TableCell>
                {showState && <TableCell className="whitespace-nowrap"><StatusBadge status={payment.status} /></TableCell>}
                <TableCell className="whitespace-nowrap text-right tabular-nums">{currency(obligationAmountOf(payment))}</TableCell>
                <TableCell className="whitespace-nowrap text-right"><VarianceValue payment={payment} /></TableCell>
                <TableCell className="whitespace-nowrap"><DeadlineValue payment={payment} now={now} /></TableCell>
                {/* Stops here: a click on the menu, though drawn elsewhere, still bubbles to the row,
                    which reopened the payment with no action chosen. */}
                <TableCell className={RP_PIN_END} onClick={(event) => event.stopPropagation()}>
                  <RowActions payment={payment} stage={stage} onOpen={onOpen} selection={selection} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

/** One row per action I took at this step, newest first. */
export function StepDoneList({ rows, onOpen }: { rows: Decision[]; onOpen: (payment: PaymentObligation) => void }) {
  const cards: Array<ListColumn<Decision>> = [
    { header: 'Payment', mobile: 'title', cell: ({ payment }) => <button type="button" className={titleButton} onClick={() => onOpen(payment)}>{payment.title}</button> },
    { header: 'Action', mobile: 'aside', cell: ({ entry }) => <span className="text-xs font-medium">{entry.action}</span> },
    { header: 'Vendor', cell: ({ payment }) => payment.vendorName },
    { header: 'Amount', align: 'right', cell: ({ payment }) => <span className="tabular-nums">{currency(obligationAmountOf(payment))}</span> },
    { header: 'Date', cell: ({ day }) => formatDay(day) },
    { header: 'Now at', align: 'right', cell: ({ payment }) => whereNow(payment) },
    { header: 'Comment', cell: ({ entry }) => entry.comment || '—' },
  ];
  return (
    <>
      <div className="p-3 sm:hidden"><DataList rows={rows} columns={cards} cardsOnly /></div>
      <div className="hidden sm:block">
        <Table className="min-w-[56rem]">
          <TableHeader>
            <TableRow>
              <TableHead className={cn('w-[24%]', RP_PIN_START_HEAD)}>Payment</TableHead>
              <TableHead className="w-[16%]">Vendor</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Date</TableHead>
              <TableHead className="w-[24%]">Comment</TableHead>
              <TableHead className="w-[14%]">Now at</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ id, payment, entry, day }) => (
              <TableRow key={id} className="cursor-pointer" onClick={() => onOpen(payment)}>
                <TableCell className={cn(FLEX_CELL, RP_PIN_START)}>
                  <button type="button" className={titleButton} title={payment.title} onClick={(event) => { event.stopPropagation(); onOpen(payment); }}>{payment.title}</button>
                </TableCell>
                <TableCell className={FLEX_CELL} title={payment.vendorName}>{payment.vendorName}</TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">{currency(obligationAmountOf(payment))}</TableCell>
                <TableCell className="whitespace-nowrap">{entry.action}</TableCell>
                <TableCell className="whitespace-nowrap" title={formatMoment(entry.timestamp)}>{formatDay(day)}</TableCell>
                <TableCell className={FLEX_CELL} title={entry.comment || undefined}>{entry.comment || '—'}</TableCell>
                <TableCell className={FLEX_CELL} title={whereNow(payment)}>{whereNow(payment)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
