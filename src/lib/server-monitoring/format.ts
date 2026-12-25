/** Figures in words. A missing one is always "No data": it is never written as zero. */

import { WEEKDAYS, IST_OFFSET_MS, type Grain } from './time.ts';

export const NO_DATA = 'No data';
type Value = number | null | undefined;
const missing = (value: Value): value is null | undefined => value === null || value === undefined || !Number.isFinite(value);

export const count = (value: Value, digits = 0): string => (missing(value) ? NO_DATA : value.toLocaleString('en-IN', { maximumFractionDigits: digits }));

/** A rate such as requests a minute: small ones keep a decimal, and those under one keep two. */
export const rate = (value: Value): string => count(value, missing(value) || value <= 0 || value >= 10 ? 0 : value < 1 ? 2 : 1);

export const duration = (ms: Value): string => (missing(ms) ? NO_DATA : ms < 1000 ? `${Math.round(ms)} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s` : `${(ms / 60_000).toFixed(1)} min`);

export const percent = (fraction: Value, digits = 1): string => {
  if (missing(fraction)) return NO_DATA;
  const value = fraction * 100;
  return value > 0 && value < 0.01 ? '< 0.01%' : `${value.toLocaleString('en-IN', { maximumFractionDigits: value > 0 && value < 1 ? 2 : digits })}%`;
};

export const bytes = (value: Value): string => {
  if (missing(value)) return NO_DATA;
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let scaled = value;
  let unit = 0;
  while (scaled >= 1000 && unit < units.length - 1) {
    scaled /= 1000;
    unit += 1;
  }
  return `${scaled.toLocaleString('en-IN', { maximumFractionDigits: scaled < 10 && unit > 0 ? 1 : 0 })} ${units[unit]}`;
};

export const mebibytes = (value: Value): string => (missing(value) ? NO_DATA : value >= 1024 && value % 512 === 0 ? `${value / 1024} GiB` : `${value.toLocaleString('en-IN')} MiB`);

/** "1 h 25 min", from minutes. */
export const span = (minutes: Value): string => {
  if (missing(minutes)) return NO_DATA;
  const whole = Math.round(minutes);
  const [days, hours, rest] = [Math.floor(whole / 1440), Math.floor((whole % 1440) / 60), whole % 60];
  return [days && `${days} d`, hours && `${hours} h`, (rest || whole === 0) && !days ? `${rest} min` : ''].filter(Boolean).join(' ');
};

/** "+12%" against the period before; empty when there is nothing to compare with. */
export const versus = (fraction: Value): string => {
  if (missing(fraction)) return '';
  const value = Math.round(fraction * 100);
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toLocaleString('en-IN')}%`;
};

/** Even steps for an axis from zero to at least `top`: whole ones where halves mean nothing. */
export function axisTicks(top: number, whole = false): number[] {
  if (!(top > 0)) return [0, 1];
  const rough = top / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(whole ? 1 : 0, [1, 2, 2.5, 5, 10].map((unit) => unit * power).find((size) => size >= rough * 0.999)!);
  const even = whole ? Math.ceil(step) : step;
  return Array.from({ length: Math.ceil(top / even - 0.001) + 1 }, (_, i) => Number((i * even).toPrecision(12)));
}

const two = (value: number) => String(value).padStart(2, '0');
/** "2 PM" for an hour of the day. */
export const hourName = (hour: number): string => `${hour % 12 === 0 ? 12 : hour % 12} ${hour % 24 < 12 ? 'AM' : 'PM'}`;
export const hoursName = (hour: number, length = 1): string => `${hourName(hour)} – ${hourName((hour + length) % 24)}`;
export const weekdayName = (day: Value): string => (missing(day) ? NO_DATA : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][day]);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const parts = (ms: number) => {
  const date = new Date(ms + IST_OFFSET_MS);
  return { day: `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`, hour: date.getUTCHours(), minute: date.getUTCMinutes(), weekday: WEEKDAYS[(date.getUTCDay() + 6) % 7] };
};
export const clock = (ms: number): string => {
  const { hour, minute } = parts(ms);
  return `${hour % 12 === 0 ? 12 : hour % 12}:${two(minute)} ${hour < 12 ? 'AM' : 'PM'}`;
};
/** "Fri, 25 Dec, 2:05 PM" */
export const moment = (ms: Value): string => (missing(ms) ? NO_DATA : `${parts(ms).weekday}, ${parts(ms).day}, ${clock(ms)}`);
export const dayName = (ms: Value): string => (missing(ms) ? NO_DATA : `${parts(ms).weekday}, ${parts(ms).day}`);
/** "22 Nov 2026", for what may be more than a year ago. */
export const fullDay = (ms: Value): string => (missing(ms) ? NO_DATA : `${parts(ms).day} ${new Date(ms + IST_OFFSET_MS).getUTCFullYear()}`);
/** "25 Dec, 2:00 PM – 3:15 PM" */
export const period = (from: number, to: number): string => (parts(from).day === parts(to - 1).day ? `${parts(from).day}, ${clock(from)} – ${clock(to)}` : `${parts(from).day}, ${clock(from)} – ${parts(to).day}, ${clock(to)}`);

/** The words under a chart: the time inside one day, the day as well across several. */
export const tick = (ms: number, grain: Grain, days: number): string => (grain === 'day' ? parts(ms).day : days > 1 ? `${parts(ms).day}, ${hourName(parts(ms).hour)}` : clock(ms));
/** The heading of a chart's tooltip: what stretch a point stands for. */
export const stretch = (ms: number, grain: Grain): string => (grain === 'day' ? dayName(ms) : period(ms, ms + (grain === 'hour' ? 3_600_000 : 300_000)));

/** "just now", "4 minutes ago". */
export const ago = (ms: Value, now: number): string => {
  if (missing(ms)) return NO_DATA;
  const minutes = Math.max(0, Math.floor((now - ms) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  return `${Math.floor(hours / 24)} days ago`;
};
