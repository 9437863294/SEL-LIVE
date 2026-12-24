"use client";

/**
 * Supply reports: the chain from purchase order to client acceptance, measured from end to end. Where
 * value is stuck and for how long, which step takes the most time, how each vendor delivers, and what
 * needs chasing.
 *
 * What a report says is worked out in `project-management-supply-report.ts`; this page holds the
 * filters and puts what they leave on the screen, on paper and in the Excel file alike. The registers
 * are read as the Supply hub reads them, so the two cannot disagree.
 */

import { useMemo } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  BarChart3,
  Building2,
  CheckCircle2,
  Hourglass,
  Layers,
  Printer,
  RefreshCw,
  ShoppingCart,
  Table2,
  Timer,
  X,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useCompanyProfile } from "@/hooks/use-company-profile";
import { useToast } from "@/hooks/use-toast";
import { todayIso } from "@/lib/iso-date";
import { openPrintWindow } from "@/lib/open-print-window";
import type { PrintMeta } from "@/lib/print-table-report";
import { plural, stampText } from "@/lib/project-management-mc-register";
import { formatMoney, shortMoney } from "@/lib/project-management-po-register";
import type { SupplyChainLine } from "@/lib/project-management-supply-analytics";
import { unreadRegisterNames, type SupplyFigure } from "@/lib/project-management-supply-chain-lines";
import { loadSupplyOverview } from "@/lib/project-management-supply-lines";
import {
  NO_SUPPLY_FILTERS,
  SUPPLY_LINE_SORTS,
  SUPPLY_REPORTS,
  buildSupplyReport,
  filterSupplyLines,
  parseSupplyReport,
  sortSupplyLines,
  supplyFilterText,
  supplyFlags,
  supplyLinesAbout,
  supplyReportAsked,
  supplyReportFigures,
  supplyReportFindings,
  supplyReportNote,
  supplyReportOptions,
  supplyReportPrint,
  supplyReportQuery,
  supplyReportSheets,
  supplyReportStats,
  type SupplyLineSort,
  type SupplyReportFigures,
  type SupplyReportFilters,
  type SupplyReportAsked,
  type SupplyReportKey,
  type SupplyReportRow,
} from "@/lib/project-management-supply-report";
import { PO_PERMISSION_RESOURCE } from "@/lib/purchase-orders";
import { formatQuantity } from "@/lib/quantity-format";
import { FilterDates } from "@/components/indent/filter-dates";
import { WorkbookExportButton } from "@/components/indent/workbook-export-button";
import {
  DprFindingsList,
  DprStat,
  DprStatStrip,
} from "@/components/project-management/dpr/reports-parts";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import {
  PmDataList,
  PmEmptyState,
  PmSectionHead,
} from "@/components/project-management/pm-shell";
import {
  SUPPLY_SELECT,
  SupplyAsOf,
  SupplyListSkeleton,
  SupplyOptionFilter,
  hrefWith,
  supplyGate,
  useAskedList,
  useSupplyProject,
  useSupplyRead,
} from "@/components/project-management/supply-document-shared";
import { SupplyReportList } from "@/components/project-management/supply-report-table";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

const REPORT_ICON: Record<SupplyReportKey, LucideIcon> = {
  pipeline: Layers,
  stuck: Hourglass,
  cycle: Timer,
  vendors: Building2,
  exceptions: AlertTriangle,
  lines: Table2,
};

const NO_LINES: SupplyChainLine[] = [];
const NOTHING_UNREAD: ReadonlySet<SupplyFigure> = new Set();
const COULD_NOT_BE_READ = "could not be read";
/** Pages are worth offering once a list outgrows the shortest of them. */
const SHORTEST_PAGE = 25;

/** Every report counts the lines of the orders, so without those there is nothing to show. */
async function readOrderLines({ globalProjectId }: { globalProjectId: string }) {
  const overview = await loadSupplyOverview(globalProjectId);
  if (overview.unread.has("ordered")) throw new Error("The purchase orders could not be read.");
  return overview;
}

export default function SupplyReportsPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  // Another project starts with no filters.
  return <ReportsScreen key={mappingId} mappingId={mappingId} />;
}

function ReportsScreen({ mappingId }: { mappingId: string }) {
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const { user } = useAuth();
  const { profile } = useCompanyProfile();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  // Order lines with their vendors and rates, for whoever may see the purchase orders.
  const canView = can("View", PO_PERMISSION_RESOURCE);

  const project = useSupplyProject(mappingId);
  const { projectName } = project;
  const registers = useSupplyRead(project, !isAuthLoading && canView, readOrderLines);
  const lines = registers.data?.lines ?? NO_LINES;
  const unread = registers.data?.unread ?? NOTHING_UNREAD;
  const today = todayIso();

  const { view, filters, sort, ...list } = useAskedList(
    () => supplyReportAsked(searchParams ?? new URLSearchParams()),
    supplyReportQuery,
  );
  const isLines = view === "lines";

  const flags = useMemo(() => supplyFlags({ lines, unread, today }), [lines, unread, today]);
  const options = useMemo(() => supplyReportOptions({ lines, unread }, flags), [lines, unread, flags]);
  const matching = useMemo(() => filterSupplyLines(lines, filters), [lines, filters]);
  const criticalCount = useMemo(
    () =>
      supplyFlags({ lines: matching, unread, today }).filter((flag) => flag.severity === "critical")
        .length,
    [matching, unread, today],
  );
  /** The order lines everything below is about: the figures, the table, the printed page and the file. */
  const shown = useMemo(
    () =>
      isLines ? sortSupplyLines(supplyLinesAbout(matching, filters.about, flags), sort) : matching,
    [isLines, matching, filters.about, flags, sort],
  );
  const input = useMemo(() => ({ lines: shown, unread, today }), [shown, unread, today]);
  const table = useMemo(() => buildSupplyReport(view, input), [view, input]);
  const paging = usePaging(table.rows);

  const ask = (patch: Partial<SupplyReportAsked>) => {
    list.ask(patch);
    paging.pager.onPage(1);
  };
  const setFilter = (patch: Partial<SupplyReportFilters>) => {
    list.setFilters(patch);
    paging.pager.onPage(1);
  };
  const clearFilters = () => ask({ filters: NO_SUPPLY_FILTERS });
  const showLines = (behind: NonNullable<SupplyReportRow["behind"]>) => {
    ask({ view: "lines", filters: { ...filters, about: "", ...behind } });
    window.scrollTo({ top: 0 });
  };

  /** Which lines to list is asked only of the list itself. */
  const inForce = isLines ? filters : { ...filters, about: "" };
  const activeFilters = [inForce.vendor, inForce.po, inForce.from, inForce.to, inForce.about].filter(
    Boolean,
  ).length;
  const note = supplyReportNote(view, shown);

  const gate = supplyGate({
    isAuthLoading,
    canView,
    project,
    permission: "see the supply reports",
    purpose: "see its supply reports",
    skeleton: <ReportsSkeleton />,
  });
  const hubHref = hrefWith("/project-management/supply", mappingId);
  const back = useBackNavigation(hubHref, { fallbackLabel: "Back to Supply" });

  /** What a printed page or a file is of, for whoever reads it without the screen. */
  const describe = (): PrintMeta[] => [
    { label: "Project", value: projectName || "Not named" },
    { label: "Figures as of", value: stampText(registers.loadedAt) },
    ...supplyFilterText(inForce, options),
    ...(unread.size ? [{ label: "Could not be read", value: unreadRegisterNames(unread) }] : []),
  ];
  const handlePrint = () => {
    const isOpen = openPrintWindow({
      title: table.label,
      subtitle: `Supply reports, ${profile.legalName}`,
      meta: describe(),
      ...supplyReportPrint(table),
      footNote: note,
      generatedOn: stampText(new Date()),
      generatedBy: user?.name,
    });
    if (!isOpen) {
      toast({
        title: "The print window was blocked",
        description: "Allow pop-ups for this site, then try again.",
        variant: "destructive",
      });
    }
  };

  return (
    <main className="min-h-[calc(100dvh-4rem)] p-4 sm:p-6">
      <PageHeader
        sticky
        title="Supply reports"
        icon={BarChart3}
        breadcrumbs={[
          { label: projectName || "Project", href: hrefWith("/project-management", mappingId) },
          { label: "Supply", href: hubHref },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          gate ? undefined : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={!shown.length || !table.rows.length}
                onClick={handlePrint}
              >
                <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
                Print
              </Button>
              <WorkbookExportButton
                filename={`Supply reports ${projectName} ${today}`}
                build={() => supplyReportSheets(view, input, describe())}
                disabled={!shown.length}
                size="default"
              />
            </>
          )
        }
      />

      <div className="min-w-0 space-y-4 pt-4">
        {gate}
        {/* The reports are tabs: the Supply pages keep no sidebar (the user, 2026-12-24). */}
        {!gate ? (
          <Tabs value={view} onValueChange={(value) => ask({ view: parseSupplyReport(value) })}>
            <TabsList aria-label="Supply reports">
              {SUPPLY_REPORTS.map(({ key, label }) => {
                const Icon = REPORT_ICON[key];
                return (
                  <TabsTrigger key={key} value={key}>
                    <Icon className="mr-1.5 h-4 w-4 max-sm:hidden" aria-hidden="true" />
                    {label}
                    {key === "exceptions" && criticalCount ? (
                      <span className="ml-1.5 rounded-full bg-rose-600 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white">
                        {criticalCount}
                      </span>
                    ) : null}
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </Tabs>
        ) : null}
        {!gate && (registers.failed || unread.size > 0) ? (
          <PmLoadError
            message={
              !registers.data
                ? "The supply reports could not be loaded. Check the internet, then try again."
                : registers.failed
                  ? "The figures could not be updated, so what you see may be out of date. Check the internet, then try again."
                  : `${unreadRegisterNames(unread)} could not be read, so the figures that need them show “—”.`
            }
            onRetry={registers.reload}
            retrying={registers.isRefreshing}
          />
        ) : null}
        {!gate && registers.isLoading ? <ReportsSkeleton /> : null}

        {!gate && registers.data && !lines.length ? (
          <PmStateCard
            icon={ShoppingCart}
            title={`No purchase order has been issued yet on ${projectName || "this project"}`}
            text="The reports fill in once an order is issued. Drafts and cancelled orders are not counted."
            action={
              <Button asChild variant="outline">
                <Link href={hrefWith("/project-management/purchase-orders", mappingId)}>
                  Open purchase orders
                </Link>
              </Button>
            }
          />
        ) : null}

        {!gate && lines.length ? (
          <>
            <Figures figures={supplyReportFigures(input)} unread={unread} />

            <div onBlur={list.keepInAddress}>
              <FilterBar
                search={{
                  value: filters.search,
                  onChange: (search) => setFilter({ search }),
                  placeholder: "Order, item, vendor…",
                  label: "Search order lines by order number, item, vendor or SL No",
                }}
                activeCount={activeFilters}
                onClear={clearFilters}
                summary={
                  <span className="flex flex-wrap items-center gap-x-2">
                    <span role="status">
                      {registers.isRefreshing
                        ? "Updating…"
                        : shown.length === lines.length
                          ? plural(lines.length, "order line")
                          : `${formatQuantity(shown.length)} of ${plural(lines.length, "order line")}`}
                    </span>
                    <SupplyAsOf at={registers.loadedAt} />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9"
                      aria-label="Refresh"
                      disabled={registers.isRefreshing}
                      onClick={registers.reload}
                    >
                      <RefreshCw
                        className={cn("h-4 w-4", registers.isRefreshing && "animate-spin")}
                        aria-hidden="true"
                      />
                    </Button>
                  </span>
                }
              >
                {isLines ? (
                  <SupplyOptionFilter
                    label="Which order lines"
                    everything="All order lines"
                    value={filters.about}
                    options={[
                      ...options.waiting.map(({ value, label }) => ({
                        value,
                        label: `Waiting at ${label}`,
                        group: "By step",
                      })),
                      ...options.flagged.map((flag) => ({ ...flag, group: "Needs attention" })),
                    ]}
                    onChange={(about) => setFilter({ about })}
                    atLeast={1}
                  />
                ) : null}
                <SupplyOptionFilter
                  label="Vendor"
                  everything="All vendors"
                  value={filters.vendor}
                  options={options.vendors}
                  onChange={(vendor) => setFilter({ vendor })}
                />
                <SupplyOptionFilter
                  label="Purchase order"
                  everything="All purchase orders"
                  value={filters.po}
                  options={options.purchaseOrders}
                  onChange={(po) => setFilter({ po })}
                />
                <FilterDates
                  what="Purchase order date"
                  from={filters.from}
                  to={filters.to}
                  onFrom={(from) => setFilter({ from })}
                  onTo={(to) => setFilter({ to })}
                />
                {isLines ? (
                  <Select value={sort} onValueChange={(value) => ask({ sort: value as SupplyLineSort })}>
                    <SelectTrigger aria-label="Sort by" className={SUPPLY_SELECT}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SUPPLY_LINE_SORTS.map(({ key, label }) => (
                        <SelectItem key={key} value={key}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : null}
              </FilterBar>
            </div>

            {shown.length ? (
              <>
                {view === "pipeline" && !unread.size ? (
                  <DprFindingsList
                    empty="Nothing is waiting at any step."
                    findings={supplyReportFindings(input).map(({ about, ...finding }) => ({
                      ...finding,
                      action: about ? (
                        <Button type="button" variant="outline" size="sm" onClick={() => showLines({ about })}>
                          Show lines
                        </Button>
                      ) : undefined,
                    }))}
                  />
                ) : null}
                <section aria-label={table.label}>
                  <PmSectionHead title={table.label} info={note} stats={supplyReportStats(table)} />
                  <SupplyReportList
                    table={table}
                    rows={paging.rows}
                    poHref={(poId) => hrefWith(`/project-management/purchase-orders/${poId}`, mappingId)}
                    onShowLines={showLines}
                    empty={
                      <PmEmptyState
                        icon={CheckCircle2}
                        title="Nothing needs attention"
                        description={
                          unread.size
                            ? "Nothing is flagged in what could be read."
                            : "No order is late, held up, short or open to an observation."
                        }
                      />
                    }
                  />
                </section>
                {table.rows.length > SHORTEST_PAGE ? <Pager {...paging.pager} /> : null}
              </>
            ) : (
              <PmDataList
                rows={[]}
                columns={[]}
                empty={
                  <PmEmptyState
                    title="No order line matches"
                    description="Nothing on order fits this search and these filters."
                    action={
                      <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                        <X className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        Clear filters
                      </Button>
                    }
                  />
                }
              />
            )}
          </>
        ) : null}
      </div>
    </main>
  );
}

/** An amount short enough for the strip, with the whole of it as the tooltip. */
const amount = (value: number | null) =>
  value === null ? "—" : <span title={formatMoney(value)}>{shortMoney(value)}</span>;

function Figures({ figures, unread }: { figures: SupplyReportFigures; unread: ReadonlySet<SupplyFigure> }) {
  const { acceptedPct, leadDays } = figures;
  const detail = (value: number | null, text: string) => (value === null ? COULD_NOT_BE_READ : text);
  return (
    <DprStatStrip label="Supply figures" columns={6}>
      <DprStat
        label="Ordered"
        value={amount(figures.orderedValue)}
        detail={`${plural(figures.lineCount, "line")}, ${plural(figures.vendorCount, "vendor")}`}
        accent="#7c3aed"
      />
      <DprStat
        label="Accepted by client"
        value={amount(figures.acceptedValue)}
        detail={detail(acceptedPct, `${acceptedPct}% of the ordered value`)}
        accent="#059669"
      />
      <DprStat
        label="Still open"
        value={amount(figures.openValue)}
        detail={detail(figures.openValue, "not accepted by the client yet")}
        accent="#64748b"
      />
      <DprStat
        label="Awaiting decision"
        value={amount(figures.awaitingValue)}
        detail={detail(figures.awaitingValue, "on documents still undecided")}
        accent="#d97706"
      />
      <DprStat
        label="Not accepted"
        value={amount(figures.notAcceptedValue)}
        detail={detail(figures.notAcceptedValue, "turned down at a step")}
        accent="#e11d48"
      />
      <DprStat
        label="PO to site"
        value={leadDays === null ? "—" : plural(leadDays, "day")}
        detail={
          unread.has("grn")
            ? COULD_NOT_BE_READ
            : leadDays === null
              ? "nothing received yet"
              : "usual time to the first receipt"
        }
        accent="#0284c7"
      />
    </DprStatStrip>
  );
}

/** The strip, the filters and the table, in the shape they come in. */
function ReportsSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-[12.5rem] w-full rounded-2xl sm:h-[8.5rem] 2xl:h-[4.25rem]" />
      <SupplyListSkeleton />
    </div>
  );
}
