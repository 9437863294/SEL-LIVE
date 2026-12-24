"use client";

/**
 * Plans as bars on a time axis, for the drawing register and for purchase orders.
 *
 * The axis runs over whole months around the plans. "All" fits it to the width there is; the other
 * scales scroll sideways, under names that stay put. A row with one date is a mark on that day, and
 * rows that cannot be drawn are counted below the chart instead of quietly missing from it.
 */

import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CalendarDays, CalendarRange } from "lucide-react";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import { formatIsoDate, todayIso } from "@/lib/iso-date";
import { axisHeadings, dayNumber, placePlans, placeWords, timeRange, type PlacedPlan } from "@/lib/project-management-mdl-timeline";
import { cn } from "@/lib/utils";

export type GanttRow = {
  id: string;
  label: string;
  /** A second fact about the row, in a column of its own where there is room for one. */
  sublabel?: string;
  /** yyyy-MM-dd. A row with only one of the two dates is drawn as a mark on that day. */
  start: string;
  end: string;
  /** The state in words, on the bar or beside it. */
  barLabel?: string;
  /** The same in fewer words, for a bar with no room for all of them. */
  shortLabel?: string;
  /** solid Tailwind bg-* class for the bar */
  colorClass: string;
};

export type GanttLegendItem = {
  label: string;
  colorClass: string;
};

type Zoom = "day" | "week" | "month" | "year" | "all";

/** "All" has no fixed scale: it fits the whole axis to the width there is. */
const PIXELS_PER_DAY: Record<Exclude<Zoom, "all">, number> = { day: 32, week: 12, month: 4, year: 1.2 };
const ZOOMS: { value: Zoom; label: string }[] = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "year", label: "Year" },
  { value: "all", label: "All" },
];
/** Fitted to the width, a month is then about 30 pixels: less than that and the bars say nothing. */
const LEGIBLE_SCALE = 1;
const MIN_BAR_WIDTH = 6;
const MARK_SIZE = 12;

const between = (value: number, least: number, most: number) => Math.max(least, Math.min(value, most));

/** The plan in words, for the tooltip and for a screen reader. */
function planWords({ row, from, to, isMark, isReversed }: PlacedPlan<GanttRow>): string {
  const start = formatIsoDate(row.start.slice(0, 10));
  const end = formatIsoDate(row.end.slice(0, 10));
  const days = to - from + 1;
  const dates = isMark
    ? dayNumber(row.start) === null
      ? `Ends ${end}, no start date`
      : `Starts ${start}, no end date`
    : isReversed
      ? `${start} to ${end}: the end is before the start`
      : `${start} to ${end}, ${days} day${days === 1 ? "" : "s"}`;
  return [row.label, row.sublabel, dates, row.barLabel].filter(Boolean).join(" · ");
}

export default function GanttChart({
  rows,
  onSelectRow,
  legend,
  emptyMessage,
  emptyAction,
  labelHeading = "Item",
  sublabelHeading = "Details",
  noun = "item",
}: {
  rows: GanttRow[];
  onSelectRow: (id: string) => void;
  legend: GanttLegendItem[];
  emptyMessage?: string;
  /** The next step while there is nothing to draw. */
  emptyAction?: ReactNode;
  labelHeading?: string;
  sublabelHeading?: string;
  /** What a row is, for the notes below the chart. */
  noun?: string;
}) {
  const [today] = useState(todayIso);
  const [chosenZoom, setChosenZoom] = useState<Zoom | null>(null);
  const [width, setWidth] = useState(0);
  const scroller = useRef<HTMLDivElement | null>(null);
  /** The day in the middle of the view, kept there when the scale changes. */
  const middle = useRef<number | null>(null);

  const attach = useCallback((node: HTMLDivElement | null) => {
    scroller.current = node;
    if (!node) return undefined;
    setWidth(node.clientWidth);
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node);
    return () => {
      observer.disconnect();
      scroller.current = null;
    };
  }, []);

  const { plans, undated, misdated } = useMemo(() => placePlans(rows, today), [rows, today]);
  const range = useMemo(() => timeRange(plans, today), [plans, today]);
  const paging = usePaging(plans, 100);

  const isNarrow = width < 560;
  const nameWidth = isNarrow ? 136 : 232;
  const detailWidth = width >= 900 && rows.some((row) => row.sublabel) ? 192 : 0;
  const labelWidth = nameWidth + detailWidth;
  const room = Math.max(width - labelWidth, 160);

  const zoom = chosenZoom ?? (room / range.days >= LEGIBLE_SCALE ? "all" : "month");
  const isFitted = zoom === "all";
  const perDay = isFitted ? room / range.days : PIXELS_PER_DAY[zoom];
  const timelineWidth = isFitted ? room : range.days * perDay;
  const xOf = (day: number) => (day - range.from) * perDay;
  const { upper, lower } = useMemo(() => axisHeadings(range, perDay), [range, perDay]);

  const todayNumber = dayNumber(today) ?? 0;
  const isTodayOnAxis = todayNumber >= range.from && todayNumber <= range.to;
  const todayX = xOf(todayNumber + 0.5);

  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node) return;
    node.scrollLeft = isFitted || middle.current === null ? 0 : (middle.current - range.from) * perDay - room / 2;
  }, [isFitted, perDay, range.from, room]);

  const pickZoom = (next: Zoom) => {
    // The whole axis has no day in the middle yet: go to today, or as near to it as the axis comes.
    middle.current ??= isFitted ? between(todayNumber, range.from, range.to) : range.from + room / 2 / perDay;
    setChosenZoom(next);
  };
  const goToToday = () => {
    middle.current = todayNumber;
    if (scroller.current) scroller.current.scrollLeft = todayX - room / 2;
  };

  const notes =
    undated.length || misdated.length ? (
      <div className="space-y-1 text-xs">
        {misdated.length ? (
          <div className="flex flex-wrap items-center gap-x-2 text-amber-700">
            <span className="flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {misdated.length === 1
                ? `1 ${noun} has a date many years from today, so it is not drawn. Check its dates:`
                : `${misdated.length.toLocaleString("en-IN")} ${noun}s have a date many years from today, so they are not drawn. Check their dates:`}
            </span>
            {misdated.slice(0, 5).map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => onSelectRow(row.id)}
                className="min-h-9 max-w-[16rem] truncate rounded-sm font-semibold underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                title={row.label}
              >
                {row.label}
              </button>
            ))}
            {misdated.length > 5 ? <span>and {(misdated.length - 5).toLocaleString("en-IN")} more</span> : null}
          </div>
        ) : null}
        {undated.length ? (
          <p className="text-muted-foreground">
            {undated.length === 1
              ? `1 ${noun} has no start or end date, so it is not drawn.`
              : `${undated.length.toLocaleString("en-IN")} ${noun}s have no start or end date, so they are not drawn.`}
          </p>
        ) : null}
      </div>
    ) : null;

  if (!plans.length) {
    return (
      <div className="space-y-2">
        <PmEmptyState
          icon={CalendarRange}
          title="Nothing to draw yet"
          description={emptyMessage ?? "Nothing scheduled yet."}
          action={emptyAction}
        />
        {misdated.length ? notes : null}
      </div>
    );
  }

  // A line for every day of two years is a grey sheet, and slow: then the months will do.
  const lines = (lower.length <= 150 || !upper ? lower : upper).slice(1);

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <ul aria-label="What the colours mean" className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
          {legend.map((item) => (
            <li key={item.label} className="flex items-center gap-1.5">
              <span className={cn("h-2.5 w-2.5 rounded-sm", item.colorClass)} aria-hidden="true" /> {item.label}
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-2 max-sm:w-full">
          {!isFitted && isTodayOnAxis ? (
            <Button type="button" variant="outline" size="sm" className="h-9 px-2.5" onClick={goToToday}>
              <CalendarDays className="mr-1.5 h-4 w-4" aria-hidden="true" /> Today
            </Button>
          ) : null}
          <div role="group" aria-label="Scale of the time axis" className="flex rounded-lg border bg-muted/50 p-0.5 max-sm:flex-1">
            {ZOOMS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                aria-pressed={zoom === value}
                onClick={() => pickZoom(value)}
                className={cn(
                  "min-h-9 rounded-md px-1 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:flex-1 sm:px-3",
                  zoom === value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div
        ref={attach}
        onScroll={(event) => {
          if (!isFitted) middle.current = range.from + (event.currentTarget.scrollLeft + room / 2) / perDay;
        }}
        role="region"
        aria-label="Time axis"
        tabIndex={0}
        className="max-h-[max(22rem,calc(100dvh-14rem))] overflow-auto overscroll-x-contain rounded-xl border bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="relative" style={{ width: labelWidth + timelineWidth }}>
          <div className="pointer-events-none absolute inset-y-0" style={{ left: labelWidth, width: timelineWidth }} aria-hidden="true">
            {lines.map((band) => (
              <span key={band.from} className="absolute inset-y-0 w-px bg-border/70" style={{ left: xOf(band.from) }} />
            ))}
            {isTodayOnAxis ? <span className="absolute inset-y-0 w-0.5 bg-violet-600" style={{ left: todayX - 1 }} /> : null}
          </div>

          <div className="sticky top-0 z-20 flex border-b bg-muted text-xs font-medium text-muted-foreground">
            <div className="sticky left-0 z-10 flex shrink-0 items-end border-r bg-muted pb-1.5" style={{ width: labelWidth }}>
              <span className="truncate px-3" style={{ width: nameWidth }}>
                {labelHeading}
              </span>
              {detailWidth ? (
                <span className="truncate px-3" style={{ width: detailWidth }}>
                  {sublabelHeading}
                </span>
              ) : null}
            </div>
            <div style={{ width: timelineWidth }} aria-hidden="true">
              {isTodayOnAxis ? (
                <div className="relative h-4 overflow-hidden">
                  <span
                    className="absolute top-0 -translate-x-1/2 rounded-sm bg-violet-600 px-1 text-[10px] font-semibold leading-4 text-white"
                    style={{ left: between(todayX, 17, timelineWidth - 17) }}
                  >
                    Today
                  </span>
                </div>
              ) : null}
              {upper ? (
                <div className="flex h-6">
                  {upper.map((band) => (
                    <div key={band.from} className="shrink-0 border-r text-[11px] leading-6" style={{ width: band.days * perDay }}>
                      {/* Stays beside the names while its month or year is scrolled past. */}
                      <span className="sticky whitespace-nowrap px-1.5" style={{ left: labelWidth }}>
                        {band.label}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
              <div className="flex h-7">
                {lower.map((band) => (
                  <div
                    key={band.from}
                    className="shrink-0 overflow-hidden whitespace-nowrap border-r text-center text-[11px] leading-7"
                    style={{ width: band.days * perDay }}
                  >
                    {/* A week cut short by the start of the axis has no room for its date. */}
                    {band.days * perDay >= band.label.length * 5 ? band.label : null}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <ul aria-label={`${labelHeading} plans, earliest first`}>
            {paging.rows.map((plan) => {
              const { row, from, to, isMark } = plan;
              const words = planWords(plan);
              const barWidth = isMark ? MARK_SIZE : Math.max((to - from + 1) * perDay, MIN_BAR_WIDTH);
              const left = isMark ? xOf(from + 0.5) - MARK_SIZE / 2 : xOf(from);
              const state = placeWords([row.barLabel, row.shortLabel], { left, width: barWidth, isMark }, timelineWidth);
              return (
                <li key={row.id} className={cn("group flex border-b last:border-b-0 hover:bg-muted/50", isNarrow ? "h-11" : "h-9")}>
                  <div className="sticky left-0 z-10 shrink-0 border-r bg-card group-hover:bg-muted" style={{ width: labelWidth }}>
                    <button
                      type="button"
                      onClick={() => onSelectRow(row.id)}
                      title={words}
                      aria-label={words}
                      className="flex h-full w-full items-center text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <span className="shrink-0 px-3 font-medium" style={{ width: nameWidth }}>
                        <span className={cn("[overflow-wrap:anywhere]", isNarrow ? "line-clamp-2" : "line-clamp-1")}>{row.label}</span>
                      </span>
                      {detailWidth ? (
                        <span className="shrink-0 truncate px-3 text-muted-foreground" style={{ width: detailWidth }}>
                          {row.sublabel || "—"}
                        </span>
                      ) : null}
                    </button>
                  </div>
                  <div className="relative shrink-0" style={{ width: timelineWidth }}>
                    {/* For the mouse: the name beside it does the same from the keyboard. */}
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-hidden="true"
                      onClick={() => onSelectRow(row.id)}
                      title={words}
                      className={cn(
                        "absolute top-1/2 -translate-y-1/2 overflow-hidden shadow-sm hover:brightness-110",
                        isMark ? "h-3 rotate-45 rounded-[2px]" : "h-5 rounded text-left text-[11px] font-medium leading-5 text-white",
                        row.colorClass,
                      )}
                      style={{ left, width: barWidth }}
                    >
                      {state?.place === "on" ? <span className="block truncate px-2">{state.words}</span> : null}
                    </button>
                    {state && state.place !== "on" ? (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute top-1/2 -translate-y-1/2 px-1 text-[11px] text-muted-foreground"
                        style={state.place === "after" ? { left: left + barWidth } : { right: timelineWidth - left }}
                      >
                        {/* Covers the lines of the axis, and today's, where they would run through the words. */}
                        <span className="whitespace-nowrap rounded bg-card/90 px-0.5">{state.words}</span>
                      </span>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      {plans.length > 100 ? (
        <Pager
          {...paging.pager}
          onPage={(page) => {
            paging.pager.onPage(page);
            scroller.current?.scrollTo({ top: 0 });
          }}
        />
      ) : null}
      {notes}
    </div>
  );
}
