/**
 * When the load is, and how long it lasts. Everything here works on five-minute slots and hours
 * already collected.
 *
 * A single high sample is a spike, not a peak period. A sustained peak is the highest average held
 * over fifteen minutes in a row, with every slot of it measured; a stretch with a gap in it is not
 * considered.
 */

import { median } from './stats.ts';
import type { Point } from './aggregate.ts';
import { DAY_MS, HOUR_MS, SLOT_MS, dayKeyOf, hourOfDay, weekdayOf } from './time.ts';

/** One five-minute slot, reduced to what peak detection needs. */
export interface Slot {
  t: number;
  requests: number | null;
  s5: number | null;
  cpu: number | null;
  memory: number | null;
  p95: number | null;
  instances: number | null;
}
export type SlotKey = 'requests' | 'cpu' | 'memory' | 'p95' | 'instances';

export interface Period {
  from: number;
  to: number;
  /** The mean over the period, in the metric's own unit (requests: per slot). */
  value: number;
}

export const SUSTAINED_MINUTES = 15;
/** "High load" is this share of the sustained peak or more. */
export const HIGH_SHARE = 0.7;
/** Fewer days than this say nothing about a habit. */
export const MIN_PATTERN_DAYS = 5;

/** The highest mean held over `minutes` in a row. */
export function sustainedPeak(slots: readonly Slot[], key: SlotKey, minutes = SUSTAINED_MINUTES): Period | null {
  const size = Math.max(1, Math.round((minutes * 60_000) / SLOT_MS));
  let best: Period | null = null;
  let sum = 0;
  let start = 0;
  for (let i = 0; i < slots.length; i += 1) {
    const value = slots[i][key];
    const follows = i > start && slots[i].t - slots[i - 1].t === SLOT_MS;
    if (value === null || !follows) {
      sum = 0;
      start = value === null ? i + 1 : i;
      if (value === null) continue;
    }
    sum += value;
    if (i - start + 1 > size) {
      sum -= slots[start][key]!;
      start += 1;
    }
    if (i - start + 1 === size && (!best || sum / size > best.value)) best = { from: slots[start].t, to: slots[i].t + SLOT_MS, value: sum / size };
  }
  return best && best.value > 0 ? best : null;
}

/**
 * The longest stretch at or above `threshold`, at least `SUSTAINED_MINUTES` long. One slot under it
 * does not end the stretch; a missing one does.
 */
export function longestHigh(slots: readonly Slot[], key: SlotKey, threshold: number): Period | null {
  if (!(threshold > 0)) return null;
  let best: Period | null = null;
  let run: number[] = [];
  let from = 0;
  let last = 0;
  const close = () => {
    while (run.length && run[run.length - 1] < threshold) run.pop();
    const to = from + run.length * SLOT_MS;
    if (to - from >= SUSTAINED_MINUTES * 60_000 && (!best || to - from > best.to - best.from)) best = { from, to, value: run.reduce((a, b) => a + b, 0) / run.length };
    run = [];
  };
  for (const slot of slots) {
    const value = slot[key];
    if (run.length && (value === null || slot.t - last !== SLOT_MS || (value < threshold && run[run.length - 1] < threshold))) close();
    if (value !== null && (run.length || value >= threshold)) {
      if (!run.length) from = slot.t;
      run.push(value);
      last = slot.t;
    }
  }
  if (run.length) close();
  return best;
}

type Row = Pick<Point, 't' | 'requests'>;

/** The row with the most requests. */
export function busiest<T extends Row>(rows: readonly T[]): T | null {
  return rows.reduce<T | null>((best, row) => ((row.requests ?? 0) > (best?.requests ?? 0) ? row : best), null);
}

export interface Profile {
  /** Mean requests an hour, [weekday 0 Mon – 6 Sun][hour]; null where nothing was measured. */
  cells: Array<Array<number | null>>;
  byHour: Array<number | null>;
  byWeekday: Array<number | null>;
  /** Days with at least one measured hour. */
  days: number;
}

/** What a usual week looks like, from hourly rows. */
export function weekProfile(hours: readonly Row[]): Profile {
  const sums = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ sum: 0, n: 0 })));
  const days = new Set<string>();
  for (const row of hours) {
    if (row.requests === null) continue;
    const cell = sums[weekdayOf(row.t)][hourOfDay(row.t)];
    cell.sum += row.requests;
    cell.n += 1;
    days.add(dayKeyOf(row.t));
  }
  const average = (list: Array<{ sum: number; n: number }>) => {
    const n = list.reduce((total, cell) => total + cell.n, 0);
    return n ? list.reduce((total, cell) => total + cell.sum, 0) / n : null;
  };
  return {
    cells: sums.map((day) => day.map((cell) => average([cell]))),
    byHour: Array.from({ length: 24 }, (_, hour) => average(sums.map((day) => day[hour]))),
    byWeekday: sums.map((day) => average(day)),
    days: days.size,
  };
}

export const highestIndex = (list: ReadonlyArray<number | null>): number | null =>
  list.reduce<number | null>((best, value, i) => (value !== null && value > 0 && (best === null || value > list[best]!) ? i : best), null);

export interface RecurringPeak {
  hour: number;
  /** Days on which it was one of the three busiest hours, of the days looked at. */
  days: number;
  of: number;
}

/** Days measured almost whole. One only partly measured would name whichever hours happened to be there. */
function wholeDays(hours: readonly Row[]): Row[][] {
  const byDay = new Map<string, Row[]>();
  for (const row of hours) {
    if (row.requests === null) continue;
    const key = dayKeyOf(row.t);
    byDay.set(key, [...(byDay.get(key) ?? []), row]);
  }
  return [...byDay.values()].filter((rows) => rows.length >= 20 && rows.some((row) => row.requests! > 0));
}
/** Whether there are days enough to look for a pattern in. */
export const enoughDays = (hours: readonly Row[]): boolean => wholeDays(hours).length >= MIN_PATTERN_DAYS;

/**
 * Hours of the day that are among the day's three busiest, and a quarter above its mean, on at least
 * half the days. Without the second part a day with an even load would name three hours by chance.
 */
export function recurringPeaks(hours: readonly Row[]): RecurringPeak[] {
  const whole = wholeDays(hours);
  if (whole.length < MIN_PATTERN_DAYS) return [];
  const seen = new Map<number, { days: number; requests: number }>();
  for (const rows of whole) {
    const usual = rows.reduce((sum, row) => sum + row.requests!, 0) / rows.length;
    const top = [...rows].sort((a, b) => b.requests! - a.requests!).slice(0, 3);
    for (const row of top.filter((item) => item.requests! >= usual * 1.25)) {
      const held = seen.get(hourOfDay(row.t)) ?? { days: 0, requests: 0 };
      seen.set(hourOfDay(row.t), { days: held.days + 1, requests: held.requests + row.requests! });
    }
  }
  return [...seen]
    .filter(([, { days }]) => days >= whole.length / 2)
    .sort(([, a], [, b]) => b.days - a.days || b.requests - a.requests)
    .map(([hour, { days }]) => ({ hour, days, of: whole.length }));
}

export interface QuietWindow {
  hour: number;
  length: number;
  /** Mean requests an hour inside it. */
  value: number;
}

/** The `length` hours in a row, around the clock, with the fewest requests on a usual day. */
export function quietWindow(profile: Profile, length = 2): QuietWindow | null {
  if (profile.days < MIN_PATTERN_DAYS || profile.byHour.some((value) => value === null)) return null;
  let best: QuietWindow | null = null;
  for (let hour = 0; hour < 24; hour += 1) {
    let sum = 0;
    for (let i = 0; i < length; i += 1) sum += profile.byHour[(hour + i) % 24]!;
    if (!best || sum / length < best.value) best = { hour, length, value: sum / length };
  }
  return best;
}

export interface Ceiling {
  /** Minutes in slots that reached the maximum, of the minutes measured. */
  minutes: number;
  measured: number;
  /** The usual P95 and the error share in those slots and in the others. */
  p95At: number | null;
  p95Other: number | null;
  errorsAt: number | null;
  errorsOther: number | null;
}

/** What the service was like while it ran all the instances it is allowed, and otherwise. */
export function atCeiling(slots: readonly Slot[], max: number | null): Ceiling | null {
  if (!max) return null;
  const measured = slots.filter((slot) => slot.instances !== null);
  if (!measured.length) return null;
  const at = measured.filter((slot) => slot.instances! >= max);
  const other = measured.filter((slot) => slot.instances! < max);
  const share = (list: Slot[]) => {
    const requests = list.reduce((sum, slot) => sum + (slot.requests ?? 0), 0);
    return requests ? list.reduce((sum, slot) => sum + (slot.s5 ?? 0), 0) / requests : null;
  };
  const usual = (list: Slot[]) => median(list.flatMap((slot) => (slot.p95 === null ? [] : [slot.p95])));
  const minutes = (list: Slot[]) => (list.length * SLOT_MS) / 60_000;
  return { minutes: minutes(at), measured: minutes(measured), p95At: usual(at), p95Other: usual(other), errorsAt: share(at), errorsOther: share(other) };
}

export interface BusinessHours {
  /** Hours in IST: open from `start` up to `end`. */
  start: number;
  end: number;
  /** 0 Monday – 6 Sunday. */
  days: number[];
}
export const isBusinessHour = (t: number, hours: BusinessHours): boolean => {
  const hour = hourOfDay(t);
  return hours.days.includes(weekdayOf(t)) && hour >= hours.start && hour < hours.end;
};

/** Mean requests an hour inside and outside business hours. */
export function businessSplit(rows: readonly Row[], hours: BusinessHours): { inside: number | null; outside: number | null; share: number | null } {
  const measured = rows.filter((row) => row.requests !== null);
  const inside = measured.filter((row) => isBusinessHour(row.t, hours));
  const outside = measured.filter((row) => !isBusinessHour(row.t, hours));
  const total = (list: readonly Row[]) => list.reduce((sum, row) => sum + row.requests!, 0);
  const all = total(measured);
  return { inside: inside.length ? total(inside) / inside.length : null, outside: outside.length ? total(outside) / outside.length : null, share: all ? total(inside) / all : null };
}

const USUAL_DAYS = 14;
const USUAL_NEEDS = 5;

/**
 * Hours, from `from` on, with at least `factor` times what the same hour of the day usually carries:
 * the median of that hour over the fourteen days before it. A busy morning is measured against other
 * mornings, not against the night. An hour below the middle of all hours is too small to matter.
 */
export function spikes(hours: ReadonlyArray<{ t: number; value: number | null }>, from: number, factor = 3): Array<{ t: number; value: number; usual: number }> {
  const known = new Map(hours.flatMap((hour) => (hour.value === null ? [] : [[hour.t, hour.value] as const])));
  const middle = median([...known.values()]) ?? 0;
  return [...known].flatMap(([t, value]) => {
    if (t < from || value < middle) return [];
    const before = Array.from({ length: USUAL_DAYS }, (_, i) => known.get(t - (i + 1) * DAY_MS)).filter((held) => held !== undefined);
    if (before.length < USUAL_NEEDS) return [];
    const usual = median(before)!;
    return usual > 0 && value >= usual * factor ? [{ t, value, usual }] : [];
  });
}
