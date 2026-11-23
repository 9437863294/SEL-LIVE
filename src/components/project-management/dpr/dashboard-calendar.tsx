"use client";

/**
 * The filing calendar: one cell per day of the period, one mark per scope — submitted, draft,
 * missing (a past recording day with nothing filed: a gap), due (today, nothing filed yet),
 * upcoming (a recording day ahead), or not expected (off the scope's recording schedule, a
 * non-working day, or outside the project's dates).
 *
 * When a scope shown records weekly or on chosen days, it is week by week instead: one row per
 * week, and per scope only the sheets it owes or filed (the user, 2026-11-23: a weekly project
 * should not read day-wise).
 *
 * Status is never colour alone: every mark carries a glyph (✓ ✎ ! • or an outline), the legend
 * names each one, and each cell's label reads the day out in words. A mark for a day that has
 * happened, or for today, opens that scope's sheet for the date.
 */

import Link from "next/link";
import { DPR_BASE_PATH, formatPeriodLabel, parseIsoDate, type DprScope } from "@/lib/project-management-dpr";
import { dprCoverIsWindow } from "@/lib/project-management-dpr-schedule";
import {
  DPR_FILING_STATES,
  type DprFilingCalendar,
  type DprFilingDay,
  type DprFilingMark,
  type DprFilingState,
} from "@/lib/project-management-dpr-dashboard";
import { dprHref } from "@/components/project-management/dpr/dpr-shell";
import { DPR_STATUS_COLOURS, useDprChartPalette } from "@/components/project-management/dpr/dashboard-charts";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const STATE_TEXT: Record<DprFilingState, string> = {
  submitted: "Submitted",
  draft: "Draft",
  missing: "Missing (gap)",
  due: "Due today",
  future: "Upcoming",
  off: "Not expected",
};

const STATE_GLYPH: Record<DprFilingState, string> = {
  submitted: "✓",
  draft: "✎",
  missing: "!",
  due: "•",
  future: "",
  off: "",
};

/** Due today: an outline in the app's blue — something to do, not yet a problem. */
const DUE_BLUE = "#2563eb";

function useStateStyle() {
  const palette = useDprChartPalette();
  return (state: DprFilingState): { backgroundColor?: string; color?: string; borderColor?: string } => {
    switch (state) {
      case "submitted":
        return { backgroundColor: DPR_STATUS_COLOURS.good, color: "#ffffff" };
      case "draft":
        return { backgroundColor: DPR_STATUS_COLOURS.warning, color: "#0b0b0b" };
      case "missing":
        return { backgroundColor: DPR_STATUS_COLOURS.critical, color: "#ffffff" };
      case "due":
        return { borderColor: DUE_BLUE, color: palette.mode === "dark" ? "#93c5fd" : DUE_BLUE };
      case "off":
        return { backgroundColor: palette.neutral };
      default:
        return { borderColor: "hsl(var(--border))" };
    }
  };
}

/** The outline a mark without a fill draws: solid for due today, dashed for upcoming. */
const outlineClass = (state: DprFilingState) =>
  state === "future" ? "border border-dashed" : state === "due" ? "border-[1.5px] border-solid" : "";

function DayCell({
  day,
  scopes,
  mappingId,
}: {
  day: DprFilingDay;
  scopes: DprScope[];
  mappingId: string;
}) {
  const styleFor = useStateStyle();
  const label = `${formatPeriodLabel("Day", day.date)} · ${scopes
    .map((scope) => `${scope}: ${STATE_TEXT[day.states[scope] ?? "off"].toLowerCase()}`)
    .join(" · ")}`;
  return (
    <div
      className={cn(
        "flex min-h-[52px] flex-col gap-1 rounded-md border p-1",
        day.isToday ? "border-primary ring-1 ring-primary" : "border-border/60",
      )}
      title={label}
    >
      <span className={cn("text-[11px] leading-none tabular-nums", day.isToday ? "font-bold text-primary" : "text-muted-foreground")}>
        {day.day}
      </span>
      <div className="flex flex-col gap-0.5">
        {scopes.map((scope) => {
          const state = day.states[scope] ?? "off";
          const mark = (
            <span
              className={cn(
                "flex h-4 items-center justify-center gap-0.5 rounded-sm text-[10px] font-semibold leading-none",
                outlineClass(state),
              )}
              style={styleFor(state)}
            >
              {scopes.length > 1 ? <span aria-hidden="true">{scope.charAt(0)}</span> : null}
              <span aria-hidden="true">{STATE_GLYPH[state]}</span>
            </span>
          );
          // A day that has happened, or today, links to its sheet — to record it, finish the draft,
          // or read it. Upcoming and not-expected days have nothing to open.
          return state === "future" || state === "off" ? (
            <div key={scope} aria-hidden="true">
              {mark}
            </div>
          ) : (
            <Link
              key={scope}
              href={dprHref(`${DPR_BASE_PATH}/entry`, mappingId, { scope, date: day.date })}
              aria-label={`${scope}, ${formatPeriodLabel("Day", day.date)}: ${STATE_TEXT[state]}. Open the sheet.`}
              className="rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {mark}
            </Link>
          );
        })}
      </div>
      <span className="sr-only">{label}</span>
    </div>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2–8 Nov", "30 Nov – 6 Dec", or "28 Nov" for a one-day stretch. */
function weekLabel(startDate: string, endDate: string): string {
  const start = parseIsoDate(startDate);
  const end = parseIsoDate(endDate);
  if (!start || !end) return `${startDate} – ${endDate}`;
  const dayMonth = (date: Date) => `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  if (startDate === endDate) return dayMonth(start);
  if (start.getMonth() === end.getMonth()) return `${start.getDate()}–${dayMonth(end)}`;
  return `${dayMonth(start)} – ${dayMonth(end)}`;
}

/** "Sat 28" — or just "28" where a week holds several of the scope's sheets (a daily scope). */
function markLabel(isoDate: string, compact: boolean): string {
  const date = parseIsoDate(isoDate);
  if (!date) return isoDate;
  return compact ? String(date.getDate()) : `${WEEKDAYS[(date.getDay() + 6) % 7]} ${date.getDate()}`;
}

/** One sheet in the week-by-week view: the date, its state's glyph and fill; past and today open it. */
function SheetMark({
  scope,
  mark,
  compact,
  mappingId,
}: {
  scope: DprScope;
  mark: DprFilingMark;
  compact: boolean;
  mappingId: string;
}) {
  const styleFor = useStateStyle();
  const covers = dprCoverIsWindow(mark.cover)
    ? ` — covers ${formatPeriodLabel("Day", mark.cover.startDate)} to ${formatPeriodLabel("Day", mark.cover.endDate)}`
    : "";
  const label = `${scope}, ${formatPeriodLabel("Day", mark.date)}${covers}: ${STATE_TEXT[mark.state]}`;
  const chip = (
    <span
      className={cn(
        "inline-flex h-5 items-center justify-center gap-1 whitespace-nowrap rounded-sm px-1.5 text-[11px] font-semibold leading-none tabular-nums",
        compact && "min-w-[1.5rem] px-1",
        outlineClass(mark.state),
        mark.isToday && "ring-1 ring-primary ring-offset-1 ring-offset-background",
      )}
      style={styleFor(mark.state)}
    >
      {STATE_GLYPH[mark.state] ? <span aria-hidden="true">{STATE_GLYPH[mark.state]}</span> : null}
      <span aria-hidden="true">{markLabel(mark.date, compact)}</span>
    </span>
  );
  // Upcoming sheets have nothing to open yet.
  return mark.state === "future" ? (
    <span title={label}>
      {chip}
      <span className="sr-only">{label}</span>
    </span>
  ) : (
    <Link
      href={dprHref(`${DPR_BASE_PATH}/entry`, mappingId, { scope, date: mark.date })}
      title={label}
      aria-label={`${label}. Open the sheet.`}
      className="rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {chip}
    </Link>
  );
}

/**
 * Week by week, for scopes recorded weekly or on chosen days: one row per week, one column per
 * scope, and in each cell only the sheets that scope owes (or filed) that week — so a weekly scope
 * reads one sheet a week, not six days it owes nothing on.
 */
function WeekTable({ calendar, mappingId }: { calendar: DprFilingCalendar; mappingId: string }) {
  const columns = { gridTemplateColumns: `4.75rem repeat(${calendar.scopes.length}, minmax(0, 1fr))` };
  return (
    <div role="table" aria-label="Sheets filed, week by week" className="space-y-1">
      <div role="row" className="grid items-end gap-1" style={columns}>
        <div role="columnheader" className="px-1 text-[11px] font-medium text-muted-foreground">
          Week
        </div>
        {calendar.scopes.map((scope) => (
          <div key={scope} role="columnheader" className="min-w-0 px-1">
            <div className="text-xs font-semibold">{scope}</div>
            <div className="text-[11px] leading-tight text-muted-foreground">{calendar.scheduleText[scope]}</div>
          </div>
        ))}
      </div>
      {calendar.weekRows.map((week) => (
        <div key={week.startDate} role="row" className="grid gap-1" style={columns}>
          <div
            role="rowheader"
            className={cn(
              "flex items-center px-1 text-[11px] tabular-nums",
              week.isCurrent ? "font-bold text-primary" : "text-muted-foreground",
            )}
          >
            {weekLabel(week.startDate, week.endDate)}
          </div>
          {calendar.scopes.map((scope) => {
            const marks = week.marks[scope] ?? [];
            return (
              <div
                key={scope}
                role="cell"
                className={cn(
                  "flex min-h-[2.25rem] min-w-0 flex-wrap content-center items-center gap-1 rounded-md border p-1",
                  week.isCurrent ? "border-primary/50" : "border-border/60",
                )}
              >
                {marks.length === 0 ? (
                  <>
                    <span aria-hidden="true" className="px-1 text-xs text-muted-foreground">
                      —
                    </span>
                    <span className="sr-only">No {scope} sheet expected this week</span>
                  </>
                ) : (
                  marks.map((mark) => (
                    <SheetMark key={mark.date} scope={scope} mark={mark} compact={marks.length > 2} mappingId={mappingId} />
                  ))
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function DprFilingCalendarView({
  calendar,
  mappingId,
}: {
  calendar: DprFilingCalendar;
  mappingId: string;
}) {
  const styleFor = useStateStyle();
  if (calendar.weeks.length === 0) return null;
  // The week view lists sheets only, so "not expected" has no mark there — a dash stands for it.
  const legend = calendar.daily ? DPR_FILING_STATES : DPR_FILING_STATES.filter((state) => state !== "off");
  return (
    <div className="space-y-3">
      {calendar.truncated ? (
        <p className="text-xs text-muted-foreground">
          Showing the most recent {formatPeriodLabel("Day", calendar.range.startDate)} –{" "}
          {formatPeriodLabel("Day", calendar.range.endDate)} of a longer period.
        </p>
      ) : null}
      {calendar.daily ? (
        <div className="grid grid-cols-7 gap-1" role="group" aria-label="Daily sheets filed">
          {WEEKDAYS.map((weekday) => (
            <div key={weekday} aria-hidden="true" className="text-center text-[11px] font-medium text-muted-foreground">
              {weekday}
            </div>
          ))}
          {calendar.weeks.flatMap((week, weekIndex) =>
            week.map((day, dayIndex) =>
              day ? (
                <DayCell key={day.date} day={day} scopes={calendar.scopes} mappingId={mappingId} />
              ) : (
                <div key={`pad-${weekIndex}-${dayIndex}`} aria-hidden="true" />
              ),
            ),
          )}
        </div>
      ) : (
        <WeekTable calendar={calendar} mappingId={mappingId} />
      )}

      <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
        {legend.map((state) => (
          <span key={state} className="inline-flex items-center gap-1.5">
            <span
              className={cn(
                "inline-flex h-4 w-4 items-center justify-center rounded-sm text-[10px] font-semibold",
                outlineClass(state),
              )}
              style={styleFor(state)}
              aria-hidden="true"
            >
              {STATE_GLYPH[state]}
            </span>
            {STATE_TEXT[state]}
          </span>
        ))}
        {calendar.daily ? null : (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-flex w-4 justify-center">
              —
            </span>
            No sheet expected that week
          </span>
        )}
      </div>

      <div className={cn("grid grid-cols-1 gap-2 sm:grid-cols-2", calendar.scopes.length >= 3 && "xl:grid-cols-3")}>
        {calendar.scopes.map((scope) => {
          const counts = calendar.counts[scope];
          if (!counts) return null;
          return (
            <div key={scope} className="rounded-md bg-muted/40 px-3 py-2 text-xs">
              <span className="font-semibold">{scope}</span>{" "}
              <span className="text-muted-foreground tabular-nums">
                {counts.submitted} submitted · {counts.draft} draft ·{" "}
                <span className={counts.missing > 0 ? "font-semibold text-rose-600" : undefined}>
                  {counts.missing} missing
                </span>
                {counts.due > 0 ? " · due today" : ""}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
