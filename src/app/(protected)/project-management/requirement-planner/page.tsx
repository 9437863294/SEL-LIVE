"use client";

/**
 * Requirement Planner: what each supply item of the BOQ still needs, and by when it has to be
 * indented to be at site on time. Dates are set in the list or for many items at once, and the
 * chosen items open in New indent.
 *
 * The figures, the export and "Choose all" always describe the whole filtered list, not the page on
 * screen.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarClock, ClipboardList, FileSpreadsheet, ListChecks, SearchX } from "lucide-react";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { useAuth } from "@/components/auth/AuthProvider";
import { ShortRupees, countText, plural } from "@/components/indent/dashboard-parts";
import { IndentAccessDenied, IndentProjectNotFound } from "@/components/indent/indent-page-shell";
import { fetchIndents } from "@/components/indent/load-indents";
import { PlannerDateCell } from "@/components/indent/planner-date-cell";
import { PlannerDatesDialog } from "@/components/indent/planner-dates-dialog";
import { PlannerNotes } from "@/components/indent/planner-notes";
import { RegisterSkeleton } from "@/components/indent/register-skeleton";
import { saveRequiredDates } from "@/components/indent/save-required-dates";
import { FILTER_SELECT } from "@/components/indent/table-parts";
import { useProjectManagementIndentContext } from "@/components/indent/use-indent-host-context";
import { useProjectData } from "@/components/indent/use-project-data";
import { WorkbookExportButton } from "@/components/indent/workbook-export-button";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmDataList, PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ClampedText } from "@/components/shared/clamped-text";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { Pager } from "@/components/shared/pager";
import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { useAuthorization } from "@/hooks/useAuthorization";
import { logUserActivity } from "@/lib/activity-logger";
import { db } from "@/lib/firebase";
import { formatIsoDate } from "@/lib/iso-date";
import {
  PLANNER_SELECTION_KEY,
  indentedByBoqItem,
  type IndentBoqItem,
} from "@/lib/project-management-indent-form";
import {
  INDENT_ACTIVITY_MODULE,
  INDENT_BASE_PATH,
  INDENT_PERMISSION_RESOURCE,
} from "@/lib/project-management-indent-workflow";
import {
  PLANNER_SORTS,
  PLANNER_STATUSES,
  filterPlannerRows,
  plannerChoices,
  plannerExportRows,
  plannerItems,
  plannerRows,
  sortPlannerRows,
  type PlannerItem,
  type PlannerRow,
  type PlannerSort,
  type PlannerStatus,
} from "@/lib/project-management-planner-register";
import {
  DEFAULT_LEAD_TIME_DAYS,
  DUE_SOON_WINDOW_DAYS,
  REQUIREMENT_PLANNER_PERMISSION_RESOURCE,
} from "@/lib/project-management-requirement-planner";
import { failureMessage } from "@/lib/project-management-supply-messages";
import { formatQuantity } from "@/lib/quantity-format";
import type { ExcelColumn } from "@/lib/report-excel";

/** "Clear" is on time here, and an item without a date is not a warning by itself. */
const STATUS_TONES: Record<PlannerStatus, StatusTone> = {
  Late: "danger",
  "Due Soon": "warning",
  Clear: "success",
  "Not Scheduled": "neutral",
  "Fully Indented": "neutral",
  "No Quantity": "neutral",
};

/** A Radix Select cannot hold an empty value. */
const ANY = "any";
/** More item ids than this do not fit a web address; they go through this tab's storage. */
const MOST_IN_ADDRESS = 100;
const NO_ITEMS: PlannerItem[] = [];
const NO_IDS: ReadonlySet<string> = new Set();

const EXPORT_COLUMNS: ExcelColumn[] = [
  { header: "BOQ SL No", key: "boqSlNo", width: 14 },
  { header: "Description", key: "description", width: 60 },
  { header: "Unit", key: "unit", width: 10 },
  { header: "Scope 1", key: "scope", width: 20 },
  { header: "Category 1", key: "category", width: 20 },
  { header: "BOQ Qty", key: "boqQty", width: 12 },
  { header: "Surveyed Qty", key: "surveyedQty", width: 14 },
  { header: "Approved Variation", key: "variationQty", width: 18 },
  { header: "Indented Qty", key: "indentedQty", width: 14 },
  { header: "To Indent", key: "netRequirement", width: 12 },
  { header: "Budget Rate (Rs)", key: "budgetPrice", width: 16, numFmt: "#,##0.00" },
  { header: "Value to Indent (Rs)", key: "value", width: 20, numFmt: "#,##0.00" },
  { header: "Required at Site", key: "requiredDate", width: 16, numFmt: "dd-mmm-yyyy" },
  { header: "Indent By", key: "indentBy", width: 14, numFmt: "dd-mmm-yyyy" },
  { header: "Days Late", key: "daysLate", width: 10 },
  { header: "Status", key: "status", width: 16 },
];

async function loadPlanner(projectId: string) {
  const [boqSnapshot, indents, settings] = await Promise.all([
    getDocs(collection(db, "projects", projectId, "boqItems")),
    fetchIndents(projectId),
    getDoc(doc(db, "projectManagementSettings", "general")),
  ]);
  const boqItems = boqSnapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id }) as IndentBoqItem);
  const leadTimeDays: unknown = settings.data()?.leadTimeDays;
  return {
    items: plannerItems(boqItems, indentedByBoqItem(indents)),
    boqItemCount: boqItems.length,
    leadTimeDays: typeof leadTimeDays === "number" ? leadTimeDays : DEFAULT_LEAD_TIME_DAYS,
    /** The day it was read, which the dates are measured from. */
    today: new Date(),
  };
}

export default function RequirementPlannerPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  // A fresh planner for each project: chosen items and dates of one mean nothing in another.
  return <RequirementPlanner key={mappingId} mappingId={mappingId} />;
}

function RequirementPlanner({ mappingId }: { mappingId: string }) {
  const router = useRouter();
  const { toast } = useToast();
  const { user } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { context, notFound, failed, retry, projectName } = useProjectManagementIndentContext(mappingId);
  const projectQuery = `?project=${encodeURIComponent(mappingId)}`;
  const back = useBackNavigation(context.parentHref, { fallbackLabel: "Back to Supply" });

  // The planner's own View; raising an indent from it is Indent Add. Indent View, BOQ View and BOQ
  // Import used to stand in for these.
  const canView = can("View", REQUIREMENT_PLANNER_PERMISSION_RESOURCE);
  const canEditSchedule = can("Edit Schedule", REQUIREMENT_PLANNER_PERMISSION_RESOURCE);
  const canCreateIndent = can("Add", INDENT_PERMISSION_RESOURCE);
  const canImportBoq = can("Import", "Project Management.BOQ");
  const canChoose = canEditSchedule || canCreateIndent;
  const projectId = context.globalProjectId;

  const { data, error, isReloading, reload } = useProjectData(!isAuthLoading && canView ? projectId : "", () =>
    loadPlanner(projectId),
  );
  const items = data?.items ?? NO_ITEMS;

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<PlannerStatus | "">("");
  const [scope, setScope] = useState("");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState<PlannerSort>("boq");
  const [chosenIds, setChosenIds] = useState<ReadonlySet<string>>(NO_IDS);
  /** Dates set here since the items were read, shown before the server has them. */
  const [dates, setDates] = useState<ReadonlyMap<string, string>>(new Map());
  const [saves, setSaves] = useState<ReadonlyMap<string, "saving" | "saved">>(new Map());
  /** Given a date while the list shows one status: they stay in it until the filter changes. */
  const [keptIds, setKeptIds] = useState<ReadonlySet<string>>(NO_IDS);
  /** The date question for many items; `asked` makes each asking a new dialog. */
  const [asking, setAsking] = useState<{ asked: number; ids: string[]; datedCount: number } | null>(null);

  useUnsavedGuard([...saves.values()].includes("saving"));

  const rows = useMemo(
    () => (data ? plannerRows(data.items, dates, data.leadTimeDays, data.today) : []),
    [data, dates],
  );
  const scopes = useMemo(() => plannerChoices(items, "scope"), [items]);
  const categories = useMemo(() => plannerChoices(items, "category"), [items]);
  const filtered = useMemo(
    () => sortPlannerRows(filterPlannerRows(rows, { search, status, scope, category }, keptIds), sort),
    [rows, search, status, scope, category, keptIds, sort],
  );
  const paging = usePaging(filtered);

  const figures = useMemo(() => {
    const of = (wanted: PlannerStatus) => {
      const matching = filtered.filter((row) => row.status === wanted);
      return { count: matching.length, value: matching.reduce((sum, row) => sum + row.value, 0) };
    };
    return {
      late: of("Late"),
      dueSoon: of("Due Soon"),
      clear: of("Clear"),
      notScheduled: of("Not Scheduled"),
      open: filtered.filter((row) => row.netRequirement > 0).length,
      value: filtered.reduce((sum, row) => sum + row.value, 0),
      hasSurvey: filtered.some((row) => row.surveyedQty !== null),
      hasVariation: filtered.some((row) => row.variationQty !== 0),
      hasLate: filtered.some((row) => row.daysLate > 0),
    };
  }, [filtered]);

  /** Only what is still needed can go on an indent, or needs a date. */
  const choosable = useMemo(() => filtered.filter((row) => row.netRequirement > 0), [filtered]);
  const chosen = useMemo(
    () => rows.filter((row) => chosenIds.has(row.id) && row.netRequirement > 0),
    [rows, chosenIds],
  );
  const chosenHere = choosable.filter((row) => chosenIds.has(row.id)).length;
  const isAllChosen = choosable.length > 0 && chosenHere === choosable.length;

  const filterCount = [status, scope, category].filter(Boolean).length;
  /** Every change of what is listed starts at the first page, without the rows kept from before. */
  const relist = () => {
    paging.pager.onPage(1);
    setKeptIds(NO_IDS);
  };
  const clearFilters = () => {
    setSearch("");
    setStatus("");
    setScope("");
    setCategory("");
    relist();
  };

  const toggle = (id: string) =>
    setChosenIds((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const toggleAll = () =>
    setChosenIds((current) => {
      const next = new Set(current);
      for (const { id } of choosable) {
        if (isAllChosen) next.delete(id);
        else next.add(id);
      }
      return next;
    });

  const markSaves = (ids: readonly string[], state: "saving" | "saved" | null) =>
    setSaves((current) => {
      const next = new Map(current);
      for (const id of ids) {
        if (state) next.set(id, state);
        else next.delete(id);
      }
      return next;
    });

  const logDates = (ids: readonly string[], date: string) => {
    if (!user) return;
    const only = ids.length === 1 ? rows.find((row) => row.id === ids[0]) : undefined;
    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: INDENT_ACTIVITY_MODULE,
      action: "Set Required Date",
      recordId: only?.id,
      recordRef: only ? `BOQ ${only.boqSlNo || only.description}` : `${ids.length} BOQ items`,
      details: { project: projectName, requiredAtSiteDate: date || "Cleared", items: ids.length },
    });
  };

  /** Shows the date at once and saves it; what could not be saved goes back to what it was. */
  const setRequiredDate = async (ids: readonly string[], date: string) => {
    const earlier = new Map(ids.map((id) => [id, dates.get(id)]));
    const saved = new Set<string>();
    setDates((current) => new Map([...current, ...ids.map((id): [string, string] => [id, date])]));
    setKeptIds((current) => new Set([...current, ...ids]));
    markSaves(ids, "saving");
    try {
      await saveRequiredDates(projectId, ids, date, (done) => {
        for (const id of done) saved.add(id);
        markSaves(done, "saved");
      });
    } catch (saveError) {
      const lost = ids.filter((id) => !saved.has(id));
      setDates((current) => {
        const next = new Map(current);
        for (const id of lost) {
          // Changed again in the meantime: that date is not this one's to undo.
          if (next.get(id) !== date) continue;
          const before = earlier.get(id);
          if (before === undefined) next.delete(id);
          else next.set(id, before);
        }
        return next;
      });
      markSaves(lost, null);
      if (!saved.size) throw saveError;
      logDates([...saved], date);
      throw new Error(
        `The date was set on ${countText(saved.size)} of ${countText(ids.length)} items before the connection dropped. Set it again for all of them.`,
      );
    }
    logDates(ids, date);
  };

  const setOneDate = async (row: PlannerRow, date: string) => {
    try {
      await setRequiredDate([row.id], date);
    } catch (saveError) {
      console.error("Failed to save the required-at-site date:", saveError);
      toast({
        title: `The date of ${row.boqSlNo || "this item"} was not saved`,
        description: `${failureMessage(saveError, "Check the internet and try again.")} The list shows the earlier date again.`,
        variant: "destructive",
      });
    }
  };

  const createIndent = () => {
    const ids = chosen.map((row) => row.id);
    if (!ids.length) return;
    const params = new URLSearchParams({ project: mappingId });
    try {
      if (ids.length > MOST_IN_ADDRESS) {
        window.sessionStorage.setItem(PLANNER_SELECTION_KEY, JSON.stringify(ids));
        params.set("selection", "planner");
      }
    } catch (storageError) {
      // Storage can be switched off in the browser; the address then carries them all.
      console.error("Failed to keep the planner's choice:", storageError);
    }
    if (!params.has("selection")) params.set("boqItemIds", ids.join(","));
    router.push(`${INDENT_BASE_PATH}/new?${params.toString()}`);
  };

  if (!isAuthLoading && !canView) {
    return (
      <IndentAccessDenied title="Requirement Planner" description="You do not have permission to view the Requirement Planner. Ask an administrator to give you access." />
    );
  }
  if (notFound && !failed) {
    return <IndentProjectNotFound description="Choose a project to plan its material." href="/project-management" />;
  }

  const columns: PmListColumn<PlannerRow>[] = [
    ...(canChoose
      ? [
          {
            header: "Choose",
            className: "w-16",
            mobile: "aside" as const,
            cell: (row: PlannerRow) => (
              // A 16px box is a poor thumb target; on a phone the label pads it out to one without
              // moving it. The label forwards its click to the checkbox button inside.
              <label className="-m-2.5 inline-flex p-2.5 align-middle sm:m-0 sm:p-0">
                <Checkbox
                  checked={chosenIds.has(row.id) && row.netRequirement > 0}
                  disabled={row.netRequirement <= 0}
                  aria-label={`Choose ${row.boqSlNo} ${row.description}`}
                  onCheckedChange={() => toggle(row.id)}
                />
              </label>
            ),
          },
        ]
      : []),
    {
      header: "BOQ No.",
      className: "whitespace-nowrap",
      mobile: "title",
      cell: (row) => row.boqSlNo || "—",
    },
    {
      header: "Description",
      // The one column that wraps, so it takes the width the others leave and the table fits a laptop.
      className: "min-w-[12rem]",
      mobile: "title",
      cell: (row) => (
        <ClampedText text={row.description} lines={2} />
      ),
    },
    {
      header: "Status",
      className: "whitespace-nowrap",
      mobile: "aside",
      cell: (row) => <StatusBadge status={row.status} tone={STATUS_TONES[row.status]} />,
    },
    // What to do and by when comes first; the quantities it is worked out from follow it.
    {
      header: "To indent",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: (row) => <span className="font-semibold">{formatQuantity(row.netRequirement)}</span>,
    },
    { header: "Unit", className: "whitespace-nowrap", cell: (row) => row.unit || "—" },
    {
      header: "Required at site",
      className: "whitespace-nowrap",
      mobile: canEditSchedule ? "footer" : "detail",
      cell: (row) =>
        canEditSchedule ? (
          <PlannerDateCell
            value={row.requiredDate}
            label={`${row.boqSlNo} ${row.description}`}
            state={saves.get(row.id)}
            onSave={(date) => void setOneDate(row, date)}
          />
        ) : (
          formatIsoDate(row.requiredDate)
        ),
    },
    {
      header: "Indent by",
      className: "whitespace-nowrap",
      cell: (row) =>
        row.indentBy ? (
          <span className={row.status === "Late" ? "font-medium text-rose-700" : undefined}>
            {formatIsoDate(row.indentBy)}
          </span>
        ) : (
          "—"
        ),
    },
    ...(figures.hasLate
      ? [
          {
            header: "Days late",
            align: "right" as const,
            className: "whitespace-nowrap tabular-nums",
            cell: (row: PlannerRow) =>
              row.daysLate ? <span className="font-medium text-rose-700">{countText(row.daysLate)}</span> : "—",
          },
        ]
      : []),
    {
      header: "BOQ qty",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: (row) => formatQuantity(row.boqQty),
    },
    // Two columns most projects have nothing for: they are there once an item has a figure.
    ...(figures.hasSurvey
      ? [
          {
            header: "Surveyed",
            align: "right" as const,
            className: "whitespace-nowrap tabular-nums",
            cell: (row: PlannerRow) => (row.surveyedQty === null ? "—" : formatQuantity(row.surveyedQty)),
          },
        ]
      : []),
    ...(figures.hasVariation
      ? [
          {
            header: "Variation",
            align: "right" as const,
            className: "whitespace-nowrap tabular-nums",
            cell: (row: PlannerRow) => (row.variationQty ? formatQuantity(row.variationQty) : "—"),
          },
        ]
      : []),
    {
      header: "Indented",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: (row) => formatQuantity(row.indentedQty),
    },
  ];

  const nothingToPlan = (
    <section className="rounded-2xl border border-border/60 bg-card shadow-sm">
      {data?.boqItemCount ? (
        <PmEmptyState
          icon={ClipboardList}
          title="No supply items in this BOQ"
          description="The planner lists BOQ items with Supply as their Scope 2. None of this project's has it; correct the scope in the BOQ to plan them."
          action={
            can("View", "Project Management.BOQ") ? (
              <Button variant="outline" size="sm" asChild>
                <Link href={`/project-management/boq${projectQuery}`}>Open the BOQ</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <PmEmptyState
          icon={FileSpreadsheet}
          title="This project has no BOQ yet"
          description="Its supply items are planned here once the BOQ is imported."
          action={
            canImportBoq ? (
              <Button size="sm" asChild>
                <Link href={`/project-management/boq/import${projectQuery}`}>Import the BOQ</Link>
              </Button>
            ) : undefined
          }
        />
      )}
    </section>
  );

  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      {/* Sticky: items are chosen while scrolling the list, and the action that uses them has to
          stay in reach. `sm:` margins match this page's `sm:p-6`. */}
      <PageHeader
        sticky
        title="Requirement Planner"
        icon={ClipboardList}
        breadcrumbs={[
          { label: projectName || "Project", href: `/project-management${projectQuery}` },
          { label: "Supply", href: context.parentHref },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        className="sm:-mx-6 sm:px-6"
        actions={
          canCreateIndent && items.length ? (
            <Button disabled={!chosen.length} onClick={createIndent}>
              <ListChecks className="mr-2 h-4 w-4" aria-hidden="true" />
              Create indent ({countText(chosen.length)})
            </Button>
          ) : undefined
        }
      />

      {failed || error ? (
        <PmLoadError
          message={`The planner could not be ${data ? "refreshed" : "loaded"}. ${error || "Check the internet and try again."}`}
          onRetry={failed ? retry : reload}
          retrying={isReloading}
        />
      ) : null}

      {!data ? (
        failed || error ? null : <RegisterSkeleton />
      ) : !items.length ? (
        nothingToPlan
      ) : (
        <>
          <DprStatStrip label="Requirement figures" columns={6}>
            <DprStat
              label="Supply items"
              value={countText(filtered.length)}
              detail={`${countText(figures.open)} still to indent`}
              accent="#7c3aed"
            />
            <DprStat
              label="Late"
              value={countText(figures.late.count)}
              detail={
                figures.late.count ? (
                  <>
                    <ShortRupees value={figures.late.value} /> at risk
                  </>
                ) : (
                  "Past the indent-by date"
                )
              }
              accent="#e11d48"
              valueClassName={figures.late.count ? "text-rose-700" : undefined}
            />
            <DprStat
              label="Due soon"
              value={countText(figures.dueSoon.count)}
              detail={
                figures.dueSoon.count ? (
                  <>
                    <ShortRupees value={figures.dueSoon.value} /> to indent
                  </>
                ) : (
                  `Within ${DUE_SOON_WINDOW_DAYS} days`
                )
              }
              accent="#d97706"
            />
            <DprStat label="Clear" value={countText(figures.clear.count)} detail="Indent-by date is further away" accent="#059669" />
            <DprStat
              label="Not scheduled"
              value={countText(figures.notScheduled.count)}
              detail="No required date yet"
              accent="#94a3b8"
            />
            <DprStat
              label="Value to indent"
              value={<ShortRupees value={figures.value} />}
              detail="At budget price"
              accent="#2563eb"
            />
          </DprStatStrip>

          <FilterBar
            search={{
              value: search,
              onChange: (value) => {
                setSearch(value);
                relist();
              },
              placeholder: "Number or description",
              label: "Search items by BOQ number, description or unit",
            }}
            activeCount={filterCount}
            onClear={clearFilters}
            summary={`${countText(filtered.length)} of ${countText(rows.length)} items`}
            actions={
              <WorkbookExportButton
                filename={`requirement-planner-${projectName || "project"}`}
                disabled={!filtered.length}
                size="default"
                build={() => [
                  { name: "Requirement", columns: EXPORT_COLUMNS, rows: plannerExportRows(filtered) },
                ]}
              />
            }
          >
            <Select
              value={status || ANY}
              onValueChange={(value) => {
                setStatus(value === ANY ? "" : (value as PlannerStatus));
                relist();
              }}
            >
              <SelectTrigger aria-label="Status" className={FILTER_SELECT}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Every status</SelectItem>
                {PLANNER_STATUSES.map((entry) => (
                  <SelectItem key={entry} value={entry}>
                    {entry}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {scopes.length > 1 ? (
              <ChoiceFilter
                label="Scope 1"
                every="Every scope"
                value={scope}
                choices={scopes}
                onChange={(value) => {
                  setScope(value);
                  relist();
                }}
              />
            ) : null}
            {categories.length > 1 ? (
              <ChoiceFilter
                label="Category 1"
                every="Every category"
                value={category}
                choices={categories}
                onChange={(value) => {
                  setCategory(value);
                  relist();
                }}
              />
            ) : null}
            <Select
              value={sort}
              onValueChange={(value) => {
                setSort(value as PlannerSort);
                relist();
              }}
            >
              <SelectTrigger aria-label="Sort by" className={FILTER_SELECT}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PLANNER_SORTS.map((option) => (
                  <SelectItem key={option.key} value={option.key}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FilterBar>

          <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
            {canChoose && choosable.length ? (
              <label className="inline-flex min-h-9 items-center gap-2 text-sm">
                <Checkbox
                  checked={isAllChosen ? true : chosenHere ? "indeterminate" : false}
                  onCheckedChange={toggleAll}
                />
                Choose all {countText(choosable.length)} still to indent
              </label>
            ) : null}
            {canChoose && chosen.length ? (
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Chosen items">
                <span className="text-sm font-medium" aria-live="polite">
                  {countText(chosen.length)} chosen
                  {chosen.length > chosenHere ? `, ${countText(chosen.length - chosenHere)} not in this list` : ""}
                </span>
                {canEditSchedule ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setAsking((current) => ({
                        asked: (current?.asked ?? 0) + 1,
                        ids: chosen.map((row) => row.id),
                        datedCount: chosen.filter((row) => row.requiredDate).length,
                      }))
                    }
                  >
                    <CalendarClock className="mr-2 h-4 w-4" aria-hidden="true" />
                    Set date
                  </Button>
                ) : null}
                <Button type="button" variant="ghost" size="sm" onClick={() => setChosenIds(NO_IDS)}>
                  Choose none
                </Button>
              </div>
            ) : null}
            <span className="ml-auto">
              <PlannerNotes leadTimeDays={data.leadTimeDays} />
            </span>
          </div>

          <PmDataList
            rows={paging.rows}
            columns={columns}
            dense
            rowClassName={(row) => (canChoose && chosenIds.has(row.id) ? "bg-violet-50/60" : undefined)}
            empty={
              <PmEmptyState
                icon={SearchX}
                title="No items match these filters"
                description="Change or clear the search and filters to see more."
                action={
                  <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                    Clear filters
                  </Button>
                }
              />
            }
            foot={
              <div className="px-3 py-2 sm:border-t sm:px-4">
                <Pager {...paging.pager} />
              </div>
            }
          />
        </>
      )}

      {asking ? (
        <PlannerDatesDialog
          key={asking.asked}
          count={asking.ids.length}
          datedCount={asking.datedCount}
          onSave={async (date) => {
            await setRequiredDate(asking.ids, date);
            toast({
              title: "Required date set",
              description: `${plural(asking.ids.length, "item")} needed at site on ${formatIsoDate(date)}.`,
            });
          }}
        />
      ) : null}
    </main>
  );
}

function ChoiceFilter({
  label,
  every,
  value,
  choices,
  onChange,
}: {
  label: string;
  /** What "no filter" is called. */
  every: string;
  value: string;
  choices: readonly string[];
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value || ANY} onValueChange={(next) => onChange(next === ANY ? "" : next)}>
      <SelectTrigger aria-label={label} className={FILTER_SELECT}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>{every}</SelectItem>
        {choices.map((choice) => (
          <SelectItem key={choice} value={choice}>
            {choice}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
