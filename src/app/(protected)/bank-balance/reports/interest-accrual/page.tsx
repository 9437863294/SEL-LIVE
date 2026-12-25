'use client';
export const dynamic = 'force-dynamic';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type { DateRange } from 'react-day-picker';
import { AlertTriangle, CalendarDays, Download, Percent, ReceiptText, RefreshCw } from 'lucide-react';
import { collection, getDocs } from 'firebase/firestore';
import {
  addDays,
  differenceInCalendarDays,
  format,
  startOfDay,
  startOfMonth,
  subMonths,
} from 'date-fns';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TableCard } from '@/components/shared/table-card';
import { FilterBar } from '@/components/shared/filter-bar';
import {
  BANK_PAGE,
  BankAccessDenied,
  BankBalanceBackground,
  BankDateRangeFilter,
  BankLoadError,
  BankPageSkeleton,
  BankReportHeader,
  accountLabel,
  useBankData,
} from '@/components/bank-balance/page-kit';
import { useToast } from '@/hooks/use-toast';
import { useAuthorization } from '@/hooks/useAuthorization';
import { db } from '@/lib/firebase';
import { cn } from '@/lib/utils';
import { getDateRangeFromPreset, type DateRangePreset } from '@/lib/date-range-presets';
import { compareInterest, enteredLabel, storedInterest, type InterestCell } from '@/lib/bank-balance-interest';
import {
  buildLedgers,
  dailyInterest,
  dailyRows,
  formatDay,
  formatInr,
  getApplicableRate,
  isCashCredit,
} from '@/lib/bank-balance-ledger';
import { exportWorkbook } from '@/lib/report-excel';
import type { MonthlyInterestData } from '@/lib/types';

type MonthRange = '6' | '12' | 'fy' | '24';

const MONTH_RANGES: Array<{ value: MonthRange; label: string }> = [
  { value: '6', label: 'Last 6 months' },
  { value: '12', label: 'Last 12 months' },
  { value: 'fy', label: 'This FY' },
  { value: '24', label: 'Last 24 months' },
];

/** One account on one day: null before the account's opening date (no figure yet). */
type DayCell = { utilised: number; rate: number; interest: number } | null;

/** `open` is false for a month the account had not started in: it is not waiting for a figure. */
type MonthCell = InterestCell & { open: boolean; diff: number | null };

/** The month's cells compared: only accounts open that month, and only those with an actual. */
const compareCells = (cells: MonthCell[]) => compareInterest(cells.filter((cell) => cell.open));

const monthKeyOf = (day: Date) => format(day, 'yyyy-MM');

const formatRate = (rate: number) => `${(Number(rate) || 0).toFixed(2)}%`;

/** Over the projection costs more than planned (rose); under it is a saving (emerald). */
const diffClass = (diff: number | null) =>
  diff === null || Math.abs(diff) < 0.005 ? 'text-muted-foreground' : diff > 0 ? 'text-rose-600' : 'text-emerald-600';

const signedInr = (value: number | null) =>
  value === null ? '—' : `${value > 0.005 ? '+' : value < -0.005 ? '−' : ''}${formatInr(Math.abs(value))}`;

export default function InterestReportPage() {
  const { toast } = useToast();
  const { can, isLoading: authLoading } = useAuthorization();

  const canView = can('View', 'Bank Balance.Reports');
  const canEnterActual = can('View', 'Bank Balance.Monthly Interest');

  const { accounts, transactions, isLoading, isRefreshing: isRefreshingBank, failed, loadedAt, refresh } = useBankData({
    enabled: !authLoading && canView,
    transactions: true,
  });

  const [interestDocs, setInterestDocs] = useState<Record<string, MonthlyInterestData>>({});
  const [isRefreshingInterest, setIsRefreshingInterest] = useState(false);
  // The actuals could not be read: said above the table, so "—" is not taken for "not entered".
  const [interestFailed, setInterestFailed] = useState(false);
  const isRefreshing = isRefreshingBank || isRefreshingInterest;
  const [tab, setTab] = useState<'monthly' | 'daily'>('monthly');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [monthRange, setMonthRange] = useState<MonthRange>('6');
  const [dailyRange, setDailyRange] = useState<DateRange | undefined>(() => getDateRangeFromPreset('thisMonth'));
  const [dailyPreset, setDailyPreset] = useState<DateRangePreset>('thisMonth');
  const [dailyAccount, setDailyAccount] = useState('all');

  const loadInterestDocs = useCallback(async () => {
    try {
      const snap = await getDocs(collection(db, 'monthlyInterest'));
      const next: Record<string, MonthlyInterestData> = {};
      snap.forEach((d) => {
        next[d.id] = d.data() as MonthlyInterestData;
      });
      setInterestDocs(next);
      setInterestFailed(false);
    } catch (error) {
      console.error('Error loading monthly interest:', error);
      setInterestFailed(true);
      toast({ title: 'Error', description: 'Failed to load the actual interest figures.', variant: 'destructive' });
    }
  }, [toast]);

  useEffect(() => {
    if (!authLoading && canView) void loadInterestDocs();
  }, [authLoading, canView, loadInterestDocs]);

  const handleRefresh = async () => {
    refresh();
    setIsRefreshingInterest(true);
    try {
      await loadInterestDocs();
    } finally {
      setIsRefreshingInterest(false);
    }
  };

  const today = useMemo(() => startOfDay(loadedAt ?? new Date()), [loadedAt]);

  const allCc = useMemo(() => accounts.filter(isCashCredit), [accounts]);
  const inactiveCount = allCc.filter((acc) => acc.status === 'Inactive').length;
  const ccAccounts = useMemo(
    () => allCc.filter((acc) => includeInactive || acc.status !== 'Inactive'),
    [allCc, includeInactive],
  );

  // The months of the Monthly tab, newest first.
  const months = useMemo(() => {
    const oldest =
      monthRange === 'fy'
        ? startOfMonth(getDateRangeFromPreset('thisFY', today).from ?? today)
        : startOfMonth(subMonths(today, Number(monthRange) - 1));
    const out: Date[] = [];
    for (let m = startOfMonth(today); m >= oldest; m = subMonths(m, 1)) out.push(m);
    return out;
  }, [monthRange, today]);

  const { dailyFrom, dailyTo } = useMemo(() => {
    const from = dailyRange?.from ? startOfDay(dailyRange.from) : startOfMonth(today);
    const to = dailyRange?.to ? startOfDay(dailyRange.to) : dailyRange?.from ? from : today;
    return { dailyFrom: from, dailyTo: to };
  }, [dailyRange, today]);

  // One span covers every figure on the page: the oldest month shown, last month (for the KPI) and
  // the daily range. Each account's ledger is walked once over it.
  const spanStart = useMemo(() => {
    const candidates = [months[months.length - 1], startOfMonth(subMonths(today, 1)), dailyFrom < today ? dailyFrom : today];
    return new Date(Math.min(...candidates.map((d) => d.getTime())));
  }, [months, today, dailyFrom]);

  const ledgers = useMemo(() => buildLedgers(allCc, transactions), [allCc, transactions]);

  const series = useMemo(() => {
    const byAccount = new Map<string, DayCell[]>();
    for (const acc of allCc) {
      const ledger = ledgers.get(acc.id);
      if (!ledger) continue;
      byAccount.set(
        acc.id,
        dailyRows(ledger, spanStart, today).map((row) => {
          if (!row.open) return null;
          const rate = getApplicableRate(acc, row.day);
          return { utilised: row.closing, rate, interest: dailyInterest(row.closing, rate) };
        }),
      );
    }
    return byAccount;
  }, [allCc, ledgers, spanStart, today]);

  // Projected interest per month per account: the sum of each day's interest.
  const projectedByMonth = useMemo(() => {
    const out: Record<string, Record<string, number>> = {};
    const keys: string[] = [];
    for (let day = spanStart; day <= today; day = addDays(day, 1)) keys.push(monthKeyOf(day));
    for (const [accountId, cells] of series) {
      cells.forEach((cell, index) => {
        if (!cell) return;
        const key = keys[index];
        out[key] ??= {};
        out[key][accountId] = (out[key][accountId] || 0) + cell.interest;
      });
    }
    return out;
  }, [series, spanStart, today]);

  const monthCell = useCallback(
    (key: string, accountId: string): MonthCell => {
      const booked = projectedByMonth[key]?.[accountId];
      const projected = booked || 0;
      const actual = storedInterest(interestDocs[key]?.[accountId]?.actual);
      return { projected, actual, open: booked !== undefined || actual !== null, diff: actual === null ? null : actual - projected };
    },
    [projectedByMonth, interestDocs],
  );

  const monthlyRows = useMemo(
    () =>
      months.map((month) => {
        const key = monthKeyOf(month);
        const cells = ccAccounts.map((acc) => monthCell(key, acc.id));
        return { key, month, cells, ...compareCells(cells) };
      }),
    [months, ccAccounts, monthCell],
  );

  const monthlyTotals = useMemo(
    () => ({
      perAccount: ccAccounts.map((_, index) => compareCells(monthlyRows.map((row) => row.cells[index]))),
      ...compareCells(monthlyRows.flatMap((row) => row.cells)),
    }),
    [ccAccounts, monthlyRows],
  );

  const kpis = useMemo(() => {
    const thisKey = monthKeyOf(today);
    const lastKey = monthKeyOf(subMonths(today, 1));
    const rates = ccAccounts.map((acc) => getApplicableRate(acc, today)).filter((rate) => rate > 0);
    return {
      projectedThisMonth: ccAccounts.reduce((sum, acc) => sum + (projectedByMonth[thisKey]?.[acc.id] || 0), 0),
      lastMonthLabel: format(subMonths(today, 1), 'MMM yyyy'),
      lastMonth: compareCells(ccAccounts.map((acc) => monthCell(lastKey, acc.id))),
      averageRate: rates.length ? rates.reduce((sum, rate) => sum + rate, 0) / rates.length : null,
      ratedAccounts: rates.length,
    };
  }, [ccAccounts, monthCell, projectedByMonth, today]);

  // The Daily tab: newest day first, never past today (there is nothing to project yet).
  const dailyAccounts = useMemo(() => {
    const picked = ccAccounts.find((acc) => acc.id === dailyAccount);
    return picked ? [picked] : ccAccounts;
  }, [ccAccounts, dailyAccount]);

  const dailyTable = useMemo(() => {
    const last = dailyTo > today ? today : dailyTo;
    const first = dailyFrom < spanStart ? spanStart : dailyFrom;
    const rows: Array<{ day: Date; cells: DayCell[]; total: number }> = [];
    for (let day = last; day >= first; day = addDays(day, -1)) {
      const index = differenceInCalendarDays(day, spanStart);
      const cells = dailyAccounts.map((acc) => series.get(acc.id)?.[index] ?? null);
      rows.push({ day, cells, total: cells.reduce((sum, cell) => sum + (cell?.interest || 0), 0) });
    }
    return {
      rows,
      perAccount: dailyAccounts.map((_, i) => rows.reduce((sum, row) => sum + (row.cells[i]?.interest || 0), 0)),
      total: rows.reduce((sum, row) => sum + row.total, 0),
    };
  }, [dailyAccounts, dailyFrom, dailyTo, series, spanStart, today]);

  if (authLoading || (isLoading && canView)) return <BankPageSkeleton kpis={4} blocks={1} />;

  if (!canView) return <BankAccessDenied title="Interest Report" what="the interest report" />;

  if (failed) return <BankLoadError title="Interest Report" onRetry={() => void handleRefresh()} retrying={isRefreshing} />;

  const thisMonthLabel = format(today, 'MMMM');
  const { lastMonth, lastMonthLabel } = kpis;

  // Both tabs as one workbook, in long form (one row per account per month / per day), so Excel can
  // re-pivot them.
  const exportExcel = async () => {
    const sheetOf = (name: string, sheetRows: Array<Record<string, unknown>>) => ({
      name,
      columns: Object.keys(sheetRows[0] || {}).map((header) => ({ header, key: header, width: Math.min(40, Math.max(12, header.length + 4)) })),
      rows: sheetRows,
    });
    const monthly = monthlyRows.flatMap((row) =>
      row.cells.map((cell, index) => ({
        Month: format(row.month, 'MMM yyyy'),
        Account: accountLabel(ccAccounts[index]),
        Projected: Number(cell.projected.toFixed(2)),
        Actual: interestFailed ? 'Not read' : cell.actual === null ? '' : cell.actual,
        Diff: cell.diff === null ? '' : Number(cell.diff.toFixed(2)),
      })),
    );
    const daily = dailyTable.rows.flatMap((row) =>
      row.cells.flatMap((cell, index) =>
        cell
          ? [
              {
                Date: formatDay(row.day),
                Account: accountLabel(dailyAccounts[index]),
                Utilised: cell.utilised,
                'Rate %': cell.rate,
                Interest: Number(cell.interest.toFixed(2)),
              },
            ]
          : [],
      ),
    );
    try {
      await exportWorkbook(`Interest Report ${monthKeyOf(today)}.xlsx`, [sheetOf('Monthly', monthly), sheetOf('Daily', daily)]);
    } catch (error) {
      console.error('Error exporting the interest report:', error);
      toast({ title: 'Export failed', description: 'The workbook could not be built.', variant: 'destructive' });
    }
  };

  return (
    <>
      <BankBalanceBackground tone="violet" />
      <div className={BANK_PAGE}>
        <BankReportHeader
          title="Interest Report"
          about={
            <>
              Projected interest is each day&apos;s closing utilisation × the rate in force that day ÷ 365, summed over the month.
              Internal transfers count toward utilisation, and a credit balance earns nothing. Actual figures are the amounts entered
              on the Monthly Interest page, compared only with the same accounts&apos; projection; the bank&apos;s own method may
              differ.
            </>
          }
          icon={Percent}
          stats={[
            {
              label: 'Projected this month',
              value: formatInr(kpis.projectedThisMonth),
              hint: `${thisMonthLabel} to date (${format(today, 'd MMM')})`,
            },
            {
              label: 'Actual last month',
              value: interestFailed || lastMonth.actual === null ? '—' : formatInr(lastMonth.actual),
              hint: interestFailed ? 'Could not be read' : `${lastMonthLabel} · ${enteredLabel(lastMonth)}`,
            },
            {
              label: 'Against projection',
              value: interestFailed ? '—' : signedInr(lastMonth.diff),
              hint:
                interestFailed || lastMonth.diff === null
                  ? `${formatInr(lastMonth.projected)} projected`
                  : `${formatInr(lastMonth.projectedOfEntered)} projected for ${lastMonth.entered === lastMonth.of ? 'the month' : `those ${lastMonth.entered}`}`,
              tone: interestFailed ? undefined : diffClass(lastMonth.diff),
            },
            {
              label: 'Average rate today',
              value: kpis.averageRate === null ? '—' : formatRate(kpis.averageRate),
              hint: kpis.ratedAccounts
                ? `Simple mean of ${kpis.ratedAccounts} account${kpis.ratedAccounts === 1 ? '' : 's'} with a rate`
                : 'No rate in force today',
            },
            {
              label: 'Cash Credit accounts',
              value: ccAccounts.length,
              hint: inactiveCount ? `${inactiveCount} inactive ${includeInactive ? 'included' : 'hidden'}` : 'All active',
            },
          ]}
          actions={
            <>
              <Button variant="outline" onClick={() => void exportExcel()} disabled={ccAccounts.length === 0}>
                <Download className="mr-2 h-4 w-4" />
                Export
              </Button>
              <Button variant="outline" onClick={() => void handleRefresh()} disabled={isRefreshing}>
                <RefreshCw className={cn('mr-2 h-4 w-4', isRefreshing && 'animate-spin')} />
                Refresh
              </Button>
              {canEnterActual && (
                <Button asChild>
                  <Link href="/bank-balance/monthly-interest">
                    <ReceiptText className="mr-2 h-4 w-4" />
                    Enter actual interest
                  </Link>
                </Button>
              )}
            </>
          }
        />

        {interestFailed && (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1">The actual interest figures could not be read, so only the projection is shown.</span>
            <Button variant="outline" size="sm" onClick={() => void handleRefresh()} disabled={isRefreshing}>
              Try again
            </Button>
          </div>
        )}

        <Tabs value={tab} onValueChange={(value) => setTab(value as 'monthly' | 'daily')} className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <TabsList>
              <TabsTrigger value="monthly">Monthly</TabsTrigger>
              <TabsTrigger value="daily">Daily</TabsTrigger>
            </TabsList>
            {inactiveCount > 0 && (
              <div className="flex items-center gap-2">
                <Switch id="include-inactive" checked={includeInactive} onCheckedChange={setIncludeInactive} />
                <Label htmlFor="include-inactive" className="text-sm font-normal">
                  Include inactive accounts
                </Label>
              </div>
            )}
          </div>

          <TabsContent value="monthly" className="mt-0">
            <TableCard
              icon={CalendarDays}
              title="Projected vs actual, by month"
              description="Diff is actual minus projected, for the accounts with an actual entered: red when the bank charged more, green when less. Entered says how many of the accounts open that month have one."
              descriptionAs="info"
              count={monthlyRows.length}
              noun="month"
              toolbar={
                <FilterBar>
                  <Select value={monthRange} onValueChange={(value) => setMonthRange(value as MonthRange)}>
                    <SelectTrigger className="sm:w-44" aria-label="Months shown">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {MONTH_RANGES.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FilterBar>
              }
            >
              {ccAccounts.length === 0 ? (
                <p className="p-10 text-center text-sm text-muted-foreground">No Cash Credit accounts to report on.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead rowSpan={2} className="left-0 !z-20 border-r align-bottom">
                        Month
                      </TableHead>
                      {ccAccounts.map((acc) => (
                        <TableHead key={acc.id} colSpan={3} className="whitespace-nowrap border-r text-center">
                          {accountLabel(acc)}
                        </TableHead>
                      ))}
                      <TableHead colSpan={4} className="text-center">
                        Total
                      </TableHead>
                    </TableRow>
                    <TableRow className="[&>th]:!top-[var(--table-head-h,2.5rem)]">
                      {[...ccAccounts.map((acc) => acc.id), 'total'].map((id, index, all) => (
                        <Fragment key={id}>
                          <TableHead className="whitespace-nowrap text-right">Projected</TableHead>
                          <TableHead className="whitespace-nowrap text-right">Actual</TableHead>
                          {index === all.length - 1 && <TableHead className="whitespace-nowrap text-right">Entered</TableHead>}
                          <TableHead className={cn('whitespace-nowrap text-right', index < all.length - 1 && 'border-r')}>
                            Diff
                          </TableHead>
                        </Fragment>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {monthlyRows.map((row) => (
                      <TableRow key={row.key}>
                        <TableCell className="sticky left-0 z-[5] whitespace-nowrap border-r bg-background font-medium">
                          {format(row.month, 'MMM yyyy')}
                          {row.key === monthKeyOf(today) && <span className="font-normal text-muted-foreground"> to date</span>}
                        </TableCell>
                        {row.cells.map((cell, index) => (
                          <Fragment key={ccAccounts[index].id}>
                            <TableCell className="whitespace-nowrap text-right tabular-nums">{formatInr(cell.projected)}</TableCell>
                            <TableCell className="whitespace-nowrap text-right tabular-nums">
                              {cell.actual === null ? <span className="text-muted-foreground">—</span> : formatInr(cell.actual)}
                            </TableCell>
                            <TableCell className={cn('whitespace-nowrap border-r text-right tabular-nums', diffClass(cell.diff))}>
                              {signedInr(cell.diff)}
                            </TableCell>
                          </Fragment>
                        ))}
                        <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums">{formatInr(row.projected)}</TableCell>
                        <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums">
                          {row.actual === null ? <span className="text-muted-foreground">—</span> : formatInr(row.actual)}
                        </TableCell>
                        <TableCell className={cn('whitespace-nowrap text-right tabular-nums', row.entered < row.of && 'text-muted-foreground')}>
                          {row.entered} of {row.of}
                        </TableCell>
                        <TableCell className={cn('whitespace-nowrap text-right font-semibold tabular-nums', diffClass(row.diff))}>
                          {signedInr(row.diff)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell className="sticky left-0 z-[5] whitespace-nowrap border-r bg-slate-50">Total</TableCell>
                      {monthlyTotals.perAccount.map((cell, index) => (
                        <Fragment key={ccAccounts[index].id}>
                          <TableCell className="whitespace-nowrap text-right tabular-nums">{formatInr(cell.projected)}</TableCell>
                          <TableCell className="whitespace-nowrap text-right tabular-nums">
                            {cell.actual === null ? '—' : formatInr(cell.actual)}
                          </TableCell>
                          <TableCell className={cn('whitespace-nowrap border-r text-right tabular-nums', diffClass(cell.diff))}>
                            {signedInr(cell.diff)}
                          </TableCell>
                        </Fragment>
                      ))}
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{formatInr(monthlyTotals.projected)}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">
                        {monthlyTotals.actual === null ? '—' : formatInr(monthlyTotals.actual)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">
                        {monthlyTotals.entered} of {monthlyTotals.of}
                      </TableCell>
                      <TableCell className={cn('whitespace-nowrap text-right tabular-nums', diffClass(monthlyTotals.diff))}>
                        {signedInr(monthlyTotals.diff)}
                      </TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
              )}
            </TableCard>
          </TabsContent>

          <TabsContent value="daily" className="mt-0">
            <TableCard
              icon={CalendarDays}
              title="Daily interest"
              description="Closing utilisation, the rate in force and that day's projected interest. Days before an account's opening date show —."
              descriptionAs="info"
              count={dailyTable.rows.length}
              noun="day"
              toolbar={
                <FilterBar
                  activeCount={(dailyPreset !== 'thisMonth' ? 1 : 0) + (dailyAccount !== 'all' ? 1 : 0)}
                  onClear={() => {
                    setDailyRange(getDateRangeFromPreset('thisMonth'));
                    setDailyPreset('thisMonth');
                    setDailyAccount('all');
                  }}
                >
                  <BankDateRangeFilter
                    range={dailyRange}
                    preset={dailyPreset}
                    onChange={(range, preset) => {
                      setDailyRange(range);
                      setDailyPreset(preset);
                    }}
                  />
                  <Select value={ccAccounts.some((acc) => acc.id === dailyAccount) ? dailyAccount : 'all'} onValueChange={setDailyAccount}>
                    <SelectTrigger className="sm:w-52" aria-label="Account">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All CC accounts</SelectItem>
                      {ccAccounts.map((acc) => (
                        <SelectItem key={acc.id} value={acc.id}>
                          {accountLabel(acc)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FilterBar>
              }
            >
              {dailyAccounts.length === 0 || dailyTable.rows.length === 0 ? (
                <p className="p-10 text-center text-sm text-muted-foreground">
                  {dailyAccounts.length === 0 ? 'No Cash Credit accounts to report on.' : 'No days up to today in the selected range.'}
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead rowSpan={2} className="left-0 !z-20 border-r align-bottom">
                        Date
                      </TableHead>
                      {dailyAccounts.map((acc) => (
                        <TableHead key={acc.id} colSpan={3} className="whitespace-nowrap border-r text-center">
                          {accountLabel(acc)}
                        </TableHead>
                      ))}
                      <TableHead rowSpan={2} className="whitespace-nowrap text-right align-bottom">
                        Total interest
                      </TableHead>
                    </TableRow>
                    <TableRow className="[&>th]:!top-[var(--table-head-h,2.5rem)]">
                      {dailyAccounts.map((acc) => (
                        <Fragment key={acc.id}>
                          <TableHead className="whitespace-nowrap text-right">Utilised</TableHead>
                          <TableHead className="whitespace-nowrap text-right">Rate</TableHead>
                          <TableHead className="whitespace-nowrap border-r text-right">Interest</TableHead>
                        </Fragment>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {dailyTable.rows.map((row) => (
                      <TableRow key={row.day.getTime()}>
                        <TableCell className="sticky left-0 z-[5] whitespace-nowrap border-r bg-background font-medium">
                          {formatDay(row.day)}
                        </TableCell>
                        {row.cells.map((cell, index) => (
                          <Fragment key={dailyAccounts[index].id}>
                            <TableCell className="whitespace-nowrap text-right tabular-nums">
                              {cell ? formatInr(cell.utilised) : <span className="text-muted-foreground">—</span>}
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-right tabular-nums">
                              {cell ? (cell.rate > 0 ? formatRate(cell.rate) : <span className="text-muted-foreground">No rate</span>) : <span className="text-muted-foreground">—</span>}
                            </TableCell>
                            <TableCell className="whitespace-nowrap border-r text-right tabular-nums">
                              {cell ? formatInr(cell.interest) : <span className="text-muted-foreground">—</span>}
                            </TableCell>
                          </Fragment>
                        ))}
                        <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums">{formatInr(row.total)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell className="sticky left-0 z-[5] whitespace-nowrap border-r bg-slate-50">Total</TableCell>
                      {dailyTable.perAccount.map((sum, index) => (
                        <Fragment key={dailyAccounts[index].id}>
                          <TableCell />
                          <TableCell />
                          <TableCell className="whitespace-nowrap border-r text-right tabular-nums">{formatInr(sum)}</TableCell>
                        </Fragment>
                      ))}
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{formatInr(dailyTable.total)}</TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
              )}
            </TableCard>
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}
