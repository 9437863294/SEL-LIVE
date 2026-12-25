'use client';

import { useMemo, useState } from 'react';
import { Input } from '@/components/ui/input';
import { financialYearOf, financialYearsOf } from '@/lib/recurring-payments-analytics';
import { OptionSelect } from './filters';
import { ALL_YEARS, CUSTOM_DATES, partsOf, rangeOf, WHOLE_YEAR, yearPeriod, type ReportPeriod } from './period';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The report's period, starting at the current financial year unless the link that opened it named
 * dates (`?from=&to=`).
 */
export function useReportPeriod(today: string, params?: { get(name: string): string | null } | null) {
  const [start] = useState<ReportPeriod>(() => {
    const date = (name: string) => {
      const value = (params?.get(name) || '').trim();
      return ISO_DATE.test(value) ? value : '';
    };
    const from = date('from');
    const to = date('to');
    return from || to ? { year: CUSTOM_DATES, part: WHOLE_YEAR, from, to } : yearPeriod(financialYearOf(today));
  });
  const [period, setPeriod] = useState(start);
  const range = useMemo(() => rangeOf(period), [period]);
  const initial = yearPeriod(financialYearOf(today));
  return {
    period,
    setPeriod,
    range,
    /** Counts as a filter when it is not the current financial year. */
    changed: period.year !== initial.year || period.part !== WHOLE_YEAR,
    reset: () => setPeriod(initial),
  };
}

/**
 * Year, then the part of it. Rendered as the first controls of a `FilterBar`, which lays them out,
 * so this returns them side by side with no wrapper of its own.
 */
export function PeriodFilter({
  value,
  onChange,
  dates,
  today,
  allowAll = true,
}: {
  value: ReportPeriod;
  onChange: (next: ReportPeriod) => void;
  /** The dates the report is about; the years on offer are the ones they fall in. */
  dates: Array<string | undefined>;
  today: string;
  /** Off for a report whose totals would mean nothing over every year. */
  allowAll?: boolean;
}) {
  const years = useMemo(() => {
    const known = financialYearsOf(dates.filter((date): date is string => ISO_DATE.test(date || '')).map((dueDate) => ({ dueDate })), today);
    return [
      ...known.map((year) => ({ value: year, label: `FY ${year}` })),
      ...(allowAll ? [{ value: ALL_YEARS, label: 'All years' }] : []),
      { value: CUSTOM_DATES, label: 'Choose dates' },
    ];
  }, [dates, today, allowAll]);

  return (
    <>
      <OptionSelect
        label="Financial year"
        value={value.year}
        options={years}
        // Choosing dates starts from the dates on screen, so the figures do not jump to everything.
        onChange={(year) => {
          const range = rangeOf(value);
          onChange(year === CUSTOM_DATES ? { year, part: WHOLE_YEAR, from: range.from, to: range.to } : yearPeriod(year));
        }}
      />
      {value.year === CUSTOM_DATES ? (
        <>
          <Input type="date" aria-label="From date" value={value.from} max={value.to || undefined} onChange={(event) => onChange({ ...value, from: event.target.value })} />
          <Input type="date" aria-label="To date" value={value.to} min={value.from || undefined} onChange={(event) => onChange({ ...value, to: event.target.value })} />
        </>
      ) : value.year !== ALL_YEARS ? (
        <OptionSelect label="Part of the year" value={value.part} options={partsOf(value.year)} onChange={(part) => onChange({ ...value, part })} />
      ) : null}
    </>
  );
}
