/** Settings of alerts, notifications, cost, service levels and reports. */

import { ALERT_KINDS, ALERT_SEVERITIES, ALERT_TYPES, DEFAULT_RULES, type AlertRule, type AlertSeverity, type AlertType, type Maintenance } from './alerts.ts';
import { BILLING_TABLE } from './cost.ts';
import { REPORT_TYPES, isReportType, type ReportType } from './reports.ts';

export interface Person {
  id: string;
  name: string;
}
export type Every = 'daily' | 'weekly' | 'monthly';
export const EVERY: Record<Every, string> = { daily: 'Every day', weekly: 'Every Monday', monthly: 'On the 1st of the month' };
export interface ReportPlan {
  id: string;
  type: ReportType;
  every: Every;
  audience: 'management' | 'technical';
  recipients: Person[];
}
export interface OpsSettings {
  alerts: {
    rules: Record<AlertType, AlertRule>;
    /** By service name: only what differs from the rule for all. */
    services: Record<string, Partial<Record<AlertType, Partial<Pick<AlertRule, 'on' | 'threshold' | 'minutes' | 'samples'>>>>>;
    recipients: Person[];
    inApp: boolean;
    email: boolean;
    /** The same alert again within this time tells nobody. */
    cooldownMinutes: number;
    /** Not acknowledged after this: these are told as well. 0 turns it off. */
    escalateMinutes: number;
    escalateTo: Person[];
    maintenance: Maintenance[];
  };
  cost: { table: string; budget: number; marks: number[]; maxGigabytes: number };
  /** Per cent of uptime checks that must pass; document reads a day that are the limit, 0 for none. */
  levels: { uptime: number; dailyReads: number };
  schedulerRegion: string;
  reports: ReportPlan[];
}
export const DEFAULT_OPS: OpsSettings = {
  alerts: { rules: DEFAULT_RULES, services: {}, recipients: [], inApp: true, email: true, cooldownMinutes: 60, escalateMinutes: 30, escalateTo: [], maintenance: [] },
  cost: { table: '', budget: 0, marks: [50, 80, 100], maxGigabytes: 10 },
  levels: { uptime: 99.5, dailyReads: 0 },
  schedulerRegion: 'asia-south1',
  reports: [],
};

type Raw = Record<string, unknown>;
const record = (value: unknown): Raw => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Raw) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const number = (value: unknown, low: number, high: number, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high ? value : fallback);
const flag = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);
const ID = /^[^/]{1,200}$/;
const people = (value: unknown): Person[] => {
  const seen = new Set<string>();
  return list(value).flatMap((item) => {
    const { id, name } = record(item);
    if (typeof id !== 'string' || !ID.test(id) || seen.has(id) || seen.size >= 30) return [];
    seen.add(id);
    return [{ id, name: typeof name === 'string' ? name.trim().slice(0, 120) : '' }];
  });
};
const REGION = /^[a-z]+-[a-z]+\d$/;
const SERVICE = /^[a-z][a-z0-9-]{0,62}$/;

function readRule(type: AlertType, value: unknown): AlertRule {
  const raw = record(value);
  const d = DEFAULT_RULES[type];
  const limits = ALERT_KINDS[type].limits;
  return {
    on: flag(raw.on, d.on),
    threshold: limits ? number(raw.threshold, limits[0], limits[1], d.threshold) : d.threshold,
    minutes: number(raw.minutes, 0, 120, d.minutes),
    recoverMinutes: number(raw.recoverMinutes, 5, 120, d.recoverMinutes),
    samples: Math.round(number(raw.samples, 0, 100_000, d.samples)),
    severity: typeof raw.severity === 'string' && Object.hasOwn(ALERT_SEVERITIES, raw.severity) ? (raw.severity as AlertSeverity) : d.severity,
    incident: flag(raw.incident, d.incident),
  };
}

/** Stored settings made whole: what is missing or out of range is the default. */
export function readOps(stored: unknown): OpsSettings {
  const raw = record(stored);
  const alerts = record(raw.alerts);
  const rules = record(alerts.rules);
  const [cost, levels] = [record(raw.cost), record(raw.levels)];
  const d = DEFAULT_OPS;
  const services: OpsSettings['alerts']['services'] = {};
  for (const [name, own] of Object.entries(record(alerts.services)).slice(0, 20)) {
    if (!SERVICE.test(name)) continue;
    const kept: OpsSettings['alerts']['services'][string] = {};
    for (const type of ALERT_TYPES) {
      const value = record(record(own)[type]);
      const whole = readRule(type, value);
      const only = Object.fromEntries((['on', 'threshold', 'minutes', 'samples'] as const).filter((key) => value[key] !== undefined && value[key] === whole[key]).map((key) => [key, whole[key]]));
      if (Object.keys(only).length) kept[type] = only;
    }
    if (Object.keys(kept).length) services[name] = kept;
  }
  const marks = [...new Set(list(cost.marks).filter((mark): mark is number => Number.isInteger(mark) && (mark as number) >= 1 && (mark as number) <= 500))].sort((a, b) => a - b).slice(0, 10);
  return {
    alerts: {
      rules: Object.fromEntries(ALERT_TYPES.map((type) => [type, readRule(type, rules[type])])) as Record<AlertType, AlertRule>,
      services,
      recipients: people(alerts.recipients),
      inApp: flag(alerts.inApp, d.alerts.inApp),
      email: flag(alerts.email, d.alerts.email),
      cooldownMinutes: Math.round(number(alerts.cooldownMinutes, 0, 1440, d.alerts.cooldownMinutes)),
      escalateMinutes: Math.round(number(alerts.escalateMinutes, 0, 1440, d.alerts.escalateMinutes)),
      escalateTo: people(alerts.escalateTo),
      maintenance: list(alerts.maintenance)
        .flatMap((item): Maintenance[] => {
          const { id, from, to, reason } = record(item);
          return typeof id === 'string' && /^\w{1,40}$/.test(id) && typeof from === 'number' && typeof to === 'number' && from < to && to - from <= 7 * 86_400_000 ? [{ id, from, to, reason: typeof reason === 'string' ? reason.trim().slice(0, 200) : '' }] : [];
        })
        .slice(-50),
    },
    cost: { table: typeof cost.table === 'string' && BILLING_TABLE.test(cost.table.trim()) ? cost.table.trim() : '', budget: number(cost.budget, 0, 1e9, d.cost.budget), marks: marks.length ? marks : d.cost.marks, maxGigabytes: Math.round(number(cost.maxGigabytes, 1, 1000, d.cost.maxGigabytes)) },
    levels: { uptime: number(levels.uptime, 50, 100, d.levels.uptime), dailyReads: Math.round(number(levels.dailyReads, 0, 1e12, d.levels.dailyReads)) },
    schedulerRegion: typeof raw.schedulerRegion === 'string' && REGION.test(raw.schedulerRegion.trim()) ? raw.schedulerRegion.trim() : d.schedulerRegion,
    reports: list(raw.reports)
      .flatMap((item): ReportPlan[] => {
        const { id, type, every, audience, recipients } = record(item);
        if (typeof id !== 'string' || !/^\w{1,40}$/.test(id) || !isReportType(type) || typeof every !== 'string' || !Object.hasOwn(EVERY, every)) return [];
        return [{ id, type, every: every as Every, audience: audience === 'technical' ? 'technical' : 'management', recipients: people(recipients) }];
      })
      .slice(0, 30),
  };
}

/** As text, whatever order the keys were set in. */
const inOrder = (value: unknown): string =>
  JSON.stringify(value, (_, item: unknown) => (typeof item === 'object' && item !== null && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))) : item));

/** What is wrong with what somebody typed, or null. Anything that would be saved differently is said. */
export function opsProblem(input: unknown): string | null {
  const raw = record(input);
  const read = readOps(input);
  const rules = record(record(raw.alerts).rules);
  for (const type of ALERT_TYPES) {
    const given = record(rules[type]);
    const kept = read.alerts.rules[type];
    const { label, limits } = ALERT_KINDS[type];
    if (limits && given.threshold !== kept.threshold) return `${label}: the threshold must be ${limits[0].toLocaleString('en-IN')} to ${limits[1].toLocaleString('en-IN')}.`;
    if (given.minutes !== kept.minutes || given.recoverMinutes !== kept.recoverMinutes) return `${label}: check the times. An alert may wait up to 120 minutes, and takes 5 to 120 to clear.`;
    if (given.samples !== kept.samples) return `${label}: the fewest samples must be a whole number up to 1,00,000.`;
  }
  const [alerts, cost, levels] = [record(raw.alerts), record(raw.cost), record(raw.levels)];
  if (alerts.cooldownMinutes !== read.alerts.cooldownMinutes || alerts.escalateMinutes !== read.alerts.escalateMinutes) return 'Pauses and escalation must be 0 to 1,440 whole minutes.';
  if (list(alerts.maintenance).length !== read.alerts.maintenance.length) return 'Maintenance must end after it starts, and last a week at most.';
  if (inOrder(record(alerts.services)) !== inOrder(read.alerts.services)) return 'Check the rules of single services.';
  if ((cost.table ?? '') !== read.cost.table) return 'The billing table must read project.dataset.gcp_billing_export_v1_XXXXXX_XXXXXX_XXXXXX.';
  if (cost.budget !== read.cost.budget) return 'Check the monthly budget.';
  if (JSON.stringify(cost.marks) !== JSON.stringify(read.cost.marks)) return 'Budget marks must be whole per cents from 1 to 500, smallest first.';
  if (cost.maxGigabytes !== read.cost.maxGigabytes) return 'A billing query may read 1 to 1,000 GB.';
  if (levels.uptime !== read.levels.uptime) return 'The uptime promised must be 50 to 100 per cent.';
  if (levels.dailyReads !== read.levels.dailyReads) return 'Check the daily limit of document reads.';
  if (raw.schedulerRegion !== read.schedulerRegion) return 'The region of the scheduler must read like asia-south1.';
  const reports = list(raw.reports);
  if (reports.length !== read.reports.length) return 'Check the scheduled reports.';
  const empty = read.reports.find((plan) => !plan.recipients.length);
  return empty ? `${REPORT_TYPES[empty.type].title}: choose who receives it.` : null;
}

/** The rule for a service: the general one, with what was set for this service over it. */
export const ruleFor = ({ alerts }: OpsSettings, type: AlertType, service: string): AlertRule => ({ ...alerts.rules[type], ...(alerts.services[service]?.[type] ?? {}) });
