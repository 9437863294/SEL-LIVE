import 'server-only';

/** A stretch of time of the app itself: stored days, stored hours, and the log for what is newer. */

import { hasReports, mergeParts, type Part, type Parts } from '../app/tally';
import type { AppMeta } from '../app/views';
import type { MonitoringSettings } from '../settings';
import { DAY_MS, HOUR_MS, SLOT_MS, dayKeyOf, floorDay, floorHour, isRangePreset, resolveRange, type TimeRange } from '../time';
import type { Resource } from '../types';
import { readApp, type AppReading } from './app-collector';
import { readAppCheckpoint, readAppDays, readAppHours } from './app-store';
import { ShortCache } from './cache';
import { loadSettings, projectsOf, readResources, type Checkpoint } from './store';
import { optionOf, pickService } from './views';

const STALE_AFTER = 2 * HOUR_MS + 30 * 60_000;
/** A screen waits for this many pages of a thousand requests at most. */
const LIVE_PAGES = 5;
/** Log entries can be read a few seconds after they were written. */
const SETTLE_MS = 60_000;

const live = new ShortCache<AppReading>(90_000, 12);
export const forgetAppLive = (): void => live.clear();
const readLive = (project: string, from: number, to: number, step: number) => live.get(`${project}|${from}|${step}|${Math.floor(to / 120_000)}`, () => readApp(project, from, to, { step, most: LIVE_PAGES }));

export interface AppFrame {
  settings: MonitoringSettings;
  range: TimeRange;
  project: string | null;
  resources: Resource[];
  service: Resource | null;
  checkpoint: Checkpoint;
  meta: AppMeta;
  now: number;
}

export async function appFrame(query: URLSearchParams, now: number): Promise<AppFrame> {
  const settings = await loadSettings();
  const projects = projectsOf(settings);
  const resources = await readResources(settings);
  const services = resources.filter((resource) => resource.kind === 'run');
  const service = pickService(services, query.get('service'), settings, null);
  const project = service?.project ?? projects[0]?.id ?? null;
  const checkpoint = await readAppCheckpoint(project ?? '-');
  const asked = query.get('range');
  const preset = isRangePreset(asked) ? asked : 'today';
  let range = resolveRange(preset, preset === '15m' || preset === '30m' || preset === '1h' ? now - SETTLE_MS : now, { from: query.get('from'), to: query.get('to') });
  // Kept by the hour, so a chosen period is widened to whole hours; the shortest are read from the log to the minute.
  if (range.to - range.from > HOUR_MS || preset === 'custom') {
    const [from, previousFrom] = [floorHour(range.from), floorHour(range.previous.from)];
    range = { ...range, from, grain: range.to - from > 2 * DAY_MS ? 'day' : 'hour', previous: { from: previousFrom, to: Math.max(previousFrom, floorHour(range.previous.to)) } };
  } else range = { ...range, grain: 'slot' };
  return {
    settings,
    range,
    project,
    resources,
    service,
    checkpoint,
    now,
    meta: {
      range,
      services: services.map(optionOf),
      service: service?.id ?? null,
      now,
      lastCollectedAt: checkpoint.lastSuccessAt,
      lastAttemptAt: checkpoint.lastAttemptAt,
      collectionError: checkpoint.lastError,
      stale: checkpoint.lastSuccessAt !== null && now - checkpoint.lastSuccessAt > STALE_AFTER,
      dataFrom: checkpoint.dataFrom,
      backfilling: checkpoint.forwardTo !== null && !checkpoint.backfillDone,
      completeness: null,
      live: service ? { state: 'ok', message: null, at: now } : { state: 'off', message: project ? 'No service is known yet. The first hourly collection finds it.' : 'No Google Cloud project is set up.', at: null },
      refreshSeconds: settings.refreshSeconds,
      cut: false,
    },
  };
}

/** The log itself for what is not stored: the minutes of a short period, or the newest hours. Problems go into the meta. */
export async function readUnstored(f: AppFrame): Promise<AppReading | null> {
  if (!f.project) return null;
  const end = Math.min(f.range.to, f.now - SETTLE_MS);
  const [from, step] = f.range.grain === 'slot' ? [f.range.from, SLOT_MS] : [Math.max(floorHour(f.range.from), f.checkpoint.forwardTo ?? 0, floorHour(f.now) - 2 * HOUR_MS), HOUR_MS];
  return from < end ? readNoted(f, from, f.range.grain === 'slot' ? f.range.to : end, step) : null;
}
async function readNoted(f: AppFrame, from: number, to: number, step: number): Promise<AppReading | null> {
  const reading = await readLive(f.project!, from, to, step);
  if (reading.error) {
    f.meta.live = { state: reading.error.kind === 'notConnected' ? 'off' : 'error', message: reading.error.message, at: null };
    return null;
  }
  if (reading.cut) f.meta.cut = true;
  return reading;
}
/** Since when browsers and the tracker report, as far as these rows and the collection know. */
export const reportsFrom = (f: AppFrame, rows: readonly AppRow[]): number => Math.min(f.checkpoint.reportsFrom ?? Infinity, rows.find((row) => hasReports(row.parts))?.t ?? Infinity);

export interface AppRow {
  t: number;
  /** Null: nothing was collected for it. */
  parts: Parts | null;
}
export interface AppStretch {
  rows: AppRow[];
  total: Parts;
  /** Hours there are figures for. */
  hours: number;
}

/**
 * The parts of one service in `[from, to)`. What the log cannot give any more or yet is null in its
 * row; a problem reading it is noted in the frame's meta, once for every part of a screen.
 */
export async function loadApp(f: AppFrame, parts: readonly Part[], from: number, to: number, grain = f.range.grain, owner: string | null = f.service?.id ?? null): Promise<AppStretch> {
  const step = grain === 'slot' ? SLOT_MS : grain === 'hour' ? HOUR_MS : DAY_MS;
  const starts: number[] = [];
  for (let t = grain === 'slot' ? from : grain === 'hour' ? floorHour(from) : floorDay(from); t < to; t += step) starts.push(t);
  if (!f.project || !owner) return { rows: starts.map((t) => ({ t, parts: null })), total: mergeParts([]), hours: 0 };

  /** By the start of each stretch; what was not read any more is not in it, so that it is a gap. */
  const fromLog = async (start: number, end: number, size: number, wanted: readonly number[]): Promise<Map<number, Parts>> => {
    const reading = await readNoted(f, start, end, size);
    const found = reading?.services.get(owner)?.stretches;
    return new Map(reading ? wanted.filter((t) => !reading.cut || t < reading.readTo).map((t) => [t, found?.get(t) ?? mergeParts([])]) : []);
  };

  if (grain === 'slot') {
    const found = await fromLog(from, to, SLOT_MS, starts);
    return { rows: starts.map((t) => ({ t, parts: found.get(t) ?? null })), total: mergeParts(found.values()), hours: (found.size * SLOT_MS) / HOUR_MS };
  }

  // Sessions are counted as each hour ends, whatever became of the log.
  const counted = parts.every((part) => part === 'sessions');
  const dataFrom = counted ? 0 : f.checkpoint.dataFrom;
  const collectedTo = counted ? floorHour(f.now) : (f.checkpoint.forwardTo ?? 0);
  const hours: number[] = [];
  for (let hour = floorHour(from); hour < to; hour += HOUR_MS) hours.push(hour);
  const stored = hours.filter((hour) => hour < collectedTo && dataFrom !== null && hour >= floorHour(dataFrom));
  const wholeDays = [...new Set(stored.map(floorDay))].filter((day) => day >= from && day + DAY_MS <= Math.min(to, collectedTo) && grain === 'day');
  const byDay = new Map((await readAppDays(owner, parts, wholeDays.map(dayKeyOf))).flatMap((value, i) => (value ? [[wholeDays[i], value] as const] : [])));
  // A day of sessions without its document was never counted: its hours need not be asked for.
  const loose = stored.filter((hour) => !byDay.has(floorDay(hour)) && !(counted && grain === 'day' && hour < floorDay(f.now) - DAY_MS));
  const byHour = new Map((await readAppHours(owner, parts, loose)).flatMap((value, i) => (value ? [[loose[i], value] as const] : [])));

  // The hour still running, and any the collection has not come to; not so many that a screen waits.
  const newest = hours.filter((hour) => hour >= collectedTo && hour >= floorHour(f.now) - 2 * HOUR_MS);
  if (newest.length && !counted) {
    for (const [hour, found] of await fromLog(newest[0], Math.min(to, f.now - SETTLE_MS), HOUR_MS, newest)) byHour.set(hour, found);
  }

  const pick = (value: Partial<Parts>): Parts => ({ ...mergeParts([]), ...value });
  const rows = starts.map((t): AppRow => {
    if (grain === 'hour') return { t, parts: byHour.has(t) ? pick(byHour.get(t)!) : null };
    if (byDay.has(t)) return { t, parts: pick(byDay.get(t)!) };
    const own = [...byHour].filter(([hour]) => floorDay(hour) === t).map(([, value]) => value);
    return { t, parts: own.length ? mergeParts(own) : null };
  });
  return { rows, total: mergeParts(rows.flatMap((row) => (row.parts ? [row.parts] : []))), hours: byDay.size * 24 + byHour.size };
}

/**
 * The period before, and the same whole hours of this one: an hour still running is not set against
 * a whole one. Null unless all of the period before was collected.
 */
export async function loadBefore(f: AppFrame, parts: readonly Part[], current: AppStretch): Promise<{ before: AppStretch; same: AppStretch } | null> {
  const { previous, grain, from, to } = f.range;
  const known = grain === 'slot' || (f.checkpoint.dataFrom !== null && f.checkpoint.dataFrom <= previous.from);
  if (!known || previous.to <= previous.from) return null;
  const length = previous.to - previous.from;
  const [before, same] = await Promise.all([loadApp(f, parts, previous.from, previous.to), grain === 'slot' || from + length >= to ? current : loadApp(f, parts, from, from + length)]);
  return before.hours ? { before, same } : null;
}

/** How much of the period there are figures for, of the part since the history starts. */
export function noteCompleteness(f: AppFrame, stretch: AppStretch): AppMeta {
  const start = f.range.grain === 'slot' ? f.range.from : Math.max(f.range.from, f.checkpoint.dataFrom ?? f.now);
  const hours = Math.ceil((f.range.to - start) / HOUR_MS);
  f.meta.completeness = f.range.grain === 'slot' ? stretch.rows.filter((row) => row.parts).length / Math.max(1, stretch.rows.length) : hours > 0 ? Math.min(1, stretch.hours / hours) : null;
  return f.meta;
}
