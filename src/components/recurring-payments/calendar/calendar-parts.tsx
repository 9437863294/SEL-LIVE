'use client';

/** The pieces every calendar view draws with: how a payment looks, the legend, a day's heading. */

import { AlertTriangle, Ban, CalendarClock, CalendarOff, CheckCircle2, Clock, PauseCircle, Receipt, type LucideIcon } from 'lucide-react';
import { StatusBadge } from '@/components/shared/status-badge';
import { currency } from '@/lib/recurring-payments';
import { cn } from '@/lib/utils';
import type { DueItem } from '../route-reports/due-items';
import type { WorkingDays } from '../route-reports/use-due-data';
import { dayTitle, toneOf, type CalendarDay, type CalendarTone } from './calendar-model';

/** Each kind has its own icon and word: the colour is never what tells them apart. */
export const TONES: Record<CalendarTone, { label: string; icon: LucideIcon; box: string; dot: string }> = {
  overdue: { label: 'Overdue', icon: AlertTriangle, box: 'border-red-200 bg-red-50 text-red-700', dot: 'bg-red-500' },
  due: { label: 'To pay', icon: Receipt, box: 'border-indigo-200 bg-indigo-50 text-indigo-700', dot: 'bg-indigo-500' },
  approval: { label: 'Pending approval', icon: Clock, box: 'border-amber-200 bg-amber-50 text-amber-700', dot: 'bg-amber-500' },
  held: { label: 'Held up', icon: PauseCircle, box: 'border-slate-300 bg-slate-100 text-slate-700', dot: 'bg-slate-500' },
  paid: { label: 'Paid', icon: CheckCircle2, box: 'border-emerald-200 bg-emerald-50 text-emerald-700', dot: 'bg-emerald-500' },
  planned: { label: 'Planned', icon: CalendarClock, box: 'border-dashed border-slate-300 bg-card text-muted-foreground', dot: 'border border-slate-500 bg-transparent' },
  voided: { label: 'Cancelled, waived or rejected', icon: Ban, box: 'border-slate-200 bg-card text-muted-foreground line-through', dot: 'bg-slate-300' },
};

/** Only the kinds on show, so the key never explains something that is not there. */
export function CalendarLegend({ items, daysOff, holidays }: { items: readonly DueItem[]; daysOff: boolean; holidays: boolean }) {
  const present = new Set(items.map(toneOf));
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground" aria-label="What the marks mean">
      {(Object.keys(TONES) as CalendarTone[]).filter((tone) => present.has(tone)).map((tone) => {
        const { label, icon: Icon, box } = TONES[tone];
        return (
          <li key={tone} className="inline-flex items-center gap-1.5">
            <span className={cn('inline-flex h-4 w-4 items-center justify-center rounded border', box)}><Icon className="h-2.5 w-2.5" aria-hidden="true" /></span>
            {label}
          </li>
        );
      })}
      {daysOff && (
        <li className="inline-flex items-center gap-1.5">
          <span className="inline-block h-4 w-4 rounded border bg-muted" aria-hidden="true" />
          Day off
        </li>
      )}
      {holidays && (
        <li className="inline-flex items-center gap-1.5">
          <CalendarOff className="h-3.5 w-3.5" aria-hidden="true" />
          Holiday
        </li>
      )}
    </ul>
  );
}

/** What a screen reader hears for an entry whose text on screen is cut short. */
export const itemLabel = (item: DueItem) => `${item.title}, ${currency(item.amount)}, ${item.planned ? 'planned, not raised yet' : item.status}`;

/** One payment inside a day. `roomy` adds the vendor and the status in words (the week view). */
export function CalendarEntry({ item, onOpen, roomy = false }: { item: DueItem; onOpen: (item: DueItem) => void; roomy?: boolean }) {
  const { icon: Icon, box } = TONES[toneOf(item)];
  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      aria-label={itemLabel(item)}
      title={`${item.title} · ${item.vendorName || 'Vendor not recorded'} · ${item.status}`}
      className={cn('block w-full min-w-0 rounded-md border px-1.5 py-1 text-left text-[11px] leading-snug outline-none focus-visible:ring-2 focus-visible:ring-ring', box)}
    >
      <span className="flex min-w-0 items-start gap-1">
        <Icon className="mt-px h-3 w-3 shrink-0" aria-hidden="true" />
        <span className={cn('min-w-0 font-medium', roomy ? 'line-clamp-2' : 'truncate')}>{item.title}</span>
      </span>
      {roomy && <span className="mt-0.5 block truncate">{item.vendorName || 'Vendor not recorded'}</span>}
      <span className="flex min-w-0 items-baseline gap-1">
        <span className="tabular-nums">{currency(item.amount)}</span>
        {item.planned ? <span className="truncate">Planned</span> : null}
      </span>
      {roomy && !item.planned && <span className="block truncate">{item.status}</span>}
    </button>
  );
}

export function HolidayName({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn('flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground', className)} title={`Holiday: ${name}`}>
      <CalendarOff className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="truncate"><span className="sr-only">Holiday: </span>{name}</span>
    </span>
  );
}

/**
 * Payments under each other, a day at a time: one line of columns from `md` up, a two-line card on a
 * phone. Used by the agenda, a phone's week and month, and the window a busy day opens.
 */
export function DayList({ days, today, calendar, ownerOf, onOpen, headings = true }: { days: readonly CalendarDay[]; today: string; calendar: WorkingDays; ownerOf: (id?: string) => string; onOpen: (item: DueItem) => void; headings?: boolean }) {
  return (
    <div className="space-y-4">
      {days.map((day) => {
        const holiday = calendar.holidayOn(day.date);
        return (
          <section key={day.date} aria-label={dayTitle(day.date)} className="break-inside-avoid-page">
            {headings && (
              <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b pb-1">
                <h3 className="text-sm font-semibold">
                  {day.date === today && <span className="mr-1.5 rounded-md bg-primary px-1.5 py-0.5 text-[11px] text-primary-foreground">Today</span>}
                  {dayTitle(day.date)}
                </h3>
                {holiday ? <HolidayName name={holiday} className="mr-auto" /> : calendar.isDayOff(day.date) ? <span className="mr-auto text-[11px] text-muted-foreground">Day off</span> : null}
                <span className="text-xs text-muted-foreground">
                  {day.items.length} payment{day.items.length === 1 ? '' : 's'} · <span className="font-semibold tabular-nums text-foreground">{currency(day.total)}</span>
                </span>
              </div>
            )}
            <ul className="divide-y">
              {day.items.map((item) => {
                const { icon: Icon, label } = TONES[toneOf(item)];
                const isVoided = toneOf(item) === 'voided';
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onOpen(item)}
                      aria-label={itemLabel(item)}
                      className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-md px-1.5 py-2 text-left text-[13px] outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.4fr)_minmax(0,1.1fr)_minmax(0,1.1fr)_6.5rem_10rem]"
                    >
                      <span className="flex min-w-0 items-center gap-2 font-medium" title={item.title}>
                        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-label={label} />
                        <span className={cn('truncate', isVoided && 'line-through')}>{item.title}</span>
                      </span>
                      <span className={cn('text-right font-semibold tabular-nums md:order-5', isVoided && 'line-through')}>{currency(item.amount)}</span>
                      <span className="truncate text-muted-foreground md:order-2 md:text-foreground" title={item.vendorName}>{item.vendorName || '—'}</span>
                      <span className="hidden truncate md:order-3 md:block" title={item.category}>{item.category || '—'}</span>
                      <span className="hidden truncate md:order-4 md:block" title={ownerOf(item.assignedTo)}>{ownerOf(item.assignedTo) || 'No owner'}</span>
                      <span className="justify-self-end md:order-6 md:justify-self-start"><StatusBadge status={item.status} className={item.planned ? 'border-dashed' : undefined} /></span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
