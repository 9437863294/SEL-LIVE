/**
 * Daily Progress — the figures behind the Reports screen that the register's plain summaries do
 * not give: a manpower report counted by day, a stable colour order for trades, and stepping a
 * period to the one before or after it.
 *
 * Manpower is counted **per date**: a trade's headcount on every counted sheet of a day (both
 * scopes, every row) is that day's strength. So "days" is the number of dates the trade was on
 * site, "peak" the largest single day, and a Civil and an Erection sheet on the same day never
 * make a trade's one day into two.
 *
 * The reports added on 2026-12-15 (the user, of the projections and the daily sheets: "i want all
 * the possible reports for this module") read the same records:
 *  - **Day by day** (`buildDprDailyRegister`): each BOQ line's counted actual on every day recorded;
 *  - **Recording** (`buildDprRecordingStatus`): every recording day per scope — submitted, a draft,
 *    or missing — and the sheets filed on other days;
 *  - **Projection records** (`buildDprProjectionRecordReport`): each record's plan against the work
 *    done in its own period, in money where the lines are priced;
 *  - **Revisions** (`buildDprRevisionLog`): every change made to a projection — quantity raised or
 *    cut, period moved — with its reason;
 *  - **Projection vs progress** (`buildDprProjectionVsProgress`): each projection given, as given and
 *    revised, against the work done in its own period — quantities, values and the BOQ line beside;
 *  - **Forecast** (`buildDprForecast`): for each line still open, the recent daily rate, the working
 *    days it needs at that rate, and when it would finish against its plan and the completion date.
 *
 * Pure — no Firebase, no React — so it is tested with `node --experimental-strip-types --test`.
 */

import {
  addDays,
  daysInRange,
  dprNumber,
  filterDprEntries,
  type DprDateRange,
  type DprEntry,
  type DprProjectionPeriod,
  type DprScope,
  type DprTarget,
} from "./project-management-dpr.ts";
import type { DprActualIndex, DprCalendar, DprPlan } from "./project-management-dpr-plan.ts";
import {
  buildDprProjectionRecords,
  type DprProjectionRecord,
  type DprRecordStatus,
} from "./project-management-dpr-records.ts";

/* ── Manpower ───────────────────────────────────────────────────────────────────────────────── */

export interface DprManpowerTradeRow {
  trade: string;
  /** Headcount summed over the days on site. */
  manDays: number;
  /** Dates in the period the trade was on site. */
  days: number;
  /** The largest headcount on any one date. */
  peak: number;
  /** manDays ÷ days. */
  avgPerDay: number;
  /** This trade's share of every man-day in the period, 0–100. */
  sharePct: number;
}

export interface DprManpowerReport {
  /** Largest first; ties by trade name. */
  rows: DprManpowerTradeRow[];
  totalManDays: number;
  largest: DprManpowerTradeRow | null;
  /** Dates in the period with any manpower on a counted sheet, oldest first. */
  recordedDates: string[];
  /** Working days in the period, by the project calendar. */
  workingDays: number;
  /** Working days in the period up to today — the ones a sheet could already exist for. */
  workingDaysToDate: number;
  /** Working days up to today with no manpower recorded, oldest first. */
  missingDates: string[];
}

export function buildDprManpowerReport(
  entries: readonly DprEntry[],
  options: { scope?: DprScope; range: DprDateRange; calendar: DprCalendar; today: string },
): DprManpowerReport {
  const { scope, range, calendar, today } = options;
  /** trade → date → headcount that day. */
  const byTrade = new Map<string, Map<string, number>>();
  const recorded = new Set<string>();
  for (const entry of filterDprEntries(entries, { scope, range })) {
    for (const line of entry.manpower ?? []) {
      const trade = String(line?.trade ?? "").trim();
      const count = dprNumber(line?.count);
      if (!trade || !(count > 0)) continue;
      const perDay = byTrade.get(trade) ?? new Map<string, number>();
      perDay.set(entry.date, (perDay.get(entry.date) ?? 0) + count);
      byTrade.set(trade, perDay);
      recorded.add(entry.date);
    }
  }

  const totalManDays = [...byTrade.values()].reduce(
    (sum, perDay) => sum + [...perDay.values()].reduce((a, b) => a + b, 0),
    0,
  );
  const rows: DprManpowerTradeRow[] = [...byTrade.entries()]
    .map(([trade, perDay]) => {
      const counts = [...perDay.values()];
      const manDays = counts.reduce((a, b) => a + b, 0);
      return {
        trade,
        manDays,
        days: counts.length,
        peak: Math.max(...counts),
        avgPerDay: counts.length > 0 ? manDays / counts.length : 0,
        sharePct: totalManDays > 0 ? (manDays / totalManDays) * 100 : 0,
      };
    })
    .sort((a, b) => b.manDays - a.manDays || a.trade.localeCompare(b.trade));

  const working = range.startDate && range.endDate ? calendar.workingDays(range.startDate, range.endDate) : [];
  const toDate = working.filter((date) => date <= today);
  return {
    rows,
    totalManDays,
    largest: rows[0] ?? null,
    recordedDates: [...recorded].sort(),
    workingDays: working.length,
    workingDaysToDate: toDate.length,
    missingDates: toDate.filter((date) => !recorded.has(date)),
  };
}

/**
 * Dates in the period, up to today, with any work recorded — at least one line with an actual above
 * zero on a counted sheet (drafts left out, as everywhere in the reports).
 */
export function dprProgressDates(
  entries: readonly DprEntry[],
  options: { scope?: DprScope; range: DprDateRange; today: string },
): string[] {
  const dates = new Set<string>();
  for (const entry of filterDprEntries(entries, { scope: options.scope, range: options.range })) {
    if (entry.date > options.today) continue;
    if ((entry.lines ?? []).some((line) => dprNumber(line?.actualQty) > 0)) dates.add(entry.date);
  }
  return [...dates].sort();
}

/* ── A trade's colour ───────────────────────────────────────────────────────────────────────── */

/**
 * The order trades take colours in: every trade used anywhere in the register (any scope, any
 * date, drafts too), in the order of the project's configured list, then alphabetically. Read over
 * the whole register rather than the period shown, so a trade keeps its colour when the period or
 * scope changes — a colour follows the trade, never its rank.
 */
export function dprTradeOrder(entries: readonly DprEntry[], configured: readonly string[]): string[] {
  const used = new Map<string, string>();
  for (const entry of entries) {
    for (const line of entry?.manpower ?? []) {
      const trade = String(line?.trade ?? "").trim();
      if (trade && !used.has(trade.toLowerCase())) used.set(trade.toLowerCase(), trade);
    }
  }
  const position = new Map(configured.map((trade, index) => [trade.trim().toLowerCase(), index]));
  return [...used.values()].sort((a, b) => {
    const pa = position.get(a.toLowerCase()) ?? Number.POSITIVE_INFINITY;
    const pb = position.get(b.toLowerCase()) ?? Number.POSITIVE_INFINITY;
    return pa !== pb ? pa - pb : a.localeCompare(b);
  });
}

/* ── Stepping a period ──────────────────────────────────────────────────────────────────────── */

/** The range of the same length right before (−1) or after (+1) this one. */
export function shiftDprRange(range: DprDateRange, direction: -1 | 1): DprDateRange {
  const span = daysInRange(range.startDate, range.endDate);
  if (span === 0) return range;
  return {
    startDate: addDays(range.startDate, direction * span),
    endDate: addDays(range.endDate, direction * span),
  };
}

/** A date inside the neighbouring day, week or month: the day before this one starts, or after it ends. */
export const neighbourAnchor = (range: DprDateRange, direction: -1 | 1): string =>
  direction < 0 ? addDays(range.startDate, -1) : addDays(range.endDate, 1);

/** The Indian financial year (1 April – 31 March) a date falls in. */
export const dprFinancialYear = (isoDate: string): DprDateRange => {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  const start = month >= 4 ? year : year - 1;
  return { startDate: `${start}-04-01`, endDate: `${start + 1}-03-31` };
};

/**
 * The reports' All time: from the first date the register carries (a projection's start, a sheet's
 * date) to its last, or to today when that is later, so the days since the last sheet are read too.
 * null with nothing recorded. Blank and malformed dates are skipped.
 */
export function dprAllTimeRange(dates: Iterable<string | null | undefined>, today: string): DprDateRange | null {
  let first = "";
  let last = "";
  for (const date of dates) {
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (!first || date < first) first = date;
    if (date > last) last = date;
  }
  if (!first) return null;
  return { startDate: first, endDate: last > today ? last : today };
}

/* ── Shared ─────────────────────────────────────────────────────────────────────────────────── */

const tidy = (value: number): number => Math.round(value * 1e6) / 1e6;
const inRange = (date: string, range: Partial<DprDateRange>): boolean =>
  Boolean(date) && (!range.startDate || date >= range.startDate) && (!range.endDate || date <= range.endDate);
/** The later of two ISO dates; "" counts as none. */
const later = (a: string, b: string): string => (a > b ? a : b);

/** A line's rate, or null when it has none — never priced at 0. */
export type DprRateOf = (boqItemId: string) => number | null;

/* ── Day by day ─────────────────────────────────────────────────────────────────────────────── */

export interface DprDailyRegisterRow {
  boqItemId: string;
  /** Counted actual on each day it was worked, in its unit. */
  byDate: ReadonlyMap<string, number>;
  total: number;
  /** total × rate; null without a rate. */
  value: number | null;
}

export interface DprDailyRegister {
  /** Days with any counted work in the period, oldest first. */
  dates: string[];
  /** By BOQ line id: every line worked in the period. */
  rows: ReadonlyMap<string, DprDailyRegisterRow>;
  /** Each day's work in money: its priced lines only. */
  valueByDate: ReadonlyMap<string, number>;
  /** Lines worked in the period with no rate — left out of the values. */
  unpriced: number;
  totalValue: number;
}

/**
 * Each BOQ line's counted actual on every day recorded in the period — submitted sheets only, as in
 * every report; two rows of one line on a day (two locations) are that day's one figure.
 */
export function buildDprDailyRegister(
  entries: readonly DprEntry[],
  options: { scope?: DprScope; range: DprDateRange; rateOf: DprRateOf },
): DprDailyRegister {
  const perLine = new Map<string, Map<string, number>>();
  const dates = new Set<string>();
  for (const entry of filterDprEntries(entries, { scope: options.scope, range: options.range })) {
    for (const line of entry.lines ?? []) {
      const qty = dprNumber(line?.actualQty);
      if (!line?.boqItemId || qty === 0) continue;
      const byDate = perLine.get(line.boqItemId) ?? new Map<string, number>();
      byDate.set(entry.date, tidy((byDate.get(entry.date) ?? 0) + qty));
      perLine.set(line.boqItemId, byDate);
      dates.add(entry.date);
    }
  }
  const rows = new Map<string, DprDailyRegisterRow>();
  const valueByDate = new Map<string, number>();
  let unpriced = 0;
  let totalValue = 0;
  for (const [boqItemId, byDate] of perLine) {
    const total = tidy([...byDate.values()].reduce((sum, qty) => sum + qty, 0));
    const rate = options.rateOf(boqItemId);
    if (rate === null) unpriced += 1;
    else {
      for (const [date, qty] of byDate) valueByDate.set(date, (valueByDate.get(date) ?? 0) + qty * rate);
      totalValue += total * rate;
    }
    rows.set(boqItemId, { boqItemId, byDate, total, value: rate === null ? null : total * rate });
  }
  return { dates: [...dates].sort(), rows, valueByDate, unpriced, totalValue };
}

/* ── Recording status ───────────────────────────────────────────────────────────────────────── */

export type DprSheetState = "Submitted" | "Draft" | "Missing";

export interface DprRecordingRow {
  date: string;
  scope: DprScope;
  state: DprSheetState;
  /** The day's sheet; null when it is missing. */
  entry: DprEntry | null;
  /** A recording day for the scope (Settings › Recording schedule); a sheet may stand on another day too. */
  expected: boolean;
  /** Lines with an actual on them. */
  lines: number;
  /** Headcount on the sheet, every trade. */
  manpower: number;
  lostTimeHours: number;
}

export interface DprRecordingSummary {
  /** Recording days up to today (or the period's end) across the scopes. */
  expected: number;
  submitted: number;
  drafts: number;
  /** Recording days with no sheet at all. */
  missing: number;
  /** Sheets on a day that was not a recording day. */
  extra: number;
  /** Recording days with a submitted sheet, as a share of those expected; null with none expected. */
  submittedPct: number | null;
}

/**
 * Every recording day of each scope in the period up to today, and every day a sheet was filed:
 * submitted, a draft, or missing — newest first. A day still to come is not missing.
 */
export function buildDprRecordingStatus(input: {
  entries: readonly DprEntry[];
  scopes: readonly DprScope[];
  range: DprDateRange;
  /** A scope's recording days in the range (`dprExpectedDaysIn` with the project's settings). */
  expectedDates: (scope: DprScope) => readonly string[];
  today: string;
}): { rows: DprRecordingRow[]; summary: DprRecordingSummary } {
  const { range, today } = input;
  const rows: DprRecordingRow[] = [];
  const summary: DprRecordingSummary = { expected: 0, submitted: 0, drafts: 0, missing: 0, extra: 0, submittedPct: null };
  let expectedSubmitted = 0;
  for (const scope of input.scopes) {
    const expected = new Set(input.expectedDates(scope).filter((date) => inRange(date, range) && date <= today));
    const byDate = new Map(
      input.entries.filter((entry) => entry.scope === scope && inRange(entry.date, range)).map((entry) => [entry.date, entry]),
    );
    summary.expected += expected.size;
    for (const date of new Set([...expected, ...byDate.keys()])) {
      const entry = byDate.get(date) ?? null;
      const state: DprSheetState = !entry ? "Missing" : entry.status === "Submitted" ? "Submitted" : "Draft";
      if (state === "Submitted") summary.submitted += 1;
      else if (state === "Draft") summary.drafts += 1;
      else summary.missing += 1;
      if (entry && !expected.has(date)) summary.extra += 1;
      if (state === "Submitted" && expected.has(date)) expectedSubmitted += 1;
      rows.push({
        date,
        scope,
        state,
        entry,
        expected: expected.has(date),
        lines: (entry?.lines ?? []).filter((line) => dprNumber(line?.actualQty) !== 0).length,
        manpower: (entry?.manpower ?? []).reduce((sum, line) => sum + Math.max(0, dprNumber(line?.count)), 0),
        lostTimeHours: Math.max(0, dprNumber(entry?.lostTimeHours)),
      });
    }
  }
  summary.submittedPct = summary.expected > 0 ? (expectedSubmitted / summary.expected) * 100 : null;
  const scopeIndex = (scope: DprScope) => input.scopes.indexOf(scope);
  rows.sort((a, b) => b.date.localeCompare(a.date) || scopeIndex(a.scope) - scopeIndex(b.scope));
  return { rows, summary };
}

/* ── Projection records ─────────────────────────────────────────────────────────────────────── */

export interface DprProjectionRecordReportRow {
  record: DprProjectionRecord;
  lines: number;
  /** Lines with any work done in the record's period. */
  worked: number;
  /** Lines whose work in the period reached their planned quantity. */
  met: number;
  plannedValue: number;
  doneValue: number;
  /** Lines with a rate (counted in the values) and without. */
  priced: number;
  unpriced: number;
  /**
   * Done against planned: by value when every line is priced, else the mean of each line's own
   * percentage — the module's rule for lines in different units. null with nothing planned.
   */
  achievementPct: number | null;
  /** Lines revised at least once. */
  revised: number;
}

export interface DprProjectionRecordSummary {
  records: number;
  plannedValue: number;
  doneValue: number;
  /** Records whose achievement reached 100%. */
  met: number;
  /** Records still to run or running. */
  open: number;
  revised: number;
  /** Lines with no rate, across the records. */
  unpriced: number;
}

/**
 * Each projection record touching the period (or of one scope) — its lines' plan against the work
 * done in the record's own period. A record is every projection of a scope over the same dates
 * (`buildDprProjectionRecords`). Newest period first.
 */
export function buildDprProjectionRecordReport(input: {
  targets: readonly DprTarget[];
  actuals: Pick<DprActualIndex, "total">;
  rateOf: DprRateOf;
  range: DprDateRange;
  scope?: DprScope;
  today: string;
}): { rows: DprProjectionRecordReportRow[]; summary: DprProjectionRecordSummary } {
  const { range } = input;
  const records = buildDprProjectionRecords(input.targets, input.today).filter(
    (record) =>
      (!input.scope || record.scope === input.scope) &&
      (!range.startDate || record.endDate >= range.startDate) &&
      (!range.endDate || record.startDate <= range.endDate),
  );
  const summary: DprProjectionRecordSummary = { records: 0, plannedValue: 0, doneValue: 0, met: 0, open: 0, revised: 0, unpriced: 0 };
  const rows = records.map((record): DprProjectionRecordReportRow => {
    const own = { startDate: record.startDate, endDate: record.endDate };
    let worked = 0;
    let met = 0;
    let plannedValue = 0;
    let doneValue = 0;
    let priced = 0;
    let unpriced = 0;
    const linePcts: number[] = [];
    for (const target of record.targets) {
      const planned = dprNumber(target.plannedQty);
      const done = dprNumber(input.actuals.total(target.boqItemId, own));
      if (done > 0) worked += 1;
      if (planned > 0 && done >= planned - 1e-9) met += 1;
      if (planned > 0) linePcts.push((done / planned) * 100);
      const rate = input.rateOf(target.boqItemId);
      if (rate === null) unpriced += 1;
      else {
        priced += 1;
        plannedValue += planned * rate;
        doneValue += done * rate;
      }
    }
    const achievementPct =
      unpriced === 0 && plannedValue > 0
        ? (doneValue / plannedValue) * 100
        : linePcts.length > 0
          ? linePcts.reduce((sum, pct) => sum + pct, 0) / linePcts.length
          : null;
    const revised = record.revisedCount;
    summary.records += 1;
    summary.plannedValue += plannedValue;
    summary.doneValue += doneValue;
    if (achievementPct !== null && achievementPct >= 100 - 1e-9) summary.met += 1;
    if (record.status !== "ended") summary.open += 1;
    if (revised > 0) summary.revised += 1;
    summary.unpriced += unpriced;
    return { record, lines: record.targets.length, worked, met, plannedValue, doneValue, priced, unpriced, achievementPct, revised };
  });
  return { rows, summary };
}

/* ── Projection vs progress ─────────────────────────────────────────────────────────────────── */

/**
 * What a projection came to, judged over its own period: reached its quantity (`Met`), ended short
 * of it with some work (`Short`) or none (`Not worked`), or not over yet (`Running`, `Upcoming`).
 */
export type DprProjectionResult = "Met" | "Short" | "Not worked" | "Running" | "Upcoming";

export interface DprProjectionVsProgressRow {
  targetId: string;
  /** Its projection record (`dprRecordKey`), to open it. */
  recordKey: string;
  scope: DprScope;
  periodType: DprProjectionPeriod;
  startDate: string;
  endDate: string;
  status: DprRecordStatus;
  boqItemId: string;
  boqSlNo: string;
  description: string;
  unit: string;
  /** The quantity as first given, and as it stands after any revisions. */
  givenQty: number;
  projectedQty: number;
  revisions: number;
  /** Counted in the projection's own period. */
  doneQty: number;
  /** done − projected: negative is a shortfall. */
  varianceQty: number;
  /** What is still to do of the projection: projected − done, never below 0. */
  balanceQty: number;
  /** done ÷ projected, as a percentage; null with nothing projected. */
  achievementPct: number | null;
  /** Days with work in the projection's period (up to today), and the last of them. */
  workedDays: number;
  lastWorkedDate: string;
  result: DprProjectionResult;
  /** The BOQ rate; null when the line has none, and then every value below is null too. */
  rate: number | null;
  projectedValue: number | null;
  doneValue: number | null;
  varianceValue: number | null;
  balanceValue: number | null;
  /** The BOQ line against its own quantity: everything counted so far. */
  boqQty: number;
  toDateQty: number;
  progressPct: number | null;
  boqBalanceQty: number;
  boqValue: number | null;
  toDateValue: number | null;
}

export interface DprProjectionVsProgressGroup {
  record: DprProjectionRecord;
  rows: DprProjectionVsProgressRow[];
  /** Σ over the priced lines. */
  projectedValue: number;
  doneValue: number;
  unpriced: number;
  met: number;
  /** As the Projection records report: by value when every line is priced, else the mean of each line's %. */
  achievementPct: number | null;
}

export interface DprProjectionVsProgressSummary {
  records: number;
  lines: number;
  met: number;
  short: number;
  notWorked: number;
  running: number;
  upcoming: number;
  projectedValue: number;
  doneValue: number;
  /**
   * done − projected, in money, over the priced lines of projections whose period has ended: one
   * still running or to come is not short yet.
   */
  varianceValue: number;
  /** What is left of the projections, in money. */
  balanceValue: number;
  unpriced: number;
  achievementPct: number | null;
}

/** Done against planned across lines: by value when every line is priced, else the mean line %. */
const achievementOf = (rows: readonly DprProjectionVsProgressRow[]): number | null => {
  const projected = rows.filter((row) => row.projectedQty > 0);
  if (projected.length === 0) return null;
  if (projected.every((row) => row.rate !== null)) {
    const planned = projected.reduce((sum, row) => sum + (row.projectedValue ?? 0), 0);
    const done = projected.reduce((sum, row) => sum + (row.doneValue ?? 0), 0);
    if (planned > 0) return (done / planned) * 100;
  }
  return projected.reduce((sum, row) => sum + (row.achievementPct ?? 0), 0) / projected.length;
};

/**
 * Every projection given whose period touches the report's period (or of one scope): the quantity
 * given and as revised, against the work counted in the projection's own period, each in money
 * where the line has a rate, with the BOQ line's progress beside it. A projection is judged over
 * its whole period even where that runs past the report's, so the figures read the same whatever
 * period it is seen from. Grouped by projection record, oldest period first.
 */
export function buildDprProjectionVsProgress(input: {
  targets: readonly DprTarget[];
  actuals: Pick<DprActualIndex, "total" | "onDate">;
  /** The BOQ lines, for each line's own quantity. */
  boqQtyOf: (boqItemId: string) => number;
  rateOf: DprRateOf;
  range: DprDateRange;
  scope?: DprScope;
  today: string;
}): { groups: DprProjectionVsProgressGroup[]; summary: DprProjectionVsProgressSummary } {
  const { range, today } = input;
  const records = buildDprProjectionRecords(input.targets, today)
    .filter(
      (record) =>
        (!input.scope || record.scope === input.scope) &&
        (!range.startDate || record.endDate >= range.startDate) &&
        (!range.endDate || record.startDate <= range.endDate),
    )
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate) || a.scope.localeCompare(b.scope));
  const money = (qty: number, rate: number | null): number | null => (rate === null ? null : tidy(qty * rate));
  const summary: DprProjectionVsProgressSummary = {
    records: 0,
    lines: 0,
    met: 0,
    short: 0,
    notWorked: 0,
    running: 0,
    upcoming: 0,
    projectedValue: 0,
    doneValue: 0,
    varianceValue: 0,
    balanceValue: 0,
    unpriced: 0,
    achievementPct: null,
  };
  const everyRow: DprProjectionVsProgressRow[] = [];

  const groups = records.map((record): DprProjectionVsProgressGroup => {
    const own = { startDate: record.startDate, endDate: record.endDate };
    // Worked days are read day by day, up to today: nothing is counted on a day still to come.
    const lastDay = record.endDate < today ? record.endDate : today;
    const rows = record.targets.map((target): DprProjectionVsProgressRow => {
      const projectedQty = dprNumber(target.plannedQty);
      const givenQty = target.baselineQty === undefined ? projectedQty : dprNumber(target.baselineQty);
      const doneQty = dprNumber(input.actuals.total(target.boqItemId, own));
      let workedDays = 0;
      let lastWorkedDate = "";
      for (let day = record.startDate; day && day <= lastDay; day = addDays(day, 1)) {
        if (input.actuals.onDate(target.boqItemId, day) > 0) {
          workedDays += 1;
          lastWorkedDate = day;
        }
      }
      const met = projectedQty <= 0 ? doneQty > 0 || record.status !== "upcoming" : doneQty >= projectedQty - 1e-9;
      const result: DprProjectionResult = met
        ? "Met"
        : record.status === "upcoming"
          ? "Upcoming"
          : record.status === "running"
            ? "Running"
            : doneQty > 0
              ? "Short"
              : "Not worked";
      const rate = input.rateOf(target.boqItemId);
      const boqQty = dprNumber(input.boqQtyOf(target.boqItemId));
      const toDateQty = dprNumber(input.actuals.total(target.boqItemId));
      const varianceQty = tidy(doneQty - projectedQty);
      const balanceQty = tidy(Math.max(projectedQty - doneQty, 0));
      return {
        targetId: target.id,
        recordKey: record.key,
        scope: record.scope,
        periodType: target.periodType,
        startDate: record.startDate,
        endDate: record.endDate,
        status: record.status,
        boqItemId: target.boqItemId,
        boqSlNo: target.boqSlNo,
        description: target.description,
        unit: target.unit,
        givenQty,
        projectedQty,
        revisions: target.revisions?.length ?? 0,
        doneQty,
        varianceQty,
        balanceQty,
        achievementPct: projectedQty > 0 ? (doneQty / projectedQty) * 100 : null,
        workedDays,
        lastWorkedDate,
        result,
        rate,
        projectedValue: money(projectedQty, rate),
        doneValue: money(doneQty, rate),
        varianceValue: money(varianceQty, rate),
        balanceValue: money(balanceQty, rate),
        boqQty,
        toDateQty,
        progressPct: boqQty > 0 ? (toDateQty / boqQty) * 100 : null,
        boqBalanceQty: tidy(Math.max(boqQty - toDateQty, 0)),
        boqValue: money(boqQty, rate),
        toDateValue: money(toDateQty, rate),
      };
    });

    let projectedValue = 0;
    let doneValue = 0;
    let unpriced = 0;
    for (const row of rows) {
      if (row.rate === null) unpriced += 1;
      projectedValue += row.projectedValue ?? 0;
      doneValue += row.doneValue ?? 0;
      if (row.status === "ended") summary.varianceValue += row.varianceValue ?? 0;
      summary.balanceValue += row.balanceValue ?? 0;
      if (row.result === "Met") summary.met += 1;
      else if (row.result === "Short") summary.short += 1;
      else if (row.result === "Not worked") summary.notWorked += 1;
      else if (row.result === "Running") summary.running += 1;
      else summary.upcoming += 1;
    }
    summary.records += 1;
    summary.lines += rows.length;
    summary.projectedValue += projectedValue;
    summary.doneValue += doneValue;
    summary.unpriced += unpriced;
    everyRow.push(...rows);
    return {
      record,
      rows,
      projectedValue: tidy(projectedValue),
      doneValue: tidy(doneValue),
      unpriced,
      met: rows.filter((row) => row.result === "Met").length,
      achievementPct: achievementOf(rows),
    };
  });

  summary.projectedValue = tidy(summary.projectedValue);
  summary.doneValue = tidy(summary.doneValue);
  summary.varianceValue = tidy(summary.varianceValue);
  summary.balanceValue = tidy(summary.balanceValue);
  summary.achievementPct = achievementOf(everyRow);
  return { groups, summary };
}

/* ── Revisions ──────────────────────────────────────────────────────────────────────────────── */

export interface DprRevisionRow {
  targetId: string;
  scope: DprScope;
  boqItemId: string;
  boqSlNo: string;
  description: string;
  unit: string;
  revisionNo: number;
  fromQty: number;
  toQty: number;
  /** toQty − fromQty. */
  deltaQty: number;
  /** The change in money; null without a rate. */
  deltaValue: number | null;
  /** Set when the revision moved the projection to another period. */
  fromPeriod: { periodType: DprProjectionPeriod; startDate: string; endDate: string } | null;
  toPeriod: { periodType: DprProjectionPeriod; startDate: string; endDate: string } | null;
  reason: string;
  /** The day it was made (yyyy-mm-dd) and the full timestamp. */
  date: string;
  changedAt: string;
  changedByName: string;
  /** The projection's period now. */
  startDate: string;
  endDate: string;
}

export interface DprRevisionSummary {
  revisions: number;
  /** Projections revised in the period, each once. */
  lines: number;
  raised: number;
  cut: number;
  /** Moved to another period. */
  moved: number;
  /** Σ deltaValue over the priced revisions. */
  netValue: number;
}

/**
 * Every change made to a projection on a day in the period — a quantity raised or cut (rule P7: a
 * reason, the baseline kept), a projection moved with its record — newest first.
 */
export function buildDprRevisionLog(input: {
  targets: readonly DprTarget[];
  range: DprDateRange;
  scope?: DprScope;
  rateOf: DprRateOf;
}): { rows: DprRevisionRow[]; summary: DprRevisionSummary } {
  const rows: DprRevisionRow[] = [];
  for (const target of input.targets) {
    if (input.scope && target.scope !== input.scope) continue;
    for (const revision of target.revisions ?? []) {
      const changedAt = String(revision?.changedAt ?? "");
      const date = changedAt.slice(0, 10);
      if (!inRange(date, input.range)) continue;
      const fromQty = dprNumber(revision.fromQty);
      const toQty = dprNumber(revision.toQty);
      const rate = input.rateOf(target.boqItemId);
      rows.push({
        targetId: target.id,
        scope: target.scope,
        boqItemId: target.boqItemId,
        boqSlNo: target.boqSlNo ?? "",
        description: target.description ?? "",
        unit: target.unit ?? "",
        revisionNo: dprNumber(revision.revisionNo),
        fromQty,
        toQty,
        deltaQty: tidy(toQty - fromQty),
        deltaValue: rate === null ? null : (toQty - fromQty) * rate,
        fromPeriod: revision.fromPeriod ?? null,
        toPeriod: revision.toPeriod ?? null,
        reason: String(revision.reason ?? ""),
        date,
        changedAt,
        changedByName: String(revision.changedByName ?? ""),
        startDate: target.startDate,
        endDate: target.endDate,
      });
    }
  }
  rows.sort((a, b) => b.changedAt.localeCompare(a.changedAt) || a.boqSlNo.localeCompare(b.boqSlNo, undefined, { numeric: true }));
  const summary: DprRevisionSummary = {
    revisions: rows.length,
    lines: new Set(rows.map((row) => row.targetId)).size,
    raised: rows.filter((row) => row.deltaQty > 1e-9).length,
    cut: rows.filter((row) => row.deltaQty < -1e-9).length,
    moved: rows.filter((row) => row.toPeriod !== null).length,
    netValue: rows.reduce((sum, row) => sum + (row.deltaValue ?? 0), 0),
  };
  return { rows, summary };
}

/* ── Forecast ───────────────────────────────────────────────────────────────────────────────── */

export type DprForecastStatus = "Done" | "On track" | "Late" | "Stalled" | "Not started" | "No quantity";

export interface DprForecastRow {
  boqItemId: string;
  boqQty: number;
  doneQty: number;
  balanceQty: number;
  /** Counted work in the look-back window ÷ its working days. */
  ratePerDay: number;
  /** Still planned from today on (Projections), and what the plan does not cover yet. */
  openPlanQty: number;
  unplannedQty: number;
  /** Working days the balance needs at the recent rate; null without a rate. */
  daysNeeded: number | null;
  /** The last day the projections plan any of it; null with none. */
  plannedFinish: string | null;
  /** The working day the balance would be done at the recent rate; null without a rate. */
  forecastFinish: string | null;
  /** Calendar days the forecast runs past the planned finish (negative: ahead); null without both. */
  vsPlanDays: number | null;
  /** Calendar days the forecast runs past the completion date (negative: ahead); null without both. */
  vsCompletionDays: number | null;
  status: DprForecastStatus;
  /** The last day it was worked; "" never. */
  lastWorked: string;
}

export interface DprForecastSummary {
  open: number;
  onTrack: number;
  late: number;
  stalled: number;
  notStarted: number;
  done: number;
  /** The latest forecast finish among the lines with one — when the work shown would be done. */
  lastFinish: string | null;
}

const signedDays = (from: string, to: string): number =>
  to >= from ? daysInRange(from, to) - 1 : -(daysInRange(to, from) - 1);

/**
 * When each line would finish at its recent pace (as of today): the balance (BOQ less work done)
 * over the counted rate of the last `windowDays` days, laid on the working calendar from tomorrow.
 * A line with work but none in the window is stalled; one never worked has not started. Late is
 * past the project's completion date. In register order.
 */
export function buildDprForecast(input: {
  items: ReadonlyArray<{ id: string; scope: DprScope; boqQty: number }>;
  actuals: Pick<DprActualIndex, "total">;
  /** Each line's worked days, for the last one; counted sheets only. */
  lastWorkedOf: (boqItemId: string) => string;
  plan: Pick<DprPlan, "daily">;
  calendar: DprCalendar;
  today: string;
  /** Calendar days looked back for the rate. */
  windowDays: number;
  /** The project's completion date; "" without one. */
  completionDate: string;
  scope?: DprScope;
}): { rows: DprForecastRow[]; summary: DprForecastSummary } {
  const { calendar, today } = input;
  const lookback = { startDate: addDays(today, -(Math.max(1, input.windowDays) - 1)), endDate: today };
  const windowWorking = Math.max(1, calendar.workingDays(lookback.startDate, lookback.endDate).length);
  const summary: DprForecastSummary = { open: 0, onTrack: 0, late: 0, stalled: 0, notStarted: 0, done: 0, lastFinish: null };
  /** The working day n working days after today. */
  const workingDayAfter = (n: number): string | null => {
    let date = today;
    let left = n;
    for (let step = 0; step < 3700 && left > 0; step += 1) {
      date = addDays(date, 1);
      if (calendar.isWorkingDay(date)) left -= 1;
    }
    return left > 0 ? null : date;
  };
  const rows: DprForecastRow[] = [];
  for (const item of input.items) {
    if (input.scope && item.scope !== input.scope) continue;
    const boqQty = dprNumber(item.boqQty);
    const doneQty = tidy(dprNumber(input.actuals.total(item.id)));
    const balanceQty = tidy(Math.max(0, boqQty - doneQty));
    const recent = dprNumber(input.actuals.total(item.id, lookback));
    const ratePerDay = recent / windowWorking;
    let openPlanQty = 0;
    let plannedFinish: string | null = null;
    for (const [day, qty] of input.plan.daily(item.id)) {
      if (!(qty > 0)) continue;
      if (day > today) openPlanQty += qty;
      plannedFinish = plannedFinish ? later(plannedFinish, day) : day;
    }
    openPlanQty = tidy(openPlanQty);
    const lastWorked = input.lastWorkedOf(item.id);
    let status: DprForecastStatus;
    let daysNeeded: number | null = null;
    let forecastFinish: string | null = null;
    if (!(boqQty > 0)) status = "No quantity";
    else if (balanceQty <= 1e-9) status = "Done";
    else if (ratePerDay > 0) {
      daysNeeded = Math.ceil(balanceQty / ratePerDay - 1e-9);
      forecastFinish = workingDayAfter(daysNeeded);
      status = input.completionDate && forecastFinish && forecastFinish > input.completionDate ? "Late" : "On track";
    } else status = doneQty > 0 ? "Stalled" : "Not started";
    rows.push({
      boqItemId: item.id,
      boqQty,
      doneQty,
      balanceQty,
      ratePerDay,
      openPlanQty,
      unplannedQty: tidy(Math.max(0, balanceQty - openPlanQty)),
      daysNeeded,
      plannedFinish,
      forecastFinish,
      vsPlanDays: forecastFinish && plannedFinish ? signedDays(plannedFinish, forecastFinish) : null,
      vsCompletionDays: forecastFinish && input.completionDate ? signedDays(input.completionDate, forecastFinish) : null,
      status,
      lastWorked,
    });
    if (status === "Done") summary.done += 1;
    else if (status !== "No quantity") summary.open += 1;
    if (status === "On track") summary.onTrack += 1;
    if (status === "Late") summary.late += 1;
    if (status === "Stalled") summary.stalled += 1;
    if (status === "Not started") summary.notStarted += 1;
    if (forecastFinish) summary.lastFinish = summary.lastFinish ? later(summary.lastFinish, forecastFinish) : forecastFinish;
  }
  return { rows, summary };
}

/** The last day each line was worked, on counted sheets: line id → yyyy-mm-dd. */
export function dprLastWorkedDates(entries: readonly DprEntry[]): Map<string, string> {
  const last = new Map<string, string>();
  for (const entry of filterDprEntries(entries)) {
    for (const line of entry.lines ?? []) {
      if (!line?.boqItemId || !(dprNumber(line.actualQty) > 0)) continue;
      last.set(line.boqItemId, later(last.get(line.boqItemId) ?? "", entry.date));
    }
  }
  return last;
}
