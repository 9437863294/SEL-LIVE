/**
 * Plans on a time axis and dates on a calendar: the arithmetic of the Gantt chart and the workplan
 * calendar that the drawing register and purchase orders share.
 *
 * Days are counted, not timed. A stored 'YYYY-MM-DD' is a day somebody picked, so everything here
 * works in whole days since 1970: no date moves by one because of a time zone.
 *
 * Pure — no Firebase, no React.
 */

const MS_PER_DAY = 86_400_000;
/** A year further from today than this is a slip of the keyboard (0026 for 2026), not a plan. */
const YEARS_EACH_WAY = 15;
/** Today is brought into view when the plans end, or begin, no further from it than this. */
const DAYS_TO_REACH_TODAY = 92;

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const short = (month: number) => MONTHS[month].slice(0, 3);

/* ── days ────────────────────────────────────────────────────────────────────── */

/** Days since 1970 of a stored day, whatever follows the day in it; `null` for what is not a date. */
export function dayNumber(value: string | null | undefined): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? "");
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(0);
  // Not Date.UTC, which reads the year 26 as 1926.
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.getTime() / MS_PER_DAY : null;
}

/** The other way: 'YYYY-MM-DD'. */
export const isoOfDay = (day: number): string => new Date(day * MS_PER_DAY).toISOString().slice(0, 10);

function partsOf(day: number) {
  const date = new Date(day * MS_PER_DAY);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth(), date: date.getUTCDate(), weekday: date.getUTCDay() };
}

const firstOfMonth = (year: number, month: number): number => Date.UTC(year, month, 1) / MS_PER_DAY;

/* ── plans ───────────────────────────────────────────────────────────────────── */

export interface PlacedPlan<T> {
  row: T;
  /** The first and the last day drawn, as day numbers. */
  from: number;
  to: number;
  /** Only one of its two dates is set, so it is a mark on that day and not a bar. */
  isMark: boolean;
  /** Its end was put before its start; the days between are drawn all the same. */
  isReversed: boolean;
}

export interface PlacedPlans<T> {
  /** By first day, then by last. */
  plans: PlacedPlan<T>[];
  /** With neither date set. */
  undated: T[];
  /** With a date nobody can have meant, such as one in the year 0026: it would stretch the axis over centuries. */
  misdated: T[];
}

export function placePlans<T extends { start: string; end: string }>(rows: readonly T[], today: string): PlacedPlans<T> {
  const thisYear = Number(today.slice(0, 4));
  const isFar = (day: number | null) => day !== null && Math.abs(partsOf(day).year - thisYear) > YEARS_EACH_WAY;
  const placed: PlacedPlans<T> = { plans: [], undated: [], misdated: [] };
  for (const row of rows) {
    const start = dayNumber(row.start);
    const end = dayNumber(row.end);
    if (isFar(start) || isFar(end)) placed.misdated.push(row);
    else if (start === null && end === null) placed.undated.push(row);
    else {
      const from = start ?? end ?? 0;
      const to = end ?? start ?? 0;
      placed.plans.push({
        row,
        from: Math.min(from, to),
        to: Math.max(from, to),
        isMark: start === null || end === null,
        isReversed: to < from,
      });
    }
  }
  placed.plans.sort((a, b) => a.from - b.from || a.to - b.to);
  return placed;
}

/* ── the axis ────────────────────────────────────────────────────────────────── */

export interface TimeRange {
  /** The first of the first month and the last of the last one, as day numbers. */
  from: number;
  to: number;
  days: number;
}

/** Whole months around the plans, and up to today when that is near. */
export function timeRange(plans: readonly Pick<PlacedPlan<unknown>, "from" | "to">[], today: string): TimeRange {
  const now = dayNumber(today) ?? 0;
  let first = plans.length ? Infinity : now;
  let last = plans.length ? -Infinity : now;
  for (const { from, to } of plans) {
    first = Math.min(first, from);
    last = Math.max(last, to);
  }
  if (now < first && first - now <= DAYS_TO_REACH_TODAY) first = now;
  if (now > last && now - last <= DAYS_TO_REACH_TODAY) last = now;
  const start = partsOf(first);
  const end = partsOf(last);
  const from = firstOfMonth(start.year, start.month);
  const to = firstOfMonth(end.year, end.month + 1) - 1;
  return { from, to, days: to - from + 1 };
}

export type BandKind = "day" | "week" | "month" | "quarter" | "year";

/** One heading over the axis, and how many days it covers. */
export interface Band {
  from: number;
  days: number;
  label: string;
}

/** The first day of the next band. */
function nextBand(kind: BandKind, day: number): number {
  const { year, month, weekday } = partsOf(day);
  if (kind === "day") return day + 1;
  if (kind === "week") return day + ((8 - weekday) % 7 || 7);
  if (kind === "month") return firstOfMonth(year, month + 1);
  if (kind === "quarter") return firstOfMonth(year, month - (month % 3) + 3);
  return firstOfMonth(year + 1, 0);
}

function bandLabel(kind: BandKind, day: number, withYear: boolean): string {
  const { year, month, date } = partsOf(day);
  if (kind === "day") return String(date);
  if (kind === "week") return `${date} ${short(month)}`;
  if (kind === "year") return String(year);
  const first = month - (month % 3);
  const label = kind === "month" ? short(month) : `${short(first)}–${short(first + 2)}`;
  return withYear ? `${label} ${year}` : label;
}

/** An axis cut up into days, weeks from Monday, months, quarters or years. */
export function bandsOf(kind: BandKind, range: TimeRange, withYear = false): Band[] {
  const bands: Band[] = [];
  for (let day = range.from; day <= range.to; ) {
    const next = Math.min(nextBand(kind, day), range.to + 1);
    bands.push({ from: day, days: next - day, label: bandLabel(kind, day, withYear) });
    day = next;
  }
  return bands;
}

/** The finest headings that still leave room for their words at a scale, under the coarser ones. */
export function axisHeadings(range: TimeRange, pixelsPerDay: number): { upper: Band[] | null; lower: Band[] } {
  if (pixelsPerDay >= 7) {
    return {
      upper: bandsOf("month", range, true),
      lower: bandsOf(pixelsPerDay >= 20 ? "day" : "week", range),
    };
  }
  if (pixelsPerDay < 0.6) return { upper: null, lower: bandsOf("year", range) };
  return { upper: bandsOf("year", range), lower: bandsOf(pixelsPerDay >= 1.1 ? "month" : "quarter", range) };
}

/** About what a bar's words take up in the chart's 11px type, with the space around them. */
const wordsWidth = (words: string): number => words.length * 6.2 + 16;

/**
 * Where a bar's words go: on it when they fit, else after it, else before it. `wordings` run from the
 * fullest to the shortest, and the first that fits somewhere is the one written. `null` when none
 * does: three letters and dots on a short bar tell nobody anything.
 */
export function placeWords(
  wordings: readonly (string | undefined)[],
  bar: { left: number; width: number; isMark: boolean },
  axisWidth: number,
): { words: string; place: "on" | "after" | "before" } | null {
  for (const words of wordings) {
    if (!words) continue;
    const width = wordsWidth(words);
    if (!bar.isMark && bar.width >= width) return { words, place: "on" };
    if (bar.left + bar.width + width <= axisWidth) return { words, place: "after" };
    if (bar.left >= width) return { words, place: "before" };
  }
  return null;
}

/* ── the calendar ────────────────────────────────────────────────────────────── */

export type CalendarMode = "month" | "quarter" | "year";

const MONTHS_IN: Record<CalendarMode, number> = { month: 1, quarter: 3, year: 12 };

/** A stretch of whole months; a month is its 'YYYY-MM'. */
export interface CalendarPeriod {
  months: string[];
  /** Its first and last day, 'YYYY-MM-DD'. */
  from: string;
  to: string;
  label: string;
}

const readMonth = (month: string) => ({ year: Number(month.slice(0, 4)), month: Number(month.slice(5, 7)) - 1 });

export const addMonths = (month: string, by: number): string => {
  const at = readMonth(month);
  return isoOfDay(firstOfMonth(at.year, at.month + by)).slice(0, 7);
};

/** "October 2026". */
export const monthLabel = (month: string): string => `${MONTHS[readMonth(month).month]} ${month.slice(0, 4)}`;

/** The month, quarter or year a month is in. */
export function calendarPeriod(mode: CalendarMode, month: string): CalendarPeriod {
  const size = MONTHS_IN[mode];
  const first = addMonths(month, -(readMonth(month).month % size));
  const months = Array.from({ length: size }, (_, index) => addMonths(first, index));
  const last = months[size - 1];
  return {
    months,
    from: `${first}-01`,
    to: isoOfDay(firstOfMonth(readMonth(last).year, readMonth(last).month + 1) - 1),
    label:
      mode === "month"
        ? monthLabel(first)
        : mode === "quarter"
          ? `${MONTHS[readMonth(first).month]} to ${monthLabel(last)}`
          : first.slice(0, 4),
  };
}

/** The period before or after, as the month to open it on. */
export const stepPeriod = (mode: CalendarMode, month: string, by: 1 | -1): string => addMonths(month, by * MONTHS_IN[mode]);

export interface CalendarDay {
  iso: string;
  date: number;
  /** Of the month itself, not one of the days beside it that fill its first or last week. */
  isInMonth: boolean;
}

/** A month as whole weeks from Sunday. */
export function monthGrid(month: string): CalendarDay[] {
  const at = readMonth(month);
  const first = firstOfMonth(at.year, at.month);
  const last = firstOfMonth(at.year, at.month + 1) - 1;
  const from = first - partsOf(first).weekday;
  const to = last + 6 - partsOf(last).weekday;
  return Array.from({ length: to - from + 1 }, (_, index) => {
    const day = from + index;
    return { iso: isoOfDay(day), date: partsOf(day).date, isInMonth: day >= first && day <= last };
  });
}

/** Events under the day they fall on, in the order given; one with no real date is left out. */
export function eventsByDay<T extends { date: string }>(events: readonly T[]): Map<string, T[]> {
  const days = new Map<string, T[]>();
  for (const event of events) {
    const day = dayNumber(event.date);
    if (day === null) continue;
    const iso = isoOfDay(day);
    const sameDay = days.get(iso);
    if (sameDay) sameDay.push(event);
    else days.set(iso, [event]);
  }
  return days;
}

/** The day with something on it that is nearest to a period with nothing: the next, else the last before. */
export function nearestDay(days: Iterable<string>, { from, to }: Pick<CalendarPeriod, "from" | "to">): string | null {
  let next: string | null = null;
  let previous: string | null = null;
  for (const day of days) {
    if (day > to && (next === null || day < next)) next = day;
    if (day < from && (previous === null || day > previous)) previous = day;
  }
  return next ?? previous;
}
