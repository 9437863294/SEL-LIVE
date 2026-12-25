'use client';

/**
 * What every screen of Server Monitoring starts with: the app's header with the range, the service
 * and the refresh; a line saying how fresh and how complete the figures are; and the states a screen
 * can be in — loading, failed, not connected.
 */

import Link from 'next/link';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { RefreshCw, TimerReset, type LucideIcon } from 'lucide-react';

import { EmptyState, ErrorNotice } from '@/components/application-update-status/ui';
import { InfoTip } from '@/components/shared/info-tip';
import { PageHeader, type HeaderCrumb } from '@/components/shared/page-header';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { ago, fullDay, moment, percent } from '@/lib/server-monitoring/format';
import { MONITORING_MODULE, MONITORING_ROOT } from '@/lib/server-monitoring/permissions';
import { MAX_RANGE_DAYS, RANGE_OPTIONS, parseIst, toIstInput, type RangePreset } from '@/lib/server-monitoring/time';
import type { LiveState, Meta } from '@/lib/server-monitoring/types';
import { cn } from '@/lib/utils';

import { useMonitoring, useMonitoringRights, useViewState, type ViewState } from './api';

const ROOT_CRUMB: HeaderCrumb = { label: MONITORING_MODULE, href: MONITORING_ROOT };

export function MonitoringHeader({ title, icon, crumbs = [], backFallback = MONITORING_ROOT, actions }: { title: string; icon: LucideIcon; crumbs?: HeaderCrumb[]; backFallback?: string; actions?: ReactNode }) {
  const back = useBackNavigation(backFallback);
  return <PageHeader icon={icon} title={title} breadcrumbs={[ROOT_CRUMB, ...crumbs]} backHref={back.href} backLabel={back.label} onBackClick={back.onClick} actions={actions} />;
}

/** The start and end of a custom range, applied together: half a change is no range. */
function CustomRange({ view }: { view: ViewState }) {
  const [now] = useState(() => Date.now());
  const [from, setFrom] = useState(view.from || toIstInput(now - 24 * 3_600_000));
  const [to, setTo] = useState(view.to || toIstInput(now));
  const [start, end] = [parseIst(from), parseIst(to)];
  const problem = start === null || end === null ? 'Enter both times.' : start >= end ? 'The end must be after the start.' : end - start > MAX_RANGE_DAYS * 86_400_000 ? `Choose ${MAX_RANGE_DAYS} days or fewer.` : null;
  return (
    <form
      className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto"
      onSubmit={(event) => {
        event.preventDefault();
        if (!problem) view.change({ range: 'custom', from, to });
      }}
    >
      <Input type="datetime-local" aria-label="From (India time)" className="h-9 min-w-0 flex-1 sm:w-[12.5rem] sm:flex-none" value={from} max={to} onChange={(event) => setFrom(event.target.value)} />
      <Input type="datetime-local" aria-label="To (India time)" className="h-9 min-w-0 flex-1 sm:w-[12.5rem] sm:flex-none" value={to} min={from} onChange={(event) => setTo(event.target.value)} />
      <Button type="submit" size="sm" className="h-9" disabled={problem !== null || (from === view.from && to === view.to)}>
        Apply
      </Button>
      {problem ? (
        <p className="w-full text-xs text-red-700" role="alert">
          {problem}
        </p>
      ) : null}
    </form>
  );
}

/** A custom range starts as the period on screen, so the dates shown are always those of the figures. */
const startOfCustom = (meta: Meta | null) => ({ from: toIstInput(meta?.range.from ?? Date.now() - 24 * 3_600_000), to: toIstInput(meta?.range.to ?? Date.now()) });

export function PeriodControls({ view, meta, loading, reload, pickPeriod = true, periods, pickService, refreshes = true, more }: { view: ViewState; meta: Meta | null; loading: boolean; reload: () => void; /** Off where the screen shows everything there is. */ pickPeriod?: boolean; /** Only these, where others would say nothing. */ periods?: readonly RangePreset[]; pickService: boolean; /** Off where nothing is asked again by itself. */ refreshes?: boolean; more?: ReactNode }) {
  const services = meta?.services ?? [];
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full">
      {pickPeriod ? (
        <Select value={view.range} onValueChange={(value) => view.change({ range: value as RangePreset, ...(value === 'custom' ? startOfCustom(meta) : { from: null, to: null }) })}>
          <SelectTrigger aria-label="Period" className="h-9 min-w-0 text-left max-sm:flex-1 sm:w-[10.5rem]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-[27rem]">
            {RANGE_OPTIONS.filter((option) => !periods || periods.includes(option.value)).map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      {pickService && services.length > 1 ? (
        <Select value={view.service || meta?.service || undefined} onValueChange={(value) => view.change({ service: value })}>
          <SelectTrigger aria-label="Service" className="h-9 min-w-0 text-left max-sm:flex-1 sm:w-[14rem]">
            <span className="truncate">
              <SelectValue placeholder="Service" />
            </span>
          </SelectTrigger>
          <SelectContent>
            {services.map((service) => (
              <SelectItem key={service.id} value={service.id}>
                {service.name} · {service.region} · {service.environment}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      {more}
      {refreshes ? (
        <Button type="button" variant={view.auto ? 'default' : 'outline'} size="sm" className="h-9 max-sm:w-9 max-sm:px-0" aria-pressed={view.auto} aria-label="Auto refresh" title={meta ? `Auto refresh, every ${meta.refreshSeconds} seconds` : 'Auto refresh'} onClick={() => view.change({ auto: view.auto ? null : '1' })}>
          <TimerReset className="h-4 w-4 sm:mr-1.5" aria-hidden="true" />
          <span className="max-sm:sr-only">Auto</span>
        </Button>
      ) : null}
      <Button type="button" variant="outline" size="sm" className="h-9 w-9 px-0" aria-label="Refresh now" title="Refresh now" onClick={reload} disabled={loading}>
        <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} aria-hidden="true" />
      </Button>
      {pickPeriod && view.range === 'custom' ? <CustomRange key={`${view.from}|${view.to}`} view={view} /> : null}
    </div>
  );
}

const LIVE: Record<LiveState, { tone: StatusTone; label: string }> = {
  ok: { tone: 'success', label: 'Live' },
  partial: { tone: 'warning', label: 'Partly live' },
  off: { tone: 'neutral', label: 'Not connected' },
  error: { tone: 'danger', label: 'Google Cloud unavailable' },
};

/** The clock, moving: read after the first paint and every half minute. */
function useNow(start: number): number {
  const [now, setNow] = useState(start);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(now, start);
}

function Freshness({ meta }: { meta: Meta }) {
  const now = useNow(meta.now);
  const live = LIVE[meta.live.state];
  const problem = meta.live.state !== 'ok' && meta.live.state !== 'off' ? meta.live.message : null;
  // The same trouble is said once.
  const collection = meta.collectionError === problem ? null : meta.collectionError;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <StatusBadge tone={live.tone} dot>
          {live.label}
        </StatusBadge>
        <span>Updated {ago(meta.now, now)}</span>
        <span title={meta.lastCollectedAt ? moment(meta.lastCollectedAt) : undefined}>{meta.lastCollectedAt ? `Collected ${ago(meta.lastCollectedAt, now)}` : 'Nothing collected yet'}</span>
        {meta.dataFrom ? <span>History since {fullDay(meta.dataFrom)}</span> : null}
        {meta.completeness !== null ? <span>{percent(meta.completeness, 0)} complete</span> : null}
        <InfoTip label="About these figures">
          <p>From Google Cloud, about four minutes behind at most. Past hours are stored once an hour; the last ones come straight from Google.</p>
          <p className="mt-2">Times are India Standard Time. P95 and P99 are estimates within the width of one of Google’s buckets.</p>
          <p className="mt-2">Complete is the share of hours with figures, of those in the period since the history starts.</p>
          {meta.live.state === 'ok' && meta.live.message ? <p className="mt-2 break-words">{meta.live.message}</p> : null}
        </InfoTip>
      </div>
      {problem ? <Notice tone="red">{problem} Stored hours are still shown.</Notice> : null}
      {meta.stale ? <Notice tone="amber">No hourly collection was complete since {moment(meta.lastCollectedAt)}. {collection ?? ''}</Notice> : collection ? <Notice tone="amber">The last collection was not complete: {collection}</Notice> : null}
      {'cut' in meta && meta.cut ? <Notice tone="amber">The hours not stored yet hold more requests than can be read at once, so the newest are missing here until they are stored.</Notice> : null}
      {meta.backfilling ? <Notice tone="blue">Earlier days are still being collected, so long periods are not complete yet.</Notice> : null}
    </div>
  );
}

export function Notice({ tone, children }: { tone: 'red' | 'amber' | 'blue'; children: ReactNode }) {
  const look = { red: 'border-red-200 bg-red-50 text-red-800', amber: 'border-amber-200 bg-amber-50 text-amber-800', blue: 'border-blue-200 bg-blue-50 text-blue-800' }[tone];
  return (
    <p className={cn('rounded-md border px-3 py-2 text-xs font-medium', look)} role="status">
      {children}
    </p>
  );
}

function NotConnected({ meta }: { meta: Meta }) {
  const { rights } = useMonitoringRights();
  return (
    <EmptyState title={meta.live.state === 'off' ? 'Not connected to Google Cloud' : 'Google Cloud could not be read'}>
      <span className="flex flex-col items-center gap-2">
        <span>{meta.live.message ?? 'No figures can be read yet.'}</span>
        {rights.settingsView ? (
          <Link href={`${MONITORING_ROOT}/settings`} className="font-semibold text-primary underline-offset-2 hover:underline">
            Check the connection in Settings
          </Link>
        ) : (
          <span>Ask an administrator to check the connection in Settings.</span>
        )}
      </span>
    </EmptyState>
  );
}

export function Waiting() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-16 rounded-xl" />
      <Skeleton className="h-16 rounded-xl" />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Skeleton className="h-64 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    </div>
  );
}

interface ScreenProps<T> {
  /** The API section. */
  section: string;
  title: string;
  icon: LucideIcon;
  crumbs?: HeaderCrumb[];
  backFallback?: string;
  /** Extra parameters of the request. */
  extra?: string;
  pickPeriod?: boolean;
  /** The periods there are here. Any other in the address is taken as the first. */
  periods?: readonly RangePreset[];
  /** Off where the screen is not about one service. */
  pickService?: boolean;
  /** More controls beside the period. */
  actions?: ReactNode;
  /** No refresh by itself while this is on: names are on screen, and every look at them is audited. */
  still?: boolean;
  children: (data: T) => ReactNode;
}

function ScreenBody<T extends { meta: Meta }>({ section, title, icon, crumbs, backFallback, extra, pickPeriod = true, periods, pickService = true, actions, still = false, children }: ScreenProps<T>) {
  const asked = useViewState();
  const view = periods && !periods.includes(asked.range) ? { ...asked, range: periods[0], query: new URLSearchParams({ range: periods[0], ...(asked.service ? { service: asked.service } : {}) }).toString() } : asked;
  const [every, setEvery] = useState(60);
  const { data, error, loading, reload } = useMonitoring<T>(`${section}?${view.query}${extra ? `&${extra}` : ''}`, view.auto && !still ? every : null);
  // A failed answer must not take the pickers away with it.
  const [meta, setMeta] = useState<Meta | null>(null);
  if (data && data.meta !== meta) setMeta(data.meta);
  const seconds = data?.meta.refreshSeconds;
  if (seconds && seconds !== every) setEvery(seconds);
  const nothing = data !== null && (data.meta.live.state === 'off' || data.meta.live.state === 'error') && data.meta.dataFrom === null;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <MonitoringHeader title={title} icon={icon} crumbs={crumbs} backFallback={backFallback} actions={<PeriodControls view={view} meta={data?.meta ?? meta} loading={loading} reload={reload} pickPeriod={pickPeriod} periods={periods} pickService={pickService} more={actions} />} />
      {error ? <ErrorNotice message={error} onRetry={reload} /> : null}
      {!data ? (
        error ? null : <Waiting />
      ) : nothing ? (
        <NotConnected meta={data.meta} />
      ) : (
        <>
          <Freshness meta={data.meta} />
          <div className={cn('flex min-w-0 flex-col gap-4 transition-opacity', loading && 'opacity-70')}>{children(data)}</div>
        </>
      )}
    </div>
  );
}

/** `useSearchParams` needs a Suspense boundary above it. */
export function MonitoringScreen<T extends { meta: Meta }>(props: ScreenProps<T>) {
  return (
    <Suspense fallback={<Waiting />}>
      <ScreenBody {...props} />
    </Suspense>
  );
}
