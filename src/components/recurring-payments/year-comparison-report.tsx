'use client';

import { Fragment, useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, CalendarRange, ChevronDown, ChevronRight } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { FilterBar } from '@/components/shared/filter-bar';
import { InfoTip } from '@/components/shared/info-tip';
import { Pager } from '@/components/shared/pager';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { chartChrome } from '@/components/ui/chart';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { currency, type PaymentObligation } from '@/lib/recurring-payments';
import { financialYearMonths, financialYearOf, type MonthColumn } from '@/lib/recurring-payments-analytics';
import { NOT_RECORDED, comparableMonthCount, compareYears, type ComparisonRow } from '@/lib/recurring-payments-budgets';
import type { ExcelSheet } from '@/lib/report-excel';
import { ChoiceSelect, LandscapePrint, YearSelect } from './matrix/controls';
import { usePages, useScopeNames, useYearOptions } from './matrix/hooks';
import { MonthTable, PRINT_ONCE_FOOTER } from './matrix/month-table';
import { PaymentListDialog, type PaymentList } from './matrix/payment-list-dialog';
import { ReportFrame } from './report-frame';
import { RpEmpty, RpLegend, RpPanel, RpStatStrip, RpTooltipBox, rpAxis, rpMoneyTick, useRpSeries } from './rp-ui';
import { useMasters, useObligations, useToday } from './use-rp-data';

const SUBJECTS = [
  { value: 'category', label: 'Category', noun: 'category' },
  { value: 'vendor', label: 'Vendor', noun: 'vendor' },
  { value: 'project', label: 'Project', noun: 'project' },
  { value: 'master', label: 'Master', noun: 'master' },
] as const;
type Subject = (typeof SUBJECTS)[number]['value'];

const signedCurrency = (value: number) => (value === 0 ? currency(0) : `${value > 0 ? '+' : '−'}${currency(Math.abs(value))}`);
const signedPercent = (value: number | null) => (value === null ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(1)}%`);
const previousYearOf = (year: string) => financialYearOf(`${Number(year.slice(0, 4)) - 1}-04-01`);
const monthName = (month: MonthColumn) => month.label.slice(0, 3);

export default function YearComparisonReport() {
  const obligations = useObligations();
  const masters = useMasters();
  const { today } = useToday();
  const { projectOf } = useScopeNames();
  const thisYear = financialYearOf(today);
  const [current, setCurrent] = useState(thisYear);
  const [previous, setPrevious] = useState(() => previousYearOf(thisYear));
  const [subject, setSubject] = useState<Subject>('category');
  const [sameMonths, setSameMonths] = useState(true);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [list, setList] = useState<PaymentList | null>(null);

  const paymentYears = useYearOptions(obligations.rows, today);
  const years = useMemo(
    // A year still to come has only what was raised early: there is nothing to compare it on.
    () => [...new Set([...paymentYears, previousYearOf(thisYear), current, previous])].filter((year) => year <= thisYear).sort().reverse(),
    [paymentYears, thisYear, current, previous],
  );
  const running = current === thisYear || previous === thisYear;
  const monthCount = comparableMonthCount([current, previous], today, sameMonths);
  const months = useMemo(() => financialYearMonths(current).slice(0, monthCount), [current, monthCount]);
  const span = monthCount === 12 ? 'whole year' : monthCount === 1 ? monthName(months[0]) : `${monthName(months[0])}–${monthName(months[monthCount - 1])}`;

  const masterTitles = useMemo(() => new Map(masters.rows.map((master) => [master.id, master.title])), [masters.rows]);
  const comparison = useMemo(() => {
    const keyOf = (payment: PaymentObligation) => {
      if (subject === 'master') {
        // The stored title carries its cycle ("Office rent — Dec 2026"); the master's own does not.
        const title = masterTitles.get(payment.masterId) || (payment.masterId ? payment.title.replace(/ — [^—]*$/, '') : payment.title);
        return { key: payment.masterId || `manual:${payment.title.trim().toLowerCase()}|${(payment.vendorName || '').trim().toLowerCase()}`, name: title || 'Untitled payment' };
      }
      const name = (subject === 'category' ? payment.category : subject === 'vendor' ? payment.vendorName : projectOf(payment))?.trim() || NOT_RECORDED;
      return { key: name, name };
    };
    return compareYears(obligations.rows, { current, previous }, monthCount, keyOf);
  }, [obligations.rows, current, previous, monthCount, subject, masterTitles, projectOf]);

  const text = search.trim().toLowerCase();
  const rows = useMemo(() => (text ? comparison.rows.filter((row) => row.name.toLowerCase().includes(text)) : comparison.rows), [comparison.rows, text]);
  const totals = useMemo(() => {
    const now = rows.reduce((sum, row) => sum + row.current, 0);
    const before = rows.reduce((sum, row) => sum + row.previous, 0);
    return { current: now, previous: before, difference: now - before, percent: before ? ((now - before) / before) * 100 : null };
  }, [rows]);
  const { shown, paged, pager } = usePages(rows, `${current}|${previous}|${subject}|${text}`);
  const fresh = comparison.rows.filter((row) => row.mark === 'new');
  const stopped = comparison.rows.filter((row) => row.mark === 'stopped');
  const total = comparison.total;
  const entry = SUBJECTS.find((item) => item.value === subject) ?? SUBJECTS[0];

  // The two years must differ: picking the one already on the other side swaps them.
  const chooseCurrent = (year: string) => {
    if (year === previous) setPrevious(current);
    setCurrent(year);
  };
  const choosePrevious = (year: string) => {
    if (year === current) setCurrent(previous);
    setPrevious(year);
  };
  const toggle = (key: string) => setOpen((state) => {
    const next = new Set(state);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  return (
    <ReportFrame
      id="year-comparison"
      loading={obligations.loading || masters.loading}
      error={obligations.error || masters.error}
      sheets={obligations.error ? undefined : () => comparisonSheets(rows, totals, months, current, previous, entry.label)}
      period={[`FY ${current} against FY ${previous}`, span, `By ${entry.noun}`, text && `“${search.trim()}”`].filter(Boolean).join(' · ')}
    >
      <LandscapePrint />
      <FilterBar className="print:hidden" search={{ value: search, onChange: setSearch, placeholder: `Search ${entry.noun}`, className: 'sm:w-52' }} onClear={() => setSearch('')}>
        <YearSelect label="Year" value={current} onChange={chooseCurrent} years={years} />
        <YearSelect label="Compared with" value={previous} onChange={choosePrevious} years={years} />
        <ChoiceSelect label="Compare by" value={subject} onChange={(value) => { setSubject(value as Subject); setOpen(new Set()); }} choices={SUBJECTS.map((item) => ({ value: item.value, label: `By ${item.noun}` }))} />
        {running && (
          <span className="flex h-10 items-center gap-2 text-sm">
            <Switch id="comparison-months" checked={sameMonths} onCheckedChange={setSameMonths} />
            <label htmlFor="comparison-months" className="cursor-pointer">Finished months only</label>
            <InfoTip label="About finished months">FY {thisYear} is still running. With this on, both years are compared on the months of it that are over. Off, a part year is set against a whole one.</InfoTip>
          </span>
        )}
      </FilterBar>

      {!obligations.error && (
        <>
          <p className="text-sm text-muted-foreground" role="status">
            {monthCount === 12
              ? running ? `FY ${thisYear} is not over: this sets a part year against a whole one.` : 'Both years are compared in full.'
              : `Comparing ${span} of both years${monthCount === 1 && today.slice(5, 7) === '04' ? '; April is not over yet' : ', because FY ' + thisYear + ' is still running'}.`}
          </p>
          <RpStatStrip
            label={`FY ${current} against FY ${previous}`}
            figures={[
              { label: `FY ${current}`, value: currency(total.current), note: `${total.currentPayments.length.toLocaleString('en-IN')} ${total.currentPayments.length === 1 ? 'payment' : 'payments'}, ${span}`, accent: '#2a78d6', info: 'The bill once received, and the expected amount before, of payments due in these months. Cancelled, waived and rejected payments are left out.' },
              { label: `FY ${previous}`, value: currency(total.previous), note: `${total.previousPayments.length.toLocaleString('en-IN')} ${total.previousPayments.length === 1 ? 'payment' : 'payments'}, ${span}`, accent: '#94a3b8' },
              { label: 'Difference', value: signedCurrency(total.difference), note: total.percent === null ? `Nothing in FY ${previous} to compare with` : signedPercent(total.percent), accent: '#eb6834' },
              { label: 'New', value: fresh.length.toLocaleString('en-IN'), note: currency(fresh.reduce((sum, row) => sum + row.current, 0)), accent: '#1baf7a', info: `In FY ${current} but not in the same months of FY ${previous}. Follows the “compare by” choice.` },
              { label: 'Stopped', value: stopped.length.toLocaleString('en-IN'), note: currency(stopped.reduce((sum, row) => sum + row.previous, 0)), accent: '#64748b', info: `In FY ${previous} but not in the same months of FY ${current}.` },
            ]}
          />
          <MonthsPanel months={months} values={total.months} current={current} previous={previous} />
          <TableCard
            title={`FY ${current} against FY ${previous}, by ${entry.noun}`}
            count={rows.length}
            total={comparison.rows.length}
            noun="row"
            scroll="natural"
            descriptionAs="info"
            description="Largest change first. “New” has nothing in the earlier year’s months, “Stopped” nothing in the later one’s. Open a row for its months."
            footer={paged ? <div className="print:hidden"><Pager {...pager} /></div> : undefined}
          >
            <Table className="min-w-[48rem] print:min-w-0 print:text-[8pt]">
              <TableHeader>
                <TableRow>
                  <TableHead>{entry.label}</TableHead>
                  <TableHead className="text-right">FY {current}</TableHead>
                  <TableHead className="text-right">FY {previous}</TableHead>
                  <TableHead className="text-right">Difference</TableHead>
                  <TableHead className="text-right">Change</TableHead>
                  <TableHead>Note</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((row) => {
                  const isOpen = open.has(row.key);
                  return (
                    <Fragment key={row.key}>
                      <TableRow className="break-inside-avoid">
                        <TableCell className="max-w-[20rem]">
                          <button type="button" aria-expanded={isOpen} onClick={() => toggle(row.key)} title={row.name} className="flex w-full min-w-0 items-center gap-1.5 rounded text-left font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                            {isOpen ? <ChevronDown className="h-4 w-4 shrink-0 print:hidden" aria-hidden="true" /> : <ChevronRight className="h-4 w-4 shrink-0 print:hidden" aria-hidden="true" />}
                            <span className="min-w-0 truncate">{row.name}</span>
                          </button>
                        </TableCell>
                        <DifferenceCells row={row} />
                        <TableCell>{row.mark && <StatusBadge tone={row.mark === 'new' ? 'info' : 'neutral'}>{row.mark === 'new' ? 'New' : 'Stopped'}</StatusBadge>}</TableCell>
                      </TableRow>
                      {isOpen && (
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={6} className="space-y-3 bg-muted p-3">
                            <div className="overflow-hidden rounded-lg border bg-card"><YearsByMonth months={months} values={row.months} current={current} previous={previous} /></div>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="print:hidden"
                              onClick={() => setList({ title: `${row.name}, FY ${current} and FY ${previous}, ${span}`, payments: [...row.currentPayments, ...row.previousPayments] })}
                            >
                              Show the payments of both years
                            </Button>
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
                {!shown.length && <TableEmpty colSpan={6}>{text ? 'Nothing matches the search.' : 'There are no payments in these months of either year.'}</TableEmpty>}
              </TableBody>
              {rows.length > 0 && (
                <TableFooter className={PRINT_ONCE_FOOTER}>
                  <TableRow>
                    <TableCell>Total</TableCell>
                    <DifferenceCells row={totals} />
                    <TableCell />
                  </TableRow>
                </TableFooter>
              )}
            </Table>
          </TableCard>
        </>
      )}
      <PaymentListDialog list={list} onClose={() => setList(null)} />
    </ReportFrame>
  );
}

function DifferenceCells({ row }: { row: Pick<ComparisonRow, 'current' | 'previous' | 'difference' | 'percent'> }) {
  const Icon = row.difference > 0 ? ArrowUpRight : row.difference < 0 ? ArrowDownRight : null;
  return (
    <>
      <TableCell className="text-right tabular-nums">{currency(row.current)}</TableCell>
      <TableCell className="text-right tabular-nums">{currency(row.previous)}</TableCell>
      <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">
        {Icon && <Icon className="mr-1 inline h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />}
        {signedCurrency(row.difference)}
      </TableCell>
      <TableCell className="text-right tabular-nums">{signedPercent(row.percent)}</TableCell>
    </>
  );
}

const byMonthKey = (months: readonly MonthColumn[], values: ReadonlyArray<{ current: number; previous: number }>, of: (value: { current: number; previous: number }) => number) =>
  Object.fromEntries(months.map((month, index) => [month.key, of(values[index] ?? { current: 0, previous: 0 })]));
const sumOf = (values: ReadonlyArray<{ current: number; previous: number }>, side: 'current' | 'previous') => values.reduce((sum, value) => sum + value[side], 0);

/** Both years on one set of months, named without a year, and the difference under them. */
function YearsByMonth({ months, values, current, previous }: { months: readonly MonthColumn[]; values: ReadonlyArray<{ current: number; previous: number }>; current: string; previous: string }) {
  const plain = months.map((month) => ({ ...month, label: monthName(month) }));
  const totals = { current: sumOf(values, 'current'), previous: sumOf(values, 'previous') };
  return (
    <MonthTable
      nameHead="By month"
      months={plain}
      rows={[
        { id: 'current', name: `FY ${current}`, months: byMonthKey(months, values, (value) => value.current), total: totals.current },
        { id: 'previous', name: `FY ${previous}`, months: byMonthKey(months, values, (value) => value.previous), total: totals.previous },
        { id: 'difference', name: 'Difference', months: byMonthKey(months, values, (value) => value.current - value.previous), total: totals.current - totals.previous },
      ]}
    />
  );
}

function MonthsPanel({ months, values, current, previous }: { months: readonly MonthColumn[]; values: ReadonlyArray<{ current: number; previous: number }>; current: string; previous: string }) {
  const series = useRpSeries();
  const data = months.map((month, index) => ({ month: monthName(month), current: values[index]?.current ?? 0, previous: values[index]?.previous ?? 0 }));
  const nothing = data.every((point) => !point.current && !point.previous);
  return (
    <RpPanel
      title="Month by month"
      icon={CalendarRange}
      info="Every payment, whatever is searched for below, in the month of its due date."
      aside={<RpLegend items={[{ label: `FY ${previous}`, color: series.muted }, { label: `FY ${current}`, color: series.blue }]} />}
    >
      {nothing ? <RpEmpty>There are no payments in these months of either year.</RpEmpty> : (
        <div className="space-y-4">
          <div className="h-60 w-full min-w-0" role="img" aria-label={`Payment value by month, FY ${previous} beside FY ${current}. The figures are in the table below.`}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 4 }} barGap={2} barCategoryGap="24%">
                <CartesianGrid vertical={false} stroke={chartChrome.grid} />
                <XAxis dataKey="month" {...rpAxis} interval={0} />
                <YAxis {...rpAxis} width={64} tickFormatter={rpMoneyTick} />
                <Tooltip
                  cursor={chartChrome.cursor}
                  content={({ active, payload }) => {
                    const point = active ? (payload?.[0]?.payload as (typeof data)[number] | undefined) : undefined;
                    if (!point) return null;
                    return (
                      <RpTooltipBox
                        title={point.month}
                        rows={[
                          { label: `FY ${previous}`, value: currency(point.previous), color: series.muted },
                          { label: `FY ${current}`, value: currency(point.current), color: series.blue },
                          { label: 'Difference', value: signedCurrency(point.current - point.previous), strong: true },
                        ]}
                      />
                    );
                  }}
                />
                <Bar dataKey="previous" fill={series.muted} radius={[4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false} />
                <Bar dataKey="current" fill={series.blue} radius={[4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="overflow-hidden rounded-lg border"><YearsByMonth months={months} values={values} current={current} previous={previous} /></div>
        </div>
      )}
    </RpPanel>
  );
}

function comparisonSheets(rows: readonly ComparisonRow[], totals: Pick<ComparisonRow, 'current' | 'previous' | 'difference' | 'percent'>, months: readonly MonthColumn[], current: string, previous: string, label: string): ExcelSheet[] {
  const money = (header: string, key: string) => ({ header, key, width: 16, numFmt: '#,##0' });
  const line = (name: string, row: typeof totals, note = '') => ({ name, current: row.current, previous: row.previous, difference: row.difference, percent: row.percent === null ? '' : row.percent / 100, note });
  const year = (row: ComparisonRow, side: 'current' | 'previous') => ({
    name: row.name,
    year: side === 'current' ? `FY ${current}` : `FY ${previous}`,
    ...Object.fromEntries(months.map((month, index) => [month.key, row.months[index]?.[side] ?? 0])),
    total: row[side],
  });
  return [
    {
      name: 'Comparison',
      columns: [{ header: label, key: 'name', width: 34 }, money(`FY ${current}`, 'current'), money(`FY ${previous}`, 'previous'), money('Difference', 'difference'), { header: 'Change', key: 'percent', width: 11, numFmt: '0.0%' }, { header: 'Note', key: 'note', width: 12 }],
      rows: [...rows.map((row) => line(row.name, row, row.mark === 'new' ? 'New' : row.mark === 'stopped' ? 'Stopped' : '')), line('Total', totals)],
    },
    {
      name: 'By month',
      columns: [{ header: label, key: 'name', width: 34 }, { header: 'Year', key: 'year', width: 13 }, ...months.map((month) => ({ header: monthName(month), key: month.key, width: 12, numFmt: '#,##0' })), { header: 'Total', key: 'total', width: 15, numFmt: '#,##0' }],
      rows: rows.flatMap((row) => [year(row, 'current'), year(row, 'previous')]),
    },
  ];
}
