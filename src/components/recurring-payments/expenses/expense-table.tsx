'use client';

/** The Expense Requests list: the columns each tab needs, as a table and, on a phone, as cards. */

import type { MouseEvent, ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ExternalLink, Link2, MoreHorizontal, PencilLine, Send, Unlink } from 'lucide-react';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { PaymentObligation, RecurringWorkflowStep } from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import type { StatusTone } from '@/lib/status-tone';
import { cn } from '@/lib/utils';
import { ReceptionNo, RequestNo, VoucherNos, type ExpenseAccess } from '../register/expense-links';
import { RP_PIN_END, RP_PIN_END_HEAD, RP_PIN_START, RP_PIN_START_HEAD } from '../rp-ui';
import { PageCheckbox, RowCheckbox } from '../stage/cells';
import { canUnlink, countOf, rupees, sendStateOf, type ExpenseRow, type ExpenseTab, type SendState } from './expense-rows';
import { ExpensePlaceBadge } from './send-dialogs';

export interface ExpenseTableProps {
  tab: ExpenseTab;
  /** One page of rows. */
  rows: ExpenseRow[];
  steps: RecurringWorkflowStep[];
  autoSend: boolean;
  access: ExpenseAccess;
  /** May send, link and unlink; without it the list is read-only. */
  maySend: boolean;
  selected: ReadonlySet<string>;
  onSelect: (next: ReadonlySet<string>) => void;
  onSend: (payment: PaymentObligation) => void;
  onLink: (payment: PaymentObligation) => void;
  onUnlink: (payment: PaymentObligation) => void;
}

interface Column {
  header: string;
  cell: (row: ExpenseRow) => ReactNode;
  /** Text for the cell's `title`, when it may be cut. */
  title?: (row: ExpenseRow) => string | undefined;
  /** A share of the width, for a name that takes what is left and is cut there. */
  width?: string;
  right?: boolean;
  aside?: boolean;
}

const paymentHref = (id: string) => `/recurring-payments/payments/${id}`;

const STATE_TONE: Record<SendState, StatusTone> = { ready: 'info', held: 'warning', check: 'warning' };

/** A value that needs looking at: an icon and words with it, never the colour alone. */
function Flagged({ tone, reason, children }: { tone: 'rose' | 'amber'; reason: string; children: ReactNode }) {
  return (
    <span className={cn('inline-flex items-center gap-1 font-medium', tone === 'rose' ? 'text-rose-700' : 'text-amber-800')} title={reason}>
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {children}
      <span className="sr-only"> ({reason})</span>
    </span>
  );
}

function Since({ row }: { row: ExpenseRow }) {
  if (row.days === null) return <span className="text-muted-foreground">Not recorded</span>;
  const text = row.days === 0 ? 'Today' : countOf(row.days, 'day');
  return row.slow ? <Flagged tone="amber" reason={`Waiting since ${formatDay(row.since)}`}>{text}</Flagged> : <span title={`Since ${formatDay(row.since)}`}>{text}</span>;
}

const Due = ({ row }: { row: ExpenseRow }) => {
  const day = formatDay(row.payment.dueDate);
  return row.overdue ? <Flagged tone="rose" reason="Overdue">{day}</Flagged> : <>{day}</>;
};

function columnsOf({ tab, steps, autoSend, access }: Pick<ExpenseTableProps, 'tab' | 'steps' | 'autoSend' | 'access'>): Column[] {
  const vendor: Column = { header: 'Vendor', width: 'w-[14%]', cell: ({ payment }) => payment.vendorName || '—', title: ({ payment }) => payment.vendorName };
  const amount: Column = { header: 'Amount', right: true, cell: (row) => rupees(row.amount) };
  const request: Column = { header: 'Request no.', cell: ({ payment }) => <RequestNo payment={payment} access={access} /> };
  const reception: Column = { header: 'Reception no.', cell: ({ payment }) => <ReceptionNo payment={payment} access={access} /> };
  const place: Column = { header: 'Where it is', aside: true, cell: ({ payment }) => <ExpensePlaceBadge payment={payment} steps={steps} /> };
  const since: Column = { header: 'Since', cell: (row) => <Since row={row} /> };
  const paid: Column = { header: 'Paid', right: true, cell: (row) => (row.paid > 0 ? rupees(row.paid) : '—') };
  const due: Column = { header: 'Due', cell: (row) => <Due row={row} /> };
  if (tab === 'to-send') {
    const stateOf = (row: ExpenseRow) => sendStateOf(row.payment, steps, autoSend);
    return [
      vendor,
      amount,
      { header: 'State', aside: true, cell: (row) => { const { state, label } = stateOf(row); return <StatusBadge tone={STATE_TONE[state]}>{label}</StatusBadge>; } },
      { header: 'What it waits for', width: 'w-[27%]', cell: (row) => <span className="line-clamp-2 whitespace-normal leading-snug">{stateOf(row).note}</span>, title: (row) => stateOf(row).note },
      since,
      due,
    ];
  }
  if (tab === 'cancelled') {
    const reason = ({ payment }: ExpenseRow) => payment.expense?.problem || 'Not recorded';
    return [vendor, amount, request, { header: 'Why it came back', width: 'w-[27%]', cell: (row) => <span className="line-clamp-2 whitespace-normal leading-snug">{reason(row)}</span>, title: reason }, since, due];
  }
  if (tab === 'paid') {
    return [vendor, amount, paid, { header: 'Paid on', cell: (row) => formatDay(row.paidOn) }, place, request, reception, { header: 'Voucher', cell: ({ payment }) => <VoucherNos payment={payment} access={access} /> }];
  }
  // "Since" is how long one has waited where it is; in a list of paid and unpaid together it says little.
  return tab === 'all' ? [vendor, amount, request, reception, place, paid, due] : [vendor, amount, request, reception, place, since, paid, due];
}

function RowActions({ row, maySend, onSend, onLink, onUnlink, wide = false }: Pick<ExpenseTableProps, 'maySend' | 'onSend' | 'onLink' | 'onUnlink'> & { row: ExpenseRow; wide?: boolean }) {
  const { payment, place } = row;
  const waiting = maySend && (place === 'to-send' || place === 'cancelled');
  // A cancelled request can be received again there, so while it exists the payment stays with it:
  // following another one instead could have both paid. Without a reception number it is gone.
  const linkable = waiting && (place === 'to-send' || !payment.expense?.receptionNo);
  const unlinkable = maySend && canUnlink(payment);
  // In the table the row and its title already open the payment; a card has only its buttons.
  const open = wide && (
    <Button asChild size="sm" variant="outline" className="h-11 flex-1">
      <Link href={paymentHref(payment.id)} aria-label={`Open ${payment.title}`}>Open payment</Link>
    </Button>
  );
  if (wide && !waiting && !unlinkable) return open;
  return (
    <span className={cn('inline-flex items-center gap-1', wide && 'w-full')}>
      {waiting ? (
        <Button type="button" size="sm" className={wide ? 'h-11 flex-1' : undefined} onClick={() => onSend(payment)} aria-label={`${place === 'cancelled' ? 'Correct and send again' : 'Send'}: ${payment.title}`}>
          {place === 'cancelled' ? 'Correct' : 'Send'}
        </Button>
      ) : open}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" size="icon" variant={wide ? 'outline' : 'ghost'} className={wide ? 'h-11 w-11 !flex-none' : 'h-8 w-8'} aria-label={`More actions for ${payment.title}`}>
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {waiting && (
            <DropdownMenuItem onSelect={() => onSend(payment)}>
              {place === 'cancelled' ? <PencilLine className="mr-2 h-4 w-4" aria-hidden="true" /> : <Send className="mr-2 h-4 w-4" aria-hidden="true" />}
              {place === 'cancelled' ? 'Correct details and send again' : 'Send to Expenses'}
            </DropdownMenuItem>
          )}
          {linkable && (
            <DropdownMenuItem onSelect={() => onLink(payment)}>
              <Link2 className="mr-2 h-4 w-4" aria-hidden="true" />
              Link a request
            </DropdownMenuItem>
          )}
          {unlinkable && (
            <DropdownMenuItem onSelect={() => onUnlink(payment)}>
              <Unlink className="mr-2 h-4 w-4" aria-hidden="true" />
              Unlink the request
            </DropdownMenuItem>
          )}
          <DropdownMenuItem asChild>
            <Link href={paymentHref(payment.id)}>
              <ExternalLink className="mr-2 h-4 w-4" aria-hidden="true" />
              Open payment
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

/** A click on the row itself: React bubbles clicks out of the menu's portal too, and a link or button has its own. */
function isRowClick(event: MouseEvent<HTMLElement>) {
  const target = event.target as HTMLElement;
  return event.currentTarget.contains(target) && !target.closest('a, button, [data-row-control]') && !window.getSelection()?.toString();
}

export function ExpenseTable(props: ExpenseTableProps) {
  const { tab, rows, maySend, selected, onSelect } = props;
  const router = useRouter();
  const columns = columnsOf(props);
  const selectable = maySend && tab === 'to-send';
  const title = (row: ExpenseRow) => (
    <Link href={paymentHref(row.id)} className="line-clamp-2 whitespace-normal font-medium leading-snug hover:underline" title={row.payment.title}>{row.payment.title}</Link>
  );
  const cards: Array<ListColumn<ExpenseRow>> = [
    { header: 'Payment', mobile: 'title', cell: title },
    ...columns.map((column, index) => ({
      header: column.header,
      cell: column.cell,
      align: index % 2 ? ('right' as const) : undefined,
      mobile: column.aside ? ('aside' as const) : ('detail' as const),
    })),
    ...(selectable ? [{ header: 'Select', cell: (row: ExpenseRow) => <RowCheckbox payment={row.payment} selected={selected} onChange={onSelect} /> }] : []),
    { header: 'Actions', mobile: 'footer', cell: (row) => <RowActions {...props} row={row} wide /> },
  ];

  return (
    <>
      <div className="p-3 sm:hidden"><DataList rows={rows} columns={cards} cardsOnly /></div>
      <div className="hidden sm:block">
        <Table className={columns.length > 6 ? 'min-w-[66rem]' : 'min-w-[60rem]'}>
          <TableHeader>
            <TableRow>
              {selectable && <TableHead className="w-10"><PageCheckbox ids={rows.map((row) => row.id)} selected={selected} onChange={onSelect} /></TableHead>}
              <TableHead className={cn('w-[20%]', RP_PIN_START_HEAD)}>Payment</TableHead>
              {columns.map((column) => <TableHead key={column.header} className={cn('px-2', column.width, column.right && 'text-right')}>{column.header}</TableHead>)}
              <TableHead className={cn(RP_PIN_END_HEAD, 'px-2')}><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id} className="cursor-pointer" data-state={selected.has(row.id) ? 'selected' : undefined} onClick={(event) => { if (isRowClick(event)) router.push(paymentHref(row.id)); }}>
                {selectable && <TableCell data-row-control=""><RowCheckbox payment={row.payment} selected={selected} onChange={onSelect} /></TableCell>}
                <TableCell className={cn('min-w-[11rem] max-w-0', RP_PIN_START)}>{title(row)}</TableCell>
                {columns.map((column) => (
                  <TableCell key={column.header} title={column.title?.(row)} className={cn('px-2', column.width ? 'min-w-[7rem] max-w-0 truncate' : 'whitespace-nowrap', column.right && 'text-right tabular-nums')}>
                    {column.cell(row)}
                  </TableCell>
                ))}
                <TableCell data-row-control="" className={cn(RP_PIN_END, 'px-2')}><RowActions {...props} row={row} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
