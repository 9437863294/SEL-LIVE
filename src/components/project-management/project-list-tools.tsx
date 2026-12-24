"use client";

/**
 * What the two lists of projects share — the Projects register and Settings › Manage Projects: the
 * status figures that filter the list, the filter row, and the columns they have in common. Both work
 * on the same `ProjectRow`s, so the two can be compared line by line.
 */

import { useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, Search } from "lucide-react";
import { FilterBar } from "@/components/shared/filter-bar";
import { InfoTip } from "@/components/shared/info-tip";
import { ListSortControl } from "@/components/shared/list-sort-control";
import { StatusBadge } from "@/components/shared/status-badge";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import { CELL_DASH, RegisterFilter, cellText, useRegisterSort } from "@/components/project-management/register-tools";
import { usePaging } from "@/components/project-management/use-paging";
import { Button } from "@/components/ui/button";
import {
  ANY,
  DEFAULT_PROJECT_SORT,
  NO_PROJECT_FILTERS,
  PROJECT_SORT_FIELDS,
  activeProjectFilters,
  countByLifecycle,
  filterProjectRows,
  isPastEnd,
  localToday,
  projectDate,
  projectExport,
  projectFilterChoices,
  sortProjectRows,
  type ProjectFilters,
  type ProjectRow,
} from "@/lib/project-management-projects-register";
import { PROJECT_LIFECYCLE_STATES, type ProjectLifecycleState } from "@/lib/project-management-projects";
import { cn } from "@/lib/utils";

/* ── The list ──────────────────────────────────────────────────────────────────────────────── */

/** Search, filters, order and page of a list of projects. Counts and export use the whole list. */
export function useProjectList(rows: readonly ProjectRow[]) {
  const [filters, setFilters] = useState<ProjectFilters>(NO_PROJECT_FILTERS);
  const sorting = useRegisterSort(PROJECT_SORT_FIELDS, DEFAULT_PROJECT_SORT);
  const { sort } = sorting;
  const counts = useMemo(() => countByLifecycle(rows, filters), [rows, filters]);
  const offered = useMemo(() => projectFilterChoices(rows), [rows]);
  const shown = useMemo(() => sortProjectRows(filterProjectRows(rows, filters), sort), [rows, filters, sort]);
  const paging = usePaging(shown);
  return {
    all: rows,
    filters,
    set: (key: keyof ProjectFilters) => (value: string) => setFilters((current) => ({ ...current, [key]: value })),
    clear: () => setFilters(NO_PROJECT_FILTERS),
    sorting,
    counts,
    offered,
    /** Every row the search and the filters let through, in order — all pages of them. */
    shown,
    paging,
    today: localToday(),
  };
}
export type ProjectList = ReturnType<typeof useProjectList>;

/** The dot beside each status — the tone its badge has. */
const LIFECYCLE_DOT: Record<ProjectLifecycleState, string> = {
  Draft: "bg-slate-400",
  Review: "bg-amber-500",
  Active: "bg-emerald-500",
  "On Hold": "bg-amber-500",
  Completed: "bg-emerald-500",
  Closed: "bg-slate-400",
};

/** How many projects stand at each status; a press shows only those, a second press shows all. */
export function ProjectStatusStrip({ list }: { list: ProjectList }) {
  return (
    <section
      aria-label="Projects by status"
      className="grid grid-cols-3 gap-px overflow-hidden rounded-2xl border border-border/60 bg-border/60 shadow-sm sm:grid-cols-6"
    >
      {PROJECT_LIFECYCLE_STATES.map((state) => {
        const isOn = list.filters.lifecycle === state;
        return (
          <button
            key={state}
            type="button"
            aria-pressed={isOn}
            title={isOn ? "Show every status" : `Show only ${state} projects`}
            onClick={() => list.set("lifecycle")(isOn ? ANY : state)}
            className={cn(
              "min-w-0 px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-3.5",
              isOn ? "bg-violet-100 text-violet-900" : "bg-card hover:bg-muted",
            )}
          >
            <span
              className={cn(
                "flex min-w-0 items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wide",
                isOn ? "text-violet-900" : "text-muted-foreground",
              )}
            >
              <span className={cn("h-2 w-2 shrink-0 rounded-full", LIFECYCLE_DOT[state])} aria-hidden="true" />
              <span className="truncate">{state}</span>
            </span>
            <span className="mt-0.5 block text-lg font-extrabold leading-tight tabular-nums">
              {(list.counts.get(state) ?? 0).toLocaleString("en-IN")}
            </span>
          </button>
        );
      })}
    </section>
  );
}

const count = (value: number) => value.toLocaleString("en-IN");

export function ProjectFilterBar({
  list,
  info,
  exportName,
}: {
  list: ProjectList;
  /** What somebody reading the list should know, behind the (i) beside the count. */
  info?: ReactNode;
  /** The Excel file's name, without the date. */
  exportName: string;
}) {
  const { all, shown, filters, offered, set } = list;
  return (
    <FilterBar
      search={{
        value: filters.search,
        onChange: set("search"),
        placeholder: "Search projects…",
        label: "Search by project, code, client, location or manager",
      }}
      activeCount={activeProjectFilters(filters)}
      onClear={list.clear}
      summary={
        <span className="inline-flex items-center gap-1.5">
          {shown.length === all.length
            ? `${count(all.length)} project${all.length === 1 ? "" : "s"}`
            : `${count(shown.length)} of ${count(all.length)} projects`}
          {info ? <InfoTip label="About this list">{info}</InfoTip> : null}
        </span>
      }
      actions={
        <PmExportButton
          filename={`${exportName} ${list.today}`}
          sheetName="Projects"
          disabled={shown.length === 0}
          build={() => projectExport(shown)}
        />
      }
    >
      <RegisterFilter
        label="Client"
        all="All clients"
        blank="No client"
        value={filters.client}
        onChange={set("client")}
        choices={offered.client}
      />
      <RegisterFilter
        label="Project manager"
        all="All managers"
        blank="No manager"
        value={filters.manager}
        onChange={set("manager")}
        choices={offered.manager}
      />
      <RegisterFilter
        label="Project type"
        all="All types"
        blank="No type"
        value={filters.type}
        onChange={set("type")}
        choices={offered.type}
      />
      <RegisterFilter
        label="Scope"
        all="All scopes"
        blank="No scope"
        value={filters.scope}
        onChange={set("scope")}
        choices={offered.scope}
      />
      <ListSortControl control={list.sorting} />
    </FilterBar>
  );
}

/** What the list says when there are projects, but none that match. */
export function ProjectsNoMatch({ onClear }: { onClear: () => void }) {
  return (
    <PmEmptyState
      icon={Search}
      title="No project matches"
      description="Change the search or the filters to see more."
      action={
        <Button type="button" variant="outline" onClick={onClear}>
          Clear filters
        </Button>
      }
    />
  );
}

/* ── Columns ───────────────────────────────────────────────────────────────────────────────── */

/*
 * A project has more to say than a laptop is wide. So that neither list has to be scrolled sideways
 * to reach its last column, a name takes the room the others leave (two lines of it when it is
 * long), the other texts are cut short and shown whole on hover, and the columns read least come in
 * as the window allows. The phone cards and the Excel file have every column.
 */

/** The classes of a column that holds a name. */
export const NAME_COLUMN = "w-full min-w-[13rem] max-w-0";
/** The classes of the name itself. */
export const NAME_TEXT = "break-words sm:line-clamp-2";
/** How wide the text of a location or a site gets. */
export const PLACE_WIDTH = "sm:max-w-[6.5rem] min-[1900px]:max-w-[9rem]";

const FROM_1440 = "hidden min-[1440px]:table-cell";
const FROM_1700 = "hidden min-[1700px]:table-cell";

/** A value kept with the global project: "not loaded" is not the same as "none". */
export const projectGlobalText = (row: ProjectRow, value: string, width?: string): ReactNode =>
  !value && row.global === "unread" ? (
    <span className="text-xs text-muted-foreground">Not loaded</span>
  ) : (
    cellText(value, width)
  );

/** The day a project ends, marked when it has passed and the project is still running. */
const projectEnd = (row: ProjectRow, today: string): ReactNode => {
  if (!row.endDate) return CELL_DASH;
  if (!isPastEnd(row, today)) return <span className="whitespace-nowrap tabular-nums">{projectDate(row.endDate)}</span>;
  return (
    <span
      className="inline-flex items-center gap-1 whitespace-nowrap font-medium tabular-nums text-rose-700"
      title="The end date has passed and the project is not completed"
    >
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-label="Past its end date" />
      {projectDate(row.endDate)}
    </span>
  );
};

/** The columns both lists have. */
export const projectColumns = (today: string) =>
  ({
    code: { header: "Code", cell: (row) => cellText(row.code, "sm:max-w-[10rem]") },
    status: { header: "Status", mobile: "aside", cell: (row) => <StatusBadge status={row.lifecycle} dot /> },
    manager: {
      header: "Project manager",
      cell: (row) => cellText(row.manager, "sm:max-w-[7.5rem] min-[1900px]:max-w-[10rem]"),
    },
    type: { header: "Type", className: FROM_1700, cell: (row) => cellText(row.type, "sm:max-w-[9rem]") },
    scope: {
      header: "Scope",
      className: FROM_1700,
      cell: (row) => cellText(row.scopes.join(", "), "sm:max-w-[9rem] min-[1900px]:max-w-[12rem]"),
    },
    start: {
      header: "Start",
      className: FROM_1440,
      cell: (row) =>
        row.startDate ? <span className="whitespace-nowrap tabular-nums">{projectDate(row.startDate)}</span> : CELL_DASH,
    },
    end: { header: "End", cell: (row) => projectEnd(row, today) },
  }) satisfies Record<string, PmListColumn<ProjectRow>>;
