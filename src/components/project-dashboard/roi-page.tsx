'use client';

/**
 * ROI (`/project-dashboard/roi`): one project's return after the bank's interest on the Cash Credit
 * money in it, by day, week or month; or, with "All projects" chosen, every project side by side. The
 * server works each statement out; this groups its days and shows them as Field Control has it.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Download, FileSpreadsheet, LayoutList, Printer, RefreshCw, Settings2, TrendingUp } from 'lucide-react';

import { useAuth } from '@/components/auth/AuthProvider';
import { BG_LIST } from '@/components/bank-guarantee/bg-kit';
import { Amount, BtEmpty, BtError } from '@/components/bill-tracking/bt-ui';
import { ChartPanel, ChartSkeleton } from '@/components/bill-tracking/chart-panel';
import { DprFindingsList, DprStat, DprStatStrip } from '@/components/project-management/dpr/reports-parts';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { PageHeader } from '@/components/shared/page-header';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useUiText } from '@/hooks/use-company-profile';
import { useToast } from '@/hooks/use-toast';
import { openPrintWindow } from '@/lib/open-print-window';
import { shown, type SectionName } from '@/lib/project-dashboard/figures';
import { NO_ACCOUNT, groupDays, type Period, type RoiPeriod } from '@/lib/project-dashboard/roi';
import { PERIOD_NAME, percentWords, periodName, rateText, roiFigures, roiFileName, roiNotes, roiPrint, roiSheets, rowColumns, valueWords, type RowColumn } from '@/lib/project-dashboard/roi-figures';
import { cashCurve, daysOf, roiFindings, yearsOf, type CashPoint } from '@/lib/project-dashboard/roi-insights';
import { PER_WORDS, ROI_SETTINGS_RIGHT, missingRate, type RoiFigures } from '@/lib/project-dashboard/roi-settings';
import { exportWorkbook } from '@/lib/report-excel';
import { cn } from '@/lib/utils';

import { useProjectSections } from './api';
import { Closed, Nothing } from './parts';
import { ALL_PROJECTS, ProjectPicker, useProjectChoice } from './project-choice';
import { RoiHero } from './roi-hero';
import { RoiPlanner } from './roi-planner';
import { RoiPortfolio } from './roi-portfolio';
import { Note, Segmented } from './roi-ui';

const loadCharts = () => import('./roi-charts');
const RoiLine = dynamic(() => loadCharts().then((module) => module.RoiLine), { ssr: false, loading: () => <ChartSkeleton /> });
const CashCurve = dynamic(() => loadCharts().then((module) => module.CashCurve), { ssr: false, loading: () => <ChartSkeleton /> });
const PeriodBars = dynamic(() => loadCharts().then((module) => module.PeriodBars), { ssr: false, loading: () => <ChartSkeleton /> });

const ONLY_ROI: readonly SectionName[] = ['roi'];
const PERIODS = (['day', 'week', 'month'] as const).map((period) => [period, PERIOD_NAME[period]] as const);
/** What a chart has room for: a month of days, half a year of weeks, two years of months. The table has them all. */
const CHARTED: Record<Period, number> = { day: 31, week: 26, month: 24 };
/** Rows the table shows at first, and adds each time more are asked for. */
const ROWS = 60;
const ALL_YEARS = 'all';
const DOT: Record<string, string> = { before: '#1baf7a', irr: '#1baf7a', expected: '#1baf7a', aMonth: '#1baf7a', ccSpent: '#eb6834', balance: '#2a78d6', interest: '#eb6834', aDay: '#eb6834', left: '#1baf7a', most: '#2a78d6', mostOut: '#2a78d6', received: '#1baf7a', spent: '#eb6834' };
const BAD = '#e11d48';
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });

function Notes({ roi }: { roi: RoiFigures }) {
  const { can } = useAuthorization();
  const { statement, rules } = roi;
  if (!rules.charge) return null;
  const noRate = missingRate(roi);
  return (
    <>
      {noRate ? (
        <Note>
          {noRate.text}, so the interest is less than it should be.
          {can('View', rules.rateFrom === 'own' ? ROI_SETTINGS_RIGHT : 'Bank Balance.Interest Rate') ? <> <Link href={noRate.href} className="font-medium underline">{noRate.action}</Link></> : null}
        </Note>
      ) : null}
      {statement.unknownSpent > 0 && rules.counts === 'cc' ? (
        <Note>
          <Amount value={statement.unknownSpent} compact className="font-semibold" /> was paid with no bank account on record. {rules.unknown === 'cc' ? 'It is counted as paid from CC.' : 'No interest is counted on it.'}
        </Note>
      ) : null}
      {statement.spent > 0 && statement.ccSpent === 0 ? <Note tone="plain">Nothing on this project is recorded as paid from a CC account, so there is no interest.</Note> : null}
    </>
  );
}

function Figures({ roi }: { roi: RoiFigures }) {
  const figures = roiFigures(roi);
  if (!figures.length) return null;
  const isWide = figures.length === 8;
  // The last row is filled, so the strip never ends in a hole.
  const empty = isWide ? 0 : (4 - (figures.length % 4)) % 4;
  return (
    <DprStatStrip label="Figures" columns={isWide ? 8 : 4}>
      {figures.map((figure) => (
        <DprStat
          key={figure.key} accent={figure.isBad ? BAD : DOT[figure.key] ?? '#64748b'} label={figure.label} detail={figure.note}
          value={figure.value === null ? <span className="text-sm font-medium text-muted-foreground">Not yet</span> : figure.kind === 'money' ? <Amount value={figure.value} compact signed={figure.isBad} /> : <span className={cn(figure.isBad && 'text-rose-600')}>{valueWords(figure)}</span>}
        />
      ))}
      {Array.from({ length: empty }, (_, index) => (
        <div key={index} className={cn('bg-card', index >= figures.length % 2 && empty > 1 && 'hidden sm:block')} aria-hidden="true" />
      ))}
    </DprStatStrip>
  );
}

function Charts({ roi, periods, curve, by }: { roi: RoiFigures; periods: readonly RoiPeriod[]; curve: readonly CashPoint[]; by: Period }) {
  const { statement, rules } = roi;
  const last = <Row,>(rows: readonly Row[]) => rows.slice(-CHARTED[by]);
  if (!periods.length) return null;
  const hasCc = statement.ccSpent > 0 && statement.isCharged;
  return (
    <>
      <ChartPanel title="Received against spent" description="All that has come in to date, and all that has gone out to date with its interest. Where the green line is above, the project has paid for itself.">
        <CashCurve rows={last(curve)} by={by} />
      </ChartPanel>
      <ChartPanel title="ROI so far" description={`At the end of each ${by}, ${statement.isCharged ? 'after interest' : 'with interest switched off'}.`}>
        <RoiLine rows={last(periods)} by={by} target={rules.target} />
      </ChartPanel>
      {hasCc ? (
        <>
          <ChartPanel title="CC money in the project" description="What was paid from CC and not paid back yet, with the interest added to it. Below zero, more has been received than was used.">
            <PeriodBars rows={last(periods)} by={by} of="balance" name="CC in use at the end" tone="billing" />
          </ChartPanel>
          <ChartPanel title={`Interest each ${by}`} description={rules.count === 'days' ? 'The interest on that money, up to today.' : `The interest on that money. The ${rules.every} now running is charged whole.`}>
            <PeriodBars rows={last(periods)} by={by} of="interest" name="Interest" tone="outstanding" />
          </ChartPanel>
          <Accounts roi={roi} />
        </>
      ) : null}
    </>
  );
}

function Accounts({ roi: { statement } }: { roi: RoiFigures }) {
  const most = Math.max(...statement.accounts.map((account) => account.spent), 1);
  return (
    <ChartPanel title="By CC account" description={`What each account paid for this project, and the interest on it so far.${statement.accounts.some((account) => account.name === NO_ACCOUNT) ? ' Other payments are those from another account, or with none on record.' : ''}`}>
      <ul className="space-y-4">
        {statement.accounts.map((account) => (
          <li key={account.name}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate font-medium" title={account.name}>{account.name}</span>
              <Amount value={account.spent} compact className="shrink-0 font-semibold" />
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <div className="h-full rounded-full bg-[#2a78d6]" style={{ width: `${Math.max(1, (account.spent / most) * 100)}%` }} />
            </div>
            <p className="mt-1 text-xs text-muted-foreground"><Amount value={account.interest} compact /> interest so far</p>
          </li>
        ))}
      </ul>
    </ChartPanel>
  );
}

type Row = RoiPeriod & { id: string };
function cellOf(column: RowColumn, row: Row, by: Period): ReactNode {
  const value = column.of(row);
  if (column.kind === 'period') return <span className="whitespace-nowrap font-medium">{periodName(row, by)}</span>;
  if (column.kind === 'rate') return rateText(row) || '—';
  if (column.kind === 'percent') return <span className={cn('tabular-nums', typeof value === 'number' && value < 0 && 'text-rose-600')}>{percentWords(value as number | null)}</span>;
  return <Amount value={Number(value)} muted />;
}

function Rows({ roi, periods, by, year }: { roi: RoiFigures; periods: readonly RoiPeriod[]; by: Period; year: string | null }) {
  const [most, setMost] = useState(ROWS);
  const rows = periods.map((row): Row => ({ ...row, id: row.from })).reverse();
  const columns = rowColumns(roi.columns, by, periods).map((column): ListColumn<Row> => ({
    header: column.kind === 'rate' ? `${column.label} ${PER_WORDS[roi.statement.ratePer]}` : column.label,
    cell: (row) => cellOf(column, row, by), align: column.kind === 'period' ? 'left' : 'right', mobile: column.kind === 'period' ? 'title' : column.key === 'interest' ? 'aside' : 'detail',
  }));
  const sum = (key: 'received' | 'spent' | 'interest') => rows.reduce((so, row) => so + row[key], 0);
  return (
    <TableCard
      title={`${PERIOD_NAME[by]} by ${by}`} descriptionAs="info" description={`${roiNotes(roi).slice(0, 2).join(' ')} A column that would only repeat Spent or Received is left out.${by === 'month' ? '' : ` A ${by} in which nothing moved and no interest ran is left out.`}`} count={rows.length} noun={by} className={BG_LIST}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-sm">
          <span className="flex flex-wrap gap-x-5 gap-y-1 text-muted-foreground">
            <span className="font-medium text-foreground">{year ? `Total of ${year}` : 'Total'}</span>
            <span>Received <Amount value={sum('received')} className="font-semibold text-foreground" /></span>
            <span>Spent <Amount value={sum('spent')} className="font-semibold text-foreground" /></span>
            <span>Interest <Amount value={sum('interest')} className="font-semibold text-foreground" /></span>
          </span>
          {rows.length > most ? <Button type="button" variant="outline" size="sm" onClick={() => setMost((shownNow) => shownNow + ROWS)}>Show {Math.min(ROWS, rows.length - most)} more</Button> : null}
        </div>
      }
    >
      <DataList rows={rows.slice(0, most)} columns={columns} dense frameless empty={<Nothing>Nothing has been received or spent on this project yet.</Nothing>} />
    </TableCard>
  );
}

function ExportMenu({ roi, project, by, year, readAt }: { roi: RoiFigures; project: string; by: Period; year: string | null; readAt: number | null }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const t = useUiText();
  const taken = () => ({ on: TODAY.format(new Date(readAt ?? Date.now())), by: user?.name ?? '' });
  const failed = (error: unknown) => {
    console.error('ROI export failed:', error);
    toast({ title: 'The file could not be made', description: 'Please try again.', variant: 'destructive' });
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" aria-label={t('export')} title={t('export')} className="w-10 px-0 sm:w-auto sm:px-4">
          <Download className="h-4 w-4" aria-hidden="true" />
          <span className="ml-2 hidden sm:inline">{t('export')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onSelect={() => void exportWorkbook(`${roiFileName(project, by, taken().on)}.xlsx`, roiSheets(roi, project, by, year, taken())).catch(failed)}>
          <FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" /> Excel (.xlsx)
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            try {
              if (!openPrintWindow(roiPrint(roi, project, by, year, taken()))) toast({ title: 'Nothing opened to print', description: 'Allow pop-ups for this site, then print again.', variant: 'destructive' });
            } catch (error) {
              failed(error);
            }
          }}
        >
          <Printer className="mr-2 h-4 w-4" aria-hidden="true" /> Print / PDF
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One project, from its headline down to its days. */
function ProjectReturn({ roi, projectId, by, onBy, year, onYear }: { roi: RoiFigures; projectId: string; by: Period; onBy: (by: Period) => void; year: string | null; onYear: (year: string | null) => void }) {
  const { days } = roi.statement;
  const years = useMemo(() => yearsOf(days), [days]);
  const chosen = useMemo(() => daysOf(days, year), [days, year]);
  const periods = useMemo(() => groupDays(chosen.days, by, chosen.before.interest), [chosen, by]);
  const curve = useMemo(() => cashCurve(periods, chosen.before), [periods, chosen]);
  const findings = useMemo(() => roiFindings(roi), [roi]);
  return (
    <>
      <Notes roi={roi} />
      <RoiHero roi={roi} />
      <Figures roi={roi} />
      {findings.length ? <DprFindingsList title="What moves the ROI" info="Worked out from this project's own bills, requisitions and CC interest. Each line changes one thing and leaves the rest as it is." findings={findings} empty="" /> : null}
      {days.length ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Select value={year ?? ALL_YEARS} onValueChange={(value) => onYear(value === ALL_YEARS ? null : value)}>
            <SelectTrigger aria-label="Financial year" className="w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_YEARS}>From the beginning</SelectItem>
              {years.map((one) => <SelectItem key={one} value={one}>FY {one}</SelectItem>)}
            </SelectContent>
          </Select>
          <Segmented label="Group by" value={by} options={PERIODS} onChange={onBy} isInline />
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Charts roi={roi} periods={periods} curve={curve} by={by} />
        <RoiPlanner key={`${projectId}|${roi.statement.ratePer}|${roi.statement.lastRatePct ?? ''}`} per={roi.statement.ratePer} pct={roi.statement.lastRatePct} adding={roi.rules.adding} isWide={!(roi.statement.ccSpent > 0 && roi.statement.isCharged)} />
      </div>
      <Rows key={`${projectId}|${by}|${year ?? ''}`} roi={roi} periods={periods} by={by} year={year} />
    </>
  );
}

export default function RoiPage() {
  const { can } = useAuthorization();
  const choice = useProjectChoice();
  const { choices, options, asked, chosen, choose } = choice;
  const isAll = asked === ALL_PROJECTS;
  const { sections, busy, readAt, reload } = useProjectSections(isAll ? null : chosen?.id ?? null, ONLY_ROI, true);
  const { data, error, loading } = sections.roi;
  const roi = isAll ? null : shown(data?.roi);
  /** What this person chose on the page; until then, what Settings say. */
  const [picked, setPicked] = useState<Period | null>(null);
  const by = picked ?? roi?.rules.showBy ?? 'month';
  const [asYear, setAsYear] = useState<{ project: string; year: string | null }>({ project: '', year: null });
  // A year chosen on one project is not carried to another, which may have none of it.
  const year = chosen && asYear.project === chosen.id ? asYear.year : null;

  useEffect(() => {
    void loadCharts();
  }, []);

  const settings = can('View', ROI_SETTINGS_RIGHT) || can('Edit', ROI_SETTINGS_RIGHT) ? (
    <Button asChild variant="outline" size="icon">
      <Link href="/project-dashboard/settings" aria-label="Settings" title="Settings">
        <Settings2 className="h-4 w-4" aria-hidden="true" />
      </Link>
    </Button>
  ) : null;

  return (
    <main className="w-full space-y-4 px-2 py-4 sm:px-3 md:px-4">
      <PageHeader
        icon={TrendingUp}
        eyebrow={isAll || chosen ? 'ROI' : undefined}
        title={isAll ? 'All projects' : chosen?.name ?? 'ROI'}
        backHref={chosen && !isAll ? `/project-dashboard?project=${encodeURIComponent(chosen.id)}` : '/project-dashboard'}
        backLabel="Back to Project Dashboard"
        actions={
          <>
            <ProjectPicker choice={choice} hasAll />
            {!isAll && choices.data && choices.data.length > 1 ? (
              <Button type="button" variant="outline" onClick={() => choose(ALL_PROJECTS)} aria-label="All projects side by side" title="All projects side by side" className="w-10 px-0 sm:w-auto sm:px-4">
                <LayoutList className="h-4 w-4" aria-hidden="true" />
                <span className="ml-2 hidden sm:inline">All projects</span>
              </Button>
            ) : null}
            {chosen && roi ? <ExportMenu roi={roi} project={chosen.name} by={by} year={year} readAt={readAt} /> : null}
            {chosen && !isAll ? (
              <Button type="button" variant="outline" size="icon" onClick={reload} disabled={busy} aria-label="Refresh the figures" title="Refresh the figures">
                <RefreshCw className={cn('h-4 w-4', busy && 'animate-spin')} aria-hidden="true" />
              </Button>
            ) : null}
            {settings}
          </>
        }
      />
      <BtError message={choices.error} onRetry={choices.refused ? undefined : choices.reload} />
      {isAll ? (
        choices.data ? <RoiPortfolio projects={choices.data} /> : choices.error ? null : <Skeleton className="h-40 w-full rounded-2xl" role="status" aria-label="Loading" />
      ) : !chosen ? (
        choices.loading ? <Skeleton className="h-40 w-full rounded-2xl" role="status" aria-label="Loading" /> : choices.error ? null : (
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <BtEmpty icon={TrendingUp} title={options.length === 0 ? 'No project is open to you here yet' : asked ? 'That project is not open to you, or no longer exists' : 'Choose a project'} description={options.length > 1 ? 'Or choose All projects to see them side by side.' : undefined} />
          </div>
        )
      ) : (
        <>
          <BtError message={error ? `${error}${roi ? ' Older figures are shown.' : ''}` : null} onRetry={reload} />
          {data?.roi.state === 'closed' ? (
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <Closed needs={data.roi.needs} />
            </div>
          ) : data?.roi.state === 'shown' && !roi ? (
            <Note>Not known in full: {data.roi.leftOut.toLocaleString('en-IN')} of this project&apos;s requisitions {data.roi.leftOut === 1 ? 'is' : 'are'} not open to you. Part of the spending would show a better return than there is.</Note>
          ) : roi ? (
            <ProjectReturn roi={roi} projectId={chosen.id} by={by} onBy={setPicked} year={year} onYear={(value) => setAsYear({ project: chosen.id, year: value })} />
          ) : loading ? (
            <div className="space-y-4" role="status" aria-label="Loading the ROI">
              <Skeleton className="h-64 w-full rounded-2xl" />
              <Skeleton className="h-20 w-full rounded-2xl" />
              <Skeleton className="h-72 w-full rounded-xl" />
            </div>
          ) : null}
        </>
      )}
    </main>
  );
}
