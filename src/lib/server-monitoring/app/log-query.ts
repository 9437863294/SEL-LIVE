/**
 * Searches of the log. A browser sends fields, never a query: each is checked here, and the query
 * Google is asked is put together from what passed.
 */

import { HOUR_MS, DAY_MS, parseIst } from '../time.ts';
import { MARK } from './lines.ts';

export const LOG_KINDS = {
  all: 'All logs',
  requests: 'Requests',
  api: 'API requests',
  app: 'Application',
  jobs: 'Background jobs',
  scheduler: 'Scheduler',
  integrations: 'Integrations',
  database: 'Database',
  signin: 'Authentication',
  deployments: 'Deployments',
  system: 'Infrastructure',
  audit: 'Cloud audit',
} as const;
export type LogKind = keyof typeof LOG_KINDS;
export const SEVERITY_LEVELS = ['DEBUG', 'INFO', 'NOTICE', 'WARNING', 'ERROR', 'CRITICAL', 'ALERT', 'EMERGENCY'] as const;
export type LogSeverity = (typeof SEVERITY_LEVELS)[number];
export const LOG_RANGES = { '15m': 'Last 15 minutes', '1h': 'Last hour', '6h': 'Last 6 hours', '24h': 'Last 24 hours', '7d': 'Last 7 days', custom: 'Custom range' } as const;
export type LogRange = keyof typeof LOG_RANGES;
export const LOG_DAYS_MAX = 31;

export interface LogSearch {
  range: LogRange;
  from: string;
  to: string;
  kind: LogKind;
  severity: LogSeverity | '';
  service: string;
  revision: string;
  route: string;
  module: string;
  /** "404" or "5xx". */
  status: string;
  errorType: string;
  trace: string;
  request: string;
  text: string;
}
export const EMPTY_SEARCH: LogSearch = { range: '1h', from: '', to: '', kind: 'all', severity: '', service: '', revision: '', route: '', module: '', status: '', errorType: '', trace: '', request: '', text: '' };

const NAME = /^[a-z][a-z0-9-]{0,62}$/;
const CHECKS: Record<Exclude<keyof LogSearch, 'range' | 'kind' | 'severity'>, [RegExp, string]> = {
  from: [/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'the start'],
  to: [/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'the end'],
  service: [NAME, 'the service'],
  revision: [NAME, 'the revision'],
  route: [/^\/[^\s"\\?#]{0,200}$/, 'the route: it starts with / and has no query'],
  module: [/^[\w &,.()/-]{1,60}$/, 'the module'],
  status: [/^(?:[1-5]\d\d|[1-5]xx)$/, 'the status: 404, or 5xx for all of a kind'],
  errorType: [/^[\w .-]{1,80}$/, 'the error type'],
  trace: [/^[0-9a-f]{32}$/, 'the trace: 32 digits and letters a to f'],
  request: [/^[\w-]{1,100}$/, 'the request ID'],
  text: [/^[^\u0000-\u001f]{1,200}$/, 'the text: at most 200 characters'],
};
const FIELDS = Object.keys(EMPTY_SEARCH) as Array<keyof LogSearch>;

/** The search in an address, or what is wrong with it. Names it does not know are not looked at. */
export function readSearch(query: URLSearchParams): LogSearch | string {
  const out = { ...EMPTY_SEARCH } as Record<keyof LogSearch, string>;
  for (const field of FIELDS) {
    const value = (query.get(field) ?? '').trim();
    if (!value) continue;
    if (field === 'range' ? !Object.hasOwn(LOG_RANGES, value) : field === 'kind' ? !Object.hasOwn(LOG_KINDS, value) : field === 'severity' ? !(SEVERITY_LEVELS as readonly string[]).includes(value) : !CHECKS[field][0].test(value))
      return `Check ${field === 'range' ? 'the period' : field === 'kind' ? 'the kind of log' : field === 'severity' ? 'the severity' : CHECKS[field][1]}.`;
    out[field] = value;
  }
  return out as unknown as LogSearch;
}
export const writeSearch = (search: Partial<LogSearch>): string => {
  const out = new URLSearchParams();
  for (const field of FIELDS) if (search[field] && search[field] !== EMPTY_SEARCH[field]) out.set(field, search[field]);
  return out.toString();
};

const LENGTHS: Record<Exclude<LogRange, 'custom'>, number> = { '15m': HOUR_MS / 4, '1h': HOUR_MS, '6h': 6 * HOUR_MS, '24h': DAY_MS, '7d': 7 * DAY_MS };
export function windowOf(search: LogSearch, now: number): { from: number; to: number } | string {
  if (search.range !== 'custom') return { from: now - LENGTHS[search.range], to: now };
  const [from, to] = [parseIst(search.from), parseIst(search.to)];
  if (from === null || to === null) return 'Enter both times.';
  if (from >= to) return 'The end must be after the start.';
  if (to - from > LOG_DAYS_MAX * DAY_MS) return `Choose ${LOG_DAYS_MAX} days or fewer.`;
  return { from, to: Math.min(to, now) };
}

/** Text in quotes, as the logging query language reads it. */
export const quoted = (text: string): string => `"${text.replace(/[\u0000-\u001f]/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const KIND_FILTER: Record<LogKind, (project: string) => string> = {
  all: () => '',
  requests: (project) => `logName="projects/${project}/logs/run.googleapis.com%2Frequests"`,
  api: (project) => `logName="projects/${project}/logs/run.googleapis.com%2Frequests" AND httpRequest.requestUrl:"/api/"`,
  app: (project) => `logName=("projects/${project}/logs/run.googleapis.com%2Fstdout" OR "projects/${project}/logs/run.googleapis.com%2Fstderr") AND NOT jsonPayload.${MARK}=("browser" OR "calls" OR "trace")`,
  jobs: (project) => `logName="projects/${project}/logs/run.googleapis.com%2Frequests" AND httpRequest.requestUrl:"/cron/"`,
  scheduler: () => 'resource.type="cloud_scheduler_job"',
  integrations: () => `jsonPayload.${MARK}="calls"`,
  database: () => '(resource.type=("firestore_database" OR "datastore_database") OR protoPayload.serviceName=("firestore.googleapis.com" OR "datastore.googleapis.com"))',
  signin: () => '(protoPayload.serviceName="identitytoolkit.googleapis.com" OR logName:"identitytoolkit.googleapis.com")',
  deployments: () => '(resource.type="build" OR protoPayload.serviceName=("firebaseapphosting.googleapis.com" OR "cloudbuild.googleapis.com") OR (protoPayload.serviceName="run.googleapis.com" AND protoPayload.methodName:"Service"))',
  system: () => 'logName:"run.googleapis.com%2Fvarlog%2Fsystem"',
  audit: () => 'logName:"cloudaudit.googleapis.com"',
};

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const HOST = '^https?://[^/]+';
/** Addresses a route answers, and no others: /expenses/[id] is not /expenses, nor /expenses/1/edit. */
export const addressesOf = (route: string): string =>
  `${HOST}${route
    .split('/')
    .filter(Boolean)
    .map((part) => (part.startsWith('[[...') ? '(/.*)?' : part.startsWith('[...') ? '/.+' : part.startsWith('[') ? '/[^/?#]+' : `/${literal(part)}`))
    .join('')}/?([?#].*)?$`;
/** Addresses that begin with one of these, whole parts only: /hr is not /hrx. The front page is only itself. */
const startsOf = (paths: readonly string[]) => `(${paths.map((path) => (path === '/' ? '/?$' : `${literal(path)}(/|$)`)).join('|')})`;

/** `paths`: what the module's addresses begin with. */
export function filterOf(project: string, search: LogSearch, window: { from: number; to: number }, paths: readonly string[] = []): string {
  const status = search.status;
  const parts = [
    `timestamp>="${new Date(window.from).toISOString()}" AND timestamp<"${new Date(window.to).toISOString()}"`,
    KIND_FILTER[search.kind](project),
    search.severity && `severity>=${search.severity}`,
    search.service && `resource.labels.service_name=${quoted(search.service)}`,
    search.revision && `resource.labels.revision_name=${quoted(search.revision)}`,
    search.route && `(jsonPayload.route=${quoted(search.route)} OR httpRequest.requestUrl=~${quoted(addressesOf(search.route))})`,
    search.module && (paths.length ? `(httpRequest.requestUrl=~${quoted(`${HOST}${startsOf(paths).replaceAll('$', '([?#]|$)')}`)} OR jsonPayload.route=~${quoted(`^${startsOf(paths)}`)})` : quoted(search.module)),
    status && (status.endsWith('xx') ? `httpRequest.status>=${status[0]}00 AND httpRequest.status<=${status[0]}99` : `httpRequest.status=${status}`),
    search.errorType && `jsonPayload.type=${quoted(search.errorType)}`,
    search.trace && `trace="projects/${project}/traces/${search.trace}"`,
    search.request && `insertId=${quoted(search.request)}`,
    search.text && quoted(search.text),
  ];
  return parts.filter(Boolean).join(' AND ');
}
