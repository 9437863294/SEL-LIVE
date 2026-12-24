"use client";

/**
 * Record survey — every BOQ item, what is certified on it, and what is still in review.
 *
 * A surveyed quantity has to be certified before it can drive variations or procurement, so
 * recording here opens a survey entry that walks the configured stages; the BOQ item is only touched
 * when the last one approves (see project-management-survey-workflow.ts).
 *
 * The columns therefore show two different things: the quantity already certified on the BOQ item,
 * and — where there is one — the entry still in review.
 */

import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, Compass, FileText, Ruler } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  ACTIONS_COLUMN,
  CLOSE_TABLE,
  FLEXIBLE_COLUMN,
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
import { ROW_BUTTON } from "@/components/project-management/register-tools";
import { usePaging } from "@/components/project-management/use-paging";
import { ClampedText } from "@/components/shared/clamped-text";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { Pager } from "@/components/shared/pager";
import { StatusBadge } from "@/components/shared/status-badge";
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
import {
  SurveyRecordDialog,
  type SentSurvey,
  type SurveyItem,
} from "@/components/survey/survey-record-dialog";
import { useSurveyBoq } from "@/components/survey/use-survey-boq";
import { useSurveyDrafts } from "@/components/survey/use-survey-drafts";
import { surveyTrail, useProjectManagementSurveyContext } from "@/components/survey/use-survey-host-context";
import { useSurveyRegister } from "@/components/survey/use-survey-register";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { shortJmcAmount } from "@/lib/project-management-jmc-dashboard";
import {
  SURVEY_CLASSIFICATIONS,
  classifySurveyDeviation,
  type SurveyClassification,
  type SurveyDeviation,
} from "@/lib/project-management-survey";
import {
  SURVEY_ROW_STATES,
  matchesSurveyRow,
  openEntriesByItem,
  readSurveyCoverage,
  surveyWaitingAt,
  type SurveyRecord,
  type SurveyRowState,
} from "@/lib/project-management-survey-records";
import {
  SURVEY_PERMISSION_RESOURCE,
  canCorrectSurvey,
  isWithSurveyor,
} from "@/lib/project-management-survey-workflow";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";

interface SurveyListRow extends SurveyDeviation {
  id: string;
  item: SurveyItem;
  /** The entry still in review for this item, if any. */
  openEntry: SurveyRecord | null;
  hasEntries: boolean;
  hasDraft: boolean;
  /** What has been indented or ordered beyond the certified quantity, at budget price. */
  surplusValue: number;
}

const formatCurrency = (value: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);

const Dash = () => <span className="text-muted-foreground">—</span>;

export default function RecordSurveyPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { toast } = useToast();
  const { user } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { context, isResolving, notFound, failed, retry, projectName } =
    useProjectManagementSurveyContext(mappingId);
  const globalProjectId = context.globalProjectId;

  const canView = !isAuthLoading && can("View", SURVEY_PERMISSION_RESOURCE);
  const canRecord = !isAuthLoading && can("Record", SURVEY_PERMISSION_RESOURCE);

  const boq = useSurveyBoq(globalProjectId, canView, { withSupply: true });
  const register = useSurveyRegister(globalProjectId, canView);
  const { drafts, keep, forget } = useSurveyDrafts(globalProjectId, user?.id ?? "");

  const [search, setSearch] = useState("");
  const [classification, setClassification] = useState<SurveyClassification | "">("");
  const [state, setState] = useState<SurveyRowState | "">("");
  const [activeId, setActiveId] = useState("");
  const [openEntries, setOpenEntries] = useState<SurveyRecord[] | null>(null);
  const [correcting, setCorrecting] = useState<SurveyRecord | null>(null);

  const { limits, steps } = register;
  const rows = useMemo<SurveyListRow[]>(() => {
    const open = openEntriesByItem(register.entries);
    const surveyed = new Set(register.entries.map((entry) => entry.boqItemId));
    return boq.items.map((item) => {
      const reading = classifySurveyDeviation(
        item.surveyedQty,
        item.boqQty,
        limits.tolerancePct,
        limits.plausibilityPct,
      );
      const surplusQty = Math.max(item.indentedQty, item.orderedQty) - (item.surveyedQty ?? item.boqQty);
      const openEntry = open.get(item.id) ?? null;
      return {
        id: item.id,
        item,
        ...reading,
        openEntry,
        hasEntries: surveyed.has(item.id),
        // A correction is kept under the survey's own id, a new survey under its item's.
        hasDraft: openEntry && isWithSurveyor(openEntry) ? openEntry.id in drafts : item.id in drafts,
        surplusValue:
          reading.classification === "Scope Reduction" && surplusQty > 0 ? surplusQty * item.budgetPrice : 0,
      };
    });
  }, [boq.items, register.entries, limits, drafts]);

  const coverage = useMemo(
    () => readSurveyCoverage(rows.map((row) => ({ ...row.item, isInReview: Boolean(row.openEntry) }))),
    [rows],
  );
  const needsCorrection = useMemo(
    () => rows.filter((row) => row.openEntry && isWithSurveyor(row.openEntry)).length,
    [rows],
  );

  const filtered = useMemo(
    () =>
      rows.filter((row) =>
        matchesSurveyRow(
          {
            boqSlNo: row.item.boqSlNo,
            description: row.item.description,
            surveyedQty: row.item.surveyedQty,
            isInReview: Boolean(row.openEntry),
            needsCorrection: Boolean(row.openEntry && isWithSurveyor(row.openEntry)),
            hasDraft: row.hasDraft,
            classification: row.classification,
          },
          { search, classification, state },
        ),
      ),
    [rows, search, classification, state],
  );
  const paging = usePaging(filtered);

  const activeItem = activeId ? (rows.find((row) => row.id === activeId)?.item ?? null) : null;
  // The core of the page: without all three, an item could look free when it is in review, or a
  // survey could skip the stages it has to pass.
  const isReady = boq.itemsKnown && register.entriesKnown && register.stepsKnown;
  const loadErrors = [boq.error, register.entriesError, register.stepsError].filter(Boolean);
  const isRetrying = boq.isRefreshing || register.isRefreshing;
  const reloadAll = () => {
    void boq.reload();
    void register.reload();
  };

  const handleSent = (sent: SentSurvey) => {
    setActiveId("");
    if (user) {
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: context.activityModule,
        action: "Submit Survey",
        details: { project: projectName, boqSlNo: sent.item.boqSlNo, surveyedQty: sent.quantity },
      });
    }
    if (sent.applied) {
      toast({
        title: "Quantity saved to the BOQ",
        description: `${sent.item.boqSlNo}: ${formatQuantity(sent.quantity)} ${sent.item.unit}`,
      });
      void boq.reload();
    } else {
      toast({
        title: `Survey sent to ${sent.stageName}`,
        description: sent.hasNobody
          ? `Nobody is chosen for ${sent.stageName} yet, so it will wait there. Ask an administrator to set the Survey workflow.`
          : `${sent.item.boqSlNo}: ${formatQuantity(sent.quantity)} ${sent.item.unit}`,
        variant: sent.hasNobody ? "destructive" : undefined,
      });
    }
    void register.reload();
  };

  const raiseVariation = (row: SurveyListRow) => {
    const params = new URLSearchParams({ project: mappingId, boqItemId: row.id });
    if (row.item.surveyedQty !== null) params.set("surveyedQty", String(row.item.surveyedQty));
    router.push(`/project-management/boq/variation-orders?${params.toString()}`);
  };

  const hasDrafts = rows.some((row) => row.hasDraft);
  const hasSurplus = rows.some((row) => row.surplusValue > 0);
  const supplyCell = (value: number) =>
    boq.supplyFailed || !value ? <Dash /> : <span className="tabular-nums">{formatQuantity(value)}</span>;

  const columns: PmListColumn<SurveyListRow>[] = [
    {
      header: "BOQ SL No",
      className: "whitespace-nowrap",
      mobile: "title",
      cell: ({ item }) => item.boqSlNo || "—",
    },
    {
      header: "Result",
      mobile: "aside",
      cell: ({ classification: result }) => <StatusBadge status={result} tone={pmStatusTone(result)} />,
    },
    {
      header: "In review",
      cell: ({ openEntry }) => (openEntry ? <StatusBadge status={openEntry.status} /> : <Dash />),
    },
    ...(hasDrafts
      ? [
          {
            header: "On this device",
            mobile: "aside",
            className: "whitespace-nowrap",
            cell: ({ hasDraft }) =>
              hasDraft ? (
                <StatusBadge status="Draft" tone="warning">
                  Not sent yet
                </StatusBadge>
              ) : null,
          } satisfies PmListColumn<SurveyListRow>,
        ]
      : []),
    {
      header: "Description",
      className: FLEXIBLE_COLUMN,
      mobile: "title",
      cell: ({ item }) => (
        <ClampedText text={item.description} lines={2} />
      ),
    },
    { header: "Unit", cell: ({ item }) => item.unit || <Dash /> },
    {
      header: "BOQ qty",
      align: "right",
      cell: ({ item }) => <span className="tabular-nums">{formatQuantity(item.boqQty)}</span>,
    },
    {
      header: "Certified",
      align: "right",
      cell: ({ item }) =>
        item.surveyedQty !== null ? (
          <span className="font-semibold tabular-nums">{formatQuantity(item.surveyedQty)}</span>
        ) : (
          <Dash />
        ),
    },
    {
      header: "Deviation",
      align: "right",
      className: WIDE_ONLY,
      cell: ({ item, deviation }) =>
        item.surveyedQty !== null ? (
          <span className="tabular-nums">{formatSignedQuantity(deviation)}</span>
        ) : (
          <Dash />
        ),
    },
    {
      header: "Deviation %",
      align: "right",
      mobile: "omit",
      cell: ({ item, deviationPct }) =>
        item.surveyedQty !== null ? (
          <span className="tabular-nums">{deviationPctText(item.boqQty, deviationPct)}</span>
        ) : (
          <Dash />
        ),
    },
    {
      header: "Qty in review",
      align: "right",
      className: WIDE_ONLY,
      cell: ({ openEntry }) =>
        openEntry ? (
          <span className="tabular-nums">{formatQuantity(toNumber(openEntry.surveyedQty))}</span>
        ) : (
          <Dash />
        ),
    },
    {
      header: "Waiting at",
      mobile: "omit",
      className: cn(WIDEST_ONLY, "max-w-[8rem]"),
      cell: ({ openEntry }) => {
        const place = openEntry ? surveyWaitingAt(openEntry) : "";
        return place ? (
          <span className="block truncate" title={place}>
            {place}
          </span>
        ) : (
          <Dash />
        );
      },
    },
    {
      header: "Indented",
      align: "right",
      className: WIDEST_ONLY,
      mobile: "omit",
      cell: ({ item }) => supplyCell(item.indentedQty),
    },
    {
      header: "Ordered",
      align: "right",
      className: WIDEST_ONLY,
      mobile: "omit",
      cell: ({ item }) => supplyCell(item.orderedQty),
    },
    ...(hasSurplus
      ? [
          {
            header: "Surplus value",
            align: "right",
            cell: ({ surplusValue }) =>
              surplusValue > 0 ? (
                <span className="inline-flex items-center gap-1 font-medium tabular-nums text-rose-700">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {formatCurrency(surplusValue)}
                </span>
              ) : (
                <Dash />
              ),
          } satisfies PmListColumn<SurveyListRow>,
        ]
      : []),
    {
      header: "Actions",
      align: "right",
      className: ACTIONS_COLUMN,
      mobile: "footer",
      // Nothing to offer → null, so a phone card drops the empty actions row.
      cell: (row) => {
        const { openEntry } = row;
        const mayRecord = canRecord && !openEntry;
        const mayRaise = row.classification === "Variation Required";
        if (!mayRecord && !mayRaise && !row.hasEntries) return null;
        const recordWord = row.hasDraft ? "Finish" : row.item.surveyedQty !== null ? "Survey again" : "Record";
        const openDetails = () => setOpenEntries(register.entries.filter((entry) => entry.boqItemId === row.id));
        if (openEntry && canCorrectSurvey(openEntry, user?.id ?? "", canRecord)) {
          return (
            <RowButtons>
              <RowIconButton
                icon={FileText}
                word="Details"
                label={`Details of ${row.item.boqSlNo}`}
                onClick={openDetails}
              />
              <Button type="button" size="sm" className={ROW_BUTTON} onClick={() => setCorrecting(openEntry)}>
                {row.hasDraft ? "Finish" : "Correct"}
              </Button>
            </RowButtons>
          );
        }
        return (
          <RowButtons>
            {row.hasEntries && (mayRecord || mayRaise) ? (
              <RowIconButton
                icon={FileText}
                word="Details"
                label={`Details of ${row.item.boqSlNo}`}
                onClick={openDetails}
              />
            ) : null}
            {row.hasEntries && !mayRecord && !mayRaise ? (
              <Button type="button" variant="outline" size="sm" className={ROW_BUTTON} onClick={openDetails}>
                Details
              </Button>
            ) : null}
            {/* What the item needs next has its words; a new survey is only second to a variation. */}
            {mayRecord && mayRaise ? (
              <RowIconButton
                icon={Ruler}
                word={recordWord}
                label={`${recordWord}: ${row.item.boqSlNo}`}
                onClick={() => setActiveId(row.id)}
              />
            ) : null}
            {mayRecord && !mayRaise ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={ROW_BUTTON}
                onClick={() => setActiveId(row.id)}
              >
                {recordWord}
              </Button>
            ) : null}
            {mayRaise ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={ROW_BUTTON}
                onClick={() => raiseVariation(row)}
              >
                Raise variation
              </Button>
            ) : null}
          </RowButtons>
        );
      },
    },
  ];

  if (isAuthLoading || isResolving || boq.isLoading || register.isLoading) {
    return <SurveyLoadingState />;
  }

  if (!canView) {
    return <SurveyAccessDenied title="Record survey" description="You do not have permission to view surveys. Ask an administrator to give you access." />;
  }

  if (!failed && notFound) {
    return (
      <SurveyProjectNotFound description="Choose a project to record its surveys." href="/project-management" />
    );
  }

  return (
    <SurveyPageShell>
      <PageHeader
        title="Record survey"
        icon={Compass}
        breadcrumbs={surveyTrail({ context, projectName })}
        backHref={context.surveyHref()}
        backLabel="Back to Survey"
      />

      {failed ? (
        <PmLoadError message="The project could not be read. Check your connection and try again." onRetry={retry} />
      ) : null}
      {loadErrors.length ? (
        <PmLoadError message={loadErrors.join(" ")} onRetry={reloadAll} retrying={isRetrying} />
      ) : null}

      {isReady ? (
        <>
          {register.limitsError || boq.supplyFailed ? (
            <div className="space-y-1 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {register.limitsError ? <p>{register.limitsError}</p> : null}
              {boq.supplyFailed ? (
                <p>Indents or purchase orders could not be read, so the indented, ordered and surplus figures are not shown.</p>
              ) : null}
            </div>
          ) : null}

          <DprStatStrip label="Survey figures" columns={4}>
            <DprStat
              label="BOQ items"
              value={formatQuantity(coverage.items)}
              detail={`${formatQuantity(coverage.todoItems)} to be surveyed`}
              accent="#7c3aed"
            />
            <DprStat
              label="In review"
              value={formatQuantity(coverage.inReviewItems)}
              detail={
                needsCorrection
                  ? `${formatQuantity(needsCorrection)} ${needsCorrection === 1 ? "needs" : "need"} correction`
                  : "items"
              }
              accent="#d97706"
            />
            <DprStat
              label="Certified"
              value={formatQuantity(coverage.certifiedItems)}
              detail="items with a certified quantity"
              accent="#059669"
            />
            <DprStat
              label="BOQ value certified"
              value={coverage.certifiedPct === null ? "—" : `${coverage.certifiedPct}%`}
              detail={
                coverage.certifiedPct === null
                  ? "No budget prices on the BOQ"
                  : `${shortJmcAmount(coverage.certifiedValue)} of ${shortJmcAmount(coverage.totalValue)}`
              }
              accent="#0284c7"
            />
          </DprStatStrip>

          <FilterBar
            search={{
              value: search,
              onChange: setSearch,
              placeholder: "SL No or description…",
              label: "Search BOQ items",
            }}
            activeCount={(classification ? 1 : 0) + (state ? 1 : 0)}
            onClear={() => {
              setSearch("");
              setClassification("");
              setState("");
            }}
            summary={`${formatQuantity(filtered.length)} of ${formatQuantity(rows.length)} items`}
            actions={
              <PmExportButton
                filename={`Survey items ${projectName}`}
                sheetName="Survey items"
                disabled={!filtered.length}
                build={() => ({
                  columns: [
                    { header: "BOQ SL No", key: "boqSlNo", width: 14 },
                    { header: "Description", key: "description", width: 50 },
                    { header: "Unit", key: "unit", width: 10 },
                    { header: "BOQ qty", key: "boqQty", width: 14, numFmt: "#,##0.###" },
                    { header: "Certified qty", key: "certifiedQty", width: 14, numFmt: "#,##0.###" },
                    { header: "Deviation", key: "deviation", width: 14, numFmt: "#,##0.###" },
                    { header: "Deviation %", key: "deviationPct", width: 12, numFmt: "0.0%" },
                    { header: "Result", key: "result", width: 20 },
                    { header: "In review", key: "inReview", width: 18 },
                    { header: "Qty in review", key: "reviewQty", width: 14, numFmt: "#,##0.###" },
                    { header: "Waiting at", key: "stage", width: 22 },
                    { header: "Indented", key: "indented", width: 14, numFmt: "#,##0.###" },
                    { header: "Ordered", key: "ordered", width: 14, numFmt: "#,##0.###" },
                    { header: "Surplus value", key: "surplus", width: 16, numFmt: "#,##0" },
                  ],
                  rows: filtered.map((row) => {
                    const isCertified = row.item.surveyedQty !== null;
                    return {
                      boqSlNo: row.item.boqSlNo,
                      description: row.item.description,
                      unit: row.item.unit,
                      boqQty: row.item.boqQty,
                      certifiedQty: row.item.surveyedQty,
                      deviation: isCertified ? row.deviation : null,
                      deviationPct: isCertified && row.item.boqQty ? row.deviationPct / 100 : null,
                      result: row.classification,
                      inReview: row.openEntry?.status ?? "",
                      reviewQty: row.openEntry ? toNumber(row.openEntry.surveyedQty) : null,
                      stage: row.openEntry ? surveyWaitingAt(row.openEntry) : "",
                      indented: boq.supplyFailed ? null : row.item.indentedQty,
                      ordered: boq.supplyFailed ? null : row.item.orderedQty,
                      surplus: row.surplusValue || null,
                    };
                  }),
                })}
              />
            }
          >
            <Select
              value={state || "all"}
              onValueChange={(value) => setState(value === "all" ? "" : (value as SurveyRowState))}
            >
              <SelectTrigger aria-label="Survey state">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All items</SelectItem>
                {SURVEY_ROW_STATES.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={classification || "all"}
              onValueChange={(value) => setClassification(value === "all" ? "" : (value as SurveyClassification))}
            >
              <SelectTrigger aria-label="Result">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All results</SelectItem>
                {SURVEY_CLASSIFICATIONS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FilterBar>

          <PmDataList
            dense
            rows={paging.rows}
            columns={columns}
            tableClassName={CLOSE_TABLE}
            empty={
              rows.length ? (
                <PmEmptyState
                  icon={Compass}
                  title="No item matches"
                  description="Change the search or the filters to see more items."
                />
              ) : (
                <PmEmptyState
                  icon={Compass}
                  title="This project has no BOQ items yet"
                  description="Surveys are taken against the BOQ. Add or import its items first."
                />
              )
            }
          />
          <Pager {...paging.pager} />
        </>
      ) : null}

      {activeItem && user ? (
        <SurveyRecordDialog
          key={activeItem.id}
          item={activeItem}
          draft={drafts[activeItem.id] ?? null}
          steps={steps}
          limits={limits}
          projectId={globalProjectId}
          mappingId={mappingId}
          person={{ id: user.id, name: user.name }}
          onKeep={(draft) => keep(activeItem.id, draft)}
          onForget={() => forget(activeItem.id)}
          onClose={() => setActiveId("")}
          onSent={handleSent}
        />
      ) : null}
      {correcting ? (
        <SurveyCorrection
          key={correcting.id}
          entry={correcting}
          steps={steps}
          limits={limits}
          context={context}
          projectName={projectName}
          onClose={() => setCorrecting(null)}
          onSent={(sent) => {
            setCorrecting(null);
            if (sent.applied) void boq.reload();
            void register.reload();
          }}
        />
      ) : null}
      <SurveyEntryDialog
        entries={openEntries}
        limits={limits}
        actionFor={(entry) =>
          canCorrectSurvey(entry, user?.id ?? "", canRecord) ? (
            <Button
              type="button"
              onClick={() => {
                setOpenEntries(null);
                setCorrecting(entry);
              }}
            >
              Correct
            </Button>
          ) : null
        }
        onClose={() => setOpenEntries(null)}
      />
    </SurveyPageShell>
  );
}
