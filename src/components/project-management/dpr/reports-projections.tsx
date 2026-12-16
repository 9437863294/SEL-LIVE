"use client";

/**
 * Daily Progress reports › Projection records and Revisions (the user, 2026-12-15: "i want all the
 * possible reports for this module").
 *
 *  - **Projection records**: each record touching the period — a scope's lines planned over the same
 *    dates — with its lines, how many were worked and met, its planned value against the value done
 *    in its own period, and its achievement; each opens the record.
 *  - **Revisions**: every change made to a projection in the period — a quantity raised or cut, a
 *    record moved to other dates — with the change in money, the reason and who made it.
 *
 * Props only — the figures come from `project-management-dpr-reports.ts`.
 */

import { Fragment, type ReactNode } from "react";
import Link from "next/link";
import { History, Target } from "lucide-react";
import { DPR_BASE_PATH } from "@/lib/project-management-dpr";
import { DPR_PERIOD_LABELS } from "@/lib/project-management-dpr-plan";
import type {
  DprProjectionRecordReportRow,
  DprProjectionRecordSummary,
  DprRevisionRow,
  DprRevisionSummary,
} from "@/lib/project-management-dpr-reports";
import { formatDprValue, formatDprValueCompact } from "@/lib/project-management-dpr-values";
import { dprColumnsShown, type DprHiddenColumns } from "@/lib/project-management-dpr-columns";
import { dprHref, dprScopeTone, formatDisplayDate, formatPct, formatQtyAt, formatRangeCompact } from "@/components/project-management/dpr/dpr-shell";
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
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

const TABLE_PROPS = { stickyHeader: true, containerClassName: "max-h-[65vh]" } as const;
const numberCell = "truncate text-right text-sm tabular-nums";
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const STATUS_TONE = { upcoming: "neutral", running: "success", ended: "neutral" } as const;
const STATUS_TEXT = { upcoming: "Upcoming", running: "Running", ended: "Ended" } as const;

/** Achievement as a tone, as BOQ progress colours it. */
const achievementTone = (pct: number): "success" | "warning" | "danger" => (pct >= 100 ? "success" : pct >= 75 ? "warning" : "danger");

/* ── Projection records ─────────────────────────────────────────────────────────────────────── */

/** Projection records' columns, in order (Settings › Columns: "report-projection-records"), and widths in px. */
type RecordColumn = "scope" | "period" | "type" | "status" | "lines" | "worked" | "met" | "plannedValue" | "valueDone" | "achievement" | "revised" | "action";
const RECORD_COLUMNS: ReadonlyArray<{ id: RecordColumn; width: number | null }> = [
  { id: "scope", width: 96 },
  { id: "period", width: null },
  { id: "type", width: 96 },
  { id: "status", width: 104 },
  { id: "lines", width: 72 },
  { id: "worked", width: 80 },
  { id: "met", width: 72 },
  { id: "plannedValue", width: 132 },
  { id: "valueDone", width: 132 },
  { id: "achievement", width: 96 },
  { id: "revised", width: 88 },
  { id: "action", width: 96 },
];

export function DprProjectionRecordsView({
  rows,
  summary,
  mappingId,
  showScopes,
  subtitle,
  periodNoun,
  hiddenColumns,
}: {
  rows: readonly DprProjectionRecordReportRow[];
  summary: DprProjectionRecordSummary;
  mappingId: string;
  showScopes: boolean;
  subtitle: string;
  periodNoun: string;
  /** Settings › Columns: the columns hidden on this table ("report-projection-records"). */
  hiddenColumns?: DprHiddenColumns;
}) {
  const overall = summary.plannedValue > 0 ? (summary.doneValue / summary.plannedValue) * 100 : null;
  const recordHref = (key: string) => dprHref(`${DPR_BASE_PATH}/targets`, mappingId, { view: "list", record: key });
  const shownColumn = dprColumnsShown(hiddenColumns, "report-projection-records");
  const columns = RECORD_COLUMNS.filter((column) => shownColumn(column.id) && (column.id !== "scope" || showScopes));
  const cellsOf = (cells: Record<RecordColumn, ReactNode>) => columns.map((column) => <Fragment key={column.id}>{cells[column.id]}</Fragment>);
  // The fixed columns, and at least 200px for the period.
  const minWidth = columns.reduce((sum, column) => sum + (column.width ?? 200), 0);

  if (rows.length === 0) {
    return (
      <DprReportCard icon={Target} colours={["#c4b5fd", "#7c3aed"]} title="Projection records" subtitle={subtitle}>
        <DprReportZero
          icon={Target}
          colours={["#c4b5fd", "#7c3aed"]}
          glow={["rgba(196, 181, 253, 0.55)", "rgba(147, 197, 253, 0.45)"]}
          title={`No projection touches this ${periodNoun}`}
          text="Projections set in Projections show here, one row per period planned."
        />
      </DprReportCard>
    );
  }

  return (
    <div className="space-y-4">
      <DprStatStrip label="Figures at a glance">
        <DprStat
          accent="#7c3aed"
          label="Records"
          value={String(summary.records)}
          detail={`${summary.open} still running or to come · ${summary.revised} revised`}
        />
        <DprStat
          accent="#2563eb"
          label="Planned value"
          value={<span title={formatDprValue(summary.plannedValue)}>{formatDprValueCompact(summary.plannedValue)}</span>}
          detail={summary.unpriced > 0 ? `${plural(summary.unpriced, "line")} with no rate left out` : "planned quantity × BOQ rate"}
        />
        <DprStat
          accent="#059669"
          label="Value done"
          value={<span title={formatDprValue(summary.doneValue)}>{formatDprValueCompact(summary.doneValue)}</span>}
          valueClassName="text-emerald-600"
          detail="in each record's own period"
        />
        <DprStat
          accent="#d97706"
          label="Achievement"
          value={overall === null ? "—" : formatPct(overall)}
          detail={`${summary.met} of ${summary.records} record${summary.records === 1 ? "" : "s"} met`}
        />
      </DprStatStrip>

      <DprReportCard
        icon={Target}
        colours={["#c4b5fd", "#7c3aed"]}
        title="Projection records"
        subtitle={subtitle}
        aside={<DprReportPill tone="neutral">{plural(rows.length, "record")}</DprReportPill>}
      >
        <Table {...TABLE_PROPS} className="table-fixed" style={{ minWidth }}>
          <colgroup>
            {columns.map((column) => (column.width === null ? <col key={column.id} /> : <col key={column.id} style={{ width: column.width }} />))}
          </colgroup>
          <TableHeader>
            <TableRow>
              {cellsOf({
                scope: <TableHead className="truncate">Scope</TableHead>,
                period: <TableHead className="truncate">Period</TableHead>,
                type: <TableHead className="truncate">Type</TableHead>,
                status: <TableHead className="truncate">Status</TableHead>,
                lines: <TableHead className="truncate text-right">Lines</TableHead>,
                worked: (
                  <TableHead className="truncate text-right" title="Lines with work done in the record's period">
                    Worked
                  </TableHead>
                ),
                met: (
                  <TableHead className="truncate text-right" title="Lines whose work in the period reached their plan">
                    Met
                  </TableHead>
                ),
                plannedValue: (
                  <TableHead className="truncate text-right" title="Planned quantity × BOQ rate">
                    Planned value
                  </TableHead>
                ),
                valueDone: (
                  <TableHead className="truncate text-right" title="Work done in the record's period × BOQ rate">
                    Value done
                  </TableHead>
                ),
                achievement: (
                  <TableHead
                    className="truncate text-right"
                    title="Value done ÷ planned when every line has a rate; else the average of each line's own percentage"
                  >
                    Ach.
                  </TableHead>
                ),
                revised: (
                  <TableHead className="truncate text-right" title="Lines revised at least once">
                    Revised
                  </TableHead>
                ),
                action: (
                  <TableHead>
                    <span className="sr-only">Open</span>
                  </TableHead>
                ),
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.record.key}>
                {cellsOf({
                  scope: (
                    <TableCell className="py-1.5">
                      <StatusBadge status={row.record.scope} tone={dprScopeTone(row.record.scope)} />
                    </TableCell>
                  ),
                  period: (
                    <TableCell className="truncate text-sm font-semibold tabular-nums">
                      {formatRangeCompact(row.record.startDate, row.record.endDate)}
                    </TableCell>
                  ),
                  type: <TableCell className="truncate text-sm text-muted-foreground">{DPR_PERIOD_LABELS[row.record.periodType] ?? "Custom"}</TableCell>,
                  status: (
                    <TableCell className="py-1.5">
                      <DprReportPill tone={STATUS_TONE[row.record.status]}>{STATUS_TEXT[row.record.status]}</DprReportPill>
                    </TableCell>
                  ),
                  lines: <TableCell className={numberCell}>{row.lines}</TableCell>,
                  worked: <TableCell className={numberCell}>{row.worked}</TableCell>,
                  met: <TableCell className={numberCell}>{row.met}</TableCell>,
                  plannedValue: (
                    <TableCell className={cn(numberCell, "font-medium")} title={row.unpriced > 0 ? `${plural(row.unpriced, "line")} with no rate left out` : undefined}>
                      {row.priced > 0 ? formatDprValue(row.plannedValue) : "—"}
                      {row.unpriced > 0 && row.priced > 0 ? <span className="text-muted-foreground">*</span> : null}
                    </TableCell>
                  ),
                  valueDone: (
                    <TableCell className={cn(numberCell, "font-semibold text-emerald-700")}>
                      {row.priced > 0 ? formatDprValue(row.doneValue) : "—"}
                    </TableCell>
                  ),
                  achievement: (
                    <TableCell className="whitespace-nowrap text-right">
                      {row.achievementPct === null ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <StatusBadge status="Achievement" tone={achievementTone(row.achievementPct)}>
                          {formatPct(row.achievementPct)}
                        </StatusBadge>
                      )}
                    </TableCell>
                  ),
                  revised: <TableCell className={numberCell}>{row.revised || "—"}</TableCell>,
                  action: (
                    <TableCell className="py-1.5 text-right">
                      <Button asChild size="sm" variant="outline" className="h-8 rounded-[10px] px-2.5 text-xs font-bold">
                        <Link href={recordHref(row.record.key)}>Open</Link>
                      </Button>
                    </TableCell>
                  ),
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </DprReportCard>
    </div>
  );
}

/* ── Revisions ──────────────────────────────────────────────────────────────────────────────── */

/** Revisions' columns, in order (Settings › Columns: "report-revisions"), and widths in px. */
type RevisionColumn = "date" | "scope" | "slNo" | "line" | "unit" | "rev" | "from" | "to" | "change" | "valueChange" | "period" | "reason" | "by";
const REVISION_COLUMNS: ReadonlyArray<{ id: RevisionColumn; width: number | null }> = [
  { id: "date", width: 128 },
  { id: "scope", width: 96 },
  { id: "slNo", width: null },
  { id: "line", width: null },
  { id: "unit", width: 64 },
  { id: "rev", width: 56 },
  { id: "from", width: 88 },
  { id: "to", width: 88 },
  { id: "change", width: 96 },
  { id: "valueChange", width: 120 },
  { id: "period", width: 220 },
  { id: "reason", width: 220 },
  { id: "by", width: 140 },
];

export function DprRevisionsView({
  rows,
  summary,
  decimalsFor,
  showScopes,
  subtitle,
  periodNoun,
  hiddenColumns,
}: {
  rows: readonly DprRevisionRow[];
  summary: DprRevisionSummary;
  decimalsFor: (unit: string) => number;
  showScopes: boolean;
  subtitle: string;
  periodNoun: string;
  /** Settings › Columns: the columns hidden on this table ("report-revisions"). */
  hiddenColumns?: DprHiddenColumns;
}) {
  const slNoWidth = dprSlNoColumnWidth(rows.map((row) => row.boqSlNo));
  const shownColumn = dprColumnsShown(hiddenColumns, "report-revisions");
  const columns = REVISION_COLUMNS.filter((column) => shownColumn(column.id) && (column.id !== "scope" || showScopes));
  const cellsOf = (cells: Record<RevisionColumn, ReactNode>) => columns.map((column) => <Fragment key={column.id}>{cells[column.id]}</Fragment>);
  // The fixed columns, the SL No's own width, and at least 220px for the line.
  const minWidth = slNoWidth + 220 + columns.reduce((sum, column) => sum + (column.width ?? 0), 0);

  if (rows.length === 0) {
    return (
      <DprReportCard icon={History} colours={["#fcd34d", "#d97706"]} title="Revisions" subtitle={subtitle}>
        <DprReportZero
          icon={History}
          colours={["#fcd34d", "#d97706"]}
          glow={["rgba(252, 211, 77, 0.5)", "rgba(196, 181, 253, 0.45)"]}
          title={`No projection was revised in this ${periodNoun}`}
          text="A quantity changed, or a record moved to other dates, shows here with its reason."
          clear="All clear"
        />
      </DprReportCard>
    );
  }

  return (
    <div className="space-y-4">
      <DprStatStrip label="Figures at a glance">
        <DprStat
          accent="#d97706"
          label="Revisions"
          value={String(summary.revisions)}
          detail={`on ${plural(summary.lines, "projection")}`}
        />
        <DprStat
          accent="#059669"
          label="Raised · cut"
          value={`${summary.raised} · ${summary.cut}`}
          detail="quantities raised · cut"
        />
        <DprStat
          accent="#2563eb"
          label="Moved"
          value={String(summary.moved)}
          detail="to another period"
        />
        <DprStat
          accent="#7c3aed"
          label="Net value change"
          value={<span title={formatDprValue(summary.netValue)}>{`${summary.netValue > 0 ? "+" : ""}${formatDprValueCompact(summary.netValue)}`}</span>}
          valueClassName={summary.netValue < 0 ? "text-rose-600" : summary.netValue > 0 ? "text-emerald-600" : undefined}
          detail="change in quantity × BOQ rate"
        />
      </DprStatStrip>

      <DprReportCard
        icon={History}
        colours={["#fcd34d", "#d97706"]}
        title="Revisions"
        subtitle={subtitle}
        aside={<DprReportPill tone="neutral">{plural(rows.length, "change")}</DprReportPill>}
      >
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
                date: <TableHead className="truncate">Date</TableHead>,
                scope: <TableHead className="truncate">Scope</TableHead>,
                slNo: <TableHead className="truncate">SL No</TableHead>,
                line: <TableHead className="truncate">BOQ line</TableHead>,
                unit: <TableHead className="truncate">Unit</TableHead>,
                rev: (
                  <TableHead className="truncate text-right" title="The revision's number on its projection">
                    Rev
                  </TableHead>
                ),
                from: <TableHead className="truncate text-right">From</TableHead>,
                to: <TableHead className="truncate text-right">To</TableHead>,
                change: <TableHead className="truncate text-right">Change</TableHead>,
                valueChange: (
                  <TableHead className="truncate text-right" title="Change × BOQ rate">
                    Value change
                  </TableHead>
                ),
                period: (
                  <TableHead className="truncate" title="The projection's period — and where it moved from, when it moved">
                    Period
                  </TableHead>
                ),
                reason: <TableHead className="truncate">Reason</TableHead>,
                by: <TableHead className="truncate">By</TableHead>,
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const qty = (value: number) => formatQtyAt(value, decimalsFor(row.unit));
              const change = `${row.deltaQty > 0 ? "+" : ""}${qty(row.deltaQty)}`;
              const moved = row.fromPeriod && row.toPeriod;
              return (
                <TableRow key={`${row.targetId}-${row.revisionNo}`}>
                  {cellsOf({
                    date: (
                      <TableCell className="truncate text-sm tabular-nums" title={row.changedAt}>
                        {formatDisplayDate(row.date)}
                      </TableCell>
                    ),
                    scope: (
                      <TableCell className="py-1.5">
                        <StatusBadge status={row.scope} tone={dprScopeTone(row.scope)} />
                      </TableCell>
                    ),
                    slNo: (
                      <TableCell className="py-1.5">
                        <DprSlNoPill slNo={row.boqSlNo} seed={row.boqItemId} />
                      </TableCell>
                    ),
                    line: (
                      <TableCell className="truncate text-sm" title={row.description}>
                        {row.description || "—"}
                      </TableCell>
                    ),
                    unit: (
                      <TableCell className="truncate text-sm" title={row.unit}>
                        {row.unit || "—"}
                      </TableCell>
                    ),
                    rev: <TableCell className={numberCell}>R{row.revisionNo}</TableCell>,
                    from: <TableCell className={numberCell}>{qty(row.fromQty)}</TableCell>,
                    to: <TableCell className={cn(numberCell, "font-semibold")}>{qty(row.toQty)}</TableCell>,
                    change: (
                      <TableCell
                        className={cn(numberCell, row.deltaQty < 0 ? "text-rose-600" : row.deltaQty > 0 ? "text-emerald-600" : "text-muted-foreground")}
                      >
                        {row.deltaQty === 0 ? "—" : change}
                      </TableCell>
                    ),
                    valueChange: (
                      <TableCell
                        className={cn(numberCell, (row.deltaValue ?? 0) < 0 ? "text-rose-600" : (row.deltaValue ?? 0) > 0 ? "text-emerald-600" : "text-muted-foreground")}
                        title={row.deltaValue === null ? "This BOQ line has no rate" : undefined}
                      >
                        {row.deltaValue === null || row.deltaValue === 0 ? "—" : `${row.deltaValue > 0 ? "+" : ""}${formatDprValue(row.deltaValue)}`}
                      </TableCell>
                    ),
                    period: (
                      <TableCell
                        className="truncate text-sm tabular-nums"
                        title={
                          moved
                            ? `Moved from ${formatRangeCompact(row.fromPeriod!.startDate, row.fromPeriod!.endDate)} to ${formatRangeCompact(row.toPeriod!.startDate, row.toPeriod!.endDate)}`
                            : formatRangeCompact(row.startDate, row.endDate)
                        }
                      >
                        {moved ? (
                          <span className="font-semibold text-blue-700">
                            Moved → {formatRangeCompact(row.toPeriod!.startDate, row.toPeriod!.endDate)}
                          </span>
                        ) : (
                          formatRangeCompact(row.startDate, row.endDate)
                        )}
                      </TableCell>
                    ),
                    reason: (
                      <TableCell className="truncate text-sm" title={row.reason}>
                        {row.reason || "—"}
                      </TableCell>
                    ),
                    by: (
                      <TableCell className="truncate text-sm" title={row.changedByName}>
                        {row.changedByName || "—"}
                      </TableCell>
                    ),
                  })}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </DprReportCard>
    </div>
  );
}
