'use client';

/** Server Monitoring › Deployments: what was put live and when, and the service before and after. */

import { useState } from 'react';
import { Rocket } from 'lucide-react';

import { EmptyState, FactGrid } from '@/components/application-update-status/ui';
import { CellLink, DataList, type ListColumn } from '@/components/shared/data-list';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { change } from '@/lib/server-monitoring/aggregate';
import { NO_DATA, ago, count, duration, moment, percent, period, span, versus } from '@/lib/server-monitoring/format';
import type { Side } from '@/lib/server-monitoring/ops/compare';
import type { DeploymentRow, DeploymentsView } from '@/lib/server-monitoring/ops/views';
import { MONITORING_ROOT } from '@/lib/server-monitoring/permissions';

import { Block, Identities, LINK, ListView, Nowrap } from './app-parts';
import { useMonitoringRights, useViewState } from './api';
import { Figure, FigureStrip } from './figures';
import { OpenIncident } from './incident-link';
import { MonitoringScreen, Notice } from './screen';

const ROOT = `${MONITORING_ROOT}/deployments`;
type Status = DeploymentRow['status'];
export const DEPLOY: Record<Status, { label: string; tone: StatusTone }> = { live: { label: 'Live', tone: 'success' }, ready: { label: 'Ready', tone: 'info' }, failed: { label: 'Failed', tone: 'danger' }, building: { label: 'Being built', tone: 'warning' }, unknown: { label: 'Not known', tone: 'neutral' } };
const State = ({ of }: { of: Status }) => (
  <StatusBadge tone={DEPLOY[of].tone} dot>
    {DEPLOY[of].label}
  </StatusBadge>
);

function List({ data }: { data: DeploymentsView }) {
  const view = useViewState();
  const href = (id: string) => view.href(ROOT, { deployment: id });
  const newest = data.rows[0];
  const failed = data.rows.filter((row) => row.status === 'failed').length;
  const took = data.rows.flatMap((row) => (row.took === null ? [] : [row.took]));
  const columns: Array<ListColumn<DeploymentRow>> = [
    { header: 'Version', mobile: 'title', cell: (row) => <CellLink href={href(row.id)} className={LINK}><span className="break-all">{row.id}</span></CellLink> },
    { header: 'Status', mobile: 'aside', cell: (row) => <State of={row.status} /> },
    { header: 'Deployed', cell: (row) => <Nowrap>{moment(row.at)}</Nowrap> },
    { header: 'Requests it gets', align: 'right', cell: (row) => (row.revision ? percent(row.traffic / 100, 0) : 'None') },
    { header: 'Commit', cell: (row) => (row.commit ? <code className="text-xs">{row.commit.slice(0, 8)}</code> : 'Not known') },
    { header: 'Change', cell: (row) => <span className="line-clamp-2 whitespace-normal">{row.message ?? 'Not known'}</span> },
    ...(data.rows.some((row) => row.author) ? [{ header: 'By', cell: (row: DeploymentRow) => row.author ?? 'Not known' }] : []),
    { header: 'Build took', align: 'right', cell: (row) => <Nowrap>{duration(row.took)}</Nowrap> },
  ];
  return (
    <>
      {data.copy.error ? <Notice tone="amber">Builds could not be read{data.copy.at ? ` since ${moment(data.copy.at)}` : ''}: {data.copy.error} Versions are shown without their commits.</Notice> : null}
      <FigureStrip label="Deployments" columns={4}>
        <Figure label="Newest" value={newest ? ago(newest.at, data.meta.now) : NO_DATA} detail={newest ? DEPLOY[newest.status].label : undefined} tone={newest?.status === 'failed' ? 'critical' : 'plain'} />
        <Figure label="Kept in view" value={count(data.rows.length)} info="Google keeps the revisions of a service; the newest are listed." />
        <Figure label="Failed" value={count(failed)} />
        <Figure label="A build takes" value={took.length ? duration(took.reduce((sum, value) => sum + value, 0) / took.length) : NO_DATA} detail={took.length ? `Average of ${count(took.length)}` : undefined} />
      </FigureStrip>
      <Block title="Deployments" info="Revisions of the Cloud Run service, with the App Hosting build each came from. Nothing can be deployed or undone from here.">
        <ListView rows={data.rows} columns={columns} textOf={(row) => `${row.id} ${row.commit ?? ''} ${row.message ?? ''}`} search="Search deployments" empty="No deployment is known yet" cardHref={(row) => href(row.id)} />
      </Block>
    </>
  );
}

interface Line {
  id: string;
  what: string;
  before: string;
  after: string;
  change: string;
}
const LINES: Array<ListColumn<Line>> = [
  { header: 'Figure', mobile: 'title', cell: (row) => <span className="font-medium">{row.what}</span> },
  { header: 'Before', align: 'right', cell: (row) => row.before },
  { header: 'After', align: 'right', cell: (row) => row.after },
  { header: 'Change', align: 'right', mobile: 'aside', cell: (row) => row.change },
];
const line = (what: string, before: number | null, after: number | null, write: (value: number | null) => string): Line => ({ id: what, what, before: write(before), after: write(after), change: versus(change(after, before)) || NO_DATA });
const rate = (side: Side) => (side.requests ? side.errors / side.requests : null);

function Detail({ opened }: { opened: NonNullable<DeploymentsView['opened']> }) {
  const { row, comparison } = opened;
  return (
    <>
      <FactGrid facts={[['Status', <State key="state" of={row.status} />], ['Deployed', moment(row.at)], ['Requests it gets', row.revision ? percent(row.traffic / 100, 0) : 'None'], ['Commit', row.commit ? <code key="commit" className="break-all text-xs">{row.commit}</code> : 'Not known'], ['Change', row.message ?? 'Not known'], ...(row.author ? [['By', row.author] as [string, string]] : []), ['Build', row.build ?? 'Not known'], ['Build took', duration(row.took)], ...(row.error ? [['Error', row.error] as [string, string]] : [])]} />
      <div className="flex">
        <OpenIncident title={`After deployment ${row.id}`} link={{ kind: 'deployments', value: row.id }} startedAt={row.at} />
      </div>
      {!comparison ? (
        <EmptyState title="There is nothing to compare yet">{row.status === 'failed' || !row.revision ? 'It never went live.' : 'A whole hour of figures is needed on either side, without another deployment in it.'}</EmptyState>
      ) : (
        <>
          {comparison.slips.length ? <Notice tone="amber">Clearly higher after it: {comparison.slips.map((slip) => slip.what).join(', ')}. Other things happened at the same time, so this does not show that the deployment is the cause.</Notice> : comparison.before.requests < 200 || comparison.after.requests < 200 ? <Notice tone="blue">Fewer than 200 requests on one side: too few to judge by.</Notice> : null}
          <Block title="Before and after" info={`The same length of time on either side, without the hour of the change: ${span((comparison.after.to - comparison.after.from) / 60_000)}.${comparison.short ? ' It is less than a day because another deployment came close, or because it is not a day ago yet. Then the two sides are different times of the day, and differ for that alone.' : ''}`}>
            <p className="text-xs text-muted-foreground">
              {period(comparison.before.from, comparison.before.to)}, against {period(comparison.after.from, comparison.after.to)}
            </p>
            <DataList
              rows={[
                line('Requests', comparison.before.requests, comparison.after.requests, count),
                line('Server errors', rate(comparison.before), rate(comparison.after), (value) => percent(value, 2)),
                line('Average response time', comparison.before.avg, comparison.after.avg, duration),
                line('Response time P95', comparison.before.p95, comparison.after.p95, duration),
                line('Response time P99', comparison.before.p99, comparison.after.p99, duration),
                line('CPU, P95', comparison.before.cpu, comparison.after.cpu, (value) => percent(value, 0)),
                line('Memory, P95', comparison.before.memory, comparison.after.memory, (value) => percent(value, 0)),
                line('Database reads', comparison.before.database, comparison.after.database, count),
                line('Most instances', comparison.before.instances, comparison.after.instances, count),
              ]}
              columns={LINES}
              dense
            />
          </Block>
        </>
      )}
    </>
  );
}

export default function DeploymentsScreen() {
  const view = useViewState();
  const { rights } = useMonitoringRights();
  const [reveal, setReveal] = useState(false);
  const id = view.param('deployment');
  return (
    <MonitoringScreen<DeploymentsView>
      key={id || 'list'}
      section="deployments"
      extra={`${id ? `deployment=${encodeURIComponent(id)}` : ''}${reveal ? '&reveal=1' : ''}`}
      pickPeriod={false}
      title={id || 'Deployments'}
      icon={Rocket}
      crumbs={id ? [{ label: 'Deployments', href: view.without('deployment') }] : [{ label: 'Deployments' }]}
      backFallback={id ? view.without('deployment') : undefined}
      still={reveal}
      actions={rights.sensitive ? <Identities on={reveal} onChange={setReveal} what="Show who made each change" /> : null}
    >
      {(data) => (id ? data.opened ? <Detail opened={data.opened} /> : <EmptyState title="This deployment is not known any more" /> : <List data={data} />)}
    </MonitoringScreen>
  );
}
