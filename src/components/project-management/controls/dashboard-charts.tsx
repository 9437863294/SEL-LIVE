"use client";

/**
 * The charts of the Project Controls dashboard, drawn in HTML so they stay sharp and light on a
 * phone: columns for counts by month or by age, bars for one amount to a row, and one divided bar
 * for the parts of a whole. Each sits in a card that also shows its figures as a table, so nothing
 * depends on hovering, or on telling colours apart.
 *
 * The colours were checked for contrast and colour-blind separation on the light card and the dark
 * one; a status keeps the colour its badge has everywhere else in the module.
 */

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { BarChart3, Table2, type LucideIcon } from "lucide-react";
import { CONTROLS_GRADIENT } from "@/components/project-management/controls/controls-ui";
import { DprGradientChip } from "@/components/project-management/dpr/reports-parts";
import { InfoTip } from "@/components/shared/info-tip";
import { useTheme } from "@/components/theme/ThemeProvider";
import { countTicks } from "@/lib/project-management-controls-dashboard";
import { cn } from "@/lib/utils";

const COLOURS = {
  light: {
    raised: "#2662d9",
    closed: "#2eb88a",
    issues: "#7c3aed",
    ncr: "#0e9aa7",
    amount: "#7c3aed",
    seen: "#7c3aed",
    hurt: "#e11d48",
    Achieved: "#0f9f6e",
    "On Track": "#7c3aed",
    Planned: "#0284c7",
    "At Risk": "#d97706",
    Overdue: "#e11d48",
  },
  dark: {
    raised: "#3b76e3",
    closed: "#1fa87c",
    issues: "#8b5cf6",
    ncr: "#1899a8",
    amount: "#8b5cf6",
    seen: "#8b5cf6",
    hurt: "#ec4869",
    Achieved: "#1fa87c",
    "On Track": "#8b5cf6",
    Planned: "#0ea5e9",
    "At Risk": "#d98a1f",
    Overdue: "#ec4869",
  },
} as const;

export const useChartColours = () => COLOURS[useTheme().resolvedMode === "dark" ? "dark" : "light"];
export type ChartColours = ReturnType<typeof useChartColours>;

const count = (value: number) => value.toLocaleString("en-IN");

/* ── The card ───────────────────────────────────────────────────────────────────────────────── */

export interface ChartTable {
  /** The first heading is the row's name; the rest are numbers. */
  head: readonly string[];
  rows: ReadonlyArray<{ key: string; cells: readonly string[] }>;
}

export function ChartCard({
  icon,
  title,
  info,
  table,
  controls,
  children,
  className,
}: {
  icon: LucideIcon;
  title: string;
  /** What is counted, behind an (i). */
  info?: ReactNode;
  /** The same figures as a table; left out while there is nothing to show. */
  table?: ChartTable;
  /** A choice that applies to the chart and the table alike. */
  controls?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const titleId = useId();
  const [asTable, setAsTable] = useState(false);
  const isTable = asTable && table !== undefined;
  const Toggle = isTable ? BarChart3 : Table2;
  return (
    <section
      aria-labelledby={titleId}
      className={cn("flex min-w-0 flex-col rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5", className)}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <DprGradientChip icon={icon} colours={CONTROLS_GRADIENT} className="h-8 w-8 rounded-[10px]" iconClassName="h-4 w-4" />
        <h2 id={titleId} className="min-w-0 text-[15px] font-semibold leading-snug tracking-tight">
          {title}
        </h2>
        {info ? (
          <InfoTip label={`About ${title}`} className="-m-2.5 h-9 w-9">
            {info}
          </InfoTip>
        ) : null}
        {table ? (
          <button
            type="button"
            onClick={() => setAsTable(!isTable)}
            className="ml-auto inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-border/60 px-2.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Toggle className="h-3.5 w-3.5" aria-hidden="true" />
            {isTable ? "Chart" : "Table"}
            <span className="sr-only"> view of {title}</span>
          </button>
        ) : null}
      </div>
      {controls ? <div className="mt-3">{controls}</div> : null}
      <div className="mt-4 flex min-w-0 flex-1 flex-col">
        {isTable ? (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <caption className="sr-only">{title}</caption>
              <thead>
                <tr className="border-b border-border/60 text-xs text-muted-foreground">
                  {table.head.map((heading, index) => (
                    <th key={heading} scope="col" className={cn("py-2 font-semibold", index === 0 ? "text-left" : "pl-4 text-right")}>
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row) => (
                  <tr key={row.key} className="border-b border-border/40 last:border-0">
                    {row.cells.map((cell, index) =>
                      index === 0 ? (
                        <th key={table.head[index]} scope="row" className="py-1.5 text-left font-medium [overflow-wrap:anywhere]">
                          {cell}
                        </th>
                      ) : (
                        <td key={table.head[index]} className="whitespace-nowrap py-1.5 pl-4 text-right tabular-nums">
                          {cell}
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          children
        )}
      </div>
    </section>
  );
}

/** What a card says while it has nothing to draw. */
export function ChartEmpty({ children }: { children: ReactNode }) {
  return <p className="flex flex-1 items-center justify-center px-4 py-10 text-center text-sm text-muted-foreground">{children}</p>;
}

/** Figures under a chart, side by side for as long as they fit. */
export function ChartFacts({ children }: { children: ReactNode }) {
  return <dl className="mt-auto flex flex-wrap gap-x-8 gap-y-3 pt-4">{children}</dl>;
}

/** One of them, in words and a number. */
export function ChartFact({ label, value, detail, tone }: { label: string; value: ReactNode; detail?: ReactNode; tone?: "danger" | "good" }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>
        <span
          className={cn(
            "block text-lg font-extrabold leading-tight tabular-nums",
            tone === "danger" && "text-rose-700",
            tone === "good" && "text-emerald-700",
          )}
        >
          {value}
        </span>
        {detail ? <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{detail}</span> : null}
      </dd>
    </div>
  );
}

/** Which colour is which. */
export function Legend({ entries, className }: { entries: ReadonlyArray<{ key: string; label: string; colour: string }>; className?: string }) {
  return (
    <ul className={cn("flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted-foreground", className)}>
      {entries.map((entry) => (
        <li key={entry.key} className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[3px]" style={{ backgroundColor: entry.colour }} aria-hidden="true" />
          {entry.label}
        </li>
      ))}
    </ul>
  );
}

/* ── Columns ────────────────────────────────────────────────────────────────────────────────── */

export interface ColumnSeries {
  key: string;
  /** "Raised". */
  label: string;
  /** A count in a sentence: "3 raised", "1 issue". */
  say: (count: number) => string;
  colour: string;
}

export interface ColumnGroup {
  key: string;
  /** Under the column: "Dec". */
  label: string;
  /** Said in full: "Dec 2026". */
  full: string;
  /** One per series. */
  values: readonly number[];
}

/**
 * Counts side by side, one group to a month or an age. The line above names the group pointed at,
 * tapped, or reached with the arrow keys, and the last one until then.
 */
export function ColumnChart({
  label,
  series,
  groups,
  showValues = false,
}: {
  label: string;
  series: readonly ColumnSeries[];
  groups: readonly ColumnGroup[];
  /** Writes each count over its column; for few enough columns to have the room. */
  showValues?: boolean;
}) {
  const [pointed, setPointed] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const ticks = countTicks(Math.max(0, ...groups.flatMap((group) => group.values)));
  const top = ticks.at(-1)!;
  const current = Math.min(pointed ?? groups.length - 1, groups.length - 1);
  const words = (group: ColumnGroup) => series.map((entry, index) => entry.say(group.values[index] ?? 0)).join(", ");

  const move = (event: KeyboardEvent, index: number) => {
    const next =
      event.key === "ArrowRight" ? index + 1 : event.key === "ArrowLeft" ? index - 1 : event.key === "Home" ? 0 : event.key === "End" ? groups.length - 1 : -1;
    if (next < 0 || next >= groups.length) return;
    event.preventDefault();
    plot.current?.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[13px]">
        {series.length > 1 ? <Legend entries={series} /> : null}
        <p className="tabular-nums text-muted-foreground" aria-hidden="true">
          <b className="font-semibold text-foreground">{groups[current]!.full}</b>: {words(groups[current]!)}
        </p>
      </div>
      {/* The plot takes the height the card has to spare, beside a taller neighbour. */}
      <div
        className={cn(
          "grid flex-1 grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(11rem,1fr)_auto] gap-x-2 sm:grid-rows-[minmax(13rem,1fr)_auto]",
          showValues ? "mt-6" : "mt-4",
        )}
      >
        <div className="relative text-[11px] tabular-nums text-muted-foreground" aria-hidden="true">
          <span className="invisible">{count(top)}</span>
          {ticks.map((tick) => (
            <span key={tick} className="absolute right-0 translate-y-1/2 leading-none" style={{ bottom: `${(tick / top) * 100}%` }}>
              {count(tick)}
            </span>
          ))}
        </div>
        <div className="relative">
          {ticks.map((tick) => (
            <span
              key={tick}
              className={cn("absolute inset-x-0 border-t", tick === 0 ? "border-muted-foreground/40" : "border-border/70")}
              style={{ bottom: `${(tick / top) * 100}%` }}
              aria-hidden="true"
            />
          ))}
          <div ref={plot} role="group" aria-label={label} className="absolute inset-0 flex" onMouseLeave={() => setPointed(null)}>
            {groups.map((group, index) => (
              <button
                key={group.key}
                type="button"
                tabIndex={index === current ? 0 : -1}
                aria-label={`${group.full}: ${words(group)}`}
                onMouseEnter={() => setPointed(index)}
                onFocus={() => setPointed(index)}
                onClick={() => setPointed(index)}
                onKeyDown={(event) => move(event, index)}
                className={cn(
                  "flex h-full min-w-0 flex-1 cursor-default items-end justify-center gap-0.5 rounded-md px-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  pointed === index && "bg-muted/70",
                )}
              >
                {series.map((entry, position) => {
                  const value = group.values[position] ?? 0;
                  return (
                    <span
                      key={entry.key}
                      className="relative min-w-0 max-w-6 flex-1 rounded-t"
                      style={{ height: value > 0 ? `max(3px, ${(value / top) * 100}%)` : 0, backgroundColor: entry.colour }}
                    >
                      {showValues && value > 0 ? (
                        <span className="absolute -top-[17px] left-1/2 -translate-x-1/2 rounded bg-card px-0.5 py-px text-[11px] font-semibold leading-none tabular-nums text-foreground">
                          {count(value)}
                        </span>
                      ) : null}
                    </span>
                  );
                })}
              </button>
            ))}
          </div>
        </div>
        <div className="col-start-2 mt-1.5 flex text-[10.5px] text-muted-foreground sm:text-xs" aria-hidden="true">
          {groups.map((group, index) => (
            <span key={group.key} className={cn("min-w-0 flex-1 text-center leading-tight", pointed === index && "font-semibold text-foreground")}>
              {group.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ── Bars, one to a row ─────────────────────────────────────────────────────────────────────── */

export interface BarRow {
  key: string;
  label: string;
  value: number;
  /** The amount as written: "₹12.4 L". */
  text: string;
  /** Whole, on hover: "₹12,43,000 across 3 risks". */
  full?: string;
  colour: string;
}

export function BarList({ label, rows }: { label: string; rows: readonly BarRow[] }) {
  const top = Math.max(1, ...rows.map((row) => row.value));
  return (
    <ul aria-label={label} className="space-y-2.5">
      {rows.map((row) => (
        <li
          key={row.key}
          title={row.full}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-[13px] sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_5rem]"
        >
          <span className="min-w-0 truncate">{row.label}</span>
          <span className="order-last col-span-2 h-3.5 rounded bg-muted/70 sm:order-none sm:col-span-1" aria-hidden="true">
            {row.value > 0 ? (
              <span className="block h-full rounded" style={{ width: `max(3px, ${(row.value / top) * 100}%)`, backgroundColor: row.colour }} />
            ) : null}
          </span>
          <span className="text-right font-semibold tabular-nums">{row.text}</span>
        </li>
      ))}
    </ul>
  );
}

/* ── Parts of a whole ───────────────────────────────────────────────────────────────────────── */

export interface Part {
  key: string;
  label: string;
  count: number;
  colour: string;
}

/** One bar divided by share, with every part named and counted beneath it. */
export function PartsBar({ parts }: { parts: readonly Part[] }) {
  const total = parts.reduce((sum, part) => sum + part.count, 0);
  return (
    <div className="space-y-3">
      <div className="flex h-7 gap-0.5 overflow-hidden rounded-lg" aria-hidden="true">
        {parts
          .filter((part) => part.count > 0)
          .map((part) => (
            <span
              key={part.key}
              title={`${part.label}: ${count(part.count)}`}
              className="min-w-1.5 basis-0"
              style={{ flexGrow: part.count, backgroundColor: part.colour }}
            />
          ))}
      </div>
      <ul className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-[13px] sm:grid-cols-2">
        {parts.map((part) => (
          <li key={part.key} className="flex min-w-0 items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: part.colour }} aria-hidden="true" />
            <span className="min-w-0 truncate">{part.label}</span>
            <span className="ml-auto font-semibold tabular-nums">{count(part.count)}</span>
            <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">
              {total ? `${Math.round((part.count / total) * 100)}%` : "0%"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
