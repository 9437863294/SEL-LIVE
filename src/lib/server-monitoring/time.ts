/**
 * Hours, days and ranges in India Standard Time. Timestamps are stored and compared as UTC instants;
 * only the boundaries follow IST. IST is UTC+05:30, so an IST hour starts at half past a UTC hour.
 *
 * An hour is a key, "2026-12-25T14"; days are the audit module's keys, "2026-12-25".
 */

import { DAY_MS, IST_OFFSET_MS, addDays, dayKeyOf, dayStartMs, isDayKey } from '../audit/audit-time.ts';

export { DAY_MS, IST_OFFSET_MS, addDays, dayKeyOf, dayStartMs, isDayKey };
export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
/** The finest step kept: five minutes. */
export const SLOT_MS = 5 * MINUTE_MS;
export const SLOTS_PER_HOUR = 12;
export const SLOTS_PER_DAY = 288;

export const hourKeyOf = (ms: number): string => new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 13);
export const hourStartMs = (key: string): number => Date.parse(`${key}:00:00Z`) - IST_OFFSET_MS;
export const floorHour = (ms: number): number => Math.floor((ms + IST_OFFSET_MS) / HOUR_MS) * HOUR_MS - IST_OFFSET_MS;
export const floorSlot = (ms: number): number => Math.floor(ms / SLOT_MS) * SLOT_MS;
export const floorDay = (ms: number): number => dayStartMs(dayKeyOf(ms));

/** 0–23, in IST. */
export const hourOfDay = (ms: number): number => new Date(ms + IST_OFFSET_MS).getUTCHours();
/** 0 Monday – 6 Sunday, in IST. */
export const weekdayOf = (ms: number): number => (new Date(ms + IST_OFFSET_MS).getUTCDay() + 6) % 7;
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** Hour keys from `from` (inclusive) to `to` (exclusive). */
export function hoursBetween(from: number, to: number): string[] {
  const out: string[] = [];
  for (let ms = floorHour(from); ms < to; ms += HOUR_MS) out.push(hourKeyOf(ms));
  return out;
}

/* ── ranges ──────────────────────────────────────────────────────────────────────────────────── */

export const RANGE_OPTIONS = [
  { value: '15m', label: 'Last 15 minutes' },
  { value: '30m', label: 'Last 30 minutes' },
  { value: '1h', label: 'Last hour' },
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
  { value: 'month', label: 'This month' },
  { value: 'prevMonth', label: 'Previous month' },
  { value: 'custom', label: 'Custom range' },
] as const;
export type RangePreset = (typeof RANGE_OPTIONS)[number]['value'];
export const isRangePreset = (value: unknown): value is RangePreset => RANGE_OPTIONS.some((option) => option.value === value);

export type Grain = 'slot' | 'hour' | 'day';
export interface TimeRange {
  preset: RangePreset;
  from: number;
  /** Exclusive, never past now. */
  to: number;
  grain: Grain;
  /** The equally long stretch it is compared with. */
  previous: { from: number; to: number };
}

export const MAX_RANGE_DAYS = 92;

const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
/** "2026-12-25T14:30", as a date-time field gives it, read as IST; a plain day is its start. */
export function parseIst(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  if (isDayKey(value)) return dayStartMs(value);
  if (!LOCAL_TIME.test(value)) return null;
  const ms = Date.parse(`${value}:00Z`);
  return Number.isFinite(ms) ? ms - IST_OFFSET_MS : null;
}
export const toIstInput = (ms: number): string => new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 16);

const grainFor = (from: number, to: number): Grain => (to - from <= 6 * HOUR_MS ? 'slot' : to - from <= 8 * DAY_MS ? 'hour' : 'day');

/**
 * A preset as instants, as of `now`. A range by the day is compared with the same number of days
 * before it, stopping at the same time of day, so half of today is never set against all of yesterday.
 */
export function resolveRange(preset: RangePreset, now: number, custom?: { from?: unknown; to?: unknown }): TimeRange {
  const today = dayKeyOf(now);
  let from: number;
  let to = now;
  let shift: number | null = null;
  switch (preset) {
    case '15m':
    case '30m':
    case '1h':
      to = floorSlot(now);
      from = to - (preset === '15m' ? 15 : preset === '30m' ? 30 : 60) * MINUTE_MS;
      break;
    case 'today':
      from = dayStartMs(today);
      shift = DAY_MS;
      break;
    case 'yesterday':
      from = dayStartMs(addDays(today, -1));
      to = dayStartMs(today);
      break;
    case '24h':
      from = floorHour(now) - 23 * HOUR_MS;
      shift = DAY_MS;
      break;
    case '7d':
    case '30d':
    case '90d': {
      const days = Number.parseInt(preset, 10);
      from = dayStartMs(addDays(today, -(days - 1)));
      shift = days * DAY_MS;
      break;
    }
    case 'month':
      from = dayStartMs(`${today.slice(0, 7)}-01`);
      shift = from - dayStartMs(`${dayKeyOf(from - 1).slice(0, 7)}-01`);
      break;
    case 'prevMonth':
      to = dayStartMs(`${today.slice(0, 7)}-01`);
      from = dayStartMs(`${dayKeyOf(to - 1).slice(0, 7)}-01`);
      break;
    case 'custom':
    default: {
      let start = parseIst(custom?.from) ?? dayStartMs(today);
      let end = parseIst(custom?.to) ?? now;
      if (start > end) [start, end] = [end, start];
      end = Math.min(end, now);
      start = Math.max(Math.min(start, end - SLOT_MS), end - MAX_RANGE_DAYS * DAY_MS);
      from = floorSlot(start);
      to = end;
    }
  }
  const length = to - from;
  // A month compared with a shorter one stops where that month does.
  const previous = shift === null ? { from: from - length, to: from } : { from: from - shift, to: Math.min(to - shift, from) };
  return { preset, from, to, grain: grainFor(from, to), previous };
}
