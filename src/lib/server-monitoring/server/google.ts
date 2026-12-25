import 'server-only';

/**
 * Google Cloud, read-only, over its REST APIs: Cloud Monitoring, Cloud Run Admin, Cloud Logging and
 * Cloud Trace. Nothing here can change a resource.
 *
 * The identity is the one the server runs as (Application Default Credentials), so there is no key
 * to keep. A development server has none unless it opted in, and then says "not connected".
 */

import { applicationDefault, type Credential } from 'firebase-admin/app';

import type { RawPoint } from '../aggregate';
import type { MetricSpec } from '../metrics';
import type { ServiceConfig } from '../types';

export type GoogleErrorKind = 'notConnected' | 'permission' | 'disabled' | 'unsupported' | 'quota' | 'network' | 'server';

export class GoogleApiError extends Error {
  kind: GoogleErrorKind;
  constructor(kind: GoogleErrorKind, message: string) {
    super(message);
    this.name = 'GoogleApiError';
    this.kind = kind;
  }
  /** Worth trying again by itself. */
  get transient(): boolean {
    return this.kind === 'quota' || this.kind === 'network' || this.kind === 'server';
  }
}
export const asGoogleError = (error: unknown): GoogleApiError =>
  error instanceof GoogleApiError ? error : new GoogleApiError('server', 'Reading Google Cloud failed unexpectedly.');

/** The project this server runs in. */
export function ownProjectId(): string | null {
  const direct = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT;
  if (direct) return direct;
  try {
    const config = JSON.parse(process.env.FIREBASE_CONFIG ?? '{}') as { projectId?: string };
    return config.projectId ?? null;
  } catch {
    return null;
  }
}
/** The Cloud Run service this server is, as Cloud Run tells it. */
export const ownServiceName = (): string | null => process.env.K_SERVICE || null;

/** Whether an identity can be expected at all; asking for one where there is none is slow. */
export const canConnect = (): boolean =>
  process.env.NODE_ENV === 'production' || Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS) || process.env.FIREBASE_USE_APPLICATION_DEFAULT_CREDENTIALS === 'true';

let credential: Credential | null = null;
let token: { value: string; until: number } | null = null;
let asking: Promise<string> | null = null;

async function accessToken(): Promise<string> {
  if (token && token.until > Date.now()) return token.value;
  if (!canConnect()) throw new GoogleApiError('notConnected', 'This server has no Google Cloud identity. Monitoring reads Google Cloud only from the deployed app.');
  asking ??= (async () => {
    try {
      credential ??= applicationDefault();
      const answer = await credential.getAccessToken();
      token = { value: answer.access_token, until: Date.now() + Math.max(0, answer.expires_in - 120) * 1000 };
      return token.value;
    } catch {
      throw new GoogleApiError('notConnected', 'Google Cloud gave this server no identity to read with.');
    } finally {
      asking = null;
    }
  })();
  return asking;
}

const ATTEMPTS = 4;
const TIMEOUT_MS = 20_000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface GoogleErrorBody {
  error?: { message?: string; status?: string; details?: Array<{ reason?: string }> };
}
const APIS: Record<string, string> = { run: 'Cloud Run Admin API', logging: 'Cloud Logging API', cloudtrace: 'Cloud Trace API' };
const apiName = (url: string) => APIS[/\/\/(\w+)\./.exec(url)?.[1] ?? ''] ?? 'Cloud Monitoring API';

function errorFor(status: number, body: GoogleErrorBody, url: string): GoogleApiError {
  const name = apiName(url);
  if (status === 429) return new GoogleApiError('quota', `The ${name} quota is used up for the moment.`);
  if (status === 401) return new GoogleApiError('permission', `The ${name} did not accept this server's identity.`);
  if (status === 403) {
    const off = body.error?.details?.some((detail) => detail.reason === 'SERVICE_DISABLED');
    return off
      ? new GoogleApiError('disabled', `The ${name} is not enabled in this project.`)
      : new GoogleApiError('permission', `This server's identity may not read the ${name}.`);
  }
  if (status === 400 || status === 404) return new GoogleApiError('unsupported', `The ${name} has no such data in this project.`);
  return new GoogleApiError('server', `The ${name} answered with an error (${status}).`);
}

/** One question, repeated with growing, uneven waits while the failure is one that passes. With a body it is asked by POST, as Cloud Logging wants it. */
export async function googleGet<T>(url: string, options: { fetcher?: typeof fetch; getToken?: () => Promise<string>; pause?: (ms: number) => Promise<unknown>; body?: object } = {}): Promise<T> {
  const { fetcher = fetch, getToken = accessToken, pause = wait, body } = options;
  for (let attempt = 1; ; attempt += 1) {
    let failure: GoogleApiError;
    let after = 0;
    const bearer = await getToken();
    try {
      const response = await fetcher(url, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), headers: { Authorization: `Bearer ${bearer}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (response.ok) return (await response.json()) as T;
      after = Number(response.headers.get('retry-after')) || 0;
      failure = errorFor(response.status, (await response.json().catch(() => ({}))) as GoogleErrorBody, url);
      if (response.status === 401) token = null;
    } catch {
      failure = new GoogleApiError('network', `The ${apiName(url)} could not be reached.`);
    }
    if (!failure.transient || attempt >= ATTEMPTS) throw failure;
    const backoff = 500 * 2 ** (attempt - 1);
    await pause(Math.min(15_000, Math.max(after * 1000, backoff / 2 + Math.random() * backoff)));
  }
}

/* ── what the rest of the module asks for ────────────────────────────────────────────────────── */

export interface MetricSeries {
  /** "resource.labels.service_name" → value. */
  labels: Record<string, string>;
  points: RawPoint[];
}
export interface MetricsProvider {
  series(project: string, spec: MetricSpec, from: number, to: number): Promise<MetricSeries[]>;
}
export interface ResourceProvider {
  service(project: string, region: string, name: string): Promise<ServiceConfig>;
}
/** Of a log entry, only what this module reads. */
export interface LogEntry {
  insertId?: string;
  logName?: string;
  timestamp?: string;
  receiveTimestamp?: string;
  severity?: string;
  textPayload?: string;
  jsonPayload?: Record<string, unknown>;
  protoPayload?: Record<string, unknown>;
  httpRequest?: { requestMethod?: string; requestUrl?: string; status?: number; responseSize?: string; requestSize?: string; latency?: string; userAgent?: string; remoteIp?: string; referer?: string };
  resource?: { type?: string; labels?: Record<string, string> };
  labels?: Record<string, string>;
  trace?: string;
  spanId?: string;
}
export interface LogQuery {
  filter: string;
  newestFirst: boolean;
  size: number;
  page?: string;
  /** The fields wanted, to keep a long read small. */
  fields?: string;
}
export interface LogsProvider {
  entries(project: string, query: LogQuery): Promise<{ entries: LogEntry[]; next: string | null }>;
}
export interface TraceSpan {
  id: string;
  parent: string | null;
  name: string;
  from: number;
  to: number;
}
export interface TraceProvider {
  /** Null: Cloud Trace kept nothing of it. Cloud Run traces only some requests. */
  spans(project: string, trace: string): Promise<TraceSpan[] | null>;
}
export interface Providers {
  metrics: MetricsProvider;
  resources: ResourceProvider;
  logs: LogsProvider;
  traces: TraceProvider;
}

interface TimeSeriesPage {
  timeSeries?: Array<{
    metric?: { labels?: Record<string, string> };
    resource?: { labels?: Record<string, string> };
    points?: Array<{ interval: { endTime: string }; value: { int64Value?: string; doubleValue?: number; boolValue?: boolean; distributionValue?: object } }>;
  }>;
  nextPageToken?: string;
}

const REDUCER = { sum: 'REDUCE_SUM', hist: 'REDUCE_SUM', gauge: 'REDUCE_SUM' } as const;

export function timeSeriesUrl(project: string, spec: MetricSpec, from: number, to: number, pageToken?: string): string {
  const params = new URLSearchParams({
    filter: `metric.type = "${spec.metric}" AND resource.type = "${spec.resourceType}"`,
    'interval.startTime': new Date(from).toISOString(),
    'interval.endTime': new Date(to).toISOString(),
    'aggregation.alignmentPeriod': `${spec.period}s`,
    'aggregation.perSeriesAligner': spec.aligner,
    'aggregation.crossSeriesReducer': spec.kind === 'uptime' ? 'REDUCE_MEAN' : REDUCER[spec.shape],
    pageSize: '50000',
  });
  for (const field of [...spec.identity, ...(spec.by ? [spec.by] : [])]) params.append('aggregation.groupByFields', field);
  if (pageToken) params.set('pageToken', pageToken);
  return `https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(project)}/timeSeries?${params}`;
}

const metrics: MetricsProvider = {
  async series(project, spec, from, to) {
    const out = new Map<string, MetricSeries>();
    let pageToken: string | undefined;
    for (let page = 0; page < 20; page += 1) {
      const body: TimeSeriesPage = await googleGet<TimeSeriesPage>(timeSeriesUrl(project, spec, from, to, pageToken));
      for (const series of body.timeSeries ?? []) {
        const labels: Record<string, string> = {};
        for (const [name, value] of Object.entries(series.resource?.labels ?? {})) labels[`resource.labels.${name}`] = value;
        for (const [name, value] of Object.entries(series.metric?.labels ?? {})) labels[`metric.labels.${name}`] = value;
        const key = JSON.stringify(labels);
        const held = out.get(key) ?? { labels, points: [] };
        out.set(key, held);
        for (const { interval, value } of series.points ?? []) {
          const end = Date.parse(interval.endTime);
          const read = value.distributionValue ?? (value.int64Value !== undefined ? Number(value.int64Value) : value.boolValue !== undefined ? Number(value.boolValue) : value.doubleValue);
          if (Number.isFinite(end) && read !== undefined) held.points.push({ end, value: read as RawPoint['value'] });
        }
      }
      pageToken = body.nextPageToken || undefined;
      if (!pageToken) return [...out.values()];
    }
    // Half an answer would be stored as if it were the whole.
    throw new GoogleApiError('server', 'The Cloud Monitoring API answered with more pages than expected.');
  },
};

interface RunCondition {
  type?: string;
  state?: string;
}
interface RunScaling {
  minInstanceCount?: number;
  maxInstanceCount?: number;
}
interface RunService {
  uri?: string;
  updateTime?: string;
  latestReadyRevision?: string;
  terminalCondition?: RunCondition;
  scaling?: RunScaling;
  template?: { scaling?: RunScaling; maxInstanceRequestConcurrency?: number; containers?: Array<{ resources?: { limits?: Record<string, string> } }> };
}
interface RunRevisions {
  revisions?: Array<{ name?: string; createTime?: string; conditions?: RunCondition[] }>;
}

const time = (value: string | undefined): number | null => (value && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null);
const lastPart = (value: string | undefined): string | null => value?.split('/').pop() || null;
const succeeded = (state: string | undefined): boolean | null => (state === 'CONDITION_SUCCEEDED' ? true : state === 'CONDITION_FAILED' ? false : null);

/** "1000m" and "1" are one vCPU. */
export const parseCpu = (value: string | undefined): number | null => {
  const read = value ? (value.endsWith('m') ? Number(value.slice(0, -1)) / 1000 : Number(value)) : Number.NaN;
  return Number.isFinite(read) ? read : null;
};
/** "512Mi", "1Gi", "1G"… in MiB. */
export const parseMemory = (value: string | undefined): number | null => {
  const match = /^(\d+(?:\.\d+)?)(Ki|Mi|Gi|K|k|M|G)?$/.exec(value ?? '');
  if (!match) return null;
  const unit = { Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, K: 1000, k: 1000, M: 1e6, G: 1e9 }[match[2] ?? ''] ?? 1;
  return Math.round((Number(match[1]) * unit) / 1024 ** 2);
};

const resources: ResourceProvider = {
  async service(project, region, name) {
    const base = `https://run.googleapis.com/v2/projects/${encodeURIComponent(project)}/locations/${encodeURIComponent(region)}/services/${encodeURIComponent(name)}`;
    const [service, history] = await Promise.all([googleGet<RunService>(base), googleGet<RunRevisions>(`${base}/revisions?pageSize=20`)]);
    const limits = service.template?.containers?.[0]?.resources?.limits ?? {};
    const scaling = service.template?.scaling;
    return {
      url: service.uri ?? null,
      ready: succeeded(service.terminalCondition?.state),
      cpu: parseCpu(limits.cpu),
      memoryMiB: parseMemory(limits.memory),
      // Google leaves out a zero.
      minInstances: scaling || service.scaling ? Math.max(scaling?.minInstanceCount ?? 0, service.scaling?.minInstanceCount ?? 0) : null,
      maxInstances: scaling?.maxInstanceCount ?? service.scaling?.maxInstanceCount ?? null,
      concurrency: service.template?.maxInstanceRequestConcurrency ?? null,
      latestRevision: lastPart(service.latestReadyRevision),
      updatedAt: time(service.updateTime),
      revisions: (history.revisions ?? [])
        .map((revision) => ({ name: lastPart(revision.name) ?? '', createdAt: time(revision.createTime), ready: succeeded(revision.conditions?.find((condition) => condition.type === 'Ready')?.state) }))
        .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
        .slice(0, 10),
    };
  },
};

const logs: LogsProvider = {
  async entries(project, { filter, newestFirst, size, page, fields }) {
    const url = `https://logging.googleapis.com/v2/entries:list${fields ? `?fields=${encodeURIComponent(`nextPageToken,entries(${fields})`)}` : ''}`;
    const answer = await googleGet<{ entries?: LogEntry[]; nextPageToken?: string }>(url, {
      body: { resourceNames: [`projects/${project}`], filter, orderBy: `timestamp ${newestFirst ? 'desc' : 'asc'}`, pageSize: size, ...(page ? { pageToken: page } : {}) },
    });
    return { entries: answer.entries ?? [], next: answer.nextPageToken || null };
  },
};

const traces: TraceProvider = {
  async spans(project, trace) {
    try {
      const answer = await googleGet<{ spans?: Array<{ spanId?: string; parentSpanId?: string; name?: string; startTime?: string; endTime?: string }> }>(`https://cloudtrace.googleapis.com/v1/projects/${encodeURIComponent(project)}/traces/${encodeURIComponent(trace)}`);
      return (answer.spans ?? []).flatMap((span) => {
        const [from, to] = [Date.parse(span.startTime ?? ''), Date.parse(span.endTime ?? '')];
        return Number.isFinite(from) && Number.isFinite(to) ? [{ id: span.spanId ?? '', parent: span.parentSpanId ?? null, name: span.name ?? '', from, to }] : [];
      });
    } catch (error) {
      if (error instanceof GoogleApiError && error.kind === 'unsupported') return null;
      throw error;
    }
  },
};

const real: Providers = { metrics, resources, logs, traces };
let current: Providers = real;
export const providers = (): Providers => current;
/** Tests put their own in place of Google; null puts Google back. */
export const setProviders = (next: Providers | null): void => {
  current = next ?? real;
};

/** Who the server is to Google, for the person granting it access. Null anywhere but on Google Cloud. */
export async function ownIdentity(): Promise<string | null> {
  if (!process.env.K_SERVICE) return null;
  try {
    const response = await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/email', {
      headers: { 'Metadata-Flavor': 'Google' },
      cache: 'no-store',
      signal: AbortSignal.timeout(2000),
    });
    return response.ok ? (await response.text()).trim() : null;
  } catch {
    return null;
  }
}
