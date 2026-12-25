'use client';

/** The month and week grids, and the month as it looks on a phone. */

import { useState } from 'react';
import { inrShort, formatDay } from '@/lib/recurring-payments-analytics';
import { currency } from '@/lib/recurring-payments';
import { cn } from '@/lib/utils';
import type { DueItem } from '../route-reports/due-items';
import type { WorkingDays } from '../route-reports/use-due-data';
import { CalendarEntry, DayList, HolidayName, TONES } from './calendar-parts';
import { dayTitle, toneOf, weeksOf, type CalendarDay, type CalendarSpan } from './calendar-model';

export const WEEK_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export interface GridProps {
  span: CalendarSpan;
  days: ReadonlyMap<string, CalendarDay>;
  today: string;
  calendar: WorkingDays;
  onOpen: (item: DueItem) => void;
}

const dayNumber = (date: string) => Number(date.slice(8));

function WeekDayRow() {
  return (
    <div className="grid grid-cols-7 border-b bg-muted text-center text-xs font-semibold">
      {WEEK_DAYS.map((day) => <div key={day} className="py-1.5">{day}</div>)}
    </div>
  );
}

function DayNumber({ date, today }: { date: string; today: string }) {
  return (
    <span className={cn('inline-flex h-6 min-w-6 items-center justify-center rounded-full text-xs font-medium', date === today && 'bg-primary px-1 font-bold text-primary-foreground')}>
      {dayNumber(date)}
      {date === today && <span className="sr-only"> (today)</span>}
    </span>
  );
}

/** A busy day shows three and "+n more", which opens the whole day. */
const ENTRIES_SHOWN = 3;

export function MonthGrid({ span, days, today, calendar, onOpen, onOpenDay }: GridProps & { onOpenDay: (date: string) => void }) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <WeekDayRow />
      {weeksOf(span).map((week, index) => (
        <div key={week.find(Boolean) ?? index} className="grid grid-cols-7 border-b last:border-b-0">
          {week.map((date, column) => {
            if (!date) return <div key={column} className="border-r bg-muted/20 last:border-r-0" />;
            const day = days.get(date);
            const holiday = calendar.holidayOn(date);
            const items = day?.items ?? [];
            // A fourth entry takes no more room than the line saying there is one more.
            const shown = items.length <= ENTRIES_SHOWN + 1 ? items : items.slice(0, ENTRIES_SHOWN);
            return (
              <div key={date} className={cn('min-h-[6.75rem] min-w-0 border-r p-1.5 last:border-r-0', (holiday || calendar.isDayOff(date)) && 'bg-muted/40')}>
                <div className="mb-1 flex min-w-0 items-center justify-between gap-1">
                  {items.length ? (
                    <button type="button" onClick={() => onOpenDay(date)} aria-label={`Open ${dayTitle(date)}, ${items.length} payment${items.length === 1 ? '' : 's'}, ${currency(day?.total ?? 0)}`} className="flex min-w-0 flex-1 items-center justify-between gap-1 rounded outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                      <DayNumber date={date} today={today} />
                      <span className="truncate text-[11px] font-semibold tabular-nums text-muted-foreground" title={currency(day?.total ?? 0)}>{inrShort(day?.total ?? 0)}</span>
                    </button>
                  ) : (
                    <DayNumber date={date} today={today} />
                  )}
                </div>
                {holiday && <HolidayName name={holiday} className="mb-1" />}
                <div className="space-y-1">
                  {shown.map((item) => <CalendarEntry key={item.id} item={item} onOpen={onOpen} />)}
                  {items.length > shown.length && (
                    <button type="button" onClick={() => onOpenDay(date)} className="w-full rounded-md px-1.5 py-0.5 text-left text-[11px] font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                      +{items.length - shown.length} more
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** Seven columns with every payment in full: title, vendor, amount and status. */
export function WeekGrid({ span, days, today, calendar, onOpen }: GridProps) {
  const [week] = weeksOf(span);
  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="grid grid-cols-7">
        {week.map((date, column) => {
          if (!date) return null;
          const day = days.get(date);
          const holiday = calendar.holidayOn(date);
          return (
            <section key={date} aria-label={dayTitle(date)} className={cn('min-h-[18rem] min-w-0 border-r last:border-r-0', (holiday || calendar.isDayOff(date)) && 'bg-muted/40')}>
              <div className="border-b bg-muted px-2 py-1.5">
                <div className="flex items-center justify-between gap-1 text-xs font-semibold">
                  {WEEK_DAYS[column]}
                  <DayNumber date={date} today={today} />
                </div>
                <p className="h-4 truncate text-[11px] tabular-nums text-muted-foreground">{day ? currency(day.total) : ''}</p>
              </div>
              <div className="space-y-1.5 p-1.5">
                {holiday && <HolidayName name={holiday} />}
                {day?.items.map((item) => <CalendarEntry key={item.id} item={item} onOpen={onOpen} roomy />)}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** A phone's month: a small grid with a dot for each payment, and the chosen day's payments under it. */
export function PhoneMonth({ span, days, today, calendar, onOpen, ownerOf }: GridProps & { ownerOf: (id?: string) => string }) {
  const [picked, setPicked] = useState('');
  // Until a day of this month is chosen: today, else the first day with something on it.
  const chosen =
    picked >= span.from && picked <= span.to ? picked
    : today >= span.from && today <= span.to ? today
    : [...days.keys()].find((date) => date >= span.from && date <= span.to) ?? span.from;
  const day = days.get(chosen);
  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-lg border">
        <WeekDayRow />
        {weeksOf(span).map((week, index) => (
          <div key={week.find(Boolean) ?? index} className="grid grid-cols-7 border-b last:border-b-0">
            {week.map((date, column) => {
              if (!date) return <div key={column} className="bg-muted/20" />;
              const items = days.get(date)?.items ?? [];
              const holiday = calendar.holidayOn(date);
              return (
                <button
                  key={date}
                  type="button"
                  aria-pressed={date === chosen}
                  aria-label={`${dayTitle(date)}${holiday ? `, holiday: ${holiday}` : ''}, ${items.length ? `${items.length} payment${items.length === 1 ? '' : 's'}, ${currency(days.get(date)?.total ?? 0)}` : 'nothing due'}`}
                  onClick={() => setPicked(date)}
                  className={cn(
                    'flex min-h-12 min-w-0 flex-col items-center gap-1 py-1 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                    (holiday || calendar.isDayOff(date)) && 'bg-muted/40',
                    date === chosen && 'ring-2 ring-inset ring-primary',
                  )}
                >
                  <DayNumber date={date} today={today} />
                  <span className="flex h-2 items-center gap-0.5" aria-hidden="true">
                    {items.slice(0, 3).map((item) => <span key={item.id} className={cn('h-1.5 w-1.5 rounded-full', TONES[toneOf(item)].dot)} />)}
                    {items.length > 3 && <span className="text-[9px] leading-none text-muted-foreground">+</span>}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {day ? (
        <DayList days={[day]} today={today} calendar={calendar} ownerOf={ownerOf} onOpen={onOpen} />
      ) : (
        <p className="py-4 text-center text-sm text-muted-foreground">Nothing is due on {formatDay(chosen)}.</p>
      )}
    </div>
  );
}
