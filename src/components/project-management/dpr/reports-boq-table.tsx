"use client";

/**
 * Daily Progress reports › BOQ progress › the lines, as one table (the user, 2026-12-15, of the card
 * per line: "remove this part and enhance as you can"). It replaces both the cards and the old "Full
 * detail" table underneath them:
 *
 *  - every line with its plan, actual, variance, achievement, a written **status** (behind, not
 *    worked, ahead, on plan, worked without a plan, completed), work to date with a bar against its
 *    BOQ, the balance, and the same figures in money (quantity × the BOQ rate);
 *  - **find** by SL No or words, and **show** only the lines behind, not worked, ahead, worked
 *    without a plan or completed; a finding of "Worth checking" can narrow it to its own lines;
 *  - a BOQ line split into sub-items is a group row with its figures rolled up in its own unit —
 *    its values are its lines' values added up — and folds, one level or all at once;
 *  - the foot totals the value of the lines shown.
 *
 * Props only. The rows (leaves under their groups, in breakdown order) and the groups' values come
 * from the reports view, so the table always shows what Export CSV gives.
 */

import { Fragment, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, CornerDownRight, Search, X } from "lucide-react";
import type { DprPeriodRow, DprScope } from "@/lib/project-management-dpr";
import type { DprBreakdownNode } from "@/lib/project-management-dpr-breakdown";
import { dprShortDate } from "@/lib/project-management-dpr-plan";
import { dprPeriodRowValue, formatDprRate, formatDprValue, type DprRateLookup } from "@/lib/project-management-dpr-values";
import { dprColumnsShown, type DprHiddenColumns } from "@/lib/project-management-dpr-columns";
import { dprColumnRuns } from "@/lib/project-management-dpr-columns-reports";
import { dprScopeTone, formatDisplayDate, formatPct, formatQtyAt } from "@/components/project-management/dpr/dpr-shell";
import { DprReportPill, DprReportZero, dprSlNoColumnWidth } from "@/components/project-management/dpr/reports-parts";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

const EPSILON = 1e-9;

/** A row of the table: a leaf line (`row`), or a group (`row` null) with its leaves' figures rolled up. */
export interface DprBoqProgressTableRow {
  node: DprBreakdownNode | null;
  row: DprPeriodRow | null;
  rolled: Record<string, number>;
}

/** A group's value: its leaf lines' values added up (money adds up across units; quantities do not). */
export interface DprBoqGroupValue {
  planned: number;
  actual: number;
  toDate: number;
  priced: number;
}

/** What a line's period says about it, in words — never colour alone. */
export type DprLineStatus = "Completed" | "Behind" | "Not worked" | "Ahead" | "On plan" | "Unplanned work" | "Not planned";

export function dprLineStatus(row: Pick<DprPeriodRow, "plannedQty" | "actualQty" | "progressPct">): DprLineStatus {
  if (row.progressPct !== null && row.progressPct >= 100 - EPSILON) return "Completed";
  if (row.plannedQty > EPSILON) {
    if (row.actualQty <= EPSILON) return "Not worked";
    if (row.actualQty < row.plannedQty - EPSILON) return "Behind";
    if (row.actualQty > row.plannedQty + EPSILON) return "Ahead";
    return "On plan";
  }
  return row.actualQty > EPSILON ? "Unplanned work" : "Not planned";
}

const STATUS_TONE: Record<DprLineStatus, "success" | "warning" | "danger" | "neutral"> = {
  Completed: "success",
  Ahead: "success",
  "On plan": "success",
  Behind: "danger",
  "Not worked": "danger",
  "Unplanned work": "warning",
  "Not planned": "neutral",
};

type ShowFilter = "all" | "behind" | "notWorked" | "ahead" | "unplanned" | "completed";

const SHOW_OPTIONS: ReadonlyArray<{ value: ShowFilter; label: string; matches: (status: DprLineStatus) => boolean }> = [
  { value: "all", label: "All lines", matches: () => true },
  { value: "behind", label: "Behind plan", matches: (status) => status === "Behind" || status === "Not worked" },
  { value: "notWorked", label: "Not worked", matches: (status) => status === "Not worked" },
  { value: "ahead", label: "Ahead or on plan", matches: (status) => status === "Ahead" || status === "On plan" },
  { value: "unplanned", label: "Worked without a plan", matches: (status) => status === "Unplanned work" },
  { value: "completed", label: "Completed (100% BOQ)", matches: (status) => status === "Completed" },
];

/** "7 Earthing system › 7.2 GI strip › Welding" — a row's tooltip. */
const describeNode = (node: DprBreakdownNode | null, fallback: string): string =>
  node
    ? [...node.ancestors.map((ancestor) => `${ancestor.slNo} ${ancestor.description}`.trim()), node.description].join(" › ")
    : fallback;

const numberCell = "truncate text-right text-sm tabular-nums";

/** The table's columns, in order (Settings › Columns: "report-boq-progress"), and each one's width in px. */
type BoqColumn =
  | "slNo"
  | "line"
  | "scope"
  | "unit"
  | "boqQty"
  | "planned"
  | "actual"
  | "variance"
  | "achievement"
  | "status"
  | "toDate"
  | "boqPct"
  | "balance"
  | "rate"
  | "plannedValue"
  | "valueDone"
  | "valueToDate"
  | "days"
  | "lastDay";

const BOQ_COLUMNS: ReadonlyArray<{ id: BoqColumn; width: number | null }> = [
  { id: "slNo", width: null },
  { id: "line", width: null },
  { id: "scope", width: 92 },
  { id: "unit", width: 64 },
  { id: "boqQty", width: 96 },
  { id: "planned", width: 96 },
  { id: "actual", width: 96 },
  { id: "variance", width: 96 },
  { id: "achievement", width: 88 },
  { id: "status", width: 120 },
  { id: "toDate", width: 96 },
  { id: "boqPct", width: 128 },
  { id: "balance", width: 96 },
  { id: "rate", width: 104 },
  { id: "plannedValue", width: 124 },
  { id: "valueDone", width: 124 },
  { id: "valueToDate", width: 124 },
  { id: "days", width: 60 },
  { id: "lastDay", width: 96 },
];

/** Work to date against the BOQ: the figure, and a thin bar beside it. */
function BoqShare({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="text-muted-foreground">—</span>;
  const width = Math.max(0, Math.min(100, pct));
  return (
    <span className="flex min-w-0 items-center justify-end gap-1.5">
      <span className="h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <span
          className="block h-full rounded-full"
          style={{
            width: `${pct > 0 ? Math.max(width, 3) : 0}%`,
            backgroundImage: pct >= 100 - EPSILON ? "linear-gradient(90deg, #34d399, #059669)" : "linear-gradient(90deg, #93c5fd, #2563eb)",
          }}
        />
      </span>
      <span className="w-12 shrink-0 text-right text-xs font-bold tabular-nums">{formatPct(pct)}</span>
    </span>
  );
}

function AchievementCell({ pct }: { pct: number | null }) {
  return pct === null ? (
    <span className="text-muted-foreground">—</span>
  ) : (
    <StatusBadge status="Achievement" tone={pct >= 100 ? "success" : pct >= 75 ? "warning" : "danger"}>
      {formatPct(pct)}
    </StatusBadge>
  );
}

export function DprBoqProgressTable({
  rows,
  groupValues,
  rates,
  decimalsFor,
  showScopes,
  scopeOf,
  focus,
  onClearFocus,
  hiddenColumns,
}: {
  rows: readonly DprBoqProgressTableRow[];
  groupValues: ReadonlyMap<string, DprBoqGroupValue>;
  rates: DprRateLookup;
  decimalsFor: (unit: string) => number;
  /** Every scope is shown: a Scope column. */
  showScopes: boolean;
  scopeOf: (boqItemId: string) => DprScope | undefined;
  /** A finding of "Worth checking" narrowing the table to its lines. */
  focus: { title: string; ids: readonly string[] } | null;
  onClearFocus: () => void;
  /** Settings › Columns: the columns hidden on this table ("report-boq-progress"). */
  hiddenColumns?: DprHiddenColumns;
}) {
  const [search, setSearch] = useState("");
  const [show, setShow] = useState<ShowFilter>("all");
  /** Groups folded shut, by node id. */
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());

  const groupIds = useMemo(() => rows.filter((entry) => !entry.row && entry.node).map((entry) => entry.node!.id), [rows]);
  const filtering = Boolean(search.trim()) || show !== "all" || focus !== null;

  /**
   * The rows shown: the lines that pass find, show and a finding's focus, each with the groups above
   * it; with nothing narrowing, every row less those under a folded group.
   */
  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const matcher = SHOW_OPTIONS.find((option) => option.value === show)!.matches;
    const focusIds = focus ? new Set(focus.ids) : null;
    const keep = new Set<string>();
    const parentOf = new Map(rows.filter((entry) => entry.node).map((entry) => [entry.node!.id, entry.node!.parentId]));
    for (const entry of rows) {
      if (!entry.row) continue;
      const id = entry.row.id;
      if (focusIds && !focusIds.has(id) && !(entry.node && entry.node.ancestors.length > 0 && focusIds.has(entry.node.boqItemId))) continue;
      if (!matcher(dprLineStatus(entry.row))) continue;
      if (needle) {
        const words = `${entry.row.boqSlNo} ${entry.row.erpSlNo ?? ""} ${entry.row.description} ${entry.row.unit} ${describeNode(entry.node, "")}`.toLowerCase();
        if (!words.includes(needle)) continue;
      }
      keep.add(id);
      for (let parentId = entry.node?.parentId ?? null; parentId; parentId = parentOf.get(parentId) ?? null) {
        keep.add(parentId);
      }
    }
    const keyOf = (entry: DprBoqProgressTableRow) => entry.node?.id ?? entry.row?.id ?? "";
    if (filtering) return rows.filter((entry) => keep.has(keyOf(entry)));
    // Nothing narrows it: the fold applies.
    const hidden = new Set<string>();
    return rows.filter((entry) => {
      const parentId = entry.node?.parentId ?? null;
      const id = keyOf(entry);
      if (parentId && (hidden.has(parentId) || collapsed.has(parentId))) {
        hidden.add(id);
        return false;
      }
      return true;
    });
  }, [rows, search, show, focus, filtering, collapsed]);

  const shownLines = shown.filter((entry) => entry.row);
  /** The value of the lines shown, added up (lines with no rate counted beside it). */
  const totals = useMemo(() => {
    const total = { planned: 0, actual: 0, toDate: 0, priced: 0, unpriced: 0 };
    for (const entry of shownLines) {
      const value = dprPeriodRowValue(entry.row!, rates);
      if (value.rate === null) {
        total.unpriced += 1;
        continue;
      }
      total.priced += 1;
      total.planned += value.planned ?? 0;
      total.actual += value.actual ?? 0;
      total.toDate += value.toDate ?? 0;
    }
    return total;
  }, [shownLines, rates]);

  const toggle = (id: string) =>
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const slNoWidth = dprSlNoColumnWidth(rows.map((entry) => entry.row?.boqSlNo ?? entry.node?.slNo));
  /** The columns shown: Settings › Columns, and Scope only while every scope is shown. */
  const columns = useMemo(() => {
    const shownColumn = dprColumnsShown(hiddenColumns, "report-boq-progress");
    return BOQ_COLUMNS.filter((column) => shownColumn(column.id) && (column.id !== "scope" || showScopes));
  }, [hiddenColumns, showScopes]);
  // The fixed columns, and at least 260px for the line's name.
  const minWidth = slNoWidth + 260 + columns.reduce((sum, column) => sum + (column.width ?? 0), 0);
  /** Each column's heading. */
  const headOf: Record<BoqColumn, ReactNode> = {
    slNo: <TableHead className="truncate">SL No</TableHead>,
    line: <TableHead className="truncate">BOQ line</TableHead>,
    scope: <TableHead className="truncate">Scope</TableHead>,
    unit: <TableHead className="truncate">Unit</TableHead>,
    boqQty: <TableHead className="truncate text-right">BOQ qty</TableHead>,
    planned: (
      <TableHead className="truncate text-right" title="Projected for the period">
        Planned
      </TableHead>
    ),
    actual: (
      <TableHead className="truncate text-right" title="Counted actual in the period">
        Actual
      </TableHead>
    ),
    variance: (
      <TableHead className="truncate text-right" title="Actual less planned">
        Variance
      </TableHead>
    ),
    achievement: (
      <TableHead className="truncate text-right" title="Achievement: actual ÷ planned">
        Ach.
      </TableHead>
    ),
    status: (
      <TableHead className="truncate" title="What the period says about the line">
        Status
      </TableHead>
    ),
    toDate: (
      <TableHead className="truncate text-right" title="Cumulative actual up to the period's end">
        To date
      </TableHead>
    ),
    boqPct: (
      <TableHead className="truncate text-right" title="To date as a share of the BOQ quantity">
        % of BOQ
      </TableHead>
    ),
    balance: (
      <TableHead className="truncate text-right" title="BOQ quantity less to date">
        Balance
      </TableHead>
    ),
    rate: (
      <TableHead className="truncate text-right" title="The BOQ rate per unit">
        Rate
      </TableHead>
    ),
    plannedValue: (
      <TableHead className="truncate text-right" title="Planned × rate">
        Planned value
      </TableHead>
    ),
    valueDone: (
      <TableHead className="truncate text-right" title="Actual in the period × rate">
        Value done
      </TableHead>
    ),
    valueToDate: (
      <TableHead className="truncate text-right" title="To date × rate">
        Value to date
      </TableHead>
    ),
    days: (
      <TableHead className="truncate text-right" title="Days worked in the period">
        Days
      </TableHead>
    ),
    lastDay: (
      <TableHead className="truncate" title="The last day worked in the period">
        Last day
      </TableHead>
    ),
  };
  /** The cells of a row, by column, in the order shown. */
  const cellsOf = (cells: Record<BoqColumn, ReactNode>) =>
    columns.map((column) => <Fragment key={column.id}>{cells[column.id]}</Fragment>);

  return (
    <div>
      {/* Find, show, fold — one line, wrapping only on a narrow screen. */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border/60 px-3 py-3 sm:px-5">
        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Find a line"
            placeholder="Find SL No or words…"
            className="h-9 rounded-[11px] pl-9"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <Select value={show} onValueChange={(next) => setShow(next as ShowFilter)}>
          <SelectTrigger aria-label="Show lines" className="h-9 w-[9.5rem] shrink-0 rounded-[11px] text-left text-sm sm:w-[12.5rem]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SHOW_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {groupIds.length > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 shrink-0 rounded-[11px] px-3 text-xs font-semibold max-sm:w-9 max-sm:px-0"
            disabled={filtering}
            aria-label={collapsed.size > 0 ? "Expand all" : "Collapse all"}
            title={filtering ? "Every match is shown open while the list is narrowed" : collapsed.size > 0 ? "Expand all" : "Collapse all"}
            onClick={() => setCollapsed(collapsed.size > 0 ? new Set() : new Set(groupIds))}
          >
            {collapsed.size > 0 ? <ChevronsUpDown className="h-3.5 w-3.5 sm:mr-1" /> : <ChevronsDownUp className="h-3.5 w-3.5 sm:mr-1" />}
            <span className="max-sm:hidden">{collapsed.size > 0 ? "Expand all" : "Collapse all"}</span>
          </Button>
        ) : null}
        {focus ? (
          <span className="inline-flex min-w-0 items-center gap-1 rounded-full border border-amber-200 bg-amber-50 py-0.5 pl-2.5 pr-1 text-xs font-bold text-amber-800">
            <span className="truncate">Worth checking: {focus.title}</span>
            <button
              type="button"
              aria-label="Show every line again"
              title="Show every line again"
              className="rounded-full p-0.5 hover:bg-amber-100"
              onClick={onClearFocus}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </span>
        ) : null}
        <span className="ml-auto max-sm:hidden">
          <DprReportPill tone="neutral">
            {shownLines.length === rows.filter((entry) => entry.row).length
              ? `${shownLines.length} line${shownLines.length === 1 ? "" : "s"}`
              : `${shownLines.length} of ${rows.filter((entry) => entry.row).length} lines`}
          </DprReportPill>
        </span>
      </div>

      {shownLines.length === 0 ? (
        <DprReportZero
          icon={Search}
          colours={["#6ee7b7", "#059669"]}
          glow={["rgba(110, 231, 183, 0.45)", "rgba(147, 197, 253, 0.45)"]}
          title="No line matches"
          text="Clear the search, or show all lines."
        />
      ) : (
        <Table stickyHeader containerClassName="max-h-[70vh]" className="table-fixed" style={{ minWidth }}>
          <colgroup>
            {columns.map((column) =>
              column.id === "slNo" ? (
                <col key={column.id} style={{ width: slNoWidth }} />
              ) : column.width === null ? (
                <col key={column.id} />
              ) : (
                <col key={column.id} style={{ width: column.width }} />
              ),
            )}
          </colgroup>
          <TableHeader>
            <TableRow>
              {columns.map((column) => (
                <Fragment key={column.id}>{headOf[column.id]}</Fragment>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map(({ node, row, rolled }) => {
              if (!row) {
                // A group: its leaves' figures rolled up in its own unit; its values its lines' added up.
                if (!node) return null;
                const unit = node.unit ?? "";
                const qty = (value: number) => formatQtyAt(value, Math.max(decimalsFor(unit), 3));
                const planned = rolled.plannedQty ?? 0;
                const actual = rolled.actualQty ?? 0;
                const cumulative = rolled.cumulativeQty ?? 0;
                const varianceQty = actual - planned;
                const value = groupValues.get(node.id);
                const money = (amount: number | undefined) => (value && value.priced > 0 ? formatDprValue(amount ?? 0) : "—");
                const open = filtering || !collapsed.has(node.id);
                return (
                  <TableRow
                    key={node.id}
                    className={cn("cursor-pointer bg-muted/40 hover:bg-muted/60")}
                    onClick={() => (filtering ? undefined : toggle(node.id))}
                  >
                    {cellsOf({
                      slNo: (
                    <TableCell className="truncate text-sm font-bold tabular-nums" title={node.slNo}>
                      {node.slNo || "—"}
                    </TableCell>
                      ),
                      line: (
                    <TableCell className="text-sm" title={`${describeNode(node, "")} — rolled up from its sub-items`}>
                      <span className="flex min-w-0 items-center gap-1" style={node.depth > 0 ? { paddingLeft: node.depth * 16 } : undefined}>
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-label={`${open ? "Fold" : "Open"} ${node.slNo || "this line"}`}
                          disabled={filtering}
                          onClick={(event) => {
                            event.stopPropagation();
                            toggle(node.id);
                          }}
                          className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                        >
                          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>
                        <span className="min-w-0 truncate font-semibold">{node.description || "BOQ line"}</span>
                      </span>
                    </TableCell>
                      ),
                      scope: (
                      <TableCell className="py-1.5">
                        <StatusBadge status={node.scope} tone={dprScopeTone(node.scope)} />
                      </TableCell>
                      ),
                      unit: (
                    <TableCell className="truncate text-sm font-medium" title={unit}>
                      {unit || "—"}
                    </TableCell>
                      ),
                      boqQty: <TableCell className={cn(numberCell, "font-medium")}>{node.qty > 0 ? qty(node.qty) : "—"}</TableCell>,
                      planned: <TableCell className={cn(numberCell, "font-medium")}>{qty(planned)}</TableCell>,
                      actual: <TableCell className={cn(numberCell, "font-semibold")}>{qty(actual)}</TableCell>,
                      variance: (
                    <TableCell className={cn(numberCell, varianceQty < -EPSILON ? "text-rose-600" : varianceQty > EPSILON ? "text-emerald-600" : "")}>
                      {`${varianceQty > EPSILON ? "+" : ""}${qty(varianceQty)}`}
                    </TableCell>
                      ),
                      achievement: (
                    <TableCell className="whitespace-nowrap text-right">
                      <AchievementCell pct={planned > EPSILON ? (actual / planned) * 100 : null} />
                    </TableCell>
                      ),
                      status: <TableCell className="truncate text-xs text-muted-foreground">Its sub-items</TableCell>,
                      toDate: <TableCell className={cn(numberCell, "font-medium")}>{qty(cumulative)}</TableCell>,
                      boqPct: (
                    <TableCell className="text-right">
                      <BoqShare pct={node.qty > 0 ? (cumulative / node.qty) * 100 : null} />
                    </TableCell>
                      ),
                      balance: <TableCell className={numberCell}>{node.qty > 0 ? qty(Math.max(node.qty - cumulative, 0)) : "—"}</TableCell>,
                      rate: (
                    <TableCell className={cn(numberCell, "text-muted-foreground")} title="Its values are its lines' values added up">
                      —
                    </TableCell>
                      ),
                      plannedValue: <TableCell className={cn(numberCell, "font-medium")}>{money(value?.planned)}</TableCell>,
                      valueDone: <TableCell className={cn(numberCell, "font-semibold")}>{money(value?.actual)}</TableCell>,
                      valueToDate: <TableCell className={cn(numberCell, "font-medium")}>{money(value?.toDate)}</TableCell>,
                      days: <TableCell className={cn(numberCell, "text-muted-foreground")}>—</TableCell>,
                      lastDay: <TableCell className="truncate text-sm text-muted-foreground">—</TableCell>,
                    })}
                  </TableRow>
                );
              }
              const qty = (value: number) => formatQtyAt(value, decimalsFor(row.unit));
              const status = dprLineStatus(row);
              const value = dprPeriodRowValue(row, rates);
              const money = (amount: number | null) => (amount === null ? <span className="text-muted-foreground">—</span> : formatDprValue(amount));
              const scope = scopeOf(row.id);
              const depth = node?.depth ?? 0;
              return (
                <TableRow key={row.id}>
                  {cellsOf({
                    slNo: (
                  <TableCell className="truncate text-sm font-semibold tabular-nums" title={row.boqSlNo}>
                    {row.boqSlNo || row.erpSlNo || "—"}
                  </TableCell>
                    ),
                    line: (
                  <TableCell className="text-sm" title={describeNode(node, row.description)}>
                    <span className="flex min-w-0 items-center gap-1" style={depth > 0 ? { paddingLeft: depth * 16 } : undefined}>
                      {depth > 0 ? <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
                      <span className="min-w-0 truncate">{row.description || "BOQ line"}</span>
                    </span>
                  </TableCell>
                    ),
                    scope: <TableCell className="py-1.5">{scope ? <StatusBadge status={scope} tone={dprScopeTone(scope)} /> : null}</TableCell>,
                    unit: (
                  <TableCell className="truncate text-sm" title={row.unit}>
                    {row.unit || "—"}
                  </TableCell>
                    ),
                    boqQty: <TableCell className={numberCell}>{row.boqQty > 0 ? qty(row.boqQty) : "—"}</TableCell>,
                    planned: <TableCell className={numberCell}>{qty(row.plannedQty)}</TableCell>,
                    actual: <TableCell className={cn(numberCell, "font-semibold", row.actualQty > EPSILON && "text-emerald-700")}>{qty(row.actualQty)}</TableCell>,
                    variance: (
                  <TableCell className={cn(numberCell, row.varianceQty < -EPSILON ? "text-rose-600" : row.varianceQty > EPSILON ? "text-emerald-600" : "")}>
                    {`${row.varianceQty > EPSILON ? "+" : ""}${qty(row.varianceQty)}`}
                  </TableCell>
                    ),
                    achievement: (
                  <TableCell className="whitespace-nowrap text-right">
                    <AchievementCell pct={row.achievementPct} />
                  </TableCell>
                    ),
                    status: (
                  <TableCell className="py-1.5">
                    <DprReportPill tone={STATUS_TONE[status]}>{status}</DprReportPill>
                  </TableCell>
                    ),
                    toDate: <TableCell className={numberCell}>{qty(row.cumulativeQty)}</TableCell>,
                    boqPct: (
                  <TableCell className="text-right">
                    <BoqShare pct={row.progressPct} />
                  </TableCell>
                    ),
                    balance: <TableCell className={numberCell}>{row.boqQty > 0 ? qty(row.balanceQty) : "—"}</TableCell>,
                    rate: (
                  <TableCell className={cn(numberCell, "text-muted-foreground")} title={value.rate === null ? "This BOQ line has no rate" : undefined}>
                    {formatDprRate(value.rate)}
                  </TableCell>
                    ),
                    plannedValue: <TableCell className={numberCell}>{money(value.planned)}</TableCell>,
                    valueDone: <TableCell className={cn(numberCell, "font-semibold")}>{money(value.actual)}</TableCell>,
                    valueToDate: <TableCell className={numberCell}>{money(value.toDate)}</TableCell>,
                    days: <TableCell className={numberCell}>{row.workedDays || "—"}</TableCell>,
                    lastDay: (
                  <TableCell className="truncate text-sm tabular-nums" title={row.lastWorkedDate ? formatDisplayDate(row.lastWorkedDate) : undefined}>
                    {row.lastWorkedDate ? dprShortDate(row.lastWorkedDate) : "—"}
                  </TableCell>
                    ),
                  })}
                </TableRow>
              );
            })}
            {/* The value of the lines shown, added up. */}
            <TableRow className="border-t-2 border-border/60 bg-muted/40 font-semibold hover:bg-muted/40">
              {dprColumnRuns(
                columns.map((column) => column.id),
                (id) => id === "rate" || id === "plannedValue" || id === "valueDone" || id === "valueToDate",
              ).map((run, index) =>
                !run.own ? (
                  index === 0 ? (
                    <TableCell key={run.id} colSpan={run.span} className="text-sm font-bold">
                      Total of the lines shown
                      {totals.unpriced > 0 ? (
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          · {totals.unpriced} line{totals.unpriced === 1 ? "" : "s"} with no rate left out
                        </span>
                      ) : null}
                    </TableCell>
                  ) : (
                    <TableCell key={run.id} colSpan={run.span} />
                  )
                ) : run.id === "rate" ? (
                  <TableCell key={run.id} className={cn(numberCell, "text-muted-foreground")}>—</TableCell>
                ) : run.id === "plannedValue" ? (
                  <TableCell key={run.id} className={cn(numberCell, "font-bold")}>{totals.priced > 0 ? formatDprValue(totals.planned) : "—"}</TableCell>
                ) : run.id === "valueDone" ? (
                  <TableCell key={run.id} className={cn(numberCell, "font-extrabold text-emerald-700")}>{totals.priced > 0 ? formatDprValue(totals.actual) : "—"}</TableCell>
                ) : (
                  <TableCell key={run.id} className={cn(numberCell, "font-bold")}>{totals.priced > 0 ? formatDprValue(totals.toDate) : "—"}</TableCell>
                ),
              )}
            </TableRow>
          </TableBody>
        </Table>
      )}
    </div>
  );
}
