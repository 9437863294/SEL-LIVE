"use client";

/**
 * The Erection hub's tower line card: how far each Tower Progress activity has got across the line,
 * and a strip of every tower in line order coloured by the furthest point it has reached.
 *
 * The stages are the dashboard's Pictorial tab's own (tower-progress/line-view.tsx, where they are
 * private to the view): trouble first, then strung, erected, foundation, ROW, pending — with the
 * same words, so a tower reads the same here as it does there. They are worked out over the
 * activities in the summary (the project's own list), not the module-wide registry, so the card
 * cannot disagree with the figures above the strip.
 */

import { useMemo } from "react";
import Link from "next/link";
import { RadioTower } from "lucide-react";
import {
  formatKm,
  isActivityComplete,
  towerLabel,
  type ActivitySummary,
  type ProjectTower,
  type TowerActivityStatus,
} from "@/lib/project-management-tower-progress";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { formatHubQty, type HubTowerLineCardProps } from "./hub-shared";

/* ── Stages (as the Pictorial tab) ──────────────────────────────────────────────────────────── */

type Look = "done" | "active" | "hold" | "blocked" | "todo";

function lookOf(status: TowerActivityStatus | undefined): Look {
  if (!status) return "todo";
  if (isActivityComplete(status)) return "done";
  if (status === "In Progress") return "active";
  if (status === "Hold") return "hold";
  if (status === "Blocked" || status === "Rejected") return "blocked";
  return "todo";
}

type StageKey = "strung" | "erected" | "foundation" | "row" | "pending" | "stopped";

interface Stage {
  key: StageKey;
  label: string;
}

/** Legend order and words — the Pictorial tab's stage filters. */
const STAGES: ReadonlyArray<{ key: StageKey; label: string; cell: string }> = [
  { key: "strung", label: "Fully strung", cell: "bg-violet-600" },
  { key: "erected", label: "Erection done", cell: "bg-emerald-500" },
  { key: "foundation", label: "Foundation done", cell: "bg-teal-400" },
  { key: "row", label: "ROW active", cell: "bg-sky-400" },
  { key: "pending", label: "Pending", cell: "bg-muted-foreground/25" },
  { key: "stopped", label: "Stopped", cell: "bg-rose-500" },
];

const CELL: Record<StageKey, string> = Object.fromEntries(
  STAGES.map((stage) => [stage.key, stage.cell]),
) as Record<StageKey, string>;

/** The furthest point a tower has reached; trouble first. The last tower carries no span. */
function stageOf(
  tower: ProjectTower,
  activities: readonly ActivitySummary[],
  last: boolean,
): Stage {
  const looks = new Map<string, Look>(
    activities.map((activity) => [activity.activity, lookOf(tower.activities[activity.activity]?.status)]),
  );
  const all = [...looks.values()];
  if (all.includes("blocked")) return { key: "stopped", label: "Blocked" };
  if (all.includes("hold")) return { key: "stopped", label: "On hold" };
  const spans = activities
    .filter((activity) => activity.measure === "span")
    .map((activity) => looks.get(activity.activity) ?? "todo");
  const erection = looks.get("erection");
  if (last) {
    if (erection === "done") return { key: "strung", label: "Terminal ready" };
  } else if (spans.length && spans.every((look) => look === "done")) {
    return { key: "strung", label: "Strung" };
  } else if (spans.some((look) => look === "done" || look === "active")) {
    return { key: "erected", label: "Stringing active" };
  }
  if (erection === "done") return { key: "erected", label: "Erection done" };
  if (erection === "active") return { key: "foundation", label: "Erection started" };
  const foundation = looks.get("foundation");
  if (foundation === "done") return { key: "foundation", label: "Foundation done" };
  if (foundation === "active") return { key: "row", label: "Foundation started" };
  const row = looks.get("row");
  if (row === "done") return { key: "row", label: "ROW cleared" };
  if (row === "active") return { key: "row", label: "ROW in progress" };
  if (looks.get("survey") === "done") return { key: "pending", label: "Surveyed" };
  return { key: "pending", label: "Pending" };
}

/** Bar colour per standard activity, as the Pictorial tab's cards; the project's own take slate. */
const ACTIVITY_BAR: Record<string, string> = {
  survey: "bg-sky-500",
  row: "bg-emerald-500",
  foundation: "bg-teal-500",
  erection: "bg-orange-500",
  stringing: "bg-violet-600",
  opgw: "bg-sky-500",
};

const barOf = (key: string) => ACTIVITY_BAR[key] ?? "bg-slate-500";

const plural = (count: number, word: string) => `${formatHubQty(count)} ${word}${count === 1 ? "" : "s"}`;

/* ── Card ───────────────────────────────────────────────────────────────────────────────────── */

export function HubTowerLineCard({ line, href, isLoading }: HubTowerLineCardProps) {
  const { summary, towers } = line;

  const cells = useMemo(
    () =>
      towers.map((tower, index) => {
        const stage = stageOf(tower, summary.activities, index === towers.length - 1);
        return { id: tower.id, label: `${towerLabel(tower)} — ${stage.label}`, stage };
      }),
    [towers, summary.activities],
  );

  const stageCounts = useMemo(() => {
    const counts: Record<StageKey, number> = {
      strung: 0,
      erected: 0,
      foundation: 0,
      row: 0,
      pending: 0,
      stopped: 0,
    };
    for (const cell of cells) counts[cell.stage.key] += 1;
    return counts;
  }, [cells]);

  const pictorialHref = href ? `${href}${href.includes("?") ? "&" : "?"}view=pictorial` : null;
  const first = towers[0];
  const last = towers[towers.length - 1];

  const strip = (
    <div className="flex flex-wrap gap-0.5">
      {cells.map((cell) => (
        <span
          key={cell.id}
          role="img"
          aria-label={cell.label}
          title={cell.label}
          className={cn("h-4 w-2.5 shrink-0 rounded-sm", CELL[cell.stage.key])}
        />
      ))}
    </div>
  );

  return (
    <Card className="border-border/60">
      <CardHeader className="flex-row flex-wrap items-center gap-3 space-y-0 border-b border-border/50 p-4">
        <div className="min-w-0 flex-1">
          <CardTitle className="flex items-center gap-2 text-[15px] font-bold">
            <RadioTower className="h-4 w-4 shrink-0 text-orange-500" aria-hidden="true" />
            Tower line
          </CardTitle>
          <CardDescription className="text-xs">
            {plural(summary.totalTowers, "tower")} · {plural(summary.totalSpans, "span")} ·{" "}
            {formatHubQty(summary.fullyCompletedTowers)} fully complete
          </CardDescription>
        </div>
        <div className="flex items-center gap-3">
          {isLoading ? (
            <Skeleton className="h-8 w-16" />
          ) : (
            <div className="text-right leading-tight">
              <span className="block text-xl font-extrabold tabular-nums">
                {summary.overallProgressPct}%
              </span>
              <span className="text-[11px] font-medium text-muted-foreground">overall</span>
            </div>
          )}
          {href ? (
            <Link href={href} className="text-xs font-bold text-primary no-underline">
              Open Tower Progress →
            </Link>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="space-y-5 p-4">
        {isLoading ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[1, 2, 3, 4].map((index) => (
              <Skeleton key={index} className="h-12 rounded-lg" />
            ))}
          </div>
        ) : summary.activities.length === 0 ? (
          <p className="py-2 text-xs text-muted-foreground">
            No activity is switched on in Tower Progress settings.
          </p>
        ) : (
          <ul className="grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-2">
            {summary.activities.map((activity) => {
              const pct = Math.min(Math.max(activity.completionPct, 0), 100);
              return (
                <li key={activity.activity} className="min-w-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-[12.5px] font-bold" title={activity.label}>
                      {activity.label}
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      <b className="text-sm text-foreground">{formatHubQty(activity.completed)}</b>
                      {" / "}
                      {formatHubQty(activity.total)} {activity.measure === "span" ? "spans" : "towers"}
                    </span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                    <div
                      className={cn("h-full rounded-full", barOf(activity.activity))}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="font-semibold tabular-nums">{activity.completionPct}%</span>
                    {activity.inProgress > 0 ? (
                      <span className="rounded-full bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800">
                        {formatHubQty(activity.inProgress)} in progress
                      </span>
                    ) : null}
                    {activity.blocked > 0 ? (
                      <span className="rounded-full bg-rose-100 px-1.5 py-0.5 font-semibold text-rose-800">
                        {formatHubQty(activity.blocked)} blocked
                      </span>
                    ) : null}
                    {activity.hold > 0 ? (
                      <span className="rounded-full bg-orange-100 px-1.5 py-0.5 font-semibold text-orange-800">
                        {formatHubQty(activity.hold)} on hold
                      </span>
                    ) : null}
                    {activity.measure === "span" && activity.quantityM > 0 ? (
                      <span className="text-muted-foreground">{formatKm(activity.quantityM)}</span>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {isLoading ? (
          <Skeleton className="h-10 w-full rounded-lg" />
        ) : cells.length === 0 ? null : (
          <div className="min-w-0 space-y-2 border-t border-dashed border-border pt-4">
            <p className="text-[11.5px] font-bold uppercase tracking-wide text-muted-foreground">
              Every tower, in line order
            </p>
            {pictorialHref ? (
              <Link
                href={pictorialHref}
                aria-label={`Tower line, ${plural(cells.length, "tower")} — open the pictorial view`}
                className="block rounded-md no-underline outline-offset-2 transition hover:opacity-90"
              >
                {strip}
              </Link>
            ) : (
              <div role="group" aria-label="Tower line, in line order">
                {strip}
              </div>
            )}
            {first && last && first.id !== last.id ? (
              <div className="flex justify-between gap-2 text-[11px] text-muted-foreground">
                <span className="truncate">{towerLabel(first)}</span>
                <span className="truncate text-right">{towerLabel(last)}</span>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              {STAGES.map((stage) => (
                <span key={stage.key} className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className={cn("h-3 w-2 rounded-sm", stage.cell)} />
                  {stage.label}
                  <b className="tabular-nums text-foreground">{formatHubQty(stageCounts[stage.key])}</b>
                </span>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
