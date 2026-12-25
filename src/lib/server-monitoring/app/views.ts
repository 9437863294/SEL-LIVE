/** What the screens about the app itself are given to draw. */

import type { ConnectionCheck, Meta, RevisionInfo } from '../types.ts';
import type { HealthState } from '../health.ts';
import type { ErrorGroup, ErrorNote, ErrorSource, ErrorStatus, Severity } from './errors.ts';
import type { TracePart } from './lines.ts';
import type { RequestKind } from './route-match.ts';
import type { Vital } from './vitals.ts';

export type { ConnectionCheck };

/** Requests of any one thing — a route, a module, a stretch of time — as figures. */
export interface Requests {
  n: number;
  avg: number | null;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  /** The slowest one. */
  max: number | null;
  /** Shares of all: answered 2xx or 3xx, failed 5xx, refused 4xx. */
  success: number | null;
  failed: number | null;
  refused: number | null;
  errors: number;
  timeouts: number;
  /** Mean bytes of an answer. */
  size: number | null;
}
/** The period before, and the same whole hours of this one: an hour still running is set against nothing. */
export interface Compared {
  same: Requests;
  before: Requests;
}
export interface RequestPoint extends Requests {
  t: number;
  /** False where nothing was collected: a gap, not a zero. */
  measured: boolean;
}
export interface AppMeta extends Meta {
  /** Part of the time could not be read whole: too many log entries for one reading. */
  cut: boolean;
}

export interface RouteRow extends Requests {
  key: string;
  kind: RequestKind;
  method: string;
  route: string;
  module: string;
  /** Against the period before; null when there is nothing to compare with. */
  p95Change: number | null;
  nChange: number | null;
}
export interface PerformanceView {
  meta: AppMeta;
  kind: RequestKind | '';
  module: string;
  modules: string[];
  kinds: Array<{ kind: RequestKind; n: number }>;
  total: Requests;
  compared: Compared | null;
  rows: RequestPoint[];
  previousRows: RequestPoint[];
  routes: RouteRow[];
  routesInAll: number;
  versions: Array<Requests & { name: string }>;
}
export interface RouteView {
  meta: AppMeta;
  route: RouteRow;
  compared: Compared | null;
  rows: RequestPoint[];
  previousRows: RequestPoint[];
  statuses: { ok: number; moved: number; refused: number; failed: number };
  errors: ErrorSummary[];
}

export interface VitalFigure {
  vital: Vital;
  n: number;
  /** Three of four visits were this good or better: how Google judges a page. */
  p75: number | null;
  good: number;
  fair: number;
  poor: number;
}
export type SpeedGroup = 'route' | 'module' | 'device' | 'browser' | 'version';
export interface SpeedRow {
  name: string;
  module: string | null;
  vitals: Partial<Record<Vital, VitalFigure>>;
}
export interface SpeedView {
  meta: AppMeta;
  group: SpeedGroup;
  vitals: VitalFigure[];
  points: Array<{ t: number; p75: Partial<Record<Vital, number | null>> }>;
  rows: SpeedRow[];
  /** Pages opened, and how many of them were measured. */
  views: number | null;
  measured: number | null;
  /** Per cent of browser sessions that measure, as set now. */
  sampling: number;
}

export interface ModuleRow extends Requests {
  module: string;
  views: number;
  people: number | null;
  /** Requests to its API. */
  api: number;
  database: number;
  services: number;
  health: HealthState;
}
export interface ModulesView {
  meta: AppMeta;
  rows: ModuleRow[];
  /** Browsers and the tracker reported in this period: without them, nothing is known of visits and calls. */
  known: boolean;
  lastDeployment: RevisionInfo | null;
}
export interface ModuleView {
  meta: AppMeta;
  row: ModuleRow;
  compared: Compared | null;
  rows: RequestPoint[];
  previousRows: RequestPoint[];
  known: boolean;
  use: Array<{ t: number; views: number | null; people: number | null }>;
  /** Mean page visits by weekday and hour, over the last fourteen days. */
  profile: { cells: Array<Array<number | null>>; days: number };
  web: number;
  app: number;
  routes: RouteRow[];
  errors: ErrorSummary[];
  depends: ServiceRow[];
  lastDeployment: RevisionInfo | null;
}

export type ServiceState = 'working' | 'degraded' | 'failing' | 'unknown';
export const SERVICE_STATES: Record<ServiceState, string> = { working: 'Working', degraded: 'Degraded', failing: 'Failing', unknown: 'Too few calls' };
export interface ServiceRow {
  name: string;
  state: ServiceState;
  n: number;
  avg: number | null;
  p95: number | null;
  success: number | null;
  failures: number;
  timeouts: number;
  auth: number;
  quota: number;
  lastOk: number | null;
  lastFailed: number | null;
  modules: string[];
}
export interface ServicePoint {
  t: number;
  measured: boolean;
  n: number;
  failures: number;
  p95: number | null;
}
export interface ServicesView {
  meta: AppMeta;
  rows: ServiceRow[];
  points: ServicePoint[];
  database: ServiceRow[];
  databaseModules: Array<{ module: string; n: number }>;
  collected: boolean;
}
export interface ServiceView {
  meta: AppMeta;
  row: ServiceRow;
  points: ServicePoint[];
  modules: Array<{ module: string; n: number }>;
  /** Errors of the modules that use it, in the period. */
  errors: ErrorSummary[];
}

export interface SessionPoint {
  t: number;
  active: number | null;
  people: number | null;
}
export interface SessionPerson {
  id: string;
  name: string;
  department: string;
  device: string;
  browser: string;
  app: boolean;
  ip: string | null;
  startedAt: number | null;
  lastActiveAt: number | null;
}
export interface SessionsView {
  meta: AppMeta;
  /** Sessions with a sign of life in the last five minutes, and the people behind them. */
  now: { sessions: number; people: number } | null;
  /** A period shorter than a day was asked for; sessions are counted by the hour, so all of today is shown. */
  widened: boolean;
  daily: number | null;
  weekly: number | null;
  monthly: number | null;
  /** Days of history behind the weekly and monthly figure. */
  daysKnown: number;
  peak: { t: number; active: number } | null;
  started: number | null;
  failedSignIns: number | null;
  minutes: { median: number | null; average: number | null; n: number };
  points: SessionPoint[];
  departments: Array<{ name: string; people: number }>;
  devices: Array<{ name: string; sessions: number }>;
  app: number;
  web: number;
  modules: Array<{ module: string; people: number; views: number }>;
  /** Only for viewers who asked, holding "View Sensitive". */
  who: SessionPerson[] | null;
  mayAsk: boolean;
}

export interface ErrorSummary {
  id: string;
  type: string;
  text: string;
  route: string;
  module: string;
  source: ErrorSource;
  severity: Severity;
  status: ErrorStatus;
  assignee: string | null;
  firstSeen: number;
  lastSeen: number;
  /** In the period. */
  n: number;
  requests: number;
  version: string | null;
  reopened: number;
}
export interface ErrorsView {
  meta: AppMeta;
  rows: ErrorSummary[];
  points: Array<{ t: number; measured: boolean; n: number }>;
  counts: Record<ErrorStatus, number>;
  modules: string[];
  /** More kinds of error were seen than are listed. */
  more: boolean;
  canManage: boolean;
}
export interface ErrorDetail {
  meta: AppMeta;
  group: Omit<ErrorGroup, 'counts' | 'older' | 'notes'>;
  summary: ErrorSummary;
  notes: ErrorNote[];
  total: { n: number; requests: number };
  points: Array<{ t: number; measured: boolean; n: number }>;
  /** Newest first: what was deployed in the day before it was first seen. */
  deployments: RevisionInfo[];
  canManage: boolean;
}

export interface LogRow {
  id: string;
  at: number;
  severity: string;
  kind: string;
  text: string;
  service: string | null;
  version: string | null;
  method: string | null;
  route: string | null;
  module: string | null;
  status: number | null;
  ms: number | null;
  trace: string | null;
  /** The entry as Google holds it, redacted. */
  detail: unknown;
  /** The same entry in the Google Cloud console. */
  link: string | null;
}
export interface LogsView {
  rows: LogRow[];
  next: string | null;
  from: number;
  to: number;
  now: number;
  sensitive: boolean;
  mayExport: boolean;
  maySeeSensitive: boolean;
  services: Array<{ id: string; name: string }>;
  modules: string[];
  link: string | null;
}
export interface SavedSearch {
  id: string;
  name: string;
  search: string;
}

export interface TraceRow {
  trace: string;
  at: number;
  method: string;
  route: string;
  module: string;
  status: number;
  ms: number | null;
  version: string | null;
}
export interface TracesView {
  rows: TraceRow[];
  next: string | null;
  now: number;
  from: number;
  to: number;
  slowMs: number;
  modules: string[];
}
export interface TraceView {
  trace: string;
  request: TraceRow | null;
  /** From the app's own tracker: only for slow, failed and sampled requests. */
  parts: TracePart[] | null;
  more: number;
  /** Milliseconds before the app had the request, in the database, in outside services and in neither. */
  split: { before: number; database: number; services: number; own: number } | null;
  bottleneck: string | null;
  spans: Array<{ name: string; at: number; ms: number }> | null;
  spansProblem: string | null;
  logs: LogRow[];
  errors: Array<{ id: string; type: string; text: string }>;
  link: string | null;
}
