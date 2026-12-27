'use client';

/**
 * Bill Tracking reports: the hub (`/bill-tracking/reports`) and every report view
 * (`/bill-tracking/reports/[kind]`, plus the Ageing and Deductions pages).
 *
 * Reports are computed on the server from the database — the legacy workbook's QUERY/IMPORTRANGE
 * sheets are rebuilt here, not re-run. Each offers the filters it applies (`reportScope`), exports to
 * Excel / CSV / branded print with those filters named, and drills down to the bills behind any figure.
 * Reports are of what was billed: bills not yet raised to the client are left out, and each says so.
 */

import { useState } from 'react';
import Link from 'next/link';
import { BarChart3, BookOpen, CalendarRange, ChevronRight, FileWarning, Gauge, Hourglass, Landmark, Layers, ListChecks, MapPin, PiggyBank, Receipt, Scale, Scissors, ScrollText, Search, TrendingUp, Users, Wallet } from 'lucide-react';

import { ClampedText } from '@/components/shared/clamped-text';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/shared/page-header';
import { cn } from '@/lib/utils';
import { StatusBadge } from '@/components/shared/status-badge';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { effectiveDeductions, isHeldAsRetention, monthLabel, type LedgerLine } from '@/lib/bill-tracking/calculations';
import { AGEING_BASIS_LABELS, RETENTION_STATUS_LABELS, type DeductionTypeMaster, type RetentionRelease } from '@/lib/bill-tracking/types';
import { categoryName } from '@/lib/bill-tracking/categories';
import type { CertificationTotals } from '@/lib/bill-tracking/certification';
import { formatINR, sumBy } from '@/lib/bill-tracking/money';
import type { AgeingReport, BillTotals, CollectionLine, ExceptionItem, ForecastItem, ForecastSource, ForecastWindow, GroupRow, MonthlySummaryRow, RetentionRow, TargetPerformanceRow } from '@/lib/bill-tracking/reports';

import { useBtQuery, useLookups } from './bt-client';
import { BillFilterBar, NO_VALUE, useAppliedFilters, useBalanceYear, useUrlFilters, type FilterScope, type UrlFilters } from './bt-filters';
import { SearchSelect, weekLabel } from './bt-pickers';
import { ToolbarDate, ToolbarSelect } from './bt-toolbar';
import { BtTable, type BtColumn } from './bt-table';
import { TotalsStrip, type BillRow } from './bill-register';
import { AgeingBadge, Amount, BtEmpty, BtError, BtLoading, DrillLink, ExportMenu, InfoTip, Notice, PaymentStatusBadge, RunningNumber, ShortDate, StatStrip, TransactionTypeText, dateText, paymentStatusText, percentText, toQuery, type ExportColumn, type ExportSpec } from './bt-ui';

/* ── hub ─────────────────────────────────────────────────────────────────── */

const REPORTS: { kind: string; title: string; description: string; icon: React.ElementType; href?: string }[] = [
  { kind: 'monthly', title: 'Month-wise summary', description: 'Taxable by category, GST, statutory deductions, retention, mobilisation advance, net, received and collection — per month (the legacy summary sheet).', icon: CalendarRange },
  { kind: 'pi', title: 'Month-wise PI report', description: 'The same summary for proforma-invoice (PI) rows only.', icon: Receipt },
  { kind: 'not-received', title: 'Not received', description: 'Every bill with money outstanding, with delay days, last receipt, follow-up and promise.', icon: FileWarning },
  { kind: 'site-wise', title: 'Site-wise', description: 'One project’s bills with the full deduction breakdown and totals. A certified bill shows the deductions the client certified.', icon: MapPin },
  { kind: 'project-wise', title: 'Project-wise', description: 'Billing, deductions, received, outstanding, retention, oldest outstanding and average collection days per project.', icon: Layers },
  { kind: 'client-wise', title: 'Client-wise', description: 'Billing, received, outstanding, retention and payment cycle per client.', icon: Users },
  { kind: 'dgm-office', title: 'DGM office-wise', description: 'The same measures by DGM office.', icon: Landmark },
  { kind: 'bill-type', title: 'Bill type', description: 'Taxable, GST, net, collected and outstanding by bill type or category.', icon: ListChecks },
  { kind: 'collections', title: 'Collections', description: 'Receipts by receipt date, with month totals.', icon: Wallet },
  { kind: 'deductions', title: 'Deductions', description: 'Every deduction head by project, client, month, FY or bill type. Once the client certifies a bill, its certified deductions count instead of the raised ones.', icon: Scissors, href: '/bill-tracking/deductions' },
  { kind: 'retention', title: 'Retention', description: 'Retention held, released and balance by project.', icon: PiggyBank, href: '/bill-tracking/retention' },
  { kind: 'ageing', title: 'Ageing', description: 'Outstanding by ageing bucket, as on any date, by project, client or DGM office.', icon: Hourglass, href: '/bill-tracking/ageing' },
  { kind: 'certification', title: 'Raised vs certified', description: 'Per project: bills certified and awaiting, raised vs certified net, what the client changed, notes raised and the credit / debit notes still to raise for a changed taxable or GST.', icon: Scale },
  { kind: 'exceptions', title: 'Exceptions', description: 'Mismatches, over-receipts, old outstanding, missed promises, missing follow-ups.', icon: FileWarning },
  { kind: 'forecast', title: 'Collection forecast', description: 'Expected collections from promises, expected and due dates.', icon: TrendingUp },
  { kind: 'performance', title: 'Collection performance', description: 'Target vs actual by week, project, DGM office or collection owner.', icon: Gauge },
  { kind: 'project-ledger', title: 'Project bill ledger', description: 'Date-wise debit/credit ledger of one project’s bills and receipts.', icon: BookOpen },
  { kind: 'client-ledger', title: 'Client bill ledger', description: 'The same ledger for one client — for reconciliation with the client.', icon: ScrollText },
];

/** The hub's sections, in reading order: each report sits in the first whose list names it. */
const REPORT_GROUPS: { title: string; hint: string; kinds: string[]; tile: string }[] = [
  { title: 'Monthly summaries', hint: 'The legacy summary sheets, month by month', kinds: ['monthly', 'pi'], tile: 'bg-emerald-50 text-emerald-700' },
  { title: 'Outstanding & collections', hint: 'What is owed, how old it is, and what is coming in', kinds: ['not-received', 'ageing', 'collections', 'forecast', 'performance'], tile: 'bg-sky-50 text-sky-700' },
  { title: 'By project, client & type', hint: 'The same measures cut different ways', kinds: ['project-wise', 'site-wise', 'client-wise', 'dgm-office', 'bill-type'], tile: 'bg-violet-50 text-violet-700' },
  { title: 'Deductions & retention', hint: 'Every head, and retention held and released', kinds: ['deductions', 'retention'], tile: 'bg-amber-50 text-amber-700' },
  { title: 'Certification & checks', hint: 'Raised vs certified, and what needs attention', kinds: ['certification', 'exceptions'], tile: 'bg-rose-50 text-rose-700' },
  { title: 'Ledgers', hint: 'Date-wise debit and credit, for reconciliation', kinds: ['project-ledger', 'client-ledger'], tile: 'bg-slate-100 text-slate-700' },
];

export function ReportsHub() {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const matches = (report: (typeof REPORTS)[number]) => !needle || `${report.title} ${report.description}`.toLowerCase().includes(needle);
  const groups = REPORT_GROUPS.map((group) => ({ ...group, reports: group.kinds.flatMap((kind) => REPORTS.find((report) => report.kind === kind) ?? []).filter(matches) })).filter((group) => group.reports.length);
  return (
    <div className="space-y-5">
      <PageHeader icon={BarChart3} title="Reports" />
      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <Input aria-label="Find a report" placeholder={`Find a report — ${REPORTS.length} in all`} value={query} onChange={(event) => setQuery(event.target.value)} className="pl-9" />
      </div>
      {groups.length === 0 ? <BtEmpty title="No report matches" description="Try another word, or clear the search." /> : null}
      {groups.map((group) => (
        <section key={group.title} className="space-y-2.5">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-slate-200 pb-1.5">
            <h2 className="text-sm font-semibold text-slate-900">{group.title}</h2>
            <span className="text-xs text-slate-500">{group.hint}</span>
            <span className="ml-auto rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">{group.reports.length}</span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {group.reports.map((report) => {
              const Icon = report.icon;
              return (
                <Link
                  key={report.kind}
                  href={report.href ?? `/bill-tracking/reports/${report.kind}`}
                  title={report.description}
                  className="group flex min-w-0 items-start gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm transition hover:border-emerald-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', group.tile)} aria-hidden="true">
                    <Icon className="h-[18px] w-[18px]" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1 font-semibold text-slate-800 group-hover:text-emerald-800">
                      <span className="truncate">{report.title}</span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-emerald-600" aria-hidden="true" />
                    </span>
                    <span className="mt-0.5 line-clamp-2 block text-xs leading-relaxed text-slate-500">{report.description}</span>
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

/* ── shared bits ─────────────────────────────────────────────────────────── */

const titleOf = (kind: string) => REPORTS.find((report) => report.kind === kind)?.title ?? 'Report';

type Params = Record<string, string | undefined>;
type Option = { value: string; label: string };

/** What a report is grouped by, where it can be chosen; the first is the one it opens on. */
const GROUPINGS: Record<string, { label: string; options: Option[] }> = {
  deductions: { label: 'Group by', options: [{ value: 'project', label: 'Project' }, { value: 'client', label: 'Client' }, { value: 'month', label: 'Month' }, { value: 'financialYear', label: 'Financial year' }, { value: 'billType', label: 'Sub category' }, { value: 'dgmOffice', label: 'DGM office' }] },
  ageing: { label: 'Rows', options: [{ value: 'project', label: 'Project' }, { value: 'client', label: 'Client' }, { value: 'dgmOffice', label: 'DGM office' }, { value: 'billType', label: 'Sub category' }] },
  'bill-type': { label: 'Group by', options: [{ value: 'billType', label: 'Sub category' }, { value: 'category', label: 'Main category' }] },
  performance: { label: 'By', options: [{ value: 'project', label: 'Project' }, { value: 'dgmOffice', label: 'DGM office' }, { value: 'owner', label: 'Collection owner' }] },
};

const SOURCE_LABELS: Record<ForecastSource, string> = { commitment: 'Client promise', expected_date: 'Expected payment date', due_date: 'Due date', target: 'Target' };

/**
 * The filters a report applies: all of the bar's, but a ledger reads only its project or client and
 * dates, target performance only its projects and year, and what is owed or held is read over every
 * year, so no year or bill date is offered there.
 */
function reportScope(kind: string, everyYear: boolean): FilterScope {
  const none = ['cert', 'mine'];
  switch (kind) {
    case 'project-ledger':
      return { only: ['fy', 'project', 'from', 'to'], dateLabel: 'Date' };
    case 'client-ledger':
      return { only: ['fy', 'client', 'project', 'from', 'to'], dateLabel: 'Date' };
    case 'targets':
    case 'performance':
      return { only: ['fy', 'project'] };
    case 'retention':
      return { hide: [...none, 'fy', 'from', 'to'] };
    case 'forecast':
      return { hide: everyYear ? [...none, 'fy', 'from', 'to'] : none };
    case 'collections':
      return { hide: none, dateLabel: 'Receipt date' };
    case 'pi':
      return { hide: [...none, 'pi'] };
    default:
      return { hide: none };
  }
}

interface ExceptionsData {
  summary: { kind: string; label: string; count: number; amount: number }[];
  rows: ExceptionItem[];
}

/** A kind of exception in words, as the report's own summary names it. */
const exceptionLabel = (data: Pick<ExceptionsData, 'summary'>, kind: string): string => data.summary.find((entry) => entry.kind === kind)?.label ?? kind;

/** Reports of receipts: a bill not yet raised leaves nothing out of them. */
const OF_RECEIPTS = ['collections', 'targets', 'performance'];

/** In the address, but no filter of the bills: they stay behind on a link to a list. */
const NOT_CARRIED = ['fy', 'page', 'pageSize', 'sort', 'dir', 'view', 'by', 'type', 'window', 'source', 'mine', 'cert'];

/** The addresses a report's figures open, carrying every filter in force. */
interface Drill {
  bills: (extra?: Params) => string;
  outstanding: (extra?: Params) => string;
}

/** The report's own date: today until another is chosen, and today again when that is cleared. */
export function AsOnDate({ filters }: { filters: UrlFilters }) {
  const { today } = useLookups();
  return <ToolbarDate label="As on" value={filters.get('asOf') || today} active={Boolean(filters.get('asOf'))} onChange={(value) => filters.set({ asOf: value && value !== today ? value : undefined })} />;
}

/** The reports with that date in view; elsewhere it is among the other filters. */
const HAS_AS_ON = ['ageing', 'not-received', 'site-wise', 'retention'];

/* ── the report view ─────────────────────────────────────────────────────── */

export function ReportView({ kind }: { kind: string }) {
  const lookups = useLookups();
  const balanceYear = useBalanceYear();
  const everyYear = balanceYear === 'all';
  const filters = useUrlFilters({ defaultFy: kind === 'ageing' ? balanceYear : undefined, fixedFy: kind === 'retention' || (kind === 'forecast' && everyYear) ? 'all' : undefined });
  const scope = reportScope(kind, everyYear);
  const applied = useAppliedFilters(filters, scope);
  const back = useBackNavigation('/bill-tracking/reports');
  const needsProject = kind === 'site-wise' || kind === 'project-ledger';
  const needsClient = kind === 'client-ledger';
  const blocked = (needsProject && !filters.get('project')) || (needsClient && !filters.get('client'));
  const { data: answer, loading, error, reload } = useBtQuery<Record<string, unknown>>(blocked ? null : `reports/${kind}?${filters.apiQuery()}`);
  // The forecast comes whole; the window and basis chosen narrow its rows, on screen and in an export.
  const data = answer && kind === 'forecast' ? narrowForecast(answer as unknown as ForecastData, filters) : answer;
  const isModulePage = kind === 'ageing' || kind === 'deductions';

  const grouping = GROUPINGS[kind];
  const grouped = grouping?.options.find((option) => option.value === filters.get('by')) ?? grouping?.options[0];
  const windows = (answer?.windows as ForecastWindow[] | undefined) ?? [];
  const choose = (key: string) => (value: string) => filters.set({ [key]: value || undefined });
  const extra = (
    <>
      {grouping ? <ToolbarSelect label={grouping.label} className="sm:min-w-0" value={grouped?.value ?? ''} onChange={choose('by')} options={grouping.options} showAll={false} /> : null}
      {needsClient ? (
        <SearchSelect
          prefix="Client"
          aria-label="Client"
          className={cn('h-9 bg-white shadow-sm sm:w-60', filters.get('client') && 'border-emerald-400 bg-emerald-50 text-emerald-900')}
          value={filters.get('client')}
          onChange={choose('client')}
          options={lookups.clients.map((client) => ({ value: client.id, label: client.name, keywords: [client.gstin ?? ''] }))}
          placeholder="Choose a client"
          noMatch="No client matches."
        />
      ) : null}
      {kind === 'forecast' ? (
        <>
          <ToolbarSelect label="When" className="sm:min-w-0" value={filters.get('window')} onChange={choose('window')} options={windows.map((window) => ({ value: window.key, label: window.label }))} />
          <ToolbarSelect label="From" className="sm:min-w-0" value={filters.get('source')} onChange={choose('source')} options={(['commitment', 'expected_date', 'due_date'] as const).map((value) => ({ value, label: SOURCE_LABELS[value] }))} />
        </>
      ) : null}
      {HAS_AS_ON.includes(kind) ? <AsOnDate filters={filters} /> : null}
    </>
  );

  // Printed with the sheet: the filters applied, then what is particular to this report.
  const asOf = data?.asOf as string | undefined;
  const meta = [
    ...applied,
    ...(grouping && grouped ? [{ label: grouping.label, value: grouped.label }] : []),
    ...(kind === 'exceptions' && data && filters.get('type') ? [{ label: 'Kind', value: exceptionLabel(data as unknown as ExceptionsData, filters.get('type')) }] : []),
    ...(kind === 'forecast' && filters.get('window') ? [{ label: 'When', value: windows.find((window) => window.key === filters.get('window'))?.label ?? filters.get('window') }] : []),
    ...(kind === 'forecast' && filters.get('source') ? [{ label: 'From', value: SOURCE_LABELS[filters.get('source') as ForecastSource] ?? filters.get('source') }] : []),
    ...(asOf && !filters.get('asOf') ? [{ label: 'As on', value: dateText(asOf) }] : []),
  ];

  const unraised = (data?.unraised as { count: number; net: number } | undefined) ?? { count: 0, net: 0 };
  const carried: Params = { fy: filters.fy };
  filters.params.forEach((value, key) => {
    if (!NOT_CARRIED.includes(key)) carried[key] = value;
  });
  const drill: Drill = {
    // The register lists bills not yet raised too; the report counted none of them.
    bills: (more = {}) => `/bill-tracking/bills${toQuery({ ...carried, raised: unraised.count ? '1' : undefined, ...more })}`,
    outstanding: (more = {}) => `/bill-tracking/outstanding${toQuery({ ...carried, ...more })}`,
  };

  return (
    <div className="space-y-4">
      <PageHeader icon={REPORTS.find((report) => report.kind === kind)?.icon as typeof BarChart3} title={titleOf(kind)} {...(isModulePage ? {} : { backHref: back.href, backLabel: back.label, onBackClick: back.onClick })} />
      <BillFilterBar
        filters={filters}
        page={`report-${kind}`}
        {...scope}
        extra={extra}
        inline={[...(needsClient ? ['client'] : []), ...(HAS_AS_ON.includes(kind) ? ['asOf'] : [])]}
        inDrawer={['ageing', 'forecast'].includes(kind) ? ['payment'] : []}
        actions={data && !blocked ? <ExportMenu compact spec={() => exportSpecFor(kind, data, { meta, generatedBy: lookups.user.name, today: lookups.today }, lookups.config.deductionTypes)} /> : null}
      />
      {blocked ? <Notice tone="blue">{needsClient ? 'Choose a client to see its ledger.' : 'Choose a project to see this report.'}</Notice> : null}
      <BtError message={error} onRetry={reload} />
      {loading && !data ? <BtLoading label="Building report…" /> : null}
      {data && !blocked && unraised.count > 0 && !OF_RECEIPTS.includes(kind) ? (
        <p className="text-xs text-slate-600">
          {unraised.count.toLocaleString('en-IN')} bill{unraised.count === 1 ? '' : 's'} (<Amount value={unraised.net} compact />) not yet raised {unraised.count === 1 ? 'is' : 'are'} left out.{' '}
          <DrillLink href={drill.bills({ raised: '0' })}>{unraised.count === 1 ? 'See it' : 'See them'}</DrillLink>
        </p>
      ) : null}
      {data && !blocked ? <ReportBody kind={kind} data={data} filters={filters} drill={drill} by={grouped?.value ?? 'project'} /> : null}
    </div>
  );
}

function ReportBody({ kind, data, filters, drill, by }: { kind: string; data: Record<string, unknown>; filters: UrlFilters; drill: Drill; by: string }) {
  const lookups = useLookups();
  switch (kind) {
    case 'monthly':
    case 'pi':
      return (
        <MonthlyTable
          kind={kind}
          rows={data.rows as MonthlySummaryRow[]}
          totals={data.totals as MonthlyTotals}
          href={(row) => {
            const from = filters.get('from');
            const to = filters.get('to');
            // Within any bill dates chosen, and the PI rows only from the PI report.
            return drill.bills({ from: from > row.from ? from : row.from, to: to && to < row.to ? to : row.to, pi: kind === 'pi' ? '1' : undefined });
          }}
          note={kind === 'pi' ? `Bills marked “${data.piMarker as string}” in Bill / PI, or entered as Advance / PI.` : undefined}
        />
      );
    case 'project-wise':
    case 'client-wise':
    case 'dgm-office':
    case 'bill-type':
      return <GroupTable kind={kind} rows={data.rows as GroupReportRow[]} totals={data.totals as BillTotals} drill={drill} byCategory={kind === 'bill-type' && by === 'category'} leftOut={(data.releasesLeftOut as number | undefined) ?? 0} />;
    case 'collections':
      return <CollectionsReport data={data as { rows: CollectionLine[]; total: number; byMonth: { month: string; amount: number }[]; from?: string; to?: string }} />;
    case 'deductions':
      return <DeductionTable data={data as unknown as DeductionData} />;
    case 'retention':
      return <RetentionTable data={data as unknown as RetentionData} />;
    case 'ageing':
      return <AgeingMatrix report={data as unknown as AgeingReport} drill={drill} by={by} />;
    case 'not-received':
    case 'site-wise':
      return <BillsReport kind={kind} rows={data.rows as BillRow[]} totals={data.totals as BillTotals} deductionTypes={(data.deductionTypes as DeductionTypeMaster[] | undefined) ?? lookups.config.deductionTypes} />;
    case 'exceptions':
      return <ExceptionsReport data={data as unknown as ExceptionsData} filters={filters} />;
    case 'forecast':
      return <ForecastReport data={data as unknown as ForecastData} filters={filters} />;
    case 'targets':
    case 'performance':
      return <PerformanceReport data={data as unknown as PerformanceData} by={by} />;
    case 'certification':
      return <CertificationReport rows={data.rows as CertificationGroupRow[]} totals={data.totals as CertificationTotals} drill={drill} />;
    case 'project-ledger':
    case 'client-ledger':
      return <LedgerReport data={data as unknown as LedgerData} withProject={kind === 'client-ledger'} />;
    default:
      return <BtEmpty title="Unknown report." />;
  }
}

/** A name in a report's first column: wide enough for a project, two lines at most, linked where it leads somewhere. */
function RowName({ name, href }: { name: string; href?: string }) {
  const text = <ClampedText text={name} lines={2} />;
  return <div className="sm:min-w-[11rem] sm:max-w-[20rem]">{href ? <DrillLink href={href}>{text}</DrillLink> : text}</div>;
}

/** Headings of figures wrap, so a long one ("Interest on mobilisation advance") does not set the column's width. */
const WRAPS = 'whitespace-normal sm:min-w-[5.5rem]';

/** How many columns are left out for holding nothing but zeros, and the way to have them back. */
function EmptyColumns({ count, isShown, onToggle }: { count: number; isShown: boolean; onToggle: () => void }) {
  if (!count) return null;
  return (
    <span className="text-xs font-normal text-slate-500">
      {isShown ? null : `${count} empty column${count === 1 ? '' : 's'} hidden · `}
      <button type="button" className="font-medium text-emerald-700 hover:underline" onClick={onToggle}>
        {isShown ? `Hide ${count} empty column${count === 1 ? '' : 's'}` : 'Show'}
      </button>
    </span>
  );
}

/** A line about releases of retention that could not be placed in a narrowed view; nothing when there are none. */
export function ReleasesLeftOut({ amount }: { amount: number | undefined }) {
  if (!amount) return null;
  return (
    <Notice tone="amber">
      {formatINR(amount)} was released for a whole project without naming a bill, so there is no saying whether it belongs under these filters. It is left out, and the balance shown may be too high by up to that much. Clear the filters to have it counted.
    </Notice>
  );
}

/* ── month-wise ──────────────────────────────────────────────────────────── */

type MonthlyTotals = Omit<MonthlySummaryRow, 'month' | 'from' | 'to'>;

const MONTHLY_COLUMNS: [keyof MonthlyTotals, string][] = [
  ['taxableSupply', 'Taxable Supply'],
  ['taxableErection', 'Taxable Erection'],
  ['taxableCivil', 'Taxable Civil'],
  ['taxableFi', 'Taxable F&I'],
  ['taxableOther', 'Taxable Other'],
  ['retentionRaised', 'Retention Bills Raised'],
  ['totalTaxable', 'Total Taxable'],
  ['gst', 'GST'],
  ['cgst', 'CGST'],
  ['sgst', 'SGST'],
  ['igst', 'IGST'],
  ['gstUnsplit', 'GST (not split)'],
  ['totalInclGst', 'Total incl. GST'],
  ['statutoryDeduction', 'Statutory Deduction'],
  ['retentionCpbg', 'Retention vs CPBG'],
  ['retentionReleasedByClient', 'Retention Released'],
  ['retentionInvoice', 'Retention vs Invoice'],
  ['retentionTimeExtension', 'Retention, Time Extension'],
  ['mobilizationAdvance', 'Mob. Adv. Adjusted'],
  ['mobilizationInterest', 'Interest Adj.'],
  ['net', 'Net Amount'],
  ['netReceived', 'Net Received'],
  ['difference', 'Difference'],
  ['collectionInMonth', 'Collection in Month'],
];

function MonthlyTable({ kind, rows, totals, href, note }: { kind: string; rows: MonthlySummaryRow[]; totals: MonthlyTotals; href: (row: MonthlySummaryRow) => string; note?: string }) {
  const [showEmpty, setShowEmpty] = useState(false);
  const empty = MONTHLY_COLUMNS.filter(([key]) => rows.every((row) => !row[key]));
  const shown = MONTHLY_COLUMNS.filter((column) => showEmpty || !empty.includes(column));
  const figure = ([key, label]: [keyof MonthlyTotals, string]): BtColumn<MonthlySummaryRow & { id: string }> => ({
    key,
    header: label,
    align: 'right',
    headerClassName: WRAPS,
    sortValue: (row) => row[key],
    mobile: key === 'net' ? 'aside' : ['totalTaxable', 'gst', 'totalInclGst', 'netReceived', 'collectionInMonth'].includes(key) ? 'detail' : 'more',
    // What the month comes to, so it is the column kept in view at the right edge.
    pinRight: key === 'net',
    cell: (row) => <Amount value={row[key]} whole muted signed className={key === 'net' ? 'font-semibold' : undefined} />,
    total: <Amount value={totals[key]} whole signed />,
  });
  const columns: BtColumn<MonthlySummaryRow & { id: string }>[] = [
    { key: 'month', header: 'Month', pinned: true, mobile: 'title', sortValue: (row) => row.month, cell: (row) => (row.billCount ? <DrillLink href={href(row)} className="whitespace-nowrap">{monthLabel(row.month)}</DrillLink> : <span className="whitespace-nowrap">{monthLabel(row.month)}</span>), total: 'Total' },
    { key: 'bills', header: 'Bills', align: 'right', mobile: 'detail', sortValue: (row) => row.billCount, cell: (row) => row.billCount, total: totals.billCount },
    ...shown.filter(([key]) => key !== 'net').map(figure),
    ...shown.filter(([key]) => key === 'net').map(figure),
  ];
  return (
    <BtTable
      compact
      caption={
        <span className="flex flex-wrap items-center gap-x-2">
          <InfoTip label="How this report is made up">
            {note ? `${note} ` : ''}A bill counts in the month of its bill date; “Collection in month” goes by the receipt date. Each bill’s taxable value sits in one column, set by its main category.
          </InfoTip>
          <EmptyColumns count={empty.length} isShown={showEmpty} onToggle={() => setShowEmpty(!showEmpty)} />
        </span>
      }
      rows={rows.map((row) => ({ ...row, id: row.month }))}
      columns={columns}
      storageKey={`report-${kind}`}
      showTotals
      empty={<BtEmpty title="No bills for the selected filters." />}
    />
  );
}

/* ── group tables ────────────────────────────────────────────────────────── */

/** Of one project, client or DGM office, the retention is also given to date: it is a running balance. */
type GroupReportRow = GroupRow & { retentionToDate?: number };

function GroupTable({ kind, rows, totals, drill, byCategory = false, leftOut }: { kind: string; rows: GroupReportRow[]; totals: BillTotals; drill: Drill; byCategory?: boolean; leftOut: number }) {
  const lookups = useLookups();
  const byType = kind === 'bill-type';
  const hrefOf = (row: GroupRow): string | undefined => {
    const none = row.key === '—';
    if (kind === 'project-wise') return drill.bills({ project: row.key });
    if (kind === 'client-wise') return drill.bills({ client: none ? NO_VALUE : row.key });
    if (kind === 'dgm-office') return drill.bills({ dgm: none ? NO_VALUE : row.key });
    // No filter asks for bills without a sub category.
    return byCategory ? drill.bills({ category: row.key }) : none ? undefined : drill.bills({ billType: row.key });
  };
  const label = (row: GroupRow) => (byCategory ? categoryName(row.key, lookups.config.billCategories, row.label) : row.label);
  const sum = (pick: (row: GroupReportRow) => number | undefined) => <Amount value={sumBy(rows, pick)} whole signed />;
  const columns: BtColumn<GroupReportRow & { id: string }>[] = [
    { key: 'label', header: kind === 'project-wise' ? 'Project' : kind === 'client-wise' ? 'Client' : kind === 'dgm-office' ? 'DGM office' : byCategory ? 'Main category' : 'Sub category', pinned: true, mobile: 'title', sortValue: label, cell: (row) => <RowName name={label(row)} href={hrefOf(row)} />, total: 'Total' },
    { key: 'count', header: 'Bills', align: 'right', mobile: 'more', sortValue: (row) => row.count, cell: (row) => row.count, total: totals.count },
    { key: 'taxable', header: 'Taxable', align: 'right', defaultHidden: !byType, mobile: 'more', sortValue: (row) => row.taxable, cell: (row) => <Amount value={row.taxable} whole signed />, total: <Amount value={totals.taxable} whole /> },
    { key: 'gst', header: 'GST', align: 'right', defaultHidden: !byType, mobile: 'more', cell: (row) => <Amount value={row.gst} whole signed />, total: <Amount value={totals.gst} whole /> },
    { key: 'gross', header: 'Gross', align: 'right', defaultHidden: true, mobile: 'more', cell: (row) => <Amount value={row.gross} whole signed />, total: <Amount value={totals.gross} whole /> },
    { key: 'deduction', header: 'Deductions', align: 'right', defaultHidden: !byType, mobile: 'more', cell: (row) => <Amount value={row.deduction} whole />, total: <Amount value={totals.deduction} whole /> },
    { key: 'net', header: 'Net receivable', align: 'right', mobile: 'detail', headerClassName: WRAPS, sortValue: (row) => row.net, cell: (row) => <Amount value={row.net} whole signed />, total: <Amount value={totals.net} whole /> },
    { key: 'received', header: 'Received', align: 'right', mobile: 'detail', sortValue: (row) => row.received, cell: (row) => <Amount value={row.received} whole />, total: <Amount value={totals.received} whole /> },
    { key: 'outstanding', header: 'Outstanding', align: 'right', mobile: 'aside', sortValue: (row) => row.outstanding, cell: (row) => <Amount value={row.outstanding} whole className={row.outstanding > 0 ? 'font-semibold text-rose-700' : undefined} muted />, total: <Amount value={totals.outstanding} whole /> },
    { key: 'pct', header: 'Collection %', align: 'right', mobile: 'detail', headerClassName: WRAPS, sortValue: (row) => row.collectionPercent ?? -1, cell: (row) => percentText(row.collectionPercent), total: percentText(totals.collectionPercent) },
    { key: 'retention', header: 'Retention in period', align: 'right', defaultHidden: true, mobile: 'more', headerClassName: WRAPS, cell: (row) => <Amount value={row.retention} whole muted />, total: <Amount value={totals.retention} whole /> },
    ...(byType
      ? []
      : ([
          { key: 'retToDate', header: 'Retention to date', align: 'right', mobile: 'detail', headerClassName: WRAPS, sortValue: (row) => row.retentionToDate ?? 0, cell: (row) => <Amount value={row.retentionToDate} whole muted />, total: sum((row) => row.retentionToDate) },
          { key: 'retReleased', header: 'Released', label: 'Retention released', align: 'right', mobile: 'more', sortValue: (row) => row.retentionReleased, cell: (row) => <Amount value={row.retentionReleased} whole muted />, total: sum((row) => row.retentionReleased) },
          { key: 'retBalance', header: 'Balance', label: 'Retention balance', align: 'right', mobile: 'detail', sortValue: (row) => row.retentionBalance, cell: (row) => <Amount value={row.retentionBalance} whole muted signed />, total: sum((row) => row.retentionBalance) },
        ] satisfies BtColumn<GroupReportRow & { id: string }>[])),
    { key: 'oldest', header: 'Oldest due', label: 'Oldest outstanding (days)', align: 'right', defaultHidden: byType, mobile: 'detail', headerClassName: 'whitespace-normal', sortValue: (row) => row.oldestOutstandingDays ?? -1, cell: (row) => (row.oldestOutstandingDays !== undefined ? <span className="whitespace-nowrap" title={`Billed on ${dateText(row.oldestOutstandingDate)}`}>{row.oldestOutstandingDays} d</span> : '—') },
    { key: 'avgDays', header: kind === 'client-wise' ? 'Pays in' : 'Collected in', label: 'Average days to collect', align: 'right', defaultHidden: byType, mobile: 'more', headerClassName: 'whitespace-normal', sortValue: (row) => row.averageCollectionDays ?? -1, cell: (row) => (row.averageCollectionDays === null ? '—' : <span className="whitespace-nowrap" title="Average days from the bill date to the receipt, larger receipts counting for more">{row.averageCollectionDays} d</span>) },
    { key: 'commitment', header: 'Promised', label: 'Promised, still to come', align: 'right', defaultHidden: true, mobile: 'more', cell: (row) => <Amount value={row.pendingCommitment} whole muted /> },
    { key: 'overdue', header: 'Overdue', align: 'right', defaultHidden: true, mobile: 'more', cell: (row) => <Amount value={row.overdue} whole muted /> },
    { key: 'lastReceipt', header: 'Last receipt', defaultHidden: true, mobile: 'more', cell: (row) => <ShortDate value={row.lastReceiptDate} /> },
  ];
  return (
    <div className="space-y-3">
      <ReleasesLeftOut amount={leftOut} />
      <BtTable
        compact
        caption={byType ? undefined : <InfoTip label="About the retention columns">Billing is of the period chosen. Retention to date, released and balance are over all years: retention is a running balance.</InfoTip>}
        rows={rows.map((row) => ({ ...row, id: row.key }))}
        columns={columns}
        storageKey={`report-${kind}-2`}
        showTotals
        empty={<BtEmpty title="No bills for the selected filters." />}
      />
    </div>
  );
}

/* ── raised vs certified ─────────────────────────────────────────────────── */

type CertificationGroupRow = CertificationTotals & { key: string; label: string };

/**
 * Raised vs certified per project; each figure opens the register's comparison view for that project.
 * The client's change splits into deductions, which the certification applies itself, and the
 * invoice value (taxable + GST), which a credit / debit note settles.
 */
function CertificationReport({ rows, totals, drill }: { rows: CertificationGroupRow[]; totals: CertificationTotals; drill: Drill }) {
  const compareHref = (project: string, cert?: string) => drill.bills({ project, view: 'compare', cert, raised: undefined });
  const columns: BtColumn<CertificationGroupRow & { id: string }>[] = [
    { key: 'label', header: 'Project', pinned: true, mobile: 'title', sortValue: (row) => row.label, cell: (row) => <RowName name={row.label} href={compareHref(row.key)} />, total: 'Total' },
    { key: 'count', header: 'Bills', align: 'right', mobile: 'more', sortValue: (row) => row.count, cell: (row) => row.count, total: totals.count },
    { key: 'certified', header: 'Certified', align: 'right', mobile: 'detail', sortValue: (row) => row.certified, cell: (row) => row.certified, total: totals.certified },
    {
      key: 'awaiting',
      header: 'Awaiting',
      align: 'right',
      mobile: 'detail',
      sortValue: (row) => row.awaiting,
      cell: (row) => (row.awaiting ? <DrillLink href={drill.bills({ project: row.key, view: 'certified', cert: 'awaiting', raised: undefined })}>{row.awaiting}</DrillLink> : 0),
      total: totals.awaiting,
    },
    { key: 'raisedNet', header: 'Raised net (certified)', align: 'right', mobile: 'detail', headerClassName: WRAPS, sortValue: (row) => row.raisedNetCertified, cell: (row) => <Amount value={row.raisedNetCertified} whole signed />, total: <Amount value={totals.raisedNetCertified} whole signed /> },
    { key: 'certifiedNet', header: 'Certified net', align: 'right', mobile: 'detail', headerClassName: WRAPS, sortValue: (row) => row.certifiedNet, cell: (row) => <Amount value={row.certifiedNet} whole signed />, total: <Amount value={totals.certifiedNet} whole signed /> },
    { key: 'variance', header: 'Client change', align: 'right', mobile: 'detail', headerClassName: WRAPS, sortValue: (row) => row.variance, cell: (row) => <Amount value={row.variance} whole signed className={row.variance < 0 ? 'text-rose-700' : undefined} />, total: <Amount value={totals.variance} whole signed /> },
    {
      key: 'deductionChange',
      header: <span title="Certified less raised deductions. The certification applies them itself, so no note is needed.">Deductions changed</span>,
      label: 'Deductions changed',
      align: 'right',
      mobile: 'more',
      headerClassName: WRAPS,
      sortValue: (row) => row.deductionChange,
      // More deducted means less to receive, so an increase reads red.
      cell: (row) => <Amount value={row.deductionChange} whole muted className={row.deductionChange > 0 ? 'text-rose-700' : undefined} />,
      total: <Amount value={totals.deductionChange} whole />,
    },
    { key: 'notesNet', header: 'Notes raised', align: 'right', mobile: 'more', headerClassName: WRAPS, sortValue: (row) => row.notesNet, cell: (row) => <Amount value={row.notesNet} whole signed muted />, total: <Amount value={totals.notesNet} whole signed /> },
    { key: 'pending', header: 'Notes pending', label: 'Bills with a note pending', align: 'right', mobile: 'detail', headerClassName: WRAPS, sortValue: (row) => row.pending, cell: (row) => row.pending || '—', total: totals.pending },
    {
      key: 'pendingNet',
      header: <span title="Taxable + GST still to adjust by a note: certified, less raised and the notes so far. Minus is a credit note.">Note to raise</span>,
      label: 'Note to raise',
      align: 'right',
      mobile: 'aside',
      pinRight: true,
      headerClassName: WRAPS,
      sortValue: (row) => Math.abs(row.pendingGross),
      cell: (row) => (row.pending ? <DrillLink href={compareHref(row.key, 'pending')} className="whitespace-nowrap font-semibold text-violet-700">{formatINR(Math.round(row.pendingGross))}</DrillLink> : <span className="text-xs font-medium text-emerald-700">{row.certified ? 'Matched' : '—'}</span>),
      total: <Amount value={totals.pendingGross} whole signed />,
    },
  ];
  return (
    <div className="space-y-3">
      <StatStrip
        items={[
          { label: 'Certified bills', value: `${totals.certified.toLocaleString('en-IN')} of ${totals.count.toLocaleString('en-IN')}` },
          { label: 'Awaiting certification', value: totals.awaiting.toLocaleString('en-IN'), tone: totals.awaiting ? 'text-amber-700' : 'text-slate-900' },
          { label: 'Client changed', value: <Amount value={totals.variance} compact signed />, tone: totals.variance < 0 ? 'text-rose-700' : 'text-slate-900' },
          { label: 'Deductions changed', value: <Amount value={totals.deductionChange} compact />, tone: totals.deductionChange > 0 ? 'text-rose-700' : 'text-slate-900', info: 'The certifications apply these themselves; no note is needed.' },
          { label: 'Notes raised', value: <Amount value={totals.notesNet} compact signed /> },
          { label: 'Note to raise', value: <Amount value={totals.pendingGross} compact signed />, tone: totals.pending ? 'text-violet-700' : 'text-emerald-700', hint: totals.pending ? `${totals.pending} bill${totals.pending === 1 ? '' : 's'}` : 'All matched', info: 'The client certified a different taxable or GST on these bills.' },
        ]}
      />
      <BtTable compact rows={rows.map((row) => ({ ...row, id: row.key }))} columns={columns} storageKey="report-certification-2" showTotals empty={<BtEmpty title="No bills the client certifies for the selected filters." />} />
    </div>
  );
}

/* ── collections ─────────────────────────────────────────────────────────── */

/** Months shown above the receipts: a year of them. */
const MONTH_TILES = 12;

function CollectionsReport({ data }: { data: { rows: CollectionLine[]; total: number; byMonth: { month: string; amount: number }[]; from?: string; to?: string } }) {
  const columns: BtColumn<CollectionLine & { id: string }>[] = [
    { key: 'date', header: 'Receipt date', pinned: true, mobile: 'title', sortValue: (row) => row.receiptDate, cell: (row) => <span className="whitespace-nowrap">{dateText(row.receiptDate)}</span>, total: 'Total' },
    { key: 'bill', header: 'Bill', mobile: 'detail', cell: (row) => <DrillLink href={`/bill-tracking/bills/${row.billId}`} className="whitespace-nowrap">{row.gstInvoiceNumber || row.billSerialNumber || 'Open'}</DrillLink> },
    { key: 'project', header: 'Project', mobile: 'detail', sortValue: (row) => row.projectName, cell: (row) => <ClampedText text={row.projectName} lines={2} /> },
    { key: 'mode', header: 'Mode', mobile: 'detail', cell: (row) => row.paymentMode?.replace(/_/g, ' ') ?? '—' },
    { key: 'utr', header: 'UTR', mobile: 'detail', cell: (row) => row.utrNumber ?? '—' },
    { key: 'amount', header: 'Amount', align: 'right', mobile: 'aside', pinRight: true, sortValue: (row) => row.amount, cell: (row) => <Amount value={row.amount} />, total: <Amount value={data.total} /> },
  ];
  const period = data.from && data.to ? `Receipts dated ${dateText(data.from)} – ${dateText(data.to)}` : data.from ? `Receipts from ${dateText(data.from)}` : data.to ? `Receipts up to ${dateText(data.to)}` : 'Receipts of all years';
  const latest = data.byMonth.slice(-MONTH_TILES);
  return (
    <div className="space-y-3">
      {latest.length ? <StatStrip title={data.byMonth.length > latest.length ? `Latest ${MONTH_TILES} months with receipts` : undefined} items={latest.map((entry) => ({ label: monthLabel(entry.month), value: <Amount value={entry.amount} compact /> }))} /> : null}
      <BtTable
        caption={
          <span className="flex items-center gap-1.5">
            {period}
            <InfoTip label="About this report">Verified receipts only, by the date the money came, whatever year their bills are of.</InfoTip>
          </span>
        }
        rows={data.rows.map((row, index) => ({ ...row, id: `${row.collectionId}-${row.billId}-${index}` }))}
        columns={columns}
        storageKey="report-collections"
        showTotals
        empty={<BtEmpty title="No receipts found." />}
      />
    </div>
  );
}

/* ── deductions ──────────────────────────────────────────────────────────── */

interface DeductionData {
  dimension: string;
  types: { id: string; name: string }[];
  rows: { key: string; label: string; byType: Record<string, number>; total: number }[];
  totals: Record<string, number>;
  grandTotal: number;
}

function DeductionTable({ data }: { data: DeductionData }) {
  const [showEmpty, setShowEmpty] = useState(false);
  type Row = DeductionData['rows'][number] & { id: string };
  const empty = data.types.filter((type) => data.rows.every((row) => !row.byType[type.id]));
  const types = showEmpty ? data.types : data.types.filter((type) => !empty.includes(type));
  const isMonth = data.dimension === 'month';
  const columns: BtColumn<Row>[] = [
    { key: 'label', header: GROUPINGS.deductions.options.find((option) => option.value === data.dimension)?.label ?? 'Name', pinned: true, mobile: 'title', sortType: isMonth ? 'date' : undefined, sortValue: (row) => row.label, cell: (row) => <RowName name={isMonth ? monthLabel(row.label) : row.label} />, total: 'Total' },
    ...types.map((type, index): BtColumn<Row> => ({ key: type.id, header: type.name, align: 'right', mobile: index < 6 ? 'detail' : 'more', headerClassName: WRAPS, sortValue: (row) => row.byType[type.id] ?? 0, cell: (row) => <Amount value={row.byType[type.id] ?? 0} whole muted signed />, total: <Amount value={data.totals[type.id] ?? 0} whole signed /> })),
    { key: 'total', header: 'Total', align: 'right', mobile: 'aside', pinRight: true, sortValue: (row) => row.total, cell: (row) => <Amount value={row.total} whole className="font-semibold" signed />, total: <Amount value={data.grandTotal} whole signed /> },
  ];
  return (
    <BtTable
      compact
      caption={
        <span className="flex flex-wrap items-center gap-x-2">
          <InfoTip label="About this report">Once the client certifies a bill, its certified deductions count in place of the raised ones.</InfoTip>
          <EmptyColumns count={data.rows.length ? empty.length : 0} isShown={showEmpty} onToggle={() => setShowEmpty(!showEmpty)} />
        </span>
      }
      rows={data.rows.map((row) => ({ ...row, id: row.key }))}
      columns={columns}
      storageKey="report-deductions-heads"
      showTotals
      empty={<BtEmpty title="No deductions for the selected filters." />}
    />
  );
}

/* ── retention ───────────────────────────────────────────────────────────── */

interface RetentionData {
  rows: RetentionRow[];
  totals: { deducted: number; released: number; balance: number; dueThisMonth: number; overdue: number };
  releases: RetentionRelease[];
  /** Released for a whole project, and not placeable in a view narrowed to some of its bills. */
  releasesLeftOut?: number;
}

/** Retention by project. `onRelease` offers "Record release" where `canRelease` allows it. */
export function RetentionTable({ data, onRelease, canRelease = () => true }: { data: RetentionData; onRelease?: (projectId: string) => void; canRelease?: (projectId: string) => boolean }) {
  const sum = (pick: (row: RetentionRow) => number) => <Amount value={sumBy(data.rows, pick)} whole />;
  const columns: BtColumn<RetentionRow & { id: string }>[] = [
    { key: 'project', header: 'Project', pinned: true, mobile: 'title', sortValue: (row) => row.projectName, cell: (row) => <RowName name={row.projectName} href={`/bill-tracking/bills?project=${row.projectId}&fy=all`} />, total: 'Total' },
    { key: 'cpbg', header: 'vs CPBG', align: 'right', mobile: 'detail', cell: (row) => <Amount value={row.cpbg} whole muted />, total: sum((row) => row.cpbg) },
    { key: 'invoice', header: 'vs Invoice', align: 'right', mobile: 'detail', cell: (row) => <Amount value={row.invoice} whole muted />, total: sum((row) => row.invoice) },
    { key: 'te', header: 'Time ext.', label: 'Time extension', align: 'right', mobile: 'more', cell: (row) => <Amount value={row.timeExtension} whole muted />, total: sum((row) => row.timeExtension) },
    { key: 'other', header: 'Other', align: 'right', defaultHidden: true, mobile: 'more', cell: (row) => <Amount value={row.other} whole muted />, total: sum((row) => row.other) },
    { key: 'deducted', header: 'Deducted', align: 'right', mobile: 'detail', sortValue: (row) => row.deducted, cell: (row) => <Amount value={row.deducted} whole />, total: <Amount value={data.totals.deducted} whole /> },
    { key: 'released', header: 'Released', align: 'right', mobile: 'detail', sortValue: (row) => row.released, cell: (row) => <Amount value={row.released} whole />, total: <Amount value={data.totals.released} whole /> },
    { key: 'balance', header: 'Balance', align: 'right', mobile: 'aside', sortValue: (row) => row.balance, cell: (row) => <Amount value={row.balance} whole className="font-semibold" signed />, total: <Amount value={data.totals.balance} whole /> },
    { key: 'expected', header: 'Expected', label: 'Expected release', mobile: 'detail', sortType: 'date', sortValue: (row) => row.expectedReleaseDate ?? '', cell: (row) => <ShortDate value={row.expectedReleaseDate} /> },
    { key: 'status', header: 'Status', mobile: 'detail', cell: (row) => <StatusBadge className="px-1.5 text-[11px]" tone={row.status === 'fully_released' ? 'success' : row.status === 'overdue' || row.status === 'disputed' ? 'danger' : row.status === 'partially_released' ? 'warning' : 'neutral'}>{RETENTION_STATUS_LABELS[row.status]}</StatusBadge> },
    ...(onRelease
      ? [
          {
            key: 'actions',
            header: '',
            label: 'Actions',
            pinned: true,
            mobile: 'actions' as const,
            align: 'right' as const,
            cell: (row: RetentionRow) =>
              row.balance > 0 && canRelease(row.projectId) ? (
                <button type="button" className="whitespace-nowrap text-xs font-medium text-emerald-700 hover:underline max-sm:h-9" onClick={() => onRelease(row.projectId)}>
                  Record release
                </button>
              ) : null,
          },
        ]
      : []),
  ];
  return (
    <div className="space-y-3">
      {onRelease ? null : <ReleasesLeftOut amount={data.releasesLeftOut} />}
      <BtTable compact rows={data.rows.map((row) => ({ ...row, id: row.projectId }))} columns={columns} storageKey="retention-2" showTotals empty={<BtEmpty title="No retention deducted for the selected filters." />} />
    </div>
  );
}

/* ── ageing ──────────────────────────────────────────────────────────────── */

function AgeingMatrix({ report, drill, by }: { report: AgeingReport; drill: Drill; by: string }) {
  type Row = AgeingReport['rows'][number] & { id: string };
  const filterFor = (key: string): Params | null => {
    const none = key === '—';
    if (by === 'project') return { project: key };
    if (by === 'client') return { client: none ? NO_VALUE : key };
    if (by === 'dgmOffice') return { dgm: none ? NO_VALUE : key };
    return none ? null : { billType: key };
  };
  // The list opened ages its bills from the same date, whatever Settings has by then.
  const href = (narrow: Params | null, bucket?: string) => (narrow ? drill.outstanding({ ...narrow, ageing: bucket, basis: report.basis }) : undefined);
  const figure = (amount: number, count: number, address: string | undefined, className?: string) =>
    !amount ? (
      <span className="text-muted-foreground">—</span>
    ) : address ? (
      <Link className={cn('hover:underline', className)} href={address} title={`${count} bill${count === 1 ? '' : 's'}`}>
        <Amount value={amount} whole />
      </Link>
    ) : (
      <Amount value={amount} whole className={className} />
    );
  const columns: BtColumn<Row>[] = [
    { key: 'label', header: GROUPINGS.ageing.options.find((option) => option.value === by)?.label ?? 'Name', pinned: true, mobile: 'title', sortValue: (row) => row.label, cell: (row) => <RowName name={row.label} />, total: 'Total' },
    { key: 'count', header: 'Bills', align: 'right', mobile: 'more', sortValue: (row) => row.count, cell: (row) => row.count, total: report.count },
    ...report.buckets.map(
      (bucket, index): BtColumn<Row> => ({
        key: bucket.label,
        header: `${bucket.label} days`,
        align: 'right',
        mobile: 'detail',
        sortValue: (row) => row.buckets[index]?.amount ?? 0,
        cell: (row) => figure(row.buckets[index]?.amount ?? 0, row.buckets[index]?.count ?? 0, href(filterFor(row.key), bucket.label)),
        total: figure(report.totals[index]?.amount ?? 0, report.totals[index]?.count ?? 0, href({}, bucket.label)),
      }),
    ),
    { key: 'total', header: 'Total', align: 'right', mobile: 'aside', pinRight: true, sortValue: (row) => row.total, cell: (row) => figure(row.total, row.count, href(filterFor(row.key)), 'font-semibold'), total: figure(report.grandTotal, report.count, href({})) },
  ];
  return (
    <BtTable
      compact
      caption={
        <span className="flex items-center gap-1.5">
          Owed on {dateText(report.asOf)}
          <InfoTip label="How bills are aged">Counted from the {AGEING_BASIS_LABELS[report.basis].toLowerCase()}, or the bill date where that is not recorded. Choose another date under More filters. Click a figure to open its bills.</InfoTip>
        </span>
      }
      rows={report.rows.map((row) => ({ ...row, id: row.key }))}
      columns={columns}
      storageKey="report-ageing"
      showTotals
      empty={<BtEmpty title="No outstanding bills for the selected filters." />}
    />
  );
}

/* ── bill lists (not received, site-wise) ────────────────────────────────── */

/**
 * What a bill deducts under one head: the client's certified lines once it has certified the bill,
 * else the raised ones — the same lines its total deduction and net are worked out from.
 */
const headDeduction = (bill: Pick<BillRow, 'deductions' | 'certification'>, deductionTypeId: string) =>
  sumBy(
    effectiveDeductions(bill).filter((line) => line.deductionTypeId === deductionTypeId),
    (line) => line.amount,
  );

function BillsReport({ kind, rows, totals, deductionTypes }: { kind: string; rows: BillRow[]; totals: BillTotals; deductionTypes: DeductionTypeMaster[] }) {
  const lookups = useLookups();
  const siteWise = kind === 'site-wise';
  const [showEmpty, setShowEmpty] = useState(false);
  const empty = siteWise ? deductionTypes.filter((type) => rows.every((bill) => !headDeduction(bill, type.id))) : [];
  const heads = siteWise ? deductionTypes.filter((type) => showEmpty || !empty.includes(type)) : [];
  const columns: BtColumn<BillRow>[] = [
    {
      key: 'invoice',
      header: 'GST invoice',
      pinned: true,
      mobile: 'title',
      sortValue: (bill) => bill.gstInvoiceNumber ?? '',
      cell: (bill) => (
        <DrillLink href={`/bill-tracking/bills/${bill.id}`} className={bill.gstInvoiceNumber ? 'whitespace-nowrap' : 'text-slate-500'}>
          {bill.gstInvoiceNumber || 'NA'}
        </DrillLink>
      ),
      total: 'Total',
    },
    { key: 'txn', header: 'Type', defaultHidden: !siteWise, mobile: 'more', cell: (bill) => <TransactionTypeText type={bill.transactionType} /> },
    { key: 'sl', header: 'Sl. No.', defaultHidden: true, mobile: 'more', cell: (bill) => bill.serialNumber ?? '—' },
    { key: 'bill', header: 'Bill no.', defaultHidden: true, mobile: 'more', sortValue: (bill) => bill.billSerialNumber ?? '', cell: (bill) => <RunningNumber text={bill.billSerialNumber} className="text-xs text-slate-600" /> },
    { key: 'date', header: 'Date', mobile: 'detail', sortType: 'date', sortValue: (bill) => bill.billDate, cell: (bill) => <ShortDate value={bill.billDate} /> },
    { key: 'project', header: 'Project', defaultHidden: siteWise, mobile: siteWise ? 'more' : 'detail', className: 'sm:min-w-[8rem]', cell: (bill) => <ClampedText text={bill.projectNameSnapshot} lines={2} /> },
    { key: 'desc', header: 'Description', defaultHidden: true, mobile: 'more', className: 'sm:min-w-[10rem]', cell: (bill) => <ClampedText text={bill.description} lines={2} /> },
    { key: 'type', header: 'Sub category', defaultHidden: !siteWise, mobile: siteWise ? 'detail' : 'more', cell: (bill) => <ClampedText text={bill.billTypeName} lines={2} className="text-[11px]" /> },
    { key: 'taxable', header: 'Taxable', align: 'right', defaultHidden: !siteWise, mobile: siteWise ? 'detail' : 'more', cell: (bill) => <Amount value={bill.taxableAmount} whole signed />, total: <Amount value={totals.taxable} whole /> },
    { key: 'gst', header: 'GST', align: 'right', defaultHidden: !siteWise, mobile: 'more', cell: (bill) => <Amount value={bill.gstAmount} whole signed />, total: <Amount value={totals.gst} whole /> },
    ...heads.map(
      (type): BtColumn<BillRow> => ({
        key: `d-${type.id}`,
        header: type.name,
        align: 'right',
        mobile: 'more',
        headerClassName: WRAPS,
        cell: (bill) => <Amount value={headDeduction(bill, type.id)} whole muted signed />,
        total: <Amount value={sumBy(rows, (bill) => headDeduction(bill, type.id))} whole signed />,
      }),
    ),
    { key: 'deduction', header: 'Total deduction', align: 'right', defaultHidden: !siteWise, mobile: siteWise ? 'detail' : 'more', headerClassName: WRAPS, cell: (bill) => <Amount value={bill.totalDeduction} whole signed />, total: <Amount value={totals.deduction} whole /> },
    { key: 'net', header: 'Net', align: 'right', mobile: 'detail', cell: (bill) => <Amount value={bill.netReceivable} whole signed />, total: <Amount value={totals.net} whole /> },
    { key: 'received', header: 'Received', align: 'right', mobile: 'detail', cell: (bill) => <Amount value={bill.totalReceived} whole muted />, total: <Amount value={totals.received} whole /> },
    { key: 'lastReceipt', header: 'Last receipt', mobile: 'more', headerClassName: 'whitespace-normal', cell: (bill) => <ShortDate value={bill.lastReceiptDate} /> },
    { key: 'status', header: 'Status', defaultHidden: !siteWise, mobile: 'more', cell: (bill) => <PaymentStatusBadge short status={bill.paymentStatus} overridden={Boolean(bill.paymentStatusOverride)} heldAsRetention={isHeldAsRetention(bill)} /> },
    { key: 'delay', header: 'Ageing', defaultHidden: siteWise, mobile: siteWise ? 'more' : 'detail', sortType: 'number', sortValue: (bill) => bill.ageingDays, cell: (bill) => <AgeingBadge daysOnly label={bill.ageingBucket} days={bill.ageingBucket ? bill.ageingDays : undefined} buckets={lookups.config.settings.ageingBuckets} /> },
    { key: 'lastFollow', header: 'Last follow-up', defaultHidden: true, mobile: 'more', headerClassName: 'whitespace-normal', cell: (bill) => <ShortDate value={bill.lastFollowUpDate} /> },
    { key: 'nextFollow', header: 'Next follow-up', defaultHidden: siteWise, mobile: 'more', headerClassName: 'whitespace-normal', cell: (bill) => <ShortDate value={bill.nextFollowUpDate} /> },
    { key: 'commitment', header: 'Promise', label: 'Promise date', defaultHidden: siteWise, mobile: siteWise ? 'more' : 'detail', cell: (bill) => <ShortDate value={bill.nextCommitmentDate} /> },
    { key: 'owner', header: 'Owner', defaultHidden: siteWise, mobile: 'more', cell: (bill) => <ClampedText text={bill.collectionOwnerName} lines={2} /> },
    // The footer adds up the column shown: site-wise shows each bill's shortfall, settled ones included.
    { key: 'outstanding', header: siteWise ? 'Shortfall' : 'Outstanding', align: 'right', mobile: 'aside', pinRight: true, sortValue: (bill) => (siteWise ? bill.shortfallSurplus : bill.outstandingAmount), cell: (bill) => <Amount value={siteWise ? bill.shortfallSurplus : bill.outstandingAmount} whole signed className="font-semibold" />, total: <Amount value={siteWise ? sumBy(rows, (bill) => bill.shortfallSurplus) : totals.outstanding} whole signed={siteWise} /> },
  ];
  return (
    <div className="space-y-3">
      <TotalsStrip totals={totals} />
      <BtTable
        compact
        dense
        caption={
          <span className="flex flex-wrap items-center gap-x-2">
            {rows.length.toLocaleString('en-IN')} bill{rows.length === 1 ? '' : 's'}
            <EmptyColumns count={rows.length ? empty.length : 0} isShown={showEmpty} onToggle={() => setShowEmpty(!showEmpty)} />
          </span>
        }
        rows={rows}
        columns={columns}
        storageKey={`report-${kind}-2`}
        showTotals
        rowHref={(bill) => `/bill-tracking/bills/${bill.id}`}
        empty={<BtEmpty title={siteWise ? 'No bills for this project and period.' : 'Nothing outstanding for the selected filters.'} />}
      />
    </div>
  );
}

/* ── ledgers ─────────────────────────────────────────────────────────────── */

interface LedgerData {
  from?: string;
  to?: string;
  opening: number;
  lines: LedgerLine[];
  debit: number;
  credit: number;
  closing: number;
}

type LedgerRow = Pick<LedgerLine, 'description' | 'balance'> & Partial<LedgerLine> & { id: string };

/** The ledger's rows as shown and exported: what was owed when the period starts, then its entries. */
const ledgerRows = (data: LedgerData): LedgerRow[] => [
  ...(data.from ? [{ id: 'opening', date: data.from, description: 'Opening balance', balance: data.opening }] : []),
  ...data.lines.map((line, index) => ({ ...line, id: `${index}` })),
];

function LedgerReport({ data, withProject }: { data: LedgerData; withProject: boolean }) {
  const columns: BtColumn<LedgerRow>[] = [
    { key: 'date', header: 'Date', pinned: true, mobile: 'title', cell: (row) => <span className="whitespace-nowrap">{dateText(row.date)}</span>, total: 'Closing' },
    { key: 'description', header: 'Transaction', mobile: 'detail', cell: (row) => <span className={row.id === 'opening' ? 'font-medium' : undefined}>{row.description}</span> },
    { key: 'reference', header: 'Reference', mobile: 'detail', cell: (row) => (row.billId ? <DrillLink href={`/bill-tracking/bills/${row.billId}`}>{row.reference}</DrillLink> : (row.reference ?? '')) },
    { key: 'debit', header: 'Billed', align: 'right', mobile: 'detail', cell: (row) => (row.debit ? <Amount value={row.debit} /> : ''), total: <Amount value={data.debit} /> },
    // Credit notes take off what is owed as money does, so the column says both.
    { key: 'credit', header: 'Received or credited', align: 'right', mobile: 'detail', cell: (row) => (row.credit ? <Amount value={row.credit} /> : ''), total: <Amount value={data.credit} /> },
    { key: 'balance', header: 'Balance', align: 'right', mobile: 'aside', pinRight: true, cell: (row) => <Amount value={row.balance} signed className="font-medium" />, total: <Amount value={data.closing} signed /> },
  ];
  const closes = data.to ? `Owed on ${dateText(data.to)}` : 'Owed now';
  return (
    <div className="space-y-3">
      <StatStrip
        items={[
          { label: 'Opening balance', value: <Amount value={data.opening} signed />, info: data.from ? `Owed before ${dateText(data.from)}, from bills of any year.` : 'The ledger starts from the first bill.' },
          { label: 'Billed in the period', value: <Amount value={data.debit} /> },
          { label: 'Received or credited', value: <Amount value={data.credit} />, tone: 'text-emerald-700' },
          { label: 'Closing balance', value: <Amount value={data.closing} signed />, tone: 'text-rose-700', info: `${closes}.` },
        ]}
      />
      <BtTable
        caption={
          <span className="flex items-center gap-1.5">
            {data.from || data.to ? `${dateText(data.from)} – ${dateText(data.to)}` : 'All years'}
            <InfoTip label="About this ledger">Bills and verified receipts{withProject ? ' of this client’s projects' : ''}, for reconciling with the client. It does not replace the accounting books.</InfoTip>
          </span>
        }
        rows={ledgerRows(data)}
        columns={columns}
        storageKey="report-ledger"
        showTotals
        empty={<BtEmpty title="No entries in this period." />}
      />
    </div>
  );
}

/* ── exceptions, forecast, performance ───────────────────────────────────── */

function ExceptionsReport({ data, filters }: { data: ExceptionsData; filters: UrlFilters }) {
  const type = filters.get('type');
  const columns: BtColumn<ExceptionItem & { id: string }>[] = [
    { key: 'kind', header: 'Exception', pinned: true, mobile: 'title', sortValue: (row) => row.kind, cell: (row) => exceptionLabel(data, row.kind) },
    { key: 'bill', header: 'Bill', mobile: 'detail', cell: (row) => <DrillLink href={`/bill-tracking/bills/${row.billId}`} className="whitespace-nowrap">{row.gstInvoiceNumber || row.billSerialNumber || 'Open'}</DrillLink> },
    { key: 'project', header: 'Project', mobile: 'detail', sortValue: (row) => row.projectName, cell: (row) => <ClampedText text={row.projectName} lines={2} /> },
    { key: 'detail', header: 'Detail', mobile: 'detail', cell: (row) => <span className="text-xs">{row.detail}</span> },
    { key: 'amount', header: 'Amount', align: 'right', mobile: 'aside', pinRight: true, sortValue: (row) => row.amount, cell: (row) => <Amount value={row.amount} signed /> },
  ];
  const pill = (on: boolean) => cn('shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-xs', on ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-200 bg-white');
  return (
    <div className="space-y-3">
      <div className="flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0" role="group" aria-label="Kinds of exception">
        <button type="button" aria-pressed={!type} onClick={() => filters.set({ type: undefined })} className={pill(!type)}>
          All ({data.summary.reduce((sum, entry) => sum + entry.count, 0)})
        </button>
        {data.summary.map((entry) => (
          <button key={entry.kind} type="button" aria-pressed={type === entry.kind} onClick={() => filters.set({ type: entry.kind })} className={pill(type === entry.kind)}>
            {entry.label} ({entry.count})
          </button>
        ))}
      </div>
      <BtTable rows={data.rows.map((row, index) => ({ ...row, id: `${row.kind}-${row.billId}-${index}` }))} columns={columns} storageKey="report-exceptions" empty={<BtEmpty title="No exceptions for the selected filters." />} />
    </div>
  );
}

interface ForecastData {
  asOf: string;
  windows: ForecastWindow[];
  rows: ForecastItem[];
}

/** The forecast's rows within the window and of the basis chosen in the address. */
function narrowForecast(data: ForecastData, filters: UrlFilters): Record<string, unknown> {
  const window = data.windows.find((entry) => entry.key === filters.get('window'));
  const source = filters.get('source');
  return { ...data, rows: data.rows.filter((row) => (!window || (row.date >= window.from && row.date <= window.to)) && (!source || row.source === source)) };
}

function ForecastReport({ data, filters }: { data: ForecastData; filters: UrlFilters }) {
  const chosen = filters.get('window');
  const columns: BtColumn<ForecastItem & { id: string }>[] = [
    { key: 'date', header: 'Expected', pinned: true, mobile: 'title', sortType: 'date', sortValue: (row) => row.date, cell: (row) => <span className={row.date < data.asOf ? 'whitespace-nowrap font-medium text-rose-700' : 'whitespace-nowrap'}>{dateText(row.date)}</span>, total: 'Total' },
    { key: 'bill', header: 'Bill', mobile: 'detail', cell: (row) => <DrillLink href={`/bill-tracking/bills/${row.billId}`} className="whitespace-nowrap">{row.gstInvoiceNumber || row.billSerialNumber || 'Open'}</DrillLink> },
    { key: 'project', header: 'Project', mobile: 'detail', sortValue: (row) => row.projectName, cell: (row) => <ClampedText text={row.projectName} lines={2} /> },
    { key: 'source', header: 'From', mobile: 'detail', sortValue: (row) => row.source, cell: (row) => SOURCE_LABELS[row.source] },
    { key: 'owner', header: 'Owner', mobile: 'detail', cell: (row) => row.ownerName ?? '—' },
    { key: 'amount', header: 'Amount', align: 'right', mobile: 'aside', pinRight: true, sortValue: (row) => row.amount, cell: (row) => <Amount value={row.amount} />, total: <Amount value={sumBy(data.rows, (row) => row.amount)} /> },
  ];
  const windowHref = (key: string) => {
    const next = new URLSearchParams(filters.queryString);
    if (key === chosen) next.delete('window');
    else next.set('window', key);
    return `/bill-tracking/reports/forecast?${next.toString()}`;
  };
  return (
    <div className="space-y-3">
      <StatStrip
        grid="grid-cols-2 sm:grid-cols-3 xl:grid-cols-6"
        items={data.windows.map((window) => ({ label: window.label, value: <Amount value={window.amount} compact />, tone: window.key === 'overdue' ? 'text-rose-700' : undefined, hint: `${window.count.toLocaleString('en-IN')} bill${window.count === 1 ? '' : 's'}${window.key === chosen ? ' · shown' : ''}`, href: windowHref(window.key) }))}
      />
      <BtTable
        caption={
          <span className="flex items-center gap-1.5">
            {data.rows.length.toLocaleString('en-IN')} bill{data.rows.length === 1 ? '' : 's'}
            <InfoTip label="How the forecast is made up">Each open bill counts once: by what the client promised, else its expected payment date, else its due date, and never for more than is outstanding. Nothing is estimated.</InfoTip>
          </span>
        }
        rows={data.rows.map((row) => ({ ...row, id: row.billId }))}
        columns={columns}
        storageKey="report-forecast"
        showTotals
        empty={<BtEmpty title="Nothing expected for the filters set." />}
      />
    </div>
  );
}

interface PerformanceData {
  weeks: TargetPerformanceRow[];
  byDimension: { key: string; label: string; target: number; actual: number; achievement: number | null }[];
}

function PerformanceReport({ data, by }: { data: PerformanceData; by: string }) {
  const group = GROUPINGS.performance.options.find((option) => option.value === by)?.label ?? 'Name';
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <BtTable
        compact
        caption="By week"
        rows={data.weeks.map((row) => ({ ...row, id: row.week }))}
        columns={[
          { key: 'week', header: 'Week', pinned: true, mobile: 'title', sortValue: (row) => row.week, cell: (row) => <span className="whitespace-nowrap">{weekLabel(row.week)}</span> },
          { key: 'target', header: 'Target', align: 'right', cell: (row) => <Amount value={row.target} whole muted /> },
          { key: 'actual', header: 'Actual', align: 'right', mobile: 'aside', cell: (row) => <Amount value={row.actual} whole /> },
          { key: 'pct', header: 'Achieved', align: 'right', sortValue: (row) => row.achievement ?? -1, cell: (row) => percentText(row.achievement) },
        ]}
        storageKey="perf-weeks"
        empty={<BtEmpty title="No targets or collections in this period." />}
      />
      <BtTable
        compact
        caption={
          <span className="flex items-center gap-1.5">
            By {group.toLowerCase()}
            <InfoTip label="About these figures">Target against verified receipts. It is not a score of anybody’s work.</InfoTip>
          </span>
        }
        rows={data.byDimension.map((row) => ({ ...row, id: row.key }))}
        columns={[
          { key: 'label', header: group, pinned: true, mobile: 'title', sortValue: (row) => row.label, cell: (row) => <ClampedText text={row.label} lines={2} /> },
          { key: 'target', header: 'Target', align: 'right', sortValue: (row) => row.target, cell: (row) => <Amount value={row.target} whole muted /> },
          { key: 'actual', header: 'Actual', align: 'right', mobile: 'aside', sortValue: (row) => row.actual, cell: (row) => <Amount value={row.actual} whole /> },
          { key: 'pct', header: 'Achieved', align: 'right', sortValue: (row) => row.achievement ?? -1, cell: (row) => percentText(row.achievement) },
        ]}
        storageKey="perf-dimension"
        empty={<BtEmpty title="Nothing to show." />}
      />
    </div>
  );
}

/* ── exports ─────────────────────────────────────────────────────────────── */

type Row = Record<string, unknown> & { id?: string };

function exportSpecFor(kind: string, data: Record<string, unknown>, { today, ...base }: { meta: { label: string; value: string }[]; generatedBy: string; today: string }, deductionTypes: DeductionTypeMaster[]): ExportSpec<Row> {
  const money = (key: string, label: string): ExportColumn<Row> => ({ key, label, value: (row) => row[key] as number, money: true });
  const text = (key: string, label: string, map?: (value: unknown, row: Row) => string | number | undefined): ExportColumn<Row> => ({ key, label, value: (row) => (map ? map(row[key], row) : (row[key] as string)) });
  const title = titleOf(kind);
  const fileName = `${kind}-${today}`;
  const rows = (data.rows as Row[] | undefined) ?? [];
  switch (kind) {
    case 'monthly':
    case 'pi':
      return { ...base, title, fileName, rows, columns: [text('month', 'Month', (value) => monthLabel(String(value))), text('billCount', 'Bills'), ...MONTHLY_COLUMNS.map(([key, label]) => money(key, label))], totals: data.totals as Record<string, number> };
    case 'project-wise':
    case 'client-wise':
    case 'dgm-office':
    case 'bill-type': {
      const retention = kind === 'bill-type' ? [] : [money('retentionToDate', 'Retention To Date'), money('retentionReleased', 'Retention Released'), money('retentionBalance', 'Retention Balance')];
      return {
        ...base,
        title,
        fileName,
        rows,
        columns: [text('label', 'Name'), text('count', 'Bills'), money('taxable', 'Taxable'), money('gst', 'GST'), money('gross', 'Gross'), money('deduction', 'Deductions'), money('net', 'Net'), money('received', 'Received'), money('outstanding', 'Outstanding'), text('collectionPercent', 'Collection %'), money('retention', 'Retention In Period'), ...retention, text('oldestOutstandingDate', 'Oldest Outstanding'), text('averageCollectionDays', 'Avg Collection Days')],
        // The retention balances are totalled from the rows: the bill totals know only the period's.
        totals: { ...(data.totals as Record<string, number>), ...Object.fromEntries(retention.map(({ key }) => [key, sumBy(rows, (row) => Number(row[key]) || 0)])) },
      };
    }
    case 'collections':
      return { ...base, title, fileName, rows, columns: [text('receiptDate', 'Receipt Date'), text('gstInvoiceNumber', 'Invoice'), text('billSerialNumber', 'Bill No'), text('projectName', 'Project'), text('paymentMode', 'Mode'), text('utrNumber', 'UTR'), money('amount', 'Amount')], totals: { amount: data.total as number } };
    case 'deductions': {
      const types = (data.types as { id: string; name: string }[]) ?? [];
      return { ...base, title, fileName, rows: rows.map((row) => ({ ...row, ...(row.byType as Record<string, number>) })), columns: [text('label', 'Name', (value) => (data.dimension === 'month' ? monthLabel(String(value)) : String(value))), ...types.map((type) => money(type.id, type.name)), money('total', 'Total')], totals: { ...(data.totals as Record<string, number>), total: data.grandTotal as number } };
    }
    case 'retention':
      return { ...base, title, fileName, rows, columns: [text('projectName', 'Project'), money('cpbg', 'vs CPBG'), money('invoice', 'vs Invoice'), money('timeExtension', 'Time Extension'), money('other', 'Other'), money('deducted', 'Deducted'), money('released', 'Released'), money('balance', 'Balance'), text('expectedReleaseDate', 'Expected Release'), text('status', 'Status', (value) => RETENTION_STATUS_LABELS[value as keyof typeof RETENTION_STATUS_LABELS])], totals: data.totals as Record<string, number> };
    case 'ageing': {
      const report = data as unknown as AgeingReport;
      return { ...base, title: `${title} as on ${dateText(report.asOf)}`, fileName, rows: report.rows.map((row) => ({ label: row.label, count: row.count, total: row.total, ...Object.fromEntries(row.buckets.map((cell) => [cell.label, cell.amount])) })), columns: [text('label', 'Name'), text('count', 'Bills'), ...report.buckets.map((bucket) => money(bucket.label, `${bucket.label} days`)), money('total', 'Total')], totals: { ...Object.fromEntries(report.totals.map((cell) => [cell.label, cell.amount])), count: report.count, total: report.grandTotal } };
    }
    case 'not-received':
    case 'site-wise': {
      const siteWise = kind === 'site-wise';
      const deductionColumns = siteWise ? deductionTypes.map((type) => ({ key: `d-${type.id}`, label: type.name, money: true, value: (row: Row) => headDeduction(row as unknown as BillRow, type.id) })) : [];
      // The sheet writes the column the screen shows: site-wise, each bill's shortfall.
      const owing = siteWise ? money('shortfallSurplus', 'Shortfall') : money('outstandingAmount', 'Outstanding');
      const owingTotal: Record<string, number> = siteWise ? { shortfallSurplus: sumBy(rows, (row) => Number(row.shortfallSurplus) || 0) } : { outstandingAmount: (data.totals as BillTotals).outstanding };
      return {
        ...base,
        title,
        fileName,
        rows,
        columns: [text('serialNumber', 'Sl. No.'), text('billSerialNumber', 'Bill Sl No.'), text('gstInvoiceNumber', 'GST Invoice'), text('billDate', 'Date'), text('projectNameSnapshot', 'Project'), text('billTypeName', 'Type'), money('taxableAmount', 'Taxable'), money('gstAmount', 'GST'), ...deductionColumns, money('totalDeduction', 'Total Deduction'), money('netReceivable', 'Net'), money('totalReceived', 'Received'), owing, text('lastReceiptDate', 'Last Receipt'), text('paymentStatus', 'Status', (_value, row) => paymentStatusText(row as unknown as BillRow)), text('ageingDays', 'Ageing Days', (value, row) => (row.ageingBucket ? (value as number) : undefined)), text('lastFollowUpDate', 'Last Follow-up'), text('nextFollowUpDate', 'Next Follow-up'), text('collectionOwnerName', 'Owner'), text('nextCommitmentDate', 'Promise Date')],
        totals: { taxableAmount: (data.totals as BillTotals).taxable, gstAmount: (data.totals as BillTotals).gst, ...Object.fromEntries(deductionColumns.map((column) => [column.key, sumBy(rows, column.value)])), totalDeduction: (data.totals as BillTotals).deduction, netReceivable: (data.totals as BillTotals).net, totalReceived: (data.totals as BillTotals).received, ...owingTotal },
      };
    }
    case 'certification':
      return { ...base, title, fileName, rows, columns: [text('label', 'Project'), text('count', 'Bills'), text('certified', 'Certified'), text('awaiting', 'Awaiting'), money('raisedNetCertified', 'Raised Net (certified)'), money('certifiedNet', 'Certified Net'), money('variance', 'Client Change'), money('deductionChange', 'Deductions Changed'), money('notesNet', 'Notes Raised'), money('pendingGross', 'Note To Raise (Taxable + GST)'), text('pending', 'Bills With Note Pending')], totals: data.totals as unknown as Record<string, number> };
    case 'exceptions':
      return { ...base, title, fileName, rows, columns: [text('kind', 'Exception', (value) => exceptionLabel(data as unknown as ExceptionsData, String(value))), text('gstInvoiceNumber', 'Invoice'), text('billSerialNumber', 'Bill No'), text('projectName', 'Project'), text('detail', 'Detail'), money('amount', 'Amount')] };
    case 'forecast':
      return { ...base, title, fileName, rows, columns: [text('date', 'Expected'), text('gstInvoiceNumber', 'Invoice'), text('billSerialNumber', 'Bill No'), text('projectName', 'Project'), text('source', 'From', (value) => SOURCE_LABELS[value as ForecastSource]), text('ownerName', 'Owner'), money('amount', 'Amount')], totals: { amount: sumBy(rows, (row) => Number(row.amount) || 0) } };
    case 'targets':
    case 'performance':
      return { ...base, title, fileName, rows: (data.weeks as Row[]) ?? [], columns: [text('week', 'Week', (value) => weekLabel(String(value))), money('target', 'Target'), money('actual', 'Actual'), text('achievement', 'Achieved %')] };
    default: {
      const ledger = data as unknown as LedgerData;
      return { ...base, title, fileName, rows: ledgerRows(ledger) as unknown as Row[], columns: [text('date', 'Date'), text('description', 'Transaction'), text('reference', 'Reference'), money('debit', 'Billed'), money('credit', 'Received or credited'), money('balance', 'Balance')], totals: { debit: ledger.debit, credit: ledger.credit, balance: ledger.closing } };
    }
  }
}
