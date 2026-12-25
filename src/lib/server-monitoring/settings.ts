/** What an administrator can change on Settings, its defaults, and how a saved value is checked. */

import { DEFAULT_TELEMETRY, type TelemetrySettings } from './app/telemetry-config.ts';
import { DEFAULT_OPS, opsProblem, readOps, type OpsSettings } from './ops/settings.ts';
import type { BusinessHours } from './peaks.ts';

export interface Level {
  /** From here the figure shows amber. */
  warn: number;
  /** From here it shows red. */
  critical: number;
}
export interface MonitoredProject {
  id: string;
  environment: string;
}

export interface MonitoringSettings {
  /** Empty: the project the app itself runs in. */
  projects: MonitoredProject[];
  /** The service the dashboard opens on; empty: the one the app itself runs as, else the busiest. */
  primaryService: string;
  thresholds: {
    /** Per cent. */
    cpu: Level;
    memory: Level;
    /** Milliseconds, 95th percentile. */
    latency: Level;
    /** Per cent of requests answered 5xx. */
    errors: Level;
    /** Running instances as a per cent of the maximum. */
    instances: Level;
  };
  /** Latency and errors are not judged on fewer requests than this in fifteen minutes. */
  minRequests: number;
  businessHours: BusinessHours;
  /** Seconds between automatic refreshes when somebody turns them on. */
  refreshSeconds: number;
  /** `errorDays`: how long an error group is kept after it was last seen. */
  retention: { hourlyDays: number; dailyDays: number; errorDays: number };
  telemetry: TelemetrySettings;
  /** When a resolved error seen again is opened again: at once, only in a newer version, or never. */
  reopenErrors: ReopenRule;
  /** Alerts, notifications, cost, service levels and reports. */
  ops: OpsSettings;
}

export type ReopenRule = 'always' | 'newVersion' | 'never';
export const REOPEN_RULES: Record<ReopenRule, string> = { always: 'Whenever it happens again', newVersion: 'Only in a newer version', never: 'Never' };

export const DEFAULT_SETTINGS: MonitoringSettings = {
  projects: [],
  primaryService: '',
  thresholds: {
    cpu: { warn: 70, critical: 90 },
    memory: { warn: 75, critical: 90 },
    latency: { warn: 2000, critical: 5000 },
    errors: { warn: 1, critical: 5 },
    instances: { warn: 80, critical: 100 },
  },
  minRequests: 50,
  businessHours: { start: 9, end: 19, days: [0, 1, 2, 3, 4, 5] },
  refreshSeconds: 60,
  retention: { hourlyDays: 100, dailyDays: 800, errorDays: 180 },
  telemetry: DEFAULT_TELEMETRY,
  reopenErrors: 'always',
  ops: DEFAULT_OPS,
};

const LIMITS: Record<keyof MonitoringSettings['thresholds'], [number, number, string]> = {
  cpu: [1, 100, 'CPU'],
  memory: [1, 100, 'Memory'],
  latency: [1, 600_000, 'Response time'],
  errors: [0.01, 100, 'Server errors'],
  instances: [1, 100, 'Instances'],
};
export type ThresholdKey = keyof MonitoringSettings['thresholds'];
export const THRESHOLD_KEYS = Object.keys(LIMITS) as ThresholdKey[];

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const number = (value: unknown, low: number, high: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high ? value : fallback;
const whole = (value: unknown, low: number, high: number, fallback: number): number => Math.round(number(value, low, high, fallback));

/** https://cloud.google.com/resource-manager/docs/creating-managing-projects */
const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const SERVICE_NAME = /^[a-z][a-z0-9-]{0,62}$/;

/** Stored settings, whatever their age, made whole: anything missing or out of range is the default. */
export function readSettings(stored: unknown): MonitoringSettings {
  const raw = isRecord(stored) ? stored : {};
  const d = DEFAULT_SETTINGS;
  const thresholds = isRecord(raw.thresholds) ? raw.thresholds : {};
  const level = (key: ThresholdKey): Level => {
    const value = isRecord(thresholds[key]) ? (thresholds[key] as Record<string, unknown>) : {};
    const [low, high] = LIMITS[key];
    const warn = number(value.warn, low, high, d.thresholds[key].warn);
    const critical = number(value.critical, low, high, d.thresholds[key].critical);
    return warn <= critical ? { warn, critical } : d.thresholds[key];
  };
  const hours = isRecord(raw.businessHours) ? raw.businessHours : {};
  const start = whole(hours.start, 0, 23, d.businessHours.start);
  const end = whole(hours.end, 1, 24, d.businessHours.end);
  const days = Array.isArray(hours.days) ? [...new Set(hours.days.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6))].sort() : d.businessHours.days;
  const retention = isRecord(raw.retention) ? raw.retention : {};
  const telemetry = isRecord(raw.telemetry) ? raw.telemetry : {};
  const seen = new Set<string>();
  return {
    projects: (Array.isArray(raw.projects) ? raw.projects : []).flatMap((item) => {
      const id = isRecord(item) && typeof item.id === 'string' ? item.id.trim() : '';
      if (!PROJECT_ID.test(id) || seen.has(id) || seen.size >= 5) return [];
      seen.add(id);
      const environment = isRecord(item) && typeof item.environment === 'string' ? item.environment.trim().slice(0, 40) : '';
      return [{ id, environment: environment || 'Production' }];
    }),
    primaryService: typeof raw.primaryService === 'string' && SERVICE_NAME.test(raw.primaryService.trim()) ? raw.primaryService.trim() : '',
    thresholds: { cpu: level('cpu'), memory: level('memory'), latency: level('latency'), errors: level('errors'), instances: level('instances') },
    minRequests: whole(raw.minRequests, 1, 100_000, d.minRequests),
    businessHours: start < end && days.length ? { start, end, days } : d.businessHours,
    refreshSeconds: whole(raw.refreshSeconds, 30, 3600, d.refreshSeconds),
    retention: { hourlyDays: whole(retention.hourlyDays, 45, 400, d.retention.hourlyDays), dailyDays: whole(retention.dailyDays, 95, 3650, d.retention.dailyDays), errorDays: whole(retention.errorDays, 30, 800, d.retention.errorDays) },
    telemetry: { browserPercent: whole(telemetry.browserPercent, 0, 100, d.telemetry.browserPercent), tracePercent: number(telemetry.tracePercent, 0, 100, d.telemetry.tracePercent), slowMs: whole(telemetry.slowMs, 200, 60_000, d.telemetry.slowMs) },
    reopenErrors: typeof raw.reopenErrors === 'string' && Object.hasOwn(REOPEN_RULES, raw.reopenErrors) ? (raw.reopenErrors as ReopenRule) : d.reopenErrors,
    ops: readOps(raw.ops),
  };
}

/** A field cleared while typing is NaN. */
const filled = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** What is wrong with what somebody typed, or null. `readSettings` would silently put it right. */
export function settingsProblem(input: unknown): string | null {
  if (!isRecord(input)) return 'Nothing to save.';
  const thresholds = isRecord(input.thresholds) ? input.thresholds : {};
  for (const key of THRESHOLD_KEYS) {
    const [low, high, name] = LIMITS[key];
    const value = thresholds[key];
    if (!isRecord(value) || !filled(value.warn) || !filled(value.critical)) return `${name}: enter both levels.`;
    if (value.warn < low || value.critical < low || value.warn > high || value.critical > high) return `${name}: enter values from ${low} to ${high}.`;
    if (value.warn > value.critical) return `${name}: the warning level must not be above the critical level.`;
  }
  const hours = isRecord(input.businessHours) ? input.businessHours : {};
  if (typeof hours.start !== 'number' || typeof hours.end !== 'number' || hours.start >= hours.end) return 'Business hours must end after they start.';
  if (!Array.isArray(hours.days) || !hours.days.length) return 'Choose at least one business day.';
  const ids = new Set<string>();
  for (const item of Array.isArray(input.projects) ? input.projects : []) {
    const id = isRecord(item) && typeof item.id === 'string' ? item.id.trim() : '';
    if (!id) return 'Enter the project ID, or remove the project.';
    if (!PROJECT_ID.test(id)) return `"${id}" is not a Google Cloud project ID.`;
    if (ids.has(id)) return `${id} is entered twice.`;
    if (!isRecord(item) || typeof item.environment !== 'string' || !item.environment.trim()) return `Enter the environment of ${id}.`;
    ids.add(id);
  }
  if (ids.size > 5) return 'Enter at most five projects.';
  const service = typeof input.primaryService === 'string' ? input.primaryService.trim() : '';
  if (service && !SERVICE_NAME.test(service)) return `"${service}" is not a Cloud Run service name.`;
  const read = readSettings(input);
  const retention = isRecord(input.retention) ? input.retention : {};
  if (read.retention.hourlyDays !== retention.hourlyDays) return 'Keep hourly figures for 45 to 400 days.';
  if (read.retention.dailyDays !== retention.dailyDays) return 'Keep daily figures for 95 to 3,650 days.';
  if (read.retention.errorDays !== retention.errorDays) return 'Keep errors for 30 to 800 days.';
  const telemetry = isRecord(input.telemetry) ? input.telemetry : {};
  if (read.telemetry.browserPercent !== telemetry.browserPercent) return 'Sessions measured must be a whole number from 0 to 100.';
  if (read.telemetry.tracePercent !== telemetry.tracePercent) return 'Requests traced must be from 0 to 100.';
  if (read.telemetry.slowMs !== telemetry.slowMs) return 'A slow request must be 200 to 60,000 ms.';
  if (read.reopenErrors !== input.reopenErrors) return 'Choose when a resolved error opens again.';
  if (read.refreshSeconds !== input.refreshSeconds) return 'Auto refresh must be 30 to 3,600 seconds.';
  if (read.minRequests !== input.minRequests) return 'Enough requests to judge by must be a whole number from 1 to 100,000.';
  return opsProblem(input.ops);
}
