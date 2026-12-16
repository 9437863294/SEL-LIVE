"use client";

/**
 * Daily Progress reports — the screen, with its data as props (the page at
 * `app/(protected)/project-management/dpr/reports` checks access and loads the register).
 *
 * Eleven views over the same register, each scoped to Civil, Erection, Supply or all of them and read
 * at whatever period the picker is set to (the Forecast is always from today). Five were added on
 * 2026-12-15 (the user, of the projections and the daily sheets: "i want all the possible reports
 * for this module"): Day by day, Projection records, Revisions, Forecast and Recording; then
 * Projection vs progress ("what the projection is given and what the progress", `reports-projection-progress.tsx`),
 * with the long periods the picker offers here — this month, this FY or any FY, all time
 * (`reports-registers.tsx`, `reports-projections.tsx`, `reports-forecast.tsx`). Projections come from the planning engine (working
 * calendar, spread, shorter period owning overlapped days), so a monthly plan and a weekly question
 * still line up.
 *
 * The plan-vs-actual view is unit-free: each bucket is a share of the period's plan, so lines in
 * Cum and Nos sit on one axis without their quantities ever being added together. Its value mode,
 * and the value figures on BOQ progress, put the same quantities in money instead — quantity × the
 * BOQ line's rate (`project-management-dpr-values.ts`); a line with no rate is counted, not valued.
 *
 * Every table keeps its data inside itself, as the Projections views do: one line per row, fixed
 * columns with the long text cut short (full text on hover), a bounded height under a pinned
 * header, and a narrow screen scrolls the table sideways in its own box.
 */

import { useMemo, useState } from "react";
import {
  Activity,
  CalendarClock,
  CalendarDays,
  ClipboardCheck,
  CloudSun,
  Download,
  GitCompareArrows,
  History,
  LineChart as LineChartIcon,
  Target,
  Truck,
  Users,
} from "lucide-react";
import {
  DPR_SCOPES,
  buildDprEquipmentSummary,
  buildDprHindrances,
  buildDprLostTime,
  buildDprPeriodReport,
  dprToCsv,
  type DprScope,
} from "@/lib/project-management-dpr";
import {
  buildDprShareToDate,
  buildDprShareTrend,
  dprCalendar,
  indexDprActuals,
  isValidRange,
} from "@/lib/project-management-dpr-plan";
import {
  dprExpectedDaysIn,
  dprScheduleIsDaily,
  dprScopeScheduleOf,
} from "@/lib/project-management-dpr-schedule";
import {
  buildDprDailyRegister,
  buildDprForecast,
  buildDprManpowerReport,
  buildDprProjectionRecordReport,
  buildDprProjectionVsProgress,
  buildDprRecordingStatus,
  buildDprRevisionLog,
  dprAllTimeRange,
  dprLastWorkedDates,
  dprProgressDates,
  dprTradeOrder,
} from "@/lib/project-management-dpr-reports";
import { DprDailyView, DprRecordingView } from "@/components/project-management/dpr/reports-registers";
import { DprProjectionRecordsView, DprRevisionsView } from "@/components/project-management/dpr/reports-projections";
import { DprForecastView } from "@/components/project-management/dpr/reports-forecast";
import { DprProjectionProgressView } from "@/components/project-management/dpr/reports-projection-progress";
import {
  DPR_HERO_PRIMARY,
  DprReportsHero,
  type DprReportTab,
} from "@/components/project-management/dpr/reports-hero";
import { DprManpowerView } from "@/components/project-management/dpr/reports-manpower";
import { DprBoqProgressView } from "@/components/project-management/dpr/reports-boq-progress";
import type { DprBoqProgressTableRow } from "@/components/project-management/dpr/reports-boq-table";
import { DprTrendView } from "@/components/project-management/dpr/reports-trend";
import { DprDelaysView, DprPlantView } from "@/components/project-management/dpr/reports-plant-delays";
import { arrangeByBreakdown } from "@/lib/project-management-dpr-breakdown";
import {
  buildDprRateLookup,
  buildDprValueToDate,
  buildDprValueTrend,
  dprPeriodRowValue,
  dprRateOf,
  formatDprValue,
} from "@/lib/project-management-dpr-values";
import { cn } from "@/lib/utils";
import type { DprDataState } from "@/components/project-management/dpr/use-dpr-data";
import {
  DPR_FIELD_ACCENTS,
  DPR_TABS,
  DprFieldLabel,
  DprPageShell,
  DprPeriodPicker,
  DprScopeTabs,
  defaultPeriodSelection,
  formatRangeCompact,
  resolvePeriodRange,
  resolveTrendGranularity,
  todayIso,
  type DprPeriodSelection,
} from "@/components/project-management/dpr/dpr-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export type DprReportViewId =
  | "progress"
  | "versus"
  | "trend"
  | "daily"
  | "projections"
  | "revisions"
  | "forecast"
  | "recording"
  | "manpower"
  | "equipment"
  | "delays";
type ViewId = DprReportViewId;

/** The reports, as tabs in the headline band, each with its chip colours. */
const VIEWS: readonly DprReportTab<ViewId>[] = [
  { id: "progress", label: "BOQ progress", icon: Activity, colours: ["#6ee7b7", "#059669"] },
  { id: "versus", label: "Projection vs progress", icon: GitCompareArrows, colours: ["#a5b4fc", "#4f46e5"] },
  { id: "trend", label: "Plan vs actual", icon: LineChartIcon, colours: ["#93c5fd", "#2563eb"] },
  { id: "daily", label: "Day by day", icon: CalendarDays, colours: ["#67e8f9", "#0891b2"] },
  { id: "projections", label: "Projection records", icon: Target, colours: ["#a5b4fc", "#4f46e5"] },
  { id: "revisions", label: "Revisions", icon: History, colours: ["#fdba74", "#ea580c"] },
  { id: "forecast", label: "Forecast", icon: CalendarClock, colours: ["#5eead4", "#0d9488"] },
  { id: "recording", label: "Recording", icon: ClipboardCheck, colours: ["#93c5fd", "#1d4ed8"] },
  { id: "manpower", label: "Manpower", icon: Users, colours: ["#c4b5fd", "#7c3aed"] },
  { id: "equipment", label: "Plant", icon: Truck, colours: ["#fcd34d", "#d97706"] },
  { id: "delays", label: "Delays", icon: CloudSun, colours: ["#fda4af", "#e11d48"] },
];

const REPORTS_TAB = DPR_TABS.find((tab) => tab.key === "reports")!;

const PERIOD_WORDS = {
  Day: { choice: "daily", noun: "day" },
  Week: { choice: "weekly", noun: "week" },
  Month: { choice: "monthly", noun: "month" },
  Custom: { choice: "custom range", noun: "period" },
  FY: { choice: "financial year", noun: "financial year" },
  All: { choice: "all time", noun: "period" },
} as const;

/** A BOQ progress row: a leaf line (`row`), or a group (`row` null) with its rolled-up figures. */
type ProgressRow = DprBoqProgressTableRow;

/** A report named in the address (`?view=`), or null. */
export const isDprReportViewId = (value: unknown): value is DprReportViewId =>
  VIEWS.some((tab) => tab.id === value);

export function DprReportsView({
  data,
  mappingId,
  canExport,
  initialView = "progress",
}: {
  data: DprDataState;
  mappingId: string;
  /** DPR › Export: taking the figures away as a file, not merely reading them. */
  canExport: boolean;
  /** The report open first, from `?view=`. */
  initialView?: DprReportViewId;
}) {
  const { projectName, boqItems, breakdown, entries, targets, plan, settings, decimalsFor, isLoading } = data;

  const [view, setView] = useState<ViewId>(initialView);
  /** The Forecast's look-back for the recent rate, in calendar days. */
  const [forecastWindow, setForecastWindow] = useState(30);
  const [scope, setScope] = useState<DprScope | "All">("All");
  const [period, setPeriod] = useState<DprPeriodSelection>(() => defaultPeriodSelection("Month"));

  /** All time on the picker: the register's first projection or sheet to its last, or today if later. */
  const allTime = useMemo(
    () => dprAllTimeRange([...targets.flatMap((target) => [target.startDate, target.endDate]), ...entries.map((entry) => entry.date)], todayIso()),
    [targets, entries],
  );
  const range = useMemo(() => resolvePeriodRange(period, allTime), [period, allTime]);
  const scopeFilter = scope === "All" ? undefined : scope;

  const report = useMemo(
    () => buildDprPeriodReport({ boqItems, entries, targets, range, scope: scopeFilter, plan }),
    [boqItems, entries, targets, range, scopeFilter, plan],
  );

  /**
   * The BOQ progress rows. With sub-items among them, they are shown under their groups in
   * breakdown order, each group's figures rolled up from its leaves in the group's own unit;
   * without, the report's own order (worst shortfall first) stands.
   */
  const progressRows = useMemo((): ProgressRow[] => {
    const nested = report.rows.some((row) => (breakdown.nodes.get(row.id)?.depth ?? 0) > 0);
    if (!nested) {
      return report.rows.map((row) => ({ node: breakdown.nodes.get(row.id) ?? null, row, rolled: {} }));
    }
    const tree = arrangeByBreakdown(breakdown, new Map(report.rows.map((row) => [row.id, row])), {
      plannedQty: (row) => row.plannedQty,
      actualQty: (row) => row.actualQty,
      cumulativeQty: (row) => row.cumulativeQty,
    });
    const placed = new Set(tree.map((entry) => entry.node.id));
    return [
      ...tree.map((entry) => ({ node: entry.node, row: entry.row, rolled: entry.rolled })),
      ...report.rows
        .filter((row) => !placed.has(row.id))
        .map((row) => ({ node: null, row, rolled: {} })),
    ];
  }, [report.rows, breakdown]);

  const granularity = resolveTrendGranularity(period, range);
  const trend = useMemo(
    () =>
      buildDprShareTrend({
        items: boqItems,
        entries,
        plan,
        range,
        periodType: granularity,
        scope: scopeFilter,
      }),
    [boqItems, entries, plan, range, granularity, scopeFilter],
  );

  /**
   * Counted per date, so two scopes on one day are one day for a trade. The days manpower is looked
   * for are the recording days (a weekly Supply sheet is not missing manpower on the other days).
   */
  const manpower = useMemo(() => {
    const calendar = dprCalendar(settings);
    const scopes = scopeFilter
      ? [scopeFilter]
      : DPR_SCOPES.filter((candidate) => boqItems.some((item) => item.scope === candidate));
    return buildDprManpowerReport(entries, {
      scope: scopeFilter,
      range,
      calendar: {
        isWorkingDay: calendar.isWorkingDay,
        workingDays: (startDate, endDate) =>
          dprExpectedDaysIn(settings.recordingSchedule, scopes, calendar, { startDate, endDate }),
      },
      today: todayIso(),
    });
  }, [entries, scopeFilter, range, settings, boqItems]);
  /** Read over the whole register, so a trade keeps its colour whatever the period or scope. */
  const tradeOrder = useMemo(() => dprTradeOrder(entries, settings.trades), [entries, settings.trades]);

  const today = todayIso();
  /** The same range day by day, so the figures "up to today" are exact at any chart granularity. */
  const dailyTrend = useMemo(
    () =>
      buildDprShareTrend({ items: boqItems, entries, plan, range, periodType: "Day", scope: scopeFilter }),
    [boqItems, entries, plan, range, scopeFilter],
  );
  /**
   * The days a sheet was expected on in the period — each scope's recording days (Daily Progress ›
   * Settings), every working day while the scopes shown record daily.
   */
  const calendarDays = useMemo(() => {
    const scopes = scopeFilter
      ? [scopeFilter]
      : DPR_SCOPES.filter((candidate) => boqItems.some((item) => item.scope === candidate));
    const allDaily = scopes.every((candidate) =>
      dprScheduleIsDaily(dprScopeScheduleOf(settings.recordingSchedule, candidate)),
    );
    const dayNoun = allDaily ? "working day" : "recording day";
    if (!isValidRange(range)) return { working: 0, toDate: 0, dayNoun };
    const expected = dprExpectedDaysIn(settings.recordingSchedule, scopes, dprCalendar(settings), range);
    return { working: expected.length, toDate: expected.filter((date) => date <= today).length, dayNoun };
  }, [range, settings, today, scopeFilter, boqItems]);
  const progressDays = useMemo(
    () => dprProgressDates(entries, { scope: scopeFilter, range, today }).length,
    [entries, scopeFilter, range, today],
  );
  const pathById = useMemo(() => new Map(boqItems.map((item) => [item.id, item.path ?? ""])), [boqItems]);

  /* ── Values: quantity × the BOQ line's rate ─────────────────────────────────────────────── */

  const rates = useMemo(() => buildDprRateLookup(boqItems), [boqItems]);
  const scopeById = useMemo(() => new Map(boqItems.map((item) => [item.id, item.scope])), [boqItems]);
  const valueTrend = useMemo(
    () => buildDprValueTrend({ items: boqItems, entries, plan, range, periodType: granularity, scope: scopeFilter }),
    [boqItems, entries, plan, range, granularity, scopeFilter],
  );
  /**
   * The figures to date, schedule-aware: each scope's plan counts up to the day it is recorded up to
   * (today for a daily scope, its last recording day for one recorded weekly or on set days), so a
   * monthly projection recorded weekly is not behind mid-week.
   */
  const shareToDate = useMemo(
    () => buildDprShareToDate({ items: boqItems, entries, plan, range, scope: scopeFilter, settings, today: todayIso() }),
    [boqItems, entries, plan, range, scopeFilter, settings],
  );
  const valueToDate = useMemo(
    () => buildDprValueToDate({ items: boqItems, entries, plan, range, scope: scopeFilter, settings, today: todayIso() }),
    [boqItems, entries, plan, range, scopeFilter, settings],
  );
  const dailyValue = useMemo(
    () => buildDprValueTrend({ items: boqItems, entries, plan, range, periodType: "Day", scope: scopeFilter }),
    [boqItems, entries, plan, range, scopeFilter],
  );
  /**
   * A group row's value: the sum of the values of the leaf lines under it. Money adds up across
   * units, so a group is never valued from its rolled-up quantity in its own unit.
   */
  const groupValues = useMemo(() => {
    const rowById = new Map(report.rows.map((row) => [row.id, row]));
    const totals = new Map<string, { planned: number; actual: number; toDate: number; priced: number }>();
    for (const entry of progressRows) {
      if (entry.row || !entry.node) continue;
      const total = { planned: 0, actual: 0, toDate: 0, priced: 0 };
      for (const leaf of breakdown.leavesUnder(entry.node.id)) {
        const row = rowById.get(leaf.id);
        if (!row) continue;
        const value = dprPeriodRowValue(row, rates);
        if (value.rate === null) continue;
        total.planned += value.planned ?? 0;
        total.actual += value.actual ?? 0;
        total.toDate += value.toDate ?? 0;
        total.priced += 1;
      }
      totals.set(entry.node.id, total);
    }
    return totals;
  }, [report.rows, progressRows, rates, breakdown]);

  const equipment = useMemo(
    () => buildDprEquipmentSummary(entries, { scope: scopeFilter, range }),
    [entries, scopeFilter, range],
  );

  /* ── Day by day, projection records, revisions, forecast, recording ─────────────────────── */

  const actuals = useMemo(() => indexDprActuals(entries), [entries]);
  const rateOf = useMemo(() => (id: string) => dprRateOf(rates, id), [rates]);
  const itemById = useMemo(() => new Map(boqItems.map((item) => [item.id, item])), [boqItems]);
  const scopesShown = useMemo(
    () => (scopeFilter ? [scopeFilter] : DPR_SCOPES.filter((candidate) => boqItems.some((item) => item.scope === candidate))),
    [scopeFilter, boqItems],
  );
  const daily = useMemo(
    () => buildDprDailyRegister(entries, { scope: scopeFilter, range, rateOf }),
    [entries, scopeFilter, range, rateOf],
  );
  /** Each scope's recording days (Settings › Recording schedule) up to today, and every sheet filed. */
  const recording = useMemo(() => {
    const calendar = dprCalendar(settings);
    return buildDprRecordingStatus({
      entries,
      scopes: scopesShown,
      range,
      expectedDates: (candidate) => dprExpectedDaysIn(settings.recordingSchedule, [candidate], calendar, range),
      today,
    });
  }, [entries, scopesShown, range, settings, today]);
  const projectionRecords = useMemo(
    () => buildDprProjectionRecordReport({ targets, actuals, rateOf, range, scope: scopeFilter, today }),
    [targets, actuals, rateOf, range, scopeFilter, today],
  );
  /** Each projection given in the period against the work done in its own period. */
  const versus = useMemo(
    () =>
      buildDprProjectionVsProgress({
        targets,
        actuals,
        boqQtyOf: (id) => itemById.get(id)?.boqQty ?? 0,
        rateOf,
        range,
        scope: scopeFilter,
        today,
      }),
    [targets, actuals, itemById, rateOf, range, scopeFilter, today],
  );
  const revisions = useMemo(
    () => buildDprRevisionLog({ targets, range, scope: scopeFilter, rateOf }),
    [targets, range, scopeFilter, rateOf],
  );
  const lastWorked = useMemo(() => dprLastWorkedDates(entries), [entries]);
  /** From today, whatever the period: the scope's lines at their recent pace. */
  const forecast = useMemo(
    () =>
      buildDprForecast({
        items: boqItems,
        actuals,
        lastWorkedOf: (id) => lastWorked.get(id) ?? "",
        plan,
        calendar: dprCalendar(settings),
        today,
        windowDays: forecastWindow,
        completionDate: data.projectDates.endDate,
        scope: scopeFilter,
      }),
    [boqItems, actuals, lastWorked, plan, settings, today, forecastWindow, data.projectDates.endDate, scopeFilter],
  );

  const lostTime = useMemo(
    () => buildDprLostTime(entries, { scope: scopeFilter, range }),
    [entries, scopeFilter, range],
  );

  const hindrances = useMemo(
    () => buildDprHindrances(entries, { scope: scopeFilter, range }),
    [entries, scopeFilter, range],
  );

  const round2 = (value: number) => Math.round(value * 100) / 100;

  /** The open report as CSV: the rows on screen, in the order they are shown. */
  const csvFor = (): { headers: string[]; rows: Array<Array<string | number>> } => {
    if (view === "trend") {
      // Shares and values side by side, bucket for bucket — both trends use the same buckets.
      return {
        headers: [
          `${granularity} starting`,
          "Label",
          "Planned % of period plan",
          "Actual % of period plan",
          "Planned Value",
          "Actual Value",
          "Cumulative Planned Value",
          "Cumulative Actual Value",
        ],
        rows: trend.points.map((point, index) => {
          const value = valueTrend.points[index];
          return [
            point.bucketStart,
            point.label,
            round2(point.plannedPct),
            round2(point.actualPct),
            value ? round2(value.plannedValue) : "",
            value ? round2(value.actualValue) : "",
            value ? round2(value.cumulativePlannedValue) : "",
            value ? round2(value.cumulativeActualValue) : "",
          ];
        }),
      };
    }
    if (view === "manpower") {
      return {
        headers: ["Trade", "Man-days", "Days", "Peak", "Avg per day", "Share %"],
        rows: [
          ...manpower.rows.map((row) => [
            row.trade,
            round2(row.manDays),
            row.days,
            round2(row.peak),
            round2(row.avgPerDay),
            round2(row.sharePct),
          ]),
          ...(manpower.rows.length > 0 ? [["Total", round2(manpower.totalManDays), "", "", "", 100]] : []),
        ],
      };
    }
    if (view === "equipment") {
      return {
        headers: ["Equipment", "Days", "Running hrs", "Idle hrs", "Utilisation %"],
        rows: equipment.map((row) => [
          row.name,
          row.deployedDays,
          round2(row.runningHours),
          round2(row.idleHours),
          row.utilisationPct === null ? "" : round2(row.utilisationPct),
        ]),
      };
    }
    if (view === "delays") {
      return {
        headers: ["Date", "Scope", "Kind", "Hours lost", "Weather", "Detail"],
        rows: [
          ...lostTime.map((row) => [row.date, row.scope, "Lost time", round2(row.hours), row.weather, row.reason]),
          ...hindrances.map((row) => [row.date, row.scope, "Hindrance", "", "", row.hindrances.replace(/\s*\n+\s*/g, " · ")]),
        ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      };
    }
    if (view === "daily") {
      const lines = boqItems.filter((item) => daily.rows.has(item.id));
      return {
        headers: ["BOQ SL No", "Description", "Scope", "Unit", "Total", "Rate", "Value", ...daily.dates],
        rows: [
          ...lines.map((item) => {
            const row = daily.rows.get(item.id)!;
            const rate = rateOf(item.id);
            return [
              item.boqSlNo,
              item.description,
              item.scope,
              item.unit,
              round2(row.total),
              rate === null ? "" : round2(rate),
              row.value === null ? "" : round2(row.value),
              ...daily.dates.map((date) => (row.byDate.has(date) ? round2(row.byDate.get(date) ?? 0) : "")),
            ];
          }),
          ["", "Value by day", "", "", "", "", round2(daily.totalValue), ...daily.dates.map((date) => round2(daily.valueByDate.get(date) ?? 0))],
        ],
      };
    }
    if (view === "recording") {
      return {
        headers: ["Date", "Scope", "Sheet", "Due", "Lines", "Manpower", "Lost time hrs", "Prepared by", "Submitted by"],
        rows: recording.rows.map((row) => [
          row.date,
          row.scope,
          row.state,
          row.expected ? "Yes" : "No",
          row.entry ? row.lines : "",
          row.entry ? row.manpower : "",
          row.entry ? round2(row.lostTimeHours) : "",
          row.entry?.preparedByName || row.entry?.createdByName || "",
          row.state === "Submitted" ? row.entry?.submittedByName ?? "" : "",
        ]),
      };
    }
    if (view === "versus") {
      return {
        headers: [
          "Scope", "Period Start", "Period End", "Type", "Period Status", "BOQ SL No", "Description", "Unit",
          "Given Qty", "Projected Qty", "Revisions", "Done Qty", "Over / Short Qty", "Still To Do Qty", "Achievement %", "Result",
          "Days Worked", "Last Worked", "Rate", "Projected Value", "Value Done", "Over / Short Value", "Still To Do Value",
          "BOQ Qty", "Done To Date", "% of BOQ", "BOQ Balance", "BOQ Value", "Value To Date",
        ],
        rows: versus.groups.flatMap((group) =>
          group.rows.map((row) => [
            row.scope,
            row.startDate,
            row.endDate,
            row.periodType,
            row.status,
            row.boqSlNo,
            row.description,
            row.unit,
            round2(row.givenQty),
            round2(row.projectedQty),
            row.revisions,
            round2(row.doneQty),
            round2(row.varianceQty),
            round2(row.balanceQty),
            row.achievementPct === null ? "" : round2(row.achievementPct),
            row.result,
            row.workedDays,
            row.lastWorkedDate,
            row.rate === null ? "" : round2(row.rate),
            row.projectedValue === null ? "" : round2(row.projectedValue),
            row.doneValue === null ? "" : round2(row.doneValue),
            row.varianceValue === null ? "" : round2(row.varianceValue),
            row.balanceValue === null ? "" : round2(row.balanceValue),
            round2(row.boqQty),
            round2(row.toDateQty),
            row.progressPct === null ? "" : round2(row.progressPct),
            round2(row.boqBalanceQty),
            row.boqValue === null ? "" : round2(row.boqValue),
            row.toDateValue === null ? "" : round2(row.toDateValue),
          ]),
        ),
      };
    }
    if (view === "projections") {
      return {
        headers: ["Scope", "Start", "End", "Type", "Status", "Lines", "Worked", "Met", "Planned Value", "Value Done", "Achievement %", "Lines Revised", "Lines Without Rate"],
        rows: projectionRecords.rows.map((row) => [
          row.record.scope,
          row.record.startDate,
          row.record.endDate,
          row.record.periodType,
          row.record.status,
          row.lines,
          row.worked,
          row.met,
          row.priced > 0 ? round2(row.plannedValue) : "",
          row.priced > 0 ? round2(row.doneValue) : "",
          row.achievementPct === null ? "" : round2(row.achievementPct),
          row.revised,
          row.unpriced,
        ]),
      };
    }
    if (view === "revisions") {
      return {
        headers: ["Date", "Scope", "BOQ SL No", "Description", "Unit", "Revision", "From Qty", "To Qty", "Change Qty", "Value Change", "Period Start", "Period End", "Moved From", "Reason", "By"],
        rows: revisions.rows.map((row) => [
          row.date,
          row.scope,
          row.boqSlNo,
          row.description,
          row.unit,
          row.revisionNo,
          round2(row.fromQty),
          round2(row.toQty),
          round2(row.deltaQty),
          row.deltaValue === null ? "" : round2(row.deltaValue),
          row.startDate,
          row.endDate,
          row.fromPeriod ? `${row.fromPeriod.startDate} to ${row.fromPeriod.endDate}` : "",
          row.reason,
          row.changedByName,
        ]),
      };
    }
    if (view === "forecast") {
      return {
        headers: ["BOQ SL No", "Description", "Scope", "Unit", "BOQ Qty", "Done Qty", "Balance Qty", `Rate per Day (last ${forecastWindow} days)`, "Working Days Needed", "Plan to Come", "Not Planned", "Planned Finish", "Forecast Finish", "Vs Plan Days", "Vs Completion Days", "Last Worked", "Status"],
        rows: forecast.rows.map((row) => {
          const item = itemById.get(row.boqItemId);
          return [
            item?.boqSlNo ?? "",
            item?.description ?? "",
            item?.scope ?? "",
            item?.unit ?? "",
            round2(row.boqQty),
            round2(row.doneQty),
            round2(row.balanceQty),
            Math.round(row.ratePerDay * 1000) / 1000,
            row.daysNeeded ?? "",
            round2(row.openPlanQty),
            round2(row.unplannedQty),
            row.plannedFinish ?? "",
            row.forecastFinish ?? "",
            row.vsPlanDays ?? "",
            row.vsCompletionDays ?? "",
            row.lastWorked,
            row.status,
          ];
        }),
      };
    }
    // BOQ progress: leaf lines only (groups are roll-ups of them), each with the lines above it as "Parent".
    return {
      headers: [
        "ERP SL No",
        "BOQ SL No",
        "Parent",
        "Description",
        "Unit",
        "BOQ Qty",
        "Projected Qty",
        "Actual Qty",
        "Variance Qty",
        "Achievement %",
        "Cumulative Qty",
        "Progress %",
        "Balance Qty",
        "Days Worked",
        "Last Worked",
        "Rate",
        "Projected Value",
        "Actual Value",
        "Cumulative Value",
        "Balance Value",
      ],
      rows: report.rows.map((row) => {
        // Blank, not 0, for a line with no rate: it has no value, which is not the same as none.
        const value = dprPeriodRowValue(row, rates);
        const money = (amount: number | null) => (amount === null ? "" : round2(amount));
        return [
          row.erpSlNo ?? "",
          row.boqSlNo,
          pathById.get(row.id) ?? "",
          row.description,
          row.unit,
          round2(row.boqQty),
          round2(row.plannedQty),
          round2(row.actualQty),
          round2(row.varianceQty),
          row.achievementPct === null ? "" : round2(row.achievementPct),
          round2(row.cumulativeQty),
          row.progressPct === null ? "" : round2(row.progressPct),
          round2(row.balanceQty),
          row.workedDays,
          row.lastWorkedDate,
          money(value.rate),
          money(value.planned),
          money(value.actual),
          money(value.toDate),
          money(value.balance),
        ];
      }),
    };
  };
  const exportRows = csvFor();
  const viewSlug: Record<ViewId, string> = {
    progress: "boq-progress",
    versus: "projection-vs-progress",
    trend: "plan-vs-actual",
    daily: "day-by-day",
    projections: "projection-records",
    revisions: "revisions",
    forecast: "forecast",
    recording: "recording",
    manpower: "manpower",
    equipment: "plant",
    delays: "delays",
  };

  const downloadCsv = () => {
    const csv = dprToCsv(exportRows.headers, exportRows.rows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${projectName || "project"}-dpr-${viewSlug[view]}-${scope.toLowerCase()}-${range.startDate}-to-${range.endDate}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const scopeLabel = scope === "All" ? "All scopes" : scope;
  const periodLabel = isValidRange(range) ? formatRangeCompact(range.startDate, range.endDate) : "—";
  const periodWords = PERIOD_WORDS[period.choice];

  return (
    <DprPageShell>
      <DprReportsHero
        mappingId={mappingId}
        projectName={projectName}
        title={REPORTS_TAB.label}
        description={REPORTS_TAB.description}
        icon={REPORTS_TAB.icon}
        tabs={VIEWS}
        active={view}
        onTabChange={setView}
        inlineActions
        actions={
          canExport ? (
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
          ) : undefined
        }
      />

      <Card className="rounded-[20px] border-border/60 shadow-sm">
        <CardContent className="p-3 sm:p-4">
          {/* Scope and period on one line at one height; it wraps only when narrow. On a phone the
              labels stay for screen readers only (the values say what they are) and the scope
              strip fills its row. */}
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
              projectSpan={data.projectDates}
            />
          </div>
        </CardContent>
      </Card>

      {isLoading ? (
        <Card className="border-border/60">
          <CardContent className="space-y-2 p-4">
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="h-12 animate-pulse rounded bg-muted/50" />
            ))}
          </CardContent>
        </Card>
      ) : view === "progress" ? (
        <DprBoqProgressView
          rows={report.rows}
          tableRows={progressRows}
          groupValues={groupValues}
          decimalsFor={decimalsFor}
          scopeLabel={scopeLabel}
          periodLabel={periodLabel}
          periodChoiceLabel={periodWords.choice}
          periodNoun={periodWords.noun}
          workingDays={calendarDays.working}
          workingDaysToDate={calendarDays.toDate}
          dayNoun={calendarDays.dayNoun}
          progressDays={progressDays}
          rates={rates}
          scopeOf={(id) => scopeById.get(id)}
          showScopes={scope === "All"}
          hiddenColumns={settings.hiddenColumns}
        />
      ) : view === "versus" ? (
        <DprProjectionProgressView
          groups={versus.groups}
          summary={versus.summary}
          mappingId={mappingId}
          decimalsFor={decimalsFor}
          showScopes={scope === "All"}
          subtitle={`${scopeLabel} · projections touching ${periodLabel} · each judged over its own period`}
          periodNoun={periodWords.noun}
          hiddenColumns={settings.hiddenColumns}
        />
      ) : view === "trend" ? (
        <DprTrendView
          points={trend.points}
          daily={dailyTrend.points}
          valueTrend={valueTrend}
          dailyValue={dailyValue}
          toDate={shareToDate}
          valueToDate={valueToDate}
          basis={trend.basis}
          granularity={granularity}
          range={range}
          today={today}
          periodNoun={periodWords.noun}
          hiddenColumns={settings.hiddenColumns}
        />
      ) : view === "daily" ? (
        <DprDailyView
          register={daily}
          items={boqItems}
          decimalsFor={decimalsFor}
          showScopes={scope === "All"}
          subtitle={`${scopeLabel} · ${periodLabel} · submitted sheets`}
          periodNoun={periodWords.noun}
          hiddenColumns={settings.hiddenColumns}
        />
      ) : view === "projections" ? (
        <DprProjectionRecordsView
          rows={projectionRecords.rows}
          summary={projectionRecords.summary}
          mappingId={mappingId}
          showScopes={scope === "All"}
          subtitle={`${scopeLabel} · records touching ${periodLabel}`}
          periodNoun={periodWords.noun}
          hiddenColumns={settings.hiddenColumns}
        />
      ) : view === "revisions" ? (
        <DprRevisionsView
          rows={revisions.rows}
          summary={revisions.summary}
          decimalsFor={decimalsFor}
          showScopes={scope === "All"}
          subtitle={`${scopeLabel} · changes made ${periodLabel}`}
          periodNoun={periodWords.noun}
          hiddenColumns={settings.hiddenColumns}
        />
      ) : view === "forecast" ? (
        <DprForecastView
          rows={forecast.rows}
          summary={forecast.summary}
          items={itemById}
          decimalsFor={decimalsFor}
          showScopes={scope === "All"}
          scopeLabel={scopeLabel}
          windowDays={forecastWindow}
          onWindowDays={setForecastWindow}
          completionDate={data.projectDates.endDate}
          today={today}
          hiddenColumns={settings.hiddenColumns}
        />
      ) : view === "recording" ? (
        <DprRecordingView
          rows={recording.rows}
          summary={recording.summary}
          mappingId={mappingId}
          showScopes={scope === "All"}
          subtitle={`${scopeLabel} · ${periodLabel} · up to today`}
          dayNoun={calendarDays.dayNoun}
          hiddenColumns={settings.hiddenColumns}
        />
      ) : view === "manpower" ? (
        <DprManpowerView
          report={manpower}
          tradeOrder={tradeOrder}
          mappingId={mappingId}
          scope={scope}
          scopeLabel={scopeLabel}
          periodLabel={periodLabel}
          periodChoiceLabel={periodWords.choice}
          periodNoun={periodWords.noun}
          dayNoun={calendarDays.dayNoun}
          hiddenColumns={settings.hiddenColumns}
        />
      ) : view === "equipment" ? (
        <DprPlantView rows={equipment} subtitle="Machines deployed on the daily sheets, with utilisation" hiddenColumns={settings.hiddenColumns} />
      ) : (
        <DprDelaysView lostTime={lostTime} hindrances={hindrances} periodNoun={periodWords.noun} hiddenColumns={settings.hiddenColumns} />
      )}
    </DprPageShell>
  );
}
