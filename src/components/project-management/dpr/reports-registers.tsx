"use client";

/**
 * Daily Progress reports › Day by day and Recording (the user, 2026-12-15, of the projections and
 * the daily sheets: "i want all the possible reports for this module").
 *
 *  - **Day by day**: every BOQ line worked in the period with its counted actual on each day
 *    recorded, its total and its value, and each day's work in money at the foot.
 *  - **Recording**: every recording day of each scope up to today — the sheet submitted, a draft, or
 *    missing — with the sheets filed on other days, what each holds, and a link to open or record it.
 *
 * Props only — the figures come from `project-management-dpr-reports.ts` — so it renders the same
 * from fabricated data.
 */

import { Fragment, useState, type ReactNode } from "react";
import Link from "next/link";
import { CalendarDays, ClipboardCheck } from "lucide-react";
import { DPR_BASE_PATH, type DprScope } from "@/lib/project-management-dpr";
import { dprShortDate } from "@/lib/project-management-dpr-plan";
import type { DprDailyRegister, DprRecordingRow, DprRecordingSummary, DprSheetState } from "@/lib/project-management-dpr-reports";
import { dprUnpricedText, formatDprValue, formatDprValueCompact } from "@/lib/project-management-dpr-values";
import { dprColumnsShown, type DprHiddenColumns } from "@/lib/project-management-dpr-columns";
import type { DprBoqItem } from "@/components/project-management/dpr/use-dpr-data";
import { dprHref, dprScopeTone, formatDisplayDate, formatPct, formatQtyAt } from "@/components/project-management/dpr/dpr-shell";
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
const WEEKDAY = new Intl.DateTimeFormat("en-IN", { weekday: "short" });
const weekdayOf = (iso: string): string => {
  const [y, m, d] = iso.split("-").map(Number);
  return y && m && d ? WEEKDAY.format(new Date(y, m - 1, d)) : "";
};

/* ── Day by day ─────────────────────────────────────────────────────────────────────────────── */

/** Day by day's columns before the days, in order (Settings › Columns: "report-daily"; "days" is every day's column). */
type DailyColumn = "slNo" | "line" | "scope" | "unit" | "total" | "value";
const DAILY_COLUMNS: ReadonlyArray<{ id: DailyColumn; width: number | null }> = [
  { id: "slNo", width: null },
  { id: "line", width: null },
  { id: "scope", width: 92 },
  { id: "unit", width: 64 },
  { id: "total", width: 96 },
  { id: "value", width: 112 },
];

export function DprDailyView({
  register,
  items,
  decimalsFor,
  showScopes,
  subtitle,
  periodNoun,
  hiddenColumns,
}: {
  register: DprDailyRegister;
  /** The register's lines, in register order: those worked are listed. */
  items: readonly DprBoqItem[];
  decimalsFor: (unit: string) => number;
  showScopes: boolean;
  subtitle: string;
  periodNoun: string;
  /** Settings › Columns: the columns hidden on this table ("report-daily"). */
  hiddenColumns?: DprHiddenColumns;
}) {
  const { dates } = register;
  const shownColumn = dprColumnsShown(hiddenColumns, "report-daily");
  const columns = DAILY_COLUMNS.filter((column) => shownColumn(column.id) && (column.id !== "scope" || showScopes));
  /** The day columns, unless they are hidden (then the table is the lines and their totals). */
  const dayColumns = shownColumn("days") ? dates : [];
  const cellsOf = (cells: Record<DailyColumn, ReactNode>) => columns.map((column) => <Fragment key={column.id}>{cells[column.id]}</Fragment>);
  /** The foot's label spans every column before Value (all of them, with Value hidden). */
  const valueIndex = columns.findIndex((column) => column.id === "value");
  const labelSpan = valueIndex < 0 ? columns.length : valueIndex;
  const lines = items.filter((item) => register.rows.has(item.id));
  // Lines worked that the register no longer lists (removed since) still count, at the foot.
  const known = new Set(lines.map((item) => item.id));
  const strays = [...register.rows.keys()].filter((id) => !known.has(id));
  const busiest = [...register.valueByDate].sort((a, b) => b[1] - a[1])[0] ?? null;
  const slNoWidth = dprSlNoColumnWidth(lines.map((item) => item.boqSlNo));
  // The fixed columns, the BOQ line's 260px, and a column per day.
  const minWidth = slNoWidth + 260 + columns.reduce((sum, column) => sum + (column.width ?? 0), 0) + dayColumns.length * 84;

  if (dates.length === 0) {
    return (
      <DprReportCard icon={CalendarDays} colours={["#67e8f9", "#0891b2"]} title="Day by day" subtitle={subtitle}>
        <DprReportZero
          icon={CalendarDays}
          colours={["#67e8f9", "#0891b2"]}
          glow={["rgba(103, 232, 249, 0.5)", "rgba(147, 197, 253, 0.45)"]}
          title={`No work recorded in this ${periodNoun}`}
          text="Submitted sheets with an actual on them show here, a column per day."
        />
      </DprReportCard>
    );
  }

  return (
    <div className="space-y-4">
      <DprStatStrip label="Figures at a glance">
        <DprStat
          accent="#0891b2"
          label="Days worked"
          value={String(dates.length)}
          detail={`${dprShortDate(dates[0])} to ${dprShortDate(dates[dates.length - 1])}`}
        />
        <DprStat
          accent="#7c3aed"
          label="Lines worked"
          value={String(register.rows.size)}
          detail={`BOQ lines with an actual this ${periodNoun}`}
        />
        <DprStat
          accent="#059669"
          label="Value done"
          value={<span title={formatDprValue(register.totalValue)}>{formatDprValueCompact(register.totalValue)}</span>}
          detail={dprUnpricedText(register.unpriced) || "actual × BOQ rate"}
        />
        <DprStat
          accent="#d97706"
          label="Busiest day"
          value={busiest ? <span title={formatDprValue(busiest[1])}>{formatDprValueCompact(busiest[1])}</span> : "—"}
          detail={busiest ? `${weekdayOf(busiest[0])} ${formatDisplayDate(busiest[0])}` : "no priced work"}
        />
      </DprStatStrip>

      <DprReportCard
        icon={CalendarDays}
        colours={["#67e8f9", "#0891b2"]}
        title="Day by day"
        subtitle={subtitle}
        aside={<DprReportPill tone="neutral">{plural(dates.length, "day")}</DprReportPill>}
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
            {dayColumns.map((date) => (
              <col key={date} className="w-[84px]" />
            ))}
          </colgroup>
          <TableHeader>
            <TableRow>
              {cellsOf({
                slNo: <TableHead className="truncate">SL No</TableHead>,
                line: <TableHead className="truncate">BOQ line</TableHead>,
                scope: <TableHead className="truncate">Scope</TableHead>,
                unit: <TableHead className="truncate">Unit</TableHead>,
                total: (
                  <TableHead className="truncate text-right" title={`Counted actual over the ${periodNoun}`}>
                    Total
                  </TableHead>
                ),
                value: (
                  <TableHead className="truncate text-right" title="Total × the BOQ rate">
                    Value
                  </TableHead>
                ),
              })}
              {dayColumns.map((date) => (
                <TableHead key={date} className="truncate text-right" title={`${weekdayOf(date)} ${formatDisplayDate(date)}`}>
                  {dprShortDate(date)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map((item) => {
              const row = register.rows.get(item.id)!;
              const qty = (value: number) => formatQtyAt(value, decimalsFor(item.unit));
              return (
                <TableRow key={item.id}>
                  {cellsOf({
                    slNo: (
                      <TableCell className="py-1.5">
                        <DprSlNoPill slNo={item.boqSlNo} seed={item.rootBoqItemId ?? item.id} />
                      </TableCell>
                    ),
                    line: (
                      <TableCell className="truncate text-sm" title={item.path ? `${item.path} › ${item.description}` : item.description}>
                        <span style={(item.depth ?? 0) > 0 ? { paddingLeft: (item.depth ?? 0) * 14 } : undefined}>{item.description}</span>
                      </TableCell>
                    ),
                    scope: (
                      <TableCell className="py-1.5">
                        <StatusBadge status={item.scope} tone={dprScopeTone(item.scope)} />
                      </TableCell>
                    ),
                    unit: (
                      <TableCell className="truncate text-sm" title={item.unit}>
                        {item.unit || "—"}
                      </TableCell>
                    ),
                    total: <TableCell className={cn(numberCell, "font-bold")}>{qty(row.total)}</TableCell>,
                    value: (
                      <TableCell className={cn(numberCell, "font-semibold text-emerald-700")} title={row.value === null ? "This BOQ line has no rate" : undefined}>
                        {row.value === null ? <span className="text-muted-foreground">—</span> : formatDprValue(row.value)}
                      </TableCell>
                    ),
                  })}
                  {dayColumns.map((date) => {
                    const value = row.byDate.get(date);
                    return (
                      <TableCell key={date} className={numberCell}>
                        {value ? qty(value) : <span className="text-muted-foreground/50">·</span>}
                      </TableCell>
                    );
                  })}
                </TableRow>
              );
            })}
            {strays.length > 0 ? (
              <TableRow>
                <TableCell colSpan={columns.length + dayColumns.length} className="text-xs text-muted-foreground">
                  {plural(strays.length, "line")} worked in the {periodNoun} {strays.length === 1 ? "is" : "are"} no longer in the
                  BOQ register; {strays.length === 1 ? "its" : "their"} figures are left out above.
                </TableCell>
              </TableRow>
            ) : null}
            {/* Each day's work in money: its priced lines added up. */}
            <TableRow className="border-t-2 border-border/60 bg-muted/40 hover:bg-muted/40">
              <TableCell colSpan={labelSpan} className="text-sm font-bold">
                Value by day
              </TableCell>
              {valueIndex < 0 ? null : (
                <TableCell className={cn(numberCell, "font-extrabold text-emerald-700")}>{formatDprValue(register.totalValue)}</TableCell>
              )}
              {dayColumns.map((date) => (
                <TableCell key={date} className={cn(numberCell, "font-semibold")} title={formatDprValue(register.valueByDate.get(date) ?? 0)}>
                  {register.valueByDate.has(date) ? formatDprValueCompact(register.valueByDate.get(date) ?? 0) : "—"}
                </TableCell>
              ))}
            </TableRow>
          </TableBody>
        </Table>
      </DprReportCard>
    </div>
  );
}

/* ── Recording ──────────────────────────────────────────────────────────────────────────────── */

type RecordingFilter = "all" | "missing" | "drafts";

const STATE_TONE: Record<DprSheetState, "success" | "warning" | "danger"> = {
  Submitted: "success",
  Draft: "warning",
  Missing: "danger",
};

/** Recording's columns, in order (Settings › Columns: "report-recording"), and widths in px. */
type RecordingColumn = "date" | "day" | "scope" | "sheet" | "due" | "lines" | "manpower" | "lostTime" | "preparedBy" | "submittedBy" | "action";
const RECORDING_COLUMNS: ReadonlyArray<{ id: RecordingColumn; width: number | null }> = [
  { id: "date", width: 128 },
  { id: "day", width: 68 },
  { id: "scope", width: 96 },
  { id: "sheet", width: 112 },
  { id: "due", width: 120 },
  { id: "lines", width: 72 },
  { id: "manpower", width: 108 },
  { id: "lostTime", width: 96 },
  { id: "preparedBy", width: 160 },
  { id: "submittedBy", width: null },
  { id: "action", width: 96 },
];

export function DprRecordingView({
  rows,
  summary,
  mappingId,
  showScopes,
  subtitle,
  dayNoun,
  hiddenColumns,
}: {
  rows: readonly DprRecordingRow[];
  summary: DprRecordingSummary;
  mappingId: string;
  showScopes: boolean;
  subtitle: string;
  /** "working day", or "recording day" while a scope shown is not recorded daily. */
  dayNoun: string;
  /** Settings › Columns: the columns hidden on this table ("report-recording"). */
  hiddenColumns?: DprHiddenColumns;
}) {
  const [filter, setFilter] = useState<RecordingFilter>("all");
  const shownColumn = dprColumnsShown(hiddenColumns, "report-recording");
  const columns = RECORDING_COLUMNS.filter((column) => shownColumn(column.id) && (column.id !== "scope" || showScopes));
  const cellsOf = (cells: Record<RecordingColumn, ReactNode>) => columns.map((column) => <Fragment key={column.id}>{cells[column.id]}</Fragment>);
  const shown = rows.filter((row) =>
    filter === "missing" ? row.state === "Missing" : filter === "drafts" ? row.state === "Draft" : true,
  );
  const sheetHref = (row: { scope: DprScope; date: string }) =>
    dprHref(`${DPR_BASE_PATH}/entry`, mappingId, { scope: row.scope, date: row.date });
  // The fixed columns, and at least 160px for Submitted by.
  const minWidth = columns.reduce((sum, column) => sum + (column.width ?? 160), 0);

  return (
    <div className="space-y-4">
      <DprStatStrip label="Figures at a glance">
        <DprStat
          accent="#2563eb"
          label={`${dayNoun.charAt(0).toUpperCase()}${dayNoun.slice(1)}s`}
          value={String(summary.expected)}
          detail={`due up to today${summary.extra > 0 ? ` · ${summary.extra} sheet${summary.extra === 1 ? "" : "s"} on other days` : ""}`}
        />
        <DprStat
          accent="#059669"
          label="Submitted"
          value={String(summary.submitted)}
          valueClassName="text-emerald-600"
          detail={summary.submittedPct === null ? "nothing due yet" : `${formatPct(summary.submittedPct)} of the ${dayNoun}s due`}
        />
        <DprStat
          accent="#d97706"
          label="Drafts"
          value={String(summary.drafts)}
          valueClassName={summary.drafts > 0 ? "text-amber-600" : undefined}
          detail="saved, not submitted: not counted"
        />
        <DprStat
          accent="#e11d48"
          label="Missing"
          value={String(summary.missing)}
          valueClassName={summary.missing > 0 ? "text-rose-600" : undefined}
          detail={summary.missing > 0 ? `${dayNoun}s with no sheet` : "every day due has a sheet"}
        />
      </DprStatStrip>

      <DprReportCard
        icon={ClipboardCheck}
        colours={["#93c5fd", "#2563eb"]}
        title="Recording"
        subtitle={subtitle}
        aside={
          <span className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-muted p-0.5" role="group" aria-label="Show">
            {(
              [
                ["all", "Every day"],
                ["missing", `Missing (${summary.missing})`],
                ["drafts", `Drafts (${summary.drafts})`],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
                className={cn(
                  "h-7 whitespace-nowrap rounded-md px-2.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  filter === value ? "bg-card text-blue-700 shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </span>
        }
      >
        {shown.length === 0 ? (
          <DprReportZero
            icon={ClipboardCheck}
            colours={["#93c5fd", "#2563eb"]}
            glow={["rgba(147, 197, 253, 0.5)", "rgba(110, 231, 183, 0.45)"]}
            title={filter === "missing" ? "No sheet is missing" : filter === "drafts" ? "No draft is waiting" : "Nothing was due in this period"}
            clear={filter !== "all" ? "All clear" : undefined}
          />
        ) : (
          <Table {...TABLE_PROPS} className="table-fixed" style={{ minWidth }}>
            <colgroup>
              {columns.map((column) => (column.width === null ? <col key={column.id} /> : <col key={column.id} style={{ width: column.width }} />))}
            </colgroup>
            <TableHeader>
              <TableRow>
                {cellsOf({
                  date: <TableHead className="truncate">Date</TableHead>,
                  day: <TableHead className="truncate">Day</TableHead>,
                  scope: <TableHead className="truncate">Scope</TableHead>,
                  sheet: <TableHead className="truncate">Sheet</TableHead>,
                  due: (
                    <TableHead className="truncate" title="A day the scope is due to record on (Settings › Recording schedule)">
                      Due
                    </TableHead>
                  ),
                  lines: (
                    <TableHead className="truncate text-right" title="Lines with an actual on the sheet">
                      Lines
                    </TableHead>
                  ),
                  manpower: (
                    <TableHead className="truncate text-right" title="Headcount on the sheet, every trade">
                      Manpower
                    </TableHead>
                  ),
                  lostTime: <TableHead className="truncate text-right">Lost time</TableHead>,
                  preparedBy: <TableHead className="truncate">Prepared by</TableHead>,
                  submittedBy: <TableHead className="truncate">Submitted by</TableHead>,
                  action: (
                    <TableHead>
                      <span className="sr-only">Open</span>
                    </TableHead>
                  ),
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((row) => (
                <TableRow key={`${row.scope}-${row.date}`}>
                  {cellsOf({
                    date: <TableCell className="truncate text-sm font-semibold tabular-nums">{formatDisplayDate(row.date)}</TableCell>,
                    day: <TableCell className="truncate text-sm text-muted-foreground">{weekdayOf(row.date)}</TableCell>,
                    scope: (
                      <TableCell className="py-1.5">
                        <StatusBadge status={row.scope} tone={dprScopeTone(row.scope)} />
                      </TableCell>
                    ),
                    sheet: (
                      <TableCell className="py-1.5">
                        <DprReportPill tone={STATE_TONE[row.state]}>{row.state}</DprReportPill>
                      </TableCell>
                    ),
                    due: <TableCell className="truncate text-sm text-muted-foreground">{row.expected ? "Due" : "Not a due day"}</TableCell>,
                    lines: <TableCell className={numberCell}>{row.entry ? row.lines : "—"}</TableCell>,
                    manpower: <TableCell className={numberCell}>{row.entry ? row.manpower : "—"}</TableCell>,
                    lostTime: (
                      <TableCell className={numberCell}>{row.entry && row.lostTimeHours > 0 ? `${formatQtyAt(row.lostTimeHours, 2)} h` : "—"}</TableCell>
                    ),
                    preparedBy: (
                      <TableCell className="truncate text-sm" title={row.entry?.preparedByName || undefined}>
                        {row.entry?.preparedByName || row.entry?.createdByName || "—"}
                      </TableCell>
                    ),
                    submittedBy: (
                      <TableCell className="truncate text-sm" title={row.entry?.submittedByName || undefined}>
                        {row.state === "Submitted" ? row.entry?.submittedByName || "—" : "—"}
                      </TableCell>
                    ),
                    action: (
                      <TableCell className="py-1.5 text-right">
                        <Button asChild size="sm" variant="outline" className="h-8 rounded-[10px] px-2.5 text-xs font-bold">
                          <Link href={sheetHref(row)}>{row.state === "Missing" ? "Record" : "Open"}</Link>
                        </Button>
                      </TableCell>
                    ),
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DprReportCard>
    </div>
  );
}
