"use client";

/**
 * Daily Progress reports › Projection vs progress (the user, 2026-12-15: "i want a report like where
 * i can see this that period what the projection is given and what the progress keep all details
 * like all values qty what ever is need to be there").
 *
 * Every projection given whose period touches the report's period, under its record (one period of
 * one scope), oldest first: the quantity given and as revised, the work done in the projection's own
 * period, what is over or short and still to do, the days worked, and each of those in money at the
 * BOQ rate; beside it, the BOQ line against its own quantity. A record's row adds up its values and
 * opens the record; the last row adds up every line shown.
 *
 * Props only — the figures come from `buildDprProjectionVsProgress`.
 */

import { Fragment, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { GitCompareArrows, Search } from "lucide-react";
import { DPR_BASE_PATH } from "@/lib/project-management-dpr";
import { DPR_PERIOD_LABELS } from "@/lib/project-management-dpr-plan";
import type {
  DprProjectionResult,
  DprProjectionVsProgressGroup,
  DprProjectionVsProgressRow,
  DprProjectionVsProgressSummary,
} from "@/lib/project-management-dpr-reports";
import { formatDprRate, formatDprValue, formatDprValueCompact } from "@/lib/project-management-dpr-values";
import { dprColumnsShown, type DprHiddenColumns } from "@/lib/project-management-dpr-columns";
import { dprColumnRuns } from "@/lib/project-management-dpr-columns-reports";
import { dprHref, dprScopeTone, formatDisplayDate, formatPct, formatQtyAt, formatRangeCompact } from "@/components/project-management/dpr/dpr-shell";
import {
  DprReportCard,
  DprReportPill,
  DprReportZero,
  DprStat,
  DprStatStrip,
  dprSlNoColumnWidth,
} from "@/components/project-management/dpr/reports-parts";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { StatusTone } from "@/lib/status-tone";
import { cn } from "@/lib/utils";

const COLOURS: [string, string] = ["#a5b4fc", "#4f46e5"];
const numberCell = "truncate text-right text-sm tabular-nums";
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const STATUS_TONE = { upcoming: "neutral", running: "success", ended: "neutral" } as const;
const STATUS_TEXT = { upcoming: "Upcoming", running: "Running", ended: "Ended" } as const;
const RESULT_TONE: Record<DprProjectionResult, StatusTone> = {
  Met: "success",
  Short: "warning",
  "Not worked": "danger",
  Running: "info",
  Upcoming: "neutral",
};
const RESULT_TIP: Record<DprProjectionResult, string> = {
  Met: "The work done in its period reached the projection",
  Short: "Its period ended with some work done, short of the projection",
  "Not worked": "Its period ended with nothing done",
  Running: "Its period is running: not judged yet",
  Upcoming: "Its period has not started",
};

type ShowFilter = "all" | "behind" | "met" | "short" | "notWorked" | "running" | "upcoming" | "revised";
const SHOW_OPTIONS: { value: ShowFilter; label: string; matches: (row: DprProjectionVsProgressRow) => boolean }[] = [
  { value: "all", label: "All projections", matches: () => true },
  { value: "behind", label: "Short or not worked", matches: (row) => row.result === "Short" || row.result === "Not worked" },
  { value: "met", label: "Met", matches: (row) => row.result === "Met" },
  { value: "short", label: "Short", matches: (row) => row.result === "Short" },
  { value: "notWorked", label: "Not worked", matches: (row) => row.result === "Not worked" },
  { value: "running", label: "Running", matches: (row) => row.result === "Running" },
  { value: "upcoming", label: "Upcoming", matches: (row) => row.result === "Upcoming" },
  { value: "revised", label: "Revised", matches: (row) => row.revisions > 0 },
];

/**
 * Achievement as a tone, as BOQ progress colours it — once the period has ended. A projection still
 * running or to come is not judged yet, so its share so far stays grey.
 */
const achievementTone = (pct: number, judged = true): StatusTone =>
  !judged ? "neutral" : pct >= 100 ? "success" : pct >= 75 ? "warning" : "danger";

/** A signed amount in money, compact: "+₹1.25 L", "−₹40,000". */
const signedCompact = (value: number): string =>
  `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatDprValueCompact(Math.abs(value))}`;
const signedValue = (value: number | null): string =>
  value === null ? "—" : `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatDprValue(Math.abs(value))}`;

/** Σ of the values over some lines, and their achievement by the module's rule. */
function totalsOf(rows: readonly DprProjectionVsProgressRow[]) {
  let projectedValue = 0;
  let doneValue = 0;
  let varianceValue = 0;
  let balanceValue = 0;
  let unpriced = 0;
  for (const row of rows) {
    if (row.rate === null) unpriced += 1;
    projectedValue += row.projectedValue ?? 0;
    doneValue += row.doneValue ?? 0;
    varianceValue += row.varianceValue ?? 0;
    balanceValue += row.balanceValue ?? 0;
  }
  const projected = rows.filter((row) => row.projectedQty > 0);
  const achievementPct =
    projected.length === 0
      ? null
      : unpriced === 0 && projectedValue > 0
        ? (doneValue / projectedValue) * 100
        : projected.reduce((sum, row) => sum + (row.achievementPct ?? 0), 0) / projected.length;
  return {
    projectedValue,
    doneValue,
    varianceValue,
    balanceValue,
    unpriced,
    priced: rows.length - unpriced,
    achievementPct,
    met: rows.filter((row) => row.result === "Met").length,
  };
}

/** The table's columns, in order (Settings › Columns: "report-projection-vs-progress"), and widths in px. */
type VersusColumn =
  | "slNo"
  | "line"
  | "scope"
  | "unit"
  | "given"
  | "projected"
  | "done"
  | "overShort"
  | "toDo"
  | "achievement"
  | "result"
  | "days"
  | "lastDay"
  | "rate"
  | "projectedValue"
  | "valueDone"
  | "overShortValue"
  | "toDoValue"
  | "boqQty"
  | "toDate"
  | "boqPct"
  | "boqBalance";

const VERSUS_COLUMNS: ReadonlyArray<{ id: VersusColumn; width: number | null }> = [
  { id: "slNo", width: null },
  { id: "line", width: null },
  { id: "scope", width: 92 },
  { id: "unit", width: 64 },
  { id: "given", width: 88 },
  { id: "projected", width: 112 },
  { id: "done", width: 96 },
  { id: "overShort", width: 124 },
  { id: "toDo", width: 120 },
  { id: "achievement", width: 88 },
  { id: "result", width: 112 },
  { id: "days", width: 64 },
  { id: "lastDay", width: 120 },
  { id: "rate", width: 110 },
  { id: "projectedValue", width: 150 },
  { id: "valueDone", width: 140 },
  { id: "overShortValue", width: 168 },
  { id: "toDoValue", width: 156 },
  { id: "boqQty", width: 100 },
  { id: "toDate", width: 128 },
  { id: "boqPct", width: 96 },
  { id: "boqBalance", width: 120 },
];

/** On a record's row and the total, the columns with a figure of their own; the rest are spanned. */
const SPAN_OWN: ReadonlySet<string> = new Set(["achievement", "result", "projectedValue", "valueDone", "overShortValue", "toDoValue"]);

export function DprProjectionProgressView({
  groups,
  summary,
  mappingId,
  decimalsFor,
  showScopes,
  subtitle,
  periodNoun,
  hiddenColumns,
}: {
  groups: readonly DprProjectionVsProgressGroup[];
  summary: DprProjectionVsProgressSummary;
  mappingId: string;
  decimalsFor: (unit: string) => number;
  showScopes: boolean;
  subtitle: string;
  periodNoun: string;
  /** Settings › Columns: the columns hidden on this table ("report-projection-vs-progress"). */
  hiddenColumns?: DprHiddenColumns;
}) {
  const [search, setSearch] = useState("");
  /** The columns shown: Settings › Columns, and Scope only while every scope is shown. */
  const columns = useMemo(() => {
    const shownColumn = dprColumnsShown(hiddenColumns, "report-projection-vs-progress");
    return VERSUS_COLUMNS.filter((column) => shownColumn(column.id) && (column.id !== "scope" || showScopes));
  }, [hiddenColumns, showScopes]);
  const [show, setShow] = useState<ShowFilter>("all");
  const recordHref = (key: string) => dprHref(`${DPR_BASE_PATH}/targets`, mappingId, { view: "list", record: key });

  const allRows = useMemo(() => groups.flatMap((group) => group.rows), [groups]);
  const revised = useMemo(() => allRows.filter((row) => row.revisions > 0).length, [allRows]);
  /** The groups with the lines the find box and the Show filter leave, empty groups dropped. */
  const shown = useMemo(() => {
    const words = search.trim().toLowerCase();
    const matches = SHOW_OPTIONS.find((option) => option.value === show)?.matches ?? (() => true);
    return groups
      .map((group) => ({
        group,
        rows: group.rows.filter(
          (row) =>
            matches(row) &&
            (!words || row.boqSlNo.toLowerCase().includes(words) || row.description.toLowerCase().includes(words)),
        ),
      }))
      .filter((entry) => entry.rows.length > 0);
  }, [groups, search, show]);
  const shownRows = useMemo(() => shown.flatMap((entry) => entry.rows), [shown]);
  const grand = useMemo(() => totalsOf(shownRows), [shownRows]);

  if (groups.length === 0) {
    return (
      <DprReportCard icon={GitCompareArrows} colours={COLOURS} title="Projection vs progress" subtitle={subtitle}>
        <DprReportZero
          icon={GitCompareArrows}
          colours={COLOURS}
          glow={["rgba(165, 180, 252, 0.55)", "rgba(110, 231, 183, 0.4)"]}
          title={`No projection touches this ${periodNoun}`}
          text="Projections set in Projections show here, each against the work done in its own period."
        />
      </DprReportCard>
    );
  }

  const slNoWidth = dprSlNoColumnWidth(allRows.map((row) => row.boqSlNo));
  // The line's name takes what is left, at least 240px; every other column is fixed.
  const minWidth = slNoWidth + 240 + columns.reduce((sum, column) => sum + (column.width ?? 0), 0);
  const columnIds = columns.map((column) => column.id);
  /** A record's row and the total: the record (or the label) spans what has no figure of its own. */
  const spanRuns = dprColumnRuns(columnIds, (id) => SPAN_OWN.has(id));
  const cellsOf = (cells: Record<VersusColumn, ReactNode>) => columns.map((column) => <Fragment key={column.id}>{cells[column.id]}</Fragment>);
  const unpricedNote = summary.unpriced > 0 ? `${plural(summary.unpriced, "line")} with no rate left out` : null;
  const achievementBasis = summary.unpriced === 0 ? "value done ÷ projected value" : "average of each line's %";

  return (
    <div className="space-y-4">
      <DprStatStrip label="Figures at a glance" columns={8}>
        <DprStat
          accent="#4f46e5"
          label="Projections"
          value={String(summary.lines)}
          detail={`in ${plural(summary.records, "record")} · ${revised} revised`}
        />
        <DprStat
          accent="#2563eb"
          label="Projected value"
          value={<span title={formatDprValue(summary.projectedValue)}>{formatDprValueCompact(summary.projectedValue)}</span>}
          detail={unpricedNote ?? "projected qty × BOQ rate"}
        />
        <DprStat
          accent="#059669"
          label="Value done"
          value={<span title={formatDprValue(summary.doneValue)}>{formatDprValueCompact(summary.doneValue)}</span>}
          valueClassName="text-emerald-600"
          detail="in each projection's own period"
        />
        <DprStat
          accent="#e11d48"
          label="Over / short"
          value={<span title={signedValue(summary.varianceValue)}>{signedCompact(summary.varianceValue)}</span>}
          valueClassName={summary.varianceValue < 0 ? "text-rose-600" : summary.varianceValue > 0 ? "text-emerald-600" : undefined}
          detail="ended projections: done less projected"
        />
        <DprStat
          accent="#d97706"
          label="Still to do"
          value={<span title={formatDprValue(summary.balanceValue)}>{formatDprValueCompact(summary.balanceValue)}</span>}
          detail="of the projections, in money"
        />
        <DprStat
          accent="#0891b2"
          label="Achievement"
          value={summary.achievementPct === null ? "—" : formatPct(summary.achievementPct)}
          detail={achievementBasis}
        />
        <DprStat
          accent="#16a34a"
          label="Met"
          value={`${summary.met} / ${summary.lines}`}
          detail={`${summary.running} running · ${summary.upcoming} to come`}
        />
        <DprStat
          accent="#be123c"
          label="Short"
          value={String(summary.short + summary.notWorked)}
          valueClassName={summary.short + summary.notWorked > 0 ? "text-rose-600" : undefined}
          detail={`${summary.notWorked} with no work at all`}
        />
      </DprStatStrip>

      <DprReportCard
        icon={GitCompareArrows}
        colours={COLOURS}
        title="Projection vs progress"
        subtitle={subtitle}
        aside={<DprReportPill tone="neutral">{plural(summary.lines, "projection")}</DprReportPill>}
      >
        {/* Find and show — one line, wrapping only on a narrow screen. */}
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
            <SelectTrigger aria-label="Show projections" className="h-9 w-[9.5rem] shrink-0 rounded-[11px] text-left text-sm sm:w-[12.5rem]">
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
          <span className="ml-auto max-sm:hidden">
            <DprReportPill tone="neutral">
              {shownRows.length === allRows.length ? plural(allRows.length, "line") : `${shownRows.length} of ${allRows.length} lines`}
            </DprReportPill>
          </span>
        </div>

        {shownRows.length === 0 ? (
          <DprReportZero
            icon={Search}
            colours={COLOURS}
            glow={["rgba(165, 180, 252, 0.55)", "rgba(147, 197, 253, 0.45)"]}
            title="No projection matches"
            text="Clear the search, or show all projections."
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
                {cellsOf({
                  slNo: <TableHead className="truncate">SL No</TableHead>,
                  line: <TableHead className="truncate">BOQ line</TableHead>,
                  scope: <TableHead className="truncate">Scope</TableHead>,
                  unit: <TableHead className="truncate">Unit</TableHead>,
                  given: <TableHead className="truncate text-right" title="The quantity as first given">Given</TableHead>,
                  projected: <TableHead className="truncate text-right" title="The projection as it stands, after any revisions">Projected</TableHead>,
                  done: <TableHead className="truncate text-right" title="Counted in the projection's own period">Done</TableHead>,
                  overShort: <TableHead className="truncate text-right" title="Done less projected: below zero is short">Over / short</TableHead>,
                  toDo: <TableHead className="truncate text-right" title="What is left of the projection">Still to do</TableHead>,
                  achievement: <TableHead className="truncate text-right" title="Done ÷ projected">Ach.</TableHead>,
                  result: <TableHead className="truncate">Result</TableHead>,
                  days: <TableHead className="truncate text-right" title="Days with work in the projection's period">Days</TableHead>,
                  lastDay: <TableHead className="truncate" title="The last day worked in the projection's period">Last worked</TableHead>,
                  rate: <TableHead className="truncate text-right" title="The BOQ rate per unit">Rate</TableHead>,
                  projectedValue: <TableHead className="truncate text-right" title="Projected × rate">Projected value</TableHead>,
                  valueDone: <TableHead className="truncate text-right" title="Done × rate">Value done</TableHead>,
                  overShortValue: <TableHead className="truncate text-right" title="Over / short × rate">Over / short value</TableHead>,
                  toDoValue: <TableHead className="truncate text-right" title="Still to do × rate">Still-to-do value</TableHead>,
                  boqQty: <TableHead className="truncate text-right" title="The BOQ line's own quantity">BOQ qty</TableHead>,
                  toDate: <TableHead className="truncate text-right" title="Everything counted on the line so far">Done to date</TableHead>,
                  boqPct: <TableHead className="truncate text-right" title="Done to date ÷ BOQ quantity">% of BOQ</TableHead>,
                  boqBalance: <TableHead className="truncate text-right" title="BOQ quantity less done to date">BOQ balance</TableHead>,
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map(({ group, rows }) => {
                const totals = totalsOf(rows);
                const { record } = group;
                return (
                  <Fragment key={record.key}>
                    {/* The record: its period and status, and its lines' values added up. */}
                    <TableRow className="bg-indigo-50/60 hover:bg-indigo-50/80">
                      {spanRuns.map((run, index) => {
                        if (!run.own && index > 0) return <TableCell key={run.id} colSpan={run.span} />;
                        if (!run.own) return (
                      <TableCell key={run.id} colSpan={run.span} className="py-1.5">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-sm font-extrabold tabular-nums text-indigo-900">
                            {formatRangeCompact(record.startDate, record.endDate)}
                          </span>
                          <span className="shrink-0 text-xs font-semibold text-muted-foreground">
                            {DPR_PERIOD_LABELS[record.periodType] ?? "Custom"}
                          </span>
                          {showScopes ? <StatusBadge status={record.scope} tone={dprScopeTone(record.scope)} /> : null}
                          <DprReportPill tone={STATUS_TONE[record.status]}>{STATUS_TEXT[record.status]}</DprReportPill>
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {rows.length === group.rows.length ? plural(rows.length, "line") : `${rows.length} of ${group.rows.length} lines`}
                          </span>
                          <Button asChild size="sm" variant="outline" className="ml-auto h-7 shrink-0 rounded-[9px] px-2.5 text-xs font-bold">
                            <Link href={recordHref(record.key)}>Open</Link>
                          </Button>
                        </div>
                      </TableCell>
                        );
                        const own: Partial<Record<VersusColumn, ReactNode>> = {
                          achievement: (
                      <TableCell key={run.id} className="whitespace-nowrap text-right">
                        {totals.achievementPct === null ? null : (
                          <StatusBadge status="Achievement" tone={achievementTone(totals.achievementPct, record.status === "ended")}>
                            {formatPct(totals.achievementPct)}
                          </StatusBadge>
                        )}
                      </TableCell>
                          ),
                          result: (
                      <TableCell key={run.id} className="truncate text-xs font-bold text-muted-foreground">
                        {totals.met} of {rows.length} met
                      </TableCell>
                          ),
                          projectedValue: <TableCell key={run.id} className={cn(numberCell, "font-bold")}>{totals.priced > 0 ? formatDprValue(totals.projectedValue) : "—"}</TableCell>,
                          valueDone: (
                      <TableCell key={run.id} className={cn(numberCell, "font-bold text-emerald-700")}>
                        {totals.priced > 0 ? formatDprValue(totals.doneValue) : "—"}
                      </TableCell>
                          ),
                          overShortValue: (
                      <TableCell key={run.id} className={cn(numberCell, "font-bold", totals.varianceValue < 0 && record.status === "ended" && "text-rose-600")}>
                        {totals.priced > 0 ? signedValue(totals.varianceValue) : "—"}
                      </TableCell>
                          ),
                          toDoValue: <TableCell key={run.id} className={cn(numberCell, "font-bold")}>{totals.priced > 0 ? formatDprValue(totals.balanceValue) : "—"}</TableCell>,
                        };
                        return own[run.id as VersusColumn] ?? <TableCell key={run.id} />;
                      })}
                    </TableRow>
                    {rows.map((row) => {
                      const qty = (value: number) => formatQtyAt(value, decimalsFor(row.unit));
                      return (
                        <TableRow key={row.targetId}>
                          {cellsOf({
                          slNo: (
                          <TableCell className="truncate text-sm font-semibold tabular-nums" title={row.boqSlNo}>
                            {row.boqSlNo || "—"}
                          </TableCell>
                          ),
                          line: (
                          <TableCell className="truncate text-sm" title={row.description}>
                            {row.description || "—"}
                          </TableCell>
                          ),
                          scope: (
                            <TableCell className="py-1.5">
                              <StatusBadge status={row.scope} tone={dprScopeTone(row.scope)} />
                            </TableCell>
                          ),
                          unit: (
                          <TableCell className="truncate text-sm text-muted-foreground">{row.unit || "—"}</TableCell>
                          ),
                          given: (
                          <TableCell
                            className={cn(numberCell, row.revisions > 0 && "text-muted-foreground")}
                            title={row.revisions > 0 ? `Given ${qty(row.givenQty)}; revised ${plural(row.revisions, "time")}` : undefined}
                          >
                            {qty(row.givenQty)}
                          </TableCell>
                          ),
                          projected: (
                          <TableCell className={cn(numberCell, "font-semibold")}>
                            {qty(row.projectedQty)}
                            {row.revisions > 0 ? <span className="text-indigo-600" title={`Revised ${plural(row.revisions, "time")}`}>*</span> : null}
                          </TableCell>
                          ),
                          done: (
                          <TableCell className={cn(numberCell, "font-semibold text-emerald-700")}>{qty(row.doneQty)}</TableCell>
                          ),
                          overShort: (
                          <TableCell
                            className={cn(
                              numberCell,
                              row.varianceQty < 0 && row.status === "ended" && "text-rose-600",
                              row.varianceQty > 0 && "text-emerald-700",
                            )}
                          >
                            {row.varianceQty > 0 ? "+" : ""}
                            {qty(row.varianceQty)}
                          </TableCell>
                          ),
                          toDo: (
                          <TableCell className={numberCell}>{qty(row.balanceQty)}</TableCell>
                          ),
                          achievement: (
                          <TableCell className="whitespace-nowrap text-right">
                            {row.achievementPct === null ? (
                              <span className="text-muted-foreground">—</span>
                            ) : (
                              <StatusBadge status="Achievement" tone={achievementTone(row.achievementPct, row.status === "ended" || row.result === "Met")}>
                                {formatPct(row.achievementPct)}
                              </StatusBadge>
                            )}
                          </TableCell>
                          ),
                          result: (
                          <TableCell className="py-1.5" title={RESULT_TIP[row.result]}>
                            <StatusBadge status={row.result} tone={RESULT_TONE[row.result]} />
                          </TableCell>
                          ),
                          days: (
                          <TableCell className={numberCell}>{row.workedDays || "—"}</TableCell>
                          ),
                          lastDay: (
                          <TableCell className="truncate text-sm tabular-nums text-muted-foreground">
                            {row.lastWorkedDate ? formatDisplayDate(row.lastWorkedDate) : "—"}
                          </TableCell>
                          ),
                          rate: (
                          <TableCell className={cn(numberCell, "text-muted-foreground")}>{formatDprRate(row.rate)}</TableCell>
                          ),
                          projectedValue: (
                          <TableCell className={cn(numberCell, "font-medium")}>{formatDprValue(row.projectedValue)}</TableCell>
                          ),
                          valueDone: (
                          <TableCell className={cn(numberCell, "font-semibold text-emerald-700")}>{formatDprValue(row.doneValue)}</TableCell>
                          ),
                          overShortValue: (
                          <TableCell className={cn(numberCell, (row.varianceValue ?? 0) < 0 && row.status === "ended" && "text-rose-600")}>
                            {signedValue(row.varianceValue)}
                          </TableCell>
                          ),
                          toDoValue: (
                          <TableCell className={numberCell}>{formatDprValue(row.balanceValue)}</TableCell>
                          ),
                          boqQty: (
                          <TableCell className={cn(numberCell, "text-muted-foreground")}>{row.boqQty > 0 ? qty(row.boqQty) : "—"}</TableCell>
                          ),
                          toDate: (
                          <TableCell className={numberCell}>{qty(row.toDateQty)}</TableCell>
                          ),
                          boqPct: (
                          <TableCell className={numberCell}>{row.progressPct === null ? "—" : formatPct(row.progressPct)}</TableCell>
                          ),
                          boqBalance: (
                          <TableCell className={numberCell}>{row.boqQty > 0 ? qty(row.boqBalanceQty) : "—"}</TableCell>
                          ),
                          })}
                        </TableRow>
                      );
                    })}
                  </Fragment>
                );
              })}
              {/* Every line shown, added up in money: quantities in different units are never added. */}
              <TableRow className="border-t-2 bg-muted/40 font-bold hover:bg-muted/40">
                {spanRuns.map((run, index) => {
                  if (!run.own && index > 0) return <TableCell key={run.id} colSpan={run.span} />;
                  if (!run.own) {
                    return (
                      <TableCell key={run.id} colSpan={run.span} className="truncate text-sm font-extrabold">
                        Total of the lines shown
                        {grand.unpriced > 0 ? (
                          <span className="ml-2 text-xs font-semibold text-muted-foreground">({plural(grand.unpriced, "line")} with no rate left out)</span>
                        ) : null}
                      </TableCell>
                    );
                  }
                  const allEnded = shownRows.every((row) => row.status === "ended");
                  const own: Partial<Record<VersusColumn, ReactNode>> = {
                    achievement: (
                      <TableCell key={run.id} className="whitespace-nowrap text-right">
                        {grand.achievementPct === null ? null : (
                          <StatusBadge status="Achievement" tone={achievementTone(grand.achievementPct, allEnded)}>
                            {formatPct(grand.achievementPct)}
                          </StatusBadge>
                        )}
                      </TableCell>
                    ),
                    result: (
                      <TableCell key={run.id} className="truncate text-xs font-bold text-muted-foreground">
                        {grand.met} of {shownRows.length} met
                      </TableCell>
                    ),
                    projectedValue: <TableCell key={run.id} className={numberCell}>{grand.priced > 0 ? formatDprValue(grand.projectedValue) : "—"}</TableCell>,
                    valueDone: <TableCell key={run.id} className={cn(numberCell, "text-emerald-700")}>{grand.priced > 0 ? formatDprValue(grand.doneValue) : "—"}</TableCell>,
                    overShortValue: (
                      <TableCell key={run.id} className={cn(numberCell, grand.varianceValue < 0 && allEnded && "text-rose-600")}>
                        {grand.priced > 0 ? signedValue(grand.varianceValue) : "—"}
                      </TableCell>
                    ),
                    toDoValue: <TableCell key={run.id} className={numberCell}>{grand.priced > 0 ? formatDprValue(grand.balanceValue) : "—"}</TableCell>,
                  };
                  return own[run.id as VersusColumn] ?? <TableCell key={run.id} />;
                })}
              </TableRow>
            </TableBody>
          </Table>
        )}
      </DprReportCard>
    </div>
  );
}
