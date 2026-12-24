"use client";

/**
 * What both plan charts are drawn from — the planned curve, and planned against earned and spent:
 * the colours, the time axis, a tooltip that names every line, the legend, and the card with its
 * table of the same figures.
 *
 * Colour follows what a line is, never its place in the list, so planned is the same blue-violet on
 * every chart. The three were checked for contrast and for the common kinds of colour blindness on
 * the light and the dark card. The plan another one is held against is grey: it is the background.
 */

import type { ReactNode } from "react";
import { PLAN_CARD, Tip, wholeRupees } from "@/components/project-management/controls/baseline-frame";
import { Segmented } from "@/components/project-management/controls/controls-ui";
import { useTheme } from "@/components/theme/ThemeProvider";
import { chartChrome } from "@/components/ui/chart";
import { formatINRCompact } from "@/lib/bill-tracking/money";
import { formatIsoDate } from "@/lib/iso-date";
import { axisDates, formatPeriodKey, periodKeyOf } from "@/lib/project-control-baseline";
import { cn } from "@/lib/utils";

const COLOURS = {
  light: { planned: "#4f46e5", other: "#64748b", earned: "#059669", cost: "#ea580c" },
  dark: { planned: "#6366f1", other: "#94a3b8", earned: "#1fa87c", cost: "#ea580c" },
} as const;

export type PlanSeries = keyof (typeof COLOURS)["light"];

export function usePlanColours(): Readonly<Record<PlanSeries, string>> {
  const { resolvedMode } = useTheme();
  return resolvedMode === "dark" ? COLOURS.dark : COLOURS.light;
}

/* ── Axes ───────────────────────────────────────────────────────────────────────────────────── */

// The axis runs on UTC midnights and is read back in UTC, so no time zone can move a date by a day.
const toTime = (date: string): number => Date.parse(`${date}T00:00:00Z`);
const toDate = (time: number): string => new Date(time).toISOString().slice(0, 10);

/** Months read as months; a window too short for them is marked with its own two dates. */
const axisLabel = (time: number): string => {
  const date = toDate(time);
  return date.endsWith("-01") ? formatPeriodKey(periodKeyOf(date)) : formatIsoDate(date);
};

const AXIS = { stroke: chartChrome.axis, tick: { fontSize: 11 }, tickLine: false } as const;

/** Props for the `XAxis` of a chart whose rows carry `time`, from its first date to its last. */
export const timeAxis = (from: string, to: string) => ({
  ...AXIS,
  dataKey: "time",
  type: "number" as const,
  scale: "time" as const,
  domain: [toTime(from), toTime(to)] as [number, number],
  ticks: axisDates(from, to).map(toTime),
  tickFormatter: axisLabel,
  interval: "preserveStartEnd" as const,
  minTickGap: 16,
});

/** Props for a `YAxis` in rupees. */
export const MONEY_AXIS = { ...AXIS, axisLine: false, width: 68, tickFormatter: formatINRCompact } as const;

/** Props for the line that marks today; nothing is drawn when today is off the axis. */
export const todayLine = (today: string) => ({
  x: toTime(today),
  stroke: chartChrome.axis,
  strokeWidth: 1.5,
  strokeDasharray: "4 4",
  ifOverflow: "discard" as const,
  label: { value: "Today", position: "insideTopLeft" as const, fontSize: 11, fill: chartChrome.axis },
});

/* ── Reading a point ────────────────────────────────────────────────────────────────────────── */

export interface PlanTooltipLine {
  series: PlanSeries;
  label: string;
  /** Absent when nothing is known for the date. */
  value?: number;
  /** After the figure: its share of the budget. */
  pct?: number;
}

export function PlanTooltip({ heading, lines, note }: { heading: string; lines: readonly PlanTooltipLine[]; note?: string }) {
  const colours = usePlanColours();
  return (
    <div className="max-w-[18rem] rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
      <p className="mb-1.5 font-semibold">{heading}</p>
      <ul className="space-y-1">
        {lines.map((line) => (
          <li key={line.series} className="flex items-center gap-2">
            <span
              className="h-[3px] w-3 shrink-0 rounded-full"
              style={{ backgroundColor: colours[line.series] }}
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{line.label}</span>
            <span className="whitespace-nowrap font-semibold tabular-nums">
              {line.value === undefined ? "—" : formatINRCompact(line.value)}
              {line.value !== undefined && line.pct !== undefined ? ` · ${line.pct}%` : ""}
            </span>
          </li>
        ))}
      </ul>
      {note ? <p className="mt-1.5 text-muted-foreground">{note}</p> : null}
    </div>
  );
}

export function PlanLegend({ items }: { items: ReadonlyArray<{ series: PlanSeries; label: string }> }) {
  const colours = usePlanColours();
  return (
    <ul className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((item) => (
        <li key={item.series} className="flex min-w-0 items-center gap-1.5">
          <span
            className="h-[3px] w-4 shrink-0 rounded-full"
            style={{ backgroundColor: colours[item.series] }}
            aria-hidden="true"
          />
          <span className="min-w-0 truncate" title={item.label}>
            {item.label}
          </span>
        </li>
      ))}
    </ul>
  );
}

/* ── The card ───────────────────────────────────────────────────────────────────────────────── */

export type PlanChartView = "chart" | "table";

const VIEWS = [
  { value: "chart", label: "Chart" },
  { value: "table", label: "Table" },
] as const;

/** A chart, or the same figures in rows for whoever would rather read them. */
export function PlanChartCard({
  title,
  about,
  view,
  onView,
  children,
}: {
  title: string;
  about?: ReactNode;
  view: PlanChartView;
  /** Left out while there is nothing to switch between. */
  onView?: (view: PlanChartView) => void;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className={cn(PLAN_CARD, "min-w-0")}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="min-w-0 text-[15px] font-semibold leading-snug tracking-tight sm:text-base">{title}</h2>
          {about ? <Tip about={title}>{about}</Tip> : null}
        </div>
        {onView ? <Segmented label={`Show ${title.toLowerCase()} as`} value={view} options={VIEWS} onChange={onView} /> : null}
      </div>
      {children}
    </section>
  );
}

export interface PlanTableColumn<T> {
  header: string;
  cell: (row: T) => ReactNode;
}

/** The chart's figures: a date and a few numbers a row, narrow enough to stay a table on a phone. */
export function PlanFiguresTable<T extends { id: string }>({
  caption,
  rows,
  columns,
}: {
  caption: string;
  rows: readonly T[];
  columns: ReadonlyArray<PlanTableColumn<T>>;
}) {
  return (
    <div className="max-h-80 overflow-auto rounded-lg border border-border/60" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full text-[13px]">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 bg-muted">
          <tr>
            {columns.map((column, index) => (
              <th
                key={column.header}
                scope="col"
                className={cn(
                  "whitespace-nowrap px-3 py-2 text-xs font-semibold text-muted-foreground",
                  index === 0 ? "text-left" : "text-right",
                )}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {rows.map((row) => (
            <tr key={row.id}>
              {columns.map((column, index) => (
                <td
                  key={column.header}
                  className={cn("whitespace-nowrap px-3 py-1.5", index === 0 ? "text-left" : "text-right tabular-nums")}
                >
                  {column.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Rupees in full for a cell whose heading gives the unit, or a dash. */
export const moneyCell = (value: number | undefined): string => (value === undefined ? "—" : wholeRupees(value));
