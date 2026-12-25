/** Small sums over days: what is usual, what stands out, where a line is going. */

import { median } from '../stats.ts';

export interface DayValue {
  /** Start of the day, in milliseconds. */
  t: number;
  value: number;
}

/** A day far above what is usual for the fourteen days before it. Needs seven of them. */
export function oddDays(days: readonly DayValue[], factor = 1.5, least = 0): Array<DayValue & { usual: number }> {
  return days.flatMap((day, i) => {
    const before = days.slice(Math.max(0, i - 14), i).map((item) => item.value);
    if (before.length < 7) return [];
    const usual = median(before)!;
    return usual > 0 && day.value >= usual * factor && day.value - usual >= least ? [{ ...day, usual }] : [];
  });
}

export interface Trend {
  /** Change a day, and the level the line has on the last day. */
  slope: number;
  level: number;
  days: number;
  /** How much of the ups and downs the line explains: 0 to 1. */
  fit: number;
}
/**
 * The middle of the slopes between every two days (Theil–Sen): one odd day does not turn it, as it
 * would a line of least squares. Null under fourteen days.
 */
export function trendOf(days: readonly DayValue[]): Trend | null {
  if (days.length < 14) return null;
  const at = days.map((day) => (day.t - days[0].t) / 86_400_000);
  const slopes: number[] = [];
  for (let i = 0; i < days.length; i += 1) for (let j = i + 1; j < days.length; j += 1) slopes.push((days[j].value - days[i].value) / (at[j] - at[i]));
  const slope = median(slopes)!;
  const start = median(days.map((day, i) => day.value - slope * at[i]))!;
  const mean = days.reduce((sum, day) => sum + day.value, 0) / days.length;
  const [off, all] = days.reduce(([a, b], day, i) => [a + (day.value - start - slope * at[i]) ** 2, b + (day.value - mean) ** 2], [0, 0]);
  return { slope, level: start + slope * at[at.length - 1], days: days.length, fit: all > 0 ? Math.max(0, 1 - off / all) : 1 };
}
export const ahead = (trend: Trend, days: number): number => Math.max(0, trend.level + trend.slope * days);
