"use client";

/**
 * The BOQ progress report, from the user's mock-up (`sel-dpr-reports-colour`): four figures, the
 * same period in money (planned value, value done, value to date, balance value), the value scope by
 * scope when every scope is shown, the findings worth checking, and every line in one table.
 *
 * The card per line is gone (the user, 2026-12-15: "remove this part and enhance as you can"): the
 * lines are one table (`DprBoqProgressTable`) — the same rows as Export CSV, with a written status,
 * a bar for work to date against the BOQ, find and show filters, folding groups and a value total —
 * and a finding of "Worth checking" narrows the table to the lines it names.
 *
 * Value = quantity × the BOQ line's rate (`project-management-dpr-values.ts`), so lines in Cum and
 * Nos add up. A line with no rate is never given a value: it is left out of the money figures and
 * counted ("1 line has no rate").
 */

import { Fragment, useRef, useState, type ReactNode } from "react";
import { Activity, IndianRupee, ListFilter } from "lucide-react";
import type { DprPeriodRow, DprScope } from "@/lib/project-management-dpr";
import { buildDprProgressChecks, summariseDprProgress } from "@/lib/project-management-dpr-progress-checks";
import {
  dprPeriodValuesByScope,
  dprUnpricedText,
  formatDprValue,
  formatDprValueCompact,
  summariseDprPeriodValues,
  type DprPeriodValueSummary,
  type DprRateLookup,
} from "@/lib/project-management-dpr-values";
import { dprColumnsShown, type DprHiddenColumns } from "@/lib/project-management-dpr-columns";
import { dprScopeTone, formatPct } from "@/components/project-management/dpr/dpr-shell";
import { DprFindingsList, DprReportCard, DprReportZero, DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import {
  DprBoqProgressTable,
  type DprBoqGroupValue,
  type DprBoqProgressTableRow,
} from "@/components/project-management/dpr/reports-boq-table";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

/** "Items 5 · 2.2 · 7.4 +2", or `none` when the list is empty. */
const itemList = (rows: readonly DprPeriodRow[], none: string): string => {
  if (rows.length === 0) return none;
  const named = rows.slice(0, 3).map((row) => row.boqSlNo || row.erpSlNo || "—");
  const more = rows.length - named.length;
  return `${rows.length === 1 ? "Item" : "Items"} ${named.join(" · ")}${more > 0 ? ` +${more}` : ""}`;
};

export function DprBoqProgressView({
  rows,
  tableRows,
  groupValues,
  decimalsFor,
  scopeLabel,
  periodLabel,
  periodChoiceLabel,
  periodNoun,
  workingDays,
  workingDaysToDate,
  dayNoun = "working day",
  progressDays,
  rates,
  scopeOf,
  showScopes,
  hiddenColumns,
}: {
  /** Leaf lines, in the report's order. */
  rows: readonly DprPeriodRow[];
  /** The same lines under their groups, in breakdown order — the table's rows. */
  tableRows: readonly DprBoqProgressTableRow[];
  /** Each group's value: its lines' values added up. */
  groupValues: ReadonlyMap<string, DprBoqGroupValue>;
  decimalsFor: (unit: string) => number;
  scopeLabel: string;
  periodLabel: string;
  periodChoiceLabel: string;
  periodNoun: string;
  /** Days a sheet was expected on in the period (recording days by the schedule), and up to today. */
  workingDays: number;
  workingDaysToDate: number;
  /** "recording day" when a weekly or specific-days schedule sets the expected days. */
  dayNoun?: string;
  /** Dates in the period, up to today, with any work recorded. */
  progressDays: number;
  /** BOQ rates by line id (`buildDprRateLookup(boqItems)`), for the value figures. */
  rates: DprRateLookup;
  /** A line's scope, for the value-by-scope table and the table's Scope column. */
  scopeOf: (boqItemId: string) => DprScope | undefined;
  /** "All scopes" is chosen: show the value-by-scope table and a Scope column. */
  showScopes: boolean;
  /** Settings › Columns: what is hidden on the lines table and on Value by scope. */
  hiddenColumns?: DprHiddenColumns;
}) {
  /** A finding narrowing the table to its lines. */
  const [focus, setFocus] = useState<{ title: string; ids: readonly string[] } | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);

  if (rows.length === 0) {
    return (
      <DprReportCard
        icon={Activity}
        colours={["#6ee7b7", "#059669"]}
        title="BOQ progress by line"
        subtitle={`${scopeLabel} · ${periodChoiceLabel} · ${periodLabel}`}
      >
        <DprReportZero
          icon={Activity}
          colours={["#6ee7b7", "#059669"]}
          glow={["rgba(110, 231, 183, 0.6)", "rgba(147, 197, 253, 0.6)"]}
          title="Nothing recorded or projected for this period"
          text="Change the period or scope, or record a day's progress."
        />
      </DprReportCard>
    );
  }

  const summary = summariseDprProgress(rows);
  const checks = buildDprProgressChecks(rows, {
    workingDays,
    workingDaysToDate,
    progressDays,
    periodNoun,
    decimalsFor,
    dayNoun,
  });
  const values = summariseDprPeriodValues(rows, rates);
  const unpriced = dprUnpricedText(values.unpriced);
  const byScope = showScopes ? dprPeriodValuesByScope(rows, rates, scopeOf) : [];
  /** A compact amount, with the exact one on hover. "—" when no line in the figure has a rate. */
  const money = (value: number) =>
    values.priced === 0 ? (
      "—"
    ) : (
      <span title={formatDprValue(value)} className="tabular-nums">
        {formatDprValueCompact(value)}
      </span>
    );
  const noRates = values.priced === 0 ? "No line here has a rate" : "";
  /** Narrow the table to a finding's lines, and bring it into view. */
  const showLines = (title: string, ids: readonly string[]) => {
    setFocus({ title, ids });
    tableRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  return (
    <div className="space-y-3">
      {/* The period at a glance, in one slim strip: four lines figures, then the same period in money
          (quantity × the BOQ rate, so lines in different units add up). */}
      <DprStatStrip label="The period at a glance" columns={8}>
        <DprStat
          label="Lines with progress"
          accent="#7c3aed"
          value={summary.withProgress.length}
          detail={summary.withProgress.length === rows.length ? periodLabel : `of ${rows.length} planned or worked`}
        />
        <DprStat
          label="Completed"
          accent="#059669"
          value={
            <>
              {summary.completed.length}
              <span className="text-xs font-bold text-muted-foreground"> / {rows.length}</span>
            </>
          }
          detail={itemList(summary.completed, "100% of BOQ: none yet")}
        />
        <DprStat
          label="Behind plan"
          accent="#e11d48"
          value={summary.behind.length}
          valueClassName={summary.behind.length > 0 ? "text-rose-600" : undefined}
          detail={itemList(summary.behind, "None")}
        />
        <DprStat
          label="Ahead of plan"
          accent="#0d9488"
          value={summary.ahead.length}
          valueClassName={summary.ahead.length > 0 ? "text-emerald-600" : undefined}
          detail={itemList(summary.ahead, "None")}
        />
        <DprStat label="Planned value" accent="#2563eb" value={money(values.planned)} detail={noRates || "projected × rate"} />
        <DprStat
          label="Value done"
          accent="#059669"
          value={money(values.actual)}
          detail={
            noRates ||
            [values.achievementPct === null ? "nothing priced planned" : `${formatPct(values.achievementPct)} of planned`, unpriced]
              .filter(Boolean)
              .join(" · ")
          }
        />
        <DprStat
          label="Value to date"
          accent="#7c3aed"
          value={money(values.toDate)}
          detail={noRates || (values.progressPct === null ? "no BOQ value" : `${formatPct(values.progressPct)} of BOQ value`)}
        />
        <DprStat
          label="Balance value"
          accent="#d97706"
          value={money(values.balance)}
          detail={noRates || `of ${formatDprValueCompact(values.boq)} BOQ value`}
        />
      </DprStatStrip>

      {byScope.length > 1 ? <ValueByScope rows={byScope} total={values} hiddenColumns={hiddenColumns} /> : null}

      {/* What stands out, a line each; each finding can narrow the table below to its lines. */}
      <DprFindingsList
        empty={`No line is planned above its BOQ, none was worked without a plan, and progress is recorded on every ${dayNoun} so far this ${periodNoun}.`}
        findings={checks.map((check) => ({
          key: check.key,
          tone: check.tone,
          title: check.title,
          detail: check.detail,
          action:
            check.ids.length > 0 ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 shrink-0 rounded-lg px-2 text-[11.5px] font-bold"
                onClick={() => showLines(check.title, check.ids)}
              >
                <ListFilter className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Show {check.ids.length === 1 ? "this line" : `these ${check.ids.length} lines`}
              </Button>
            ) : undefined,
        }))}
      />

      <div ref={tableRef} className="scroll-mt-4">
        <DprReportCard
          icon={Activity}
          colours={["#6ee7b7", "#059669"]}
          title="BOQ progress by line"
          subtitle={`${scopeLabel} · ${periodChoiceLabel} · ${periodLabel} · the same rows as Export CSV`}
          aside={
            <InfoTip label="About BOQ progress by line">
              Every line planned or worked in the period. Status says what the period shows: behind (worked
              less than planned), not worked (planned, nothing recorded), ahead or on plan, worked without a
              plan, or completed (its whole BOQ done). % of BOQ is the work to date against the line&apos;s BOQ
              quantity. A line split into sub-items is a group: its figures roll up in its own unit, its
              values are its lines&apos; added up, and it folds. Values are quantity × the BOQ rate; a line with
              no rate shows —.
            </InfoTip>
          }
        >
          <DprBoqProgressTable
            rows={tableRows}
            groupValues={groupValues}
            rates={rates}
            decimalsFor={decimalsFor}
            showScopes={showScopes}
            scopeOf={scopeOf}
            focus={focus}
            onClearFocus={() => setFocus(null)}
            hiddenColumns={hiddenColumns}
          />
        </DprReportCard>
      </div>
    </div>
  );
}

/** "3", or "3 (1 no rate)" when some of the scope's lines carry no rate. */
const linesText = (lines: number, unpriced: number) => (unpriced > 0 ? `${lines} (${unpriced} no rate)` : String(lines));

/**
 * The period's value scope by scope — shown with "All scopes", when more than one scope has lines.
 * One line per scope, every figure in whole rupees, and a total row over every line in the report.
 */
/** Value by scope's columns, in order (Settings › Columns: "report-value-by-scope"). */
const SCOPE_VALUE_COLUMNS = ["slNo", "scope", "lines", "plannedValue", "valueDone", "achieved", "valueToDate", "boqValue", "boqPct"] as const;
type ScopeValueColumn = (typeof SCOPE_VALUE_COLUMNS)[number];

function ValueByScope({
  rows,
  total,
  hiddenColumns,
}: {
  rows: ReturnType<typeof dprPeriodValuesByScope>;
  total: DprPeriodValueSummary;
  hiddenColumns?: DprHiddenColumns;
}) {
  const totalLines = total.priced + total.unpriced;
  const head = "h-9 whitespace-nowrap text-right";
  const cell = "whitespace-nowrap py-1.5 text-right text-sm tabular-nums";
  const shownColumn = dprColumnsShown(hiddenColumns, "report-value-by-scope");
  const columns = SCOPE_VALUE_COLUMNS.filter((column) => shownColumn(column));
  const cellsOf = (cells: Record<ScopeValueColumn, ReactNode>) => columns.map((column) => <Fragment key={column}>{cells[column]}</Fragment>);
  return (
    <DprReportCard
      icon={IndianRupee}
      colours={["#93c5fd", "#2563eb"]}
      title="Value by scope"
      subtitle="This period, quantity × BOQ rate"
      aside={
        <InfoTip label="About “Value by scope”">
          Each line&apos;s quantity times its BOQ rate, added up per scope. Planned value is what the
          projections put in this period; value done is what submitted sheets recorded in it; value to
          date is everything recorded up to the period&apos;s end, against the BOQ value. A line with no
          rate is left out of every figure and counted beside its scope&apos;s lines.
        </InfoTip>
      }
    >
      <Table className="min-w-full">
        <TableHeader>
          <TableRow>
            {cellsOf({
              slNo: <TableHead className="h-9 w-[72px] whitespace-nowrap">SL No</TableHead>,
              scope: <TableHead className="h-9 whitespace-nowrap">Scope</TableHead>,
              lines: <TableHead className={head}>Lines</TableHead>,
              plannedValue: <TableHead className={head}>Planned value</TableHead>,
              valueDone: <TableHead className={head}>Value done</TableHead>,
              achieved: (
                <TableHead className={head} title="Value done ÷ planned value">
                  Achieved
                </TableHead>
              ),
              valueToDate: <TableHead className={head}>Value to date</TableHead>,
              boqValue: <TableHead className={head}>BOQ value</TableHead>,
              boqPct: (
                <TableHead className={head} title="Value to date ÷ BOQ value">
                  % of BOQ
                </TableHead>
              ),
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => {
            const priced = row.priced > 0;
            return (
              <TableRow key={row.scope}>
                {cellsOf({
                  slNo: <TableCell className="whitespace-nowrap py-1.5 text-sm tabular-nums text-muted-foreground">{index + 1}</TableCell>,
                  scope: (
                    <TableCell className="whitespace-nowrap py-1.5">
                      <StatusBadge status={row.scope} tone={dprScopeTone(row.scope)} />
                    </TableCell>
                  ),
                  lines: <TableCell className={cell}>{linesText(row.lines, row.unpriced)}</TableCell>,
                  plannedValue: <TableCell className={cell}>{priced ? formatDprValue(row.planned) : "—"}</TableCell>,
                  valueDone: <TableCell className={`${cell} font-semibold`}>{priced ? formatDprValue(row.actual) : "—"}</TableCell>,
                  achieved: <TableCell className={cell}>{formatPct(row.achievementPct)}</TableCell>,
                  valueToDate: <TableCell className={cell}>{priced ? formatDprValue(row.toDate) : "—"}</TableCell>,
                  boqValue: <TableCell className={cell}>{priced ? formatDprValue(row.boq) : "—"}</TableCell>,
                  boqPct: <TableCell className={cell}>{formatPct(row.progressPct)}</TableCell>,
                })}
              </TableRow>
            );
          })}
          <TableRow className="bg-muted/40 font-semibold">
            {cellsOf({
              slNo: <TableCell className="whitespace-nowrap py-1.5 text-sm" />,
              scope: <TableCell className="whitespace-nowrap py-1.5 text-sm font-bold">Total</TableCell>,
              lines: <TableCell className={cell}>{linesText(totalLines, total.unpriced)}</TableCell>,
              plannedValue: <TableCell className={cell}>{total.priced > 0 ? formatDprValue(total.planned) : "—"}</TableCell>,
              valueDone: <TableCell className={`${cell} font-bold`}>{total.priced > 0 ? formatDprValue(total.actual) : "—"}</TableCell>,
              achieved: <TableCell className={cell}>{formatPct(total.achievementPct)}</TableCell>,
              valueToDate: <TableCell className={cell}>{total.priced > 0 ? formatDprValue(total.toDate) : "—"}</TableCell>,
              boqValue: <TableCell className={cell}>{total.priced > 0 ? formatDprValue(total.boq) : "—"}</TableCell>,
              boqPct: <TableCell className={cell}>{formatPct(total.progressPct)}</TableCell>,
            })}
          </TableRow>
        </TableBody>
      </Table>
    </DprReportCard>
  );
}
