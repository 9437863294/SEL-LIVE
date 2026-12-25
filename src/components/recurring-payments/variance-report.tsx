'use client';

/**
 * Bill Variance: bills that differ from what was expected, or from the bill before them, and masters
 * whose rate has moved over the year. The dashboard links here with its filters in the URL.
 */

import { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, Scale, TrendingUp } from 'lucide-react';
import { FilterBar } from '@/components/shared/filter-bar';
import { Pager } from '@/components/shared/pager';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { currency, isOpenObligation } from '@/lib/recurring-payments';
import { financialYearOf, financialYearsOf, formatDay } from '@/lib/recurring-payments-analytics';
import type { ExcelSheet } from '@/lib/report-excel';
import { cn } from '@/lib/utils';
import { departmentNameOf, excelDay, inScope, isInPeriod, namesUsed, periodLine, plural, projectNameOf, type ScopeNames } from './dashboard/figures';
import { FilterSelect } from './dashboard/parts';
import { ReportFrame } from './report-frame';
import { ReportLoading } from './report-ui';
import { RP_PIN_START, RP_PIN_START_HEAD, RpFilterField, RpMoreFilters, RpStatStrip, useRpSeries, RP_TITLE } from './rp-ui';
import { useGlobalScopes } from './use-global-scopes';
import { useMasters, useObligations, useRpSettings, useToday } from './use-rp-data';
import { billRows, rateChanges, varianceLines, varianceTotals, type VarianceBasis } from './variance-figures';

const PAGE_SIZE = 50;

const signed = (value: number) => `${value < 0 ? '−' : '+'}${currency(Math.abs(value))}`;
const signedPercent = (value: number) => `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(1)}%`;
/** Dearer reads red and cheaper green; the sign says it too. */
const toneOf = (value: number) => (value > 0 ? 'text-rose-700' : value < 0 ? 'text-emerald-700' : undefined);

interface Filters {
  search: string;
  year: string;
  basis: VarianceBasis;
  direction: 'both' | 'over' | 'under';
  minimum: string;
  bills: 'all' | 'open';
  category: string;
  vendor: string;
  project: string;
  department: string;
  branch: string;
}

function defaultFilters(today: string): Filters {
  return { search: '', year: financialYearOf(today), basis: 'expected', direction: 'both', minimum: '', bills: 'all', category: 'all', vendor: 'all', project: 'all', department: 'all', branch: 'all' };
}

/** `?year=all&open=1&direction=over&min=20&category=…` — what the dashboard's findings pass. */
function filtersFromQuery(params: URLSearchParams, today: string): Filters {
  const defaults = defaultFilters(today);
  const text = (key: string, otherwise: string) => (params.get(key) || '').trim() || otherwise;
  const direction = text('direction', 'both');
  return {
    ...defaults,
    year: text('year', defaults.year),
    basis: text('basis', 'expected') === 'previous' ? 'previous' : 'expected',
    direction: direction === 'over' || direction === 'under' ? direction : 'both',
    minimum: Number(params.get('min')) > 0 ? String(Number(params.get('min'))) : '',
    bills: params.get('open') === '1' ? 'open' : 'all',
    category: text('category', 'all'),
    vendor: text('vendor', 'all'),
    project: text('project', 'all'),
    department: text('department', 'all'),
    branch: text('branch', 'all'),
  };
}

function VarianceReportView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const series = useRpSeries();
  const { rows: payments, loading, error } = useObligations();
  const { rows: masters, loading: mastersLoading } = useMasters();
  const { settings, loading: settingsLoading } = useRpSettings();
  const { projects, departments } = useGlobalScopes();
  const { today } = useToday();
  const [filters, setFilters] = useState(() => filtersFromQuery(new URLSearchParams(searchParams?.toString() || ''), today));
  const [page, setPage] = useState(1);

  const change = (next: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...next }));
    setPage(1);
  };

  const names = useMemo<ScopeNames>(
    () => ({ projects: new Map(projects.map((project) => [project.id, project.projectName])), departments: new Map(departments.map((department) => [department.id, department.name])) }),
    [projects, departments],
  );
  // Over every payment, before any filter: a bill's "previous" is often in another year.
  const bills = useMemo(() => billRows(payments), [payments]);
  const options = useMemo(() => {
    const billed = bills.map((row) => row.payment);
    return {
      years: financialYearsOf(billed, today),
      categories: namesUsed(billed, (payment) => payment.category),
      vendors: [...new Set(billed.map((payment) => payment.vendorName).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
      projects: namesUsed(billed, (payment) => projectNameOf(payment, names)),
      departments: namesUsed(billed, (payment) => departmentNameOf(payment, names)),
      branches: namesUsed(billed, (payment) => payment.branchName),
    };
  }, [bills, names, today]);

  // A link may name a project or department by its id; the pickers and the match go by name.
  const scope = useMemo(
    () => ({ project: names.projects.get(filters.project) ?? filters.project, department: names.departments.get(filters.department) ?? filters.department, branch: filters.branch, category: filters.category }),
    [filters.project, filters.department, filters.branch, filters.category, names],
  );
  const limit = Number(settings.controls.varianceWarningPercent || 0);
  const { basis } = filters;
  const checked = useMemo(() => {
    const words = filters.search.trim().toLowerCase();
    return bills.filter(
      ({ payment }) =>
        isInPeriod(payment.dueDate, { year: filters.year, from: '', to: '' }) &&
        inScope(payment, scope, names) &&
        (filters.vendor === 'all' || payment.vendorName === filters.vendor) &&
        (filters.bills === 'all' || isOpenObligation(payment)) &&
        (!words || `${payment.title} ${payment.vendorName} ${payment.category} ${payment.billNumber || ''}`.toLowerCase().includes(words)),
    );
  }, [bills, filters, scope, names]);
  const totals = useMemo(() => varianceTotals(checked, basis, limit), [checked, basis, limit]);
  const lines = useMemo(() => varianceLines(checked, { basis, direction: filters.direction, minimumPercent: Number(filters.minimum) || 0 }), [checked, basis, filters.direction, filters.minimum]);
  const rates = useMemo(() => rateChanges(checked, masters), [checked, masters]);

  const net = lines.reduce((sum, line) => sum + line.difference.amount, 0);
  const pages = Math.max(1, Math.ceil(lines.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const shown = lines.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const against = basis === 'expected' ? 'the expected amount' : 'the previous bill';

  const defaults = defaultFilters(today);
  const changedKeys = (Object.keys(defaults) as Array<keyof Filters>).filter((key) => key !== 'search' && filters[key] !== defaults[key]);
  const moreCount = changedKeys.filter((key) => !['year', 'basis', 'direction'].includes(key)).length;

  function sheets(): ExcelSheet[] {
    const money = { width: 16, numFmt: '#,##0.00' };
    const day = { width: 14, numFmt: 'dd-mmm-yyyy' };
    return [
      {
        name: 'Bills that differ',
        columns: [
          { header: 'Payment', key: 'title', width: 38 },
          { header: 'Vendor', key: 'vendor', width: 28 },
          { header: 'Category', key: 'category', width: 22 },
          { header: 'Project', key: 'project', width: 24 },
          { header: 'Bill number', key: 'billNumber', width: 18 },
          { header: 'Due date', key: 'due', ...day },
          { header: 'Expected', key: 'expected', ...money },
          { header: 'Previous bill', key: 'previous', ...money },
          { header: 'Bill', key: 'bill', ...money },
          { header: basis === 'expected' ? 'Against expected' : 'Against previous bill', key: 'difference', width: 20, numFmt: '#,##0.00' },
          { header: 'Difference %', key: 'percent', width: 14, numFmt: '0.0' },
          { header: 'Maximum', key: 'maximum', ...money },
          { header: 'Over maximum', key: 'overMaximum', width: 14 },
          { header: 'Status', key: 'status', width: 20 },
        ],
        rows: lines.map((line) => ({
          title: line.payment.title,
          vendor: line.payment.vendorName,
          category: line.payment.category,
          project: projectNameOf(line.payment, names),
          billNumber: line.payment.billNumber || '',
          due: excelDay(line.payment.dueDate),
          expected: line.expected || null,
          previous: line.previous || null,
          bill: line.bill,
          difference: line.difference.amount,
          percent: line.difference.percent,
          maximum: line.maximum || null,
          overMaximum: line.overMaximum ? 'Yes' : '',
          status: line.payment.status,
        })),
      },
      {
        name: 'Rates that have moved',
        columns: [
          { header: 'Master', key: 'title', width: 34 },
          { header: 'Vendor', key: 'vendorName', width: 28 },
          { header: 'Category', key: 'category', width: 22 },
          { header: 'Amount type', key: 'amountType', width: 14 },
          { header: 'First bill due', key: 'firstDue', ...day },
          { header: 'First bill', key: 'first', ...money },
          { header: 'Latest bill due', key: 'latestDue', width: 16, numFmt: 'dd-mmm-yyyy' },
          { header: 'Latest bill', key: 'latest', ...money },
          { header: 'Change', key: 'change', ...money },
          { header: 'Change %', key: 'percent', width: 12, numFmt: '0.0' },
          { header: 'Bills', key: 'bills', width: 8 },
        ],
        rows: rates.moved.map((rate) => ({ ...rate, firstDue: excelDay(rate.firstDue), latestDue: excelDay(rate.latestDue) })),
      },
    ];
  }

  return (
    <ReportFrame
      id="variance"
      loading={loading || mastersLoading || settingsLoading}
      error={error}
      sheets={sheets}
      period={periodLine(filters.year, `Against ${against}`, filters.category, filters.vendor, scope.project, scope.department, filters.branch, filters.bills === 'open' && 'Unpaid bills only', filters.direction === 'over' && 'Over only', filters.direction === 'under' && 'Under only', filters.minimum && `${filters.minimum}% or more`)}
    >
      <FilterBar
        className="print:hidden"
        search={{ value: filters.search, onChange: (search) => change({ search }), placeholder: 'Search payment, vendor, bill number' }}
        activeCount={changedKeys.length}
        onClear={() => {
          setFilters(defaults);
          setPage(1);
        }}
      >
        <FilterSelect label="Financial year" value={filters.year} all="All years" options={options.years.map((value) => ({ value, label: `FY ${value}` }))} onChange={(year) => change({ year })} />
        <FilterSelect label="Compare with" value={basis} options={[{ value: 'expected', label: 'Against expected' }, { value: 'previous', label: 'Against previous bill' }]} onChange={(value) => change({ basis: value as VarianceBasis })} />
        <FilterSelect label="Over or under" value={filters.direction} options={[{ value: 'both', label: 'Over and under' }, { value: 'over', label: 'Over only' }, { value: 'under', label: 'Under only' }]} onChange={(value) => change({ direction: value as Filters['direction'] })} />
        <RpMoreFilters activeCount={moreCount}>
          <RpFilterField label="Category" htmlFor="rp-var-category">
            <FilterSelect id="rp-var-category" label="Category" value={filters.category} all="All categories" options={options.categories} onChange={(category) => change({ category })} />
          </RpFilterField>
          <RpFilterField label="Vendor" htmlFor="rp-var-vendor">
            <FilterSelect id="rp-var-vendor" label="Vendor" value={filters.vendor} all="All vendors" options={options.vendors} onChange={(vendor) => change({ vendor })} />
          </RpFilterField>
          <RpFilterField label="Differs by at least (%)" htmlFor="rp-var-min">
            <Input id="rp-var-min" type="number" inputMode="decimal" min={0} step="any" value={filters.minimum} placeholder="Any difference" onChange={(event) => change({ minimum: event.target.value })} />
          </RpFilterField>
          <RpFilterField label="Bills" htmlFor="rp-var-bills">
            <FilterSelect id="rp-var-bills" label="Bills" value={filters.bills} options={[{ value: 'all', label: 'Paid and unpaid' }, { value: 'open', label: 'Unpaid only' }]} onChange={(value) => change({ bills: value as Filters['bills'] })} />
          </RpFilterField>
          <RpFilterField label="Project" htmlFor="rp-var-project">
            <FilterSelect id="rp-var-project" label="Project" value={scope.project} all="All projects" options={options.projects} onChange={(project) => change({ project })} />
          </RpFilterField>
          <RpFilterField label="Department" htmlFor="rp-var-department">
            <FilterSelect id="rp-var-department" label="Department" value={scope.department} all="All departments" options={options.departments} onChange={(department) => change({ department })} />
          </RpFilterField>
          <RpFilterField label="Branch" htmlFor="rp-var-branch">
            <FilterSelect id="rp-var-branch" label="Branch" value={filters.branch} all="All branches" options={options.branches} onChange={(branch) => change({ branch })} />
          </RpFilterField>
        </RpMoreFilters>
      </FilterBar>

      <RpStatStrip
        label="Bill variance"
        figures={[
          { label: 'Bills checked', value: totals.checked.toLocaleString('en-IN'), accent: series.blue, note: totals.unchecked ? `${plural(totals.unchecked, 'bill')} with nothing to compare` : 'every bill received', info: `Bills received in this period that could be compared with ${against}. The over or under choice and the percentage narrow the table, not these figures.` },
          {
            label: 'Past the limit',
            value: limit > 0 ? totals.pastLimit.toLocaleString('en-IN') : 'Off',
            accent: '#d97706',
            alert: totals.pastLimit > 0,
            note: limit > 0 ? `${limit}% or more, over or under` : 'no limit set in Settings',
            info: 'The variance limit is set in Settings, under Organization Controls.',
          },
          { label: 'Billed over', value: currency(totals.over), accent: '#e11d48', note: plural(totals.overCount, 'bill') },
          { label: 'Billed under', value: currency(totals.under), accent: series.aqua, note: plural(totals.underCount, 'bill') },
          { label: 'Over the maximum', value: totals.overMaximum.toLocaleString('en-IN'), accent: '#7c3aed', alert: totals.overMaximum > 0, note: totals.overMaximum === 1 ? 'bill' : 'bills', info: 'Bills above the maximum amount set on their master when the payment was raised.' },
        ]}
      />

      <TableCard
        icon={Scale}
        title="Bills that differ"
        count={lines.length}
        noun="bill"
        description={`Bills that are not the same as ${against}, the largest rupee difference first. Cancelled, waived and rejected payments are left out.`}
        descriptionAs="info"
        footer={lines.length > PAGE_SIZE ? <Pager page={current} pages={pages} total={lines.length} pageSize={PAGE_SIZE} onPage={setPage} /> : undefined}
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={RP_PIN_START_HEAD}>Payment</TableHead>
              <TableHead>Vendor</TableHead>
              <TableHead>Due</TableHead>
              <TableHead className="text-right">{basis === 'expected' ? 'Expected' : 'Previous bill'}</TableHead>
              <TableHead className="text-right">Bill</TableHead>
              <TableHead className="text-right">Difference</TableHead>
              <TableHead className="text-right">Change</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">{basis === 'expected' ? 'Previous bill' : 'Expected'}</TableHead>
              <TableHead className="text-right">Maximum</TableHead>
              <TableHead>Category</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((line) => {
              const { payment, difference } = line;
              const href = `/recurring-payments/payments/${payment.id}`;
              const [base, other] = basis === 'expected' ? [line.expected, line.previous] : [line.previous, line.expected];
              return (
                <TableRow key={payment.id} className="cursor-pointer" onClick={() => router.push(href)}>
                  <TableCell className={RP_PIN_START}>
                    <Link href={href} onClick={(event) => event.stopPropagation()} className={cn(RP_TITLE, 'hover:underline')} title={payment.title}>
                      {payment.title}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <span className="block max-w-[10rem] truncate" title={payment.vendorName}>{payment.vendorName || '—'}</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatDay(payment.dueDate)}</TableCell>
                  <TableCell className="text-right tabular-nums">{currency(base)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{currency(line.bill)}</TableCell>
                  <TableCell className={cn('whitespace-nowrap text-right font-semibold tabular-nums', toneOf(difference.amount))}>{signed(difference.amount)}</TableCell>
                  <TableCell className={cn('text-right tabular-nums', toneOf(difference.amount))}>{signedPercent(difference.percent)}</TableCell>
                  <TableCell className="whitespace-nowrap"><StatusBadge status={payment.status} /></TableCell>
                  <TableCell className="text-right tabular-nums">{other ? currency(other) : '—'}</TableCell>
                  <TableCell className={cn('text-right tabular-nums', line.overMaximum && 'font-semibold text-rose-700')}>
                    {line.maximum ? (
                      <span className="inline-flex items-center gap-1">
                        {line.overMaximum && <AlertTriangle className="h-3.5 w-3.5" aria-label="The bill is over this" />}
                        {currency(line.maximum)}
                      </span>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  <TableCell>
                    <span className="block max-w-[10rem] truncate" title={payment.category}>{payment.category || '—'}</span>
                  </TableCell>
                </TableRow>
              );
            })}
            {!lines.length && <TableEmpty colSpan={11}>{totals.checked ? 'No bill differs by this much.' : 'No bills to compare in this period.'}</TableEmpty>}
          </TableBody>
          {lines.length > 0 && (
            <TableFooter>
              <TableRow>
                <TableCell className={RP_PIN_START}>Net of {plural(lines.length, 'bill')}</TableCell>
                <TableCell colSpan={4} />
                <TableCell className={cn('text-right tabular-nums', toneOf(net))}>{signed(net)}</TableCell>
                <TableCell colSpan={5} />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </TableCard>

      <TableCard
        icon={TrendingUp}
        title="Rates that have moved"
        count={rates.moved.length}
        noun="master"
        description="Each master’s first bill of the period against its latest, whatever the comparison chosen above. Masters billed once in the period have nothing to compare."
        descriptionAs="info"
        footer={
          rates.steady || rates.single
            ? [rates.steady && `${plural(rates.steady, 'master')} with the same bill at the start and the end`, rates.single && `${plural(rates.single, 'master')} billed once`].filter(Boolean).join(' · ')
            : undefined
        }
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={RP_PIN_START_HEAD}>Master</TableHead>
              <TableHead>Vendor</TableHead>
              <TableHead>Amount type</TableHead>
              <TableHead className="text-right">First bill</TableHead>
              <TableHead>First due</TableHead>
              <TableHead className="text-right">Latest bill</TableHead>
              <TableHead>Latest due</TableHead>
              <TableHead className="text-right">Change</TableHead>
              <TableHead className="text-right">Change %</TableHead>
              <TableHead className="text-right">Bills</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rates.moved.map((rate) => {
              const href = `/recurring-payments/masters/${rate.masterId}`;
              return (
                <TableRow key={rate.masterId} className="cursor-pointer" onClick={() => router.push(href)}>
                  <TableCell className={RP_PIN_START}>
                    <Link href={href} onClick={(event) => event.stopPropagation()} className={cn(RP_TITLE, 'hover:underline')} title={rate.title}>
                      {rate.title}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <span className="block max-w-[10rem] truncate" title={rate.vendorName}>{rate.vendorName || '—'}</span>
                  </TableCell>
                  <TableCell>{rate.amountType}</TableCell>
                  <TableCell className="text-right tabular-nums">{currency(rate.first)}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDay(rate.firstDue)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{currency(rate.latest)}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDay(rate.latestDue)}</TableCell>
                  <TableCell className={cn('whitespace-nowrap text-right font-semibold tabular-nums', toneOf(rate.change))}>{signed(rate.change)}</TableCell>
                  <TableCell className={cn('text-right tabular-nums', toneOf(rate.change))}>{signedPercent(rate.percent)}</TableCell>
                  <TableCell className="text-right tabular-nums">{rate.bills}</TableCell>
                </TableRow>
              );
            })}
            {!rates.moved.length && <TableEmpty colSpan={10}>No master’s bill has changed in this period.</TableEmpty>}
          </TableBody>
        </Table>
      </TableCard>
    </ReportFrame>
  );
}

export default function VarianceReport() {
  return (
    <Suspense fallback={<ReportLoading />}>
      <VarianceReportView />
    </Suspense>
  );
}
