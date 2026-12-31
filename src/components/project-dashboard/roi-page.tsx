'use client';

/**
 * ROI of one project (`/project-dashboard/roi`): what came back for what was spent, after the bank's
 * interest on the Cash Credit money in it, by day, week or month. The server works the statement out;
 * this groups its days and shows them as Field Control has it.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { AlertTriangle, Download, FileSpreadsheet, Info, Printer, RefreshCw, Settings2, TrendingUp } from 'lucide-react';

import { useAuth } from '@/components/auth/AuthProvider';
import { BG_LIST } from '@/components/bank-guarantee/bg-kit';
import { Choice } from '@/components/bank-guarantee/settings-control';
import { Amount, BtEmpty, BtError } from '@/components/bill-tracking/bt-ui';
import { ChartPanel, ChartSkeleton } from '@/components/bill-tracking/chart-panel';
import { DprStat, DprStatStrip } from '@/components/project-management/dpr/reports-parts';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { PageHeader } from '@/components/shared/page-header';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useUiText } from '@/hooks/use-company-profile';
import { useToast } from '@/hooks/use-toast';
import { openPrintWindow } from '@/lib/open-print-window';
import { shown, type SectionName } from '@/lib/project-dashboard/figures';
import { NO_ACCOUNT, groupDays, type Period, type RoiPeriod } from '@/lib/project-dashboard/roi';
import { PERIOD_NAME, percentWords, periodName, rateText, roiFigures, roiFileName, roiNotes, roiPrint, roiSheets, rowColumns, type RowColumn } from '@/lib/project-dashboard/roi-figures';
import { PER_WORDS, ROI_SETTINGS_RIGHT, missingRate, noReturnText, type RoiFigures } from '@/lib/project-dashboard/roi-settings';
import { exportWorkbook } from '@/lib/report-excel';
import { cn } from '@/lib/utils';

import { useProjectSections } from './api';
import { Closed, Nothing } from './parts';
import { ProjectPicker, useProjectChoice } from './project-choice';
import { RoiPlanner } from './roi-planner';

const loadCharts = () => import('./roi-charts');
const RoiLine = dynamic(() => loadCharts().then((module) => module.RoiLine), { ssr: false, loading: () => <ChartSkeleton /> });
const PeriodBars = dynamic(() => loadCharts().then((module) => module.PeriodBars), { ssr: false, loading: () => <ChartSkeleton /> });

const ONLY_ROI: readonly SectionName[] = ['roi'];
const PERIODS: readonly Period[] = ['day', 'week', 'month'];
/** What a chart has room for: a month of days, half a year of weeks, two years of months. The table has them all. */
const CHARTED: Record<Period, number> = { day: 31, week: 26, month: 24 };
/** Rows the table shows at first, and adds each time more are asked for. */
const ROWS = 60;
const DOT: Record<string, string> = { after: '#1baf7a', before: '#1baf7a', aMonth: '#1baf7a', ccSpent: '#eb6834', balance: '#2a78d6', interest: '#eb6834', left: '#1baf7a', breakEven: '#64748b', base: '#64748b', mostOut: '#2a78d6', most: '#2a78d6', received: '#1baf7a', spent: '#eb6834' };
const BAD = '#e11d48';
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });

function Note({ tone = 'warning', children }: { tone?: 'warning' | 'plain'; children: ReactNode }) {
  const Icon = tone === 'warning' ? AlertTriangle : Info;
  return (
    <p role="status" className={cn('flex items-start gap-2 rounded-lg border px-3 py-2 text-sm', tone === 'warning' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-white text-slate-700')}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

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
  const isWide = figures.length === 8;
  // The last row is filled, so the strip never ends in a hole.
  const empty = isWide ? 0 : (4 - (figures.length % 4)) % 4;
  return (
    <DprStatStrip label="Return on investment" columns={isWide ? 8 : 4}>
      {figures.map(({ key, label, kind, value, places, note, isBad }) => (
        <DprStat
          key={key}
          accent={isBad ? BAD : DOT[key] ?? '#64748b'}
          label={label}
          value={value === null ? <span className="text-sm font-medium text-muted-foreground">{noReturnText(roi.rules.against)}</span> : kind === 'money' ? <Amount value={value} compact signed={isBad} /> : <span className={cn(isBad && 'text-rose-600')}>{percentWords(value, places)}</span>}
          detail={note}
        />
      ))}
      {Array.from({ length: empty }, (_, index) => (
        <div key={index} className={cn('bg-card', index >= figures.length % 2 && empty > 1 && 'hidden sm:block')} aria-hidden="true" />
      ))}
    </DprStatStrip>
  );
}

function Charts({ roi, periods, by }: { roi: RoiFigures; periods: readonly RoiPeriod[]; by: Period }) {
  const { statement } = roi;
  const rows = periods.slice(-CHARTED[by]);
  if (!rows.length) return null;
  const hasCc = statement.ccSpent > 0;
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <ChartPanel title="ROI so far" description={`At the end of each ${by}, ${statement.isCharged ? 'after interest' : 'with interest switched off'}.`}>
        <RoiLine rows={rows} by={by} />
      </ChartPanel>
      {hasCc ? (
        <>
          <ChartPanel title="CC money in the project" description="What was paid from CC accounts and not paid back yet, with the interest added to it. Below zero, more has been received than was used.">
            <PeriodBars rows={rows} by={by} of="balance" name="CC in use at the end" tone="billing" />
          </ChartPanel>
          <ChartPanel title={`Interest each ${by}`} description={roi.rules.count === 'days' ? 'The interest on that money, up to today.' : `The interest on that money. The ${roi.rules.every} now running is charged whole.`}>
            <PeriodBars rows={rows} by={by} of="interest" name="Interest" tone="outstanding" />
          </ChartPanel>
          <ChartPanel title="By CC account" description={`What each account paid for this project, and the interest on it so far.${statement.accounts.some((account) => account.name === NO_ACCOUNT) ? ' Other payments are those from another account, or with none on record.' : ''}`}>
            <dl className="divide-y divide-slate-100">
              {statement.accounts.map((account) => (
                <div key={account.name} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-0.5 py-2.5 first:pt-0 sm:grid-cols-[minmax(0,1fr)_7rem_7rem]">
                  <dt className="truncate text-sm font-medium" title={account.name}>{account.name}</dt>
                  <dd className="text-right text-sm font-semibold"><Amount value={account.spent} compact /><span className="ml-1.5 text-xs font-normal text-muted-foreground sm:hidden">paid</span></dd>
                  <dd className="col-start-2 text-right text-sm sm:col-start-3"><Amount value={account.interest} compact /> <span className="text-xs text-muted-foreground">interest</span></dd>
                </div>
              ))}
            </dl>
          </ChartPanel>
        </>
      ) : null}
    </div>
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

function Rows({ roi, periods, by }: { roi: RoiFigures; periods: readonly RoiPeriod[]; by: Period }) {
  const [most, setMost] = useState(ROWS);
  const rows = periods.map((row): Row => ({ ...row, id: row.from })).reverse();
  const columns = rowColumns(roi.columns, by, periods).map((column): ListColumn<Row> => ({
    header: column.kind === 'rate' ? `${column.label} ${PER_WORDS[roi.statement.ratePer]}` : column.label,
    cell: (row) => cellOf(column, row, by), align: column.kind === 'period' ? 'left' : 'right', mobile: column.kind === 'period' ? 'title' : column.key === 'interest' ? 'aside' : 'detail',
  }));
  return (
    <TableCard
      title={`${PERIOD_NAME[by]} by ${by}`} descriptionAs="info" description={`${roiNotes(roi).slice(0, 2).join(' ')} A column that would only repeat Spent or Received is left out.${by === 'month' ? '' : ` A ${by} in which nothing moved and no interest ran is left out.`}`} count={rows.length} noun={by} className={BG_LIST}
      footer={rows.length > most ? <Button type="button" variant="outline" size="sm" onClick={() => setMost((shownNow) => shownNow + ROWS)}>Show {Math.min(ROWS, rows.length - most)} more</Button> : undefined}
    >
      <DataList rows={rows.slice(0, most)} columns={columns} dense frameless empty={<Nothing>Nothing has been received or spent on this project yet.</Nothing>} />
    </TableCard>
  );
}

function ExportMenu({ roi, project, by, readAt }: { roi: RoiFigures; project: string; by: Period; readAt: number | null }) {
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
        <DropdownMenuItem onSelect={() => void exportWorkbook(`${roiFileName(project, by, taken().on)}.xlsx`, roiSheets(roi, project, by, taken())).catch(failed)}>
          <FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" /> Excel (.xlsx)
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            try {
              if (!openPrintWindow(roiPrint(roi, project, by, taken()))) toast({ title: 'Nothing opened to print', description: 'Allow pop-ups for this site, then print again.', variant: 'destructive' });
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

export default function RoiPage() {
  const { can } = useAuthorization();
  const choice = useProjectChoice();
  const { choices, options, asked, chosen } = choice;
  const { sections, busy, readAt, reload } = useProjectSections(chosen?.id ?? null, ONLY_ROI, true);
  const { data, error, loading } = sections.roi;
  const roi = shown(data?.roi);
  /** What this person chose on the page; until then, what Settings say. */
  const [picked, setPicked] = useState<Period | null>(null);
  const by = picked ?? roi?.rules.showBy ?? 'month';
  const days = roi?.statement.days;
  const periods = useMemo(() => groupDays(days ?? [], by), [days, by]);

  useEffect(() => {
    void loadCharts();
  }, []);

  return (
    <main className="w-full space-y-4 px-2 py-4 sm:px-3 md:px-4">
      <PageHeader
        icon={TrendingUp}
        eyebrow={chosen ? 'ROI' : undefined}
        title={chosen?.name ?? 'ROI'}
        backHref={chosen ? `/project-dashboard?project=${encodeURIComponent(chosen.id)}` : '/project-dashboard'}
        backLabel="Back to Project Dashboard"
        actions={
          <>
            <ProjectPicker choice={choice} />
            {chosen && roi ? <ExportMenu roi={roi} project={chosen.name} by={by} readAt={readAt} /> : null}
            {chosen ? (
              <Button type="button" variant="outline" size="icon" onClick={reload} disabled={busy} aria-label="Refresh the figures" title="Refresh the figures">
                <RefreshCw className={cn('h-4 w-4', busy && 'animate-spin')} aria-hidden="true" />
              </Button>
            ) : null}
            {can('View', ROI_SETTINGS_RIGHT) || can('Edit', ROI_SETTINGS_RIGHT) ? (
              <Button asChild variant="outline" size="icon">
                <Link href="/project-dashboard/settings" aria-label="Settings" title="Settings">
                  <Settings2 className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
            ) : null}
          </>
        }
      />
      <BtError message={choices.error} onRetry={choices.refused ? undefined : choices.reload} />
      {!chosen ? (
        choices.loading ? <Skeleton className="h-24 w-full rounded-2xl" role="status" aria-label="Loading" /> : choices.error ? null : (
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <BtEmpty icon={TrendingUp} title={options.length === 0 ? 'No project is open to you here yet' : asked ? 'That project is not open to you, or no longer exists' : 'Choose a project'} />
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
            <>
              <Notes roi={roi} />
              <Figures roi={roi} />
              {periods.length ? (
                <div className="flex items-center justify-end gap-2">
                  <span className="text-xs font-medium text-muted-foreground">Group by</span>
                  <Choice label="Group by" value={by} options={PERIODS.map((period) => [period, PERIOD_NAME[period]] as const)} onChange={setPicked} />
                </div>
              ) : null}
              <Charts roi={roi} periods={periods} by={by} />
              <Rows key={`${chosen.id}|${by}`} roi={roi} periods={periods} by={by} />
              <RoiPlanner key={`${chosen.id}|${roi.statement.ratePer}|${roi.statement.lastRatePct ?? ''}`} per={roi.statement.ratePer} pct={roi.statement.lastRatePct} adding={roi.rules.adding} />
            </>
          ) : loading ? (
            <div className="space-y-4" role="status" aria-label="Loading the ROI">
              <Skeleton className="h-24 w-full rounded-2xl" />
              <Skeleton className="h-72 w-full rounded-xl" />
            </div>
          ) : null}
        </>
      )}
    </main>
  );
}
