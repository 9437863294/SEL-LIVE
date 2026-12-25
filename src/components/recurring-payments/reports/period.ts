import { financialYearMonths, financialYearRange, formatDay, monthsFrom, type MonthColumn } from '../../../lib/recurring-payments-analytics.ts';

/**
 * The period a report covers: a financial year, or a quarter or month of it, every year, or two
 * dates. Pure, so the ranges can be checked without a browser; the controls are in
 * `period-filter.tsx`.
 */

export const ALL_YEARS = 'all';
export const CUSTOM_DATES = 'custom';
export const WHOLE_YEAR = 'year';

export interface ReportPeriod {
  /** `2026-27`, `all` or `custom`. */
  year: string;
  /** `year`, `q1` to `q4`, or a month as `2026-04`. Only read when `year` is a financial year. */
  part: string;
  /** Only read when `year` is `custom`. Either may be blank. */
  from: string;
  to: string;
}

export interface PeriodRange {
  /** Inclusive; blank means no limit on that side. */
  from: string;
  to: string;
  label: string;
}

const QUARTERS = [
  { value: 'q1', label: 'Q1 (Apr–Jun)', start: 0 },
  { value: 'q2', label: 'Q2 (Jul–Sep)', start: 3 },
  { value: 'q3', label: 'Q3 (Oct–Dec)', start: 6 },
  { value: 'q4', label: 'Q4 (Jan–Mar)', start: 9 },
] as const;

export const yearPeriod = (year: string): ReportPeriod => ({ year, part: WHOLE_YEAR, from: '', to: '' });

const lastDayOf = (monthKey: string) => {
  const [year, month] = monthKey.split('-').map(Number);
  return `${monthKey}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;
};

/** The parts of a financial year to choose from: the whole of it, its quarters, its months. */
export function partsOf(year: string): Array<{ value: string; label: string }> {
  return [
    { value: WHOLE_YEAR, label: 'Whole year' },
    ...QUARTERS.map(({ value, label }) => ({ value, label })),
    ...financialYearMonths(year).map((month) => ({ value: month.key, label: month.label })),
  ];
}

export function rangeOf(period: ReportPeriod): PeriodRange {
  if (period.year === ALL_YEARS) return { from: '', to: '', label: 'All years' };
  if (period.year === CUSTOM_DATES) {
    const { from, to } = period;
    const label = from && to ? `${formatDay(from)} to ${formatDay(to)}` : from ? `From ${formatDay(from)}` : to ? `Up to ${formatDay(to)}` : 'All dates';
    return { from, to, label };
  }
  const quarter = QUARTERS.find((item) => item.value === period.part);
  if (quarter) {
    const months = financialYearMonths(period.year);
    return { from: `${months[quarter.start].key}-01`, to: lastDayOf(months[quarter.start + 2].key), label: `${quarter.label}, FY ${period.year}` };
  }
  const month = financialYearMonths(period.year).find((item) => item.key === period.part);
  if (month) return { from: `${month.key}-01`, to: lastDayOf(month.key), label: month.label };
  return { ...financialYearRange(period.year), label: `FY ${period.year}` };
}

/** Whether a `YYYY-MM-DD` date is in the range. A blank date is only in a range with no limits. */
export function inRange(date: string | undefined | null, range: Pick<PeriodRange, 'from' | 'to'>): boolean {
  if (!range.from && !range.to) return true;
  if (!date) return false;
  const day = date.slice(0, 10);
  return (!range.from || day >= range.from) && (!range.to || day <= range.to);
}

/** The same dates `years` earlier. 29 February stays as written: it still sorts correctly. */
export const yearsBack = (date: string, years = 1) => (date ? `${Number(date.slice(0, 4)) - years}${date.slice(4)}` : '');

/** The months a range touches; empty when it has no start or no end. */
export function monthsOfRange(range: Pick<PeriodRange, 'from' | 'to'>): MonthColumn[] {
  if (!range.from || !range.to || range.to < range.from) return [];
  const [fromYear, fromMonth] = range.from.split('-').map(Number);
  const [toYear, toMonth] = range.to.split('-').map(Number);
  return monthsFrom(range.from, (toYear - fromYear) * 12 + (toMonth - fromMonth) + 1);
}
