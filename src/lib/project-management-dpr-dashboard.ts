/**
 * Daily Progress — the dashboard's readings.
 *
 * Everything here is derived from the register through the planning engine
 * (`project-management-dpr-plan.ts`): no figure is invented, and quantities in different units are
 * never added — anything shown across lines is a share of each line's own plan. Drafts are not
 * counted, as everywhere in the register; the filing calendar is the one place a draft shows, as a
 * draft.
 *
 * Pure — no Firebase, no React — so it is tested with `node --experimental-strip-types --test`.
 */

import {
  DPR_SCOPES,
  addDays,
  daysInRange,
  dprNumber,
  eachDayInRange,
  filterDprEntries,
  parseIsoDate,
  type DprDateRange,
  type DprEntry,
  type DprScope,
  type DprTarget,
} from "./project-management-dpr.ts";
import {
  buildDprBoard,
  dprCalendar,
  dprShortDate,
  isValidRange,
  type DprAchievementBasis,
  type DprBoard,
  type DprBoardItem,
  type DprBoardRow,
  type DprLineStatus,
  type DprPlan,
  type DprSettings,
} from "./project-management-dpr-plan.ts";
import {
  describeDprScheduleShort,
  dprIsRecordingDay,
  dprScheduleIsDaily,
  dprScopeScheduleOf,
  dprSheetCover,
} from "./project-management-dpr-schedule.ts";
import { dprScopeFirstUse } from "./project-management-dpr-due.ts";

const tidy = (value: number): number => Math.round(value * 1e6) / 1e6;

/* ── Headline ───────────────────────────────────────────────────────────────────────────────── */

export interface DprProgressReading {
  /** The day the reading is taken: today, or the period's last day once it has ended. */
  date: string;
  /** Cumulative plan by that day, as a share of the whole period's plan. */
  plannedPct: number;
  actualPct: number;
}

/**
 * Where the period stands today on the S-curve: how much of the period plan should be done by now,
 * and how much is. null before the period starts, or when nothing is planned in it.
 */
export function dprProgressAt(board: DprBoard, today: string): DprProgressReading | null {
  if (board.curve.length === 0 || !isValidRange(board.range)) return null;
  if (today < board.range.startDate) return null;
  const date = board.range.endDate < today ? board.range.endDate : today;
  const point = board.curve.find((candidate) => candidate.date === date);
  if (!point) return null;
  // The board's own to-date shares, which count each scope's plan only up to the day it is
  // recorded up to (its schedule) — the same as the curve's point for a daily scope.
  const { plannedToDatePct, actualToDatePct } = board.stats;
  return {
    date,
    plannedPct: plannedToDatePct ?? point.plannedPct,
    actualPct: actualToDatePct ?? point.actualPct ?? 0,
  };
}

/* ── Lines ──────────────────────────────────────────────────────────────────────────────────── */

export interface DprLineAchievementBar {
  id: string;
  /** A short axis label: the BOQ number, else the start of the description. */
  label: string;
  /** The BOQ SL No itself ("" when the line has none), for the tooltip's own SL No line. */
  boqSlNo: string;
  description: string;
  unit: string;
  /** actual ÷ plan to date, in percent. */
  pct: number;
  status: DprLineStatus;
  planToDate: number;
  actual: number;
}

const shortLabel = (row: DprBoardRow): string => {
  const { boqSlNo, erpSlNo, description } = row.item;
  if (boqSlNo) return boqSlNo;
  if (erpSlNo) return erpSlNo;
  const text = String(description ?? "").trim();
  return text.length > 18 ? `${text.slice(0, 17)}…` : text || "BOQ line";
};

/** Lines already due, worst achievement first — the bars worth reading first. */
export function lineAchievementBars(board: DprBoard, limit = 10): DprLineAchievementBar[] {
  return board.rows
    .filter((row) => row.planToDate > 0 && row.achievementPct !== null)
    .sort(
      (a, b) =>
        (a.achievementPct ?? 0) - (b.achievementPct ?? 0) ||
        a.item.boqSlNo.localeCompare(b.item.boqSlNo, undefined, { numeric: true }),
    )
    .slice(0, limit)
    .map((row) => ({
      id: row.item.id,
      label: shortLabel(row),
      boqSlNo: row.item.boqSlNo || row.item.erpSlNo || "",
      description: row.item.description,
      unit: row.item.unit,
      pct: tidy(row.achievementPct ?? 0),
      status: row.status,
      planToDate: row.planToDate,
      actual: row.actual,
    }));
}

/** Lines behind plan, furthest behind first (lowest achievement, then the largest balance). */
export function furthestBehind(board: DprBoard, limit = 5): DprBoardRow[] {
  return board.rows
    .filter((row) => row.status === "behind")
    .sort(
      (a, b) =>
        (a.achievementPct ?? 0) - (b.achievementPct ?? 0) ||
        b.planToDate - b.actual - (a.planToDate - a.actual),
    )
    .slice(0, limit);
}

/* ── Site diary per day ─────────────────────────────────────────────────────────────────────── */

export interface DprDiaryDay {
  date: string;
  label: string;
  /** Headcount across the day's counted sheets. */
  headcount: number;
  lostHours: number;
  /** Whether any counted sheet was filed for the day. */
  reported: boolean;
}

/** Headcount and lost time per day, up to today — days not yet lived have nothing to show. */
export function buildDprDiaryDays(input: {
  entries: readonly DprEntry[];
  range: DprDateRange;
  scope?: DprScope;
  today: string;
}): DprDiaryDay[] {
  const { entries, range, scope, today } = input;
  if (!isValidRange(range) || range.startDate > today) return [];
  const last = range.endDate < today ? range.endDate : today;
  const byDate = new Map<string, { headcount: number; lostHours: number }>();
  for (const entry of filterDprEntries(entries, { scope, range: { startDate: range.startDate, endDate: last } })) {
    const day = byDate.get(entry.date) ?? { headcount: 0, lostHours: 0 };
    day.headcount += (entry.manpower ?? []).reduce((sum, line) => sum + dprNumber(line?.count), 0);
    day.lostHours += dprNumber(entry.lostTimeHours);
    byDate.set(entry.date, day);
  }
  return eachDayInRange(range.startDate, last).map((date) => {
    const day = byDate.get(date);
    return {
      date,
      label: dprShortDate(date),
      headcount: tidy(day?.headcount ?? 0),
      lostHours: tidy(day?.lostHours ?? 0),
      reported: Boolean(day),
    };
  });
}

/* ── Filing calendar ────────────────────────────────────────────────────────────────────────── */

/**
 * One scope's sheet for one day:
 *  - `submitted`, or still a `draft`;
 *  - `missing` — a past recording day with nothing filed (a gap);
 *  - `due` — today is a recording day and nothing is filed yet (not a gap until the day is over);
 *  - `future` — an upcoming recording day;
 *  - `off` — not expected: not one of the scope's recording days (a non-working day, a day off its
 *    weekly or specific-days schedule) or outside the project's dates, past or future.
 */
export type DprFilingState = "submitted" | "draft" | "missing" | "due" | "future" | "off";

/** In the order the legend lists them. */
export const DPR_FILING_STATES: readonly DprFilingState[] = ["submitted", "draft", "missing", "due", "future", "off"];

export interface DprFilingDay {
  date: string;
  /** Day of the month. */
  day: number;
  /** 0 = Monday … 6 = Sunday, the column it sits in. */
  column: number;
  isToday: boolean;
  states: Partial<Record<DprScope, DprFilingState>>;
}

/** One sheet a scope is expected to (or did) file: a mark in the week-by-week view. */
export interface DprFilingMark {
  date: string;
  state: DprFilingState;
  isToday: boolean;
  /** The days the sheet covers — the week for a weekly scope, its own day for a daily one. */
  cover: DprDateRange;
}

/** One Monday-first week of the shown days, with each scope's sheets in it (none for "off" days). */
export interface DprFilingWeek {
  /** The week's first and last shown day (a partial week at either end of the period). */
  startDate: string;
  endDate: string;
  isCurrent: boolean;
  marks: Partial<Record<DprScope, DprFilingMark[]>>;
}

export interface DprFilingCalendar {
  /** The days actually shown — the whole period, or its most recent `maxDays` when longer. */
  range: DprDateRange;
  truncated: boolean;
  scopes: DprScope[];
  /**
   * Every scope shown records every working day. When one records weekly or on chosen days, the
   * dashboard shows `weekRows` — a sheet per recording day — rather than a cell for every day.
   */
  daily: boolean;
  /** Each scope's schedule in words: "every working day", "weekly on Sat", "on Mon, Thu". */
  scheduleText: Partial<Record<DprScope, string>>;
  /** Monday-first weeks; null pads the days before the first and after the last. */
  weeks: Array<Array<DprFilingDay | null>>;
  /**
   * The same weeks, each scope's sheets only: recording days, and any day a sheet was filed on. A
   * part week at either end with no sheet for any scope is left out.
   */
  weekRows: DprFilingWeek[];
  /** Per scope, how many shown days are in each state. */
  counts: Partial<Record<DprScope, Record<DprFilingState, number>>>;
}

const emptyCounts = (): Record<DprFilingState, number> => ({
  submitted: 0,
  draft: 0,
  missing: 0,
  due: 0,
  future: 0,
  off: 0,
});

/** The window a long period is cut to: `maxDays` ending today (or the period's end). */
function filingWindow(range: DprDateRange, today: string, maxDays: number): DprDateRange {
  if (daysInRange(range.startDate, range.endDate) <= maxDays) return range;
  const anchor = today < range.startDate ? range.startDate : today > range.endDate ? range.endDate : today;
  let startDate = addDays(anchor, -(maxDays - 1));
  if (startDate < range.startDate) startDate = range.startDate;
  let endDate = addDays(startDate, maxDays - 1);
  if (endDate > range.endDate) endDate = range.endDate;
  return { startDate, endDate };
}

export function buildDprFilingCalendar(input: {
  entries: readonly DprEntry[];
  /** The recording schedule, where given, decides each scope's expected days; else every working day. */
  settings: Pick<DprSettings, "weeklyOff" | "holidays"> & Partial<Pick<DprSettings, "recordingSchedule">>;
  range: DprDateRange;
  scopes: readonly DprScope[];
  today: string;
  projectDates?: DprDateRange;
  maxDays?: number;
  /**
   * The projections. Given, a scope's days before its first projection or sheet are not expected
   * (it had not started), as the recording status counts them — so the two never disagree.
   */
  targets?: readonly Pick<DprTarget, "scope" | "startDate">[];
}): DprFilingCalendar {
  const { entries, settings, range, today, projectDates, targets } = input;
  const scopes = DPR_SCOPES.filter((scope) => input.scopes.includes(scope));
  const counts: DprFilingCalendar["counts"] = Object.fromEntries(
    scopes.map((scope) => [scope, emptyCounts()]),
  );
  const scheduleFor = (scope: DprScope) => dprScopeScheduleOf(settings.recordingSchedule, scope);
  const daily = scopes.every((scope) => dprScheduleIsDaily(scheduleFor(scope)));
  const scheduleText: DprFilingCalendar["scheduleText"] = Object.fromEntries(
    scopes.map((scope) => [scope, describeDprScheduleShort(scheduleFor(scope))]),
  );
  if (!isValidRange(range) || scopes.length === 0) {
    return { range, truncated: false, scopes, daily, scheduleText, weeks: [], weekRows: [], counts };
  }
  const shown = filingWindow(range, today, input.maxDays ?? 91);
  const calendar = dprCalendar(settings);
  // When each scope started being used; without the projections, every day counts as before.
  const firstUse = new Map(
    scopes.map((scope) => [scope, targets ? dprScopeFirstUse(scope, targets, entries) : ""] as const),
  );
  // Latest status per scope and date. Drafts count here — that a draft exists is the point.
  const sheets = new Map<string, DprEntry["status"]>();
  for (const entry of entries) {
    if (!scopes.includes(entry.scope)) continue;
    const key = `${entry.scope}|${entry.date}`;
    if (sheets.get(key) !== "Submitted") sheets.set(key, entry.status);
  }

  const days: DprFilingDay[] = eachDayInRange(shown.startDate, shown.endDate).map((date) => {
    const parsed = parseIsoDate(date)!;
    const outside =
      (projectDates?.startDate && date < projectDates.startDate) ||
      (projectDates?.endDate && date > projectDates.endDate);
    const states: DprFilingDay["states"] = {};
    for (const scope of scopes) {
      const status = sheets.get(`${scope}|${date}`);
      const recording =
        !outside && dprIsRecordingDay(dprScopeScheduleOf(settings.recordingSchedule, scope), calendar, date);
      // A past day before the scope's first projection or sheet was not a gap: it had not started.
      const started = firstUse.get(scope);
      const notStarted = started === null || (started !== undefined && started !== "" && date < started);
      const state: DprFilingState =
        date > today
          ? recording
            ? "future"
            : "off"
          : status === "Submitted"
            ? "submitted"
            : status === "Draft"
              ? "draft"
              : !recording
                ? "off"
                : date === today
                  ? "due"
                  : notStarted
                    ? "off"
                    : "missing";
      states[scope] = state;
      counts[scope]![state] += 1;
    }
    return {
      date,
      day: parsed.getDate(),
      column: (parsed.getDay() + 6) % 7,
      isToday: date === today,
      states,
    };
  });

  const weeks: DprFilingCalendar["weeks"] = [];
  let week: Array<DprFilingDay | null> = Array.from({ length: days[0]!.column }, () => null);
  for (const day of days) {
    week.push(day);
    if (week.length === 7) {
      weeks.push(week);
      week = [];
    }
  }
  if (week.length > 0) {
    while (week.length < 7) week.push(null);
    weeks.push(week);
  }

  // Week by week, a scope's sheets only: "off" days (not expected, nothing filed) drop out, so a
  // scope recorded weekly shows one sheet a week instead of six days it owes nothing on. A part
  // week at either end of the period with no sheet for any scope (a month starting on a Sunday
  // off, say) is left out; a whole week with none stays, as a week nothing was expected in.
  const weekRows: DprFilingWeek[] = [];
  for (const row of weeks) {
    const shownDays = row.filter((day): day is DprFilingDay => day !== null);
    const marks: DprFilingWeek["marks"] = {};
    for (const scope of scopes) {
      marks[scope] = shownDays
        .filter((day) => (day.states[scope] ?? "off") !== "off")
        .map((day) => ({
          date: day.date,
          state: day.states[scope]!,
          isToday: day.isToday,
          cover: dprSheetCover(scheduleFor(scope), calendar, day.date),
        }));
    }
    const isCurrent = shownDays.some((day) => day.isToday);
    const empty = scopes.every((scope) => marks[scope]!.length === 0);
    if (empty && shownDays.length < 7 && !isCurrent) continue;
    weekRows.push({
      startDate: shownDays[0]!.date,
      endDate: shownDays[shownDays.length - 1]!.date,
      isCurrent,
      marks,
    });
  }

  return {
    range: shown,
    truncated: shown.startDate !== range.startDate || shown.endDate !== range.endDate,
    scopes,
    daily,
    scheduleText,
    weeks,
    weekRows,
    counts,
  };
}

/* ── Scope by scope (Civil, Erection, Supply) ─────────────────────────────────────────────────────────────────── */

export interface DprScopeSplitRow {
  scope: DprScope;
  achievementToDatePct: number | null;
  achievementFullPct: number | null;
  basis: DprAchievementBasis;
  linesDue: number;
  linesBehind: number;
  linesInPeriod: number;
}

/** Each scope read on its own board, for the scopes this project has BOQ lines in. */
export function buildDprScopeSplit(input: {
  items: readonly DprBoardItem[];
  entries: readonly DprEntry[];
  plan: DprPlan;
  settings: DprSettings;
  range: DprDateRange;
  today: string;
}): DprScopeSplitRow[] {
  const { items } = input;
  return DPR_SCOPES.filter((scope) => items.some((item) => item.scope === scope)).map((scope) => {
    const { stats } = buildDprBoard({ ...input, scope });
    return {
      scope,
      achievementToDatePct: stats.achievementToDatePct,
      achievementFullPct: stats.achievementFullPct,
      basis: stats.basis,
      linesDue: stats.linesDue,
      linesBehind: stats.linesBehind,
      linesInPeriod: stats.linesInPeriod,
    };
  });
}

/* ── Coming up ──────────────────────────────────────────────────────────────────────────────── */

export interface DprComingUpDay {
  date: string;
  label: string;
  working: boolean;
}

export interface DprComingUpRow<T extends DprBoardItem = DprBoardItem> {
  item: T;
  total: number;
  /** One quantity per day in `days`. */
  perDay: number[];
}

export interface DprComingUp<T extends DprBoardItem = DprBoardItem> {
  range: DprDateRange;
  days: DprComingUpDay[];
  rows: DprComingUpRow<T>[];
}

/** What the projections ask of each line over the next `days` days, today included. */
export function buildDprComingUp<T extends DprBoardItem>(input: {
  items: readonly T[];
  plan: DprPlan;
  settings: Pick<DprSettings, "weeklyOff" | "holidays">;
  today: string;
  scope?: DprScope;
  days?: number;
}): DprComingUp<T> {
  const { items, plan, settings, today, scope } = input;
  const count = Math.max(1, input.days ?? 7);
  const range = { startDate: today, endDate: addDays(today, count - 1) };
  const calendar = dprCalendar(settings);
  const days = eachDayInRange(range.startDate, range.endDate).map((date) => ({
    date,
    label: dprShortDate(date),
    working: calendar.isWorkingDay(date),
  }));
  const rows: DprComingUpRow<T>[] = [];
  for (const item of items) {
    if (scope && item.scope !== scope) continue;
    const perDay = days.map((day) => plan.onDate(item.id, day.date));
    const total = tidy(perDay.reduce((sum, qty) => sum + qty, 0));
    if (total > 0) rows.push({ item, total, perDay });
  }
  return { range, days, rows };
}
