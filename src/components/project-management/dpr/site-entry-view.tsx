"use client";

/**
 * Site daily entry — where site staff enter each day's work (`project-management-dpr-site.ts`).
 *
 * The user's specification: site employees always log daily, whatever the main module's recording
 * schedule, at the leaf level of the month's breakdown — the executed quantity, the day, and an
 * optional remark — and, the user added (2026-11-26), the manpower on site by trade. A group, and
 * the BOQ item above it, roll their children's figures up. Head Office reviews the days and pushes
 * each recording window's totals (and its manpower) onto the DPR sheet.
 *
 * The month's targets come from the main module's projections (`buildDprSiteTargets`); an item
 * with no breakdown is entered on directly. Work on a BOQ line with nothing planned this month can
 * still be entered (it is flagged, never refused). One entry per scope per day: a draft the site can
 * keep changing, then submitted to Head Office and locked — until Head Office returns it, which
 * opens it again with the reason shown.
 *
 * Items are picked onto the day, not all opened. When more are added, the items already on the
 * table fold down to their own row and the new ones open (the user, 2026-11-26: "it should collapse
 * old item once new item is get added, and keep buttons too"); each item has its own fold button,
 * and Expand all / Collapse all sits above the table. A check message about a folded line opens it.
 *
 * Everything comes in as props and every write goes out through a callback, so the view renders
 * the same from fabricated data as from the register; `dpr/site/page.tsx` resolves the project,
 * the permissions and the URL, and does the writes.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { nanoid } from "nanoid";
import {
  AlertTriangle,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  HardHat,
  Inbox,
  ListChecks,
  ListPlus,
  Loader2,
  Lock,
  LockOpen,
  RotateCcw,
  Send,
  Split,
  Trash2,
  X,
} from "lucide-react";
import {
  addDays,
  dprNumber,
  parseIsoDate,
  type DprEquipmentLine,
  type DprManpowerLine,
  type DprScope,
} from "@/lib/project-management-dpr";
import { dprCalendar, dprShortDate, indexDprActuals } from "@/lib/project-management-dpr-plan";
import { dprTradeOrder } from "@/lib/project-management-dpr-reports";
import { describeDprScheduleShort, dprScopeScheduleOf } from "@/lib/project-management-dpr-schedule";
import {
  buildDprSiteTargets,
  buildDprSiteTree,
  checkDprSiteEntry,
  checkDprSitePlan,
  dprMonthOf,
  dprMonthRange,
  dprSiteAllocation,
  dprSiteBatchDay,
  dprSiteEntryEditable,
  dprSiteLeaves,
  dprSiteLineKey,
  dprSiteItemValue,
  dprSiteRollUp,
  formatDprMonth,
  indexDprSiteProgress,
  type DprSiteEntry,
  type DprSiteEntryRow,
  type DprSiteLeaf,
  type DprSiteLeafInfo,
  type DprSiteLine,
  type DprSiteManpowerRow,
  type DprSiteProgressIndex,
  type DprSiteStatus,
  type DprSiteTarget,
  type DprSiteTreeNode,
} from "@/lib/project-management-dpr-site";
import type { DprBoqItem, DprDataState } from "@/components/project-management/dpr/use-dpr-data";
import type { DprSiteDataState } from "@/components/project-management/dpr/use-dpr-site-data";
import type { DprSiteEntrySaveRequest } from "@/components/project-management/dpr/use-dpr-site-actions";
import {
  DPR_TABS,
  DprMessages,
  DprPageShell,
  DprScopeTabs,
  dprHref,
  formatDisplayDate,
  formatQtyAt,
  todayIso,
} from "@/components/project-management/dpr/dpr-shell";
import { DprReportsHero } from "@/components/project-management/dpr/reports-hero";
import {
  DprGradientChip,
  DprReportCallout,
  DprSlNoPill,
  dprSlNoColumnWidth,
} from "@/components/project-management/dpr/reports-parts";
import { dprSiteBreakdownHref } from "@/components/project-management/dpr/site-breakdown-editor";
import {
  DprDiaryCard,
  DprManpowerCard,
  DprPlantCard,
  DprWeatherTile,
} from "@/components/project-management/dpr/sheet-parts";
import { DprBoqLinePickerDialog } from "@/components/project-management/dpr/boq-line-picker-dialog";
import {
  DPR_SITE_PATHS,
  DPR_SITE_STATUS_TEXT,
  DPR_SITE_STATUS_TONE,
  DprSiteStatusBadge,
  siteLeafLabel,
} from "@/components/project-management/dpr/site-shared";
import { InfoTip } from "@/components/shared/info-tip";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import type { StatusTone } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

/* ── Props ──────────────────────────────────────────────────────────────────────────────────── */

export interface DprSiteEntryViewProps {
  /** The register as `useDprData` gives it; only these parts are read. */
  data: Pick<
    DprDataState,
    | "boqItems"
    | "entries"
    | "settings"
    | "plan"
    | "projectDates"
    | "decimalsFor"
    | "isLoading"
    | "loadError"
    | "projectName"
  >;
  /** Site progress's own records, as `useDprSiteData` gives them. */
  site: Pick<DprSiteDataState, "plans" | "entries" | "isLoading" | "loadError">;
  mappingId: string;
  /** The day open: its scope and date. The page keeps them in the URL. */
  scope: DprScope;
  date: string;
  /** A new scope or day was picked. */
  onSheetChange: (next: { scope?: DprScope; date?: string }) => void;
  /** Site Progress › Record: may enter and submit the day. */
  canRecord: boolean;
  /** Site Progress › Review (Head Office): may enter a day past the backdating limit. */
  canReview: boolean;
  /** Site Progress › Break Down: shows the way to Site targets where an item has no breakdown. */
  canBreakDown: boolean;
  /** Write the day; resolve true once written (the page reloads the site records), false if not. */
  onSave: (request: DprSiteEntrySaveRequest) => Promise<boolean>;
  /** Discard a draft; resolve true once deleted. */
  onDiscard: (entry: DprSiteEntry) => Promise<boolean>;
  /** Defaults to the real today; fixed for a test. */
  today?: string;
}

/* ── Small helpers ──────────────────────────────────────────────────────────────────────────── */

interface RowState {
  qty: string;
  remarks: string;
  showRemark: boolean;
}
type RowsState = Record<string, RowState>;

/** One manpower row as typed: a trade and its headcount (text, so an empty box stays empty). */
interface CrewRow {
  id: string;
  trade: string;
  count: string;
}

const seedCrew = (entry: DprSiteEntry | null): CrewRow[] =>
  (entry?.manpower ?? []).map((row) => ({
    id: row.id || nanoid(),
    trade: String(row.trade ?? ""),
    count: row.count ? String(dprNumber(row.count)) : "",
  }));

/** One plant row as typed: a blank number deployed counts as one. */
interface PlantRow {
  id: string;
  name: string;
  deployed: string;
  runningHours: string;
  idleHours: string;
}

const numberText = (value: unknown): string => (dprNumber(value) ? String(dprNumber(value)) : "");

const seedPlant = (entry: DprSiteEntry | null): PlantRow[] =>
  (entry?.equipment ?? []).map((row) => ({
    id: row.id || nanoid(),
    name: String(row.name ?? ""),
    deployed: numberText(row.deployed),
    runningHours: numberText(row.runningHours),
    idleHours: numberText(row.idleHours),
  }));

/** The rest of the day's diary as typed: the weather, time lost and why, hindrances. */
interface DiaryText {
  weather: string;
  lostTimeHours: string;
  lostTimeReason: string;
  hindrances: string;
}

const seedDiary = (entry: DprSiteEntry | null): DiaryText => ({
  weather: entry?.weather ?? "",
  lostTimeHours: numberText(entry?.lostTimeHours),
  lostTimeReason: entry?.lostTimeReason ?? "",
  hindrances: entry?.hindrances ?? "",
});

/** A headcount as typed, when it is a whole number above zero; else null. */
const wholeHeadcount = (text: string): number | null => {
  const value = Number(String(text ?? "").trim());
  return String(text ?? "").trim() !== "" && Number.isInteger(value) && value > 0 ? value : null;
};

interface Messages {
  errors: string[];
  warnings: string[];
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** A typed figure as a number; blank or not a number reads as 0 for the roll-ups. */
const typedQty = (text: string | undefined): number => {
  const value = Number(String(text ?? "").replace(/,/g, "").trim());
  return Number.isFinite(value) ? value : 0;
};

/** The BOQ items already entered on a day: they open on the table; the rest are picked by hand. */
const seedPicked = (entry: DprSiteEntry | null): string[] => [
  ...new Set((entry?.lines ?? []).map((line) => line.boqItemId).filter(Boolean)),
];

const seedRows = (entry: DprSiteEntry | null): RowsState => {
  const rows: RowsState = {};
  for (const line of entry?.lines ?? []) {
    const key = line.key || dprSiteLineKey(line.boqItemId, line.nodeId);
    const remarks = String(line.remarks ?? "");
    rows[key] = { qty: String(dprNumber(line.qty)), remarks, showRemark: remarks.trim() !== "" };
  }
  return rows;
};

/** Only what would be saved, in a stable order — to tell whether anything was changed. */
const fingerprint = (
  rows: RowsState,
  remarks: string,
  crew: readonly CrewRow[],
  plant: readonly PlantRow[],
  diary: DiaryText,
): string =>
  JSON.stringify([
    Object.entries(rows)
      .map(([key, row]) => [key, row.qty.trim(), row.remarks.trim()] as const)
      .filter(([, qty, remark]) => qty !== "" || remark !== "")
      .sort(([a], [b]) => a.localeCompare(b)),
    remarks.trim(),
    // Row ids are left out: a re-seeded row is the same row.
    crew.map((row) => [row.trade.trim(), row.count.trim()]).filter(([trade, count]) => trade !== "" || count !== ""),
    plant
      .map((row) => [row.name.trim(), row.deployed.trim(), row.runningHours.trim(), row.idleHours.trim()])
      .filter((cells) => cells.some((cell) => cell !== "")),
    [diary.weather.trim(), diary.lostTimeHours.trim(), diary.lostTimeReason.trim(), diary.hindrances.trim()],
  ]);

/** When Head Office acted on the entry: a Firestore timestamp, or nothing readable. */
const stampText = (value: unknown): string => {
  if (value && typeof value === "object" && typeof (value as { toDate?: unknown }).toDate === "function") {
    const date = (value as { toDate: () => Date }).toDate();
    return Number.isNaN(date.getTime())
      ? ""
      : date.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  }
  return "";
};

/** "by Ravi, 24 Nov, 10:15" — whichever parts are known. */
const byWhen = (name: string | undefined, at: unknown): string => {
  const when = stampText(at);
  return [name ? `by ${name}` : "", when].filter(Boolean).join(", ");
};

/** A status as a coloured glyph on the recent-days strip — never colour alone: each has its own mark. */
const STATUS_GLYPH: Record<DprSiteStatus, string> = {
  Draft: "✎",
  Submitted: "•",
  Approved: "✓",
  Returned: "!",
  Pushed: "✓",
};
const TONE_TEXT: Record<StatusTone, string> = {
  neutral: "text-slate-500",
  info: "text-sky-600",
  progress: "text-violet-600",
  success: "text-emerald-600",
  warning: "text-amber-600",
  danger: "text-rose-600",
};


/* ── The view ───────────────────────────────────────────────────────────────────────────────── */

export function DprSiteEntryView({
  data,
  site,
  mappingId,
  scope,
  date,
  onSheetChange,
  canRecord,
  canReview,
  canBreakDown,
  onSave,
  onDiscard,
  today: todayProp,
}: DprSiteEntryViewProps) {
  const today = todayProp ?? todayIso();
  const tab = DPR_TABS.find((candidate) => candidate.key === "siteEntry")!;
  const validDate = parseIsoDate(date) !== null;
  const month = validDate ? dprMonthOf(date) : dprMonthOf(today);
  const monthRange = useMemo(() => dprMonthRange(month), [month]);

  const entry = useMemo(
    () => site.entries.find((candidate) => candidate.scope === scope && candidate.date === date) ?? null,
    [site.entries, scope, date],
  );
  /**
   * What the form was seeded from. It is the form's key, so a new day, a new scope, or the stored
   * entry changing after a save re-seeds every field — and typing never does.
   */
  const signature = entry
    ? JSON.stringify([
        entry.id,
        entry.status,
        entry.remarks ?? "",
        entry.lines,
        entry.manpower ?? [],
        entry.equipment ?? [],
        entry.weather ?? "",
        entry.lostTimeHours ?? 0,
        entry.lostTimeReason ?? "",
        entry.hindrances ?? "",
      ])
    : `none|${scope}|${date}`;

  const calendar = useMemo(() => dprCalendar(data.settings), [data.settings]);
  const schedule = dprScopeScheduleOf(data.settings.recordingSchedule, scope);
  const batchDay = validDate ? dprSiteBatchDay(schedule, calendar, date) : "";
  const scheduleWords = describeDprScheduleShort(schedule);
  const isLoading = data.isLoading || site.isLoading;

  /** The last fourteen days for the scope, oldest first, each with its entry's status. */
  const recentDays = useMemo(() => {
    const byDate = new Map(
      site.entries.filter((candidate) => candidate.scope === scope).map((candidate) => [candidate.date, candidate]),
    );
    return Array.from({ length: 14 }, (_, index) => {
      const day = addDays(today, index - 13);
      return { day, entry: byDate.get(day) ?? null, working: calendar.isWorkingDay(day) };
    });
  }, [site.entries, scope, today, calendar]);

  const locked = entry !== null && !dprSiteEntryEditable(entry);
  const heroDay = validDate ? formatDisplayDate(date) : "";

  return (
    <DprPageShell>
      <DprReportsHero
        mappingId={mappingId}
        projectName={data.projectName}
        title={tab.label}
        description={tab.description}
        icon={tab.icon}
        band="cyan"
        actions={
          <span
            className="inline-flex max-w-full items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-3.5 py-2 text-sm font-extrabold backdrop-blur"
            title={entry ? DPR_SITE_STATUS_TEXT[entry.status] : "Not entered yet"}
          >
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={
                locked
                  ? { backgroundColor: "#34d399", boxShadow: "0 0 0 4px rgba(52, 211, 153, 0.25)" }
                  : { backgroundColor: "#fbbf24", boxShadow: "0 0 0 4px rgba(251, 191, 36, 0.25)" }
              }
              aria-hidden="true"
            />
            <span className="truncate tabular-nums">
              {scope}
              {heroDay ? ` · ${heroDay}` : ""}
            </span>
          </span>
        }
      />

      {data.loadError || site.loadError ? (
        <Card className="border-destructive/40">
          <CardContent className="p-4 text-sm text-destructive">{site.loadError || data.loadError}</CardContent>
        </Card>
      ) : null}

      {/* ── The day: scope, date, status — and the last two weeks at a glance ──────────────── */}
      <section className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <div className="min-w-0 space-y-3 rounded-2xl border border-border/60 bg-card p-3 shadow-sm sm:p-4">
          <div className="min-w-0">
            <span className="mb-1.5 block text-[11.5px] font-extrabold text-muted-foreground">Scope</span>
            <DprScopeTabs value={scope} onChange={(next) => (next === "All" ? undefined : onSheetChange({ scope: next }))} />
          </div>
          <div className="min-w-0">
            <div className="mb-1.5 flex min-w-0 items-center gap-1.5">
              <label htmlFor="site-entry-date" className="text-[11.5px] font-extrabold text-muted-foreground">
                Day
              </label>
              <InfoTip label="Where this day goes">
                Site progress is entered every day. Head Office reviews it and pushes it onto the {scope} DPR
                sheet{batchDay ? ` of ${formatDisplayDate(batchDay)}` : ""} — {scope} is recorded {scheduleWords} in
                the main module, so each DPR sheet sums the site&apos;s days since the last one.
              </InfoTip>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-9 w-9 shrink-0 rounded-xl"
                aria-label="Previous day"
                disabled={!validDate}
                onClick={() => onSheetChange({ date: addDays(date, -1) })}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Input
                id="site-entry-date"
                type="date"
                className="h-9 w-[10.5rem] rounded-xl font-bold"
                value={date}
                max={today}
                onChange={(event) => onSheetChange({ date: event.target.value })}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-9 w-9 shrink-0 rounded-xl"
                aria-label="Next day"
                disabled={!validDate || date >= today}
                onClick={() => onSheetChange({ date: addDays(date, 1) })}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
              {date !== today ? (
                <Button type="button" variant="ghost" size="sm" className="font-bold" onClick={() => onSheetChange({ date: today })}>
                  Today
                </Button>
              ) : null}
              <div className="ml-auto flex shrink-0 items-center">
                {entry ? (
                  <DprSiteStatusBadge status={entry.status} />
                ) : (
                  <span className="text-xs font-bold text-muted-foreground">Not entered</span>
                )}
              </div>
            </div>
            {batchDay ? (
              <div className="mt-1.5 flex min-w-0 items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
                <CalendarDays className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {batchDay === date
                    ? `Goes onto the ${scope} DPR sheet of this day`
                    : `Goes onto the ${scope} DPR sheet of ${dprShortDate(batchDay)}`}
                </span>
              </div>
            ) : null}
          </div>
        </div>

        <div className="min-w-0 rounded-2xl border border-border/60 bg-card p-3 shadow-sm sm:p-4">
          <div className="mb-2 flex items-center gap-1.5">
            <b className="text-[13px]">Last 14 days</b>
            <InfoTip label="About the last 14 days">
              Each day&apos;s {scope} site entry: ✎ draft, • waiting for Head Office, ✓ approved (violet) or pushed to the
              DPR (green), ! returned to the site. A blank day has no entry; a faded one is not a working day. Select a
              day to open it.
            </InfoTip>
          </div>
          <div className="grid grid-cols-7 gap-1">
            {recentDays.map(({ day, entry: dayEntry, working }) => {
              const parsed = parseIsoDate(day);
              const selected = day === date;
              const statusText = dayEntry ? DPR_SITE_STATUS_TEXT[dayEntry.status] : "No entry";
              return (
                <button
                  key={day}
                  type="button"
                  aria-pressed={selected}
                  aria-label={`${formatDisplayDate(day)}: ${statusText}`}
                  title={`${formatDisplayDate(day)} · ${statusText}`}
                  onClick={() => onSheetChange({ date: day })}
                  className={cn(
                    "flex min-w-0 flex-col items-center gap-0.5 rounded-lg border px-0.5 py-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    selected ? "border-cyan-500 bg-cyan-50 ring-1 ring-cyan-500" : "border-border/60 hover:bg-muted/50",
                    !working && !selected && "opacity-60",
                  )}
                >
                  <span className="text-[10px] font-semibold uppercase leading-none text-muted-foreground">
                    {parsed ? WEEKDAYS[parsed.getDay()] : ""}
                  </span>
                  <span className="text-sm font-extrabold leading-tight tabular-nums">{parsed ? parsed.getDate() : ""}</span>
                  <span
                    className={cn(
                      "h-3 text-[11px] font-black leading-none",
                      dayEntry ? TONE_TEXT[DPR_SITE_STATUS_TONE[dayEntry.status]] : "text-transparent",
                    )}
                    aria-hidden="true"
                  >
                    {dayEntry ? STATUS_GLYPH[dayEntry.status] : "·"}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {isLoading ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-36 w-full rounded-2xl" />
          <Skeleton className="h-36 w-full rounded-2xl" />
        </div>
      ) : (
        <SiteEntryForm
          key={signature}
          data={data}
          site={site}
          mappingId={mappingId}
          scope={scope}
          date={date}
          validDate={validDate}
          month={month}
          monthRange={monthRange}
          entry={entry}
          canRecord={canRecord}
          canReview={canReview}
          canBreakDown={canBreakDown}
          onSave={onSave}
          onDiscard={onDiscard}
          today={today}
        />
      )}
    </DprPageShell>
  );
}

/* ── The form: the day's figures, keyed by what it was seeded from ──────────────────────────── */

interface ItemCardModel {
  target: DprSiteTarget<DprBoqItem>;
  leaves: Array<DprSiteLeaf<DprBoqItem>>;
  /** Nothing projected for it this month: entered as unplanned work. */
  unplanned: boolean;
  /** What is wrong with its breakdown in force (`checkDprSitePlan`): its figures cannot be trusted. */
  breakdownErrors: string[];
}

interface LeafModel {
  leaf: DprSiteLeaf<DprBoqItem>;
  info: DprSiteLeafInfo;
}

function SiteEntryForm({
  data,
  site,
  mappingId,
  scope,
  date,
  validDate,
  month,
  monthRange,
  entry,
  canRecord,
  canReview,
  canBreakDown,
  onSave,
  onDiscard,
  today,
}: {
  data: DprSiteEntryViewProps["data"];
  site: DprSiteEntryViewProps["site"];
  mappingId: string;
  scope: DprScope;
  date: string;
  validDate: boolean;
  month: string;
  monthRange: { startDate: string; endDate: string };
  entry: DprSiteEntry | null;
  canRecord: boolean;
  canReview: boolean;
  canBreakDown: boolean;
  onSave: (request: DprSiteEntrySaveRequest) => Promise<boolean>;
  onDiscard: (entry: DprSiteEntry) => Promise<boolean>;
  today: string;
}) {
  const [rows, setRows] = useState<RowsState>(() => seedRows(entry));
  const [remarks, setRemarks] = useState(() => entry?.remarks ?? "");
  /** Who was on site, by trade. */
  const [crew, setCrew] = useState<CrewRow[]>(() => seedCrew(entry));
  /** Plant on site and its hours, and the rest of the diary — as the DPR sheet keeps them. */
  const [plant, setPlant] = useState<PlantRow[]>(() => seedPlant(entry));
  const [diary, setDiary] = useState<DiaryText>(() => seedDiary(entry));
  /**
   * The BOQ items on the table: those already entered on this day, then those picked from the
   * month's targets or added as unplanned work. The rest of the month's targets stay closed
   * (the user, 2026-11-26: "select item from the target sheet, all the item should not open").
   */
  const [pickedIds, setPickedIds] = useState<string[]>(() => seedPicked(entry));
  /**
   * Items folded down to their own row: those already on the table when more were added, or folded
   * by hand. Only an item with a breakdown has rows to fold; figures typed under it are kept.
   */
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(() => new Set());
  /** An item just added: the table brings it into view once it is drawn. */
  const scrollToItem = useRef<string | null>(null);
  const [messages, setMessages] = useState<Messages | null>(null);
  /** Set once warnings have been shown: the next Submit goes through ("Submit anyway"). */
  const [confirming, setConfirming] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  /** Which picker is open: the month's targets, or BOQ lines with nothing planned this month. */
  const [pickerMode, setPickerMode] = useState<"targets" | "unplanned" | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const messagesRef = useRef<HTMLDivElement>(null);

  const { decimalsFor } = data;
  const future = validDate && date > today;
  const editableStatus = dprSiteEntryEditable(entry);
  const editable = canRecord && editableStatus && validDate && !future;
  const status = entry?.status ?? null;

  /** Counted site progress, leaving this day's own entry out — "done" means on the other days. */
  const progress: DprSiteProgressIndex = useMemo(
    () => indexDprSiteProgress(site.entries, { excludeEntryId: entry?.id }),
    [site.entries, entry?.id],
  );
  const itemById = useMemo(() => new Map(data.boqItems.map((item) => [item.id, item])), [data.boqItems]);

  /** Every target of the month for the scope — what the "Select items" picker offers. */
  const allTargets = useMemo(
    () =>
      buildDprSiteTargets({
        items: data.boqItems,
        plan: data.plan,
        plans: site.plans,
        month,
        scope,
        progress,
      }),
    [data.boqItems, data.plan, site.plans, month, scope, progress],
  );
  const targetById = useMemo(() => new Map(allTargets.map((target) => [target.item.id, target])), [allTargets]);

  /** The items on the table: picked targets in register order, then unplanned work as added. */
  const cards = useMemo<ItemCardModel[]>(() => {
    const picked = new Set(pickedIds);
    // Sub-items recorded against this month, on any day: what the breakdown checks lock.
    const recordedThisMonth = progress.recordedNodesIn(monthRange);
    const list: ItemCardModel[] = allTargets
      .filter((target) => picked.has(target.item.id))
      .map((target) => ({
        target,
        leaves: dprSiteLeaves(target),
        unplanned: !(target.target > 0),
        // A breakdown that would not save now (an older one read wrongly, say) is named on the table.
        breakdownErrors:
          target.target > 0 && target.tree.ordered.length > 0
            ? checkDprSitePlan({
                nodes: target.tree.ordered,
                target: target.target,
                item: target.item,
                month,
                settings: data.settings,
                recorded: recordedThisMonth,
              }).errors
            : [],
      }));
    const shown = new Set(list.map((card) => card.target.item.id));
    for (const id of pickedIds) {
      if (shown.has(id) || targetById.has(id)) continue;
      const item = itemById.get(id);
      if (!item) continue;
      shown.add(id);
      const tree = buildDprSiteTree([]);
      const target: DprSiteTarget<DprBoqItem> = {
        item,
        target: 0,
        plan: null,
        tree,
        allocation: dprSiteAllocation(tree),
        done: progress.item(id, monthRange),
      };
      list.push({ target, leaves: dprSiteLeaves(target), unplanned: true, breakdownErrors: [] });
    }
    return list;
  }, [allTargets, targetById, pickedIds, progress, itemById, monthRange, month, data.settings]);

  /** Every place a figure can be typed, by line key, with what the checks need to know about it. */
  const leafByKey = useMemo(() => {
    const map = new Map<string, LeafModel>();
    for (const card of cards) {
      for (const leaf of card.leaves) {
        map.set(leaf.key, {
          leaf,
          info: {
            label: siteLeafLabel(leaf.item, leaf.node),
            unit: leaf.unit,
            planned: leaf.planned,
            doneBefore: progress.line(leaf.key, monthRange),
          },
        });
      }
    }
    return map;
  }, [cards, progress, monthRange]);

  /**
   * Lines on the stored entry that are no longer a place to type — a sub-item split since, or an
   * item broken down after it was entered on directly. Shown so their figure can be cleared.
   */
  const orphanMeta = useMemo(() => {
    const map = new Map<string, { boqItemId: string; nodeId: string }>();
    for (const line of entry?.lines ?? []) {
      const key = line.key || dprSiteLineKey(line.boqItemId, line.nodeId);
      if (!leafByKey.has(key)) map.set(key, { boqItemId: line.boqItemId, nodeId: line.nodeId });
    }
    return map;
  }, [entry, leafByKey]);
  const orphanKeys = [...orphanMeta.keys()].filter(
    (key) => (rows[key]?.qty.trim() ?? "") !== "" || (rows[key]?.remarks.trim() ?? "") !== "",
  );

  const dirty = useMemo(
    () =>
      fingerprint(rows, remarks, crew, plant, diary) !==
      fingerprint(seedRows(entry), entry?.remarks ?? "", seedCrew(entry), seedPlant(entry), seedDiary(entry)),
    [rows, remarks, crew, plant, diary, entry],
  );

  /**
   * The scope's latest earlier day with manpower (or plant) entered, in any status — a site crew and
   * its machines are usually the same from one day to the next, so they can be copied, not retyped.
   */
  const previousCrew = useMemo(
    () =>
      site.entries
        .filter((candidate) => candidate.scope === scope && candidate.date < date && (candidate.manpower?.length ?? 0) > 0)
        .sort((a, b) => b.date.localeCompare(a.date))[0] ?? null,
    [site.entries, scope, date],
  );
  const previousPlant = useMemo(
    () =>
      site.entries
        .filter((candidate) => candidate.scope === scope && candidate.date < date && (candidate.equipment?.length ?? 0) > 0)
        .sort((a, b) => b.date.localeCompare(a.date))[0] ?? null,
    [site.entries, scope, date],
  );
  const crewEmpty = crew.every((row) => !row.trade.trim() && !row.count.trim());
  const plantEmpty = plant.every(
    (row) => !row.name.trim() && !row.deployed.trim() && !row.runningHours.trim() && !row.idleHours.trim(),
  );
  /** The register's trade order (`dprTradeOrder`, as Reports colours them), so a trade keeps its colour. */
  const tradeOrder = useMemo(() => dprTradeOrder(data.entries, data.settings.trades), [data.entries, data.settings.trades]);

  /* ── Editing ──────────────────────────────────────────────────────────────────────────────── */

  const editRow = (key: string, patch: Partial<RowState>) => {
    setConfirming(false);
    setRows((previous) => ({
      ...previous,
      [key]: { ...(previous[key] ?? { qty: "", remarks: "", showRemark: false }), ...patch },
    }));
  };

  const editCrew = (id: string, patch: Partial<CrewRow>) => {
    setConfirming(false);
    setCrew((previous) => previous.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };
  const addCrewRow = () => {
    setConfirming(false);
    setCrew((previous) => [...previous, { id: nanoid(), trade: "", count: "" }]);
  };
  const removeCrewRow = (id: string) => {
    setConfirming(false);
    setCrew((previous) => previous.filter((row) => row.id !== id));
  };
  /** "Same as …": the earlier day's crew, as new rows to adjust. */
  const copyPreviousCrew = () => {
    if (!previousCrew) return;
    setConfirming(false);
    setCrew(
      (previousCrew.manpower ?? []).map((row) => ({
        id: nanoid(),
        trade: String(row.trade ?? ""),
        count: row.count ? String(dprNumber(row.count)) : "",
      })),
    );
  };

  const editPlant = (id: string, patch: Partial<PlantRow>) => {
    setConfirming(false);
    setPlant((previous) => previous.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };
  const addPlantRow = () => {
    setConfirming(false);
    setPlant((previous) => [...previous, { id: nanoid(), name: "", deployed: "1", runningHours: "", idleHours: "" }]);
  };
  const removePlantRow = (id: string) => {
    setConfirming(false);
    setPlant((previous) => previous.filter((row) => row.id !== id));
  };
  /** "Same as …": the earlier day's machines, as new rows to adjust (hours too: they are often the same). */
  const copyPreviousPlant = () => {
    if (!previousPlant) return;
    setConfirming(false);
    setPlant(seedPlant(previousPlant).map((row) => ({ ...row, id: nanoid() })));
  };
  const editDiary = (patch: Partial<DiaryText>) => {
    setConfirming(false);
    setDiary((previous) => ({ ...previous, ...patch }));
  };

  const discardChanges = () => {
    setRows(seedRows(entry));
    setRemarks(entry?.remarks ?? "");
    setCrew(seedCrew(entry));
    setPlant(seedPlant(entry));
    setDiary(seedDiary(entry));
    setPickedIds(seedPicked(entry));
    setCollapsedIds(new Set());
    setMessages(null);
    setConfirming(false);
  };

  /* ── Saving ───────────────────────────────────────────────────────────────────────────────── */

  /** Visible leaves in card order, then the stray lines — the order the entry is saved in. */
  const orderedKeys = useMemo(() => [...leafByKey.keys(), ...orphanMeta.keys()], [leafByKey, orphanMeta]);

  const showMessages = (next: Messages) => {
    // A folded item a message is about opens, so the line it names can be seen and corrected.
    const named = [...next.errors, ...next.warnings];
    const open = new Set<string>();
    for (const { leaf, info } of leafByKey.values()) {
      if (named.some((text) => text.startsWith(`${info.label}:`))) open.add(leaf.item.id);
    }
    if (open.size > 0) setCollapsedIds((previous) => new Set([...previous].filter((id) => !open.has(id))));
    setMessages(next);
    requestAnimationFrame(() => messagesRef.current?.scrollIntoView({ block: "center" }));
  };

  const handleSave = async (nextStatus: "Draft" | "Submitted") => {
    if (!editable || isSaving) return;
    const typedRows: DprSiteEntryRow[] = orderedKeys.map((key) => ({
      key,
      qty: rows[key]?.qty ?? "",
      remarks: rows[key]?.remarks ?? "",
    }));
    const submit = nextStatus === "Submitted";
    const typedCrew: DprSiteManpowerRow[] = crew.map((row) => ({ trade: row.trade, count: row.count }));
    const check = checkDprSiteEntry({
      date,
      today,
      rows: typedRows,
      manpower: typedCrew,
      equipment: plant.map((row) => ({
        name: row.name,
        deployed: row.deployed,
        runningHours: row.runningHours,
        idleHours: row.idleHours,
      })),
      lostTimeHours: diary.lostTimeHours,
      lostTimeReason: diary.lostTimeReason,
      hindrances: diary.hindrances,
      remarks,
      submit,
      settings: data.settings,
      projectDates: data.projectDates,
      canRecordAnyDate: canReview,
      leafOf: (key) => leafByKey.get(key)?.info ?? null,
    });
    const warnings = submit ? check.warnings : [];
    if (check.errors.length > 0 || (warnings.length > 0 && !confirming)) {
      showMessages({ errors: check.errors, warnings });
      setConfirming(submit && check.errors.length === 0);
      return;
    }

    const lines: DprSiteLine[] = [];
    for (const key of orderedKeys) {
      const row = rows[key];
      if (!row) continue;
      const qtyText = row.qty.trim();
      const remark = row.remarks.trim();
      if (!qtyText && !remark) continue;
      const known = leafByKey.get(key);
      const meta = known
        ? { boqItemId: known.leaf.item.id, nodeId: known.leaf.node?.id ?? "" }
        : orphanMeta.get(key);
      if (!meta) continue;
      lines.push({ key, boqItemId: meta.boqItemId, nodeId: meta.nodeId, qty: qtyText === "" ? 0 : typedQty(qtyText), remarks: remark });
    }

    // Rows with a trade and a whole headcount above zero; an untouched row is simply left out.
    const manpower: DprManpowerLine[] = [];
    for (const row of crew) {
      const count = wholeHeadcount(row.count);
      const trade = row.trade.trim();
      if (trade && count !== null) manpower.push({ id: row.id, trade, count });
    }
    // Named machines; a blank number deployed is one, blank hours none (the checks passed them).
    const equipment: DprEquipmentLine[] = plant
      .filter((row) => row.name.trim())
      .map((row) => ({
        id: row.id,
        name: row.name.trim(),
        deployed: row.deployed.trim() === "" ? 1 : typedQty(row.deployed),
        runningHours: typedQty(row.runningHours),
        idleHours: typedQty(row.idleHours),
      }));

    setIsSaving(true);
    try {
      const saved = await onSave({
        scope,
        date,
        lines,
        manpower,
        equipment,
        weather: diary.weather,
        lostTimeHours: typedQty(diary.lostTimeHours),
        lostTimeReason: diary.lostTimeReason,
        hindrances: diary.hindrances,
        remarks,
        status: nextStatus,
        existing: entry,
      });
      if (saved) {
        setMessages(null);
        setConfirming(false);
      }
    } finally {
      setIsSaving(false);
    }
  };

  /* ── Picking items ────────────────────────────────────────────────────────────────────────── */

  const mainActuals = useMemo(() => indexDprActuals(data.entries), [data.entries]);
  /** The month's target items not on the table yet. */
  const targetPickable = useMemo(
    () => allTargets.filter((target) => !pickedIds.includes(target.item.id)).map((target) => target.item),
    [allTargets, pickedIds],
  );
  /** BOQ lines with nothing projected this month, for work done on them anyway. */
  const unplannedPickable = useMemo(
    () =>
      data.boqItems.filter(
        (item) => item.scope === scope && !targetById.has(item.id) && !pickedIds.includes(item.id),
      ),
    [data.boqItems, scope, targetById, pickedIds],
  );
  /** The scope's latest earlier day with items entered, in any status: a crew usually carries on. */
  const previousItems = useMemo(() => {
    const earlier = site.entries
      .filter((candidate) => candidate.scope === scope && candidate.date < date && (candidate.lines ?? []).length > 0)
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!earlier) return null;
    const ids = [...new Set(earlier.lines.map((line) => line.boqItemId))].filter(
      (id) => itemById.has(id) && !pickedIds.includes(id),
    );
    return ids.length > 0 ? { date: earlier.date, ids } : null;
  }, [site.entries, scope, date, itemById, pickedIds]);
  const pickItems = (ids: readonly string[]) => {
    const added = ids.filter((id) => !pickedIds.includes(id));
    if (added.length === 0) return;
    setConfirming(false);
    setPickedIds((previous) => [...previous, ...added.filter((id) => !previous.includes(id))]);
    // The items already on the table fold down to their own row, so the new ones stand out open.
    setCollapsedIds(new Set(pickedIds));
    scrollToItem.current = added[0];
  };
  /** Take an item off the day: its figures and remarks go with it. */
  const removeItem = (boqItemId: string) => {
    setConfirming(false);
    setPickedIds((previous) => previous.filter((id) => id !== boqItemId));
    setCollapsedIds((previous) => new Set([...previous].filter((id) => id !== boqItemId)));
    setRows((previous) =>
      Object.fromEntries(Object.entries(previous).filter(([key]) => key.split("~")[0] !== boqItemId)),
    );
  };
  const toggleItem = (boqItemId: string) =>
    setCollapsedIds((previous) => {
      const next = new Set(previous);
      if (next.has(boqItemId)) next.delete(boqItemId);
      else next.add(boqItemId);
      return next;
    });
  /** Items with a breakdown: the ones with rows to fold. */
  const foldableIds = cards.filter((card) => card.target.tree.ordered.length > 0).map((card) => card.target.item.id);
  const anyFolded = foldableIds.some((id) => collapsedIds.has(id));
  const shownTargets = cards.filter((card) => targetById.has(card.target.item.id)).length;

  // An item just added comes into view: it may sit between others, in register order.
  useEffect(() => {
    const id = scrollToItem.current;
    if (!id) return;
    scrollToItem.current = null;
    document.getElementById(`site-item-${id}`)?.scrollIntoView({ block: "center" });
  }, [cards]);

  /* ── Render ───────────────────────────────────────────────────────────────────────────────── */

  const qty = (value: number, unit: string) => formatQtyAt(value, decimalsFor(unit));
  const monthText = formatDprMonth(month);
  const targetsHref = dprHref(DPR_SITE_PATHS.targets, mappingId, { month, scope });
  const pushedDay = entry?.pushedTo ? entry.pushedTo.slice(entry.pushedTo.indexOf("-") + 1) : "";

  const banner = (() => {
    if (!canRecord) {
      return (
        <DprReportCallout tone="warning" title="Read only">
          You can see the site&apos;s entries but not enter them. Ask for the Record action on Site Progress.
        </DprReportCallout>
      );
    }
    if (future) {
      return (
        <DprReportCallout tone="info" title="This day has not come yet">
          Work is entered on the day it is done, or after.
        </DprReportCallout>
      );
    }
    switch (status) {
      case "Returned":
        return (
          <DprReportCallout
            tone="warning"
            title={`Returned to the site${entry?.reopenedByName || entry?.returnedByName ? ` by ${entry?.reopenedByName || entry?.returnedByName}` : ""}`}
          >
            {entry?.returnReason ? `“${entry.returnReason}” ` : ""}
            {stampText(entry?.reopenedAt ?? entry?.returnedAt) ? `(${stampText(entry?.reopenedAt ?? entry?.returnedAt)}) ` : ""}
            Correct the figures and submit the day again.
          </DprReportCallout>
        );
      case "Pushed":
        return (
          <DprReportCallout tone="success" title="Pushed to the DPR">
            On the {scope} DPR sheet of {parseIsoDate(pushedDay) ? formatDisplayDate(pushedDay) : entry?.pushedTo || "its window"}
            {entry?.pushedByName ? `, by ${entry.pushedByName}` : ""}. Locked — only Head Office can reopen it.
          </DprReportCallout>
        );
      case "Approved":
        return (
          <DprReportCallout tone="success" title="Approved by Head Office">
            {byWhen(entry?.approvedByName, entry?.approvedAt) ? `${byWhen(entry?.approvedByName, entry?.approvedAt)}. ` : ""}
            It goes onto the DPR sheet when Head Office pushes its window.
          </DprReportCallout>
        );
      case "Submitted":
        return (
          <DprReportCallout tone="info" title="Sent to Head Office">
            {byWhen(entry?.submittedByName, entry?.submittedAt) ? `${byWhen(entry?.submittedByName, entry?.submittedAt)}. ` : ""}
            Locked while it is reviewed; Head Office can return it if something needs correcting.
          </DprReportCallout>
        );
      case "Draft":
        return (
          <DprReportCallout tone="info" title="Draft">
            Not sent to Head Office yet. It counts once you submit it.
          </DprReportCallout>
        );
      default:
        return null;
    }
  })();

  const barText = !canRecord
    ? "Read only — you can see this day but not enter it."
    : future
      ? "This day has not come yet."
      : status === "Submitted"
        ? "Sent to Head Office — locked while it is reviewed."
        : status === "Approved"
          ? "Approved by Head Office — it goes onto the DPR with its window."
          : status === "Pushed"
            ? "On the DPR sheet — locked. Only Head Office can reopen it."
            : status === "Returned"
              ? "Returned by Head Office — correct it and submit again."
              : status === "Draft"
                ? "A draft — Head Office sees it once you submit it."
                : "Not entered yet — save a draft, or submit when the day's work is in.";
  const barLocked = status === "Submitted" || status === "Approved" || status === "Pushed";

  return (
    <>
      {banner}

      {/* ── The month's work, item by item ─────────────────────────────────────────────────── */}
      <section className="min-w-0 space-y-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <DprGradientChip icon={HardHat} colours={["#67e8f9", "#0891b2"]} className="h-8 w-8 rounded-[10px]" iconClassName="h-4 w-4" />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <b className="truncate text-[14.5px] leading-tight">Work done · {monthText} targets</b>
              <InfoTip label="About the work done">
                The month&apos;s targets come from Projections in the main module. Enter today&apos;s quantity on each
                line worked — the lowest level of an item&apos;s breakdown, or the item itself where it has none. Groups
                and the item add their lines up. Planned is the line&apos;s share of the month; Done is what was submitted
                on other days this month. Leave a line blank if nothing was done on it. When you add items, the ones
                already on the day fold down to their own row; the arrow beside an item opens or folds it, and Expand
                all opens them all. Figures under a folded item are kept.
              </InfoTip>
            </div>
            <small className="block truncate text-[11.5px] font-semibold text-muted-foreground">
              {allTargets.length === 0
                ? `Nothing planned for ${scope} in ${monthText}`
                : `${shownTargets} of ${allTargets.length} target item${allTargets.length === 1 ? "" : "s"} on this day · ${scope}`}
            </small>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {cards.length > 1 && foldableIds.length > 0 ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-[11px] font-bold"
                onClick={() => setCollapsedIds(anyFolded ? new Set() : new Set(foldableIds))}
                title={anyFolded ? "Open every item's sub-items" : "Fold every item down to its own row"}
              >
                {anyFolded ? (
                  <ChevronsUpDown className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronsDownUp className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                )}
                {anyFolded ? "Expand all" : "Collapse all"}
              </Button>
            ) : null}
            {editable && cards.length > 0 && previousItems ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-[11px] font-bold"
                onClick={() => pickItems(previousItems.ids)}
                title={`Add the ${previousItems.ids.length} item${previousItems.ids.length === 1 ? "" : "s"} entered on ${formatDisplayDate(previousItems.date)} that are not on this day yet`}
              >
                <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Same items as {dprShortDate(previousItems.date)}
              </Button>
            ) : null}
            {editable && cards.length > 0 && targetPickable.length > 0 ? (
              <Button
                type="button"
                size="sm"
                className="keep-light rounded-[11px] font-bold text-white hover:brightness-105"
                style={{ backgroundImage: "linear-gradient(135deg, #22d3ee, #0891b2)" }}
                onClick={() => setPickerMode("targets")}
              >
                <ListChecks className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Select items
              </Button>
            ) : null}
            {canBreakDown ? (
              <Button asChild variant="outline" size="sm" className="rounded-[11px] font-bold">
                <Link href={targetsHref}>
                  <Split className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Targets &amp; breakdown
                </Link>
              </Button>
            ) : null}
          </div>
        </div>

        {cards.length === 0 ? (
          allTargets.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border/80 bg-card px-4 py-8 text-center">
              <DprGradientChip icon={Inbox} colours={["#a5f3fc", "#0891b2"]} className="h-12 w-12 rounded-2xl" iconClassName="h-6 w-6" />
              <b className="text-sm">Nothing is planned for {scope} in {monthText}</b>
              <span className="max-w-md text-xs text-muted-foreground">
                Targets come from Projections in the main module. Work done on a BOQ line anyway can still be entered.
              </span>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-cyan-300 bg-card px-4 py-8 text-center">
              <DprGradientChip icon={ListChecks} colours={["#a5f3fc", "#0891b2"]} className="h-12 w-12 rounded-2xl" iconClassName="h-6 w-6" />
              <b className="text-sm">{editable ? "Select the items worked on today" : "No items were entered on this day"}</b>
              <span className="max-w-md text-xs text-muted-foreground">
                {allTargets.length} {scope} item{allTargets.length === 1 ? " is" : "s are"} projected for {monthText}.
                {editable ? " Pick the ones worked on today — only those open here, with their breakdown." : ""}
              </span>
              {editable ? (
                <div className="mt-1 flex flex-wrap justify-center gap-2">
                  <Button
                    type="button"
                    className="keep-light rounded-[11px] font-bold text-white hover:brightness-105"
                    style={{ backgroundImage: "linear-gradient(135deg, #22d3ee, #0891b2)" }}
                    onClick={() => setPickerMode("targets")}
                  >
                    <ListChecks className="mr-2 h-4 w-4" aria-hidden="true" />
                    Select items
                  </Button>
                  {previousItems ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="rounded-[11px] font-bold"
                      onClick={() => pickItems(previousItems.ids)}
                      title={`Open the ${previousItems.ids.length} item${previousItems.ids.length === 1 ? "" : "s"} entered on ${formatDisplayDate(previousItems.date)}`}
                    >
                      <Copy className="mr-2 h-4 w-4" aria-hidden="true" />
                      Same items as {dprShortDate(previousItems.date)}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          )
        ) : (
          <WorkTable
            cards={cards}
            rows={rows}
            editable={editable}
            progress={progress}
            monthRange={monthRange}
            qty={qty}
            breakdownHref={
              canBreakDown
                ? (boqItemId: string) => dprSiteBreakdownHref(mappingId, { month, boqItemId, scope })
                : null
            }
            onEditRow={editRow}
            onRemoveItem={editable ? removeItem : null}
            collapsedIds={collapsedIds}
            onToggleItem={toggleItem}
          />
        )}

        {orphanKeys.length > 0 ? (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 sm:p-4">
            <div className="mb-2 flex items-center gap-1.5 text-sm font-bold text-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              No longer in the month&apos;s breakdown
            </div>
            <p className="mb-2 text-xs text-amber-900">
              The breakdown changed after these were entered. Clear them, and enter the work on the lines that
              replaced them.
            </p>
            <div className="space-y-1.5">
              {orphanKeys.map((key) => {
                const meta = orphanMeta.get(key)!;
                const item = data.boqItems.find((candidate) => candidate.id === meta.boqItemId);
                return (
                  <div key={key} className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl bg-card px-3 py-2 text-sm">
                    <span className="min-w-0 flex-1 truncate font-semibold">
                      {item ? `${item.boqSlNo || item.erpSlNo || "BOQ item"} · ${item.description}` : "A BOQ line no longer in the register"}
                    </span>
                    <span className="shrink-0 font-extrabold tabular-nums">
                      {rows[key]?.qty.trim() || "—"} {item?.unit ?? ""}
                    </span>
                    {editable ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="shrink-0 rounded-[11px] font-bold"
                        onClick={() => editRow(key, { qty: "", remarks: "", showRemark: false })}
                      >
                        Clear
                      </Button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {editable ? (
          <button
            type="button"
            onClick={() => setPickerMode("unplanned")}
            className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-cyan-300 bg-cyan-50 px-4 py-3 text-sm font-bold text-cyan-800 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ListPlus className="h-4 w-4" aria-hidden="true" />
            Add a BOQ line not planned this month
          </button>
        ) : null}
      </section>

      {/* ── Manpower and plant, as the DPR sheet keeps them ─────────────────────────────────── */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <DprManpowerCard
          rows={crew}
          editable={editable}
          trades={data.settings.trades}
          tradeOrder={tradeOrder}
          emptyText="No manpower was entered for this day."
          info="Who was on site today, by trade, and how many of each. A day with work entered needs its manpower before it can be submitted. Head Office pushes it onto the DPR sheet with the day's work: a sheet covering several days (a weekly one) carries each trade's man-days — the daily headcounts added up."
          onEdit={editCrew}
          onAdd={addCrewRow}
          onRemove={removeCrewRow}
          actions={
            editable && crewEmpty && previousCrew ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 rounded-[10px] px-2.5 text-xs font-bold"
                onClick={copyPreviousCrew}
                title={`Copy the ${scope} manpower entered for ${formatDisplayDate(previousCrew.date)}`}
              >
                <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Same as {dprShortDate(previousCrew.date)}
              </Button>
            ) : null
          }
        />
        <DprPlantCard
          rows={plant}
          editable={editable}
          equipmentTypes={data.settings.equipmentTypes}
          emptyText="No plant was entered for this day."
          info="What was on site and how long it worked. Running and idle hours together cannot exceed 24 a day for each unit deployed; a blank number deployed counts as one. On a sheet covering several days, Head Office's push adds the hours up and takes the most units out on any day."
          onEdit={editPlant}
          onAdd={addPlantRow}
          onRemove={removePlantRow}
          actions={
            editable && plantEmpty && previousPlant ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 rounded-[10px] px-2.5 text-xs font-bold"
                onClick={copyPreviousPlant}
                title={`Copy the ${scope} plant entered for ${formatDisplayDate(previousPlant.date)}`}
              >
                <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Same as {dprShortDate(previousPlant.date)}
              </Button>
            ) : null
          }
        />
      </div>

      {/* ── The rest of the day's diary: weather, time lost, hindrances, remarks ─────────────── */}
      <div className="max-w-xl">
        <DprWeatherTile
          value={diary.weather}
          options={data.settings.weatherOptions}
          editable={editable}
          labelId="site-weather-label"
          onChange={(weather) => editDiary({ weather })}
          info="Optional. Chosen from the list set under Daily Progress › Settings; press the chosen one again to clear it. Worth recording on a day with time lost. A sheet covering several days takes the weather seen on most of them."
        />
      </div>
      <DprDiaryCard
        value={{ ...diary, remarks }}
        editable={editable}
        maxLostHours={data.settings.shiftHours}
        idPrefix="site"
        info="The day's site diary. Time lost above zero needs a reason, and a day with no work needs a remark, a hindrance or time lost before it can be submitted. Head Office pushes all of it onto the DPR sheet with the day's work: over several days the time lost is added up, and the reasons and hindrances are listed by day."
        onChange={({ remarks: nextRemarks, ...patch }) => {
          if (nextRemarks !== undefined) {
            setConfirming(false);
            setRemarks(nextRemarks);
          }
          if (Object.keys(patch).length > 0) editDiary(patch);
        }}
      />


      {/* What blocks a submit, then what needs a second look — just above the bar that submits. */}
      <div ref={messagesRef}>
        {messages ? (
          <DprMessages
            errors={messages.errors}
            warnings={messages.warnings}
            errorTitle="Fix these first"
            warningTitle={messages.errors.length > 0 ? "Also check" : "Check these, then press “Submit anyway”"}
          />
        ) : null}
      </div>

      {/* ── The day's actions, pinned to the bottom ────────────────────────────────────────── */}
      <div data-floating-nav="hide" className="sticky bottom-3 z-10 rounded-2xl bg-card shadow-lg">
        <div
          className={cn(
            "flex flex-wrap items-center gap-3 rounded-2xl border px-3 py-3 font-bold sm:px-4",
            barLocked ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900",
          )}
        >
          <DprGradientChip
            icon={barLocked ? Lock : LockOpen}
            colours={barLocked ? ["#34d399", "#059669"] : ["#fbbf24", "#d97706"]}
            className="h-[34px] w-[34px] rounded-[11px]"
            iconClassName="h-4 w-4"
          />
          <span className="min-w-0 flex-1 basis-[12rem] text-sm">
            {barText}
            {editable && dirty ? <span className="ml-1.5 font-extrabold">Unsaved changes.</span> : null}
          </span>
          {editable ? (
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              {dirty ? (
                <Button variant="outline" className="rounded-[11px] font-extrabold" disabled={isSaving} onClick={discardChanges}>
                  <RotateCcw className="mr-2 h-4 w-4" /> Undo changes
                </Button>
              ) : null}
              {status === "Draft" && entry ? (
                <Button
                  variant="outline"
                  className="rounded-[11px] font-extrabold text-rose-700"
                  disabled={isSaving}
                  onClick={() => setDiscardOpen(true)}
                >
                  <Trash2 className="mr-2 h-4 w-4" /> Discard draft
                </Button>
              ) : null}
              <Button
                variant="outline"
                className="rounded-[11px] font-extrabold"
                disabled={isSaving}
                onClick={() => void handleSave("Draft")}
              >
                Save draft
              </Button>
              <Button
                className="keep-light rounded-[11px] font-extrabold text-white shadow-md hover:brightness-105"
                style={{ backgroundImage: "linear-gradient(135deg, #22d3ee, #0891b2)" }}
                disabled={isSaving}
                onClick={() => void handleSave("Submitted")}
              >
                {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                {confirming ? "Submit anyway" : "Submit to Head Office"}
              </Button>
            </div>
          ) : null}
        </div>
      </div>

      <DprBoqLinePickerDialog
        open={pickerMode === "targets"}
        onOpenChange={(open) => setPickerMode(open ? "targets" : null)}
        title={`Select items · ${monthText} targets`}
        description={`The ${scope} items projected for ${monthText}. Tick the ones worked on today: they open on the table, with their breakdown, to enter.`}
        emptyText={`Every ${scope} target item for ${monthText} is already on this day.`}
        candidates={targetPickable}
        decimalsFor={decimalsFor}
        balanceOf={(item) => {
          const target = targetById.get(item.id);
          return target ? Math.max(0, target.target - target.done) : null;
        }}
        balanceTitle="The month's target less what the site entered on other days"
        planned={{
          of: (item) => targetById.get(item.id)?.target ?? null,
          title: `Target for ${monthText}, from Projections`,
          label: "Target",
        }}
        onAdd={pickItems}
      />
      <DprBoqLinePickerDialog
        open={pickerMode === "unplanned"}
        onOpenChange={(open) => setPickerMode(open ? "unplanned" : null)}
        title="Add work not planned this month"
        description={`BOQ lines in ${scope} with nothing projected for ${monthText}. The work is entered on the line itself and flagged as unplanned for Head Office.`}
        emptyText={`Every ${scope} BOQ line with nothing projected for ${monthText} is already on this day.`}
        candidates={unplannedPickable}
        decimalsFor={decimalsFor}
        balanceOf={(item) => (item.boqQty > 0 ? Math.max(0, item.boqQty - mainActuals.total(item.id)) : null)}
        onAdd={pickItems}
      />

      <ConfirmDialog
        open={discardOpen}
        onOpenChange={setDiscardOpen}
        destructive
        title="Discard this draft?"
        description={`The ${scope} draft for ${formatDisplayDate(date)} is deleted. Nothing of it was sent to Head Office.`}
        confirmLabel="Discard draft"
        onConfirm={async () => {
          if (!entry) return;
          const discarded = await onDiscard(entry);
          // Throwing keeps the dialog open for a retry; the failure was already reported.
          if (!discarded) throw new Error("The draft was not discarded.");
        }}
      />
    </>
  );
}

/* ── The month's work: one table, a column per figure ──────────────────────────────────────── */

/*
 * Column-wise, as the user asked (2026-11-26: "keep everything in tabular format like column wise"),
 * in the order Record progress's sheet uses — Planned, Done, then the day's figure — so the two
 * screens read alike. A BOQ item is a row; its breakdown sits under it, indented by level. A group
 * (and an item with a breakdown) adds its lines up; the day's figure and a remark are typed on the
 * lowest lines, or on the item itself where it has no breakdown. On a phone the table scrolls
 * sideways inside its own frame.
 */

/** Indentation for a breakdown level, in the BOQ item column. */
const indentFor = (depth: number): number => Math.max(0, depth) * 16;

function WorkTable({
  cards,
  rows,
  editable,
  progress,
  monthRange,
  qty,
  breakdownHref,
  onEditRow,
  onRemoveItem,
  collapsedIds,
  onToggleItem,
}: {
  cards: readonly ItemCardModel[];
  rows: RowsState;
  editable: boolean;
  progress: DprSiteProgressIndex;
  monthRange: { startDate: string; endDate: string };
  qty: (value: number, unit: string) => string;
  /** Where an item is broken down (Site targets › breakdown), or null without Break Down. */
  breakdownHref: ((boqItemId: string) => string) | null;
  onEditRow: (key: string, patch: Partial<RowState>) => void;
  /** Take an item off the day (with its figures), or null when the day cannot be changed. */
  onRemoveItem: ((boqItemId: string) => void) | null;
  /** Items folded down to their own row. */
  collapsedIds: ReadonlySet<string>;
  onToggleItem: (boqItemId: string) => void;
}) {
  const slWidth = dprSlNoColumnWidth(cards.map((card) => card.target.item.boqSlNo || card.target.item.erpSlNo));
  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm">
      <div className="min-w-0 overflow-x-auto">
        <Table className="min-w-[1070px] table-fixed">
          <colgroup>
            <col style={{ width: slWidth }} />
            <col />
            {/* Wide enough for "SQ.MTRS."; a longer unit wraps rather than being cut off. */}
            <col className="w-[114px]" />
            <col className="w-[104px]" />
            <col className="w-[104px]" />
            <col className="w-[136px]" />
            <col className="w-[104px]" />
            <col className="w-[220px]" />
          </colgroup>
          <TableHeader>
            <TableRow>
              <TableHead>SL No</TableHead>
              <TableHead>BOQ item / sub-item</TableHead>
              <TableHead>Unit</TableHead>
              <TableHead className="text-right" title="The month's target, or what a sub-item comes to on it">
                Planned
              </TableHead>
              <TableHead className="text-right" title="Submitted on other days this month">
                Done
              </TableHead>
              <TableHead className="text-right">Today</TableHead>
              <TableHead className="text-right" title="Planned less done, today included">
                Balance
              </TableHead>
              <TableHead>Remark</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {cards.map((card) => (
              <ItemRows
                key={card.target.item.id}
                card={card}
                rows={rows}
                editable={editable}
                progress={progress}
                monthRange={monthRange}
                qty={qty}
                breakdownHref={breakdownHref}
                onEditRow={onEditRow}
                onRemoveItem={onRemoveItem}
                collapsed={collapsedIds.has(card.target.item.id)}
                onToggle={() => onToggleItem(card.target.item.id)}
              />
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

/** One BOQ item's rows: the item, then its breakdown, level by level. */
function ItemRows({
  card,
  rows,
  editable,
  progress,
  monthRange,
  qty,
  breakdownHref,
  onEditRow,
  onRemoveItem,
  collapsed,
  onToggle,
}: {
  card: ItemCardModel;
  rows: RowsState;
  editable: boolean;
  progress: DprSiteProgressIndex;
  monthRange: { startDate: string; endDate: string };
  qty: (value: number, unit: string) => string;
  breakdownHref: ((boqItemId: string) => string) | null;
  onEditRow: (key: string, patch: Partial<RowState>) => void;
  onRemoveItem: ((boqItemId: string) => void) | null;
  /** Folded down to its own row: its sub-items are hidden, their figures kept. */
  collapsed: boolean;
  onToggle: () => void;
}) {
  const { target, leaves, unplanned } = card;
  const { item, tree } = target;
  const unit = item.unit || "";
  const hasBreakdown = tree.ordered.length > 0;
  const folded = hasBreakdown && collapsed;
  const itemKey = dprSiteLineKey(item.id, "");
  const itemSlNo = item.boqSlNo || item.erpSlNo || "this item";
  /** Lines under it with a figure typed today — shown on the folded row, so nothing is out of sight unnoticed. */
  const enteredToday = hasBreakdown ? leaves.filter((leaf) => (rows[leaf.key]?.qty ?? "").trim() !== "").length : 0;

  // In the item's unit: a sub-item's figure counts at what one unit of it is worth (per-unit
  // breakdowns: parts add up, stages covering the whole item average).
  const todayItem = hasBreakdown
    ? dprSiteItemValue(tree, (node) => typedQty(rows[dprSiteLineKey(item.id, node.id)]?.qty))
    : leaves.reduce((sum, leaf) => sum + typedQty(rows[leaf.key]?.qty), 0);
  const balance = target.target - target.done - todayItem;

  /** A group's figures are its children's: today's typed ones, and the month's so far. */
  const todayRolled = useMemo(
    () => dprSiteRollUp(tree, (node) => typedQty(rows[dprSiteLineKey(item.id, node.id)]?.qty)),
    [tree, rows, item.id],
  );
  const doneRolled = useMemo(
    () => dprSiteRollUp(tree, (node) => progress.line(dprSiteLineKey(item.id, node.id), monthRange)),
    [tree, progress, item.id, monthRange],
  );

  return (
    <>
      <TableRow id={`site-item-${item.id}`} className="border-t-2 border-border/60 bg-muted/30 hover:bg-muted/30">
        <TableCell className="align-top">
          <DprSlNoPill slNo={item.boqSlNo || item.erpSlNo || ""} seed={item.id} />
        </TableCell>
        <TableCell className="align-top">
          <span className="flex min-w-0 items-start gap-1.5">
            {hasBreakdown ? (
              // Opens or folds its sub-items; a folded item keeps its figures and its own row.
              <button
                type="button"
                onClick={onToggle}
                aria-expanded={!folded}
                className="-ml-1 mt-px shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`${folded ? "Show" : "Hide"} the sub-items of ${itemSlNo}`}
                title={folded ? "Show its sub-items" : "Fold it down to this row"}
              >
                {folded ? (
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            ) : null}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-bold" title={item.description}>
                {item.description || "BOQ line"}
              </span>
              {unplanned ? (
                <span className="mt-0.5 block text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                  Not planned this month
                </span>
              ) : !hasBreakdown ? (
                <span className="mt-0.5 block text-[11px] text-muted-foreground">
                  No breakdown — entered on the item.{" "}
                  {breakdownHref ? (
                    <Link
                      href={breakdownHref(item.id)}
                      className="font-bold text-cyan-700 underline-offset-2 hover:underline"
                    >
                      Break it down
                    </Link>
                  ) : null}
                </span>
              ) : card.breakdownErrors.length > 0 ? (
                <span
                  className="mt-0.5 block text-[11px] font-semibold text-rose-700 dark:text-rose-300"
                  title={card.breakdownErrors.join(" ")}
                >
                  Its breakdown needs fixing, so the figures below may be wrong.{" "}
                  {breakdownHref ? (
                    <Link href={breakdownHref(item.id)} className="font-bold underline underline-offset-2">
                      Fix it
                    </Link>
                  ) : (
                    "Ask a planner to fix it in Site targets."
                  )}
                </span>
              ) : null}
              {folded ? (
                <span className="mt-0.5 block text-[11px] text-muted-foreground">
                  <button
                    type="button"
                    onClick={onToggle}
                    className="font-bold text-cyan-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Show {tree.ordered.length} sub-item{tree.ordered.length === 1 ? "" : "s"}
                  </button>
                  {enteredToday > 0 ? ` · ${enteredToday} entered today` : ""}
                </span>
              ) : null}
            </span>
            {onRemoveItem ? (
              // Off the day: its figures and remarks go with it ("Undo changes" brings them back).
              <button
                type="button"
                onClick={() => onRemoveItem(item.id)}
                className="mt-0.5 shrink-0 rounded p-0.5 text-muted-foreground hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`Take ${item.boqSlNo || item.erpSlNo || "this item"} off this day`}
                title="Take it off this day — its figures go with it"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </span>
        </TableCell>
        <TableCell className="whitespace-normal break-words align-top text-muted-foreground">{unit || "—"}</TableCell>
        <TableCell className="text-right align-top font-semibold tabular-nums">
          {unplanned ? "—" : qty(target.target, unit)}
        </TableCell>
        <TableCell className="text-right align-top tabular-nums">{qty(target.done, unit)}</TableCell>
        {hasBreakdown ? (
          <>
            <TableCell className="text-right align-top font-extrabold tabular-nums">{qty(todayItem, unit)}</TableCell>
            <BalanceCell value={unplanned ? null : balance} unit={unit} qty={qty} />
            <TableCell />
          </>
        ) : (
          <>
            <TodayCell
              lineKey={itemKey}
              row={rows[itemKey]}
              unit={unit}
              editable={editable}
              qty={qty}
              fieldLabel={siteLeafLabel(item, null)}
              onEditRow={onEditRow}
            />
            <BalanceCell value={unplanned ? null : balance} unit={unit} qty={qty} />
            <RemarkCell
              lineKey={itemKey}
              row={rows[itemKey]}
              editable={editable}
              fieldLabel={siteLeafLabel(item, null)}
              onEditRow={onEditRow}
            />
          </>
        )}
      </TableRow>

      {(folded ? [] : tree.ordered).map((node) => {
        const lineKey = dprSiteLineKey(item.id, node.id);
        const done = node.isLeaf ? progress.line(lineKey, monthRange) : (doneRolled.get(node.id) ?? 0);
        const today = node.isLeaf ? typedQty(rows[lineKey]?.qty) : (todayRolled.get(node.id) ?? 0);
        // Planned this month in its own unit: the target × its quantity per unit of the item.
        const planned = target.target * node.perItemUnit;
        const nodeUnit = node.unit;
        return (
          <TableRow key={node.id} className={cn(!node.isLeaf && "bg-muted/10")}>
            <TableCell />
            <TableCell>
              <span
                className={cn("flex min-w-0 items-center gap-1.5 text-[12.5px]", node.isLeaf ? "font-medium" : "font-bold")}
                style={{ paddingLeft: indentFor(node.depth) }}
              >
                <span className="shrink-0 tabular-nums text-muted-foreground">{node.slNo}</span>
                <span className="min-w-0 truncate" title={node.description}>
                  {node.description || "Sub-item"}
                </span>
              </span>
            </TableCell>
            <TableCell className="whitespace-normal break-words text-muted-foreground">{nodeUnit || "—"}</TableCell>
            <TableCell className="text-right tabular-nums">{unplanned ? "—" : qty(planned, nodeUnit)}</TableCell>
            <TableCell className="text-right tabular-nums">{qty(done, nodeUnit)}</TableCell>
            {node.isLeaf ? (
              <TodayCell
                lineKey={lineKey}
                row={rows[lineKey]}
                unit={nodeUnit}
                editable={editable}
                qty={qty}
                fieldLabel={siteLeafLabel(item, node)}
                onEditRow={onEditRow}
              />
            ) : (
              <TableCell className="text-right font-extrabold tabular-nums">{qty(today, nodeUnit)}</TableCell>
            )}
            <BalanceCell value={unplanned ? null : planned - done - today} unit={nodeUnit} qty={qty} />
            {node.isLeaf ? (
              <RemarkCell
                lineKey={lineKey}
                row={rows[lineKey]}
                editable={editable}
                fieldLabel={siteLeafLabel(item, node)}
                onEditRow={onEditRow}
              />
            ) : (
              <TableCell />
            )}
          </TableRow>
        );
      })}
    </>
  );
}

/** The day's figure on a line: a box while the day can be changed, the figure once it is locked. */
function TodayCell({
  lineKey,
  row,
  unit,
  editable,
  qty,
  fieldLabel,
  onEditRow,
}: {
  lineKey: string;
  row: RowState | undefined;
  unit: string;
  editable: boolean;
  qty: (value: number, unit: string) => string;
  fieldLabel: string;
  onEditRow: (key: string, patch: Partial<RowState>) => void;
}) {
  const typed = row?.qty ?? "";
  return (
    <TableCell className="text-right">
      {editable ? (
        <Input
          inputMode="decimal"
          autoComplete="off"
          aria-label={`Today on ${fieldLabel} (${unit || "qty"})`}
          placeholder="0"
          className="h-8 rounded-lg text-right font-bold tabular-nums"
          value={typed}
          onChange={(event) => onEditRow(lineKey, { qty: event.target.value })}
        />
      ) : (
        <span className="font-extrabold tabular-nums">{typed.trim() === "" ? "—" : qty(typedQty(typed), unit)}</span>
      )}
    </TableCell>
  );
}

/** Planned less done, today included; red once it runs past the plan. "—" where nothing is planned. */
function BalanceCell({
  value,
  unit,
  qty,
}: {
  value: number | null;
  unit: string;
  qty: (value: number, unit: string) => string;
}) {
  return (
    <TableCell className={cn("text-right tabular-nums", value !== null && value < -1e-9 && "font-bold text-rose-600")}>
      {value === null ? "—" : qty(value, unit)}
    </TableCell>
  );
}

/** A line's remark: a box while the day can be changed, the text once it is locked. */
function RemarkCell({
  lineKey,
  row,
  editable,
  fieldLabel,
  onEditRow,
}: {
  lineKey: string;
  row: RowState | undefined;
  editable: boolean;
  fieldLabel: string;
  onEditRow: (key: string, patch: Partial<RowState>) => void;
}) {
  const remark = row?.remarks ?? "";
  return (
    <TableCell>
      {editable ? (
        <Input
          aria-label={`Remark on ${fieldLabel}`}
          className="h-8 rounded-lg text-xs"
          placeholder="Optional"
          value={remark}
          onChange={(event) => onEditRow(lineKey, { remarks: event.target.value })}
        />
      ) : (
        <span className="block truncate text-xs text-muted-foreground" title={remark.trim() || undefined}>
          {remark.trim() || "—"}
        </span>
      )}
    </TableCell>
  );
}
