// Explicit extensions: unit-tested directly under Node (tests/recurring-payments-calendar.test.mjs).
import { addDaysTo, daysBetween, monthsFrom } from '../../../lib/recurring-payments-analytics.ts';
import { formatSpan, sumOwed, weekStartOf, type DueItem } from './due-items.ts';

/**
 * The cash-flow forecast's arithmetic: what is already past due as its own opening lines, then what
 * falls due week by week or month by month, told apart by how sure the amount is, running up to a
 * total — and, when the reader gives the money they have, down to what would be left.
 */

export interface ForecastPeriod {
  key: string;
  label: string;
  /** For a chart axis or a narrow column. */
  short: string;
  from: string;
  to: string;
}

const monthEndOf = (monthKey: string) => {
  const [year, month] = monthKey.split('-').map(Number);
  return `${monthKey}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;
};

const monthName = (monthKey: string) =>
  new Date(`${monthKey}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

/** The calendar months from the one `from` is in to the one `to` is in, cut to those two dates. */
export function monthPeriods(from: string, to: string): ForecastPeriod[] {
  if (to < from) return [];
  const [fromYear, fromMonth] = from.split('-').map(Number);
  const [toYear, toMonth] = to.split('-').map(Number);
  const count = (toYear - fromYear) * 12 + (toMonth - fromMonth) + 1;
  return monthsFrom(from, count).map((month) => {
    const first = `${month.key}-01`;
    const last = monthEndOf(month.key);
    const start = first < from ? from : first;
    const end = last > to ? to : last;
    const whole = start === first && end === last;
    return { key: month.key, label: whole ? monthName(month.key) : `${monthName(month.key)} (${formatSpan(start, end)})`, short: month.label, from: start, to: end };
  });
}

/** The Sunday-to-Saturday weeks between two dates, the first and last cut to them. */
export function weekPeriods(from: string, to: string): ForecastPeriod[] {
  const periods: ForecastPeriod[] = [];
  for (let start = from; start <= to; ) {
    const saturday = addDaysTo(weekStartOf(start), 6);
    const end = saturday > to ? to : saturday;
    periods.push({ key: start, label: formatSpan(start, end), short: formatSpan(start, start), from: start, to: end });
    start = addDaysTo(end, 1);
  }
  return periods;
}

export type ForecastHorizon = '8w' | '3m' | '6m' | '12m' | 'custom';

/** This week and the seven after it; or this month and the months after it, up to the count. */
export function horizonPeriods(horizon: ForecastHorizon, today: string, custom: { from: string; to: string }): { unit: 'week' | 'month'; periods: ForecastPeriod[] } {
  if (horizon === '8w') return { unit: 'week', periods: weekPeriods(today, addDaysTo(weekStartOf(today), 8 * 7 - 1)) };
  if (horizon === 'custom') {
    // The past is on the opening lines; a forecast starts today at the earliest.
    const from = custom.from > today ? custom.from : today;
    const to = custom.to && custom.to >= from ? custom.to : addDaysTo(from, 89);
    const unit = daysBetween(from, to) <= 62 ? 'week' : 'month';
    return { unit, periods: unit === 'week' ? weekPeriods(from, to) : monthPeriods(from, to) };
  }
  const months = monthsFrom(today, { '3m': 3, '6m': 6, '12m': 12 }[horizon]);
  return { unit: 'month', periods: monthPeriods(today, monthEndOf(months[months.length - 1].key)) };
}

export interface ForecastLine {
  key: string;
  label: string;
  short: string;
  /** `overdue` and `grace` are the opening lines: already past their due date. */
  kind: 'overdue' | 'grace' | 'period';
  billed: number;
  fixed: number;
  estimated: number;
  /** Out of the total: cycles not raised yet. */
  notRaised: number;
  total: number;
  cumulative: number;
  /** What would be left of the opening balance; `null` when none was given. */
  left: number | null;
  items: DueItem[];
}

export interface Forecast {
  lines: ForecastLine[];
  total: number;
  /** The first line on which the money runs out. */
  shortAt: ForecastLine | null;
}

export function buildForecast(items: readonly DueItem[], periods: readonly ForecastPeriod[], today: string, opening: number | null): Forecast {
  // A payment fully settled but not yet closed owes nothing, and a line of ₹0 is only noise.
  const owing = items.filter((item) => item.owed > 0 && item.dueDate);
  const past = owing.filter((item) => item.dueDate < today || item.status === 'Overdue');
  const ahead = owing.filter((item) => item.dueDate >= today && item.status !== 'Overdue');
  const groups = [
    { key: 'overdue', label: 'Overdue now', short: 'Overdue', kind: 'overdue' as const, items: past.filter((item) => item.status === 'Overdue') },
    { key: 'grace', label: 'Past due, still in grace', short: 'In grace', kind: 'grace' as const, items: past.filter((item) => item.status !== 'Overdue') },
    ...periods.map((period) => ({
      key: period.key,
      label: period.label,
      short: period.short,
      kind: 'period' as const,
      items: ahead.filter((item) => item.dueDate >= period.from && item.dueDate <= period.to),
    })),
  ].filter((group) => group.kind === 'period' || group.items.length > 0);

  let cumulative = 0;
  const lines = groups.map((group): ForecastLine => {
    const of = (basis: DueItem['basis']) => sumOwed(group.items.filter((item) => item.basis === basis));
    const total = sumOwed(group.items);
    cumulative += total;
    return {
      ...group,
      billed: of('Billed'),
      fixed: of('Fixed'),
      estimated: of('Estimated'),
      notRaised: sumOwed(group.items.filter((item) => item.planned)),
      total,
      cumulative,
      left: opening === null ? null : opening - cumulative,
    };
  });
  return { lines, total: cumulative, shortAt: lines.find((line) => line.left !== null && line.left < 0) ?? null };
}

export interface SplitRow {
  name: string;
  /** One amount per forecast line, in the same order. */
  amounts: number[];
  total: number;
}

/** The forecast's lines split by project, category or vendor, largest first. */
export function splitForecast(lines: readonly ForecastLine[], nameOf: (item: DueItem) => string): SplitRow[] {
  const rows = new Map<string, SplitRow>();
  lines.forEach((line, index) => {
    for (const item of line.items) {
      const name = nameOf(item).trim() || 'Not recorded';
      const row = rows.get(name) ?? { name, amounts: lines.map(() => 0), total: 0 };
      row.amounts[index] += item.owed;
      row.total += item.owed;
      rows.set(name, row);
    }
  });
  return [...rows.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}
