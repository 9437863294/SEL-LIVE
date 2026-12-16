"use client";

/**
 * Daily Progress — the module's dashboard.
 *
 * Figures and charts for the chosen scope and period, read from the register through the planning
 * engine (`src/lib/project-management-dpr-plan.ts`) and the dashboard's own builders
 * (`src/lib/project-management-dpr-dashboard.ts`). Projections are spread over working days, the
 * shorter of two overlapping projections owns the shared days, and quantities in different units
 * are never added: anything read across lines is each line's share of its own plan —
 * value-weighted when every line has a BOQ rate, the average of line percentages otherwise.
 *
 * The period picker offers the reports' long spans too (the user, 2026-12-15: "add the same periods to
 * the dashboard too"): This month, This FY, All time, Whole project, a financial year to step through.
 * The charts read any length: the plan bars go by week beyond a month and by month beyond half a
 * year, the site diary stays by day, and the filing calendar shows the last 13 weeks of a longer period.
 *
 * Only real register data is shown. Drafts are not counted anywhere; the filing calendar and the
 * recording status are the places a draft appears, as a draft.
 *
 * Recording status (under the headline) answers "when is the next actual due, and what was missed":
 * per scope, its recording schedule (Daily Progress › Settings), the last sheet, the next due day
 * and the gaps — rules in `src/lib/project-management-dpr-due.ts`. It follows the scope filter but
 * not the period: a gap is a gap whatever period is being read.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { DPR_SITE_BASE_PATH, DPR_SITE_PERMISSION_RESOURCE } from "@/lib/project-management-dpr-site";
import {
  Activity,
  BarChart3,
  CalendarClock,
  CalendarRange,
  HardHat,
  LineChart as LineChartIcon,
  ListChecks,
  Target,
  TriangleAlert,
  Users,
} from "lucide-react";
import { useAuthorization } from "@/hooks/useAuthorization";
import {
  DPR_BASE_PATH,
  DPR_PERMISSION_RESOURCE,
  DPR_SCOPES,
  buildDprHindrances,
  daysInRange,
  type DprPeriodType,
  type DprScope,
} from "@/lib/project-management-dpr";
import {
  buildDprBoard,
  buildDprShareTrend,
  dprCalendar,
  dprShortDate,
  isValidRange,
} from "@/lib/project-management-dpr-plan";
import {
  describeDprScheduleShort,
  dprIsRecordingDay,
  dprScheduleIsDaily,
  dprScopeScheduleOf,
} from "@/lib/project-management-dpr-schedule";
import {
  buildDprComingUp,
  buildDprDiaryDays,
  buildDprFilingCalendar,
  buildDprScopeSplit,
  dprProgressAt,
  furthestBehind,
  lineAchievementBars,
} from "@/lib/project-management-dpr-dashboard";
import { dprAllTimeRange } from "@/lib/project-management-dpr-reports";
import { buildDprRecordingStatus } from "@/lib/project-management-dpr-due";
import { useDprData } from "@/components/project-management/dpr/use-dpr-data";
import { DprRecordingStatusTable } from "@/components/project-management/dpr/dashboard-recording-status";
import {
  DprAccessDenied,
  DprHeader,
  DprLoadingState,
  DprPageShell,
  DprPeriodPicker,
  DprProjectNotFound,
  DprScopeTabs,
  defaultPeriodSelection,
  dprHref,
  formatDisplayDate,
  formatPct,
  formatQtyAt,
  resolvePeriodRange,
  todayIso,
  type DprPeriodSelection,
} from "@/components/project-management/dpr/dpr-shell";
import {
  DprDashboardCard,
  DprDiaryCharts,
  DprLineAchievementChart,
  DprSCurveChart,
  DprShareBarsChart,
  type DprShareBar,
} from "@/components/project-management/dpr/dashboard-charts";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { DprFilingCalendarView } from "@/components/project-management/dpr/dashboard-calendar";
import {
  DprComingUpTable,
  DprFurthestBehindList,
  DprHindranceList,
  DprScopeSplitPanel,
} from "@/components/project-management/dpr/dashboard-lists";
import { DprBoardTable } from "@/components/project-management/dpr/dashboard-board-table";
import { DprDashboardHero, type DprTodaySheet } from "@/components/project-management/dpr/dashboard-hero";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";

/** Bars by day for a month or less, by week up to half a year, by month beyond. */
const shareGranularity = (days: number): DprPeriodType =>
  days <= 31 ? "Day" : days <= 183 ? "Week" : "Month";

export default function DailyProgressDashboardPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = !isAuthLoading && can("View", DPR_PERMISSION_RESOURCE);
  // Site staff given only Site progress land on their daily entry instead of a refusal.
  const router = useRouter();
  const siteOnly = !isAuthLoading && !canView && can("View", DPR_SITE_PERMISSION_RESOURCE);
  useEffect(() => {
    if (siteOnly && mappingId) router.replace(dprHref(DPR_SITE_BASE_PATH, mappingId));
  }, [siteOnly, mappingId, router]);

  const {
    projectName,
    isResolving,
    notFound,
    boqItems,
    breakdown,
    entries,
    targets,
    settings,
    plan,
    projectDates,
    decimalsFor,
    isLoading,
    loadError,
  } = useDprData(mappingId, canView);

  // The scope workspaces link in with their own scope, so arriving from one opens
  // already filtered to it rather than on a mixed view the user then has to narrow.
  const linkedScope = searchParams?.get("scope");
  const [scope, setScope] = useState<DprScope | "All">(
    DPR_SCOPES.includes(linkedScope as DprScope) ? (linkedScope as DprScope) : "All",
  );
  const [period, setPeriod] = useState<DprPeriodSelection>(() => defaultPeriodSelection("Week"));

  const today = todayIso();
  /** All time on the picker: the register's first projection or sheet to its last, or today if later. */
  const allTime = useMemo(
    () => dprAllTimeRange([...targets.flatMap((target) => [target.startDate, target.endDate]), ...entries.map((entry) => entry.date)], today),
    [targets, entries, today],
  );
  const range = useMemo(() => resolvePeriodRange(period, allTime), [period, allTime]);
  const rangeIsValid = isValidRange(range);
  const scopeFilter = scope === "All" ? undefined : scope;

  /** Scopes this project actually has BOQ lines in — both, if it has none yet. */
  const projectScopes = useMemo<DprScope[]>(() => {
    const present = DPR_SCOPES.filter((candidate) => boqItems.some((item) => item.scope === candidate));
    return present.length > 0 ? present : [...DPR_SCOPES];
  }, [boqItems]);
  const shownScopes = useMemo<DprScope[]>(
    () => (scopeFilter ? [scopeFilter] : projectScopes),
    [scopeFilter, projectScopes],
  );

  const board = useMemo(
    () => buildDprBoard({ items: boqItems, entries, plan, settings, range, scope: scopeFilter, today }),
    [boqItems, entries, plan, settings, range, scopeFilter, today],
  );
  const reading = useMemo(() => dprProgressAt(board, today), [board, today]);
  const bars = useMemo(() => lineAchievementBars(board, 10), [board]);
  const behind = useMemo(() => furthestBehind(board, 5), [board]);

  const shareBars = useMemo<DprShareBar[]>(() => {
    if (!rangeIsValid) return [];
    const granularity = shareGranularity(daysInRange(range.startDate, range.endDate));
    const { points } = buildDprShareTrend({
      items: boqItems,
      entries,
      plan,
      range,
      periodType: granularity,
      scope: scopeFilter,
    });
    return points.map((point) => ({
      label: granularity === "Day" ? dprShortDate(point.bucketStart) : point.label,
      plannedPct: point.plannedPct,
      // A bucket that has not started cannot have anything done in it yet.
      actualPct: point.bucketStart > today ? null : point.actualPct,
    }));
  }, [boqItems, entries, plan, range, rangeIsValid, scopeFilter, today]);

  const diary = useMemo(
    () => buildDprDiaryDays({ entries, range, scope: scopeFilter, today }),
    [entries, range, scopeFilter, today],
  );
  const filing = useMemo(
    () =>
      buildDprFilingCalendar({ entries, settings, range, scopes: shownScopes, today, projectDates, targets }),
    [entries, settings, range, shownScopes, today, projectDates, targets],
  );
  const split = useMemo(
    () =>
      scope === "All" && projectScopes.length > 1
        ? buildDprScopeSplit({ items: boqItems, entries, plan, settings, range, today })
        : [],
    [scope, projectScopes.length, boqItems, entries, plan, settings, range, today],
  );
  const comingUp = useMemo(
    () => buildDprComingUp({ items: boqItems, plan, settings, today, scope: scopeFilter }),
    [boqItems, plan, settings, today, scopeFilter],
  );
  const hindrances = useMemo(
    () => (rangeIsValid ? buildDprHindrances(entries, { scope: scopeFilter, range }) : []),
    [entries, scopeFilter, range, rangeIsValid],
  );

  /** Today's sheet per scope — the question a site office opens this screen to answer. */
  const todaySheets = useMemo<DprTodaySheet[]>(() => {
    const calendar = dprCalendar(settings);
    const working = calendar.isWorkingDay(today);
    return shownScopes.map((candidate) => {
      const sheet = entries.find((item) => item.date === today && item.scope === candidate);
      const schedule = dprScopeScheduleOf(settings.recordingSchedule, candidate);
      return {
        scope: candidate,
        status: sheet?.status ?? "none",
        working,
        recordingDay: dprIsRecordingDay(schedule, calendar, today),
        scheduleText: describeDprScheduleShort(schedule),
      };
    });
  }, [entries, settings, today, shownScopes]);

  /** Per scope: its schedule, last sheet, next due day and gaps — whatever the period. */
  const recording = useMemo(
    () => buildDprRecordingStatus({ entries, targets, settings, scopes: shownScopes, today, projectDates }),
    [entries, targets, settings, shownScopes, today, projectDates],
  );

  /** "working day" while every scope shown records daily, else "recording day". */
  const dayNoun = shownScopes.every((candidate) =>
    dprScheduleIsDaily(dprScopeScheduleOf(settings.recordingSchedule, candidate)),
  )
    ? "working day"
    : "recording day";

  if (isAuthLoading || isResolving || (siteOnly && mappingId)) return <DprLoadingState blocks={2} />;
  if (!canView) {
    return <DprAccessDenied description="You do not have permission to view daily progress." />;
  }
  if (notFound) {
    return (
      <DprProjectNotFound
        description="Return to Project Management and choose a project before opening Daily Progress."
        href="/project-management"
      />
    );
  }

  const qty = (value: number, unit: string) => formatQtyAt(value, decimalsFor(unit));
  // A per-day rate is not a count, so even a whole-number unit shows it to two places.
  const rate = (value: number, unit: string) => formatQtyAt(value, Math.max(2, decimalsFor(unit)));
  const { stats } = board;
  const basisText = stats.basis === "value" ? "Weighted by BOQ value" : "Average of line percentages";
  const todayLabel =
    rangeIsValid && range.startDate <= today && today <= range.endDate ? dprShortDate(today) : null;
  const periodLabel = rangeIsValid
    ? range.startDate === range.endDate
      ? formatDisplayDate(range.startDate)
      : `${formatDisplayDate(range.startDate)} – ${formatDisplayDate(range.endDate)}`
    : "";
  const periodNote =
    rangeIsValid && range.startDate > today
      ? `This period starts on ${formatDisplayDate(range.startDate)}.`
      : "Nothing is planned in this period yet.";
  const projectionsLink = (
    <Button asChild variant="outline" size="sm">
      <Link href={dprHref(`${DPR_BASE_PATH}/targets`, mappingId)}>Open projections</Link>
    </Button>
  );

  return (
    <DprPageShell>
      <DprHeader active="dashboard" mappingId={mappingId} projectName={projectName} />

      <Card className="border-border/60">
        <CardContent className="p-4">
          {/* Scope and period on one line at their own height; it wraps only when narrow. */}
          <div className="flex flex-wrap items-end gap-3">
            {/* On a phone the scope strip fills its row (the user, 2026-11-27). */}
            <div className="space-y-1.5 max-sm:w-full">
              <Label>Scope</Label>
              <DprScopeTabs value={scope} onChange={setScope} includeAll asField fill />
            </div>
            <DprPeriodPicker
              value={period}
              onChange={setPeriod}
              settings={settings}
              inline
              spans
              allTime={allTime}
              projectSpan={projectDates}
            />
          </div>
        </CardContent>
      </Card>

      {loadError ? (
        <Card className="border-destructive/40">
          <CardContent className="p-4 text-sm text-destructive">{loadError}</CardContent>
        </Card>
      ) : null}

      {!rangeIsValid ? (
        <Card className="border-destructive/40">
          <CardContent className="p-4 text-sm text-destructive">Pick a valid from and to date.</CardContent>
        </Card>
      ) : isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-44 w-full rounded-2xl" />
          <Skeleton className="h-[72px] w-full rounded-2xl" />
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Skeleton className="h-80 w-full" />
            <Skeleton className="h-80 w-full" />
          </div>
        </div>
      ) : (
        <>
          <DprDashboardHero
            achievementPct={stats.achievementToDatePct}
            basis={stats.basis}
            reading={reading}
            linesBehind={stats.linesBehind}
            linesDue={stats.linesDue}
            daysReported={stats.daysReported}
            workingDaysElapsed={stats.workingDaysElapsed}
            workingDaysInPeriod={stats.workingDaysInPeriod}
            dayNoun={dayNoun}
            periodLabel={periodLabel}
            periodNote={periodNote}
            today={today}
            todaySheets={todaySheets}
            mappingId={mappingId}
          />

          <DprDashboardCard
            title="Recording status"
            info="When each scope's actuals are due, by its recording schedule (Daily Progress › Settings): today, if today is a recording day and nothing is submitted yet, else the next recording day. Gaps are past recording days with no submitted sheet — a draft never submitted counts, marked as a draft — counted from the scope's first projection or sheet up to yesterday; today is due, not yet a gap. A scope with no projection or sheet has not started. Select a date to record it."
            icon={CalendarClock}
            actions={
              <Button asChild variant="outline" size="sm">
                <Link href={dprHref(`${DPR_BASE_PATH}/settings`, mappingId)}>Change schedule</Link>
              </Button>
            }
          >
            <DprRecordingStatusTable rows={recording} mappingId={mappingId} hiddenColumns={settings.hiddenColumns} />
          </DprDashboardCard>

          <DprStatStrip label="Figures at a glance" columns={6}>
            <DprStat
              accent="#0284c7"
              value={formatPct(stats.achievementFullPct)}
              label="Against the full period"
              detail={basisText}
            />
            <DprStat
              accent="#e11d48"
              value={stats.linesBehind}
              label="Lines behind plan"
              detail={`${stats.linesDue} line${stats.linesDue === 1 ? "" : "s"} due so far`}
              valueClassName={stats.linesBehind > 0 ? "text-rose-600" : undefined}
            />
            <DprStat
              accent="#0d9488"
              value={stats.linesWorked}
              label="Lines worked"
              detail={`${stats.linesInPeriod} in this period`}
            />
            <DprStat
              accent="#4f46e5"
              value={`${stats.daysReported} / ${stats.workingDaysElapsed}`}
              label={dayNoun === "working day" ? "Working days reported" : "Recording days reported"}
              detail={`${stats.workingDaysInPeriod} ${dayNoun}${stats.workingDaysInPeriod === 1 ? "" : "s"} in period`}
            />
            <DprStat
              accent="#d97706"
              value={formatQtyAt(stats.manDays, 1)}
              label="Man-days"
              detail="From submitted sheets"
            />
            <DprStat
              accent="#ea580c"
              value={formatQtyAt(stats.lostTimeHours, 1)}
              label="Lost time (hrs)"
              detail="From submitted sheets"
            />
          </DprStatStrip>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <DprDashboardCard
              title="Cumulative progress"
              info={`Planned and actual as running shares of the period plan — each line counts as its own percentage (${
                stats.basis === "value" ? "weighted by BOQ value" : "averaged across lines"
              }), so Cum and Nos are never added together. The planned line is dashed; the actual line is stepped and stops at today.`}
              icon={LineChartIcon}
            >
              {board.curve.length > 0 ? (
                <DprSCurveChart curve={board.curve} todayLabel={todayLabel} />
              ) : (
                <PmEmptyState icon={LineChartIcon} title={periodNote} action={projectionsLink} />
              )}
            </DprDashboardCard>

            <DprDashboardCard
              title="Planned and done, bucket by bucket"
              info="Each bar is that day's (or week's) share of the period plan, so the bars across the period add up to 100% planned. Actual bars stop at today."
              icon={BarChart3}
            >
              {shareBars.some((bar) => bar.plannedPct > 0 || (bar.actualPct ?? 0) > 0) ? (
                <DprShareBarsChart data={shareBars} />
              ) : (
                <PmEmptyState icon={BarChart3} title={periodNote} action={projectionsLink} />
              )}
            </DprDashboardCard>

            <DprDashboardCard
              title="Achievement by BOQ line"
              info="Lines already due in this period, worst first: actual against plan to date. Red is behind plan, green is on plan; the dashed line is 100%. Hover a bar for the quantities."
              icon={Activity}
            >
              <DprLineAchievementChart bars={bars} formatQty={qty} />
            </DprDashboardCard>

            <DprDashboardCard
              title="Furthest behind"
              info="Lines behind their plan to date, with what each remaining working day must deliver to meet the period plan. Today counts as remaining until its sheet is submitted."
              icon={TriangleAlert}
            >
              <DprFurthestBehindList rows={behind} qty={qty} rate={rate} />
            </DprDashboardCard>

            <DprDashboardCard
              title={filing.daily ? "Daily sheets filed" : "Sheets filed"}
              info={
                filing.daily
                  ? "One mark per scope per day: submitted; a draft; missing — a past recording day with nothing submitted (a gap); due today; upcoming — a recording day ahead; or not expected — a non-working day, a day off the scope's recording schedule, or outside the project's dates. Select a mark to open that day's sheet."
                  : "Week by week, one mark per sheet each scope owes on its recording schedule (Daily Progress › Settings) — a scope recorded weekly shows one sheet a week, covering the days since its last one. A mark is submitted; a draft; missing — a past recording day with nothing submitted (a gap); due today; or upcoming. A sheet filed off the schedule shows too. A dash means no sheet was expected that week. Select a mark to open the sheet."
              }
              icon={CalendarRange}
            >
              <DprFilingCalendarView calendar={filing} mappingId={mappingId} />
            </DprDashboardCard>

            <DprDashboardCard
              title="Manpower and lost time"
              info="Headcount on site and hours lost, per day, from the submitted sheets. Two charts on one time axis, so neither scale distorts the other."
              icon={Users}
            >
              <DprDiaryCharts days={diary} />
            </DprDashboardCard>
          </div>

          <DprDashboardCard
            title="Next seven days"
            info="What the projections ask of each BOQ line from today, day by day, in its own unit. Greyed days are non-working days in the project calendar."
            icon={ListChecks}
          >
            <DprComingUpTable comingUp={comingUp} qty={qty} hiddenColumns={settings.hiddenColumns} />
          </DprDashboardCard>

          <div className={split.length > 0 ? "grid grid-cols-1 gap-4 xl:grid-cols-2" : "space-y-4"}>
            {split.length > 0 ? (
              <DprDashboardCard
                title="Scope by scope"
                info="Each scope read on its own: achievement to date and against the full period, and how many of its lines are behind."
                icon={HardHat}
              >
                <DprScopeSplitPanel rows={split} />
              </DprDashboardCard>
            ) : null}
            <DprDashboardCard
              title="Hindrances in this period"
              info="Hindrances written on submitted sheets, newest first."
              icon={TriangleAlert}
            >
              <DprHindranceList rows={hindrances} />
            </DprDashboardCard>
          </div>

          <DprDashboardCard
            title="Planned against actual, by BOQ line"
            info="Each line is measured in its own unit. “Plan to date” runs from the period start to today. “Needed per day” is what the remaining working days must deliver to meet the period plan; today counts until its sheet is submitted."
            icon={Activity}
          >
            {board.rows.length === 0 ? (
              <PmEmptyState
                icon={Target}
                title={
                  scope === "All"
                    ? "No projections or progress in this period"
                    : `No ${scope} projections or progress in this period`
                }
                description="Add projections, or record a day's progress, to see the lines here."
                action={projectionsLink}
              />
            ) : (
              <DprBoardTable rows={board.rows} qty={qty} rate={rate} breakdown={breakdown} hiddenColumns={settings.hiddenColumns} />
            )}
          </DprDashboardCard>
        </>
      )}
    </DprPageShell>
  );
}
