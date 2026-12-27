'use client';

/** The module's date controls: one day with a step either side, and a period with named choices. */

import { useCallback, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { todayWorkDate } from '@/lib/windows-agent';

/* ── days as text ────────────────────────────────────────────────────────────────────────────── */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (value: string | null | undefined): value is string =>
  typeof value === 'string' && DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

/** A work date some days on. Reckoned in UTC on a bare date, so no time zone can shift it. */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Every day from one to another, both included. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= to && out.length < 400; day = addDays(day, 1)) out.push(day);
  return out;
}

/** A day out of an address, or today when it is missing, not a date, or still to come. */
export const dayFrom = (value: string | null | undefined): string => {
  const today = todayWorkDate();
  return isDay(value) && value <= today ? value : today;
};

/* ── one day ─────────────────────────────────────────────────────────────────────────────────── */

/** The box is cleared for a moment while a date is retyped; an empty date is never passed on. */
export function DayPicker({ value, onChange }: { value: string; onChange: (day: string) => void }) {
  const today = todayWorkDate();
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <Button type="button" variant="outline" size="icon" className="h-9 w-9 shrink-0" aria-label="Previous day" title="Previous day" onClick={() => onChange(addDays(value, -1))}>
        <ChevronLeft className="h-4 w-4" aria-hidden />
      </Button>
      <Input
        type="date"
        value={value}
        max={today}
        onChange={(event) => {
          if (isDay(event.target.value) && event.target.value <= today) onChange(event.target.value);
        }}
        aria-label="Date"
        className="h-9 min-w-0 flex-1 sm:w-[10rem] sm:flex-none"
      />
      <Button type="button" variant="outline" size="icon" className="h-9 w-9 shrink-0" aria-label="Next day" title="Next day" disabled={value >= today} onClick={() => onChange(addDays(value, 1))}>
        <ChevronRight className="h-4 w-4" aria-hidden />
      </Button>
      {value !== today ? (
        <Button type="button" variant="ghost" size="sm" className="h-9 shrink-0" onClick={() => onChange(today)}>
          Today
        </Button>
      ) : null}
    </div>
  );
}

/* ── a period ────────────────────────────────────────────────────────────────────────────────── */

export type PeriodPreset = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'lastMonth' | 'custom';

const PRESETS: { value: PeriodPreset; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'month', label: 'This month' },
  { value: 'lastMonth', label: 'Last month' },
  { value: 'custom', label: 'Choose dates' },
];

/** The days of a named period, both ends included, as the office counts them. */
export function daysOf(preset: Exclude<PeriodPreset, 'custom'>, today: string = todayWorkDate()): { from: string; to: string } {
  const monthStart = `${today.slice(0, 7)}-01`;
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday':
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case '30d':
      return { from: addDays(today, -29), to: today };
    case 'month':
      return { from: monthStart, to: today };
    case 'lastMonth': {
      const end = addDays(monthStart, -1);
      return { from: `${end.slice(0, 7)}-01`, to: end };
    }
    default:
      return { from: addDays(today, -6), to: today };
  }
}

export interface PeriodState {
  preset: PeriodPreset;
  from: string;
  to: string;
  setPreset: (preset: PeriodPreset) => void;
  setDates: (from: string, to: string) => void;
}

export function usePeriod(initial: Exclude<PeriodPreset, 'custom'> = '7d'): PeriodState {
  const [state, setState] = useState<{ preset: PeriodPreset; from: string; to: string }>(() => ({ preset: initial, ...daysOf(initial) }));
  const setPreset = useCallback(
    (preset: PeriodPreset) => setState((current) => (preset === 'custom' ? { ...current, preset } : { preset, ...daysOf(preset) })),
    [],
  );
  const setDates = useCallback((from: string, to: string) => {
    if (!isDay(from) || !isDay(to)) return;
    setState({ preset: 'custom', from: from <= to ? from : to, to });
  }, []);
  return { ...state, setPreset, setDates };
}

/** Children of a `FilterBar`, so on a phone they fold behind its Filters button. */
export function PeriodFilter({ period }: { period: PeriodState }) {
  const today = todayWorkDate();
  return (
    <>
      <Select value={period.preset} onValueChange={(value) => period.setPreset(value as PeriodPreset)}>
        <SelectTrigger aria-label="Period" className="text-left">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PRESETS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {period.preset === 'custom' ? (
        <div className="flex min-w-0 items-center gap-1.5">
          <Input type="date" aria-label="From" className="min-w-0 flex-1" value={period.from} max={period.to} onChange={(event) => period.setDates(event.target.value, period.to)} />
          <span className="text-xs text-muted-foreground">to</span>
          <Input type="date" aria-label="To" className="min-w-0 flex-1" value={period.to} min={period.from} max={today} onChange={(event) => period.setDates(period.from, event.target.value)} />
        </div>
      ) : null}
    </>
  );
}
