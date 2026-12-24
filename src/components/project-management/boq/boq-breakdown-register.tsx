"use client";

/**
 * The BOQ lines of a project with the parts each is broken into: the figures, the filters, the tree
 * and what can be done to it.
 *
 * It is paged by BOQ line, so a line and its parts are never split over two pages. Figures and Excel
 * file cover everything the filters let through, whether or not its level is open.
 */

import { useDeferredValue, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, ListTree, Lock, Pencil, Plus, SearchX, Trash2 } from "lucide-react";
import { BoqEmpty } from "@/components/project-management/boq/boq-first-step";
import { BoqRefusal } from "@/components/project-management/boq/boq-project";
import { BoqSubItemDialog, type SubItemTarget } from "@/components/project-management/boq/boq-sub-item-dialog";
import { FIGURE_COLUMN, NAME_COLUMN } from "@/components/project-management/boq/boq-table-classes";
import { BoqTip } from "@/components/project-management/boq/boq-tip";
import { useBoqBreakdown } from "@/components/project-management/boq/use-boq-breakdown";
import { useTurnPage } from "@/components/project-management/boq/use-turn-page";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmDataList, PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import { PINNED_COLUMN } from "@/components/project-management/register-tools";
import { usePaging } from "@/components/project-management/use-paging";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FilterBar } from "@/components/shared/filter-bar";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useToast } from "@/hooks/use-toast";
import { formatINR, formatINRCompact } from "@/lib/bill-tracking/money";
import {
  BREAKDOWN_EXPORT_COLUMNS,
  NO_BREAKDOWN_FILTERS,
  breakdownBranches,
  breakdownCover,
  breakdownExportRows,
  breakdownFigures,
  breakdownScopes,
  filterBreakdown,
  isCoverUneven,
  openBreakdownNodes,
  type BreakdownFilters,
  type BreakdownShow,
} from "@/lib/project-management-boq-breakdown-register";
import { boqIsoDate, formatBoqNumber } from "@/lib/project-management-boq-register";
import {
  BOQ_BREAKDOWN_PERMISSION_ACTION,
  BOQ_MAX_BREAKDOWN_DEPTH,
  boqNodeValues,
  checkBoqSubItemDelete,
  type BoqBreakdownNode,
} from "@/lib/project-management-boq-subitems";
import { cn } from "@/lib/utils";

const BOQ_PERMISSION = "Project Management.BOQ";
const NOTHING: ReadonlySet<string> = new Set();

const count = (value: number) => value.toLocaleString("en-IN");
const things = (value: number, one: string) => `${count(value)} ${one}${value === 1 ? "" : "s"}`;
const percent = (share: number) => formatBoqNumber(Math.round(share * 1000) / 10);
/** Whole rupees: the paise are in the Excel file. */
const rupees = (value: number | undefined) => (value ? Math.round(value).toLocaleString("en-IN") : "–");
const nameOf = (node: BoqBreakdownNode) => node.slNo || node.description || "this line";

const SHOW_CHOICES: ReadonlyArray<{ value: BreakdownShow; label: string }> = [
  { value: "all", label: "Every line" },
  { value: "broken", label: "Broken down" },
  { value: "whole", label: "Not broken down" },
  { value: "uneven", label: "Not fully covered" },
];

/** A part's card stands in from the edge by its level. */
const CARD_INDENT = ["", "max-sm:ml-3", "max-sm:ml-6", "max-sm:ml-9", "max-sm:ml-12", "max-sm:ml-14"];

export function BoqBreakdownSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading the work breakdown">
      <Skeleton className="h-16 w-full rounded-2xl" />
      <div className="flex gap-2">
        <Skeleton className="h-10 flex-1 sm:w-64 sm:flex-none" />
        <Skeleton className="h-10 w-28 sm:w-40" />
        <Skeleton className="hidden h-10 w-40 sm:block" />
      </div>
      <div className="space-y-2.5 sm:hidden">
        {[0, 1, 2].map((card) => (
          <Skeleton key={card} className="h-52 w-full rounded-xl" />
        ))}
      </div>
      <div className="hidden space-y-3 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:block">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((line) => (
          <Skeleton key={line} className="h-7 w-full" />
        ))}
      </div>
    </div>
  );
}

/** What can be done to one line or part. Drawn twice per row (card and table), so it keeps no state. */
function NodeActions({
  node,
  whyNot,
  onAdd,
  onEdit,
  onDelete,
}: {
  node: BoqBreakdownNode;
  /** Why it cannot be broken down; empty when it can. */
  whyNot: string;
  onAdd: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const name = nameOf(node);
  const button = "h-8 w-8 max-sm:h-9 max-sm:w-auto max-sm:px-3";
  const words = "ml-1.5 sm:hidden";
  // A phone card also has the "Hide parts" button in this line: with it, three words do not fit.
  const hasWords = node.kind !== "sub" || node.isLeaf;
  return (
    <div className="flex items-center gap-1 sm:justify-end sm:gap-0.5">
      {whyNot ? (
        <Popover>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={cn(button, "text-muted-foreground")}
              aria-label={`Why ${name} cannot be broken down`}
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span className={words}>In use</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 p-3 text-xs leading-relaxed">
            {whyNot}
          </PopoverContent>
        </Popover>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={button}
          title="Add a sub-item"
          aria-label={`Add a sub-item to ${name}`}
          onClick={onAdd}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {hasWords ? <span className={words}>Add</span> : null}
        </Button>
      )}
      {node.kind === "sub" ? (
        <>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={button}
            title="Edit"
            aria-label={`Edit sub-item ${name}`}
            onClick={onEdit}
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
            {hasWords ? <span className={words}>Edit</span> : null}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={cn(button, "text-destructive hover:text-destructive")}
            title="Delete"
            aria-label={`Delete sub-item ${name}`}
            onClick={onDelete}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            {hasWords ? <span className={words}>Delete</span> : null}
          </Button>
        </>
      ) : null}
    </div>
  );
}

export function BoqBreakdownRegister({ mappingId }: { mappingId: string }) {
  const { can } = useAuthorization();
  const { toast } = useToast();
  const state = useBoqBreakdown(mappingId);
  const { breakdown, lines, subItems, recordedIds, unread } = state;
  const canBreakDown = can(BOQ_BREAKDOWN_PERMISSION_ACTION, BOQ_PERMISSION);
  const canChange = canBreakDown && recordedIds !== null;

  const [filters, setFilters] = useState<BreakdownFilters>(NO_BREAKDOWN_FILTERS);
  const [closed, setClosed] = useState<ReadonlySet<string>>(NOTHING);
  /** What a search finds opens in full; closing a level there does not close it in the whole list. */
  const [closedInSearch, setClosedInSearch] = useState<ReadonlySet<string>>(NOTHING);
  const [target, setTarget] = useState<SubItemTarget | null>(null);
  const [deleting, setDeleting] = useState<{ node: BoqBreakdownNode; under: number } | null>(null);

  // The search box answers at once; the lines follow, so typing never waits for a long BOQ.
  const applied = useDeferredValue(filters);
  const branches = useMemo(() => breakdownBranches(breakdown), [breakdown]);
  const values = useMemo(() => {
    const byLine = new Map(lines.map((line) => [line.id, line.values]));
    return boqNodeValues(breakdown, (id) => byLine.get(id) ?? { contract: 0, budget: 0 });
  }, [breakdown, lines]);
  const scopes = useMemo(() => breakdownScopes(lines), [lines]);
  const groups = useMemo(() => filterBreakdown(branches, applied), [branches, applied]);
  const figures = useMemo(() => breakdownFigures(groups, breakdown, values), [groups, breakdown, values]);
  const paging = usePaging(groups);
  const { listRef, turnPage } = useTurnPage(paging.pager.onPage);

  if (state.isLoading) return <BoqBreakdownSkeleton />;
  if (!state.project) {
    return (
      <PmLoadError
        message={state.error ?? "The work breakdown could not be read."}
        onRetry={state.reload}
        retrying={state.isReloading}
      />
    );
  }

  const problem = state.error
    ? `${state.error} What you see was read before that.`
    : unread.length
      ? `Could not read the ${unread.join(", ")} of this project, so it is not known which lines hold work already.${canBreakDown ? " Nothing can be broken down until they are read." : ""}`
      : "";
  const notice = problem ? (
    <PmLoadError message={problem} onRetry={state.reload} retrying={state.isReloading} />
  ) : null;

  if (!lines.length) {
    return (
      <>
        {notice}
        <BoqEmpty mappingId={mappingId} icon={ListTree} title="No BOQ lines to break down yet" />
      </>
    );
  }

  const change = (changes: Partial<BreakdownFilters>) => {
    setFilters((current) => ({ ...current, ...changes }));
    setClosedInSearch(NOTHING);
    paging.pager.onPage(1);
  };
  const clear = () => change(NO_BREAKDOWN_FILTERS);

  const isSearching = applied.search.trim() !== "";
  const shut = isSearching ? closedInSearch : closed;
  const setShut = isSearching ? setClosedInSearch : setClosed;
  const levels = groups.flatMap((group) => group.nodes.filter((node) => !node.isLeaf));
  const areAllShut = levels.length > 0 && levels.every((node) => shut.has(node.id));
  const toggle = (id: string) =>
    setShut((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const rows = paging.rows.flatMap((group) => openBreakdownNodes(group.nodes, shut));

  const whyNotOf = (node: BoqBreakdownNode): string => {
    if (node.depth >= BOQ_MAX_BREAKDOWN_DEPTH) {
      return `This is already ${BOQ_MAX_BREAKDOWN_DEPTH} levels below its BOQ line, which is as far as a breakdown goes.`;
    }
    return node.isLeaf && recordedIds?.has(node.id)
      ? "Work is recorded against it already: an indent, an order or a measurement. Broken down now, that work would be counted twice."
      : "";
  };
  const askDelete = (node: BoqBreakdownNode) => {
    const { errors, deleteIds } = checkBoqSubItemDelete({ id: node.id, breakdown, recordedIds: recordedIds ?? NOTHING });
    if (errors.length) toast({ title: "It cannot be deleted", description: errors[0], variant: "destructive" });
    else setDeleting({ node, under: deleteIds.length - 1 });
  };
  const remove = async () => {
    if (!deleting) return;
    const name = nameOf(deleting.node);
    try {
      const removed = await state.removeSubItem(deleting.node.id);
      toast({
        title: `Sub-item ${name} deleted`,
        description: removed > 1 ? `${things(removed - 1, "sub-item")} under it went with it.` : undefined,
      });
    } catch (error) {
      if (!(error instanceof BoqRefusal)) console.error("Failed to delete the sub-item:", error);
      toast({
        title: `Sub-item ${name} was not deleted`,
        description: error instanceof BoqRefusal ? error.message : "Check your connection, then try again.",
        variant: "destructive",
      });
      // Keeps the question open for another try.
      throw error;
    }
  };

  const isNarrowed = groups.length < branches.length || isSearching;
  // Both stand at the end of the bar; a phone has them among its filters, so that its search and
  // buttons share a line.
  const foldButton = (className: string) => (
    <Button
      type="button"
      variant="outline"
      className={className}
      disabled={!levels.length}
      onClick={() => setShut(areAllShut ? NOTHING : new Set(levels.map((node) => node.id)))}
    >
      {areAllShut ? (
        <ChevronsUpDown className="mr-2 h-4 w-4" aria-hidden="true" />
      ) : (
        <ChevronsDownUp className="mr-2 h-4 w-4" aria-hidden="true" />
      )}
      {areAllShut ? "Expand all" : "Collapse all"}
    </Button>
  );
  const howItWorks = (
    <BoqTip label="How a breakdown works">
      A sub-item is a part of a BOQ line, with its own unit and quantity. It takes a share of the line&apos;s value, never
      a rate of its own, so the parts always add back to the line. Covered is how much of a line its parts take between
      them. Parts can only be added while nothing is indented, ordered or measured against the line. The client&apos;s
      BOQ, JMC and bills are not changed.
      {canBreakDown ? null : " You can read it; changing it needs the Break Down permission on the BOQ."}
    </BoqTip>
  );
  const columns: PmListColumn<BoqBreakdownNode>[] = [
    {
      header: "SL No",
      mobile: "omit",
      className: "whitespace-nowrap",
      cell: (node) => {
        const isShut = shut.has(node.id);
        const Chevron = isShut ? ChevronRight : ChevronDown;
        return (
          <span className="flex items-center gap-1" style={{ paddingLeft: `${node.depth * 14}px` }}>
            {node.isLeaf ? (
              <span className="w-7 shrink-0" aria-hidden="true" />
            ) : (
              <button
                type="button"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-expanded={!isShut}
                aria-label={`${isShut ? "Show" : "Hide"} the parts of ${nameOf(node)}`}
                onClick={() => toggle(node.id)}
              >
                <Chevron className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            <span className="tabular-nums">{node.slNo || "–"}</span>
          </span>
        );
      },
    },
    { header: "Serial", mobile: "aside", className: "hidden", cell: (node) => <b className="text-sm">{node.slNo || "–"}</b> },
    {
      // Takes what the other columns leave.
      header: "Description",
      mobile: "title",
      className: NAME_COLUMN,
      cell: (node) => (
        <span className="block truncate" title={node.description}>
          {node.description || "No description"}
        </span>
      ),
    },
    {
      // Cards only: there is no tree of indents on a phone to show what a part belongs to.
      header: "Belongs to",
      mobile: "title",
      className: "hidden",
      cell: (node) =>
        node.kind === "sub" ? `Part of ${node.ancestors[node.ancestors.length - 1]?.slNo || "the line above"}` : node.scope,
    },
    ...(scopes.length > 1
      ? [
          {
            header: "Scope",
            mobile: "omit" as const,
            className: "hidden whitespace-nowrap 2xl:table-cell",
            cell: (node: BoqBreakdownNode) => node.scope,
          },
        ]
      : []),
    { header: "Unit", className: "whitespace-nowrap", cell: (node) => node.unit || "–" },
    {
      header: "Quantity",
      align: "right",
      className: FIGURE_COLUMN,
      cell: (node) => formatBoqNumber(node.qty),
    },
    {
      header: "Share (%)",
      align: "right",
      className: FIGURE_COLUMN,
      cell: (node) => (node.kind === "sub" ? percent(node.weight) : "–"),
    },
    {
      header: "Covered (%)",
      align: "right",
      className: FIGURE_COLUMN,
      cell: (node) => {
        const cover = breakdownCover(breakdown, node);
        if (cover === null) return "–";
        return (
          <span
            className={isCoverUneven(cover) ? "font-semibold text-amber-700" : undefined}
            title={isCoverUneven(cover) ? "Its parts do not come to 100%" : undefined}
          >
            {percent(cover)}
          </span>
        );
      },
    },
    {
      header: "Contract (₹)",
      align: "right",
      className: FIGURE_COLUMN,
      cell: (node) => rupees(values.get(node.id)?.contractValue),
    },
    {
      header: "Budget (₹)",
      align: "right",
      className: FIGURE_COLUMN,
      cell: (node) => rupees(values.get(node.id)?.budgetValue),
    },
    {
      header: "Parts",
      mobile: "footer",
      className: "hidden",
      cell: (node) =>
        node.isLeaf ? null : (
          <Button type="button" variant="outline" size="sm" aria-expanded={!shut.has(node.id)} onClick={() => toggle(node.id)}>
            {shut.has(node.id) ? `Show ${things(node.childIds.length, "part")}` : "Hide parts"}
          </Button>
        ),
    },
    ...(canChange
      ? [
          {
            header: "Actions",
            align: "right" as const,
            mobile: "footer" as const,
            className: cn("whitespace-nowrap", PINNED_COLUMN),
            cell: (node: BoqBreakdownNode) => (
              <NodeActions
                node={node}
                whyNot={whyNotOf(node)}
                onAdd={() => {
                  // Opened, or the part just added would be hidden under it.
                  if (shut.has(node.id)) toggle(node.id);
                  setTarget({ parent: node, item: null });
                }}
                onEdit={() => {
                  const parent = node.parentId ? breakdown.nodes.get(node.parentId) : undefined;
                  const item = subItems.find((entry) => entry.id === node.id);
                  if (parent && item) setTarget({ parent, item });
                }}
                onDelete={() => askDelete(node)}
              />
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      {notice}

      <DprStatStrip label="Figures of the lines listed" columns={4}>
        <DprStat
          label="BOQ lines"
          value={count(figures.lines)}
          detail={isNarrowed ? `of ${count(branches.length)} in the BOQ` : "the whole BOQ"}
          accent="#7c3aed"
        />
        <DprStat
          label="Broken down"
          value={count(figures.broken)}
          detail={`into ${things(figures.subItems, "sub-item")}`}
          accent="#0891b2"
        />
        <DprStat
          label="Contract value"
          value={<span title={formatINR(figures.contract)}>{formatINRCompact(figures.contract)}</span>}
          detail={`budget ${formatINRCompact(figures.budget)}`}
          accent="#0284c7"
        />
        <DprStat
          label="Not fully covered"
          value={count(figures.uneven)}
          detail={figures.uneven ? "parts not at 100%" : "all parts at 100%"}
          accent={figures.uneven ? "#d97706" : "#059669"}
          valueClassName={figures.uneven ? "text-amber-700" : undefined}
        />
      </DprStatStrip>

      <FilterBar
        search={{
          value: filters.search,
          onChange: (search) => change({ search }),
          placeholder: "Search",
          label: "Search by serial, description or unit",
        }}
        activeCount={(filters.scope === "all" ? 0 : 1) + (filters.show === "all" ? 0 : 1)}
        onClear={clear}
        summary={isNarrowed ? `${count(groups.length)} of ${things(branches.length, "line")} shown` : null}
        actions={
          <>
            <span className="inline-flex max-sm:hidden">{howItWorks}</span>
            {foldButton("max-sm:hidden")}
            {can("Export", BOQ_PERMISSION) ? (
              <PmExportButton
                filename={`${state.project.name || "Project"} work breakdown ${boqIsoDate(new Date())}`}
                sheetName="Work breakdown"
                disabled={!groups.length}
                build={() => ({
                  columns: BREAKDOWN_EXPORT_COLUMNS,
                  rows: breakdownExportRows({ groups, breakdown, values, subItems, recordedIds }),
                })}
              />
            ) : null}
          </>
        }
      >
        {scopes.length > 1 ? (
          <Select value={filters.scope} onValueChange={(scope) => change({ scope })}>
            <SelectTrigger className="text-left sm:max-w-[15rem]" aria-label="Filter by scope">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any scope</SelectItem>
              {scopes.map((scope) => (
                <SelectItem key={scope} value={scope}>
                  {scope}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        <Select value={filters.show} onValueChange={(show) => change({ show: show as BreakdownShow })}>
          <SelectTrigger className="text-left" aria-label="Show which lines">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SHOW_CHOICES.map((choice) => (
              <SelectItem key={choice.value} value={choice.value}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-4 pr-2.5 sm:hidden">
          {foldButton("min-w-0 flex-1")}
          {howItWorks}
        </div>
      </FilterBar>

      <div ref={listRef} className="scroll-mt-20 space-y-4">
        <PmDataList
          rows={rows}
          columns={columns}
          dense
          maxHeightClassName="sm:max-h-[min(70dvh,44rem)]"
          rowClassName={(node) =>
            node.kind === "boq"
              ? "bg-slate-50 font-medium [&>td:last-child]:bg-slate-50"
              : cn("max-sm:border-l-4 max-sm:border-l-primary/40", CARD_INDENT[node.depth])
          }
          empty={
            <PmEmptyState
              icon={SearchX}
              title="No line matches"
              description={
                applied.show === "broken" && !branches.some((branch) => !branch.line.isLeaf)
                  ? "No BOQ line of this project is broken down yet. Show every line, then use the + of the one to break into parts."
                  : `None of the ${things(branches.length, "BOQ line")} of this project matches the search and the filters.`
              }
              action={
                <Button type="button" variant="outline" onClick={clear}>
                  Show every line
                </Button>
              }
            />
          }
        />
        <Pager {...paging.pager} onPage={turnPage} />
      </div>

      {target ? (
        <BoqSubItemDialog
          key={target.item?.id ?? target.parent.id}
          target={target}
          state={state}
          onClose={() => setTarget(null)}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={deleting ? `Delete sub-item ${nameOf(deleting.node)}?` : undefined}
        description={
          deleting
            ? `${deleting.node.description || "This sub-item"}${deleting.under ? ` and the ${things(deleting.under, "sub-item")} under it` : ""} will be deleted for everybody. Nothing is recorded against ${deleting.under ? "any of them" : "it"}.`
            : undefined
        }
        confirmLabel="Delete"
        destructive
        onConfirm={remove}
      />
    </>
  );
}
