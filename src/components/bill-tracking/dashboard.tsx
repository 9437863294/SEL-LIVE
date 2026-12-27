'use client';

/**
 * Bill Tracking dashboard (`/bill-tracking/dashboard`).
 *
 * Two strips of figures, then the charts: what was billed in the period chosen, and what is owed now,
 * which does not depend on the year a bill was dated in (Settings can have it follow the year). Every
 * figure is computed on the server and is a way in: it links to the register, a report or the
 * retention page filtered to exactly what was counted. Lists of bills are on those pages, not here.
 */

import { useEffect } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { LayoutDashboard } from 'lucide-react';

import { PageHeader } from '@/components/shared/page-header';
import { monthKeyOf, monthRange } from '@/lib/bill-tracking/calculations';
import { categoryName } from '@/lib/bill-tracking/categories';
import type { CertificationTotals } from '@/lib/bill-tracking/certification';
import type { AgeingReport, DashboardKpis, ForecastWindow, GroupRow, MonthlyFlowPoint, TargetPerformanceRow } from '@/lib/bill-tracking/reports';

import { useBt, useBtQuery, useLookups } from './bt-client';
import { BillFilterBar, NO_VALUE, useUrlFilters } from './bt-filters';
import { ChartPanel, ChartSkeleton } from './chart-panel';
import { Amount, BtError, BtLoading, StatStrip, dateText, percentText, toQuery } from './bt-ui';

interface DashboardData {
  asOf: string;
  /** The year of the billing figures, or 'all'. */
  financialYear: string;
  /** What is owed is read over: 'all', or the year chosen where Settings has the balances follow it. */
  positionYears: string;
  unraised: { count: number; net: number };
  kpis: DashboardKpis;
  monthly: MonthlyFlowPoint[];
  projects: GroupRow[];
  clients: GroupRow[];
  billTypes: GroupRow[];
  ageing: AgeingReport;
  targets: TargetPerformanceRow[];
  forecast: ForecastWindow[];
  exceptions: { kind: string; label: string; count: number; amount: number }[];
  retention: { deducted: number; released: number; balance: number; dueThisMonth: number; overdue: number };
  certification: CertificationTotals;
}

/**
 * The charts come in their own chunk (the chart library is most of the page's script), fetched while
 * the figures load, so the page can draw its figures without waiting to parse it.
 */
const loadCharts = () => import('./dashboard-charts');
const BillingCollectionChart = dynamic(() => loadCharts().then((module) => module.BillingCollectionChart), { ssr: false, loading: () => <ChartSkeleton /> });
const AgeingChart = dynamic(() => loadCharts().then((module) => module.AgeingChart), { ssr: false, loading: () => <ChartSkeleton /> });
const RankedBars = dynamic(() => loadCharts().then((module) => module.RankedBars), { ssr: false, loading: () => <ChartSkeleton /> });
const TargetActualChart = dynamic(() => loadCharts().then((module) => module.TargetActualChart), { ssr: false, loading: () => <ChartSkeleton /> });
const RetentionBar = dynamic(() => loadCharts().then((module) => module.RetentionBar), { ssr: false, loading: () => <ChartSkeleton className="h-9" /> });

/** Bars that fit a chart's height with a name of two lines each. */
const RANKED = 7;
/** Lines of a compact panel. */
const PANEL_LINES = 6;

/** Two, four or eight figures to a row: eight always end their row, whatever the screen. */
const EIGHT = 'grid-cols-2 sm:grid-cols-4 min-[1400px]:grid-cols-8';

type Params = Record<string, string | undefined>;

/** A compact panel's figures, a line each, every line a link where the person may open the page. */
function PanelLines({ lines }: { lines: { key: string; label: string; count?: number; amount: number; tone?: string; href?: string }[] }) {
  return (
    <ul className="space-y-1.5 text-sm">
      {lines.map((line) => (
        <li key={line.key} className="flex items-baseline justify-between gap-3">
          <span className="min-w-0">
            {line.href ? (
              <Link href={line.href} className="hover:underline">
                {line.label}
              </Link>
            ) : (
              line.label
            )}
            {line.count !== undefined ? <span className="ml-1 text-xs tabular-nums text-muted-foreground">({line.count.toLocaleString('en-IN')})</span> : null}
          </span>
          <Amount value={line.amount} compact signed className={line.tone ?? 'font-semibold'} />
        </li>
      ))}
    </ul>
  );
}

export default function BillTrackingDashboard() {
  const lookups = useLookups();
  const { can } = useBt();
  const filters = useUrlFilters();
  const { data, loading, error, reload } = useBtQuery<DashboardData>(`dashboard?${filters.apiQuery()}`);
  // Start fetching the chart chunk now, alongside the figures, rather than once they arrive.
  useEffect(() => {
    void loadCharts();
  }, []);

  // Links carry every filter in force forward — whatever the bar set — so a figure opens the bills
  // it was worked out from. Paging and sorting stay behind.
  const carry: Params = { fy: filters.fy };
  filters.params.forEach((value, key) => {
    if (!['fy', 'page', 'pageSize', 'sort', 'dir', 'view', 'mine'].includes(key)) carry[key] = value;
  });
  /** To a page the person may open; elsewhere the figure is just a figure. */
  const to = (resource: string, path: string, params: Params) => (can(resource, 'View') ? `${path}${toQuery(params)}` : undefined);
  /** What was billed in the period: only bills raised to the client, when some are not. */
  const billed = (extra: Params = {}): Params => ({ ...carry, ...(data?.unraised.count ? { raised: '1' } : {}), ...extra });
  /** What is owed now: over every year, where it is counted so, and then no bill dates either. */
  const everyYear: Params = { ...carry, fy: 'all', from: undefined, to: undefined };
  const owed = (extra: Params = {}): Params => ({ ...(data?.positionYears === 'all' ? everyYear : carry), ...extra });

  /** The bills of one month of the billing chart, within any bill dates chosen. */
  const billsOfMonth = (month: string) => {
    const { from, to: end } = monthRange(month);
    return to('Bills', '/bill-tracking/bills', billed({ from: carry.from && carry.from > from ? carry.from : from, to: carry.to && carry.to < end ? carry.to : end }));
  };
  /** The receipts of a month, whatever year their bills are of. */
  const receiptsOfMonth = (month: string) => {
    const { from, to: end } = monthRange(month);
    return to('Reports', '/bill-tracking/reports/collections', { ...everyYear, from, to: end });
  };
  const bills = (count: number) => `${count.toLocaleString('en-IN')} bill${count === 1 ? '' : 's'}`;

  return (
    <div className="space-y-4">
      <PageHeader icon={LayoutDashboard} title="Billing & Collection Dashboard" />

      {/* The bill register's own filter bar, so the dashboard is filtered exactly as the lists it
          opens. It is worked out from the same filters on the server. */}
      <BillFilterBar filters={filters} page="dashboard" hide={['cert', 'mine']} />

      <BtError message={error} onRetry={reload} />
      {loading && !data ? <BtLoading label="Calculating…" /> : null}

      {data ? (
        <>
          <StatStrip
            grid={EIGHT}
            title={data.financialYear === 'all' ? 'Billed, all years' : `Billed in FY ${data.financialYear}`}
            items={[
              { label: 'Taxable', value: <Amount value={data.kpis.taxable} compact />, href: to('Bills', '/bill-tracking/bills', billed()) },
              { label: 'GST', value: <Amount value={data.kpis.gst} compact />, href: to('Reports', '/bill-tracking/reports/monthly', carry) },
              { label: 'Gross', value: <Amount value={data.kpis.gross} compact />, href: to('Bills', '/bill-tracking/bills', billed()) },
              { label: 'Deductions', value: <Amount value={data.kpis.deduction} compact />, href: to('Reports', '/bill-tracking/deductions', carry) },
              { label: 'Net receivable', value: <Amount value={data.kpis.net} compact />, href: to('Bills', '/bill-tracking/bills', billed()) },
              { label: 'Collected', value: <Amount value={data.kpis.received} compact />, tone: 'text-emerald-700', href: to('Reports', '/bill-tracking/reports/collections', carry), info: 'Received so far on the bills of this period. The report it opens lists receipts by the date the money came.' },
              { label: 'Collection %', value: percentText(data.kpis.collectionPercent), href: to('Reports', '/bill-tracking/reports/project-wise', carry), info: 'Collected ÷ net receivable.' },
              { label: 'Not yet raised', value: <Amount value={data.unraised.net} compact />, tone: data.unraised.count ? 'text-amber-700' : undefined, hint: bills(data.unraised.count), href: to('Bills', '/bill-tracking/bills', { ...carry, raised: '0' }), info: 'Net of the bills still being prepared. They are in none of the other figures.' },
            ]}
          />
          <StatStrip
            grid={EIGHT}
            title={
              <>
                {data.asOf === lookups.today ? 'Owed now' : `Owed on ${dateText(data.asOf)}`}
                <span className="text-xs font-normal text-slate-500">{data.positionYears === 'all' ? 'All years' : `FY ${data.positionYears}`}</span>
              </>
            }
            items={[
              { label: 'Outstanding', value: <Amount value={data.kpis.outstanding} compact />, tone: 'text-rose-700', href: to('Bills', '/bill-tracking/outstanding', owed()) },
              { label: 'Overdue', value: <Amount value={data.kpis.overdue} compact />, tone: 'text-rose-700', href: to('Bills', '/bill-tracking/outstanding', owed({ chip: 'overdue' })), info: 'Outstanding on bills past their due date.' },
              // A running balance: over every year, whatever the setting.
              { label: 'Retention held', value: <Amount value={data.kpis.retentionBalance} compact />, href: to('Retention', '/bill-tracking/retention', { ...everyYear, fy: undefined }), info: 'Deducted as retention over all years, less what has been released.' },
              { label: 'Awaiting certification', value: data.certification.awaiting.toLocaleString('en-IN'), href: to('Bills', '/bill-tracking/bills', owed({ view: 'certified', cert: 'awaiting' })), info: `Bills the client has not certified yet, of ${data.certification.count.toLocaleString('en-IN')} it certifies.` },
              // By invoice value: only a changed taxable or GST needs a note; the certified deductions apply to the bill directly.
              { label: 'Notes to raise', value: <Amount value={data.certification.pendingGross} compact signed />, tone: data.certification.pending ? 'text-violet-700' : undefined, hint: bills(data.certification.pending), href: to('Bills', '/bill-tracking/bills', owed({ view: 'compare', cert: 'pending' })), info: 'The client certified a different taxable or GST on these bills. Minus means credit notes.' },
              { label: 'Missed promises', value: data.kpis.missedCommitments.toLocaleString('en-IN'), tone: data.kpis.missedCommitments ? 'text-rose-700' : undefined, href: to('Bills', '/bill-tracking/outstanding', owed({ chip: 'commitment_missed' })), info: 'Bills whose promised payment date has passed with money still outstanding.' },
              { label: 'Promised this week', value: <Amount value={data.kpis.promisedThisWeek} compact />, href: to('Reports', '/bill-tracking/reports/forecast', owed({ window: 'thisWeek', source: 'commitment' })), info: 'Promised by clients from today to Sunday.' },
              { label: 'Collected this month', value: <Amount value={data.kpis.collectionThisMonth} compact />, tone: 'text-emerald-700', href: receiptsOfMonth(monthKeyOf(data.asOf)), info: 'Verified receipts dated this month, for bills of any year.' },
            ]}
          />

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <ChartPanel title="Billing vs collection" description="Net billed and collected each month; the line is what was owed at the end of the month, for bills of every year. Click a bar to open what it counts.">
              <BillingCollectionChart data={data.monthly} asOf={data.asOf} billingHref={billsOfMonth} collectionHref={receiptsOfMonth} />
            </ChartPanel>
            <ChartPanel title="Ageing of outstanding" description="Click a bar to open those bills." aside={bills(data.ageing.count)} href={to('Reports', '/bill-tracking/ageing', owed())}>
              <AgeingChart data={data.ageing.totals} hrefOf={(ageing) => to('Bills', '/bill-tracking/outstanding', owed({ ageing, asOf: data.asOf === lookups.today ? undefined : data.asOf, basis: data.ageing.basis }))} />
            </ChartPanel>
            <ChartPanel title="Project-wise outstanding" description="The projects that owe the most." href={to('Reports', '/bill-tracking/reports/project-wise', owed())}>
              <RankedBars valueLabel="Outstanding" empty="Nothing outstanding for the filters set." data={data.projects.filter((row) => row.outstanding > 0).slice(0, RANKED).map((row) => ({ key: row.key, label: row.label, value: row.outstanding, href: to('Bills', '/bill-tracking/outstanding', owed({ project: row.key })) }))} />
            </ChartPanel>
            <ChartPanel title="Client-wise outstanding" description="The clients that owe the most." href={to('Reports', '/bill-tracking/reports/client-wise', owed())}>
              <RankedBars valueLabel="Outstanding" empty="Nothing outstanding for the filters set." data={data.clients.filter((row) => row.outstanding > 0).slice(0, RANKED).map((row) => ({ key: row.key, label: row.label, value: row.outstanding, href: to('Bills', '/bill-tracking/outstanding', owed({ client: row.key === '—' ? NO_VALUE : row.key })) }))} />
            </ChartPanel>
            <ChartPanel title="Billing by main category" description="Net billed in the period, by main category." href={to('Reports', '/bill-tracking/reports/bill-type', { ...carry, by: 'category' })}>
              <RankedBars valueLabel="Net billed" empty="Nothing billed for the filters set." data={[...data.billTypes].sort((a, b) => b.net - a.net).slice(0, RANKED).map((row) => ({ key: row.key, label: categoryName(row.key, lookups.config.billCategories, row.label), value: row.net, href: to('Bills', '/bill-tracking/bills', billed({ category: row.key })) }))} />
            </ChartPanel>
            <ChartPanel title="Collection target vs actual" description="The last 12 weeks." href={to('Targets', '/bill-tracking/targets', carry)}>
              <TargetActualChart data={data.targets} href={to('Targets', '/bill-tracking/targets', carry)} />
            </ChartPanel>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <ChartPanel title="Retention" description="Over all years: what clients deducted, what they have released and what they still hold." href={to('Retention', '/bill-tracking/retention', { ...everyYear, fy: undefined })} bodyClassName="flex flex-col justify-between gap-4">
              <RetentionBar released={data.retention.released} balance={data.retention.balance} href={to('Retention', '/bill-tracking/retention', { ...everyYear, fy: undefined })} />
              <PanelLines
                lines={[
                  { key: 'deducted', label: 'Deducted to date', amount: data.retention.deducted },
                  { key: 'due', label: 'Due this month', amount: data.retention.dueThisMonth },
                  { key: 'overdue', label: 'Overdue', amount: data.retention.overdue, tone: 'font-semibold text-rose-700' },
                ]}
              />
            </ChartPanel>
            <ChartPanel title="Collection forecast" description="From promises, expected payment dates and due dates only. Nothing is estimated." href={to('Reports', '/bill-tracking/reports/forecast', owed())}>
              <PanelLines lines={data.forecast.map((window) => ({ key: window.key, label: window.label, count: window.count, amount: window.amount, tone: window.key === 'overdue' ? 'font-semibold text-rose-700' : undefined, href: to('Reports', '/bill-tracking/reports/forecast', owed({ window: window.key })) }))} />
            </ChartPanel>
            <ChartPanel title="Needs attention" description="What to look at first, by amount." aside={data.exceptions.length > PANEL_LINES ? `${PANEL_LINES} of ${data.exceptions.length}` : undefined} href={to('Reports', '/bill-tracking/reports/exceptions', owed())}>
              {data.exceptions.length ? (
                <PanelLines
                  lines={[...data.exceptions]
                    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
                    .slice(0, PANEL_LINES)
                    .map((entry) => ({ key: entry.kind, label: entry.label, count: entry.count, amount: entry.amount, href: to('Reports', '/bill-tracking/reports/exceptions', owed({ type: entry.kind })) }))}
                />
              ) : (
                <p className="text-sm text-muted-foreground">Nothing needs attention for the filters set.</p>
              )}
            </ChartPanel>
          </div>
        </>
      ) : null}
    </div>
  );
}
