'use client';

/** Server Monitoring › Pages & APIs: how fast each route answers, and how often it fails. */

import Link from 'next/link';
import { Route as RouteIcon } from 'lucide-react';

import { EmptyState, FactGrid, SectionTitle } from '@/components/application-update-status/ui';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { Button } from '@/components/ui/button';
import { KIND_LABELS, type RequestKind } from '@/lib/server-monitoring/app/route-match';
import type { PerformanceView, Requests, RouteView } from '@/lib/server-monitoring/app/views';
import { bytes, count, duration, percent } from '@/lib/server-monitoring/format';
import { MONITORING_ROOT } from '@/lib/server-monitoring/permissions';

import { ErrorList, Pick, RequestCharts, RequestFigures, Routes, named } from './app-parts';
import { logPeriod, useMonitoringRights, useViewState } from './api';
import { ShareChart } from './charts';
import { MonitoringScreen } from './screen';

type Version = Requests & { name: string; id: string };

const VERSIONS: Array<ListColumn<Version>> = [
  { header: 'Version', mobile: 'title', cell: (row) => <span className="break-all font-medium">{row.name}</span> },
  { header: 'Requests', align: 'right', mobile: 'aside', cell: (row) => count(row.n) },
  { header: 'Average', align: 'right', cell: (row) => duration(row.avg) },
  { header: 'P95', align: 'right', cell: (row) => duration(row.p95) },
  { header: 'Failed', align: 'right', cell: (row) => percent(row.failed, 2) },
];

function List({ data }: { data: PerformanceView }) {
  const view = useViewState();
  const { meta } = data;
  return (
    <>
      <RequestFigures total={data.total} compared={data.compared} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <RequestCharts range={meta.range} rows={data.rows} previousRows={data.previousRows} />
      </div>
      <section className="flex min-w-0 flex-col gap-2">
        <SectionTitle info={`Addresses are put together by the page or API that answers them, without what they were asked for. Pages, in-app navigation and API requests are counted; choose another kind to see files, health checks or background work.${data.routesInAll > data.routes.length ? ` Of ${count(data.routesInAll)} routes, the busiest, slowest and most failing are listed.` : ''}`}>Routes</SectionTitle>
        <Routes
          rows={data.routes}
          activeCount={(data.kind ? 1 : 0) + (data.module ? 1 : 0)}
          onClear={() => view.change({ kind: null, module: null })}
          filters={
            <>
              <Pick label="Kind" all="What people wait for" value={data.kind} onChange={(kind) => view.change({ kind })} options={data.kinds.map(({ kind, n }) => ({ value: kind, label: `${KIND_LABELS[kind as RequestKind]} (${count(n)})` }))} className="sm:w-[13rem]" />
              <Pick label="Module" all="All modules" value={data.module} onChange={(value) => view.change({ module: value })} options={named(data.module && !data.modules.includes(data.module) ? [data.module, ...data.modules] : data.modules)} />
            </>
          }
        />
      </section>
      <section className="flex min-w-0 flex-col gap-2">
        <SectionTitle info="Each deployment is a version. Every kind of request is counted here, whatever is chosen above.">Versions</SectionTitle>
        <DataList rows={data.versions.map((version) => ({ ...version, id: version.name }))} columns={VERSIONS} dense empty={<EmptyState title="No request in this period" />} />
      </section>
    </>
  );
}

function Detail({ data }: { data: RouteView }) {

  const { rights } = useMonitoringRights();
  const { route, statuses } = data;
  return (
    <>
      <RequestFigures total={route} compared={data.compared} />
      <FactGrid facts={[['Module', route.module || 'Several'], ['Kind', KIND_LABELS[route.kind]], ['Method', route.method], ['Mean size of an answer', bytes(route.size)]]} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <RequestCharts range={data.meta.range} rows={data.rows} previousRows={data.previousRows} />
        <ShareChart title="Answers" parts={[{ label: '2xx answered', value: statuses.ok }, { label: '3xx sent elsewhere', value: statuses.moved, colour: 's3' }, { label: '4xx refused or not found', value: statuses.refused, colour: 's4' }, { label: '5xx failed', value: statuses.failed, colour: 'red' }]} format={count} />
      </div>
      {rights.errors ? (
        <section className="flex min-w-0 flex-col gap-2">
          <SectionTitle>Errors here</SectionTitle>
          <ErrorList rows={data.errors} />
        </section>
      ) : null}
      {route.route.startsWith('/') && (rights.traces || rights.logs) ? (
        <div className="flex flex-wrap gap-2">
          {rights.traces ? (
            <Button asChild size="sm" variant="outline">
              <Link href={`${MONITORING_ROOT}/traces?${new URLSearchParams({ ...logPeriod(data.meta.range.from, data.meta.range.to), route: route.route, slow: '0' })}`}>Traces of this route</Link>
            </Button>
          ) : null}
          {rights.logs ? (
            <Button asChild size="sm" variant="outline">
              <Link href={`${MONITORING_ROOT}/logs?${new URLSearchParams({ ...logPeriod(data.meta.range.from, data.meta.range.to), route: route.route })}`}>Logs of this route</Link>
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

export default function PerformanceScreen() {
  const view = useViewState();
  const key = view.param('route');
  if (key) {
    return (
      <MonitoringScreen<RouteView> key={key} section="route" extra={`route=${encodeURIComponent(key)}`} title={key.split('|').slice(2).join('|') || 'Route'} icon={RouteIcon} crumbs={[{ label: 'Pages & APIs', href: view.without('route') }]} backFallback={view.without('route')}>
        {(data) => <Detail data={data} />}
      </MonitoringScreen>
    );
  }
  const extra = new URLSearchParams({ kind: view.param('kind'), module: view.param('module') });
  return (
    <MonitoringScreen<PerformanceView> key="list" section="performance" extra={String(extra)} title="Pages & APIs" icon={RouteIcon} crumbs={[{ label: 'Pages & APIs' }]}>
      {(data) => <List data={data} />}
    </MonitoringScreen>
  );
}
