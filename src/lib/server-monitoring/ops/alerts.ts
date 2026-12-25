/** What is watched, from when it is an alert, and when an alert opens and clears. */

import { MINUTE_MS, SLOT_MS } from '../time.ts';

export type AlertSeverity = 'info' | 'warning' | 'critical';
export const ALERT_SEVERITIES: Record<AlertSeverity, string> = { info: 'Information', warning: 'Warning', critical: 'Critical' };

interface Kind {
  label: string;
  unit: string;
  /** What the threshold and the time mean, for whoever sets them. */
  help: string;
  /** Watched as a line of five-minute slots; the others are looked at as they are. */
  sustained: boolean;
  /** The least and the most a threshold may be; null where there is nothing to set. */
  limits: [number, number] | null;
  sampled?: string;
  /** Looked at for each service apart, so that a service can have a rule of its own. */
  perService?: true;
}
export const ALERT_KINDS = {
  latency: { label: 'Slow responses', unit: 'ms', help: 'Response time P95 of the service.', sustained: true, limits: [100, 60_000], sampled: 'requests in five minutes', perService: true },
  errors: { label: 'Server errors', unit: '%', help: 'Requests answered with a 5xx status, of all requests.', sustained: true, limits: [0.1, 100], sampled: 'requests in five minutes', perService: true },
  cpu: { label: 'High CPU', unit: '%', help: 'CPU used of what each instance has, at the 95th percentile.', sustained: true, limits: [10, 100], perService: true },
  memory: { label: 'High memory', unit: '%', help: 'Memory used of what each instance has, at the 95th percentile.', sustained: true, limits: [10, 100], perService: true },
  instances: { label: 'At the instance limit', unit: '% of the limit', help: 'Instances running, of the most the service may start.', sustained: true, limits: [10, 100], perService: true },
  availability: { label: 'Site not reachable', unit: '% of checks failing', help: 'Google Cloud uptime checks that fail. Needs an uptime check.', sustained: true, limits: [1, 100] },
  reads: { label: 'Database read spike', unit: 'times the usual', help: 'Document reads of the last whole hour, against the same hour of the fourteen days before.', sustained: false, limits: [1.2, 100] },
  readLimit: { label: 'Database reads near the limit', unit: '% of the daily limit', help: 'Document reads since midnight, of the daily limit set under Cost and service levels.', sustained: false, limits: [1, 500] },
  network: { label: 'Unusual network traffic', unit: 'times the usual', help: 'Traffic of the last whole hour, against the same hour of the fourteen days before.', sustained: false, limits: [1.2, 100], perService: true },
  integration: { label: 'Outside service failing', unit: '% of calls', help: 'Calls to one outside service that failed, timed out or were refused, in the last half hour.', sustained: false, limits: [1, 100], sampled: 'calls in half an hour' },
  jobMissed: { label: 'Scheduled job missed', unit: 'minutes late', help: 'A job that should have started and did not.', sustained: false, limits: [5, 1440] },
  jobFailed: { label: 'Scheduled job failing', unit: 'times in a row', help: 'Runs of one job that failed, one after another.', sustained: false, limits: [1, 50] },
  collection: { label: 'Monitoring stopped', unit: 'minutes', help: 'Time since figures were last collected without a gap.', sustained: false, limits: [70, 1440] },
  deployment: { label: 'Deployment failed', unit: '', help: 'The newest build or rollout did not finish.', sustained: false, limits: null },
  regression: { label: 'Slower after a deployment', unit: '', help: 'Response time, errors, CPU, memory or database reads clearly higher than before the newest deployment. It does not show that the deployment is the cause.', sustained: false, limits: null, perService: true },
  cost: { label: 'Unusual cost', unit: 'times the usual', help: 'Cost of the newest whole day, against the fourteen days before.', sustained: false, limits: [1.1, 100] },
  budget: { label: 'Budget reached', unit: '% of the budget', help: 'Cost of the month so far. One alert for each mark set under Cost and service levels.', sustained: false, limits: null },
  security: { label: 'Security event', unit: '', help: 'A critical security event nobody has looked at.', sustained: false, limits: null },
} as const satisfies Record<string, Kind>;
export type AlertType = keyof typeof ALERT_KINDS;
export const ALERT_TYPES = Object.keys(ALERT_KINDS) as AlertType[];
export const kindOf = (type: AlertType): Kind => ALERT_KINDS[type];

export interface AlertRule {
  on: boolean;
  threshold: number;
  /** How long it must have lasted, and how long it must be over. */
  minutes: number;
  recoverMinutes: number;
  /** Fewer than this say nothing. */
  samples: number;
  severity: AlertSeverity;
  /** An incident is opened with it. */
  incident: boolean;
}
const rule = (threshold: number, severity: AlertSeverity, more: Partial<AlertRule> = {}): AlertRule => ({ on: true, threshold, minutes: 0, recoverMinutes: 10, samples: 0, severity, incident: false, ...more });
export const DEFAULT_RULES: Record<AlertType, AlertRule> = {
  latency: rule(2000, 'warning', { minutes: 5, samples: 20 }),
  errors: rule(2, 'critical', { minutes: 5, samples: 50 }),
  cpu: rule(80, 'warning', { minutes: 10 }),
  memory: rule(85, 'critical', { minutes: 10 }),
  instances: rule(100, 'warning', { minutes: 10 }),
  availability: rule(50, 'critical', { minutes: 5, incident: true }),
  reads: rule(3, 'warning'),
  readLimit: rule(80, 'warning'),
  network: rule(3, 'warning'),
  integration: rule(50, 'warning', { samples: 10 }),
  jobMissed: rule(15, 'warning'),
  jobFailed: rule(2, 'warning'),
  collection: rule(150, 'warning'),
  deployment: rule(1, 'critical'),
  regression: rule(1, 'warning'),
  cost: rule(1.5, 'warning'),
  budget: rule(1, 'warning'),
  security: rule(1, 'critical'),
};

/** One thing looked at now. `value` null: it could not be read, which is neither good nor bad. */
export interface Observation {
  type: AlertType;
  /** The service, job or outside service: with the type, what makes it one alert and not two. */
  target: string;
  value: number | null;
  samples?: number;
  /** Five-minute slots, oldest first, for what must last. */
  slots?: ReadonlyArray<{ t: number; value: number | null; samples?: number }>;
  /** Said besides the figure. */
  detail?: string;
  /** Amounts of money, only for who may see Cloud Billing: never in a message. */
  amounts?: string;
  /** What tells it from another of the same name. */
  id?: string;
}
/** One alert for one thing, whatever it is called on the screen. */
export const alertKey = ({ type, target, id }: Pick<Observation, 'type' | 'target' | 'id'>): string => `${type}~${(id ?? target).replace(/[^\w.-]+/g, '_').slice(0, 120)}`;
export type Verdict = 'bad' | 'good' | 'unknown';

const RECOVERED_AT = 0.9;
/** Bad only when every slot of the time asked for is; good only when every slot since is clearly below. */
export function judge(seen: Observation, rule: AlertRule, isOpen: boolean): Verdict {
  const enough = (samples: number | undefined) => samples === undefined || samples >= rule.samples;
  // Something in between keeps an alert as it is, so that it does not open and clear at every turn.
  const limit = isOpen ? rule.threshold * RECOVERED_AT : rule.threshold;
  if (!seen.slots) {
    // Few calls open nothing, but good ones are enough to see that it is over.
    if (seen.value === null || (!isOpen && !enough(seen.samples))) return 'unknown';
    return seen.value >= limit ? 'bad' : 'good';
  }
  const wanted = Math.max(1, Math.ceil(((isOpen ? rule.recoverMinutes : rule.minutes) * MINUTE_MS) / SLOT_MS));
  const last = seen.slots.slice(-wanted);
  if (last.length < wanted) return 'unknown';
  const known = last.filter((slot) => slot.value !== null && enough(slot.samples));
  if (isOpen) {
    // A quiet service with too few requests to judge has recovered as well as one can tell.
    const answered = last.filter((slot) => slot.value !== null || slot.samples !== undefined);
    return answered.length < wanted ? 'unknown' : known.every((slot) => slot.value! < limit) ? 'good' : 'bad';
  }
  return known.length < wanted ? (known.length ? 'good' : 'unknown') : known.every((slot) => slot.value! >= limit) ? 'bad' : 'good';
}

export interface Maintenance {
  id: string;
  from: number;
  to: number;
  reason: string;
}
export const inMaintenance = (windows: readonly Maintenance[], at: number): Maintenance | null => windows.find((window) => at >= window.from && at < window.to) ?? null;

export type AlertStatus = 'open' | 'acknowledged' | 'cleared';
export const ALERT_STATUSES: Record<AlertStatus, string> = { open: 'Open', acknowledged: 'Acknowledged', cleared: 'Cleared' };
export type AlertEvent = 'opened' | 'escalated' | 'recovered';
export const ALERT_EVENTS: Record<AlertEvent, string> = { opened: 'Opened', escalated: 'Escalated', recovered: 'Recovered' };

export interface Delivery {
  /** "opened~email", "opened~hook~abc": sent once each. */
  key: string;
  event: AlertEvent;
  channel: string;
  /** Null until it went out. */
  sentAt: number | null;
  tries: number;
  error: string | null;
  /** Not before this; also set while somebody is sending it. */
  nextAt: number;
}
export const DELIVERY_TRIES = 5;
/** 1, 5, 15 and 60 minutes after a failure. */
export const retryAfter = (tries: number): number => [1, 5, 15, 60][Math.min(tries, 4) - 1] * MINUTE_MS;

export interface Alert {
  id: string;
  key: string;
  type: AlertType;
  target: string;
  severity: AlertSeverity;
  status: AlertStatus;
  value: number | null;
  /** The worst it was while open. */
  worst: number | null;
  threshold: number;
  detail: string;
  amounts: string | null;
  openedAt: number;
  updatedAt: number;
  /** The last time it could be judged. */
  judgedAt: number;
  clearedAt: number | null;
  /** Why it was closed without having been seen to be over. */
  closed: string | null;
  acknowledgedAt: number | null;
  acknowledgedBy: { id: string; name: string } | null;
  owner: { id: string; name: string } | null;
  escalatedAt: number | null;
  /** Why nobody was told: maintenance, or the same alert a short while ago. */
  silent: string | null;
  incident: string | null;
  deliveries: Delivery[];
}

/** "Slow responses: sel-live", then the figure it is about. */
export const alertTitle = ({ type, target }: Pick<Alert, 'type' | 'target'>): string => `${ALERT_KINDS[type].label}: ${target}`;
export function figureText(type: AlertType, value: number | null): string {
  if (value === null || ALERT_KINDS[type].limits === null) return '';
  const { unit } = ALERT_KINDS[type];
  return `${value.toLocaleString('en-IN', { maximumFractionDigits: value < 10 ? 2 : 0 })}${unit.startsWith('%') ? '' : ' '}${unit}`;
}
