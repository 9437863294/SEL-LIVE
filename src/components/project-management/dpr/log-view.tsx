"use client";

/**
 * Daily Progress log — every sheet filed on this project, newest first — laid out as Site daily
 * entry and Record progress are (the user, 2026-11-27: "make this layout same"; the shared parts are
 * in `sheet-parts.tsx`): a compact command header with the scope pills and the last 14 days, four
 * figures over the sheets shown, the sheets as a table in a card with its search and status filter
 * in the header, and what is worth a second look.
 *
 * The strip shows each of the last 14 days — its sheet submitted or a draft, a recording day with no
 * sheet (missing), another working day, or a day off — for the scope picked, or, under "All scopes",
 * the day's worst across the scopes this project has BOQ lines in (each scope's own in the tooltip).
 * Picking a day narrows the log to that day's sheets; picking it again shows every day.
 *
 * Quantities are never totalled across a sheet's lines — they are in different units — so a sheet
 * is summarised by counts (`project-management-dpr-log.ts`): lines on it, lines worked, and lines
 * that fell short of the plan snapshot taken when it was filed.
 *
 * Each sheet is a progress record, as on Record progress: a click on its row (or Open) shows it in
 * full, Edit opens it in the sheet editor (a submitted sheet is reopened first — the page confirms),
 * Delete removes a sheet that is not submitted. The page does all three; this view only asks.
 *
 * Everything it needs comes in as props, so it renders the same from fabricated data as from the
 * register: `log/page.tsx` resolves the project, the permissions and the loading states, and does
 * the writes.
 */

import { useMemo, useState, type CSSProperties } from "react";
import Link from "next/link";
import { CalendarDays, Eye, Lock, Pencil, Plus, Trash2, Unlock, X } from "lucide-react";
import {
  dprProgressRecordState,
  dprRecordBoqLines,
  dprRecordDeleteAction,
  dprRecordEditAction,
  dprRecordMatches,
  sortDprProgressRecords,
  type DprProgressRecordState,
  type DprRecordAccess,
} from "@/lib/project-management-dpr-progress-records";
import {
  buildDprRateLookup,
  dprSheetValue,
  dprSheetsValue,
  dprUnpricedText,
  formatDprValue,
  formatDprValueCompact,
} from "@/lib/project-management-dpr-values";
import {
  DPR_BASE_PATH,
  DPR_SCOPES,
  DPR_STATUSES,
  addDays,
  type DprEntry,
  type DprScope,
  type DprStatus,
} from "@/lib/project-management-dpr";
import { dprCalendar, dprShortDate } from "@/lib/project-management-dpr-plan";
import { dprColumnsShown } from "@/lib/project-management-dpr-columns";
import { dprIsRecordingDay, dprScheduleIsDaily, dprScopeScheduleOf } from "@/lib/project-management-dpr-schedule";
import { buildDprLogChecks, dprLogSheetStats, summariseDprLog } from "@/lib/project-management-dpr-log";
import type { DprDataState } from "@/components/project-management/dpr/use-dpr-data";
import {
  DPR_TABS,
  DprPageShell,
  dprHref,
  formatDisplayDate,
  formatQty,
  todayIso,
} from "@/components/project-management/dpr/dpr-shell";
import { ScopeBadge } from "@/components/project-management/dpr/projections-shared";
import { DprFindingsList, DprReportPill, DprSlNoPill } from "@/components/project-management/dpr/reports-parts";
import {
  DPR_SHEET_DAY_DOT,
  DPR_SMALL_BUTTON,
  DPR_TABLE_HEAD,
  DprCommandHeader,
  DprDayStrip,
  DprKpiCard,
  DprPhoneCard,
  DprPhoneList,
  DprRowFilter,
  DprScopePills,
  DprWorkCard,
  dprIsRowOwnClick,
  dprWeekdayDate,
  type DprDayPill,
  type DprSheetDayState,
  type DprStripDay,
} from "@/components/project-management/dpr/sheet-parts";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

const LOG_TAB = DPR_TABS.find((tab) => tab.key === "log")!;
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

const SCOPE_OPTIONS: ReadonlyArray<DprScope | "All"> = ["All", ...DPR_SCOPES];

/** BOQ lines named on a sheet's row before the rest are counted as "+N". */
const LINES_SHOWN = 3;

/** A row's actions are icons (named on hover and to a screen reader), so the table fits a laptop. */
const ACTION_BUTTON = "h-8 w-8 rounded-lg";

/** Worst first: under "All scopes" a day's dot is the worst of its scopes'. */
const DAY_ORDER: readonly DprSheetDayState[] = ["missing", "draft", "submitted", "notDue", "off"];

/** A day's standing in words, for one scope… */
const DAY_TEXT: Record<DprSheetDayState, string> = {
  submitted: "Submitted",
  draft: "Draft",
  missing: "No sheet on a recording day",
  notDue: "Not a recording day",
  off: "Not a working day",
};
/** …and per scope, under "All scopes". */
const DAY_TEXT_SHORT: Record<DprSheetDayState, string> = {
  submitted: "submitted",
  draft: "draft",
  missing: "no sheet",
  notDue: "not due",
  off: "day off",
};

const weekdayOf = (isoDate: string): string => {
  const date = new Date(`${isoDate}T00:00:00`);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("en-IN", { weekday: "short" });
};

/** "Sat 21 Nov 2026" */
const dayLabel = (isoDate: string): string => {
  const weekday = weekdayOf(isoDate);
  return `${weekday ? `${weekday} ` : ""}${formatDisplayDate(isoDate)}`;
};

/** Whole days from one ISO date to another (negative when `to` is earlier). */
const daysBetween = (from: string, to: string): number => {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Number.isNaN(a) || Number.isNaN(b) ? Number.NaN : Math.round((b - a) / 86_400_000);
};

function StatePill({ state }: { state: DprProgressRecordState }) {
  if (state === "submitted") {
    return (
      <DprReportPill tone="success">
        <Lock className="mr-1 inline h-3 w-3 align-[-1px]" aria-hidden="true" />
        Submitted
        <span className="sr-only"> and locked</span>
      </DprReportPill>
    );
  }
  return <DprReportPill tone="warning">{state === "reopened" ? "Reopened" : "Draft"}</DprReportPill>;
}

export interface DprLogViewProps {
  /** The register as `useDprData` gives it; only these parts are read. */
  data: Pick<DprDataState, "entries" | "settings" | "isLoading" | "projectName" | "boqItems">;
  mappingId: string;
  /** May record progress (the Add action): shows the Record progress button. */
  canRecord: boolean;
  /** What this user may do with a sheet: edit it (Add, and Reopen for a submitted one), delete it. */
  access: DprRecordAccess;
  /** Open pressed: show the sheet in full. */
  onOpen: (entry: DprEntry) => void;
  /** Edit pressed; the page handles reopening a submitted sheet first (it confirms). */
  onEdit: (entry: DprEntry) => void;
  /** Resolve true once deleted. */
  onDelete: (entry: DprEntry) => Promise<boolean>;
  /** Defaults to the real today; fixed for a test. */
  today?: string;
}

export function DprLogView({
  data,
  mappingId,
  canRecord,
  access,
  onOpen,
  onEdit,
  onDelete,
  today: todayProp,
}: DprLogViewProps) {
  const { entries, settings, isLoading, projectName, boqItems } = data;
  /** Quantity × the BOQ line's rate; a line with no rate is counted, never priced. */
  const rates = useMemo(() => buildDprRateLookup(boqItems), [boqItems]);
  const [today] = useState(() => todayProp ?? todayIso());
  const [scope, setScope] = useState<DprScope | "All">("All");
  const [status, setStatus] = useState<DprStatus | "All">("All");
  const [search, setSearch] = useState("");
  /** A day picked on the strip: the log narrows to its sheets; picked again, every day shows. */
  const [day, setDay] = useState<string | null>(null);
  /** The sheet waiting on its delete to be confirmed. */
  const [deleting, setDeleting] = useState<DprEntry | null>(null);

  const calendar = useMemo(() => dprCalendar(settings), [settings]);
  /** Whether a column of the sheets table shows (Settings › Columns, "log"); SL No, Date and Action always do. */
  const show = useMemo(() => dprColumnsShown(settings.hiddenColumns, "log"), [settings.hiddenColumns]);
  /** The scopes this project has BOQ lines in: the ones a sheet is expected for. */
  const scopesWithLines = useMemo(
    () => DPR_SCOPES.filter((candidate) => boqItems.some((item) => item.scope === candidate)),
    [boqItems],
  );

  const shown = useMemo(
    () =>
      sortDprProgressRecords(
        entries
          .filter((entry) => (scope === "All" ? true : entry.scope === scope))
          .filter((entry) => (status === "All" ? true : entry.status === status))
          .filter((entry) => (day ? entry.date === day : true))
          .filter((entry) => dprRecordMatches(entry, search)),
      ),
    [entries, scope, status, day, search],
  );
  const filtered = scope !== "All" || status !== "All" || day !== null || search.trim() !== "";
  const clearFilters = () => {
    setScope("All");
    setStatus("All");
    setDay(null);
    setSearch("");
  };

  const summary = useMemo(() => summariseDprLog(shown), [shown]);
  const shownValue = useMemo(() => dprSheetsValue(shown, rates), [shown, rates]);
  const checks = useMemo(
    () =>
      buildDprLogChecks(shown, {
        calendar,
        today,
        backdateDays: settings.backdateDays,
        scope,
        // A sheet is expected only on its scope's recording days (Daily Progress › Settings), and
        // with "All scopes" only for the scopes this project has BOQ lines in.
        schedule: settings.recordingSchedule,
        scopes: scopesWithLines,
      }),
    [shown, calendar, today, settings.backdateDays, settings.recordingSchedule, scope, scopesWithLines],
  );

  /** The scopes the strip speaks for: the one picked, or every scope with BOQ lines. */
  const scopesInView: DprScope[] = scope === "All" ? scopesWithLines : [scope];
  /** The last fourteen days, oldest first: each day's sheet for the scope, or the worst of the scopes. */
  const recentDays = useMemo((): DprStripDay[] => {
    const byKey = new Map(entries.map((entry) => [`${entry.scope}|${entry.date}`, entry]));
    const inView: DprScope[] = scope === "All" ? scopesWithLines : [scope];
    return Array.from({ length: 14 }, (_, index) => {
      const date = addDays(today, index - 13);
      const working = calendar.isWorkingDay(date);
      const parts = inView.map((candidate) => {
        const filed = byKey.get(`${candidate}|${date}`);
        const state: DprSheetDayState = filed
          ? filed.status === "Submitted"
            ? "submitted"
            : "draft"
          : dprIsRecordingDay(dprScopeScheduleOf(settings.recordingSchedule, candidate), calendar, date)
            ? "missing"
            : working
              ? "notDue"
              : "off";
        return { scope: candidate, state };
      });
      const state = DAY_ORDER.find((candidate) => parts.some((part) => part.state === candidate)) ?? (working ? "notDue" : "off");
      const statusText =
        parts.length === 1
          ? DAY_TEXT[state]
          : parts.length === 0
            ? DAY_TEXT[state]
            : parts.map((part) => `${part.scope} ${DAY_TEXT_SHORT[part.state]}`).join(" · ");
      return { day: date, dot: DPR_SHEET_DAY_DOT[state], statusText };
    });
  }, [entries, today, calendar, settings.recordingSchedule, scope, scopesWithLines]);
  const legend = [
    { dot: DPR_SHEET_DAY_DOT.submitted, label: "Submitted" },
    { dot: DPR_SHEET_DAY_DOT.draft, label: "Draft" },
    { dot: DPR_SHEET_DAY_DOT.missing, label: "Missing" },
    ...(scopesInView.every((candidate) => dprScheduleIsDaily(dprScopeScheduleOf(settings.recordingSchedule, candidate)))
      ? []
      : [{ dot: DPR_SHEET_DAY_DOT.notDue, label: "Not a recording day" }]),
  ];

  /** The header's pill: the sheets shown, at a glance. */
  const pill: DprDayPill = isLoading
    ? { text: "Loading…", className: "bg-muted text-muted-foreground" }
    : summary.sheets === 0
      ? { text: entries.length === 0 ? "No sheets yet" : "None in this view", className: "bg-muted text-muted-foreground" }
      : summary.drafts > 0
        ? { text: `${plural(summary.drafts, "draft")} not submitted`, className: "bg-amber-100 text-amber-800" }
        : { text: "All submitted", className: "bg-emerald-100 text-emerald-800" };

  // Straight to the sheet editor: Record progress itself lands on its list of records.
  const recordHref = dprHref(`${DPR_BASE_PATH}/entry`, mappingId, { view: "sheet" });

  return (
    <DprPageShell>
      <DprCommandHeader
        mappingId={mappingId}
        icon={LOG_TAB.icon}
        projectName={projectName}
        pill={pill}
        title={LOG_TAB.label}
        controls={
          <DprScopePills
            value={scope}
            options={SCOPE_OPTIONS}
            onChange={setScope}
            labelOf={(option) => (option === "All" ? "All scopes" : option)}
          />
        }
        badges={
          canRecord ? (
            <Button
              asChild
              size="sm"
              className="h-8 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700"
            >
              <Link href={recordHref}>
                <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Record progress
              </Link>
            </Button>
          ) : null
        }
      >
        <DprDayStrip
          days={recentDays}
          selected={day ?? ""}
          onSelect={(picked) => setDay((current) => (current === picked ? null : picked))}
          legend={legend}
        />
      </DprCommandHeader>

      {/* ── The sheets shown, at a glance ──────────────────────────────────────────────────── */}
      {!isLoading ? (
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border/60 bg-border/60 shadow-sm lg:grid-cols-4">
          <DprKpiCard
            label="Sheets filed"
            value={String(summary.sheets)}
            detail={
              summary.sheets === 0
                ? "None in this view"
                : summary.drafts === 0
                  ? "All submitted"
                  : `${plural(summary.drafts, "draft")} not submitted`
            }
          />
          <DprKpiCard
            label="Value done"
            value={shownValue.priced > 0 ? formatDprValueCompact(shownValue.actual) : "—"}
            valueClassName="text-emerald-700 dark:text-emerald-300"
            info="Each line's actual × its BOQ rate, added up over the sheets shown. A line with no rate is counted, never priced."
            detail={
              shownValue.unpriced > 0
                ? `${dprUnpricedText(shownValue.unpriced)} · ${summary.worked} lines worked`
                : shownValue.priced > 0
                  ? `of ${formatDprValueCompact(shownValue.planned)} planned · ${summary.worked} worked, ${summary.behind} behind`
                  : `${summary.worked} lines worked · ${summary.behind} behind plan`
            }
          />
          <DprKpiCard
            label="Manpower"
            value={formatQty(summary.manpower)}
            valueClassName="text-indigo-700 dark:text-indigo-300"
            detail="Man-days across the sheets shown"
          />
          <DprKpiCard
            label="Lost hours"
            value={formatQty(summary.lostHours)}
            valueClassName={summary.lostHours > 0 ? "text-rose-700 dark:text-rose-300" : undefined}
            detail={summary.lostDays > 0 ? `On ${plural(summary.lostDays, "sheet")}` : "No time lost"}
          />
        </div>
      ) : null}

      {/* ── The sheets: one row each, newest first ─────────────────────────────────────────── */}
      <DprWorkCard
        title={day ? `Sheets — ${dprWeekdayDate(day)}` : "Sheets — newest first"}
        info={
          <InfoTip label="About the log">
            One row per sheet — a scope on a day — with the BOQ lines on it. A click on a row, or Open, shows the
            sheet; Edit opens it in the sheet editor. A submitted sheet is locked: a DPR approver reopens it as a
            draft first, and a draft counts in progress only once it is submitted again. Quantities are never added
            across a sheet&apos;s lines, which are in different units, so a sheet is told by counts; value is each
            line&apos;s quantity × its BOQ rate. Pick a day on the strip above to see only its sheets.
          </InfoTip>
        }
        subtitle={
          isLoading
            ? "Loading…"
            : `${plural(shown.length, "sheet")}${filtered ? ` of ${entries.length}` : ""} — a click on a row opens it.`
        }
        toolbar={
          <>
            <DprRowFilter
              value={search}
              onChange={setSearch}
              ariaLabel="Search sheets"
              placeholder="Search date, BOQ line, recorder…"
            />
            <Select value={status} onValueChange={(next) => setStatus(next as DprStatus | "All")}>
              <SelectTrigger aria-label="Status" className="h-8 w-[9.5rem] rounded-lg text-left text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="All">All statuses</SelectItem>
                {DPR_STATUSES.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {day ? (
              <button
                type="button"
                className={cn(DPR_SMALL_BUTTON, "inline-flex h-8 items-center gap-1 text-indigo-700 hover:bg-indigo-50")}
                onClick={() => setDay(null)}
                aria-label={`Showing ${dprShortDate(day)} only — show every day`}
                title="Show every day again"
              >
                {dprShortDate(day)}
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            ) : null}
          </>
        }
      >
        {isLoading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="h-11 animate-pulse rounded-lg bg-muted/50" />
            ))}
          </div>
        ) : entries.length === 0 ? (
          <PmEmptyState
            icon={CalendarDays}
            title="No daily progress recorded yet"
            description="Record a day's work against this project's Civil, Erection or Supply BOQ lines."
            action={
              canRecord ? (
                <Button asChild>
                  <Link href={recordHref}>
                    <Plus className="mr-2 h-4 w-4" /> Record progress
                  </Link>
                </Button>
              ) : undefined
            }
          />
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-10 text-center text-sm text-muted-foreground">
            <span>{day ? `No sheet matches on ${dprShortDate(day)}.` : "No sheet matches these filters."}</span>
            <Button size="sm" variant="outline" onClick={clearFilters}>
              Clear filters
            </Button>
          </div>
        ) : (
          <>
          {/* Phones: a card per sheet — the table would scroll sideways out of sight. */}
          <DprPhoneList label="Sheets">
            {shown.map((entry, index) => (
              <SheetPhoneCard
                key={entry.id}
                entry={entry}
                index={index}
                rates={rates}
                today={today}
                access={access}
                onOpen={onOpen}
                onEdit={onEdit}
                onDelete={setDeleting}
              />
            ))}
          </DprPhoneList>
          {/* From sm up: one line per sheet, short values, so the columns size to their content; a
              bounded height under a pinned header. Tighter cells than the app's default, so every
              column — the actions too — fits beside the sidebar on a laptop. */}
          <div className="hidden sm:block">
          <Table
            stickyHeader
            containerClassName="max-h-[70vh]"
            className="min-w-full"
            style={{ "--table-cell-px": "0.625rem" } as CSSProperties}
          >
            <TableHeader>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableHead className={cn(DPR_TABLE_HEAD, "whitespace-nowrap")}>SL No</TableHead>
                <TableHead className={cn(DPR_TABLE_HEAD, "whitespace-nowrap")}>Date</TableHead>
                {show("scope") ? <TableHead className={cn(DPR_TABLE_HEAD, "whitespace-nowrap")}>Scope</TableHead> : null}
                {show("lines") ? <TableHead className={cn(DPR_TABLE_HEAD, "whitespace-nowrap")}>BOQ lines</TableHead> : null}
                {show("worked") ? (
                  <TableHead className={cn(DPR_TABLE_HEAD, "whitespace-nowrap")} title="Lines with an actual above zero">
                    Worked
                  </TableHead>
                ) : null}
                {show("behind") ? (
                  <TableHead
                    className={cn(DPR_TABLE_HEAD, "whitespace-nowrap text-right")}
                    title="Planned lines whose actual fell short of the plan written onto the sheet"
                  >
                    Behind
                  </TableHead>
                ) : null}
                {show("valueDone") ? (
                  <TableHead className={cn(DPR_TABLE_HEAD, "whitespace-nowrap text-right")} title="Actual × each line's BOQ rate">
                    Value done
                  </TableHead>
                ) : null}
                {show("manpower") ? (
                  <TableHead className={cn(DPR_TABLE_HEAD, "whitespace-nowrap text-right")} title="Headcount across every trade">
                    Manpower
                  </TableHead>
                ) : null}
                {show("lostHours") ? <TableHead className={cn(DPR_TABLE_HEAD, "whitespace-nowrap text-right")}>Lost hrs</TableHead> : null}
                {show("status") ? <TableHead className={cn(DPR_TABLE_HEAD, "whitespace-nowrap")}>Status</TableHead> : null}
                {/* From 2xl only: on a laptop beside the sidebar the name is in the date's tooltip. */}
                {show("preparedBy") ? (
                  <TableHead className={cn(DPR_TABLE_HEAD, "hidden whitespace-nowrap 2xl:table-cell")}>Prepared by</TableHead>
                ) : null}
                <TableHead className={cn(DPR_TABLE_HEAD, "whitespace-nowrap text-right")}>Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((entry, index) => (
                <SheetRow
                  key={entry.id}
                  entry={entry}
                  index={index}
                  show={show}
                  rates={rates}
                  today={today}
                  access={access}
                  onOpen={onOpen}
                  onEdit={onEdit}
                  onDelete={setDeleting}
                />
              ))}
            </TableBody>
          </Table>
          </div>
          </>
        )}
      </DprWorkCard>

      {/* ── Worth checking ─────────────────────────────────────────────────────────────────── */}
      {!isLoading && shown.length > 0 ? (
        <DprFindingsList
          info="Hints from the sheets shown: drafts left unsubmitted, work recorded with no manpower, and recording days between them with no sheet. Nothing here blocks anything."
          empty="Every sheet shown has its manpower, and no recording day between them is missing a sheet."
          findings={checks.map((check) => ({ key: check.key, tone: check.tone, title: check.title, detail: check.detail, mark: check.mark }))}
        />
      ) : null}

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        destructive
        title="Delete this progress record?"
        description={
          deleting
            ? `${deleting.scope} · ${formatDisplayDate(deleting.date)} · ${plural(
                deleting.lines?.length ?? 0,
                "BOQ line",
              )}, its manpower, plant and diary. This cannot be undone.`
            : undefined
        }
        confirmLabel="Delete record"
        onConfirm={async () => {
          if (!deleting) return;
          // Throwing keeps the dialog open for a retry; the failure was already reported.
          if (!(await onDelete(deleting))) throw new Error("The sheet was not deleted.");
        }}
      />
    </DprPageShell>
  );
}

/* ── One sheet ──────────────────────────────────────────────────────────────────────────────── */

/** A sheet on a phone: its day and status, scope and BOQ lines, its counts, and its actions as icons. */
function SheetPhoneCard({
  entry,
  index,
  rates,
  today,
  access,
  onOpen,
  onEdit,
  onDelete,
}: {
  entry: DprEntry;
  index: number;
  rates: ReturnType<typeof buildDprRateLookup>;
  today: string;
  access: DprRecordAccess;
  onOpen: (entry: DprEntry) => void;
  onEdit: (entry: DprEntry) => void;
  onDelete: (entry: DprEntry) => void;
}) {
  const stats = dprLogSheetStats(entry);
  const value = dprSheetValue(entry.lines, rates);
  const label = dayLabel(entry.date);
  const ago = daysBetween(entry.date, today);
  const boqLines = dprRecordBoqLines(entry);
  const hidden = boqLines.length - LINES_SHOWN;
  const noCrew = stats.worked > 0 && stats.manpower === 0;
  const what = `the ${entry.scope} sheet of ${label}`;
  const editAction = dprRecordEditAction(entry, access);
  const deleteAction = dprRecordDeleteAction(entry, access);
  const reopenAndEdit = editAction.reopenFirst && editAction.allowed;
  return (
    <DprPhoneCard
      lead={<DprSlNoPill slNo={String(index + 1)} seed={entry.id || entry.date} />}
      title={label}
      hint={ago === 0 ? "today" : ago === 1 ? "yesterday" : undefined}
      aside={<StatePill state={dprProgressRecordState(entry)} />}
      meta={
        <>
          <ScopeBadge scope={entry.scope} />
          {boqLines.length === 0 ? (
            <span className="text-[11px] text-muted-foreground">No lines</span>
          ) : (
            <span className="flex min-w-0 items-center gap-1">
              {boqLines.slice(0, LINES_SHOWN).map((line) => (
                <span key={line.key} title={`${line.slNo} — ${line.description || "No description"}`} className="inline-flex">
                  <DprSlNoPill slNo={line.slNo} seed={line.key} />
                </span>
              ))}
              {hidden > 0 ? <span className="text-[11px] font-bold text-muted-foreground">+{hidden}</span> : null}
            </span>
          )}
        </>
      }
      figures={[
        {
          label: "Worked",
          value: stats.lines === 0 ? "—" : `${stats.worked} of ${stats.lines}${stats.behind > 0 ? ` · ${stats.behind} behind` : ""}`,
          tone: stats.behind > 0 ? "warning" : undefined,
        },
        {
          label: "Value done",
          value: value.priced > 0 ? formatDprValueCompact(value.actual) : "—",
          title: value.priced > 0 ? `${formatDprValue(value.actual)} done of ${formatDprValue(value.planned)} planned` : undefined,
        },
        {
          label: stats.lostHours > 0 ? "Crew · lost" : "Manpower",
          value:
            stats.lostHours > 0
              ? `${formatQty(stats.manpower)} · ${formatQty(stats.lostHours)} h`
              : stats.manpower > 0
                ? formatQty(stats.manpower)
                : noCrew
                  ? "0"
                  : "—",
          tone: noCrew ? "warning" : stats.lostHours > 0 ? "danger" : undefined,
          title: noCrew ? "Work recorded with no manpower" : undefined,
        },
      ]}
      actions={
        <>
          <Button size="icon" variant="outline" className={ACTION_BUTTON} aria-label={`Open ${what}`} onClick={() => onOpen(entry)}>
            <Eye className="h-4 w-4" aria-hidden="true" />
          </Button>
          {/* On a phone only what can be done shows: there is no hover to say why not. */}
          {editAction.allowed ? (
            <Button
              size="icon"
              variant="outline"
              className={cn(ACTION_BUTTON, reopenAndEdit && "text-amber-700 hover:text-amber-800")}
              aria-label={reopenAndEdit ? `Reopen and edit ${what}` : `Edit ${what}`}
              onClick={() => onEdit(entry)}
            >
              {reopenAndEdit ? <Unlock className="h-4 w-4" aria-hidden="true" /> : <Pencil className="h-4 w-4" aria-hidden="true" />}
            </Button>
          ) : null}
          {deleteAction.allowed ? (
            <Button
              size="icon"
              variant="outline"
              className={cn(ACTION_BUTTON, "text-destructive hover:bg-destructive/10 hover:text-destructive")}
              aria-label={`Delete ${what}`}
              onClick={() => onDelete(entry)}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </Button>
          ) : null}
        </>
      }
      onOpen={() => onOpen(entry)}
    />
  );
}

function SheetRow({
  entry,
  index,
  show,
  rates,
  today,
  access,
  onOpen,
  onEdit,
  onDelete,
}: {
  entry: DprEntry;
  index: number;
  /** Whether a column shows (Settings › Columns, "log"). */
  show: (column: string) => boolean;
  rates: ReturnType<typeof buildDprRateLookup>;
  today: string;
  access: DprRecordAccess;
  onOpen: (entry: DprEntry) => void;
  onEdit: (entry: DprEntry) => void;
  onDelete: (entry: DprEntry) => void;
}) {
  const stats = dprLogSheetStats(entry);
  const value = dprSheetValue(entry.lines, rates);
  const unpriced = dprUnpricedText(value.unpriced);
  const state = dprProgressRecordState(entry);
  const label = dayLabel(entry.date);
  const ago = daysBetween(entry.date, today);
  const hint = ago === 0 ? "today" : ago === 1 ? "yesterday" : null;
  const boqLines = dprRecordBoqLines(entry);
  const lineTitle = (line: (typeof boqLines)[number]) =>
    `${line.slNo} — ${line.description || "No description"}${line.rows > 1 ? ` (${line.rows} rows)` : ""}`;
  const hidden = boqLines.slice(LINES_SHOWN);
  const trades = (entry.manpower ?? [])
    .filter((line) => line.trade)
    .map((line) => `${line.trade} ${formatQty(line.count)}`)
    .join(", ");
  const noCrew = stats.worked > 0 && stats.manpower === 0;
  const preparedBy = entry.preparedByName || entry.createdByName || "";
  const what = `the ${entry.scope} sheet of ${label}`;
  const editAction = dprRecordEditAction(entry, access);
  const deleteAction = dprRecordDeleteAction(entry, access);
  const reopenAndEdit = editAction.reopenFirst && editAction.allowed;
  const editTitle = editAction.reason ?? (reopenAndEdit ? `Reopen ${what} as a draft and edit it` : `Edit ${what}`);
  return (
    <TableRow
      className="cursor-pointer"
      onClick={(event) => {
        if (dprIsRowOwnClick(event)) onOpen(entry);
      }}
    >
      <TableCell className="whitespace-nowrap py-1.5">
        <DprSlNoPill slNo={String(index + 1)} seed={entry.id || entry.date} />
      </TableCell>
      <TableCell className="whitespace-nowrap text-sm tabular-nums" title={preparedBy ? `${label} · prepared by ${preparedBy}` : label}>
        <span className="font-bold">{label}</span>
        {hint ? <span className="ml-1.5 text-xs text-muted-foreground">{hint}</span> : null}
      </TableCell>
      {show("scope") ? (
        <TableCell className="whitespace-nowrap py-1.5">
          <ScopeBadge scope={entry.scope} />
        </TableCell>
      ) : null}
      {show("lines") ? (
        <TableCell className="py-1.5">
          {boqLines.length === 0 ? (
            <span className="text-xs text-muted-foreground">None recorded</span>
          ) : (
            // The BOQ lines on the sheet, once each, by SL No — the description on hover.
            <span className="flex min-w-0 items-center gap-1">
              {boqLines.slice(0, LINES_SHOWN).map((line) => (
                <span key={line.key} title={lineTitle(line)} className="inline-flex">
                  <DprSlNoPill slNo={line.slNo} seed={line.key} />
                  <span className="sr-only">{lineTitle(line)}</span>
                </span>
              ))}
              {hidden.length > 0 ? (
                <span className="whitespace-nowrap text-xs font-bold text-muted-foreground" title={hidden.map(lineTitle).join("\n")}>
                  +{hidden.length}
                </span>
              ) : null}
            </span>
          )}
        </TableCell>
      ) : null}
      {show("worked") ? (
        <TableCell className="whitespace-nowrap text-sm tabular-nums">
          {stats.lines === 0 ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <>
              <span className="font-bold">{stats.worked}</span>
              <span className="text-muted-foreground"> of {stats.lines}</span>
            </>
          )}
        </TableCell>
      ) : null}
      {show("behind") ? (
        <TableCell className="whitespace-nowrap py-1.5 text-right">
          {stats.behind > 0 ? (
            <DprReportPill tone="warning">{stats.behind}</DprReportPill>
          ) : (
            <span className="text-sm text-muted-foreground">—</span>
          )}
        </TableCell>
      ) : null}
      {show("valueDone") ? (
        <TableCell
          className="whitespace-nowrap text-right text-sm font-bold tabular-nums"
          title={
            value.priced > 0
              ? `${formatDprValue(value.actual)} done of ${formatDprValue(value.planned)} planned${unpriced ? ` · ${unpriced}` : ""}`
              : unpriced || undefined
          }
        >
          {value.priced > 0 ? formatDprValueCompact(value.actual) : <span className="font-normal text-muted-foreground">—</span>}
          {unpriced ? (
            <>
              <span className="ml-1 text-xs font-semibold text-muted-foreground" aria-hidden="true">
                *
              </span>
              <span className="sr-only"> ({unpriced})</span>
            </>
          ) : null}
        </TableCell>
      ) : null}
      {show("manpower") ? (
        <TableCell
          className="whitespace-nowrap text-right text-sm tabular-nums"
          title={noCrew ? "Work recorded with no manpower" : trades || undefined}
        >
          {stats.manpower > 0 ? (
            <span className="font-bold">{formatQty(stats.manpower)}</span>
          ) : noCrew ? (
            <span className="font-bold text-amber-700 dark:text-amber-300">0</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </TableCell>
      ) : null}
      {show("lostHours") ? (
        <TableCell className="whitespace-nowrap text-right text-sm tabular-nums">
          {stats.lostHours > 0 ? (
            <span className="font-bold text-rose-700 dark:text-rose-300">{formatQty(stats.lostHours)}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </TableCell>
      ) : null}
      {show("status") ? (
        <TableCell className="whitespace-nowrap py-1.5">
          <StatePill state={state} />
        </TableCell>
      ) : null}
      {show("preparedBy") ? (
        <TableCell className="hidden whitespace-nowrap text-sm 2xl:table-cell" title={preparedBy || undefined}>
          <span className="block max-w-[130px] truncate">{preparedBy || "—"}</span>
        </TableCell>
      ) : null}
      <TableCell className="whitespace-nowrap py-1.5 text-right">
        <div className="flex items-center justify-end gap-1">
          <Button
            size="icon"
            variant="outline"
            className={ACTION_BUTTON}
            aria-label={`Open ${what}`}
            title={`Open ${what}`}
            onClick={() => onOpen(entry)}
          >
            <Eye className="h-4 w-4" aria-hidden="true" />
          </Button>
          {/* A disabled button takes no pointer events, so its reason sits on a wrapper. */}
          <span className="inline-flex" title={editTitle}>
            <Button
              size="icon"
              variant="outline"
              className={cn(ACTION_BUTTON, reopenAndEdit && "text-amber-700 hover:text-amber-800")}
              aria-label={reopenAndEdit ? `Reopen and edit ${what}` : `Edit ${what}`}
              disabled={!editAction.allowed}
              onClick={() => onEdit(entry)}
            >
              {reopenAndEdit ? <Unlock className="h-4 w-4" aria-hidden="true" /> : <Pencil className="h-4 w-4" aria-hidden="true" />}
            </Button>
          </span>
          <span className="inline-flex" title={deleteAction.reason ?? `Delete ${what}`}>
            <Button
              size="icon"
              variant="outline"
              className={cn(ACTION_BUTTON, "text-destructive hover:bg-destructive/10 hover:text-destructive")}
              aria-label={`Delete ${what}`}
              disabled={!deleteAction.allowed}
              onClick={() => onDelete(entry)}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </Button>
          </span>
        </div>
      </TableCell>
    </TableRow>
  );
}
