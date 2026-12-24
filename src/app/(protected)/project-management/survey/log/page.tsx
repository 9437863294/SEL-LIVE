"use client";

/**
 * Survey register — every survey raised on this project and where it stands. One row per survey; its
 * details hold what was measured, the photos, and everything done to it since. `&where=` opens it on
 * one of the lists the dashboard counts.
 */

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { FileText, History } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { FilterDates } from "@/components/indent/filter-dates";
import {
  ACTIONS_COLUMN,
  CLOSE_TABLE,
  FLEXIBLE_COLUMN,
  ROOMY_ONLY,
  RowButtons,
  RowIconButton,
  WIDEST_ONLY,
  WIDE_ONLY,
} from "@/components/jmc/record-table";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmDataList, PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { ROW_BUTTON, useRegisterSort } from "@/components/project-management/register-tools";
import { usePaging } from "@/components/project-management/use-paging";
import { ClampedText } from "@/components/shared/clamped-text";
import { FilterBar } from "@/components/shared/filter-bar";
import { ListSortControl } from "@/components/shared/list-sort-control";
import { PageHeader } from "@/components/shared/page-header";
import { Pager } from "@/components/shared/pager";
import { StatusBadge } from "@/components/shared/status-badge";
import { SurveyAssign } from "@/components/survey/survey-assign";
import { SurveyCorrection } from "@/components/survey/survey-correction";
import {
  SurveyEntryDialog,
  deviationPctText,
  formatSignedQuantity,
} from "@/components/survey/survey-entry-details";
import {
  SurveyAccessDenied,
  SurveyLoadingState,
  SurveyPageShell,
  SurveyProjectNotFound,
} from "@/components/survey/survey-page-shell";
import { surveyTrail, useProjectManagementSurveyContext } from "@/components/survey/use-survey-host-context";
import { useSurveyRegister } from "@/components/survey/use-survey-register";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuthorization } from "@/hooks/useAuthorization";
import { compareRows, type SortField } from "@/lib/list-sort";
import {
  excelMoment,
  formatDay,
  formatMoment,
  readDate,
  readDue,
  type DueReading,
} from "@/lib/project-management-jmc-desk";
import { classifySurveyDeviation, type SurveyDeviation } from "@/lib/project-management-survey";
import {
  NO_SURVEY_LOG_FILTER,
  SURVEY_LISTS,
  filterSurveyLog,
  isOnSurveyList,
  isSurveyStuck,
  readLocation,
  readPhotos,
  readSurveyLog,
  surveyFilterFromLink,
  surveyWaitingAt,
  type SurveyLogFilter,
  type SurveyRecord,
} from "@/lib/project-management-survey-records";
import {
  SURVEY_ENTRY_STATUSES,
  SURVEY_PERMISSION_RESOURCE,
  canCorrectSurvey,
  isTerminalSurveyStatus,
  isWithSurveyor,
} from "@/lib/project-management-survey-workflow";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";

interface SurveyLogRow extends SurveyDeviation {
  id: string;
  entry: SurveyRecord;
  boqSlNo: string;
  surveyor: string;
  recordedAt: Date | null;
  /** The stage it waits at, or whoever has to correct it; empty once it is approved or rejected. */
  stage: string;
  due: DueReading | null;
  dueAt: Date | null;
}

const SORT_FIELDS: SortField[] = [
  { key: "recordedAt", label: "Recorded on", type: "date" },
  { key: "dueAt", label: "Due", type: "date" },
  { key: "boqSlNo", label: "BOQ SL No", type: "text" },
  { key: "surveyor", label: "Measured by", type: "text" },
  { key: "deviationPct", label: "Deviation %", type: "number" },
];

const ANY = "all";
const NOT_RECORDED = "Not recorded";

/** One box holds the stages and the lists of what needs somebody; a stage may carry any name. */
const STAGE = "stage/";
const LIST = "list/";

const Dash = () => <span className="text-muted-foreground">—</span>;

/** What was done to it last, in one line for the spreadsheet. */
function lastAction(entry: SurveyRecord): string {
  const log = Array.isArray(entry.actionLogs) ? entry.actionLogs[entry.actionLogs.length - 1] : undefined;
  if (!log) return "";
  const done = [log.action, log.stepName ? `at ${log.stepName}` : "", log.userName ? `by ${log.userName}` : ""];
  return `${done.filter(Boolean).join(" ")}${log.comment ? `: ${log.comment}` : ""}`;
}

export default function SurveyLogPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { user, users } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { context, isResolving, notFound, failed, retry, projectName } =
    useProjectManagementSurveyContext(mappingId);

  const canView = !isAuthLoading && can("View", SURVEY_PERMISSION_RESOURCE);
  const canRecord = !isAuthLoading && can("Record", SURVEY_PERMISSION_RESOURCE);
  const canAssign = !isAuthLoading && can("Edit Settings", SURVEY_PERMISSION_RESOURCE);
  const register = useSurveyRegister(context.globalProjectId, canView);
  const { entries, steps, stepsKnown, limits } = register;

  const where = searchParams?.get("where") ?? "";
  const [linked, setLinked] = useState(where);
  const [filter, setFilter] = useState<SurveyLogFilter>(() => surveyFilterFromLink(where));
  if (linked !== where) {
    setLinked(where);
    setFilter(surveyFilterFromLink(where));
  }
  const patch = (change: Partial<SurveyLogFilter>) => setFilter((current) => ({ ...current, ...change }));
  const sort = useRegisterSort(SORT_FIELDS, { field: "recordedAt", direction: "desc" });
  const [opened, setOpened] = useState<SurveyRecord[] | null>(null);
  const [correcting, setCorrecting] = useState<SurveyRecord | null>(null);
  const [assigning, setAssigning] = useState<SurveyRecord | null>(null);

  const figures = useMemo(() => readSurveyLog(entries, new Date()), [entries]);
  const surveyors = useMemo(
    () => [...new Set(entries.map((entry) => entry.surveyedByName || NOT_RECORDED))].sort((a, b) => a.localeCompare(b)),
    [entries],
  );
  // The configured stages, then any a survey still waits at under a name since changed.
  const stages = useMemo(
    () => [
      ...new Set(
        [
          ...steps.map((step) => step.name),
          ...entries
            .filter((entry) => !isTerminalSurveyStatus(entry.status) && !isWithSurveyor(entry))
            .map((entry) => entry.currentStepName),
        ].filter(Boolean),
      ),
    ],
    [steps, entries],
  );
  // Without the stages there is no saying which of them are gone.
  const stepCount = stepsKnown && steps.length ? steps.length : Number.POSITIVE_INFINITY;
  const lists = useMemo(() => {
    const now = new Date();
    return SURVEY_LISTS.map(({ key, label }) => ({
      key,
      label,
      count: entries.filter((entry) => isOnSurveyList(entry, key, stepCount, now, users)).length,
    })).filter(({ key, count }) => count || key === filter.list);
  }, [entries, stepCount, filter.list, users]);

  const { field: sortKey, direction } = sort.sort;
  const rows = useMemo<SurveyLogRow[]>(() => {
    const now = new Date();
    const sortField = SORT_FIELDS.find((field) => field.key === sortKey) ?? SORT_FIELDS[0];
    return filterSurveyLog(entries, filter, stepCount, now, users)
      .map((entry) => {
        const isAtStage = !isTerminalSurveyStatus(entry.status) && !isWithSurveyor(entry);
        const due = isAtStage ? readDue(entry.deadline, now) : null;
        return {
          id: entry.id,
          entry,
          boqSlNo: entry.boqSlNo || "",
          surveyor: entry.surveyedByName || NOT_RECORDED,
          recordedAt: readDate(entry.createdAt),
          stage: surveyWaitingAt(entry),
          due,
          dueAt: due?.date ?? null,
          ...classifySurveyDeviation(
            toNumber(entry.surveyedQty),
            toNumber(entry.boqQty),
            limits.tolerancePct,
            limits.plausibilityPct,
          ),
        };
      })
      .sort((a, b) =>
        compareRows(
          a as unknown as Record<string, unknown>,
          b as unknown as Record<string, unknown>,
          sortField,
          direction,
        ),
      );
  }, [entries, filter, stepCount, limits, users, sortKey, direction]);
  const paging = usePaging(rows);

  /** What the person can do about a survey; one of the two at most, since one sent back is at no stage. */
  const nextStep = (entry: SurveyRecord): { word: string; go: () => void } | null => {
    if (register.stepsKnown && canCorrectSurvey(entry, user?.id ?? "", canRecord)) {
      return { word: "Correct", go: () => setCorrecting(entry) };
    }
    if (canAssign && stepsKnown && steps.length && isSurveyStuck(entry, steps.length, users)) {
      return { word: "Assign", go: () => setAssigning(entry) };
    }
    return null;
  };

  const columns: PmListColumn<SurveyLogRow>[] = [
    {
      header: "BOQ SL No",
      className: "whitespace-nowrap",
      mobile: "title",
      cell: ({ boqSlNo }) => boqSlNo || "—",
    },
    { header: "Status", mobile: "aside", cell: ({ entry }) => <StatusBadge status={entry.status} /> },
    {
      header: "Description",
      className: FLEXIBLE_COLUMN,
      mobile: "title",
      cell: ({ entry }) => (
        <ClampedText text={entry.description} lines={2} />
      ),
    },
    { header: "Unit", cell: ({ entry }) => entry.unit || <Dash /> },
    {
      header: "BOQ qty",
      align: "right",
      cell: ({ entry }) => <span className="tabular-nums">{formatQuantity(toNumber(entry.boqQty))}</span>,
    },
    {
      header: "Measured",
      align: "right",
      cell: ({ entry }) => (
        <span className="font-semibold tabular-nums">{formatQuantity(toNumber(entry.surveyedQty))}</span>
      ),
    },
    {
      header: "Deviation",
      align: "right",
      className: WIDEST_ONLY,
      cell: ({ deviation }) => <span className="tabular-nums">{formatSignedQuantity(deviation)}</span>,
    },
    {
      header: "Deviation %",
      align: "right",
      className: WIDE_ONLY,
      mobile: "omit",
      cell: ({ entry, deviationPct }) => (
        <span className="tabular-nums">{deviationPctText(toNumber(entry.boqQty), deviationPct)}</span>
      ),
    },
    {
      header: "Result",
      cell: ({ classification }) => (
        <StatusBadge status={classification} tone={pmStatusTone(classification)} />
      ),
    },
    {
      header: "Measured by",
      className: cn(WIDEST_ONLY, "max-w-[12rem]"),
      cell: ({ surveyor }) => (
        <span className="block truncate" title={surveyor}>
          {surveyor}
        </span>
      ),
    },
    {
      header: "Recorded on",
      className: cn(WIDE_ONLY, "whitespace-nowrap"),
      cell: ({ recordedAt }) => (
        <span className="tabular-nums" title={recordedAt ? formatMoment(recordedAt) : undefined}>
          {formatDay(recordedAt)}
        </span>
      ),
    },
    {
      header: "Waiting at",
      className: cn(ROOMY_ONLY, "max-w-[11rem]"),
      cell: ({ stage }) =>
        stage ? (
          <span className="block truncate" title={stage}>
            {stage}
          </span>
        ) : (
          <Dash />
        ),
    },
    {
      header: "Due",
      className: "whitespace-nowrap",
      cell: ({ due }) =>
        due ? (
          <span
            className={due.state === "overdue" ? "font-medium text-rose-700" : undefined}
            title={due.date ? `${due.text}: ${formatMoment(due.date)}` : undefined}
          >
            {due.short}
          </span>
        ) : (
          <Dash />
        ),
    },
    {
      header: "Actions",
      align: "right",
      className: ACTIONS_COLUMN,
      mobile: "footer",
      cell: ({ entry }) => {
        const next = nextStep(entry);
        const openDetails = () => setOpened([entry]);
        return (
          <RowButtons>
            {next ? (
              <>
                <RowIconButton
                  icon={FileText}
                  word="Details"
                  label={`Details of ${entry.boqSlNo || "the survey"}`}
                  onClick={openDetails}
                />
                <Button type="button" size="sm" className={ROW_BUTTON} onClick={next.go}>
                  {next.word}
                </Button>
              </>
            ) : (
              <Button type="button" variant="outline" size="sm" className={ROW_BUTTON} onClick={openDetails}>
                Details
              </Button>
            )}
          </RowButtons>
        );
      },
    },
  ];

  if (isAuthLoading || isResolving || register.isLoading) {
    return <SurveyLoadingState />;
  }

  if (!canView) {
    return (
      <SurveyAccessDenied title="Survey register" description="You do not have permission to view surveys. Ask an administrator to give you access." />
    );
  }

  if (!failed && notFound) {
    return <SurveyProjectNotFound description="Choose a project to see its surveys." href="/project-management" />;
  }

  // Without the stages the register still stands; only its filter by stage is shorter.
  const loadErrors = [register.entriesError, register.stepsError].filter(Boolean);

  return (
    <SurveyPageShell>
      <PageHeader
        title="Survey register"
        icon={History}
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
          onRetry={() => void register.reload()}
          retrying={register.isRefreshing}
        />
      ) : null}

      {register.entriesKnown ? (
        <>
          {register.limitsError ? (
            <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {register.limitsError}
            </p>
          ) : null}

          <DprStatStrip label="Surveys" columns={4}>
            <DprStat
              label="Surveys"
              value={formatQuantity(figures.entries)}
              detail="recorded on this project"
              accent="#7c3aed"
            />
            <DprStat
              label="In review"
              value={formatQuantity(figures.inReview)}
              detail={figures.overdue ? `${formatQuantity(figures.overdue)} overdue` : "None overdue"}
              accent={figures.overdue ? "#e11d48" : "#d97706"}
            />
            <DprStat
              label="Approved"
              value={formatQuantity(figures.approved)}
              detail="quantity on the BOQ"
              accent="#059669"
            />
            <DprStat
              label="Rejected"
              value={formatQuantity(figures.rejected)}
              detail="not accepted"
              accent="#64748b"
            />
          </DprStatStrip>

          <FilterBar
            search={{
              value: filter.search,
              onChange: (search) => patch({ search }),
              placeholder: "Item, surveyor…",
              label: "Search surveys",
            }}
            activeCount={
              [filter.status, filter.stage || filter.list, filter.surveyor, filter.from || filter.to].filter(Boolean)
                .length
            }
            onClear={() => setFilter(NO_SURVEY_LOG_FILTER)}
            summary={`${formatQuantity(rows.length)} of ${formatQuantity(entries.length)} surveys`}
            actions={
              <PmExportButton
                filename={`Survey register ${projectName}`}
                sheetName="Survey register"
                disabled={!rows.length}
                build={() => ({
                  columns: [
                    { header: "BOQ SL No", key: "boqSlNo", width: 14 },
                    { header: "Description", key: "description", width: 50 },
                    { header: "Unit", key: "unit", width: 10 },
                    { header: "BOQ qty", key: "boqQty", width: 14, numFmt: "#,##0.###" },
                    { header: "Measured qty", key: "measuredQty", width: 14, numFmt: "#,##0.###" },
                    { header: "Deviation", key: "deviation", width: 14, numFmt: "#,##0.###" },
                    { header: "Deviation %", key: "deviationPct", width: 12, numFmt: "0.0%" },
                    { header: "Result", key: "result", width: 20 },
                    { header: "Measured by", key: "surveyor", width: 26 },
                    { header: "Recorded on", key: "recordedAt", width: 20, numFmt: "dd-mmm-yyyy hh:mm" },
                    { header: "Status", key: "status", width: 18 },
                    { header: "Waiting at", key: "stage", width: 24 },
                    { header: "Due", key: "due", width: 20, numFmt: "dd-mmm-yyyy hh:mm" },
                    { header: "Last action", key: "lastAction", width: 50 },
                    { header: "Remarks", key: "remarks", width: 40 },
                    { header: "Latitude", key: "latitude", width: 12, numFmt: "0.000000" },
                    { header: "Longitude", key: "longitude", width: 12, numFmt: "0.000000" },
                    { header: "Photos", key: "photos", width: 10 },
                  ],
                  rows: rows.map(({ entry, ...row }) => {
                    const location = readLocation(entry.location);
                    const boqQty = toNumber(entry.boqQty);
                    return {
                      boqSlNo: row.boqSlNo,
                      description: entry.description ?? "",
                      unit: entry.unit ?? "",
                      boqQty,
                      measuredQty: toNumber(entry.surveyedQty),
                      deviation: row.deviation,
                      deviationPct: boqQty ? row.deviationPct / 100 : null,
                      result: row.classification,
                      surveyor: row.surveyor,
                      recordedAt: excelMoment(row.recordedAt),
                      status: entry.status,
                      stage: row.stage,
                      due: excelMoment(row.dueAt),
                      lastAction: lastAction(entry),
                      remarks: entry.remarks ?? "",
                      latitude: location?.latitude ?? null,
                      longitude: location?.longitude ?? null,
                      photos: readPhotos(entry.photos).length,
                    };
                  }),
                })}
              />
            }
          >
            <Select
              value={filter.status || ANY}
              onValueChange={(value) => patch({ status: value === ANY ? "" : value })}
            >
              <SelectTrigger aria-label="Status" className="text-left">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>All statuses</SelectItem>
                {SURVEY_ENTRY_STATUSES.map((status) => (
                  <SelectItem key={status} value={status}>
                    {status}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {stages.length || lists.length ? (
              <Select
                value={filter.list ? `${LIST}${filter.list}` : filter.stage ? `${STAGE}${filter.stage}` : ANY}
                onValueChange={(value) =>
                  patch({
                    stage: value.startsWith(STAGE) ? value.slice(STAGE.length) : "",
                    list: SURVEY_LISTS.find(({ key }) => value === `${LIST}${key}`)?.key ?? "",
                  })
                }
              >
                <SelectTrigger aria-label="Waiting at" className="text-left sm:max-w-[16rem]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>All stages</SelectItem>
                  {stages.map((stage) => (
                    <SelectItem key={stage} value={`${STAGE}${stage}`}>
                      {stage}
                    </SelectItem>
                  ))}
                  {lists.map(({ key, label, count }) => (
                    <SelectItem key={key} value={`${LIST}${key}`}>
                      {label} ({formatQuantity(count)})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            {surveyors.length > 1 || filter.surveyor ? (
              <Select
                value={filter.surveyor || ANY}
                onValueChange={(value) => patch({ surveyor: value === ANY ? "" : value })}
              >
                <SelectTrigger aria-label="Measured by" className="text-left sm:max-w-[14rem]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>All surveyors</SelectItem>
                  {surveyors.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            <FilterDates
              what="Recorded on"
              from={filter.from}
              to={filter.to}
              onFrom={(from) => patch({ from })}
              onTo={(to) => patch({ to })}
            />
            <ListSortControl control={sort} />
          </FilterBar>

          <PmDataList
            dense
            rows={paging.rows}
            columns={columns}
            tableClassName={CLOSE_TABLE}
            empty={
              entries.length ? (
                <PmEmptyState
                  icon={History}
                  title="No survey matches"
                  description="Change the search or the filters to see more surveys."
                />
              ) : (
                <PmEmptyState
                  icon={History}
                  title="Nothing has been surveyed yet"
                  description="Surveys sent from Record survey are listed here."
                />
              )
            }
          />
          <Pager {...paging.pager} />
        </>
      ) : null}

      <SurveyEntryDialog
        entries={opened}
        limits={limits}
        actionFor={(entry) => {
          const next = nextStep(entry);
          return next ? (
            <Button
              type="button"
              onClick={() => {
                setOpened(null);
                next.go();
              }}
            >
              {next.word}
            </Button>
          ) : null;
        }}
        onClose={() => setOpened(null)}
      />
      {correcting ? (
        <SurveyCorrection
          key={correcting.id}
          entry={correcting}
          steps={steps}
          limits={limits}
          context={context}
          projectName={projectName}
          onClose={() => setCorrecting(null)}
          onSent={() => {
            setCorrecting(null);
            void register.reload();
          }}
        />
      ) : null}
      {assigning ? (
        <SurveyAssign
          key={assigning.id}
          entry={assigning}
          steps={steps}
          context={context}
          projectName={projectName}
          onClose={() => setAssigning(null)}
          onChanged={() => void register.reload()}
        />
      ) : null}
    </SurveyPageShell>
  );
}
