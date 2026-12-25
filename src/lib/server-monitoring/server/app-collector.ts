import 'server-only';

/**
 * The app itself, read back from its log: every request Cloud Run noted, and the lines the app wrote
 * for this module. An hour is read whole and turned into totals (../app/tally); no request, address
 * or person is kept.
 */

import { MARK, type BrowserLine, type CallCounts, type CallsLine, type ErrorLine } from '../app/lines';
import { moduleOf } from '../app/modules';
import { fingerprintOf, redactText } from '../app/redact';
import { FILES, UNMATCHED, kindOf, pathOf, routeOf, type RequestKind } from '../app/route-match';
import { MOST, OTHER, addTo, RUNS_KEPT, countRequest, layoutOf, mark, mergeCollection, mergeService, newCollection, newJob, newParts, newRequests, newService, newUse, newVital, rowOf, type ErrorTally, type Parts, type ServiceTally } from '../app/tally';
import { ratingOf } from '../app/vitals';
import { JOB_ROUTES, KNOWN_JOBS } from '../ops/known-jobs';
import { HOUR_MS, floorHour } from '../time';
import { GoogleApiError, asGoogleError, providers, type LogEntry } from './google';
import { knownRoutes } from './known-routes';
import { resourceId } from './store';

/** What one error looked like, for the list of errors. */
export interface ErrorSample {
  fingerprint: string;
  type: string;
  text: string;
  stack: string[];
  route: string;
  method: string | null;
  source: ErrorLine['source'] | 'answer' | 'system';
  revision: string | null;
  trace: string | null;
  at: number;
}
/** One service, by the start of each stretch. */
export interface AppService {
  id: string;
  name: string;
  region: string;
  stretches: Map<number, Parts>;
  samples: Map<string, ErrorSample>;
}
export interface AppReading {
  services: Map<string, AppService>;
  /** Everything before this was read; less than asked when the pages ran out. */
  readTo: number;
  /** The pages ran out before the end asked for. */
  cut: boolean;
  pages: number;
  entries: number;
  error: GoogleApiError | null;
}

export const iso = (ms: number): string => new Date(ms).toISOString();
export const REQUEST_LOG = (project: string): string => `projects/${project}/logs/run.googleapis.com%2Frequests`;
const PAGE = 1000;
const REQUEST_FIELDS = 'timestamp,trace,resource/labels,httpRequest(requestMethod,requestUrl,status,responseSize,latency,userAgent)';
const LINE_FIELDS = 'timestamp,trace,logName,severity,textPayload,jsonPayload,resource/labels';

export const milliseconds = (latency: string | undefined): number | null => {
  const seconds = /^(\d+(?:\.\d+)?)s$/.exec(latency ?? '')?.[1];
  return seconds === undefined ? null : Number(seconds) * 1000;
};
const number = (value: unknown): number | null => (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
export const traceIdOf = (entry: LogEntry): string | null => entry.trace?.split('/').pop() || null;

export const requestKey = (kind: RequestKind, method: string, route: string): string => `${kind}|${method}|${route}`;
export const readRequestKey = (key: string): { kind: RequestKind; method: string; route: string } => {
  const [kind, method, ...route] = key.split('|');
  return { kind: kind as RequestKind, method, route: route.join('|') };
};

const callsOf = (counts: CallCounts): ServiceTally => ({ ...newService(), n: counts.n, ok: counts.ok, auth: counts.auth, quota: counts.quota, refused: counts.refused, failed: counts.failed, timeouts: counts.timeouts, time: { n: counts.n, sum: counts.sum, max: counts.max, counts: counts.counts }, lastOk: counts.lastOk, lastFailed: counts.lastFailed, modules: counts.modules });

interface Where {
  service: AppService;
  parts: Parts;
  at: number;
  revision: string | null;
}

function noteError(where: Where, sample: Omit<ErrorSample, 'revision' | 'at'>, seen: Map<string, Set<string>>): void {
  const { parts, service, at, revision } = where;
  const make = (): ErrorTally => ({ n: 0, requests: 0, first: at, last: at });
  const row = rowOf(parts.errors, sample.fingerprint, MOST.errors, make);
  row.n += 1;
  row.first = Math.min(row.first, at);
  row.last = Math.max(row.last, at);
  // One request can write the same error several times.
  const traces = seen.get(sample.fingerprint) ?? new Set();
  seen.set(sample.fingerprint, traces);
  if (!sample.trace || !traces.has(sample.trace)) row.requests += 1;
  if (sample.trace && traces.size < 5000) traces.add(sample.trace);
  const held = service.samples.get(sample.fingerprint);
  if ((!held || held.at < at) && (held || service.samples.size < MOST.errors)) service.samples.set(sample.fingerprint, { ...sample, revision, at });
}

const JOB_PATTERNS = new Set(JOB_ROUTES.map((item) => item.path));
const JOB_PATHS = new Set(KNOWN_JOBS.map((item) => item.path));
/** `/api/fleet/cron/[job]` is many jobs: each is counted under the address its schedule calls. */
function noteRun({ parts, at }: Where, path: string, route: string, status: number, ms: number): void {
  const job = rowOf(parts.jobs, JOB_PATHS.has(path) ? path : route, MOST.jobs, newJob);
  if (status === 401 || status === 403 || status === 503) {
    // Refused at the door, which is no run. 503 is how a route answers while no secret is set.
    job.denied += 1;
    return;
  }
  job.n += 1;
  addTo(job.time, ms);
  if (status >= 400) {
    job.failed += 1;
    job.lastFailed = Math.max(job.lastFailed, at);
  } else job.lastOk = Math.max(job.lastOk, at);
  job.runs = [...job.runs, { at, ms: Math.round(ms), status }].slice(-RUNS_KEPT);
}

function noteRequest(where: Where, entry: LogEntry, failed: Map<string, { where: Where; route: string; method: string; status: number }>): void {
  const http = entry.httpRequest;
  if (!http?.requestUrl) return;
  const kind = kindOf(http.requestUrl, http.userAgent);
  const route = kind === 'asset' ? FILES : routeOf(http.requestUrl, knownRoutes());
  const method = /^[A-Z]{3,7}$/.test(http.requestMethod ?? '') ? http.requestMethod! : 'GET';
  const status = number(http.status) ?? 0;
  const [ms, bytes] = [milliseconds(http.latency), number(http.responseSize)];
  const { parts } = where;
  countRequest(rowOf(parts.requests, requestKey(kind, method, route), MOST.requests, newRequests, requestKey(kind, method, OTHER)), status, ms, bytes);
  if (where.revision) countRequest(rowOf(parts.revisions, where.revision, MOST.revisions, newRequests), status, ms, bytes);
  if (JOB_PATTERNS.has(route)) noteRun(where, pathOf(http.requestUrl), route, status, ms ?? 0);
  if (status >= 500) failed.set(traceIdOf(entry) ?? `${where.at}|${failed.size}`, { where, route, method, status });
}

function noteBrowser({ parts }: Where, line: BrowserLine): void {
  for (const [route, views] of line.pages) {
    const use = rowOf(parts.use, moduleOf(route), MOST.use, newUse);
    use.views += views;
    use[line.client] += views;
    if (line.who) mark(use.people, line.who);
  }
  for (const [route, vital, value] of line.vitals) {
    const groups = ['all|', `route|${route}`, `device|${line.device}`, `browser|${line.browser}`, ...(line.version ? [`version|${line.version}`] : [])];
    for (const group of groups) {
      const key = `${group}|${vital}`;
      const row = rowOf(parts.speed, key, MOST.speed, newVital, `route|${OTHER}|${vital}`);
      row[ratingOf(vital, value)] += 1;
      addTo(row.spread, value, layoutOf(key));
    }
  }
  parts.signIns.ok += line.signIns[0];
  parts.signIns.failed += line.signIns[1];
}

function noteCalls({ parts }: Where, line: CallsLine): void {
  for (const [name, counts] of Object.entries(line.services)) parts.services[name] = mergeService(rowOf(parts.services, name, MOST.services, newService), callsOf(counts));
  for (const [name, counts] of Object.entries(line.database)) parts.database[name] = mergeService(rowOf(parts.database, name, MOST.services, newService), callsOf(counts));
  for (const [name, counts] of Object.entries(line.collections ?? {})) parts.collections[name] = mergeCollection(rowOf(parts.collections, name, MOST.collections, newCollection), counts);
}

/** Pages of entries, oldest first, until there are no more or no more may be read. */
async function readAll(project: string, filter: string, fields: string, most: number, take: (entry: LogEntry) => void, pause: () => Promise<unknown>): Promise<{ pages: number; entries: number; last: number | null }> {
  let page: string | undefined;
  let entries = 0;
  let last = 0;
  // Google may answer with an empty page and still have more: such a page is asked for, but not counted as read.
  let full = 0;
  for (let pages = 1; ; pages += 1) {
    const answer = await providers().logs.entries(project, { filter, newestFirst: false, size: PAGE, fields, ...(page ? { page } : {}) });
    for (const entry of answer.entries) take(entry);
    entries += answer.entries.length;
    if (!answer.next) return { pages, entries, last: null };
    if (answer.entries.length) {
      full += 1;
      last = Date.parse(answer.entries.at(-1)!.timestamp ?? '') || last;
    }
    if (full >= most || pages >= most * 4) return { pages, entries, last };
    page = answer.next;
    await pause();
  }
}

/**
 * `[from, to)`, in stretches of `step`. At most `most` pages of requests are read; when that is not
 * enough, `readTo` says how far the reading got, and only stretches before it are whole.
 */
export async function readApp(project: string, from: number, to: number, { step = HOUR_MS, most = 60, pause = async () => {} }: { step?: number; most?: number; pause?: () => Promise<unknown> } = {}): Promise<AppReading> {
  const reading: AppReading = { services: new Map(), readTo: to, cut: false, pages: 0, entries: 0, error: null };
  const window = `resource.type="cloud_run_revision" AND timestamp>="${iso(from)}" AND timestamp<"${iso(to)}"`;
  const failed = new Map<string, { where: Where; route: string; method: string; status: number }>();
  const explained = new Set<string>();
  const seen = new Map<string, Set<string>>();

  const place = (entry: LogEntry): Where | null => {
    const at = Date.parse(entry.timestamp ?? '');
    const { service_name: name, location: region, revision_name: revision } = entry.resource?.labels ?? {};
    if (!Number.isFinite(at) || at < from || at >= to || !name || !region) return null;
    const id = resourceId(project, 'run', region, name);
    const service = reading.services.get(id) ?? { id, name, region, stretches: new Map(), samples: new Map() };
    reading.services.set(id, service);
    const start = step === HOUR_MS ? floorHour(at) : Math.floor(at / step) * step;
    const parts = service.stretches.get(start) ?? newParts();
    service.stretches.set(start, parts);
    return { service, parts, at, revision: revision ?? null };
  };

  try {
    const requests = await readAll(project, `logName="${REQUEST_LOG(project)}" AND ${window}`, REQUEST_FIELDS, most, (entry) => {
      const where = place(entry);
      if (where) noteRequest(where, entry, failed);
    }, pause);
    reading.pages += requests.pages;
    reading.entries += requests.entries;
    if (requests.last !== null) reading.readTo = Math.max(from, requests.last);

    const lines = await readAll(project, `(jsonPayload.${MARK}=("browser" OR "calls" OR "error") OR (severity>=ERROR AND NOT logName="${REQUEST_LOG(project)}")) AND ${window}`, LINE_FIELDS, most, (entry) => {
      const where = place(entry);
      if (!where) return;
      const line = entry.jsonPayload as Record<string, unknown> | undefined;
      const trace = traceIdOf(entry);
      if (line?.[MARK] === 'browser') noteBrowser(where, line as unknown as BrowserLine);
      else if (line?.[MARK] === 'calls') noteCalls(where, line as unknown as CallsLine);
      else if (line?.[MARK] === 'error') {
        const { fingerprint, type, text, stack, route, method, source } = line as unknown as ErrorLine;
        if (trace) explained.add(trace);
        noteError(where, { fingerprint, type, text, stack: Array.isArray(stack) ? stack : [], route: route || '', method, source, trace }, seen);
      } else {
        // Not the app's own words: the platform's, such as an instance out of memory.
        const text = redactText(entry.textPayload ?? String(line?.message ?? ''), { max: 1000 }).trim();
        if (text) noteError(where, { fingerprint: fingerprintOf('System message', text, ''), type: 'System message', text, stack: [], route: '', method: null, source: 'system', trace }, seen);
      }
    }, pause);
    reading.pages += lines.pages;
    reading.entries += lines.entries;
    if (lines.last !== null) reading.readTo = Math.min(reading.readTo, Math.max(from, lines.last));

    reading.cut = requests.last !== null || lines.last !== null;

    // A request that failed without anybody saying why is an error of its own.
    for (const [trace, { where, route, method, status }] of failed) {
      if (explained.has(trace)) continue;
      const text = `${method} ${route} was answered with ${status}`;
      noteError(where, { fingerprint: fingerprintOf(`HTTP ${status}`, '', `${method} ${route}`), type: `HTTP ${status}`, text, stack: [], route: route === UNMATCHED ? '' : route, method, source: 'answer', trace: trace.includes('|') ? null : trace }, seen);
    }
  } catch (error) {
    // Google's own refusals say what they are; anything else is a fault here, and must be findable.
    if (!(error instanceof GoogleApiError)) console.error('[server-monitoring] Reading the log failed:', error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error');
    reading.error = asGoogleError(error);
    reading.readTo = from;
  }
  return reading;
}
