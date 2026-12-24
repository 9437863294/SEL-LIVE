"use client";

/**
 * Where the figures come from: supply, civil and erection beside each other, and the baseline's
 * lines one by one. A figure that cannot be worked out is a dash, with its reason written under the
 * table — never a zero, which would read as work not done or money not spent.
 */

import { useMemo, type ReactNode } from "react";
import { ListTree } from "lucide-react";
import {
  FIGURES,
  Tip,
  signedWholeRupees,
  wholeRupees,
} from "@/components/project-management/controls/baseline-frame";
import {
  PmDataList,
  PmEmptyState,
  PmTableFoot,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LANE_LABELS } from "@/lib/project-control-cost";
import {
  EARNED_LINE_SHOWS,
  EARNED_LINE_SORTS,
  NO_EARNED_LINE_FILTERS,
  earnedLineRows,
  laneEvmFigures,
  type EarnedLine,
  type EarnedLineFilters,
  type EarnedLineRow,
  type EarnedLineShow,
  type EarnedLineSort,
  type EvmFigure,
  type EvmFigureKey,
  type EvmPosition,
} from "@/lib/project-control-earned-value";
import { formatEvmIndex } from "@/lib/project-control-evm";
import type { ProgressSource } from "@/lib/project-control-measurement";
import { EXECUTION_LANES } from "@/lib/project-control-progress";
import { cn } from "@/lib/utils";

/* ── By scope ───────────────────────────────────────────────────────────────────────────────── */

interface ScopeRow {
  id: string;
  name: string;
  figures: Record<EvmFigureKey, EvmFigure>;
}

/** A dash that says why on hover, and in words under the table. */
const Unknown = ({ reason }: { reason?: string }) => (
  <span title={reason}>
    <span aria-hidden="true">—</span>
    <span className="sr-only">Not known</span>
  </span>
);

const scopeColumn = (
  header: string,
  key: EvmFigureKey,
  show: (value: number) => string,
): PmListColumn<ScopeRow> => ({
  header,
  cell: ({ figures }) => {
    const { value, reason } = figures[key];
    return value === undefined ? <Unknown reason={reason} /> : show(value);
  },
  align: "right",
  className: FIGURES,
});

const SCOPE_COLUMNS: Array<PmListColumn<ScopeRow>> = [
  { header: "Scope", cell: (row) => <span className="font-medium">{row.name}</span>, mobile: "title" },
  scopeColumn("Total budget (₹)", "bac", wholeRupees),
  scopeColumn("Planned value (₹)", "pv", wholeRupees),
  scopeColumn("Earned value (₹)", "ev", wholeRupees),
  scopeColumn("Actual cost (₹)", "ac", wholeRupees),
  scopeColumn("Schedule variance (₹)", "sv", signedWholeRupees),
  scopeColumn("Cost variance (₹)", "cv", signedWholeRupees),
  scopeColumn("SPI", "spi", formatEvmIndex),
  scopeColumn("CPI", "cpi", formatEvmIndex),
];

export function EarnedValueByScope({
  position,
  figures,
}: {
  position: EvmPosition;
  /** The whole project's. */
  figures: Record<EvmFigureKey, EvmFigure>;
}) {
  const rows: ScopeRow[] = [
    ...position.lanes.map((lane) => ({
      id: lane.lane,
      name: LANE_LABELS[lane.lane],
      figures: laneEvmFigures(position, lane),
    })),
    { id: "project", name: "Whole project", figures },
  ];
  const reasons = [
    ...new Set(
      rows.flatMap((row) =>
        (["ev", "ac", "spi", "cpi"] as const).flatMap((key) => row.figures[key].reason ?? []),
      ),
    ),
  ];
  return (
    <section aria-label="By scope" className="space-y-3">
      <div className="flex items-center gap-2">
        <h2 className="text-[15px] font-semibold tracking-tight sm:text-base">By scope</h2>
        <Tip about="the figures by scope">
          Each line of the baseline counts as supply, civil or erection. A scope that is none of the three, such as
          testing, counts as supply. Supply is measured by its orders, clearances and receipts, civil and erection by
          what is certified or built.
        </Tip>
      </div>
      <PmDataList<ScopeRow>
        rows={rows}
        columns={SCOPE_COLUMNS}
        dense
        rowClassName={(row) => (row.id === "project" ? "font-semibold" : undefined)}
      />
      {reasons.length ? (
        <ul className="space-y-0.5 text-xs text-muted-foreground" aria-label="Why some figures are missing">
          {reasons.map((reason) => (
            <li key={reason}>— {reason}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/* ── By line ────────────────────────────────────────────────────────────────────────────────── */

const SOURCES: Record<ProgressSource, string> = {
  supply: "Orders to receipts",
  jmc: "JMC quantities",
  towers: "Tower Progress",
};

const percent = (value: number): string => value.toFixed(2);

/** Planned value itself is left to the Excel file: it is the budget times the planned share. */
const LINE_COLUMNS: Array<PmListColumn<EarnedLineRow>> = [
  { header: "Scope", cell: (line) => line.scope || "No scope", className: "whitespace-nowrap" },
  {
    header: "Category",
    cell: (line) => <span className="font-medium">{line.category || line.label}</span>,
    mobile: "title",
    className: "min-w-[10rem]",
  },
  { header: "Budget (₹)", cell: (line) => wholeRupees(line.budgetValue), align: "right", className: FIGURES },
  { header: "Planned (%)", cell: (line) => percent(line.plannedPct), align: "right", className: FIGURES },
  {
    header: "Earned (%)",
    cell: (line) => (line.earnedPct === undefined ? <Unknown reason={line.problem} /> : percent(line.earnedPct)),
    align: "right",
    className: FIGURES,
  },
  {
    header: "Earned value (₹)",
    cell: (line) =>
      line.earnedValue === undefined ? (
        <Unknown reason={line.problem} />
      ) : (
        <span className="font-semibold">{wholeRupees(line.earnedValue)}</span>
      ),
    align: "right",
    className: FIGURES,
  },
  {
    header: "Ahead of plan (₹)",
    cell: (line) =>
      line.ahead === undefined ? (
        <Unknown reason={line.problem} />
      ) : (
        <span className={cn(line.ahead < 0 && "font-medium text-rose-700")}>{signedWholeRupees(line.ahead)}</span>
      ),
    align: "right",
    className: FIGURES,
  },
  {
    header: "Waiting for certification (₹)",
    cell: (line) => (line.uncertifiedValue > 0 ? wholeRupees(line.uncertifiedValue) : "—"),
    align: "right",
    className: FIGURES,
  },
  {
    header: "Measured by",
    cell: (line) =>
      line.problem ? (
        <span className="text-[13px] text-amber-700">{line.problem}</span>
      ) : (
        <span className="text-[13px]">
          {/* A phone's card gives this a line of its own, without the heading. */}
          <span className="text-muted-foreground sm:hidden">Measured by: </span>
          {line.source ? SOURCES[line.source] : "—"}
        </span>
      ),
    mobile: "footer",
    className: "min-w-[11rem]",
  },
];

export function EarnedValueByLine({
  lines,
  filters,
  onFilters,
  empty,
}: {
  /** `null` when the lines are not known for the date on show. */
  lines: readonly EarnedLine[] | null;
  filters: EarnedLineFilters;
  onFilters: (filters: EarnedLineFilters) => void;
  /** Shown when `lines` is `null`. */
  empty: ReactNode;
}) {
  const rows = useMemo(() => earnedLineRows(lines ?? [], filters), [filters, lines]);
  const paging = usePaging(rows);
  if (!lines) return <div className="rounded-2xl border border-border/60 bg-card shadow-sm">{empty}</div>;

  const lanes = EXECUTION_LANES.filter((lane) => lines.some((line) => line.lane === lane));
  const isFiltered = filters.search !== "" || filters.lane !== "all" || filters.show !== "all";
  const clear = () => onFilters({ ...NO_EARNED_LINE_FILTERS, sort: filters.sort });
  const earned = rows.reduce((sum, line) => sum + (line.earnedValue ?? 0), 0);
  const budget = rows.reduce((sum, line) => sum + line.budgetValue, 0);

  return (
    <div className="space-y-3">
      <FilterBar
        search={{
          value: filters.search,
          onChange: (search) => onFilters({ ...filters, search }),
          placeholder: "Search scope or category",
        }}
        activeCount={(filters.lane !== "all" ? 1 : 0) + (filters.show !== "all" ? 1 : 0)}
        onClear={clear}
        summary={isFiltered ? `${rows.length.toLocaleString("en-IN")} of ${lines.length.toLocaleString("en-IN")} lines` : undefined}
      >
        <Select
          value={filters.lane}
          onValueChange={(lane) => onFilters({ ...filters, lane: lane as EarnedLineFilters["lane"] })}
        >
          <SelectTrigger aria-label="Measured as" className="text-left">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Supply, civil and erection</SelectItem>
            {lanes.map((lane) => (
              <SelectItem key={lane} value={lane}>
                {LANE_LABELS[lane]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={filters.show} onValueChange={(show) => onFilters({ ...filters, show: show as EarnedLineShow })}>
          <SelectTrigger aria-label="Which lines" className="text-left">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(EARNED_LINE_SHOWS) as EarnedLineShow[]).map((show) => (
              <SelectItem key={show} value={show}>
                {EARNED_LINE_SHOWS[show]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={filters.sort} onValueChange={(sort) => onFilters({ ...filters, sort: sort as EarnedLineSort })}>
          <SelectTrigger aria-label="Sort by" className="text-left">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(EARNED_LINE_SORTS) as EarnedLineSort[]).map((sort) => (
              <SelectItem key={sort} value={sort}>
                {EARNED_LINE_SORTS[sort]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FilterBar>
      <PmDataList<EarnedLineRow>
        rows={paging.rows}
        columns={LINE_COLUMNS}
        dense
        empty={
          <PmEmptyState
            icon={ListTree}
            title={isFiltered ? "No line matches" : "No lines"}
            description={
              isFiltered ? "Change the search or the filters to see the others." : "The plan in force has no lines."
            }
            action={
              isFiltered ? (
                <Button type="button" variant="outline" onClick={clear}>
                  Clear
                </Button>
              ) : undefined
            }
          />
        }
        foot={
          <PmTableFoot
            left={rows.length === 1 ? "1 line" : `${rows.length.toLocaleString("en-IN")} lines`}
            right={`Earned ₹${wholeRupees(earned)} of ₹${wholeRupees(budget)}`}
          />
        }
      />
      <Pager {...paging.pager} />
    </div>
  );
}
