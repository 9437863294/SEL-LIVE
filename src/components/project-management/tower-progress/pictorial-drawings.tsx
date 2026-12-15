"use client";

/**
 * The Pictorial tab's drawings, from the user's revised mock-up
 * (`transmission_line_tower_progress_pictorial_dashboard (1).html`, 2026-12-04): the lattice tower
 * (buildTowerVisualSVG), the span to the next tower (buildSpanConnector) and the per-tower activity
 * swatches under a tower card.
 *
 * Every part is drawn in its activity's configured colour once done (pictorial-shared.ts): the ROW
 * strip, the foundation footings, the steel, the conductor and the earth wire. Started work is amber,
 * a hold or block red, not started a pale dashed outline. A part whose activity the project does not
 * run is drawn neutral, so it never reads as progress. A suspension (A/B) tower is slim; a tension
 * (C/D) tower — and the line's two ends — is wide, with its tension insulators once erected.
 */

import type { CSSProperties } from "react";
import type {
  TowerActivity,
  TowerActivityDefinition,
} from "@/lib/project-management-tower-progress";
import type { PictorialSpanView, PictorialTower } from "@/lib/project-management-tower-pictorial";
import { cn } from "@/lib/utils";
import {
  ACTIVE_HEX,
  HOLD_HEX,
  LOOK_WORD,
  TODO_FILL,
  TODO_STROKE,
  lookHex,
  lookOf,
  chipColumns,
  tagOf,
  type Look,
} from "./pictorial-shared";

/** A part whose activity the project does not run: drawn, but not as progress. */
const NEUTRAL_FILL = "#e5e7eb";
const NEUTRAL_STROKE = "#94a3b8";

const runs = (activities: readonly TowerActivityDefinition[], key: string) =>
  activities.some((definition) => definition.key === key);

/** The look of an activity on this tower, or null when the project does not run it. */
const lookFor = (
  item: PictorialTower,
  activities: readonly TowerActivityDefinition[],
  key: string,
): Look | null => (runs(activities, key) ? lookOf(item.statuses[key as TowerActivity]) : null);

/** A small chip's colours for a look: the activity's colour once done, amber started, red on hold. */
export function lookChipStyle(look: Look, doneHex: string): CSSProperties | undefined {
  if (look === "todo") return undefined;
  return { backgroundColor: lookHex(look, doneHex), color: "#ffffff" };
}

/* ── Tower ──────────────────────────────────────────────────────────────────────────────────── */

export function PictorialTowerSvg({
  item,
  activities,
  colours,
  highlighted,
  className,
}: {
  item: PictorialTower;
  activities: readonly TowerActivityDefinition[];
  colours: Record<TowerActivity, string>;
  highlighted?: boolean;
  className?: string;
}) {
  const isTension = item.drawAs === "tension";
  const row = lookFor(item, activities, "row");
  const foundation = lookFor(item, activities, "foundation");
  const erection = lookFor(item, activities, "erection");

  // ROW ground strip and its badge.
  const rowFill = row ? (row === "todo" ? TODO_FILL : lookHex(row, colours.row)) : NEUTRAL_FILL;
  const rowStroke = row ? (row === "todo" ? TODO_STROKE : rowFill) : TODO_STROKE;
  const rowBadge = row === "done" ? "✓" : row === "active" ? "…" : row === "hold" ? "!" : "";

  // Foundation footings.
  const footingFill = foundation ? (foundation === "todo" ? TODO_FILL : lookHex(foundation, colours.foundation)) : NEUTRAL_FILL;
  const footingStroke = foundation && foundation !== "todo" ? footingFill : NEUTRAL_STROKE;

  // The steel.
  const steelStroke = erection
    ? erection === "todo"
      ? TODO_STROKE
      : lookHex(erection, colours.erection)
    : NEUTRAL_STROKE;
  const steelDash = erection === "todo" ? "2.5 2" : undefined;
  const steelWidth = isTension ? 2.5 : 2;
  const erected = erection === "done";

  // Geometry: a tension tower stands wider, with longer arms.
  const topLegX = isTension ? 43 : 48;
  const botLegX = isTension ? 24 : 33;
  const arm1 = isTension ? 36 : 29;
  const arm2 = isTension ? 42 : 34;
  const arm3 = isTension ? 38 : 31;
  const right = (x: number) => 110 - x;

  // A bay (2026-12-15): the substation gantry the line ends on — two posts and a beam, no work drawn.
  if (item.bay) {
    return (
      <svg
        viewBox="0 0 110 126"
        className={cn("mx-auto h-28 w-24 select-none overflow-visible", className)}
        aria-hidden="true"
      >
        {highlighted ? (
          <circle cx="55" cy="62" r="54" fill="none" stroke="#7c3aed" strokeWidth="2" className="motion-safe:animate-pulse" />
        ) : null}
        <rect x="8" y="108" width="94" height="8" rx="2" fill={NEUTRAL_FILL} stroke={NEUTRAL_STROKE} strokeWidth="1" />
        <line x1="26" y1="108" x2="26" y2="40" stroke="#64748b" strokeWidth="3" />
        <line x1="84" y1="108" x2="84" y2="40" stroke="#64748b" strokeWidth="3" />
        <line x1="20" y1="40" x2="90" y2="40" stroke="#64748b" strokeWidth="3.5" />
        <line x1="26" y1="56" x2="84" y2="56" stroke="#94a3b8" strokeWidth="1.5" strokeDasharray="3 2" />
        {[40, 55, 70].map((x) => (
          <line key={x} x1={x} y1="40" x2={x} y2="50" stroke="#94a3b8" strokeWidth="1.5" />
        ))}
        <text x="55" y="88" textAnchor="middle" fill="#64748b" fontSize="13" fontWeight="800">
          BAY
        </text>
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 110 126"
      className={cn("mx-auto h-28 w-24 select-none overflow-visible", className)}
      aria-hidden="true"
    >
      {highlighted ? (
        <circle cx="55" cy="62" r="54" fill="none" stroke="#7c3aed" strokeWidth="2" className="motion-safe:animate-pulse" />
      ) : null}

      {/* ROW ground strip */}
      <rect x="10" y="108" width="90" height="8" rx="4" fill={rowFill} stroke={rowStroke} strokeWidth="1" />

      {/* Foundation footings */}
      <rect x={botLegX - 6} y="102" width="14" height="10" rx="2" fill={footingFill} stroke={footingStroke} strokeWidth="1.3" />
      <rect x={right(botLegX) - 8} y="102" width="14" height="10" rx="2" fill={footingFill} stroke={footingStroke} strokeWidth="1.3" />

      {/* The lattice */}
      <g
        stroke={steelStroke}
        strokeWidth={steelWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
        strokeDasharray={steelDash}
      >
        {/* Earth-wire peak */}
        <path d={`M55 8 L${topLegX} 24 L${right(topLegX)} 24 Z`} />
        {/* Upper arm */}
        <line x1={55 - arm1} y1="33" x2={55 + arm1} y2="33" />
        <path d={`M${topLegX} 33 L${55 - arm1} 33 L${topLegX + 1} 26`} />
        <path d={`M${right(topLegX)} 33 L${55 + arm1} 33 L${right(topLegX) - 1} 26`} />
        {/* Middle arm */}
        <line x1={55 - arm2} y1="50" x2={55 + arm2} y2="50" />
        <path d={`M${topLegX - 2} 50 L${55 - arm2} 50 L${topLegX} 41`} />
        <path d={`M${right(topLegX) + 2} 50 L${55 + arm2} 50 L${right(topLegX)} 41`} />
        {/* Lower arm */}
        <line x1={55 - arm3} y1="67" x2={55 + arm3} y2="67" />
        <path d={`M${topLegX - 4} 67 L${55 - arm3} 67 L${topLegX - 2} 58`} />
        <path d={`M${right(topLegX) + 4} 67 L${55 + arm3} 67 L${right(topLegX) + 2} 58`} />
        {/* Tapered legs */}
        <path d={`M${topLegX} 24 L${topLegX - 5} 68 L${botLegX} 102`} />
        <path d={`M${right(topLegX)} 24 L${right(topLegX) + 5} 68 L${right(botLegX)} 102`} />
        {/* Bracing */}
        <line x1={topLegX} y1="33" x2={right(topLegX) + 2} y2="50" strokeWidth="1.2" />
        <line x1={right(topLegX)} y1="33" x2={topLegX - 2} y2="50" strokeWidth="1.2" />
        <line x1={topLegX - 2} y1="50" x2={right(topLegX) + 4} y2="67" strokeWidth="1.2" />
        <line x1={right(topLegX) + 2} y1="50" x2={topLegX - 4} y2="67" strokeWidth="1.2" />
        <line x1={topLegX - 4} y1="67" x2={right(botLegX)} y2="102" strokeWidth="1.3" />
        <line x1={right(topLegX) + 4} y1="67" x2={botLegX} y2="102" strokeWidth="1.3" />
        <line
          x1={(topLegX + botLegX) / 2 - 2}
          y1="84"
          x2={right((topLegX + botLegX) / 2) + 2}
          y2="84"
          strokeWidth="1.2"
        />
      </g>

      {/* Tension insulator strings, once a tension tower stands */}
      {isTension && erected ? (
        <g stroke="#475569" strokeWidth="2">
          <line x1={55 - arm2 - 4} y1="50" x2={55 - arm2 + 3} y2="50" />
          <line x1={55 + arm2 - 3} y1="50" x2={55 + arm2 + 4} y2="50" />
        </g>
      ) : null}

      {/* ROW badge on the ground strip */}
      {rowBadge ? (
        <g transform="translate(55, 112)">
          <circle r="8.5" fill={rowFill} stroke="#ffffff" strokeWidth="1.8" />
          <text y="3.2" textAnchor="middle" fill="#ffffff" fontSize="9.5" fontWeight="800">
            {rowBadge}
          </text>
        </g>
      ) : null}
    </svg>
  );
}

/* ── Span ───────────────────────────────────────────────────────────────────────────────────── */

const wireStyle = (look: Look, doneHex: string, doneWidth: number) =>
  look === "done"
    ? { stroke: doneHex, strokeWidth: doneWidth }
    : look === "todo"
      ? { stroke: TODO_STROKE, strokeWidth: 1.5, strokeDasharray: "3 3" }
      : { stroke: look === "active" ? ACTIVE_HEX : HOLD_HEX, strokeWidth: 1.8, strokeDasharray: "6 3" };

/**
 * One of a tower's spans: its length, the earth wire on top and the conductor beneath. Its main span
 * unless `view` names another (2026-12-15: a tower may string to several); `fromLabel` marks a span
 * drawn in front of the tower it reaches rather than after the tower it leaves — "from 15".
 */
export function PictorialSpan({
  item,
  view,
  fromLabel,
  activities,
  colours,
  onClick,
  className,
}: {
  item: PictorialTower;
  view?: PictorialSpanView;
  fromLabel?: string;
  activities: readonly TowerActivityDefinition[];
  colours: Record<TowerActivity, string>;
  onClick?: () => void;
  className?: string;
}) {
  const shown = view ?? item.spans[0];
  const statuses = shown?.statuses ?? item.statuses;
  const ready = shown?.ready ?? item.readyForStringing;
  const next = shown?.span.to ?? item.next;
  const length = shown ? shown.span.lengthM : item.tower.spanToNextM;
  const spanActivities = activities.filter((definition) => definition.measure === "span");
  const lookOn = (key: string): Look | null => (runs(activities, key) ? lookOf(statuses[key as TowerActivity]) : null);
  const earth = lookOn("opgw");
  const conductor = lookOn("stringing");
  const allDone =
    spanActivities.length > 0 &&
    spanActivities.every((definition) => lookOf(statuses[definition.key]) === "done");
  const conductorHex = colours.stringing ?? (spanActivities[0] ? colours[spanActivities[0].key] : undefined) ?? "#7c3aed";

  const body = (
    <>
      {fromLabel ? (
        <span className="mb-0.5 max-w-full truncate text-[10px] font-bold text-violet-700" title={`A branch from ${fromLabel}`}>
          ↳ from {fromLabel}
        </span>
      ) : null}
      <span
        className={cn(
          "mb-1 rounded-full border px-2 py-0.5 text-[10px] font-bold tabular-nums",
          allDone
            ? "bg-card"
            : ready
              ? "border-amber-300 bg-amber-50 text-amber-800"
              : "border-border/60 bg-muted text-muted-foreground",
        )}
        style={allDone ? { borderColor: conductorHex, color: conductorHex } : undefined}
        title={length ? undefined : "Span length not entered"}
      >
        {length ? `${length} m` : "—"}
      </span>
      <svg viewBox="0 0 96 126" className="h-28 w-full overflow-visible" aria-hidden="true">
        {earth ? (
          <>
            <path d="M 0 8 Q 48 21 96 8" fill="none" {...wireStyle(earth, colours.opgw, 2.4)} />
            {earth === "done" ? <circle cx="48" cy="14.5" r="2.8" fill={colours.opgw} /> : null}
          </>
        ) : null}
        {conductor ? (
          <>
            <path d="M 0 34 Q 48 50 96 34" fill="none" {...wireStyle(conductor, colours.stringing, 2.2)} />
            <path d="M 0 51 Q 48 69 96 51" fill="none" {...wireStyle(conductor, colours.stringing, 2.7)} />
            {conductor === "done" ? <circle cx="48" cy="60" r="3" fill={colours.stringing} /> : null}
          </>
        ) : null}
        <line x1="0" y1="112" x2="96" y2="112" stroke={TODO_FILL} strokeWidth="1.5" strokeDasharray="3 3" />
      </svg>
      {spanActivities.length ? (
        // mt-auto: where the column is stretched to its tower card's height (the line), the span's
        // tags sit on the same line as the tower's.
        <span className="mt-auto flex flex-wrap items-center justify-center gap-1 pt-1">
          {spanActivities.map((definition) => {
            const look = lookOf(statuses[definition.key]);
            return (
              <span
                key={definition.key}
                className={cn(
                  "rounded px-1.5 text-[9px] font-bold",
                  look === "todo" && "bg-muted text-muted-foreground",
                )}
                style={lookChipStyle(look, colours[definition.key])}
              >
                {tagOf(definition)}
              </span>
            );
          })}
        </span>
      ) : null}
    </>
  );

  const frame = cn("flex w-20 shrink-0 flex-col items-center justify-center sm:w-24", className);
  if (!onClick) return <div className={frame}>{body}</div>;

  const label = [
    `Span ${item.tower.locationNo ? `Loc ${item.tower.locationNo}` : item.tower.towerNo}`,
    next ? ` to ${next.locationNo ? `Loc ${next.locationNo}` : next.towerNo}` : "",
    length ? `, ${length} metres` : "",
    spanActivities.length
      ? `: ${spanActivities
          .map((definition) => `${definition.label} ${LOOK_WORD[lookOf(statuses[definition.key])].toLowerCase()}`)
          .join(", ")}`
      : "",
    ready ? ". Ready for stringing" : "",
  ].join("");

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(frame, "rounded-xl outline-none transition hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring")}
    >
      {body}
    </button>
  );
}

/* ── Swatches ───────────────────────────────────────────────────────────────────────────────── */

/** The per-tower activities under a tower card (the mock-up's ROW | FDN | ERC row), by look. */
export function ActivitySwatches({
  item,
  activities,
  colours,
  className,
}: {
  item: PictorialTower;
  activities: readonly TowerActivityDefinition[];
  colours: Record<TowerActivity, string>;
  className?: string;
}) {
  const towerActivities = activities.filter((definition) => definition.measure === "tower");
  if (!towerActivities.length) return null;
  // A bay takes no tower work: no chips, just what it is.
  if (item.bay) {
    return (
      <p className={cn("w-full text-center text-[10px] font-semibold text-muted-foreground", className)}>
        Strings end here
      </p>
    );
  }
  return (
    // At most four to a row (chipColumns): six activities in one row of a tower card left each chip
    // about 18px, and cut their tags to "C…", "R…" (the user, 2026-12-08: "adjust the labels").
    <div
      className={cn("grid w-full gap-1 text-center text-[9px] font-bold", className)}
      style={{ gridTemplateColumns: `repeat(${chipColumns(towerActivities.length)}, minmax(0, 1fr))` }}
    >
      {towerActivities.map((definition) => {
        const look = lookOf(item.statuses[definition.key]);
        return (
          <div
            key={definition.key}
            className={cn("truncate rounded px-0.5 py-0.5", look === "todo" && "bg-muted text-muted-foreground")}
            style={lookChipStyle(look, colours[definition.key])}
            title={`${definition.label}: ${LOOK_WORD[look].toLowerCase()}`}
          >
            {tagOf(definition)}
          </div>
        );
      })}
    </div>
  );
}
