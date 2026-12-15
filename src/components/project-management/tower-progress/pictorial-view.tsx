"use client";

/**
 * The dashboard's Pictorial tab — every tower on one page, in line order, drawn as what stands on the
 * ground. Rebuilt from the user's revised mock-up (`transmission_line_tower_progress_pictorial_dashboard
 * (1).html`, 2026-12-04) on top of the first one (2026-12-02):
 *
 *   - a warm control strip (controls only — no facts chips): a timeline replay (the line as it stood at the end of
 *     any past week, from the update register), bulk select, and an Excel export of the snapshot;
 *   - a KPI card per activity in its own colour, and a holds card;
 *   - stage filters for the work fronts (ready for erection, ready for stringing, on hold), a
 *     suspension / tension type filter, search, and the colour legend;
 *   - the line as one run in line order (not split into stringing sections — the user, 2026-12-04),
 *     in a screen-high frame with a full-screen button: the towers keep their size, wrap into rows
 *     and scroll up and down inside the frame, never sideways and never shrunk to fit; a tower
 *     opens its inspector in a dialog (the user, 2026-12-04: not beside the line), and bulk mode's
 *     "Mark done…" opens the bulk panel in a dialog too.
 *
 * The corridor table and the route map, asked for before (2026-12-02), stay as views 3 and 4.
 * Pieces: pictorial-controls / -kpis / -stage / -drawings / -inspector, the shared vocabulary in
 * pictorial-shared.ts, and the line model in project-management-tower-pictorial.ts.
 */

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCheck, LayoutGrid, MapPin, Maximize2, Minimize2, Rows3, Search, UtilityPole } from "lucide-react";
import {
  TOWER_ACTIVITY_LIST,
  isActivityComplete,
  towerFieldSetting,
  towerLabel,
  type TowerActivityDefinition,
} from "@/lib/project-management-tower-progress";
import {
  buildPictorialLine,
  pictorialSnapshotRows,
  replaySpanStatuses,
  replayStatuses,
  replayWeeks,
  type PictorialSpanView,
  type PictorialTower,
} from "@/lib/project-management-tower-pictorial";
import { buildTowerRouteMap } from "@/lib/project-management-tower-map";
import { exportRowsToExcel } from "@/lib/report-excel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { useTowerProgress } from "./tower-progress-provider";
import {
  activityColours,
  lookOf,
  type Look,
  type PictorialViewKey,
  type StageFilterKey,
  type TypeFilterKey,
} from "./pictorial-shared";
import { PictorialControls, ReplayNotice } from "./pictorial-controls";
import { PictorialKpis } from "./pictorial-kpis";
import { PictorialMatrix, PictorialSchematic } from "./pictorial-stage";
import { PictorialBulkPanel, PictorialInspector } from "./pictorial-inspector";
import { RouteMapLegend, TowerRouteMapSvg } from "./route-map-svg";

const VIEWS: Array<{ key: PictorialViewKey; label: string; icon: typeof LayoutGrid }> = [
  { key: "schematic", label: "Line schematic", icon: UtilityPole },
  { key: "matrix", label: "Compact matrix", icon: LayoutGrid },
  { key: "corridor", label: "Corridor table", icon: Rows3 },
  { key: "map", label: "Route map", icon: MapPin },
];

const STAGE_FILTERS: Array<{ key: StageFilterKey; label: string }> = [
  { key: "all", label: "All towers" },
  { key: "readyErection", label: "Ready for erection" },
  { key: "readyStringing", label: "Ready for stringing" },
  { key: "hold", label: "On hold / blocked" },
];

const TYPE_FILTERS: Array<{ key: TypeFilterKey; label: string }> = [
  { key: "all", label: "All types" },
  { key: "suspension", label: "Suspension (A/B)" },
  { key: "tension", label: "Tension (C/D)" },
];

const matchesStage = (item: PictorialTower, filter: StageFilterKey) =>
  filter === "all" ||
  (filter === "readyErection" && item.readyForErection) ||
  (filter === "readyStringing" && item.readyForStringing) ||
  (filter === "hold" && item.holds.length > 0);

const matchesType = (item: PictorialTower, filter: TypeFilterKey) =>
  filter === "all" || (item.category ?? item.drawAs) === filter;

/**
 * The line's frame: as high as the screen below the app header (the user, 2026-12-04: "make a full
 * page frame for it"), so the page never grows with the line — the towers scroll inside it instead
 * ("this towers can be scrollable inside of that frame"; shrinking them to fit was turned down).
 */
const FRAME_HEIGHT = "h-[calc(100dvh-7.5rem)] min-h-[24rem] md:h-[calc(100dvh-5rem)]";

/* ── The tab ────────────────────────────────────────────────────────────────────────────────── */

export function TowerPictorialView() {
  const { towers, updates, settings, project, permissions } = useTowerProgress();
  const { toast } = useToast();

  const [view, setView] = useState<PictorialViewKey>("schematic");
  const [stageFilter, setStageFilter] = useState<StageFilterKey>("all");
  const [typeFilter, setTypeFilter] = useState<TypeFilterKey>("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** The inspector opens in a dialog, not beside the line (the user, 2026-12-04). */
  const [inspectorOpen, setInspectorOpen] = useState(false);
  /** Bulk mode's "Mark done" panel, in a dialog too. */
  const [bulkDialogOpen, setBulkDialogOpen] = useState(false);
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkIds, setBulkIds] = useState<ReadonlySet<string>>(() => new Set());
  /** null follows the live week, whatever the week list grows to. */
  const [weekIndex, setWeekIndex] = useState<number | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  /** The line's frame covering the whole screen. */
  const [fullScreen, setFullScreen] = useState(false);
  const fullScreenButtonRef = useRef<HTMLButtonElement>(null);
  /** Set when the frame moves in or out of full screen, so its toggle gets the focus back. */
  const frameMoved = useRef(false);
  const toggleFullScreen = () => {
    frameMoved.current = true;
    setFullScreen((current) => !current);
  };

  // The frame re-mounts as it moves in or out of full screen: hand the toggle its focus back.
  useEffect(() => {
    if (!frameMoved.current) return;
    frameMoved.current = false;
    fullScreenButtonRef.current?.focus();
  }, [fullScreen]);

  // In full screen the page behind stays put, and Esc leaves — unless a dialog is open (Esc closes it first).
  useEffect(() => {
    if (!fullScreen) return;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || inspectorOpen || bulkDialogOpen) return;
      frameMoved.current = true;
      setFullScreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      root.style.overflow = overflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [fullScreen, inspectorOpen, bulkDialogOpen]);

  // The project's own activities, refilled in place when its settings load.
  const activities = useMemo<TowerActivityDefinition[]>(() => [...TOWER_ACTIVITY_LIST], [settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const colours = useMemo(() => activityColours(settings), [settings]);
  const numberOf = (key: string) => settings.activities.findIndex((entry) => entry.key === key) + 1;

  const weeks = useMemo(() => replayWeeks(updates, new Date()), [updates]);
  const currentIndex = Math.min(Math.max(weekIndex ?? weeks.length - 1, 0), Math.max(weeks.length - 1, 0));
  const week = weeks[currentIndex];
  const isLive = !week || week.live;

  const statusesOf = useMemo(
    () => (isLive || !week ? undefined : replayStatuses(updates, activities, week.end)),
    [isLive, week, updates, activities],
  );
  // Each span's own, branches included (2026-12-15).
  const spanStatusesOf = useMemo(
    () => (isLive || !week ? undefined : replaySpanStatuses(updates, activities, week.end)),
    [isLive, week, updates, activities],
  );
  const line = useMemo(
    () => buildPictorialLine(towers, { activities, statusesOf, spanStatusesOf }),
    [towers, activities, statusesOf, spanStatusesOf],
  );
  const items = line.items;

  const term = search.trim().toLowerCase();
  const matchesSearch = (item: PictorialTower) =>
    !term ||
    [item.tower.locationNo, item.tower.towerNo, item.tower.towerType, item.tower.section, item.tower.contractor]
      .filter(Boolean)
      .some((text) => String(text).toLowerCase().includes(term));
  const typed = items.filter((item) => matchesType(item, typeFilter) && matchesSearch(item));
  const shown = typed.filter((item) => matchesStage(item, stageFilter));
  const stageCount = (key: StageFilterKey) => typed.filter((item) => matchesStage(item, key)).length;

  const selected = selectedId ? items.find((item) => item.tower.id === selectedId) ?? null : null;
  const canBulk = permissions.updateProgress;

  const onTowerClick = (towerId: string) => {
    if (bulkMode) {
      setBulkIds((current) => {
        const next = new Set(current);
        if (next.has(towerId)) next.delete(towerId);
        else next.add(towerId);
        return next;
      });
      return;
    }
    setSelectedId(towerId);
    setInspectorOpen(true);
  };
  const tick = (towerIds: string[]) =>
    setBulkIds((current) => new Set([...current, ...towerIds]));
  const toggleBulk = () => {
    setBulkMode((current) => !current);
    setBulkIds(new Set());
    setBulkDialogOpen(false);
  };

  const clearFilters = () => {
    setStageFilter("all");
    setTypeFilter("all");
    setSearch("");
  };

  const exportSnapshot = async () => {
    setIsExporting(true);
    try {
      const today = new Date();
      const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
      const asOf = isLive || !week ? todayKey : week.end;
      const name = (project?.projectName || "line").replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-|-$/g, "");
      await exportRowsToExcel(`Tower pictorial ${asOf}`, pictorialSnapshotRows(items, activities), {
        filename: `tower-pictorial-${name}-${asOf}.xlsx`,
        sheetName: "Pictorial",
      });
    } catch (error) {
      console.error("Failed to export the pictorial snapshot:", error);
      toast({ title: "Export failed", description: "The snapshot could not be downloaded. Try again.", variant: "destructive" });
    } finally {
      setIsExporting(false);
    }
  };

  const inspector = (
    <PictorialInspector
      item={selected}
      allItems={items}
      activities={activities}
      colours={colours}
      readOnly={!isLive}
      replayLabel={week?.label}
      onSelect={setSelectedId}
      inDialog
    />
  );
  const bulkPanel = (
    <PictorialBulkPanel
      allItems={items}
      activities={activities}
      colours={colours}
      bulkIds={bulkIds}
      readOnly={!isLive}
      replayLabel={week?.label}
      onRemove={(towerId) =>
        setBulkIds((current) => {
          const next = new Set(current);
          next.delete(towerId);
          return next;
        })
      }
      onClear={() => setBulkIds(new Set())}
      onExit={toggleBulk}
      inDialog
    />
  );

  const stageProps = {
    items: shown,
    allItems: items,
    activities,
    colours,
    selectedId: bulkMode ? null : selectedId,
    bulkMode,
    bulkIds,
    onTowerClick,
  };
  const countText =
    shown.length === items.length
      ? `${items.length} ${items.length === 1 ? "tower" : "towers"} in line order`
      : `${shown.length} of ${items.length} towers shown`;

  // The line in its frame: a header (views, full screen) and the bulk banner stay put over a body that
  // scrolls up and down inside the frame — the towers at full size, wrapped, never a sideways strip.
  const stage = (
    <section
      className={cn(
        "flex min-w-0 flex-col overflow-hidden border-border/60 bg-card shadow-sm",
        fullScreen ? "fixed inset-0 z-50" : cn(FRAME_HEIGHT, "rounded-2xl border"),
      )}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/60 bg-muted/40 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="keep-light flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-orange-100 text-orange-700" aria-hidden="true">
            <UtilityPole className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-bold">The line, tower by tower</h2>
            <p className="text-[11px] text-muted-foreground">
              {countText}
              {!isLive && week ? ` · as it stood in the week of ${week.label}` : ""}
              {view === "schematic" ? " · click a tower or span" : " · click a tower"}
            </p>
          </div>
        </div>
        <div className="flex min-w-0 max-w-full items-center gap-2">
          <div className="inline-flex min-w-0 max-w-full overflow-x-auto rounded-xl border border-border/60 bg-muted p-1" role="tablist" aria-label="Pictorial view">
            {VIEWS.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={view === key}
                onClick={() => setView(key)}
                className={cn(
                  "flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition",
                  view === key ? "bg-card text-violet-700 shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
          <Button
            ref={fullScreenButtonRef}
            type="button"
            variant="outline"
            size="icon"
            className="h-9 w-9 shrink-0"
            onClick={toggleFullScreen}
            aria-pressed={fullScreen}
            aria-label={fullScreen ? "Leave full screen" : "Full screen"}
            title={fullScreen ? "Leave full screen (Esc)" : "Full screen"}
          >
            {fullScreen ? <Minimize2 className="h-4 w-4" aria-hidden="true" /> : <Maximize2 className="h-4 w-4" aria-hidden="true" />}
          </Button>
        </div>
      </div>

      {bulkMode ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-violet-200 bg-violet-50 px-4 py-2.5 text-xs text-violet-900">
          <span className="flex items-center gap-2">
            <span className="keep-light rounded bg-violet-700 px-2 py-0.5 text-[10px] font-bold text-white">BULK</span>
            Tap towers to tick them, or tick all shown. {bulkIds.size} ticked.
          </span>
          <span className="flex flex-wrap items-center gap-3">
            <button type="button" className="font-semibold text-violet-700 hover:underline" onClick={() => tick(shown.map((item) => item.tower.id))}>
              Tick all shown
            </button>
            <button type="button" className="font-semibold text-muted-foreground hover:underline" onClick={() => setBulkIds(new Set())}>
              Clear
            </button>
            <Button
              type="button"
              size="sm"
              className="h-7 bg-violet-700 px-2.5 text-[11px] text-white hover:bg-violet-800"
              disabled={bulkIds.size === 0}
              onClick={() => setBulkDialogOpen(true)}
            >
              <CheckCheck className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              Mark done…
            </Button>
          </span>
        </div>
      ) : null}

      {shown.length === 0 ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-10 text-center">
          <p className="text-sm font-semibold">No tower matches the filters.</p>
          <p className="mt-1 text-xs text-muted-foreground">Reset the work front, the tower type or the search.</p>
          <Button className="mt-3" size="sm" onClick={clearFilters}>
            Reset filters
          </Button>
        </div>
      ) : view === "schematic" || view === "matrix" ? (
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-3 sm:p-4">
          {view === "schematic" ? <PictorialSchematic {...stageProps} /> : <PictorialMatrix {...stageProps} />}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          {view === "map" ? (
            <RouteMapView items={items} lit={new Set(shown.map((item) => item.tower.id))} selectedId={selectedId} onOpen={onTowerClick} />
          ) : (
            <Corridor
              items={shown}
              branching={items.some((item) => item.bay || item.spans.length > 1)}
              activities={activities}
              numberOf={numberOf}
              onOpen={onTowerClick}
            />
          )}
        </div>
      )}
    </section>
  );

  return (
    <div className="min-w-0 space-y-4">
      <PictorialControls
        weeks={weeks}
        weekIndex={currentIndex}
        onWeekChange={(index) => setWeekIndex(index >= weeks.length - 1 ? null : index)}
        bulkMode={bulkMode}
        canBulk={canBulk}
        onToggleBulk={toggleBulk}
        onExport={() => void exportSnapshot()}
        isExporting={isExporting}
      />

      {!isLive && week ? <ReplayNotice week={week} onLive={() => setWeekIndex(null)} /> : null}

      <PictorialKpis
        items={items}
        activities={activities}
        colours={colours}
        numberOf={numberOf}
        onShowHolds={() => setStageFilter("hold")}
      />

      {/* Filters, search and the colour legend */}
      <section className="min-w-0 space-y-3 rounded-2xl border border-border/60 bg-card p-3.5 shadow-sm sm:p-4">
        <div className="flex flex-col justify-between gap-3 xl:flex-row xl:items-center">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by work front">
            {STAGE_FILTERS.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                aria-pressed={stageFilter === key}
                onClick={() => setStageFilter(key)}
                className={cn(
                  "rounded-lg px-2.5 py-1.5 text-xs font-semibold transition",
                  key === "hold"
                    ? stageFilter === key
                      ? "bg-red-600 text-white"
                      : "border border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                    : stageFilter === key
                      ? "bg-violet-600 text-white"
                      : "bg-muted text-muted-foreground hover:text-foreground",
                )}
              >
                {label} ({stageCount(key)})
              </button>
            ))}
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="inline-flex max-w-full overflow-x-auto rounded-lg border border-border/60 bg-muted p-0.5" role="group" aria-label="Filter by tower type">
              {TYPE_FILTERS.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={typeFilter === key}
                  onClick={() => setTypeFilter(key)}
                  className={cn(
                    "shrink-0 rounded-md px-2.5 py-1 text-xs font-semibold transition",
                    typeFilter === key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="relative block min-w-0 flex-1 sm:w-52 sm:flex-none">
              <span className="sr-only">Find a tower</span>
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Loc, tower no, type or contractor"
                className="h-8 pl-8 text-xs"
              />
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border/60 pt-2.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5">
            <span className="font-semibold text-muted-foreground">Activity colours:</span>
            {activities.map((definition) => (
              <span key={definition.key} className="inline-flex items-center gap-1.5 font-medium">
                <span
                  className={cn("inline-block", definition.measure === "span" ? "h-1 w-4 rounded" : "h-3 w-3 rounded-sm")}
                  style={{ backgroundColor: colours[definition.key] }}
                  aria-hidden="true"
                />
                {numberOf(definition.key)}. {definition.label}
              </span>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
            <span>Slim = suspension (A/B) · Wide = tension (C/D) and the line&apos;s ends</span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-amber-500" aria-hidden="true" /> Started
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-red-600" aria-hidden="true" /> On hold
            </span>
          </div>
        </div>
      </section>

      {/* In full screen the frame covers the screen, and a placeholder of its size keeps the page's place. */}
      {fullScreen ? (
        <>
          <div className={cn(FRAME_HEIGHT, "rounded-2xl border border-dashed border-border/60")} aria-hidden="true" />
          {createPortal(stage, document.body)}
        </>
      ) : (
        stage
      )}

      {/* A tower opens in a dialog over the line, not in a panel beside it (the user, 2026-12-04). */}
      {/* Wide rather than tall (the user, 2026-12-04): the inspector lays its activities two across. */}
      <Dialog open={inspectorOpen && Boolean(selected) && !bulkMode} onOpenChange={setInspectorOpen}>
        <DialogContent
          size="xl"
          windowControls
          windowTitle={selected ? towerLabel(selected.tower) : "Tower"}
          className="gap-0 p-0"
        >
          <DialogHeader className="sr-only">
            <DialogTitle>{selected ? towerLabel(selected.tower) : "Tower"}</DialogTitle>
            <DialogDescription>The tower&apos;s activities, its span and its last update.</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto">{inspector}</div>
        </DialogContent>
      </Dialog>

      <Dialog open={bulkMode && bulkDialogOpen} onOpenChange={setBulkDialogOpen}>
        <DialogContent size="md" windowControls windowTitle="Mark done" className="gap-0 p-0">
          <DialogHeader className="sr-only">
            <DialogTitle>Mark done across the ticked towers</DialogTitle>
            <DialogDescription>Records an activity as completed on every ticked tower that needs nothing more.</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto">{bulkPanel}</div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ── 3 · Corridor table ─────────────────────────────────────────────────────────────────────── */

const PILL_STYLE: Record<Look, string> = {
  done: "border-emerald-200 bg-emerald-50 text-emerald-700",
  active: "border-amber-200 bg-amber-50 text-amber-700",
  hold: "border-rose-200 bg-rose-50 text-rose-700",
  todo: "border-transparent bg-muted text-muted-foreground",
};

const DONE_WORD: Record<string, string> = { survey: "Surveyed", row: "Cleared", foundation: "Cast", erection: "Erected" };

function CorridorPill({ look, doneText }: { look: Look; doneText: string }) {
  const text = look === "done" ? `✓ ${doneText}` : look === "active" ? "● Started" : look === "hold" ? "! On hold" : "Pending";
  return (
    <span className={cn("inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold", PILL_STYLE[look])}>
      {text}
    </span>
  );
}

/**
 * Where a row stands, in a few words: a hold first, else the furthest of `own` done. A tower's row
 * reads its own work and its main span; a branch span's row (15 → 17), that span's.
 */
function stageWord(
  statuses: PictorialTower["statuses"],
  own: readonly TowerActivityDefinition[],
  held: boolean,
): string {
  if (held) return "On hold";
  const complete = (definition: TowerActivityDefinition) => isActivityComplete(statuses[definition.key] ?? "Not Started");
  if (own.length && own.every(complete)) return "Complete";
  const done = [...own].reverse().find(complete);
  if (done) return `${done.label} done`;
  return own.some((definition) => lookOf(statuses[definition.key]) === "active") ? "Started" : "Pending";
}

/** A span's length as a done span pill says it, else "Strung". */
const strungText = (view: PictorialSpanView | undefined) =>
  view?.span.lengthM && view.span.lengthM > 0 ? `${view.span.lengthM} m` : "Strung";

function Corridor({
  items,
  branching,
  activities,
  numberOf,
  onOpen,
}: {
  items: PictorialTower[];
  /** The line forks or ends on a bay: a "Span to" column, and a row for every further span. */
  branching: boolean;
  activities: TowerActivityDefinition[];
  numberOf: (key: string) => number;
  onOpen: (towerId: string) => void;
}) {
  // One value per column — Location No, Tower No, type and section side by side, not stacked in one
  // cell (the user, 2026-12-05: "keep it complete column format", "overall remove this"); each
  // follows Field control, as on the register.
  const { settings } = useTowerProgress();
  const field = (key: string) => towerFieldSetting(settings.fieldControl, "tower", key);
  const showLocationNo = field("locationNo").visible;
  const typeField = field("towerType");
  const sectionField = field("section");
  return (
    // The frame's body scrolls it — both ways on a phone, which the table is wider than — under a
    // header row that stays put (opaque, so rows pass beneath it).
    <div className="min-w-0">
      <table className="w-full min-w-[900px] border-collapse text-left">
        <thead className="sticky top-0 z-10">
          <tr className="border-b border-border/60 bg-muted text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {showLocationNo ? <th className="whitespace-nowrap py-3 pl-4 pr-3">Loc No</th> : null}
            <th className={cn("whitespace-nowrap py-3 pr-3", showLocationNo ? "pl-3" : "pl-4")}>
              {field("towerNo").label}
            </th>
            {typeField.visible ? <th className="whitespace-nowrap px-3 py-3">{typeField.label}</th> : null}
            {sectionField.visible ? <th className="whitespace-nowrap px-3 py-3">{sectionField.label}</th> : null}
            {branching ? <th className="whitespace-nowrap px-3 py-3">Span to</th> : null}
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
          {items.map((item) => {
            const main = item.spans[0];
            // The tower's row: its own work, and its main span (none for a bay or a line's end).
            const towerOwn = item.bay ? [] : activities.filter((definition) => definition.measure === "tower" || main);
            const spanActivities = activities.filter((definition) => definition.measure === "span");
            return (
            <Fragment key={item.tower.id}>
            <tr
              onClick={() => onOpen(item.tower.id)}
              className="cursor-pointer border-b border-border/60 transition last:border-none hover:bg-violet-50/40"
            >
              {showLocationNo ? (
                <td className="py-3 pl-4 pr-3">
                  {item.tower.locationNo ? (
                    <span className="keep-light inline-flex h-8 min-w-8 items-center justify-center rounded-lg bg-slate-900 px-1.5 text-xs font-bold text-white">
                      {item.tower.locationNo}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </td>
              ) : null}
              <td className={cn("whitespace-nowrap py-3 pr-3", showLocationNo ? "pl-3" : "pl-4")}>
                {/* The row opens the tower on a click; the button is the way in from the keyboard. */}
                <button
                  type="button"
                  className="text-left text-xs font-bold hover:underline"
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpen(item.tower.id);
                  }}
                >
                  {item.tower.towerNo}
                </button>
              </td>
              {typeField.visible ? (
                <td className="whitespace-nowrap px-3 py-3 text-xs">{item.tower.towerType || "—"}</td>
              ) : null}
              {sectionField.visible ? (
                <td className="px-3 py-3 text-xs">
                  <span className="block max-w-40 truncate" title={item.tower.section || undefined}>
                    {item.tower.section || "—"}
                  </span>
                </td>
              ) : null}
              {branching ? (
                <td className="whitespace-nowrap px-3 py-3 text-xs">{main ? main.span.to.towerNo : "—"}</td>
              ) : null}
              {activities.map((definition) => (
                <td key={definition.key} className="px-3 py-3 text-center">
                  {item.bay || (definition.measure === "span" && !main) ? (
                    <span
                      className="text-xs text-muted-foreground"
                      title={item.bay ? "A bay: strings end here, no tower work" : "No span from this tower"}
                    >
                      —
                    </span>
                  ) : (
                    <CorridorPill
                      look={lookOf(item.statuses[definition.key])}
                      doneText={definition.measure === "span" ? strungText(main) : DONE_WORD[definition.key] ?? "Done"}
                    />
                  )}
                </td>
              ))}
              <td className="px-4 py-3 text-right text-xs font-semibold">
                {item.bay
                  ? "Bay"
                  : stageWord(item.statuses, towerOwn, item.holds.some((hold) => !hold.spanTo))}
              </td>
            </tr>
            {/* Each further span of a tower stringing to several, right under it: 15 → 17. */}
            {item.spans.slice(1).map((view) => (
              <tr
                key={view.span.id}
                onClick={() => onOpen(item.tower.id)}
                className="cursor-pointer border-b border-border/60 bg-muted/20 transition last:border-none hover:bg-violet-50/40"
              >
                {showLocationNo ? (
                  <td className="py-3 pl-4 pr-3 text-xs text-muted-foreground">{item.tower.locationNo || "—"}</td>
                ) : null}
                <td className={cn("whitespace-nowrap py-3 pr-3", showLocationNo ? "pl-3" : "pl-4")}>
                  <button
                    type="button"
                    className="text-left text-xs font-semibold text-muted-foreground hover:underline"
                    aria-label={`Span ${item.tower.towerNo} to ${view.span.to.towerNo}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpen(item.tower.id);
                    }}
                  >
                    {item.tower.towerNo}
                  </button>
                </td>
                {typeField.visible ? <td className="px-3 py-3" /> : null}
                {sectionField.visible ? <td className="px-3 py-3" /> : null}
                <td className="whitespace-nowrap px-3 py-3 text-xs font-semibold text-violet-700">{view.span.to.towerNo}</td>
                {activities.map((definition) => (
                  <td key={definition.key} className="px-3 py-3 text-center">
                    {definition.measure === "span" ? (
                      <CorridorPill look={lookOf(view.statuses[definition.key])} doneText={strungText(view)} />
                    ) : null}
                  </td>
                ))}
                <td className="px-4 py-3 text-right text-xs font-semibold">
                  {stageWord(
                    view.statuses,
                    spanActivities,
                    item.holds.some((hold) => hold.spanTo?.id === view.span.to.id),
                  )}
                </td>
              </tr>
            ))}
            </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ── 4 · Route map ──────────────────────────────────────────────────────────────────────────── */

/**
 * The towers on their recorded coordinates (route-map-svg.tsx, shared with the Map report), at the
 * snapshot: a replayed week redraws the masts and wires as they stood then. The whole line is always
 * drawn; the filters and search dim the towers they leave out.
 */
function RouteMapView({
  items,
  lit,
  selectedId,
  onOpen,
}: {
  items: PictorialTower[];
  lit: ReadonlySet<string>;
  selectedId: string | null;
  onOpen: (towerId: string) => void;
}) {
  const { settings } = useTowerProgress();
  const map = useMemo(
    () =>
      buildTowerRouteMap(
        items.map((item) => ({
          ...item.tower,
          activities: Object.fromEntries(
            Object.entries(item.tower.activities).map(([key, state]) => [
              key,
              { ...state, status: item.statuses[key as keyof typeof item.statuses] ?? state.status },
            ]),
          ) as typeof item.tower.activities,
        })),
        settings,
      ),
    [items, settings],
  );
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
