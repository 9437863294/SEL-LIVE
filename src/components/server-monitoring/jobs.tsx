'use client';

/** Server Monitoring › Scheduled Jobs: whether each ran when it should, and how it went. */

import Link from 'next/link';
import { CalendarClock } from 'lucide-react';

import { EmptyState, FactGrid } from '@/components/application-update-status/ui';
import { CellLink, DataList, type ListColumn } from '@/components/shared/data-list';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { count, duration, moment } from '@/lib/server-monitoring/format';
import type { Protection } from '@/lib/server-monitoring/ops/known-jobs';
import { JOB_STATES, unseenJob, type JobRow, type JobState, type JobView, type JobsView } from '@/lib/server-monitoring/ops/views';
import { MONITORING_ROOT } from '@/lib/server-monitoring/permissions';

import { Block, LINK, ListView, Nowrap, Pick } from './app-parts';
import { logPeriod, useMonitoringRights, useViewState } from './api';
import { StackedChart, TrendChart } from './charts';
import { Figure, FigureStrip } from './figures';
import { MonitoringScreen, Notice } from './screen';

const ROOT = `${MONITORING_ROOT}/jobs`;
const TONE: Record<JobState, StatusTone> = { fine: 'success', failing: 'danger', late: 'danger', paused: 'neutral', missing: 'warning', unknown: 'neutral' };
const GUARD: Record<Protection, { label: string; tone: StatusTone }> = { closed: { label: 'Protected', tone: 'success' }, open: { label: 'Open without a secret', tone: 'danger' }, none: { label: 'Not protected', tone: 'danger' } };
const State = ({ state }: { state: JobState }) => (
  <StatusBadge tone={TONE[state]} dot>
    {JOB_STATES[state]}
  </StatusBadge>
);
/** "open" asks for the secret only once there is one. */
const Guard = ({ of, secretSet }: { of: Protection | null; secretSet: boolean }) => {
  if (!of) return <>Not known</>;
  const guard = of === 'open' && secretSet ? { label: 'Protected while the secret is set', tone: 'success' as const } : GUARD[of];
  return <StatusBadge tone={guard.tone}>{guard.label}</StatusBadge>;
};

const routes = (secretSet: boolean): Array<ListColumn<{ id: string; path: string; protection: Protection }>> => [
  { header: 'Address', mobile: 'title', cell: (row) => <span className="break-all font-medium">{row.path}</span> },
  { header: 'Protection', mobile: 'aside', cell: (row) => <Guard of={row.protection} secretSet={secretSet} /> },
];

function List({ data }: { data: JobsView }) {
  const view = useViewState();
  const state = view.param('state');
  const href = (name: string) => view.href(ROOT, { job: name });
  const of = (wanted: JobState) => data.rows.filter((row) => row.state === wanted).length;
  const columns: Array<ListColumn<JobRow>> = [
    { header: 'Job', mobile: 'title', cell: (row) => <CellLink href={href(row.name)} className={LINK}>{row.name}</CellLink> },
    { header: 'Status', mobile: 'aside', cell: (row) => <State state={row.state} /> },
    { header: 'Module', cell: (row) => row.module },
    { header: 'Schedule', cell: (row) => <Nowrap>{row.schedule}</Nowrap> },
    { header: 'Last run', cell: (row) => <Nowrap>{moment(row.last)}</Nowrap> },
    { header: 'Next run', cell: (row) => <Nowrap>{moment(row.next)}</Nowrap> },
    { header: 'Runs', align: 'right', cell: (row) => count(unseenJob(row) ? null : row.runs) },
    { header: 'Failed', align: 'right', cell: (row) => count(unseenJob(row) ? null : row.failed) },
    { header: 'Missed', align: 'right', cell: (row) => <Nowrap>{count(row.missed)}</Nowrap> },
    { header: 'Average', align: 'right', cell: (row) => <Nowrap>{duration(row.avg)}</Nowrap> },
    { header: 'Longest', align: 'right', className: 'hidden 2xl:table-cell', mobile: 'omit', cell: (row) => <Nowrap>{duration(row.max)}</Nowrap> },
    { header: 'Protection', className: 'hidden 2xl:table-cell', cell: (row) => <Guard of={row.protection} secretSet={data.secretSet} /> },
  ];
  return (
    <>
      {data.secretSet ? null : <Notice tone="red">CRON_SECRET is not set. {count(data.open.length)} of the addresses below let anybody start a job until it is.</Notice>}
      {data.scheduler.error ? <Notice tone="amber">Cloud Scheduler could not be read{data.scheduler.at ? ` since ${moment(data.scheduler.at)}` : ''}: {data.scheduler.error}</Notice> : null}
      <FigureStrip label="Jobs" columns={5}>
        <Figure label="Jobs" value={count(data.rows.length)} />
        <Figure label="On time" value={count(of('fine'))} />
        <Figure label="Failing" value={count(of('failing'))} tone={of('failing') ? 'critical' : 'plain'} />
        <Figure label="Missed" value={count(of('late'))} tone={of('late') ? 'critical' : 'plain'} info="Its last run is older than the schedule says." />
        <Figure label="Not created" value={data.scheduler.at ? count(of('missing')) : 'No data'} tone={of('missing') ? 'warning' : 'plain'} info="The app has them, Cloud Scheduler in the region set does not." />
      </FigureStrip>
      <StackedChart title="Runs of all jobs" range={data.meta.range} rows={data.points} format={count} series={[{ label: 'Went well', colour: 's1', value: (p) => (p.measured ? p.ok : null) }, { label: 'Failed', colour: 'red', value: (p) => (p.measured ? p.failed : null) }]} />
      <Block title="Jobs" info="The jobs of the scheduler script, and any other Cloud Scheduler has in this region. Runs and times come from the log of requests; the schedule, the last and the next run from Cloud Scheduler. Times are India time unless the job says otherwise.">
        <ListView rows={state ? data.rows.filter((row) => row.state === state) : data.rows} columns={columns} textOf={(row) => `${row.name} ${row.path} ${row.module}`} search="Search jobs" activeCount={state ? 1 : 0} onClear={() => view.change({ state: null })} filters={<Pick label="Status" all="Any status" value={state} onChange={(value) => view.change({ state: value })} options={Object.entries(JOB_STATES).map(([value, label]) => ({ value, label }))} />} empty="No job is known" cardHref={(row) => href(row.name)} />
      </Block>
      <Block title="Addresses open without a secret" info="Found in the code: they let everybody in whenever CRON_SECRET is not set. While it is set they ask for it. They are listed, and not changed from here.">
        <DataList rows={data.open.map((route) => ({ ...route, id: route.path }))} columns={routes(data.secretSet)} dense empty={<EmptyState title="Every address is protected" />} />
      </Block>
    </>
  );
}

type Run = JobView['history'][number] & { id: string };
const HISTORY: Array<ListColumn<Run>> = [
  { header: 'Began', mobile: 'title', cell: (row) => <span className="font-medium">{moment(row.at)}</span> },
  { header: 'Result', mobile: 'aside', cell: (row) => <StatusBadge tone={row.status >= 400 ? 'danger' : 'success'}>{row.status >= 400 ? 'Failed' : 'Went well'}</StatusBadge> },
  { header: 'Answer', align: 'right', cell: (row) => row.status },
  { header: 'Took', align: 'right', cell: (row) => duration(row.ms) },
];
function Detail({ data }: { data: JobView }) {
  const { rights } = useMonitoringRights();
  const { job, meta } = data;
  return (
    <>
      <FigureStrip label="The job in the period" columns={8}>
        <Figure label="Status" value={<State state={job.state} />} detail={job.error ?? undefined} />
        <Figure label="Runs" value={count(unseenJob(job) ? null : job.runs)} detail={job.extra ? `${count(job.extra)} more than scheduled` : undefined} info="More than scheduled are repeats after a failure, or runs started by hand." />
        <Figure label="Failed" value={count(unseenJob(job) ? null : job.failed)} />
        <Figure label="Missed" value={count(job.missed)} />
        <Figure label="Average" value={duration(job.avg)} detail={`P95 ${duration(job.p95)}`} />
        <Figure label="Longest" value={duration(job.max)} />
        <Figure label="Overlaps" value={count(job.overlaps)} info="Runs that began before the one before had ended, among the runs listed below." />
        <Figure label="Turned away" value={count(job.denied)} info="Calls without the secret, or with a wrong one." />
      </FigureStrip>
      <FactGrid facts={[['Address', <span key="path" className="break-all">{job.path}</span>], ['Module', job.module], ['Schedule', `${job.schedule} (${job.zone})`], ['Protection', <Guard key="guard" of={job.protection} secretSet={data.secretSet} />], ['Last run', moment(job.last)], ['Next run', moment(job.next)], ['Last success', moment(job.lastOk)], ['Last failure', moment(job.lastFailed)]]} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <StackedChart title="Runs" range={meta.range} rows={data.points} format={count} series={[{ label: 'Went well', colour: 's1', value: (p) => (p.measured ? p.ok : null) }, { label: 'Failed', colour: 'red', value: (p) => (p.measured ? p.failed : null) }]} />
        <TrendChart title="How long it took, P95" range={meta.range} rows={data.points} format={duration} series={[{ label: 'P95', colour: 's2', value: (p) => p.p95 }]} />
      </div>
      <Block title="Last runs" info="The newest 60 of the period.">
        <DataList rows={data.history.map((run, i) => ({ ...run, id: `${run.at}-${i}` }))} columns={HISTORY} dense empty={<EmptyState title="It did not run in this period" />} />
      </Block>
      {rights.logs ? (
        <Button asChild size="sm" variant="outline" className="self-start">
          <Link href={`${MONITORING_ROOT}/logs?${new URLSearchParams({ ...logPeriod(meta.range.from, meta.range.to), kind: 'jobs', text: job.path })}`}>Logs of this job</Link>
        </Button>
      ) : null}
    </>
  );
}

export default function JobsScreen() {
  const view = useViewState();
  const name = view.param('job');
  if (name) {
    return (
      <MonitoringScreen<JobView> key={name} section="job" extra={`job=${encodeURIComponent(name)}`} title={name} icon={CalendarClock} crumbs={[{ label: 'Scheduled Jobs', href: view.without('job') }]} backFallback={view.without('job')}>
        {(data) => <Detail data={data} />}
      </MonitoringScreen>
    );
  }
  return (
    <MonitoringScreen<JobsView> key="list" section="jobs" title="Scheduled Jobs" icon={CalendarClock} crumbs={[{ label: 'Scheduled Jobs' }]}>
      {(data) => <List data={data} />}
    </MonitoringScreen>
  );
}
