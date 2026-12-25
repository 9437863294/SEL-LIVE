import 'server-only';

/** A stretch of time as a screen needs it: from stored days, stored hours, and Google for the rest. */

import { SLOT_MINUTES, emptyPoint, isEmpty, mergeCells, overlay, pointOf, type Cells, type Point } from '../aggregate';
import type { Slot } from '../peaks';
import { DAY_MS, HOUR_MS, SLOTS_PER_HOUR, SLOT_MS, dayKeyOf, floorDay, floorHour, floorSlot, type Grain } from '../time';
import { ShortCache } from './cache';
import { readMetrics, slotOf, type Reading } from './collector';
import { readDays, readHours, type DayRecord } from './store';

/** What is looked at together: a service, and the database and uptime check beside it. */
export interface Scope {
  run: string | null;
  firestore: string | null;
  uptime: string | null;
}

/** The slowest metric is visible four minutes after it was sampled. */
const SETTLE_MS = 4 * 60_000;
export const liveEnd = (now: number): number => floorSlot(now - SETTLE_MS);

const live = new ShortCache<Reading>(60_000, 5);
/** The last two or three hours, straight from Google, at most once a minute per project. */
export const readLive = (project: string, now: number): Promise<Reading> => live.get(project, () => readMetrics(project, floorHour(now) - 2 * HOUR_MS, liveEnd(now)));
export const forgetLive = (): void => live.clear();

export interface Stretch {
  total: Cells;
  point: Point;
  rows: Point[];
  /** Every measured hour. */
  hours: Point[];
  slots: Slot[];
  /** Hours in which the service was measured. */
  measured: number;
}

export async function loadStretch(scope: Scope, from: number, to: number, grain: Grain, recent: Reading | null, dataFrom: number | null): Promise<Stretch> {
  const ids = [scope.run, scope.firestore, scope.uptime].filter((id): id is string => id !== null);
  const hours: number[] = [];
  for (let hour = floorHour(from); hour < to; hour += HOUR_MS) hours.push(hour);
  const inHistory = (hour: number) => dataFrom !== null && hour + HOUR_MS > dataFrom;

  // Whole days from their summaries; slots are only in the hours.
  const wholeDays = grain === 'slot' ? [] : [...new Set(hours.filter(inHistory).map(floorDay))].filter((day) => day >= from && day + DAY_MS <= to);
  const days = new Map<number, DayRecord[]>();
  for (const record of await readDays(ids, wholeDays.map(dayKeyOf))) {
    const day = record.hours.length ? wholeDays.find((start) => dayKeyOf(start) === record.day)! : 0;
    if (day) days.set(day, [...(days.get(day) ?? []), record]);
  }

  const loose = hours.filter((hour) => !days.has(floorDay(hour)));
  const stored = new Map((await readHours(ids, loose.filter(inHistory))).map((record) => [`${record.resource}|${record.hour}`, record.slots]));
  /** The slots of one hour inside the range, all resources together. */
  const slotsOf = (hour: number): Array<Cells | null> =>
    Array.from({ length: SLOTS_PER_HOUR }, (_, i) => {
      const t = hour + i * SLOT_MS;
      if (t < floorSlot(from) || t >= to) return null;
      const parts = ids.map((id) => {
        const kept = stored.get(`${id}|${hour}`);
        return kept ? kept[i] : (recent?.found.get(id)?.slots.get(t) ?? null);
      });
      return parts.some((cells) => !isEmpty(cells)) ? mergeCells(parts) : null;
    });
  const byHour = new Map(loose.map((hour) => [hour, slotsOf(hour)]));

  const fold = (t: number, list: Array<Cells | null>) => pointOf(t, mergeCells(list), list.filter(Boolean).length * SLOT_MINUTES);
  const hourPoint = (hour: number): Point => {
    const day = floorDay(hour);
    const records = days.get(day);
    return records ? overlay(hour, records.map((record) => record.hours[(hour - day) / HOUR_MS])) : fold(hour, byHour.get(hour)!);
  };
  const hourPoints = hours.map(hourPoint);

  const rows: Point[] = [];
  if (grain === 'slot') {
    for (let t = floorSlot(from); t < to; t += SLOT_MS) {
      const cells = byHour.get(floorHour(t))![(t - floorHour(t)) / SLOT_MS];
      rows.push(cells ? pointOf(t, cells, SLOT_MINUTES) : emptyPoint(t));
    }
  } else if (grain === 'hour') {
    rows.push(...hourPoints);
  } else {
    for (let day = floorDay(from); day < to; day += DAY_MS) {
      const records = days.get(day);
      const inDay = hourPoints.filter((point) => floorDay(point.t) === day);
      const cells = records ? mergeCells(records.map((record) => record.total)) : mergeCells(loose.filter((hour) => floorDay(hour) === day).flatMap((hour) => byHour.get(hour)!));
      rows.push(pointOf(day, cells, inDay.reduce((sum, point) => sum + point.minutes, 0)));
    }
  }

  const total = mergeCells([...[...days.values()].flat().map((record) => record.total), ...[...byHour.values()].flat()]);
  const slots = hours.flatMap((hour): Slot[] => {
    const day = floorDay(hour);
    const records = days.get(day);
    if (records) {
      const own = records.find((record) => record.resource === scope.run);
      const at = ((hour - day) / HOUR_MS) * SLOTS_PER_HOUR;
      return own ? own.slots.slice(at, at + SLOTS_PER_HOUR) : [];
    }
    return byHour.get(hour)!.map((cells, i) => slotOf(hour + i * SLOT_MS, cells)).filter((slot) => slot.t >= floorSlot(from) && slot.t < to);
  });
  const measuredHours = hourPoints.filter((point) => point.minutes > 0);
  return {
    total,
    point: pointOf(from, total, measuredHours.reduce((sum, point) => sum + point.minutes, 0)),
    rows,
    hours: measuredHours,
    slots,
    measured: measuredHours.length,
  };
}
