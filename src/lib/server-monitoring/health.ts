/** How well the service is doing, from its last fifteen minutes and the levels set on Settings. */

import { errorRate, type Point } from './aggregate.ts';
import type { Slot } from './peaks.ts';
import { SLOT_MS } from './time.ts';
import type { LoadFlag } from './types.ts';
import type { Level, MonitoringSettings, ThresholdKey } from './settings.ts';

export type HealthState = 'healthy' | 'warning' | 'critical' | 'unknown';

export interface HealthSignal {
  key: ThresholdKey;
  label: string;
  state: HealthState;
  /** In the unit of its level; null when it could not be judged. */
  value: number | null;
  level: Level;
}
export interface Health {
  state: HealthState;
  signals: HealthSignal[];
}

export const HEALTH_LABELS: Record<HealthState, string> = { healthy: 'Healthy', warning: 'Warning', critical: 'Critical', unknown: 'Unknown' };
const LABELS: Record<ThresholdKey, string> = { cpu: 'CPU', memory: 'Memory', latency: 'Response time', errors: 'Server errors', instances: 'Instances' };

export const stateOf = (value: number | null, level: Level): HealthState =>
  value === null ? 'unknown' : value >= level.critical ? 'critical' : value >= level.warn ? 'warning' : 'healthy';

const percent = (fraction: number | null): number | null => (fraction === null ? null : fraction * 100);

/** The worst known signal decides. Nothing known is unknown, never healthy. */
export function healthOf(recent: Point | null, maxInstances: number | null, settings: Pick<MonitoringSettings, 'thresholds' | 'minRequests'>): Health {
  const enough = (recent?.requests ?? 0) >= settings.minRequests;
  const values: Record<ThresholdKey, number | null> = {
    cpu: percent(recent?.cpu ?? null),
    memory: percent(recent?.memory ?? null),
    latency: enough ? recent!.p95 : null,
    errors: enough ? percent(errorRate(recent!)) : null,
    instances: recent?.instances != null && maxInstances ? (recent.instances / maxInstances) * 100 : null,
  };
  const signals = (Object.keys(values) as ThresholdKey[]).map((key) => ({
    key,
    label: LABELS[key],
    value: values[key],
    level: settings.thresholds[key],
    state: stateOf(values[key], settings.thresholds[key]),
  }));
  const has = (state: HealthState) => signals.some((signal) => signal.state === state);
  return { state: has('critical') ? 'critical' : has('warning') ? 'warning' : has('healthy') ? 'healthy' : 'unknown', signals };
}

/**
 * Overloaded: over the range, 95% of CPU or memory samples reach the warning level. Under-used: a day
 * or more was measured, and both stay under a quarter of it. Said of the range, not of this minute.
 */
export function loadFlag(total: Pick<Point, 'cpu' | 'memory' | 'minutes'>, thresholds: MonitoringSettings['thresholds']): LoadFlag {
  const cpu = percent(total.cpu);
  const memory = percent(total.memory);
  if (cpu === null || memory === null) return 'unknown';
  if (cpu >= thresholds.cpu.warn || memory >= thresholds.memory.warn) return 'overloaded';
  return total.minutes >= 24 * 60 && cpu < thresholds.cpu.warn / 4 && memory < thresholds.memory.warn / 4 ? 'underused' : 'normal';
}

/** How often the number of running instances rose and fell from one five-minute slot to the next. */
export function scalingEvents(slots: ReadonlyArray<Pick<Slot, 't' | 'instances'>>): { ups: number; downs: number } | null {
  if (!slots.some((slot) => slot.instances !== null)) return null;
  let ups = 0;
  let downs = 0;
  for (let i = 1; i < slots.length; i += 1) {
    const [before, now] = [slots[i - 1], slots[i]];
    if (before.instances === null || now.instances === null || now.t - before.t !== SLOT_MS) continue;
    if (now.instances > before.instances) ups += 1;
    if (now.instances < before.instances) downs += 1;
  }
  return { ups, downs };
}
