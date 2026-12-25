'use client';

/** Server Monitoring › Infrastructure: what runs, how it is set up and how much of it is used. */

import { useMemo } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { Server } from 'lucide-react';

import { EmptyState, FactGrid, SectionTitle } from '@/components/application-update-status/ui';
import { CellLink, DataList, type ListColumn } from '@/components/shared/data-list';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { Card, CardContent } from '@/components/ui/card';
import { errorRate, rateOf } from '@/lib/server-monitoring/aggregate';
import { bytes, count, duration, fullDay, mebibytes, moment, percent, rate, span } from '@/lib/server-monitoring/format';
import { HEALTH_LABELS } from '@/lib/server-monitoring/health';
import { MONITORING_ROOT } from '@/lib/server-monitoring/permissions';
import type { InfrastructureRow, InfrastructureView, LoadFlag, ResourceView, RevisionInfo } from '@/lib/server-monitoring/types';

import { StackedChart, TrendChart } from './charts';
import { HEALTH_TONE, traffic } from './dashboard';
import { MonitoringScreen } from './screen';

const FLAG: Record<LoadFlag, { tone: StatusTone; label: string }> = {
  overloaded: { tone: 'danger', label: 'Overloaded' },
  underused: { tone: 'info', label: 'Under-used' },
  normal: { tone: 'success', label: 'Normal' },
  unknown: { tone: 'neutral', label: 'No data' },
};
type ListRow = InfrastructureRow & { id: string };

const range = (min: number | null, max: number | null) => (min === null && max === null ? 'No data' : `${min ?? '?'} – ${max ?? '?'}`);

/** The address of one resource, keeping the period. */
function useResourceHref() {
  const params = useSearchParams();
  const pathname = usePathname();
  return (id: string) => {
    const next = new URLSearchParams(params.toString());
    next.set('resource', id);
    return `${pathname}?${next}`;
  };
}

function Services({ rows }: { rows: ListRow[] }) {
  const href = useResourceHref();
  const columns: Array<ListColumn<ListRow>> = [
    { header: 'Service', mobile: 'title', cell: (row) => <CellLink href={href(row.id)} className="font-semibold text-primary hover:underline">{row.resource.name}</CellLink> },
    { header: 'Status', mobile: 'aside', cell: (row) => <StatusBadge tone={HEALTH_TONE[row.health]} dot>{HEALTH_LABELS[row.health]}</StatusBadge> },
    { header: 'Load', cell: (row) => <StatusBadge tone={FLAG[row.flag].tone}>{FLAG[row.flag].label}</StatusBadge> },
    { header: 'Environment', cell: (row) => row.resource.environment },
    { header: 'Region', cell: (row) => row.resource.region },
    { header: 'CPU', align: 'right', cell: (row) => <span className="whitespace-nowrap">{row.resource.config?.cpu ? `${count(row.resource.config.cpu, 2)} vCPU` : 'No data'}</span> },
    { header: 'Memory', align: 'right', cell: (row) => mebibytes(row.resource.config?.memoryMiB) },
    { header: 'CPU used', align: 'right', cell: (row) => percent(row.total.cpu, 0) },
    { header: 'Memory used', align: 'right', cell: (row) => percent(row.total.memory, 0) },
    { header: 'Instances', align: 'right', cell: (row) => count(row.total.instances) },
    { header: 'Allowed', align: 'right', cell: (row) => range(row.resource.config?.minInstances ?? null, row.resource.config?.maxInstances ?? null) },
    { header: 'Requests', align: 'right', cell: (row) => count(row.total.requests) },
  ];
  return <DataList rows={rows} columns={columns} dense cardHref={(row) => href(row.id)} empty={<EmptyState title="No Cloud Run service reported in this period" />} />;
}

function Databases({ rows }: { rows: ListRow[] }) {
  const href = useResourceHref();
  const columns: Array<ListColumn<ListRow>> = [
    { header: 'Database', mobile: 'title', cell: (row) => <CellLink href={href(row.id)} className="font-semibold text-primary hover:underline">{row.resource.name}</CellLink> },
    { header: 'Environment', cell: (row) => row.resource.environment },
    { header: 'Region', cell: (row) => row.resource.region },
    { header: 'Reads', align: 'right', cell: (row) => count(row.total.reads) },
    { header: 'Writes', align: 'right', cell: (row) => count(row.total.writes) },
    { header: 'Deletes', align: 'right', cell: (row) => count(row.total.deletes) },
  ];
  return <DataList rows={rows} columns={columns} dense cardHref={(row) => href(row.id)} empty={<EmptyState title="No Firestore database reported in this period" />} />;
}

function List({ data }: { data: InfrastructureView }) {
  const rows = useMemo(() => data.rows.map((row) => ({ ...row, id: row.resource.id })), [data.rows]);
  return (
    <>
      <section className="flex min-w-0 flex-col gap-2">
        <SectionTitle info="Status is about the last 15 minutes. Load is about the whole period: overloaded when CPU or memory reached its warning level, under-used when a day or more was measured and both stayed under a quarter of it. CPU and Memory are what each instance is given; used is at the 95th percentile. Instances is the most that ran at once, and Allowed the fewest and the most it may run.">Cloud Run services</SectionTitle>
        <Services rows={rows.filter((row) => row.resource.kind === 'run')} />
      </section>
      <section className="flex min-w-0 flex-col gap-2">
        <SectionTitle info="Firestore has no servers of its own to watch: Google runs it. What it did is counted here.">Databases</SectionTitle>
        <Databases rows={rows.filter((row) => row.resource.kind === 'firestore')} />
      </section>
    </>
  );
}

function Revisions({ revisions }: { revisions: RevisionInfo[] }) {
  const columns: Array<ListColumn<RevisionInfo & { id: string }>> = [
    { header: 'Revision', mobile: 'title', cell: (row) => <span className="break-all font-medium">{row.name}</span> },
    { header: 'Created', cell: (row) => moment(row.createdAt) },
    { header: 'Status', mobile: 'aside', cell: (row) => <StatusBadge tone={row.ready === null ? 'neutral' : row.ready ? 'success' : 'danger'}>{row.ready === null ? 'Not known' : row.ready ? 'Ready' : 'Failed'}</StatusBadge> },
  ];
  return <DataList rows={revisions.map((revision) => ({ ...revision, id: revision.name }))} columns={columns} dense empty={<EmptyState title="No revision was read" />} />;
}

function Detail({ data }: { data: ResourceView }) {
  const { row, rows, meta } = data;
  const { resource, total } = row;
  const { config } = resource;
  const run = resource.kind === 'run';
  return (
    <>
      <Card className="min-w-0">
        <CardContent className="flex flex-col gap-4 p-4 sm:p-5">
          <SectionTitle info={config ? `As configured in Google Cloud, read ${moment(resource.syncedAt)}.` : undefined} actions={run ? <StatusBadge tone={HEALTH_TONE[row.health]} dot>{HEALTH_LABELS[row.health]}</StatusBadge> : null}>
            {run ? 'Cloud Run service' : 'Firestore database'}
          </SectionTitle>
          <FactGrid
            facts={[
              ['Name', resource.name],
              ['Project', resource.project],
              ['Environment', resource.environment],
              ['Region', resource.region],
              ['First seen', fullDay(resource.firstSeenAt)],
              ['Last seen', moment(resource.lastSeenAt)],
              ...(run
                ? ([
                    ['CPU per instance', config?.cpu ? `${count(config.cpu, 2)} vCPU` : 'No data'],
                    ['Memory per instance', mebibytes(config?.memoryMiB)],
                    ['Instances allowed', range(config?.minInstances ?? null, config?.maxInstances ?? null)],
                    ['Requests at once, allowed', count(config?.concurrency)],
                    ['Requests at once, observed', rate(total.concurrency)],
                    ['Instances added', count(row.scaleUps)],
                    ['Instances removed', count(row.scaleDowns)],
                    ['Cold starts', count(total.coldStarts)],
                    ['Average start', duration(total.coldMs)],
                    ['Billed instance time', span(total.billable === null ? null : total.billable / 60)],
                    ['Server errors', percent(errorRate(total), 2)],
                    ['Network traffic', bytes(traffic(total))],
                  ] as Array<[string, string]>)
                : ([
                    ['Reads', count(total.reads)],
                    ['Writes', count(total.writes)],
                    ['Deletes', count(total.deletes)],
                  ] as Array<[string, string]>)),
            ]}
          />
          {resource.configError ? <p className="text-xs font-medium text-amber-800">The configuration could not be read again: {resource.configError}</p> : null}
        </CardContent>
      </Card>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {run ? (
          <>
            <TrendChart title="Requests a minute" range={meta.range} rows={rows} format={rate} series={[{ label: 'Requests a minute', colour: 's1', value: rateOf }]} />
            <TrendChart title="Instances" range={meta.range} rows={rows} step format={rate} max={config?.maxInstances ?? undefined} limits={config?.maxInstances ? [{ value: config.maxInstances, label: 'Most allowed' }] : []} series={[{ label: 'Instances', colour: 's1', value: (p) => p.instances }]} />
            <TrendChart title="CPU and memory" info="Used of what each instance is given, at the 95th percentile." range={meta.range} rows={rows} max={1} format={(value) => percent(value, 0)} series={[{ label: 'CPU', colour: 's1', value: (p) => p.cpu }, { label: 'Memory', colour: 's2', value: (p) => p.memory }]} />
            <StackedChart title="Cold starts" info="New instances started in each stretch." range={meta.range} rows={rows} format={count} series={[{ label: 'Cold starts', colour: 's1', value: (p) => p.coldStarts }]} />
          </>
        ) : (
          <>
            <StackedChart title="Reads" range={meta.range} rows={rows} format={count} series={[{ label: 'Reads', colour: 's1', value: (p) => p.reads }]} />
            <StackedChart title="Writes and deletes" range={meta.range} rows={rows} format={count} series={[{ label: 'Writes', colour: 's2', value: (p) => p.writes }, { label: 'Deletes', colour: 's3', value: (p) => p.deletes }]} />
          </>
        )}
      </div>
      {run ? (
        <section className="flex min-w-0 flex-col gap-2">
          <SectionTitle info="The newest ten. Every deployment makes one.">Revisions</SectionTitle>
          <Revisions revisions={config?.revisions ?? []} />
        </section>
      ) : null}
    </>
  );
}

export default function InfrastructureScreen() {
  const params = useSearchParams();
  const resource = params.get('resource');
  if (!resource) {
    return (
      <MonitoringScreen<InfrastructureView> key="list" section="infrastructure" title="Infrastructure" icon={Server} crumbs={[{ label: 'Infrastructure' }]} pickService={false}>
        {(data) => <List data={data} />}
      </MonitoringScreen>
    );
  }
  const name = resource.split('~').pop() ?? resource;
  // Back to the list for the same period.
  const kept = new URLSearchParams(params.toString());
  kept.delete('resource');
  const list = `${MONITORING_ROOT}/infrastructure${kept.size ? `?${kept}` : ''}`;
  return (
    <MonitoringScreen<ResourceView>
      key={resource}
      section="resource"
      extra={`resource=${encodeURIComponent(resource)}`}
      title={name.replace(/^_(.*)_$/, '($1)')}
      icon={Server}
      crumbs={[{ label: 'Infrastructure', href: list }]}
      backFallback={list}
      pickService={false}
    >
      {(data) => <Detail data={data} />}
    </MonitoringScreen>
  );
}
