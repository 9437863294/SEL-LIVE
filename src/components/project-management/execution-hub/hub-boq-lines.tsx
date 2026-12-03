"use client";

/**
 * The scope's BOQ, line by line — the body of the scope's BOQ page (scope-boq-page.tsx), which the
 * hub's BOQ tile opens. It is not on the hub: a dashboard keeps no item lists (the user, 2026-12-03).
 *
 * Two views over the same lines:
 *   - **Under way** — the lines planned, worked or certified, worst shortfall first: the list worth
 *     reading on a busy day.
 *   - **All lines** — every BOQ line of the scope in SL No order, the idle ones as "Not planned".
 * The Civil hub used to list only the first, so a scope with nothing projected showed no BOQ at all.
 *
 * Quantities stay per line, in the line's own unit; the only money figure is the line's value.
 */

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ClipboardList, Search, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
import {
  PmDataList,
  PmEmptyState,
  PmTableFoot,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import type { CivilWorkItem } from "@/lib/project-management-civil-progress";
import { cn } from "@/lib/utils";
import {
  EXECUTION_HUB_THEMES,
  HUB_TONE_BADGE,
  formatHubCurrency,
  formatHubPct,
  formatHubQty,
  type HubBoqLinesProps,
} from "./hub-shared";

/** Rows shown before "Show more"; each press adds as many again. */
const PAGE_SIZE = 50;

type BoqView = "underWay" | "all";

/** From `sm` the card is the list's one frame, so the list inside drops its own. */
const LIST_IN_CARD = "sm:rounded-none sm:border-0 sm:shadow-none";

/** SL No order, numbers read as numbers ("2.10" after "2.9"); lines without one go last. */
const bySlNo = (a: CivilWorkItem, b: CivilWorkItem) => {
  if (!a.boqSlNo !== !b.boqSlNo) return a.boqSlNo ? -1 : 1;
  return (
    a.boqSlNo.localeCompare(b.boqSlNo, undefined, { numeric: true, sensitivity: "base" }) ||
    a.description.localeCompare(b.description)
  );
};

const matchesTerm = (item: CivilWorkItem, term: string) =>
  [item.description, item.boqSlNo, item.subcontractorName].some((value) =>
    String(value ?? "").toLowerCase().includes(term),
  );

const clampPct = (value: number) => Math.min(Math.max(value, 0), 100);

/** A compact progress bar with a tick where the plan says this line should be today. */
function ProgressWithPlan({
  progressPct,
  planPct,
  gradient,
}: {
  progressPct: number | null;
  planPct: number | null;
  gradient: string;
}) {
  return (
    <div className="flex w-full items-center gap-2 sm:min-w-[140px]">
      <div className="relative h-2 flex-1 rounded-full bg-muted">
        <div
          className={cn("absolute inset-y-0 left-0 rounded-full bg-gradient-to-r", gradient)}
          style={{ width: `${clampPct(progressPct ?? 0)}%` }}
        />
        {planPct === null ? null : (
          <span
            aria-hidden
            title={`Plan for today: ${Math.round(planPct)}%`}
            className="absolute -top-0.5 bottom-[-2px] w-0.5 rounded-full bg-foreground/60"
            style={{ left: `${clampPct(planPct)}%` }}
          />
        )}
      </div>
      <span className="w-10 shrink-0 text-right text-xs font-semibold tabular-nums">
        {formatHubPct(progressPct)}
        {planPct === null ? null : (
          <span className="sr-only">{`, plan for today ${Math.round(planPct)}%`}</span>
        )}
      </span>
    </div>
  );
}

export function HubBoqLines({ scope, boqLines, underWay, isLoading, fullBoqHref }: HubBoqLinesProps) {
  const theme = EXECUTION_HUB_THEMES[scope];
  const scopeWord = theme.title.toLowerCase();

  // null until the viewer picks one: the default follows the data — Under way when anything is.
  const [chosenView, setChosenView] = useState<BoqView | null>(null);
  const view: BoqView = chosenView ?? (underWay.length > 0 ? "underWay" : "all");
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();

  // "Show more" counts against the list it was pressed on, so a new view or search starts again at
  // one page without an effect resetting it.
  const listKey = `${view}|${term}`;
  const [more, setMore] = useState<{ key: string; pages: number }>({ key: "", pages: 0 });
  const extraPages = more.key === listKey ? more.pages : 0;
  const limit = PAGE_SIZE * (1 + extraPages);

  const allLines = useMemo(() => [...boqLines].sort(bySlNo), [boqLines]);
  const source = view === "all" ? allLines : underWay;
  const matches = useMemo(
    () => (term ? source.filter((item) => matchesTerm(item, term)) : source),
    [source, term],
  );
  const matchesValue = useMemo(
    () => matches.reduce((sum, item) => sum + (Number.isFinite(item.value) ? item.value : 0), 0),
    [matches],
  );
  const shown = matches.length > limit ? matches.slice(0, limit) : matches;
  const remaining = matches.length - shown.length;
  const hasLines = boqLines.length > 0;

  // Numeric columns right-align on the desktop table through `className` rather than `align`, so the
  // phone card's two-column figure grid stays left-aligned throughout.
  const columns: PmListColumn<CivilWorkItem>[] = [
    {
      header: "Item",
      mobile: "title",
      cell: (item) => (
        <div className="sm:min-w-[14rem] sm:max-w-[26rem]">
          <p
            className="text-[13px] font-semibold leading-snug sm:line-clamp-2"
            title={item.description || undefined}
          >
            {item.description || "BOQ line"}
          </p>
          <p className="text-[11.5px] font-normal text-muted-foreground">
            {[item.boqSlNo ? `SL ${item.boqSlNo}` : "", item.unit].filter(Boolean).join(" · ") || "—"}
          </p>
        </div>
      ),
    },
    {
      header: "Subcontractor",
      cell: (item) =>
        item.subcontractorName ? (
          <span className="block max-w-[12rem] truncate text-xs" title={item.subcontractorName}>
            {item.subcontractorName}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      header: "Done / BOQ",
      className: "text-right",
      cell: (item) => (
        <span className="whitespace-nowrap text-xs tabular-nums">
          <b className="text-sm">{formatHubQty(item.doneQty)}</b>
          <span className="text-muted-foreground">
            {" "}
            / {formatHubQty(item.boqQty)} {item.unit}
          </span>
        </span>
      ),
    },
    {
      header: "Progress",
      mobile: "footer",
      cell: (item) => (
        <ProgressWithPlan progressPct={item.progressPct} planPct={item.planPct} gradient={theme.bar} />
      ),
    },
    {
      header: "Certified",
      className: "text-right",
      cell: (item) =>
        item.certifiedQty !== 0 ? (
          <span className="whitespace-nowrap text-xs tabular-nums">
            {formatHubQty(item.certifiedQty)} <span className="text-muted-foreground">{item.unit}</span>
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      header: "Value",
      className: "text-right",
      cell: (item) => (
        <span className="whitespace-nowrap text-xs font-semibold tabular-nums">
          {item.value > 0 ? formatHubCurrency(item.value) : "—"}
        </span>
      ),
    },
    {
      header: "Status",
      mobile: "aside",
      cell: (item) => (
        <StatusBadge status={item.statusLabel} tone={HUB_TONE_BADGE[item.tone]} dot>
          {item.statusLabel}
        </StatusBadge>
      ),
    },
  ];

  const showMore = () => setMore({ key: listKey, pages: extraPages + 1 });

  let body: ReactNode;
  if (isLoading) {
    body = (
      <div className="space-y-2 p-4">
        {[1, 2, 3, 4, 5].map((index) => (
          <Skeleton key={index} className="h-11 rounded-lg" />
        ))}
      </div>
    );
  } else if (!hasLines) {
    body = (
      <PmEmptyState
        icon={ClipboardList}
        title={`No ${scopeWord} BOQ lines on this project`}
        description={`BOQ lines whose Scope 2 is “${scope}” appear here. Set it on the lines in the BOQ, or import the BOQ with that column filled.`}
        action={
          fullBoqHref ? (
            <Button asChild size="sm" variant="outline">
              <Link href={fullBoqHref}>Open the BOQ</Link>
            </Button>
          ) : undefined
        }
      />
    );
  } else if (view === "underWay" && underWay.length === 0) {
    body = (
      <PmEmptyState
        icon={theme.icon}
        title={`No ${scopeWord} line is under way yet`}
        description="Lines appear here once they are projected, worked on, or certified."
        action={
          <Button size="sm" variant="outline" onClick={() => setChosenView("all")}>
            Show all {formatHubQty(boqLines.length)} lines
          </Button>
        }
      />
    );
  } else if (matches.length === 0) {
    body = (
      <PmEmptyState
        icon={SearchX}
        title={`No line matches “${search.trim()}”`}
        description={
          view === "underWay"
            ? "Only the lines under way were searched."
            : "Search looks in the description, the SL No and the subcontractor."
        }
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setSearch("")}>
              Clear search
            </Button>
            {view === "underWay" ? (
              <Button size="sm" variant="outline" onClick={() => setChosenView("all")}>
                Search all lines
              </Button>
            ) : null}
          </div>
        }
      />
    );
  } else {
    body = (
      <div className="bg-muted/30 p-3 sm:bg-transparent sm:p-0">
        <PmDataList
          rows={shown}
          columns={columns}
          className={LIST_IN_CARD}
          maxHeightClassName="sm:max-h-[min(70vh,42rem)]"
          foot={
            <PmTableFoot
              left={
                <>
                  {remaining > 0
                    ? `Showing ${formatHubQty(shown.length)} of ${formatHubQty(matches.length)} lines`
                    : `${formatHubQty(matches.length)} line${matches.length === 1 ? "" : "s"}`}
                  {matchesValue > 0 ? ` · ${formatHubCurrency(matchesValue)}` : ""}
                </>
              }
              right={
                remaining > 0 ? (
                  <Button size="sm" variant="outline" className="h-9 text-xs sm:h-7" onClick={showMore}>
                    Show more ({formatHubQty(remaining)} left)
                  </Button>
                ) : undefined
              }
            />
          }
        />
      </div>
    );
  }

  return (
    <Card id="boq-lines" className="scroll-mt-20 overflow-hidden border-border/60">
      <CardHeader className="flex-row flex-wrap items-center gap-x-3 gap-y-2.5 space-y-0 border-b border-border/50 p-4">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <CardTitle className="truncate text-[15px] font-bold">{theme.title} BOQ</CardTitle>
          <InfoTip label={`About the ${scopeWord} BOQ`}>
            Every {scopeWord} BOQ line with what Daily Progress has booked against it, what the JMCs
            have certified and who holds the work order. The dark tick on a bar is where the
            projections say the line should be today. Under way lists the lines planned, worked or
            certified, worst shortfall first; All lines lists the whole BOQ in SL No order.
          </InfoTip>
        </div>
        {fullBoqHref ? (
          <Link
            href={fullBoqHref}
            className="shrink-0 text-xs font-bold text-primary no-underline sm:order-last"
          >
            Full BOQ →
          </Link>
        ) : null}
        {hasLines && !isLoading ? (
          <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
            <Tabs value={view} onValueChange={(next) => setChosenView(next as BoqView)}>
              <TabsList className="h-8">
                <TabsTrigger value="underWay" className="text-xs tabular-nums">
                  Under way ({formatHubQty(underWay.length)})
                </TabsTrigger>
                <TabsTrigger value="all" className="text-xs tabular-nums">
                  <span className="sm:hidden">All</span>
                  <span className="hidden sm:inline">All lines</span>
                  &nbsp;({formatHubQty(boqLines.length)})
                </TabsTrigger>
              </TabsList>
            </Tabs>
            <div className="relative min-w-0 flex-1 sm:w-56 sm:flex-none">
              <Search
                aria-hidden
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search lines"
                aria-label={`Search the ${scopeWord} BOQ lines`}
                className="h-8 pl-8 text-xs"
              />
            </div>
          </div>
        ) : null}
      </CardHeader>
      <CardContent className="p-0">{body}</CardContent>
    </Card>
  );
}
