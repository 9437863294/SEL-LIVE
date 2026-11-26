"use client";

/**
 * Site targets — each month's targets for the site, and how each is broken down.
 *
 * A BOQ item's target for a month is what the main module's projections plan for it in that month
 * (`buildDprSiteTargets`, whatever period the projections were set at), so nothing is typed twice.
 * Planners and site leads split it into sub-items, and those into sub-items of their own, for the
 * site to record its daily work against — each item's breakdown on a page of its own
 * (`site-breakdown-editor.tsx`, `dpr/site/targets/breakdown`). Quantities there are for one unit of
 * the parent, so a breakdown follows the target by itself; every parent follows its children.
 *
 * Props only — no Firebase, auth or router — so a probe can render it with fabricated data. The
 * page (`dpr/site/targets/page.tsx`) keeps the month and scope in the URL and does the writes.
 */

import { useMemo } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, ListTree, Split, Target, TriangleAlert } from "lucide-react";
import type { DprScope } from "@/lib/project-management-dpr";
import { DPR_BASE_PATH } from "@/lib/project-management-dpr";
import type { DprSettings } from "@/lib/project-management-dpr-plan";
import {
  buildDprSiteTargets,
  checkDprSitePlan,
  dprMonthOf,
  dprMonthRange,
  formatDprMonth,
  indexDprSiteProgress,
  shiftDprMonth,
  type DprSiteTarget,
} from "@/lib/project-management-dpr-site";
import type { DprBoqItem, DprDataState } from "@/components/project-management/dpr/use-dpr-data";
import type { DprSiteDataState } from "@/components/project-management/dpr/use-dpr-site-data";
import { dprSiteBreakdownHref } from "@/components/project-management/dpr/site-breakdown-editor";
import {
  DprScopeTabs,
  dprHref,
  dprScopeTone,
  formatPct,
  formatQtyAt,
} from "@/components/project-management/dpr/dpr-shell";
import { breakdownTitle } from "@/components/project-management/dpr/dpr-indent";
import {
  DprFigureTile,
  DprReportCard,
  DprReportPill,
  DprReportZero,
  DprSlNoPill,
  dprSlNoColumnWidth,
} from "@/components/project-management/dpr/reports-parts";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

type TargetStateKind = "none" | "ok" | "check" | "fix" | "orphan";

interface TargetState {
  kind: TargetStateKind;
  label: string;
  tone: "neutral" | "success" | "warning" | "danger";
  /** What the chip means, for its tooltip. */
  detail: string;
}

/**
 * A breakdown carried over from an earlier month (`resolveDprSitePlan`): the site records against it
 * already; editing it adjusts this month on.
 */
function CarriedOver({ from }: { from?: string | null }) {
  if (!from) return null;
  return (
    <span
      className="shrink-0 whitespace-nowrap rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10.5px] font-bold text-violet-700"
      title={`Broken down in ${formatDprMonth(from)} and carried over: no need to break it down again. Edit it to adjust it for this month on.`}
    >
      From {formatDprMonth(from)}
    </span>
  );
}

/**
 * How a target's breakdown stands: broken down, broken down with something worth a look (a part
 * that cannot be completed through its sub-items, say), needing a fix, or not broken down at all.
 * Quantities are per unit of the parent, so there is no "allocated" to compare with the target.
 */
function readTargetState(
  target: DprSiteTarget<DprBoqItem>,
  input: {
    month: string;
    settings: Pick<DprSettings, "wholeNumberUnits">;
    recorded: ReadonlySet<string>;
  },
): TargetState {
  if (!(target.target > 0)) {
    return {
      kind: "orphan",
      label: "No projection this month",
      tone: "danger",
      detail: `It has a breakdown for ${formatDprMonth(input.month)} but nothing projected in the month any more. Set its projection again, or clear the breakdown.`,
    };
  }
  if (target.tree.ordered.length === 0) {
    return {
      kind: "none",
      label: "Not broken down",
      tone: "neutral",
      detail: "The site records against the item itself.",
    };
  }
  // The tree's sub-items are already per unit of their parent (an older breakdown read as it meant).
  const check = checkDprSitePlan({
    nodes: target.tree.ordered,
    target: target.target,
    item: target.item,
    month: input.month,
    settings: input.settings,
    recorded: input.recorded,
  });
  if (check.errors.length > 0) {
    return { kind: "fix", label: "Needs fixing", tone: "danger", detail: check.errors.join(" ") };
  }
  if (check.warnings.length > 0) {
    return { kind: "check", label: "Check breakdown", tone: "warning", detail: check.warnings.join(" ") };
  }
  const count = target.allocation.subItems;
  return {
    kind: "ok",
    label: `Broken down · ${count} sub-item${count === 1 ? "" : "s"}`,
    tone: "success",
    detail: `The site records against ${target.allocation.leaves} of them; the month's planned figures follow the target.`,
  };
}

export interface DprSiteTargetsViewProps {
  /** The register as `useDprData` gives it; only these parts are read. */
  data: Pick<DprDataState, "boqItems" | "plan" | "settings" | "decimalsFor" | "isLoading" | "projectName">;
  /** Site progress's own records, as `useDprSiteData` gives them. */
  site: Pick<DprSiteDataState, "plans" | "entries" | "isLoading" | "loadError">;
  mappingId: string;
  /** "2026-11". The page keeps it in the URL. */
  month: string;
  scope: DprScope | "All";
  onChange: (next: { month?: string; scope?: DprScope | "All" }) => void;
  /** May split targets into sub-items (Site progress › Break Down). */
  canBreakDown: boolean;
  /** May open the main module's screens (DPR › View): the empty state then links to Projections. */
  canViewMain?: boolean;
  /** Today, fixed by the page. */
  today: string;
}

export function DprSiteTargetsView({
  data,
  site,
  mappingId,
  month,
  scope,
  onChange,
  canBreakDown,
  canViewMain = false,
  today,
}: DprSiteTargetsViewProps) {
  const { boqItems, plan, settings, decimalsFor } = data;

  const progress = useMemo(() => indexDprSiteProgress(site.entries), [site.entries]);
  const targets = useMemo(
    () =>
      buildDprSiteTargets({
        items: boqItems,
        plan,
        plans: site.plans,
        month,
        scope: scope === "All" ? undefined : scope,
        progress,
      }),
    [boqItems, plan, site.plans, month, scope, progress],
  );
  const states = useMemo(
    () =>
      new Map(
        targets.map((target) => [
          target.item.id,
          readTargetState(target, {
            month,
            settings,
            // Locks count this month's site entries only (a carried-over breakdown's past is its own month's).
            recorded: progress.recordedNodesIn(dprMonthRange(month)),
          }),
        ]),
      ),
    [targets, month, settings, progress],
  );

  const summary = useMemo(() => {
    let projected = 0;
    let brokenDown = 0;
    let subItems = 0;
    let blocking = 0;
    let partial = 0;
    for (const target of targets) {
      if (target.target > 0) projected += 1;
      if (target.tree.ordered.length > 0) {
        brokenDown += 1;
        subItems += target.tree.ordered.length;
      }
      const kind = states.get(target.item.id)?.kind;
      if (kind === "fix" || kind === "orphan") blocking += 1;
      else if (kind === "check") partial += 1;
    }
    return { projected, brokenDown, subItems, blocking, partial };
  }, [targets, states]);

  const slNoWidth = useMemo(
    () => dprSlNoColumnWidth(targets.map((target) => target.item.boqSlNo || target.item.erpSlNo)),
    [targets],
  );
  /** Each item's breakdown opens on a page of its own, carrying the month and the list's scope. */
  const breakdownHref = (target: DprSiteTarget<DprBoqItem>) =>
    dprSiteBreakdownHref(mappingId, { month, boqItemId: target.item.id, scope });

  const monthText = formatDprMonth(month);
  const actionLabel = (target: DprSiteTarget<DprBoqItem>) =>
    !canBreakDown ? "View" : target.tree.ordered.length > 0 ? "Edit breakdown" : "Break down";
  const qty = (value: number, unit: string) => formatQtyAt(value, decimalsFor(unit));
  const donePct = (target: DprSiteTarget<DprBoqItem>) =>
    target.target > 0 ? formatPct((target.done / target.target) * 100) : "—";
  const attentionDetail =
    summary.blocking + summary.partial === 0
      ? "Nothing to fix or check"
      : [
          summary.blocking > 0 ? `${summary.blocking} to fix` : "",
          summary.partial > 0 ? `${summary.partial} to check` : "",
        ]
          .filter(Boolean)
          .join(" · ");

  return (
    <div className="min-w-0 space-y-4">
      <Card className="border-border/60">
        <CardContent className="p-4">
          {/* Month and scope on one line at their own height; they wrap only when narrow. */}
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label>Month</Label>
              <MonthStepper month={month} today={today} onChange={(next) => onChange({ month: next })} />
            </div>
            <div className="min-w-0 max-w-full space-y-1.5 overflow-x-auto">
              <Label>Scope</Label>
              <DprScopeTabs value={scope} onChange={(next) => onChange({ scope: next })} includeAll asField />
            </div>
          </div>
        </CardContent>
      </Card>

      {site.loadError ? (
        <Card className="border-destructive/40">
          <CardContent className="p-4 text-sm text-destructive">{site.loadError}</CardContent>
        </Card>
      ) : null}

      {data.isLoading || site.isLoading ? (
        <div className="space-y-4" aria-busy="true">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {Array.from({ length: 3 }).map((_, index) => (
              <Skeleton key={index} className="h-20 w-full" />
            ))}
          </div>
          <Skeleton className="h-80 w-full" />
        </div>
      ) : (
        <>
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <DprFigureTile
              icon={Target}
              colours={["#8b5cf6", "#6d28d9"]}
              label="Targets"
              value={summary.projected}
              detail={`Projected for ${monthText}`}
            />
            <DprFigureTile
              icon={Split}
              colours={["#10b981", "#047857"]}
              label="Broken down"
              value={`${summary.brokenDown} / ${targets.length}`}
              detail={`${summary.subItems} sub-item${summary.subItems === 1 ? "" : "s"} in all`}
            />
            <DprFigureTile
              icon={TriangleAlert}
              colours={["#f97316", "#c2410c"]}
              label="Need attention"
              value={summary.blocking + summary.partial}
              detail={attentionDetail}
              alert={summary.blocking > 0 ? "danger" : summary.partial > 0 ? "warning" : undefined}
            />
          </section>

          <DprReportCard
            icon={ListTree}
            colours={["#8b5cf6", "#6d28d9"]}
            title={`Targets for ${monthText}`}
            subtitle={`${targets.length} BOQ item${targets.length === 1 ? "" : "s"}${scope === "All" ? "" : ` · ${scope}`}`}
            aside={
              <InfoTip label="How site targets work">
                A BOQ item&apos;s target is what Projections plan for it in the month, whatever period they were set
                at. Break it down into sub-items (and sub-items of those) for the site to record its daily work
                against — each with its quantity for ONE unit of its parent (for a 100 m road, what 1 m takes), so the
                month&apos;s planned figures follow the target by themselves. The site enters only the lowest
                sub-items; every parent follows its children. An item left as it is is recorded against directly.
              </InfoTip>
            }
          >
            {targets.length === 0 ? (
              <div>
                <DprReportZero
                  icon={Target}
                  colours={["#8b5cf6", "#6d28d9"]}
                  glow={["rgba(139, 92, 246, 0.35)", "rgba(16, 185, 129, 0.3)"]}
                  title={`Nothing projected for ${monthText}`}
                  text="A BOQ item appears here once Projections plan work for it in the month. Its projection for the month is its target, and its breakdown divides that."
                />
                {canViewMain ? (
                  <div className="-mt-6 flex justify-center pb-6">
                    <Button asChild variant="outline" size="sm">
                      <Link href={dprHref(`${DPR_BASE_PATH}/targets`, mappingId)}>Open Projections</Link>
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : (
              <>
                {/* Wide screens: one line per item. */}
                <div className="hidden min-w-0 md:block">
                  <Table stickyHeader containerClassName="max-h-[70vh]" className="min-w-[1140px] table-fixed">
                    <colgroup>
                      <col style={{ width: slNoWidth }} />
                      <col />
                      <col className="w-[76px]" />
                      <col className="w-[120px]" />
                      <col className="w-[220px]" />
                      <col className="w-[92px]" />
                      <col className="w-[150px]" />
                      <col className="w-[156px]" />
                    </colgroup>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="truncate">SL No</TableHead>
                        <TableHead className="truncate">BOQ item</TableHead>
                        <TableHead className="truncate">Unit</TableHead>
                        <TableHead className="truncate text-right" title="What Projections plan for the item in the month">
                          Target
                        </TableHead>
                        <TableHead className="truncate">Breakdown</TableHead>
                        <TableHead className="truncate text-right" title="Sub-items at every level">
                          Sub-items
                        </TableHead>
                        <TableHead
                          className="truncate text-right"
                          title="Submitted, approved or pushed site entries this month, in the item's unit — followed up from its sub-items"
                        >
                          Done this month
                        </TableHead>
                        <TableHead>
                          <span className="sr-only">Action</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {targets.map((target) => {
                        const { item } = target;
                        const state = states.get(item.id);
                        const broken = target.tree.ordered.length > 0;
                        return (
                          <TableRow key={item.id}>
                            <TableCell className="py-1.5">
                              <DprSlNoPill slNo={item.boqSlNo || item.erpSlNo || ""} seed={item.id} />
                            </TableCell>
                            <TableCell className="text-sm">
                              <span className="flex min-w-0 items-center gap-2">
                                <span className="min-w-0 truncate" title={breakdownTitle(item)}>
                                  {item.description || "BOQ item"}
                                </span>
                                <CarriedOver from={target.inheritedFrom} />
                                {scope === "All" ? (
                                  <StatusBadge status={item.scope} tone={dprScopeTone(item.scope)} className="shrink-0" />
                                ) : null}
                              </span>
                            </TableCell>
                            <TableCell className="truncate text-sm" title={item.unit}>
                              {item.unit || "—"}
                            </TableCell>
                            <TableCell
                              className={cn(
                                "truncate text-right text-sm font-semibold tabular-nums",
                                !(target.target > 0) && "text-rose-600",
                              )}
                            >
                              {qty(target.target, item.unit)}
                            </TableCell>
                            <TableCell className="truncate">
                              {state ? (
                                <span title={state.detail}>
                                  <DprReportPill tone={state.tone}>{state.label}</DprReportPill>
                                </span>
                              ) : null}
                            </TableCell>
                            <TableCell
                              className="truncate text-right text-sm tabular-nums"
                              title={broken ? `${target.allocation.leaves} the site records against` : undefined}
                            >
                              {broken ? target.allocation.subItems : <span className="text-muted-foreground">—</span>}
                            </TableCell>
                            <TableCell className="truncate text-right text-sm tabular-nums">
                              {qty(target.done, item.unit)}
                              <span className="ml-1.5 text-xs text-muted-foreground">{donePct(target)}</span>
                            </TableCell>
                            <TableCell className="py-1.5 text-right">
                              <Button asChild variant="outline" size="sm" className="max-w-full">
                                <Link href={breakdownHref(target)}>
                                  <Split className="mr-1.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                  <span className="truncate">{actionLabel(target)}</span>
                                </Link>
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>

                {/* Phones: a card per item. */}
                <ul className="divide-y divide-border/60 md:hidden">
                  {targets.map((target) => {
                    const { item } = target;
                    const state = states.get(item.id);
                    const broken = target.tree.ordered.length > 0;
                    return (
                      <li key={item.id} className="space-y-2.5 px-4 py-3">
                        <div className="flex items-start gap-2">
                          <DprSlNoPill slNo={item.boqSlNo || item.erpSlNo || ""} seed={item.id} className="mt-0.5 shrink-0" />
                          <span className="line-clamp-2 min-w-0 flex-1 text-sm font-semibold" title={breakdownTitle(item)}>
                            {item.description || "BOQ item"}
                          </span>
                          <CarriedOver from={target.inheritedFrom} />
                          {scope === "All" ? (
                            <StatusBadge status={item.scope} tone={dprScopeTone(item.scope)} className="shrink-0" />
                          ) : null}
                        </div>
                        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                          <CardFigure label="Target" value={`${qty(target.target, item.unit)} ${item.unit}`} danger={!(target.target > 0)} />
                          <CardFigure label="Sub-items" value={broken ? String(target.allocation.subItems) : "—"} />
                          <CardFigure
                            label="Done this month"
                            value={`${qty(target.done, item.unit)} ${item.unit} · ${donePct(target)}`}
                          />
                        </dl>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          {state ? (
                            <span title={state.detail}>
                              <DprReportPill tone={state.tone}>{state.label}</DprReportPill>
                            </span>
                          ) : (
                            <span />
                          )}
                          <Button asChild variant="outline" size="sm">
                            <Link href={breakdownHref(target)}>
                              <Split className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                              {actionLabel(target)}
                            </Link>
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </DprReportCard>
        </>
      )}

    </div>
  );
}

/** Back a month, the month, on a month; and a way back to this month from any other. */
function MonthStepper({ month, today, onChange }: { month: string; today: string; onChange: (next: string) => void }) {
  const current = dprMonthOf(today);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="h-[var(--control-h,2.5rem)] w-[var(--control-h,2.5rem)]"
        aria-label="Previous month"
        onClick={() => onChange(shiftDprMonth(month, -1))}
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </Button>
      <div
        className="flex h-[var(--control-h,2.5rem)] min-w-[7.5rem] items-center justify-center rounded-md border border-input bg-background px-3 text-sm font-bold tabular-nums"
        aria-live="polite"
      >
        {formatDprMonth(month)}
      </div>
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="h-[var(--control-h,2.5rem)] w-[var(--control-h,2.5rem)]"
        aria-label="Next month"
        onClick={() => onChange(shiftDprMonth(month, 1))}
      >
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </Button>
      {month !== current ? (
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange(current)}>
          This month
        </Button>
      ) : null}
    </div>
  );
}

/** A label over a figure, in a phone card's grid. */
function CardFigure({ label, value, danger = false }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-muted-foreground">{label}</dt>
      <dd className={cn("truncate font-semibold tabular-nums", danger && "text-rose-600")} title={value}>
        {value}
      </dd>
    </div>
  );
}
