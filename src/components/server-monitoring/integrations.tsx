'use client';

/** Server Monitoring › External Integrations: the services SEL Live calls, and how they answer. */

import { Plug } from 'lucide-react';

import { EmptyState, SectionTitle } from '@/components/application-update-status/ui';
import { CellLink, DataList, type ListColumn } from '@/components/shared/data-list';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { SERVICE_STATES, type ServicePoint, type ServiceRow, type ServiceState, type ServiceView, type ServicesView } from '@/lib/server-monitoring/app/views';
import { ago, count, duration, moment, percent } from '@/lib/server-monitoring/format';
import { MONITORING_ROOT } from '@/lib/server-monitoring/permissions';
import type { TimeRange } from '@/lib/server-monitoring/time';

import { ErrorList, LINK } from './app-parts';
import { useMonitoringRights, useViewState } from './api';
import { ShareChart, StackedChart, TrendChart } from './charts';
import { Figure, FigureStrip } from './figures';
import { MonitoringScreen, Notice } from './screen';

const ROOT = `${MONITORING_ROOT}/integrations`;
const TONE: Record<ServiceState, StatusTone> = { working: 'success', degraded: 'warning', failing: 'danger', unknown: 'neutral' };
const Status = ({ state }: { state: ServiceState }) => (
  <StatusBadge tone={TONE[state]} dot>
    {SERVICE_STATES[state]}
  </StatusBadge>
);
type Row = ServiceRow & { id: string };

export function ServiceList({ rows, linked = true, database = false, empty }: { rows: readonly ServiceRow[]; linked?: boolean; database?: boolean; empty: string }) {
  const view = useViewState();
  const href = (name: string) => view.href(ROOT, { name });
  const columns: Array<ListColumn<Row>> = [
    { header: database ? 'Operation' : 'Service', mobile: 'title', cell: (row) => (linked ? <CellLink href={href(row.name)} className={LINK}>{row.name}</CellLink> : <span className="font-medium">{row.name}</span>) },
    { header: 'Status', mobile: 'aside', cell: (row) => <Status state={row.state} /> },
    { header: 'Calls', align: 'right', cell: (row) => count(row.n) },
    { header: 'Average', align: 'right', cell: (row) => <span className="whitespace-nowrap">{duration(row.avg)}</span> },
    { header: 'P95', align: 'right', cell: (row) => <span className="whitespace-nowrap">{duration(row.p95)}</span> },
    { header: 'Success', align: 'right', cell: (row) => percent(row.success, 1) },
    { header: 'Failures', align: 'right', cell: (row) => count(row.failures) },
    ...(database
      ? []
      : [
          { header: 'Timed out', align: 'right' as const, cell: (row: Row) => count(row.timeouts) },
          { header: 'Sign-in refused', align: 'right' as const, cell: (row: Row) => count(row.auth) },
          { header: 'Over quota', align: 'right' as const, className: 'hidden 2xl:table-cell', cell: (row: Row) => count(row.quota) },
          { header: 'Last success', cell: (row: Row) => (row.lastOk ? <span className="whitespace-nowrap">{moment(row.lastOk)}</span> : 'None') },
        ]),
  ];
  return <DataList rows={rows.map((row) => ({ ...row, id: row.name }))} columns={columns} dense cardHref={linked ? (row) => href(row.name) : undefined} empty={<EmptyState title={empty} />} />;
}

function Charts({ range, points }: { range: TimeRange; points: readonly ServicePoint[] }) {
  return (
    <>
      <StackedChart title="Calls" range={range} rows={points} format={count} series={[{ label: 'Answered', colour: 's1', value: (p) => (p.measured ? p.n - p.failures : null) }, { label: 'Failed', colour: 'red', value: (p) => (p.measured ? p.failures : null) }]} />
      <TrendChart title="Response time P95" range={range} rows={points} format={duration} series={[{ label: 'P95', colour: 's2', value: (p) => p.p95 }]} />
    </>
  );
}

function List({ data }: { data: ServicesView }) {
  const troubled = data.rows.filter((row) => row.state === 'failing' || row.state === 'degraded');
  const calls = data.rows.reduce((sum, row) => sum + row.n, 0);
  const failures = data.rows.reduce((sum, row) => sum + row.failures, 0);
  return (
    <>
      <FigureStrip label="Outside services in the period" columns={4}>
        <Figure label="Services called" value={count(data.rows.length)} />
        <Figure label="In trouble" value={count(troubled.length)} tone={troubled.some((row) => row.state === 'failing') ? 'critical' : troubled.length ? 'warning' : 'plain'} detail={troubled.map((row) => row.name).join(', ') || undefined} info="Degraded from the critical level of server errors in Settings, failing from half of all calls. Judged on ten calls or more." />
        <Figure label="Calls" value={count(calls)} />
        <Figure label="Failures" value={count(failures)} detail={calls ? `${percent(failures / calls, 2)} of all calls` : undefined} info="No answer, an error of the service, sign-in refused, or over its quota. An answer such as “not found” is none of these." />
      </FigureStrip>
      {!data.collected ? <Notice tone="blue">Nothing was counted in this period. Calls are counted from the first deployment that holds this screen.</Notice> : null}
      <section className="flex min-w-0 flex-col gap-2">
        <SectionTitle info="Calls made by the server, known by the host they went to. Services that browsers call directly are not among them. Only the host, the status and the time are looked at: no address, no key, no content.">Services</SectionTitle>
        <ServiceList rows={data.rows} empty="No outside service was called in this period" />
      </section>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Charts range={data.meta.range} points={data.points} />
      </div>
      <section className="flex min-w-0 flex-col gap-2">
        <SectionTitle info="Firestore as the server sees it, by operation. The time includes the way there and back.">Database</SectionTitle>
        <ServiceList rows={data.database} linked={false} database empty="No database call was counted in this period" />
      </section>
      <ShareChart title="Database calls by module" parts={data.databaseModules.slice(0, 8).map(({ module: name, n }) => ({ label: name, value: n }))} of={data.databaseModules.reduce((sum, item) => sum + item.n, 0)} format={count} />
    </>
  );
}

function Detail({ data }: { data: ServiceView }) {
  const { rights } = useMonitoringRights();
  const { row, meta } = data;
  return (
    <>
      <FigureStrip label="The service in the period" columns={8}>
        <Figure label="Status" value={<Status state={row.state} />} />
        <Figure label="Calls" value={count(row.n)} />
        <Figure label="Success rate" value={percent(row.success, 2)} />
        <Figure label="Average response time" value={duration(row.avg)} detail={`P95 ${duration(row.p95)}`} />
        <Figure label="Timed out" value={count(row.timeouts)} />
        <Figure label="Sign-in refused" value={count(row.auth)} info="Answered with 401 or 403: a key or permission that no longer holds." />
        <Figure label="Over quota" value={count(row.quota)} info="Answered with 429. How much of a quota is used, services do not tell." />
        <Figure label="Last success" value={row.lastOk ? ago(row.lastOk, meta.now) : 'None'} detail={row.lastFailed ? `Last failure ${ago(row.lastFailed, meta.now)}` : 'No failure'} />
      </FigureStrip>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Charts range={meta.range} points={data.points} />
        <ShareChart title="Called by" parts={data.modules.slice(0, 8).map(({ module: name, n }) => ({ label: name, value: n }))} of={data.modules.reduce((sum, item) => sum + item.n, 0)} format={count} />
      </div>
      {rights.errors ? (
        <section className="flex min-w-0 flex-col gap-2">
          <SectionTitle info="Errors in the period, of the modules that called this service. That they happened together does not show that one caused the other.">Errors of these modules</SectionTitle>
          <ErrorList rows={data.errors} />
        </section>
      ) : null}
    </>
  );
}

export default function IntegrationsScreen() {
  const view = useViewState();
  const name = view.param('name');
  if (name) {
    return (
      <MonitoringScreen<ServiceView> key={name} section="integration" extra={`name=${encodeURIComponent(name)}`} title={name} icon={Plug} crumbs={[{ label: 'External Integrations', href: view.without('name') }]} backFallback={view.without('name')}>
        {(data) => <Detail data={data} />}
      </MonitoringScreen>
    );
  }
  return (
    <MonitoringScreen<ServicesView> key="list" section="integrations" title="External Integrations" icon={Plug} crumbs={[{ label: 'External Integrations' }]}>
      {(data) => <List data={data} />}
    </MonitoringScreen>
  );
}
