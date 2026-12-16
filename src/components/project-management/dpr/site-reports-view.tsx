"use client";

/**
 * Site progress › Reports — the site's own reports (the user, 2026-11-28, of the site's data:
 * "where is report, if not available make all the possible reports"), over the site's own items,
 * sub-items, projections and daily entries only. Each is scoped to Civil, Erection, Supply or all of
 * them and read over whatever period the picker is set to; counted work is submitted work.
 *
 *  - **Item progress**: every item, and under it its sub-items to any depth (folded, as on the items
 *    page) — planned, done, variance, achievement, done to date against the whole quantity, balance,
 *    days worked (`buildDprSiteProgressReport`).
 *  - **Plan vs actual**: the period's plan against the work, bucket by bucket, as a share of the plan
 *    — unit-free, each item counting equally (the main module's chart, without money: site items
 *    carry no rate).
 *  - **Day by day**: what was done on each day recorded, line by line (`buildDprSiteDailyRegister`).
 *  - **Manpower**, **Plant**, **Delays**: the site diary — trades and man-days, machines and their
 *    hours, time lost, weather and hindrances (the main module's builders over the site's days).
 *  - **Recording**: each recording day submitted, left as a draft or missing, with who prepared it
 *    (`buildDprSiteRecordingStatus`).
 *
 * Export (Site progress › Export) takes the open report as CSV. Props only — the page
 * (`dpr/site/reports/page.tsx`) checks access and loads the records — so a probe can render it with
 * fabricated data.
 */

import { Fragment, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  Activity,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardCheck,
  CloudSun,
  CornerDownRight,
  Download,
  LineChart as LineChartIcon,
  ListChecks,
  RefreshCw,
  Truck,
  Users,
} from "lucide-react";
import {
  DPR_SCOPES,
  buildDprEquipmentSummary,
  buildDprHindrances,
  buildDprLostTime,
  dprToCsv,
  type DprScope,
} from "@/lib/project-management-dpr";
import {
  buildDprShareToDate,
  buildDprShareTrend,
  dprCalendar,
  dprShortDate,
  dprSiteProjectionsOn,
  isValidRange,
} from "@/lib/project-management-dpr-plan";
import { dprColumnsShown } from "@/lib/project-management-dpr-columns";
import { dprExpectedDaysIn, dprScheduleIsDaily, dprScopeScheduleOf } from "@/lib/project-management-dpr-schedule";
import { buildDprManpowerReport, dprAllTimeRange, dprTradeOrder } from "@/lib/project-management-dpr-reports";
import type { DprBreakdownNode } from "@/lib/project-management-dpr-breakdown";
import {
  buildDprSiteDailyRegister,
  buildDprSiteProgressReport,
  buildDprSiteRecordingStatus,
  type DprSiteDayState,
  type DprSiteProgressRow,
} from "@/lib/project-management-dpr-site-reports";
import { dprSiteQtyDecimals } from "@/lib/project-management-dpr-site";
import type { DprSiteRegister } from "@/components/project-management/dpr/use-dpr-site-register";
import type { DprSiteDataState } from "@/components/project-management/dpr/use-dpr-site-data";
import { DPR_SITE_PATHS } from "@/components/project-management/dpr/site-shared";
import { SiteAllNeededChip } from "@/components/project-management/dpr/site-sub-item-rows";
import { DPR_HERO_PRIMARY, DPR_HERO_SECONDARY, DprReportsHero, type DprReportTab } from "@/components/project-management/dpr/reports-hero";
import { DprManpowerView } from "@/components/project-management/dpr/reports-manpower";
import { DprShareTrendView } from "@/components/project-management/dpr/reports-trend";
import { DprDelaysView, DprPlantView } from "@/components/project-management/dpr/reports-plant-delays";
import {
  DprStat,
  DprStatStrip,
  DprReportCard,
  DprReportPill,
  DprReportZero,
  DprSlNoPill,
  dprSlNoColumnWidth,
} from "@/components/project-management/dpr/reports-parts";
import {
  DPR_FIELD_ACCENTS,
  DPR_TABS,
  DprFieldLabel,
  DprPageShell,
  DprPeriodPicker,
  DprScopeTabs,
  defaultPeriodSelection,
  dprHref,
  dprScopeTone,
  formatDisplayDate,
  formatPct,
  formatQtyFixed,
  formatRangeCompact,
  resolvePeriodRange,
  resolveTrendGranularity,
  type DprPeriodSelection,
} from "@/components/project-management/dpr/dpr-shell";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

export type DprSiteReportView = "progress" | "trend" | "daily" | "manpower" | "plant" | "delays" | "recording";

/** The seven reports, as tabs in the headline band. */
const VIEWS: readonly DprReportTab<DprSiteReportView>[] = [
  { id: "progress", label: "Item progress", icon: Activity, colours: ["#6ee7b7", "#059669"] },
  { id: "trend", label: "Plan vs actual", icon: LineChartIcon, colours: ["#93c5fd", "#2563eb"] },
  { id: "daily", label: "Day by day", icon: CalendarDays, colours: ["#67e8f9", "#0891b2"] },
  { id: "manpower", label: "Manpower", icon: Users, colours: ["#c4b5fd", "#7c3aed"] },
  { id: "plant", label: "Plant", icon: Truck, colours: ["#fcd34d", "#d97706"] },
  { id: "delays", label: "Delays", icon: CloudSun, colours: ["#fda4af", "#e11d48"] },
  { id: "recording", label: "Recording", icon: ClipboardCheck, colours: ["#a5b4fc", "#4f46e5"] },
];

const SLUG: Record<DprSiteReportView, string> = {
  progress: "item-progress",
  trend: "plan-vs-actual",
  daily: "day-by-day",
  manpower: "manpower",
  plant: "plant",
  delays: "delays",
  recording: "recording",
};

const REPORTS_TAB = DPR_TABS.find((tab) => tab.key === "siteReports")!;

const PERIOD_WORDS = {
  Day: { choice: "daily", noun: "day" },
  Week: { choice: "weekly", noun: "week" },
  Month: { choice: "monthly", noun: "month" },
  Custom: { choice: "custom range", noun: "period" },
  FY: { choice: "financial year", noun: "financial year" },
  All: { choice: "all time", noun: "period" },
} as const;

/** Every table: bounded height under a pinned header; a narrow screen scrolls it sideways in its own box. */
const TABLE_PROPS = { stickyHeader: true, containerClassName: "max-h-[65vh]" } as const;
const lineCell = "truncate text-sm";
const numberCell = "truncate text-right text-sm tabular-nums";
/** Indentation per level; past twelve levels the rows stop moving right (the SL No still says where). */
const indentFor = (depth: number): number => Math.min(depth, 12) * 14;

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const round = (value: number, places = 3) => Math.round(value * 10 ** places) / 10 ** places;
const pathOf = (node: DprBreakdownNode): string =>
  [...node.ancestors.map((ancestor) => `${ancestor.slNo} ${ancestor.description}`.trim()), `${node.slNo} ${node.description}`.trim()].join(" › ");

const DAY_STATE: Record<DprSiteDayState, { tone: StatusTone; text: string }> = {
  Submitted: { tone: "success", text: "Submitted" },
  Draft: { tone: "warning", text: "Draft" },
  Missing: { tone: "danger", text: "Missing" },
};

export interface DprSiteReportsViewProps {
  /** The site register (`useDprSiteRegister`): the site's items as lines, its plan, its days as sheets, its tree. */
  register: Pick<
    DprSiteRegister,
    "projectName" | "settings" | "plan" | "boqItems" | "entries" | "siteTree" | "decimalsFor" | "isLoading" | "targets" | "projectDates"
  >;
  /** Site progress's own records (`useDprSiteData`). */
  site: Pick<DprSiteDataState, "items" | "entries" | "isLoading" | "loadError">;
  mappingId: string;
  /** Site progress › Export. */
  canExport: boolean;
  /** "2026-11-28", fixed for the life of the screen. */
  today: string;
  initialView?: DprSiteReportView;
  /**
   * When the records were read, and reading them again (the page's): a Refresh button in the band
   * says when, and spins while it reads. Left out, there is none.
   */
  refresh?: { readAt: number; refreshing: boolean; onRefresh: () => void };
}

/** "12:41" — when the records were read, in the person's own clock. */
const readTime = (at: number): string =>
  new Date(at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });

export function DprSiteReportsView({ register, site, mappingId, canExport, today, initialView = "progress", refresh }: DprSiteReportsViewProps) {
  const { projectName, settings, plan, siteTree: tree } = register;
  // Site figures: 2 decimals in every unit, so parts of a unit show (0.7 Nos, not 1).
  const decimalsFor = dprSiteQtyDecimals;
  /**
   * Site progress plans its items (Settings › Site progress). Off: no Plan vs actual (a link to it
   * opens Item progress), and Item progress shows nothing planned.
   */
  const projectionsOn = dprSiteProjectionsOn(settings);
  const [chosenView, setView] = useState<DprSiteReportView>(initialView);
  const view: DprSiteReportView = !projectionsOn && chosenView === "trend" ? "progress" : chosenView;
  const tabs = useMemo(() => (projectionsOn ? VIEWS : VIEWS.filter((tab) => tab.id !== "trend")), [projectionsOn]);
  /** Settings › Columns: what each of the site's own tables shows. */
  const columnsShown = useMemo(
    () => ({
      progress: dprColumnsShown(settings.hiddenColumns, "site-report-progress"),
      daily: dprColumnsShown(settings.hiddenColumns, "site-report-daily"),
      recording: dprColumnsShown(settings.hiddenColumns, "site-report-recording"),
    }),
    [settings.hiddenColumns],
  );
  const [scope, setScope] = useState<DprScope | "All">("All");
  const [period, setPeriod] = useState<DprPeriodSelection>(() => defaultPeriodSelection("Month"));

  /** All time on the picker: the site's first projection or day to its last, or today if later. */
  const allTime = useMemo(
    () =>
      dprAllTimeRange(
        [...register.targets.flatMap((target) => [target.startDate, target.endDate]), ...site.entries.map((entry) => entry.date)],
        today,
      ),
    [register.targets, site.entries, today],
  );
  const range = useMemo(() => resolvePeriodRange(period, allTime), [period, allTime]);
  const scopeFilter = scope === "All" ? undefined : scope;
  const validRange = isValidRange(range);
  const calendar = useMemo(() => dprCalendar(settings), [settings]);
  /** The scopes read: the one chosen, or every scope the site has items in. */
  const scopes = useMemo(
    () => (scopeFilter ? [scopeFilter] : DPR_SCOPES.filter((candidate) => site.items.some((item) => item.scope === candidate))),
    [scopeFilter, site.items],
  );
  const allDaily = scopes.every((candidate) => dprScheduleIsDaily(dprScopeScheduleOf(settings.recordingSchedule, candidate)));
  const dayNoun = allDaily ? "working day" : "recording day";
  /** Days any scope shown was due up to today — each day once, whichever scopes were due on it. */
  const daysDueSoFar = useMemo(
    () => (validRange ? dprExpectedDaysIn(settings.recordingSchedule, scopes, calendar, range).filter((date) => date <= today).length : 0),
    [validRange, settings.recordingSchedule, scopes, calendar, range, today],
  );

  const progress = useMemo(
    () => buildDprSiteProgressReport({ tree, items: site.items, entries: site.entries, plan, range, scope: scopeFilter }),
    [tree, site.items, site.entries, plan, range, scopeFilter],
  );
  const progressById = useMemo(() => new Map(progress.rows.map((row) => [row.node.id, row])), [progress.rows]);
  const daily = useMemo(
    () => buildDprSiteDailyRegister({ tree, entries: site.entries, range, scope: scopeFilter }),
    [tree, site.entries, range, scopeFilter],
  );
  const recording = useMemo(
    () =>
      buildDprSiteRecordingStatus({
        entries: site.entries,
        scopes,
        range,
        expectedDates: (candidate) => (validRange ? dprExpectedDaysIn(settings.recordingSchedule, [candidate], calendar, range) : []),
        today,
      }),
    [site.entries, scopes, range, validRange, settings.recordingSchedule, calendar, today],
  );

  // Plan vs actual, manpower, plant and delays: the main module's builders over the site's days as sheets.
  const granularity = resolveTrendGranularity(period, range);
  const trend = useMemo(
    () => buildDprShareTrend({ items: register.boqItems, entries: register.entries, plan, range, periodType: granularity, scope: scopeFilter }),
    [register.boqItems, register.entries, plan, range, granularity, scopeFilter],
  );
  const dailyTrend = useMemo(
    () => buildDprShareTrend({ items: register.boqItems, entries: register.entries, plan, range, periodType: "Day", scope: scopeFilter }),
    [register.boqItems, register.entries, plan, range, scopeFilter],
  );
  const shareToDate = useMemo(
    () => buildDprShareToDate({ items: register.boqItems, entries: register.entries, plan, range, scope: scopeFilter, settings, today }),
    [register.boqItems, register.entries, plan, range, scopeFilter, settings, today],
  );
  const manpower = useMemo(
    () =>
      buildDprManpowerReport(register.entries, {
        scope: scopeFilter,
        range,
        calendar: {
          isWorkingDay: calendar.isWorkingDay,
          workingDays: (startDate, endDate) => dprExpectedDaysIn(settings.recordingSchedule, scopes, calendar, { startDate, endDate }),
        },
        today,
      }),
    [register.entries, scopeFilter, range, calendar, settings.recordingSchedule, scopes, today],
  );
  const tradeOrder = useMemo(() => dprTradeOrder(register.entries, settings.trades), [register.entries, settings.trades]);
  const equipment = useMemo(() => buildDprEquipmentSummary(register.entries, { scope: scopeFilter, range }), [register.entries, scopeFilter, range]);
  const lostTime = useMemo(() => buildDprLostTime(register.entries, { scope: scopeFilter, range }), [register.entries, scopeFilter, range]);
  const hindrances = useMemo(() => buildDprHindrances(register.entries, { scope: scopeFilter, range }), [register.entries, scopeFilter, range]);

  const scopeLabel = scope === "All" ? "All scopes" : scope;
  const periodLabel = validRange ? formatRangeCompact(range.startDate, range.endDate) : "—";
  const periodWords = PERIOD_WORDS[period.choice];
  const loading = register.isLoading || site.isLoading;

  /* ── The open report as CSV ─────────────────────────────────────────────────────────────── */

  const csvFor = (): { headers: string[]; rows: Array<Array<string | number>> } => {
    const qty = (value: number | null) => (value === null ? "" : round(value, 2));
    const pct = (value: number | null) => (value === null ? "" : round(value, 2));
    switch (view) {
      case "trend":
        return {
          headers: [`${granularity} starting`, "Label", "Planned % of period plan", "Actual % of period plan"],
          rows: trend.points.map((point) => [point.bucketStart, point.label, pct(point.plannedPct), pct(point.actualPct)]),
        };
      case "daily":
        return {
          headers: ["Scope", "SL No", "Item / sub-item", "Parent", "Unit", "Scope qty", "Done to date", "% of scope", `This ${periodWords.noun}`, ...daily.dates],
          rows: daily.rows
            .filter((row) => row.total !== 0)
            .map((row) => [
              row.node.scope,
              row.node.slNo,
              row.node.description,
              row.node.ancestors.map((ancestor) => `${ancestor.slNo} ${ancestor.description}`.trim()).join(" › "),
              row.node.unit,
              qty(progressById.get(row.node.id)?.totalQty ?? null),
              qty(progressById.get(row.node.id)?.toDateQty ?? 0),
              pct(progressById.get(row.node.id)?.progressPct ?? null),
              qty(row.total),
              ...daily.dates.map((date) => (row.byDate.has(date) ? qty(row.byDate.get(date) ?? 0) : "")),
            ]),
        };
      case "manpower":
        return {
          headers: ["Trade", "Man-days", "Days", "Peak", "Avg per day", "Share %"],
          rows: [
            ...manpower.rows.map((row) => [row.trade, qty(row.manDays), row.days, qty(row.peak), qty(row.avgPerDay), pct(row.sharePct)]),
            ...(manpower.rows.length > 0 ? [["Total", qty(manpower.totalManDays), "", "", "", 100]] : []),
          ],
        };
      case "plant":
        return {
          headers: ["Equipment", "Days", "Running hrs", "Idle hrs", "Utilisation %"],
          rows: equipment.map((row) => [row.name, row.deployedDays, qty(row.runningHours), qty(row.idleHours), pct(row.utilisationPct)]),
        };
      case "delays":
        return {
          headers: ["Date", "Scope", "Kind", "Hours lost", "Weather", "Detail"],
          rows: [
            ...lostTime.map((row) => [row.date, row.scope, "Lost time", qty(row.hours), row.weather, row.reason]),
            ...hindrances.map((row) => [row.date, row.scope, "Hindrance", "", "", row.hindrances.replace(/\s*\n+\s*/g, " · ")]),
          ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
        };
      case "recording":
        return {
          headers: ["Date", "Scope", "Status", "Recording day", "Lines entered", "Manpower", "Hours lost", "Prepared by"],
          rows: recording.rows.map((row) => [
            row.date,
            row.scope,
            row.state,
            row.expected ? "Yes" : "No",
            row.lines,
            row.manpower,
            qty(row.lostTimeHours),
            row.entry?.preparedByName ?? "",
          ]),
        };
      default: {
        // With no projections nothing is planned: Planned, Variance and Achievement are left out.
        const plannedCsv = projectionsOn;
        const all = {
          headers: [
            "Scope",
            "SL No",
            "Level",
            "Item / sub-item",
            "Parent",
            "Unit",
            "Scope qty",
            "Scope given",
            "Done to date",
            "% of scope",
            "Balance",
            "Planned",
            "Done",
            "Variance",
            "Achievement %",
            "Days worked",
            "Last worked",
          ],
          rows: progress.rows.map((row) => [
            row.node.scope,
            row.node.slNo,
            row.node.depth === 0 ? "Item" : `Sub-item (level ${row.node.depth})`,
            row.node.description,
            row.node.ancestors.map((ancestor) => `${ancestor.slNo} ${ancestor.description}`.trim()).join(" › "),
            row.node.unit,
            qty(row.totalQty),
            row.scopeGiven ? "Yes" : "No (1 unit)",
            qty(row.toDateQty),
            pct(row.progressPct),
            qty(row.balanceQty),
            qty(row.plannedQty),
            qty(row.doneQty),
            qty(row.varianceQty),
            pct(row.achievementPct),
            row.workedDays,
            row.lastWorkedDate,
          ]),
        };
        if (plannedCsv) return all;
        const planned = new Set(["Planned", "Variance", "Achievement %"]);
        const keep = all.headers.map((header) => !planned.has(header));
        return {
          headers: all.headers.filter((_, index) => keep[index]),
          rows: all.rows.map((row) => row.filter((_, index) => keep[index])),
        };
      }
    }
  };
  const exportRows = csvFor();
  const downloadCsv = () => {
    const blob = new Blob([dprToCsv(exportRows.headers, exportRows.rows)], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${projectName || "project"}-site-${SLUG[view]}-${scope.toLowerCase()}-${range.startDate}-to-${range.endDate}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <DprPageShell>
      <DprReportsHero
        mappingId={mappingId}
        projectName={projectName}
        title={REPORTS_TAB.label}
        description={REPORTS_TAB.description}
        icon={REPORTS_TAB.icon}
        tabs={tabs}
        active={view}
        onTabChange={setView}
        band="violet"
        inlineActions
        actions={
          refresh || canExport ? (
            <span className="flex items-center gap-2">
              {refresh ? (
                // When the site's records were read; reads them again. Icon-only on a phone.
                <Button
                  onClick={refresh.onRefresh}
                  disabled={refresh.refreshing || loading}
                  className={cn(DPR_HERO_SECONDARY, "max-sm:w-[var(--control-h,2.5rem)] max-sm:px-0")}
                  aria-label={refresh.readAt ? `Refresh — updated ${readTime(refresh.readAt)}` : "Refresh"}
                  title={
                    refresh.readAt
                      ? `The site's entries as read at ${readTime(refresh.readAt)}. Refresh to read them again — they are also read again when this page opens or you come back to it.`
                      : "Refresh"
                  }
                >
                  <RefreshCw className={cn("h-4 w-4 sm:mr-2", refresh.refreshing && "animate-spin")} aria-hidden="true" />
                  <span className="max-sm:hidden">
                    {refresh.refreshing ? "Refreshing…" : refresh.readAt ? `Updated ${readTime(refresh.readAt)}` : "Refresh"}
                  </span>
                </Button>
              ) : null}
              {canExport ? (
                // Icon-only on a phone, so it sits beside the title instead of on a row of its own.
                <Button
                  onClick={downloadCsv}
                  disabled={exportRows.rows.length === 0}
                  className={cn(DPR_HERO_PRIMARY, "max-sm:w-[var(--control-h,2.5rem)] max-sm:px-0")}
                  aria-label="Export CSV"
                  title="Export CSV"
                >
                  <Download className="h-4 w-4 sm:mr-2" aria-hidden="true" />
                  <span className="max-sm:hidden">Export CSV</span>
                </Button>
              ) : null}
            </span>
          ) : undefined
        }
      />

      <Card className="rounded-[20px] border-border/60 shadow-sm">
        <CardContent className="p-3 sm:p-4">
          {/* Scope and period on one line; on a phone the labels stay for screen readers only. */}
          <div className="flex flex-wrap items-end gap-2 sm:gap-3.5">
            <div className="space-y-1.5 max-sm:w-full max-sm:space-y-0">
              <DprFieldLabel accent={DPR_FIELD_ACCENTS.scope} className="max-sm:sr-only">
                Scope
              </DprFieldLabel>
              <DprScopeTabs value={scope} onChange={setScope} includeAll asField fill />
            </div>
            <DprPeriodPicker
              value={period}
              onChange={setPeriod}
              settings={settings}
              inline
              decorated
              stepper
              spans
              allTime={allTime}
              projectSpan={register.projectDates}
            />
          </div>
        </CardContent>
      </Card>

      {/* Work saved as a draft is not counted until it is submitted: say so where it would show. */}
      {!loading && !site.loadError && recording.summary.drafts > 0 && view !== "recording" ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 sm:text-sm">
          <span className="min-w-0 flex-1">
            <b className="font-semibold">
              {recording.summary.drafts} {recording.summary.drafts === 1 ? "day is a draft" : "days are drafts"}
            </b>{" "}
            in this period — {recording.summary.drafts === 1 ? "its" : "their"} work is not counted here until{" "}
            {recording.summary.drafts === 1 ? "it is" : "they are"} submitted.
          </span>
          <Button variant="outline" size="sm" className="h-7 rounded-lg border-amber-300 bg-white px-2.5 text-xs" onClick={() => setView("recording")}>
            See Recording
          </Button>
        </div>
      ) : null}

      {site.loadError ? (
        <Card className="border-destructive/40">
          <CardContent className="p-4 text-sm text-destructive">{site.loadError}</CardContent>
        </Card>
      ) : loading ? (
        <Card className="border-border/60" aria-busy="true">
          <CardContent className="space-y-2 p-4">
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="h-12 animate-pulse rounded bg-muted/50" />
            ))}
          </CardContent>
        </Card>
      ) : view === "progress" ? (
        <ProgressReport
          rows={progress.rows}
          summary={progress.summary}
          showScopes={scope === "All"}
          decimalsFor={decimalsFor}
          subtitle={`${scopeLabel} · ${periodLabel}`}
          periodNoun={periodWords.noun}
          daysExpected={daysDueSoFar}
          dayNoun={dayNoun}
          hasItems={site.items.length > 0}
          itemsHref={dprHref(DPR_SITE_PATHS.targets, mappingId, { view: "items" })}
          allNeeded={tree.allNeeded}
          shown={columnsShown.progress}
          projections={projectionsOn}
        />
      ) : view === "trend" ? (
        <DprShareTrendView
          points={trend.points}
          daily={dailyTrend.points}
          basis={trend.basis}
          granularity={granularity}
          range={range}
          today={today}
          periodNoun={periodWords.noun}
          toDate={shareToDate}
          unpriced
        />
      ) : view === "daily" ? (
        <DailyReport
          dates={daily.dates}
          rows={daily.rows}
          showScopes={scope === "All"}
          decimalsFor={decimalsFor}
          subtitle={`${scopeLabel} · ${periodLabel}`}
          periodNoun={periodWords.noun}
          against={progressById}
          allNeeded={tree.allNeeded}
          shown={columnsShown.daily}
        />
      ) : view === "manpower" ? (
        <DprManpowerView
          hiddenColumns={settings.hiddenColumns}
          report={manpower}
          tradeOrder={tradeOrder}
          mappingId={mappingId}
          scope={scope}
          scopeLabel={scopeLabel}
          periodLabel={periodLabel}
          periodChoiceLabel={periodWords.choice}
          periodNoun={periodWords.noun}
          dayNoun={dayNoun}
          entryHref={(date) => dprHref(DPR_SITE_PATHS.entry, mappingId, scope === "All" ? { date } : { date, scope })}
        />
      ) : view === "plant" ? (
        <DprPlantView hiddenColumns={settings.hiddenColumns} rows={equipment} subtitle="Machines on the site's daily entries, with their utilisation" />
      ) : view === "delays" ? (
        <DprDelaysView hiddenColumns={settings.hiddenColumns} lostTime={lostTime} hindrances={hindrances} periodNoun={periodWords.noun} />
      ) : (
        <RecordingReport
          rows={recording.rows}
          summary={recording.summary}
          showScopes={scope === "All"}
          scopeCount={scopes.length}
          subtitle={`${scopeLabel} · ${periodLabel}`}
          periodNoun={periodWords.noun}
          dayNoun={dayNoun}
          dayHref={(row) =>
            row.entry
              ? dprHref(DPR_SITE_PATHS.entry, mappingId, { entry: row.entry.id })
              : dprHref(DPR_SITE_PATHS.entry, mappingId, { scope: row.scope, date: row.date })
          }
          shown={columnsShown.recording}
        />
      )}
    </DprPageShell>
  );
}

/* ── Folding a tree of rows ─────────────────────────────────────────────────────────────────── */

/**
 * Items and sub-items opened to show what is under them. Everything starts folded — the main items
 * only, as on the items page (the user, 2026-11-28: "all the items should be in collapsed mode").
 */
function useFold(nodes: readonly DprBreakdownNode[]) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const groups = nodes.filter((node) => !node.isLeaf);
  const shownIds = useMemo(() => {
    const ids = new Set(nodes.map((node) => node.id));
    const hidden = new Set<string>();
    for (const node of nodes) {
      if (node.parentId && ids.has(node.parentId) && (hidden.has(node.parentId) || !expanded.has(node.parentId))) hidden.add(node.id);
    }
    return new Set(nodes.filter((node) => !hidden.has(node.id)).map((node) => node.id));
  }, [nodes, expanded]);
  const anyExpanded = groups.some((node) => expanded.has(node.id));
  return {
    isShown: (id: string) => shownIds.has(id),
    isOpen: (id: string) => expanded.has(id),
    toggle: (id: string) =>
      setExpanded((previous) => {
        const next = new Set(previous);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    hasGroups: groups.length > 0,
    anyExpanded,
    toggleAll: () => setExpanded(anyExpanded ? new Set() : new Set(groups.map((node) => node.id))),
  };
}

type Fold = ReturnType<typeof useFold>;

function FoldAllButton({ fold }: { fold: Fold }) {
  if (!fold.hasGroups) return null;
  return (
    <Button type="button" variant="outline" size="sm" className="h-8 rounded-lg px-2.5 text-xs font-semibold" onClick={fold.toggleAll}>
      {fold.anyExpanded ? <ChevronsDownUp className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> : <ChevronsUpDown className="mr-1 h-3.5 w-3.5" aria-hidden="true" />}
      {fold.anyExpanded ? "Collapse all" : "Expand all"}
    </Button>
  );
}

/** The SL No cell: the item's coloured pill; a sub-item's number, quieter. */
function SlNoCell({ node }: { node: DprBreakdownNode }) {
  return node.depth === 0 ? (
    <DprSlNoPill slNo={node.slNo} seed={node.id} />
  ) : (
    <span className="block truncate text-xs font-semibold tabular-nums text-muted-foreground" title={node.slNo}>
      {node.slNo}
    </span>
  );
}

/** The name cell: the fold arrow, the level marker, the name — and "All needed" on a parent counted so. */
function NameCell({
  node,
  fold,
  badge,
  allNeeded,
}: {
  node: DprBreakdownNode;
  fold: Fold;
  badge?: ReactNode;
  /** Parents counted done only when all their sub-items are (the least done). */
  allNeeded?: ReadonlySet<string>;
}) {
  const open = fold.isOpen(node.id);
  return (
    <span className="flex min-w-0 items-center gap-1.5" style={{ paddingLeft: indentFor(node.depth) }}>
      {!node.isLeaf ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            fold.toggle(node.id);
          }}
          aria-expanded={open}
          aria-label={`${open ? "Hide" : "Show"} what is under ${node.slNo || "it"}`}
          className="-ml-1 shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {open ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />}
        </button>
      ) : node.depth > 0 ? (
        <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      ) : (
        <span className="w-4 shrink-0" aria-hidden="true" />
      )}
      <span className={cn("min-w-0 truncate", node.depth === 0 ? "font-bold" : !node.isLeaf ? "font-semibold" : "")} title={pathOf(node)}>
        {node.description || "—"}
      </span>
      {allNeeded?.has(node.id) ? <SiteAllNeededChip /> : null}
      {badge}
    </span>
  );
}

/** Done to date as a share of the scope: the figure, with a thin bar under it. */
function ScopeShare({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="text-muted-foreground">—</span>;
  const width = Math.max(0, Math.min(100, pct));
  return (
    <span className="inline-flex w-full flex-col items-end gap-1">
      <span className={cn("text-sm font-bold tabular-nums", pct >= 100 - 1e-9 ? "text-emerald-700" : "text-foreground")}>{formatPct(pct)}</span>
      <span className="h-1 w-full max-w-[64px] overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <span className="block h-full rounded-full bg-emerald-500" style={{ width: `${width}%` }} />
      </span>
    </span>
  );
}

function AchievementBadge({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="text-muted-foreground">—</span>;
  return (
    <StatusBadge status="Achievement" tone={pct >= 100 ? "success" : pct >= 75 ? "warning" : "danger"}>
      {formatPct(pct)}
    </StatusBadge>
  );
}

/* ── Item progress ──────────────────────────────────────────────────────────────────────────── */

/** Item progress's columns, in order (Settings › Columns lists them as "site-report-progress"). */
type ProgressColumn =
  | "slNo"
  | "item"
  | "scope"
  | "unit"
  | "scopeQty"
  | "toDate"
  | "scopePct"
  | "balance"
  | "planned"
  | "done"
  | "variance"
  | "achievement"
  | "days"
  | "lastDay";

const PROGRESS_COLUMNS: readonly ProgressColumn[] = [
  "slNo",
  "item",
  "scope",
  "unit",
  "scopeQty",
  "toDate",
  "scopePct",
  "balance",
  "planned",
  "done",
  "variance",
  "achievement",
  "days",
  "lastDay",
];

/** Each column's width (px); the item's name takes what is left. */
const PROGRESS_WIDTH: Record<Exclude<ProgressColumn, "slNo" | "item">, number> = {
  scope: 92,
  unit: 64,
  scopeQty: 100,
  toDate: 100,
  scopePct: 92,
  balance: 96,
  planned: 96,
  done: 96,
  variance: 96,
  achievement: 84,
  days: 60,
  lastDay: 84,
};

/** The projections' columns: gone when Site progress has none (Settings › Site progress). */
const PLAN_COLUMNS: ReadonlySet<ProgressColumn> = new Set<ProgressColumn>(["planned", "variance", "achievement"]);

function ProgressReport({
  rows,
  summary,
  showScopes,
  decimalsFor,
  subtitle,
  periodNoun,
  daysExpected,
  dayNoun,
  hasItems,
  itemsHref,
  allNeeded,
  shown: columnShown,
  projections,
}: {
  rows: readonly DprSiteProgressRow[];
  summary: ReturnType<typeof buildDprSiteProgressReport>["summary"];
  showScopes: boolean;
  decimalsFor: (unit: string) => number;
  subtitle: string;
  periodNoun: string;
  daysExpected: number;
  dayNoun: string;
  hasItems: boolean;
  itemsHref: string;
  /** Parents counted done only when all their sub-items are. */
  allNeeded: ReadonlySet<string>;
  /** Settings › Columns: whether the table shows a column. */
  shown: (columnId: string) => boolean;
  /** Site progress plans its items: off, nothing planned shows (no Planned, Variance, Achievement). */
  projections: boolean;
}) {
  const nodes = useMemo(() => rows.map((row) => row.node), [rows]);
  const fold = useFold(nodes);
  const shownRows = rows.filter((row) => fold.isShown(row.node.id));
  const slNoWidth = dprSlNoColumnWidth(shownRows.map((row) => row.node.slNo));
  const columns = PROGRESS_COLUMNS.filter(
    (column) => columnShown(column) && (column !== "scope" || showScopes) && (projections || !PLAN_COLUMNS.has(column)),
  );
  // The columns shown, and at least 280px for the item's name: a narrower screen scrolls the table in its box.
  const minWidth =
    (columns.includes("slNo") ? slNoWidth : 0) +
    280 +
    columns.reduce((sum, column) => sum + (column === "slNo" || column === "item" ? 0 : PROGRESS_WIDTH[column]), 0);
  /** Items with no quantity given: their scope is read as 1 unit of the item. */
  const missingScope = rows.filter((row) => row.node.depth === 0 && !row.scopeGiven).length;
  /** Main items started but short of their scope by the period's end. */
  const inProgress = rows.filter(
    (row) => row.node.depth === 0 && row.toDateQty > 1e-9 && !(row.totalQty > 1e-9 && row.toDateQty >= row.totalQty - 1e-9),
  ).length;

  if (!hasItems || rows.length === 0) {
    return (
      <DprReportCard icon={Activity} colours={["#6ee7b7", "#059669"]} title="Item progress">
        <DprReportZero
          icon={ListChecks}
          colours={["#6ee7b7", "#059669"]}
          glow={["rgba(110, 231, 183, 0.5)", "rgba(147, 197, 253, 0.45)"]}
          title={hasItems ? "No items in this scope" : "No items yet"}
          text={
            hasItems
              ? "Choose another scope, or add items to this one."
              : projections
                ? "Add the site's items, set their projections, and their progress shows here."
                : "Add the site's items, and their progress shows here."
          }
        />
        {!hasItems ? (
          <div className="-mt-4 flex justify-center pb-6">
            <Button asChild size="sm" variant="outline">
              <Link href={itemsHref}>Go to Items &amp; sub-items</Link>
            </Button>
          </div>
        ) : null}
      </DprReportCard>
    );
  }

  const headOf: Record<ProgressColumn, ReactNode> = {
    slNo: <TableHead className="truncate">SL No</TableHead>,
    item: <TableHead className="truncate">Item / sub-item</TableHead>,
    scope: <TableHead className="truncate">Scope</TableHead>,
    unit: <TableHead className="truncate">Unit</TableHead>,
    scopeQty: (
      <TableHead className="whitespace-normal text-right leading-tight" title="The item's quantity, carried down to its sub-items by their quantity per unit">
        Scope qty
      </TableHead>
    ),
    toDate: (
      <TableHead className="whitespace-normal text-right leading-tight" title="Everything submitted up to the period's end">
        Done to date
      </TableHead>
    ),
    scopePct: (
      <TableHead className="whitespace-normal text-right leading-tight" title="Done to date ÷ scope quantity">
        % of scope
      </TableHead>
    ),
    balance: (
      <TableHead className="truncate text-right" title="Scope quantity less done to date">
        Balance
      </TableHead>
    ),
    planned: (
      <TableHead className="truncate text-right" title="Projected for the period">
        Planned
      </TableHead>
    ),
    done: (
      <TableHead className="truncate text-right" title="Submitted work in the period">
        Done
      </TableHead>
    ),
    variance: (
      <TableHead className="truncate text-right" title="Done less planned">
        Variance
      </TableHead>
    ),
    achievement: (
      <TableHead className="truncate text-right" title="Achievement: done ÷ planned">
        Ach.
      </TableHead>
    ),
    days: (
      <TableHead className="truncate text-right" title="Days worked in the period">
        Days
      </TableHead>
    ),
    lastDay: (
      <TableHead className="truncate" title="The last day worked in the period">
        Last day
      </TableHead>
    ),
  };

  return (
    <div className="space-y-4">
      <DprStatStrip label="Figures at a glance">
        {projections ? (
          <>
            <DprStat
              accent="#059669"
              label="Items worked"
              value={`${summary.worked} / ${summary.items}`}
              detail={`${summary.planned} planned · ${summary.completed} complete`}
            />
            <DprStat
              accent="#16a34a"
              label="On plan"
              value={summary.onPlan}
              valueClassName="text-emerald-600"
              detail={summary.planned > 0 ? `of ${plural(summary.planned, "planned item")}` : "nothing planned"}
            />
            <DprStat
              accent="#e11d48"
              label="Behind plan"
              value={summary.behind}
              valueClassName={summary.behind > 0 ? "text-rose-600" : undefined}
              detail={summary.unplanned > 0 ? `${plural(summary.unplanned, "item")} worked without a plan` : "planned items short of it"}
            />
          </>
        ) : (
          <>
            <DprStat
              accent="#059669"
              label="Items worked"
              value={`${summary.worked} / ${summary.items}`}
              detail={`worked this ${periodNoun}`}
            />
            <DprStat
              accent="#16a34a"
              label="Complete"
              value={summary.completed}
              valueClassName="text-emerald-600"
              detail={`of ${plural(summary.items, "item")}, against scope`}
            />
            <DprStat accent="#d97706" label="In progress" value={inProgress} detail="started, short of their scope" />
          </>
        )}
        <DprStat
          accent="#0891b2"
          label="Days worked"
          value={summary.daysWorked}
          detail={`of ${plural(daysExpected, dayNoun)} so far this ${periodNoun}`}
        />
      </DprStatStrip>

      <DprReportCard
        icon={Activity}
        colours={["#6ee7b7", "#059669"]}
        title="Progress by item"
        subtitle={subtitle}
        aside={
          <span className="flex flex-wrap items-center gap-2">
            <FoldAllButton fold={fold} />
            <InfoTip label="About item progress">
              Scope qty is the item&apos;s quantity (given on Items &amp; sub-items) — 1 unit of it when none is given, shown in
              grey — and a sub-item&apos;s is that times its quantity per unit of the item. Done to date is everything submitted up to the period&apos;s end, read against the scope as a
              % and a balance.{" "}
              {projections ? "Planned is what the item's projections put in the period, a sub-item its share. " : ""}Done is
              submitted site work in the period — every parent follows its sub-items by their share, as on the daily entry.
              Drafts do not count. Each figure is in its own row&apos;s unit. Columns can be hidden in Daily Progress › Settings ›
              Columns.
            </InfoTip>
          </span>
        }
      >
        {missingScope > 0 ? (
          // Done against scope needs the item's quantity: say which are missing it, and where it is given.
          <p className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900 sm:px-5">
            {missingScope === summary.items
              ? "No item has a quantity given, so each is read as 1 unit (1 Lot, 1 Rmt…) and its sub-items by their quantity per unit — shown in grey."
              : `${plural(missingScope, "item")} of ${summary.items} ${missingScope === 1 ? "has" : "have"} no quantity given, so ${missingScope === 1 ? "it is" : "they are"} read as 1 unit (1 Lot, 1 Rmt…) and ${missingScope === 1 ? "its" : "their"} sub-items by their quantity per unit — shown in grey.`}{" "}
            <Link href={itemsHref} className="underline underline-offset-2">
              Give the quantity on Items &amp; sub-items
            </Link>{" "}
            if it is more than one.
          </p>
        ) : null}
        <Table {...TABLE_PROPS} className="table-fixed" style={{ minWidth }}>
          <colgroup>
            {columns.map((column) =>
              column === "slNo" ? (
                <col key={column} style={{ width: slNoWidth }} />
              ) : column === "item" ? (
                <col key={column} />
              ) : (
                <col key={column} style={{ width: PROGRESS_WIDTH[column] }} />
              ),
            )}
          </colgroup>
          <TableHeader>
            <TableRow>
              {columns.map((column) => (
                <Fragment key={column}>{headOf[column]}</Fragment>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shownRows.map((row) => {
              const { node } = row;
              const qty = (value: number) => formatQtyFixed(value, decimalsFor(node.unit));
              const variance = `${row.varianceQty > 0 ? "+" : ""}${qty(row.varianceQty)}`;
              const strong = node.depth === 0;
              const none = <span className="text-muted-foreground">—</span>;
              const cells: Record<ProgressColumn, ReactNode> = {
                slNo: (
                  <TableCell className="py-1.5">
                    <SlNoCell node={node} />
                  </TableCell>
                ),
                item: (
                  <TableCell className="text-sm">
                    <NameCell node={node} fold={fold} allNeeded={allNeeded} />
                  </TableCell>
                ),
                scope: <TableCell className="py-1.5">{strong ? <StatusBadge status={node.scope} tone={dprScopeTone(node.scope)} /> : null}</TableCell>,
                unit: (
                  <TableCell className={lineCell} title={node.unit}>
                    {node.unit || "—"}
                  </TableCell>
                ),
                scopeQty: (
                  <TableCell
                    className={cn(numberCell, strong && "font-semibold", !row.scopeGiven && "text-muted-foreground")}
                    title={row.scopeGiven ? undefined : "The item has no quantity given: read as 1 unit of it, this by its quantity per unit"}
                  >
                    {qty(row.totalQty)}
                  </TableCell>
                ),
                toDate: <TableCell className={cn(numberCell, strong ? "font-bold" : "font-medium")}>{qty(row.toDateQty)}</TableCell>,
                scopePct: (
                  <TableCell className="whitespace-nowrap text-right">
                    <ScopeShare pct={row.progressPct} />
                  </TableCell>
                ),
                balance: <TableCell className={cn(numberCell, !row.scopeGiven && "text-muted-foreground")}>{qty(row.balanceQty)}</TableCell>,
                planned: <TableCell className={numberCell}>{row.plannedQty ? qty(row.plannedQty) : none}</TableCell>,
                done: <TableCell className={cn(numberCell, strong ? "font-bold" : "font-medium")}>{qty(row.doneQty)}</TableCell>,
                variance: (
                  <TableCell
                    className={cn(numberCell, row.varianceQty < 0 ? "text-destructive" : row.varianceQty > 0 ? "text-emerald-600" : "")}
                    title={variance}
                  >
                    {row.plannedQty || row.doneQty ? variance : none}
                  </TableCell>
                ),
                achievement: (
                  <TableCell className="whitespace-nowrap text-right">
                    <AchievementBadge pct={row.achievementPct} />
                  </TableCell>
                ),
                days: <TableCell className={numberCell}>{row.workedDays || "—"}</TableCell>,
                lastDay: (
                  <TableCell className={cn(lineCell, "tabular-nums")} title={row.lastWorkedDate ? formatDisplayDate(row.lastWorkedDate) : undefined}>
                    {row.lastWorkedDate ? dprShortDate(row.lastWorkedDate) : "—"}
                  </TableCell>
                ),
              };
              return (
                <TableRow
                  key={node.id}
                  className={cn(strong && "border-t-2 border-border/60 bg-muted/20", !node.isLeaf && "cursor-pointer")}
                  onClick={!node.isLeaf ? () => fold.toggle(node.id) : undefined}
                >
                  {columns.map((column) => (
                    <Fragment key={column}>{cells[column]}</Fragment>
                  ))}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </DprReportCard>
    </div>
  );
}

/* ── Day by day ─────────────────────────────────────────────────────────────────────────────── */

/** Day by day's columns before the days themselves (Settings › Columns: "site-report-daily"). */
type DailyColumn = "slNo" | "item" | "scope" | "unit" | "scopeQty" | "toDate" | "scopePct" | "periodTotal";

const DAILY_COLUMNS: readonly DailyColumn[] = ["slNo", "item", "scope", "unit", "scopeQty", "toDate", "scopePct", "periodTotal"];

const DAILY_WIDTH: Record<Exclude<DailyColumn, "slNo">, number> = {
  item: 260,
  scope: 92,
  unit: 64,
  scopeQty: 100,
  toDate: 100,
  scopePct: 92,
  periodTotal: 96,
};

function DailyReport({
  dates,
  rows,
  showScopes,
  decimalsFor,
  subtitle,
  periodNoun,
  against,
  allNeeded,
  shown: columnShown,
}: {
  dates: readonly string[];
  rows: ReturnType<typeof buildDprSiteDailyRegister>["rows"];
  showScopes: boolean;
  decimalsFor: (unit: string) => number;
  subtitle: string;
  periodNoun: string;
  /** Each row's scope quantity and done to date (`buildDprSiteProgressReport`, same period). */
  against: ReadonlyMap<string, DprSiteProgressRow>;
  /** Parents counted done only when all their sub-items are. */
  allNeeded: ReadonlySet<string>;
  /** Settings › Columns: whether the table shows a column (the days themselves always show). */
  shown: (columnId: string) => boolean;
}) {
  /** Only what was worked (and the items above it), unless every line is asked for. */
  const [everyLine, setEveryLine] = useState(false);
  const listed = useMemo(() => (everyLine ? rows : rows.filter((row) => row.total !== 0)), [rows, everyLine]);
  const nodes = useMemo(() => listed.map((row) => row.node), [listed]);
  const fold = useFold(nodes);
  const shownRows = listed.filter((row) => fold.isShown(row.node.id));
  const slNoWidth = dprSlNoColumnWidth(shownRows.map((row) => row.node.slNo));
  const columns = DAILY_COLUMNS.filter((column) => columnShown(column) && (column !== "scope" || showScopes));
  const fixed = columns.reduce((sum, column) => sum + (column === "slNo" ? slNoWidth : DAILY_WIDTH[column]), 0);

  if (dates.length === 0) {
    return (
      <DprReportCard icon={CalendarDays} colours={["#67e8f9", "#0891b2"]} title="Day by day">
        <DprReportZero
          icon={CalendarDays}
          colours={["#67e8f9", "#0891b2"]}
          glow={["rgba(103, 232, 249, 0.5)", "rgba(165, 180, 252, 0.45)"]}
          title={`Nothing submitted this ${periodNoun}`}
          text="Each day the site submits shows here as a column, with what was done on every item and sub-item."
        />
      </DprReportCard>
    );
  }

  const headOf: Record<DailyColumn, ReactNode> = {
    slNo: <TableHead className="truncate">SL No</TableHead>,
    item: <TableHead className="truncate">Item / sub-item</TableHead>,
    scope: <TableHead className="truncate">Scope</TableHead>,
    unit: <TableHead className="truncate">Unit</TableHead>,
    scopeQty: (
      <TableHead className="whitespace-normal text-right leading-tight" title="The item's quantity, carried down to its sub-items by their quantity per unit">
        Scope qty
      </TableHead>
    ),
    toDate: (
      <TableHead className="whitespace-normal text-right leading-tight" title="Everything submitted up to the period's end">
        Done to date
      </TableHead>
    ),
    scopePct: (
      <TableHead className="whitespace-normal text-right leading-tight" title="Done to date ÷ scope quantity">
        % of scope
      </TableHead>
    ),
    periodTotal: (
      <TableHead className="truncate text-right" title={`Everything done this ${periodNoun}`}>
        This {periodNoun}
      </TableHead>
    ),
  };

  return (
    <DprReportCard
      icon={CalendarDays}
      colours={["#67e8f9", "#0891b2"]}
      title="Day by day"
      subtitle={`${subtitle} · ${plural(dates.length, "day")} submitted`}
      aside={
        <span className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={everyLine}
            className="h-8 rounded-lg px-2.5 text-xs font-semibold"
            onClick={() => setEveryLine((previous) => !previous)}
          >
            {everyLine ? "Worked lines only" : "Every line"}
          </Button>
          <FoldAllButton fold={fold} />
          <InfoTip label="About day by day">
            One column per day the site submitted in the period; drafts are left out. A parent&apos;s day is its sub-items&apos;
            work that day, by their share. Each figure is in its own row&apos;s unit.
          </InfoTip>
        </span>
      }
    >
      <Table {...TABLE_PROPS} className="table-fixed" style={{ minWidth: fixed + dates.length * 76 }}>
        <colgroup>
          {columns.map((column) =>
            column === "slNo" ? <col key={column} style={{ width: slNoWidth }} /> : <col key={column} style={{ width: DAILY_WIDTH[column] }} />,
          )}
          {dates.map((date) => (
            <col key={date} className="w-[76px]" />
          ))}
        </colgroup>
        <TableHeader>
          <TableRow>
            {columns.map((column) => (
              <Fragment key={column}>{headOf[column]}</Fragment>
            ))}
            {dates.map((date) => (
              <TableHead key={date} className="truncate text-right tabular-nums" title={formatDisplayDate(date)}>
                {dprShortDate(date)}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shownRows.map((row) => {
            const { node } = row;
            const qty = (value: number) => formatQtyFixed(value, decimalsFor(node.unit));
            const strong = node.depth === 0;
            const standing = against.get(node.id);
            const cells: Record<DailyColumn, ReactNode> = {
              slNo: (
                <TableCell className="py-1.5">
                  <SlNoCell node={node} />
                </TableCell>
              ),
              item: (
                <TableCell className="text-sm">
                  <NameCell node={node} fold={fold} allNeeded={allNeeded} />
                </TableCell>
              ),
              scope: <TableCell className="py-1.5">{strong ? <StatusBadge status={node.scope} tone={dprScopeTone(node.scope)} /> : null}</TableCell>,
              unit: (
                <TableCell className={lineCell} title={node.unit}>
                  {node.unit || "—"}
                </TableCell>
              ),
              scopeQty: (
                <TableCell className={cn(numberCell, strong && "font-semibold")}>
                  {standing ? (
                    <span
                      className={cn(!standing.scopeGiven && "text-muted-foreground")}
                      title={standing.scopeGiven ? undefined : "The item has no quantity given: read as 1 unit of it, this by its quantity per unit"}
                    >
                      {qty(standing.totalQty)}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
              ),
              toDate: <TableCell className={cn(numberCell, "font-medium")}>{qty(standing?.toDateQty ?? 0)}</TableCell>,
              scopePct: (
                <TableCell className="whitespace-nowrap text-right">
                  <ScopeShare pct={standing?.progressPct ?? null} />
                </TableCell>
              ),
              periodTotal: (
                <TableCell className={cn(numberCell, "font-bold")}>{row.total ? qty(row.total) : <span className="text-muted-foreground">—</span>}</TableCell>
              ),
            };
            return (
              <TableRow
                key={node.id}
                className={cn(strong && "border-t-2 border-border/60 bg-muted/20", !node.isLeaf && "cursor-pointer")}
                onClick={!node.isLeaf ? () => fold.toggle(node.id) : undefined}
              >
                {columns.map((column) => (
                  <Fragment key={column}>{cells[column]}</Fragment>
                ))}
                {dates.map((date) => {
                  const value = row.byDate.get(date);
                  return (
                    <TableCell key={date} className={cn(numberCell, strong && "font-semibold")}>
                      {value ? qty(value) : <span className="text-muted-foreground/60">·</span>}
                    </TableCell>
                  );
                })}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </DprReportCard>
  );
}

/* ── Recording ──────────────────────────────────────────────────────────────────────────────── */

/** Recording's columns (Settings › Columns: "site-report-recording"). */
type RecordingColumn = "date" | "scope" | "status" | "lines" | "manpower" | "hoursLost" | "preparedBy" | "open";

const RECORDING_COLUMNS: readonly RecordingColumn[] = ["date", "scope", "status", "lines", "manpower", "hoursLost", "preparedBy", "open"];

/** Each column's width (px); Prepared by takes what is left (at least 172px). */
const RECORDING_WIDTH: Record<Exclude<RecordingColumn, "preparedBy">, number> = {
  date: 120,
  scope: 92,
  status: 112,
  lines: 88,
  manpower: 96,
  hoursLost: 88,
  open: 92,
};

function RecordingReport({
  rows,
  summary,
  showScopes,
  scopeCount,
  subtitle,
  periodNoun,
  dayNoun,
  dayHref,
  shown: columnShown,
}: {
  rows: ReturnType<typeof buildDprSiteRecordingStatus>["rows"];
  /** How many scopes are read: each owes its own entry on a recording day. */
  scopeCount: number;
  summary: ReturnType<typeof buildDprSiteRecordingStatus>["summary"];
  showScopes: boolean;
  subtitle: string;
  periodNoun: string;
  dayNoun: string;
  /** The day's entry to open, or — missing — the daily entry for that day. */
  dayHref: (row: ReturnType<typeof buildDprSiteRecordingStatus>["rows"][number]) => string;
  /** Settings › Columns: whether the table shows a column. */
  shown: (columnId: string) => boolean;
}) {
  const columns = RECORDING_COLUMNS.filter((column) => columnShown(column) && (column !== "scope" || showScopes));
  const minWidth = columns.reduce((sum, column) => sum + (column === "preparedBy" ? 172 : RECORDING_WIDTH[column]), 0);
  const headOf: Record<RecordingColumn, ReactNode> = {
    date: <TableHead className="truncate">Date</TableHead>,
    scope: <TableHead className="truncate">Scope</TableHead>,
    status: <TableHead className="truncate">Status</TableHead>,
    lines: (
      <TableHead className="truncate text-right" title="Lines with a quantity entered">
        Lines
      </TableHead>
    ),
    manpower: (
      <TableHead className="truncate text-right" title="Headcount entered, all trades">
        Manpower
      </TableHead>
    ),
    hoursLost: <TableHead className="truncate text-right">Hours lost</TableHead>,
    preparedBy: <TableHead className="truncate">Prepared by</TableHead>,
    open: (
      <TableHead>
        <span className="sr-only">Open</span>
      </TableHead>
    ),
  };
  return (
    <div className="space-y-4">
      <DprStatStrip label="Figures at a glance">
        <DprStat
          accent="#4f46e5"
          label="Entries due"
          value={summary.expected}
          detail={scopeCount > 1 ? `one per scope per ${dayNoun}, to today` : `one per ${dayNoun}, up to today`}
        />
        <DprStat
          accent="#059669"
          label="Submitted"
          value={summary.submitted}
          valueClassName="text-emerald-600"
          detail={summary.extra > 0 ? `${plural(summary.extra, "day")} beyond the ${dayNoun}s` : "counted in every report"}
        />
        <DprStat
          accent="#d97706"
          label="Drafts"
          value={summary.drafts}
          valueClassName={summary.drafts > 0 ? "text-amber-600" : undefined}
          detail="entered, not submitted: not counted yet"
        />
        <DprStat
          accent="#e11d48"
          label="Missing"
          value={summary.missing}
          valueClassName={summary.missing > 0 ? "text-rose-600" : undefined}
          detail={`entries due with none made`}
        />
      </DprStatStrip>

      <DprReportCard
        icon={ClipboardCheck}
        colours={["#a5b4fc", "#4f46e5"]}
        title="Recording by day"
        subtitle={subtitle}
        aside={
          <span className="flex flex-wrap items-center gap-2">
            {summary.missing > 0 ? <DprReportPill tone="danger">{summary.missing} missing</DprReportPill> : null}
            <InfoTip label="About recording">
              Every {dayNoun} of each scope up to today (Daily Progress › Settings sets which days are), and every day the
              site entered anyway. Submitted days count in the reports; drafts do not until they are submitted. Open a day to
              see it, or enter a missing one.
            </InfoTip>
          </span>
        }
      >
        {rows.length === 0 ? (
          <DprReportZero
            icon={ClipboardCheck}
            colours={["#a5b4fc", "#4f46e5"]}
            glow={["rgba(165, 180, 252, 0.55)", "rgba(110, 231, 183, 0.4)"]}
            title={`No ${dayNoun}s yet this ${periodNoun}`}
            text="Days due and days entered show here as the period runs."
          />
        ) : (
          <Table {...TABLE_PROPS} className="table-fixed" style={{ minWidth }}>
            <colgroup>
              {columns.map((column) =>
                column === "preparedBy" ? <col key={column} /> : <col key={column} style={{ width: RECORDING_WIDTH[column] }} />,
              )}
            </colgroup>
            <TableHeader>
              <TableRow>
                {columns.map((column) => (
                  <Fragment key={column}>{headOf[column]}</Fragment>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const state = DAY_STATE[row.state];
                const cells: Record<RecordingColumn, ReactNode> = {
                  date: (
                    <TableCell className={cn(lineCell, "tabular-nums")} title={formatDisplayDate(row.date)}>
                      {formatDisplayDate(row.date)}
                      {!row.expected ? <span className="ml-1 text-[11px] text-muted-foreground">(extra)</span> : null}
                    </TableCell>
                  ),
                  scope: (
                    <TableCell className="py-1.5">
                      <StatusBadge status={row.scope} tone={dprScopeTone(row.scope)} />
                    </TableCell>
                  ),
                  status: (
                    <TableCell className="py-1.5">
                      <StatusBadge status={state.text} tone={state.tone} />
                    </TableCell>
                  ),
                  lines: <TableCell className={numberCell}>{row.entry ? row.lines : "—"}</TableCell>,
                  manpower: <TableCell className={numberCell}>{row.entry ? row.manpower : "—"}</TableCell>,
                  hoursLost: <TableCell className={numberCell}>{row.lostTimeHours ? row.lostTimeHours : "—"}</TableCell>,
                  preparedBy: (
                    <TableCell className={lineCell} title={row.entry?.preparedByName}>
                      {row.entry?.preparedByName || "—"}
                    </TableCell>
                  ),
                  open: (
                    <TableCell className="py-1.5 text-right">
                      <Button asChild size="sm" variant={row.entry ? "outline" : "default"} className="h-7 rounded-md px-2.5 text-xs">
                        <Link href={dayHref(row)} aria-label={`${row.entry ? "Open" : "Enter"} ${row.scope} ${formatDisplayDate(row.date)}`}>
                          {row.entry ? "Open" : "Enter"}
                        </Link>
                      </Button>
                    </TableCell>
                  ),
                };
                return (
                  <TableRow key={`${row.scope}-${row.date}`}>
                    {columns.map((column) => (
                      <Fragment key={column}>{cells[column]}</Fragment>
                    ))}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </DprReportCard>
    </div>
  );
}
