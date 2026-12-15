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

import { Fragment, useMemo, useState } from "react";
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

export function DprProjectionProgressView({
  groups,
  summary,
  mappingId,
  decimalsFor,
  showScopes,
  subtitle,
  periodNoun,
}: {
  groups: readonly DprProjectionVsProgressGroup[];
  summary: DprProjectionVsProgressSummary;
  mappingId: string;
  decimalsFor: (unit: string) => number;
  showScopes: boolean;
  subtitle: string;
  periodNoun: string;
}) {
  const [search, setSearch] = useState("");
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
  // Unit, given, projected, done, over / short, still to do, ach., result, days, last worked, rate,
  // the four values, BOQ qty, done to date, % of BOQ, BOQ balance.
  const fixed = [64, 88, 112, 96, 124, 120, 88, 112, 64, 120, 110, 150, 140, 168, 156, 100, 128, 96, 120];
  const minWidth = slNoWidth + 240 + (showScopes ? 92 : 0) + fixed.reduce((sum, width) => sum + width, 0);
  /** Columns before Ach., which a record's row spans with its period and status. */
  const leadSpan = 2 + (showScopes ? 1 : 0) + 6;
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
              <col style={{ width: slNoWidth }} />
              <col />
              {showScopes ? <col className="w-[92px]" /> : null}
              {fixed.map((width, index) => (
                <col key={index} style={{ width }} />
              ))}
            </colgroup>
            <TableHeader>
              <TableRow>
                <TableHead className="truncate">SL No</TableHead>
                <TableHead className="truncate">BOQ line</TableHead>
                {showScopes ? <TableHead className="truncate">Scope</TableHead> : null}
                <TableHead className="truncate">Unit</TableHead>
                <TableHead className="truncate text-right" title="The quantity as first given">
                  Given
                </TableHead>
                <TableHead className="truncate text-right" title="The projection as it stands, after any revisions">
                  Projected
                </TableHead>
                <TableHead className="truncate text-right" title="Counted in the projection's own period">
                  Done
                </TableHead>
                <TableHead className="truncate text-right" title="Done less projected: below zero is short">
                  Over / short
                </TableHead>
                <TableHead className="truncate text-right" title="What is left of the projection">
                  Still to do
                </TableHead>
                <TableHead className="truncate text-right" title="Done ÷ projected">
                  Ach.
                </TableHead>
                <TableHead className="truncate">Result</TableHead>
                <TableHead className="truncate text-right" title="Days with work in the projection's period">
                  Days
                </TableHead>
                <TableHead className="truncate" title="The last day worked in the projection's period">
                  Last worked
                </TableHead>
                <TableHead className="truncate text-right" title="The BOQ rate per unit">
                  Rate
                </TableHead>
                <TableHead className="truncate text-right" title="Projected × rate">
                  Projected value
                </TableHead>
                <TableHead className="truncate text-right" title="Done × rate">
                  Value done
                </TableHead>
                <TableHead className="truncate text-right" title="Over / short × rate">
                  Over / short value
                </TableHead>
                <TableHead className="truncate text-right" title="Still to do × rate">
                  Still-to-do value
                </TableHead>
                <TableHead className="truncate text-right" title="The BOQ line's own quantity">
                  BOQ qty
                </TableHead>
                <TableHead className="truncate text-right" title="Everything counted on the line so far">
                  Done to date
                </TableHead>
                <TableHead className="truncate text-right" title="Done to date ÷ BOQ quantity">
                  % of BOQ
                </TableHead>
                <TableHead className="truncate text-right" title="BOQ quantity less done to date">
                  BOQ balance
                </TableHead>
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
                      <TableCell colSpan={leadSpan} className="py-1.5">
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
                      <TableCell className="whitespace-nowrap text-right">
                        {totals.achievementPct === null ? null : (
                          <StatusBadge status="Achievement" tone={achievementTone(totals.achievementPct, record.status === "ended")}>
                            {formatPct(totals.achievementPct)}
                          </StatusBadge>
                        )}
                      </TableCell>
                      <TableCell className="truncate text-xs font-bold text-muted-foreground">
                        {totals.met} of {rows.length} met
                      </TableCell>
                      <TableCell colSpan={3} />
                      <TableCell className={cn(numberCell, "font-bold")}>{totals.priced > 0 ? formatDprValue(totals.projectedValue) : "—"}</TableCell>
                      <TableCell className={cn(numberCell, "font-bold text-emerald-700")}>
                        {totals.priced > 0 ? formatDprValue(totals.doneValue) : "—"}
                      </TableCell>
                      <TableCell className={cn(numberCell, "font-bold", totals.varianceValue < 0 && record.status === "ended" && "text-rose-600")}>
                        {totals.priced > 0 ? signedValue(totals.varianceValue) : "—"}
                      </TableCell>
                      <TableCell className={cn(numberCell, "font-bold")}>{totals.priced > 0 ? formatDprValue(totals.balanceValue) : "—"}</TableCell>
                      <TableCell colSpan={4} />
                    </TableRow>
                    {rows.map((row) => {
                      const qty = (value: number) => formatQtyAt(value, decimalsFor(row.unit));
                      return (
                        <TableRow key={row.targetId}>
                          <TableCell className="truncate text-sm font-semibold tabular-nums" title={row.boqSlNo}>
                            {row.boqSlNo || "—"}
                          </TableCell>
                          <TableCell className="truncate text-sm" title={row.description}>
                            {row.description || "—"}
                          </TableCell>
                          {showScopes ? (
                            <TableCell className="py-1.5">
                              <StatusBadge status={row.scope} tone={dprScopeTone(row.scope)} />
                            </TableCell>
                          ) : null}
                          <TableCell className="truncate text-sm text-muted-foreground">{row.unit || "—"}</TableCell>
                          <TableCell
                            className={cn(numberCell, row.revisions > 0 && "text-muted-foreground")}
                            title={row.revisions > 0 ? `Given ${qty(row.givenQty)}; revised ${plural(row.revisions, "time")}` : undefined}
                          >
                            {qty(row.givenQty)}
                          </TableCell>
                          <TableCell className={cn(numberCell, "font-semibold")}>
                            {qty(row.projectedQty)}
                            {row.revisions > 0 ? <span className="text-indigo-600" title={`Revised ${plural(row.revisions, "time")}`}>*</span> : null}
                          </TableCell>
                          <TableCell className={cn(numberCell, "font-semibold text-emerald-700")}>{qty(row.doneQty)}</TableCell>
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
                          <TableCell className={numberCell}>{qty(row.balanceQty)}</TableCell>
                          <TableCell className="whitespace-nowrap text-right">
                            {row.achievementPct === null ? (
                              <span className="text-muted-foreground">—</span>
                            ) : (
                              <StatusBadge status="Achievement" tone={achievementTone(row.achievementPct, row.status === "ended" || row.result === "Met")}>
                                {formatPct(row.achievementPct)}
                              </StatusBadge>
                            )}
                          </TableCell>
                          <TableCell className="py-1.5" title={RESULT_TIP[row.result]}>
                            <StatusBadge status={row.result} tone={RESULT_TONE[row.result]} />
                          </TableCell>
                          <TableCell className={numberCell}>{row.workedDays || "—"}</TableCell>
                          <TableCell className="truncate text-sm tabular-nums text-muted-foreground">
                            {row.lastWorkedDate ? formatDisplayDate(row.lastWorkedDate) : "—"}
                          </TableCell>
                          <TableCell className={cn(numberCell, "text-muted-foreground")}>{formatDprRate(row.rate)}</TableCell>
                          <TableCell className={cn(numberCell, "font-medium")}>{formatDprValue(row.projectedValue)}</TableCell>
                          <TableCell className={cn(numberCell, "font-semibold text-emerald-700")}>{formatDprValue(row.doneValue)}</TableCell>
                          <TableCell className={cn(numberCell, (row.varianceValue ?? 0) < 0 && row.status === "ended" && "text-rose-600")}>
                            {signedValue(row.varianceValue)}
                          </TableCell>
                          <TableCell className={numberCell}>{formatDprValue(row.balanceValue)}</TableCell>
                          <TableCell className={cn(numberCell, "text-muted-foreground")}>{row.boqQty > 0 ? qty(row.boqQty) : "—"}</TableCell>
                          <TableCell className={numberCell}>{qty(row.toDateQty)}</TableCell>
                          <TableCell className={numberCell}>{row.progressPct === null ? "—" : formatPct(row.progressPct)}</TableCell>
                          <TableCell className={numberCell}>{row.boqQty > 0 ? qty(row.boqBalanceQty) : "—"}</TableCell>
                        </TableRow>
                      );
                    })}
                  </Fragment>
                );
              })}
              {/* Every line shown, added up in money: quantities in different units are never added. */}
              <TableRow className="border-t-2 bg-muted/40 font-bold hover:bg-muted/40">
                <TableCell colSpan={leadSpan} className="truncate text-sm font-extrabold">
                  Total of the lines shown
                  {grand.unpriced > 0 ? (
                    <span className="ml-2 text-xs font-semibold text-muted-foreground">({plural(grand.unpriced, "line")} with no rate left out)</span>
                  ) : null}
                </TableCell>
                <TableCell className="whitespace-nowrap text-right">
                  {grand.achievementPct === null ? null : (
                    <StatusBadge status="Achievement" tone={achievementTone(grand.achievementPct, shownRows.every((row) => row.status === "ended"))}>
                      {formatPct(grand.achievementPct)}
                    </StatusBadge>
                  )}
                </TableCell>
                <TableCell className="truncate text-xs font-bold text-muted-foreground">
                  {grand.met} of {shownRows.length} met
                </TableCell>
                <TableCell colSpan={3} />
                <TableCell className={numberCell}>{grand.priced > 0 ? formatDprValue(grand.projectedValue) : "—"}</TableCell>
                <TableCell className={cn(numberCell, "text-emerald-700")}>{grand.priced > 0 ? formatDprValue(grand.doneValue) : "—"}</TableCell>
                <TableCell className={cn(numberCell, grand.varianceValue < 0 && shownRows.every((row) => row.status === "ended") && "text-rose-600")}>
                  {grand.priced > 0 ? signedValue(grand.varianceValue) : "—"}
                </TableCell>
                <TableCell className={numberCell}>{grand.priced > 0 ? formatDprValue(grand.balanceValue) : "—"}</TableCell>
                <TableCell colSpan={4} />
              </TableRow>
            </TableBody>
          </Table>
        )}
      </DprReportCard>
    </div>
  );
}
