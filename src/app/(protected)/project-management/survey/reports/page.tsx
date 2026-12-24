"use client";

/**
 * Survey reports — how much of the BOQ is certified, and where the surveys taken in a period stand:
 * by status, by stage, by result and by surveyor.
 */

import { useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { BarChart3 } from "lucide-react";
import { FilterDates } from "@/components/indent/filter-dates";
import { WorkbookExportButton } from "@/components/indent/workbook-export-button";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmDataList, PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { FilterBar } from "@/components/shared/filter-bar";
import { InfoTip } from "@/components/shared/info-tip";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import {
  SurveyAccessDenied,
  SurveyLoadingState,
  SurveyPageShell,
  SurveyProjectNotFound,
} from "@/components/survey/survey-page-shell";
import { useSurveyBoq } from "@/components/survey/use-survey-boq";
import { surveyTrail, useProjectManagementSurveyContext } from "@/components/survey/use-survey-host-context";
import { useSurveyRegister } from "@/components/survey/use-survey-register";
import { useAuthorization } from "@/hooks/useAuthorization";
import { shortJmcAmount } from "@/lib/project-management-jmc-dashboard";
import { classifySurveyDeviation } from "@/lib/project-management-survey";
import {
  NO_SURVEY_LOG_FILTER,
  averageApprovalDays,
  filterSurveyLog,
  groupSurveyEntries,
  openEntriesByItem,
  readSurveyCoverage,
  type SurveyGroupRow,
} from "@/lib/project-management-survey-records";
import {
  SURVEY_CORRECTION_PLACE,
  SURVEY_ENTRY_STATUSES,
  SURVEY_PERMISSION_RESOURCE,
  isTerminalSurveyStatus,
  isWithSurveyor,
} from "@/lib/project-management-survey-workflow";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import type { ExcelSheet } from "@/lib/report-excel";
import { cn } from "@/lib/utils";

const formatCurrency = (value: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);

const count = (value: number) => <span className="tabular-nums">{formatQuantity(value)}</span>;

/** Columns of a breakdown: what it is by, how many, and what they come to. */
const breakdownColumns = (
  by: string,
  cell: (row: SurveyGroupRow) => ReactNode,
  outcomes: boolean,
): PmListColumn<SurveyGroupRow>[] => [
  { header: by, mobile: "title", className: "max-w-[16rem]", cell },
  { header: "Surveys", align: "right", cell: (row) => count(row.entries) },
  ...(outcomes
    ? ([
        { header: "In review", align: "right", cell: (row) => count(row.inReview) },
        { header: "Approved", align: "right", cell: (row) => count(row.approved) },
        { header: "Rejected", align: "right", cell: (row) => count(row.rejected) },
      ] satisfies PmListColumn<SurveyGroupRow>[])
    : []),
  {
    header: "BOQ value",
    align: "right",
    cell: (row) => <span className="tabular-nums">{formatCurrency(row.value)}</span>,
  },
];

const breakdownSheet = (name: string, by: string, rows: SurveyGroupRow[], outcomes: boolean): ExcelSheet => ({
  name,
  columns: [
    { header: by, key: "name", width: 34 },
    { header: "Surveys", key: "entries", width: 12 },
    ...(outcomes
      ? [
          { header: "In review", key: "inReview", width: 12 },
          { header: "Approved", key: "approved", width: 12 },
          { header: "Rejected", key: "rejected", width: 12 },
        ]
      : []),
    { header: "BOQ value", key: "value", width: 18, numFmt: "#,##0" },
  ],
  rows: rows.map((row) => ({ ...row })),
});

const nameCell = (row: SurveyGroupRow) => (
  <span className="block truncate" title={row.name}>
    {row.name}
  </span>
);

const statusCell = (row: SurveyGroupRow) => <StatusBadge status={row.name} tone={pmStatusTone(row.name)} />;

function Breakdown({
  title,
  tip,
  rows,
  columns,
  empty,
  isWide = false,
}: {
  title: string;
  tip: string;
  rows: SurveyGroupRow[];
  columns: PmListColumn<SurveyGroupRow>[];
  empty: string;
  /** With the outcomes it needs a row of its own until the window has the room for two. */
  isWide?: boolean;
}) {
  return (
    <section className={cn("min-w-0 space-y-2", isWide && "xl:col-span-2 min-[1700px]:col-span-1")}>
      <h2 className="flex items-center gap-1.5 text-sm font-semibold">
        {title}
        <InfoTip label={`About ${title.toLowerCase()}`}>{tip}</InfoTip>
      </h2>
      <PmDataList dense rows={rows} columns={columns} empty={<PmEmptyState icon={BarChart3} title={empty} />} />
    </section>
  );
}

export default function SurveyReportsPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { context, isResolving, notFound, failed, retry, projectName } =
    useProjectManagementSurveyContext(mappingId);

  const canViewReports = !isAuthLoading && can("View Reports", SURVEY_PERMISSION_RESOURCE);
  const boq = useSurveyBoq(context.globalProjectId, canViewReports);
  const register = useSurveyRegister(context.globalProjectId, canViewReports);
  const { entries, steps, limits } = register;

  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  // The BOQ's coverage is as it stands today; only the surveys are of the chosen period.
  const coverage = useMemo(() => {
    const open = openEntriesByItem(entries);
    return readSurveyCoverage(boq.items.map((item) => ({ ...item, isInReview: open.has(item.id) })));
  }, [boq.items, entries]);

  const report = useMemo(() => {
    const chosen = filterSurveyLog(entries, { ...NO_SURVEY_LOG_FILTER, from, to });
    const open = chosen.filter((entry) => !isTerminalSurveyStatus(entry.status));
    const blank = (name: string): SurveyGroupRow => ({
      id: name,
      name,
      entries: 0,
      inReview: 0,
      approved: 0,
      rejected: 0,
      value: 0,
    });
    const inOrder = (names: readonly string[], groups: SurveyGroupRow[]) => [
      ...names.map((name) => groups.find((row) => row.name === name) ?? blank(name)),
      ...groups.filter((row) => !names.includes(row.name)),
    ];
    return {
      surveys: chosen.length,
      openValue: open.reduce((sum, entry) => sum + toNumber(entry.boqQty) * toNumber(entry.budgetPrice), 0),
      open: open.length,
      averageDays: averageApprovalDays(chosen),
      byStatus: inOrder(
        SURVEY_ENTRY_STATUSES,
        groupSurveyEntries(chosen, (entry) => entry.status),
      ),
      byStage: inOrder(
        steps.map((step) => step.name),
        groupSurveyEntries(open, (entry) =>
          isWithSurveyor(entry) ? SURVEY_CORRECTION_PLACE : entry.currentStepName || "Stage not recorded",
        ),
      ),
      byResult: groupSurveyEntries(
        chosen,
        (entry) =>
          classifySurveyDeviation(
            toNumber(entry.surveyedQty),
            toNumber(entry.boqQty),
            limits.tolerancePct,
            limits.plausibilityPct,
          ).classification,
      ),
      bySurveyor: groupSurveyEntries(chosen, (entry) => entry.surveyedByName || "Not recorded"),
    };
  }, [entries, steps, limits, from, to]);

  if (isAuthLoading || isResolving || boq.isLoading || register.isLoading) {
    return <SurveyLoadingState />;
  }

  if (!canViewReports) {
    return (
      <SurveyAccessDenied title="Survey reports" description="You do not have permission to view survey reports. Ask an administrator to give you access." />
    );
  }

  if (!failed && notFound) {
    return (
      <SurveyProjectNotFound description="Choose a project to see its survey reports." href="/project-management" />
    );
  }

  const loadErrors = [boq.error, register.entriesError, register.stepsError].filter(Boolean);
  const nothing = from || to ? "No survey was recorded in these dates" : "Nothing has been surveyed yet";

  return (
    <SurveyPageShell>
      <PageHeader
        title="Survey reports"
        icon={BarChart3}
        breadcrumbs={surveyTrail({ context, projectName })}
        backHref={context.surveyHref()}
        backLabel="Back to Survey"
      />

      {failed ? (
        <PmLoadError message="The project could not be read. Check your connection and try again." onRetry={retry} />
      ) : null}
      {loadErrors.length ? (
        <PmLoadError
          message={loadErrors.join(" ")}
          onRetry={() => {
            void boq.reload();
            void register.reload();
          }}
          retrying={boq.isRefreshing || register.isRefreshing}
        />
      ) : null}

      {register.entriesKnown ? (
        <>
          {register.limitsError ? (
            <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {register.limitsError}
            </p>
          ) : null}

          <FilterBar
            activeCount={from || to ? 1 : 0}
            onClear={() => {
              setFrom("");
              setTo("");
            }}
            summary={`${formatQuantity(report.surveys)} of ${formatQuantity(entries.length)} surveys`}
            actions={
              <WorkbookExportButton
                size="default"
                filename={`Survey reports ${projectName}`}
                disabled={!report.surveys}
                build={() => [
                  breakdownSheet("By status", "Status", report.byStatus, false),
                  breakdownSheet("By stage", "Waiting at", report.byStage, false),
                  breakdownSheet("By result", "Result", report.byResult, true),
                  breakdownSheet("By surveyor", "Measured by", report.bySurveyor, true),
                ]}
              />
            }
          >
            <FilterDates what="Recorded on" from={from} to={to} onFrom={setFrom} onTo={setTo} />
          </FilterBar>

          <DprStatStrip label="Survey report figures" columns={4}>
            {boq.itemsKnown ? (
              <DprStat
                label="BOQ value certified"
                value={coverage.certifiedPct === null ? "—" : `${coverage.certifiedPct}%`}
                detail={
                  coverage.certifiedPct === null
                    ? "No budget prices on the BOQ"
                    : `${shortJmcAmount(coverage.certifiedValue)} of ${shortJmcAmount(coverage.totalValue)}`
                }
                accent="#059669"
              />
            ) : (
              <DprStat label="BOQ value certified" value="—" detail="The BOQ could not be read" accent="#64748b" />
            )}
            {boq.itemsKnown ? (
              <DprStat
                label="Items certified"
                value={formatQuantity(coverage.certifiedItems)}
                detail={`of ${formatQuantity(coverage.items)} BOQ items`}
                accent="#7c3aed"
              />
            ) : (
              <DprStat label="Items certified" value="—" detail="The BOQ could not be read" accent="#64748b" />
            )}
            <DprStat
              label="In review"
              value={formatQuantity(report.open)}
              detail={`${shortJmcAmount(report.openValue)} of BOQ value`}
              accent="#d97706"
            />
            <DprStat
              label="Time to certify"
              value={
                report.averageDays === null
                  ? "—"
                  : `${report.averageDays.toLocaleString("en-IN")} ${report.averageDays === 1 ? "day" : "days"}`
              }
              detail={report.averageDays === null ? "Nothing certified yet" : "on average, from recording"}
              accent="#0284c7"
            />
          </DprStatStrip>

          <div className="grid grid-cols-1 gap-x-4 gap-y-6 xl:grid-cols-2">
            <Breakdown
              title="By status"
              tip="Surveys recorded in the dates chosen, by where they stand now. BOQ value is the BOQ quantity times the budget price of each."
              rows={report.surveys ? report.byStatus : []}
              columns={breakdownColumns("Status", (row) => <StatusBadge status={row.name} />, false)}
              empty={nothing}
            />
            <Breakdown
              title="Waiting by stage"
              tip="The surveys still open, by the stage they wait at. One sent back for correction is with its surveyor."
              rows={report.open || steps.length ? report.byStage : []}
              columns={breakdownColumns("Waiting at", nameCell, false)}
              empty="Nothing is waiting"
            />
            <Breakdown
              title="By result"
              isWide
              tip="How the measured quantity compares with the BOQ quantity, by the deviation limits set in General settings."
              rows={report.byResult}
              columns={breakdownColumns("Result", statusCell, true)}
              empty={nothing}
            />
            <Breakdown
              title="By surveyor"
              isWide
              tip="Who measured, and what became of their surveys."
              rows={report.bySurveyor}
              columns={breakdownColumns("Measured by", nameCell, true)}
              empty={nothing}
            />
          </div>
        </>
      ) : null}
    </SurveyPageShell>
  );
}
