"use client";

/**
 * Daily Progress reports › Forecast (the user, 2026-12-15: "i want all the possible reports for
 * this module"): for each BOQ line still open, as of today — work done, the balance, the recent
 * daily rate (counted work over the last 14 to 90 days), the working days the balance needs at it,
 * the plan still to come and what no projection covers yet, and when the line would finish against
 * its own plan and the project's completion date. Lines with work but none lately are stalled; lines
 * never worked have not started.
 *
 * It reads the scope from the filter bar but not the period: a forecast is always from today.
 * Props only — the figures come from `buildDprForecast`.
 */

import { Fragment, useState, type ReactNode } from "react";
import { CalendarClock } from "lucide-react";
import type { DprForecastRow, DprForecastStatus, DprForecastSummary } from "@/lib/project-management-dpr-reports";
import { dprColumnsShown, type DprHiddenColumns } from "@/lib/project-management-dpr-columns";
import type { DprBoqItem } from "@/components/project-management/dpr/use-dpr-data";
import { dprScopeTone, formatDisplayDate, formatQtyAt } from "@/components/project-management/dpr/dpr-shell";
import {
  DprReportCard,
  DprReportPill,
  DprReportZero,
  DprSlNoPill,
  DprStat,
  DprStatStrip,
  dprSlNoColumnWidth,
} from "@/components/project-management/dpr/reports-parts";
import { StatusBadge } from "@/components/shared/status-badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

const TABLE_PROPS = { stickyHeader: true, containerClassName: "max-h-[65vh]" } as const;
const numberCell = "truncate text-right text-sm tabular-nums";

/** The look-back windows offered for the recent rate, in calendar days. */
export const DPR_FORECAST_WINDOWS = [14, 30, 60, 90] as const;

type StatusFilter = "open" | DprForecastStatus | "all";

const STATUS_TONE: Record<DprForecastStatus, "success" | "warning" | "danger" | "neutral"> = {
  Done: "success",
  "On track": "success",
  Late: "danger",
  Stalled: "warning",
  "Not started": "neutral",
  "No quantity": "neutral",
};

/** The table's columns, in order (Settings › Columns: "report-forecast"), and widths in px. */
type ForecastColumn =
  | "slNo"
  | "line"
  | "scope"
  | "unit"
  | "boqQty"
  | "done"
  | "balance"
  | "rate"
  | "days"
  | "planToCome"
  | "notPlanned"
  | "plannedFinish"
  | "forecastFinish"
  | "vsPlan"
  | "vsCompletion"
  | "lastWorked"
  | "status";
const FORECAST_COLUMNS: ReadonlyArray<{ id: ForecastColumn; width: number | null }> = [
  { id: "slNo", width: null },
  { id: "line", width: null },
  { id: "scope", width: 96 },
  { id: "unit", width: 64 },
  { id: "boqQty", width: 96 },
  { id: "done", width: 96 },
  { id: "balance", width: 96 },
  { id: "rate", width: 96 },
  { id: "days", width: 80 },
  { id: "planToCome", width: 112 },
  { id: "notPlanned", width: 112 },
  { id: "plannedFinish", width: 128 },
  { id: "forecastFinish", width: 128 },
  { id: "vsPlan", width: 88 },
  { id: "vsCompletion", width: 112 },
  { id: "lastWorked", width: 120 },
  { id: "status", width: 112 },
];

/** "+8 d" late, "−3 d" ahead, "on time". */
const daysText = (days: number | null): string =>
  days === null ? "—" : days === 0 ? "on time" : days > 0 ? `+${days} d` : `−${Math.abs(days)} d`;

export function DprForecastView({
  rows,
  summary,
  items,
  decimalsFor,
  showScopes,
  scopeLabel,
  windowDays,
  onWindowDays,
  completionDate,
  today,
  hiddenColumns,
}: {
  rows: readonly DprForecastRow[];
  summary: DprForecastSummary;
  /** The register's lines, by id: SL No, description, unit, scope. */
  items: ReadonlyMap<string, DprBoqItem>;
  decimalsFor: (unit: string) => number;
  showScopes: boolean;
  scopeLabel: string;
  windowDays: number;
  onWindowDays: (days: number) => void;
  /** The project's completion date; "" without one. */
  completionDate: string;
  today: string;
  /** Settings › Columns: the columns hidden on this table ("report-forecast"). */
  hiddenColumns?: DprHiddenColumns;
}) {
  const shownColumn = dprColumnsShown(hiddenColumns, "report-forecast");
  const columns = FORECAST_COLUMNS.filter((column) => shownColumn(column.id) && (column.id !== "scope" || showScopes));
  const cellsOf = (cells: Record<ForecastColumn, ReactNode>) => columns.map((column) => <Fragment key={column.id}>{cells[column.id]}</Fragment>);
  const [filter, setFilter] = useState<StatusFilter>("open");
  const shown = rows.filter((row) =>
    filter === "all"
      ? true
      : filter === "open"
        ? row.status !== "Done" && row.status !== "No quantity"
        : row.status === filter,
  );
  const slNoWidth = dprSlNoColumnWidth(shown.map((row) => items.get(row.boqItemId)?.boqSlNo));
  // The fixed columns, and at least 240px for the line.
  const minWidth = slNoWidth + 240 + columns.reduce((sum, column) => sum + (column.width ?? 0), 0);
  const lateAgainstCompletion =
    Boolean(completionDate && summary.lastFinish && summary.lastFinish > completionDate);

  return (
    <div className="space-y-4">
      <DprStatStrip label="Figures at a glance">
        <DprStat
          accent="#2563eb"
          label="Lines open"
          value={String(summary.open)}
          detail={`${summary.done} done · ${summary.onTrack} on track at the recent rate`}
        />
        <DprStat
          accent="#e11d48"
          label="Late"
          value={String(summary.late)}
          valueClassName={summary.late > 0 ? "text-rose-600" : undefined}
          detail={completionDate ? `would finish after ${formatDisplayDate(completionDate)}` : "no completion date set"}
        />
        <DprStat
          accent="#d97706"
          label="Stalled · not started"
          value={`${summary.stalled} · ${summary.notStarted}`}
          valueClassName={summary.stalled > 0 ? "text-amber-600" : undefined}
          detail={`no work in the last ${windowDays} days`}
        />
        <DprStat
          accent="#059669"
          label="Forecast finish"
          value={summary.lastFinish ? formatDisplayDate(summary.lastFinish) : "—"}
          valueClassName={lateAgainstCompletion ? "text-rose-600" : undefined}
          detail={
            summary.lastFinish
              ? completionDate
                ? `completion ${formatDisplayDate(completionDate)}`
                : "the last line with a rate"
              : "no line has a recent rate"
          }
        />
      </DprStatStrip>

      <DprReportCard
        icon={CalendarClock}
        colours={["#93c5fd", "#2563eb"]}
        title="Forecast"
        subtitle={`${scopeLabel} · as of ${formatDisplayDate(today)} · rate over the last ${windowDays} days`}
        aside={
          <span className="flex flex-wrap items-center gap-2">
            <Select value={filter} onValueChange={(next) => setFilter(next as StatusFilter)}>
              <SelectTrigger aria-label="Show lines" className="h-8 w-[10.5rem] rounded-[10px] text-left text-xs font-bold">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="open">Open lines</SelectItem>
                <SelectItem value="Late">Late</SelectItem>
                <SelectItem value="Stalled">Stalled</SelectItem>
                <SelectItem value="Not started">Not started</SelectItem>
                <SelectItem value="On track">On track</SelectItem>
                <SelectItem value="Done">Done</SelectItem>
                <SelectItem value="all">Every line</SelectItem>
              </SelectContent>
            </Select>
            <Select value={String(windowDays)} onValueChange={(next) => onWindowDays(Number(next))}>
              <SelectTrigger aria-label="Rate over" className="h-8 w-[9.5rem] rounded-[10px] text-left text-xs font-bold">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DPR_FORECAST_WINDOWS.map((days) => (
                  <SelectItem key={days} value={String(days)}>
                    Rate: last {days} days
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </span>
        }
      >
        {shown.length === 0 ? (
          <DprReportZero
            icon={CalendarClock}
            colours={["#93c5fd", "#2563eb"]}
            glow={["rgba(147, 197, 253, 0.5)", "rgba(110, 231, 183, 0.45)"]}
            title={filter === "open" ? "No line is open" : "No line matches"}
            clear={filter === "Late" || filter === "Stalled" ? "All clear" : undefined}
          />
        ) : (
          <Table {...TABLE_PROPS} className="table-fixed" style={{ minWidth }}>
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
                  slNo: (
                <TableHead className="truncate">SL No</TableHead>
                  ),
                  line: (
                <TableHead className="truncate">BOQ line</TableHead>
                  ),
                  scope: (
                <TableHead className="truncate">Scope</TableHead>
                  ),
                  unit: (
                <TableHead className="truncate">Unit</TableHead>
                  ),
                  boqQty: (
                <TableHead className="truncate text-right">BOQ qty</TableHead>
                  ),
                  done: (
                <TableHead className="truncate text-right" title="Counted work to date">
                  Done
                </TableHead>
                  ),
                  balance: (
                <TableHead className="truncate text-right" title="BOQ quantity less done">
                  Balance
                </TableHead>
                  ),
                  rate: (
                <TableHead className="truncate text-right" title={`Counted work in the last ${windowDays} days ÷ its working days`}>
                  Rate / day
                </TableHead>
                  ),
                  days: (
                <TableHead className="truncate text-right" title="Working days the balance needs at the recent rate">
                  Days
                </TableHead>
                  ),
                  planToCome: (
                <TableHead className="truncate text-right" title="Still planned from tomorrow on, in Projections">
                  Plan to come
                </TableHead>
                  ),
                  notPlanned: (
                <TableHead className="truncate text-right" title="Balance no projection covers yet">
                  Not planned
                </TableHead>
                  ),
                  plannedFinish: (
                <TableHead className="truncate" title="The last day its projections plan any of it">
                  Planned finish
                </TableHead>
                  ),
                  forecastFinish: (
                <TableHead className="truncate" title="When the balance would be done at the recent rate, on working days">
                  Forecast finish
                </TableHead>
                  ),
                  vsPlan: (
                <TableHead className="truncate text-right" title="Forecast against the planned finish: + late, − ahead">
                  Vs plan
                </TableHead>
                  ),
                  vsCompletion: (
                <TableHead className="truncate text-right" title="Forecast against the project's completion date: + late, − ahead">
                  Vs completion
                </TableHead>
                  ),
                  lastWorked: (
                <TableHead className="truncate" title="The last day it was worked">
                  Last worked
                </TableHead>
                  ),
                  status: (
                <TableHead className="truncate">Status</TableHead>
                  ),
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((row) => {
                const item = items.get(row.boqItemId);
                const unit = item?.unit ?? "";
                const qty = (value: number) => formatQtyAt(value, decimalsFor(unit));
                return (
                  <TableRow key={row.boqItemId}>
                    {cellsOf({
                      slNo: (
                    <TableCell className="py-1.5">
                      <DprSlNoPill slNo={item?.boqSlNo ?? ""} seed={item?.rootBoqItemId ?? row.boqItemId} />
                    </TableCell>
                      ),
                      line: (
                    <TableCell className="truncate text-sm" title={item?.path ? `${item.path} › ${item.description}` : item?.description}>
                      {item?.description || "BOQ line"}
                    </TableCell>
                      ),
                      scope: (
                      <TableCell className="py-1.5">
                        {item ? <StatusBadge status={item.scope} tone={dprScopeTone(item.scope)} /> : null}
                      </TableCell>
                      ),
                      unit: (
                    <TableCell className="truncate text-sm" title={unit}>
                      {unit || "—"}
                    </TableCell>
                      ),
                      boqQty: (
                    <TableCell className={numberCell}>{row.boqQty > 0 ? qty(row.boqQty) : "—"}</TableCell>
                      ),
                      done: (
                    <TableCell className={cn(numberCell, row.doneQty > 0 && "font-semibold text-emerald-700")}>{qty(row.doneQty)}</TableCell>
                      ),
                      balance: (
                    <TableCell className={cn(numberCell, "font-bold")}>{row.boqQty > 0 ? qty(row.balanceQty) : "—"}</TableCell>
                      ),
                      rate: (
                    <TableCell className={numberCell}>{row.ratePerDay > 0 ? formatQtyAt(row.ratePerDay, 3) : "—"}</TableCell>
                      ),
                      days: (
                    <TableCell className={numberCell}>{row.daysNeeded ?? "—"}</TableCell>
                      ),
                      planToCome: (
                    <TableCell className={numberCell}>{row.openPlanQty > 0 ? qty(row.openPlanQty) : "—"}</TableCell>
                      ),
                      notPlanned: (
                    <TableCell className={cn(numberCell, row.unplannedQty > 0 && row.status !== "Done" && "text-amber-700")}>
                      {row.boqQty > 0 && row.unplannedQty > 0 ? qty(row.unplannedQty) : "—"}
                    </TableCell>
                      ),
                      plannedFinish: (
                    <TableCell className="truncate text-sm tabular-nums">{row.plannedFinish ? formatDisplayDate(row.plannedFinish) : "—"}</TableCell>
                      ),
                      forecastFinish: (
                    <TableCell className="truncate text-sm font-semibold tabular-nums">
                      {row.forecastFinish ? formatDisplayDate(row.forecastFinish) : "—"}
                    </TableCell>
                      ),
                      vsPlan: (
                    <TableCell className={cn(numberCell, (row.vsPlanDays ?? 0) > 0 ? "text-rose-600" : (row.vsPlanDays ?? 0) < 0 ? "text-emerald-600" : "")}>
                      {daysText(row.vsPlanDays)}
                    </TableCell>
                      ),
                      vsCompletion: (
                    <TableCell className={cn(numberCell, (row.vsCompletionDays ?? 0) > 0 ? "font-semibold text-rose-600" : (row.vsCompletionDays ?? 0) < 0 ? "text-emerald-600" : "")}>
                      {daysText(row.vsCompletionDays)}
                    </TableCell>
                      ),
                      lastWorked: (
                    <TableCell className="truncate text-sm tabular-nums">{row.lastWorked ? formatDisplayDate(row.lastWorked) : "—"}</TableCell>
                      ),
                      status: (
                    <TableCell className="py-1.5">
                      <DprReportPill tone={STATUS_TONE[row.status]}>{row.status}</DprReportPill>
                    </TableCell>
                      ),
                    })}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </DprReportCard>
    </div>
  );
}
