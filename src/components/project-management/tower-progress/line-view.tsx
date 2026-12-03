"use client";

/**
 * The dashboard's Pictorial tab — every tower on one page, in line order, drawn as what stands on the
 * ground; built from the user's mock-up (`transmission_line_tower_progress_pictorial_dashboard.html`,
 * 2026-12-02: "suggest pictorial view based on status … all the towers in a single page").
 *
 * Top to bottom, as the mock-up has it: a card per activity (and one for the whole line), the view
 * switcher (1 Line schematic · 2 Bird's-eye matrix · 3 Corridor strip, and 4 Route map — the towers
 * on their coordinates, drawn the same way; the user: "show location no on map … with pictorial
 * view") with the stage filters and
 * search, the anatomy key, then the view. A tower or span opens the side drawer: the tower and its
 * span drawn large, each activity with buttons for the steps its recording style allows, and
 * previous / next along the line.
 *
 * The buttons write real progress. A step the activity's progress form needs nothing more for (no
 * required photograph, GPS, remarks or field — validateTowerProgressUpdate passes with nothing
 * added) is recorded at once, dated today; any other opens the usual progress dialog on that status.
 *
 * Unlike the mock-up's fixed six, the activities are the project's own (Settings › Activities):
 * switched-off ones are simply absent (the mock-up's "Survey off"), and an added one appears in the
 * cards, pills, matrix and corridor table, though it has no part of the drawing.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { Columns3, LayoutGrid, Loader2, MapPin, Rows3, Search, UtilityPole } from "lucide-react";
import {
  TOWER_ACTIVITIES,
  TOWER_ACTIVITY_LIST,
  TOWER_RECORDING_MODE_LABELS,
  formatKm,
  isActivityComplete,
  nextActivityStatuses,
  towerLabel,
  towerProgressHref,
  validateTowerProgressUpdate,
  type ProjectTower,
  type TowerActivity,
  type TowerActivityDefinition,
  type TowerActivityStatus,
} from "@/lib/project-management-tower-progress";
import { lineTowers } from "@/lib/project-management-tower-stretches";
import { buildTowerRouteMap } from "@/lib/project-management-tower-map";
import { recordTowerProgressUpdate, todayKey } from "@/lib/project-management-tower-service";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { useTowerProgress } from "./tower-progress-provider";
import { ProgressUpdateDialog } from "./progress-update-dialog";
import { RouteMapLegend, TowerRouteMapSvg } from "./route-map-svg";

/* ── Looks ──────────────────────────────────────────────────────────────────────────────────── */

type Look = "done" | "active" | "hold" | "blocked" | "todo";

function lookOf(status: TowerActivityStatus | undefined): Look {
  if (!status) return "todo";
  if (isActivityComplete(status)) return "done";
  if (status === "In Progress") return "active";
  if (status === "Hold") return "hold";
  if (status === "Blocked" || status === "Rejected") return "blocked";
  return "todo";
}

/** Fill and stroke of a built part, by look — the mock-up's emerald for done, amber for started. */
const PART: Record<Look, { fill: string; stroke: string }> = {
  done: { fill: "#10b981", stroke: "#059669" },
  active: { fill: "#f59e0b", stroke: "#d97706" },
  hold: { fill: "#fb923c", stroke: "#ea580c" },
  blocked: { fill: "#fb7185", stroke: "#e11d48" },
  todo: { fill: "#cbd5e1", stroke: "#94a3b8" },
};
/** Wire colours: the conductor violet and the earth wire (OPGW) sky once strung, as the mock-up. */
const WIRE_DONE = { stringing: "#7c3aed", opgw: "#0ea5e9" } as const;

/** The small pill per activity, by look: words carry it as much as the colour. */
const PILL: Record<Look, string> = {
  done: "bg-emerald-100 text-emerald-800",
  active: "bg-amber-100 text-amber-800",
  hold: "bg-orange-100 text-orange-800",
  blocked: "bg-rose-100 text-rose-800",
  todo: "bg-muted text-muted-foreground",
};
const BAR: Record<Look, string> = {
  done: "bg-emerald-500",
  active: "bg-amber-400",
  hold: "bg-orange-400",
  blocked: "bg-rose-500",
  todo: "bg-muted-foreground/25",
};
const LOOK_WORD: Record<Look, string> = {
  done: "Done",
  active: "Started",
  hold: "On hold",
  blocked: "Blocked",
  todo: "Pending",
};

/** Three-letter tags, as the mock-up's ROW · FDN · ERC · CND · OPG. */
const TAGS: Record<string, string> = {
  survey: "SVY",
  row: "ROW",
  foundation: "FDN",
  erection: "ERC",
  stringing: "CND",
  opgw: "OPG",
};
const tagOf = (definition: TowerActivityDefinition) =>
  TAGS[definition.key] ?? definition.shortLabel.replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase();

/** Card colours per standard activity (badge and bar); the project's own take slate. */
const CARD_TONE: Record<string, { badge: string; bar: string }> = {
  survey: { badge: "bg-sky-600", bar: "bg-sky-500" },
  row: { badge: "bg-emerald-600", bar: "bg-emerald-500" },
  foundation: { badge: "bg-slate-600", bar: "bg-teal-500" },
  erection: { badge: "bg-orange-600", bar: "bg-orange-500" },
  stringing: { badge: "bg-violet-600", bar: "bg-violet-600" },
  opgw: { badge: "bg-fuchsia-600", bar: "bg-sky-500" },
};
const toneOf = (key: string) => CARD_TONE[key] ?? { badge: "bg-slate-500", bar: "bg-slate-500" };

const tracked = (key: TowerActivity) => TOWER_ACTIVITIES.includes(key);

/* ── Stages ─────────────────────────────────────────────────────────────────────────────────── */

type StageKey = "strung" | "erected" | "foundation" | "row" | "pending" | "stopped";

interface Stage {
  key: StageKey;
  label: string;
  badge: string;
}

const STAGE_BADGE: Record<StageKey, string> = {
  strung: "border-violet-200 bg-violet-50 text-violet-700",
  erected: "border-emerald-200 bg-emerald-50 text-emerald-700",
  foundation: "border-teal-200 bg-teal-50 text-teal-700",
  row: "border-sky-200 bg-sky-50 text-sky-700",
  pending: "border-border bg-muted text-muted-foreground",
  stopped: "border-rose-200 bg-rose-50 text-rose-700",
};

interface LineItem {
  tower: ProjectTower;
  index: number;
  last: boolean;
  next?: ProjectTower;
  looks: Record<TowerActivity, Look>;
  stage: Stage;
  pct: number;
}

const stage = (key: StageKey, label: string): Stage => ({ key, label, badge: STAGE_BADGE[key] });

/** The furthest point a tower has reached, in the mock-up's words; trouble first. */
function stageOf(looks: Record<TowerActivity, Look>, last: boolean): Stage {
  const all = TOWER_ACTIVITIES.map((key) => looks[key]);
  if (all.includes("blocked")) return stage("stopped", "Blocked");
  if (all.includes("hold")) return stage("stopped", "On hold");
  const spans = TOWER_ACTIVITY_LIST.filter((definition) => definition.measure === "span").map((definition) => looks[definition.key]);
  const erection = tracked("erection") ? looks.erection : undefined;
  if (last) {
    if (erection === "done") return stage("strung", "Terminal ready");
  } else if (spans.length && spans.every((look) => look === "done")) {
    return stage("strung", "Strung");
  } else if (spans.some((look) => look === "done" || look === "active")) {
    return stage("erected", "Stringing active");
  }
  if (erection === "done") return stage("erected", "Erection done");
  if (erection === "active") return stage("foundation", "Erection started");
  const foundation = tracked("foundation") ? looks.foundation : undefined;
  if (foundation === "done") return stage("foundation", "Foundation done");
  if (foundation === "active") return stage("row", "Foundation started");
  const row = tracked("row") ? looks.row : undefined;
  if (row === "done") return stage("row", "ROW cleared");
  if (row === "active") return stage("row", "ROW in progress");
  if (tracked("survey") && looks.survey === "done") return stage("pending", "Surveyed");
  return stage("pending", "Pending");
}

const FILTERS: Array<{ key: "all" | StageKey; label: string }> = [
  { key: "all", label: "All" },
  { key: "strung", label: "Fully strung" },
  { key: "erected", label: "Erection done" },
  { key: "foundation", label: "Foundation done" },
  { key: "row", label: "ROW active" },
  { key: "pending", label: "Pending" },
  { key: "stopped", label: "Stopped" },
];

/* ── Drawings ───────────────────────────────────────────────────────────────────────────────── */

/** The lattice tower: footings for the foundation, the steel for erection, a ROW badge at its foot. */
function TowerSvg({ item, highlighted, className }: { item: LineItem; highlighted?: boolean; className?: string }) {
  const foundation = tracked("foundation") ? item.looks.foundation : null;
  const erection = tracked("erection") ? item.looks.erection : null;
  const row = tracked("row") ? item.looks.row : null;
  const f = PART[foundation ?? "todo"];
  const e = PART[erection ?? "todo"];
  const erected = erection === "done";
  const steel = {
    stroke: e.fill,
    strokeWidth: 2.1,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    fill: "none",
    opacity: erection === "todo" || !erection ? 0.55 : 1,
    strokeDasharray: erection === "todo" || !erection ? "2.5 2" : undefined,
  };
  const rowBadge = row
    ? {
        done: { fill: "#10b981", text: "#ffffff", symbol: "✓" },
        active: { fill: "#f59e0b", text: "#ffffff", symbol: "…" },
        hold: { fill: "#ea580c", text: "#ffffff", symbol: "II" },
        blocked: { fill: "#e11d48", text: "#ffffff", symbol: "!" },
        todo: { fill: "#e2e8f0", text: "#64748b", symbol: "•" },
      }[row]
    : null;
  return (
    <svg viewBox="0 0 110 130" className={cn("mx-auto h-28 w-24 select-none overflow-visible", className)} aria-hidden="true">
      {highlighted ? (
        <circle cx="55" cy="65" r="52" fill="none" stroke="#7c3aed" strokeWidth="2" className="motion-safe:animate-pulse" />
      ) : null}
      <line x1="8" y1="112" x2="102" y2="112" stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round" />
      {foundation ? (
        <g>
          <rect x="25" y="108" width="16" height="10" rx="2" fill={f.fill} stroke={f.stroke} strokeWidth="1.5" />
          <rect x="69" y="108" width="16" height="10" rx="2" fill={f.fill} stroke={f.stroke} strokeWidth="1.5" />
          <rect x="43" y="110" width="24" height="6" rx="1.5" fill={f.fill} opacity="0.65" />
        </g>
      ) : null}
      <g {...steel}>
        <path d="M55 10 L47 26 L63 26 Z" />
        <line x1="24" y1="34" x2="86" y2="34" strokeWidth="2.4" />
        <path d="M46 34 L24 34 L45 27" />
        <path d="M64 34 L86 34 L65 27" />
        <line x1="18" y1="52" x2="92" y2="52" strokeWidth="2.6" />
        <path d="M44 52 L18 52 L45 43" />
        <path d="M66 52 L92 52 L65 43" />
        <line x1="22" y1="69" x2="88" y2="69" strokeWidth="2.4" />
        <path d="M42 69 L22 69 L44 60" />
        <path d="M68 69 L88 69 L66 60" />
        <path d="M47 26 L41 72 L32 108" strokeWidth="2.5" />
        <path d="M63 26 L69 72 L78 108" strokeWidth="2.5" />
        <line x1="46" y1="34" x2="65" y2="52" strokeWidth="1.3" />
        <line x1="64" y1="34" x2="45" y2="52" strokeWidth="1.3" />
        <line x1="44" y1="52" x2="68" y2="69" strokeWidth="1.3" />
        <line x1="66" y1="52" x2="42" y2="69" strokeWidth="1.3" />
        <line x1="42" y1="69" x2="73" y2="89" strokeWidth="1.4" />
        <line x1="68" y1="69" x2="37" y2="89" strokeWidth="1.4" />
        <line x1="37" y1="89" x2="78" y2="108" strokeWidth="1.4" />
        <line x1="73" y1="89" x2="32" y2="108" strokeWidth="1.4" />
        <line x1="37" y1="89" x2="73" y2="89" strokeWidth="1.3" />
      </g>
      {/* Insulator strings from the arms, dark once the tower stands. */}
      <g stroke={erected ? "#475569" : "#cbd5e1"} strokeWidth="1.8">
        <line x1="24" y1="34" x2="24" y2="39" />
        <line x1="86" y1="34" x2="86" y2="39" />
        <line x1="18" y1="52" x2="18" y2="58" />
        <line x1="92" y1="52" x2="92" y2="58" />
      </g>
      {rowBadge ? (
        <g transform="translate(55, 114)">
          <circle r="9.5" fill={rowBadge.fill} stroke="#ffffff" strokeWidth="2" />
          <text y="3.5" textAnchor="middle" fill={rowBadge.text} fontSize="10" fontWeight="700">
            {rowBadge.symbol}
          </text>
        </g>
      ) : null}
    </svg>
  );
}

/** The span to the next tower: its length, the earth wire (OPGW) and the conductor, tagged. */
function SpanConnector({
  item,
  spanActivities,
  onOpen,
  className,
}: {
  item: LineItem;
  spanActivities: TowerActivityDefinition[];
  onOpen?: () => void;
  className?: string;
}) {
  const conductor = tracked("stringing") ? item.looks.stringing : null;
  const earth = tracked("opgw") ? item.looks.opgw : null;
  const wire = (look: Look, done: string) =>
    look === "done"
      ? { stroke: done, strokeWidth: 2.6 }
      : look === "todo"
        ? { stroke: "#cbd5e1", strokeWidth: 1.6, strokeDasharray: "4 4" }
        : { stroke: PART[look].stroke, strokeWidth: 2, strokeDasharray: "6 3" };
  const doneCount = spanActivities.filter((definition) => item.looks[definition.key] === "done").length;
  const pill =
    spanActivities.length && doneCount === spanActivities.length
      ? "border-violet-200 bg-violet-50 text-violet-700"
      : doneCount
        ? "border-indigo-200 bg-indigo-50 text-indigo-700"
        : "border-border bg-muted text-muted-foreground";
  const body = (
    <>
      <span className={cn("mb-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold tabular-nums", pill)}>
        {item.tower.spanToNextM ? `${item.tower.spanToNextM} m` : "— m"}
      </span>
      <svg viewBox="0 0 110 130" className="h-28 w-full overflow-visible" aria-hidden="true">
        {earth ? (
          <>
            <path d="M 0 10 Q 55 24 110 10" fill="none" {...wire(earth, WIRE_DONE.opgw)} />
            {earth === "done" ? <circle cx="55" cy="17" r="3" fill={WIRE_DONE.opgw} /> : null}
          </>
        ) : null}
        {conductor ? (
          <>
            <path d="M 0 38 Q 55 55 110 38" fill="none" {...wire(conductor, WIRE_DONE.stringing)} />
            <path d="M 0 56 Q 55 75 110 56" fill="none" {...wire(conductor, WIRE_DONE.stringing)} />
            {conductor === "done" ? <circle cx="55" cy="65.5" r="3.2" fill={WIRE_DONE.stringing} /> : null}
          </>
        ) : null}
        <line x1="0" y1="112" x2="110" y2="112" stroke="#e2e8f0" strokeWidth="1.5" strokeDasharray="3 3" />
      </svg>
      <span className="mt-1 flex flex-wrap items-center justify-center gap-1">
        {spanActivities.map((definition) => (
          <span key={definition.key} className={cn("rounded px-1.5 text-[9px] font-semibold", PILL[item.looks[definition.key]])}>
            {definition.key === "stringing" ? "Cond" : definition.key === "opgw" ? "OPGW" : tagOf(definition)}
          </span>
        ))}
      </span>
    </>
  );
  if (!onOpen) return <div className={cn("flex w-24 shrink-0 flex-col items-center sm:w-28", className)}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn("flex w-24 shrink-0 flex-col items-center rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-28", className)}
      aria-label={`Span ${towerLabel(item.tower)} to ${item.next ? towerLabel(item.next) : ""}: ${spanActivities
        .map((definition) => `${definition.label} ${LOOK_WORD[item.looks[definition.key]].toLowerCase()}`)
        .join(", ")}`}
      title="Open the span's tower"
    >
      {body}
    </button>
  );
}

/* ── The view ───────────────────────────────────────────────────────────────────────────────── */

type ViewKey = "schematic" | "matrix" | "corridor" | "map";
const VIEWS: Array<{ key: ViewKey; label: string; icon: typeof LayoutGrid }> = [
  { key: "schematic", label: "1. Line pictorial schematic", icon: UtilityPole },
  { key: "matrix", label: "2. Bird's-eye sequence matrix", icon: LayoutGrid },
  { key: "corridor", label: "3. Linear corridor strip", icon: Rows3 },
  { key: "map", label: "4. Route map", icon: MapPin },
];

export function TowerPictorialView() {
  const { towers, settings } = useTowerProgress();
  const [view, setView] = useState<ViewKey>("schematic");
  const [filter, setFilter] = useState<"all" | StageKey>("all");
  const [search, setSearch] = useState("");
  const [wrap, setWrap] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);

  // The project's own activities, refilled when its settings load.
  const activities = useMemo(() => [...TOWER_ACTIVITY_LIST], [settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const towerActivities = activities.filter((definition) => definition.measure === "tower");
  const spanActivities = activities.filter((definition) => definition.measure === "span");

  const items = useMemo<LineItem[]>(() => {
    const line = lineTowers(towers);
    return line.map((tower, index) => {
      const last = index === line.length - 1;
      const looks = Object.fromEntries(
        activities.map((definition) => [definition.key, lookOf(tower.activities[definition.key]?.status)]),
      ) as Record<TowerActivity, Look>;
      return { tower, index, last, next: line[index + 1], looks, stage: stageOf(looks, last), pct: tower.overallProgressPct };
    });
  }, [towers, activities]);

  const term = search.trim().toLowerCase();
  const matchesSearch = (item: LineItem) =>
    !term ||
    [item.tower.locationNo, item.tower.towerNo, item.tower.towerType, item.tower.section]
      .filter(Boolean)
      .some((text) => String(text).toLowerCase().includes(term));
  const shown = items.filter((item) => (filter === "all" || item.stage.key === filter) && matchesSearch(item));
  const stageCounts = items.reduce<Record<string, number>>((map, item) => {
    map[item.stage.key] = (map[item.stage.key] ?? 0) + 1;
    return map;
  }, {});

  const opened = openId ? items.find((item) => item.tower.id === openId) ?? null : null;
  const numberOf = (key: string) => settings.activities.findIndex((entry) => entry.key === key) + 1;

  return (
    <div className="min-w-0 space-y-4">
      <KpiStrip items={items} activities={activities} numberOf={numberOf} />

      {/* View switcher, stage filters and the anatomy key */}
      <section className="min-w-0 space-y-3.5 rounded-2xl border border-border/60 bg-card p-3.5 shadow-sm sm:p-4">
        <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
          <div className="inline-flex max-w-full self-start overflow-x-auto rounded-xl border border-border/60 bg-muted p-1" role="tablist" aria-label="Pictorial view">
            {VIEWS.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={view === key}
                onClick={() => setView(key)}
                className={cn(
                  "flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition sm:text-sm",
                  view === key ? "bg-card text-violet-700 shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
          <label className="relative block w-full min-w-0 lg:w-56">
            <span className="sr-only">Find a tower</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find Loc or tower no" className="h-9 pl-9" />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by stage">
          <span className="mr-1 text-xs font-medium text-muted-foreground">Filter:</span>
          {FILTERS.filter(({ key }) => key === "all" || key !== "stopped" || stageCounts.stopped).map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
              className={cn(
                "rounded-lg px-2.5 py-1 text-xs font-semibold transition",
                filter === key ? "bg-violet-600 text-white" : "bg-muted text-muted-foreground hover:text-foreground",
              )}
            >
              {label} ({key === "all" ? items.length : stageCounts[key] ?? 0})
            </button>
          ))}
        </div>

        <AnatomyKey towerActivities={towerActivities} spanActivities={spanActivities} />
      </section>

      <section className="min-w-0 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm">
        {shown.length === 0 ? (
          <div className="px-4 py-16 text-center">
            <p className="text-sm font-semibold">
              {items.length ? "No tower matches the filter or search." : "No towers yet — add towers to see the line."}
            </p>
            {items.length ? (
              <Button
                className="mt-3"
                size="sm"
                onClick={() => {
                  setFilter("all");
                  setSearch("");
                }}
              >
                Clear filters
              </Button>
            ) : null}
          </div>
        ) : view === "schematic" ? (
          <Schematic
            items={shown}
            total={items.length}
            towerActivities={towerActivities}
            spanActivities={spanActivities}
            wrap={wrap}
            onToggleWrap={() => setWrap((current) => !current)}
            highlight={term ? matchesSearch : undefined}
            selectedId={openId}
            onOpen={setOpenId}
          />
        ) : view === "matrix" ? (
          <Matrix items={shown} activities={activities} onOpen={setOpenId} />
        ) : view === "map" ? (
          <RouteMapView items={items} lit={new Set(shown.map((item) => item.tower.id))} selectedId={openId} onOpen={setOpenId} />
        ) : (
          <Corridor items={shown} activities={activities} numberOf={numberOf} onOpen={setOpenId} />
        )}
      </section>

      <Inspector
        item={opened}
        items={items}
        activities={activities}
        spanActivities={spanActivities}
        numberOf={numberOf}
        onOpen={setOpenId}
        onClose={() => setOpenId(null)}
      />
    </div>
  );
}

/* ── KPI strip ──────────────────────────────────────────────────────────────────────────────── */

function KpiStrip({
  items,
  activities,
  numberOf,
}: {
  items: LineItem[];
  activities: TowerActivityDefinition[];
  numberOf: (key: string) => number;
}) {
  const total = items.length;
  const spans = items.filter((item) => !item.last);
  const lineM = spans.reduce((sum, item) => sum + (item.tower.spanToNextM ?? 0), 0);
  const overall = total ? Math.round(items.reduce((sum, item) => sum + item.pct, 0) / total) : 0;
  const cards = [
    {
      key: "total",
      badge: "Σ",
      badgeClass: "bg-slate-800",
      title: "Total line scope",
      value: `${total} Towers`,
      sub: `${spans.length} spans${lineM ? ` · ${formatKm(lineM)}` : ""}`,
      pct: overall,
      bar: "bg-slate-800",
    },
    ...activities.map((definition) => {
      const tone = toneOf(definition.key);
      const pool = definition.measure === "span" ? spans : items;
      const done = pool.filter((item) => item.looks[definition.key] === "done");
      const started = pool.filter((item) => item.looks[definition.key] === "active").length;
      if (definition.measure === "span") {
        const doneM = done.reduce(
          (sum, item) => sum + (item.tower.activities[definition.key]?.quantityM ?? item.tower.spanToNextM ?? 0),
          0,
        );
        return {
          key: definition.key,
          badge: String(numberOf(definition.key)),
          badgeClass: tone.badge,
          title: definition.label,
          value: formatKm(doneM),
          sub: `${done.length}/${pool.length} spans${doneM ? ` (${Math.round(doneM)} m)` : ""}`,
          pct: lineM ? Math.min(100, Math.round((doneM / lineM) * 100)) : pool.length ? Math.round((done.length / pool.length) * 100) : 0,
          bar: tone.bar,
        };
      }
      const pct = pool.length ? Math.round((done.length / pool.length) * 100) : 0;
      return {
        key: definition.key,
        badge: String(numberOf(definition.key)),
        badgeClass: tone.badge,
        title: definition.label,
        value: `${done.length}/${pool.length}`,
        sub: started ? `${started} in progress · Per tower` : `${pct}% · Per tower`,
        pct,
        bar: tone.bar,
      };
    }),
  ];
  return (
    <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" aria-label="Progress by activity">
      {cards.map((card) => (
        <div key={card.key} className="flex min-w-0 flex-col justify-between rounded-xl border border-border/60 bg-card p-3.5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-medium text-muted-foreground">{card.title}</span>
            <span className={cn("keep-light flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[10px] font-bold text-white", card.badgeClass)}>
              {card.badge}
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="truncate text-lg font-bold tracking-tight sm:text-xl">{card.value}</span>
            <span className="text-xs font-semibold text-muted-foreground">{card.pct}%</span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div className={cn("h-full rounded-full transition-all duration-300", card.bar)} style={{ width: `${card.pct}%` }} />
          </div>
          <p className="mt-1.5 truncate text-[11px] text-muted-foreground">{card.sub}</p>
        </div>
      ))}
    </section>
  );
}

/* ── Anatomy key ────────────────────────────────────────────────────────────────────────────── */

function AnatomyKey({
  towerActivities,
  spanActivities,
}: {
  towerActivities: TowerActivityDefinition[];
  spanActivities: TowerActivityDefinition[];
}) {
  const label = (key: string, fallback: string) =>
    [...towerActivities, ...spanActivities].find((definition) => definition.key === key)?.label ?? fallback;
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border/60 pt-3 text-xs text-muted-foreground">
      <span className="font-semibold text-foreground">Pictorial key:</span>
      {tracked("row") ? (
        <span className="flex items-center gap-1.5">
          <span className="keep-light inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-emerald-500 text-[9px] font-bold text-white">✓</span>
          <span>
            <strong className="text-foreground">{label("row", "ROW")}</strong> (green done, amber started)
          </span>
        </span>
      ) : null}
      {tracked("foundation") ? (
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-5 rounded-sm border border-emerald-600 bg-emerald-500" />
          <span>
            <strong className="text-foreground">{label("foundation", "Foundation")}</strong> (base pad)
          </span>
        </span>
      ) : null}
      {tracked("erection") ? (
        <span className="flex items-center gap-1.5">
          <svg className="h-4 w-4 text-emerald-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
            <path d="M12 2L7 22M12 2L17 22M5 9h14M7 15h10" />
          </svg>
          <span>
            <strong className="text-foreground">{label("erection", "Erection")}</strong> (lattice steel)
          </span>
        </span>
      ) : null}
      {tracked("stringing") ? (
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-6 rounded bg-violet-600" />
          <span>
            <strong className="text-foreground">{label("stringing", "Conductor")}</strong> (lower wires)
          </span>
        </span>
      ) : null}
      {tracked("opgw") ? (
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-6 rounded bg-sky-500" />
          <span>
            <strong className="text-foreground">{label("opgw", "OPGW")}</strong> (peak earth wire)
          </span>
        </span>
      ) : null}
      <span className="flex items-center gap-1.5">
        <span className="inline-block h-0.5 w-6 border-t-2 border-dashed border-slate-300" />
        Pending
      </span>
      <span className="text-muted-foreground/80">Click a tower or span to open it</span>
    </div>
  );
}

/* ── 1 · Schematic ──────────────────────────────────────────────────────────────────────────── */

function Schematic({
  items,
  total,
  towerActivities,
  spanActivities,
  wrap,
  onToggleWrap,
  highlight,
  selectedId,
  onOpen,
}: {
  items: LineItem[];
  total: number;
  towerActivities: TowerActivityDefinition[];
  spanActivities: TowerActivityDefinition[];
  wrap: boolean;
  onToggleWrap: () => void;
  highlight?: (item: LineItem) => boolean;
  selectedId: string | null;
  onOpen: (towerId: string) => void;
}) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/40 px-4 py-3">
        <span className="text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">Sequential overhead line</span> · showing <strong>{items.length}</strong> of {total} towers
        </span>
        <Button type="button" variant="outline" size="sm" onClick={onToggleWrap}>
          <Columns3 className="mr-1.5 h-3.5 w-3.5" />
          Layout: <strong className="ml-1">{wrap ? "Single page, rows" : "One long line"}</strong>
        </Button>
      </div>
      <ol
        className={cn(
          wrap
            ? "flex flex-wrap items-start justify-center gap-y-8 px-4 py-6"
            : "flex items-start overflow-x-auto px-6 py-8",
        )}
        aria-label="Towers in line order"
      >
        {items.map((item, position) => {
          const following = items[position + 1];
          const connected = !item.last && following && following.tower.id === item.next?.id;
          const selected = selectedId === item.tower.id;
          const lit = highlight?.(item) ?? false;
          return (
            <li key={item.tower.id} className="flex shrink-0 items-start">
              <button
                type="button"
                onClick={() => onOpen(item.tower.id)}
                className={cn(
                  "relative flex w-36 shrink-0 flex-col items-center rounded-2xl border p-2.5 text-left transition hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-40",
                  selected
                    ? "border-violet-600 bg-violet-50/40 ring-2 ring-violet-200"
                    : lit
                      ? "border-violet-500 bg-violet-50/20"
                      : "border-border/70 bg-card hover:border-violet-300",
                )}
                aria-label={`${towerLabel(item.tower)} — ${item.stage.label}`}
              >
                <span className="mb-1 flex w-full items-center justify-between gap-1">
                  <span className="truncate rounded-md bg-muted px-2 py-0.5 text-xs font-bold">
                    {item.tower.locationNo ? `Loc ${item.tower.locationNo}` : item.tower.towerNo}
                  </span>
                  <span className="truncate text-[10px] font-medium text-muted-foreground">
                    {item.tower.locationNo ? item.tower.towerNo : item.tower.towerType ?? ""}
                  </span>
                </span>
                <TowerSvg item={item} highlighted={lit} />
                <span className={cn("mt-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold", item.stage.badge)}>
                  {item.stage.label}
                </span>
                {towerActivities.length ? (
                  <span className="mt-2 grid w-full gap-1 text-center text-[9px] font-semibold" style={{ gridTemplateColumns: `repeat(${Math.min(towerActivities.length, 4)}, minmax(0, 1fr))` }}>
                    {towerActivities.map((definition) => (
                      <span key={definition.key} className={cn("rounded py-0.5", PILL[item.looks[definition.key]])} title={`${definition.label}: ${LOOK_WORD[item.looks[definition.key]]}`}>
                        {tagOf(definition)}
                      </span>
                    ))}
                  </span>
                ) : null}
              </button>
              {connected ? (
                <SpanConnector item={item} spanActivities={spanActivities} onOpen={() => onOpen(item.tower.id)} className="mt-6" />
              ) : null}
            </li>
          );
        })}
      </ol>
    </>
  );
}

/* ── 2 · Matrix ─────────────────────────────────────────────────────────────────────────────── */

function Matrix({
  items,
  activities,
  onOpen,
}: {
  items: LineItem[];
  activities: TowerActivityDefinition[];
  onOpen: (towerId: string) => void;
}) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
        <span>
          <strong className="text-foreground">Bird&apos;s-eye sequence matrix</strong> — every tower and span at a glance
        </span>
        <span>{items.length} towers</span>
      </div>
      <ol className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4 sm:p-5 lg:grid-cols-5 2xl:grid-cols-6" aria-label="Towers in line order">
        {items.map((item) => {
          const own = activities.filter((definition) => !item.last || definition.measure === "tower");
          const ring =
            item.pct === 100
              ? "border-emerald-300 bg-emerald-50/30"
              : item.pct >= 60
                ? "border-violet-200 bg-violet-50/20"
                : item.pct > 0
                  ? "border-amber-200 bg-amber-50/20"
                  : "border-border/70 bg-card";
          const foundation = tracked("foundation") ? item.looks.foundation : "todo";
          const erection = tracked("erection") ? item.looks.erection : "todo";
          return (
            <li key={item.tower.id} className="min-w-0">
              <button
                type="button"
                onClick={() => onOpen(item.tower.id)}
                className={cn("flex h-full w-full flex-col justify-between rounded-xl border p-3 text-left transition hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", ring)}
                aria-label={`${towerLabel(item.tower)} — ${item.pct}% — ${item.stage.label}`}
              >
                <span className="flex items-center justify-between gap-1">
                  <span className="truncate text-sm font-bold">{item.tower.locationNo ? `Loc ${item.tower.locationNo}` : item.tower.towerNo}</span>
                  <span className={cn("text-[11px] font-bold tabular-nums", item.pct === 100 ? "text-emerald-600" : "text-muted-foreground")}>{item.pct}%</span>
                </span>
                <span className="my-2.5 flex items-center justify-center gap-2">
                  <svg viewBox="0 0 40 44" className="h-10 w-9 shrink-0" aria-hidden="true">
                    <rect x="6" y="38" width="28" height="4" rx="1.5" fill={PART[foundation].fill} />
                    <path
                      d="M20 3 L12 38 M20 3 L28 38 M10 14 h20 M12 24 h16 M14 31 h12"
                      stroke={PART[erection].fill}
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      fill="none"
                    />
                  </svg>
                  {!item.last ? (
                    <span className="flex flex-1 flex-col gap-1.5">
                      {tracked("opgw") ? <span className={cn("h-0.5 w-full rounded", item.looks.opgw === "done" ? "bg-sky-500" : BAR[item.looks.opgw])} /> : null}
                      {tracked("stringing") ? <span className={cn("h-1 w-full rounded", item.looks.stringing === "done" ? "bg-violet-600" : BAR[item.looks.stringing])} /> : null}
                      <span className="text-[9px] font-medium text-muted-foreground">{item.tower.spanToNextM ? `${item.tower.spanToNextM} m span` : "span length —"}</span>
                    </span>
                  ) : (
                    <span className="text-[10px] font-medium text-muted-foreground">Line end</span>
                  )}
                </span>
                <span className="grid gap-1" style={{ gridTemplateColumns: `repeat(${Math.max(own.length, 1)}, minmax(0, 1fr))` }}>
                  {own.map((definition) => (
                    <span key={definition.key} className="flex flex-col items-center" title={`${definition.label}: ${LOOK_WORD[item.looks[definition.key]]}`}>
                      <span className={cn("h-1.5 w-full rounded-full", BAR[item.looks[definition.key]])} />
                      <span className="mt-0.5 text-[8px] font-semibold text-muted-foreground">{tagOf(definition)}</span>
                    </span>
                  ))}
                </span>
                <span className="mt-2 flex items-center justify-between gap-1 border-t border-border/60 pt-1.5 text-[10px]">
                  <span className="truncate text-muted-foreground">{item.tower.locationNo ? item.tower.towerNo : item.tower.towerType ?? ""}</span>
                  <span className={cn("truncate font-semibold", item.pct === 100 ? "text-emerald-700" : "text-foreground")}>{item.stage.label}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </>
  );
}

/* ── 4 · Route map ──────────────────────────────────────────────────────────────────────────── */

/**
 * The towers on their recorded coordinates, drawn as masts by stage and joined by the conductor in
 * Location No order (route-map-svg.tsx, shared with the Map report). The whole line is always drawn
 * so the route stays whole; the stage filter and search dim the towers they leave out.
 */
function RouteMapView({
  items,
  lit,
  selectedId,
  onOpen,
}: {
  items: LineItem[];
  lit: ReadonlySet<string>;
  selectedId: string | null;
  onOpen: (towerId: string) => void;
}) {
  const { settings } = useTowerProgress();
  const map = useMemo(() => buildTowerRouteMap(items.map((item) => item.tower), settings), [items, settings]);
  const filtered = lit.size < items.length;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
        <span>
          <strong className="text-foreground">Route map</strong> — {map.points.length} of {items.length} towers have coordinates
          {map.routeKm ? ` · ${map.routeKm.toFixed(2)} km straight-line` : ""}
        </span>
        <span>Click a tower to open it</span>
      </div>
      {map.points.length ? (
        <div className="space-y-3 p-4 sm:p-5">
          <RouteMapLegend map={map} />
          <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
            <TowerRouteMapSvg
              map={map}
              selectedId={selectedId}
              onSelect={onOpen}
              isLit={filtered ? (point) => lit.has(point.towerId) : undefined}
            />
          </div>
          {map.towersWithoutCoordinates.length ? (
            <p className="text-xs text-amber-700">
              Not on the map — no coordinates recorded: {map.towersWithoutCoordinates.slice(0, 30).join(", ")}
              {map.towersWithoutCoordinates.length > 30 ? "…" : ""}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="px-4 py-16 text-center text-sm text-muted-foreground">
          No tower has coordinates yet. Add latitude and longitude on Edit tower or in the tower schedule import, and the line is drawn here.
        </p>
      )}
    </>
  );
}

/* ── 3 · Corridor ───────────────────────────────────────────────────────────────────────────── */

function CorridorPill({ look, doneText }: { look: Look; doneText: string }) {
  const styles: Record<Look, string> = {
    done: "border-emerald-200 bg-emerald-50 text-emerald-700",
    active: "border-amber-200 bg-amber-50 text-amber-700",
    hold: "border-orange-200 bg-orange-50 text-orange-700",
    blocked: "border-rose-200 bg-rose-50 text-rose-700",
    todo: "border-transparent bg-muted text-muted-foreground",
  };
  const text = look === "done" ? `✓ ${doneText}` : look === "active" ? "● Started" : look === "hold" ? "II On hold" : look === "blocked" ? "! Blocked" : "Pending";
  return <span className={cn("inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold", styles[look])}>{text}</span>;
}

const DONE_WORD: Record<string, string> = { survey: "Surveyed", row: "Cleared", foundation: "Cast", erection: "Erected" };

function Corridor({
  items,
  activities,
  numberOf,
  onOpen,
}: {
  items: LineItem[];
  activities: TowerActivityDefinition[];
  numberOf: (key: string) => number;
  onOpen: (towerId: string) => void;
}) {
  return (
    // A native scroller: the table is wider than a phone, and the page itself must not scroll sideways.
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full min-w-[760px] border-collapse text-left">
        <thead>
          <tr className="border-b border-border/60 bg-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            <th className="px-4 py-3">Tower sequence</th>
            {activities.map((definition) => (
              <th key={definition.key} className="px-3 py-3 text-center">
                {numberOf(definition.key)}. {definition.shortLabel}
                {definition.measure === "span" ? " (span)" : ""}
              </th>
            ))}
            <th className="px-4 py-3 text-right">Current stage</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr
              key={item.tower.id}
              onClick={() => onOpen(item.tower.id)}
              className="cursor-pointer border-b border-border/60 transition last:border-none hover:bg-violet-50/40"
            >
              <td className="px-4 py-3">
                <button type="button" className="flex items-center gap-2.5 text-left" onClick={() => onOpen(item.tower.id)}>
                  <span className="keep-light flex h-8 min-w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 px-1.5 text-xs font-bold text-white">
                    {item.tower.locationNo ?? item.tower.towerNo}
                  </span>
                  <span>
                    <span className="block text-xs font-bold">{item.tower.towerNo}</span>
                    <span className="block text-[11px] text-muted-foreground">{[item.tower.towerType, item.tower.section].filter(Boolean).join(" · ") || "—"}</span>
                  </span>
                </button>
              </td>
              {activities.map((definition) => (
                <td key={definition.key} className="px-3 py-3 text-center">
                  {definition.measure === "span" && item.last ? (
                    <span className="text-xs text-muted-foreground">—</span>
                  ) : (
                    <CorridorPill
                      look={item.looks[definition.key]}
                      doneText={
                        definition.measure === "span"
                          ? item.tower.spanToNextM
                            ? `${item.tower.spanToNextM} m`
                            : "Strung"
                          : DONE_WORD[definition.key] ?? "Done"
                      }
                    />
                  )}
                </td>
              ))}
              <td className="px-4 py-3 text-right">
                <span className={cn("rounded-full border px-2.5 py-1 text-[11px] font-semibold", item.stage.badge)}>{item.stage.label}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ── Inspector drawer ───────────────────────────────────────────────────────────────────────── */

function Inspector({
  item,
  items,
  activities,
  spanActivities,
  numberOf,
  onOpen,
  onClose,
}: {
  item: LineItem | null;
  items: LineItem[];
  activities: TowerActivityDefinition[];
  spanActivities: TowerActivityDefinition[];
  numberOf: (key: string) => number;
  onOpen: (towerId: string) => void;
  onClose: () => void;
}) {
  const { mappingId, project, settings, actor, permissions, reload } = useTowerProgress();
  const { toast } = useToast();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ activity: TowerActivity; status?: TowerActivityStatus } | null>(null);

  const record = async (definition: TowerActivityDefinition, toStatus: TowerActivityStatus) => {
    if (!item || !project || !actor) return;
    const tower = item.tower;
    const fromStatus = tower.activities[definition.key]?.status ?? "Not Started";
    const completing = isActivityComplete(toStatus);
    const input = {
      activity: definition.key,
      fromStatus,
      toStatus,
      progressDate: todayKey(),
      remarks: "",
      reason: "",
      quantityM: definition.measure === "span" && completing ? tower.spanToNextM : undefined,
      gps: null,
      photoKinds: [],
      customFields: tower.activities[definition.key]?.customFields,
    };
    // Anything more to give — photographs, GPS, remarks, a reason, a length, a field — goes through
    // the progress dialog, on the status chosen here.
    const check = validateTowerProgressUpdate(input, { tower, settings });
    if (check.errors.length || check.evidenceShortfall) {
      setDialog({ activity: definition.key, status: toStatus });
      return;
    }
    setBusyKey(definition.key);
    try {
      const result = await recordTowerProgressUpdate(
        project,
        { ...input, tower, photos: [], evidenceShortfall: false, customFields: undefined },
        settings,
        actor,
      );
      toast({
        title: `${towerLabel(tower)}: ${definition.label} → ${toStatus}`,
        description: [result.verificationState === "Pending" ? "Waiting for verification." : "", ...check.warnings].filter(Boolean).join(" ") || undefined,
      });
      await reload();
    } catch (error) {
      console.error("Failed to record progress from the pictorial view:", error);
      toast({ title: "Not saved", description: "The progress could not be recorded. Try again.", variant: "destructive" });
    } finally {
      setBusyKey(null);
    }
  };

  const index = item ? items.findIndex((entry) => entry.tower.id === item.tower.id) : -1;
  const previous = index > 0 ? items[index - 1] : undefined;
  const next = index >= 0 ? items[index + 1] : undefined;

  // A render function, not a component: a component made inside this one would remount every render.
  const activityRow = (definition: TowerActivityDefinition) => {
    if (!item) return null;
    const status = item.tower.activities[definition.key]?.status ?? "Not Started";
    const look = item.looks[definition.key];
    const allowed = nextActivityStatuses(status, definition.recording);
    const tone = toneOf(definition.key);
    const busy = busyKey === definition.key;
    const canRecord = permissions.updateProgress && Boolean(project && actor);
    const stepButton = (target: TowerActivityStatus, label: string, active: boolean, activeClass: string) => (
      <button
        key={target}
        type="button"
        disabled={!canRecord || busy || active || !allowed.includes(target)}
        onClick={() => void record(definition, target)}
        className={cn(
          "rounded-lg border px-2 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed",
          active ? activeClass : "border-border bg-card text-muted-foreground hover:bg-muted disabled:opacity-50",
        )}
      >
        {label}
      </button>
    );
    return (
      <div key={definition.key} className="rounded-xl border border-border/60 bg-card p-3.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className={cn("keep-light flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-bold text-white", tone.badge)}>
              {numberOf(definition.key)}
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-bold">{definition.label}</div>
              <div className="truncate text-[11px] text-muted-foreground">
                {definition.measure === "span" ? "Per span" : "Per tower"} · {TOWER_RECORDING_MODE_LABELS[definition.recording].label}
              </div>
            </div>
          </div>
          {busy ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : <CorridorPill look={look} doneText={status} />}
        </div>
        {definition.recording === "completeOnly" ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {isActivityComplete(status) ? (
              <>
                {stepButton("Not Started", "Undo", false, "")}
                <span className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white">✓ Completed</span>
              </>
            ) : (
              stepButton("Completed", "Mark completed", false, "")
            )}
          </div>
        ) : definition.recording === "startComplete" ? (
          <div className="grid grid-cols-3 gap-1.5">
            {stepButton("Not Started", "Not started", status === "Not Started", "border-slate-700 bg-slate-700 text-white")}
            {stepButton("In Progress", "Started", status === "In Progress", "border-amber-500 bg-amber-500 text-white")}
            {stepButton("Completed", "Completed", isActivityComplete(status), "border-emerald-600 bg-emerald-600 text-white")}
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {allowed.length ? (
              allowed.map((target) => stepButton(target, target, false, ""))
            ) : (
              <span className="text-xs text-muted-foreground">No step from {status}.</span>
            )}
          </div>
        )}
        {canRecord ? (
          <div className="mt-2 text-right">
            <button
              type="button"
              className="text-[11px] font-semibold text-violet-700 underline-offset-2 hover:underline"
              onClick={() => setDialog({ activity: definition.key })}
            >
              With photos, remarks or another date…
            </button>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <>
      <Sheet open={Boolean(item)} onOpenChange={(open) => !open && onClose()}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          {item ? (
            <>
              <SheetHeader className="border-b border-border/60 bg-muted/40 px-5 py-4 text-left">
                <div className="flex items-center gap-3 pr-6">
                  <span className="keep-light flex h-10 min-w-10 shrink-0 items-center justify-center rounded-xl bg-violet-600 px-1.5 text-sm font-bold text-white">
                    {item.tower.locationNo ?? item.tower.towerNo}
                  </span>
                  <div className="min-w-0">
                    <SheetTitle className="truncate text-base">{towerLabel(item.tower)}</SheetTitle>
                    <SheetDescription className="truncate text-xs">
                      {[item.tower.towerType, item.tower.section, item.tower.location].filter(Boolean).join(" · ") || "Tower progress"}
                    </SheetDescription>
                  </div>
                </div>
              </SheetHeader>

              <div className="flex-1 space-y-4 overflow-y-auto p-5">
                <div className="flex items-center justify-around rounded-2xl border border-border/60 bg-muted/40 p-4">
                  <div className="text-center">
                    <TowerSvg item={item} />
                    <span className="text-[11px] font-semibold text-muted-foreground">Tower</span>
                  </div>
                  {!item.last && item.next ? (
                    <div className="text-center">
                      <SpanConnector item={item} spanActivities={spanActivities} />
                      <span className="text-[11px] font-semibold text-muted-foreground">Span to {item.next.locationNo ? `Loc ${item.next.locationNo}` : item.next.towerNo}</span>
                    </div>
                  ) : (
                    <span className="max-w-[140px] text-center text-xs text-muted-foreground">End of the line — no span onward</span>
                  )}
                </div>

                {activities
                  .filter((definition) => definition.measure === "tower")
                  .map((definition) => activityRow(definition))}

                {!item.last && item.next && spanActivities.length ? (
                  <div className="space-y-2.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-violet-700">
                      Span {item.tower.locationNo ? `Loc ${item.tower.locationNo}` : item.tower.towerNo} →{" "}
                      {item.next.locationNo ? `Loc ${item.next.locationNo}` : item.next.towerNo}
                      {item.tower.spanToNextM ? ` · ${item.tower.spanToNextM} m` : ""}
                    </div>
                    {spanActivities.map((definition) => activityRow(definition))}
                  </div>
                ) : null}

                <div className="text-center">
                  <Link className="text-xs font-semibold text-violet-700 hover:underline" href={towerProgressHref(mappingId, `towers/${item.tower.id}`)}>
                    Open the tower page
                  </Link>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-muted/40 px-5 py-3.5">
                <Button variant="outline" size="sm" disabled={!previous} onClick={() => previous && onOpen(previous.tower.id)}>
                  ← Previous
                </Button>
                <span className="rounded-md border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-700">
                  {item.pct}% complete
                </span>
                <Button variant="outline" size="sm" disabled={!next} onClick={() => next && onOpen(next.tower.id)}>
                  Next →
                </Button>
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      <ProgressUpdateDialog
        tower={dialog && item ? item.tower : null}
        activity={dialog?.activity ?? activities[0]?.key ?? "survey"}
        initialStatus={dialog?.status}
        open={Boolean(dialog && item)}
        onOpenChange={(open) => !open && setDialog(null)}
      />
    </>
  );
}
