'use client';

/**
 * The calendar on paper: one landscape sheet for a month or a week. Heights are in millimetres and
 * add up to less than a landscape A4 page, and widths are shares of whatever the page gives, so it
 * still fits when the print window has been switched to portrait.
 */

import { useCompanyProfile } from '@/hooks/use-company-profile';
import { currency } from '@/lib/recurring-payments';
import { inrShort } from '@/lib/recurring-payments-analytics';
import type { DueItem } from '../route-reports/due-items';
import type { WorkingDays } from '../route-reports/use-due-data';
import { WEEK_DAYS } from './calendar-views';
import { toneOf, weeksOf, type CalendarDay, type CalendarFigures, type CalendarSpan, type CalendarTone } from './calendar-model';

/** Paper is often black and white: a mark says what the colour says on screen. */
const MARKS: Record<CalendarTone, { mark: string; label: string }> = {
  overdue: { mark: '!', label: 'overdue' },
  due: { mark: '○', label: 'to pay' },
  approval: { mark: '◐', label: 'pending approval' },
  held: { mark: '‖', label: 'held up' },
  planned: { mark: 'P', label: 'planned, not raised yet' },
  paid: { mark: '✓', label: 'paid' },
  voided: { mark: '×', label: 'cancelled, waived or rejected' },
};

/** What the weeks share between them, and the lines a payment and a day's heading take. */
const GRID_MM = 148;
const LINE_MM = 3.5;
const HEAD_MM = 5;

export function CalendarPrintSheet({ span, days, figures, filters, calendar }: { span: CalendarSpan; days: ReadonlyMap<string, CalendarDay>; figures: CalendarFigures; filters: string[]; calendar: WorkingDays }) {
  const { profile } = useCompanyProfile();
  const weeks = weeksOf(span);
  const rowMm = GRID_MM / weeks.length;
  // Two lines for a payment in a week's tall cells, one in a month's.
  const lines = weeks.length === 1 ? 2 : 1;
  const tones = new Set([...days.values()].flatMap((day) => day.items.map(toneOf)));
  return (
    <div className="keep-light hidden bg-white text-black print:block">
      <style>{'@media print { @page { size: A4 landscape; margin: 8mm; } }'}</style>
      <div className="flex items-end justify-between gap-4 pb-1">
        <div>
          <p className="text-[11px] font-semibold">{profile.legalName}</p>
          <p className="text-base font-bold leading-tight">Payment calendar, {span.title}</p>
        </div>
        <p className="text-right text-[10px] leading-snug">
          To pay {currency(figures.toPay.amount)} · Paid {currency(figures.paid.amount)} · Overdue {currency(figures.overdue.amount)}
          {figures.planned.count > 0 && ` · Planned ${currency(figures.planned.amount)}`}
          {filters.length > 0 && <span className="block">{filters.join(' · ')}</span>}
        </p>
      </div>
      <div className="grid grid-cols-7 border border-slate-400 text-center text-[10px] font-semibold">
        {WEEK_DAYS.map((day) => <div key={day}>{day}</div>)}
      </div>
      <div className="border-x border-slate-400">
        {weeks.map((week, index) => (
          <div key={week.find(Boolean) ?? index} className="grid grid-cols-7 border-b border-slate-400" style={{ height: `${rowMm}mm` }}>
            {week.map((date, column) => (
              <div key={date ?? column} className="min-w-0 overflow-hidden border-r border-slate-300 px-1 last:border-r-0">
                {date && <PrintDay date={date} day={days.get(date)} note={calendar.holidayOn(date) || (calendar.isDayOff(date) ? 'Day off' : '')} room={Math.floor((rowMm - HEAD_MM) / (LINE_MM * lines))} lines={lines} />}
              </div>
            ))}
          </div>
        ))}
      </div>
      <p className="pt-1 text-[9px]">
        {(Object.keys(MARKS) as CalendarTone[]).filter((tone) => tones.has(tone)).map((tone) => `${MARKS[tone].mark} ${MARKS[tone].label}`).join('   ')}
      </p>
    </div>
  );
}

function PrintDay({ date, day, note, room, lines }: { date: string; day?: CalendarDay; note: string; room: number; lines: number }) {
  const items = day?.items ?? [];
  const shown: DueItem[] = items.length <= room ? items : items.slice(0, Math.max(0, room - 1));
  const rest = items.slice(shown.length);
  return (
    <>
      <div className="flex items-baseline justify-between gap-1 overflow-hidden text-[9px]" style={{ height: `${HEAD_MM}mm` }}>
        <span className="text-[11px] font-bold">{Number(date.slice(8))}</span>
        <span className="min-w-0 flex-1 truncate italic">{note}</span>
        <span className="font-semibold tabular-nums">{day ? inrShort(day.total) : ''}</span>
      </div>
      {shown.map((item) => {
        const tone = toneOf(item);
        return (
          <div key={item.id} className="overflow-hidden text-[9px] leading-none" style={{ height: `${LINE_MM * lines}mm` }}>
            <div className="flex items-baseline gap-1">
              <span className="w-2 shrink-0 text-center font-bold">{MARKS[tone].mark}</span>
              <span className={`min-w-0 flex-1 truncate${tone === 'voided' ? ' line-through' : ''}`}>{item.title}</span>
              <span className="shrink-0 tabular-nums">{inrShort(item.amount)}</span>
            </div>
            {lines > 1 && <div className="truncate pl-3 pt-0.5">{item.vendorName}</div>}
          </div>
        );
      })}
      {rest.length > 0 && (
        <div className="text-[8px] font-semibold leading-none">
          +{rest.length} more, {inrShort(rest.reduce((sum, item) => sum + (toneOf(item) === 'voided' ? 0 : item.amount), 0))}
        </div>
      )}
    </>
  );
}
