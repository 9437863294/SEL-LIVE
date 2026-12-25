'use client';

/** Server Monitoring › Module Analytics: how much each module is used, and how it does. */

import { Blocks } from 'lucide-react';

import { SectionTitle } from '@/components/application-update-status/ui';
import { CellLink, type ListColumn } from '@/components/shared/data-list';
import { StatusBadge } from '@/components/shared/status-badge';
import type { ModuleRow, ModuleView, ModulesView } from '@/lib/server-monitoring/app/views';
import { ago, count, duration, moment, percent } from '@/lib/server-monitoring/format';
import { HEALTH_LABELS } from '@/lib/server-monitoring/health';
import { MONITORING_ROOT } from '@/lib/server-monitoring/permissions';

import { ErrorList, LINK, ListView, RequestCharts, RequestFigures, Routes } from './app-parts';
import { useMonitoringRights, useViewState } from './api';
import { LoadHeatmap, ShareChart, TrendChart } from './charts';
import { HEALTH_TONE } from './dashboard';
import { Figure, FigureStrip } from './figures';
import { ServiceList } from './integrations';
import { MonitoringScreen } from './screen';

const ROOT = `${MONITORING_ROOT}/modules`;
const ORDERS = [
  { value: 'views', label: 'Most visits', by: (row: ModuleRow) => row.views * 1e6 + row.n },
  { value: 'n', label: 'Most requests', by: (row: ModuleRow) => row.n },
  { value: 'people', label: 'Most people', by: (row: ModuleRow) => row.people ?? 0 },
  { value: 'p95', label: 'Slowest', by: (row: ModuleRow) => row.p95 ?? 0 },
  { value: 'errors', label: 'Most failures', by: (row: ModuleRow) => row.errors },
];
const top = (rows: readonly ModuleRow[], by: (row: ModuleRow) => number | null) => [...rows].sort((a, b) => (by(b) ?? 0) - (by(a) ?? 0)).slice(0, 5).map((row) => ({ label: row.module, value: by(row) }));

function List({ data }: { data: ModulesView }) {
  const view = useViewState();
  const href = (name: string) => view.href(ROOT, { module: name });
  const columns: Array<ListColumn<ModuleRow & { id: string }>> = [
    { header: 'Module', mobile: 'title', cell: (row) => <CellLink href={href(row.module)} className={LINK}>{row.module}</CellLink> },
    { header: 'Status', mobile: 'aside', cell: (row) => <StatusBadge tone={HEALTH_TONE[row.health]} dot>{HEALTH_LABELS[row.health]}</StatusBadge> },
    { header: 'Page visits', align: 'right', cell: (row) => (data.known ? count(row.views) : 'No data') },
    { header: 'People', align: 'right', cell: (row) => (data.known ? count(row.people ?? 0) : 'No data') },
    { header: 'Requests', align: 'right', cell: (row) => count(row.n) },
    { header: 'API requests', align: 'right', cell: (row) => count(row.api) },
    { header: 'Average', align: 'right', className: 'hidden 2xl:table-cell', mobile: 'omit', cell: (row) => duration(row.avg) },
    { header: 'P95', align: 'right', cell: (row) => <span className="whitespace-nowrap">{duration(row.p95)}</span> },
    { header: 'Failed', align: 'right', cell: (row) => percent(row.failed, 2) },
    { header: 'Database calls', align: 'right', cell: (row) => (data.known ? count(row.database) : 'No data') },
    { header: 'Outside calls', align: 'right', className: 'hidden 2xl:table-cell', mobile: 'omit', cell: (row) => (data.known ? count(row.services) : 'No data') },
  ];
  return (
    <>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <ShareChart title="Most visited" parts={data.known ? top(data.rows, (row) => row.views) : []} of={data.rows.reduce((sum, row) => sum + row.views, 0)} format={count} />
        <ShareChart title="Most requests" parts={top(data.rows, (row) => row.n)} of={data.rows.reduce((sum, row) => sum + row.n, 0)} format={count} />
      </div>
      <section className="flex min-w-0 flex-col gap-2">
        <SectionTitle info="A module is known by the address of its pages and API. People are estimated from marks that do not say who somebody is. Database calls are those the server made for the module; what browsers read from the database directly is not among them. Status compares response time and server errors with the levels in Settings, once there are enough requests. None of this is a share of the bill.">Modules</SectionTitle>
        <ListView rows={data.rows.map((row) => ({ ...row, id: row.module }))} columns={columns} textOf={(row) => row.module} orders={ORDERS} search="Search modules" empty="No module was used in this period" cardHref={(row) => href(row.module)} />
      </section>
    </>
  );
}

function Detail({ data }: { data: ModuleView }) {
  const { rights } = useMonitoringRights();
  const { row, meta } = data;
  return (
    <>
      <FigureStrip label="Use of the module" columns={6}>
        <Figure label="Status" value={<StatusBadge tone={HEALTH_TONE[row.health]} dot>{HEALTH_LABELS[row.health]}</StatusBadge>} info="Response time and server errors in the period, against the levels in Settings." />
        <Figure label="Page visits" value={data.known ? count(row.views) : 'No data'} detail={row.views ? `${count(data.web)} browser, ${count(data.app)} app` : undefined} />
        <Figure label="People" value={data.known ? count(row.people ?? 0) : 'No data'} detail="Estimated" />
        <Figure label="API requests" value={count(row.api)} />
        <Figure label="Database calls" value={data.known ? count(row.database) : 'No data'} detail="By the server" />
        <Figure label="Last deployment" value={data.lastDeployment ? ago(data.lastDeployment.createdAt, meta.now) : 'No data'} detail={data.lastDeployment ? moment(data.lastDeployment.createdAt) : undefined} info="Of the whole app: its modules are deployed together." />
      </FigureStrip>
      <RequestFigures total={row} compared={data.compared} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <TrendChart title="Page visits" range={meta.range} rows={data.use} format={count} series={[{ label: 'Page visits', colour: 's1', value: (p) => p.views }]} />
        <TrendChart title="People" info="Estimated, in each stretch." range={meta.range} rows={data.use} format={count} series={[{ label: 'People', colour: 's3', value: (p) => p.people }]} />
        <RequestCharts range={meta.range} rows={data.rows} previousRows={data.previousRows} />
        <div className="min-w-0 xl:col-span-2">
          <LoadHeatmap title="When it is used" info="Mean page visits an hour over the last 14 days, in India time. It does not follow the period chosen above." profile={data.profile} unit="visits an hour" />
        </div>
      </div>
      <section className="flex min-w-0 flex-col gap-2">
        <SectionTitle>Routes</SectionTitle>
        <Routes rows={data.routes} withModule={false} />
      </section>
      {rights.errors ? (
        <section className="flex min-w-0 flex-col gap-2">
          <SectionTitle>Errors</SectionTitle>
          <ErrorList rows={data.errors} />
        </section>
      ) : null}
      <section className="flex min-w-0 flex-col gap-2">
        <SectionTitle info="Outside services its requests called. Calls are this module's; the other figures are of the service as a whole.">Depends on</SectionTitle>
        <ServiceList rows={data.depends} linked={rights.integrations} empty="It called no outside service in this period" />
      </section>
    </>
  );
}

export default function ModulesScreen() {
  const view = useViewState();
  const name = view.param('module');
  if (name) {
    return (
      <MonitoringScreen<ModuleView> key={name} section="module" extra={`module=${encodeURIComponent(name)}`} title={name} icon={Blocks} crumbs={[{ label: 'Module Analytics', href: view.without('module') }]} backFallback={view.without('module')}>
        {(data) => <Detail data={data} />}
      </MonitoringScreen>
    );
  }
  return (
    <MonitoringScreen<ModulesView> key="list" section="modules" title="Module Analytics" icon={Blocks} crumbs={[{ label: 'Module Analytics' }]}>
      {(data) => <List data={data} />}
    </MonitoringScreen>
  );
}
