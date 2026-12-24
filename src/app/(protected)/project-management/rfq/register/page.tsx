"use client";

/**
 * Every RFQ of the project: find it, see who has answered and what has been awarded, open its
 * items, print the enquiry, or take the list to Excel.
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
  Archive,
  Ban,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  FilePlus2,
  FileSearch,
  ListChecks,
  MoreHorizontal,
  PieChart,
  Plus,
  Printer,
  Send,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { FilterDates } from "@/components/indent/filter-dates";
import { RegisterSkeleton } from "@/components/indent/register-skeleton";
import { ACTIONS_COLUMN, CELL_LINK, FILTER_SELECT, ROW_DETAILS_FRAME } from "@/components/indent/table-parts";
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
import { CloseRfqDialog } from "@/components/rfq/close-rfq-dialog";
import { countQuotes, loadRfqs } from "@/components/rfq/load-rfqs";
import { RFQ_GRADIENT, RfqAccessDenied, RfqProjectNotFound } from "@/components/rfq/rfq-page-shell";
import { RfqRowDetails } from "@/components/rfq/rfq-row-details";
import { useQuoteCounts } from "@/components/rfq/use-quote-counts";
import { useProjectManagementRfqContext } from "@/components/rfq/use-rfq-host-context";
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
import { canCloseRfq, wentToVendors } from "@/lib/project-management-rfq-closing";
import { deleteDraftRfq } from "@/lib/project-management-rfq-entries";
import {
  RFQ_OVERDUE_VIEW,
  RFQ_SORTS,
  awardedItems,
  awardedValue,
  filterRfqs,
  invitedVendors,
  isQuoteOverdue,
  matchesRfqView,
  rfqExportRows,
  rfqLineExportRows,
  sortRfqs,
  type RfqRecord,
  type RfqSort,
} from "@/lib/project-management-rfq-register";
import { RFQ_ACTIVITY_MODULE, RFQ_PERMISSION_RESOURCE } from "@/lib/project-management-rfq-workflow";
import { failureMessage } from "@/lib/project-management-supply-messages";
import { formatRupees } from "@/lib/project-management-supply-money";
import type { ExcelColumn } from "@/lib/report-excel";
import { RFQ_STATUSES, type RfqStatus } from "@/lib/rfq";

const STATUS_ICONS: Record<RfqStatus, LucideIcon> = {
  Draft: FilePlus2,
  Sent: Send,
  "Partially Awarded": PieChart,
  Awarded: ClipboardCheck,
  Closed: Archive,
  Cancelled: Ban,
};

const VIEWS = new Set<string>(["all", RFQ_OVERDUE_VIEW, ...RFQ_STATUSES]);

/** A Radix Select cannot hold an empty value. */
const EVERY_VENDOR = "every-vendor";

const RFQ_COLUMNS: ExcelColumn[] = [
  { header: "RFQ No.", key: "rfqNumber", width: 24 },
  { header: "RFQ Date", key: "rfqDate", width: 14, numFmt: "dd-mmm-yyyy" },
  { header: "Quotes Due", key: "dueDate", width: 14, numFmt: "dd-mmm-yyyy" },
  { header: "Status", key: "status", width: 18 },
  { header: "Items", key: "itemCount", width: 8 },
  { header: "Vendors Asked", key: "vendorCount", width: 14 },
  { header: "Quotes In", key: "quoteCount", width: 11 },
  { header: "Vendors", key: "vendors", width: 50 },
  { header: "Items Awarded", key: "awardedCount", width: 14 },
  { header: "Awarded Value (Rs)", key: "awardedValue", width: 18, numFmt: "#,##0.00" },
  { header: "Award Route", key: "awardRoute", width: 14 },
  { header: "Raised By", key: "raisedBy", width: 24 },
  { header: "Remarks", key: "remarks", width: 40 },
  { header: "Closed On", key: "closedOn", width: 14, numFmt: "dd-mmm-yyyy" },
  { header: "Closed By", key: "closedBy", width: 24 },
  { header: "Reason for Closing", key: "closedReason", width: 40 },
];

const LINE_COLUMNS: ExcelColumn[] = [
  { header: "RFQ No.", key: "rfqNumber", width: 24 },
  { header: "RFQ Date", key: "rfqDate", width: 14, numFmt: "dd-mmm-yyyy" },
  { header: "Status", key: "status", width: 18 },
  { header: "BOQ SL No", key: "boqSlNo", width: 14 },
  { header: "Description", key: "description", width: 60 },
  { header: "Unit", key: "unit", width: 10 },
  { header: "Quantity", key: "qty", width: 12 },
  { header: "Indent No.", key: "indentNumber", width: 24 },
  { header: "Awarded To", key: "awardedTo", width: 30 },
  { header: "Awarded Rate (Rs)", key: "awardedRate", width: 16, numFmt: "#,##0.00" },
  { header: "Awarded Value (Rs)", key: "awardedAmount", width: 18, numFmt: "#,##0.00" },
];

/** A heading on two lines over short figures, so that every column fits beside the pinned actions. */
const WRAPPED_HEAD = "whitespace-normal leading-tight";

const NO_RFQS: RfqRecord[] = [];
/** Counted together for an export, so a long register does not open hundreds of connections at once. */
const COUNTED_AT_ONCE = 20;

export default function RfqRegisterPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  // A fresh register for each project: the filters and open rows of one mean nothing in another.
  return <RfqRegister key={mappingId} mappingId={mappingId} />;
}

function RfqRegister({ mappingId }: { mappingId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const { user } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { context, notFound, failed, retry, projectName } = useProjectManagementRfqContext(mappingId);
  const back = useBackNavigation(context.rfqHref(), { fallbackLabel: "Back to RFQ" });

  const canView = can("View", RFQ_PERMISSION_RESOURCE);
  const canAdd = can("Add", RFQ_PERMISSION_RESOURCE);
  const canDelete = can("Delete", RFQ_PERMISSION_RESOURCE);
  const canClose = canDelete || can("Award", RFQ_PERMISSION_RESOURCE);
  const projectId = context.globalProjectId;

  const { data, error, isReloading, reload } = useProjectData(!isAuthLoading && canView ? projectId : "", async () => ({
    rfqs: await loadRfqs(projectId),
    /** The day it was read, for telling which RFQs are past their date. */
    today: todayIso(),
  }));
  const rfqs = data?.rfqs ?? NO_RFQS;
  const today = data?.today ?? "";

  const [search, setSearch] = useState("");
  const [vendorId, setVendorId] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sort, setSort] = useState<RfqSort>("newest");
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());
  /** The draft the delete question is about; kept while the dialog closes, so its words do not change. */
  const [deleting, setDeleting] = useState<{ rfq: RfqRecord; isOpen: boolean } | null>(null);
  /** The RFQ asked to be closed; the number makes each time a new dialog. */
  const [closing, setClosing] = useState<{ id: number; rfq: RfqRecord } | null>(null);

  const requestedView = searchParams?.get("view") ?? "all";
  const view = VIEWS.has(requestedView) ? requestedView : "all";
  const setView = (value: string) => {
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    if (value === "all") params.delete("view");
    else params.set("view", value);
    // Path from the same helper every other link here uses, so it cannot drift from the route.
    const path = context.rfqHref("register").split("?")[0];
    const parameters = params.toString();
    router.replace(parameters ? `${path}?${parameters}` : path);
  };

  const counts = useMemo(() => {
    const byView = new Map<string, number>();
    const add = (key: string) => byView.set(key, (byView.get(key) ?? 0) + 1);
    for (const rfq of rfqs) {
      add(rfq.status);
      if (matchesRfqView(rfq, RFQ_OVERDUE_VIEW, today)) add(RFQ_OVERDUE_VIEW);
    }
    return byView;
  }, [rfqs, today]);
  const vendors = useMemo(() => invitedVendors(rfqs), [rfqs]);

  const filtered = useMemo(
    () => sortRfqs(filterRfqs(rfqs, { view, search, vendorId, dateFrom, dateTo }, today), sort),
    [rfqs, view, search, vendorId, dateFrom, dateTo, today, sort],
  );
  const paging = usePaging(filtered);
  const toFirstPage = () => paging.pager.onPage(1);
  const quoteCounts = useQuoteCounts(
    projectId,
    paging.rows.map((rfq) => rfq.id),
  );

  const figures = useMemo(() => {
    const sent = filtered.filter(wentToVendors);
    return {
      waiting: filtered.filter((rfq) => rfq.status === "Sent").length,
      overdue: filtered.filter((rfq) => isQuoteOverdue(rfq, today)).length,
      invitations: sent.reduce((sum, rfq) => sum + rfq.vendorIds.length, 0),
      vendors: new Set(sent.flatMap((rfq) => rfq.vendorIds)).size,
      items: filtered.reduce((sum, rfq) => sum + rfq.items.length, 0),
      awardedItems: filtered.reduce((sum, rfq) => sum + awardedItems(rfq).length, 0),
      awardedValue: filtered.reduce((sum, rfq) => sum + awardedValue(rfq), 0),
    };
  }, [filtered, today]);

  const filterCount = [vendorId, dateFrom, dateTo].filter(Boolean).length;
  const isFiltered = filterCount > 0 || search.trim() !== "";
  const clearFilters = () => {
    setSearch("");
    setVendorId("");
    setDateFrom("");
    setDateTo("");
    toFirstPage();
  };

  const toggle = (rfqId: string) =>
    setExpandedIds((current) => {
      const next = new Set(current);
      if (!next.delete(rfqId)) next.add(rfqId);
      return next;
    });

  /** The whole filtered list: RFQs not looked at yet have their quotes counted first. */
  const buildExport = async () => {
    const known = new Map<string, number>();
    const missing: string[] = [];
    for (const { id } of filtered) {
      const count = quoteCounts.get(id);
      if (typeof count === "number") known.set(id, count);
      else missing.push(id);
    }
    for (let from = 0; from < missing.length; from += COUNTED_AT_ONCE) {
      await Promise.all(
        missing.slice(from, from + COUNTED_AT_ONCE).map(async (id) => {
          const count = await countQuotes(projectId, id);
          if (count !== null) known.set(id, count);
        }),
      );
    }
    return [
      { name: "RFQs", columns: RFQ_COLUMNS, rows: rfqExportRows(filtered, known) },
      { name: "Items", columns: LINE_COLUMNS, rows: rfqLineExportRows(filtered) },
    ];
  };

  const askToClose = (rfq: RfqRecord) => setClosing((current) => ({ id: (current?.id ?? 0) + 1, rfq }));

  const remove = async () => {
    if (!deleting) return;
    const { rfq } = deleting;
    try {
      await deleteDraftRfq(projectId, rfq.id);
    } catch (deleteError) {
      console.error("Failed to delete the RFQ:", deleteError);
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
        module: RFQ_ACTIVITY_MODULE,
        action: "Delete Draft RFQ",
        recordId: rfq.id,
        recordRef: rfq.rfqNumber,
        details: { rfqNumber: rfq.rfqNumber, project: projectName },
      });
    }
    toast({ title: "Draft deleted", description: `${rfq.rfqNumber} has been removed.` });
    reload();
  };

  const columns: PmListColumn<RfqRecord>[] = [
    {
      header: "Items",
      className: "w-14 px-2",
      // On a phone the card's own "Show items" button does this.
      mobile: "omit",
      cell: (rfq) => {
        const isOpen = expandedIds.has(rfq.id);
        const Chevron = isOpen ? ChevronDown : ChevronRight;
        return (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-1 px-1 tabular-nums"
            aria-expanded={isOpen}
            aria-label={`${isOpen ? "Hide" : "Show"} the items of ${rfq.rfqNumber}, ${rfq.items.length} in all`}
            onClick={(event) => {
              event.stopPropagation();
              toggle(rfq.id);
            }}
          >
            <Chevron className="h-4 w-4" aria-hidden="true" />
            {rfq.items.length}
          </Button>
        );
      },
    },
    {
      header: "RFQ No.",
      mobile: "title",
      className: "whitespace-nowrap px-2",
      cell: (rfq) => (
        <Link
          href={context.rfqHref(rfq.id)}
          className={`${CELL_LINK} font-medium`}
          onClick={(event) => event.stopPropagation()}
        >
          {rfq.rfqNumber}
        </Link>
      ),
    },
    { header: "RFQ date", className: "whitespace-nowrap px-2", cell: (rfq) => formatIsoDate(rfq.rfqDate) },
    {
      header: "Status",
      mobile: "aside",
      className: "px-2",
      cell: (rfq) => <StatusBadge status={rfq.status} tone={pmStatusTone(rfq.status)} />,
    },
    {
      header: "Quotes due",
      className: "whitespace-nowrap px-2",
      cell: (rfq) =>
        isQuoteOverdue(rfq, today) ? (
          <span
            className="inline-flex items-center gap-1 font-medium text-rose-700"
            title="The date for quotes has passed and nothing is awarded yet"
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="sr-only">Date has passed:</span>
            {formatIsoDate(rfq.dueDate)}
          </span>
        ) : (
          formatIsoDate(rfq.dueDate)
        ),
    },
    {
      header: "Vendors",
      align: "right",
      className: "whitespace-nowrap px-2 tabular-nums",
      headClassName: `w-16 ${WRAPPED_HEAD}`,
      cell: (rfq) => (
        <span title={rfq.vendorNames.join(", ") || undefined}>{rfq.vendorIds.length.toLocaleString("en-IN")}</span>
      ),
    },
    {
      header: "Quotes in",
      align: "right",
      className: "whitespace-nowrap px-2 tabular-nums",
      headClassName: `w-16 ${WRAPPED_HEAD}`,
      cell: (rfq) => {
        const count = quoteCounts.get(rfq.id);
        if (count === undefined) return <span className="text-muted-foreground" aria-label="Counting">…</span>;
        if (count === null) return <span className="text-muted-foreground">Not counted</span>;
        return count.toLocaleString("en-IN");
      },
    },
    {
      header: "Items awarded",
      align: "right",
      className: "whitespace-nowrap px-2 tabular-nums",
      headClassName: `w-20 ${WRAPPED_HEAD}`,
      cell: (rfq) => `${awardedItems(rfq).length} of ${rfq.items.length}`,
    },
    {
      header: "Awarded value",
      align: "right",
      className: "whitespace-nowrap px-2 tabular-nums",
      headClassName: `w-24 ${WRAPPED_HEAD}`,
      cell: (rfq) => {
        const value = awardedValue(rfq);
        return value ? <span className="font-medium">{formatRupees(value)}</span> : "—";
      },
    },
    {
      header: "Raised by",
      className: "hidden px-2 min-[1700px]:table-cell",
      cell: (rfq) => (
        <span className="block max-w-[10rem] truncate" title={rfq.createdByName || undefined}>
          {rfq.createdByName || "—"}
        </span>
      ),
    },
    {
      header: "Award route",
      className: "hidden whitespace-nowrap px-2 min-[1700px]:table-cell",
      cell: (rfq) =>
        rfq.workflowEnrolled ? (
          "With approval"
        ) : (
          <span title="Raised before awards went through approval: an award here orders at once">Direct</span>
        ),
    },
    {
      header: "Actions",
      className: `${ACTIONS_COLUMN} px-2`,
      mobile: "footer",
      cell: (rfq) => {
        const isOpen = expandedIds.has(rfq.id);
        const mayClose = canClose && canCloseRfq(rfq);
        const mayDelete = canDelete && rfq.status === "Draft";
        const iconButton = "max-sm:min-h-11 max-sm:flex-1 sm:h-8 sm:w-8 sm:p-0";
        const iconLabel = "ml-1.5 sm:sr-only";
        return (
          <div
            className="flex w-full flex-wrap justify-end gap-2 sm:w-auto sm:flex-nowrap sm:gap-1"
            onClick={(event) => event.stopPropagation()}
          >
            <Button asChild variant="outline" size="sm" className="max-sm:min-h-11 max-sm:flex-1 sm:h-8">
              <Link href={context.rfqHref(rfq.id)} title={`Open ${rfq.rfqNumber}: quotes, comparison and award`}>
                Open
              </Link>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="sm:hidden"
              aria-expanded={isOpen}
              onClick={() => toggle(rfq.id)}
            >
              {isOpen ? "Hide items" : `Show items (${rfq.items.length})`}
            </Button>
            <Button asChild variant="ghost" size="sm" className={iconButton}>
              <Link
                href={context.rfqHref(`${rfq.id}/print`)}
                target="_blank"
                title={`Print the enquiry of ${rfq.rfqNumber}`}
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                <span className={iconLabel}>Print</span>
              </Link>
            </Button>
            {mayClose || mayDelete ? (
              // Not modal: its choices open dialogs, which must not find the page still switched off.
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={iconButton}
                    title={`More for ${rfq.rfqNumber}`}
                  >
                    <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                    <span className={iconLabel}>More</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="[&>[role=menuitem]]:min-h-10">
                  {mayClose ? (
                    <DropdownMenuItem className="text-rose-700" onSelect={() => askToClose(rfq)}>
                      <Ban className="mr-2 h-4 w-4" aria-hidden="true" />
                      Close RFQ
                    </DropdownMenuItem>
                  ) : null}
                  {mayDelete ? (
                    <DropdownMenuItem className="text-rose-700" onSelect={() => setDeleting({ rfq, isOpen: true })}>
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
    return <RfqAccessDenied title="RFQ register" description="You do not have permission to view RFQs. Ask an administrator to give you access." />;
  }
  if (notFound && !failed) {
    return <RfqProjectNotFound description="Choose a project to see its RFQs." href="/project-management" />;
  }

  const newRfqButton = (
    <Button size="sm" asChild>
      <Link href={context.rfqHref("new")}>
        <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> New RFQ
      </Link>
    </Button>
  );

  return (
    <PmShell
      sidebar={
        data ? (
          <PmSidebar
            title="RFQ register"
            subtitle={projectName}
            icon={ListChecks}
            gradient={RFQ_GRADIENT}
            activeValue={view}
            onChange={setView}
            groups={[
              {
                label: "Status",
                views: [
                  { value: "all", label: "All RFQs", icon: ListChecks, color: "text-slate-600", bg: "bg-slate-100", count: rfqs.length },
                  { value: RFQ_OVERDUE_VIEW, label: "Quotes overdue", icon: CalendarClock, color: "text-rose-600", bg: "bg-rose-100", count: counts.get(RFQ_OVERDUE_VIEW) ?? 0 },
                  ...RFQ_STATUSES.map((status, index) => ({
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
        title="RFQ register"
        icon={ListChecks}
        breadcrumbs={[
          { label: projectName || "Project", href: `/project-management?project=${encodeURIComponent(mappingId)}` },
          { label: "RFQ", href: context.rfqHref() },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={canAdd ? newRfqButton : undefined}
      />

      <PmContent className="space-y-4">
        {failed || error ? (
          <PmLoadError
            message={`The RFQs could not be ${data ? "refreshed" : "loaded"}. ${error || "Check the internet and try again."}`}
            onRetry={failed ? retry : reload}
            retrying={isReloading}
          />
        ) : null}

        {!data ? (
          failed || error ? null : <RegisterSkeleton />
        ) : (
          <>
            <DprStatStrip label="RFQ figures">
              <DprStat
                label="RFQs"
                value={filtered.length.toLocaleString("en-IN")}
                detail={
                  filtered.length === rfqs.length
                    ? "in this register"
                    : `of ${rfqs.length.toLocaleString("en-IN")} in this register`
                }
                accent="#7c3aed"
              />
              <DprStat
                label="Waiting for quotes"
                value={figures.waiting.toLocaleString("en-IN")}
                detail={
                  figures.overdue ? (
                    <span className="font-medium text-rose-700">{figures.overdue} past the date</span>
                  ) : (
                    "none past the date"
                  )
                }
                accent="#d97706"
              />
              <DprStat
                label="Vendors asked"
                value={figures.vendors.toLocaleString("en-IN")}
                detail={`${figures.invitations.toLocaleString("en-IN")} enquiries in all`}
                accent="#0284c7"
              />
              <DprStat
                label="Awarded"
                value={formatRupees(figures.awardedValue)}
                detail={`${figures.awardedItems.toLocaleString("en-IN")} of ${figures.items.toLocaleString("en-IN")} items`}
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
                placeholder: "Number, vendor, item…",
                label: "Search RFQs by number, vendor, item, indent, person or remark",
              }}
              activeCount={filterCount}
              onClear={clearFilters}
              summary={
                isReloading
                  ? "Updating…"
                  : `${filtered.length.toLocaleString("en-IN")} of ${rfqs.length.toLocaleString("en-IN")} RFQs`
              }
              actions={
                <WorkbookExportButton
                  filename={`rfqs-${projectName || "project"}`}
                  disabled={!filtered.length}
                  size="default"
                  build={buildExport}
                />
              }
            >
              <Select
                value={vendorId || EVERY_VENDOR}
                onValueChange={(value) => {
                  setVendorId(value === EVERY_VENDOR ? "" : value);
                  toFirstPage();
                }}
              >
                <SelectTrigger aria-label="Vendor" className={FILTER_SELECT}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={EVERY_VENDOR}>Every vendor</SelectItem>
                  {vendors.map((vendor) => (
                    <SelectItem key={vendor.id} value={vendor.id}>
                      {vendor.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FilterDates
                what="RFQ date"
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
                  setSort(value as RfqSort);
                  toFirstPage();
                }}
              >
                <SelectTrigger aria-label="Sort by" className={FILTER_SELECT}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RFQ_SORTS.map((option) => (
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
              onRowClick={(rfq) => toggle(rfq.id)}
              expandedIds={expandedIds}
              renderExpanded={(rfq) => (
                <RfqRowDetails rfq={rfq} onClose={canClose ? () => askToClose(rfq) : undefined} />
              )}
              empty={
                !rfqs.length ? (
                  <PmEmptyState
                    icon={FileSearch}
                    title="No RFQs yet"
                    description="Choose the items of an indent and the vendors who should quote for them."
                    action={canAdd ? newRfqButton : undefined}
                  />
                ) : isFiltered ? (
                  <PmEmptyState
                    icon={FileSearch}
                    title="No RFQs match these filters"
                    description="Change or clear the search and filters to see more."
                    action={
                      <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                        Clear filters
                      </Button>
                    }
                  />
                ) : (
                  <PmEmptyState
                    icon={FileSearch}
                    title={view === RFQ_OVERDUE_VIEW ? "No quotes are overdue" : `No ${view.toLowerCase()} RFQs`}
                    description={
                      view === RFQ_OVERDUE_VIEW
                        ? "RFQs still waiting for quotes after their date are listed here."
                        : "The register has RFQs with another status."
                    }
                    action={
                      <Button type="button" variant="outline" size="sm" onClick={() => setView("all")}>
                        Show all RFQs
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
        title={`Delete ${deleting?.rfq.rfqNumber ?? "this draft"}?`}
        description={
          deleting
            ? `This draft${
                deleting.rfq.vendorIds.length ? " and any quote already entered on it" : ""
              } will be removed for good. Its indent items can be put on another RFQ.`
            : undefined
        }
        confirmLabel="Delete draft"
        cancelLabel="Keep it"
        destructive
        onConfirm={remove}
      />
      {closing ? (
        <CloseRfqDialog
          key={closing.id}
          projectId={projectId}
          projectName={projectName}
          rfq={closing.rfq}
          rfqHref={context.rfqHref}
          onDone={reload}
        />
      ) : null}
    </PmShell>
  );
}
