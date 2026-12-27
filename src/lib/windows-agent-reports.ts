/**
 * The sums behind the Windows Agent reports: attendance rows, one line per person, one per
 * department, one per program, and the days of a chart.
 *
 * Pure, so `node --test` can check them. Everything here reads the daily rollup
 * (`windowsDailyActivity`), one document per person per day, and never the raw spans.
 *
 * ── Three rules that hold throughout ───────────────────────────────────────────────────────────
 *
 *  1. **A clock time is counted from the start of its work date.** A sign-out at 00:30 is minute
 *     1,470 of the day before, not minute 30, so an average is not dragged to the morning by one
 *     late evening. The office's clock is used whatever zone the reader sits in.
 *  2. **People and departments are listed by name.** Sorting them by hours would make a league
 *     table of a measurement (§19). Only programs are ordered by time.
 *  3. **A correction changes what was wrong, not what was measured.** It replaces a sign-in or a
 *     sign-out and what follows from it: late, short, no sign-out. The recorded hours stay.
 */

import { addDays, clockToMinutes, isClockTime, minutesToClock, utcToZonedParts } from './office-hub-time.ts';
import {
  WINDOWS_AGENT_TIME_ZONE,
  attendanceStatusOf,
  defaultCategoryFor,
  instantOfClock,
  resolveApplicationName,
  type AttendanceStatus,
} from './windows-agent-rules.ts';
import type { AppCategory, WindowsAttendanceCorrection, WindowsDailyActivity } from './windows-agent-model.ts';

/** What a person without a department is filed under. */
export const NO_DEPARTMENT = 'No department';

/** The latest a sign-out belongs to the day before: 06:00 the next morning. */
export const LATEST_SIGN_OUT_CLOCK = '06:00';

/* ── clock times ─────────────────────────────────────────────────────────────────────────────── */

const DAY_MS = 86_400_000;
const dayNumber = (day: string): number => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);

/** Minutes from the start of the work date, on the office's clock. Past 1,440 after midnight. */
export function minutesOfWorkDay(instant: string | null | undefined, workDate: string): number | null {
  const ms = instant ? Date.parse(instant) : Number.NaN;
  if (Number.isNaN(ms)) return null;
  const { date, time } = utcToZonedParts(new Date(ms), WINDOWS_AGENT_TIME_ZONE);
  const minutes = clockToMinutes(time);
  if (minutes === null) return null;
  return (dayNumber(date) - dayNumber(workDate)) * 1440 + minutes;
}

/** "09:12 am", and "12:30 am, next day" past midnight. A dash where there is no time. */
export function clockLabel(minutes: number | null): string {
  if (minutes === null) return '—';
  const rounded = Math.round(minutes);
  const [hourText, minuteText] = minutesToClock(rounded).split(':');
  const hour = Number(hourText);
  const label = `${String(hour % 12 === 0 ? 12 : hour % 12).padStart(2, '0')}:${minuteText} ${hour < 12 ? 'am' : 'pm'}`;
  return rounded >= 1440 ? `${label}, next day` : label;
}

/** The office's clock at an instant, as a time field takes it: "09:12". */
export function clockOfInstant(instant: string | null | undefined): string {
  const ms = instant ? Date.parse(instant) : Number.NaN;
  return Number.isNaN(ms) ? '' : utcToZonedParts(new Date(ms), WINDOWS_AGENT_TIME_ZONE).time;
}

const average = (values: readonly number[]): number | null =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

const seconds = (value: number | null | undefined): number => Math.max(0, Number(value) || 0);

/* ── one person's day ────────────────────────────────────────────────────────────────────────── */

export interface ReportDay {
  /** The rollup's id: one per person per day. */
  id: string;
  userId: string;
  name: string;
  department: string;
  workDate: string;
  deviceIds: string[];
  /** The corrected times where there are any, else what was recorded. */
  firstIn: string | null;
  lastOut: string | null;
  firstInMinutes: number | null;
  lastOutMinutes: number | null;
  /** The last sign-out is the last report of the computer, not one anybody made. */
  estimated: boolean;
  recordedFirstIn: string | null;
  recordedLastOut: string | null;
  correction: WindowsAttendanceCorrection | null;
  sessionSeconds: number;
  activeSeconds: number;
  idleSeconds: number;
  lockedSeconds: number;
  offlineSeconds: number;
  late: boolean;
  lateByMinutes: number;
  /** Shorter than a full day. Never said of today, which is not over. */
  short: boolean;
  noSignOut: boolean;
  status: AttendanceStatus;
  applications: Record<string, number>;
}

/**
 * Late, and by how much.
 *
 * "Late by 0 minutes" is not late: it is what the server used to write when somebody on time in the
 * morning signed in a second time after lunch. A corrected sign-in is measured against the same
 * limit the recorded one was, which is the recorded time less the minutes it was late by.
 */
export function latenessOf(
  day: Pick<WindowsDailyActivity, 'lateLogin' | 'firstLoginAt' | 'correction'> & { lateByMinutes?: number | null },
): { late: boolean; minutes: number } {
  const recorded = day.lateLogin ? day.lateByMinutes : 0;
  if (recorded === null || recorded === undefined) return { late: true, minutes: 0 };
  if (recorded <= 0) return { late: false, minutes: 0 };
  const corrected = day.correction?.firstLoginAt ? Date.parse(day.correction.firstLoginAt) : Number.NaN;
  const original = day.firstLoginAt ? Date.parse(day.firstLoginAt) : Number.NaN;
  if (Number.isNaN(corrected) || Number.isNaN(original)) return { late: true, minutes: Math.round(recorded) };
  const minutes = Math.round(recorded + (corrected - original) / 60_000);
  return { late: minutes > 0, minutes: Math.max(0, minutes) };
}

export function toReportDay(
  row: WindowsDailyActivity,
  options: {
    name: string;
    department: string | null;
    today: string;
    minimumFullDaySeconds: number;
  },
): ReportDay {
  const correction = row.correction ?? null;
  const firstIn = correction?.firstLoginAt ?? row.firstLoginAt ?? null;
  const lastOut = correction?.lastLogoutAt ?? row.lastLogoutAt ?? null;
  const estimated = Boolean(row.hasUncleanSession) && !correction?.lastLogoutAt;
  const sessionSeconds = seconds(row.sessionSeconds);
  const inProgress = row.workDate === options.today;
  const lateness = latenessOf(row);

  // A correction is made because the computer recorded too little, so whether the day was full is
  // asked of the corrected stretch. The recorded hours themselves are shown as they are.
  const stretch = correction && firstIn && lastOut ? (Date.parse(lastOut) - Date.parse(firstIn)) / 1000 : 0;
  const presentSeconds = Math.max(sessionSeconds, seconds(stretch));

  return {
    id: row.id,
    userId: row.userId,
    name: options.name,
    department: options.department?.trim() || NO_DEPARTMENT,
    workDate: row.workDate,
    deviceIds: row.deviceIds ?? [],
    firstIn,
    lastOut,
    firstInMinutes: minutesOfWorkDay(firstIn, row.workDate),
    lastOutMinutes: minutesOfWorkDay(lastOut, row.workDate),
    estimated,
    recordedFirstIn: row.firstLoginAt ?? null,
    recordedLastOut: row.lastLogoutAt ?? null,
    correction,
    sessionSeconds,
    activeSeconds: seconds(row.activeSeconds),
    idleSeconds: seconds(row.idleSeconds) + seconds(row.extendedIdleSeconds),
    lockedSeconds: seconds(row.lockedSeconds),
    offlineSeconds: seconds(row.offlineSeconds),
    late: lateness.late,
    lateByMinutes: lateness.minutes,
    short: !inProgress && presentSeconds < options.minimumFullDaySeconds,
    noSignOut: estimated,
    status: attendanceStatusOf(
      {
        sessionSeconds: presentSeconds,
        offlineSeconds: seconds(row.offlineSeconds),
        lateLogin: lateness.late,
        hasUncleanSession: estimated,
      },
      { minimumFullDaySeconds: options.minimumFullDaySeconds, inProgress },
    ),
    applications: row.applicationSummary ?? {},
  };
}

/** Newest day first, and by name within a day. */
export const byDayThenName = (left: ReportDay, right: ReportDay): number =>
  right.workDate.localeCompare(left.workDate) || left.name.localeCompare(right.name);

/** The departments of a set of rows, for a filter: by name, with "No department" last. */
export function departmentNames(rows: readonly Pick<ReportDay, 'department'>[]): string[] {
  return [...new Set(rows.map((row) => row.department))].sort(byDepartment);
}

const byDepartment = (left: string, right: string): number =>
  Number(left === NO_DEPARTMENT) - Number(right === NO_DEPARTMENT) || left.localeCompare(right);

/** The headline counts of a set of days. They overlap: one day can be both late and short. */
export function attendanceFigures(rows: readonly ReportDay[]) {
  return {
    days: rows.length,
    people: new Set(rows.map((row) => row.userId)).size,
    onTime: rows.filter((row) => row.firstIn && !row.late).length,
    late: rows.filter((row) => row.late).length,
    short: rows.filter((row) => row.short).length,
    noSignOut: rows.filter((row) => row.noSignOut).length,
    corrected: rows.filter((row) => row.correction).length,
    sessionSeconds: rows.reduce((sum, row) => sum + row.sessionSeconds, 0),
    activeSeconds: rows.reduce((sum, row) => sum + row.activeSeconds, 0),
  };
}

/* ── the days of a chart ─────────────────────────────────────────────────────────────────────── */

export interface DayTotals {
  day: string;
  people: number;
  onTime: number;
  late: number;
  activeSeconds: number;
  idleSeconds: number;
  lockedSeconds: number;
}

/** Every day of the period, those nobody signed in on included: a gap in the week is a fact too. */
export function totalsPerDay(rows: readonly ReportDay[], from: string, to: string): DayTotals[] {
  const byDay = new Map<string, DayTotals>();
  for (let day = from; day <= to && byDay.size < 400; day = addDays(day, 1)) {
    byDay.set(day, { day, people: 0, onTime: 0, late: 0, activeSeconds: 0, idleSeconds: 0, lockedSeconds: 0 });
  }
  for (const row of rows) {
    const total = byDay.get(row.workDate);
    if (!total) continue;
    total.people += 1;
    if (row.late) total.late += 1;
    else if (row.firstIn) total.onTime += 1;
    total.activeSeconds += row.activeSeconds;
    total.idleSeconds += row.idleSeconds;
    total.lockedSeconds += row.lockedSeconds;
  }
  return [...byDay.values()];
}

/* ── one line per person ─────────────────────────────────────────────────────────────────────── */

export interface EmployeeReportRow {
  id: string;
  userId: string;
  name: string;
  department: string;
  daysPresent: number;
  averageFirstIn: number | null;
  averageLastOut: number | null;
  lateDays: number;
  noSignOutDays: number;
  sessionSeconds: number;
  activeSeconds: number;
  activePerDaySeconds: number;
}

/** By name, never by hours. `today` is left out of the average last sign-out: it is not over. */
export function employeeRows(days: readonly ReportDay[], today: string): EmployeeReportRow[] {
  const people = new Map<string, ReportDay[]>();
  for (const day of days) {
    const own = people.get(day.userId);
    if (own) own.push(day);
    else people.set(day.userId, [day]);
  }
  return [...people.entries()]
    .map(([userId, own]) => {
      // Their name and department as of the last day in the period.
      const latest = own.reduce((best, day) => (day.workDate > best.workDate ? day : best));
      const activeSeconds = own.reduce((sum, day) => sum + day.activeSeconds, 0);
      return {
        id: userId,
        userId,
        name: latest.name,
        department: latest.department,
        daysPresent: own.length,
        averageFirstIn: average(own.flatMap((day) => (day.firstInMinutes === null ? [] : [day.firstInMinutes]))),
        averageLastOut: average(own.flatMap((day) => (day.lastOutMinutes === null || day.workDate === today ? [] : [day.lastOutMinutes]))),
        lateDays: own.filter((day) => day.late).length,
        noSignOutDays: own.filter((day) => day.noSignOut).length,
        sessionSeconds: own.reduce((sum, day) => sum + day.sessionSeconds, 0),
        activeSeconds,
        activePerDaySeconds: Math.round(activeSeconds / own.length),
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name));
}

/* ── one line per department ─────────────────────────────────────────────────────────────────── */

export interface DepartmentReportRow {
  id: string;
  name: string;
  people: number;
  personDays: number;
  devices: number;
  averageFirstIn: number | null;
  lateDays: number;
  sessionSeconds: number;
  activeSeconds: number;
  idleSeconds: number;
  lockedSeconds: number;
  activePerDaySeconds: number;
}

export function departmentRows(days: readonly ReportDay[]): DepartmentReportRow[] {
  const departments = new Map<string, ReportDay[]>();
  for (const day of days) {
    const own = departments.get(day.department);
    if (own) own.push(day);
    else departments.set(day.department, [day]);
  }
  return [...departments.entries()]
    .map(([name, own]) => {
      const total = (pick: (day: ReportDay) => number) => own.reduce((sum, day) => sum + pick(day), 0);
      const activeSeconds = total((day) => day.activeSeconds);
      return {
        id: name,
        name,
        people: new Set(own.map((day) => day.userId)).size,
        personDays: own.length,
        devices: new Set(own.flatMap((day) => day.deviceIds)).size,
        averageFirstIn: average(own.flatMap((day) => (day.firstInMinutes === null ? [] : [day.firstInMinutes]))),
        lateDays: own.filter((day) => day.late).length,
        sessionSeconds: total((day) => day.sessionSeconds),
        activeSeconds,
        idleSeconds: total((day) => day.idleSeconds),
        lockedSeconds: total((day) => day.lockedSeconds),
        activePerDaySeconds: Math.round(activeSeconds / own.length),
      };
    })
    .sort((left, right) => byDepartment(left.name, right.name));
}

/* ── one line per program ────────────────────────────────────────────────────────────────────── */

export interface ApplicationReportRow {
  id: string;
  processKey: string;
  name: string;
  category: AppCategory;
  users: number;
  /** Time the program was in front, whether or not anybody was typing. */
  seconds: number;
  averagePerUserSeconds: number;
  /** Of all recorded program time, 0–100 to one decimal. No filter changes it. */
  share: number;
}

const percentOf = (part: number, whole: number): number => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

export function applicationRows(
  days: readonly Pick<ReportDay, 'userId' | 'applications'>[],
  catalogue: ReadonlyMap<string, { displayName: string; category: AppCategory }>,
): { rows: ApplicationReportRow[]; totalSeconds: number; categories: { category: AppCategory; seconds: number; share: number }[] } {
  const programs = new Map<string, { seconds: number; users: Set<string> }>();
  for (const day of days) {
    for (const [processKey, value] of Object.entries(day.applications)) {
      const time = seconds(value);
      if (!time) continue;
      const program = programs.get(processKey) ?? { seconds: 0, users: new Set<string>() };
      program.seconds += time;
      program.users.add(day.userId);
      programs.set(processKey, program);
    }
  }

  const totalSeconds = [...programs.values()].reduce((sum, program) => sum + program.seconds, 0);
  const byCategory = new Map<AppCategory, number>();
  const rows = [...programs.entries()]
    .map(([processKey, program]) => {
      const entry = catalogue.get(processKey);
      const category = entry?.category ?? defaultCategoryFor(processKey);
      byCategory.set(category, (byCategory.get(category) ?? 0) + program.seconds);
      return {
        id: processKey,
        processKey,
        name: resolveApplicationName(processKey, null, entry?.displayName),
        category,
        users: program.users.size,
        seconds: program.seconds,
        averagePerUserSeconds: Math.round(program.seconds / program.users.size),
        share: percentOf(program.seconds, totalSeconds),
      };
    })
    .sort((left, right) => right.seconds - left.seconds || left.name.localeCompare(right.name));

  return {
    rows,
    totalSeconds,
    categories: [...byCategory.entries()]
      .map(([category, value]) => ({ category, seconds: value, share: percentOf(value, totalSeconds) }))
      .sort((left, right) => right.seconds - left.seconds),
  };
}

/* ── a correction, from the two clock times somebody typed ───────────────────────────────────── */

export interface CorrectionDraft {
  firstLoginAt: string | null;
  lastLogoutAt: string | null;
  /** The sign-out falls on the next calendar day. */
  nextDay: boolean;
  /** Why it cannot be saved, in words for the form. Null when it can. */
  problem: string | null;
}

/**
 * Turn two of the office's clock times into instants, and say what is wrong with them.
 *
 * An empty time leaves the recorded one. A sign-out up to 06:00 that comes before the sign-in is
 * taken as the next morning; any later one before the sign-in is a mistake.
 */
export function correctionFromClocks(input: {
  workDate: string;
  signIn: string;
  signOut: string;
  recordedFirstIn: string | null;
  recordedLastOut: string | null;
  now?: Date;
}): CorrectionDraft {
  const now = (input.now ?? new Date()).getTime();
  const signIn = input.signIn.trim();
  const signOut = input.signOut.trim();
  const refuse = (problem: string, nextDay = false): CorrectionDraft => ({ firstLoginAt: null, lastLogoutAt: null, nextDay, problem });

  if (!signIn && !signOut) return refuse('Enter a sign-in time, a sign-out time or both.');
  if ((signIn && !isClockTime(signIn)) || (signOut && !isClockTime(signOut))) return refuse('Enter times as hours and minutes.');

  const firstLoginAt = signIn ? instantOfClock(input.workDate, signIn) : null;
  const startsAt = firstLoginAt ?? input.recordedFirstIn;
  let lastLogoutAt = signOut ? instantOfClock(input.workDate, signOut) : null;
  let nextDay = false;
  if (lastLogoutAt && startsAt && lastLogoutAt <= startsAt && (clockToMinutes(signOut) ?? 1440) <= (clockToMinutes(LATEST_SIGN_OUT_CLOCK) ?? 0)) {
    lastLogoutAt = instantOfClock(addDays(input.workDate, 1), signOut);
    nextDay = true;
  }

  const endsAt = lastLogoutAt ?? input.recordedLastOut;
  if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
    return refuse('The sign-out must be after the sign-in. After midnight, times up to 6:00 am count as the next day.', nextDay);
  }
  if ((firstLoginAt && Date.parse(firstLoginAt) > now) || (lastLogoutAt && Date.parse(lastLogoutAt) > now)) {
    return refuse('That time has not come yet.', nextDay);
  }
  return { firstLoginAt, lastLogoutAt, nextDay, problem: null };
}
