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
import { Split } from "lucide-react";
import type { DprScope } from "@/lib/project-management-dpr";
import { DPR_BASE_PATH, DPR_SCOPES } from "@/lib/project-management-dpr";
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
  DPR_TABS,
  dprHref,
  dprScopeTone,
  formatPct,
  formatQtyAt,
} from "@/components/project-management/dpr/dpr-shell";
import { breakdownTitle } from "@/components/project-management/dpr/dpr-indent";
import { DprReportPill, DprSlNoPill, dprSlNoColumnWidth } from "@/components/project-management/dpr/reports-parts";
import {
  DprCommandHeader,
  DprKpiCard,
  DprMonthStepper,
  DprScopePills,
  DprWorkCard,
  type DprDayPill,
} from "@/components/project-management/dpr/sheet-parts";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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

const TARGETS_TAB = DPR_TABS.find((tab) => tab.key === "siteTargets")!;
const SCOPE_OPTIONS: ReadonlyArray<DprScope | "All"> = ["All", ...DPR_SCOPES];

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

  const loading = data.isLoading || site.isLoading;
  const currentMonth = dprMonthOf(today);
  /** The header's pill: whether anything needs a planner's hand this month. */
  const pill: DprDayPill = loading
    ? { text: "Loading…", className: "bg-muted text-muted-foreground" }
    : targets.length === 0
      ? { text: `Nothing projected for ${monthText}`, className: "bg-muted text-muted-foreground" }
      : summary.blocking > 0
        ? { text: `${summary.blocking} to fix`, className: "bg-rose-100 text-rose-800" }
        : summary.partial > 0
          ? { text: `${summary.partial} to check`, className: "bg-amber-100 text-amber-800" }
          : { text: `${summary.brokenDown} of ${targets.length} broken down`, className: "bg-emerald-100 text-emerald-800" };

  return (
    <div className="min-w-0 space-y-4">
      {/* The compact header (`sheet-parts.tsx`): the month and the scope. */}
      <DprCommandHeader
        mappingId={mappingId}
        icon={TARGETS_TAB.icon}
        projectName={data.projectName}
        pill={pill}
        title={TARGETS_TAB.label}
        controls={
          <>
            <DprMonthStepper
              label={monthText}
              onPrevious={() => onChange({ month: shiftDprMonth(month, -1) })}
              onNext={() => onChange({ month: shiftDprMonth(month, 1) })}
              jump={month !== currentMonth ? { label: "This month", onClick: () => onChange({ month: currentMonth }) } : null}
            />
            <DprScopePills
              value={scope}
              options={SCOPE_OPTIONS}
              onChange={(next) => onChange({ scope: next })}
              labelOf={(option) => (option === "All" ? "All scopes" : option)}
            />
          </>
        }
      />

      {site.loadError ? (
        <Card className="border-destructive/40">
          <CardContent className="p-4 text-sm text-destructive">{site.loadError}</CardContent>
        </Card>
      ) : null}

      {loading ? (
        <div className="space-y-4" aria-busy="true">
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            {Array.from({ length: 3 }).map((_, index) => (
              <Skeleton key={index} className="h-[74px] w-full rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-80 w-full rounded-xl" />
        </div>
      ) : (
        <>
          {/* Three to a row at every width: short figures, so they fit a phone too. */}
          <section className="grid grid-cols-3 gap-2 sm:gap-3">
            <DprKpiCard label="Targets" value={String(summary.projected)} detail={`Projected for ${monthText}`} />
            <DprKpiCard
              label="Broken down"
              value={`${summary.brokenDown} / ${targets.length}`}
              valueClassName="text-emerald-700 dark:text-emerald-300"
              detail={`${summary.subItems} sub-item${summary.subItems === 1 ? "" : "s"} in all`}
            />
            <DprKpiCard
              label="Need attention"
              value={String(summary.blocking + summary.partial)}
              valueClassName={
                summary.blocking > 0
                  ? "text-rose-700 dark:text-rose-300"
                  : summary.partial > 0
                    ? "text-amber-700 dark:text-amber-300"
                    : undefined
              }
              detail={attentionDetail}
            />
          </section>

          <DprWorkCard
            title={`Targets for ${monthText}`}
            subtitle={`${targets.length} BOQ item${targets.length === 1 ? "" : "s"}${scope === "All" ? "" : ` · ${scope}`}`}
            info={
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
              <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
                <p className="text-sm font-semibold">Nothing projected for {monthText}</p>
                <p className="max-w-md text-xs text-muted-foreground">
                  A BOQ item appears here once Projections plan work for it in the month. Its projection for the month is
                  its target, and its breakdown divides that.
                </p>
                {canViewMain ? (
                  <Button asChild variant="outline" size="sm" className="mt-1">
                    <Link href={dprHref(`${DPR_BASE_PATH}/targets`, mappingId)}>Open Projections</Link>
                  </Button>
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

                {/* Phones (and tablets): a light card per item — the item, its figures in a strip,
                    where its breakdown stands and the way to it. */}
                <ul className="divide-y divide-border/60 md:hidden">
                  {targets.map((target) => {
                    const { item } = target;
                    const state = states.get(item.id);
                    const broken = target.tree.ordered.length > 0;
                    return (
                      <li key={item.id} className="px-3 py-2.5">
                        <div className="flex items-start gap-2">
                          <DprSlNoPill slNo={item.boqSlNo || item.erpSlNo || ""} seed={item.id} className="mt-px shrink-0" />
                          <span className="line-clamp-2 min-w-0 flex-1 text-[13px] font-semibold leading-snug" title={breakdownTitle(item)}>
                            {item.description || "BOQ item"}
                          </span>
                          {scope === "All" ? (
                            <StatusBadge status={item.scope} tone={dprScopeTone(item.scope)} className="shrink-0" />
                          ) : null}
                        </div>
                        <dl className="mt-2 grid grid-cols-3 gap-x-2 rounded-lg bg-muted/40 px-2.5 py-1.5 text-[11px]">
                          <CardFigure label="Target" value={`${qty(target.target, item.unit)} ${item.unit}`} danger={!(target.target > 0)} />
                          <CardFigure label="Sub-items" value={broken ? String(target.allocation.subItems) : "—"} />
                          <CardFigure label="Done" value={`${qty(target.done, item.unit)} · ${donePct(target)}`} />
                        </dl>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                          <span className="flex min-w-0 flex-wrap items-center gap-1">
                            {state ? (
                              <span title={state.detail}>
                                <DprReportPill tone={state.tone}>{state.label}</DprReportPill>
                              </span>
                            ) : null}
                            <CarriedOver from={target.inheritedFrom} />
                          </span>
                          <Button asChild variant="outline" size="sm" className="h-8 rounded-lg px-3 text-xs font-semibold">
                            <Link href={breakdownHref(target)}>
                              <Split className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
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
          </DprWorkCard>
        </>
      )}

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
