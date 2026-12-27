/**
 * The sums behind the Windows Agent dashboard and live board. Pure, so they run under `node --test`.
 *
 * Software is ranked here and people never are: departments come back alphabetical, and nothing in
 * this file orders anybody by hours.
 */

import type { AppCategory, WindowsAppCatalogEntry, WindowsDailyActivity } from './windows-agent-model.ts';
import { canViewActivityOf, resolveActivityScope, type WindowsAgentViewer } from './windows-agent-permissions.ts';
import { latenessOf } from './windows-agent-reports.ts';
import { defaultCategoryFor, resolveApplicationName } from './windows-agent-rules.ts';

type Day = Pick<
  WindowsDailyActivity,
  | 'userId'
  | 'workDate'
  | 'sessionSeconds'
  | 'activeSeconds'
  | 'idleSeconds'
  | 'extendedIdleSeconds'
  | 'lockedSeconds'
  | 'lateLogin'
  | 'lateByMinutes'
  | 'firstLoginAt'
  | 'correction'
  | 'hasUncleanSession'
>;

const seconds = (value: unknown): number => Math.max(0, Number(value) || 0);

/* ── the headline ────────────────────────────────────────────────────────────────────────────── */

/** Whether a day started late, by the same reckoning as the attendance report, corrections included. */
export const isLate = (day: Parameters<typeof latenessOf>[0]): boolean => latenessOf(day).late;

/** Whether nobody knows when the day ended. Once somebody has entered the time, it is known. */
export const hasNoSignOut = (day: Pick<WindowsDailyActivity, 'hasUncleanSession' | 'correction'>): boolean =>
  day.hasUncleanSession && !day.correction?.lastLogoutAt;

export interface PeriodTotals {
  /** Different people, however many days each signed in. */
  people: number;
  /** One for each person on each day: what an average has to be taken over. */
  personDays: number;
  sessionSeconds: number;
  activeSeconds: number;
  idleSeconds: number;
  lockedSeconds: number;
  /** Over the days people signed in, so somebody on leave does not lower it. */
  averageActiveSeconds: number;
  late: number;
  unclean: number;
}

export function totalsOf(rows: readonly Day[]): PeriodTotals {
  const sum = (pick: (row: Day) => number) => rows.reduce((all, row) => all + pick(row), 0);
  const activeSeconds = sum((row) => seconds(row.activeSeconds));
  return {
    people: new Set(rows.map((row) => row.userId)).size,
    personDays: rows.length,
    sessionSeconds: sum((row) => seconds(row.sessionSeconds)),
    activeSeconds,
    idleSeconds: sum((row) => seconds(row.idleSeconds) + seconds(row.extendedIdleSeconds)),
    lockedSeconds: sum((row) => seconds(row.lockedSeconds)),
    averageActiveSeconds: rows.length ? Math.round(activeSeconds / rows.length) : 0,
    late: rows.filter(isLate).length,
    unclean: rows.filter(hasNoSignOut).length,
  };
}

/* ── day by day ──────────────────────────────────────────────────────────────────────────────── */

export interface DayFigures {
  day: string;
  activeSeconds: number;
  idleSeconds: number;
  lockedSeconds: number;
  /** Everybody signed in that day is either on time or late. */
  onTime: number;
  late: number;
}

/** One entry for every day asked for, so a Sunday with nobody in stays on the axis as a gap. */
export function figuresByDay(rows: readonly Day[], days: readonly string[]): DayFigures[] {
  const byDay = new Map<string, DayFigures>(
    days.map((day) => [day, { day, activeSeconds: 0, idleSeconds: 0, lockedSeconds: 0, onTime: 0, late: 0 }]),
  );
  for (const row of rows) {
    const figures = byDay.get(row.workDate);
    if (!figures) continue;
    figures.activeSeconds += seconds(row.activeSeconds);
    figures.idleSeconds += seconds(row.idleSeconds) + seconds(row.extendedIdleSeconds);
    figures.lockedSeconds += seconds(row.lockedSeconds);
    if (isLate(row)) figures.late += 1;
    else figures.onTime += 1;
  }
  return [...byDay.values()];
}

/* ── programs ────────────────────────────────────────────────────────────────────────────────── */

export interface ProgramFigures {
  /** Largest first. The rest are one figure, so the shares still add up to the whole. */
  programs: { name: string; category: AppCategory; seconds: number }[];
  others: { count: number; seconds: number };
  categories: { category: AppCategory; seconds: number }[];
  totalSeconds: number;
}

/**
 * Time in front, per program, under the catalogue's names and categories.
 *
 * The catalogue as it stands now rather than as it stood on the day: a program classified this
 * morning should not leave last week's hours under "Unclassified". Two executables with one name —
 * a program and its helper — are one program to whoever reads this.
 */
export function programsOf(
  rows: readonly Pick<WindowsDailyActivity, 'applicationSummary'>[],
  catalogue: readonly Pick<WindowsAppCatalogEntry, 'id' | 'displayName' | 'category'>[],
  topN = 8,
): ProgramFigures {
  const known = new Map(catalogue.map((entry) => [entry.id, entry]));
  const byName = new Map<string, { name: string; category: AppCategory; seconds: number }>();
  const byCategory = new Map<AppCategory, number>();

  for (const row of rows) {
    for (const [processKey, value] of Object.entries(row.applicationSummary ?? {})) {
      const spent = seconds(value);
      if (!spent) continue;
      const entry = known.get(processKey);
      const name = resolveApplicationName(processKey, null, entry?.displayName);
      const category = entry?.category ?? defaultCategoryFor(processKey);
      const program = byName.get(name) ?? { name, category, seconds: 0 };
      program.seconds += spent;
      byName.set(name, program);
      byCategory.set(category, (byCategory.get(category) ?? 0) + spent);
    }
  }

  const ordered = [...byName.values()].sort((a, b) => b.seconds - a.seconds || a.name.localeCompare(b.name));
  const rest = ordered.slice(topN);
  return {
    programs: ordered.slice(0, topN),
    others: { count: rest.length, seconds: rest.reduce((all, program) => all + program.seconds, 0) },
    categories: [...byCategory].map(([category, spent]) => ({ category, seconds: spent })).sort((a, b) => b.seconds - a.seconds),
    totalSeconds: ordered.reduce((all, program) => all + program.seconds, 0),
  };
}

/* ── departments ─────────────────────────────────────────────────────────────────────────────── */

export const NO_DEPARTMENT = 'No department';

/** Active hours by department, in alphabetical order on purpose: hours are not a league table. */
export function departmentHours<T extends Pick<Day, 'activeSeconds'>>(
  rows: readonly T[],
  departmentOf: (row: T) => string | null | undefined,
): { name: string; activeSeconds: number }[] {
  const byName = new Map<string, number>();
  for (const row of rows) {
    const name = departmentOf(row)?.trim() || NO_DEPARTMENT;
    byName.set(name, (byName.get(name) ?? 0) + seconds(row.activeSeconds));
  }
  return [...byName]
    .map(([name, activeSeconds]) => ({ name, activeSeconds }))
    .sort((a, b) => Number(a.name === NO_DEPARTMENT) - Number(b.name === NO_DEPARTMENT) || a.name.localeCompare(b.name));
}

/* ── the live board ──────────────────────────────────────────────────────────────────────────── */

/**
 * Whether an open session is shown to this viewer.
 *
 * Live Users is a grant of its own — the whole office, right now — and the database rules already
 * hand its holder every open session. Narrowing those rows to the *activity* scope left somebody
 * holding Live Users alone with a board showing only themselves. A department manager is still kept
 * to their department: that is what their activity grant says about whom they manage.
 */
export function showsOnLiveBoard(viewer: WindowsAgentViewer, subject: { userId: string; departmentId: string | null }): boolean {
  const { kind } = resolveActivityScope(viewer);
  return kind === 'DEPARTMENT' || kind === 'TEAM' ? canViewActivityOf(viewer, subject) : true;
}
