"use client";

/**
 * The BOQ register under its page header: the figures, the filters, the lines, the pages and the
 * Excel file. BOQ Costing adds editing and deleting to it; the Operational BOQ shows it as it is.
 *
 * Figures, page count and Excel file all cover every line the filters let through, not the page on
 * screen. The file always holds every column too, whichever of them somebody has folded away here.
 */

import { useCallback, useDeferredValue, useMemo, useState, type ReactNode } from "react";
import { Columns3, SearchX } from "lucide-react";
import BoqItemDetailsDialog, {
  type BoqItemDetailsRegister,
} from "@/components/billing-recon/BoqItemDetailsDialog";
import { BoqEmpty } from "@/components/project-management/boq/boq-first-step";
import { BoqRegisterTable, type BoqSort } from "@/components/project-management/boq/boq-register-table";
import type { BoqRegisterState } from "@/components/project-management/boq/use-boq-register";
import { useTurnPage } from "@/components/project-management/boq/use-turn-page";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PM_DIALOG, PmEmptyState } from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { formatINR, formatINRCompact } from "@/lib/bill-tracking/money";
import {
  BOQ_FILTER_COLUMNS,
  BOQ_SOURCE_LABELS,
  NO_BOQ_FILTERS,
  boqCell,
  boqCellExport,
  boqColumnsFoldedAtFirst,
  boqExcelFormat,
  boqFilterOptions,
  boqFirstSortDirection,
  boqIsoDate,
  boqScopeKey,
  boqTotals,
  filterBoqRows,
  isBoqColumnReadable,
  isBoqFigureColumn,
  isBoqLaneInScope1,
  sortBoqRows,
  withBoqFilter,
  type BoqAttention,
  type BoqFilterColumn,
  type BoqFilters,
  type BoqRegisterColumn,
  type BoqRegisterRow,
  type BoqRegisterView,
} from "@/lib/project-management-boq-register";
import { cn } from "@/lib/utils";

/** ERP SL NO is what names a line within a project, so the register opens in that order. */
const SERIAL = "ERP SL NO";
const DEFAULT_SORT: BoqSort = { key: SERIAL, direction: "asc" };
const CHECKS = "Qty Reconciliation";

const NONE: ReadonlySet<string> = new Set();
/** Site people see quantities here, so a line's details leave its bills out. */
const QUANTITIES_ONLY: BoqItemDetailsRegister = { jmcEntries: "jmcEntries", mvacEntries: null, bills: null };

const WORD_LIST = new Intl.ListFormat("en-IN");
const count = (value: number) => value.toLocaleString("en-IN");
const today = () => boqIsoDate(new Date());

/* ── The columns somebody works with ────────────────────────────────────────────────────────── */

const choiceKey = (view: BoqRegisterView) => `project-management.boq.${view}.folded-columns`;

/** The choice kept on this computer; null until one is made, or where the browser keeps nothing. */
function readChoice(view: BoqRegisterView): ReadonlySet<string> | null {
  if (typeof window === "undefined") return null;
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(choiceKey(view)) ?? "null");
    return Array.isArray(kept) ? new Set(kept.filter((key) => typeof key === "string")) : null;
  } catch {
    return null;
  }
}

function keepChoice(view: BoqRegisterView, choice: ReadonlySet<string> | null) {
  try {
    if (choice) window.localStorage.setItem(choiceKey(view), JSON.stringify([...choice]));
    else window.localStorage.removeItem(choiceKey(view));
  } catch {
    // It still holds until the page is left.
  }
}

/** Opens the choice. A phone has it among the filters, so that its search and buttons share a line. */
function ColumnsButton({
  shown,
  total,
  onPhone = false,
  onClick,
}: {
  shown: number;
  total: number;
  onPhone?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      title="Choose the columns"
      className={onPhone ? "sm:hidden" : "max-sm:hidden"}
      onClick={onClick}
    >
      <Columns3 className="mr-2 h-4 w-4" aria-hidden="true" />
      <span>
        {shown < total ? (
          <>
            {/* Shorter in a narrower window, so that search, filters and buttons share a line there too. */}
            <span className={onPhone ? undefined : "max-[1439px]:sr-only"}>Columns </span>
            {shown} of {total}
          </>
        ) : (
          "Columns"
        )}
      </span>
    </Button>
  );
}

function ColumnDialog({
  open,
  onOpenChange,
  columns,
  folded,
  onFold,
  onUsual,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  columns: readonly BoqRegisterColumn[];
  folded: ReadonlySet<string>;
  onFold: (folded: ReadonlySet<string>) => void;
  /** Back to what the page opens with; undefined while nothing else was chosen. */
  onUsual?: () => void;
}) {
  const shown = columns.filter((column) => !folded.has(column.key)).length;

  const toggle = (key: string, show: boolean) => {
    const next = new Set(folded);
    if (show) next.delete(key);
    else next.add(key);
    onFold(next);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(PM_DIALOG.content, "sm:max-w-md")}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>Columns</DialogTitle>
          <DialogDescription>
            Choose what this page shows on this computer. The Excel file always holds all {columns.length}.
          </DialogDescription>
        </DialogHeader>
        <div className={cn(PM_DIALOG.body, "sm:max-h-[60vh] sm:space-y-1 sm:overflow-y-auto")}>
          {columns.map((column) => {
            const visible = !folded.has(column.key);
            return (
              <label
                key={column.key}
                className="flex min-h-9 cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50"
              >
                <Checkbox
                  checked={visible}
                  // The last column stays: a table of nothing but buttons says nothing.
                  disabled={visible && shown === 1}
                  onCheckedChange={(state) => toggle(column.key, state === true)}
                />
                <span className="min-w-0 break-words">{column.label}</span>
              </label>
            );
          })}
        </div>
        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="ghost" disabled={!onUsual} onClick={onUsual}>
            Usual columns
          </Button>
          <Button type="button" variant="outline" disabled={shown === columns.length} onClick={() => onFold(NONE)}>
            Show all
          </Button>
          {/* A phone lays the footer out two by two: the third button takes its own whole line. */}
          <Button type="button" className="col-span-2" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function BoqRegisterSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading the BOQ">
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

export function BoqRegister({
  register,
  mappingId,
  view,
  scope2 = "all",
  canExport,
  onEdit,
  selectionActions,
}: {
  register: BoqRegisterState;
  mappingId: string;
  view: BoqRegisterView;
  /** The Scope 2 named by the link that opened the page, or "all". */
  scope2?: string;
  canExport: boolean;
  onEdit?: (row: BoqRegisterRow) => void;
  /** What can be done with the lines ticked. Without it, lines cannot be ticked. */
  selectionActions?: (selected: BoqRegisterRow[], notShown: number) => ReactNode;
}) {
  const { rows, columns: configured, labels, unread, project } = register;
  const [filters, setFilters] = useState<BoqFilters>({ ...NO_BOQ_FILTERS, "Scope 2": scope2 });
  const [sort, setSort] = useState<BoqSort>(DEFAULT_SORT);
  const [chosen, setChosen] = useState(() => readChoice(view));
  const [isChoosing, setIsChoosing] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(NONE);
  const [opened, setOpened] = useState<BoqRegisterRow | null>(null);

  // The search box answers at once; the lines follow, so typing never waits for a long BOQ.
  const applied = useDeferredValue(filters);
  const isCheckingQuantities = applied.attention === "checks";
  const folded = useMemo(() => chosen ?? boqColumnsFoldedAtFirst(view, configured), [chosen, configured, view]);
  const columns = useMemo(() => {
    // Lines listed for their quantity checks show what the checks say.
    const open = configured.filter(({ key }) => !folded.has(key) || (key === CHECKS && isCheckingQuantities));
    // Settings may have changed since the choice was made: never a table without a column.
    return open.length ? open : configured;
  }, [configured, folded, isCheckingQuantities]);
  const filtered = useMemo(() => filterBoqRows(rows, applied), [rows, applied]);
  const totals = useMemo(() => boqTotals(filtered), [filtered]);
  const sorted = useMemo(() => {
    const column = configured.find(({ key }) => key === sort.key) ?? { key: SERIAL, dataType: "text" as const };
    return sortBoqRows(filtered, column, sort.direction, unread);
  }, [configured, filtered, sort, unread]);
  const lineCount = useMemo(() => rows.filter((row) => !row.figures.heading).length, [rows]);

  const { "Scope 1": scope1, "Scope 2": lane } = filters;
  const options = useMemo(
    () => boqFilterOptions(rows, { ...NO_BOQ_FILTERS, "Scope 1": scope1, "Scope 2": lane }),
    [rows, scope1, lane],
  );

  const paging = usePaging(sorted);
  const { onPage } = paging.pager;
  const { listRef, turnPage } = useTurnPage(onPage);

  const selectedRows = useMemo(() => rows.filter((row) => selectedIds.has(row.id)), [rows, selectedIds]);
  const selectedShown = useMemo(
    () => filtered.filter((row) => selectedIds.has(row.id)).length,
    [filtered, selectedIds],
  );
  const select = useCallback((id: string, on: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  if (register.isLoading) return <BoqRegisterSkeleton />;
  if (!project) {
    return (
      <PmLoadError
        message={register.error ?? "The BOQ could not be read."}
        onRetry={register.reload}
        retrying={register.isReloading}
      />
    );
  }

  const problems = [
    register.error ? `${register.error} What you see was read before that.` : "",
    unread.size
      ? `Could not read the ${WORD_LIST.format([...unread].map((key) => BOQ_SOURCE_LABELS[key]))} of this project. The columns that need them say “Not read”.`
      : "",
    register.columnsFailed
      ? "The company’s choice of columns could not be read, so the standard ones are shown."
      : "",
  ].filter(Boolean);
  const notice = problems.length ? (
    <PmLoadError message={problems.join(" ")} onRetry={register.reload} retrying={register.isReloading} />
  ) : null;

  const labelOf = (key: string) => labels[key] ?? key;
  const has = (key: string) => configured.some((column) => column.key === key);

  if (!rows.length) {
    return (
      <>
        {notice}
        <BoqEmpty mappingId={mappingId} />
      </>
    );
  }

  if (!configured.length) {
    return (
      <>
        {notice}
        <section className="rounded-2xl border border-border/60 bg-card shadow-sm">
          <PmEmptyState
            icon={Columns3}
            title="No columns are switched on for this page"
            description="Somebody with access to the settings can choose them in Project Management › Settings › BOQ columns."
          />
        </section>
      </>
    );
  }

  const change = (next: BoqFilters) => {
    setFilters(next);
    onPage(1);
  };
  const clear = () => change(NO_BOQ_FILTERS);
  const changeSort = (next: BoqSort) => {
    setSort(next);
    onPage(1);
  };
  const sortBy = (key: string) =>
    changeSort(
      sort.key === key
        ? { key, direction: sort.direction === "asc" ? "desc" : "asc" }
        : { key, direction: boqFirstSortDirection(key) },
    );
  const chooseColumns = (next: ReadonlySet<string> | null) => {
    setChosen(next);
    keepChoice(view, next);
    // An order nobody can see the reason for goes back to the usual one.
    if ((next ?? boqColumnsFoldedAtFirst(view, configured)).has(sort.key)) changeSort(DEFAULT_SORT);
  };

  const checksReadable = has(CHECKS) && isBoqColumnReadable(CHECKS, unread);
  const attention: Array<{ value: BoqAttention; label: string }> = [
    { value: "all", label: "Every line" },
    ...(checksReadable ? [{ value: "checks" as const, label: "Quantity checks" }] : []),
    ...(has("Total Amount") ? [{ value: "unpriced" as const, label: "Without an amount" }] : []),
    ...(has("Budget Price") ? [{ value: "unbudgeted" as const, label: "Without a budget price" }] : []),
  ];

  /** A filter's choices, and the one in force as they spell it. */
  const choicesOf = (key: BoqFilterColumn) => {
    const wanted = filters[key];
    if (wanted === "all") return { value: "all", choices: options[key] };
    const found = options[key].find((option) => boqScopeKey(option) === boqScopeKey(wanted));
    // A link can name a value this BOQ does not hold. It stays in the list while it is in force:
    // without it, the filter emptying the register would have no control to turn it off.
    return found ? { value: found, choices: options[key] } : { value: wanted, choices: [...options[key], wanted] };
  };

  const inForce = [
    ...BOQ_FILTER_COLUMNS.filter((key) => applied[key] !== "all").map(
      (key) => `${labelOf(key)} “${choicesOf(key).value}”`,
    ),
    ...(applied.attention === "all"
      ? []
      : [`“${attention.find(({ value }) => value === applied.attention)?.label ?? "Show"}”`]),
    ...(applied.search.trim() ? [`the search “${applied.search.trim()}”`] : []),
  ];
  const isNarrowed = inForce.length > 0;
  const laneInScope1 = isBoqLaneInScope1(rows, applied["Scope 2"]);

  const checks = totals.breaches + totals.checks;
  const figures = [
    {
      label: "Lines",
      value: count(totals.lines),
      detail: isNarrowed
        ? `of ${count(lineCount)} in the BOQ`
        : totals.headings
          ? `under ${count(totals.headings)} section ${totals.headings === 1 ? "heading" : "headings"}`
          : "the whole BOQ",
      accent: "#7c3aed",
    },
    ...(has("Total Amount")
      ? [
          {
            label: "BOQ value",
            value: <span title={formatINR(totals.amount)}>{formatINRCompact(totals.amount)}</span>,
            detail: totals.unpriced ? `${count(totals.unpriced)} without an amount` : "every line has an amount",
            accent: "#0284c7",
          },
        ]
      : []),
    ...(has("Total Budget Price")
      ? [
          {
            label: "Budget value",
            value: <span title={formatINR(totals.budget)}>{formatINRCompact(totals.budget)}</span>,
            detail: `${count(totals.budgeted)} of ${count(totals.lines)} lines budgeted`,
            accent: "#64748b",
          },
        ]
      : []),
    ...(checksReadable
      ? [
          {
            label: "Quantity checks",
            value: count(checks),
            detail: checks
              ? `${count(totals.breaches)} ${totals.breaches === 1 ? "breach" : "breaches"}, ${count(totals.checks)} to check`
              : "all quantities agree",
            accent: totals.breaches ? "#e11d48" : checks ? "#d97706" : "#059669",
            valueClassName: totals.breaches ? "text-rose-600" : checks ? "text-amber-700" : "text-emerald-700",
          },
        ]
      : []),
  ];

  const selectAllMatching = () => setSelectedIds((current) => new Set([...current, ...filtered.map((row) => row.id)]));
  const selectPage = (on: boolean) =>
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const row of paging.rows) {
        if (on) next.add(row.id);
        else next.delete(row.id);
      }
      return next;
    });
  const notShown = selectedRows.length - selectedShown;

  const unfolded = configured.filter(({ key }) => !folded.has(key)).length;
  const sortChoices = columns.some(({ key }) => key === SERIAL)
    ? columns
    : [{ key: SERIAL, label: labelOf(SERIAL) }, ...columns];

  return (
    <>
      {notice}

      {figures.length > 1 ? (
        <DprStatStrip label="Figures of the lines listed" columns={figures.length as 2 | 3 | 4}>
          {figures.map((figure) => (
            <DprStat key={figure.label} {...figure} />
          ))}
        </DprStatStrip>
      ) : null}

      <FilterBar
        search={{
          value: filters.search,
          onChange: (search) => change({ ...filters, search }),
          placeholder: "Search lines",
          label: "Search by serial, description, category or site",
          className: "sm:w-40 min-[1366px]:w-52 2xl:w-64",
        }}
        activeCount={BOQ_FILTER_COLUMNS.filter((key) => filters[key] !== "all").length + (filters.attention === "all" ? 0 : 1)}
        onClear={clear}
        summary={isNarrowed ? `${count(filtered.length)} of ${count(rows.length)} shown` : null}
        actions={
          <>
            <ColumnsButton shown={unfolded} total={configured.length} onClick={() => setIsChoosing(true)} />
            {canExport ? (
              <PmExportButton
                filename={`${project.name || "Project"} BOQ ${view === "costing" ? "costing" : "operational"} ${today()}`}
                sheetName={view === "costing" ? "BOQ costing" : "Operational BOQ"}
                disabled={!sorted.length}
                build={() => ({
                  columns: configured.map((column) => ({
                    header: column.label,
                    key: column.key,
                    width: column.key === "Description" ? 60 : isBoqFigureColumn(column) ? 16 : 20,
                    numFmt: boqExcelFormat(column),
                  })),
                  rows: sorted.map((row) =>
                    Object.fromEntries(
                      configured.map((column) => [column.key, boqCellExport(boqCell(row, column, unread))]),
                    ),
                  ),
                })}
              />
            ) : null}
          </>
        }
      >
        {BOQ_FILTER_COLUMNS.map((key) => {
          const { value, choices } = choicesOf(key);
          if (!choices.length) return null;
          return (
            <Select key={key} value={value} onValueChange={(next) => change(withBoqFilter(filters, key, next))}>
              <SelectTrigger className="text-left sm:max-w-[15rem]" aria-label={`Filter by ${labelOf(key)}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any {labelOf(key)}</SelectItem>
                {choices.map((choice) => (
                  <SelectItem key={choice} value={choice}>
                    {choice}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          );
        })}
        {attention.length > 1 ? (
          <Select
            value={filters.attention}
            onValueChange={(next) => change({ ...filters, attention: next as BoqAttention })}
          >
            <SelectTrigger className="text-left" aria-label="Show which lines">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {attention.map((choice) => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        {/* The table sorts by its headings; cards have none. */}
        <div className="flex gap-2 sm:hidden">
          <Select value={sort.key} onValueChange={(key) => changeSort({ key, direction: boqFirstSortDirection(key) })}>
            <SelectTrigger className="min-w-0 flex-1 text-left" aria-label="Sort by">
              <span className="truncate">
                Sort by <SelectValue />
              </span>
            </SelectTrigger>
            <SelectContent>
              {sortChoices.map((column) => (
                <SelectItem key={column.key} value={column.key}>
                  {column.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" className="shrink-0" onClick={() => sortBy(sort.key)}>
            {sort.direction === "asc" ? "Low to high" : "High to low"}
          </Button>
        </div>
        <ColumnsButton shown={unfolded} total={configured.length} onPhone onClick={() => setIsChoosing(true)} />
      </FilterBar>
      <ColumnDialog
        open={isChoosing}
        onOpenChange={setIsChoosing}
        columns={configured}
        folded={folded}
        onFold={chooseColumns}
        onUsual={chosen ? () => chooseColumns(null) : undefined}
      />

      {selectionActions && selectedRows.length ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-sm">
          <span className="mr-auto font-medium" role="status">
            {count(selectedRows.length)} selected
            {notShown ? `, ${count(notShown)} of them not in the list below` : ""}
          </span>
          {selectedShown < filtered.length ? (
            <Button type="button" variant="ghost" size="sm" className="h-9" onClick={selectAllMatching}>
              Select all {count(filtered.length)}
            </Button>
          ) : null}
          <Button type="button" variant="ghost" size="sm" className="h-9" onClick={() => setSelectedIds(NONE)}>
            Clear selection
          </Button>
          {selectionActions(selectedRows, notShown)}
        </div>
      ) : null}

      {sorted.length ? (
        <div ref={listRef} className="scroll-mt-20 space-y-4">
          <BoqRegisterTable
            rows={paging.rows}
            columns={columns}
            allColumns={configured}
            unread={unread}
            sort={sort}
            onSort={sortBy}
            totals={totals}
            selectedIds={selectionActions ? selectedIds : undefined}
            onSelect={select}
            onSelectPage={selectPage}
            hrefOf={(row) =>
              `/project-management/boq/item/${encodeURIComponent(row.id)}?project=${encodeURIComponent(mappingId)}`
            }
            onOpen={setOpened}
            onEdit={onEdit}
          />
          <Pager {...paging.pager} onPage={turnPage} />
        </div>
      ) : (
        <section className="rounded-2xl border border-border/60 bg-card shadow-sm">
          <PmEmptyState
            icon={SearchX}
            title="No line matches"
            description={
              <>
                {`None of the ${count(rows.length)} BOQ lines of this project matches ${WORD_LIST.format(inForce)}.`}
                {laneInScope1
                  ? ` This BOQ holds “${applied["Scope 2"]}” in ${labelOf("Scope 1")}, not in ${labelOf("Scope 2")}.`
                  : applied["Scope 2"] !== "all" && options["Scope 2"].length
                    ? ` Its ${labelOf("Scope 2")} holds ${WORD_LIST.format(options["Scope 2"])}.`
                    : null}
              </>
            }
            action={
              <div className="flex flex-wrap justify-center gap-2">
                {laneInScope1 ? (
                  <Button
                    type="button"
                    onClick={() => change(withBoqFilter(filters, "Scope 1", filters["Scope 2"]))}
                  >
                    Look in {labelOf("Scope 1")} instead
                  </Button>
                ) : null}
                <Button type="button" variant="outline" onClick={clear}>
                  Clear filters
                </Button>
              </div>
            }
          />
        </section>
      )}

      <BoqItemDetailsDialog
        isOpen={opened !== null}
        onOpenChange={(open) => {
          if (!open) setOpened(null);
        }}
        item={opened?.item ?? null}
        projectId={project.globalProjectId}
        register={view === "operational" ? QUANTITIES_ONLY : undefined}
      />
    </>
  );
}
