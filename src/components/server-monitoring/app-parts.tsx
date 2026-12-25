'use client';

/** What the screens about the app itself share: figures of requests, and lists of routes and errors. */

import { useMemo, useState, type ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';

import { EmptyState, SectionTitle } from '@/components/application-update-status/ui';
import { ClampedText } from '@/components/shared/clamped-text';
import { CellLink, DataList, type ListColumn } from '@/components/shared/data-list';
import { FilterBar } from '@/components/shared/filter-bar';
import { Pager } from '@/components/shared/pager';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { change } from '@/lib/server-monitoring/aggregate';
import { ERROR_STATUSES, SEVERITIES, type ErrorStatus, type Severity } from '@/lib/server-monitoring/app/errors';
import { KIND_LABELS } from '@/lib/server-monitoring/app/route-match';
import type { Compared, ErrorSummary, RequestPoint, Requests, RouteRow } from '@/lib/server-monitoring/app/views';
import { bytes, count, duration, moment, percent, versus } from '@/lib/server-monitoring/format';
import { MONITORING_ROOT } from '@/lib/server-monitoring/permissions';
import type { TimeRange } from '@/lib/server-monitoring/time';

import { useMonitoringRights, useViewState } from './api';
import { StackedChart, TrendChart } from './charts';
import { against } from './dashboard';
import { Figure, FigureStrip } from './figures';

export const LINK = 'font-semibold text-primary underline-offset-2 hover:underline';
const ALL = '__all';
export const SEVERITY_TONE: Record<Severity, StatusTone> = { critical: 'danger', error: 'danger', warning: 'warning' };
export const ERROR_TONE: Record<ErrorStatus, StatusTone> = { open: 'danger', resolved: 'success', ignored: 'neutral' };

/** A choice among names, with "all of them" first. */
export function Pick({ id, label, value, onChange, options, all, disabled = false, className = 'sm:w-[11rem]' }: { id?: string; label: string; value: string; onChange: (value: string) => void; options: ReadonlyArray<{ value: string; label: string }>; all?: string; disabled?: boolean; className?: string }) {
  return (
    <Select disabled={disabled} value={value || ALL} onValueChange={(next) => onChange(next === ALL ? '' : next)}>
      <SelectTrigger id={id} aria-label={label} className={`h-9 min-w-0 text-left ${className}`}>
        <span className="truncate">
          <SelectValue />
        </span>
      </SelectTrigger>
      <SelectContent>
        {all ? <SelectItem value={ALL}>{all}</SelectItem> : null}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
export const named = (names: readonly string[]) => names.map((name) => ({ value: name, label: name }));

/** Shows what is masked. In the header, so that it can be turned off again whatever came back. */
export const Identities = ({ on, onChange, what = 'Show IP addresses and user IDs' }: { on: boolean; onChange: (on: boolean) => void; what?: string }) => (
  <Button type="button" size="sm" variant={on ? 'default' : 'outline'} className="h-9 max-sm:w-9 max-sm:px-0" aria-pressed={on} aria-label={what} title={`${what}. Each look is written to the audit trail.`} onClick={() => onChange(!on)}>
    {on ? <EyeOff className="h-4 w-4 sm:mr-1.5" /> : <Eye className="h-4 w-4 sm:mr-1.5" />}
    <span className="max-sm:sr-only">Identities</span>
  </Button>
);

/** A list searched, put in order and turned page by page in the browser. */
export function ListView<T extends { id: string }>({ rows, columns, textOf, orders, search, filters, activeCount = 0, onClear, empty, cardHref }: { rows: readonly T[]; columns: Array<ListColumn<T>>; textOf: (row: T) => string; orders?: ReadonlyArray<{ value: string; label: string; by: (row: T) => number }>; search: string; filters?: ReactNode; activeCount?: number; onClear?: () => void; empty: string; cardHref?: (row: T) => string }) {
  const [words, setWords] = useState('');
  const [order, setOrder] = useState(orders?.[0]?.value ?? '');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const shown = useMemo(() => {
    const wanted = words.trim().toLowerCase();
    const list = wanted ? rows.filter((row) => textOf(row).toLowerCase().includes(wanted)) : [...rows];
    const by = orders?.find((item) => item.value === order)?.by;
    return by ? list.sort((a, b) => by(b) - by(a)) : list;
    // `textOf` and `orders` are written in place by the callers and do not change what they do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, words, order]);
  const pages = Math.max(1, Math.ceil(shown.length / size));
  const at = Math.min(page, pages);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <FilterBar
        search={{ value: words, onChange: (value) => { setWords(value); setPage(1); }, placeholder: search }}
        activeCount={activeCount}
        onClear={() => { setWords(''); onClear?.(); }}
      >
        {filters}
        {orders ? <Pick label="Order" value={order} onChange={setOrder} options={orders} /> : null}
      </FilterBar>
      <DataList rows={shown.slice((at - 1) * size, at * size)} columns={columns} dense cardHref={cardHref} empty={<EmptyState title={rows.length || activeCount ? 'Nothing matches' : empty} />} />
      {shown.length > 25 ? <Pager page={at} pages={pages} total={shown.length} pageSize={size} onPage={setPage} onPageSize={(next) => { setSize(next); setPage(1); }} /> : null}
    </div>
  );
}

/** "+12%", with its direction in words for whoever does not see the sign. */
export const Change = ({ value }: { value: number | null }) => <span className="tabular-nums">{value === null ? 'No data' : versus(value)}</span>;

/** An address of the app, whole, breaking where it must. */
export const Address = ({ children }: { children: string }) => <span className="whitespace-normal break-all">{children}</span>;

export function RequestFigures({ total, compared }: { total: Requests; compared: Compared | null }) {
  const change = (key: 'n' | 'avg' | 'p50' | 'p95' | 'p99') => against(compared?.same[key] ?? null, compared?.before[key] ?? null);
  return (
    <FigureStrip label="Requests in the period" columns={8}>
      <Figure label="Requests" value={count(total.n)} detail={change('n')} info="Against the period before, only whole hours are compared: not the one still running." />
      <Figure label="Average response time" value={duration(total.avg)} detail={change('avg')} />
      <Figure label="Response time P50" value={duration(total.p50)} detail={change('p50')} info="Half the requests were answered faster than this." />
      <Figure label="Response time P95" value={duration(total.p95)} detail={change('p95')} info="95 of 100 requests were answered faster than this. An estimate, within the width of the measured steps." />
      <Figure label="Response time P99" value={duration(total.p99)} detail={change('p99')} />
      <Figure label="Slowest" value={duration(total.max)} />
      <Figure label="Success rate" value={percent(total.success, 2)} detail={total.refused === null ? undefined : `${percent(total.refused, 2)} refused`} info="Answered with a 2xx or 3xx status. Refused is 4xx: not found, not signed in, not allowed." />
      <Figure label="Server errors" value={percent(total.failed, 2)} detail={total.n ? `${count(total.errors)} failed, ${count(total.timeouts)} timed out` : undefined} info="Answered with a 5xx status. A time-out is 504 or 408." />
    </FigureStrip>
  );
}

const when = (value: (point: RequestPoint) => number | null) => (point: RequestPoint) => (point.measured ? value(point) : null);
export function RequestCharts({ range, rows, previousRows }: { range: TimeRange; rows: readonly RequestPoint[]; previousRows: readonly RequestPoint[] }) {
  return (
    <>
      <TrendChart title="Response time" info="A gap is a stretch without requests." range={range} rows={rows} format={duration} series={[{ label: 'P50', colour: 's1', value: when((p) => p.p50) }, { label: 'P95', colour: 's2', value: when((p) => p.p95) }, { label: 'P99', colour: 's3', value: when((p) => p.p99) }]} />
      <TrendChart title="P95 against the period before" range={range} rows={rows} previousRows={previousRows} format={duration} series={[{ label: 'Period before', colour: 'grey', value: when((p) => p.p95), previous: true }, { label: 'This period', colour: 's2', value: when((p) => p.p95) }]} />
      <TrendChart title="Requests" range={range} rows={rows} previousRows={previousRows} format={count} series={[{ label: 'Period before', colour: 'grey', value: when((p) => p.n), previous: true }, { label: 'This period', colour: 's1', value: when((p) => p.n) }]} />
      <StackedChart title="Server errors" info="Requests answered with a 5xx status." range={range} rows={rows} format={count} series={[{ label: 'Server errors', colour: 'red', value: when((p) => p.errors) }]} />
    </>
  );
}

export function useRouteHref() {
  const view = useViewState();
  return (key: string) => view.href(`${MONITORING_ROOT}/performance`, { route: key });
}

const ROUTE_ORDERS = [
  { value: 'n', label: 'Most requests', by: (row: RouteRow) => row.n },
  { value: 'p95', label: 'Slowest', by: (row: RouteRow) => row.p95 ?? 0 },
  { value: 'errors', label: 'Most failures', by: (row: RouteRow) => row.errors * 1e6 + (row.failed ?? 0) },
  { value: 'change', label: 'Slowed down most', by: (row: RouteRow) => row.p95Change ?? -1 },
];

export function Routes({ rows, withModule = true, filters, activeCount, onClear }: { rows: readonly RouteRow[]; withModule?: boolean; filters?: ReactNode; activeCount?: number; onClear?: () => void }) {
  const href = useRouteHref();
  const { rights } = useMonitoringRights();
  const list = useMemo(() => rows.map((row) => ({ ...row, id: row.key })), [rows]);
  const columns: Array<ListColumn<RouteRow & { id: string }>> = [
    { header: 'Route', mobile: 'title', cell: (row) => (rights.performance ? <CellLink href={href(row.key)} className={LINK}><Address>{row.route}</Address></CellLink> : <span className="font-medium"><Address>{row.route}</Address></span>) },
    { header: 'Method', cell: (row) => row.method },
    { header: 'Kind', className: 'hidden 2xl:table-cell', mobile: 'omit', cell: (row) => KIND_LABELS[row.kind] },
    ...(withModule ? [{ header: 'Module', cell: (row: RouteRow) => row.module || 'Several' }] : []),
    { header: 'Requests', align: 'right', mobile: 'aside', cell: (row) => count(row.n) },
    { header: 'Average', align: 'right', className: 'hidden 2xl:table-cell', mobile: 'omit', cell: (row) => duration(row.avg) },
    { header: 'P50', align: 'right', className: 'hidden 2xl:table-cell', mobile: 'omit', cell: (row) => duration(row.p50) },
    { header: 'P95', align: 'right', cell: (row) => <span className="whitespace-nowrap">{duration(row.p95)}</span> },
    { header: 'P95 change', align: 'right', cell: (row) => <Change value={row.p95Change} /> },
    { header: 'Slowest', align: 'right', cell: (row) => <span className="whitespace-nowrap">{duration(row.max)}</span> },
    { header: 'Failed', align: 'right', cell: (row) => percent(row.failed, 2) },
    { header: 'Timed out', align: 'right', className: 'hidden 2xl:table-cell', mobile: 'omit', cell: (row) => count(row.timeouts) },
    { header: 'Size', align: 'right', className: 'hidden 2xl:table-cell', mobile: 'omit', cell: (row) => <span className="whitespace-nowrap">{bytes(row.size)}</span> },
  ];
  return <ListView rows={list} columns={columns} textOf={(row) => `${row.route} ${row.module} ${row.method}`} orders={ROUTE_ORDERS} search="Search routes" filters={filters} activeCount={activeCount} onClear={onClear} empty="No request in this period" cardHref={rights.performance ? (row) => href(row.key) : undefined} />;
}

export function useErrorHref() {
  const view = useViewState();
  return (id: string) => view.href(`${MONITORING_ROOT}/errors`, { error: id });
}

/** Errors beside something else: the few that happened there. */
export function ErrorList({ rows, empty = 'No error in this period' }: { rows: readonly ErrorSummary[]; empty?: string }) {
  const href = useErrorHref();
  const columns: Array<ListColumn<ErrorSummary>> = [
    { header: 'Error', mobile: 'title', cell: (row) => <CellLink href={href(row.id)} className={LINK}><ClampedText lines={2} text={`${row.type}: ${row.text}`} /></CellLink> },
    { header: 'Severity', cell: (row) => <StatusBadge tone={SEVERITY_TONE[row.severity]}>{SEVERITIES[row.severity]}</StatusBadge> },
    { header: 'Status', mobile: 'aside', cell: (row) => <StatusBadge tone={ERROR_TONE[row.status]}>{ERROR_STATUSES[row.status]}</StatusBadge> },
    { header: 'Times', align: 'right', cell: (row) => count(row.n) },
    { header: 'Last seen', cell: (row) => <span className="whitespace-nowrap">{moment(row.lastSeen)}</span> },
  ];
  return <DataList rows={[...rows]} columns={columns} dense cardHref={(row) => href(row.id)} empty={<EmptyState title={empty} />} />;
}


/** A change that also tells of what was not there before: of nothing there is no per cent. */
export const moved = (now: number | null, before: number | null): string => (before === 0 && now !== null && now > 0 ? 'From 0' : versus(change(now, before)) || 'No data');

/** A title with what stands under it, a gap apart. */
export const Block = ({ title, info, actions, children }: { title: string; info?: ReactNode; actions?: ReactNode; children: ReactNode }) => (
  <section className="flex min-w-0 flex-col gap-2">
    <SectionTitle info={info} actions={actions}>
      {title}
    </SectionTitle>
    {children}
  </section>
);
export const Field = ({ label, id, children }: { label: string; id: string; children: ReactNode }) => (
  <div className="flex min-w-0 flex-col gap-1">
    <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
      {label}
    </label>
    {children}
  </div>
);
export const Nowrap = ({ children }: { children: ReactNode }) => <span className="whitespace-nowrap">{children}</span>;
