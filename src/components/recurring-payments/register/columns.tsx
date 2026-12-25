'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { StatusBadge } from '@/components/shared/status-badge';
import { currency, type RecurringWorkflowStep } from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { cn } from '@/lib/utils';
import { ExpensePlaceBadge } from '../expenses/send-dialogs';
import { COLUMN_KEYS, type ColumnKey } from './column-keys';
import { ReceptionNo, RequestNo, VoucherNos, type ExpenseAccess } from './expense-links';
import { asStored, standingText } from './expense-place';
import { holdersOf, rowOutstanding, timingOf, type RegisterRow, type RegisterTotals } from './register-model';

export interface RegisterContext {
  today: string;
  /** A person's name from their `users` id. */
  personName: (id: string) => string;
  steps: RecurringWorkflowStep[];
  /** Which of the other modules' numbers are links. */
  access: ExpenseAccess;
}

export interface RegisterColumn {
  key: ColumnKey;
  label: string;
  align?: 'right';
  /** The column's field in the Settings sort registry, when the heading can sort by it. */
  sortField?: string;
  /** Takes a share of the width and wraps to two lines, instead of being as wide as its longest text. */
  width?: string;
  cell: (row: RegisterRow, context: RegisterContext) => ReactNode;
  /** What the footer shows under it, over every filtered row. */
  total?: (totals: RegisterTotals) => string;
}

const TWO_LINES = 'line-clamp-2 whitespace-normal break-words';
const dash = <span className="text-muted-foreground">—</span>;
const text = (value?: string) => (value ? <span className="block max-w-[11rem] truncate" title={value}>{value}</span> : dash);

export const paymentHref = (id: string) => `/recurring-payments/payments/${id}`;

export function TimingText({ row, today }: { row: RegisterRow; today: string }) {
  const timing = timingOf(row, today);
  if (!timing.text) return dash;
  return <span className={cn(timing.tone === 'late' && 'font-medium text-rose-700', timing.tone === 'soon' && 'text-amber-700')}>{timing.text}</span>;
}

/** Its status, or once there is a request, how far that has got. */
export function RowStatus({ row, steps }: { row: RegisterRow; steps: RecurringWorkflowStep[] }) {
  if (!row.expense?.requestNo || row.place === 'closed') return <StatusBadge status={row.status} />;
  return <ExpensePlaceBadge payment={asStored(row)} steps={steps} />;
}

const variancePercent = (row: RegisterRow) => Number(row.variancePercent || 0);
const varianceText = (row: RegisterRow) => `${variancePercent(row) > 0 ? '+' : ''}${variancePercent(row).toFixed(1)}%`;

/** The bill, marked where the amount is far from the usual one; the expected amount until it comes. */
export function BillAmount({ row }: { row: RegisterRow }) {
  if (!row.billAmount)
    return <span className="text-muted-foreground" title="Expected amount: no bill has come in yet"><span className="text-[11px]">est.</span> {currency(row.expectedAmount)}</span>;
  if (!row.varianceWarning) return <>{currency(row.billAmount)}</>;
  const note = `${varianceText(row)} against the usual amount`;
  return (
    <span className="inline-flex items-center gap-1 text-amber-700" title={note}>
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" role="img" aria-label={note} />
      {currency(row.billAmount)}
    </span>
  );
}

const COLUMNS: Record<ColumnKey, Omit<RegisterColumn, 'key'>> = {
  payment: {
    label: 'Payment', sortField: 'title', width: 'w-[29%]',
    cell: (row) => <Link href={paymentHref(row.id)} title={row.title} className={cn(TWO_LINES, 'font-medium hover:underline')}>{row.title}</Link>,
  },
  vendor: {
    label: 'Vendor', sortField: 'vendorName', width: 'w-[18%]',
    cell: (row) => (row.vendorName ? <span className={TWO_LINES} title={row.vendorName}>{row.vendorName}</span> : dash),
  },
  category: { label: 'Category', sortField: 'category', cell: (row) => text(row.category) },
  project: { label: 'Project', sortField: 'projectName', cell: (row) => text(row.projectName) },
  department: { label: 'Department', cell: (row) => text(row.department) },
  period: {
    label: 'Billing period', sortField: 'billingPeriodStart',
    cell: (row) => (row.billingPeriodStart ? `${formatDay(row.billingPeriodStart)} – ${formatDay(row.billingPeriodEnd)}` : dash),
  },
  dueDate: { label: 'Due date', sortField: 'dueDate', cell: (row) => formatDay(row.dueDate) },
  status: { label: 'Status', sortField: 'status', cell: (row, { steps }) => <RowStatus row={row} steps={steps} /> },
  timing: { label: 'Timing', cell: (row, { today }) => <TimingText row={row} today={today} /> },
  stage: { label: 'Stage', cell: (row, { steps }) => text(standingText(row, row.place, steps)) },
  billNumber: { label: 'Bill number', cell: (row) => text(row.billNumber) },
  expected: { label: 'Expected', align: 'right', sortField: 'expectedAmount', cell: (row) => currency(row.expectedAmount), total: (totals) => currency(totals.expected) },
  bill: { label: 'Bill amount', align: 'right', sortField: 'billAmount', cell: (row) => <BillAmount row={row} />, total: (totals) => currency(totals.value) },
  variance: { label: 'Variance', align: 'right', cell: (row) => (row.billAmount ? varianceText(row) : dash) },
  paid: { label: 'Paid', align: 'right', cell: (row) => currency(row.paidAmount || 0), total: (totals) => currency(totals.paid) },
  outstanding: { label: 'Outstanding', align: 'right', cell: (row) => currency(rowOutstanding(row)), total: (totals) => currency(totals.outstanding) },
  with: {
    label: 'With', width: 'w-[13%]',
    cell: (row, { personName }) => {
      const holders = holdersOf(row, personName);
      return holders ? <span className={cn(TWO_LINES, holders === 'Nobody' && 'font-medium text-rose-700')} title={holders}>{holders}</span> : dash;
    },
  },
  requestNo: { label: 'Request no.', cell: (row, { access }) => <RequestNo payment={row} access={access} /> },
  receptionNo: { label: 'Reception no.', cell: (row, { access }) => <ReceptionNo payment={row} access={access} /> },
  voucher: { label: 'Voucher', cell: (row, { access }) => <VoucherNos payment={row} access={access} /> },
  owner: { label: 'Owner', cell: (row, { personName }) => text(row.assignedTo ? personName(row.assignedTo) : 'Unassigned') },
  source: { label: 'Source', cell: (row) => sourceOf(row) },
};

export const sourceOf = (row: Pick<RegisterRow, 'sourceType' | 'masterId'>) => row.sourceType || (row.masterId ? 'Recurring' : 'Manual');

export const REGISTER_COLUMNS: RegisterColumn[] = COLUMN_KEYS.map((key) => ({ key, ...COLUMNS[key] }));
