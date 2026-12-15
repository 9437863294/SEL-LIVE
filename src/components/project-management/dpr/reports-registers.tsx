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

import { useState } from "react";
import Link from "next/link";
import { CalendarDays, ClipboardCheck } from "lucide-react";
import { DPR_BASE_PATH, type DprScope } from "@/lib/project-management-dpr";
import { dprShortDate } from "@/lib/project-management-dpr-plan";
import type { DprDailyRegister, DprRecordingRow, DprRecordingSummary, DprSheetState } from "@/lib/project-management-dpr-reports";
import { dprUnpricedText, formatDprValue, formatDprValueCompact } from "@/lib/project-management-dpr-values";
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

export function DprDailyView({
  register,
  items,
  decimalsFor,
  showScopes,
  subtitle,
  periodNoun,
}: {
  register: DprDailyRegister;
  /** The register's lines, in register order: those worked are listed. */
  items: readonly DprBoqItem[];
  decimalsFor: (unit: string) => number;
  showScopes: boolean;
  subtitle: string;
  periodNoun: string;
}) {
  const { dates } = register;
  const lines = items.filter((item) => register.rows.has(item.id));
  // Lines worked that the register no longer lists (removed since) still count, at the foot.
  const known = new Set(lines.map((item) => item.id));
  const strays = [...register.rows.keys()].filter((id) => !known.has(id));
  const busiest = [...register.valueByDate].sort((a, b) => b[1] - a[1])[0] ?? null;
  const slNoWidth = dprSlNoColumnWidth(lines.map((item) => item.boqSlNo));
  // The fixed columns, the BOQ line's 260px, and a column per day.
  const minWidth = slNoWidth + 260 + (showScopes ? 92 : 0) + 64 + 96 + 112 + dates.length * 84;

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
            <col style={{ width: slNoWidth }} />
            <col />
            {showScopes ? <col className="w-[92px]" /> : null}
            <col className="w-[64px]" />
            <col className="w-[96px]" />
            <col className="w-[112px]" />
            {dates.map((date) => (
              <col key={date} className="w-[84px]" />
            ))}
          </colgroup>
          <TableHeader>
            <TableRow>
              <TableHead className="truncate">SL No</TableHead>
              <TableHead className="truncate">BOQ line</TableHead>
              {showScopes ? <TableHead className="truncate">Scope</TableHead> : null}
              <TableHead className="truncate">Unit</TableHead>
              <TableHead className="truncate text-right" title={`Counted actual over the ${periodNoun}`}>
                Total
              </TableHead>
              <TableHead className="truncate text-right" title="Total × the BOQ rate">
                Value
              </TableHead>
              {dates.map((date) => (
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
                  <TableCell className="py-1.5">
                    <DprSlNoPill slNo={item.boqSlNo} seed={item.rootBoqItemId ?? item.id} />
                  </TableCell>
                  <TableCell className="truncate text-sm" title={item.path ? `${item.path} › ${item.description}` : item.description}>
                    <span style={(item.depth ?? 0) > 0 ? { paddingLeft: (item.depth ?? 0) * 14 } : undefined}>{item.description}</span>
                  </TableCell>
                  {showScopes ? (
                    <TableCell className="py-1.5">
                      <StatusBadge status={item.scope} tone={dprScopeTone(item.scope)} />
                    </TableCell>
                  ) : null}
                  <TableCell className="truncate text-sm" title={item.unit}>
                    {item.unit || "—"}
                  </TableCell>
                  <TableCell className={cn(numberCell, "font-bold")}>{qty(row.total)}</TableCell>
                  <TableCell className={cn(numberCell, "font-semibold text-emerald-700")} title={row.value === null ? "This BOQ line has no rate" : undefined}>
                    {row.value === null ? <span className="text-muted-foreground">—</span> : formatDprValue(row.value)}
                  </TableCell>
                  {dates.map((date) => {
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
                <TableCell colSpan={(showScopes ? 6 : 5) + dates.length} className="text-xs text-muted-foreground">
                  {plural(strays.length, "line")} worked in the {periodNoun} {strays.length === 1 ? "is" : "are"} no longer in the
                  BOQ register; {strays.length === 1 ? "its" : "their"} figures are left out above.
                </TableCell>
              </TableRow>
            ) : null}
            {/* Each day's work in money: its priced lines added up. */}
            <TableRow className="border-t-2 border-border/60 bg-muted/40 hover:bg-muted/40">
              <TableCell colSpan={showScopes ? 5 : 4} className="text-sm font-bold">
                Value by day
              </TableCell>
              <TableCell className={cn(numberCell, "font-extrabold text-emerald-700")}>{formatDprValue(register.totalValue)}</TableCell>
              {dates.map((date) => (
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

export function DprRecordingView({
  rows,
  summary,
  mappingId,
  showScopes,
  subtitle,
  dayNoun,
}: {
  rows: readonly DprRecordingRow[];
  summary: DprRecordingSummary;
  mappingId: string;
  showScopes: boolean;
  subtitle: string;
  /** "working day", or "recording day" while a scope shown is not recorded daily. */
  dayNoun: string;
}) {
  const [filter, setFilter] = useState<RecordingFilter>("all");
  const shown = rows.filter((row) =>
    filter === "missing" ? row.state === "Missing" : filter === "drafts" ? row.state === "Draft" : true,
  );
  const sheetHref = (row: { scope: DprScope; date: string }) =>
    dprHref(`${DPR_BASE_PATH}/entry`, mappingId, { scope: row.scope, date: row.date });
  const minWidth = 128 + 68 + (showScopes ? 96 : 0) + 112 + 120 + 72 + 108 + 96 + 160 + 160 + 96;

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
              <col className="w-[128px]" />
              <col className="w-[68px]" />
              {showScopes ? <col className="w-[96px]" /> : null}
              <col className="w-[112px]" />
              <col className="w-[120px]" />
              <col className="w-[72px]" />
              <col className="w-[108px]" />
              <col className="w-[96px]" />
              <col className="w-[160px]" />
              <col />
              <col className="w-[96px]" />
            </colgroup>
            <TableHeader>
              <TableRow>
                <TableHead className="truncate">Date</TableHead>
                <TableHead className="truncate">Day</TableHead>
                {showScopes ? <TableHead className="truncate">Scope</TableHead> : null}
                <TableHead className="truncate">Sheet</TableHead>
                <TableHead className="truncate" title="A day the scope is due to record on (Settings › Recording schedule)">
                  Due
                </TableHead>
                <TableHead className="truncate text-right" title="Lines with an actual on the sheet">
                  Lines
                </TableHead>
                <TableHead className="truncate text-right" title="Headcount on the sheet, every trade">
                  Manpower
                </TableHead>
                <TableHead className="truncate text-right">Lost time</TableHead>
                <TableHead className="truncate">Prepared by</TableHead>
                <TableHead className="truncate">Submitted by</TableHead>
                <TableHead>
                  <span className="sr-only">Open</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((row) => (
                <TableRow key={`${row.scope}-${row.date}`}>
                  <TableCell className="truncate text-sm font-semibold tabular-nums">{formatDisplayDate(row.date)}</TableCell>
                  <TableCell className="truncate text-sm text-muted-foreground">{weekdayOf(row.date)}</TableCell>
                  {showScopes ? (
                    <TableCell className="py-1.5">
                      <StatusBadge status={row.scope} tone={dprScopeTone(row.scope)} />
                    </TableCell>
                  ) : null}
                  <TableCell className="py-1.5">
                    <DprReportPill tone={STATE_TONE[row.state]}>{row.state}</DprReportPill>
                  </TableCell>
                  <TableCell className="truncate text-sm text-muted-foreground">{row.expected ? "Due" : "Not a due day"}</TableCell>
                  <TableCell className={numberCell}>{row.entry ? row.lines : "—"}</TableCell>
                  <TableCell className={numberCell}>{row.entry ? row.manpower : "—"}</TableCell>
                  <TableCell className={numberCell}>{row.entry && row.lostTimeHours > 0 ? `${formatQtyAt(row.lostTimeHours, 2)} h` : "—"}</TableCell>
                  <TableCell className="truncate text-sm" title={row.entry?.preparedByName || undefined}>
                    {row.entry?.preparedByName || row.entry?.createdByName || "—"}
                  </TableCell>
                  <TableCell className="truncate text-sm" title={row.entry?.submittedByName || undefined}>
                    {row.state === "Submitted" ? row.entry?.submittedByName || "—" : "—"}
                  </TableCell>
                  <TableCell className="py-1.5 text-right">
                    <Button asChild size="sm" variant="outline" className="h-8 rounded-[10px] px-2.5 text-xs font-bold">
                      <Link href={sheetHref(row)}>{row.state === "Missing" ? "Record" : "Open"}</Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DprReportCard>
    </div>
  );
}
