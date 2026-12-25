'use client';

/** Server Monitoring › Dashboard: figures and charts, no lists. */

import { LayoutDashboard } from 'lucide-react';

import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { change, errorRate, rateOf, type Point } from '@/lib/server-monitoring/aggregate';
import { ago, bytes, count, duration, moment, percent, rate, versus } from '@/lib/server-monitoring/format';
import { HEALTH_LABELS, type HealthState } from '@/lib/server-monitoring/health';
import { SUSTAINED_MINUTES } from '@/lib/server-monitoring/peaks';
import type { DashboardView } from '@/lib/server-monitoring/types';

import { LoadHeatmap, StackedChart, TrendChart } from './charts';
import { Figure, FigureStrip, NOT_SET_UP } from './figures';
import { MonitoringScreen } from './screen';

export const HEALTH_TONE: Record<HealthState, StatusTone> = { healthy: 'success', warning: 'warning', critical: 'danger', unknown: 'neutral' };

export const against = (now: number | null, before: number | null): string | undefined => {
  const text = versus(change(now, before));
  return text ? `${text} against the period before` : undefined;
};
export const traffic = (point: Point): number | null => (point.sent === null && point.received === null ? null : (point.sent ?? 0) + (point.received ?? 0));

function Content({ data }: { data: DashboardView }) {
  const { health, recent, today, total, previous, rows, previousRows, config, meta } = data;
  const { range } = meta;
  const state = (key: string) => {
    const found = health.signals.find((signal) => signal.key === key)?.state;
    return found === 'warning' || found === 'critical' ? found : 'plain';
  };
  const level = (key: string) => health.signals.find((signal) => signal.key === key)!.level;
  const troubled = health.signals.filter((signal) => signal.state === 'warning' || signal.state === 'critical').map((signal) => signal.label);
  const usual = 'Average of the last 15 minutes';
  return (
    <>
      <FigureStrip label="Last 15 minutes" titled columns={8}>
        <Figure
          label="System health"
          tone={health.state}
          value={<StatusBadge tone={HEALTH_TONE[health.state]} dot>{HEALTH_LABELS[health.state]}</StatusBadge>}
          detail={troubled.length ? troubled.join(', ') : health.state === 'unknown' ? 'Nothing to judge by' : 'Last 15 minutes'}
          info="The worst of CPU, memory, response time, server errors and instances over the last 15 minutes, against the levels on Settings. Unknown when none of them could be read."
        />
        <Figure label="Requests a minute" value={rate(recent && rateOf(recent))} detail={usual} info="Requests that reached the servers. Files the delivery network answers by itself are not counted." />
        <Figure label="Requests at once" value={rate(recent?.concurrency)} detail={config?.concurrency ? `Per instance, of ${config.concurrency}` : 'Per instance'} info="The most requests one instance handled at once, at the 95th percentile of the last 15 minutes." />
        <Figure label="Response time P95" tone={state('latency')} value={duration(recent?.p95)} detail={`P99 ${duration(recent?.p99)}`} info="95 of 100 requests of the last 15 minutes were answered faster than this." />
        <Figure label="Server errors" tone={state('errors')} value={percent(recent && errorRate(recent), 2)} detail={recent?.requests ? `${count(recent.s5)} of ${count(recent.requests)} requests` : 'Last 15 minutes'} info="Requests answered with a 5xx status." />
        <Figure label="CPU" tone={state('cpu')} value={percent(recent?.cpu, 0)} detail={`Average ${percent(recent?.cpuAvg, 0)}`} info="Across all instances, at the 95th percentile." />
        <Figure label="Memory" tone={state('memory')} value={percent(recent?.memory, 0)} detail={`Average ${percent(recent?.memoryAvg, 0)}`} info="Across all instances, at the 95th percentile." />
        <Figure label="Instances" tone={state('instances')} value={count(recent?.instances)} detail={config?.maxInstances ? `Of ${config.maxInstances} allowed` : 'The limit is not known'} info="The most instances running at once in the last 15 minutes, against the most the service may start." />
      </FigureStrip>

      <FigureStrip label="Today" titled columns={8}>
        <Figure label="Requests today" value={count(today?.requests)} detail="Since midnight" />
        <Figure label="Today’s peak" value={data.todayPeak ? `${rate(data.todayPeak.value / 5)} a minute` : 'No data'} detail={data.todayPeak ? moment(data.todayPeak.from) : undefined} info={`The highest average held for ${SUSTAINED_MINUTES} minutes in a row. A single busy minute does not count.`} />
        <Figure label="Active users" value={count(data.activeUsers)} detail="Seen in the last 5 minutes" info="Signed-in sessions of SEL Live with a sign of life in the last five minutes. One person on two devices counts twice." />
        <Figure label="Uptime" value={data.hasUptime ? percent(today?.uptime, 2) : NOT_SET_UP} detail={data.hasUptime ? 'Checks passed today' : 'No uptime check exists'} info="The share of Google Cloud uptime checks that passed since midnight." />
        <Figure label="Active alerts" value={NOT_SET_UP} info="Alerts are not part of this version. Levels are shown on the figures above." />
        <Figure label="Open incidents" value={NOT_SET_UP} info="Incidents are not part of this version." />
        <Figure label="Cloud spend" value={NOT_SET_UP} info="Spending is not part of this version. It will need the Google Cloud billing export." />
        <Figure label="Last deployment" value={data.lastDeployment ? ago(data.lastDeployment.createdAt, meta.now) : 'No data'} detail={data.lastDeployment ? moment(data.lastDeployment.createdAt) : undefined} info="When the newest revision of the service was created." />
      </FigureStrip>

      <FigureStrip label="In the period" titled columns={5}>
        <Figure label="Requests" value={count(total.requests)} detail={against(total.requests, previous.requests)} />
        <Figure label="Average response time" value={duration(total.avg)} detail={against(total.avg, previous.avg)} />
        <Figure label="Response time P95" value={duration(total.p95)} detail={against(total.p95, previous.p95)} />
        <Figure label="Response time P99" value={duration(total.p99)} detail={against(total.p99, previous.p99)} />
        <Figure label="Server errors" value={percent(errorRate(total), 2)} detail={total.requests ? `${count(total.s5)} of ${count(total.requests)} requests` : undefined} info="Requests answered with a 5xx status, of all requests." />
        <Figure label="Database reads" value={count(total.reads)} detail={against(total.reads, previous.reads)} info="Documents read from Firestore, by every client: the app, the phones and the scheduled jobs." />
        <Figure label="Database writes" value={count(total.writes)} detail={against(total.writes, previous.writes)} />
        <Figure label="Database deletes" value={count(total.deletes)} detail={against(total.deletes, previous.deletes)} />
        <Figure label="Network traffic" value={bytes(traffic(total))} detail={against(traffic(total), traffic(previous))} info="Bytes the instances received and sent, including to Google’s own services." />
        <Figure label="Cold starts" value={count(total.coldStarts)} detail={total.coldMs !== null ? `${duration(total.coldMs)} on average` : undefined} info="New instances started, and how long one took to be ready." />
      </FigureStrip>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <TrendChart
          title="Load against the period before"
          info="Requests a minute, on average over each stretch, with the period before under it."
          range={range}
          rows={rows}
          previousRows={previousRows}
          format={rate}
          series={[
            { label: 'Period before', colour: 'grey', value: rateOf, previous: true },
            { label: 'Requests a minute', colour: 's1', value: rateOf },
          ]}
        />
        <StackedChart
          title="Requests by result"
          info="2xx answered, 3xx sent elsewhere, 4xx refused or not found, 5xx failed on the server."
          range={range}
          rows={rows}
          format={count}
          series={[
            { label: '2xx', colour: 's1', value: (p) => p.s2 },
            { label: '3xx', colour: 's3', value: (p) => p.s3 },
            { label: '4xx', colour: 's4', value: (p) => p.s4 },
            { label: '5xx', colour: 'red', value: (p) => p.s5 },
          ]}
        />
        <TrendChart
          title="Response time"
          range={range}
          rows={rows}
          format={duration}
          limits={[{ value: level('latency').warn, label: 'Warning level' }]}
          series={[
            { label: 'P50', colour: 's1', value: (p) => p.p50 },
            { label: 'P95', colour: 's2', value: (p) => p.p95 },
            { label: 'P99', colour: 's3', value: (p) => p.p99 },
          ]}
        />
        <TrendChart
          title="CPU and memory"
          info="Used of what each instance is given, at the 95th percentile."
          range={range}
          rows={rows}
          max={1}
          format={(value) => percent(value, 0)}
          series={[
            { label: 'CPU', colour: 's1', value: (p) => p.cpu },
            { label: 'Memory', colour: 's2', value: (p) => p.memory },
          ]}
        />
        <TrendChart title="Instances" info="The most running at once in each stretch." range={range} rows={rows} step format={rate} limits={config?.maxInstances ? [{ value: config.maxInstances, label: 'Most allowed' }] : []} max={config?.maxInstances ?? undefined} series={[{ label: 'Instances', colour: 's1', value: (p) => p.instances }]} />
        <StackedChart
          title="Database operations"
          range={range}
          rows={rows}
          format={count}
          empty={data.hasFirestore ? undefined : 'No database reports to this project'}
          series={[
            { label: 'Reads', colour: 's1', value: (p) => p.reads },
            { label: 'Writes', colour: 's2', value: (p) => p.writes },
            { label: 'Deletes', colour: 's3', value: (p) => p.deletes },
          ]}
        />
        <div className={data.hasUptime ? 'min-w-0' : 'min-w-0 xl:col-span-2'}>
          <LoadHeatmap title="A usual week" info="Mean requests an hour over the last 28 days, by weekday and hour in India time. It does not follow the period chosen above." profile={data.profile} />
        </div>
        {data.hasUptime ? <TrendChart title="Uptime" info="The share of uptime checks that passed." range={range} rows={rows} max={1} format={(value) => percent(value, 2)} series={[{ label: 'Passed', colour: 's3', value: (p) => p.uptime }]} /> : null}
      </div>
    </>
  );
}

export default function DashboardScreen() {
  return (
    <MonitoringScreen<DashboardView> section="dashboard" title="Dashboard" icon={LayoutDashboard} backFallback="/">
      {(data) => <Content data={data} />}
    </MonitoringScreen>
  );
}
