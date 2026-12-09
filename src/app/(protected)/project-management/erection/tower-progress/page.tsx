"use client";

/**
 * Tower Progress dashboard — the project's live position, tower by tower.
 *
 * Nothing here is entered or maintained: every figure is derived from the tower register and the
 * progress-update history, so it moves the moment a site engineer records work. Figures and charts
 * only (the user's rule for sidebar modules: the first page is a dashboard, never a page of links) —
 * the sidebar is where the screens are.
 *
 * The activities are the project's own (Settings › Activities), so every tile, bar and table row
 * here follows its list rather than a fixed six.
 */

import { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BarChart3,
  Camera,
  CheckCircle2,
  Gauge,
  Layers,
  ListTree,
  Loader2,
  RadioTower,
  RefreshCw,
  Upload,
  UtilityPole,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { approveWaitingTowerUpdates } from "@/lib/project-management-tower-service";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  ACTIVITY_ROUTE_SEGMENTS,
  TOWER_ACTIVITY_LIST,
  activityDefinition,
  formatKm,
  formatTowerDate,
  towerLabel,
  towerProgressHref,
  type ActivitySummary,
} from "@/lib/project-management-tower-progress";
import { buildLatestPhotoRows } from "@/lib/project-management-tower-reports";
import { TowerPictorialView } from "@/components/project-management/tower-progress/line-view";
import { useTowerProgress } from "@/components/project-management/tower-progress/tower-progress-provider";
import { useTowerProgressBack } from "@/components/project-management/tower-progress/module-layout-shell";
import {
  ACTIVITY_STATUS_TONE,
  EmptyState,
  HERO_PRIMARY_BUTTON,
  HERO_SECONDARY_BUTTON,
  TowerProgressGuard,
  TowerProgressHero,
  TowerProgressShell,
  TowerReportPhoto,
} from "@/components/project-management/tower-progress/tower-progress-ui";
import {
  ActivityAccentChip,
  TP_COLOURS,
  TpCallout,
  TpCard,
  TpFigureRow,
  TpFigureTile,
  TpPill,
} from "@/components/project-management/tower-progress/pages-parts";
import { StatusBadge } from "@/components/shared/status-badge";

export default function TowerProgressDashboardPage() {
  return (
    <TowerProgressGuard>
      <Dashboard />
    </TowerProgressGuard>
  );
}

/** The four parts of an activity's stacked bar, in the order they are drawn. */
const BAR_PARTS = [
  { key: "completed", label: "Completed", className: "bg-emerald-500" },
  { key: "inProgress", label: "In progress", className: "bg-sky-500" },
  { key: "hold", label: "On hold", className: "bg-amber-500" },
  { key: "blocked", label: "Blocked", className: "bg-rose-500" },
] as const;

function barParts(activity: ActivitySummary) {
  return BAR_PARTS.map((part) => ({ ...part, value: activity[part.key] })).filter(
    (part) => part.value > 0,
  );
}

/** The dashboard's tabs: the figures, and the line drawn tower by tower (the user, 2026-12-02: "keep
 *  this in this page with different tab"). The open one stays in the address (`?view=pictorial`). */
const DASHBOARD_VIEWS = [
  { key: "overview", label: "Overview", icon: Gauge },
  { key: "pictorial", label: "Pictorial", icon: UtilityPole },
] as const;
type DashboardView = (typeof DASHBOARD_VIEWS)[number]["key"];

function Dashboard() {
  const { mappingId, project, actor, towers, updates, summary, permissions, reload, error, towerById } =
    useTowerProgress();
  const back = useTowerProgressBack();
  const { toast } = useToast();
  const [isApproving, setIsApproving] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const view: DashboardView = searchParams?.get("view") === "pictorial" ? "pictorial" : "overview";
  const showView = (next: DashboardView) =>
    router.replace(
      next === "overview" ? towerProgressHref(mappingId) : `${towerProgressHref(mappingId)}&view=${next}`,
      { scroll: false },
    );

  const pendingVerification = updates.filter((update) => update.verificationState === "Pending");
  const canApproveWaiting = permissions.verifyProgress && Boolean(project && actor);
  const approveWaiting = async () => {
    if (!project || !actor) return;
    setIsApproving(true);
    try {
      const approved = await approveWaitingTowerUpdates(project, updates, actor);
      toast({ title: `${approved} update${approved === 1 ? "" : "s"} approved` });
      await reload();
    } catch (approveError) {
      console.error("Failed to approve the waiting updates:", approveError);
      toast({
        title: "Not approved",
        description: "The waiting updates could not be approved. Try again.",
        variant: "destructive",
      });
    } finally {
      setIsApproving(false);
    }
  };
  const latestPhotos = buildLatestPhotoRows(towers, updates)
    .filter((row) => row.photo)
    .slice(0, 8);
  const hasSpanWork = summary.activities.some((activity) => activity.measure === "span");

  return (
    <TowerProgressShell>
      <TowerProgressHero
        title="Tower Progress"
        icon={RadioTower}
        backTo={back.href}
        inlineActions
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => void reload()}
              aria-label="Refresh"
              title="Refresh"
              className={cn(HERO_SECONDARY_BUTTON, "px-3")}
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
            {permissions.viewReports ? (
              <Button variant="outline" asChild className={cn(HERO_SECONDARY_BUTTON, "max-sm:px-3")}>
                <Link href={towerProgressHref(mappingId, "reports")} aria-label="Reports">
                  <BarChart3 className="h-4 w-4 sm:mr-2" />
                  <span className="hidden sm:inline">Reports</span>
                </Link>
              </Button>
            ) : null}
            <Button asChild className={cn(HERO_PRIMARY_BUTTON, "max-sm:px-3")}>
              <Link href={towerProgressHref(mappingId, "towers")} aria-label="Tower register">
                <ListTree className="h-4 w-4 sm:mr-2" />
                <span className="hidden sm:inline">Towers</span>
              </Link>
            </Button>
          </>
        }
      />

      {towers.length ? (
        <div
          className="inline-flex max-w-full overflow-x-auto rounded-xl border border-border/60 bg-muted p-1"
          role="tablist"
          aria-label="Dashboard"
        >
          {DASHBOARD_VIEWS.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={view === key}
              onClick={() => showView(key)}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition",
                view === key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      ) : null}

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Register unavailable</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {/* Verification was dropped (the user, 2026-12-04): what was still waiting is approved in one
          go, and this notice goes once nothing waits. */}
      {pendingVerification.length ? (
        <TpCallout
          tone="warning"
          title={`${pendingVerification.length} update${pendingVerification.length === 1 ? " is" : "s are"} still waiting for verification`}
          action={
            canApproveWaiting ? (
              <Button size="sm" onClick={() => void approveWaiting()} disabled={isApproving}>
                {isApproving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                Approve them all
              </Button>
            ) : undefined
          }
        >
          Tower Progress no longer uses verification — new progress counts as approved the moment it is
          recorded. Approve these so they count the same way.
          {canApproveWaiting ? "" : " Someone with the Verify progress permission can approve them here."}
        </TpCallout>
      ) : null}

      {!towers.length ? (
        <TpCard icon={ListTree} title="No towers yet">
          <EmptyState
            title="The dashboard fills in from the tower register"
            description="Add towers one at a time or several at once, or import the client's schedule as a spreadsheet — tower number, type, location, coordinates and contractor."
            action={
              permissions.addTower || permissions.importTowers ? (
                <Button asChild>
                  <Link
                    href={towerProgressHref(mappingId, permissions.addTower ? "towers/new" : "towers")}
                  >
                    <Upload className="mr-2 h-4 w-4" />
                    Set up the tower register
                  </Link>
                </Button>
              ) : undefined
            }
          />
        </TpCard>
      ) : view === "pictorial" ? (
        <TowerPictorialView />
      ) : (
        <>
          <TpFigureRow count={5}>
            <TpFigureTile
              icon={RadioTower}
              colours={TP_COLOURS.ember}
              label="Total towers"
              value={summary.totalTowers}
              detail={`${summary.totalSpans} spans`}
            />
            <TpFigureTile
              icon={Gauge}
              colours={TP_COLOURS.violet}
              label="Overall progress"
              value={`${summary.overallProgressPct}%`}
              detail={`Across ${TOWER_ACTIVITY_LIST.length} activities`}
            />
            <TpFigureTile
              icon={CheckCircle2}
              colours={TP_COLOURS.emerald}
              label="Fully completed"
              value={summary.fullyCompletedTowers}
              detail={`of ${summary.totalTowers} towers`}
            />
            <TpFigureTile
              icon={AlertTriangle}
              colours={TP_COLOURS.rose}
              label="Blocked towers"
              value={summary.blockedTowers}
              detail="Need intervention"
              alert={summary.blockedTowers > 0 ? "danger" : undefined}
            />
            <TpFigureTile
              icon={Camera}
              colours={TP_COLOURS.amber}
              label="No photo evidence"
              value={summary.towersWithoutEvidence}
              detail="Done without photos"
              alert={summary.towersWithoutEvidence > 0 ? "warning" : undefined}
            />
          </TpFigureRow>

          {/* ── Activity completion: one tile per activity, each opening that trade's screen ── */}
          <TpCard
            icon={Layers}
            colours={TP_COLOURS.violet}
            title="Activity completion"
            pill={<TpPill tone="neutral">{summary.activities.length}</TpPill>}
            tip={
              hasSpanWork
                ? `Span activities are counted against spans, not towers — a ${summary.totalTowers}-tower line has ${summary.totalSpans} spans.`
                : undefined
            }
          >
            {/* Cells, not cards inside the card: one row of every activity on a wide screen, split by
                hairlines (the card's border colour showing through a 1px gap). Each cell grows to fill
                its row, so a row is never left with a hole — five on a laptop wrap 3 + 2, not 3 + an
                empty slot (the user, 2026-12-04: "this part not looks good"). */}
            <div className="flex flex-wrap gap-px bg-border/60">
              {summary.activities.map((activity) => {
                const definition = activityDefinition(activity.activity);
                return (
                  <Link
                    key={activity.activity}
                    href={towerProgressHref(
                      mappingId,
                      `activity/${ACTIVITY_ROUTE_SEGMENTS[activity.activity] ?? activity.activity}`,
                    )}
                    className="flex min-w-0 flex-1 basis-44 flex-col gap-2.5 bg-card px-4 py-3.5 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <ActivityAccentChip accent={definition.accent} icon={Layers} className="h-7 w-7 rounded-lg" />
                      <p className="min-w-0 flex-1 truncate text-sm font-bold">{activity.label}</p>
                      <span className="shrink-0 text-xl font-extrabold leading-none tabular-nums">
                        {activity.completionPct}%
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn("h-full rounded-full bg-gradient-to-r", definition.accent)}
                        style={{ width: `${activity.completionPct}%` }}
                      />
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {activity.completed} of {activity.total}
                      {activity.measure === "span" ? " spans" : " towers"}
                      {activity.measure === "span" && activity.quantityM > 0
                        ? ` · ${formatKm(activity.quantityM)}`
                        : ""}
                    </p>
                  </Link>
                );
              })}
            </div>
          </TpCard>

          {/* ── Where the line stands: a stacked bar per activity ──────────────────────────── */}
          <TpCard
            icon={BarChart3}
            colours={TP_COLOURS.indigo}
            title="Status by activity"
            aside={
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold text-muted-foreground">
                {BAR_PARTS.map((part) => (
                  <span key={part.key} className="inline-flex items-center gap-1.5">
                    <span className={cn("h-2.5 w-2.5 rounded-sm", part.className)} aria-hidden="true" />
                    {part.label}
                  </span>
                ))}
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-muted" aria-hidden="true" />
                  Not started
                </span>
              </div>
            }
          >
            <div className="space-y-3 p-4 sm:p-5">
              {summary.activities.map((activity) => {
                const parts = barParts(activity);
                const description = [
                  ...parts.map((part) => `${part.label} ${part.value}`),
                  `Not started or ready ${Math.max(
                    0,
                    activity.total - parts.reduce((sum, part) => sum + part.value, 0),
                  )}`,
                ].join(", ");
                return (
                  <div key={activity.activity} className="grid grid-cols-1 gap-1 sm:grid-cols-[11rem_minmax(0,1fr)_3.5rem] sm:items-center sm:gap-3">
                    <span className="truncate text-xs font-bold">{activity.label}</span>
                    <div
                      className="flex h-3.5 overflow-hidden rounded-full bg-muted"
                      role="img"
                      aria-label={`${activity.label}: ${description}`}
                      title={description}
                    >
                      {activity.total > 0
                        ? parts.map((part) => (
                            <div
                              key={part.key}
                              className={part.className}
                              style={{ width: `${Math.min(100, (part.value / activity.total) * 100)}%` }}
                            />
                          ))
                        : null}
                    </div>
                    <span className="text-right text-xs font-extrabold tabular-nums max-sm:hidden">
                      {activity.completionPct}%
                    </span>
                  </div>
                );
              })}
            </div>
          </TpCard>

          {/* ── Tower status summary ───────────────────────────────────────────────────────── */}
          <TpCard
            icon={ListTree}
            colours={TP_COLOURS.ember}
            title="Tower status summary"
            aside={
              permissions.viewReports ? (
                <Button variant="outline" size="sm" asChild>
                  <Link href={towerProgressHref(mappingId, "reports/tower-status")}>
                    Tower status report
                  </Link>
                </Button>
              ) : undefined
            }
          >
            {/* A cross-tab — the columns are the point — so it scrolls sideways on a phone with
                the activity pinned, rather than becoming a card of eight numbers per activity. */}
            <p className="px-4 pt-2 text-xs text-muted-foreground sm:hidden">
              Swipe sideways to see all columns
            </p>
            <div className="overflow-x-auto">
              <Table className="min-w-[720px]">
                <TableHeader>
                  <TableRow>
                    {/* Pinned cells need an opaque fill, or the scrolled columns show through. */}
                    <TableHead className="sticky left-0 z-10 bg-slate-100">Activity</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead className="text-right">Completed</TableHead>
                    <TableHead className="text-right">In Progress</TableHead>
                    <TableHead className="text-right">Pending</TableHead>
                    <TableHead className="text-right">Blocked</TableHead>
                    <TableHead className="text-right">On Hold</TableHead>
                    <TableHead className="text-right">No evidence</TableHead>
                    <TableHead className="text-right">%</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {summary.activities.map((activity) => (
                    <TableRow key={activity.activity}>
                      <TableCell className="sticky left-0 z-10 bg-card font-medium">
                        {activity.label}
                        {activity.measure === "span" ? (
                          <span className="ml-1 text-xs text-muted-foreground">(spans)</span>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{activity.total}</TableCell>
                      <TableCell className="text-right tabular-nums">{activity.completed}</TableCell>
                      <TableCell className="text-right tabular-nums">{activity.inProgress}</TableCell>
                      <TableCell className="text-right tabular-nums">{activity.pending}</TableCell>
                      <TableCell
                        className={cn(
                          "text-right tabular-nums",
                          activity.blocked > 0 && "font-semibold text-red-700",
                        )}
                      >
                        {activity.blocked}
                      </TableCell>
                      <TableCell
                        className={cn(
                          "text-right tabular-nums",
                          activity.hold > 0 && "font-semibold text-orange-700",
                        )}
                      >
                        {activity.hold}
                      </TableCell>
                      <TableCell
                        className={cn(
                          "text-right tabular-nums",
                          activity.missingEvidence > 0 && "font-semibold text-amber-700",
                        )}
                      >
                        {activity.missingEvidence}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {activity.completionPct}%
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </TpCard>

          {/* ── Latest site photographs ────────────────────────────────────────────────────── */}
          {latestPhotos.length ? (
            <TpCard
              icon={Camera}
              colours={TP_COLOURS.sky}
              title="Latest site photographs"
              pill={<TpPill tone="neutral">{latestPhotos.length}</TpPill>}
              aside={
                permissions.viewReports ? (
                  <Button variant="outline" size="sm" asChild>
                    <Link href={towerProgressHref(mappingId, "reports/latest-photos")}>See all</Link>
                  </Button>
                ) : undefined
              }
            >
              {/* A swipeable strip on a phone — eight full-width photographs stacked one under
                  another would bury the rest of the dashboard — and the grid from `sm`. */}
              <div className="no-scrollbar flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto p-4 sm:grid sm:snap-none sm:grid-cols-2 sm:overflow-visible sm:p-5 lg:grid-cols-4">
                {latestPhotos.map((row) =>
                  row.photo ? (
                    <div key={row.towerId} className="w-[78%] shrink-0 snap-start space-y-1.5 sm:w-auto">
                      <div className="flex items-center justify-between gap-2">
                        <Link
                          href={towerProgressHref(mappingId, `towers/${row.towerId}`)}
                          className="truncate text-sm font-bold hover:underline"
                        >
                          {towerLabel({ towerNo: row.towerNo, locationNo: towerById(row.towerId)?.locationNo })}
                        </Link>
                        <StatusBadge status={row.status} tone={ACTIVITY_STATUS_TONE[row.status]} />
                      </div>
                      <TowerReportPhoto
                        url={row.photo.url}
                        towerNo={row.towerNo}
                        activity={row.activity}
                        progressDate={row.progressDate}
                        gps={row.photo.gps}
                        uploadedByName={row.uploadedByName}
                        verified={row.verified}
                      />
                      <p className="text-xs text-muted-foreground">
                        {row.activityLabel} · {formatTowerDate(row.progressDate)}
                      </p>
                    </div>
                  ) : null,
                )}
              </div>
            </TpCard>
          ) : null}
        </>
      )}
    </TowerProgressShell>
  );
}
