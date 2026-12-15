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

export function DprProjectionRecordsView({
  rows,
  summary,
  mappingId,
  showScopes,
  subtitle,
  periodNoun,
}: {
  rows: readonly DprProjectionRecordReportRow[];
  summary: DprProjectionRecordSummary;
  mappingId: string;
  showScopes: boolean;
  subtitle: string;
  periodNoun: string;
}) {
  const overall = summary.plannedValue > 0 ? (summary.doneValue / summary.plannedValue) * 100 : null;
  const recordHref = (key: string) => dprHref(`${DPR_BASE_PATH}/targets`, mappingId, { view: "list", record: key });
  const minWidth = (showScopes ? 96 : 0) + 200 + 96 + 104 + 72 + 80 + 72 + 132 + 132 + 96 + 88 + 96;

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
            {showScopes ? <col className="w-[96px]" /> : null}
            <col />
            <col className="w-[96px]" />
            <col className="w-[104px]" />
            <col className="w-[72px]" />
            <col className="w-[80px]" />
            <col className="w-[72px]" />
            <col className="w-[132px]" />
            <col className="w-[132px]" />
            <col className="w-[96px]" />
            <col className="w-[88px]" />
            <col className="w-[96px]" />
          </colgroup>
          <TableHeader>
            <TableRow>
              {showScopes ? <TableHead className="truncate">Scope</TableHead> : null}
              <TableHead className="truncate">Period</TableHead>
              <TableHead className="truncate">Type</TableHead>
              <TableHead className="truncate">Status</TableHead>
              <TableHead className="truncate text-right">Lines</TableHead>
              <TableHead className="truncate text-right" title="Lines with work done in the record's period">
                Worked
              </TableHead>
              <TableHead className="truncate text-right" title="Lines whose work in the period reached their plan">
                Met
              </TableHead>
              <TableHead className="truncate text-right" title="Planned quantity × BOQ rate">
                Planned value
              </TableHead>
              <TableHead className="truncate text-right" title="Work done in the record's period × BOQ rate">
                Value done
              </TableHead>
              <TableHead
                className="truncate text-right"
                title="Value done ÷ planned when every line has a rate; else the average of each line's own percentage"
              >
                Ach.
              </TableHead>
              <TableHead className="truncate text-right" title="Lines revised at least once">
                Revised
              </TableHead>
              <TableHead>
                <span className="sr-only">Open</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.record.key}>
                {showScopes ? (
                  <TableCell className="py-1.5">
                    <StatusBadge status={row.record.scope} tone={dprScopeTone(row.record.scope)} />
                  </TableCell>
                ) : null}
                <TableCell className="truncate text-sm font-semibold tabular-nums">
                  {formatRangeCompact(row.record.startDate, row.record.endDate)}
                </TableCell>
                <TableCell className="truncate text-sm text-muted-foreground">{DPR_PERIOD_LABELS[row.record.periodType] ?? "Custom"}</TableCell>
                <TableCell className="py-1.5">
                  <DprReportPill tone={STATUS_TONE[row.record.status]}>{STATUS_TEXT[row.record.status]}</DprReportPill>
                </TableCell>
                <TableCell className={numberCell}>{row.lines}</TableCell>
                <TableCell className={numberCell}>{row.worked}</TableCell>
                <TableCell className={numberCell}>{row.met}</TableCell>
                <TableCell className={cn(numberCell, "font-medium")} title={row.unpriced > 0 ? `${plural(row.unpriced, "line")} with no rate left out` : undefined}>
                  {row.priced > 0 ? formatDprValue(row.plannedValue) : "—"}
                  {row.unpriced > 0 && row.priced > 0 ? <span className="text-muted-foreground">*</span> : null}
                </TableCell>
                <TableCell className={cn(numberCell, "font-semibold text-emerald-700")}>
                  {row.priced > 0 ? formatDprValue(row.doneValue) : "—"}
                </TableCell>
                <TableCell className="whitespace-nowrap text-right">
                  {row.achievementPct === null ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <StatusBadge status="Achievement" tone={achievementTone(row.achievementPct)}>
                      {formatPct(row.achievementPct)}
                    </StatusBadge>
                  )}
                </TableCell>
                <TableCell className={numberCell}>{row.revised || "—"}</TableCell>
                <TableCell className="py-1.5 text-right">
                  <Button asChild size="sm" variant="outline" className="h-8 rounded-[10px] px-2.5 text-xs font-bold">
                    <Link href={recordHref(row.record.key)}>Open</Link>
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </DprReportCard>
    </div>
  );
}

/* ── Revisions ──────────────────────────────────────────────────────────────────────────────── */

export function DprRevisionsView({
  rows,
  summary,
  decimalsFor,
  showScopes,
  subtitle,
  periodNoun,
}: {
  rows: readonly DprRevisionRow[];
  summary: DprRevisionSummary;
  decimalsFor: (unit: string) => number;
  showScopes: boolean;
  subtitle: string;
  periodNoun: string;
}) {
  const slNoWidth = dprSlNoColumnWidth(rows.map((row) => row.boqSlNo));
  const minWidth = 128 + (showScopes ? 96 : 0) + slNoWidth + 220 + 64 + 56 + 88 + 88 + 96 + 120 + 220 + 220 + 140;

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
            <col className="w-[128px]" />
            {showScopes ? <col className="w-[96px]" /> : null}
            <col style={{ width: slNoWidth }} />
            <col />
            <col className="w-[64px]" />
            <col className="w-[56px]" />
            <col className="w-[88px]" />
            <col className="w-[88px]" />
            <col className="w-[96px]" />
            <col className="w-[120px]" />
            <col className="w-[220px]" />
            <col className="w-[220px]" />
            <col className="w-[140px]" />
          </colgroup>
          <TableHeader>
            <TableRow>
              <TableHead className="truncate">Date</TableHead>
              {showScopes ? <TableHead className="truncate">Scope</TableHead> : null}
              <TableHead className="truncate">SL No</TableHead>
              <TableHead className="truncate">BOQ line</TableHead>
              <TableHead className="truncate">Unit</TableHead>
              <TableHead className="truncate text-right" title="The revision's number on its projection">
                Rev
              </TableHead>
              <TableHead className="truncate text-right">From</TableHead>
              <TableHead className="truncate text-right">To</TableHead>
              <TableHead className="truncate text-right">Change</TableHead>
              <TableHead className="truncate text-right" title="Change × BOQ rate">
                Value change
              </TableHead>
              <TableHead className="truncate" title="The projection's period — and where it moved from, when it moved">
                Period
              </TableHead>
              <TableHead className="truncate">Reason</TableHead>
              <TableHead className="truncate">By</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const qty = (value: number) => formatQtyAt(value, decimalsFor(row.unit));
              const change = `${row.deltaQty > 0 ? "+" : ""}${qty(row.deltaQty)}`;
              const moved = row.fromPeriod && row.toPeriod;
              return (
                <TableRow key={`${row.targetId}-${row.revisionNo}`}>
                  <TableCell className="truncate text-sm tabular-nums" title={row.changedAt}>
                    {formatDisplayDate(row.date)}
                  </TableCell>
                  {showScopes ? (
                    <TableCell className="py-1.5">
                      <StatusBadge status={row.scope} tone={dprScopeTone(row.scope)} />
                    </TableCell>
                  ) : null}
                  <TableCell className="py-1.5">
                    <DprSlNoPill slNo={row.boqSlNo} seed={row.boqItemId} />
                  </TableCell>
                  <TableCell className="truncate text-sm" title={row.description}>
                    {row.description || "—"}
                  </TableCell>
                  <TableCell className="truncate text-sm" title={row.unit}>
                    {row.unit || "—"}
                  </TableCell>
                  <TableCell className={numberCell}>R{row.revisionNo}</TableCell>
                  <TableCell className={numberCell}>{qty(row.fromQty)}</TableCell>
                  <TableCell className={cn(numberCell, "font-semibold")}>{qty(row.toQty)}</TableCell>
                  <TableCell
                    className={cn(numberCell, row.deltaQty < 0 ? "text-rose-600" : row.deltaQty > 0 ? "text-emerald-600" : "text-muted-foreground")}
                  >
                    {row.deltaQty === 0 ? "—" : change}
                  </TableCell>
                  <TableCell
                    className={cn(numberCell, (row.deltaValue ?? 0) < 0 ? "text-rose-600" : (row.deltaValue ?? 0) > 0 ? "text-emerald-600" : "text-muted-foreground")}
                    title={row.deltaValue === null ? "This BOQ line has no rate" : undefined}
                  >
                    {row.deltaValue === null || row.deltaValue === 0 ? "—" : `${row.deltaValue > 0 ? "+" : ""}${formatDprValue(row.deltaValue)}`}
                  </TableCell>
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
                  <TableCell className="truncate text-sm" title={row.reason}>
                    {row.reason || "—"}
                  </TableCell>
                  <TableCell className="truncate text-sm" title={row.changedByName}>
                    {row.changedByName || "—"}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </DprReportCard>
    </div>
  );
}
