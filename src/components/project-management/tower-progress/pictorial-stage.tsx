"use client";

/**
 * The Pictorial tab's two drawn views, from the user's revised mock-up
 * (`transmission_line_tower_progress_pictorial_dashboard (1).html`, 2026-12-04):
 *
 *   - **Line pictorial schematic** — the whole line as one run, in line order (not split into
 *     stringing sections — the user, 2026-12-04), every tower drawn as it stands and every span as it
 *     is strung.
 *   - **Compact matrix grid** — the bird's-eye overview: a small card per tower with an activity
 *     strip, for scanning a long line at once.
 *
 * Both only draw: the caller filters, selects, ticks in bulk mode and shows the empty state, and puts
 * them in the tab's screen-high frame, which they scroll up and down inside.
 */

import { useEffect, useRef } from "react";
import { Check } from "lucide-react";
import { towerLabel, type ProjectTower, type TowerActivityDefinition } from "@/lib/project-management-tower-progress";
import { formatChainage, type PictorialSpanView, type PictorialTower } from "@/lib/project-management-tower-pictorial";
import { cn } from "@/lib/utils";
import { ActivitySwatches, PictorialSpan, PictorialTowerSvg, lookChipStyle } from "./pictorial-drawings";
import {
  LOOK_WORD,
  TODO_FILL,
  lookHex,
  lookOf,
  branchSources,
  chipColumns,
  spanLookOf,
  tagOf,
  type PictorialStageProps,
} from "./pictorial-shared";

/* ── Shared bits ────────────────────────────────────────────────────────────────────────────── */

/** "Loc 12", or the tower number when the tower has no Location No. */
const shortName = (tower: Pick<ProjectTower, "locationNo" | "towerNo">) =>
  tower.locationNo ? `Loc ${tower.locationNo}` : tower.towerNo;

/** The reasons a tower is held, for a title and a screen reader — a branch span's naming where it goes. */
const holdText = (item: PictorialTower, activities: readonly TowerActivityDefinition[]) =>
  item.holds
    .map((hold) => {
      const label = activities.find((definition) => definition.key === hold.activity)?.label ?? hold.activity;
      const where = hold.spanTo ? ` → ${hold.spanTo.towerNo}` : "";
      return `${label}${where} ${hold.status.toLowerCase()}${hold.reason ? `: ${hold.reason}` : ""}`;
    })
    .join("; ");

/** What a tower card or matrix card says to a screen reader. */
const towerAria = (item: PictorialTower, activities: readonly TowerActivityDefinition[]) => {
  if (item.bay) return `${towerLabel(item.tower)}, a bay: strings end here`;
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

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The whole line as one run, in line order — not split into stringing sections (the user,
 * 2026-12-04: "this should not split in to sections"). The towers keep their size and wrap into rows,
 * never a sideways strip ("this should not scroll"); the rows scroll up and down inside the tab's
 * screen-high frame ("make a full page frame for it" — and, shown them shrunk to fit it: "dont make
 * it fit … this towers can be scrollable inside of that frame"). A span is drawn after a tower
 * whenever the next tower on the line is shown too; the filters can leave gaps, and a gap carries no
 * span.
 */
export function PictorialSchematic({
  items,
  allItems,
  activities,
  colours,
  selectedId,
  bulkMode,
  bulkIds,
  onTowerClick,
}: PictorialStageProps) {
  const shownIds = new Set(items.map((item) => item.tower.id));
  const rowsRef = useRef<HTMLDivElement>(null);

  // The tower open in the inspector stays in view (inside the frame) as the inspector steps along.
  useEffect(() => {
    const rows = rowsRef.current;
    if (!rows || !selectedId) return;
    rows
      .querySelector<HTMLElement>(`[data-tower-id="${CSS.escape(selectedId)}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [selectedId]);

  // The spans reaching each tower, by the tower they reach (2026-12-15: a tower may string to several).
  const reaching = new Map<string, Array<{ from: PictorialTower; view: PictorialSpanView }>>();
  allItems.forEach((from) =>
    from.spans.forEach((view) =>
      reaching.set(view.span.to.id, [...(reaching.get(view.span.to.id) ?? []), { from, view }]),
    ),
  );

  return (
    <div ref={rowsRef} className="flex min-w-0 flex-wrap items-start gap-y-5">
      {items.map((item, position) => {
        const previous = items[position - 1];
        const following = items[position + 1];
        // A span to the tower drawn next sits after this one; any other span reaching this tower — a
        // branch, 15 → 17 drawn after Bay-1 — sits in front of it, marked with where it comes from.
        // A tower the filters hide carries no span (a gap).
        const onward = following ? item.spans.filter((view) => view.span.to.id === following.tower.id) : [];
        const arriving = (reaching.get(item.tower.id) ?? []).filter(
          (entry) => shownIds.has(entry.from.tower.id) && entry.from.tower.id !== previous?.tower.id,
        );
        return (
          <div key={item.tower.id} className="contents">
            {arriving.map((entry) => (
              <PictorialSpan
                key={entry.view.span.id}
                item={entry.from}
                view={entry.view}
                fromLabel={shortName(entry.from.tower)}
                activities={activities}
                colours={colours}
                onClick={() => onTowerClick(entry.from.tower.id)}
                className="self-stretch pb-[11px]"
              />
            ))}
            <TowerCard
              item={item}
              activities={activities}
              colours={colours}
              selected={!bulkMode && selectedId === item.tower.id}
              ticked={bulkMode && bulkIds.has(item.tower.id)}
              bulkMode={bulkMode}
              onClick={() => onTowerClick(item.tower.id)}
            />
            {onward.map((view) => (
              <PictorialSpan
                key={view.span.id}
                item={item}
                view={view}
                activities={activities}
                colours={colours}
                onClick={() => onTowerClick(item.tower.id)}
                // As tall as the tower beside it, its tags level with the tower's (the card's
                // border and padding: 11px).
                className="self-stretch pb-[11px]"
              />
            ))}
          </div>
        );
      })}
    </div>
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
      data-tower-id={item.tower.id}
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

/**
 * One of a matrix card's spans: the earth wire over the conductor, and its length — with where it
 * goes when the tower strings to several (15: "→ 16 · 78 m", "→ 17 · 62 m"; 2026-12-15).
 */
function MatrixSpan({
  view,
  forked,
  activities,
  colours,
}: {
  view: PictorialSpanView;
  forked: boolean;
  activities: readonly TowerActivityDefinition[];
  colours: PictorialStageProps["colours"];
}) {
  const runs = (key: string) => activities.some((definition) => definition.key === key);
  const earthLook = runs("opgw") ? lookOf(view.statuses.opgw) : null;
  const conductorLook = runs("stringing") ? lookOf(view.statuses.stringing) : null;
  const length = view.span.lengthM && view.span.lengthM > 0 ? view.span.lengthM : undefined;
  const to = shortName(view.span.to);
  return (
    <span className="block space-y-1.5">
      {earthLook ? (
        <span
          className="block h-0.5 w-full rounded"
          style={{ backgroundColor: earthLook === "todo" ? TODO_FILL : lookHex(earthLook, colours.opgw) }}
        />
      ) : null}
      {conductorLook ? (
        <span
          className="block h-1 w-full rounded"
          style={{ backgroundColor: conductorLook === "todo" ? TODO_FILL : lookHex(conductorLook, colours.stringing) }}
        />
      ) : null}
      <span
        className="block truncate text-[9px] font-medium text-muted-foreground"
        title={forked ? `Span to ${to}${length ? `, ${length} m` : ", length not entered"}` : undefined}
      >
        {forked ? `→ ${to} · ${length ? `${length} m` : "—"}` : length ? `${length} m span` : "Span length —"}
      </span>
    </span>
  );
}

/** The gantry a line ends on, at a matrix card's size. */
function MatrixBayIcon() {
  return (
    <svg viewBox="0 0 36 42" className="h-9 w-8 shrink-0" aria-hidden="true">
      <rect x="3" y="36" width="30" height="4" rx="1.5" fill={TODO_FILL} />
      <path d="M9 36 V10 M27 36 V10 M6 10 H30" stroke="#64748b" strokeWidth="2.3" strokeLinecap="round" fill="none" />
      <path d="M9 16 H27" stroke="#94a3b8" strokeWidth="1.2" strokeDasharray="2 1.5" fill="none" />
    </svg>
  );
}

export function PictorialMatrix({
  items,
  allItems,
  activities,
  colours,
  selectedId,
  bulkMode,
  bulkIds,
  onTowerClick,
}: PictorialStageProps) {
  const runs = (key: string) => activities.some((definition) => definition.key === key);
  // 17, after Bay-1 on the line, says it is reached from 15.
  const sources = branchSources(allItems);
  return (
    // As many columns as the frame holds, so a wider frame (full screen) puts more towers on a row
    // rather than stretching six.
    <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(9.5rem, 1fr))" }}>
      {items.map((item) => {
        const selected = !bulkMode && selectedId === item.tower.id;
        const ticked = bulkMode && bulkIds.has(item.tower.id);
        const held = item.holds.length > 0;
        const forked = item.spans.length > 1;
        const source = sources.get(item.tower.id);
        // A bay takes no work at all; a tower with no span leaves the span activities out.
        const strip = item.bay ? [] : activities.filter((definition) => !(item.last && definition.measure === "span"));
        const foundationLook = runs("foundation") ? lookOf(item.statuses.foundation) : null;
        const erectionLook = runs("erection") ? lookOf(item.statuses.erection) : null;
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
              {item.bay ? (
                <span className="shrink-0 rounded bg-muted px-1.5 text-[10px] font-semibold text-muted-foreground">Bay</span>
              ) : item.category ? (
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
            {source ? (
              <span
                className="mt-1 block truncate text-[10px] font-bold text-violet-700"
                title={`A branch: strung from ${towerLabel(source.tower)}`}
              >
                ↳ from {shortName(source.tower)}
              </span>
            ) : null}

            <span className="my-2.5 flex items-center gap-2">
              {item.bay ? (
                <MatrixBayIcon />
              ) : (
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
              )}
              {item.bay ? (
                <span className="text-[10px] text-muted-foreground">Strings end here</span>
              ) : item.spans.length ? (
                // Every span it strings to, its main span first: 15 → 16, then 15 → 17.
                <span className={cn("min-w-0 flex-1", forked ? "space-y-2.5" : "")}>
                  {item.spans.map((view) => (
                    <MatrixSpan key={view.span.id} view={view} forked={forked} activities={activities} colours={colours} />
                  ))}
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
                ⚠ {item.holds[0]?.spanTo ? `→ ${item.holds[0].spanTo.towerNo}: ` : ""}
                {item.holds[0]?.reason || "On hold"}
              </span>
            ) : null}

            {/* At most four to a row, as on the line, so no tag runs into its neighbour. */}
            <span
              className="grid gap-x-1 gap-y-1.5"
              style={{ gridTemplateColumns: `repeat(${chipColumns(strip.length)}, minmax(0, 1fr))` }}
            >
              {strip.map((definition) => {
                // A span activity on a forked tower: its least advanced span, each listed on hover.
                const onSpans = definition.measure === "span" && forked;
                const look = onSpans ? spanLookOf(item, definition.key) : lookOf(item.statuses[definition.key]);
                const title = onSpans
                  ? `${definition.label}: ${item.spans
                      .map((view) => `→ ${view.span.to.towerNo} ${LOOK_WORD[lookOf(view.statuses[definition.key])].toLowerCase()}`)
                      .join(" · ")}`
                  : `${definition.label}: ${LOOK_WORD[look].toLowerCase()}`;
                return (
                  <span key={definition.key} className="flex min-w-0 flex-col items-center" title={title}>
                    <span
                      className={cn("block h-1.5 w-full rounded-full", look === "todo" && "bg-muted")}
                      style={lookChipStyle(look, colours[definition.key])}
                    />
                    <span className="mt-0.5 max-w-full truncate text-[8px] font-bold text-muted-foreground">
                      {tagOf(definition)}
                    </span>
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
