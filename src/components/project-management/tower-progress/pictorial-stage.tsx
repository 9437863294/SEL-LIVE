"use client";

/**
 * The Pictorial tab's two drawn views, from the user's revised mock-up
 * (`transmission_line_tower_progress_pictorial_dashboard (1).html`, 2026-12-04):
 *
 *   - **Line pictorial schematic** — the line in stringing sections, one tension tower to the next
 *     (the boundary tower closes one section and opens the next, as the mock-up draws it), every
 *     tower drawn as it stands and every span as it is strung.
 *   - **Compact matrix grid** — the bird's-eye overview: a small card per tower with an activity
 *     strip, for scanning a long line at once.
 *
 * Both only draw: the caller filters, selects, ticks in bulk mode and shows the empty state.
 */

import { Check } from "lucide-react";
import { towerLabel, type ProjectTower, type TowerActivityDefinition } from "@/lib/project-management-tower-progress";
import {
  formatChainage,
  type PictorialSection,
  type PictorialTower,
} from "@/lib/project-management-tower-pictorial";
import { cn } from "@/lib/utils";
import { ActivitySwatches, PictorialSpan, PictorialTowerSvg, lookChipStyle } from "./pictorial-drawings";
import {
  LOOK_WORD,
  TODO_FILL,
  lookHex,
  lookOf,
  tagOf,
  type PictorialStageProps,
} from "./pictorial-shared";

/* ── Shared bits ────────────────────────────────────────────────────────────────────────────── */

/** "Loc 12", or the tower number when the tower has no Location No. */
const shortName = (tower: Pick<ProjectTower, "locationNo" | "towerNo">) =>
  tower.locationNo ? `Loc ${tower.locationNo}` : tower.towerNo;

const metres = (value: number) =>
  value >= 1000 ? `${(value / 1000).toLocaleString("en-IN", { maximumFractionDigits: 2 })} km` : `${value} m`;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** The reasons a tower is held, for a title and a screen reader. */
const holdText = (item: PictorialTower, activities: readonly TowerActivityDefinition[]) =>
  item.holds
    .map((hold) => {
      const label = activities.find((definition) => definition.key === hold.activity)?.label ?? hold.activity;
      return `${label} ${hold.status.toLowerCase()}${hold.reason ? `: ${hold.reason}` : ""}`;
    })
    .join("; ");

/** What a tower card or matrix card says to a screen reader. */
const towerAria = (item: PictorialTower, activities: readonly TowerActivityDefinition[]) => {
  const towerActivities = activities.filter((definition) => definition.measure === "tower");
  const parts = [
    towerLabel(item.tower),
    item.tower.towerType ? `type ${item.tower.towerType}` : "",
    item.drawAs === "tension" ? "tension tower" : "suspension tower",
    item.chainageM !== null ? `chainage ${formatChainage(item.chainageM)}` : "",
    towerActivities
      .map((definition) => `${definition.label} ${LOOK_WORD[lookOf(item.statuses[definition.key])].toLowerCase()}`)
      .join(", "),
    item.holds.length ? `on hold — ${holdText(item, activities)}` : "",
    item.readyForErection ? "ready for erection" : "",
  ];
  return parts.filter(Boolean).join(", ");
};

/** The border and ring of a card, by its state: selected or ticked, held, ready for erection. */
const cardState = (item: PictorialTower, selected: boolean, ticked: boolean) =>
  selected || ticked
    ? "border-violet-500 ring-2 ring-violet-300/60"
    : item.holds.length
      ? "border-red-400 bg-red-50/40"
      : item.readyForErection
        ? "border-amber-300 bg-amber-50/30"
        : "border-border/60 hover:border-border";

function TickBox({ ticked }: { ticked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
        ticked ? "border-violet-600 bg-violet-600 text-white" : "border-border bg-card",
      )}
    >
      {ticked ? <Check className="h-3 w-3" /> : null}
    </span>
  );
}

/* ── Line pictorial schematic ───────────────────────────────────────────────────────────────── */

export function PictorialSchematic({
  items,
  allItems,
  sections,
  activities,
  colours,
  selectedId,
  bulkMode,
  bulkIds,
  onTowerClick,
  onSelectSection,
}: PictorialStageProps) {
  const shownIds = new Set(items.map((item) => item.tower.id));
  const spanActivities = activities.filter((definition) => definition.measure === "span");
  const strungHex =
    colours.stringing ?? (spanActivities[0] ? colours[spanActivities[0].key] : undefined) ?? "#7c3aed";

  const visible = sections
    .map((section) => ({
      section,
      shown: items.filter((item) => item.index >= section.fromIndex && item.index <= section.toIndex),
    }))
    .filter(({ shown }) => shown.length > 0);

  return (
    <div className="space-y-5">
      {visible.map(({ section, shown }) => (
        <SectionCard
          key={section.index}
          section={section}
          shown={shown}
          allItems={allItems}
          shownIds={shownIds}
          activities={activities}
          colours={colours}
          strungHex={strungHex}
          selectedId={selectedId}
          bulkMode={bulkMode}
          bulkIds={bulkIds}
          onTowerClick={onTowerClick}
          onSelectSection={onSelectSection}
        />
      ))}
    </div>
  );
}

function SectionCard({
  section,
  shown,
  allItems,
  shownIds,
  activities,
  colours,
  strungHex,
  selectedId,
  bulkMode,
  bulkIds,
  onTowerClick,
  onSelectSection,
}: Omit<PictorialStageProps, "items" | "sections"> & {
  section: PictorialSection;
  shown: PictorialTower[];
  shownIds: ReadonlySet<string>;
  strungHex: string;
}) {
  const from = allItems[section.fromIndex]?.tower;
  const to = allItems[section.toIndex]?.tower;
  const title = `Stringing section ${section.index}${from && to ? ` · ${shortName(from)} to ${shortName(to)}` : ""}`;
  const length = section.knownLengthM > 0 ? metres(section.knownLengthM) : "";
  const subtitle = [
    length
      ? `${length}${section.unknownSpans ? ` + ${plural(section.unknownSpans, "span")} unmeasured` : ""}`
      : section.spans
        ? "No span lengths recorded"
        : "",
    plural(section.spans, "span"),
    plural(section.towerIds.length, "tower"),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section
      aria-label={title}
      className="rounded-xl border border-border/60 bg-muted/30 p-3 sm:p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="keep-light shrink-0 rounded-md bg-slate-800 px-2 py-0.5 text-[11px] font-bold text-white">
            SEC {section.index}
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-xs font-bold sm:text-sm">{title}</h3>
            <p className="truncate text-[11px] text-muted-foreground">{subtitle}</p>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          {bulkMode ? (
            <button
              type="button"
              onClick={() => onSelectSection(section.towerIds)}
              className="rounded-lg bg-violet-100 px-2.5 py-1 text-[11px] font-semibold text-violet-700 transition hover:bg-violet-200"
            >
              + Select section
            </button>
          ) : null}
          {section.strungPct !== null ? (
            <div className="text-right">
              <span className="text-xs font-bold tabular-nums">{section.strungPct}% strung</span>
              <div
                className="mt-0.5 h-1.5 w-24 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuenow={section.strungPct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`Section ${section.index} strung`}
              >
                <div
                  className="h-full rounded-full"
                  style={{ width: `${section.strungPct}%`, backgroundColor: strungHex }}
                />
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-start gap-y-5">
        {shown.map((item) => {
          const next = allItems[item.index + 1];
          const spanFollows =
            !item.last && item.index < section.toIndex && next !== undefined && shownIds.has(next.tower.id);
          return (
            <div key={item.tower.id} className="contents">
              <TowerCard
                item={item}
                activities={activities}
                colours={colours}
                selected={!bulkMode && selectedId === item.tower.id}
                ticked={bulkMode && bulkIds.has(item.tower.id)}
                bulkMode={bulkMode}
                onClick={() => onTowerClick(item.tower.id)}
              />
              {spanFollows ? (
                <PictorialSpan
                  item={item}
                  activities={activities}
                  colours={colours}
                  onClick={() => onTowerClick(item.tower.id)}
                />
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function TowerCard({
  item,
  activities,
  colours,
  selected,
  ticked,
  bulkMode,
  onClick,
}: {
  item: PictorialTower;
  activities: TowerActivityDefinition[];
  colours: PictorialStageProps["colours"];
  selected: boolean;
  ticked: boolean;
  bulkMode: boolean;
  onClick: () => void;
}) {
  const held = item.holds.length > 0;
  const isTension = item.drawAs === "tension";
  const typeLine = [item.tower.locationNo ? item.tower.towerNo : "", item.tower.towerType].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={towerAria(item, activities)}
      aria-pressed={bulkMode ? ticked : undefined}
      className={cn(
        "relative flex w-36 shrink-0 flex-col items-center rounded-xl border bg-card p-2.5 text-left outline-none transition motion-safe:hover:-translate-y-0.5 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring sm:w-40",
        cardState(item, selected, ticked),
      )}
    >
      {held && !selected && !ticked ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-xl ring-2 ring-red-400/50 motion-safe:animate-pulse"
        />
      ) : null}

      <span className="mb-1 flex w-full items-center justify-between gap-1">
        <span className="flex min-w-0 items-center gap-1.5">
          {bulkMode ? <TickBox ticked={ticked} /> : null}
          <span
            className={cn(
              "truncate rounded-md px-2 py-0.5 text-xs font-extrabold",
              isTension ? "keep-light bg-slate-900 text-white" : "bg-muted text-foreground",
            )}
          >
            {shortName(item.tower)}
          </span>
        </span>
        <span className="shrink-0 text-[10px] font-medium tabular-nums text-muted-foreground">
          {formatChainage(item.chainageM)}
        </span>
      </span>

      {held ? (
        <span
          className="keep-light mb-1 w-full truncate rounded bg-red-600 px-1.5 py-0.5 text-center text-[9px] font-bold text-white"
          title={holdText(item, activities)}
        >
          ⚠ ON HOLD
        </span>
      ) : (
        <span className="mb-1 w-full truncate text-center text-[10px] font-medium text-muted-foreground" title={typeLine || undefined}>
          {typeLine || " "}
        </span>
      )}

      <PictorialTowerSvg item={item} activities={activities} colours={colours} highlighted={selected} />

      <ActivitySwatches item={item} activities={activities} colours={colours} className="mt-2" />
    </button>
  );
}

/* ── Compact matrix grid ────────────────────────────────────────────────────────────────────── */

export function PictorialMatrix({
  items,
  activities,
  colours,
  selectedId,
  bulkMode,
  bulkIds,
  onTowerClick,
}: PictorialStageProps) {
  const runs = (key: string) => activities.some((definition) => definition.key === key);
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
      {items.map((item) => {
        const selected = !bulkMode && selectedId === item.tower.id;
        const ticked = bulkMode && bulkIds.has(item.tower.id);
        const held = item.holds.length > 0;
        // The last tower carries no span, so its strip leaves the span activities out.
        const strip = activities.filter((definition) => !(item.last && definition.measure === "span"));
        const foundationLook = runs("foundation") ? lookOf(item.statuses.foundation) : null;
        const erectionLook = runs("erection") ? lookOf(item.statuses.erection) : null;
        const earthLook = runs("opgw") ? lookOf(item.statuses.opgw) : null;
        const conductorLook = runs("stringing") ? lookOf(item.statuses.stringing) : null;
        const footing = foundationLook ? lookHex(foundationLook, colours.foundation) : TODO_FILL;
        const steel = erectionLook && erectionLook !== "todo" ? lookHex(erectionLook, colours.erection) : "#cbd5e1";
        return (
          <button
            key={item.tower.id}
            type="button"
            onClick={() => onTowerClick(item.tower.id)}
            aria-label={towerAria(item, activities)}
            aria-pressed={bulkMode ? ticked : undefined}
            className={cn(
              "flex min-w-0 flex-col justify-between rounded-xl border bg-card p-3 text-left outline-none transition motion-safe:hover:-translate-y-0.5 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring",
              cardState(item, selected, ticked),
            )}
          >
            <span className="flex items-center justify-between gap-1">
              <span className="flex min-w-0 items-center gap-1.5">
                {bulkMode ? <TickBox ticked={ticked} /> : null}
                <span className="truncate text-xs font-extrabold">{shortName(item.tower)}</span>
              </span>
              {item.category ? (
                <span
                  className={cn(
                    "shrink-0 rounded px-1.5 text-[10px] font-semibold",
                    item.category === "tension" ? "keep-light bg-slate-800 text-white" : "bg-muted text-muted-foreground",
                  )}
                >
                  {item.category === "tension" ? "C/D" : "A/B"}
                </span>
              ) : null}
            </span>

            <span className="my-2.5 flex items-center gap-2">
              <svg viewBox="0 0 36 42" className="h-9 w-8 shrink-0" aria-hidden="true">
                <rect x="4" y="36" width="28" height="4" rx="1.5" fill={footing} />
                <path
                  d="M18 3 L10 36 M18 3 L26 36 M8 14 h20 M10 23 h16 M12 30 h12"
                  stroke={steel}
                  strokeWidth="2.3"
                  strokeLinecap="round"
                  fill="none"
                />
              </svg>
              {!item.last ? (
                <span className="min-w-0 flex-1 space-y-1.5">
                  {earthLook ? (
                    <span
                      className="block h-0.5 w-full rounded"
                      style={{ backgroundColor: earthLook === "todo" ? TODO_FILL : lookHex(earthLook, colours.opgw) }}
                    />
                  ) : null}
                  {conductorLook ? (
                    <span
                      className="block h-1 w-full rounded"
                      style={{
                        backgroundColor: conductorLook === "todo" ? TODO_FILL : lookHex(conductorLook, colours.stringing),
                      }}
                    />
                  ) : null}
                  <span className="block truncate text-[9px] font-medium text-muted-foreground">
                    {item.tower.spanToNextM ? `${item.tower.spanToNextM} m span` : "Span length —"}
                  </span>
                </span>
              ) : (
                <span className="text-[10px] text-muted-foreground">End of the line</span>
              )}
            </span>

            {held ? (
              <span
                className="mb-2 block truncate rounded bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700"
                title={holdText(item, activities)}
              >
                ⚠ {item.holds[0]?.reason || "On hold"}
              </span>
            ) : null}

            <span
              className="grid gap-1"
              style={{ gridTemplateColumns: `repeat(${Math.max(strip.length, 1)}, minmax(0, 1fr))` }}
            >
              {strip.map((definition) => {
                const look = lookOf(item.statuses[definition.key]);
                return (
                  <span key={definition.key} className="flex min-w-0 flex-col items-center" title={`${definition.label}: ${LOOK_WORD[look].toLowerCase()}`}>
                    <span
                      className={cn("block h-1.5 w-full rounded-full", look === "todo" && "bg-muted")}
                      style={lookChipStyle(look, colours[definition.key])}
                    />
                    <span className="mt-0.5 text-[8px] font-bold text-muted-foreground">{tagOf(definition)}</span>
                  </span>
                );
              })}
            </span>
          </button>
        );
      })}
    </div>
  );
}
