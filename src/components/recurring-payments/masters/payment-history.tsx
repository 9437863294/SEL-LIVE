'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { chartChrome } from '@/components/ui/chart';
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { currency, isOpenObligation, outstandingAmountOf, type PaymentObligation } from '@/lib/recurring-payments';
import { daysOverdue, daysPaidLate, formatDay, inrShort, isVoided } from '@/lib/recurring-payments-analytics';
import { cn } from '@/lib/utils';
import { RP_PIN_START, RP_PIN_START_HEAD, rpAxis, RpEmpty, rpMoneyTick, RpTooltipBox, useRpSeries } from '../rp-ui';
import { countOf } from './master-utils';

export interface BilledPayment {
  payment: PaymentObligation;
  /** What the cycle is called: "Dec 2026", or its dates. */
  cycle: string;
  bill: number | null;
  /** Percentage difference from the bill before it; null for the first bill and for one not received. */
  change: number | null;
  changeAmount: number | null;
}

/** The part of a payment's title after the master's own name is its cycle's label. */
export function cycleName(payment: PaymentObligation): string {
  const at = payment.title.lastIndexOf(' — ');
  return at >= 0 ? payment.title.slice(at + 3) : `${formatDay(payment.billingPeriodStart)} to ${formatDay(payment.billingPeriodEnd)}`;
}

/**
 * A master's payments, newest first, each bill compared with the bill before it. Cancelled, waived
 * and rejected payments are listed but never compared: nothing was paid on them.
 */
export function billHistory(payments: PaymentObligation[]): BilledPayment[] {
  const inOrder = [...payments].sort((a, b) => (a.billingPeriodStart || a.dueDate).localeCompare(b.billingPeriodStart || b.dueDate));
  let previous: number | null = null;
  return inOrder
    .map((payment) => {
      const bill = Number(payment.billAmount) > 0 ? Number(payment.billAmount) : null;
      const row: BilledPayment = { payment, cycle: cycleName(payment), bill, change: null, changeAmount: null };
      if (bill !== null && !isVoided(payment)) {
        if (previous !== null) {
          row.changeAmount = bill - previous;
          row.change = ((bill - previous) / previous) * 100;
        }
        previous = bill;
      }
      return row;
    })
    .reverse();
}

const signed = (value: number) => (Math.abs(value) < 0.05 ? 'No change' : `${value > 0 ? '+' : '−'}${Math.abs(value).toFixed(1)}%`);

function lateness(payment: PaymentObligation, today: string): { text: string; late: boolean } {
  const paidLate = daysPaidLate(payment);
  if (paidLate !== null && !isOpenObligation(payment)) return paidLate > 0 ? { text: String(paidLate), late: true } : { text: 'On time', late: false };
  const overdue = daysOverdue(payment, today);
  return overdue > 0 ? { text: `${overdue} so far`, late: true } : { text: '—', late: false };
}

export function PaymentHistoryTable({ rows, today }: { rows: BilledPayment[]; today: string }) {
  const router = useRouter();
  return (
    <TableCard
      title="Payments"
      description="One row for each billing cycle. Change compares a bill with the bill before it. Days late are counted from the end of the grace period."
      descriptionAs="info"
      count={rows.length}
      noun="payment"
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className={RP_PIN_START_HEAD}>Cycle</TableHead>
            <TableHead>Due</TableHead>
            <TableHead className="text-right">Expected</TableHead>
            <TableHead className="text-right">Bill</TableHead>
            <TableHead className="text-right">Change</TableHead>
            <TableHead className="text-right">Paid</TableHead>
            <TableHead className="text-right">Owed</TableHead>
            <TableHead>Paid on</TableHead>
            <TableHead className="text-right">Days late</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ payment, cycle, bill, change, changeAmount }) => {
            const late = lateness(payment, today);
            return (
              <TableRow
                key={payment.id}
                className="cursor-pointer whitespace-nowrap"
                onClick={(event) => {
                  if (!(event.target as HTMLElement).closest('a')) router.push(`/recurring-payments/payments/${payment.id}`);
                }}
              >
                <TableCell className={cn(RP_PIN_START, 'font-medium')}>
                  <Link className="text-primary hover:underline" href={`/recurring-payments/payments/${payment.id}`}>{cycle}</Link>
                </TableCell>
                <TableCell>{formatDay(payment.dueDate)}</TableCell>
                <TableCell className="text-right">{currency(payment.expectedAmount)}</TableCell>
                <TableCell className="text-right">{bill === null ? <span className="text-muted-foreground">Not received</span> : currency(bill)}</TableCell>
                <TableCell className="text-right" title={changeAmount ? `${changeAmount > 0 ? '+' : '−'}${currency(Math.abs(changeAmount))}` : undefined}>{change === null ? '—' : signed(change)}</TableCell>
                <TableCell className="text-right">{currency(payment.paidAmount)}</TableCell>
                <TableCell className="text-right">{currency(isOpenObligation(payment) ? outstandingAmountOf(payment) : 0)}</TableCell>
                <TableCell>{formatDay(payment.paymentDate)}</TableCell>
                <TableCell className={cn('text-right', late.late && 'font-medium text-rose-700')}>{late.text}</TableCell>
                <TableCell><StatusBadge status={payment.status} /></TableCell>
              </TableRow>
            );
          })}
          {!rows.length && <TableEmpty colSpan={10}>No payment has been raised from this master yet.</TableEmpty>}
        </TableBody>
      </Table>
    </TableCard>
  );
}

const CHART_BILLS = 24;

/** The last bills received, one bar each, against the amount the master expects now. */
export function BillAmountChart({ rows, expected }: { rows: BilledPayment[]; expected: number }) {
  const series = useRpSeries();
  const data = useMemo(
    () =>
      rows
        .filter((row) => row.bill !== null && !isVoided(row.payment))
        .slice(0, CHART_BILLS)
        .reverse()
        .map((row) => ({ cycle: row.cycle, bill: row.bill as number, change: row.change, due: row.payment.dueDate })),
    [rows],
  );
  if (!data.length) return <RpEmpty className="min-h-48">No bill has been received yet.</RpEmpty>;
  const bills = data.map((item) => item.bill);
  const lowest = Math.min(...bills);
  const highest = Math.max(...bills);
  const average = bills.reduce((sum, bill) => sum + bill, 0) / bills.length;
  return (
    <div className="space-y-3">
      <ResponsiveContainer width="100%" height={200}>
        <BarChart data={data} margin={{ top: 16, right: 8, bottom: 0, left: 0 }} barCategoryGap="28%">
          <CartesianGrid stroke={chartChrome.grid} strokeDasharray="3 3" vertical={false} />
          <XAxis {...rpAxis} dataKey="cycle" minTickGap={16} />
          <YAxis {...rpAxis} width={62} tickFormatter={rpMoneyTick} />
          <Tooltip
            cursor={chartChrome.cursor}
            content={({ active, payload }) => {
              const row = active ? (payload?.[0]?.payload as (typeof data)[number] | undefined) : undefined;
              if (!row) return null;
              return (
                <RpTooltipBox
                  title={row.cycle}
                  rows={[
                    { label: 'Bill', value: currency(row.bill), color: series.blue, strong: true },
                    ...(row.change === null ? [] : [{ label: 'Change', value: signed(row.change) }]),
                    { label: 'Due', value: formatDay(row.due) },
                  ]}
                />
              );
            }}
          />
          <Bar dataKey="bill" fill={series.blue} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
          {expected > 0 && (
            <ReferenceLine y={expected} ifOverflow="extendDomain" stroke={chartChrome.axis} strokeDasharray="4 4" />
          )}
        </BarChart>
      </ResponsiveContainer>
      <p className="text-xs text-muted-foreground">
        {data.length === 1 ? `One bill so far, of ${currency(bills[0])}.` : `Last ${countOf(data.length, 'bill')}: lowest ${currency(lowest)}, average ${currency(average)}, highest ${currency(highest)}.`}
        {expected > 0 && ` The dashed line is the expected ${currency(expected)}.`}
      </p>
    </div>
  );
}
