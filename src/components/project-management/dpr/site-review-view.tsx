"use client";

/**
 * Site progress › Review & push — Head Office's queue (the user's specification, 2026-11-26).
 *
 * Site staff enter every day; Head Office reviews their entries in the main DPR's recording windows
 * for the scope (`buildDprSiteBatches`): a daily scope's window is the day itself, a weekly or
 * specific-days scope's is every day since its previous recording day, totalled onto the sheet of
 * the recording day. For the window picked here the screen shows each day's entry (view, approve,
 * return to the site with a reason, reopen a pushed one), the totals per BOQ item with the daily
 * figures behind them, and a Push column where Head Office may put its own figure in place of the
 * site's (with a reason). "Approve & push to DPR" writes the window onto the main sheet as a draft
 * (`buildDprSitePush`): the submitted days are approved and every counted day is locked. The site's
 * manpower goes too, per trade (the user, 2026-11-26): a one-day sheet takes the day's headcount, a
 * longer one the man-days — the daily headcounts added up — so man-days in the reports stay right.
 *
 * Props only — no Firebase, auth or router — so a probe can render it with fabricated data. The
 * page (`dpr/site/review/page.tsx`) does the writes.
 */

import { Fragment, useCallback, useMemo, useState } from "react";
import Link from "next/link";
import {
  CalendarClock,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  ExternalLink,
  Eye,
  Inbox,
  Loader2,
  Lock,
  RotateCcw,
  SendHorizontal,
  Truck,
  Undo2,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DPR_BASE_PATH,
  DPR_SCOPES,
  dprNumber,
  eachDayInRange,
  parseIsoDate,
  type DprEntry,
  type DprScope,
} from "@/lib/project-management-dpr";
import {
  dprCalendar,
  dprShortDate,
  indexDprActuals,
  roundToDecimals,
} from "@/lib/project-management-dpr-plan";
import {
  describeDprScheduleShort,
  dprScopeScheduleOf,
} from "@/lib/project-management-dpr-schedule";
import {
  buildDprSiteBatches,
  buildDprSitePush,
  buildDprSiteTree,
  dprMonthRange,
  dprSitePlanNodes,
  buildDprSiteWindowItems,
  dprSiteBatchDay,
  dprSiteEntryCounts,
  dprSiteNodeLabel,
  dprSiteReviewActions,
  type DprSiteAdjustment,
  type DprSiteBatch,
  type DprSiteEntry,
  type DprSitePush,
  type DprSitePushRow,
  type DprSiteWindowItem,
  type DprSiteWindowEquipment,
  type DprSiteWindowTrade,
} from "@/lib/project-management-dpr-site";
import type { DprBoqItem, DprDataState } from "@/components/project-management/dpr/use-dpr-data";
import type { DprSiteDataState } from "@/components/project-management/dpr/use-dpr-site-data";
import type { DprSitePushRequest } from "@/components/project-management/dpr/use-dpr-site-actions";
import {
  DprMessages,
  DprScopeTabs,
  dprHref,
  formatDisplayDate,
  formatQtyAt,
  formatRangeCompact,
} from "@/components/project-management/dpr/dpr-shell";
import {
  DprReportCallout,
  DprReportCard,
  DprReportPill,
  DprReportZero,
  DprSlNoPill,
  dprSlNoColumnWidth,
  type DprGradient,
} from "@/components/project-management/dpr/reports-parts";
import { DprSiteStatusBadge } from "@/components/project-management/dpr/site-shared";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

/* ── Props ──────────────────────────────────────────────────────────────────────────────────── */

export interface DprSiteReviewViewProps {
  /** The main register, as `useDprData` gives it; only these parts are read. */
  data: Pick<DprDataState, "boqItems" | "entries" | "plan" | "settings" | "decimalsFor" | "isLoading" | "projectName">;
  /** Site progress's own records, as `useDprSiteData` gives them. */
  site: Pick<DprSiteDataState, "plans" | "entries" | "isLoading" | "loadError">;
  mappingId: string;
  scope: DprScope;
  /** The window picked (any day in it; the page keeps it in the URL), or null for the default. */
  batchDay: string | null;
  /** A scope or window was picked. A new scope starts on its default window. */
  onChange: (next: { scope?: DprScope; batchDay?: string | null }) => void;
  /** Site progress › Review: approve, return and push. */
  canReview: boolean;
  /** Site progress › Reopen: send a pushed entry back to the site. */
  canReopen: boolean;
  /** DPR › View: links into Record progress. */
  canViewMain: boolean;
  onApprove: (entries: readonly DprSiteEntry[]) => Promise<boolean>;
  onReturn: (entry: DprSiteEntry, reason: string) => Promise<boolean>;
  onReopen: (entry: DprSiteEntry, reason: string) => Promise<boolean>;
  onPush: (request: DprSitePushRequest) => Promise<boolean>;
  /** Ids for the sheet lines a push adds (the page passes nanoid). */
  newLineId: () => string;
  /** Defaults to the real today in the page; fixed for a probe. */
  today: string;
}

/* ── Small helpers ──────────────────────────────────────────────────────────────────────────── */

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** "Mon 16 Nov". */
const dayLabel = (isoDate: string): string => {
  const date = parseIsoDate(isoDate);
  return date ? `${WEEKDAYS[date.getDay()]} ${dprShortDate(isoDate)}` : isoDate;
};

/** "Mon 16" — a day column's header. */
const dayColumnLabel = (isoDate: string): string => {
  const date = parseIsoDate(isoDate);
  return date ? `${WEEKDAYS[date.getDay()]} ${date.getDate()}` : isoDate;
};

/** A stored stamp (a Firestore Timestamp, its plain form, or an ISO string) as "16 Nov, 06:40 pm". */
const stampText = (value: unknown): string => {
  if (!value) return "";
  let date: Date | null = null;
  if (typeof value === "object" && value !== null) {
    const stamp = value as { toDate?: () => Date; seconds?: unknown };
    if (typeof stamp.toDate === "function") date = stamp.toDate();
    else if (typeof stamp.seconds === "number") date = new Date(stamp.seconds * 1000);
  } else if (typeof value === "string") {
    const parsed = new Date(value);
    date = Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (!date || Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};

const CARD_COLOURS: Record<"queue" | "window" | "days" | "totals" | "manpower" | "plant", DprGradient> = {
  queue: ["#f43f5e", "#be123c"],
  window: ["#d946ef", "#a21caf"],
  days: ["#8b5cf6", "#6d28d9"],
  totals: ["#06b6d4", "#0e7490"],
  // The manpower card's blue and the plant card's amber, as on a progress record.
  manpower: ["#93c5fd", "#2563eb"],
  plant: ["#fcd34d", "#d97706"],
};

/**
 * What the push does with plant and the diary, in words, for the confirm dialog: what goes on the
 * sheet, and what stays because Head Office typed it there.
 */
function diarySummary(
  push: Pick<DprSitePush, "plant" | "equipmentFromSite" | "siteDiary" | "weather" | "lostTimeHours">,
): { plant: string; diary: string } {
  const running = push.plant.reduce((sum, machine) => sum + machine.runningHours, 0);
  const plant = push.equipmentFromSite
    ? `Plant: ${push.plant.length} machine${push.plant.length === 1 ? "" : "s"}, ${formatQtyAt(running, 2)} running hours go on the sheet.`
    : push.plant.length > 0
      ? "Plant: the sheet keeps the plant Head Office typed; the site's is not put on it."
      : "Plant: none from the site.";
  const { siteDiary } = push;
  const parts: string[] = [];
  if (siteDiary.weather && !siteDiary.kept.includes("weather")) parts.push(`weather ${siteDiary.weather}`);
  if ((siteDiary.lostTimeHours > 0 || siteDiary.lostTimeReason) && !siteDiary.kept.includes("lostTime")) {
    parts.push(`${formatQtyAt(siteDiary.lostTimeHours, 2)} h lost`);
  }
  if (siteDiary.hindrances && !siteDiary.kept.includes("hindrances")) parts.push("the hindrances");
  const kept = siteDiary.kept.map((field) => (field === "lostTime" ? "time lost" : field));
  const diary =
    parts.length === 0 && kept.length === 0
      ? "Weather, time lost and hindrances: none from the site."
      : `${parts.length > 0 ? `Diary: ${parts.join(", ")} go on the sheet.` : "Diary: nothing new from the site."}${
          kept.length > 0 ? ` The sheet keeps the ${kept.join(" and ")} Head Office typed.` : ""
        }`;
  return { plant, diary };
}

/** A day's headcount on a site entry: its manpower rows added up. */
const headcountOf = (entry: Pick<DprSiteEntry, "manpower">): number =>
  (entry.manpower ?? []).reduce((sum, row) => sum + dprNumber(row?.count), 0);

/**
 * What the push does with manpower, in words: a line for the confirm dialog, the dialog's closing
 * step, and what is left to do on the sheet once pushed. A one-day sheet takes the day's headcount;
 * a longer one the man-days. Manpower is named as a thing to do only when none came from the site.
 */
function manpowerSummary(
  push: Pick<DprSitePush, "trades" | "manpower" | "manpowerFromSite">,
  oneDay: boolean,
): { line: string; then: string; next: string } {
  const check = "Check the sheet and submit it in Record progress.";
  const thenCheck = "Then check the sheet and submit it in Record progress.";
  if (push.manpowerFromSite) {
    const total = push.trades.reduce((sum, trade) => sum + trade.total, 0);
    const trades = `${push.trades.length} trade${push.trades.length === 1 ? "" : "s"}`;
    return {
      line: oneDay
        ? `Manpower: ${trades}, ${total} on site — the day's headcount goes on the sheet.`
        : `Manpower: ${trades}, ${total} man-days go on the sheet.`,
      then: thenCheck,
      next: check,
    };
  }
  if (push.trades.length > 0) {
    return {
      line: "Manpower: the sheet keeps the manpower Head Office typed; the site's is not put on it.",
      then: thenCheck,
      next: `The sheet keeps the manpower Head Office typed. ${check}`,
    };
  }
  if (push.manpower.length > 0) {
    return { line: "Manpower: none from the site; the sheet keeps its own.", then: thenCheck, next: check };
  }
  return {
    line: "Manpower: the site entered none in this window.",
    then: "Then add the manpower on the sheet and submit it in Record progress.",
    next: "The site entered no manpower: add it on the sheet, then submit it in Record progress.",
  };
}

/** The main sheet's state for a window, as a badge. */
function MainSheetBadge({ main }: { main: DprEntry | null }) {
  if (!main) return <StatusBadge status="none" tone="neutral">No DPR sheet yet</StatusBadge>;
  return main.status === "Submitted" ? (
    <StatusBadge status="submitted" tone="success">
      <Lock className="mr-1 inline h-3 w-3 align-[-2px]" aria-hidden="true" />
      DPR sheet submitted
    </StatusBadge>
  ) : (
    <StatusBadge status="draft" tone="info">
      DPR sheet: draft
    </StatusBadge>
  );
}

/** A breakdown line as a label and its depth, from every month's breakdown (node ids are unique). */
/** A sub-item's label, depth and unit (its own, else its parent's), across every breakdown. */
type NodeInfo = ReadonlyMap<string, { label: string; depth: number; unit: string }>;

const splitKey = (key: string): { boqItemId: string; nodeId: string } => {
  const index = key.indexOf("~");
  return index < 0 ? { boqItemId: key, nodeId: "" } : { boqItemId: key.slice(0, index), nodeId: key.slice(index + 1) };
};

/* ── The view ───────────────────────────────────────────────────────────────────────────────── */

type QueueFilter = "auto" | "waiting" | "all";

export function DprSiteReviewView({
  data,
  site,
  mappingId,
  scope,
  batchDay,
  onChange,
  canReview,
  canReopen,
  canViewMain,
  onApprove,
  onReturn,
  onReopen,
  onPush,
  newLineId,
  today,
}: DprSiteReviewViewProps) {
  const { settings, plan, decimalsFor, boqItems } = data;
  const calendar = useMemo(() => dprCalendar(settings), [settings]);
  const schedule = dprScopeScheduleOf(settings.recordingSchedule, scope);
  const scheduleText = describeDprScheduleShort(schedule);

  /** The window today falls in, and the one asked for in the address (normalised to its sheet day). */
  const currentDay = useMemo(() => dprSiteBatchDay(schedule, calendar, today), [schedule, calendar, today]);
  const askedDay = useMemo(
    () => (batchDay && parseIsoDate(batchDay) ? dprSiteBatchDay(schedule, calendar, batchDay) : null),
    [batchDay, schedule, calendar],
  );

  const batches = useMemo(
    () =>
      buildDprSiteBatches({
        entries: site.entries,
        scope,
        settings,
        alsoDays: askedDay ? [currentDay, askedDay] : [currentDay],
      }),
    [site.entries, scope, settings, currentDay, askedDay],
  );
  const scopeEntryCount = useMemo(
    () => site.entries.filter((entry) => entry.scope === scope).length,
    [site.entries, scope],
  );
  const waitingByScope = useMemo(() => {
    const counts = new Map<DprScope, number>();
    for (const candidate of DPR_SCOPES) {
      counts.set(
        candidate,
        site.entries.filter(
          (entry) => entry.scope === candidate && (entry.status === "Submitted" || entry.status === "Approved"),
        ).length,
      );
    }
    return counts;
  }, [site.entries]);

  const [filter, setFilter] = useState<QueueFilter>("auto");
  const anyWaiting = batches.some((batch) => batch.waiting > 0);
  const effectiveFilter: Exclude<QueueFilter, "auto"> = filter === "auto" ? (anyWaiting ? "waiting" : "all") : filter;
  const listed = effectiveFilter === "waiting" ? batches.filter((batch) => batch.waiting > 0) : batches;

  /**
   * Where the screen opens: the oldest window waiting that can be pushed (its day has come) — what
   * Head Office should act on next — else any waiting, else the window today falls in.
   */
  const defaultBatch = useMemo(() => {
    const pushable = batches.filter((batch) => batch.waiting > 0 && batch.batchDay <= today);
    return (
      pushable[pushable.length - 1] ??
      batches.find((batch) => batch.waiting > 0) ??
      batches.find((batch) => batch.batchDay === currentDay) ??
      batches[0] ??
      null
    );
  }, [batches, today, currentDay]);
  const selected = (askedDay ? batches.find((batch) => batch.batchDay === askedDay) : undefined) ?? defaultBatch;

  if (data.isLoading || site.isLoading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-12 w-full rounded-2xl" />
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
          <Skeleton className="h-80 w-full rounded-2xl" />
          <Skeleton className="h-80 w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  const waitingHere = waitingByScope.get(scope) ?? 0;

  return (
    <div className="min-w-0 space-y-4">
      {site.loadError ? (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {site.loadError}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-border/60 bg-card px-4 py-3 shadow-sm">
        <DprScopeTabs value={scope} onChange={(next) => onChange({ scope: next === "All" ? "Civil" : next, batchDay: null })} />
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
            {scope} is recorded {scheduleText}
            <InfoTip label="How site entries are grouped">
              Site staff enter every day. Their entries are reviewed in this scope&apos;s recording windows from
              Daily Progress › Settings: a daily scope&apos;s window is the day itself; a weekly or specific-days
              scope&apos;s window is every day since its previous recording day, and the window&apos;s total goes onto
              the sheet of the recording day. Only submitted and approved entries count; drafts and entries
              returned to the site are left out until they are submitted again.
            </InfoTip>
          </span>
          {DPR_SCOPES.map((candidate) => {
            const waiting = waitingByScope.get(candidate) ?? 0;
            if (candidate === scope || waiting === 0) return null;
            return (
              <button
                key={candidate}
                type="button"
                onClick={() => onChange({ scope: candidate, batchDay: null })}
                className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800 hover:bg-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {candidate}: {waiting} waiting
              </button>
            );
          })}
        </div>
      </div>

      {scopeEntryCount === 0 ? (
        <section className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm">
          <DprReportZero
            icon={Inbox}
            colours={CARD_COLOURS.queue}
            glow={["rgba(244, 63, 94, 0.25)", "rgba(217, 70, 239, 0.2)"]}
            title={`No ${scope} site entries yet`}
            text="Site staff enter each day's work in Site daily entry. Their entries show here, window by window, for you to review and push onto the DPR sheet."
          />
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
          <DprReportCard
            icon={Inbox}
            colours={CARD_COLOURS.queue}
            title="Recording windows"
            subtitle={waitingHere > 0 ? `${waitingHere} entr${waitingHere === 1 ? "y" : "ies"} waiting for review` : "Nothing waiting"}
            aside={
              <div className="flex rounded-lg border border-border/60 p-0.5 text-xs" role="group" aria-label="Show windows">
                {(["waiting", "all"] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={effectiveFilter === option}
                    onClick={() => setFilter(option)}
                    className={cn(
                      "rounded-md px-2.5 py-1 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      effectiveFilter === option ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {option === "waiting" ? "Waiting" : "All"}
                  </button>
                ))}
              </div>
            }
          >
            <BatchList
              batches={listed}
              selectedDay={selected?.batchDay ?? null}
              entries={data.entries}
              scope={scope}
              today={today}
              onSelect={(day) => onChange({ batchDay: day })}
            />
          </DprReportCard>

          {selected ? (
            <BatchDetail
              key={`${scope}|${selected.batchDay}`}
              batch={selected}
              data={data}
              plans={site.plans}
              mappingId={mappingId}
              scope={scope}
              scheduleText={scheduleText}
              boqItems={boqItems}
              plan={plan}
              decimalsFor={decimalsFor}
              canReview={canReview}
              canReopen={canReopen}
              canViewMain={canViewMain}
              onApprove={onApprove}
              onReturn={onReturn}
              onReopen={onReopen}
              onPush={onPush}
              newLineId={newLineId}
              today={today}
            />
          ) : (
            <section className="rounded-2xl border border-border/60 bg-card p-6 text-sm text-muted-foreground shadow-sm">
              Pick a window to review.
            </section>
          )}
        </div>
      )}
    </div>
  );
}

/* ── The queue ──────────────────────────────────────────────────────────────────────────────── */

function BatchList({
  batches,
  selectedDay,
  entries,
  scope,
  today,
  onSelect,
}: {
  batches: readonly DprSiteBatch[];
  selectedDay: string | null;
  entries: readonly DprEntry[];
  scope: DprScope;
  today: string;
  onSelect: (day: string) => void;
}) {
  if (batches.length === 0) {
    return <p className="px-4 py-6 text-center text-sm text-muted-foreground">No window is waiting for review.</p>;
  }
  return (
    <ul className="max-h-[70vh] divide-y divide-border/60 overflow-y-auto">
      {batches.map((batch) => {
        const main = entries.find((entry) => entry.scope === scope && entry.date === batch.batchDay) ?? null;
        const selected = batch.batchDay === selectedDay;
        const windowText =
          batch.window.startDate === batch.window.endDate
            ? batch.onSchedule
              ? "Its own day"
              : "Off the schedule: its own day"
            : `Covers ${formatRangeCompact(batch.window.startDate, batch.window.endDate)}`;
        return (
          <li key={batch.batchDay}>
            <button
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(batch.batchDay)}
              className={cn(
                "flex w-full flex-col gap-1.5 px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                selected ? "bg-rose-50" : "hover:bg-muted/40",
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className={cn("text-sm font-bold", selected && "text-rose-700")}>{dayLabel(batch.batchDay)}</span>
                <span className="text-[11px] font-semibold text-muted-foreground">
                  {!main ? "No sheet" : main.status === "Submitted" ? "Sheet submitted" : "Sheet draft"}
                </span>
              </span>
              <span className="text-xs text-muted-foreground">
                {windowText}
                {batch.batchDay > today ? " · still running" : ""}
              </span>
              <span className="flex flex-wrap gap-1">
                {batch.waiting > 0 ? <DprReportPill tone="warning">{batch.waiting} waiting</DprReportPill> : null}
                {batch.counts.Pushed > 0 ? <DprReportPill tone="success">{batch.counts.Pushed} pushed</DprReportPill> : null}
                {batch.counts.Returned > 0 ? <DprReportPill tone="danger">{batch.counts.Returned} returned</DprReportPill> : null}
                {batch.counts.Draft > 0 ? <DprReportPill tone="neutral">{batch.counts.Draft} draft</DprReportPill> : null}
                {batch.entries.length === 0 ? <DprReportPill tone="neutral">No entries yet</DprReportPill> : null}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/* ── One window ─────────────────────────────────────────────────────────────────────────────── */

type SendBack = { entry: DprSiteEntry; mode: "return" | "reopen" } | null;

function BatchDetail({
  batch,
  data,
  plans,
  mappingId,
  scope,
  scheduleText,
  boqItems,
  plan,
  decimalsFor,
  canReview,
  canReopen,
  canViewMain,
  onApprove,
  onReturn,
  onReopen,
  onPush,
  newLineId,
  today,
}: {
  batch: DprSiteBatch;
  data: DprSiteReviewViewProps["data"];
  plans: DprSiteReviewViewProps["site"]["plans"];
  mappingId: string;
  scope: DprScope;
  scheduleText: string;
  boqItems: readonly DprBoqItem[];
  plan: DprSiteReviewViewProps["data"]["plan"];
  decimalsFor: (unit: string) => number;
  canReview: boolean;
  canReopen: boolean;
  canViewMain: boolean;
  onApprove: DprSiteReviewViewProps["onApprove"];
  onReturn: DprSiteReviewViewProps["onReturn"];
  onReopen: DprSiteReviewViewProps["onReopen"];
  onPush: DprSiteReviewViewProps["onPush"];
  newLineId: () => string;
  today: string;
}) {
  // Keyed by the window (the parent passes `key`), so these reset whenever another window opens.
  const [adjustments, setAdjustments] = useState<Map<string, DprSiteAdjustment>>(() => new Map());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [viewing, setViewing] = useState<DprSiteEntry | null>(null);
  const [sendBack, setSendBack] = useState<SendBack>(null);
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const [confirmingPush, setConfirmingPush] = useState(false);
  /** Set once this window was pushed here: what is left to do on the sheet, worked out at the push. */
  const [pushed, setPushed] = useState<{ next: string } | null>(null);

  const main = useMemo(
    () => data.entries.find((entry) => entry.scope === scope && entry.date === batch.batchDay) ?? null,
    [data.entries, scope, batch.batchDay],
  );
  const mainSubmitted = main?.status === "Submitted";
  const workingCalendar = useMemo(() => dprCalendar(data.settings), [data.settings]);
  const items = useMemo(() => new Map(boqItems.map((item) => [item.id, item])), [boqItems]);
  const actuals = useMemo(() => indexDprActuals(data.entries, { excludeEntryId: main?.id }), [data.entries, main?.id]);

  /**
   * Every breakdown line's label, depth and unit, across months (a carried-over sub-item keeps its id,
   * so any month's breakdown names it). Breakdowns are per unit; older ones are read as such.
   */
  const nodeInfo: NodeInfo = useMemo(() => {
    const map = new Map<string, { label: string; depth: number; unit: string }>();
    for (const sitePlan of plans) {
      const nodes = dprSitePlanNodes(sitePlan, (month) => plan.qtyInRange(sitePlan.boqItemId, dprMonthRange(month)));
      for (const node of buildDprSiteTree(nodes, items.get(sitePlan.boqItemId)?.unit ?? "").ordered) {
        map.set(node.id, { label: dprSiteNodeLabel(node), depth: node.depth, unit: node.unit });
      }
    }
    return map;
  }, [plans, plan, items]);
  const lineLabel = useCallback(
    (key: string) => {
      const { nodeId } = splitKey(key);
      if (!nodeId) return "";
      return nodeInfo.get(nodeId)?.label ?? "a sub-item no longer in the breakdown";
    },
    [nodeInfo],
  );

  const push = useMemo(
    () =>
      buildDprSitePush({
        scope,
        batchDay: batch.batchDay,
        window: batch.window,
        entries: batch.entries,
        items,
        plan,
        actuals,
        settings: data.settings,
        main,
        adjustments,
        today,
        newLineId,
        lineLabel,
        // Sub-items' figures turned into the item's unit, by the breakdown in force each day.
        plans,
      }),
    [scope, batch, items, plan, actuals, data.settings, main, adjustments, today, newLineId, lineLabel, plans],
  );
  const windowItems = useMemo(() => buildDprSiteWindowItems(batch.entries), [batch.entries]);

  const days = useMemo(
    () => (batch.window.startDate ? eachDayInRange(batch.window.startDate, batch.window.endDate) : [batch.batchDay]),
    [batch.window, batch.batchDay],
  );
  const counted = batch.entries.filter(dprSiteEntryCounts);
  const submitted = batch.entries.filter((entry) => entry.status === "Submitted");
  const sheetHref = dprHref(`${DPR_BASE_PATH}/entry`, mappingId, { scope, date: batch.batchDay });
  const windowText =
    batch.window.startDate === batch.window.endDate
      ? batch.onSchedule
        ? `${formatDisplayDate(batch.batchDay)} only`
        : `${formatDisplayDate(batch.batchDay)} only — not one of ${scope}'s recording days, so a sheet of its own`
      : `Covers ${formatRangeCompact(batch.window.startDate, batch.window.endDate)}`;

  const markBusy = (ids: readonly string[], busy: boolean) =>
    setBusyIds((previous) => {
      const next = new Set(previous);
      for (const id of ids) {
        if (busy) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const approve = async (entries: readonly DprSiteEntry[]) => {
    const ids = entries.map((entry) => entry.id);
    markBusy(ids, true);
    try {
      await onApprove(entries);
    } finally {
      markBusy(ids, false);
    }
  };

  const setAdjustment = (boqItemId: string, patch: Partial<DprSiteAdjustment>) =>
    setAdjustments((previous) => {
      const next = new Map(previous);
      const current = next.get(boqItemId) ?? { qty: "", note: "" };
      next.set(boqItemId, { ...current, ...patch });
      return next;
    });

  const reportedRows = push.rows.filter((row) => row.reported);
  const adjustedRows = push.rows.filter((row) => row.adjusted);
  const blankPlanned = push.lines.filter(
    (line) => line.actualEntered === false && !push.rows.some((row) => row.boqItemId === line.boqItemId && row.reported),
  ).length;
  const pushBlocked = !canReview || push.errors.length > 0;
  const previousPush = main?.sitePush ?? null;
  /** A one-day sheet takes the day's headcount per trade; a longer one the man-days. */
  const oneDay = batch.window.startDate === batch.window.endDate;
  const manpowerNote = manpowerSummary(push, oneDay);
  const diaryNote = diarySummary(push);

  return (
    <div className="min-w-0 space-y-4">
      <DprReportCard
        icon={ClipboardCheck}
        colours={CARD_COLOURS.window}
        title={`${scope} sheet for ${formatDisplayDate(batch.batchDay)}`}
        subtitle={`${windowText} · recorded ${scheduleText}`}
        aside={<MainSheetBadge main={main} />}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-xs text-muted-foreground sm:px-5">
          <span>
            {counted.length} of {batch.entries.length} entr{batch.entries.length === 1 ? "y" : "ies"} count
            {submitted.length > 0 ? ` · ${submitted.length} not yet approved` : ""}
          </span>
          {previousPush ? (
            <span>
              Pushed {previousPush.pushCount}× · last by {previousPush.pushedByName || "Head Office"}
              {stampText(previousPush.pushedAt) ? ` on ${stampText(previousPush.pushedAt)}` : ""}
            </span>
          ) : null}
          {batch.batchDay > today ? <span>The window is still running.</span> : null}
          {canViewMain ? (
            <Button asChild variant="outline" size="sm" className="ml-auto">
              <Link href={sheetHref}>
                <ExternalLink className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Open in Record progress
              </Link>
            </Button>
          ) : null}
        </div>
      </DprReportCard>

      {pushed ? (
        <DprReportCallout
          tone="success"
          title={`Pushed to the ${scope} DPR sheet for ${formatDisplayDate(batch.batchDay)}`}
          action={
            canViewMain ? (
              <Button asChild size="sm" variant="outline">
                <Link href={sheetHref}>Open the sheet</Link>
              </Button>
            ) : undefined
          }
        >
          It is a draft. {pushed.next} It counts on the dashboard and in reports only once submitted.
        </DprReportCallout>
      ) : null}

      <DprReportCard
        icon={CalendarClock}
        colours={CARD_COLOURS.days}
        title="Site entries, day by day"
        subtitle="Only submitted and approved days count toward the push."
        aside={
          canReview && submitted.length > 0 ? (
            <Button size="sm" variant="outline" onClick={() => void approve(submitted)} disabled={submitted.some((entry) => busyIds.has(entry.id))}>
              <CheckCheck className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Approve all submitted ({submitted.length})
            </Button>
          ) : undefined
        }
      >
        <ul className="divide-y divide-border/60">
          {days.map((day) => {
            const entry = batch.entries.find((candidate) => candidate.date === day) ?? null;
            const actions = entry ? dprSiteReviewActions(entry, { canReview, canReopen }) : null;
            const working = workingCalendar.isWorkingDay(day);
            const busy = entry ? busyIds.has(entry.id) : false;
            const headcount = entry ? headcountOf(entry) : 0;
            return (
              <li key={day} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 sm:px-5">
                {/* A phone gives the day its own row and puts the actions under it. */}
                <div className="flex min-w-0 flex-1 basis-full flex-wrap items-center gap-x-3 gap-y-1 sm:basis-0">
                  <span className={cn("w-24 shrink-0 text-sm font-semibold", !working && "text-muted-foreground")}>
                    {dayLabel(day)}
                  </span>
                  {entry ? (
                    <>
                      <DprSiteStatusBadge status={entry.status} />
                      <span className="text-xs text-muted-foreground">
                        {entry.lines.length} line{entry.lines.length === 1 ? "" : "s"}
                        {headcount > 0 ? ` · ${headcount} on site` : ""}
                        {entry.submittedByName ? ` · by ${entry.submittedByName}` : entry.preparedByName ? ` · by ${entry.preparedByName}` : ""}
                      </span>
                      {entry.status === "Returned" && entry.returnReason ? (
                        <span className="min-w-0 truncate text-xs text-amber-700" title={entry.returnReason}>
                          “{entry.returnReason}”
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {day > today ? "Not yet" : working ? "No entry" : "Day off · no entry"}
                    </span>
                  )}
                </div>
                {entry ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button size="sm" variant="ghost" onClick={() => setViewing(entry)}>
                      <Eye className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      View
                    </Button>
                    {actions?.approve ? (
                      <Button size="sm" variant="outline" onClick={() => void approve([entry])} disabled={busy}>
                        {busy ? (
                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Approve
                      </Button>
                    ) : null}
                    {actions?.returnToSite ? (
                      <Button size="sm" variant="outline" onClick={() => setSendBack({ entry, mode: "return" })} disabled={busy}>
                        <Undo2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        Return
                      </Button>
                    ) : null}
                    {actions?.reopen ? (
                      <Button size="sm" variant="outline" onClick={() => setSendBack({ entry, mode: "reopen" })} disabled={busy}>
                        <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        Reopen
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </DprReportCard>

      <DprReportCard
        icon={SendHorizontal}
        colours={CARD_COLOURS.totals}
        title="Totals to push"
        subtitle="Per BOQ item, summed over the window. Expand a row for the site's breakdown."
        aside={
          <InfoTip label="How the push works">
            The Push column starts at the site&apos;s total. Type another figure to put your own on the sheet — a
            reason is then required, and both figures are kept with the sheet. Pushing writes the totals onto
            the DPR sheet for this scope and day as a draft, approves the days still waiting, and locks every
            counted day: only Reopen sends one back to the site. Push again after a correction and the sheet&apos;s
            figures are replaced, as long as the sheet is not submitted.
          </InfoTip>
        }
      >
        <TotalsTable
          rows={push.rows}
          days={days}
          windowItems={windowItems}
          nodeInfo={nodeInfo}
          decimalsFor={decimalsFor}
          adjustments={adjustments}
          editable={canReview && !mainSubmitted}
          expanded={expanded}
          onToggle={(id) =>
            setExpanded((previous) => {
              const next = new Set(previous);
              if (next.has(id)) next.delete(id);
              else next.add(id);
              return next;
            })
          }
          onAdjust={setAdjustment}
        />
        {blankPlanned > 0 ? (
          <p className="border-t border-border/60 px-4 py-2.5 text-xs text-muted-foreground sm:px-5">
            {blankPlanned} more line{blankPlanned === 1 ? "" : "s"} on the sheet {blankPlanned === 1 ? "has" : "have"}{" "}
            nothing from the site and {blankPlanned === 1 ? "stays" : "stay"} blank, for you to fill or explain in Record
            progress.
          </p>
        ) : null}
      </DprReportCard>

      <DprReportCard
        icon={Users}
        colours={CARD_COLOURS.manpower}
        title="Manpower to push"
        subtitle={
          oneDay
            ? "Per trade, the day's headcount goes on the sheet."
            : "Per trade, the daily headcounts added up: the man-days go on the sheet."
        }
        aside={
          <InfoTip label="Why man-days">
            The dashboard and reports count man-days as the headcounts on the sheets added up. So a sheet that covers
            several days carries each trade&apos;s man-days — the site&apos;s daily headcounts added up — and a one-day
            sheet the day&apos;s headcount. The site&apos;s day-by-day figures are kept with the sheet&apos;s push.
          </InfoTip>
        }
      >
        <ManpowerTable trades={push.trades} days={days} oneDay={oneDay} />
        {push.trades.length > 0 && !push.manpowerFromSite ? (
          <p className="border-t border-border/60 px-4 py-2.5 text-xs text-muted-foreground sm:px-5">
            The sheet keeps the manpower Head Office typed, so these figures are not put on it.
          </p>
        ) : null}
      </DprReportCard>

      <DprReportCard
        icon={Truck}
        colours={CARD_COLOURS.plant}
        title="Plant and diary to push"
        subtitle={
          oneDay
            ? "The day's plant, weather, time lost and hindrances go on the sheet."
            : "Plant hours and time lost added up, the weather seen most, reasons and hindrances by day."
        }
        aside={
          <InfoTip label="How plant and the diary are pushed">
            As with man-days, the reports add plant hours and time lost up over the sheets, so a sheet covering several
            days carries the site&apos;s hours added up — and the most units out on any day — and the time lost added up,
            with each day&apos;s reason. Its weather is the one the site saw on most days. Anything Head Office typed on the
            sheet stays. The site&apos;s day-by-day figures are kept with the sheet&apos;s push.
          </InfoTip>
        }
      >
        <PlantTable plant={push.plant} />
        {push.plant.length > 0 && !push.equipmentFromSite ? (
          <p className="border-t border-border/60 px-4 py-2.5 text-xs text-muted-foreground sm:px-5">
            The sheet keeps the plant Head Office typed, so these figures are not put on it.
          </p>
        ) : null}
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 border-t border-border/60 px-4 py-3 text-sm sm:grid-cols-[8rem_minmax(0,1fr)] sm:px-5">
          <dt className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground sm:pt-0.5">Weather</dt>
          <dd>
            {push.siteDiary.weather || <span className="text-muted-foreground">None from the site</span>}
            {push.siteDiary.kept.includes("weather") ? (
              <span className="text-muted-foreground"> — the sheet keeps Head Office&apos;s {push.weather}</span>
            ) : null}
          </dd>
          <dt className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground sm:pt-0.5">Time lost</dt>
          <dd>
            {push.siteDiary.lostTimeHours > 0 || push.siteDiary.lostTimeReason ? (
              <>
                <b className="tabular-nums">{formatQtyAt(push.siteDiary.lostTimeHours, 2)} h</b>
                {push.siteDiary.lostTimeReason ? ` — ${push.siteDiary.lostTimeReason}` : ""}
              </>
            ) : (
              <span className="text-muted-foreground">None from the site</span>
            )}
            {push.siteDiary.kept.includes("lostTime") ? (
              <span className="text-muted-foreground"> — the sheet keeps Head Office&apos;s {formatQtyAt(push.lostTimeHours, 2)} h</span>
            ) : null}
          </dd>
          <dt className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground sm:pt-0.5">Hindrances</dt>
          <dd className="whitespace-pre-wrap">
            {push.siteDiary.hindrances || <span className="text-muted-foreground">None from the site</span>}
            {push.siteDiary.kept.includes("hindrances") ? (
              <span className="text-muted-foreground"> — the sheet keeps Head Office&apos;s own</span>
            ) : null}
          </dd>
        </dl>
      </DprReportCard>

      <div className="space-y-3 rounded-2xl border border-border/60 bg-card px-4 py-3 shadow-sm sm:px-5">
        {counted.length > 0 || previousPush ? (
          <DprMessages errors={push.errors} warnings={push.warnings} errorTitle="Before pushing" />
        ) : (
          <p className="text-sm text-muted-foreground">
            Nothing to push yet: no entry in this window has been submitted by the site.
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {!canReview ? (
            <span className="mr-auto text-xs text-muted-foreground">Pushing needs Site progress › Review.</span>
          ) : null}
          <Button onClick={() => setConfirmingPush(true)} disabled={pushBlocked} className="w-full sm:w-auto">
            <SendHorizontal className="mr-1.5 h-4 w-4" aria-hidden="true" />
            {previousPush ? "Approve & push again" : "Approve & push to DPR"}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmingPush}
        onOpenChange={setConfirmingPush}
        title="Push this window to the DPR?"
        description={
          push.createsSheet
            ? `This starts the ${scope} DPR sheet for ${formatDisplayDate(batch.batchDay)}, as a draft.`
            : `This updates the draft ${scope} DPR sheet for ${formatDisplayDate(batch.batchDay)}.`
        }
        confirmLabel="Approve & push"
        onConfirm={async () => {
          // What is left to do on the sheet is worked out from this push, before the reload changes it.
          const next = manpowerNote.next;
          const done = await onPush({ scope, batchDay: batch.batchDay, push, main });
          if (done) {
            setPushed({ next });
            setAdjustments(new Map());
          }
        }}
      >
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>
            {reportedRows.length} BOQ line{reportedRows.length === 1 ? "" : "s"} get the window&apos;s figures
            {adjustedRows.length > 0 ? `, ${adjustedRows.length} with your own figure` : ""}.
          </li>
          {adjustedRows.map((row) => (
            <li key={row.boqItemId}>
              {row.item.boqSlNo || row.item.erpSlNo}: site {formatQtyAt(row.siteQty, decimalsFor(row.item.unit))} → pushed{" "}
              {formatQtyAt(row.pushQty, decimalsFor(row.item.unit))} {row.item.unit} ({row.note})
            </li>
          ))}
          <li>{manpowerNote.line}</li>
          <li>{diaryNote.plant}</li>
          <li>{diaryNote.diary}</li>
          <li>
            {push.entryIds.length} site entr{push.entryIds.length === 1 ? "y is" : "ies are"} approved and locked:{" "}
            {counted.map((entry) => dprShortDate(entry.date)).join(", ")}.
          </li>
          <li>{manpowerNote.then}</li>
        </ul>
      </ConfirmDialog>

      <SiteEntryDialog
        entry={viewing}
        items={items}
        nodeInfo={nodeInfo}
        decimalsFor={decimalsFor}
        onClose={() => setViewing(null)}
      />

      <SendBackDialog
        target={sendBack}
        scope={scope}
        batchDay={batch.batchDay}
        mainSubmitted={mainSubmitted}
        onClose={() => setSendBack(null)}
        onConfirm={async (reason) => {
          if (!sendBack) return false;
          markBusy([sendBack.entry.id], true);
          try {
            return sendBack.mode === "return"
              ? await onReturn(sendBack.entry, reason)
              : await onReopen(sendBack.entry, reason);
          } finally {
            markBusy([sendBack.entry.id], false);
          }
        }}
      />
    </div>
  );
}

/* ── Totals ─────────────────────────────────────────────────────────────────────────────────── */

function TotalsTable({
  rows,
  days,
  windowItems,
  nodeInfo,
  decimalsFor,
  adjustments,
  editable,
  expanded,
  onToggle,
  onAdjust,
}: {
  rows: ReadonlyArray<DprSitePushRow<DprBoqItem>>;
  days: readonly string[];
  windowItems: ReadonlyMap<string, DprSiteWindowItem>;
  nodeInfo: NodeInfo;
  decimalsFor: (unit: string) => number;
  adjustments: ReadonlyMap<string, DprSiteAdjustment>;
  editable: boolean;
  expanded: ReadonlySet<string>;
  onToggle: (boqItemId: string) => void;
  onAdjust: (boqItemId: string, patch: Partial<DprSiteAdjustment>) => void;
}) {
  if (rows.length === 0) {
    return <p className="px-4 py-6 text-center text-sm text-muted-foreground sm:px-5">No figures from the site in this window yet.</p>;
  }
  // A day column per day on a multi-day window of up to a week; a one-day window's only day is the
  // site total itself, and a longer window would be too wide to read.
  const showDays = days.length > 1 && days.length <= 7;
  // The SL No column also holds the expand button: the pill's width plus room for it.
  const slWidth = dprSlNoColumnWidth(rows.map((row) => row.item.boqSlNo || row.item.erpSlNo)) + 22;
  const fixed = slWidth + 64 + 96 + (showDays ? days.length * 72 : 0) + 96 + 168 + 96;
  // The description column is the auto one: give it room of its own beyond the fixed columns.
  const minWidth = fixed + 240;

  return (
    <Table className="table-fixed" style={{ minWidth }}>
      <colgroup>
        <col style={{ width: slWidth }} />
        <col />
        <col style={{ width: 64 }} />
        <col style={{ width: 96 }} />
        <col style={{ width: 96 }} />
        <col style={{ width: 168 }} />
        <col style={{ width: 96 }} />
        {showDays ? days.map((day) => <col key={day} style={{ width: 72 }} />) : null}
      </colgroup>
      <TableHeader>
        <TableRow>
          <TableHead>SL No</TableHead>
          <TableHead>BOQ item</TableHead>
          <TableHead>Unit</TableHead>
          <TableHead className="text-right">Planned</TableHead>
          <TableHead className="text-right">Site total</TableHead>
          <TableHead className="text-right">Push</TableHead>
          <TableHead className="text-right">On sheet</TableHead>
          {showDays
            ? days.map((day) => (
                <TableHead key={day} className="text-right" title={formatDisplayDate(day)}>
                  {dayColumnLabel(day)}
                </TableHead>
              ))
            : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const decimals = decimalsFor(row.item.unit);
          const qty = (value: number) => formatQtyAt(value, decimals);
          const adjustment = adjustments.get(row.boqItemId);
          // Untouched, the box shows the site total; emptied, it pushes the site total too.
          const siteText = String(roundToDecimals(row.siteQty, decimals));
          const inputValue = adjustment ? adjustment.qty : siteText;
          const lines = [...(windowItems.get(row.boqItemId)?.byLine ?? new Map<string, Map<string, number>>()).entries()];
          const canExpand = lines.length > 0;
          const isOpen = expanded.has(row.boqItemId);
          const slNo = row.item.boqSlNo || row.item.erpSlNo || "";
          return (
            <Fragment key={row.boqItemId}>
              <TableRow className={cn(!row.reported && "text-muted-foreground")}>
                <TableCell>
                  <span className="flex items-center gap-1">
                    {canExpand ? (
                      <button
                        type="button"
                        onClick={() => onToggle(row.boqItemId)}
                        aria-expanded={isOpen}
                        aria-label={`${isOpen ? "Hide" : "Show"} the site's breakdown of ${slNo}`}
                        className="rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                      </button>
                    ) : (
                      <span className="w-[18px]" aria-hidden="true" />
                    )}
                    <DprSlNoPill slNo={slNo} seed={row.boqItemId} />
                  </span>
                </TableCell>
                <TableCell>
                  <span className="block truncate" title={row.item.description}>
                    {row.item.description || "BOQ item"}
                  </span>
                  {!row.reported ? (
                    <span className="block text-[11px]">Dropped out: nothing counted in the window now</span>
                  ) : null}
                </TableCell>
                <TableCell className="truncate text-muted-foreground">{row.item.unit}</TableCell>
                <TableCell className="text-right tabular-nums">{row.planned > 0 ? qty(row.planned) : "—"}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{qty(row.siteQty)}</TableCell>
                <TableCell className="text-right align-top">
                  {editable ? (
                    <div className="space-y-1">
                      <Input
                        value={inputValue}
                        onChange={(event) => onAdjust(row.boqItemId, { qty: event.target.value })}
                        placeholder={siteText}
                        inputMode="decimal"
                        aria-label={`Figure to push for ${slNo}`}
                        className={cn("h-8 text-right tabular-nums", row.adjusted && "border-amber-400")}
                      />
                      {row.adjusted ? (
                        <Input
                          value={adjustment?.note ?? ""}
                          onChange={(event) => onAdjust(row.boqItemId, { note: event.target.value })}
                          placeholder="Reason (required)"
                          aria-label={`Reason for changing ${slNo}`}
                          className="h-8 text-xs"
                        />
                      ) : null}
                    </div>
                  ) : (
                    <span className="font-semibold tabular-nums">{row.reported ? qty(row.pushQty) : "—"}</span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {row.onSheet === null ? <span className="text-muted-foreground">—</span> : qty(row.onSheet)}
                </TableCell>
                {showDays
                  ? days.map((day) => {
                      const value = row.byDate.get(day);
                      return (
                        <TableCell key={day} className="text-right tabular-nums">
                          {value === undefined ? <span className="text-muted-foreground">—</span> : qty(value)}
                        </TableCell>
                      );
                    })
                  : null}
              </TableRow>
              {isOpen
                ? lines.map(([key, perDay]) => {
                    const { nodeId } = splitKey(key);
                    const info = nodeId ? nodeInfo.get(nodeId) : null;
                    const label = nodeId ? (info?.label ?? "A sub-item no longer in the breakdown") : "On the item itself";
                    // A sub-item's figures are in its own unit, which can differ from the item's.
                    const lineUnit = nodeId ? (info?.unit ?? "") : row.item.unit;
                    const total = [...perDay.values()].reduce((sum, value) => sum + dprNumber(value), 0);
                    return (
                      <TableRow key={key} className="bg-muted/30 text-xs">
                        <TableCell />
                        <TableCell colSpan={3}>
                          <span
                            className="block truncate text-muted-foreground"
                            style={{ paddingLeft: Math.max(0, (info?.depth ?? 1) - 1) * 14 }}
                            title={label}
                          >
                            {label}
                            {lineUnit ? <span className="ml-1 text-muted-foreground/80">· {lineUnit}</span> : null}
                          </span>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{qty(total)}</TableCell>
                        <TableCell colSpan={2} />
                        {showDays
                          ? days.map((day) => {
                              const value = perDay.get(day);
                              return (
                                <TableCell key={day} className="text-right tabular-nums text-muted-foreground">
                                  {value === undefined ? "—" : qty(value)}
                                </TableCell>
                              );
                            })
                          : null}
                      </TableRow>
                    );
                  })
                : null}
            </Fragment>
          );
        })}
      </TableBody>
    </Table>
  );
}

/* ── Manpower ───────────────────────────────────────────────────────────────────────────────── */

/**
 * The site's manpower per trade across the window (counted entries only), and what goes on the
 * sheet: the day's headcount on a one-day window, the man-days on a longer one. As in the totals
 * table, that figure comes before the day columns, so it stays in view while the days scroll.
 */
function ManpowerTable({
  trades,
  days,
  oneDay,
}: {
  trades: readonly DprSiteWindowTrade[];
  days: readonly string[];
  oneDay: boolean;
}) {
  if (trades.length === 0) {
    return (
      <p className="px-4 py-6 text-center text-sm text-muted-foreground sm:px-5">
        The site entered no manpower in this window.
      </p>
    );
  }
  // The same day columns as the totals table: a window of two to seven days.
  const showDays = days.length > 1 && days.length <= 7;
  const minWidth = 180 + 112 + (showDays ? days.length * 72 : 0);
  const count = (value: number) => formatQtyAt(value, 0);
  const total = trades.reduce((sum, trade) => sum + trade.total, 0);
  const onDay = (day: string) => trades.reduce((sum, trade) => sum + (trade.byDate.get(day) ?? 0), 0);

  return (
    <Table className="table-fixed" style={{ minWidth }}>
      <colgroup>
        <col />
        <col style={{ width: 112 }} />
        {showDays ? days.map((day) => <col key={day} style={{ width: 72 }} />) : null}
      </colgroup>
      <TableHeader>
        <TableRow>
          <TableHead>Trade</TableHead>
          <TableHead className="text-right">{oneDay ? "Headcount" : "Man-days"}</TableHead>
          {showDays
            ? days.map((day) => (
                <TableHead key={day} className="text-right" title={formatDisplayDate(day)}>
                  {dayColumnLabel(day)}
                </TableHead>
              ))
            : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {trades.map((trade) => (
          <TableRow key={trade.trade.toLowerCase()}>
            <TableCell className="truncate font-semibold" title={trade.trade}>
              {trade.trade}
            </TableCell>
            <TableCell className="text-right font-extrabold tabular-nums">{count(trade.total)}</TableCell>
            {showDays
              ? days.map((day) => {
                  const value = trade.byDate.get(day);
                  return (
                    <TableCell key={day} className="text-right tabular-nums">
                      {value === undefined ? <span className="text-muted-foreground">—</span> : count(value)}
                    </TableCell>
                  );
                })
              : null}
          </TableRow>
        ))}
        <TableRow className="bg-muted/30">
          <TableCell className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Total</TableCell>
          <TableCell className="text-right font-extrabold tabular-nums">{count(total)}</TableCell>
          {showDays
            ? days.map((day) => {
                const value = onDay(day);
                return (
                  <TableCell key={day} className="text-right font-semibold tabular-nums">
                    {value > 0 ? count(value) : <span className="text-muted-foreground">—</span>}
                  </TableCell>
                );
              })
            : null}
        </TableRow>
      </TableBody>
    </Table>
  );
}

/** The window's plant per machine, as it goes on the sheet; each day's figures on hover. */
function PlantTable({ plant }: { plant: readonly DprSiteWindowEquipment[] }) {
  if (plant.length === 0) {
    return (
      <p className="px-4 py-6 text-center text-sm text-muted-foreground sm:px-5">The site entered no plant in this window.</p>
    );
  }
  const hours = (value: number) => formatQtyAt(value, 2);
  return (
    <Table className="min-w-[420px] table-fixed">
      <colgroup>
        <col />
        <col style={{ width: 80 }} />
        <col style={{ width: 112 }} />
        <col style={{ width: 96 }} />
      </colgroup>
      <TableHeader>
        <TableRow>
          <TableHead>Equipment</TableHead>
          <TableHead className="text-right" title="The most units out on any day">
            Nos
          </TableHead>
          <TableHead className="text-right">Running hrs</TableHead>
          <TableHead className="text-right">Idle hrs</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {plant.map((machine) => (
          <TableRow
            key={machine.name.toLowerCase()}
            title={[...machine.byDate.entries()]
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([date, day]) => `${dprShortDate(date)}: ${day.deployed} no., ${hours(day.runningHours)} h running, ${hours(day.idleHours)} h idle`)
              .join("\n")}
          >
            <TableCell className="truncate font-semibold">{machine.name}</TableCell>
            <TableCell className="text-right tabular-nums">{machine.deployed}</TableCell>
            <TableCell className="text-right font-extrabold tabular-nums">{hours(machine.runningHours)}</TableCell>
            <TableCell className="text-right tabular-nums">{hours(machine.idleHours)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/* ── One entry, read ────────────────────────────────────────────────────────────────────────── */

function SiteEntryDialog({
  entry,
  items,
  nodeInfo,
  decimalsFor,
  onClose,
}: {
  entry: DprSiteEntry | null;
  items: ReadonlyMap<string, DprBoqItem>;
  nodeInfo: NodeInfo;
  decimalsFor: (unit: string) => number;
  onClose: () => void;
}) {
  const groups = useMemo(() => {
    if (!entry) return [];
    const byItem = new Map<string, DprSiteEntry["lines"]>();
    for (const line of entry.lines) byItem.set(line.boqItemId, [...(byItem.get(line.boqItemId) ?? []), line]);
    const order = [...items.keys()];
    return [...byItem.entries()].sort(([a], [b]) => {
      const left = order.indexOf(a);
      const right = order.indexOf(b);
      return (left < 0 ? Number.MAX_SAFE_INTEGER : left) - (right < 0 ? Number.MAX_SAFE_INTEGER : right);
    });
  }, [entry, items]);

  const history: Array<{ label: string; who?: string; when: unknown }> = entry
    ? [
        { label: "Submitted", who: entry.submittedByName, when: entry.submittedAt },
        { label: "Approved", who: entry.approvedByName, when: entry.approvedAt },
        { label: "Returned to the site", who: entry.returnedByName, when: entry.returnedAt },
        { label: "Reopened for the site", who: entry.reopenedByName, when: entry.reopenedAt },
        { label: "Pushed to the DPR", who: entry.pushedByName, when: entry.pushedAt },
      ].filter((step) => step.who || stampText(step.when))
    : [];

  return (
    <Dialog open={entry !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      {entry ? (
        <DialogContent size="lg" className="gap-4 overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {entry.scope} site entry · {dayLabel(entry.date)}
            </DialogTitle>
            <DialogDescription>
              {entry.preparedByName ? `Entered by ${entry.preparedByName}. ` : ""}
              {entry.lines.length} line{entry.lines.length === 1 ? "" : "s"}
              {headcountOf(entry) > 0 ? ` · ${headcountOf(entry)} on site` : ""}.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <DprSiteStatusBadge status={entry.status} />
            {entry.returnReason && (entry.status === "Returned" || entry.reopenedAt || entry.returnedAt) ? (
              <span className="text-xs text-amber-700">Last sent back: “{entry.returnReason}”</span>
            ) : null}
          </div>

          {groups.length === 0 ? (
            <p className="text-sm text-muted-foreground">No work lines on this day.</p>
          ) : (
            <div className="space-y-3">
              {groups.map(([boqItemId, lines]) => {
                const item = items.get(boqItemId);
                const unit = item?.unit ?? "";
                const decimals = decimalsFor(unit);
                const total = lines.reduce((sum, line) => sum + dprNumber(line.qty), 0);
                return (
                  <div key={boqItemId} className="overflow-hidden rounded-xl border border-border/60">
                    <div className="flex items-center gap-2 bg-muted/40 px-3 py-2 text-sm">
                      <DprSlNoPill slNo={item?.boqSlNo || item?.erpSlNo || "?"} seed={boqItemId} />
                      <span className="min-w-0 flex-1 truncate font-semibold" title={item?.description}>
                        {item?.description ?? "A BOQ line no longer in the register"}
                      </span>
                      <span className="shrink-0 text-xs font-semibold tabular-nums">
                        {formatQtyAt(total, decimals)} {unit}
                      </span>
                    </div>
                    <ul className="divide-y divide-border/60 text-sm">
                      {lines.map((line) => {
                        const info = line.nodeId ? nodeInfo.get(line.nodeId) : null;
                        return (
                          <li key={line.key} className="flex flex-wrap items-start gap-x-3 gap-y-0.5 px-3 py-2">
                            <span
                              className="min-w-0 flex-1 truncate"
                              style={{ paddingLeft: Math.max(0, (info?.depth ?? 1) - 1) * 14 }}
                              title={info?.label}
                            >
                              {line.nodeId ? (info?.label ?? "A sub-item no longer in the breakdown") : "On the item itself"}
                            </span>
                            <span className="shrink-0 font-semibold tabular-nums">
                              {formatQtyAt(dprNumber(line.qty), decimals)} {unit}
                            </span>
                            {line.remarks ? (
                              <span className="basis-full text-xs text-muted-foreground">{line.remarks}</span>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}

          {(entry.manpower ?? []).length > 0 ? (
            <div className="overflow-hidden rounded-xl border border-border/60">
              <div className="flex items-center gap-2 bg-muted/40 px-3 py-2 text-sm">
                <Users className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1 font-semibold">Manpower</span>
                <span className="shrink-0 text-xs font-semibold tabular-nums">{headcountOf(entry)} on site</span>
              </div>
              <ul className="divide-y divide-border/60 text-sm">
                {(entry.manpower ?? []).map((row, index) => (
                  <li key={`${row.id}-${index}`} className="flex items-center gap-3 px-3 py-2">
                    <span className="min-w-0 flex-1 truncate" title={row.trade}>
                      {row.trade}
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">{formatQtyAt(dprNumber(row.count), 0)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No manpower entered on this day.</p>
          )}

          {(entry.equipment ?? []).length > 0 ? (
            <div className="overflow-hidden rounded-xl border border-border/60">
              <div className="flex items-center gap-2 bg-muted/40 px-3 py-2 text-sm">
                <Truck className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1 font-semibold">Plant and equipment</span>
                <span className="shrink-0 text-xs font-semibold tabular-nums">{(entry.equipment ?? []).length} recorded</span>
              </div>
              <ul className="divide-y divide-border/60 text-sm">
                {(entry.equipment ?? []).map((row, index) => (
                  <li key={`${row.id}-${index}`} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2">
                    <span className="min-w-0 flex-1 truncate" title={row.name}>
                      {row.name}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {Math.max(1, dprNumber(row.deployed))} no.
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">
                      {formatQtyAt(dprNumber(row.runningHours), 2)} h running
                      {dprNumber(row.idleHours) > 0 ? ` · ${formatQtyAt(dprNumber(row.idleHours), 2)} h idle` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {entry.weather || dprNumber(entry.lostTimeHours) > 0 || entry.lostTimeReason || entry.hindrances ? (
            <dl className="grid grid-cols-1 gap-x-4 gap-y-1 rounded-xl border border-border/60 bg-muted/30 px-3 py-2 text-sm sm:grid-cols-[7rem_minmax(0,1fr)]">
              {entry.weather ? (
                <>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground sm:pt-0.5">Weather</dt>
                  <dd>{entry.weather}</dd>
                </>
              ) : null}
              {dprNumber(entry.lostTimeHours) > 0 || entry.lostTimeReason ? (
                <>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground sm:pt-0.5">Time lost</dt>
                  <dd>
                    {formatQtyAt(dprNumber(entry.lostTimeHours), 2)} h{entry.lostTimeReason ? ` — ${entry.lostTimeReason}` : ""}
                  </dd>
                </>
              ) : null}
              {entry.hindrances ? (
                <>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground sm:pt-0.5">Hindrances</dt>
                  <dd className="whitespace-pre-wrap">{entry.hindrances}</dd>
                </>
              ) : null}
            </dl>
          ) : null}

          {entry.remarks ? (
            <div className="rounded-xl border border-border/60 bg-muted/30 px-3 py-2 text-sm">
              <span className="block text-[11px] font-bold uppercase tracking-wide text-muted-foreground">The day&apos;s remark</span>
              {entry.remarks}
            </div>
          ) : null}

          {history.length > 0 ? (
            <div>
              <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-muted-foreground">History</span>
              <ul className="space-y-1 text-xs text-muted-foreground">
                {history.map((step) => (
                  <li key={step.label}>
                    <span className="font-semibold text-foreground">{step.label}</span>
                    {step.who ? ` by ${step.who}` : ""}
                    {stampText(step.when) ? ` · ${stampText(step.when)}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

/* ── Sending an entry back ──────────────────────────────────────────────────────────────────── */

function SendBackDialog({
  target,
  scope,
  batchDay,
  mainSubmitted,
  onClose,
  onConfirm,
}: {
  target: SendBack;
  scope: DprScope;
  batchDay: string;
  mainSubmitted: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<boolean>;
}) {
  const [reason, setReason] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const reopen = target?.mode === "reopen";

  const close = () => {
    if (isSaving) return;
    setReason("");
    setAttempted(false);
    onClose();
  };

  const submit = async () => {
    setAttempted(true);
    if (!reason.trim() || !target) return;
    setIsSaving(true);
    try {
      const done = await onConfirm(reason.trim());
      if (done) {
        setReason("");
        setAttempted(false);
        onClose();
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={target !== null} onOpenChange={(open) => (open ? undefined : close())}>
      {target ? (
        <DialogContent size="md" className="gap-4">
          <DialogHeader>
            <DialogTitle>{reopen ? "Reopen this pushed day for the site?" : "Return this day to the site?"}</DialogTitle>
            <DialogDescription>
              {target.entry.scope} · {dayLabel(target.entry.date)}. The site sees your reason, corrects the day and
              submits it again. Until then it is left out of the window&apos;s totals.
            </DialogDescription>
          </DialogHeader>
          {reopen && mainSubmitted ? (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
              The {scope} DPR sheet for {formatDisplayDate(batchDay)} is submitted and keeps the figures pushed before.
              Once the site resubmits, reopen the sheet in Record progress and push this window again.
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="site-send-back-reason">Reason</Label>
            <Textarea
              id="site-send-back-reason"
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={reopen ? "What needs correcting" : "What does not look right"}
            />
            {attempted && !reason.trim() ? (
              <p className="text-xs text-destructive">Give the site a reason.</p>
            ) : null}
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="ghost" onClick={close} disabled={isSaving}>
              Cancel
            </Button>
            <Button onClick={() => void submit()} disabled={isSaving}>
              {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {reopen ? "Reopen for the site" : "Return to the site"}
            </Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
