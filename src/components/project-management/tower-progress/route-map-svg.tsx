"use client";

/**
 * The tower route map, drawn the way the Pictorial tab draws the line (the user, 2026-12-02: "show
 * location no on map … with pictorial view"): each tower a small mast — its footing filled once the
 * foundation is done, its steel solid once erected, a dashed outline before that — joined in Location
 * No order by the conductor, violet once that span is strung. A dot on each mast's tip carries the
 * map status (completed / in progress / delayed / not started), and towers are labelled by Location
 * No ("Loc 12") where they have one.
 *
 * Shared by the Map report and the Pictorial tab's map view. Colours are literal hex (SVG shapes,
 * printed with exact colours); surfaces and ink are theme tokens, which the dark-compat stylesheet
 * cannot reach on SVG attributes.
 */

import {
  ROUTE_STATUSES,
  ROUTE_STATUS_COLORS,
  ROUTE_STATUS_LABELS,
  type RoutePoint,
  type TowerRouteMap,
} from "@/lib/project-management-tower-map";
import { isActivityComplete, type TowerActivityStatus } from "@/lib/project-management-tower-progress";
import { cn } from "@/lib/utils";

type Look = "done" | "active" | "stopped" | "todo";

function lookOf(status: TowerActivityStatus | undefined): Look {
  if (!status) return "todo";
  if (isActivityComplete(status)) return "done";
  if (status === "In Progress") return "active";
  if (status === "Hold" || status === "Blocked" || status === "Rejected") return "stopped";
  return "todo";
}

const PART: Record<Look, string> = {
  done: "#059669",
  active: "#d97706",
  stopped: "#e11d48",
  todo: "#94a3b8",
};
const WIRE: Record<Look, { stroke: string; width: number; dash?: string }> = {
  done: { stroke: "#7c3aed", width: 3 },
  active: { stroke: "#d97706", width: 2.5, dash: "6 3" },
  stopped: { stroke: "#e11d48", width: 2.5, dash: "6 3" },
  todo: { stroke: "#cbd5e1", width: 2, dash: "6 4" },
};

/** What a point is called on the map: "Loc 12", or its tower number. */
export const routePointName = (point: Pick<RoutePoint, "locationNo" | "towerNo">) =>
  point.locationNo ? `Loc ${point.locationNo}` : point.towerNo;

function Mast({ point, size }: { point: RoutePoint; size: number }) {
  const foundation = point.stages.foundation === undefined ? null : lookOf(point.stages.foundation);
  const erection = point.stages.erection === undefined ? null : lookOf(point.stages.erection);
  const half = size * 0.36;
  const arm = size * 0.5;
  const steel = `M ${-half} 0 L 0 ${-size} L ${half} 0 M ${-arm} ${-size * 0.62} L ${arm} ${-size * 0.62} M ${-half * 0.55} ${-size * 0.3} L ${half * 0.55} ${-size * 0.3}`;
  const built = erection && erection !== "todo";
  return (
    <>
      {/* A halo in the surface colour keeps the mast readable where the route crosses it. */}
      <path d={steel} fill="none" stroke="hsl(var(--card))" strokeWidth={4} strokeLinecap="round" />
      {foundation ? (
        <rect
          x={-half - 1.5}
          y={-1.5}
          width={half * 2 + 3}
          height={3.5}
          rx={1}
          fill={foundation === "todo" ? "none" : PART[foundation]}
          stroke={foundation === "todo" ? PART.todo : "none"}
          strokeWidth={1}
          strokeDasharray={foundation === "todo" ? "2 1.5" : undefined}
        />
      ) : null}
      <path
        d={steel}
        fill="none"
        stroke={built && erection ? PART[erection] : PART.todo}
        strokeWidth={built ? 1.8 : 1.3}
        strokeOpacity={built ? 1 : 0.75}
        strokeDasharray={built ? undefined : "2.5 2"}
        strokeLinecap="round"
      />
      <circle cx={0} cy={-size} r={2.8} fill={ROUTE_STATUS_COLORS[point.status]} stroke="hsl(var(--card))" strokeWidth={1} />
    </>
  );
}

export function TowerRouteMapSvg({
  map,
  labelLimit = 60,
  onSelect,
  selectedId,
  isLit,
  className,
}: {
  map: TowerRouteMap;
  /** Labels are drawn only when there are this many towers or fewer (and always for a lit one). */
  labelLimit?: number;
  onSelect?: (towerId: string) => void;
  selectedId?: string | null;
  /** When given, towers it rejects are dimmed — a search or stage filter on the line. */
  isLit?: (point: RoutePoint) => boolean;
  className?: string;
}) {
  const size = map.points.length > 120 ? 10 : 15;
  const showLabels = map.points.length <= labelLimit;
  return (
    <svg
      viewBox={`0 0 ${map.width} ${map.height}`}
      className={cn("h-auto w-full", className)}
      role="img"
      aria-label="Tower route map, towers drawn by stage"
    >
      {/* Spans first, under the masts: violet once strung, dashed before. */}
      {map.segments.map((segment) => {
        const wire = WIRE[segment.stringing === undefined ? "todo" : lookOf(segment.stringing)];
        return (
          <g key={`${segment.from.towerId}-${segment.to.towerId}`}>
            <line
              x1={segment.from.x}
              y1={segment.from.y}
              x2={segment.to.x}
              y2={segment.to.y}
              stroke={wire.stroke}
              strokeWidth={wire.width}
              strokeDasharray={wire.dash}
              strokeLinecap="round"
            />
            {segment.opgw !== undefined && lookOf(segment.opgw) === "done" ? (
              <line
                x1={segment.from.x}
                y1={segment.from.y - size}
                x2={segment.to.x}
                y2={segment.to.y - size}
                stroke="#0ea5e9"
                strokeWidth={1.2}
                strokeLinecap="round"
              />
            ) : null}
          </g>
        );
      })}
      {map.points.map((point) => {
        const lit = isLit ? isLit(point) : true;
        const selected = selectedId === point.towerId;
        const name = routePointName(point);
        return (
          <g
            key={point.towerId}
            transform={`translate(${point.x.toFixed(1)} ${point.y.toFixed(1)})`}
            opacity={lit ? 1 : 0.22}
            onClick={onSelect ? () => onSelect(point.towerId) : undefined}
            style={onSelect ? { cursor: "pointer" } : undefined}
          >
            {selected ? <circle cx={0} cy={-size / 2} r={size + 4} fill="none" stroke="#7c3aed" strokeWidth={2} /> : null}
            <Mast point={point} size={size} />
            {/* A generous invisible target, so a small mast is still easy to hit. */}
            <circle cx={0} cy={-size / 2} r={size} fill="transparent" />
            {showLabels || (isLit && lit) || selected ? (
              <text
                x={0}
                y={-size - 6}
                textAnchor="middle"
                fontSize={10}
                fontWeight={700}
                fill="hsl(var(--foreground) / 0.85)"
                stroke="hsl(var(--card))"
                strokeWidth={3}
                paintOrder="stroke"
              >
                {name}
              </text>
            ) : null}
            <title>
              {point.locationNo ? `Loc ${point.locationNo} · ${point.towerNo}` : point.towerNo} — {ROUTE_STATUS_LABELS[point.status]} ·{" "}
              {point.progressPct}%{point.location ? ` · ${point.location}` : ""}
            </title>
          </g>
        );
      })}
    </svg>
  );
}

/** The key: map statuses with their counts, then what the masts and wires mean. */
export function RouteMapLegend({ map, className }: { map: TowerRouteMap; className?: string }) {
  const sample = (children: React.ReactNode) => (
    <svg viewBox="0 0 28 20" className="h-5 w-7 shrink-0" aria-hidden="true">
      {children}
    </svg>
  );
  const mast = (stroke: string, dashed: boolean, footing: boolean) => (
    <g transform="translate(14 17)">
      {footing ? <rect x={-7} y={-1.5} width={14} height={3.5} rx={1} fill={PART.done} /> : null}
      <path
        d="M -5 0 L 0 -14 L 5 0 M -7 -9 L 7 -9"
        fill="none"
        stroke={stroke}
        strokeWidth={1.6}
        strokeDasharray={dashed ? "2.5 2" : undefined}
        strokeLinecap="round"
      />
    </g>
  );
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs", className)}>
      {ROUTE_STATUSES.map((status) => (
        <span key={status} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: ROUTE_STATUS_COLORS[status] }} />
          {ROUTE_STATUS_LABELS[status]} — {map.counts[status]}
        </span>
      ))}
      <span className="inline-flex items-center gap-1">
        {sample(mast(PART.done, false, true))}
        Erected
      </span>
      <span className="inline-flex items-center gap-1">
        {sample(mast(PART.todo, true, true))}
        Foundation only
      </span>
      <span className="inline-flex items-center gap-1">
        {sample(mast(PART.todo, true, false))}
        Not started
      </span>
      <span className="inline-flex items-center gap-1">
        {sample(<line x1={2} y1={10} x2={26} y2={10} stroke={WIRE.done.stroke} strokeWidth={3} strokeLinecap="round" />)}
        Span strung
      </span>
      <span className="inline-flex items-center gap-1">
        {sample(<line x1={2} y1={10} x2={26} y2={10} stroke={WIRE.todo.stroke} strokeWidth={2} strokeDasharray="6 4" />)}
        Not strung
      </span>
    </div>
  );
}
