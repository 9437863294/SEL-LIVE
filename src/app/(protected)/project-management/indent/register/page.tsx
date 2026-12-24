"use client";

/**
 * Every indent of the project: find it, open its items, correct and submit a draft, cancel it, print
 * it, or take the list to Excel.
 *
 * Status is this register's navigation, kept in `?view=` so a refresh or a shared link keeps it;
 * the sidebar shows each one with its count. The search and the other filters narrow that further.
 * The figures and the Excel file always describe the whole filtered list, not the page on screen.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Ban,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  FilePlus2,
  FileSearch,
  Info,
  ListChecks,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  Printer,
  SendHorizontal,
  Trash2,
  UserCheck,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { collection, getDocs, limit, query } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth/AuthProvider";
import { personLine } from "@/components/indent/approval-support";
import { CancelIndentDialog } from "@/components/indent/cancel-indent-dialog";
import { FilterDates } from "@/components/indent/filter-dates";
import { IndentDetails } from "@/components/indent/indent-details";
import {
  INDENT_GRADIENT,
  IndentAccessDenied,
  IndentProjectNotFound,
} from "@/components/indent/indent-page-shell";
import { loadIndentSteps, loadIndents } from "@/components/indent/load-indents";
import { RegisterSkeleton } from "@/components/indent/register-skeleton";
import { submitDraftIndent } from "@/components/indent/submit-indent";
import { ACTIONS_COLUMN, CELL_LINK, FILTER_SELECT, ROW_DETAILS_FRAME } from "@/components/indent/table-parts";
import { useProjectManagementIndentContext } from "@/components/indent/use-indent-host-context";
import { useProjectData } from "@/components/indent/use-project-data";
import { WorkbookExportButton } from "@/components/indent/workbook-export-button";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import {
  PmContent,
  PmDataList,
  PmEmptyState,
  PmShell,
  PmSidebar,
  pmAccent,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { usePaging } from "@/components/project-management/use-paging";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { Pager } from "@/components/shared/pager";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { useAuthorization } from "@/hooks/useAuthorization";
import { logUserActivity } from "@/lib/activity-logger";
import { formatIsoDate, todayIso } from "@/lib/iso-date";
import { canCancelIndent } from "@/lib/project-management-indent-cancel";
import { deleteDraftIndent } from "@/lib/project-management-indent-entries";
import {
  INDENT_MINE_VIEW,
  INDENT_SORTS,
  filterIndents,
  indentExportRows,
  indentLineExportRows,
  indentQuantity,
  indentRequesters,
  indentStageLabel,
  matchesIndentView,
  sortIndents,
  type IndentRecord,
  type IndentSort,
} from "@/lib/project-management-indent-register";
import {
  INDENT_ACTIVITY_MODULE,
  INDENT_PERMISSION_RESOURCE,
  INDENT_STATUSES,
  indentReservesQuantity,
  isTerminalIndentStatus,
  type IndentStatus,
} from "@/lib/project-management-indent-workflow";
import { RFQ_PERMISSION_RESOURCE } from "@/lib/project-management-rfq-workflow";
import { deadlineState } from "@/lib/project-management-supply-deadline";
import { failureMessage } from "@/lib/project-management-supply-messages";
import { formatRupees } from "@/lib/project-management-supply-money";
import { formatQuantity } from "@/lib/quantity-format";
import type { ExcelColumn } from "@/lib/report-excel";
import type { WorkflowStep } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATUS_ICONS: Record<IndentStatus, LucideIcon> = {
  Draft: FilePlus2,
  Submitted: SendHorizontal,
  Approved: ClipboardCheck,
  Rejected: XCircle,
  Cancelled: Ban,
};

const VIEWS = new Set<string>(["all", INDENT_MINE_VIEW, ...INDENT_STATUSES]);

/** A Radix Select cannot hold an empty value. */
const EVERYBODY = "everybody";

const INDENT_COLUMNS: ExcelColumn[] = [
  { header: "Indent No.", key: "indentNumber", width: 24 },
  { header: "Indent Date", key: "indentDate", width: 14, numFmt: "dd-mmm-yyyy" },
  { header: "Required Date", key: "requiredDate", width: 14, numFmt: "dd-mmm-yyyy" },
  { header: "Status", key: "status", width: 12 },
  { header: "Stage", key: "stage", width: 18 },
  { header: "BOQ Reservation", key: "reservation", width: 18 },
  { header: "Items", key: "itemCount", width: 8 },
  { header: "Total Amount (Rs)", key: "totalAmount", width: 18, numFmt: "#,##0.00" },
  { header: "Raised By", key: "raisedBy", width: 24 },
  { header: "Remarks", key: "remarks", width: 40 },
  { header: "Cancelled On", key: "cancelledOn", width: 14, numFmt: "dd-mmm-yyyy" },
  { header: "Cancelled By", key: "cancelledBy", width: 24 },
  { header: "Reason for Cancelling", key: "cancelledReason", width: 40 },
];

const LINE_COLUMNS: ExcelColumn[] = [
  { header: "Indent No.", key: "indentNumber", width: 24 },
  { header: "Indent Date", key: "indentDate", width: 14, numFmt: "dd-mmm-yyyy" },
  { header: "Status", key: "status", width: 12 },
  { header: "BOQ SL No", key: "boqSlNo", width: 14 },
  { header: "Description", key: "description", width: 60 },
  { header: "Unit", key: "unit", width: 10 },
  { header: "BOQ Qty", key: "boqQty", width: 12 },
  { header: "Indent Qty", key: "requestedQty", width: 12 },
  { header: "Budget Rate (Rs)", key: "budgetPrice", width: 16, numFmt: "#,##0.00" },
  { header: "Value (Rs)", key: "lineTotal", width: 18, numFmt: "#,##0.00" },
];

const NO_INDENTS: IndentRecord[] = [];

interface RegisterData {
  indents: IndentRecord[];
  steps: WorkflowStep[];
  hasBoqItems: boolean;
  /** The day it was read, for telling which required dates have passed. */
  today: string;
}

async function loadRegister(projectId: string): Promise<RegisterData> {
  const [indents, steps, firstBoqItem] = await Promise.all([
    loadIndents(projectId),
    loadIndentSteps(),
    getDocs(query(collection(db, "projects", projectId, "boqItems"), limit(1))),
  ]);
  return { indents, steps, hasBoqItems: !firstBoqItem.empty, today: todayIso() };
}

export default function ProjectIndentRegisterPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  // A fresh register for each project: the filters and open rows of one mean nothing in another.
  return <IndentRegister key={mappingId} mappingId={mappingId} />;
}

function IndentRegister({ mappingId }: { mappingId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const { user, users } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { context, notFound, failed, retry, projectName } = useProjectManagementIndentContext(mappingId);
  const back = useBackNavigation(context.indentHref(), { fallbackLabel: "Back to Indent" });

  // Indent's own rights only. BOQ View used to open this register and BOQ Import to raise and
  // even delete indents.
  const canView = can("View", INDENT_PERMISSION_RESOURCE);
  const canAdd = can("Add", INDENT_PERMISSION_RESOURCE);
  const canDelete = can("Delete", INDENT_PERMISSION_RESOURCE);
  const canRaiseRfq = can("Add", RFQ_PERMISSION_RESOURCE);
  const projectId = context.globalProjectId;
  const userId = user?.id ?? "";

  const { data, error, isReloading, loadedAt, reload } = useProjectData(
    !isAuthLoading && canView ? projectId : "",
    () => loadRegister(projectId),
  );
  const indents = data?.indents ?? NO_INDENTS;

  const [search, setSearch] = useState("");
  const [requester, setRequester] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sort, setSort] = useState<IndentSort>("newest");
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());
  const [submittingId, setSubmittingId] = useState("");
  /** The draft the delete question is about; kept while the dialog closes, so its words do not change. */
  const [deleting, setDeleting] = useState<{ indent: IndentRecord; isOpen: boolean } | null>(null);
  /** The indent last asked to be cancelled; `id` tells one question from the next. */
  const [cancelling, setCancelling] = useState<{ id: number; indent: IndentRecord } | null>(null);
  const askToCancel = (indent: IndentRecord) =>
    setCancelling((current) => ({ id: (current?.id ?? 0) + 1, indent }));

  const requestedView = searchParams?.get("view") ?? "all";
  const view = VIEWS.has(requestedView) ? requestedView : "all";
  const setView = (value: string) => {
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    if (value === "all") params.delete("view");
    else params.set("view", value);
    // Path from the same helper every other link here uses, so it cannot drift from the route.
    const path = context.indentHref("register").split("?")[0];
    const parameters = params.toString();
    router.replace(parameters ? `${path}?${parameters}` : path);
  };

  const counts = useMemo(() => {
    const byView = new Map<string, number>();
    const add = (key: string) => byView.set(key, (byView.get(key) ?? 0) + 1);
    for (const indent of indents) {
      add(indent.status);
      if (matchesIndentView(indent, INDENT_MINE_VIEW, userId)) add(INDENT_MINE_VIEW);
    }
    return byView;
  }, [indents, userId]);

  const requesters = useMemo(
    () =>
      indentRequesters(indents).map(({ key, name }) => {
        const person = users.find((entry) => entry.id === key);
        return { key, label: person ? personLine(person) : name };
      }),
    [indents, users],
  );

  const filtered = useMemo(
    () => sortIndents(filterIndents(indents, { view, search, requester, dateFrom, dateTo }, userId), sort),
    [indents, view, search, requester, dateFrom, dateTo, userId, sort],
  );
  const paging = usePaging(filtered);
  const toFirstPage = () => paging.pager.onPage(1);

  const figures = useMemo(() => {
    const waiting = filtered.filter((indent) => indent.status === "Submitted");
    // Nothing is asked for any more on these, so they only count where they are what is listed.
    const standing = filtered.filter((indent) => canCancelIndent(indent.status));
    const counted = standing.length ? standing : filtered;
    return {
      waiting: waiting.length,
      overdue: waiting.filter((indent) => deadlineState(indent.deadline, loadedAt)?.isOverdue).length,
      leftOut: filtered.length - counted.length,
      quantity: indentQuantity({ items: counted.flatMap((indent) => indent.items) }),
      value: counted.reduce((sum, indent) => sum + indent.totalAmount, 0),
      reservedValue: counted
        .filter(indentReservesQuantity)
        .reduce((sum, indent) => sum + indent.totalAmount, 0),
    };
  }, [filtered, loadedAt]);

  const filterCount = [requester, dateFrom, dateTo].filter(Boolean).length;
  const isFiltered = filterCount > 0 || search.trim() !== "";
  const clearFilters = () => {
    setSearch("");
    setRequester("");
    setDateFrom("");
    setDateTo("");
    toFirstPage();
  };

  const toggle = (indentId: string) =>
    setExpandedIds((current) => {
      const next = new Set(current);
      if (!next.delete(indentId)) next.add(indentId);
      return next;
    });

  const submit = async (indent: IndentRecord) => {
    if (!user || !data || submittingId) return;
    setSubmittingId(indent.id);
    try {
      const outcome = await submitDraftIndent({
        projectId,
        projectName,
        indent,
        steps: data.steps,
        user,
        users,
      });
      toast({
        title: outcome.title,
        description: outcome.description,
        variant: outcome.needsAttention ? "destructive" : undefined,
      });
    } catch (submitError) {
      console.error("Failed to submit the indent:", submitError);
      toast({
        title: "The indent was not submitted",
        description: failureMessage(submitError, "Check the internet and try again."),
        variant: "destructive",
      });
    } finally {
      setSubmittingId("");
      // After a failure too: somebody else may have submitted or deleted it in the meantime.
      reload();
    }
  };

  const remove = async () => {
    if (!deleting) return;
    const { indent } = deleting;
    try {
      await deleteDraftIndent(projectId, indent.id);
    } catch (deleteError) {
      console.error("Failed to delete the indent:", deleteError);
      toast({
        title: "The draft was not deleted",
        description: failureMessage(deleteError, "Check the internet and try again."),
        variant: "destructive",
      });
      reload();
      throw deleteError;
    }
    if (user) {
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: INDENT_ACTIVITY_MODULE,
        action: "Delete Draft Indent",
        recordId: indent.id,
        recordRef: indent.indentNumber,
        details: { indentNumber: indent.indentNumber, project: projectName },
      });
    }
    toast({ title: "Draft deleted", description: `${indent.indentNumber} has been removed.` });
    reload();
  };

  const columns: PmListColumn<IndentRecord>[] = [
    {
      header: "Items",
      className: "w-16",
      // On a phone the card's own "Show items" button does this.
      mobile: "omit",
      cell: (indent) => {
        const isOpen = expandedIds.has(indent.id);
        const Chevron = isOpen ? ChevronDown : ChevronRight;
        return (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-1 px-2 tabular-nums"
            aria-expanded={isOpen}
            aria-label={`${isOpen ? "Hide" : "Show"} the items of ${indent.indentNumber}, ${indent.items.length} in all`}
            onClick={(event) => {
              event.stopPropagation();
              toggle(indent.id);
            }}
          >
            <Chevron className="h-4 w-4" aria-hidden="true" />
            {indent.items.length}
          </Button>
        );
      },
    },
    {
      header: "Indent No.",
      mobile: "title",
      cell: (indent) => <span className="whitespace-nowrap font-medium">{indent.indentNumber}</span>,
    },
    {
      header: "Indent date",
      className: "whitespace-nowrap",
      cell: (indent) => formatIsoDate(indent.indentDate),
    },
    {
      header: "Status",
      mobile: "aside",
      cell: (indent) => <StatusBadge status={indent.status} tone={pmStatusTone(indent.status)} />,
    },
    {
      header: "Stage",
      cell: (indent) => {
        const label = indentStageLabel(indent);
        const step = indent.status === "Submitted" ? data?.steps[indent.currentStepIndex ?? -1] : undefined;
        if (step) {
          return (
            <Link
              href={context.indentHref(`stage/${step.id}`)}
              className={cn(CELL_LINK, "block max-w-[10rem] truncate")}
              title={`Open the ${label} stage`}
              onClick={(event) => event.stopPropagation()}
            >
              {label}
            </Link>
          );
        }
        return label === "Legacy" ? (
          <span
            className="text-muted-foreground"
            title="Raised before indents went through approval. It keeps the BOQ quantity it holds."
          >
            Legacy
          </span>
        ) : (
          label
        );
      },
    },
    {
      header: "Required by",
      className: "whitespace-nowrap",
      cell: (indent) => {
        const isLate =
          Boolean(indent.requiredDate) &&
          !isTerminalIndentStatus(indent.status) &&
          indent.requiredDate < (data?.today ?? "");
        return isLate ? (
          <span
            className="inline-flex items-center gap-1 font-medium text-rose-700"
            title="This date has passed and the indent is not approved yet"
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="sr-only">Date has passed:</span>
            {formatIsoDate(indent.requiredDate)}
          </span>
        ) : (
          formatIsoDate(indent.requiredDate)
        );
      },
    },
    {
      header: "Value",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: (indent) => <span className="font-medium">{formatRupees(indent.totalAmount)}</span>,
    },
    {
      header: "Raised by",
      cell: (indent) => (
        <span className="block max-w-[10rem] truncate" title={indent.createdByName || undefined}>
          {indent.createdByName || "—"}
        </span>
      ),
    },
    {
      header: "Total qty",
      align: "right",
      className: "hidden whitespace-nowrap tabular-nums xl:table-cell",
      cell: (indent) => formatQuantity(indentQuantity(indent).qty),
    },
    {
      header: "Unit",
      className: "hidden whitespace-nowrap xl:table-cell",
      cell: (indent) => indentQuantity(indent).unit,
    },
    {
      header: "BOQ quantity",
      className: "hidden whitespace-nowrap 2xl:table-cell",
      cell: (indent) =>
        indentReservesQuantity(indent) ? "Reserved" : <span className="text-muted-foreground">Not reserved</span>,
    },
    {
      header: "Actions",
      className: ACTIONS_COLUMN,
      mobile: "footer",
      cell: (indent) => {
        const isDraft = indent.status === "Draft";
        const isOpen = expandedIds.has(indent.id);
        const iconButton = "max-sm:min-h-11 max-sm:flex-1 sm:h-8 sm:w-8 sm:p-0";
        const iconLabel = "ml-1.5 sm:sr-only";
        return (
          <div
            className="flex w-full flex-wrap justify-end gap-2 sm:w-auto sm:flex-nowrap sm:gap-1"
            onClick={(event) => event.stopPropagation()}
          >
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="sm:hidden"
              aria-expanded={isOpen}
              onClick={() => toggle(indent.id)}
            >
              {isOpen ? "Hide items" : `Show items (${indent.items.length})`}
            </Button>
            {isDraft && canAdd ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="sm:h-8"
                  title={`Send ${indent.indentNumber} for approval`}
                  disabled={Boolean(submittingId)}
                  onClick={() => void submit(indent)}
                >
                  {submittingId === indent.id ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <SendHorizontal className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Submit
                </Button>
                <Button asChild variant="ghost" size="sm" className={iconButton}>
                  <Link
                    href={`${context.indentHref("new")}&indent=${encodeURIComponent(indent.id)}`}
                    title={`Edit ${indent.indentNumber}`}
                  >
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                    <span className={iconLabel}>Edit</span>
                  </Link>
                </Button>
              </>
            ) : null}
            {!isDraft && canRaiseRfq && indentReservesQuantity(indent) ? (
              <Button asChild variant="ghost" size="sm" className={iconButton}>
                <Link
                  href={`/project-management/rfq/new?project=${encodeURIComponent(mappingId)}&indent=${encodeURIComponent(indent.id)}`}
                  title={`Raise an RFQ for ${indent.indentNumber}`}
                >
                  <FileSearch className="h-4 w-4" aria-hidden="true" />
                  <span className={iconLabel}>Raise RFQ</span>
                </Link>
              </Button>
            ) : null}
            <Button asChild variant="ghost" size="sm" className={iconButton}>
              <Link
                href={context.indentHref(`${indent.id}/print`)}
                target="_blank"
                title={`Print ${indent.indentNumber}`}
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                <span className={iconLabel}>Print</span>
              </Link>
            </Button>
            {canDelete && canCancelIndent(indent.status) ? (
              // Not modal: its choices open dialogs, which must not find the page still switched off.
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={iconButton}
                    title={`More for ${indent.indentNumber}`}
                  >
                    <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                    <span className={iconLabel}>More</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="[&>[role=menuitem]]:min-h-10">
                  <DropdownMenuItem className="text-rose-700" onSelect={() => askToCancel(indent)}>
                    <Ban className="mr-2 h-4 w-4" aria-hidden="true" />
                    Cancel indent
                  </DropdownMenuItem>
                  {isDraft ? (
                    <DropdownMenuItem
                      className="text-rose-700"
                      onSelect={() => setDeleting({ indent, isOpen: true })}
                    >
                      <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
                      Delete draft
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        );
      },
    },
  ];

  if (!isAuthLoading && !canView) {
    return <IndentAccessDenied title="Indent register" description="You do not have permission to view indents. Ask an administrator to give you access." />;
  }
  if (notFound && !failed) {
    return (
      <IndentProjectNotFound
        description="Choose a project to see its indents."
        href="/project-management"
      />
    );
  }

  const newIndentButton = (
    <Button size="sm" asChild>
      <Link href={context.indentHref("new")}>
        <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> New indent
      </Link>
    </Button>
  );

  return (
    <PmShell
      sidebar={
        data ? (
          <PmSidebar
            title="Indent register"
            subtitle={projectName}
            icon={ListChecks}
            gradient={INDENT_GRADIENT}
            activeValue={view}
            onChange={setView}
            groups={[
              {
                label: "Status",
                views: [
                  { value: "all", label: "All indents", icon: ListChecks, color: "text-slate-600", bg: "bg-slate-100", count: indents.length },
                  { value: INDENT_MINE_VIEW, label: "Waiting for me", icon: UserCheck, color: "text-violet-600", bg: "bg-violet-100", count: counts.get(INDENT_MINE_VIEW) ?? 0 },
                  ...INDENT_STATUSES.map((status, index) => ({
                    value: status,
                    label: status,
                    icon: STATUS_ICONS[status],
                    color: pmAccent(index).color,
                    bg: pmAccent(index).bg,
                    count: counts.get(status) ?? 0,
                  })),
                ],
              },
            ]}
          />
        ) : undefined
      }
    >
      <PageHeader
        sticky
        title="Indent register"
        icon={ListChecks}
        breadcrumbs={[
          { label: projectName || "Project", href: `/project-management?project=${encodeURIComponent(mappingId)}` },
          { label: "Indent", href: context.indentHref() },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={canAdd ? newIndentButton : undefined}
      />

      <PmContent className="space-y-4">
        {failed || error ? (
          <PmLoadError
            message={`The indents could not be ${data ? "refreshed" : "loaded"}. ${error || "Check the internet and try again."}`}
            onRetry={failed ? retry : reload}
            retrying={isReloading}
          />
        ) : null}

        {!data ? (
          failed || error ? null : <RegisterSkeleton />
        ) : (
          <>
            {!data.hasBoqItems ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 basis-[14rem]">
                  This project has no BOQ yet, so only items outside the BOQ can be indented.
                </span>
                <Button asChild variant="outline" size="sm" className="bg-card">
                  <Link href={`/project-management/boq?project=${encodeURIComponent(mappingId)}`}>Open the BOQ</Link>
                </Button>
              </div>
            ) : null}

            <DprStatStrip label="Indent figures">
              <DprStat
                label="Indents"
                value={filtered.length.toLocaleString("en-IN")}
                detail={
                  filtered.length === indents.length
                    ? "in this register"
                    : `of ${indents.length.toLocaleString("en-IN")} in this register`
                }
                accent="#7c3aed"
              />
              <DprStat
                label="Waiting for approval"
                value={figures.waiting.toLocaleString("en-IN")}
                detail={
                  figures.overdue ? (
                    <span className="font-medium text-rose-700">{figures.overdue} overdue</span>
                  ) : (
                    "none overdue"
                  )
                }
                accent="#d97706"
              />
              <DprStat
                label="Quantity asked for"
                value={formatQuantity(figures.quantity.qty)}
                detail={
                  figures.quantity.unit === "Mixed"
                    ? "different units added together"
                    : figures.quantity.unit === "—"
                      ? undefined
                      : figures.quantity.unit
                }
                accent="#0284c7"
              />
              <DprStat
                label="Indent value"
                value={formatRupees(figures.value)}
                detail={`${formatRupees(figures.reservedValue)} approved${
                  figures.leftOut ? `, ${figures.leftOut} rejected or cancelled left out` : ""
                }`}
                accent="#059669"
              />
            </DprStatStrip>

            <FilterBar
              search={{
                value: search,
                onChange: (value) => {
                  setSearch(value);
                  toFirstPage();
                },
                placeholder: "Number, item, remark…",
                label: "Search indents by number, item, person or remark",
              }}
              activeCount={filterCount}
              onClear={clearFilters}
              summary={
                isReloading
                  ? "Updating…"
                  : `${filtered.length.toLocaleString("en-IN")} of ${indents.length.toLocaleString("en-IN")} indents`
              }
              actions={
                <WorkbookExportButton
                  filename={`indents-${projectName || "project"}`}
                  disabled={!filtered.length}
                  size="default"
                  build={() => [
                    { name: "Indents", columns: INDENT_COLUMNS, rows: indentExportRows(filtered) },
                    { name: "Items", columns: LINE_COLUMNS, rows: indentLineExportRows(filtered) },
                  ]}
                />
              }
            >
              <Select
                value={requester || EVERYBODY}
                onValueChange={(value) => {
                  setRequester(value === EVERYBODY ? "" : value);
                  toFirstPage();
                }}
              >
                <SelectTrigger aria-label="Raised by" className={FILTER_SELECT}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={EVERYBODY}>Raised by anybody</SelectItem>
                  {requesters.map((person) => (
                    <SelectItem key={person.key} value={person.key}>
                      {person.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FilterDates
                what="Indent date"
                from={dateFrom}
                to={dateTo}
                onFrom={(value) => {
                  setDateFrom(value);
                  toFirstPage();
                }}
                onTo={(value) => {
                  setDateTo(value);
                  toFirstPage();
                }}
              />
              <Select
                value={sort}
                onValueChange={(value) => {
                  setSort(value as IndentSort);
                  toFirstPage();
                }}
              >
                <SelectTrigger aria-label="Sort by" className={FILTER_SELECT}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {INDENT_SORTS.map((option) => (
                    <SelectItem key={option.key} value={option.key}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FilterBar>

            <PmDataList
              dense
              className={ROW_DETAILS_FRAME}
              rows={paging.rows}
              columns={columns}
              onRowClick={(indent) => toggle(indent.id)}
              expandedIds={expandedIds}
              renderExpanded={(indent) => (
                <IndentDetails
                  indent={indent}
                  users={users}
                  now={loadedAt}
                  onCancel={canDelete ? () => askToCancel(indent) : undefined}
                />
              )}
              empty={
                !indents.length ? (
                  <PmEmptyState
                    icon={ListChecks}
                    title="No indents yet"
                    description="Raise the first one for the materials the site needs."
                    action={canAdd ? newIndentButton : undefined}
                  />
                ) : isFiltered ? (
                  <PmEmptyState
                    icon={ListChecks}
                    title="No indents match these filters"
                    description="Change or clear the search and filters to see more."
                    action={
                      <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                        Clear filters
                      </Button>
                    }
                  />
                ) : (
                  <PmEmptyState
                    icon={ListChecks}
                    title={
                      view === INDENT_MINE_VIEW
                        ? "Nothing is waiting for you"
                        : `No ${view.toLowerCase()} indents`
                    }
                    description={
                      view === INDENT_MINE_VIEW
                        ? "Indents sent to you for approval are listed here."
                        : "The register has indents with another status."
                    }
                    action={
                      <Button type="button" variant="outline" size="sm" onClick={() => setView("all")}>
                        Show all indents
                      </Button>
                    }
                  />
                )
              }
              foot={
                <div className="px-3 py-2 sm:border-t sm:px-4">
                  <Pager {...paging.pager} />
                </div>
              }
            />
          </>
        )}
      </PmContent>

      <ConfirmDialog
        open={deleting?.isOpen ?? false}
        onOpenChange={(isOpen) => setDeleting((current) => (current ? { ...current, isOpen } : null))}
        title={`Delete ${deleting?.indent.indentNumber ?? "this draft"}?`}
        description={
          deleting
            ? `This draft and its ${
                deleting.indent.items.length === 1 ? "item" : `${deleting.indent.items.length} items`
              } will be removed for good.${
                indentReservesQuantity(deleting.indent) ? " The BOQ quantity it holds becomes free again." : ""
              }`
            : undefined
        }
        confirmLabel="Delete draft"
        cancelLabel="Keep it"
        destructive
        onConfirm={remove}
      />

      {cancelling ? (
        <CancelIndentDialog
          key={cancelling.id}
          projectId={projectId}
          projectName={projectName}
          mappingId={mappingId}
          indent={cancelling.indent}
          onDone={reload}
        />
      ) : null}
    </PmShell>
  );
}
