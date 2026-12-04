"use client";

/**
 * The Pictorial tab's control strip — the mock-up's hero controls (`.hero-banner-gradient`, the user's
 * revised `transmission_line_tower_progress_pictorial_dashboard (1).html`, 2026-12-04), set at the
 * top of the tab because the page above already carries its own header: the timeline replay (the
 * line as it stood at the end of any past week) on the left — where the mock-up had its title (the
 * user, 2026-12-04: "bring this into left side") — and bulk select and Export DPR on the right. The
 * mock-up's facts chips (towers, route km, sections, contractors) are left off (the user, 2026-12-04).
 *
 * `ReplayNotice` is the mock-up's amber "historical snapshot" bar, shown while a past week is replayed.
 *
 * The strip is `keep-light`: its warm gradient and white text are the same in both themes, so the
 * dark-mode compat layer must leave its classes alone.
 */

import { CheckCircle2, Clock, Download, Loader2, X } from "lucide-react";
import type { ReplayWeek } from "@/lib/project-management-tower-pictorial";
import { cn } from "@/lib/utils";
import type { PictorialControlsProps } from "./pictorial-shared";

/** The mock-up's warm orange-brown band. */
const STRIP_GRADIENT = "linear-gradient(95deg, #432318 0%, #7c361a 32%, #c2491d 68%, #9a241b 100%)";

/**
 * The mock-up's `.timeline-slider`, scoped to one class. A <style> element rather than Tailwind
 * arbitrary variants: the thumb selectors need `::`, and a colon inside brackets in source is the
 * Tailwind trap that breaks every route.
 */
const SLIDER_CLASS = "pictorial-timeline-slider";
const SLIDER_CSS = `
.${SLIDER_CLASS} { -webkit-appearance: none; appearance: none; height: 6px; border-radius: 9999px; background: rgba(255, 255, 255, 0.25); outline: none; cursor: pointer; }
.${SLIDER_CLASS}::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 18px; height: 18px; border-radius: 50%; background: #ffffff; border: 3px solid #6d28d9; box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35); transition: transform 0.12s ease; }
.${SLIDER_CLASS}::-moz-range-thumb { width: 12px; height: 12px; border-radius: 50%; background: #ffffff; border: 3px solid #6d28d9; box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35); }
.${SLIDER_CLASS}::-moz-range-track { height: 6px; border-radius: 9999px; background: rgba(255, 255, 255, 0.25); }
.${SLIDER_CLASS}:focus-visible { box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.55); }
.${SLIDER_CLASS}:disabled { cursor: default; opacity: 0.45; }
@media (prefers-reduced-motion: no-preference) { .${SLIDER_CLASS}::-webkit-slider-thumb:hover { transform: scale(1.15); } }
`;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** yyyy-mm-dd → "Sun 30 Nov"; the text as given when it does not read as a date. */
function formatDay(iso: string): string {
  const date = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  return `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

/** What the slider says about a week. */
const weekWords = (week: ReplayWeek | undefined): string =>
  !week || week.live ? "Live · this week" : `Week of ${week.label}`;

export function PictorialControls({
  weeks,
  weekIndex,
  onWeekChange,
  bulkMode,
  canBulk,
  onToggleBulk,
  onExport,
  isExporting,
}: PictorialControlsProps) {
  const last = weeks.length - 1;
  const index = Math.min(Math.max(weekIndex, 0), Math.max(last, 0));
  const current = weeks[index];
  const isLive = !current || current.live;
  const canReplay = weeks.length > 1;
  const middle = Math.floor(last / 2);
  // First, middle and Live — the middle only when it falls clear of both ends.
  const ticks = canReplay
    ? [
        { at: 0, text: weeks[0]?.live ? "Live" : weeks[0]?.label ?? "" },
        ...(middle > 0 && middle < last ? [{ at: middle, text: weeks[middle]?.label ?? "" }] : []),
        { at: last, text: "Live" },
      ]
    : [];

  return (
    <section
      className="keep-light rounded-2xl px-4 py-3.5 text-white shadow-md sm:px-5"
      style={{ background: STRIP_GRADIENT }}
      aria-label="Pictorial controls"
    >
      <style>{SLIDER_CSS}</style>
      {/* Controls only — no facts or counts on the strip (the user, 2026-12-04: "dont show this"). The
          replay leads on the left, the actions sit on the right (the user, 2026-12-04). */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {/* Timeline replay — the same shape with or without history: with none yet, the slider rests
            greyed at Live and says so beneath, rather than a note floating beside the label. A lighter
            panel than the mock-up's, which sat on the band's orange end; this end is dark brown. */}
        <div className="flex min-w-0 items-center gap-4 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2.5 sm:flex-1 lg:max-w-xl">
          <div className="shrink-0">
            <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-amber-100/90">
              <Clock className="h-3 w-3" aria-hidden="true" />
              Timeline replay
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-xs font-bold text-white">
              <span
                className={cn(
                  "h-1.5 w-1.5 shrink-0 rounded-full",
                  isLive ? "bg-emerald-400 motion-safe:animate-pulse" : "bg-amber-300",
                )}
                aria-hidden="true"
              />
              {weekWords(current)}
            </div>
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <input
              type="range"
              min={0}
              max={canReplay ? last : 1}
              step={1}
              value={canReplay ? index : 1}
              disabled={!canReplay}
              onChange={(event) => onWeekChange(Number(event.target.value))}
              className={cn(SLIDER_CLASS, "w-full")}
              aria-label="Replay the line at the end of a past week"
              aria-valuetext={canReplay ? weekWords(current) : "Live · no progress recorded yet"}
            />
            <div className="relative mt-1.5 h-3.5 text-[10px] font-medium text-amber-100/80" aria-hidden="true">
              {canReplay ? (
                ticks.map((tick) => (
                  <span
                    key={`${tick.at}-${tick.text}`}
                    className={cn(
                      "absolute top-0 whitespace-nowrap",
                      tick.at === 0 ? "left-0" : tick.at === last ? "right-0" : "-translate-x-1/2",
                    )}
                    style={tick.at !== 0 && tick.at !== last ? { left: `${(tick.at / last) * 100}%` } : undefined}
                  >
                    {tick.text}
                  </span>
                ))
              ) : (
                <>
                  <span className="absolute left-0 top-0 whitespace-nowrap">No progress recorded yet</span>
                  <span className="absolute right-0 top-0 whitespace-nowrap">Live</span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Bulk select and Export DPR */}
        <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">
          {canBulk ? (
            <button
              type="button"
              onClick={onToggleBulk}
              aria-pressed={bulkMode}
              className={cn(
                "inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 sm:flex-none",
                bulkMode
                  ? "border-violet-300 bg-violet-600 shadow-sm hover:bg-violet-700"
                  : "border-white/25 bg-white/15 hover:bg-white/25",
              )}
            >
              {bulkMode ? (
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {bulkMode ? "Exit bulk" : "Bulk select"}
            </button>
          ) : null}
          <button
            type="button"
            onClick={onExport}
            disabled={isExporting}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 shadow-sm transition hover:bg-amber-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:cursor-wait disabled:opacity-80 sm:flex-none"
          >
            {isExporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-700" aria-hidden="true" />
            ) : (
              <Download className="h-3.5 w-3.5 text-violet-700" aria-hidden="true" />
            )}
            {isExporting ? "Exporting…" : "Export DPR"}
          </button>
        </div>
      </div>
    </section>
  );
}

/** The mock-up's amber "historical snapshot" bar, while a past week is replayed. */
export function ReplayNotice({ week, onLive }: { week: ReplayWeek; onLive: () => void }) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
        <span className="min-w-0">
          <strong>Historical snapshot:</strong> viewing the line as it stood at the end of{" "}
          <strong>{formatDay(week.end)}</strong>. Switch to Live to record.
        </span>
      </div>
      <button
        type="button"
        onClick={onLive}
        className="shrink-0 rounded-lg bg-amber-600 px-3 py-1 font-semibold text-white transition hover:bg-amber-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2"
      >
        Jump to live
      </button>
    </div>
  );
}
