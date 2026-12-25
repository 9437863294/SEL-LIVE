'use client';

/** Server Monitoring › Dashboard: figures and charts, no lists. */

import { Suspense, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, LayoutDashboard, LayoutGrid, Monitor } from 'lucide-react';

import { EmptyState } from '@/components/application-update-status/ui';
import { FormDialog } from '@/components/shared/form-dialog';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { useToast } from '@/hooks/use-toast';
import { change, errorRate, rateOf, type Point } from '@/lib/server-monitoring/aggregate';
import { NO_DATA, ago, bytes, count, duration, moment, percent, rate, versus } from '@/lib/server-monitoring/format';
import { HEALTH_LABELS, type HealthState } from '@/lib/server-monitoring/health';
import { DEPLOYMENT_STATES, WIDGETS, readPreferences, type OverviewView, type Preferences, type Widget } from '@/lib/server-monitoring/ops/views';
import { SUSTAINED_MINUTES } from '@/lib/server-monitoring/peaks';
import { MONITORING_ROOT } from '@/lib/server-monitoring/permissions';
import type { DashboardView } from '@/lib/server-monitoring/types';

import { monitoringPut, useMonitoring, useMonitoringRights, useViewState } from './api';
import { daysRange, money } from './billing';
import { LoadHeatmap, StackedChart, TrendChart } from './charts';
import { Figure, FigureStrip, NOT_SET_UP } from './figures';
import { MonitoringScreen, Waiting } from './screen';

export const HEALTH_TONE: Record<HealthState, StatusTone> = { healthy: 'success', warning: 'warning', critical: 'danger', unknown: 'neutral' };

export const against = (now: number | null, before: number | null): string | undefined => {
  const text = versus(change(now, before));
  return text ? `${text} against the period before` : undefined;
};
export const traffic = (point: Point): number | null => (point.sent === null && point.received === null ? null : (point.sent ?? 0) + (point.received ?? 0));

const STRIPS: ReadonlySet<Widget> = new Set(['now', 'today', 'period']);

function Content({ data, preferences }: { data: DashboardView; preferences: Preferences }) {
  const view = useViewState();
  const { rights } = useMonitoringRights();
  const asked = rights.alerts || rights.incidents || rights.billing || rights.deployments;
  // Beside the figures, so that it holds nothing up. Asked again with every refresh.
  const { data: more, error: moreError } = useMonitoring<OverviewView>(asked ? `overview?${view.query}&at=${data.meta.now}` : null);
  const costDays = more?.cost?.days;
  /** Of another screen: what is not allowed is said, and not shown as nothing. */
  const other = (may: boolean, value: () => string | null | undefined, none: string) => (!may ? 'No permission' : more ? (value() ?? none) : moreError ? NO_DATA : '…');
  const { health, recent, today, total, previous, rows, previousRows, config, meta } = data;
  const { range } = meta;
  const state = (key: string) => {
    const found = health.signals.find((signal) => signal.key === key)?.state;
    return found === 'warning' || found === 'critical' ? found : 'plain';
  };
  const level = (key: string) => health.signals.find((signal) => signal.key === key)!.level;
  const troubled = health.signals.filter((signal) => signal.state === 'warning' || signal.state === 'critical').map((signal) => signal.label);
  const usual = 'Average of the last 15 minutes';
  const parts: Record<Widget, ReactNode> = {
    now: (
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
    ),
    today: (
      <FigureStrip label="Today" titled columns={8}>
        <Figure label="Requests today" value={count(today?.requests)} detail="Since midnight" />
        <Figure label="Today’s peak" value={data.todayPeak ? `${rate(data.todayPeak.value / 5)} a minute` : 'No data'} detail={data.todayPeak ? moment(data.todayPeak.from) : undefined} info={`The highest average held for ${SUSTAINED_MINUTES} minutes in a row. A single busy minute does not count.`} />
        <Figure label="Active users" value={count(data.activeUsers)} detail="Seen in the last 5 minutes" info="Signed-in sessions of SEL Live with a sign of life in the last five minutes. One person on two devices counts twice." />
        <Figure label="Uptime" value={data.hasUptime ? percent(today?.uptime, 2) : NOT_SET_UP} detail={data.hasUptime ? 'Checks passed today' : 'No uptime check exists'} info="The share of Google Cloud uptime checks that passed since midnight." />
        <Figure label="Active alerts" value={other(rights.alerts, () => more?.alerts && count(more.alerts.open), NO_DATA)} info="No data while the rules are not being looked at, because the scheduled job has not run for twenty minutes." detail={more?.alerts?.open ? `${count(more.alerts.critical)} critical` : undefined} tone={more?.alerts?.critical ? 'critical' : more?.alerts?.open ? 'warning' : 'plain'} says="Going on" />
        <Figure label="Open incidents" value={other(rights.incidents, () => more?.incidents && count(more.incidents.open), NO_DATA)} detail={more?.incidents?.worst ? `Highest priority: ${more.incidents.worst}` : undefined} />
        <Figure label="Cloud spend" value={other(rights.billing, () => more?.cost && money(more.cost.value, more.cost.currency), NOT_SET_UP)} detail={more?.cost ? (more.cost.share === null ? 'This month so far' : `${percent(more.cost.share, 0)} of the budget`) : undefined} tone={(more?.cost?.share ?? 0) >= 1 ? 'warning' : 'plain'} says="Over budget" info="This month so far, as Google’s billing export has it. Google reports with a delay." />
        <Figure label="Last deployment" value={data.lastDeployment ? ago(data.lastDeployment.createdAt, meta.now) : NO_DATA} detail={more?.deployment ? `Newest: ${DEPLOYMENT_STATES[more.deployment.status].toLowerCase()}` : data.lastDeployment ? moment(data.lastDeployment.createdAt) : undefined} tone={more?.deployment?.status === 'failed' ? 'critical' : 'plain'} says="Failed" info="When the version that answers now was created, and how the newest build ended." />
      </FigureStrip>
    ),
    period: (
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
    ),
    load: (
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
    ),
    results: (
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
    ),
    response: (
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
    ),
    machine: (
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
    ),
    instances: (
      <TrendChart title="Instances" info="The most running at once in each stretch." range={range} rows={rows} step format={rate} limits={config?.maxInstances ? [{ value: config.maxInstances, label: 'Most allowed' }] : []} max={config?.maxInstances ?? undefined} series={[{ label: 'Instances', colour: 's1', value: (p) => p.instances }]} />
    ),
    database: (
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
    ),
    week: <LoadHeatmap title="A usual week" info="Mean requests an hour over the last 28 days, by weekday and hour in India time. It does not follow the period chosen above." profile={data.profile} />,
    uptime: data.hasUptime ? <TrendChart title="Uptime" info="The share of uptime checks that passed." range={range} rows={rows} max={1} format={(value) => percent(value, 2)} series={[{ label: 'Passed', colour: 's3', value: (p) => p.uptime }]} /> : null,
    cost: costDays?.length ? <StackedChart<{ t: number; value: number }> title="Cloud cost by day" info="The last 30 days, after credits, as Google’s billing export has them. It does not follow the period chosen above." range={daysRange(costDays, meta.now)} rows={costDays} format={(value) => money(value, more!.cost!.currency)} series={[{ label: 'Cost', colour: 's1', value: (day) => day.value }]} /> : null,
  };
  // Figures take the whole width; charts that follow each other share rows of two.
  const shown = preferences.order.filter((key) => !preferences.hidden.includes(key) && parts[key] !== null);
  const groups: Widget[][] = [];
  for (const key of shown) {
    const last = groups.at(-1);
    if (STRIPS.has(key) || !last || STRIPS.has(last[0])) groups.push([key]);
    else last.push(key);
  }
  return (
    <>
      {groups.map((keys) =>
        STRIPS.has(keys[0]) ? (
          <div key={keys[0]}>{parts[keys[0]]}</div>
        ) : (
          <div key={keys[0]} className="grid grid-cols-1 gap-4 xl:grid-cols-2 xl:[&>:last-child:nth-child(odd)]:col-span-2">
            {keys.map((key) => (
              <div key={key} className="min-w-0 [&>*]:h-full">
                {parts[key]}
              </div>
            ))}
          </div>
        ),
      )}
      {shown.length ? null : <EmptyState title="Everything is hidden">Press Customise to show something again.</EmptyState>}
    </>
  );
}

/** What stands on the Dashboard and in which order, for this person. */
function CustomiseDialog({ preferences, onClose, onSaved }: { preferences: Preferences; onClose: () => void; onSaved: (preferences: Preferences) => void }) {
  const { toast } = useToast();
  const [draft, setDraft] = useState(preferences);
  const [busy, setBusy] = useState(false);
  const move = (index: number, by: -1 | 1) =>
    setDraft((held) => {
      const order = [...held.order];
      [order[index], order[index + by]] = [order[index + by], order[index]];
      return { ...held, order };
    });
  const save = async () => {
    setBusy(true);
    try {
      onSaved(await monitoringPut<Preferences>('preferences', draft));
    } catch (error) {
      toast({ title: 'Could not save', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
      setBusy(false);
    }
  };
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title="Customise the Dashboard" submitting={busy} onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="flex flex-col gap-3">
        <ul className="divide-y rounded-lg border">
          {draft.order.map((key, index) => (
            <li key={key} className="flex min-w-0 items-center gap-2 px-3 py-1.5">
              <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                <Checkbox checked={!draft.hidden.includes(key)} onCheckedChange={(on) => setDraft((held) => ({ ...held, hidden: on ? held.hidden.filter((item) => item !== key) : [...held.hidden, key] }))} />
                {WIDGETS[key]}
              </label>
              <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Move ${WIDGETS[key]} up`} disabled={index === 0} onClick={() => move(index, -1)}>
                <ArrowUp className="h-4 w-4" />
              </Button>
              <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Move ${WIDGETS[key]} down`} disabled={index === draft.order.length - 1} onClick={() => move(index, 1)}>
                <ArrowDown className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
        <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => setDraft(readPreferences(null))}>
          Back to the usual order
        </Button>
        <p className="text-xs text-muted-foreground">Only for you. Uptime and Cloud cost show only once they are connected and you may see them.</p>
      </div>
    </FormDialog>
  );
}

function Dashboard() {
  const view = useViewState();
  const { rights } = useMonitoringRights();
  const stored = useMonitoring<Preferences>(rights.dashboard ? 'preferences' : null);
  const [saved, setSaved] = useState<Preferences | null>(null);
  const [open, setOpen] = useState(false);
  const preferences = saved ?? stored.data;
  // Without an answer the usual order is shown; the Dashboard does not wait for a taste.
  const shown = preferences ?? (stored.error ? readPreferences(null) : null);
  return (
    <>
      <MonitoringScreen<DashboardView>
        section="dashboard"
        title="Dashboard"
        icon={LayoutDashboard}
        backFallback="/"
        actions={
          <>
            <Button type="button" size="sm" variant="outline" className="h-9 w-9 px-0" aria-label="Customise" title="Customise" disabled={!preferences} onClick={() => setOpen(true)}>
              <LayoutGrid className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button asChild size="sm" variant="outline" className="h-9 w-9 px-0">
              <Link href={view.href(`${MONITORING_ROOT}/noc`)} aria-label="Wall display" title="Wall display">
                <Monitor className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          </>
        }
      >
        {(data) => (shown ? <Content data={data} preferences={shown} /> : <Waiting />)}
      </MonitoringScreen>
      {open && preferences ? <CustomiseDialog preferences={preferences} onClose={() => setOpen(false)} onSaved={(next) => { setSaved(next); setOpen(false); }} /> : null}
    </>
  );
}

/** What is asked beside the figures reads the address, which needs a boundary above it. */
export default function DashboardScreen() {
  return (
    <Suspense fallback={<Waiting />}>
      <Dashboard />
    </Suspense>
  );
}
