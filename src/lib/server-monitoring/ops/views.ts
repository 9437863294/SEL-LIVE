/** What the screens of operations are given to draw. */

import type { Point } from '../aggregate.ts';
import type { AppMeta } from '../app/views.ts';
import type { Meta, RevisionInfo } from '../types.ts';
import type { Alert, AlertRule, AlertType } from './alerts.ts';
import type { Load, Plan } from './capacity.ts';
import type { Side, Slip } from './compare.ts';
import type { Incident } from './incidents.ts';
import type { Insight } from './insights.ts';
import type { Protection } from './known-jobs.ts';
import type { SecurityEvent } from './security.ts';
import type { OpsSettings } from './settings.ts';
import type { Objective, Outage } from './uptime.ts';

export interface CollectionRow {
  name: string;
  /** Reads, documents returned, and documents a read. */
  n: number;
  docs: number;
  each: number;
  repeated: number;
  modules: string[];
}
export interface DatabaseView {
  meta: Meta;
  total: Point;
  previous: Point;
  rows: Point[];
  previousRows: Point[];
  /** Hours with far more reads than usual. */
  spikes: Array<{ t: number; value: number; usual: number }>;
  /** Calls to Firestore by how they were answered. */
  answers: Array<{ code: string; n: number }> | null;
  connections: number | null;
  /** From the app's own tracker: only what the server read. */
  collections: CollectionRow[];
  tracked: boolean;
  operations: Array<{ name: string; n: number; avg: number | null; p95: number | null; failed: number; refused: number }>;
  limit: { daily: number; today: number | null } | null;
  backups: { schedules: Array<{ every: string; keepDays: number | null }>; newest: number | null; count: number; at: number | null; error: string | null } | null;
  /** This month, in the currency of the bill. Null without the right to see cost, or without a billing export. */
  cost: { value: number; currency: string } | null;
  advice: Insight[];
}

export type JobState = 'fine' | 'failing' | 'late' | 'paused' | 'missing' | 'unknown';
export const JOB_STATES: Record<JobState, string> = { fine: 'On time', failing: 'Failing', late: 'Missed', paused: 'Paused', missing: 'Not created', unknown: 'No data' };
export interface JobRow {
  id: string;
  name: string;
  path: string;
  module: string;
  schedule: string;
  zone: string;
  state: JobState;
  protection: Protection | null;
  next: number | null;
  last: number | null;
  lastOk: number | null;
  lastFailed: number | null;
  /** In the period, from the log of requests. */
  runs: number;
  failed: number;
  denied: number;
  avg: number | null;
  p95: number | null;
  max: number | null;
  /** Runs that should have been, and were not. */
  missed: number | null;
  /** More runs than the schedule asks for: repeats after a failure, or calls by hand. */
  extra: number | null;
  /** Runs that began before the one before them had ended. */
  overlaps: number;
  error: string | null;
}
/** Cloud Scheduler says it ran, and the log of this service has none of it: not a count of zero. */
export const unseenJob = (row: Pick<JobRow, 'runs' | 'missed' | 'state'>): boolean => row.runs === 0 && row.missed === null && (row.state === 'fine' || row.state === 'failing');
export interface JobsView {
  meta: AppMeta;
  rows: JobRow[];
  /** When Cloud Scheduler was read, and what went wrong. */
  scheduler: { at: number | null; error: string | null };
  open: Array<{ path: string; protection: Protection }>;
  secretSet: boolean;
  points: Array<{ t: number; measured: boolean; ok: number; failed: number }>;
}
export interface JobView {
  meta: AppMeta;
  job: JobRow;
  secretSet: boolean;
  points: Array<{ t: number; measured: boolean; ok: number; failed: number; p95: number | null }>;
  history: Array<{ at: number; ms: number; status: number }>;
}

export const DEPLOYMENT_STATES = { live: 'Live', ready: 'Ready', failed: 'Failed', building: 'Being built', unknown: 'Not known' } as const;
export interface DeploymentRow {
  id: string;
  build: string | null;
  revision: string | null;
  at: number | null;
  status: keyof typeof DEPLOYMENT_STATES;
  commit: string | null;
  message: string | null;
  /** Who made the change: only with "View Sensitive". */
  author: string | null;
  took: number | null;
  traffic: number;
  error: string | null;
}
export interface DeploymentsView {
  meta: Meta;
  rows: DeploymentRow[];
  copy: { at: number | null; error: string | null };
  opened: { row: DeploymentRow; comparison: { before: Side; after: Side; slips: Slip[]; short: boolean } | null } | null;
}

export interface UptimeCheck {
  id: string;
  name: string;
  passed: number | null;
  objective: Objective;
  outages: Outage[];
  /** Share that passed, by day. */
  days: Array<{ t: number; passed: number | null }>;
}
export interface UptimeView {
  meta: Meta;
  target: number;
  checks: UptimeCheck[];
  rows: Array<{ t: number; values: Record<string, number | null> }>;
  /** Minutes from the first failed check to the alert, and from the start to the end of an outage. */
  detect: number | null;
  resolve: number | null;
  /** Null also for a period that is over: it says nothing of now. */
  now: boolean | null;
}

export interface CostView {
  /** No table is set: what to do is on Settings. */
  configured: boolean;
  currency: string;
  exportedAt: number | null;
  readAt: number | null;
  error: string | null;
  month: string;
  thisMonth: number | null;
  lastMonth: number | null;
  /** The days of this month Google has reported whole, and the same days of the last. Null on the first two days of a month. */
  sameDays: { now: number; before: number } | null;
  today: number | null;
  estimate: { value: number; from: number } | null;
  credits: number | null;
  budget: { amount: number; share: number; marks: number[] } | null;
  days: Array<{ day: string; t: number; value: number; requests: number | null }>;
  odd: Array<{ t: number; value: number; usual: number }>;
  /** `whole` and `before` over the same whole days of this month and the last. */
  services: Array<{ name: string; value: number; whole: number; before: number | null }>;
  projects: Array<{ name: string; environment: string; value: number }>;
  months: Array<{ month: string; value: number }>;
  perThousand: number | null;
  /** All that the services this module asks cost: it cannot cost more. */
  monitoring: number | null;
  now: number;
}

export interface SecurityView {
  rows: SecurityEvent[];
  from: number;
  to: number;
  now: number;
  at: number | null;
  error: string | null;
  more: boolean;
  denied: Array<{ method: string; route: string; module: string; n: number; share: number }>;
  points: Array<{ t: number; measured: boolean; denied: number }>;
  range: Meta['range'];
  failedSignIns: number | null;
  turnedAway: number;
  sensitive: boolean;
}

export type AlertRow = Omit<Alert, 'deliveries'> & { told: number; undelivered: number };
export interface AlertsView {
  rows: AlertRow[];
  open: number;
  critical: number;
  unacknowledged: number;
  maintenance: { to: number; reason: string } | null;
  /** When the rules were last looked at. */
  ranAt: number | null;
  now: number;
  recipients: number;
  channels: number;
}
export interface AlertDetailView {
  alert: Alert;
  rule: AlertRule;
  channels: Record<string, string>;
  now: number;
  incidents: Array<{ id: string; number: number; title: string }>;
}
export interface AlertSetup {
  settings: OpsSettings['alerts'];
  hooks: Array<{ id: string; kind: string; name: string; host: string }>;
  services: string[];
  emailReady: boolean;
}

export type IncidentRow = Pick<Incident, 'id' | 'number' | 'title' | 'status' | 'priority' | 'service' | 'module' | 'team' | 'startedAt' | 'updatedAt' | 'resolvedAt' | 'reopened'> & { owner: string | null };
export interface IncidentsView {
  rows: IncidentRow[];
  now: number;
  /** Mean minutes from the start to the resolution, of those resolved in the last 90 days. */
  resolve: number | null;
}
export interface IncidentView {
  incident: Incident;
  now: number;
}

export interface InsightsView {
  meta: Meta;
  insights: Insight[];
  days: number;
  period: string;
}

export interface CapacityLine {
  key: 'requests' | 'peak' | 'concurrency' | 'instances' | 'cpu' | 'memory' | 'reads' | 'cost';
  label: string;
  days: Array<{ t: number; value: number }>;
  /** On the last day by the line through all days, a month's change, and in 30 and 90 days. */
  trend: { level: number; month: number; in30: number; in90: number; fit: number } | null;
}
export interface CapacityView {
  meta: Meta;
  load: Load | null;
  plan: Plan;
  limits: { maxInstances: number | null; concurrency: number | null; cpu: number | null; memoryMiB: number | null };
  lines: CapacityLine[];
  /** Share of the time at the limit of instances, and over the critical level. */
  saturation: { instances: number | null; cpu: number | null; memory: number | null };
  currency: string;
  days: number;
}

/** What the Dashboard adds, each only for who may see it. */
export interface OverviewView {
  /** Null figures: nobody is looking, which is not the same as nothing being wrong. */
  alerts: { open: number | null; critical: number | null } | null;
  incidents: { open: number; worst: string | null } | null;
  cost: { value: number | null; currency: string; share: number | null; days: Array<{ t: number; value: number }>; exportedAt: number | null } | null;
  deployment: { at: number | null; status: DeploymentRow['status'] } | null;
}
export const WIDGETS = {
  now: 'Last 15 minutes',
  today: 'Today',
  period: 'In the period',
  load: 'Load against the period before',
  results: 'Requests by result',
  response: 'Response time',
  machine: 'CPU and memory',
  instances: 'Instances',
  database: 'Database operations',
  week: 'A usual week',
  uptime: 'Uptime',
  cost: 'Cloud cost',
} as const;
export type Widget = keyof typeof WIDGETS;
export const WIDGET_KEYS = Object.keys(WIDGETS) as Widget[];
export interface Preferences {
  order: Widget[];
  hidden: Widget[];
}
/** Stored choices with every widget in them once: one that is new comes at the end, and is shown. */
export function readPreferences(stored: unknown): Preferences {
  const raw = (typeof stored === 'object' && stored !== null ? stored : {}) as Record<string, unknown>;
  const known = (value: unknown) => [...new Set(Array.isArray(value) ? value.filter((item): item is Widget => (WIDGET_KEYS as string[]).includes(item as string)) : [])];
  const order = known(raw.order);
  return { order: [...order, ...WIDGET_KEYS.filter((key) => !order.includes(key))], hidden: known(raw.hidden) };
}

export type StepState = 'done' | 'todo' | 'optional' | 'unknown';
export interface SetupStep {
  key: string;
  title: string;
  state: StepState;
  detail: string;
  /** What to do, in words, and the command for it. */
  todo: string | null;
  command: string | null;
}
export type { AlertType, RevisionInfo };
