import 'server-only';

/**
 * Logs and traces, asked of Google when somebody looks. Nothing of them is stored here. A browser
 * sends fields; the query is put together in ../app/log-query, and every entry is redacted before it
 * leaves the server.
 */

import { MARK, type ErrorLine, type TraceLine } from '../app/lines';
import { filterOf, readSearch, windowOf, writeSearch, type LogSearch } from '../app/log-query';
import { moduleNames, moduleOf, pathsOf } from '../app/modules';
import { redactText, redactValue } from '../app/redact';
import { kindOf, pathOf, routeOf } from '../app/route-match';
import type { LogRow, LogsView, SavedSearch, TraceRow, TraceView, TracesView } from '../app/views';
import { MONITORING_COLLECTIONS as C } from '../collections';
import type { MonitoringSettings } from '../settings';
import { HOUR_MS } from '../time';
import { REQUEST_LOG, iso, milliseconds, traceIdOf } from './app-collector';
import { ShortCache } from './cache';
import { asGoogleError, providers, type LogEntry } from './google';
import { knownRoutes } from './known-routes';
import { db, loadSettings, projectsOf, readResources } from './store';

const PAGE = 50;
export const EXPORT_MOST = 1000;
/** Cloud Logging answers sixty lists a minute for the whole project; the same question is asked once. */
const answers = new ShortCache<{ entries: LogEntry[]; next: string | null }>(10_000, 60);
export const forgetLogs = (): void => answers.clear();

/** A problem the person can do something about. */
export class SearchError extends Error {}

const ask = (project: string, filter: string, size: number, page: string | undefined, now: number) =>
  answers.get(JSON.stringify([project, filter, size, page ?? '', page ? 0 : Math.floor(now / 10_000)]), () => providers().logs.entries(project, { filter, newestFirst: true, size, ...(page ? { page } : {}) }));

const console_ = (project: string, filter: string, at?: string): string => `https://console.cloud.google.com/logs/query;query=${encodeURIComponent(filter)}${at ? `;cursorTimestamp=${encodeURIComponent(at)}` : ''}?project=${encodeURIComponent(project)}`;

const LOG_NAMES: Array<[RegExp, string]> = [
  [/requests$/, 'Request'],
  [/(?:stdout|stderr)$/, 'Application'],
  [/varlog%2Fsystem$/, 'Infrastructure'],
  [/cloudaudit/, 'Cloud audit'],
  [/cloudscheduler/, 'Scheduler'],
  [/cloudbuild/, 'Deployment'],
];
/** An address without its query, its escapes undone, so that what must not be shown can be seen for what it is. */
const plainUrl = (url: string): string => `${/^[a-z]+:\/\/[^/?#]*/i.exec(url)?.[0] ?? ''}${pathOf(url)}${url.includes('?') ? '?…' : ''}`;
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** An entry as it may be seen: the line first, the whole of it redacted under it. */
export function logRow(entry: LogEntry, project: string, sensitive: boolean): LogRow {
  const http = entry.httpRequest;
  const line = entry.jsonPayload;
  const proto = entry.protoPayload as { methodName?: unknown; serviceName?: unknown; status?: { message?: unknown } } | undefined;
  const route = http?.requestUrl ? (kindOf(http.requestUrl) === 'asset' ? pathOf(http.requestUrl) : routeOf(http.requestUrl, knownRoutes())) : text(line?.route) || null;
  const said = http?.requestUrl
    ? `${http.requestMethod ?? ''} ${pathOf(http.requestUrl)}`
    : (entry.textPayload ?? (text(line?.message) || [proto?.serviceName, proto?.methodName, proto?.status?.message].map(text).filter(Boolean).join(' ') || (line ? JSON.stringify(redactValue(line, { sensitive })) : '')));
  const clean = redactValue({ ...entry, ...(http ? { httpRequest: { ...http, ...(http.requestUrl ? { requestUrl: plainUrl(http.requestUrl) } : {}), ...(http.referer ? { referer: plainUrl(http.referer) } : {}) } } : {}) }, { sensitive });
  return {
    id: `${entry.timestamp ?? ''}|${entry.insertId ?? ''}`,
    at: Date.parse(entry.timestamp ?? '') || 0,
    severity: entry.severity ?? 'DEFAULT',
    kind: LOG_NAMES.find(([pattern]) => pattern.test(entry.logName ?? ''))?.[1] ?? 'Other',
    text: redactText(said, { sensitive, max: 600 }).trim() || '(empty)',
    service: entry.resource?.labels?.service_name ?? null,
    version: entry.resource?.labels?.revision_name ?? null,
    method: http?.requestMethod ?? null,
    route,
    module: route && route.startsWith('/') ? moduleOf(route) : null,
    status: http?.status ?? null,
    ms: milliseconds(http?.latency),
    trace: traceIdOf(entry),
    detail: clean,
    link: entry.insertId && entry.timestamp ? console_(project, `insertId=${JSON.stringify(entry.insertId)}`, entry.timestamp) : null,
  };
}

async function projectFor(settings: MonitoringSettings, asked: string | null): Promise<string> {
  const projects = projectsOf(settings);
  const project = projects.find((item) => item.id === asked) ?? projects[0];
  if (!project) throw new SearchError('No Google Cloud project is set up. Add one in Settings.');
  return project.id;
}

interface Question {
  project: string;
  search: LogSearch;
  window: { from: number; to: number };
  filter: string;
  settings: MonitoringSettings;
}
async function question(query: URLSearchParams, now: number): Promise<Question> {
  const search = readSearch(query);
  if (typeof search === 'string') throw new SearchError(search);
  const window = windowOf(search, now);
  if (typeof window === 'string') throw new SearchError(window);
  const settings = await loadSettings();
  const project = await projectFor(settings, query.get('project'));
  return { project, search, window, filter: filterOf(project, search, window, search.module ? pathsOf(search.module) : []), settings };
}

/** Google's own mark of where the last page ended. It is only ever handed back to Google. */
const pageOf = (query: URLSearchParams): string | undefined => {
  const page = query.get('page') ?? '';
  if (!page) return undefined;
  if (!/^[\w+/=.:-]{1,2000}$/.test(page)) throw new SearchError('This page of the log is not known. Search again.');
  return page;
};
/** The end of the period is held while pages are turned, or each page would be of another period. */
const held = (query: URLSearchParams, now: number): number => {
  const at = Number(query.get('at'));
  return Number.isInteger(at) && at > now - 6 * HOUR_MS && at <= now ? at : now;
};

export async function logs(query: URLSearchParams, now: number, allowed: { reveal: boolean; sensitive: boolean; mayExport: boolean }): Promise<LogsView> {
  const page = pageOf(query);
  const at = page ? held(query, now) : now;
  const { project, window, filter, settings } = await question(query, at);
  const [answer, resources] = await Promise.all([ask(project, filter, PAGE, page, now), readResources(settings)]);
  return {
    rows: answer.entries.map((entry) => logRow(entry, project, allowed.reveal)),
    next: answer.next,
    ...window,
    now: at,
    sensitive: allowed.reveal,
    mayExport: allowed.mayExport,
    maySeeSensitive: allowed.sensitive,
    services: resources.filter((resource) => resource.kind === 'run' && resource.project === project).map(({ id, name }) => ({ id, name })),
    modules: moduleNames(),
    link: console_(project, filter),
  };
}

export async function exportLogs(query: URLSearchParams, now: number, reveal: boolean): Promise<{ rows: LogRow[]; more: boolean; search: string }> {
  const { project, filter, search } = await question(query, now);
  const { entries, next } = await providers().logs.entries(project, { filter, newestFirst: true, size: EXPORT_MOST });
  return { rows: entries.map((entry) => logRow(entry, project, reveal)), more: next !== null, search: writeSearch(search) };
}

/* ── saved searches: each person's own ───────────────────────────────────────────────────────── */

const SEARCHES_MOST = 30;
const searchesRef = (userId: string) => db().collection(C.searches).doc(userId.replace(/\//g, '_'));
export const savedSearches = async (userId: string): Promise<SavedSearch[]> => ((await searchesRef(userId).get()).data()?.searches as SavedSearch[] | undefined) ?? [];

export async function saveSearch(userId: string, input: unknown, now: number): Promise<SavedSearch[]> {
  const { name, search, remove } = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  return db().runTransaction(async (transaction) => {
    const ref = searchesRef(userId);
    const list = ((await transaction.get(ref)).data()?.searches as SavedSearch[] | undefined) ?? [];
    let next: SavedSearch[];
    if (typeof remove === 'string') next = list.filter((item) => item.id !== remove);
    else {
      const title = typeof name === 'string' ? name.trim() : '';
      if (!title || title.length > 60) throw new SearchError('Give the search a name of up to 60 characters.');
      const read = readSearch(new URLSearchParams(typeof search === 'string' ? search.slice(0, 2000) : ''));
      if (typeof read === 'string') throw new SearchError(read);
      const others = list.filter((item) => item.name.toLowerCase() !== title.toLowerCase());
      if (others.length >= SEARCHES_MOST) throw new SearchError(`Up to ${SEARCHES_MOST} searches can be saved. Remove one first.`);
      next = [...others, { id: `s${now.toString(36)}`, name: title, search: writeSearch(read) }].sort((a, b) => a.name.localeCompare(b.name));
    }
    transaction.set(ref, { userId, searches: next, updatedAt: now });
    return next;
  });
}

/* ── traces ──────────────────────────────────────────────────────────────────────────────────── */

const TRACE = /^[0-9a-f]{32}$/;
const requestRow = (entry: LogEntry): TraceRow | null => {
  const trace = traceIdOf(entry);
  const http = entry.httpRequest;
  if (!trace || !http?.requestUrl || kindOf(http.requestUrl) === 'asset') return null;
  const route = routeOf(http.requestUrl, knownRoutes());
  return { trace, at: Date.parse(entry.timestamp ?? '') || 0, method: http.requestMethod ?? 'GET', route, module: moduleOf(route), status: http.status ?? 0, ms: milliseconds(http.latency), version: entry.resource?.labels?.revision_name ?? null };
};

/** Slow requests of a period, newest first. */
export async function traces(query: URLSearchParams, now: number): Promise<TracesView> {
  const page = pageOf(query);
  const at = page ? held(query, now) : now;
  // Only what is a request has a trace of its own.
  const asked = new URLSearchParams(query);
  asked.set('kind', 'requests');
  const { project, window, filter, settings } = await question(asked, at);
  const typed = query.get('slow');
  const slowMs = typed === null || typed === '' ? settings.telemetry.slowMs : Number(typed);
  if (!Number.isFinite(slowMs) || slowMs < 0 || slowMs > 600_000) throw new SearchError('Enter 0 to 600,000 ms.');
  const { entries, next } = await ask(project, `${filter} AND NOT httpRequest.requestUrl:"/_next/" AND httpRequest.latency>="${slowMs / 1000}s"`, PAGE, page, now);
  return { rows: entries.map(requestRow).filter((row) => row !== null), next, now: at, ...window, slowMs, modules: moduleNames() };
}

/** The time at least one of these was running: two calls at once are not added up. */
export function covered(parts: ReadonlyArray<{ at: number; ms: number }>): number {
  let total = 0;
  let end = -Infinity;
  for (const { at, ms } of [...parts].sort((a, b) => a.at - b.at)) {
    total += Math.max(0, at + ms - Math.max(at, end));
    end = Math.max(end, at + ms);
  }
  return total;
}

export async function traceDetail(query: URLSearchParams, now: number, reveal: boolean): Promise<TraceView | null> {
  const trace = (query.get('trace') ?? '').toLowerCase();
  if (!TRACE.test(trace)) throw new SearchError('Check the trace: 32 digits and letters a to f.');
  const settings = await loadSettings();
  const project = await projectFor(settings, query.get('project'));
  const filter = `trace="projects/${project}/traces/${trace}" AND timestamp>="${iso(now - 30 * 24 * HOUR_MS)}"`;
  const [{ entries }, google] = await Promise.all([
    ask(project, filter, 100, undefined, now),
    providers().traces.spans(project, trace).then((spans) => ({ spans, problem: null as string | null }), (error: unknown) => ({ spans: null, problem: asGoogleError(error).message })),
  ]);
  if (!entries.length && !google.spans?.length) return null;
  const own = entries.find((entry) => entry.jsonPayload?.[MARK] === 'trace')?.jsonPayload as TraceLine | undefined;
  const request = entries.filter((entry) => entry.logName === REQUEST_LOG(project)).map(requestRow).find((row) => row !== null) ?? null;
  const whole = own?.ms ?? null;
  // Google counts from when the request reached it: a server that had to start first is in its time and not in the app's.
  const before = own && request?.ms != null ? Math.max(0, request.ms - own.ms) : 0;
  const of = (type: 'database' | 'service') => covered((own?.parts ?? []).filter((part) => part.type === type));
  const split = own && whole !== null ? { before, database: of('database'), services: of('service'), own: Math.max(0, whole - covered(own.parts)) } : null;
  const longest = own?.parts.reduce<TraceLine['parts'][number] | null>((top, part) => (part.ms > (top?.ms ?? 0) ? part : top), null) ?? null;
  const first = google.spans?.length ? Math.min(...google.spans.map((span) => span.from)) : 0;
  return {
    trace,
    request,
    parts: own?.parts ?? null,
    more: own?.more ?? 0,
    split,
    // Only what took a third of the time or more is worth pointing at.
    bottleneck: !split || !whole ? null : before >= whole ? 'before' : longest && longest.ms >= whole / 3 ? longest.name : split.own >= whole / 2 ? 'own' : null,
    spans: google.spans?.map((span) => ({ name: redactText(span.name, { max: 200 }), at: span.from - first, ms: span.to - span.from })).sort((a, b) => a.at - b.at) ?? null,
    spansProblem: google.problem,
    logs: entries.filter((entry) => entry.jsonPayload?.[MARK] !== 'trace').map((entry) => logRow(entry, project, reveal)).sort((a, b) => a.at - b.at),
    errors: entries.flatMap((entry) => {
      const line = entry.jsonPayload as unknown as ErrorLine | undefined;
      const { service_name: name, location } = entry.resource?.labels ?? {};
      return line?.selMonitoring === 'error' && name && location ? [{ id: `${project}~run~${location}~${name}~${line.fingerprint}`, type: line.type, text: redactText(line.text, { max: 300 }) }] : [];
    }).filter((error, i, list) => list.findIndex((item) => item.id === error.id) === i),
    link: `https://console.cloud.google.com/traces/explorer;traceId=${trace}?project=${encodeURIComponent(project)}`,
  };
}
