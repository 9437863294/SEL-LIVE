"use client";

/**
 * The hub's register tiles: one card per screen the scope runs on, each with three live figures and
 * a one-line footer, so the page answers "is this register moving?" before anyone opens it.
 *
 * The BOQ comes first and is always offered — the scope's BOQ is what every other figure is a share
 * of, and Supply's hub had always shown its own. It opens the scope's BOQ page (every line with its
 * progress); the dashboard itself lists no lines (the user, 2026-12-03).
 *
 * Every other tile appears only when the hub resolved a link for it (`data.links`), i.e. when the
 * viewer can open the screen behind it.
 */

import Link from "next/link";
import {
  Activity,
  ArrowRight,
  ClipboardList,
  ListChecks,
  RadioTower,
  Ruler,
  Users,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  EXECUTION_HUB_THEMES,
  formatHubCurrency,
  formatHubDate,
  formatHubPct,
  formatHubQty,
  type ExecutionHubData,
  type HubRegisterTilesProps,
  type HubTile,
} from "./hub-shared";

const plural = (count: number, word: string) =>
  `${formatHubQty(count)} ${word}${count === 1 ? "" : "s"}`;

/** The tiles, in reading order, for whatever this viewer can open. */
export function buildHubTiles(data: ExecutionHubData): HubTile[] {
  const { scope, headline, links, todaySnapshot } = data;
  const scopeWord = EXECUTION_HUB_THEMES[scope].title.toLowerCase();
  const tiles: HubTile[] = [];

  /* 1 · BOQ — always: everything else on the page is measured against it. */
  const lineCount = headline.boqLineCount;
  const underWayCount = data.underWay.length;
  tiles.push({
    key: "boq",
    href: links.scopeBoq,
    title: "BOQ",
    description: `Every ${scopeWord} BOQ line with its quantity, progress, JMC and value.`,
    icon: ClipboardList,
    gradient: "from-cyan-400 to-teal-600",
    stats: [
      { label: "Items", value: formatHubQty(lineCount) },
      { label: "Value", value: formatHubCurrency(headline.boqValue) },
      { label: "Under way", value: formatHubQty(underWayCount) },
    ],
    footer:
      lineCount > 0
        ? `${formatHubQty(underWayCount)} of ${plural(lineCount, "line")} under way`
        : `No BOQ line has Scope 2 = ${scope}`,
  });

  /* 2 · Tower Progress — the erection lane's tower-by-tower register. */
  if (links.towerProgress) {
    const summary = data.towers?.summary ?? null;
    let footer = "Add the tower schedule to start";
    if (summary) {
      const flags = [
        summary.blockedTowers > 0 ? `${plural(summary.blockedTowers, "tower")} blocked` : "",
        summary.towersWithoutEvidence > 0
          ? `${plural(summary.towersWithoutEvidence, "tower")} missing photos`
          : "",
      ].filter(Boolean);
      footer = flags.length
        ? flags.join(" · ")
        : `${formatHubQty(summary.fullyCompletedTowers)} of ${plural(summary.totalTowers, "tower")} fully complete`;
    }
    tiles.push({
      key: "tower-progress",
      href: links.towerProgress,
      title: "Tower Progress",
      description: "Tower-wise activities along the line, each with its photographic evidence.",
      icon: RadioTower,
      gradient: "from-rose-400 to-red-600",
      stats: [
        { label: "Towers", value: summary ? formatHubQty(summary.totalTowers) : "—" },
        { label: "Complete", value: summary ? formatHubQty(summary.fullyCompletedTowers) : "—" },
        { label: "Progress", value: summary ? `${summary.overallProgressPct}%` : "—" },
      ],
      footer,
    });
  }

  /* 3 · Daily Progress — projected against actual, on this scope's lines. */
  if (links.dpr) {
    tiles.push({
      key: "dpr",
      href: links.dpr,
      title: "Daily Progress",
      description: `Projected against actual work, day by day, on this project's ${scopeWord} BOQ lines.`,
      icon: Activity,
      gradient: "from-amber-400 to-orange-600",
      stats: [
        {
          label: "Today",
          value: todaySnapshot?.isToday ? "Logged" : "Not logged",
          hot: !todaySnapshot?.isToday,
        },
        { label: "Progress", value: formatHubPct(headline.actualPct) },
        {
          label: "Gap to plan",
          value:
            headline.gapPoints === null
              ? "—"
              : `${headline.gapPoints > 0 ? "+" : ""}${headline.gapPoints} pts`,
          hot: (headline.gapPoints ?? 0) < 0,
        },
      ],
      footer: todaySnapshot
        ? `Last entry ${formatHubDate(todaySnapshot.date)}`
        : "Nothing recorded yet",
    });
  }

  /* 4 · JMC — what the client has agreed was built. */
  if (links.jmc) {
    const open = headline.openMeasurementCount;
    tiles.push({
      key: "jmc",
      href: links.jmc,
      title: "JMC",
      description:
        "Joint measurement certificates: what was built, measured and agreed with the client.",
      icon: Ruler,
      gradient: "from-green-400 to-green-700",
      stats: [
        { label: "Entries", value: formatHubQty(headline.certifiedEntryCount) },
        { label: "Open", value: formatHubQty(open), hot: open > 0 },
        { label: "Certified", value: formatHubCurrency(headline.certifiedValue) },
      ],
      footer:
        headline.certifiedEntryCount === 0
          ? `No ${scopeWord} JMC yet`
          : open > 0
            ? `${formatHubQty(open)} measured but not yet certified`
            : "Everything measured has been certified",
    });
  }

  /* 5 · Subcontractors — who is contracted, for how much, and how much is billed. */
  if (links.subcontractors) {
    const rows = data.subcontractors;
    tiles.push({
      key: "subcontractors",
      href: links.subcontractors,
      title: "Subcontractors",
      description: "Work orders, billing and reports for this project's subcontractors.",
      icon: Users,
      gradient: "from-blue-400 to-blue-700",
      stats: [
        { label: "On site", value: formatHubQty(rows.length) },
        {
          label: "Ordered",
          value: formatHubCurrency(rows.reduce((sum, row) => sum + row.orderedValue, 0)),
        },
        {
          label: "Billed",
          value: formatHubCurrency(rows.reduce((sum, row) => sum + row.billedValue, 0)),
        },
      ],
      footer: rows.length
        ? `${plural(rows.length, "subcontractor")} with live work orders`
        : "No live work orders on this project",
    });
  }

  /* 6 · Work packages — the scope's accountable packages, owners and blockers. */
  if (links.workPackages) {
    const packages = data.workPackages;
    tiles.push({
      key: "work-packages",
      href: links.workPackages,
      title: "Work packages",
      description: `Accountable ${scopeWord} packages: owners, planned dates, progress and blockers.`,
      icon: ListChecks,
      gradient: "from-violet-400 to-purple-700",
      stats: [
        { label: "Packages", value: packages ? formatHubQty(packages.total) : "—" },
        {
          label: "Blocked",
          value: packages ? formatHubQty(packages.blocked) : "—",
          hot: (packages?.blocked ?? 0) > 0,
        },
        {
          label: "Overdue",
          value: packages ? formatHubQty(packages.overdue) : "—",
          hot: (packages?.overdue ?? 0) > 0,
        },
      ],
      footer:
        packages && packages.total > 0
          ? `Average progress ${packages.averageProgressPct}%${
              packages.dueSoon > 0 ? ` · ${formatHubQty(packages.dueSoon)} due in 14 days` : ""
            }`
          : "No work packages yet",
    });
  }

  return tiles;
}

/**
 * Columns for however many tiles this viewer gets, so no row ends with a lone tile where it can be
 * helped: with an odd count the first tile (the BOQ) takes two columns instead.
 */
const tileLayout = (count: number): { grid: string; first: string } => {
  switch (count) {
    case 1:
      return { grid: "", first: "" };
    case 2:
      return { grid: "sm:grid-cols-2", first: "" };
    case 3:
      return { grid: "sm:grid-cols-2 lg:grid-cols-3", first: "sm:col-span-2 lg:col-span-1" };
    case 4:
      return { grid: "sm:grid-cols-2 xl:grid-cols-4", first: "" };
    case 5:
      return { grid: "sm:grid-cols-2 lg:grid-cols-3", first: "sm:col-span-2" };
    default:
      return { grid: "sm:grid-cols-2 lg:grid-cols-3", first: "" };
  }
};

const TILE_CLASS =
  "hub-tile group relative flex flex-col gap-3 overflow-hidden rounded-2xl border border-border/60 bg-card p-4 no-underline transition hover:-translate-y-0.5 hover:shadow-lg";

export function HubRegisterTiles({ data }: HubRegisterTilesProps) {
  const tiles = buildHubTiles(data);
  const layout = tileLayout(tiles.length);
  const isLoading = data.isLoading;

  return (
    <div className={cn("grid grid-cols-1 gap-3.5", layout.grid)}>
      {tiles.map((tile, index) => (
        <Link
          key={tile.key}
          href={tile.href}
          className={cn(TILE_CLASS, index === 0 && layout.first)}
        >
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full bg-gradient-to-br opacity-10 blur-2xl",
              tile.gradient,
            )}
          />
          <div className="flex items-start gap-3">
            <span
              aria-hidden
              className={cn(
                "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-sm",
                tile.gradient,
              )}
            >
              <tile.icon className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <p className="text-base font-bold leading-tight">{tile.title}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                {tile.description}
              </p>
            </div>
          </div>

          <div className="hub-tile-stats grid grid-cols-3 gap-1.5">
            {tile.stats.map((stat) => (
              <div key={stat.label} className="min-w-0 rounded-xl bg-muted/60 px-2.5 py-1.5">
                <p className="truncate text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                  {stat.label}
                </p>
                {isLoading ? (
                  <Skeleton className="mt-0.5 h-4 w-12" />
                ) : (
                  <p
                    className={cn(
                      "truncate text-sm font-extrabold tabular-nums",
                      stat.hot && "text-amber-600",
                    )}
                    title={stat.value}
                  >
                    {stat.value}
                  </p>
                )}
              </div>
            ))}
          </div>

          <div className="mt-auto flex items-center justify-between gap-2 border-t border-dashed border-border pt-2.5 text-xs text-muted-foreground">
            <span className="truncate" title={tile.footer}>
              {tile.footer}
            </span>
            <ArrowRight className="h-4 w-4 shrink-0 transition group-hover:translate-x-0.5 group-hover:text-foreground" />
          </div>
        </Link>
      ))}
    </div>
  );
}
