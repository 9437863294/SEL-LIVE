"use client";

/**
 * Variation Orders — BOQ quantities asked to go beyond the surveyed tolerance.
 *
 * This sits under BOQ, not under Settings: approving one *changes a BOQ quantity*, which is work on
 * the register rather than configuration of it. The tolerance it is judged against is the setting
 * (Project Management › Settings › General). `/project-management/settings/variation-orders` is the
 * address this used to have and now only points here.
 *
 * The register is deliberately cross-project — one approver works every project's requests — so the
 * project is chosen inside the request dialog. `?project=` only pre-selects it there, and is what the
 * list starts with; what waits on other projects is said above it. Survey hands an
 * over-tolerance reading across with `?boqItemId=` and `?surveyedQty=` too, and only that opens the
 * dialog by itself: the sidebar's own link carries the project, and used to open it on every visit.
 */

import { useContext, useDeferredValue, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { GitPullRequestArrow, Plus, SearchX } from "lucide-react";
import { FIGURE_COLUMN, NAME_COLUMN } from "@/components/project-management/boq/boq-table-classes";
import { useTurnPage } from "@/components/project-management/boq/use-turn-page";
import { useVariationOrders } from "@/components/project-management/boq/use-variation-orders";
import { VariationDecisionDialog } from "@/components/project-management/boq/variation-decision-dialog";
import { VariationRequestDialog } from "@/components/project-management/boq/variation-request-dialog";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { PmAccessDenied, PmLoadError } from "@/components/project-management/pm-page-states";
import { PmDataList, PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { PINNED_COLUMN } from "@/components/project-management/register-tools";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { Pager } from "@/components/shared/pager";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { PmProjectScopeContext } from "@/hooks/pm-project-scope-context";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { boqIsoDate } from "@/lib/project-management-boq-register";
import {
  VARIATION_EXPORT_COLUMNS,
  filterVariations,
  formatVariationDate,
  formatVariationQuantity,
  pendingElsewhere,
  variationCounts,
  variationExportRow,
  variationExtra,
  variationFiltersFor,
  variationProjects,
  type VariationDraft,
  type VariationFilters,
} from "@/lib/project-management-boq-variation-register";
import { VARIATION_PERMISSION_RESOURCE, type BoqVariation } from "@/lib/project-management-variations";
import { cn } from "@/lib/utils";

const count = (value: number) => value.toLocaleString("en-IN");

/** Who, when and why: in the table where the window has room for them, always behind the row's button. */
const WHERE_THERE_IS_ROOM = "hidden whitespace-nowrap min-[1900px]:table-cell";

const STATUSES: ReadonlyArray<{ value: VariationFilters["status"]; label: string }> = [
  { value: "all", label: "Any status" },
  { value: "Pending", label: "Pending" },
  { value: "Approved", label: "Approved" },
  { value: "Rejected", label: "Rejected" },
];

function RegisterSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading variation orders">
      <Skeleton className="h-16 w-full rounded-2xl" />
      <div className="flex gap-2">
        <Skeleton className="h-10 flex-1 sm:w-64 sm:flex-none" />
        <Skeleton className="h-10 w-28 sm:w-40" />
      </div>
      <div className="space-y-2.5 sm:hidden">
        {[0, 1, 2].map((card) => (
          <Skeleton key={card} className="h-52 w-full rounded-xl" />
        ))}
      </div>
      <div className="hidden space-y-3 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:block">
        {[0, 1, 2, 3, 4, 5].map((line) => (
          <Skeleton key={line} className="h-7 w-full" />
        ))}
      </div>
    </div>
  );
}

function VariationRegister({
  register,
  openProject,
  onOpen,
}: {
  register: ReturnType<typeof useVariationOrders>;
  /** The company project the module is open at; its requests are what the list starts with. */
  openProject: { id: string; name: string } | null;
  onOpen: (variation: BoqVariation) => void;
}) {
  const { variations, may } = register;
  const start = variationFiltersFor(openProject?.id);
  const [filters, setFilters] = useState<VariationFilters>(start);
  // The box answers at once; the list follows.
  const applied = useDeferredValue(filters);
  const shown = useMemo(() => filterVariations(variations, applied), [variations, applied]);
  const counts = useMemo(() => variationCounts(shown), [shown]);
  const projects = useMemo(() => variationProjects(variations, openProject), [variations, openProject]);
  const isEveryProject = applied.project === "all";
  /** Before the search and the status: what the chosen project has in all. */
  const inAll = useMemo(
    () => filterVariations(variations, { ...variationFiltersFor(null), project: applied.project }).length,
    [variations, applied.project],
  );
  const waitingElsewhere = pendingElsewhere(variations, applied.project);
  const paging = usePaging(shown);
  const { listRef, turnPage } = useTurnPage(paging.pager.onPage);

  const change = (changes: Partial<VariationFilters>) => {
    setFilters((current) => ({ ...current, ...changes }));
    paging.pager.onPage(1);
  };
  const clear = () => change(start);
  const showEveryProject = () => change(variationFiltersFor(null));

  if (!variations.length) {
    return (
      <section className="rounded-2xl border border-border/60 bg-card shadow-sm">
        <PmEmptyState
          icon={GitPullRequestArrow}
          title="No variation orders yet"
          description="When a site needs more than the BOQ and its tolerance allow, ask for a variation. It is listed here until somebody decides."
        />
      </section>
    );
  }

  const columns: PmListColumn<BoqVariation>[] = [
    // One project's list has the same name on every row.
    ...(isEveryProject
      ? [
          {
            header: "Project",
            className: "min-w-32 max-w-40 min-[1900px]:max-w-52",
            cell: (row: BoqVariation) => (
              <span className="block truncate" title={row.projectManagementProjectName}>
                {row.projectManagementProjectName}
              </span>
            ),
          },
        ]
      : []),
    { header: "BOQ SL No", className: "whitespace-nowrap", cell: (row) => row.boqSlNo || "–" },
    {
      // Takes what the other columns leave.
      header: "Description",
      mobile: "title",
      className: NAME_COLUMN,
      cell: (row) => (
        <span className="block truncate" title={row.description}>
          {row.description || "No description"}
        </span>
      ),
    },
    {
      header: "Status",
      mobile: "aside",
      cell: (row) => <StatusBadge status={row.status} tone={pmStatusTone(row.status)} />,
    },
    {
      header: "BOQ quantity",
      align: "right",
      className: FIGURE_COLUMN,
      cell: (row) => formatVariationQuantity(row.boqQty),
    },
    {
      header: "Asked for",
      align: "right",
      className: cn(FIGURE_COLUMN, "font-medium"),
      cell: (row) => formatVariationQuantity(row.requestedQty),
    },
    {
      header: "Above BOQ",
      align: "right",
      className: FIGURE_COLUMN,
      cell: (row) => formatVariationQuantity(variationExtra(row)),
    },
    {
      header: "Variance %",
      align: "right",
      className: FIGURE_COLUMN,
      cell: (row) =>
        Number.isFinite(row.variancePct)
          ? `${row.variancePct > 0 ? "+" : ""}${row.variancePct.toLocaleString("en-IN")}`
          : "–",
    },
    {
      header: "Reason",
      className: cn(WHERE_THERE_IS_ROOM, "max-w-48"),
      cell: (row) => (
        <span className="block truncate" title={row.reason}>
          {row.reason || "–"}
        </span>
      ),
    },
    { header: "Asked by", className: WHERE_THERE_IS_ROOM, cell: (row) => row.requestedByName || "–" },
    {
      header: "Asked on",
      className: "hidden whitespace-nowrap 2xl:table-cell",
      cell: (row) => formatVariationDate(row.requestedOn) || "–",
    },
    { header: "Decided by", className: WHERE_THERE_IS_ROOM, cell: (row) => row.decidedByName || "–" },
    { header: "Decided on", className: WHERE_THERE_IS_ROOM, cell: (row) => formatVariationDate(row.decidedOn) || "–" },
    {
      header: "Open",
      align: "right",
      mobile: "footer",
      className: PINNED_COLUMN,
      cell: (row) => {
        const canDecide =
          row.status === "Pending" && (may("Approve", row.globalProjectId) || may("Reject", row.globalProjectId));
        return (
          <Button
            type="button"
            variant={canDecide ? "default" : "outline"}
            size="sm"
            className="sm:h-8 sm:w-[4.75rem] sm:px-0"
            aria-label={`${canDecide ? "Decide" : "Details of"} the variation on BOQ line ${row.boqSlNo}`}
            onClick={() => onOpen(row)}
          >
            {canDecide ? "Decide" : "Details"}
          </Button>
        );
      },
    },
  ];

  return (
    <>
      <DprStatStrip label="Figures of the requests listed" columns={4}>
        <DprStat
          label="Requests"
          value={count(shown.length)}
          detail={
            shown.length < inAll ? `of ${count(inAll)}` : isEveryProject ? "on every project" : "on this project"
          }
          accent="#7c3aed"
        />
        <DprStat
          label="Pending"
          value={count(counts.Pending)}
          detail="waiting for a decision"
          accent="#d97706"
          valueClassName={counts.Pending ? "text-amber-700" : undefined}
        />
        <DprStat label="Approved" value={count(counts.Approved)} detail="extra quantity allowed" accent="#059669" />
        <DprStat label="Rejected" value={count(counts.Rejected)} detail="BOQ left as it was" accent="#e11d48" />
      </DprStatStrip>

      {waitingElsewhere ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-sm text-amber-900">
          {waitingElsewhere === 1
            ? "1 request on another project is waiting for a decision."
            : `${count(waitingElsewhere)} requests on other projects are waiting for a decision.`}
          <Button
            type="button"
            variant="link"
            className="h-9 px-0 text-amber-900"
            onClick={() => change({ ...variationFiltersFor(null), status: "Pending" })}
          >
            Show them
          </Button>
        </p>
      ) : null}

      <FilterBar
        search={{
          value: filters.search,
          onChange: (search) => change({ search }),
          placeholder: "Search requests",
          label: "Search by project, serial, description, reason or person",
        }}
        activeCount={(filters.status === "all" ? 0 : 1) + (filters.project === start.project ? 0 : 1)}
        onClear={clear}
        summary={shown.length < inAll ? `${count(shown.length)} of ${count(inAll)} shown` : null}
        actions={
          <PmExportButton
            filename={`Variation orders ${boqIsoDate(new Date())}`}
            sheetName="Variation orders"
            disabled={!shown.length}
            build={() => ({ columns: VARIATION_EXPORT_COLUMNS, rows: shown.map(variationExportRow) })}
          />
        }
      >
        <Select value={filters.status} onValueChange={(status) => change({ status: status as VariationFilters["status"] })}>
          <SelectTrigger className="text-left" aria-label="Filter by status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUSES.map((status) => (
              <SelectItem key={status.value} value={status.value}>
                {status.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {projects.length > 1 ? (
          <Select value={filters.project} onValueChange={(project) => change({ project })}>
            <SelectTrigger className="text-left sm:max-w-[16rem]" aria-label="Filter by project">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any project</SelectItem>
              {projects.map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  {project.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </FilterBar>

      <div ref={listRef} className="scroll-mt-20 space-y-4">
        <PmDataList
          rows={paging.rows}
          columns={columns}
          dense
          maxHeightClassName="sm:max-h-[min(70dvh,44rem)]"
          empty={
            inAll ? (
              <PmEmptyState
                icon={SearchX}
                title="No request matches"
                description="No variation order matches the search and the filters."
                action={
                  <Button type="button" variant="outline" onClick={clear}>
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <PmEmptyState
                icon={GitPullRequestArrow}
                title="No variation orders on this project yet"
                description="When the site needs more than the BOQ and its tolerance allow, ask for a variation. It is listed here until somebody decides."
                action={
                  <Button type="button" variant="outline" onClick={showEveryProject}>
                    Show every project
                  </Button>
                }
              />
            )
          }
        />
        <Pager {...paging.pager} onPage={turnPage} />
      </div>
    </>
  );
}

export default function VariationOrdersPage() {
  const searchParams = useSearchParams();
  const linkedProject = searchParams?.get("project") ?? "";
  const linkedLine = searchParams?.get("boqItemId") ?? "";
  const linkedQuantity = searchParams?.get("surveyedQty") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = can("View", VARIATION_PERMISSION_RESOURCE);
  const canAdd = can("Add", VARIATION_PERMISSION_RESOURCE);
  const register = useVariationOrders({ enabled: !isAuthLoading && canView });
  const { projects, tolerancePct, may } = register;
  const scope = useContext(PmProjectScopeContext);
  const openId = scope?.globalProjectId ?? null;
  const openName = scope?.projectName ?? "";
  const openProject = useMemo(() => (openId ? { id: openId, name: openName } : null), [openId, openName]);

  /** What the request dialog opens with; null while it is closed. */
  const [start, setStart] = useState<Pick<VariationDraft, "mappingId" | "boqItemId" | "quantity"> | null>(
    linkedLine ? { mappingId: linkedProject, boqItemId: linkedLine, quantity: linkedQuantity } : null,
  );
  const [opened, setOpened] = useState<BoqVariation | null>(null);
  const isOpenTo = (mappingId: string) => projects?.some((project) => project.mappingId === mappingId) ?? false;

  const back = useBackNavigation(
    linkedProject ? `/project-management/boq?project=${encodeURIComponent(linkedProject)}` : "/project-management/boq",
    { fallbackLabel: "Back to BOQ" },
  );

  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Variation orders"
        icon={GitPullRequestArrow}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          canView && canAdd ? (
            <Button
              type="button"
              disabled={!projects?.length}
              onClick={() =>
                setStart({ mappingId: isOpenTo(linkedProject) ? linkedProject : "", boqItemId: "", quantity: "" })
              }
            >
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              Ask for a variation
            </Button>
          ) : undefined
        }
      />

      {isAuthLoading ? (
        <RegisterSkeleton />
      ) : !canView ? (
        <PmAccessDenied what="view variation orders" />
      ) : (
        <>
          {register.error ? (
            <PmLoadError
              message={register.hasLoaded ? `${register.error} What you see was read before that.` : register.error}
              onRetry={register.reload}
              retrying={register.isReloading}
            />
          ) : canAdd && register.hasLoaded && !projects ? (
            <PmLoadError
              message="The projects could not be read, so no new variation can be asked for just now."
              onRetry={register.reload}
              retrying={register.isReloading}
            />
          ) : null}
          {register.isLoading ? (
            <RegisterSkeleton />
          ) : register.hasLoaded ? (
            <VariationRegister
              key={openId ?? "every project"}
              register={register}
              openProject={openProject}
              onOpen={setOpened}
            />
          ) : null}
        </>
      )}

      {/* A link opens it only for somebody who may ask on that project: it gives nobody a right. */}
      {start && projects && canView && canAdd && (!start.mappingId || isOpenTo(start.mappingId)) ? (
        <VariationRequestDialog
          start={start}
          projects={projects}
          variations={register.variations}
          tolerancePct={tolerancePct}
          onSend={register.request}
          onClose={() => setStart(null)}
        />
      ) : null}
      {opened ? (
        <VariationDecisionDialog
          key={opened.id}
          variation={opened}
          canApprove={may("Approve", opened.globalProjectId)}
          canReject={may("Reject", opened.globalProjectId)}
          tolerancePct={tolerancePct}
          onDecide={register.decide}
          onClose={() => setOpened(null)}
        />
      ) : null}
    </main>
  );
}
