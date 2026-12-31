'use client';

/** Every project's return side by side: the company's own, who earns it, and where the CC money is. */

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Download, RefreshCw } from 'lucide-react';

import { useAuth } from '@/components/auth/AuthProvider';
import { BG_LIST } from '@/components/bank-guarantee/bg-kit';
import { Amount, BtError } from '@/components/bill-tracking/bt-ui';
import { ChartPanel, ChartSkeleton } from '@/components/bill-tracking/chart-panel';
import { DprStat, DprStatStrip } from '@/components/project-management/dpr/reports-parts';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useUiText } from '@/hooks/use-company-profile';
import { useToast } from '@/hooks/use-toast';
import type { ProjectChoice } from '@/lib/project-dashboard/figures';
import { percentWords, returnsSheet } from '@/lib/project-dashboard/roi-figures';
import { inOrder, returnRow, returnTotals, type ProjectReturnRow, type ReturnOrder } from '@/lib/project-dashboard/roi-insights';
import { pctText } from '@/lib/project-dashboard/roi-settings';
import { exportWorkbook } from '@/lib/report-excel';
import { cn } from '@/lib/utils';

import { useProjectReturns } from './api';
import { Nothing } from './parts';
import { Note, Segmented } from './roi-ui';

const ProjectBars = dynamic(() => import('./roi-charts').then((module) => module.ProjectBars), { ssr: false, loading: () => <ChartSkeleton /> });
/** Projects a chart has room for. The table has them all. */
const CHARTED = 10;
const DOT = { plain: '#64748b', in: '#1baf7a', out: '#eb6834', bill: '#2a78d6', bad: '#e11d48' } as const;
const ORDERS: readonly (readonly [ReturnOrder, string])[] = [['roi', 'ROI'], ['left', 'Left after interest'], ['balance', 'CC in use']];
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });

const Percent = ({ value }: { value: number | null }) => <span className={cn('tabular-nums', value !== null && value < 0 && 'text-rose-600')}>{percentWords(value)}</span>;

export function RoiPortfolio({ projects }: { projects: readonly ProjectChoice[] }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const t = useUiText();
  const hasEnded = projects.some((project) => !project.active) && projects.some((project) => project.active);
  const [which, setWhich] = useState<'running' | 'all'>('running');
  const [order, setOrder] = useState<ReturnOrder>('roi');
  const isRunning = which === 'running' && hasEnded;
  const asked = useMemo(() => (isRunning ? projects.filter((project) => project.active) : projects), [projects, isRunning]);
  const { answers, done, busy, reload } = useProjectReturns(asked);

  const { rows, closed, failed, idle } = useMemo(() => {
    const found = { rows: [] as ProjectReturnRow[], closed: [] as string[], failed: [] as string[], idle: 0 };
    for (const project of asked) {
      const answer = answers.get(project.id);
      if (!answer) continue;
      if (answer.error) found.failed.push(project.name);
      else if (answer.data?.roi.state !== 'shown' || !answer.data.roi.figures) found.closed.push(project.name);
      else {
        const row = returnRow(project, answer.data.roi.figures);
        if (row.received || row.spent) found.rows.push(row);
        else found.idle += 1;
      }
    }
    return found;
  }, [asked, answers]);
  const totals = returnTotals(rows);
  const listed = inOrder(rows, order);
  const charted = (of: ReturnOrder) => inOrder(rows, of).filter((row) => (of === 'roi' ? row.pct !== null : row.balance > 0));
  const [byRoi, byCc] = [charted('roi'), charted('balance')];
  /** The best and the worst, when there is no room for all. */
  const roiBars = byRoi.length > CHARTED ? [...byRoi.slice(0, CHARTED / 2), ...byRoi.slice(-CHARTED / 2)] : byRoi;

  const columns: ListColumn<ProjectReturnRow>[] = [
    { header: 'Project', mobile: 'title', cell: (row) => <Link href={`/project-dashboard/roi?project=${encodeURIComponent(row.id)}`} className="font-medium hover:underline">{row.name}</Link> },
    { header: 'ROI', align: 'right', mobile: 'aside', cell: (row) => <span className="font-semibold"><Percent value={row.pct} /></span> },
    { header: 'How it stands', cell: (row) => { const { tone, text } = row.standing; return <StatusBadge tone={tone}>{text}</StatusBadge>; } },
    ...(rows.some((row) => row.target !== null) ? [{ header: 'Target', align: 'right' as const, cell: (row: ProjectReturnRow) => (row.target === null ? '—' : pctText(row.target)) }] : []),
    { header: 'Once all is settled', align: 'right', cell: (row) => <Percent value={row.expectedPct} /> },
    { header: 'Received', align: 'right', cell: (row) => <Amount value={row.received} muted /> },
    { header: 'Spent', align: 'right', cell: (row) => <Amount value={row.spent} muted /> },
    { header: 'Interest', align: 'right', cell: (row) => <Amount value={row.interest} muted /> },
    { header: 'Left after interest', align: 'right', cell: (row) => <Amount value={row.left} signed /> },
    { header: 'CC in use', align: 'right', cell: (row) => <Amount value={row.balance} muted /> },
    { header: 'Interest a day', align: 'right', cell: (row) => <Amount value={row.aDay} muted /> },
  ];

  const download = () => {
    const on = TODAY.format(new Date());
    exportWorkbook(`ROI of ${isRunning ? 'running' : 'all'} projects - ${on}.xlsx`, returnsSheet(rows, { closed, failed, ended: projects.length - asked.length, idle }, { on, by: user?.name ?? '' })).catch((error: unknown) => {
      console.error('ROI export failed:', error);
      toast({ title: 'The file could not be made', description: 'Please try again.', variant: 'destructive' });
    });
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          {hasEnded ? <Segmented label="Which projects" value={which} options={[['running', 'Running'], ['all', 'All']]} onChange={setWhich} isInline /> : null}
          {busy ? <span role="status" className="text-xs text-muted-foreground">{done} of {asked.length} read</span> : null}
        </div>
        <div className="flex items-center gap-2">
          {/* Half the projects would make a wrong total, so it waits for all of them. */}
          <Button type="button" variant="outline" onClick={download} disabled={busy || !rows.length}>
            <Download className="mr-2 h-4 w-4" aria-hidden="true" />{t('export')}
          </Button>
          <Button type="button" variant="outline" size="icon" onClick={reload} disabled={busy} aria-label="Refresh the figures" title="Refresh the figures">
            <RefreshCw className={cn('h-4 w-4', busy && 'animate-spin')} aria-hidden="true" />
          </Button>
        </div>
      </div>
      <BtError message={failed.length ? `Could not be read: ${failed.join(', ')}. They are in none of the totals.` : null} onRetry={reload} />
      {closed.length ? <Note tone="plain">Not open to you in full, and in none of the totals: {closed.join(', ')}.</Note> : null}
      {rows.length ? (
        <>
          <DprStatStrip label="All projects" columns={8}>
            <DprStat accent={totals.pct !== null && totals.pct < 0 ? DOT.bad : DOT.in} label="ROI of them all" value={<Percent value={totals.pct} />} detail={`On all spent, ${rows.length} ${rows.length === 1 ? 'project' : 'projects'}${busy ? ' so far' : ''}`} />
            <DprStat accent={DOT.in} label="Received" value={<Amount value={totals.received} compact />} detail="From the clients" />
            <DprStat accent={DOT.out} label="Spent" value={<Amount value={totals.spent} compact />} detail="Paid in Daily Requisition" />
            <DprStat accent={DOT.out} label="Interest" value={<Amount value={totals.interest} compact />} detail="On CC money, so far" />
            <DprStat accent={totals.left < 0 ? DOT.bad : DOT.in} label="Left after interest" value={<Amount value={totals.left} compact signed />} detail={totals.left < 0 ? 'Still to come back' : 'Received less all that went out'} />
            <DprStat accent={DOT.bill} label="CC in use now" value={<Amount value={totals.balance} compact />} detail="Not paid back yet" />
            <DprStat accent={DOT.out} label="Interest a day" value={<Amount value={totals.aDay} compact />} detail={<><Amount value={totals.aDay * 30} compact /> in thirty days</>} />
            <DprStat accent={totals.below ? DOT.bad : DOT.plain} label="Not paid back" value={totals.below.toLocaleString('en-IN')} detail={`Of ${rows.length} ${rows.length === 1 ? 'project' : 'projects'}`} />
          </DprStatStrip>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <ChartPanel title="ROI by project" description={byRoi.length > CHARTED ? `The ${CHARTED / 2} best and the ${CHARTED / 2} lowest. The table has them all.` : 'The best first.'}>
              {roiBars.length ? <ProjectBars rows={roiBars.map((row) => ({ id: row.id, name: row.name, value: row.pct ?? 0 }))} kind="percent" name="ROI" /> : <Nothing>No project has a return to show yet.</Nothing>}
            </ChartPanel>
            <ChartPanel title="Where the CC money is" description={byCc.length > CHARTED ? `The ${CHARTED} projects with the most in use.` : 'What is in use now, and not paid back yet.'}>
              {byCc.length ? <ProjectBars rows={byCc.slice(0, CHARTED).map((row) => ({ id: row.id, name: row.name, value: row.balance }))} kind="money" name="CC in use" /> : <Nothing>No CC money is in use on these projects.</Nothing>}
            </ChartPanel>
          </div>
          <TableCard title="Project by project" count={rows.length} noun="project" className={BG_LIST} actions={<Segmented label="Order by" value={order} options={ORDERS} onChange={setOrder} />} descriptionAs="info" description={`Each project by its own rules in Settings. The ROI of them all is what is left of all of them, on all that was spent.${idle ? ` ${idle} with nothing received or spent ${idle === 1 ? 'is' : 'are'} left out.` : ''}`}>
            <DataList rows={listed} columns={columns} dense frameless />
          </TableCard>
        </>
      ) : busy ? (
        <div className="space-y-4" role="status" aria-label="Loading the projects">
          <Skeleton className="h-24 w-full rounded-2xl" />
          <Skeleton className="h-72 w-full rounded-xl" />
        </div>
      ) : !failed.length && !closed.length ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"><Nothing>Nothing has been received or spent on any of these projects yet.</Nothing></div>
      ) : null}
    </>
  );
}
