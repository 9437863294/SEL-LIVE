'use client';

/** Server Monitoring › Traces: slow requests, and where the time of one went. */

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ExternalLink, Loader2, RefreshCw, Waypoints } from 'lucide-react';

import { EmptyState, ErrorNotice, FactGrid, SectionTitle } from '@/components/application-update-status/ui';
import { CellLink, DataList, type ListColumn } from '@/components/shared/data-list';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { EMPTY_SEARCH, LOG_RANGES, readSearch, writeSearch } from '@/lib/server-monitoring/app/log-query';
import type { TraceRow, TraceView, TracesView } from '@/lib/server-monitoring/app/views';
import { count, duration, moment, percent } from '@/lib/server-monitoring/format';
import { MONITORING_ROOT } from '@/lib/server-monitoring/permissions';
import { toIstInput } from '@/lib/server-monitoring/time';

import { Address, Identities, LINK, Pick, named } from './app-parts';
import { monitoringGet, useMonitoring, useMonitoringRights, useViewState } from './api';
import { Figure, FigureStrip } from './figures';
import { LogList } from './log-list';
import { OpenIncident } from './incident-link';
import { MonitoringHeader, Notice, Waiting } from './screen';

const ROOT = `${MONITORING_ROOT}/traces`;
const answerTone = (status: number) => (status >= 500 ? 'danger' : status >= 400 ? 'warning' : 'success') as 'danger' | 'warning' | 'success';
const RANGES = Object.entries(LOG_RANGES).map(([value, label]) => ({ value, label }));

function SearchForm({ slowMs, modules }: { slowMs: number | null; modules: readonly string[] }) {
  const params = useSearchParams();
  const view = useViewState();
  const router = useRouter();
  const [draft, setDraft] = useState({ range: params.get('range') ?? '1h', from: params.get('from') ?? '', to: params.get('to') ?? '', route: params.get('route') ?? '', module: params.get('module') ?? '', status: params.get('status') ?? '', slow: params.get('slow') ?? '' });
  const [trace, setTrace] = useState('');
  const set = (key: keyof typeof draft, value: string) => setDraft((held) => ({ ...held, [key]: value }));
  const read = readSearch(new URLSearchParams({ range: draft.range, ...(draft.range === 'custom' ? { from: draft.from, to: draft.to } : {}), route: draft.route, module: draft.module, status: draft.status, trace: trace.trim().toLowerCase() }));
  const slow = draft.slow === '' ? null : Number(draft.slow);
  const setRange = (range: string) => setDraft((held) => ({ ...held, range, ...(range === 'custom' && !held.from ? { from: toIstInput(Date.now() - 3_600_000), to: toIstInput(Date.now()) } : {}) }));
  const problem = typeof read === 'string' ? read : slow !== null && !(slow >= 0 && slow <= 600_000) ? 'Check the time: 0 to 600,000 ms.' : null;
  return (
    <Card className="min-w-0">
      <CardContent className="p-3 sm:p-4">
        <form
          className="flex min-w-0 flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (problem || typeof read === 'string') return;
            if (read.trace) router.push(view.href(ROOT, { trace: read.trace }));
            else router.replace(`${ROOT}?${writeSearch(read)}${draft.slow === '' ? '' : `&slow=${slow}`}`, { scroll: false });
          }}
        >
          <div className="grid min-w-0 grid-cols-2 items-end gap-2 lg:grid-cols-3 xl:grid-cols-[repeat(6,minmax(0,1fr))_auto]">
            <Labelled label="Period" id="trace-range">
              <Pick id="trace-range" label="Period" value={draft.range} onChange={setRange} options={RANGES} className="w-full" />
            </Labelled>
            <Labelled label="Took at least (ms)" id="trace-slow">
              <Input id="trace-slow" type="number" min={0} inputMode="numeric" className="h-9" placeholder={slowMs === null ? '' : String(slowMs)} value={draft.slow} onChange={(event) => set('slow', event.target.value)} />
            </Labelled>
            <Labelled label="Module" id="trace-module">
              <Pick id="trace-module" label="Module" all="Any module" value={draft.module} onChange={(value) => set('module', value)} options={named(draft.module && !modules.includes(draft.module) ? [draft.module, ...modules] : modules)} className="w-full" />
            </Labelled>
            <Labelled label="Route" id="trace-route">
              <Input id="trace-route" className="h-9" placeholder="/expenses/[id]" value={draft.route} onChange={(event) => set('route', event.target.value)} />
            </Labelled>
            <Labelled label="Answer" id="trace-status">
              <Input id="trace-status" className="h-9" placeholder="404 or 5xx" value={draft.status} onChange={(event) => set('status', event.target.value)} />
            </Labelled>
            <Labelled label="Or a trace ID" id="trace-id">
              <Input id="trace-id" className="h-9" placeholder="32 digits and letters" value={trace} onChange={(event) => setTrace(event.target.value)} />
            </Labelled>
            <Button type="submit" size="sm" className="h-9" disabled={problem !== null}>
              Search
            </Button>
          </div>
          {draft.range === 'custom' ? (
            <div className="grid grid-cols-1 gap-2 sm:max-w-md sm:grid-cols-2">
              <Labelled label="From (India time)" id="trace-from">
                <Input id="trace-from" type="datetime-local" className="h-9" value={draft.from} max={draft.to} onChange={(event) => set('from', event.target.value)} />
              </Labelled>
              <Labelled label="To (India time)" id="trace-to">
                <Input id="trace-to" type="datetime-local" className="h-9" value={draft.to} min={draft.from} onChange={(event) => set('to', event.target.value)} />
              </Labelled>
            </div>
          ) : null}
          {problem ? (
            <p className="text-xs font-medium text-red-700" role="alert">
              {problem}
            </p>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}
const Labelled = ({ label, id, children }: { label: string; id: string; children: React.ReactNode }) => (
  <div className="flex min-w-0 flex-col gap-1">
    <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
      {label}
    </label>
    {children}
  </div>
);

const refresh = (reload: () => void, loading: boolean) => (
  <Button size="sm" variant="outline" className="h-9 w-9 px-0" aria-label="Refresh now" title="Refresh now" onClick={reload} disabled={loading}>
    <RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
  </Button>
);

function List() {
  const params = useSearchParams();
  const { toast } = useToast();
  const read = useMemo(() => readSearch(new URLSearchParams(params.toString())), [params]);
  const search = writeSearch(typeof read === 'string' ? EMPTY_SEARCH : read);
  const slow = params.get('slow') ?? '';
  const path = `traces?${search}${slow ? `&slow=${encodeURIComponent(slow)}` : ''}`;
  const { data, error, loading, reload } = useMonitoring<TracesView>(path);
  const [older, setOlder] = useState<{ of: TracesView | null; rows: TraceRow[]; next: string | null }>({ of: null, rows: [], next: null });
  const [busy, setBusy] = useState(false);
  const extra = older.of === data ? older : { rows: [], next: data?.next ?? null };
  const rows = [...(data?.rows ?? []), ...extra.rows];
  const loadMore = async () => {
    if (!data || !extra.next) return;
    setBusy(true);
    try {
      const view = await monitoringGet<TracesView>(`${path}&page=${encodeURIComponent(extra.next)}&at=${data.now}`);
      setOlder({ of: data, rows: [...extra.rows, ...view.rows], next: view.next });
    } catch (failure) {
      toast({ title: 'Could not load more', description: failure instanceof Error ? failure.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };
  // The search stays in the address, so that the way back leads to the same list.
  const href = (trace: string) => `${ROOT}?${new URLSearchParams({ ...Object.fromEntries(params), trace })}`;
  const columns: Array<ListColumn<TraceRow & { id: string }>> = [
    { header: 'Route', mobile: 'title', cell: (row) => <CellLink href={href(row.trace)} className={LINK}><Address>{row.route}</Address></CellLink> },
    { header: 'Method', cell: (row) => row.method },
    { header: 'Module', cell: (row) => row.module },
    { header: 'Time', cell: (row) => <span className="whitespace-nowrap">{moment(row.at)}</span> },
    { header: 'Answer', mobile: 'aside', cell: (row) => <StatusBadge tone={answerTone(row.status)}>{String(row.status || 'None')}</StatusBadge> },
    { header: 'Took', align: 'right', cell: (row) => <span className="whitespace-nowrap font-semibold">{duration(row.ms)}</span> },
    { header: 'Version', className: 'hidden 2xl:table-cell', mobile: 'omit', cell: (row) => <span className="break-all">{row.version ?? 'Not known'}</span> },
  ];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <MonitoringHeader title="Traces" icon={Waypoints} crumbs={[{ label: 'Traces' }]} actions={refresh(reload, loading)} />
      <SearchForm key={params.toString()} slowMs={data?.slowMs ?? null} modules={data?.modules ?? []} />
      {error ? <ErrorNotice message={error} onRetry={reload} /> : null}
      {!data ? (
        error ? null : <Waiting />
      ) : (
        <section className="flex min-w-0 flex-col gap-2" aria-busy={loading}>
          <SectionTitle info="One request each, newest first, from Google's log of requests. Without a time of your own, those slower than the time in Settings are shown.">{`Requests of ${duration(data.slowMs)} or more`}</SectionTitle>
          <DataList rows={rows.map((row, i) => ({ ...row, id: `${row.trace}-${i}` }))} columns={columns} dense cardHref={(row) => href(row.trace)} empty={<EmptyState title="No request took that long" />} />
          {extra.next ? (
            <Button size="sm" variant="outline" className="self-center" disabled={busy} onClick={() => void loadMore()}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              Load older requests
            </Button>
          ) : null}
        </section>
      )}
    </div>
  );
}

const COLOUR = { database: 'bg-blue-600', service: 'bg-orange-500', span: 'bg-slate-400', whole: 'bg-emerald-500' } as const;
interface Bar {
  name: string;
  at: number;
  ms: number;
  colour: keyof typeof COLOUR;
  failed?: boolean;
}
/** Bars on one scale: where each part began, and how long it took. */
function Timeline({ bars, whole }: { bars: readonly Bar[]; whole: number }) {
  const scale = Math.max(whole, 1, ...bars.map((bar) => bar.at + bar.ms));
  return (
    <ol className="flex min-w-0 flex-col gap-1.5">
      {bars.map((bar, i) => (
        <li key={i} className="grid min-w-0 grid-cols-1 items-center gap-x-3 gap-y-0.5 text-xs sm:grid-cols-[14rem_minmax(0,1fr)_7rem]">
          <span className="min-w-0 break-all font-medium text-foreground">
            {bar.name}
            {bar.failed ? <span className="ml-1.5 font-semibold text-red-700">Failed</span> : null}
          </span>
          <span className="relative h-3 min-w-0 rounded-full bg-muted" aria-hidden="true">
            <span className={`absolute inset-y-0 rounded-full ${COLOUR[bar.colour]}`} style={{ left: `${Math.min(99, (Math.max(0, bar.at) / scale) * 100)}%`, width: `max(3px, ${Math.min(100, (bar.ms / scale) * 100)}%)` }} />
          </span>
          <span className="tabular-nums text-muted-foreground sm:text-right">
            {duration(bar.ms)}
            <span className="sr-only">, from {duration(Math.max(0, bar.at))}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function Detail({ trace }: { trace: string }) {
  const { rights } = useMonitoringRights();
  const back = useViewState().without('trace');
  const [reveal, setReveal] = useState(false);
  const { data, error, loading, reload } = useMonitoring<TraceView>(`trace?trace=${trace}${reveal ? '&reveal=1' : ''}`);
  const whole = data?.request?.ms ?? (data?.split ? data.split.before + data.split.database + data.split.services + data.split.own : 0);
  const share = (ms: number) => (whole ? `${percent(ms / whole, 0)} of the time` : undefined);
  const before = data?.split?.before ?? 0;
  const bars: Bar[] = data?.parts ? [{ name: 'The whole request', at: 0, ms: whole, colour: 'whole' }, ...(before > 50 ? [{ name: 'Before the app had it', at: 0, ms: before, colour: 'span' } satisfies Bar] : []), ...data.parts.map((part): Bar => ({ name: part.type === 'database' ? `Database: ${part.name}` : part.name, at: before + part.at, ms: part.ms, colour: part.type, failed: !part.ok }))] : [];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <MonitoringHeader
        title={data?.request ? `${data.request.method} ${data.request.route}` : 'Trace'}
        icon={Waypoints}
        crumbs={[{ label: 'Traces', href: back }]}
        backFallback={back}
        actions={
          <div className="flex items-center gap-2">
            {rights.sensitive && rights.logs ? <Identities on={reveal} onChange={setReveal} /> : null}
            {refresh(reload, loading)}
          </div>
        }
      />
      {error ? <ErrorNotice message={error} onRetry={reload} /> : null}
      {!data ? (
        error ? null : <Waiting />
      ) : (
        <>
          <FigureStrip label="The request" columns={5}>
            <Figure label="Took" value={duration(data.request?.ms ?? (data.split ? whole : null))} detail={data.request ? moment(data.request.at) : undefined} />
            <Figure label="Before the app" value={data.split ? duration(data.split.before) : 'No data'} detail={data.split ? share(data.split.before) : undefined} info="From when Google Cloud had the request until the app began on it: waiting for a free server, or for a new one to start." />
            <Figure label="Database" value={data.split ? duration(data.split.database) : 'No data'} detail={data.split ? share(data.split.database) : undefined} info="While at least one database call was running." />
            <Figure label="Outside services" value={data.split ? duration(data.split.services) : 'No data'} detail={data.split ? share(data.split.services) : undefined} info="While at least one call to another service was running." />
            <Figure label="The app itself" value={data.split ? duration(data.split.own) : 'No data'} detail={data.split ? share(data.split.own) : undefined} info="The rest: the app's own work." />
          </FigureStrip>
          {data.bottleneck ? <Notice tone="amber">{data.bottleneck === 'before' ? 'Most of the time passed before the app had the request: no server was free, or a new one had to start.' : data.bottleneck === 'own' ? 'Most of the time went into the app itself, not into the database or another service.' : `Most time was spent waiting for ${data.bottleneck}.`}</Notice> : null}
          <Card className="min-w-0">
            <CardContent className="flex flex-col gap-4 p-4 sm:p-5">
              <SectionTitle
                actions={
                  <>
                    <OpenIncident title={data.request ? `${data.request.method} ${data.request.route}` : 'A request'} link={{ kind: 'traces', value: data.trace }} startedAt={data.request?.at} module={data.request?.module ?? undefined} />
                    {data.link ? (
                      <Button asChild size="sm" variant="outline">
                        <a href={data.link} target="_blank" rel="noopener noreferrer">
                          <ExternalLink className="mr-1.5 h-4 w-4" />
                          Google Cloud Trace
                        </a>
                      </Button>
                    ) : null}
                  </>
                }
              >
                Request
              </SectionTitle>
              <FactGrid facts={[['Trace ID', <Address key="trace">{data.trace}</Address>], ['Module', data.request?.module ?? 'Not known'], ['Answer', data.request ? String(data.request.status) : 'Not known'], ['Version', data.request?.version ? <Address key="version">{data.request.version}</Address> : 'Not known']]} />
              {data.errors.length ? (
                <ul className="flex flex-col gap-1 text-sm">
                  {data.errors.map((item) => (
                    <li key={item.id} className="min-w-0 break-words">
                      <Link href={`${MONITORING_ROOT}/errors?error=${encodeURIComponent(item.id)}`} className={LINK}>
                        {item.type}: {item.text}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </CardContent>
          </Card>
          <section className="flex min-w-0 flex-col gap-2">
            <SectionTitle info="From the app's own tracker, which keeps the timeline of slow and failed requests and of a sample of the others.">Timeline</SectionTitle>
            {bars.length ? (
              <div className="rounded-xl border bg-card p-4">
                <Timeline bars={bars} whole={whole} />
                {data.more ? <p className="mt-2 text-xs text-muted-foreground">And {count(data.more)} more calls, not listed.</p> : null}
              </div>
            ) : (
              <EmptyState title="No timeline was kept of this request" />
            )}
          </section>
          {data.spans?.length ? (
            <section className="flex min-w-0 flex-col gap-2">
              <SectionTitle info="What Google Cloud itself measured. It traces only some requests.">Google Cloud Trace</SectionTitle>
              <div className="rounded-xl border bg-card p-4">
                <Timeline bars={data.spans.map((span) => ({ ...span, colour: 'span' as const }))} whole={0} />
              </div>
            </section>
          ) : data.spansProblem ? (
            <Notice tone="amber">Google Cloud Trace could not be read: {data.spansProblem}</Notice>
          ) : null}
          {rights.logs ? (
            <section className="flex min-w-0 flex-col gap-2">
              <SectionTitle>Log of this request</SectionTitle>
              <LogList rows={data.logs} inTrace empty="Nothing else was logged" />
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

export default function TracesScreen() {
  const trace = (useSearchParams().get('trace') ?? '').toLowerCase();
  return trace ? <Detail key={trace} trace={encodeURIComponent(trace)} /> : <List />;
}
