'use client';

/**
 * Spend Overview: what a period's recurring payments came to: billed, paid and still owed, month
 * by month, and by category, vendor and project.
 *
 * It used to cover every payment since the module began, whatever the date, so "category-wise
 * expense" grew every month and matched no year's accounts. Everything here is now about payments
 * due in the chosen period, and the amounts are kept apart: what was expected, what vendors billed,
 * what has been paid.
 */

import { Suspense, useMemo } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Building2, CalendarRange, Hourglass, Store, Tags } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { FilterBar } from '@/components/shared/filter-bar';
import { TableCard } from '@/components/shared/table-card';
import { chartChrome } from '@/components/ui/chart';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { currency, isOpenObligation, obligationAmountOf, outstandingAmountOf } from '@/lib/recurring-payments';
import { ageingOf, formatDay, groupPayments, inrShort, isVoided, percentOf, type PaymentGroup } from '@/lib/recurring-payments-analytics';
import type { ExcelSheet } from '@/lib/report-excel';
import { cn } from '@/lib/utils';
import { ReportFrame } from './report-frame';
import { ReportLoading } from './report-ui';
import { plural } from './reports/cells';
import { countColumn, dayColumn, excelDay, moneyColumn, percentColumn, textColumn } from './reports/excel';
import { OptionSelect, useReportScope } from './reports/filters';
import { inRange, monthsOfRange, yearsBack } from './reports/period';
import { PeriodFilter, useReportPeriod } from './reports/period-filter';
import { useVendors } from './reports/use-report-data';
import { vendorResolver } from './vendors/vendor-rules';
import { RpBarList, RpLegend, RpPanel, RpStatStrip, RpTooltipBox, rpAxis, rpMoneyTick, useRpSeries, type RpFigure } from './rp-ui';
import { useObligations, useToday, type ObligationRow } from './use-rp-data';

/** Rows shown in a ranking; the rest are added up as "Everything else" and listed in the Excel file. */
const TOP = 10;

interface Totals {
  count: number;
  billedCount: number;
  expected: number;
  /** Bills received. An estimate is never counted as billed. */
  billed: number;
  /** Expected amounts of the open payments still waiting for a bill. */
  unbilled: number;
  paid: number;
  owed: number;
  /** Billed less expected, over the payments that have both, so a month half billed is not "under". */
  variance: number;
  variancePercent: number | null;
}

function totalsOf(payments: ObligationRow[]): Totals {
  let expectedOfBilled = 0;
  const totals: Totals = { count: payments.length, billedCount: 0, expected: 0, billed: 0, unbilled: 0, paid: 0, owed: 0, variance: 0, variancePercent: null };
  for (const payment of payments) {
    const expected = Number(payment.expectedAmount || 0);
    const bill = Number(payment.billAmount || 0);
    totals.expected += expected;
    totals.paid += Number(payment.paidAmount || 0);
    if (isOpenObligation(payment)) totals.owed += outstandingAmountOf(payment);
    if (bill > 0) {
      totals.billedCount += 1;
      totals.billed += bill;
      if (expected > 0) {
        totals.variance += bill - expected;
        expectedOfBilled += expected;
      }
    } else if (isOpenObligation(payment)) totals.unbilled += expected;
  }
  totals.variancePercent = percentOf(totals.variance, expectedOfBilled);
  return totals;
}

const sumOf = (payments: ObligationRow[]) => payments.reduce((sum, payment) => sum + obligationAmountOf(payment), 0);
const signed = (percent: number) => `${percent > 0 ? '+' : percent < 0 ? '−' : ''}${Math.abs(percent).toFixed(1)}%`;

interface MonthRow extends Totals {
  key: string;
  label: string;
}

function MonthChart({ rows }: { rows: MonthRow[] }) {
  const series = useRpSeries();
  return (
    <div className="h-64" role="img" aria-label="Expected, billed and paid amounts for each month; the same figures are in the table below">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barGap={2} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke={chartChrome.grid} />
          <XAxis dataKey="label" {...rpAxis} />
          <YAxis {...rpAxis} width={68} tickFormatter={rpMoneyTick} />
          <Tooltip
            cursor={chartChrome.cursor}
            content={({ active, payload }) => {
              const row = active ? (payload?.[0]?.payload as MonthRow | undefined) : undefined;
              if (!row) return null;
              return (
                <RpTooltipBox
                  title={row.label}
                  rows={[
                    { label: 'Expected', value: currency(row.expected), color: series.muted },
                    { label: 'Billed', value: currency(row.billed), color: series.blue },
                    { label: 'Paid', value: currency(row.paid), color: series.aqua },
                    { label: 'Payments', value: String(row.count) },
                  ]}
                />
              );
            }}
          />
          <Bar dataKey="expected" fill={series.muted} radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false} />
          <Bar dataKey="billed" fill={series.blue} radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false} />
          <Bar dataKey="paid" fill={series.aqua} radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function VarianceCells({ row }: { row: Totals }) {
  if (row.variancePercent === null) {
    return (
      <>
        <TableCell className="text-right text-muted-foreground">—</TableCell>
        <TableCell className="text-right text-muted-foreground">—</TableCell>
      </>
    );
  }
  // Over the estimate is the direction that costs money; the sign carries it as well as the colour.
  const tone = Math.abs(row.variance) < 0.5 ? undefined : row.variance > 0 ? 'text-rose-700' : 'text-emerald-700';
  return (
    <>
      <TableCell className={cn('text-right', tone)}>{row.variance > 0 ? '+' : ''}{currency(row.variance)}</TableCell>
      <TableCell className={cn('text-right', tone)}>{signed(row.variancePercent)}</TableCell>
    </>
  );
}

const ranked = (groups: PaymentGroup[]) => groups.slice(0, TOP).map((group) => ({ id: group.name, name: group.name, value: group.amount }));
const groupSheet = (name: string, header: string, groups: PaymentGroup[], total: number): ExcelSheet => ({
  name,
  columns: [textColumn(header, 'name', 34), countColumn('Payments', 'count'), moneyColumn('Amount', 'amount'), percentColumn('Share', 'share'), moneyColumn('Paid', 'paid'), moneyColumn('Still to pay', 'outstanding')],
  rows: groups.map((group) => ({ name: group.name, count: group.count, amount: group.amount, share: percentOf(group.amount, total) ?? 0, paid: group.paid, outstanding: group.outstanding })),
});

function SpendOverviewView() {
  const params = useSearchParams();
  const { rows: payments, loading, error } = useObligations();
  const { today } = useToday();
  const period = useReportPeriod(today, params);
  const scope = useReportScope(payments, params);
  const { range } = period;
  const dueDates = useMemo(() => payments.map((payment) => payment.dueDate), [payments]);
  const { matches } = scope;

  const vendors = useVendors();
  const report = useMemo(() => {
    const resolveVendor = vendorResolver(vendors.rows);
    // Cancelled, waived and rejected payments never happened, so they are in no total here.
    const inScope = payments.filter((payment) => !isVoided(payment) && matches(payment));
    const rows = inScope.filter((payment) => inRange(payment.dueDate, range));

    // Like with like: a period still running is compared up to today, against last year up to the
    // same day. A whole year against nine months would always look like a saving.
    const to = range.to && range.to > today ? today : range.to;
    const comparable = Boolean(range.from && to && range.from <= to);
    const soFar = comparable ? rows.filter((payment) => payment.dueDate <= to) : [];
    const lastYear = comparable ? inScope.filter((payment) => inRange(payment.dueDate, { from: yearsBack(range.from), to: yearsBack(to) })) : [];

    return {
      rows,
      totals: totalsOf(rows),
      months: monthsOfRange(range).map<MonthRow>((month) => ({ ...month, ...totalsOf(rows.filter((payment) => payment.dueDate.startsWith(month.key))) })),
      byCategory: groupPayments(rows, (payment) => payment.category),
      // A renamed vendor is one vendor, under its name today, as in Vendor Spend.
      byVendor: groupPayments(rows, (payment) => resolveVendor(payment.vendorName)?.name ?? payment.vendorName),
      byProject: groupPayments(rows, (payment) => payment.projectName),
      ageing: ageingOf(rows, today),
      comparison: { possible: comparable, to, now: sumOf(soFar), before: sumOf(lastYear), hadPayments: lastYear.length > 0 },
    };
  }, [payments, vendors.rows, matches, range, today]);

  const { totals, comparison, months, ageing } = report;
  const amount = sumOf(report.rows);
  const late = ageing.reduce((sum, bucket) => ({ count: sum.count + bucket.count, amount: sum.amount + bucket.amount }), { count: 0, amount: 0 });
  const change = comparison.hadPayments ? percentOf(comparison.now - comparison.before, comparison.before) : null;
  const series = useRpSeries();

  const figures: RpFigure[] = [
    { label: 'Payments', value: totals.count.toLocaleString('en-IN'), note: `${totals.billedCount} billed`, accent: '#64748b', info: 'Payments due in the period. Cancelled, waived and rejected ones are left out of every figure here.' },
    {
      label: 'Billed', value: currency(totals.billed), accent: '#2a78d6',
      note: totals.unbilled > 0 ? `${inrShort(totals.unbilled)} more expected` : !totals.count ? undefined : totals.billedCount === totals.count ? 'every bill received' : `${totals.count - totals.billedCount} with no bill`,
      info: 'Bills received from vendors. Payments still waiting for their bill are not in this figure; the line under it says what is expected on them.',
    },
    { label: 'Paid', value: currency(totals.paid), accent: '#1baf7a', info: 'Money sent against these payments, whenever it was sent. Tax deducted and other deductions are not in it.' },
    { label: 'Still to pay', value: currency(totals.owed), note: late.count ? `${inrShort(late.amount)} overdue` : 'nothing overdue', accent: '#eb6834', alert: late.count > 0, info: 'What is left on open payments: the bill, or the estimate until one arrives, less what is already settled.' },
    {
      label: 'Against last year',
      value: !comparison.possible ? '—' : change === null ? 'No data' : signed(change),
      note: !comparison.possible ? 'the period has not started' : change === null ? 'nothing recorded then' : `${inrShort(comparison.before)} last year`,
      accent: '#94a3b8',
      info: `Bills, or estimates until they arrive, for payments due from ${formatDay(range.from)} to ${formatDay(comparison.to)}, against the same dates a year earlier.`,
    },
  ];

  const sheets = (): ExcelSheet[] => [
    {
      name: 'By month',
      columns: [textColumn('Month', 'label', 12), countColumn('Payments', 'count'), moneyColumn('Expected', 'expected'), moneyColumn('Billed', 'billed'), moneyColumn('Paid', 'paid'), moneyColumn('Still to pay', 'owed'), moneyColumn('Billed less expected', 'variance', 20), percentColumn('Variance', 'variancePercent')],
      rows: months.map((month) => ({ ...month, variance: month.variancePercent === null ? null : month.variance })),
    },
    groupSheet('By category', 'Category', report.byCategory, amount),
    groupSheet('By vendor', 'Vendor', report.byVendor, amount),
    groupSheet('By project', 'Project', report.byProject, amount),
    {
      name: 'Overdue ageing',
      columns: [textColumn('Days late', 'label', 16), countColumn('Payments', 'count'), moneyColumn('Still to pay', 'amount')],
      rows: ageing.map(({ label, count, amount: owed }) => ({ label, count, amount: owed })),
    },
    {
      name: 'Payments',
      columns: [
        textColumn('Payment', 'title', 34), textColumn('Category', 'category', 22), textColumn('Vendor', 'vendorName', 26), textColumn('Project', 'projectName', 22), textColumn('Department', 'department'),
        dayColumn('Due', 'due'), moneyColumn('Expected', 'expected'), moneyColumn('Billed', 'billed'), moneyColumn('Paid', 'paid'), moneyColumn('Still to pay', 'owed'), textColumn('Status', 'status', 18), textColumn('Step', 'stage', 22),
      ],
      rows: [...report.rows].sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || '')).map((payment) => ({
        title: payment.title, category: payment.category, vendorName: payment.vendorName, projectName: payment.projectName || '', department: payment.department || '',
        due: excelDay(payment.dueDate), expected: Number(payment.expectedAmount || 0), billed: payment.billAmount ? Number(payment.billAmount) : null,
        paid: Number(payment.paidAmount || 0), owed: isOpenObligation(payment) ? outstandingAmountOf(payment) : 0, status: payment.status, stage: payment.stage || '',
      })),
    },
  ];

  return (
    <ReportFrame id="overview" loading={loading} error={error} sheets={error ? undefined : sheets} period={`${range.label} · ${scope.label}`}>
      <FilterBar
        className="print:hidden"
        activeCount={scope.activeCount + Number(period.changed)}
        onClear={() => {
          period.reset();
          scope.reset();
        }}
      >
        <PeriodFilter value={period.period} onChange={period.setPeriod} dates={dueDates} today={today} allowAll={false} />
        <OptionSelect label="Project" value={scope.project} onChange={scope.setProject} options={scope.projectOptions} allLabel="All projects" />
        <OptionSelect label="Department" value={scope.department} onChange={scope.setDepartment} options={scope.departmentOptions} allLabel="All departments" />
      </FilterBar>

      <RpStatStrip label="Totals for the period" figures={figures} />

      {months.length > 1 && (
        <RpPanel
          title="Month by month"
          icon={CalendarRange}
          info="By due date. Months ahead only hold the payments already raised; Cash-Flow Forecast adds the ones still to come."
          aside={<RpLegend items={[{ label: 'Expected', color: series.muted }, { label: 'Billed', color: series.blue }, { label: 'Paid', color: series.aqua }]} />}
        >
          <MonthChart rows={months} />
        </RpPanel>
      )}

      <TableCard
        title={months.length > 1 ? 'Monthly figures' : 'Figures for the period'}
        descriptionAs="info"
        description="Variance compares each bill with what was expected for it, and leaves out payments with no bill yet."
        scroll="natural"
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Month</TableHead>
              <TableHead className="text-right">Payments</TableHead>
              <TableHead className="text-right">Expected</TableHead>
              <TableHead className="text-right">Billed</TableHead>
              <TableHead className="text-right">Paid</TableHead>
              <TableHead className="text-right">Still to pay</TableHead>
              <TableHead className="text-right">Variance</TableHead>
              <TableHead className="text-right">Variance %</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {months.map((month) => (
              <TableRow key={month.key}>
                <TableCell className="whitespace-nowrap font-medium">{month.label}</TableCell>
                <TableCell className="text-right">{month.count || '—'}</TableCell>
                {[month.expected, month.billed, month.paid, month.owed].map((value, index) => (
                  <TableCell key={index} className="text-right">{month.count ? currency(value) : '—'}</TableCell>
                ))}
                <VarianceCells row={month} />
              </TableRow>
            ))}
            {!months.length && <TableEmpty colSpan={8}>Choose both dates to see the months between them.</TableEmpty>}
          </TableBody>
          {months.length > 1 && (
            <TableFooter>
              <TableRow>
                <TableCell>Total</TableCell>
                <TableCell className="text-right">{totals.count}</TableCell>
                {[totals.expected, totals.billed, totals.paid, totals.owed].map((value, index) => (
                  <TableCell key={index} className="text-right">{currency(value)}</TableCell>
                ))}
                <VarianceCells row={totals} />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </TableCard>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <RpPanel title="By category" icon={Tags} info="Bills, or estimates until they arrive. The Excel file lists every category.">
          <RpBarList rows={ranked(report.byCategory)} total={amount} empty="No payments in this period." />
        </RpPanel>
        <RpPanel
          title="By vendor"
          icon={Store}
          info="Bills, or estimates until they arrive. The Excel file lists every vendor."
          aside={
            range.from && range.to ? (
              <Link href={`/recurring-payments/reports/vendor-spend?from=${range.from}&to=${range.to}`} className="text-xs font-medium text-primary hover:underline print:hidden">
                Every vendor
              </Link>
            ) : undefined
          }
        >
          <RpBarList rows={ranked(report.byVendor)} total={amount} empty="No payments in this period." />
        </RpPanel>
        <RpPanel title="By project" icon={Building2} info="Payments with no project are under “Not recorded”.">
          <RpBarList rows={ranked(report.byProject)} total={amount} empty="No payments in this period." />
        </RpPanel>
        <TableCard
          title="Overdue ageing"
          icon={Hourglass}
          descriptionAs="info"
          description="Payments due in the period that are still unpaid today, by days past the due date and its grace."
          scroll="natural"
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Late by</TableHead>
                <TableHead className="text-right">Payments</TableHead>
                <TableHead className="text-right">Still to pay</TableHead>
                <TableHead className="text-right">Share</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ageing.map((bucket) => (
                <TableRow key={bucket.key}>
                  <TableCell className="whitespace-nowrap font-medium">{bucket.label}</TableCell>
                  <TableCell className="text-right">{bucket.count || '—'}</TableCell>
                  <TableCell className="text-right">{bucket.count ? currency(bucket.amount) : '—'}</TableCell>
                  <TableCell className="text-right">{bucket.count && late.amount ? `${((bucket.amount / late.amount) * 100).toFixed(0)}%` : '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell>{plural(late.count, 'payment')} overdue</TableCell>
                <TableCell className="text-right">{late.count}</TableCell>
                <TableCell className="text-right">{currency(late.amount)}</TableCell>
                <TableCell />
              </TableRow>
            </TableFooter>
          </Table>
        </TableCard>
      </div>
    </ReportFrame>
  );
}

/** Next needs the boundary around a component that reads the query string, or the build fails. */
export default function SpendOverviewReport() {
  return (
    <Suspense fallback={<ReportLoading />}>
      <SpendOverviewView />
    </Suspense>
  );
}
