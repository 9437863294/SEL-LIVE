'use client';

/**
 * The module's landing page (`/recurring-payments` and `/recurring-payments/dashboard`): what is
 * due, late and waiting as things stand today, then where the money goes over a chosen year.
 *
 * The two halves answer to different filters on purpose. An unpaid bill from last March does not
 * stop being owed on 1 April, so nothing about "now" follows the year; project, department, branch
 * and category narrow everything.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CalendarClock, FileSpreadsheet, IndianRupee, ListChecks, Loader2, MoreHorizontal, PieChart, Plus, RefreshCw, Repeat2, Store, Timer } from 'lucide-react';
import { FilterBar } from '@/components/shared/filter-bar';
import { InfoTip } from '@/components/shared/info-tip';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { currency, obligationAmountOf } from '@/lib/recurring-payments';
import { addDaysTo, ageingOf, financialYearOf, financialYearRange, financialYearsOf, groupPayments, inrShort, isVoided, plannedCycles } from '@/lib/recurring-payments-analytics';
import { exportWorkbook, type ExcelSheet } from '@/lib/report-excel';
import { BarRows, FilterSelect, LateMark, MoneyOutChart, ViewSwitch } from './dashboard/parts';
import {
  HORIZON_DAYS,
  attentionItems,
  daysAhead,
  departmentNameOf,
  headlineFigures,
  inScope,
  isInPeriod,
  isPaidMonthListed,
  lastDayOf,
  longOverdueBefore,
  missingCycles,
  moneyByPeriod,
  namesUsed,
  periodColumns,
  plural,
  projectNameOf,
  stepLoads,
  type AttentionItem,
  type DashboardScope,
  type ScopeNames,
} from './dashboard/figures';
import { useBillSteps } from './expenses/expense-data';
import { useCycleOptions } from './matrix/hooks';
import { ReportErrorBanner } from './report-ui';
import { RpBarList, RpEmpty, RpFilterField, RpFindings, RpLegend, RpMoreFilters, RpPanel, RpStatStrip, useRpSeries, type RpFigure } from './rp-ui';
import { useGlobalScopes } from './use-global-scopes';
import { useMasters, useObligations, useRpSettings, useToday } from './use-rp-data';

const REGISTER = '/recurring-payments/payments';
const REPORTS = '/recurring-payments/reports';
const REQUESTS = '/recurring-payments/expense-requests';
const TOP = 8;

const EVERY_SCOPE = ['project', 'department', 'branch', 'category'] as const;
const NO_SCOPE: DashboardScope = { project: 'all', department: 'all', branch: 'all', category: 'all' };

/**
 * Today and now, read together: on Refresh, and every five minutes, so a dashboard left open passes
 * a step's deadline, and midnight, by itself.
 */
function useClock() {
  const { today, refresh: refreshToday } = useToday();
  const [now, setNow] = useState(() => Date.now());
  const refresh = useCallback(() => {
    refreshToday();
    setNow(Date.now());
  }, [refreshToday]);
  useEffect(() => {
    const timer = setInterval(refresh, 300_000);
    return () => clearInterval(timer);
  }, [refresh]);
  return { today, now, refresh };
}

export default function ProfessionalRecurringDashboard() {
  const { can } = useAuthorization();
  const { toast } = useToast();
  const { rows: payments, all, loading, error } = useObligations();
  const { rows: masters, loading: mastersLoading, error: mastersError } = useMasters();
  const { settings, loading: settingsLoading } = useRpSettings();
  const { steps, loading: stepsLoading } = useBillSteps();
  const { projects, departments } = useGlobalScopes();
  const cycleOptions = useCycleOptions();
  const { today, now, refresh } = useClock();
  const series = useRpSeries();

  const [year, setYear] = useState(() => financialYearOf(today));
  const [scope, setScope] = useState<DashboardScope>(NO_SCOPE);
  const [dates, setDates] = useState({ from: '', to: '' });
  const [spendBy, setSpendBy] = useState<'category' | 'project'>('category');
  const [exporting, setExporting] = useState(false);

  const names = useMemo<ScopeNames>(
    () => ({
      projects: new Map(projects.map((project) => [project.id, project.projectName])),
      departments: new Map(departments.map((department) => [department.id, department.name])),
    }),
    [projects, departments],
  );
  const options = useMemo(() => {
    const records = [...payments, ...masters];
    return {
      years: financialYearsOf(payments, today),
      projects: namesUsed(records, (record) => projectNameOf(record, names)),
      departments: namesUsed(records, (record) => departmentNameOf(record, names)),
      branches: namesUsed(records, (record) => record.branchName),
      categories: namesUsed(records, (record) => record.category),
    };
  }, [payments, masters, names, today]);

  const scoped = useMemo(() => payments.filter((payment) => inScope(payment, scope, names)), [payments, scope, names]);
  const scopedMasters = useMemo(() => masters.filter((master) => inScope(master, scope, names)), [masters, scope, names]);

  // Cycles nobody has raised yet, far enough for both the 90 days ahead and the chosen year's end.
  const planned = useMemo(() => {
    const yearEnd = financialYearRange(year === 'all' ? options.years[0] : year).to;
    const quarterAhead = addDaysTo(today, HORIZON_DAYS[HORIZON_DAYS.length - 1]);
    return plannedCycles(scopedMasters, all, { from: today, to: yearEnd > quarterAhead ? yearEnd : quarterAhead }, cycleOptions);
  }, [scopedMasters, all, year, options.years, today, cycleOptions]);

  /* as things stand today */
  const headline = useMemo(() => headlineFigures(scoped, today, steps), [scoped, today, steps]);
  const ahead = useMemo(() => daysAhead(scoped, planned, today), [scoped, planned, today]);
  const ages = useMemo(() => ageingOf(scoped, today), [scoped, today]);
  const waiting = useMemo(() => stepLoads(scoped, steps, now), [scoped, steps, now]);
  const missing = useMemo(() => missingCycles(scopedMasters, all, today, cycleOptions), [scopedMasters, all, today, cycleOptions]);
  const attention = useMemo(
    () => attentionItems({ payments: scoped, masters: scopedMasters, missing, steps, variancePercent: Number(settings.controls.varianceWarningPercent || 0), today, now }),
    [scoped, scopedMasters, missing, steps, settings.controls.varianceWarningPercent, today, now],
  );

  /* over the chosen year */
  const spend = useMemo(() => {
    const period = { year, ...dates };
    const inYear = scoped.filter((payment) => isInPeriod(payment.dueDate, period));
    const columns = periodColumns(year, options.years, today).filter((column) => (!dates.from || column.to >= dates.from) && (!dates.to || column.from <= dates.to));
    const money = moneyByPeriod(columns, inYear, planned.filter((cycle) => isInPeriod(cycle.dueDate, period)));
    const live = inYear.filter((payment) => !isVoided(payment));
    return {
      money,
      total: live.reduce((sum, payment) => sum + obligationAmountOf(payment), 0),
      soFar: money.reduce((sum, column) => ({ raised: sum.raised + column.raised, paid: sum.paid + column.paid, owed: sum.owed + column.owed, planned: sum.planned + column.planned }), { raised: 0, paid: 0, owed: 0, planned: 0 }),
      category: groupPayments(inYear, (payment) => payment.category),
      project: groupPayments(inYear, (payment) => projectNameOf(payment, names)),
      vendor: groupPayments(inYear, (payment) => payment.vendorName),
    };
  }, [scoped, planned, year, dates, options.years, names, today]);

  const canReports = can('View', 'Recurring Payments.Reports');
  const canPayments = can('View', 'Recurring Payments.Payments');
  const canMasters = can('View', 'Recurring Payments.Recurring Masters');
  const canExport = can('Export', 'Recurring Payments.Reports');
  const canAddPayment = can('Add', 'Recurring Payments.Payments');
  const canAddMaster = can('Add', 'Recurring Payments.Recurring Masters');

  /**
   * A link to the rows a figure counts, or none where the list could not show exactly those: its
   * page is closed to this user, or it cannot take one of the filters set here. Projects and
   * departments go by id, which still finds payments stored under an old name.
   */
  function rowsAt(path: string, query: Record<string, string>, allowed: boolean, takes: ReadonlyArray<keyof DashboardScope> = EVERY_SCOPE): string | undefined {
    if (!allowed) return undefined;
    const params = new URLSearchParams(query);
    for (const key of Object.keys(scope) as Array<keyof DashboardScope>) {
      if (scope[key] === 'all') continue;
      if (!takes.includes(key)) return undefined;
      const entries = key === 'project' ? names.projects : key === 'department' ? names.departments : undefined;
      params.set(key, [...(entries ?? [])].find(([, name]) => name === scope[key])?.[0] ?? scope[key]);
    }
    const search = params.toString();
    return search ? `${path}?${search}` : path;
  }
  const register = (query: Record<string, string>) => rowsAt(REGISTER, query, canPayments, ['project', 'department', 'category']);
  const dueList = (path: string, query: Record<string, string>) => rowsAt(path, query, canPayments && canReports);
  const requests = (query: Record<string, string>) => rowsAt(REQUESTS, query, canPayments, []);
  const month = today.slice(0, 7);
  const paidList = isPaidMonthListed(scoped, today) ? rowsAt(`${REPORTS}/expenses`, { dateField: 'paymentDate', from: `${month}-01`, to: lastDayOf(month) }, canReports) : undefined;

  const figures: RpFigure[] = [
    { label: 'Overdue', value: currency(headline.overdue.amount), note: plural(headline.overdue.count, 'payment'), accent: '#e11d48', alert: headline.overdue.count > 0, info: 'Still owed on payments past their due date and grace period, from any year.', href: dueList('/recurring-payments/overdue', {}) },
    { label: 'Due in 7 days', value: currency(headline.dueSoon.amount), note: plural(headline.dueSoon.count, 'payment'), accent: series.blue, info: 'Still owed on payments due from today to seven days from now.', href: dueList('/recurring-payments/upcoming', { days: '7' }) },
    { label: 'Awaiting bill', value: currency(headline.awaitingBill.amount), note: `${plural(headline.awaitingBill.count, 'payment')}, estimated`, accent: '#7c3aed', info: 'Waiting for the vendor’s bill, at the expected amount. Late ones count under Overdue.', href: register({ status: 'Awaiting Bill' }) },
    { label: 'With approvers', value: currency(headline.withApprovers.amount), note: plural(headline.withApprovers.count, 'payment'), accent: '#d97706', info: 'Verified and waiting for approval. Late ones count under Overdue.', href: register({ status: 'Pending Approval' }) },
    { label: 'Being paid', value: currency(headline.beingPaid.amount), note: plural(headline.beingPaid.count, 'payment'), accent: '#0891b2', info: 'What is left to pay on approved bills: still to be sent to Expenses, with Expenses, in Daily Requisition, or awaiting payment. Late ones are in Overdue as well.', href: requests({ place: 'being-paid' }) },
    { label: 'Paid this month', value: currency(headline.paidThisMonth.amount), note: plural(headline.paidThisMonth.count, 'payment'), accent: series.aqua, info: 'Paid amounts of payments whose latest payment date is in this month. An earlier instalment of the same payment is included.', href: paidList },
  ];

  // Pending Work takes the project, department and category set here, but not a branch or dates.
  const pendingWork = (query: Record<string, string>) => rowsAt(`${REPORTS}/pending-work`, query, canReports, ['project', 'department', 'category']);
  const mastersAt = (query: Record<string, string>) => rowsAt('/recurring-payments/masters', query, canMasters, ['project', 'department', 'category']);
  const endingList = mastersAt({ view: 'ending' });

  const attentionLinks: Record<AttentionItem['key'], { href?: string; label: string }> = {
    'long-overdue': { href: dueList('/recurring-payments/overdue', { to: longOverdueBefore(today) }), label: 'Show them' },
    'missing-cycle': canMasters ? { href: mastersAt({ view: 'attention' }), label: 'Open masters' } : { href: canReports ? `${REPORTS}/tracker` : undefined, label: 'Payment tracker' },
    cancelled: { href: requests({ tab: 'cancelled' }) ?? register({ place: 'cancelled' }), label: 'Show them' },
    'not-sent': requests({}) ? { href: requests({}), label: 'Expense requests' } : { href: canReports ? `${REPORTS}/automation-health` : undefined, label: 'Automation health' },
    'slow-expenses': { href: pendingWork({ step: 'expenses', late: '1' }), label: 'Show them' },
    difference: { href: register({ difference: '1' }), label: 'Show them' },
    'past-step': { href: pendingWork({ late: '1', step: 'here' }) ?? (canReports ? `${REPORTS}/pending-work` : undefined), label: 'Pending work' },
    'over-expected': { href: rowsAt(`${REPORTS}/variance`, { year: 'all', open: '1', direction: 'over', min: String(settings.controls.varianceWarningPercent) }, canReports), label: 'Show them' },
    'no-proof': { href: register({ missingReceipt: '1' }), label: 'Show them' },
    ending: endingList ? { href: endingList, label: 'Show them' } : { href: canReports ? `${REPORTS}/renewals` : undefined, label: 'Renewals' },
    'no-owner': { href: mastersAt({ view: 'active' }), label: 'Open masters' },
  };

  const yearName = `${year === 'all' ? 'all years' : `FY ${year}`}${dates.from || dates.to ? ', chosen dates' : ''}`;
  const moreCount = [scope.branch !== 'all', scope.category !== 'all', dates.from, dates.to].filter(Boolean).length;
  const filterCount = moreCount + [year !== financialYearOf(today), scope.project !== 'all', scope.department !== 'all'].filter(Boolean).length;
  const pick = (key: keyof DashboardScope) => (value: string) => setScope((current) => ({ ...current, [key]: value }));

  function clearFilters() {
    setYear(financialYearOf(today));
    setScope(NO_SCOPE);
    setDates({ from: '', to: '' });
  }

  async function exportExcel() {
    setExporting(true);
    try {
      const amount = { width: 18, numFmt: '#,##0' };
      const groups = (name: string, rows: typeof spend.category): ExcelSheet => ({
        name,
        columns: [{ header: name.replace('By ', '').replace(/^./, (letter) => letter.toUpperCase()), key: 'name', width: 34 }, { header: 'Payments', key: 'count', width: 12 }, { header: 'Billed or expected', key: 'amount', ...amount }, { header: 'Paid', key: 'paid', ...amount }, { header: 'Still owed', key: 'outstanding', ...amount }],
        rows: rows.map(({ name: label, count, amount: value, paid, outstanding }) => ({ name: label, count, amount: value, paid, outstanding })),
      });
      await exportWorkbook(`recurring-payments-dashboard-${today}.xlsx`, [
        {
          name: 'Today',
          columns: [{ header: 'Figure', key: 'figure', width: 34 }, { header: 'Payments', key: 'count', width: 12 }, { header: 'Amount', key: 'amount', ...amount }],
          rows: [
            { figure: 'Overdue', ...headline.overdue },
            { figure: 'Due in 7 days', ...headline.dueSoon },
            { figure: 'Awaiting bill (estimated)', ...headline.awaitingBill },
            { figure: 'With approvers', ...headline.withApprovers },
            { figure: 'Being paid', ...headline.beingPaid },
            { figure: 'Paid this month', ...headline.paidThisMonth },
            ...ages.map((age) => ({ figure: `Overdue ${age.label.toLowerCase()}`, count: age.count, amount: age.amount })),
          ],
        },
        {
          name: 'Needs attention',
          columns: [{ header: 'What', key: 'title', width: 52 }, { header: 'Detail', key: 'detail', width: 90 }],
          rows: attention.map(({ title, detail }) => ({ title, detail })),
        },
        {
          name: 'Days ahead',
          columns: [{ header: 'From today', key: 'label', width: 22 }, { header: 'Payments', key: 'count', width: 12 }, { header: 'Raised', key: 'raised', ...amount }, { header: 'Not raised yet', key: 'planned', ...amount }, { header: 'Total', key: 'total', ...amount }],
          rows: [
            { label: 'Already due', count: ahead.alreadyDue.count, raised: ahead.alreadyDue.amount, planned: 0, total: ahead.alreadyDue.amount },
            ...ahead.horizons.map((horizon) => ({ label: `Next ${horizon.days} days`, count: horizon.count, raised: horizon.raised, planned: horizon.planned, total: horizon.total })),
          ],
        },
        {
          name: year === 'all' ? 'Money out by year' : 'Money out by month',
          columns: [{ header: year === 'all' ? 'Year' : 'Month', key: 'label', width: 14 }, { header: 'Payments', key: 'raisedCount', width: 12 }, { header: 'Billed or expected', key: 'raised', ...amount }, { header: 'Paid', key: 'paid', ...amount }, { header: 'TDS and deductions', key: 'withheld', ...amount }, { header: 'Still owed', key: 'owed', ...amount }, { header: 'Cycles not raised yet', key: 'plannedCount', width: 20 }, { header: 'Not raised yet', key: 'planned', ...amount }],
          rows: spend.money.map((column) => ({ ...column })),
        },
        groups('By category', spend.category),
        groups('By project', spend.project),
        groups('By vendor', spend.vendor),
        {
          name: 'Waiting by step',
          columns: [{ header: 'Step', key: 'name', width: 30 }, { header: 'Payments', key: 'count', width: 12 }, { header: 'Late', key: 'late', width: 10 }, { header: 'Still owed', key: 'amount', ...amount }],
          rows: waiting.steps.map(({ name, count, late, amount: owed }) => ({ name, count, late, amount: owed })),
        },
        {
          name: 'Filters',
          columns: [{ header: 'Filter', key: 'filter', width: 24 }, { header: 'Set to', key: 'value', width: 40 }],
          rows: [
            { filter: 'As on', value: today },
            { filter: 'Financial year', value: year === 'all' ? 'All years' : year },
            { filter: 'Project', value: scope.project === 'all' ? 'All' : scope.project },
            { filter: 'Department', value: scope.department === 'all' ? 'All' : scope.department },
            { filter: 'Branch', value: scope.branch === 'all' ? 'All' : scope.branch },
            { filter: 'Category', value: scope.category === 'all' ? 'All' : scope.category },
            { filter: 'Due from', value: dates.from || 'Any' },
            { filter: 'Due to', value: dates.to || 'Any' },
          ],
        },
      ]);
    } catch {
      toast({ title: 'The Excel file could not be made', variant: 'destructive' });
    } finally {
      setExporting(false);
    }
  }

  if (loading || mastersLoading || settingsLoading || stepsLoading)
    return (
      <div className="flex min-h-[55vh] items-center justify-center" role="status" aria-label="Loading the dashboard">
        <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
      </div>
    );

  const longestHorizon = Math.max(...ahead.horizons.map((horizon) => horizon.total));
  const longestStep = Math.max(...waiting.steps.map((step) => step.count));
  const longestAge = Math.max(...ages.map((age) => age.amount));
  const inWorkflow = waiting.steps.reduce((sum, step) => sum + step.count, 0);
  const reportLink = (href: string, label: string) =>
    canReports ? (
      <Link href={href} className="text-xs font-medium text-muted-foreground hover:text-foreground hover:underline">
        {label}
      </Link>
    ) : undefined;

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Repeat2}
        title="Recurring Payments"
        actions={
          <>
            {canAddPayment && (
              <Button asChild>
                <Link href="/recurring-payments/payments/new">
                  <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                  New payment
                </Link>
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">
                  {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <MoreHorizontal className="mr-2 h-4 w-4" aria-hidden="true" />}
                  More
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                {canAddMaster && (
                  <DropdownMenuItem asChild>
                    <Link href="/recurring-payments/masters/new">
                      <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                      New master
                    </Link>
                  </DropdownMenuItem>
                )}
                {canExport && !error && (
                  <DropdownMenuItem disabled={exporting} onSelect={() => void exportExcel()}>
                    <FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />
                    Export to Excel
                  </DropdownMenuItem>
                )}
                {/* The data is live already; this re-reads the clock the "today" figures go by. */}
                <DropdownMenuItem onSelect={refresh}>
                  <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
                  Refresh
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      {error && <ReportErrorBanner message="The payments could not be read, so there are no figures to show. Check your connection, or that you still have access, and open the page again." />}
      {mastersError && !error && <ReportErrorBanner message="The recurring masters could not be read, so the amounts ahead leave out cycles not raised yet, and nothing below says what is wrong with a master." />}

      <FilterBar
        activeCount={filterCount}
        onClear={clearFilters}
        summary={
          <span className="inline-flex items-center gap-1.5">
            Year covers spend only
            <InfoTip label="What the filters cover">
              The figures at the top, what needs attention, the days ahead, the waiting steps and the overdue ages show how things stand today, whatever year a payment belongs to. The year and the dates choose, by due date, what the money-out chart, “Where it goes” and “Top vendors” cover. Project, department, branch and category narrow everything.
            </InfoTip>
          </span>
        }
      >
        <FilterSelect label="Financial year" value={year} all="All years" options={options.years.map((value) => ({ value, label: `FY ${value}` }))} onChange={setYear} />
        <FilterSelect label="Project" value={scope.project} all="All projects" options={options.projects} onChange={pick('project')} className="sm:max-w-[13rem]" />
        <FilterSelect label="Department" value={scope.department} all="All departments" options={options.departments} onChange={pick('department')} className="sm:max-w-[13rem]" />
        <RpMoreFilters activeCount={moreCount}>
          <RpFilterField label="Branch" htmlFor="rp-dash-branch">
            <FilterSelect id="rp-dash-branch" label="Branch" value={scope.branch} all="All branches" options={options.branches} onChange={pick('branch')} />
          </RpFilterField>
          <RpFilterField label="Category" htmlFor="rp-dash-category">
            <FilterSelect id="rp-dash-category" label="Category" value={scope.category} all="All categories" options={options.categories} onChange={pick('category')} />
          </RpFilterField>
          <RpFilterField label="Spend due from" htmlFor="rp-dash-from">
            <Input id="rp-dash-from" type="date" value={dates.from} max={dates.to || undefined} onChange={(event) => setDates((current) => ({ ...current, from: event.target.value }))} />
          </RpFilterField>
          <RpFilterField label="Spend due to" htmlFor="rp-dash-to">
            <Input id="rp-dash-to" type="date" value={dates.to} min={dates.from || undefined} onChange={(event) => setDates((current) => ({ ...current, to: event.target.value }))} />
          </RpFilterField>
        </RpMoreFilters>
      </FilterBar>

      {/* With the payments refused, every figure would read ₹0 as if nothing were owed. */}
      {error ? null : !payments.length && !masters.length && !mastersError ? (
        <RpEmpty className="min-h-56">
          <span>
            No payments yet. Set up a recurring master for each bill that repeats, and its payments are raised for you every cycle.
            {canAddMaster && (
              <Link href="/recurring-payments/masters/new" className="ml-1 font-medium text-foreground underline">
                Set up the first one
              </Link>
            )}
          </span>
        </RpEmpty>
      ) : (
        <>
          <RpStatStrip label="As things stand today" figures={figures} />

          <RpFindings
            title="Needs attention"
            empty="No long-overdue payments, missed steps, missing cycles, bills held back from Expenses or agreements about to end."
            findings={attention.map((item) => {
              const link = attentionLinks[item.key];
              return {
                ...item,
                action: link.href ? (
                  <Button asChild size="sm" variant="outline" className="h-7 shrink-0 px-2.5 text-xs">
                    <Link href={link.href} aria-label={`${link.label}: ${item.title}`}>
                      {link.label}
                    </Link>
                  </Button>
                ) : undefined,
              };
            })}
          />

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <RpPanel
              className="xl:col-span-2"
              icon={IndianRupee}
              title={`Money out by ${year === 'all' ? 'year' : 'month'}, ${yearName}`}
              info="By due date. Billed or expected is the bill once it is received and the estimate until then; cancelled, waived and rejected payments are left out. Paid is what has been paid against the payments due in that period, whenever it was paid. Not raised yet is what active masters will bill in the periods ahead, at their set amounts."
              aside={<RpLegend items={[{ label: 'Billed or expected', color: series.blue }, { label: 'Paid', color: series.aqua }, { label: 'Not raised yet', color: series.muted }]} />}
            >
              <MoneyOutChart data={spend.money} unit={year === 'all' ? 'year' : 'month'} />
              <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {(
                  [
                    ['Billed or expected', spend.soFar.raised],
                    ['Paid', spend.soFar.paid],
                    ['Still owed', spend.soFar.owed],
                    ['Not raised yet', spend.soFar.planned],
                  ] as const
                ).map(([label, value]) => (
                  <span key={label}>
                    {label} <b className="font-semibold tabular-nums text-foreground">{currency(value)}</b>
                  </span>
                ))}
              </p>
            </RpPanel>

            <RpPanel
              icon={CalendarClock}
              title="The days ahead"
              info="What falls due from today: payments already raised, at what is still owed, plus cycles the masters have not raised yet. Each line includes the ones above it, except what is already due."
              aside={reportLink(`${REPORTS}/cash-flow`, 'Forecast')}
            >
              <div className="mb-3 flex items-baseline justify-between gap-3 border-b pb-3 text-[13px]">
                <span>
                  <span className="font-medium">Already due</span>
                  <span className="ml-1.5 text-xs text-muted-foreground">{plural(ahead.alreadyDue.count, 'payment')}</span>
                </span>
                <span className="font-semibold tabular-nums">{currency(ahead.alreadyDue.amount)}</span>
              </div>
              <BarRows
                longest={longestHorizon}
                rows={ahead.horizons.map((horizon) => ({
                  id: String(horizon.days),
                  name: `Next ${horizon.days} days`,
                  note: plural(horizon.count, 'payment'),
                  figure: <span className="font-semibold">{currency(horizon.total)}</span>,
                  segments: [
                    { value: horizon.raised, color: series.blue },
                    { value: horizon.planned, color: series.muted },
                  ],
                }))}
              />
              <div className="mt-3">
                <RpLegend items={[{ label: 'Raised', color: series.blue }, { label: `Not raised yet (${inrShort(ahead.horizons[ahead.horizons.length - 1].planned)} of the 90 days)`, color: series.muted }]} />
              </div>
            </RpPanel>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <RpPanel
              icon={PieChart}
              title={`Where it goes, ${yearName}`}
              info="Payments due in the chosen period, at the bill or, until it is received, the estimate."
              aside={<ViewSwitch label="Group spend by" value={spendBy} onChange={setSpendBy} options={[{ value: 'category', label: 'Category' }, { value: 'project', label: 'Project' }]} />}
            >
              <RpBarList rows={spend[spendBy].slice(0, TOP).map((group) => ({ name: group.name, value: group.amount }))} total={spend.total} empty="No payments fall in this period." />
            </RpPanel>
            <RpPanel icon={Store} title={`Top vendors, ${yearName}`} info="The vendors billed most in the chosen period, at the bill or, until it is received, the estimate." aside={reportLink(`${REPORTS}/vendor-spend`, 'All vendors')}>
              <RpBarList rows={spend.vendor.slice(0, TOP).map((group) => ({ name: group.name, value: group.amount }))} total={spend.total} empty="No payments fall in this period." />
            </RpPanel>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <RpPanel
              icon={ListChecks}
              title="Waiting at each step"
              info="Payments at each step of the bill now, and then on their way to being paid. Late means past the deadline set for that step, which allows for working hours and holidays; with Expenses, more than 7 days."
              aside={reportLink(`${REPORTS}/pending-work`, 'Pending work')}
            >
              {inWorkflow ? (
                <>
                  <BarRows
                    longest={longestStep}
                    rows={waiting.steps.map((step) => ({
                      id: step.id,
                      name: step.name,
                      note: step.amount ? `${inrShort(step.amount)} owed` : undefined,
                      figure: (
                        <>
                          <span className="font-semibold">{step.count.toLocaleString('en-IN')}</span>
                          <LateMark count={step.late} />
                        </>
                      ),
                      segments: [
                        { value: step.count - step.late, color: series.blue },
                        { value: step.late, color: series.orange },
                      ],
                      href: step.count ? pendingWork({ step: step.id }) : undefined,
                    }))}
                  />
                  <div className="mt-3">
                    <RpLegend items={[{ label: 'In time', color: series.blue }, { label: 'Late', color: series.orange }]} />
                  </div>
                </>
              ) : (
                <RpEmpty>Nothing is waiting at a step.</RpEmpty>
              )}
              {waiting.notStarted > 0 && <p className="mt-3 text-xs text-muted-foreground">{plural(waiting.notStarted, 'open payment')} not started yet.</p>}
            </RpPanel>
            <RpPanel
              icon={Timer}
              title="Overdue by age"
              info="What is still owed on overdue payments, by days since the grace period ended (since the due date, where there is no grace)."
              aside={canPayments ? reportLink('/recurring-payments/overdue', 'Overdue list') : undefined}
            >
              {headline.overdue.count ? (
                <BarRows
                  longest={longestAge}
                  rows={ages.map((age) => ({
                    id: age.key,
                    name: age.label,
                    note: plural(age.count, 'payment'),
                    figure: <span className="font-semibold">{currency(age.amount)}</span>,
                    segments: [{ value: age.amount, color: series.orange }],
                    href: age.count ? dueList('/recurring-payments/overdue', { bucket: age.key }) : undefined,
                  }))}
                />
              ) : (
                <RpEmpty>Nothing is overdue.</RpEmpty>
              )}
            </RpPanel>
          </div>
        </>
      )}
    </div>
  );
}
