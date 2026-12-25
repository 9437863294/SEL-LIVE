'use client';

/** Server Monitoring › Wall display: the few figures an operations room watches, large, and kept fresh by themselves. */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, HelpCircle, Maximize, OctagonAlert, X, type LucideIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { errorRate, rateOf } from '@/lib/server-monitoring/aggregate';
import { NO_DATA, ago, clock, count, dayName, duration, percent, rate } from '@/lib/server-monitoring/format';
import { HEALTH_LABELS, type HealthState } from '@/lib/server-monitoring/health';
import { DEPLOYMENT_STATES, type OverviewView } from '@/lib/server-monitoring/ops/views';
import { MONITORING_ROOT } from '@/lib/server-monitoring/permissions';
import type { DashboardView } from '@/lib/server-monitoring/types';
import { cn } from '@/lib/utils';

import { useMonitoring, useMonitoringRights, useViewState } from './api';
import { StackedChart, TrendChart } from './charts';

const LOOK: Record<HealthState, { band: string; icon: LucideIcon }> = {
  healthy: { band: 'bg-emerald-700 text-white', icon: CheckCircle2 },
  warning: { band: 'keep-light bg-amber-400 text-slate-950', icon: AlertTriangle },
  critical: { band: 'bg-red-700 text-white', icon: OctagonAlert },
  unknown: { band: 'bg-slate-600 text-white', icon: HelpCircle },
};
const EDGE: Record<HealthState | 'plain', string> = { plain: 'border-l-slate-400', healthy: 'border-l-emerald-600', unknown: 'border-l-slate-400', warning: 'border-l-amber-500', critical: 'border-l-red-600' };

/** `detail` says the state itself where `says` is off. */
function Tile({ label, value, detail, state = 'plain', says = true }: { label: string; value: ReactNode; detail?: string; state?: HealthState | 'plain'; says?: boolean }) {
  return (
    <div className={cn('min-w-0 rounded-lg border border-l-8 bg-card px-4 py-3', EDGE[state])}>
      <p className="text-sm font-semibold text-muted-foreground">{label}</p>
      <p className={cn('break-words font-bold leading-tight tabular-nums text-foreground', value === NO_DATA ? 'text-xl text-muted-foreground' : 'text-3xl 2xl:text-4xl')}>{value}</p>
      <p className="min-h-5 text-sm text-muted-foreground">
        {!says ? '' : state === 'warning' ? 'Warning. ' : state === 'critical' ? 'Critical. ' : ''}
        {detail}
      </p>
    </div>
  );
}

export default function WallScreen() {
  const view = useViewState();
  const router = useRouter();
  const { rights } = useMonitoringRights();
  const frame = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState<number | null>(null);
  const [every, setEvery] = useState(60);
  const range = view.param('range') ? view.query : `range=24h${view.service ? `&service=${encodeURIComponent(view.service)}` : ''}`;
  const { data, error } = useMonitoring<DashboardView>(`dashboard?${range}`, every);
  const more = useMonitoring<OverviewView>(`overview?${range}`, every);
  const seconds = data?.meta.refreshSeconds;
  if (seconds && seconds !== every) setEvery(seconds);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const leave = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    router.push(view.param('range') || view.service ? view.href(MONITORING_ROOT) : MONITORING_ROOT);
  };
  const at = Math.max(now ?? 0, data?.meta.now ?? 0);
  // A wall nobody touches must say when it has stopped telling the truth.
  const late = data !== null && at - data.meta.now > Math.max(3 * every, 180) * 1000;
  const disconnected = data !== null && data.meta.live.state !== 'ok';
  const state: HealthState = !data || late || disconnected ? 'unknown' : data.health.state;
  const { band, icon: Icon } = LOOK[state];
  const signal = (key: string) => data?.health.signals.find((item) => item.key === key)?.state ?? 'plain';
  const troubled = data?.health.signals.filter((item) => item.state === 'warning' || item.state === 'critical').map((item) => item.label) ?? [];
  const recent = data?.recent ?? null;
  // A tile that cannot be filled stays, and says so.
  const extra = more.error ? null : more.data;
  const waiting = !more.data && !more.error;
  const unread = more.error ? 'Could not be read' : waiting ? 'Loading' : undefined;
  // Out of the page, whose frame would hold a full-screen layer inside itself.
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div ref={frame} className="fixed inset-0 z-50 flex flex-col gap-4 overflow-y-auto bg-background p-3 text-foreground sm:p-5">
      <header className={cn('flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2 rounded-lg px-4 py-3', band)} role="status">
        <Icon className="h-10 w-10 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1 basis-56">
          <h1 className="text-2xl font-bold leading-tight 2xl:text-3xl">SEL Live: {data || error ? HEALTH_LABELS[state] : 'Loading'}</h1>
          <p className="text-sm">{late ? `Not refreshed since ${clock(data!.meta.now)}. ${error ?? ''}` : error && !data ? error : disconnected ? (data!.meta.live.message ?? 'Google Cloud could not be read completely.') : troubled.length ? troubled.join(', ') : 'Last 15 minutes'}</p>
        </div>
        <div className="text-right">
          <p className="text-2xl font-bold tabular-nums leading-tight 2xl:text-3xl">{at ? clock(at) : ''}</p>
          <p className="text-sm">{at ? dayName(at) : ''}{data ? `, updated ${ago(data.meta.now, at)}` : ''}</p>
        </div>
        <div className="flex gap-2">
          <Button type="button" size="icon" variant="secondary" aria-label="Full screen" title="Full screen" onClick={() => void frame.current?.requestFullscreen?.().catch(() => undefined)}>
            <Maximize className="h-4 w-4" />
          </Button>
          <Button type="button" size="icon" variant="secondary" aria-label="Leave the wall display" title="Leave" onClick={leave}>
            <X className="h-4 w-4" />
          </Button>
        </div>
      </header>
      {data ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 2xl:grid-cols-6">
            <Tile label="Requests a minute" value={rate(recent && rateOf(recent))} detail="Last 15 minutes" />
            <Tile label="Response time P95" state={signal('latency')} value={duration(recent?.p95)} detail={`P99 ${duration(recent?.p99)}`} />
            <Tile label="Server errors" state={signal('errors')} value={percent(recent && errorRate(recent), 2)} detail={recent?.requests ? `${count(recent.s5)} of ${count(recent.requests)}` : undefined} />
            <Tile label="CPU" state={signal('cpu')} value={percent(recent?.cpu, 0)} detail="At the 95th percentile" />
            <Tile label="Memory" state={signal('memory')} value={percent(recent?.memory, 0)} detail="At the 95th percentile" />
            <Tile label="Instances" state={signal('instances')} value={count(recent?.instances)} detail={data.config?.maxInstances ? `Of ${data.config.maxInstances} allowed` : undefined} />
            <Tile label="Active users" value={count(data.activeUsers)} detail="Last 5 minutes" />
            <Tile label="Uptime today" value={data.hasUptime ? percent(data.today?.uptime, 2) : 'No check'} detail={data.hasUptime ? 'Checks passed' : 'No uptime check is set up'} />
            {rights.alerts ? <Tile label="Alerts" says={false} state={extra?.alerts?.critical ? 'critical' : extra?.alerts?.open ? 'warning' : 'plain'} value={count(extra?.alerts?.open)} detail={unread ?? (extra?.alerts?.open === null ? 'Nobody is looking: the job does not run' : `${count(extra?.alerts?.critical)} critical`)} /> : null}
            {rights.incidents ? <Tile label="Open incidents" says={false} state={extra?.incidents?.worst === 'P1' ? 'critical' : 'plain'} value={count(extra?.incidents?.open)} detail={unread ?? (extra?.incidents?.worst ? `Highest: ${extra.incidents.worst}` : undefined)} /> : null}
            {rights.deployments ? <Tile label="Last deployment" says={false} state={extra?.deployment?.status === 'failed' ? 'critical' : 'plain'} value={extra?.deployment?.at ? ago(extra.deployment.at, at) : NO_DATA} detail={unread ?? (extra?.deployment ? DEPLOYMENT_STATES[extra.deployment.status] : undefined)} /> : null}
            <Tile label="Requests today" value={count(data.today?.requests)} detail="Since midnight" />
          </div>
          <div className="grid min-h-0 grid-cols-1 gap-4 xl:grid-cols-2">
            <TrendChart title="Requests a minute" range={data.meta.range} rows={data.rows} format={rate} series={[{ label: 'Requests a minute', colour: 's1', value: rateOf }]} />
            <TrendChart title="Response time P95" range={data.meta.range} rows={data.rows} format={duration} series={[{ label: 'P95', colour: 's2', value: (p) => p.p95 }]} />
            <TrendChart title="CPU and memory" range={data.meta.range} rows={data.rows} max={1} format={(value) => percent(value, 0)} series={[{ label: 'CPU', colour: 's1', value: (p) => p.cpu }, { label: 'Memory', colour: 's2', value: (p) => p.memory }]} />
            <StackedChart title="Requests refused or failed" range={data.meta.range} rows={data.rows} format={count} series={[{ label: '4xx', colour: 's4', value: (p) => p.s4 }, { label: '5xx', colour: 'red', value: (p) => p.s5 }]} />
          </div>
        </>
      ) : null}
    </div>,
    document.body,
  );
}
