/**
 * Days and periods in India Standard Time, which this module reports in whatever the server's or
 * the browser's own time zone is. IST has no daylight saving, so a fixed +05:30 offset is exact.
 *
 * A day is a key, "2026-12-15", and a period is an inclusive pair of keys.
 */

export const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const IST_TIME_ZONE = 'Asia/Kolkata';

/** The longest period one request may cover. A financial year fits with room to spare. */
export const MAX_PERIOD_DAYS = 400;

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

export const isDayKey = (value: unknown): value is string =>
  typeof value === 'string' && DAY_KEY.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`));

/** The IST day an instant falls on. */
export const dayKeyOf = (ms: number): string => new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);

/** The instant an IST day starts. */
export const dayStartMs = (key: string): number => Date.parse(`${key}T00:00:00Z`) - IST_OFFSET_MS;

/** The instant the next IST day starts (the end of `key`, exclusive). */
export const dayEndMs = (key: string): number => dayStartMs(key) + DAY_MS;

export const addDays = (key: string, days: number): string => dayKeyOf(dayStartMs(key) + days * DAY_MS);

/** Every day from `from` to `to`, inclusive, oldest first. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let ms = dayStartMs(from), end = dayStartMs(to); ms <= end && out.length <= MAX_PERIOD_DAYS; ms += DAY_MS) {
    out.push(dayKeyOf(ms));
  }
  return out;
}

export type PeriodPreset = 'today' | 'yesterday' | 'last7' | 'last30' | 'thisMonth' | 'prevMonth' | 'thisFY' | 'custom';

export const PERIOD_OPTIONS: Array<{ value: PeriodPreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'last7', label: 'Last 7 days' },
  { value: 'last30', label: 'Last 30 days' },
  { value: 'thisMonth', label: 'Current month' },
  { value: 'prevMonth', label: 'Previous month' },
  { value: 'thisFY', label: 'Financial year' },
  { value: 'custom', label: 'Custom range' },
];

export const isPeriodPreset = (value: unknown): value is PeriodPreset =>
  typeof value === 'string' && PERIOD_OPTIONS.some((option) => option.value === value);

export interface Period {
  from: string;
  to: string;
}

/** A preset's days, as of `now`. A custom period is checked, ordered and clamped. */
export function periodRange(preset: PeriodPreset, now: number = Date.now(), custom?: Partial<Period>): Period {
  const today = dayKeyOf(now);
  const [year, month] = today.split('-').map(Number);
  const monthStart = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}-01`;
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const day = addDays(today, -1);
      return { from: day, to: day };
    }
    case 'last7':
      return { from: addDays(today, -6), to: today };
    case 'last30':
      return { from: addDays(today, -29), to: today };
    case 'thisMonth':
      return { from: monthStart(year, month), to: today };
    case 'prevMonth': {
      const start = month === 1 ? monthStart(year - 1, 12) : monthStart(year, month - 1);
      return { from: start, to: addDays(monthStart(year, month), -1) };
    }
    case 'thisFY': {
      // The Indian financial year starts on 1 April.
      const fyYear = month >= 4 ? year : year - 1;
      return { from: `${fyYear}-04-01`, to: today };
    }
    case 'custom':
    default:
      return clampPeriod(custom?.from, custom?.to, now);
  }
}

/** A custom period made safe: valid keys, from ≤ to, not past today, at most MAX_PERIOD_DAYS long. */
export function clampPeriod(from: unknown, to: unknown, now: number = Date.now()): Period {
  const today = dayKeyOf(now);
  let start = isDayKey(from) ? from : today;
  let end = isDayKey(to) ? to : start;
  if (start > end) [start, end] = [end, start];
  if (end > today) end = today;
  if (start > end) start = end;
  if ((dayStartMs(end) - dayStartMs(start)) / DAY_MS >= MAX_PERIOD_DAYS) start = addDays(end, -(MAX_PERIOD_DAYS - 1));
  return { from: start, to: end };
}

const formatter = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: IST_TIME_ZONE, ...options });
const DATE_TIME = formatter({ day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
const DATE_TIME_SECONDS = formatter({ day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
const DATE_ONLY = formatter({ day: '2-digit', month: 'short', year: 'numeric' });
const TIME_ONLY = formatter({ hour: '2-digit', minute: '2-digit', hour12: true });

/** "15 Dec 2026, 10:45 AM" in IST. */
export const formatIstDateTime = (ms: number, withSeconds = false): string =>
  ms ? (withSeconds ? DATE_TIME_SECONDS : DATE_TIME).format(ms).replace(/\b(am|pm)\b/, (m) => m.toUpperCase()) : '—';

/** "15 Dec 2026" in IST. */
export const formatIstDate = (ms: number): string => (ms ? DATE_ONLY.format(ms) : '—');

/** "10:45 AM" in IST. */
export const formatIstTime = (ms: number): string => (ms ? TIME_ONLY.format(ms).replace(/\b(am|pm)\b/, (m) => m.toUpperCase()) : '—');

/** "15 Dec" for a day key, for chart axes. */
export const formatDayKey = (key: string): string => {
  const [y, m, d] = key.split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return Number.isFinite(y) ? `${d} ${months[(m ?? 1) - 1]}` : key;
};

/** "2 minutes ago", "3 hours ago", "4 days ago". */
export function formatRelative(ms: number, now: number = Date.now()): string {
  if (!ms) return 'never';
  const seconds = Math.max(0, Math.round((now - ms) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  if (days < 31) return `${days} day${days === 1 ? '' : 's'} ago`;
  return formatIstDate(ms);
}

/** "15 Dec 2026" or "1 Dec – 15 Dec 2026" for a period. */
export function formatPeriod(period: Period): string {
  const from = formatIstDate(dayStartMs(period.from));
  const to = formatIstDate(dayStartMs(period.to));
  return period.from === period.to ? to : `${from} – ${to}`;
}
