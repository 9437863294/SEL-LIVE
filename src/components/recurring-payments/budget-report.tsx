'use client';

import { Fragment, useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronRight, Gauge } from 'lucide-react';
import { FilterBar } from '@/components/shared/filter-bar';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuthorization } from '@/hooks/useAuthorization';
import { currency } from '@/lib/recurring-payments';
import { financialYearMonths, financialYearOf, inrShort, type MonthColumn } from '@/lib/recurring-payments-analytics';
import {
  BUDGET_STATUS_TEXT, budgetRows, budgetTotals, yearCostItems, yearGonePercent, type BudgetFigures, type BudgetRow, type BudgetStatus, type YearCost,
} from '@/lib/recurring-payments-budgets';
import type { ExcelSheet } from '@/lib/report-excel';
import { cn } from '@/lib/utils';
import { ALL, ChoiceSelect, LandscapePrint, ReportNotice, YearSelect, choicesOf } from './matrix/controls';
import { useCycleOptions, useScopeNames, useYearOptions } from './matrix/hooks';
import { MonthTable, PRINT_ONCE_FOOTER, monthSheetColumns, monthSheetRow } from './matrix/month-table';
import { PaymentListDialog, type PaymentList } from './matrix/payment-list-dialog';
import { ReportFrame } from './report-frame';
import { RpFindings, RpLegend, RpPanel, RpStatStrip, useRpSeries, type RpFinding } from './rp-ui';
import { useBudgets } from './use-budgets';
import { useMasters, useObligations, useToday } from './use-rp-data';

const NO_FILTERS = { project: ALL, department: ALL };
const STATUS_TONE: Record<BudgetStatus, StatusTone> = { over: 'danger', 'heading-over': 'warning', near: 'warning', within: 'success', none: 'neutral' };
const BAR_ROWS = 12;

const percentText = (value: number | null) => (value === null ? '—' : `${value.toFixed(0)}%`);
const leftText = (left: number | null) => (left === null ? '—' : left < 0 ? `${currency(-left)} over` : `${currency(left)} left`);
const names = (rows: readonly BudgetRow[], of: (row: BudgetRow) => string) =>
  rows.slice(0, 4).map((row) => `${row.category} ${of(row)}`).join(' · ') + (rows.length > 4 ? ` · and ${rows.length - 4} more` : '');
const categories = (count: number) => `${count} ${count === 1 ? 'category' : 'categories'}`;

export default function BudgetReport() {
  const { can } = useAuthorization();
  const obligations = useObligations();
  const masters = useMasters();
  const budgets = useBudgets();
  const { today } = useToday();
  const cycleOptions = useCycleOptions();
  const { projectOf, departmentOf } = useScopeNames();
  const [year, setYear] = useState(() => financialYearOf(today));
  const [filters, setFilters] = useState(NO_FILTERS);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [list, setList] = useState<PaymentList | null>(null);

  const paymentYears = useYearOptions(obligations.rows, today, true);
  const years = useMemo(() => [...new Set([...paymentYears, ...Object.keys(budgets.book.years)])].sort().reverse(), [paymentYears, budgets.book]);
  const months = useMemo(() => financialYearMonths(year), [year]);
  const lines = useMemo(() => budgets.book.years[year]?.lines ?? [], [budgets.book, year]);
  const { warningPercent } = budgets.book;

  const items = useMemo(
    () => yearCostItems({ masters: masters.rows, payments: obligations.rows, allPayments: obligations.all, financialYear: year, today, options: cycleOptions }),
    [masters.rows, obligations.rows, obligations.all, year, today, cycleOptions],
  );
  const choices = useMemo(() => ({
    projects: choicesOf([...items.map(projectOf), ...lines.flatMap((line) => (line.projects ?? []).map(projectOf))]),
    departments: choicesOf(items.map(departmentOf)),
  }), [items, lines, projectOf, departmentOf]);

  const byProject = filters.project !== ALL;
  const byDepartment = filters.department !== ALL;
  const rows = useMemo(
    () => budgetRows(
      items.filter((item) => (!byProject || projectOf(item) === filters.project) && (!byDepartment || departmentOf(item) === filters.department)),
      lines,
      { warningPercent, project: byProject ? filters.project : undefined, comparable: !byDepartment, projectNameOf: projectOf },
    ),
    [items, lines, warningPercent, byProject, byDepartment, filters, projectOf, departmentOf],
  );
  const totals = useMemo(() => budgetTotals(rows, warningPercent), [rows, warningPercent]);
  const gone = yearGonePercent(year, today);

  const failed = obligations.error || masters.error || budgets.error;
  const scope = [`FY ${year}`, byProject && filters.project, byDepartment && filters.department].filter(Boolean).join(' · ');
  const toggle = (category: string) => setOpen((current) => {
    const next = new Set(current);
    if (!next.delete(category)) next.add(category);
    return next;
  });
  const openPayments = (row: BudgetRow) => setList({ title: `${row.category}, FY ${year}`, payments: row.items.flatMap((item) => (item.payment ? [item.payment] : [])) });
  const changeYear = (next: string) => {
    setYear(next);
    setFilters(NO_FILTERS);
  };

  const canSet = can('Edit', 'Recurring Payments.Settings');
  const settingsHref = `/recurring-payments/settings/budgets?year=${year}`;

  return (
    <ReportFrame
      id="budget"
      loading={obligations.loading || masters.loading || budgets.loading}
      error={failed}
      sheets={failed ? undefined : () => budgetSheets(rows, totals, months)}
      period={scope}
    >
      <LandscapePrint />
      <FilterBar
        className="print:hidden"
        activeCount={Number(byProject) + Number(byDepartment)}
        onClear={() => setFilters(NO_FILTERS)}
        actions={canSet && lines.length > 0 && <Button asChild variant="outline"><Link href={settingsHref}>Change budgets</Link></Button>}
      >
        <YearSelect value={year} onChange={changeYear} years={years} />
        <ChoiceSelect label="Project" value={filters.project} onChange={(project) => setFilters((current) => ({ ...current, project }))} choices={choices.projects} allLabel="All projects" className="sm:max-w-60" />
        <ChoiceSelect label="Department" value={filters.department} onChange={(department) => setFilters((current) => ({ ...current, department }))} choices={choices.departments} allLabel="All departments" className="sm:max-w-60" />
      </FilterBar>

      {!failed && (
        <>
          {!lines.length ? (
            <ReportNotice action={canSet && <Button asChild size="sm" className="print:hidden"><Link href={settingsHref}>Set budgets</Link></Button>}>
              No budget is set for FY {year}, so there is nothing to compare the spending with.{canSet ? '' : ' Somebody with the Settings Edit right can set one.'}
            </ReportNotice>
          ) : byDepartment ? (
            <ReportNotice>Budgets are set by category and project, not by department. The costs below are of {filters.department} only, so no budget is compared with them.</ReportNotice>
          ) : byProject ? (
            <ReportNotice>
              {totals.budget === null
                ? `No category has a budget for ${filters.project} of its own, so there is nothing to compare its spending with.`
                : totals.unbudgetedCount
                  ? `Compared with the part of each budget given to ${filters.project}. ${categories(totals.unbudgetedCount)} it spends on ${totals.unbudgetedCount === 1 ? 'has' : 'have'} no part for it.`
                  : `Compared with the part of each budget given to ${filters.project}.`}
            </ReportNotice>
          ) : null}

          <RpStatStrip
            label={`Budget for FY ${year}`}
            figures={[
              { label: 'Budget', value: totals.budget === null ? 'Not set' : currency(totals.budget), note: totals.budget === null ? undefined : categories(rows.length - totals.unbudgetedCount), accent: '#8b5cf6' },
              { label: 'Billed to date', value: currency(totals.billed), note: totals.usedPercent === null ? 'Bills received' : `${percentText(totals.usedPercent)} of budget used`, accent: '#2a78d6', info: 'Payments due in this year whose bill has been received, or that are paid. The share used counts only categories that have a budget.' },
              { label: 'Still expected', value: currency(totals.expected), note: 'No bill yet', accent: '#94a3b8', info: 'Payments raised without a bill so far, at their expected amount, and the cycles running masters still have to raise this year.' },
              { label: 'Forecast', value: currency(totals.forecast), note: 'Billed + still expected', accent: '#64748b' },
              { label: totals.left !== null && totals.left < 0 ? 'Over budget' : 'Left', value: totals.left === null ? '—' : currency(Math.abs(totals.left)), note: totals.left === null ? 'No budget to compare' : 'At the end of the year', accent: totals.left !== null && totals.left < 0 ? '#e11d48' : '#1baf7a', alert: totals.left !== null && totals.left < 0, info: 'Budget less the forecast, over the categories that have a budget.' },
              { label: 'Year gone', value: `${gone.toFixed(0)}%`, note: gone === 0 ? 'Not started' : gone === 100 ? 'Finished' : 'Compare with the share used', accent: '#eb6834' },
            ]}
          />

          {lines.length > 0 && totals.budget !== null && <RpFindings findings={budgetFindings(rows, totals.unbudgeted, warningPercent)} empty="Every category is within its budget, and forecast to stay there." />}

          {rows.length > 0 && <BudgetBars rows={rows} />}

          <TableCard
            title={`Categories, FY ${year}`}
            count={rows.length}
            noun="row"
            scroll="natural"
            descriptionAs="info"
            description={`A payment counts in the year its due date falls in. “Left or over” is the budget less the forecast. A category is near its limit once ${warningPercent}% of its budget is billed. Open a category for its months and projects.`}
          >
            <Table className="min-w-[60rem] print:min-w-0 print:text-[7.5pt]">
              <TableHeader>
                <TableRow>
                  <TableHead>Category</TableHead>
                  <TableHead className="text-right">Budget</TableHead>
                  <TableHead className="text-right">Billed to date</TableHead>
                  <TableHead className="text-right">Still expected</TableHead>
                  <TableHead className="text-right">Forecast</TableHead>
                  <TableHead className="text-right">Left or over</TableHead>
                  <TableHead className="text-right">Used</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const isOpen = open.has(row.category);
                  return (
                    <Fragment key={row.category}>
                      <TableRow className="break-inside-avoid">
                        <TableCell className="max-w-[16rem]">
                          <button type="button" aria-expanded={isOpen} onClick={() => toggle(row.category)} title={row.category} className="flex w-full min-w-0 items-center gap-1.5 rounded text-left font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                            {isOpen ? <ChevronDown className="h-4 w-4 shrink-0 print:hidden" aria-hidden="true" /> : <ChevronRight className="h-4 w-4 shrink-0 print:hidden" aria-hidden="true" />}
                            <span className="min-w-0 truncate">{row.category}</span>
                          </button>
                        </TableCell>
                        <FigureCells figures={row} />
                      </TableRow>
                      {isOpen && (
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={8} className="bg-muted p-3">
                            <CategoryDetail row={row} months={months} currentMonth={today.slice(0, 7)} onOpenPayments={() => openPayments(row)} />
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
                {!rows.length && <TableEmpty colSpan={8}>{byProject || byDepartment ? 'Nothing matches the filters.' : `No payments fall in FY ${year}.`}</TableEmpty>}
              </TableBody>
              {rows.length > 0 && (
                <TableFooter className={PRINT_ONCE_FOOTER}>
                  <TableRow>
                    <TableCell>Total</TableCell>
                    <FigureCells figures={totals} />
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

function FigureCells({ figures }: { figures: BudgetFigures }) {
  return (
    <>
      <TableCell className="text-right tabular-nums">{figures.budget === null ? '—' : currency(figures.budget)}</TableCell>
      <TableCell className="text-right tabular-nums">{currency(figures.billed)}</TableCell>
      <TableCell className="text-right tabular-nums">{currency(figures.expected)}</TableCell>
      <TableCell className="text-right font-medium tabular-nums">{currency(figures.forecast)}</TableCell>
      <TableCell className={cn('whitespace-nowrap text-right tabular-nums', figures.left !== null && figures.left < 0 && 'font-semibold text-rose-700')}>{leftText(figures.left)}</TableCell>
      <TableCell className="text-right tabular-nums">{percentText(figures.usedPercent)}</TableCell>
      <TableCell><StatusBadge tone={STATUS_TONE[figures.status]}>{BUDGET_STATUS_TEXT[figures.status]}</StatusBadge></TableCell>
    </>
  );
}

function CategoryDetail({ row, months, currentMonth, onOpenPayments }: { row: BudgetRow; months: readonly MonthColumn[]; currentMonth: string; onOpenPayments: () => void }) {
  const series = (of: (cost: YearCost) => number) => Object.fromEntries(Object.entries(row.months).map(([month, cost]) => [month, of(cost)]));
  const payments = row.items.filter((item) => item.payment).length;
  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-lg border bg-card">
        <MonthTable
          nameHead="By month"
          months={months}
          currentMonth={currentMonth}
          rows={[
            { id: 'billed', name: 'Billed', months: series((cost) => cost.billed), total: row.billed },
            { id: 'expected', name: 'Still expected', months: series((cost) => cost.expected), total: row.expected },
          ]}
          footer={{ id: 'forecast', name: 'Forecast', months: series((cost) => cost.forecast), total: row.forecast }}
        />
      </div>
      {row.projects.length > 0 && (
        <div className="overflow-hidden rounded-lg border bg-card">
          <Table className="min-w-[52rem] print:min-w-0">
            <TableHeader>
              <TableRow>
                <TableHead>By project</TableHead>
                <TableHead className="text-right">Budget</TableHead>
                <TableHead className="text-right">Billed to date</TableHead>
                <TableHead className="text-right">Still expected</TableHead>
                <TableHead className="text-right">Forecast</TableHead>
                <TableHead className="text-right">Left or over</TableHead>
                <TableHead className="text-right">Used</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {row.projects.map((project) => (
                <TableRow key={project.name}>
                  <TableCell className="max-w-[14rem] truncate font-medium" title={project.name}>{project.name}</TableCell>
                  <FigureCells figures={project} />
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {payments > 0 && (
        <Button type="button" variant="outline" size="sm" className="print:hidden" onClick={onOpenPayments}>
          Show {payments === 1 ? 'the payment' : `the ${payments} payments`}
        </Button>
      )}
    </div>
  );
}

/** What a category will cost, as a bar from billed to forecast, with its budget as a mark across it. */
function BudgetBars({ rows }: { rows: readonly BudgetRow[] }) {
  const series = useRpSeries();
  const shown = rows.slice(0, BAR_ROWS);
  const longest = Math.max(1, ...shown.map((row) => Math.max(row.budget ?? 0, row.forecast)));
  const width = (value: number) => `${(value / longest) * 100}%`;
  return (
    <RpPanel
      title={rows.length > BAR_ROWS ? `Budget and forecast, ${BAR_ROWS} largest categories` : 'Budget and forecast by category'}
      icon={Gauge}
      info="Each bar runs to what the year is forecast to cost. A bar that passes its mark goes over budget. A category without a mark has no budget."
      aside={<RpLegend items={[{ label: 'Billed', color: series.blue }, { label: 'Still expected', color: series.muted }, { label: 'Budget (mark)', color: 'hsl(var(--foreground))' }]} />}
    >
      <ul className="grid grid-cols-1 gap-x-8 gap-y-3 lg:grid-cols-2">
        {shown.map((row) => (
          <li key={row.category} className="min-w-0 break-inside-avoid text-[13px]">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate font-medium" title={row.category}>{row.category}</span>
              <span className={cn('shrink-0 tabular-nums', row.left !== null && row.left < 0 && 'font-semibold text-rose-700')}>
                {inrShort(row.forecast)}{row.budget === null ? ', no budget' : ` of ${inrShort(row.budget)}`}
              </span>
            </div>
            <div
              className="relative mt-1 h-2.5 rounded-sm bg-muted"
              title={`${row.category}: billed ${currency(row.billed)}, still expected ${currency(row.expected)}, budget ${row.budget === null ? 'not set' : currency(row.budget)}`}
              aria-hidden="true"
            >
              <div className="flex h-full gap-0.5 overflow-hidden rounded-sm">
                {row.billed > 0 && <div className="h-full min-w-[2px] shrink-0" style={{ width: width(row.billed), backgroundColor: series.blue }} />}
                {row.expected > 0 && <div className="h-full min-w-[2px]" style={{ width: width(row.expected), backgroundColor: series.muted }} />}
              </div>
              {row.budget !== null && <span className="absolute -inset-y-1 w-0.5 -translate-x-px rounded-full bg-foreground" style={{ left: width(row.budget) }} />}
            </div>
          </li>
        ))}
      </ul>
    </RpPanel>
  );
}

function budgetFindings(rows: readonly BudgetRow[], unbudgeted: number, warningPercent: number): RpFinding[] {
  const of = (status: BudgetStatus) => rows.filter((row) => row.status === status);
  const [over, heading, near, none] = [of('over'), of('heading-over'), of('near'), of('none').filter((row) => row.forecast > 0)];
  const findings: RpFinding[] = [];
  if (over.length) findings.push({ key: 'over', tone: 'danger', title: `${categories(over.length)} billed more than the budget`, detail: names(over, (row) => `${inrShort(row.billed - (row.budget ?? 0))} over`) });
  if (heading.length) findings.push({ key: 'heading', tone: 'warning', title: `${categories(heading.length)} forecast to go over`, detail: names(heading, (row) => `${inrShort(-(row.left ?? 0))} over by the end of the year`) });
  if (near.length) findings.push({ key: 'near', tone: 'warning', title: `${categories(near.length)} past ${warningPercent}% of the budget`, detail: names(near, (row) => percentText(row.usedPercent)) });
  if (none.length) findings.push({ key: 'none', tone: 'info', title: `${categories(none.length)} without a budget, ${inrShort(unbudgeted)}`, detail: names(none, (row) => inrShort(row.forecast)) });
  return findings;
}

function budgetSheets(rows: readonly BudgetRow[], totals: BudgetFigures, months: readonly MonthColumn[]): ExcelSheet[] {
  const money = (header: string, key: string) => ({ header, key, width: 16, numFmt: '#,##0' });
  const figures = (row: BudgetFigures) => ({
    budget: row.budget ?? 'Not set',
    billed: row.billed,
    expected: row.expected,
    forecast: row.forecast,
    left: row.left ?? '',
    used: row.usedPercent === null ? '' : row.usedPercent / 100,
    status: BUDGET_STATUS_TEXT[row.status],
  });
  const columns = [
    money('Budget', 'budget'), money('Billed to date', 'billed'), money('Still expected', 'expected'), money('Forecast', 'forecast'), money('Left (minus is over)', 'left'),
    { header: 'Used', key: 'used', width: 10, numFmt: '0%' }, { header: 'Status', key: 'status', width: 18 },
  ];
  const [name, ...monthColumns] = monthSheetColumns('Category', months);
  const projects = rows.flatMap((row) => row.projects.map((project) => ({ category: row.category, project: project.name, ...figures(project) })));
  return [
    { name: 'Budget vs actual', columns: [{ header: 'Category', key: 'category', width: 30 }, ...columns], rows: [...rows.map((row) => ({ category: row.category, ...figures(row) })), { category: 'Total', ...figures(totals) }] },
    {
      name: 'By month',
      columns: [name, { header: 'Figure', key: 'figure', width: 15 }, ...monthColumns],
      rows: rows.flatMap((row) => ([['Billed', 'billed'], ['Still expected', 'expected'], ['Forecast', 'forecast']] as const).map(([figure, key]) => ({
        ...monthSheetRow(row.category, months, Object.fromEntries(Object.entries(row.months).map(([month, cost]) => [month, cost[key]])), row[key]),
        figure,
      }))),
    },
    ...(projects.length ? [{ name: 'By project', columns: [{ header: 'Category', key: 'category', width: 30 }, { header: 'Project', key: 'project', width: 30 }, ...columns], rows: projects }] : []),
  ];
}
