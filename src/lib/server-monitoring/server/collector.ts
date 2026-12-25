import 'server-only';

/** Reads a stretch of Google's metrics and turns it into hours and days of the module's own. */

import { SLOT_MINUTES, addMinutePeaks, addSeries, fillZeros, isEmpty, keepMissing, mergeCells, pointOf, type Cells, type SlotMap } from '../aggregate';
import { METRICS, type MetricKey, type MetricSpec, type ResourceKind } from '../metrics';
import type { Slot } from '../peaks';
import { HOUR_MS, SLOTS_PER_DAY, SLOTS_PER_HOUR, SLOT_MS, dayStartMs, floorHour } from '../time';
import { asGoogleError, providers, type GoogleApiError, type MetricSeries } from './google';
import { readHours, resourceId, writeDays, writeHours, type DayRecord, type HourRecord } from './store';

export interface Found {
  id: string;
  project: string;
  kind: ResourceKind;
  name: string;
  region: string;
  slots: SlotMap;
}
export interface Reading {
  found: Map<string, Found>;
  failed: Map<MetricKey, GoogleApiError>;
  /** Time series returned: what Google bills. */
  series: number;
}

/** Run `task` over `items`, a few at a time. */
export async function inTurns<T>(items: readonly T[], width: number, task: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(width, queue.length) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await task(item);
    }),
  );
}

function identify(project: string, spec: MetricSpec, labels: Record<string, string>): Omit<Found, 'slots'> | null {
  const [first, second] = spec.identity.map((field) => labels[field] ?? '');
  if (spec.kind === 'uptime') return first ? { id: resourceId(project, 'uptime', 'global', first), project, kind: 'uptime', name: second || first, region: 'global' } : null;
  const name = first || (spec.kind === 'firestore' ? '(default)' : '');
  return name ? { id: resourceId(project, spec.kind, second || 'global', name), project, kind: spec.kind, name, region: second || 'global' } : null;
}

/** Every metric of a project over a stretch. A metric that fails is noted; the others still count. */
export async function readMetrics(project: string, from: number, to: number): Promise<Reading> {
  const answers = new Map<MetricKey, MetricSeries[]>();
  const failed: Reading['failed'] = new Map();
  let refused: GoogleApiError | null = null;
  await inTurns(METRICS, 4, async (spec) => {
    if (refused) {
      failed.set(spec.key, refused);
      return;
    }
    try {
      answers.set(spec.key, await providers().metrics.series(project, spec, from, to));
    } catch (error) {
      const known = asGoogleError(error);
      failed.set(spec.key, known);
      // Refused once is refused for all: do not ask fifteen more times.
      if (known.kind === 'notConnected' || known.kind === 'permission' || known.kind === 'disabled') refused = known;
    }
  });

  const found: Reading['found'] = new Map();
  let series = 0;
  for (const spec of METRICS) {
    const list = answers.get(spec.key) ?? [];
    series += list.length;
    const together = new Map<string, MetricSeries['points'][]>();
    for (const item of list) {
      const who = identify(project, spec, item.labels);
      if (!who || !item.points.length) continue;
      const entry = found.get(who.id) ?? { ...who, slots: new Map() };
      found.set(who.id, entry);
      const inside = item.points.filter((point) => point.end - spec.period * 1000 >= from && point.end <= to);
      addSeries(entry.slots, spec, inside, spec.by ? (item.labels[spec.by] ?? '') : undefined);
      together.set(who.id, [...(together.get(who.id) ?? []), inside]);
    }
    for (const [id, all] of together) addMinutePeaks(found.get(id)!.slots, spec, all);
  }
  const names = new Set(failed.keys());
  for (const entry of found.values()) fillZeros(entry.slots, entry.kind, names);
  return { found, failed, series };
}

/** A failure that must not let collection move on: asking again later can still bring the data. */
export const blocking = (reading: Reading): GoogleApiError | null => {
  const errors = [...reading.failed.values()];
  return errors.find((error) => error.kind !== 'unsupported') ?? (errors.length === METRICS.length ? errors[0] : null);
};

/** The hours of a reading, whole hours only. An hour with nothing in it is not written. */
export function hoursOf(reading: Reading): HourRecord[] {
  const out: HourRecord[] = [];
  for (const entry of reading.found.values()) {
    const hours = new Map<number, Array<Cells | null>>();
    for (const [slot, cells] of entry.slots) {
      if (isEmpty(cells)) continue;
      const hour = floorHour(slot);
      const slots = hours.get(hour) ?? Array.from({ length: SLOTS_PER_HOUR }, () => null);
      hours.set(hour, slots);
      slots[(slot - hour) / SLOT_MS] = cells;
    }
    for (const [hour, slots] of hours) out.push({ resource: entry.id, kind: entry.kind, hour, slots });
  }
  return out;
}

/** Store a reading. Where a metric failed, what an earlier run stored for it stays. */
export async function storeReading(reading: Reading, now: number): Promise<HourRecord[]> {
  let records = hoursOf(reading);
  if (reading.failed.size && records.length) {
    const failed = new Set(reading.failed.keys());
    const before = new Map((await readHours([...new Set(records.map((r) => r.resource))], [...new Set(records.map((r) => r.hour))])).map((record) => [`${record.resource}|${record.hour}`, record]));
    records = records.map((record) => {
      const held = before.get(`${record.resource}|${record.hour}`);
      return held ? { ...record, slots: record.slots.map((cells, i) => (cells ? keepMissing(cells, held.slots[i], failed) : (held.slots[i] ?? null))) } : record;
    });
  }
  await writeHours(records, now);
  return records;
}

export const minutesOf = (slots: ReadonlyArray<Cells | null>): number => slots.filter(Boolean).length * SLOT_MINUTES;

export function slotOf(t: number, cells: Cells | null): Slot {
  if (!cells) return { t, requests: null, s5: null, cpu: null, memory: null, p95: null, instances: null };
  const { requests, s5, cpu, memory, p95, instances } = pointOf(t, cells);
  return { t, requests, s5, cpu, memory, p95, instances };
}

export function dayOf(resource: string, kind: ResourceKind, day: string, hours: readonly HourRecord[]): DayRecord {
  const start = dayStartMs(day);
  const byHour = new Map(hours.map((record) => [record.hour, record]));
  const folded = Array.from({ length: 24 }, (_, i) => {
    const record = byHour.get(start + i * HOUR_MS);
    return record ? mergeCells(record.slots) : null;
  });
  return {
    resource,
    kind,
    day,
    total: mergeCells(folded),
    hours: folded.map((cells, i) => (cells ? pointOf(start + i * HOUR_MS, cells, minutesOf(byHour.get(start + i * HOUR_MS)!.slots)) : null)),
    // Only a service has load to find peaks in.
    slots: kind === 'run' ? Array.from({ length: SLOTS_PER_DAY }, (_, i) => slotOf(start + i * SLOT_MS, byHour.get(start + Math.floor(i / SLOTS_PER_HOUR) * HOUR_MS)?.slots[i % SLOTS_PER_HOUR] ?? null)) : [],
  };
}

/** Work a day out again from its stored hours. */
export async function rebuildDay(resources: ReadonlyArray<{ id: string; kind: ResourceKind }>, day: string, now: number): Promise<number> {
  if (!resources.length) return 0;
  const start = dayStartMs(day);
  const records = await readHours(resources.map((resource) => resource.id), Array.from({ length: 24 }, (_, i) => start + i * HOUR_MS));
  const days = resources.flatMap((resource) => {
    const own = records.filter((record) => record.resource === resource.id);
    return own.length ? [dayOf(resource.id, resource.kind, day, own)] : [];
  });
  await writeDays(days, now);
  return days.length;
}

