'use client';

/** Server Monitoring › Capacity Planning: where it is heading, and what more traffic would ask. */

import { useState } from 'react';
import { TrendingUp } from 'lucide-react';

import { EmptyState } from '@/components/application-update-status/ui';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { NO_DATA, count, percent, rate, versus } from '@/lib/server-monitoring/format';
import { simulate, type Outcome, type Plan } from '@/lib/server-monitoring/ops/capacity';
import type { CapacityLine, CapacityView } from '@/lib/server-monitoring/ops/views';

import { Block } from './app-parts';
import { useMonitoringRights } from './api';
import { daysRange, money } from './billing';
import { TrendChart } from './charts';
import { NumberField } from './form-parts';
import { Figure, FigureStrip } from './figures';
import { MonitoringScreen, Notice } from './screen';

const ENOUGH: Record<NonNullable<Outcome['enough']>, { label: string; tone: StatusTone }> = { yes: { label: 'Enough', tone: 'success' }, maybe: { label: 'Perhaps not', tone: 'warning' }, no: { label: 'Not enough', tone: 'danger' } };
const FITS = (fit: number) => (fit >= 0.7 ? 'Steady' : fit >= 0.3 ? 'Loose' : 'None that is clear');

function Simulator({ data }: { data: CapacityView }) {
  const [plan, setPlan] = useState<Plan>(data.plan);
  const { load, limits, currency } = data;
  if (!load) return <EmptyState title="Nothing to calculate from yet">A day of figures with traffic is needed.</EmptyState>;
  const outcome = simulate(load, plan);
  const valid = Number.isFinite(plan.growth) && Number.isFinite(plan.maxInstances) && plan.maxInstances >= 1 && Number.isFinite(plan.concurrency) && plan.concurrency >= 1 && plan.growth >= 0 && plan.growth <= 100;
  const span = (pair: [number, number] | null, write: (value: number) => string) => (pair ? (pair[0] === pair[1] ? write(pair[0]) : `${write(pair[0])} – ${write(pair[1])}`) : NO_DATA);
  const set = (next: Partial<Plan>) => setPlan((held) => ({ ...held, ...next }));
  return (
    <div className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="More traffic">
        {[0, 0.25, 0.5, 1].map((growth) => (
          <Button key={growth} type="button" size="sm" variant={plan.growth === growth ? 'default' : 'outline'} aria-pressed={plan.growth === growth} onClick={() => set({ growth })}>
            {growth ? `${growth * 100}% more` : 'As it is now'}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <NumberField id="sm-c-growth" label="More traffic, %" value={Math.round(plan.growth * 1000) / 10} disabled={false} onChange={(value) => set({ growth: value / 100 })} />
        <NumberField id="sm-c-max" label={`Most instances (now ${count(limits.maxInstances)})`} step="1" value={plan.maxInstances} disabled={false} onChange={(maxInstances) => set({ maxInstances })} />
        <NumberField id="sm-c-con" label={`Requests at once in one (now ${count(limits.concurrency)})`} step="1" value={plan.concurrency} disabled={false} onChange={(concurrency) => set({ concurrency })} />
      </div>
      {valid ? (
        <FigureStrip label="What it would ask" columns={5}>
          <Figure label="Requests a minute, at the peak" value={rate(outcome.rpm)} detail={`Now ${rate(load.rpm)}`} />
          <Figure label="Instances needed" value={span(outcome.instances, count)} detail={`Now ${count(load.instances)} at the peak`} info="Low: work grows with the requests. High: the waiting that comes with it is added." />
          <Figure label="Most instances set" value={outcome.enough ? <StatusBadge tone={ENOUGH[outcome.enough].tone}>{ENOUGH[outcome.enough].label}</StatusBadge> : NO_DATA} />
          <Figure label="Runs out first" value={outcome.limitedBy === 'cpu' ? 'CPU' : outcome.limitedBy ? 'Requests at once' : NO_DATA} info="More requests at once in one instance do not help when its CPU runs out first." />
          <Figure label="Cloud Run a month" value={outcome.cost ? `${span(outcome.cost, (value) => count(value))} ${currency}` : NO_DATA} detail={load.cost === null ? undefined : `Now ${money(load.cost, currency)}`} info="Only the cost of Cloud Run, from the billing export." />
        </FigureStrip>
      ) : (
        <p className="text-xs font-medium text-red-700" role="alert">Enter 0 to 10,000 per cent, and at least 1 for the others.</p>
      )}
      <ul className="list-disc pl-5 text-xs text-muted-foreground">
        <li>An estimate, not a promise. It starts from the busiest minutes of the last 14 whole days, and knows no load higher than that.</li>
        <li>An instance counts as full at 70%, to leave room for a rush. Each request is taken to need as much as today.</li>
        <li>The database and outside services are taken to keep up. A load test shows whether they do.</li>
        <li>Between half and one and a third of the growth reaches the bill, because part of it does not depend on traffic.</li>
        <li>Nothing is changed from here. The limits are set in apphosting.yaml, and need a deployment.</li>
      </ul>
    </div>
  );
}

function Content({ data }: { data: CapacityView }) {
  const { rights } = useMonitoringRights();
  const write = (line: CapacityLine) => (value: number | null) => (line.key === 'cost' ? money(value, data.currency) : line.key === 'cpu' || line.key === 'memory' ? percent(value, 0) : line.key === 'concurrency' || line.key === 'peak' ? rate(value) : count(value));
  const columns: Array<ListColumn<CapacityLine & { id: string }>> = [
    { header: 'Figure', mobile: 'title', cell: (row) => <span className="font-medium">{row.label}</span> },
    { header: 'Now', align: 'right', mobile: 'aside', cell: (row) => write(row)(row.trend?.level ?? null) },
    { header: 'A month’s change', align: 'right', cell: (row) => (row.trend && row.trend.level ? versus(row.trend.month / row.trend.level) || '0%' : NO_DATA) },
    { header: 'In 30 days', align: 'right', cell: (row) => write(row)(row.trend?.in30 ?? null) },
    { header: 'In 90 days', align: 'right', cell: (row) => write(row)(row.trend?.in90 ?? null) },
    { header: 'Trend', cell: (row) => (row.trend ? FITS(row.trend.fit) : 'Too few days') },
  ];
  const { saturation, limits } = data;
  return (
    <>
      {data.days < 14 ? <Notice tone="blue">Only {count(data.days)} whole {data.days === 1 ? 'day has' : 'days have'} been collected. A trend needs fourteen, better ninety.</Notice> : null}
      <FigureStrip label="Room left" columns={5}>
        <Figure label="Time at the instance limit" value={percent(saturation.instances, 2)} detail={limits.maxInstances ? `Limit ${limits.maxInstances}` : undefined} tone={(saturation.instances ?? 0) > 0.01 ? 'warning' : 'plain'} />
        <Figure label="Time with critical CPU" value={percent(saturation.cpu, 2)} tone={(saturation.cpu ?? 0) > 0.01 ? 'warning' : 'plain'} info="Above the critical level of Settings." />
        <Figure label="Time with critical memory" value={percent(saturation.memory, 2)} tone={(saturation.memory ?? 0) > 0.01 ? 'warning' : 'plain'} />
        <Figure label="CPU of an instance" value={limits.cpu === null ? NO_DATA : `${count(limits.cpu, 2)} vCPU`} />
        <Figure label="Memory of an instance" value={limits.memoryMiB === null ? NO_DATA : `${count(limits.memoryMiB)} MiB`} />
      </FigureStrip>
      <Block title="What if" info="Tries a growth and other limits on paper.">
        <Simulator data={data} />
      </Block>
      <Block title="Where it is heading" info="A straight line through all whole days of the period, carried on. It knows nothing of plans, seasons or holidays. Steady: the days follow the line. Loose: they swing widely around it.">
        <DataList rows={data.lines.map((line) => ({ ...line, id: line.key }))} columns={columns} dense />
      </Block>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {data.lines
          .filter((line) => line.key !== 'cost' || rights.billing)
          .map((line) => (
            <TrendChart<CapacityLine['days'][number]> key={line.key} title={line.label} range={daysRange(line.days, data.meta.now)} rows={line.days} format={write(line)} series={[{ label: line.label, colour: 's1', value: (day) => day.value }]} />
          ))}
      </div>
    </>
  );
}

export default function CapacityScreen() {
  return (
    <MonitoringScreen<CapacityView> section="capacity" periods={['90d', '30d']} title="Capacity Planning" icon={TrendingUp} crumbs={[{ label: 'Capacity Planning' }]}>
      {(data) => <Content key={`${data.meta.service}~${data.meta.range.preset}`} data={data} />}
    </MonitoringScreen>
  );
}
