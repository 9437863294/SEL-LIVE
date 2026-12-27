/**
 * Where a day's spells are drawn, and how its list is grouped (§10). Pure, so it runs under
 * `node --test`.
 *
 * Every spell is placed by the instant it started, against one scale for the whole day. Laying them
 * end to end instead — which is what the strip used to do — drew everything after a lunch break or
 * a restart too early, by exactly the length of the gap.
 */

import type { ActivityClassification } from './windows-agent-model.ts';
import type { TimelineEntry } from './windows-agent-rules.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** India's clock hours fall on the half hour of UTC, so whole hours are counted from here. */
const INDIA_OFFSET = 330 * MINUTE;

/** Shorter than this and a break in the record is the agent changing windows, not an absence. */
export const MIN_GAP_SECONDS = 60;
/** The list names only gaps worth reading; the strip draws them all. */
export const MIN_LISTED_GAP_SECONDS = 5 * 60;

export interface TimelineGap {
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
}

interface Placed {
  leftPercent: number;
  widthPercent: number;
}

export interface TimelineLayout {
  /** The scale's ends, on whole clock hours in India. */
  start: number;
  end: number;
  spells: (Placed & { entry: TimelineEntry })[];
  gaps: (Placed & { gap: TimelineGap })[];
  hours: { at: number; leftPercent: number }[];
}

const hourStart = (ms: number): number => Math.floor((ms + INDIA_OFFSET) / HOUR) * HOUR - INDIA_OFFSET;

/** The entries that can be drawn, earliest first. */
function usable(entries: readonly TimelineEntry[]): { entry: TimelineEntry; from: number; to: number }[] {
  return entries
    .map((entry) => ({ entry, from: Date.parse(entry.startedAt), to: Date.parse(entry.endedAt) }))
    .filter(({ from, to }) => Number.isFinite(from) && Number.isFinite(to) && to > from)
    .sort((left, right) => left.from - right.from);
}

/** The stretches between the first and the last spell in which nothing at all was recorded. */
export function timelineGaps(entries: readonly TimelineEntry[], minimumSeconds = MIN_GAP_SECONDS): TimelineGap[] {
  const gaps: TimelineGap[] = [];
  let reached: number | null = null;
  for (const { from, to } of usable(entries)) {
    if (reached !== null && from - reached >= minimumSeconds * 1000) {
      gaps.push({
        startedAt: new Date(reached).toISOString(),
        endedAt: new Date(from).toISOString(),
        durationSeconds: Math.round((from - reached) / 1000),
      });
    }
    // Two computers on one day overlap; the later end is how far the record reaches.
    reached = reached === null ? to : Math.max(reached, to);
  }
  return gaps;
}

/** Hours between labels, so that a long day has no more of them than a phone has room for. */
function hourStep(hours: number, mostLabels: number): number {
  return [1, 2, 3, 4, 6, 12].find((step) => Math.floor(hours / step) + 1 <= mostLabels) ?? 24;
}

/** Null when there is nothing to draw. */
export function layoutTimeline(entries: readonly TimelineEntry[], options: { mostLabels?: number } = {}): TimelineLayout | null {
  const drawn = usable(entries);
  if (!drawn.length) return null;

  const start = hourStart(drawn[0].from);
  const last = Math.max(...drawn.map(({ to }) => to));
  const end = hourStart(last) === last ? last : hourStart(last) + HOUR;
  const length = end - start;
  const place = (from: number, to: number): Placed => ({
    leftPercent: ((from - start) / length) * 100,
    widthPercent: ((to - from) / length) * 100,
  });

  const step = hourStep(length / HOUR, options.mostLabels ?? 7) * HOUR;
  const hours: TimelineLayout['hours'] = [];
  for (let at = start; at <= end; at += step) hours.push({ at, leftPercent: ((at - start) / length) * 100 });

  return {
    start,
    end,
    spells: drawn.map(({ entry, from, to }) => ({ entry, ...place(from, to) })),
    gaps: timelineGaps(entries).map((gap) => ({ gap, ...place(Date.parse(gap.startedAt), Date.parse(gap.endedAt)) })),
    hours,
  };
}

/* ── the list under the strip ────────────────────────────────────────────────────────────────── */

export type TimelineFilter = 'ALL' | 'ACTIVE' | 'IDLE' | 'LOCKED';

const MATCHES: Record<Exclude<TimelineFilter, 'ALL'>, readonly ActivityClassification[]> = {
  ACTIVE: ['ACTIVE'],
  IDLE: ['IDLE', 'EXTENDED_IDLE'],
  LOCKED: ['LOCKED'],
};

export const matchesFilter = (entry: Pick<TimelineEntry, 'classification'>, filter: TimelineFilter): boolean =>
  filter === 'ALL' || MATCHES[filter].includes(entry.classification);

export type TimelineRow = { kind: 'spell'; at: number; entry: TimelineEntry } | { kind: 'gap'; at: number; gap: TimelineGap };

export interface TimelineHour {
  /** The start of the clock hour. */
  at: number;
  rows: TimelineRow[];
  spells: number;
  activeSeconds: number;
}

/**
 * The day's spells under the clock hour each began in. A spell that runs past the hour stays where
 * it started: splitting it would show one stretch of work as two. Gaps are listed only with
 * everything else, since "nothing recorded" is not active, idle or locked.
 */
export function timelineByHour(entries: readonly TimelineEntry[], filter: TimelineFilter = 'ALL'): TimelineHour[] {
  const rows: TimelineRow[] = usable(entries)
    .filter(({ entry }) => matchesFilter(entry, filter))
    .map(({ entry, from }) => ({ kind: 'spell', at: from, entry }));
  if (filter === 'ALL') {
    for (const gap of timelineGaps(entries, MIN_LISTED_GAP_SECONDS)) rows.push({ kind: 'gap', at: Date.parse(gap.startedAt), gap });
  }
  rows.sort((left, right) => left.at - right.at);

  const hours = new Map<number, TimelineHour>();
  for (const row of rows) {
    const at = hourStart(row.at);
    const hour = hours.get(at) ?? { at, rows: [], spells: 0, activeSeconds: 0 };
    hour.rows.push(row);
    if (row.kind === 'spell') {
      hour.spells += 1;
      if (row.entry.classification === 'ACTIVE') hour.activeSeconds += row.entry.durationSeconds;
    }
    hours.set(at, hour);
  }
  return [...hours.values()];
}
