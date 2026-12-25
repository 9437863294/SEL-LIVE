/** What the API answers and the screens draw. */

import type { Point } from './aggregate.ts';
import type { Health, HealthState } from './health.ts';
import type { ResourceKind } from './metrics.ts';
import type { BusinessHours, Ceiling, Period, Profile, QuietWindow, RecurringPeak } from './peaks.ts';
import type { MonitoringSettings } from './settings.ts';
import type { TimeRange } from './time.ts';

export interface RevisionInfo {
  name: string;
  createdAt: number | null;
  ready: boolean | null;
}
/** A Cloud Run service as configured. Null is "Google did not say", never a default. */
export interface ServiceConfig {
  url: string | null;
  ready: boolean | null;
  /** vCPUs and MiB per instance. */
  cpu: number | null;
  memoryMiB: number | null;
  minInstances: number | null;
  maxInstances: number | null;
  concurrency: number | null;
  latestRevision: string | null;
  /** Per cent of the requests, by revision. */
  traffic?: Record<string, number>;
  updatedAt: number | null;
  revisions: RevisionInfo[];
}

export interface Resource {
  id: string;
  project: string;
  environment: string;
  kind: ResourceKind;
  name: string;
  region: string;
  firstSeenAt: number | null;
  lastSeenAt: number | null;
  syncedAt: number | null;
  config: ServiceConfig | null;
  /** Why the configuration could not be read. */
  configError: string | null;
}

export interface ServiceOption {
  id: string;
  name: string;
  region: string;
  environment: string;
}

export type LiveState = 'ok' | 'partial' | 'off' | 'error';
export interface Meta {
  range: TimeRange;
  services: ServiceOption[];
  service: string | null;
  now: number;
  lastCollectedAt: number | null;
  lastAttemptAt: number | null;
  collectionError: string | null;
  /** Nothing was collected for more than two hours. */
  stale: boolean;
  /** Where the history starts. */
  dataFrom: number | null;
  backfilling: boolean;
  /** Hours measured, of the hours of the range since the history starts. */
  completeness: number | null;
  live: { state: LiveState; message: string | null; at: number | null };
  refreshSeconds: number;
}

export interface DashboardView {
  meta: Meta;
  health: Health;
  /** The last fifteen minutes; null when the live figures could not be read. */
  recent: Point | null;
  today: Point | null;
  todayPeak: Period | null;
  total: Point;
  previous: Point;
  rows: Point[];
  previousRows: Point[];
  profile: Profile;
  config: ServiceConfig | null;
  activeUsers: number | null;
  lastDeployment: RevisionInfo | null;
  hasFirestore: boolean;
  hasUptime: boolean;
}

export type LoadFlag = 'overloaded' | 'underused' | 'normal' | 'unknown';
export interface InfrastructureRow {
  resource: Resource;
  total: Point;
  health: HealthState;
  flag: LoadFlag;
  scaleUps: number | null;
  scaleDowns: number | null;
}
export interface InfrastructureView {
  meta: Meta;
  rows: InfrastructureRow[];
}
export interface ResourceView {
  meta: Meta;
  row: InfrastructureRow;
  rows: Point[];
}

export interface PeakLoadView {
  meta: Meta;
  total: Point;
  previous: Point;
  rows: Point[];
  previousRows: Point[];
  profile: Profile;
  config: ServiceConfig | null;
  businessHours: BusinessHours;
  business: { inside: number | null; outside: number | null; share: number | null };
  busiestHour: { t: number; requests: number } | null;
  busiestDay: { t: number; requests: number } | null;
  /** 0 Monday – 6 Sunday, by mean requests an hour. */
  busiestWeekday: number | null;
  sustained: { requests: Period | null; cpu: Period | null; memory: Period | null; latency: Period | null };
  longestHigh: { period: Period; threshold: number } | null;
  /** Whether enough whole days were measured to look for recurring peaks. */
  enoughDays: boolean;
  recurring: RecurringPeak[];
  quiet: QuietWindow | null;
  ceiling: Ceiling | null;
  /** The highest five-minute slot of each. */
  highs: { reads: { t: number; value: number } | null; received: { t: number; value: number } | null; sent: { t: number; value: number } | null };
}

export interface NetworkView {
  meta: Meta;
  total: Point;
  previous: Point;
  rows: Point[];
  previousRows: Point[];
  /** Bytes by the kind of traffic Google reports: internet, google, private. */
  sentBy: Record<string, number>;
  receivedBy: Record<string, number>;
  spikes: Array<{ t: number; direction: 'sent' | 'received'; value: number; usual: number }>;
  seconds: number;
}

export type CheckState = 'ok' | 'failed' | 'warning';
export interface ConnectionCheck {
  key: string;
  label: string;
  state: CheckState;
  detail: string;
  /** What to do about it. */
  fix: string | null;
}
export interface CollectionRun {
  job: string;
  at: number;
  ms: number;
  ok: boolean;
  hours: number;
  series: number;
  error: string | null;
}
export interface SettingsView {
  settings: MonitoringSettings;
  canManage: boolean;
  /** The project the app runs in, used when no other is listed. */
  ownProject: string | null;
  services: ServiceOption[];
  runs: CollectionRun[];
  dataFrom: number | null;
  backfilling: boolean;
  lastCollectedAt: number | null;
}
