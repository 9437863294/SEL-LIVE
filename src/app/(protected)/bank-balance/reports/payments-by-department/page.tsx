'use client';

/**
 * Payments by Department — what left the bank for each department, month by month, on the day it was
 * paid. Any figure opens the payments behind it.
 *
 * The grouping is `departmentPayments` (src/lib/bank-balance-departments.ts), over the same ledger
 * entries as the dashboard and the Transaction Summary. Transfers between the company's own accounts
 * are not spending and are left out; bank charges and payments from before departments were kept have
 * no department and stay together as "Not recorded".
 */

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { endOfMonth, format, parse, startOfMonth, subMonths } from 'date-fns';
import { Building2, CalendarClock, Download, RefreshCw } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ClampedText } from '@/components/shared/clamped-text';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { FilterBar } from '@/components/shared/filter-bar';
import { InfoTip } from '@/components/shared/info-tip';
import { TableCard } from '@/components/shared/table-card';
import {
  BANK_PAGE,
  BankAccessDenied,
  BankBalanceBackground,
  BankLoadError,
  BankPageSkeleton,
  BankReportHeader,
  accountLabel,
  useBankData,
} from '@/components/bank-balance/page-kit';
import { useDepartmentNames } from '@/components/bank-balance/use-department-names';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { NO_DEPARTMENT, departmentPayments, paymentsBehind, type DepartmentPayment, type PaymentCell } from '@/lib/bank-balance-departments';
import { buildLedgers, compactInr, formatDay, formatInr } from '@/lib/bank-balance-ledger';
import { exportWorkbook } from '@/lib/report-excel';
import { requisitionHref, voucherHref } from '@/lib/requisition-progress';
import type { BankAccount, BankExpense } from '@/lib/types';
import { cn } from '@/lib/utils';

const TITLE = 'Payments by Department';
const ALL = 'all';
const DEFAULT_RANGE: RangeOption = 'fy';
const MONEY = '#,##0.00';

type RangeOption = 'month' | '3' | '6' | 'fy' | '12' | 'custom';

const RANGES: Array<{ value: RangeOption; label: string }> = [
  { value: 'month', label: 'This month' },
  { value: '3', label: 'Last 3 months' },
  { value: '6', label: 'Last 6 months' },
  { value: 'fy', label: 'This FY' },
  { value: '12', label: 'Last 12 months' },
  { value: 'custom', label: 'Custom months' },
];

type Payment = DepartmentPayment<BankAccount, BankExpense>;
type PaymentItem = Payment & { id: string };

/** The figure that was opened: a department (all of them when undefined) in one month (all when undefined). */
interface OpenFigure {
  departmentId?: string;
  month?: string;
  name: string;
}

const monthKey = (date: Date) => format(date, 'yyyy-MM');
const parseMonth = (value: string) => {
  const parsed = parse(value, 'yyyy-MM', new Date());
  return Number.isNaN(parsed.getTime()) ? null : startOfMonth(parsed);
};
const monthLabel = (key: string, pattern = 'MMM yyyy') => format(parseMonth(key) ?? new Date(), pattern);

function rangeOf(option: RangeOption, customFrom: string, customTo: string, today: Date): { from: Date; to: Date } {
  const current = startOfMonth(today);
  switch (option) {
    case 'month':
      return { from: current, to: today };
    case 'fy':
      return { from: new Date(today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1, 3, 1), to: today };
    case 'custom': {
      const a = parseMonth(customFrom) ?? current;
      const b = parseMonth(customTo) ?? current;
      return a <= b ? { from: a, to: endOfMonth(b) } : { from: b, to: endOfMonth(a) };
    }
    default:
      return { from: subMonths(current, Number(option) - 1), to: today };
  }
}

const countLabel = (count: number) => `${count.toLocaleString('en-IN')} payment${count === 1 ? '' : 's'}`;
const shareOf = (part: number, total: number) => (total > 0 ? `${((part / total) * 100).toFixed(1)}%` : '—');

/** An amount that opens the payments behind it; a dash where nothing was paid. */
function Figure({ cell, label, onOpen, className }: { cell: PaymentCell; label: string; onOpen: () => void; className?: string }) {
  if (cell.count === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${formatInr(cell.amount)}, ${label}: show ${countLabel(cell.count)}`}
      className={cn(
        'whitespace-nowrap rounded tabular-nums underline-offset-2 hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      {formatInr(cell.amount)}
    </button>
  );
}

export default function PaymentsByDepartmentPage() {
  const { toast } = useToast();
  const { can, isLoading: authLoading } = useAuthorization();
  const canView = !authLoading && can('View', 'Bank Balance.Reports');
  const canOpenVoucher = can('View', 'Bank Balance.Expenses');
  const canOpenRequisition = can('View', 'Daily Requisition.Entry Sheet');

  const { accounts, transactions, isLoading, isRefreshing, failed, loadedAt, refresh } = useBankData({ enabled: canView, transactions: true });
  const names = useDepartmentNames(canView);

  const [range, setRange] = useState<RangeOption>(DEFAULT_RANGE);
  const [customFrom, setCustomFrom] = useState(() => monthKey(subMonths(new Date(), 2)));
  const [customTo, setCustomTo] = useState(() => monthKey(new Date()));
  const [accountId, setAccountId] = useState(ALL);
  // The figure stays while the dialog closes, so its list does not empty on the way out.
  const [opened, setOpened] = useState<OpenFigure | null>(null);
  const [showing, setShowing] = useState(false);
  const show = (figure: OpenFigure) => {
    setOpened(figure);
    setShowing(true);
  };
  const [isExporting, setIsExporting] = useState(false);

  const today = useMemo(() => loadedAt ?? new Date(), [loadedAt]);
  const ledgers = useMemo(() => buildLedgers<BankAccount, BankExpense>(accounts, transactions), [accounts, transactions]);
  const report = useMemo(() => {
    const { from, to } = rangeOf(range, customFrom, customTo, today);
    const shown = [...ledgers.values()].filter((ledger) => accountId === ALL || ledger.account.id === accountId);
    return departmentPayments(shown, { from, to, today, names });
  }, [ledgers, accountId, range, customFrom, customTo, today, names]);

  const openedPayments = useMemo<PaymentItem[]>(
    () => (opened ? paymentsBehind(report.payments, opened).map((payment) => ({ ...payment, id: payment.txn.id })) : []),
    [opened, report.payments],
  );

  if (authLoading || (isLoading && canView)) return <BankPageSkeleton kpis={4} />;
  if (!canView) return <BankAccessDenied title={TITLE} what="this report" />;
  if (failed) return <BankLoadError title={TITLE} onRetry={refresh} retrying={isRefreshing} />;

  const { range: period, months, rows, total, monthTotals, datedAhead } = report;
  const currentMonth = monthKey(today);
  const periodLabel = !period
    ? 'No months up to today'
    : `${period.first === period.last ? '' : `${monthLabel(period.first)} – `}${period.last === currentMonth ? formatDay(today) : monthLabel(period.last)}`;
  const recorded = rows.filter((row) => row.departmentId !== NO_DEPARTMENT);
  const notRecorded = rows.find((row) => row.departmentId === NO_DEPARTMENT)?.total ?? { amount: 0, count: 0 };
  const largest = recorded[0];
  const account = accounts.find((a) => a.id === accountId);

  const paymentRow = (payment: Payment) => ({
    date: formatDay(payment.at),
    department: rows.find((row) => row.departmentId === payment.departmentId)?.name ?? '',
    payee: payment.txn.partyName || '',
    description: payment.txn.description || '',
    account: accountLabel(payment.account),
    mode: payment.txn.paymentMethod || '',
    voucher: payment.txn.voucherNo || '',
    reception: payment.txn.paymentRequestRefNo || '',
    amount: payment.amount,
  });

  const exportExcel = async () => {
    if (isExporting || !period || total.count === 0) return;
    setIsExporting(true);
    try {
      const pivotRow = (name: string, cells: Record<string, PaymentCell>, sum: PaymentCell) => ({
        name,
        total: sum.amount,
        ...Object.fromEntries(months.map((month) => [month, cells[month]?.amount ?? 0])),
        count: sum.count,
      });
      const money = (header: string, key: string) => ({ header, key, width: 18, numFmt: MONEY });
      await exportWorkbook(`Payments by Department ${period.first} to ${period.last}${account ? ` ${accountLabel(account)}` : ''}.xlsx`, [
        {
          name: 'By department',
          columns: [
            { header: 'Department', key: 'name', width: 32 },
            money('Total', 'total'),
            ...months.map((month) => money(monthLabel(month), month)),
            { header: 'Payments', key: 'count', width: 12 },
          ],
          rows: [...rows.map((row) => pivotRow(row.name, row.months, row.total)), pivotRow('Total', monthTotals, total)],
        },
        {
          name: 'Payments',
          columns: [
            { header: 'Date', key: 'date', width: 14 },
            { header: 'Department', key: 'department', width: 28 },
            { header: 'Payee', key: 'payee', width: 32 },
            { header: 'Description', key: 'description', width: 44 },
            { header: 'Account', key: 'account', width: 20 },
            { header: 'Mode', key: 'mode', width: 14 },
            { header: 'Voucher No.', key: 'voucher', width: 20 },
            { header: 'Reception / Ref', key: 'reception', width: 18 },
            money('Amount', 'amount'),
          ],
          rows: report.payments.map(paymentRow),
        },
      ]);
    } catch (error) {
      console.error('Error exporting payments by department:', error);
      toast({ title: 'Export failed', description: 'The workbook could not be built.', variant: 'destructive' });
    } finally {
      setIsExporting(false);
    }
  };

  const columns: Array<ListColumn<PaymentItem>> = [
    { header: 'Date', cell: (row) => <span className="whitespace-nowrap">{formatDay(row.at)}</span> },
    {
      header: 'Payee',
      mobile: 'title',
      cell: (row) => <span className="font-medium">{row.txn.partyName || (row.txn.entryKind === 'bankCharge' ? 'Bank charge' : 'Not recorded')}</span>,
    },
    { header: 'Description', mobile: 'detail', cell: (row) => <ClampedText text={row.txn.description} lines={2} /> },
    ...(opened?.departmentId === undefined
      ? [{ header: 'Department', cell: (row: PaymentItem) => paymentRow(row).department } satisfies ListColumn<PaymentItem>]
      : []),
    { header: 'Account', cell: (row) => <span className="whitespace-nowrap">{accountLabel(row.account)}</span> },
    { header: 'Mode', cell: (row) => <span className="whitespace-nowrap">{row.txn.paymentMethod || '—'}</span> },
    {
      header: 'Voucher no.',
      cell: (row) =>
        row.txn.bankPaymentId && canOpenVoucher ? (
          <Link href={voucherHref(row.txn.bankPaymentId)} className="whitespace-nowrap font-mono text-xs text-primary underline-offset-2 hover:underline">
            {row.txn.voucherNo || 'Open'}
          </Link>
        ) : (
          <span className="whitespace-nowrap font-mono text-xs">{row.txn.voucherNo || '—'}</span>
        ),
    },
    {
      header: 'Reception / Ref',
      cell: (row) =>
        row.txn.requisitionId && row.txn.paymentRequestRefNo && canOpenRequisition ? (
          <Link
            href={requisitionHref(row.txn.paymentRequestRefNo)}
            className="whitespace-nowrap font-mono text-xs text-primary underline-offset-2 hover:underline"
          >
            {row.txn.paymentRequestRefNo}
          </Link>
        ) : (
          <span className="whitespace-nowrap font-mono text-xs">{row.txn.paymentRequestRefNo || '—'}</span>
        ),
    },
    {
      header: 'Amount',
      align: 'right',
      mobile: 'aside',
      cell: (row) => <span className="whitespace-nowrap font-medium tabular-nums">{formatInr(row.amount)}</span>,
    },
  ];

  const openedTotal = openedPayments.reduce((sum, payment) => sum + payment.amount, 0);
  const notRecordedTip = (
    <InfoTip label="About “Not recorded”">
      Payments entered before a payment kept its department, and bank charges, which belong to no department. They are shown here rather
      than guessed at.
    </InfoTip>
  );

  return (
    <>
      <BankBalanceBackground tone="teal" />
      <div className={BANK_PAGE}>
        <BankReportHeader
          title={TITLE}
          icon={Building2}
          about="What was paid out of the bank for each department, on the date it was paid: a cheque counts on the date written on it. Transfers between the company's own accounts are not spending and are left out. Open any figure to see the payments behind it."
          stats={[
            { label: 'Paid', value: formatInr(total.amount), hint: periodLabel, tone: 'text-rose-700' },
            { label: 'Payments', value: total.count.toLocaleString('en-IN'), hint: account ? accountLabel(account) : 'All accounts' },
            {
              label: 'Largest department',
              value: <ClampedText text={largest?.name} lines={2} className="whitespace-normal text-[15px] leading-snug" />,
              hint: largest ? `${compactInr(largest.total.amount)}, ${shareOf(largest.total.amount, total.amount)}` : 'None recorded in this period',
            },
            {
              label: 'Department not recorded',
              value: formatInr(notRecorded.amount),
              hint: `${countLabel(notRecorded.count)}, ${shareOf(notRecorded.amount, total.amount)}`,
              tone: notRecorded.count ? 'text-amber-700' : undefined,
            },
          ]}
          actions={
            <Button variant="outline" size="sm" onClick={refresh} disabled={isRefreshing}>
              <RefreshCw className={cn('mr-2 h-4 w-4', isRefreshing && 'animate-spin')} />
              Refresh
            </Button>
          }
        />

        {datedAhead.count > 0 && (
          <p className="flex items-start gap-2 rounded-md bg-sky-50 px-3 py-2 text-sm text-sky-800">
            <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" />
            Left out until their date: {countLabel(datedAhead.count)} of {formatInr(datedAhead.amount)} dated after today.
          </p>
        )}

        <TableCard
          title="Paid by department and month"
          description={`${periodLabel}. The largest department first; months before the first payment are left out.`}
          descriptionAs="info"
          count={recorded.length}
          noun="department"
          actions={
            <Button size="sm" variant="outline" onClick={() => void exportExcel()} disabled={isExporting || total.count === 0}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              {isExporting ? 'Exporting…' : 'Export'}
            </Button>
          }
          toolbar={
            <FilterBar
              activeCount={(range !== DEFAULT_RANGE ? 1 : 0) + (accountId !== ALL ? 1 : 0)}
              onClear={() => {
                setRange(DEFAULT_RANGE);
                setAccountId(ALL);
              }}
            >
              <Select value={range} onValueChange={(value) => setRange(value as RangeOption)}>
                <SelectTrigger className="sm:w-44" aria-label="Period">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RANGES.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {range === 'custom' && (
                <>
                  <Input type="month" aria-label="From month" max={currentMonth} value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="sm:w-44" />
                  <Input type="month" aria-label="To month" max={currentMonth} value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="sm:w-44" />
                </>
              )}
              <Select value={account ? accountId : ALL} onValueChange={setAccountId}>
                <SelectTrigger className="sm:w-52" aria-label="Bank account">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All accounts</SelectItem>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {accountLabel(a)}
                      {a.status !== 'Active' ? ' (inactive)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FilterBar>
          }
        >
          {rows.length === 0 ? (
            <p className="p-10 text-center text-sm text-muted-foreground">No payments in this period.</p>
          ) : (
            <>
              {/* Phone: one card per department, with the months it was paid in. The table needs a wide screen. */}
              <div className="space-y-2.5 p-3 sm:hidden">
                {rows.map((row) => (
                  <div key={row.departmentId || 'not-recorded'} className="rounded-xl border bg-background/60 p-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-1 text-sm font-medium">
                        <span className="min-w-0 break-words">{row.name}</span>
                        {row.departmentId === NO_DEPARTMENT && notRecordedTip}
                      </span>
                      <Figure
                        cell={row.total}
                        label={row.name}
                        onOpen={() => show({ departmentId: row.departmentId, name: row.name })}
                        className="text-sm font-semibold"
                      />
                    </div>
                    {period && period.first !== period.last && (
                      <dl className="mt-2 space-y-1 border-t pt-2 text-xs">
                        {[...months].reverse().filter((month) => row.months[month].count > 0).map((month) => (
                          <div key={month} className="flex items-baseline justify-between gap-3">
                            <dt className="text-muted-foreground">{monthLabel(month)}</dt>
                            <dd>
                              <Figure
                                cell={row.months[month]}
                                label={`${row.name}, ${monthLabel(month)}`}
                                onOpen={() => show({ departmentId: row.departmentId, month, name: row.name })}
                              />
                            </dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </div>
                ))}
                <div className="flex items-baseline justify-between gap-3 rounded-xl border bg-muted/40 p-3.5 text-sm font-semibold">
                  <span>Total</span>
                  <Figure cell={total} label="all departments" onOpen={() => show({ name: 'All departments' })} />
                </div>
              </div>
              <div className="hidden sm:block">
                <Table className="w-max min-w-full">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="sticky left-0 !z-30 min-w-[200px] border-r">Department</TableHead>
                      <TableHead className="border-r text-right">Total</TableHead>
                      {months.map((month) => (
                        <TableHead key={month} className="whitespace-nowrap text-right">
                          {monthLabel(month)}
                          {month === currentMonth && <span className="font-normal text-muted-foreground"> to date</span>}
                        </TableHead>
                      ))}
                      <TableHead className="text-right">Payments</TableHead>
                      <TableHead className="text-right">Share</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row) => (
                      <TableRow key={row.departmentId || 'not-recorded'}>
                        <TableCell className="sticky left-0 z-[1] border-r bg-background font-medium">
                          <span className="flex items-center gap-1">
                            {row.name}
                            {row.departmentId === NO_DEPARTMENT && notRecordedTip}
                          </span>
                        </TableCell>
                        <TableCell className="border-r text-right">
                          <Figure
                            cell={row.total}
                            label={row.name}
                            onOpen={() => show({ departmentId: row.departmentId, name: row.name })}
                            className="font-semibold"
                          />
                        </TableCell>
                        {months.map((month) => (
                          <TableCell key={month} className="text-right">
                            <Figure
                              cell={row.months[month]}
                              label={`${row.name}, ${monthLabel(month)}`}
                              onOpen={() => show({ departmentId: row.departmentId, month, name: row.name })}
                            />
                          </TableCell>
                        ))}
                        <TableCell className="text-right tabular-nums">{row.total.count.toLocaleString('en-IN')}</TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">{shareOf(row.total.amount, total.amount)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell className="sticky left-0 z-[1] border-r bg-muted">Total</TableCell>
                      <TableCell className="border-r text-right">
                        <Figure cell={total} label="all departments" onOpen={() => show({ name: 'All departments' })} />
                      </TableCell>
                      {months.map((month) => (
                        <TableCell key={month} className="text-right">
                          <Figure
                            cell={monthTotals[month]}
                            label={monthLabel(month)}
                            onOpen={() => show({ month, name: 'All departments' })}
                          />
                        </TableCell>
                      ))}
                      <TableCell className="text-right tabular-nums">{total.count.toLocaleString('en-IN')}</TableCell>
                      <TableCell className="text-right tabular-nums">{shareOf(total.amount, total.amount)}</TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
              </div>
            </>
          )}
        </TableCard>
      </div>

      <Dialog open={showing} onOpenChange={setShowing}>
        <DialogContent size="xl" className="hr-mobile-dialog flex flex-col gap-4">
          <DialogHeader className="hr-dialog-header">
            <DialogTitle>{opened?.name ?? ''}</DialogTitle>
            <DialogDescription>
              {opened?.month ? monthLabel(opened.month, 'MMMM yyyy') : periodLabel}: {countLabel(openedPayments.length)}, {formatInr(openedTotal)}
            </DialogDescription>
          </DialogHeader>
          <div className="hr-dialog-body min-h-0 flex-1 overflow-y-auto">
            <DataList rows={openedPayments} columns={columns} dense />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
