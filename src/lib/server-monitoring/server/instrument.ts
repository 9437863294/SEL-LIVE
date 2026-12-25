/**
 * The tracker inside the server: which outside services a request called, how long the database took,
 * and what went wrong. Started by `src/instrumentation.ts`, on Cloud Run only.
 *
 * It changes no module. Node itself announces every request, outgoing call and database stream on its
 * diagnostics channels; this listens. It reads host names, operation names, status codes and times —
 * never a header, a body or a query. What it counts is written to the log once a minute at most, and
 * a request's own timeline only when it was slow, failed, or was drawn as a sample.
 *
 * Nothing here may ever fail a request: every listener is caught, and every list has an end.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { subscribe } from 'node:diagnostics_channel';

import { integrationOf } from '../app/integrations';
import type { CallCounts, CallsLine, ErrorLine, MonitoringLine, TraceLine, TracePart } from '../app/lines';
import { moduleOf } from '../app/modules';
import { cleanStack, fingerprintOf, redactText } from '../app/redact';
import { VITALS_PATH, kindOf, pathOf, routeOf, type RequestKind } from '../app/route-match';
import { addTo, newCollection, newSpread, rowOf } from '../app/tally';
import { telemetryNow } from '../app/telemetry-config';
import { knownRoutes } from './known-routes';

interface Context {
  trace: string | null;
  method: string;
  route: string;
  module: string;
  kind: RequestKind;
  start: number;
  parts: TracePart[];
  more: number;
  database: { n: number; ms: number };
  services: { n: number; ms: number };
  /** Reads of each collection so far. */
  read: Map<string, number>;
}
interface Outgoing {
  name: string;
  type: TracePart['type'];
  start: number;
  context: Context | undefined;
}

const PARTS_KEPT = 40;
const FLUSH_EVERY_MS = 60_000;
/** Lines a minute, each instance: a storm of errors must not become a storm of log lines. */
const MOST_A_MINUTE = { error: 60, trace: 60 } as const;

const current = new AsyncLocalStorage<Context | undefined>();
let write: (line: string) => void = (line) => void process.stdout.write(line);
let clock = { minute: 0, error: 0, trace: 0 };
const noCalls = (): CallsLine => ({ selMonitoring: 'calls', services: {}, database: {}, collections: {} });
let calls = noCalls();
let flushedAt = Date.now();

const allowed = (kind: keyof typeof MOST_A_MINUTE): boolean => {
  const minute = Math.floor(Date.now() / 60_000);
  if (clock.minute !== minute) clock = { minute, error: 0, trace: 0 };
  clock[kind] += 1;
  return clock[kind] <= MOST_A_MINUTE[kind];
};
const projectId = () => process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || '';

function emit(line: MonitoringLine, severity: 'INFO' | 'ERROR', message: string, trace: string | null = null): void {
  // Line breaks inside the text are escaped by JSON, so this is one line whatever is in it.
  write(`${JSON.stringify({ severity, message, ...(trace && projectId() ? { 'logging.googleapis.com/trace': `projects/${projectId()}/traces/${trace}` } : {}), ...line })}\n`);
}

/** "105445aa7843bc8bf206b12000100000/1;o=1", or the W3C form. */
export function traceOf(headers: Record<string, string | string[] | undefined>): string | null {
  const google = String(headers['x-cloud-trace-context'] ?? '').split('/')[0].toLowerCase();
  if (/^[0-9a-f]{32}$/.test(google)) return google;
  return /^[0-9a-f]{2}-([0-9a-f]{32})-/.exec(String(headers.traceparent ?? ''))?.[1] ?? null;
}

/* ── calls out ───────────────────────────────────────────────────────────────────────────────── */

export type Outcome = 'ok' | 'auth' | 'quota' | 'refused' | 'failed' | 'timeouts';
export const outcomeOf = (status: number): Outcome => (status === 401 || status === 403 ? 'auth' : status === 429 ? 'quota' : status === 408 || status === 504 ? 'timeouts' : status >= 500 ? 'failed' : status >= 400 ? 'refused' : 'ok');
const newCounts = (): CallCounts => ({ n: 0, ok: 0, auth: 0, quota: 0, refused: 0, failed: 0, timeouts: 0, ...(({ sum, max, counts }) => ({ sum, max, counts }))(newSpread()), lastOk: 0, lastFailed: 0, modules: {} });

function finished(call: Outgoing, outcome: Outcome): void {
  const now = Date.now();
  const ms = now - call.start;
  const table = call.type === 'database' ? calls.database : calls.services;
  const row = rowOf(table, call.name, 40, newCounts);
  row[outcome] += 1;
  // `n` of the spread and of the calls are the same number.
  addTo(row, ms);
  // A refusal is an answer: the service is up.
  if (outcome === 'ok' || outcome === 'refused') row.lastOk = now;
  else row.lastFailed = now;
  const { context } = call;
  const owner = context?.module ?? '';
  row.modules[owner] = (row.modules[owner] ?? 0) + 1;
  if (!context) return;
  const sum = context[call.type === 'database' ? 'database' : 'services'];
  sum.n += 1;
  sum.ms += ms;
  if (context.parts.length < PARTS_KEPT) context.parts.push({ name: call.name, type: call.type, at: call.start - context.start, ms, ok: outcome === 'ok' || outcome === 'refused' });
  else context.more += 1;
}

/** The first five reads of a collection in one request are taken as wanted. */
const READS_EXPECTED = 5;
export function noteRead(collection: string, docs: number): void {
  const context = current.getStore();
  const row = rowOf(calls.collections, /^[\w-]{1,80}$/.test(collection) ? collection : '(other)', 150, newCollection);
  row.n += 1;
  row.docs += Math.max(1, docs);
  const owner = context?.module ?? '';
  row.modules[owner] = (row.modules[owner] ?? 0) + 1;
  if (!context) return;
  const before = context.read.get(collection) ?? 0;
  if (before < 1000) context.read.set(collection, before + 1);
  if (before >= READS_EXPECTED) row.repeated += 1;
}

interface Reference {
  /** Of a document. */
  parent?: { id?: string } | null;
  /** Of a query: the SDK keeps the collection asked in here. */
  _queryOptions?: { collectionId?: string };
}
const collectionOf = (target: Reference): string => target._queryOptions?.collectionId ?? target.parent?.id ?? '';
type Reads = Record<string, { prototype: Record<string, unknown> } | undefined>;

/**
 * Counts what the Firestore library is asked to read, by the name of the collection. The library's own
 * function runs as it was, with the same arguments and the same answer; only how many documents came
 * back is looked at, once they have.
 */
export function watchReads(library: Reads): void {
  const wrap = (owner: string, method: string, read: (self: Reference, args: unknown[], answer: unknown) => Array<[string, number]>) => {
    const prototype = library[owner]?.prototype;
    const original = prototype?.[method];
    if (!prototype || typeof original !== 'function') return;
    prototype[method] = function watched(this: Reference, ...args: unknown[]) {
      const answer: unknown = original.apply(this, args);
      if (answer instanceof Promise) answer.then((value) => quietly(() => read(this, args, value).forEach(([name, docs]) => noteRead(name, docs)))(null), () => {});
      return answer;
    };
  };
  const sizeOf = (answer: unknown) => (typeof answer === 'object' && answer !== null && 'size' in answer && typeof answer.size === 'number' ? answer.size : 1);
  const each = (refs: unknown[]): Array<[string, number]> => {
    const found = new Map<string, number>();
    for (const ref of refs) if (typeof ref === 'object' && ref !== null && 'parent' in ref) found.set(collectionOf(ref as Reference), (found.get(collectionOf(ref as Reference)) ?? 0) + 1);
    return [...found];
  };
  wrap('Query', 'get', (self, _args, answer) => [[collectionOf(self), sizeOf(answer)]]);
  // One document is asked for through `getAll` as well: counting both would count it twice.
  wrap('Firestore', 'getAll', (_self, args) => each(args));
  wrap('Transaction', 'getAll', (_self, args) => each(args));
  wrap('Transaction', 'get', (_self, [target], answer) => [[collectionOf(target as Reference), sizeOf(answer)]]);
}

export function flush(force = false): void {
  if (force) for (const error of [...waiting.keys()]) reportWaiting(error);
  if (!force && Date.now() - flushedAt < FLUSH_EVERY_MS) return;
  flushedAt = Date.now();
  if (!Object.keys(calls.services).length && !Object.keys(calls.database).length && !Object.keys(calls.collections).length) return;
  const line = calls;
  calls = noCalls();
  emit(line, 'INFO', 'Monitoring: calls to other services');
}

const isTimeout = (error: { name?: string; code?: unknown } | undefined) => error?.name === 'TimeoutError' || ['ETIMEDOUT', 'ESOCKETTIMEDOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_CONNECT_TIMEOUT'].includes(String(error?.code));

/** Of gRPC's codes: https://grpc.io/docs/guides/status-codes. "Not found", "exists already" and the like are answers. */
const grpcOutcome = (code: unknown): Outcome => {
  const status = Number(code ?? 0);
  return status === 0 || status === 1 ? 'ok' : status === 4 ? 'timeouts' : status === 7 || status === 16 ? 'auth' : status === 8 ? 'quota' : [3, 5, 6, 9, 10, 11].includes(status) ? 'refused' : 'failed';
};

/* ── errors ──────────────────────────────────────────────────────────────────────────────────── */

const reported = new WeakSet<object>();
/**
 * Errors written to the log a moment ago. Next logs an error nobody caught before it says so, so for
 * a moment it is not known which kind it is.
 */
const waiting = new Map<Error, { text: string; context: Context | undefined }>();
const WAIT_MS = 200;
function reportWaiting(error: Error): void {
  const held = waiting.get(error);
  if (!held) return;
  waiting.delete(error);
  reportError(error, { source: 'logged', text: held.text, context: held.context });
}

export function reportError(error: unknown, about: { source: ErrorLine['source']; route?: string; method?: string; trace?: string | null; text?: string; context?: Context }): void {
  if (typeof error === 'object' && error !== null) {
    if (reported.has(error)) return;
    reported.add(error);
  }
  if (!allowed('error')) return;
  const context = about.context ?? current.getStore();
  const known = error instanceof Error || (typeof error === 'object' && error !== null && 'message' in error);
  const { name, message, stack, digest } = (known ? error : {}) as Partial<Error> & { digest?: unknown };
  const type = known ? redactText(String(name || 'Error'), { max: 80 }) : 'Logged error';
  const text = redactText([about.text, known ? String(message ?? '') : about.text ? '' : String(error)].filter(Boolean).join(' '), { max: 1000 }) || type;
  const route = about.route ?? context?.route ?? '';
  const line: ErrorLine = {
    selMonitoring: 'error',
    type,
    text,
    stack: cleanStack(stack),
    fingerprint: fingerprintOf(type, text, route),
    route,
    method: about.method ?? context?.method ?? null,
    kind: context?.kind ?? null,
    source: about.source,
    digest: digest ? String(digest).slice(0, 60) : null,
  };
  emit(line, 'ERROR', `${type}: ${text}`, about.trace ?? context?.trace ?? null);
}

/** Next's own report of an error nobody caught. */
export function reportRequestError(error: unknown, request: { path: string; method: string; headers: Record<string, string | string[] | undefined> }, context: { routePath: string }): void {
  try {
    // Next's way of redirecting and of "not found" are thrown too; they are answers, not errors.
    if (/^(?:NEXT_|DYNAMIC_SERVER_USAGE|BAILOUT_)/.test(String((error as { digest?: unknown } | null)?.digest ?? ''))) return;
    waiting.delete(error as Error);
    reportError(error, { source: 'request', route: routeOf(request.path, knownRoutes()) || context.routePath, method: request.method, trace: traceOf(request.headers) });
  } catch {
    // Reporting an error must not add one.
  }
}

/* ── listening ───────────────────────────────────────────────────────────────────────────────── */

const quietly =
  <T>(listen: (message: T) => void) =>
  (message: unknown): void => {
    try {
      listen(message as T);
    } catch {
      // Never the request's problem.
    }
  };

interface Incoming {
  request: { url?: string; method?: string; headers: Record<string, string | undefined> };
  response: { statusCode: number };
}

export function startInstrumentation(options: { write?: (line: string) => void } = {}): void {
  const started = globalThis as { __selMonitoringStarted?: boolean };
  if (started.__selMonitoringStarted) return;
  started.__selMonitoringStarted = true;
  if (options.write) write = options.write;

  const incoming = new WeakMap<object, Context>();
  const outgoing = new WeakMap<object, Outgoing>();
  const begin = (key: object, name: string | null, type: TracePart['type']) => {
    if (name) outgoing.set(key, { name, type, start: Date.now(), context: current.getStore() });
  };
  const end = (key: object, outcome: Outcome) => {
    const call = outgoing.get(key);
    if (!call) return;
    outgoing.delete(key);
    finished(call, outcome);
  };

  subscribe('http.server.request.start', quietly<Incoming>(({ request }) => {
    const address = request.url ?? '/';
    const kind = kindOf(address, request.headers['user-agent'] ?? '');
    if (kind === 'asset' || kind === 'health' || pathOf(address) === VITALS_PATH) {
      current.enterWith(undefined);
      return;
    }
    const route = routeOf(address, knownRoutes());
    const context: Context = { trace: traceOf(request.headers), method: request.method ?? 'GET', route, module: moduleOf(route), kind, start: Date.now(), parts: [], more: 0, database: { n: 0, ms: 0 }, services: { n: 0, ms: 0 }, read: new Map() };
    incoming.set(request, context);
    current.enterWith(context);
  }));
  subscribe('http.server.response.finish', quietly<Incoming>(({ request, response }) => {
    flush();
    const context = incoming.get(request);
    if (!context) return;
    const ms = Date.now() - context.start;
    const { slowMs, tracePercent } = telemetryNow();
    const why: TraceLine['why'] | null = response.statusCode >= 500 ? 'failed' : ms >= slowMs ? 'slow' : Math.random() * 100 < tracePercent ? 'sample' : null;
    if (!why || !allowed('trace')) return;
    const { method, route, kind, parts, more, database, services } = context;
    emit({ selMonitoring: 'trace', route, method, kind, status: response.statusCode, ms, parts, more, database, services, why }, 'INFO', `Monitoring: ${method} ${route} took ${ms} ms`, context.trace);
  }));

  // fetch()
  subscribe('undici:request:create', quietly<{ request: { origin?: string | URL; path?: string } }>(({ request }) => {
    const host = request.origin ? new URL(String(request.origin)).hostname : '';
    begin(request, integrationOf(host, request.path), 'service');
  }));
  subscribe('undici:request:headers', quietly<{ request: object; response: { statusCode: number } }>(({ request, response }) => end(request, outcomeOf(response.statusCode))));
  subscribe('undici:request:error', quietly<{ request: object; error?: { name?: string; code?: unknown } }>(({ request, error }) => {
    // Given up on by the app itself, as when a person leaves the page: nobody's failure.
    if (error?.name === 'AbortError') outgoing.delete(request);
    else end(request, isTimeout(error) ? 'timeouts' : 'failed');
  }));

  // http and https, as Google's own libraries use them
  subscribe('http.client.request.start', quietly<{ request: { host?: string; path?: string } }>(({ request }) => begin(request, integrationOf(request.host ?? '', request.path), 'service')));
  subscribe('http.client.response.finish', quietly<{ request: object; response: { statusCode?: number } }>(({ request, response }) => end(request, outcomeOf(response.statusCode ?? 0))));
  subscribe('http.client.request.error', quietly<{ request: object; error?: { name?: string; code?: unknown } }>(({ request, error }) => end(request, isTimeout(error) ? 'timeouts' : 'failed')));

  // Firestore, over HTTP/2. A listener stays open for as long as somebody listens: not a duration.
  const answers = new WeakMap<object, unknown>();
  subscribe('http2.client.stream.start', quietly<{ stream: { once?: (event: string, listen: (headers: Record<string, unknown>) => void) => void }; headers: Record<string, unknown> | unknown[] }>(({ stream, headers }) => {
    const path = String(Array.isArray(headers) ? headers[headers.indexOf(':path') + 1] : headers[':path']);
    const operation = /^\/google\.firestore\.v1\.Firestore\/(\w+)$/.exec(path)?.[1];
    if (!operation || operation === 'Listen' || operation === 'Write') return;
    begin(stream, operation, 'database');
    stream.once?.('trailers', (trailers) => answers.set(stream, trailers['grpc-status']));
  }));
  // A refusal without a word of content comes with the first headers and has no trailers.
  subscribe('http2.client.stream.finish', quietly<{ stream: object; headers?: Record<string, unknown> }>(({ stream, headers }) => {
    if (headers?.['grpc-status'] !== undefined) answers.set(stream, headers['grpc-status']);
  }));
  subscribe('http2.client.stream.error', quietly<{ stream: object }>(({ stream }) => end(stream, 'failed')));
  subscribe('http2.client.stream.close', quietly<{ stream: object }>(({ stream }) => end(stream, grpcOutcome(answers.get(stream)))));

  // What modules catch and write to the log themselves. Their own line stays as it is.
  const original = console.error;
  let inside = false;
  console.error = (...args: unknown[]) => {
    original.apply(console, args);
    if (inside) return;
    inside = true;
    try {
      const error = args.find((arg) => arg instanceof Error);
      const words = args.filter((arg): arg is string => typeof arg === 'string').join(' ').slice(0, 500);
      // Node writes its own warnings this way: "(node:12) DeprecationWarning: …".
      if (error instanceof Error) {
        if (!waiting.has(error) && !reported.has(error) && waiting.size < 200) {
          waiting.set(error, { text: words, context: current.getStore() });
          setTimeout(quietly(() => reportWaiting(error)), WAIT_MS).unref();
        }
      } else if (words && !/^\(node:\d+\)/.test(words)) reportError(words, { source: 'logged' });
    } catch {
      // As above.
    }
    inside = false;
  };

  process.once('exit', () => flush(true));
}
