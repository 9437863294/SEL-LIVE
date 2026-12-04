"use client";

/**
 * The Pictorial tab's KPI ribbon — the mock-up's `renderKPIRibbon` (the user's revised
 * `transmission_line_tower_progress_pictorial_dashboard (1).html`, 2026-12-04): one card per
 * activity in settings order, then a "Bottlenecks / holds" card that filters the line to the towers
 * on hold.
 *
 * Every count comes from the snapshot (`item.statuses`), so a replayed week shows the line as it
 * stood then. Span activities read in kilometres strung when every span has a recorded length, and
 * in spans when some do not — a kilometre figure over part of the line would understate it.
 *
 * Colour carries identity only — the number badge and the bar wear the activity's configured colour;
 * the figures stay in text colours so they read in both themes whatever colour was picked.
 */

import {
  TOWER_RECORDING_MODE_LABELS,
  isActivityComplete,
  towerLabel,
  type TowerActivityDefinition,
} from "@/lib/project-management-tower-progress";
import type { PictorialTower } from "@/lib/project-management-tower-pictorial";
import { cn } from "@/lib/utils";
import { HOLD_HEX, type PictorialKpisProps } from "./pictorial-shared";

/** Literal classes per card count, so Tailwind generates them; one row from `xl`. */
const XL_COLUMNS: Record<number, string> = {
  1: "xl:grid-cols-1",
  2: "xl:grid-cols-2",
  3: "xl:grid-cols-3",
  4: "xl:grid-cols-4",
  5: "xl:grid-cols-5",
  6: "xl:grid-cols-6",
  7: "xl:grid-cols-7",
};

const plural = (count: number, word: string) => `${count.toLocaleString("en-IN")} ${word}${count === 1 ? "" : "s"}`;

interface Reading {
  metric: string;
  pct: number;
  sub: string;
}

function readingOf(definition: TowerActivityDefinition, items: readonly PictorialTower[]): Reading {
  const style = TOWER_RECORDING_MODE_LABELS[definition.recording]?.label ?? "";
  const done = (item: PictorialTower) => isActivityComplete(item.statuses[definition.key] ?? "Not Started");

  if (definition.measure === "tower") {
    const total = items.length;
    const count = items.filter(done).length;
    return {
      metric: `${count}/${total}`,
      pct: total ? Math.round((count / total) * 100) : 0,
      sub: ["Per tower", style].filter(Boolean).join(" · "),
    };
  }

  // A span runs from every tower but the last.
  const spans = items.filter((item) => !item.last);
  const doneSpans = spans.filter(done);
  const length = (item: PictorialTower) => {
    const metres = item.tower.spanToNextM;
    return typeof metres === "number" && Number.isFinite(metres) && metres > 0 ? metres : 0;
  };
  const allMeasured = spans.length > 0 && spans.every((item) => length(item) > 0);
  if (allMeasured) {
    const totalM = spans.reduce((sum, item) => sum + length(item), 0);
    const doneM = doneSpans.reduce((sum, item) => sum + length(item), 0);
    return {
      metric: `${(doneM / 1000).toFixed(2)} km`,
      pct: totalM ? Math.round((doneM / totalM) * 100) : 0,
      sub: `${doneSpans.length}/${spans.length} spans (${Math.round(doneM).toLocaleString("en-IN")} m)`,
    };
  }
  const missing = spans.filter((item) => length(item) === 0).length;
  return {
    metric: `${doneSpans.length}/${spans.length} spans`,
    pct: spans.length ? Math.round((doneSpans.length / spans.length) * 100) : 0,
    sub: missing ? `${plural(missing, "span")} without a length` : ["Per span", style].filter(Boolean).join(" · "),
  };
}

function Bar({ pct, colour, label }: { pct: number; colour: string; label: string }) {
  const width = Math.min(Math.max(pct, 0), 100);
  return (
    // Spans, not divs: the holds card's bar sits inside a <button>, which takes phrasing content only.
    <span
      className="mt-2 block h-1.5 w-full overflow-hidden rounded-full bg-muted"
      role="progressbar"
      aria-valuenow={width}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <span
        className="block h-full rounded-full transition-all duration-300"
        style={{ width: `${width}%`, backgroundColor: colour }}
      />
    </span>
  );
}

export function PictorialKpis({ items, activities, colours, numberOf, onShowHolds }: PictorialKpisProps) {
  const held = items.filter((item) => item.holds.length > 0);
  const named = held.slice(0, 3).map((item) => towerLabel(item.tower));
  const moreHeld = held.length - named.length;
  const heldPct = items.length ? Math.round((held.length / items.length) * 100) : 0;
  const cards = Math.min(activities.length + 1, 7);

  return (
    <section
      className={cn("grid grid-cols-2 gap-3 sm:grid-cols-3", XL_COLUMNS[cards] ?? "xl:grid-cols-7")}
      aria-label="Progress by activity"
    >
      {activities.map((definition, index) => {
        const reading = readingOf(definition, items);
        const colour = colours[definition.key] ?? "#475569";
        const number = numberOf(definition.key) || index + 1;
        return (
          <div
            key={definition.key}
            className="flex min-w-0 flex-col justify-between rounded-xl border border-border/60 bg-card p-3.5 shadow-sm"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-semibold text-muted-foreground" title={definition.label}>
                {definition.label}
              </span>
              <span
                className="keep-light flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white"
                style={{ backgroundColor: colour }}
                aria-hidden="true"
              >
                {number}
              </span>
            </div>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <span className="truncate text-lg font-extrabold tracking-tight tabular-nums sm:text-xl" title={reading.metric}>
                {reading.metric}
              </span>
              <span className="shrink-0 text-xs font-bold tabular-nums text-muted-foreground">{reading.pct}%</span>
            </div>
            <Bar pct={reading.pct} colour={colour} label={`${definition.label} ${reading.pct}% complete`} />
            <div className="mt-1.5 truncate text-[11px] text-muted-foreground" title={reading.sub}>
              {reading.sub}
            </div>
          </div>
        );
      })}

      {/* Bottlenecks / holds — filters the line to the towers on hold. */}
      <button
        type="button"
        onClick={onShowHolds}
        disabled={held.length === 0}
        className={cn(
          "flex min-w-0 flex-col justify-between rounded-xl border p-3.5 text-left shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
          held.length ? "border-red-300 bg-red-50/40 hover:bg-red-50" : "border-border/60 bg-card",
        )}
        aria-label={
          held.length
            ? `${plural(held.length, "tower")} on hold or blocked — show them`
            : "No towers on hold or blocked"
        }
      >
        <span className="flex w-full items-center justify-between gap-2">
          <span className={cn("truncate text-xs font-semibold", held.length ? "text-red-700" : "text-muted-foreground")}>
            Bottlenecks / holds
          </span>
          <span
            className="keep-light flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white"
            style={{ backgroundColor: held.length ? HOLD_HEX : "#94a3b8" }}
            aria-hidden="true"
          >
            !
          </span>
        </span>
        <span className="mt-2 flex w-full items-baseline justify-between gap-2">
          <span
            className={cn(
              "truncate text-lg font-extrabold tracking-tight tabular-nums sm:text-xl",
              held.length ? "text-red-700" : undefined,
            )}
          >
            {held.length ? `${held.length} active` : "None"}
          </span>
          {held.length ? (
            <span className="shrink-0 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-red-700">
              Action needed
            </span>
          ) : null}
        </span>
        <Bar pct={heldPct} colour={HOLD_HEX} label={`${heldPct}% of towers on hold`} />
        <span
          className={cn("mt-1.5 block w-full truncate text-[11px]", held.length ? "font-medium text-red-600" : "text-muted-foreground")}
          title={held.length ? [...named, moreHeld > 0 ? `+${moreHeld} more` : ""].filter(Boolean).join(" · ") : undefined}
        >
          {held.length
            ? [...named, moreHeld > 0 ? `+${moreHeld} more` : ""].filter(Boolean).join(" · ")
            : "No towers on hold or blocked"}
        </span>
      </button>
    </section>
  );
}
