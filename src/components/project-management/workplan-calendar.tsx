"use client";

/**
 * Dates on a month, quarter or year calendar, for the drawing register and for purchase orders.
 *
 * A day shows its first entries and a button for the rest. On a phone, where seven columns leave a
 * label two letters wide, the month is dots over a list of what falls in it. Every entry also says in
 * words what it is, taken from the legend, so its colour is never the only sign.
 */

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatIsoDate, todayIso } from "@/lib/iso-date";
import {
  calendarPeriod,
  eventsByDay,
  monthGrid,
  monthLabel,
  nearestDay,
  stepPeriod,
  type CalendarMode,
} from "@/lib/project-management-mdl-timeline";
import { cn } from "@/lib/utils";

export type WorkplanCalendarEvent = {
  id: string;
  /** yyyy-MM-dd (or any ISO date string: only the day is used). */
  date: string;
  label: string;
  /** A second fact, such as the item a drawing is of: read out, and shown where a whole day is listed. */
  detail?: string;
  /** Resolved Tailwind colour, e.g. "bg-blue-500"; the legend item with the same one names what it is. */
  colorClass: string;
};

export type WorkplanCalendarLegendItem = {
  label: string;
  colorClass: string;
  /** Tells it apart without the colour; a plain dot when left out. */
  icon?: LucideIcon;
};

const MODES: { value: CalendarMode; label: string }[] = [
  { value: "month", label: "Month" },
  { value: "quarter", label: "Quarter" },
  { value: "year", label: "Year" },
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Entries a phone lists before it asks. */
const LISTED_AT_FIRST = 60;
const NONE: ReadonlySet<string> = new Set();

const plural = (count: number, noun: string) =>
  `${count.toLocaleString("en-IN")} ${count === 1 ? noun : noun.replace(/y$/, "ie") + "s"}`;
const fullDay = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

const kindOf = (event: WorkplanCalendarEvent, legend: WorkplanCalendarLegendItem[]) =>
  legend.find(({ colorClass }) => colorClass === event.colorClass);

/** "Due: GA drawing · Power transformer". */
function eventWords(event: WorkplanCalendarEvent, legend: WorkplanCalendarLegendItem[]): string {
  const kind = kindOf(event, legend);
  return `${kind ? `${kind.label}: ` : ""}${event.label}${event.detail ? ` · ${event.detail}` : ""}`;
}

/** "2 due, 1 approved". */
const daySummary = (events: WorkplanCalendarEvent[], legend: WorkplanCalendarLegendItem[]) =>
  legend
    .map(({ label, colorClass }) => ({ label, count: events.filter((event) => event.colorClass === colorClass).length }))
    .filter(({ count }) => count > 0)
    .map(({ label, count }) => `${count.toLocaleString("en-IN")} ${label.toLowerCase()}`)
    .join(", ");

function KindMark({ kind, colorClass }: { kind: WorkplanCalendarLegendItem | undefined; colorClass: string }) {
  const Icon = kind?.icon;
  return (
    <span
      className={cn("flex shrink-0 items-center justify-center text-white", Icon ? "h-4 w-4 rounded" : "h-2 w-2 rounded-full", colorClass)}
      aria-hidden="true"
    >
      {Icon ? <Icon className="h-3 w-3" /> : null}
    </span>
  );
}

function EventList({
  events,
  legend,
  onSelect,
}: {
  events: WorkplanCalendarEvent[];
  legend: WorkplanCalendarLegendItem[];
  onSelect: (id: string) => void;
}) {
  return (
    <ul className="divide-y overflow-hidden rounded-lg border">
      {events.map((event, index) => {
        const kind = kindOf(event, legend);
        return (
          <li key={`${event.id}/${event.colorClass}/${index}`}>
            <button
              type="button"
              onClick={() => onSelect(event.id)}
              className="flex min-h-11 w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <KindMark kind={kind} colorClass={event.colorClass} />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="font-medium">{event.label}</span>
                {event.detail ? ` · ${event.detail}` : null}
              </span>
              {kind ? <span className="shrink-0 text-xs text-muted-foreground">{kind.label}</span> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** A month with room for the entries themselves. */
function WideMonth({
  month,
  days,
  today,
  legend,
  onSelect,
  onOpenDay,
}: {
  month: string;
  days: Map<string, WorkplanCalendarEvent[]>;
  today: string;
  legend: WorkplanCalendarLegendItem[];
  onSelect: (id: string) => void;
  onOpenDay: (iso: string) => void;
}) {
  return (
    <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border bg-border">
      {WEEKDAYS.map((day) => (
        <div key={day} className="bg-muted px-2 py-1.5 text-center text-xs font-medium text-muted-foreground">
          {day}
        </div>
      ))}
      {monthGrid(month).map(({ iso, date, isInMonth }) => {
        const events = days.get(iso) ?? [];
        // A fourth entry takes no more room than the words "1 more".
        const shown = events.length <= 4 ? events : events.slice(0, 3);
        return (
          <div key={iso} className={cn("min-h-24 min-w-0 p-1.5", isInMonth ? "bg-card" : "bg-muted text-muted-foreground")}>
            <time
              dateTime={iso}
              aria-current={iso === today ? "date" : undefined}
              className={cn(
                "mb-1 flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium tabular-nums",
                iso === today && "bg-primary text-primary-foreground",
              )}
            >
              {date}
            </time>
            {shown.map((event, index) => {
              const words = eventWords(event, legend);
              return (
                <button
                  key={`${event.id}/${event.colorClass}/${index}`}
                  type="button"
                  onClick={() => onSelect(event.id)}
                  title={words}
                  aria-label={words}
                  className="flex min-h-6 w-full items-center gap-1.5 rounded px-0.5 text-left text-[11px] hover:bg-muted hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <KindMark kind={kindOf(event, legend)} colorClass={event.colorClass} />
                  <span className="min-w-0 truncate">{event.label}</span>
                </button>
              );
            })}
            {events.length > shown.length ? (
              <button
                type="button"
                onClick={() => onOpenDay(iso)}
                aria-label={`All ${events.length} on ${formatIsoDate(iso)}`}
                className="flex min-h-6 w-full items-center rounded px-0.5 text-left text-[11px] font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {events.length - shown.length} more
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** A month as dots, a day with anything on it opening as a list. */
function DotMonth({
  month,
  days,
  today,
  legend,
  onOpenDay,
}: {
  month: string;
  days: Map<string, WorkplanCalendarEvent[]>;
  today: string;
  legend: WorkplanCalendarLegendItem[];
  onOpenDay: (iso: string) => void;
}) {
  return (
    <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border bg-border">
      {WEEKDAYS.map((day) => (
        <div key={day} className="bg-muted py-1 text-center text-[10px] font-medium text-muted-foreground" aria-hidden="true">
          {day.slice(0, 1)}
        </div>
      ))}
      {monthGrid(month).map(({ iso, date, isInMonth }) => {
        // The days of the months beside it are left blank: they are drawn in their own month.
        if (!isInMonth) return <span key={iso} className="bg-card" aria-hidden="true" />;
        const events = days.get(iso);
        const cell = "flex min-h-11 flex-col items-center justify-center gap-0.5 bg-card p-0.5 sm:min-h-9";
        const number = (
          <time
            dateTime={iso}
            aria-current={iso === today ? "date" : undefined}
            className={cn(
              "flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] tabular-nums",
              events ? "font-semibold" : "text-muted-foreground",
              iso === today && "bg-primary text-primary-foreground",
            )}
          >
            {date}
          </time>
        );
        if (!events) {
          return (
            <div key={iso} className={cell}>
              {number}
            </div>
          );
        }
        const words = `${formatIsoDate(iso)}: ${daySummary(events, legend) || plural(events.length, "entry")}`;
        return (
          <button
            key={iso}
            type="button"
            onClick={() => onOpenDay(iso)}
            title={words}
            aria-label={words}
            className={cn(cell, "hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring")}
          >
            {number}
            <span className="flex gap-0.5" aria-hidden="true">
              {[...new Set(events.map((event) => event.colorClass))].slice(0, 5).map((colorClass) => (
                <span key={colorClass} className={cn("h-1.5 w-1.5 rounded-full", colorClass)} />
              ))}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export default function WorkplanCalendar({
  events,
  onSelectEvent,
  legend,
  emptyMessage = "No dates have been set yet.",
}: {
  events: WorkplanCalendarEvent[];
  onSelectEvent: (id: string) => void;
  legend: WorkplanCalendarLegendItem[];
  /** While there is no event at all. */
  emptyMessage?: string;
}) {
  const [today] = useState(todayIso);
  const [mode, setMode] = useState<CalendarMode>("month");
  const [month, setMonth] = useState(() => today.slice(0, 7));
  /** Legend colours that have been switched off. */
  const [hidden, setHidden] = useState<ReadonlySet<string>>(NONE);
  const [isListWhole, setIsListWhole] = useState(false);
  // Which day the dialog is about outlives its closing, so it does not go blank while it fades.
  const [day, setDay] = useState("");
  const [isDayOpen, setIsDayOpen] = useState(false);

  const period = useMemo(() => calendarPeriod(mode, month), [mode, month]);
  const days = useMemo(() => eventsByDay(events.filter((event) => !hidden.has(event.colorClass))), [events, hidden]);
  const counts = useMemo(() => {
    const inPeriod = [...eventsByDay(events)].filter(([iso]) => iso >= period.from && iso <= period.to).flatMap(([, list]) => list);
    return new Map(legend.map(({ colorClass }) => [colorClass, inPeriod.filter((event) => event.colorClass === colorClass).length]));
  }, [events, legend, period]);

  const agenda = [...days].filter(([iso]) => iso >= period.from && iso <= period.to).sort(([a], [b]) => a.localeCompare(b));
  const nearest = agenda.length ? null : nearestDay(days.keys(), period);
  const total = agenda.reduce((sum, [, list]) => sum + list.length, 0);
  const listed: typeof agenda = [];
  let room = isListWhole ? Infinity : LISTED_AT_FIRST;
  for (const [iso, list] of agenda) {
    if (room <= 0) break;
    listed.push([iso, list.slice(0, room)]);
    room -= list.length;
  }

  const show = (nextMonth: string, nextMode: CalendarMode = mode) => {
    setMonth(nextMonth);
    setMode(nextMode);
    setIsListWhole(false);
  };
  const openDay = (iso: string) => {
    setDay(iso);
    setIsDayOpen(true);
  };
  const switchKind = (colorClass: string) => {
    const next = new Set(hidden);
    if (!next.delete(colorClass)) next.add(colorClass);
    setHidden(next);
  };
  const dayEvents = days.get(day) ?? [];

  return (
    <section aria-label="Calendar" className="min-w-0 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h3 className="text-base font-semibold" aria-live="polite">
          {period.label}
        </h3>
        <div className="flex items-center gap-2 max-sm:w-full">
          <div role="group" aria-label="Months at a time" className="flex rounded-lg border bg-muted/50 p-0.5 max-sm:flex-1">
            {MODES.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                onClick={() => show(month, value)}
                className={cn(
                  "min-h-9 rounded-md px-1 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:flex-1 sm:px-3",
                  mode === value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-9 w-9"
              onClick={() => show(stepPeriod(mode, month, -1))}
              aria-label={`Previous ${mode}`}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button type="button" variant="outline" size="sm" className="h-9 px-2.5" onClick={() => show(today.slice(0, 7))}>
              Today
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-9 w-9"
              onClick={() => show(stepPeriod(mode, month, 1))}
              aria-label={`Next ${mode}`}
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>

      <div role="group" aria-label="What is shown" className="mt-3 flex flex-wrap gap-1.5">
        {legend.map((kind) => {
          const isShown = !hidden.has(kind.colorClass);
          return (
            <button
              key={kind.colorClass}
              type="button"
              aria-pressed={isShown}
              title={isShown ? `Hide ${kind.label.toLowerCase()}` : `Show ${kind.label.toLowerCase()}`}
              onClick={() => switchKind(kind.colorClass)}
              className={cn(
                "inline-flex min-h-9 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-3",
                isShown ? "bg-card" : "bg-muted text-muted-foreground line-through",
              )}
            >
              <KindMark kind={kind} colorClass={kind.colorClass} />
              {kind.label}
              <span className="tabular-nums text-muted-foreground">{(counts.get(kind.colorClass) ?? 0).toLocaleString("en-IN")}</span>
            </button>
          );
        })}
      </div>

      {agenda.length ? null : (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 rounded-lg bg-muted px-3 py-1 text-sm text-muted-foreground">
          <span className="py-1.5">{events.length ? `Nothing in ${period.label}.` : emptyMessage}</span>
          {nearest ? (
            <Button type="button" variant="link" size="sm" className="h-9 px-0" onClick={() => show(nearest.slice(0, 7))}>
              Go to {formatIsoDate(nearest)}
            </Button>
          ) : null}
        </div>
      )}

      <div className="mt-3">
        {mode === "month" ? (
          <>
            <div className="hidden sm:block">
              <WideMonth month={month} days={days} today={today} legend={legend} onSelect={onSelectEvent} onOpenDay={openDay} />
            </div>
            <div className="space-y-4 sm:hidden">
              <DotMonth month={month} days={days} today={today} legend={legend} onOpenDay={openDay} />
              {listed.map(([iso, list]) => (
                <div key={iso} className="space-y-1.5">
                  <h4 className="text-xs font-semibold text-muted-foreground">{fullDay(iso)}</h4>
                  <EventList events={list} legend={legend} onSelect={onSelectEvent} />
                </div>
              ))}
              {!isListWhole && total > LISTED_AT_FIRST ? (
                <Button type="button" variant="outline" className="w-full" onClick={() => setIsListWhole(true)}>
                  Show all {total.toLocaleString("en-IN")}
                </Button>
              ) : null}
            </div>
          </>
        ) : (
          <div className={cn("grid grid-cols-1 gap-4", mode === "quarter" ? "md:grid-cols-3" : "sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4")}>
            {period.months.map((one) => (
              <div key={one} className="min-w-0">
                <button
                  type="button"
                  onClick={() => show(one, "month")}
                  title={`Open ${monthLabel(one)}`}
                  className="mb-1 min-h-9 rounded-sm text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {monthLabel(one)}
                </button>
                <DotMonth month={one} days={days} today={today} legend={legend} onOpenDay={openDay} />
              </div>
            ))}
          </div>
        )}
      </div>

      <Dialog open={isDayOpen} onOpenChange={setIsDayOpen}>
        <DialogContent className={PM_DIALOG.content}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle className="sm:pr-4">{day ? fullDay(day) : "Day"}</DialogTitle>
            <DialogDescription>{daySummary(dayEvents, legend) || plural(dayEvents.length, "entry")}</DialogDescription>
          </DialogHeader>
          <div className={cn(PM_DIALOG.body, "sm:max-h-[60dvh] sm:overflow-y-auto")}>
            <EventList
              events={dayEvents}
              legend={legend}
              onSelect={(id) => {
                setIsDayOpen(false);
                onSelectEvent(id);
              }}
            />
          </div>
          <DialogFooter className={PM_DIALOG.footer}>
            <Button type="button" variant="outline" onClick={() => setIsDayOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
