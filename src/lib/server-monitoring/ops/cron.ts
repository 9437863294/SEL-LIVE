/** Schedules as Cloud Scheduler writes them: five fields, in India time unless said otherwise. */

import { IST_OFFSET_MS, MINUTE_MS } from '../time.ts';

export interface Schedule {
  minute: boolean[];
  hour: boolean[];
  day: boolean[];
  month: boolean[];
  weekday: boolean[];
  /** Both given: either is enough, as cron has always read it. */
  eitherDay: boolean;
}

function field(text: string, low: number, high: number): boolean[] | null {
  const out = Array.from({ length: high + 1 }, () => false);
  for (const part of text.split(',')) {
    const match = /^(\*|\d+)(?:-(\d+))?(?:\/(\d+))?$/.exec(part);
    if (!match) return null;
    const step = match[3] ? Number(match[3]) : 1;
    const from = match[1] === '*' ? low : Number(match[1]);
    const to = match[1] === '*' ? high : match[2] ? Number(match[2]) : match[3] ? high : from;
    if (step < 1 || from < low || to > high || from > to) return null;
    for (let i = from; i <= to; i += step) out[i] = true;
  }
  return out;
}

export function parseCron(text: string): Schedule | null {
  const parts = text.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  // 7 is Sunday as well as 0.
  const weekday = field(parts[4], 0, 7);
  const [minute, hour, day, month] = [field(parts[0], 0, 59), field(parts[1], 0, 23), field(parts[2], 1, 31), field(parts[3], 1, 12)];
  if (!minute || !hour || !day || !month || !weekday) return null;
  weekday[0] ||= weekday[7];
  return { minute, hour, day, month, weekday, eitherDay: parts[2] !== '*' && parts[4] !== '*' };
}

const offsetOf = (zone: string): number | null => (zone === 'Asia/Kolkata' || zone === 'Asia/Calcutta' ? IST_OFFSET_MS : /^(?:Etc\/)?UTC$/.test(zone) ? 0 : null);

function falls(schedule: Schedule, at: number, offset: number): boolean {
  const date = new Date(at + offset);
  const [day, weekday] = [schedule.day[date.getUTCDate()], schedule.weekday[date.getUTCDay()]];
  return schedule.minute[date.getUTCMinutes()] && schedule.hour[date.getUTCHours()] && schedule.month[date.getUTCMonth() + 1] && (schedule.eitherDay ? day || weekday : day && weekday);
}

/** Runs due in `[from, to)`. At most forty days are looked through; null for a schedule or zone it cannot read. */
export function runsBetween(text: string, zone: string, from: number, to: number): number[] | null {
  const schedule = parseCron(text);
  const offset = offsetOf(zone);
  if (!schedule || offset === null) return null;
  const out: number[] = [];
  const end = Math.min(to, from + 40 * 86_400_000);
  for (let at = Math.ceil(from / MINUTE_MS) * MINUTE_MS; at < end; ) {
    const date = new Date(at + offset);
    // Whole hours that cannot match are stepped over.
    if (!schedule.hour[date.getUTCHours()] || !schedule.month[date.getUTCMonth() + 1]) {
      at += (60 - date.getUTCMinutes()) * MINUTE_MS;
      continue;
    }
    if (falls(schedule, at, offset)) out.push(at);
    at += MINUTE_MS;
  }
  return out;
}
export const nextRun = (text: string, zone: string, after: number): number | null => runsBetween(text, zone, after + 1, after + 40 * 86_400_000)?.[0] ?? null;

/**
 * The first run a job should have made and did not, or null. Counted from its last start, and not from
 * the last time it was due: that one is new every few minutes, and a dead job would never be late.
 */
export function firstMissed({ schedule, zone, lastAttempt, since }: { schedule: string; zone: string; lastAttempt: number | null; since: number | null }, now: number): number | null {
  // Never started, and nobody knows when it was made: nothing can be said.
  if (lastAttempt === null && since === null) return null;
  const due = nextRun(schedule, zone, Math.max((lastAttempt ?? 0) + MINUTE_MS, since ?? 0));
  return due !== null && due <= now ? due : null;
}
