"use client";

/**
 * Site daily entry — where site staff enter each day's work (`project-management-dpr-site.ts`).
 *
 * Site employees log daily, at the lowest level of each item's tree — the executed quantity, the
 * day, and an optional remark — with the manpower on site by trade (the user, 2026-11-26) and the
 * rest of the site diary. Every sub-item above, and the item, roll their children's figures up by
 * share, however deep the tree goes.
 *
 * The items, their sub-items and their month targets are the site's own (Site targets: Items and
 * Projections, the user 2026-11-27: "this is for the site only"); an item with no sub-items is
 * entered on directly. Each figure is stored against the lowest item or sub-item it was typed on. Work on an item with nothing planned this month can still be entered (it is flagged,
 * never refused). One entry per scope per day: a draft the site can keep changing, then submitted
 * and locked — until someone with the Reopen action reopens it. Nothing goes to Head Office or onto
 * the DPR sheets.
 *
 * Items are picked onto the day, not all opened. When more are added, the items already on the
 * table fold down to their own row and the new ones open (the user, 2026-11-26: "it should collapse
 * old item once new item is get added, and keep buttons too"); each item has its own fold button,
 * a click anywhere else on the item's row does the same (the user: "clicking on the item will
 * expand and collapse"), and Expand all / Collapse all sits above the table. A check message about
 * a folded line opens it.
 *
 * The layout — the command header and its 14 days, the figures, the work card, the three compact
 * cards and the status bar — is in `sheet-parts.tsx`, shared with Record progress, which the user
 * asked to read like this page (2026-11-27).
 *
 * Everything comes in as props and every write goes out through a callback, so the view renders
 * the same from fabricated data as from the register; `dpr/site/page.tsx` resolves the project,
 * the permissions and the URL, and does the writes.
 */

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { nanoid } from "nanoid";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Copy,
  Inbox,
  ListChecks,
  ListPlus,
  Loader2,
  LockOpen,
  RotateCcw,
  Send,
  Split,
  Trash2,
  X,
} from "lucide-react";
import {
  DPR_SCOPES,
  addDays,
  dprNumber,
  parseIsoDate,
  type DprEquipmentLine,
  type DprManpowerLine,
  type DprScope,
} from "@/lib/project-management-dpr";
import { dprCalendar, dprShortDate, dprSiteProjectionsOn, indexDprActuals } from "@/lib/project-management-dpr-plan";
import { dprColumnsShown } from "@/lib/project-management-dpr-columns";
import {
  checkDprSiteEntry,
  dprMonthOf,
  dprMonthRange,
  dprSiteEntryEditable,
  dprSiteLineKey,
  dprSiteQtyDecimals,
  formatDprMonth,
  indexDprSiteProgress,
  type DprSiteEntry,
  type DprSiteEntryRow,
  type DprSiteLeafInfo,
  type DprSiteLine,
  type DprSiteManpowerRow,
  type DprSiteProgressIndex,
  type DprSiteStatus,
} from "@/lib/project-management-dpr-site";
import {
  buildDprSiteDayItems,
  dprSiteBefore,
  dprSiteItemLabel,
  rollUpDprSiteChange,
  rollUpDprSiteFigures,
  type DprSiteDayItem,
  type DprSiteDayLeaf,
} from "@/lib/project-management-dpr-site-items";
import type { DprBoqItem } from "@/components/project-management/dpr/use-dpr-data";
import type { DprSiteRegister } from "@/components/project-management/dpr/use-dpr-site-register";
import type { DprSiteDataState } from "@/components/project-management/dpr/use-dpr-site-data";
import type { DprSiteEntrySaveRequest } from "@/components/project-management/dpr/use-dpr-site-actions";
import {
  DPR_TABS,
  DprMessages,
  DprPageShell,
  dprHref,
  formatDisplayDate,
  formatQtyAt,
  formatQtyFixed,
  todayIso,
} from "@/components/project-management/dpr/dpr-shell";
import {
  DprGradientChip,
  DprReportCallout,
  DprSlNoPill,
  dprSlNoColumnWidth,
} from "@/components/project-management/dpr/reports-parts";
import {
  DPR_PIN_CELL,
  DPR_PIN_COL,
  DPR_PIN_HEAD,
  DPR_PIN_TABLE,
  DPR_PIN_TINT,
  DPR_PIN_TINT_SOFT,
  DprBoqTag,
  DprCompactDiaryCard,
  DprCompactManpowerCard,
  DprCompactPlantCard,
  DprDayHeader,
  DprDayStrip,
  DprFoldAllButton,
  DprKpiBar,
  DprKpiCard,
  DprRowFilter,
  DprStatusBar,
  DprWorkCard,
  dprIsRowOwnClick,
  dprWholeHeadcount,
  type DprStripDay,
} from "@/components/project-management/dpr/sheet-parts";
import { DprBoqLinePickerDialog } from "@/components/project-management/dpr/boq-line-picker-dialog";
import {
  DPR_SITE_PATHS,
  DPR_SITE_STATUS_TEXT,
} from "@/components/project-management/dpr/site-shared";
import { InfoTip } from "@/components/shared/info-tip";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

/* ── Props ──────────────────────────────────────────────────────────────────────────────────── */

export interface DprSiteEntryViewProps {
  /** The site's register (`useDprSiteRegister`); only these parts are read. */
  data: Pick<
    DprSiteRegister,
    | "boqItems"
    | "boqLines"
    | "siteTree"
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
  site: Pick<DprSiteDataState, "entries" | "isLoading" | "loadError">;
  mappingId: string;
  /** The day open: its scope and date. The page keeps them in the URL. */
  scope: DprScope;
  date: string;
  /** A new scope or day was picked. */
  onSheetChange: (next: { scope?: DprScope; date?: string }) => void;
  /** Site Progress › Record: may enter and submit the day. */
  canRecord: boolean;
  /** Site Progress › Reopen: may reopen a submitted day, and enter a day past the backdating limit. */
  canReopen: boolean;
  /** Site Progress › Break Down: shows the way to Site targets › Items, where sub-items are added. */
  canBreakDown: boolean;
  /** Write the day; resolve true once written (the page reloads the site records), false if not. */
  onSave: (request: DprSiteEntrySaveRequest) => Promise<boolean>;
  /** Discard a draft; resolve true once deleted. */
  onDiscard: (entry: DprSiteEntry) => Promise<boolean>;
  /** Reopen a submitted day (the Reopen action); resolve true once it is a draft again. */
  onReopen?: (entry: DprSiteEntry) => Promise<boolean>;
  /** Back to the site's log (or the entry this was opened from), under the headline band. */
  onBack?: () => void;
  backLabel?: string;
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

interface Messages {
  errors: string[];
  warnings: string[];
}

/** A typed figure as a number; blank or not a number reads as 0 for the roll-ups. */
const typedQty = (text: string | undefined): number => {
  const value = Number(String(text ?? "").replace(/,/g, "").trim());
  return Number.isFinite(value) ? value : 0;
};

/** The main items with lines entered on a day: they open on the table; the rest are picked by hand. */
const seedPicked = (entry: DprSiteEntry | null, rootOf: (id: string) => string): string[] => [
  ...new Set((entry?.lines ?? []).map((line) => rootOf(line.boqItemId)).filter(Boolean)),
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

/** When the entry was acted on: a Firestore timestamp, or nothing readable. */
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

/** A day on the 14-day strip: its entry's status, or no entry on a working day (missing) or a day off. */
type DayState = DprSiteStatus | "Missing" | "Off";

/** The strip's dot per day — each day also says its status in words, on hover and to a screen reader. */
const DAY_DOT: Record<DayState, string> = {
  Submitted: "bg-emerald-500",
  Draft: "bg-amber-400",
  Missing: "bg-rose-400",
  Off: "bg-slate-300",
};
const DAY_LEGEND: ReadonlyArray<{ dot: string; label: string }> = [
  { dot: DAY_DOT.Submitted, label: "Submitted" },
  { dot: DAY_DOT.Draft, label: "Draft" },
  { dot: DAY_DOT.Missing, label: "Missing" },
];

/** The header's pill: where the day stands. */
const DAY_PILL: Record<DprSiteStatus, { text: string; className: string }> = {
  Draft: { text: "Draft · not submitted", className: "bg-amber-100 text-amber-800" },
  Submitted: { text: "Submitted", className: "bg-emerald-100 text-emerald-800" },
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
  canReopen,
  canBreakDown,
  onSave,
  onDiscard,
  onReopen,
  onBack,
  backLabel = "All site entries",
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
  const isLoading = data.isLoading || site.isLoading;

  /** The last fourteen days for the scope, oldest first, each with its entry's status. */
  const recentDays = useMemo((): DprStripDay[] => {
    const byDate = new Map(
      site.entries.filter((candidate) => candidate.scope === scope).map((candidate) => [candidate.date, candidate]),
    );
    return Array.from({ length: 14 }, (_, index) => {
      const day = addDays(today, index - 13);
      const dayEntry = byDate.get(day) ?? null;
      const working = calendar.isWorkingDay(day);
      const state: DayState = dayEntry ? dayEntry.status : working ? "Missing" : "Off";
      const statusText = dayEntry ? DPR_SITE_STATUS_TEXT[dayEntry.status] : working ? "No entry" : "Not a working day";
      return { day, dot: DAY_DOT[state], statusText };
    });
  }, [site.entries, scope, today, calendar]);

  /** The day's standing, as the header's pill says it. */
  const statusPill = entry
    ? DAY_PILL[entry.status]
    : { text: "Not entered yet", className: "bg-muted text-muted-foreground" };
  const targetsHref = dprHref(DPR_SITE_PATHS.targets, mappingId, { view: "items", scope });

  return (
    <DprPageShell>
      {/* ── A compact command header (the user's mock-up, 2026-11-26; shared with Record progress in
          `sheet-parts.tsx`): back, the project and the day's standing; scope and day; the way to the
          breakdown — the last 14 days under it. ──────────────────────────────────────── */}
      <DprDayHeader
        onBack={onBack}
        mappingId={mappingId}
        icon={tab.icon}
        backLabel={backLabel}
        projectName={data.projectName}
        pill={statusPill}
        title={tab.label}
        scope={scope}
        onScope={(next) => onSheetChange({ scope: next })}
        date={date}
        onDate={(next) => onSheetChange({ date: next })}
        max={today}
        dateId="site-entry-date"
        previous={validDate ? addDays(date, -1) : null}
        next={validDate && date < today ? addDays(date, 1) : null}
        jump={{ label: "Today", date: today }}
        badges={
          <>
            {canBreakDown ? (
              <Button asChild variant="outline" size="sm" className="h-8 rounded-lg px-3 text-xs font-semibold">
                <Link href={targetsHref}>
                  <Split className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  <span className="sm:hidden">Items</span>
                  <span className="hidden sm:inline">Items &amp; sub-items</span>
                </Link>
              </Button>
            ) : null}
          </>
        }
      >
        <DprDayStrip days={recentDays} selected={date} onSelect={(day) => onSheetChange({ date: day })} legend={DAY_LEGEND} />
      </DprDayHeader>

      {data.loadError || site.loadError ? (
        <Card className="border-destructive/40">
          <CardContent className="p-4 text-sm text-destructive">{site.loadError || data.loadError}</CardContent>
        </Card>
      ) : null}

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
          canReopen={canReopen}
          canBreakDown={canBreakDown}
          onSave={onSave}
          onDiscard={onDiscard}
          onReopen={onReopen}
          today={today}
        />
      )}
    </DprPageShell>
  );
}

/* ── The form: the day's figures, keyed by what it was seeded from ──────────────────────────── */

interface ItemCardModel {
  /** The main item, its tree, and what is planned and done this month at every level. */
  day: DprSiteDayItem<DprBoqItem>;
  /** Nothing projected under it this month: entered as unplanned work. */
  unplanned: boolean;
}

interface LeafModel {
  leaf: DprSiteDayLeaf;
  /** The main item it belongs to. */
  rootId: string;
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
  canReopen,
  canBreakDown,
  onSave,
  onDiscard,
  onReopen,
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
  canReopen: boolean;
  canBreakDown: boolean;
  onSave: (request: DprSiteEntrySaveRequest) => Promise<boolean>;
  onDiscard: (entry: DprSiteEntry) => Promise<boolean>;
  onReopen?: (entry: DprSiteEntry) => Promise<boolean>;
  today: string;
}) {
  /** The main item at the top of a line's branch (the line itself for an item without sub-items). */
  const rootOf = (id: string): string => data.siteTree.nodes.get(id)?.boqItemId ?? id.split("~")[0];
  const [rows, setRows] = useState<RowsState>(() => seedRows(entry));
  const [remarks, setRemarks] = useState(() => entry?.remarks ?? "");
  /** Who was on site, by trade. */
  const [crew, setCrew] = useState<CrewRow[]>(() => seedCrew(entry));
  /** Plant on site and its hours, and the rest of the diary — as the DPR sheet keeps them. */
  const [plant, setPlant] = useState<PlantRow[]>(() => seedPlant(entry));
  const [diary, setDiary] = useState<DiaryText>(() => seedDiary(entry));
  /**
   * The items on the table: those already entered on this day, then those picked from the
   * month's targets or added as unplanned work. The rest of the month's targets stay closed
   * (the user, 2026-11-26: "select item from the target sheet, all the item should not open").
   */
  const [pickedIds, setPickedIds] = useState<string[]>(() => seedPicked(entry, rootOf));
  /**
   * Items folded down to their own row: those already on the table when more were added, or folded
   * by hand. Only an item with a breakdown has rows to fold; figures typed under it are kept.
   */
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(() => new Set());
  /** An item just added: the table brings it into view once it is drawn. */
  const scrollToItem = useRef<string | null>(null);
  /** The work table's filter: items whose SL No, description or a sub-item matches. */
  const [rowFilter, setRowFilter] = useState("");
  const [messages, setMessages] = useState<Messages | null>(null);
  /** Set once warnings have been shown: the next Submit goes through ("Submit anyway"). */
  const [confirming, setConfirming] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  /** Which picker is open: the month's targets, or items with nothing planned this month. */
  const [pickerMode, setPickerMode] = useState<"targets" | "unplanned" | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [isReopening, setIsReopening] = useState(false);
  const messagesRef = useRef<HTMLDivElement>(null);

  // Site figures: 2 decimals in every unit, so parts of a unit show (0.7 Nos, not 1).
  const decimalsFor = dprSiteQtyDecimals;
  const future = validDate && date > today;
  const editableStatus = dprSiteEntryEditable(entry);
  const editable = canRecord && editableStatus && validDate && !future;
  const status = entry?.status ?? null;

  /** Counted site progress, leaving this day's own entry out — "done" means on the other days. */
  const progress: DprSiteProgressIndex = useMemo(
    () => indexDprSiteProgress(site.entries, { excludeEntryId: entry?.id }),
    [site.entries, entry?.id],
  );
  /** The main items, by id. */
  const itemById = useMemo(() => new Map(data.boqLines.map((item) => [item.id, item])), [data.boqLines]);

  /** Every main item of the scope with its tree: what is planned and done this month at every level. */
  const dayItems = useMemo(
    () => buildDprSiteDayItems({ items: data.boqLines, breakdown: data.siteTree, plan: data.plan, range: monthRange, scope, progress }),
    [data.boqLines, data.siteTree, data.plan, monthRange, scope, progress],
  );
  const dayItemById = useMemo(() => new Map(dayItems.map((day) => [day.item.id, day])), [dayItems]);
  /** Site progress plans its items (Settings › Site progress). Off: no targets, every item is open to enter. */
  const projectionsOn = dprSiteProjectionsOn(data.settings);
  /**
   * The month's targets: items with anything projected on them or under them — what "Select items"
   * offers. With no projections, every item of the scope (none is "unplanned").
   */
  const allTargets = useMemo(
    () => (projectionsOn ? dayItems.filter((day) => day.target > 0) : dayItems),
    [dayItems, projectionsOn],
  );
  const targetById = useMemo(() => new Map(allTargets.map((day) => [day.item.id, day])), [allTargets]);

  /** The items on the table: picked targets in register order, then unplanned work as added. */
  const cards = useMemo<ItemCardModel[]>(() => {
    const picked = new Set(pickedIds);
    const list: ItemCardModel[] = allTargets.filter((day) => picked.has(day.item.id)).map((day) => ({ day, unplanned: false }));
    const shown = new Set(list.map((card) => card.day.item.id));
    for (const id of pickedIds) {
      if (shown.has(id)) continue;
      const day = dayItemById.get(id);
      if (!day) continue;
      shown.add(id);
      list.push({ day, unplanned: true });
    }
    return list;
  }, [allTargets, dayItemById, pickedIds]);

  /** Every place a figure can be typed, by line key, with what the checks need to know about it. */
  const leafByKey = useMemo(() => {
    const map = new Map<string, LeafModel>();
    for (const card of cards) {
      for (const leaf of card.day.leaves) {
        map.set(leaf.key, {
          leaf,
          rootId: card.day.item.id,
          info: {
            label: dprSiteItemLabel(leaf.node),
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
   * Today's typed figures rolled up the tree, each in its own unit — where all sub-items are needed,
   * the units today completes on top of the days before it.
   */
  const todayRolled = useMemo(() => {
    const before = dprSiteBefore(validDate ? date : "");
    return rollUpDprSiteChange(
      data.siteTree,
      (id) => progress.line(id, before),
      (id) => typedQty(rows[id]?.qty),
    );
  }, [data.siteTree, rows, progress, date, validDate]);

  /**
   * Everything counted up to the day — from the start, any month — with today's typed figures, rolled
   * up every level: done to date against the scope.
   */
  const toDateRolled = useMemo(() => {
    const upTo = { startDate: "", endDate: validDate ? date : "9999-12-31" };
    return rollUpDprSiteFigures(data.siteTree, (id) => progress.line(id, upTo) + typedQty(rows[id]?.qty));
  }, [data.siteTree, rows, progress, date, validDate]);
  /** A line's scope: the item's quantity (1 unit where none is given), a sub-item's share of it. */
  const scopeOf = (id: string): WorkScope => {
    const node = data.siteTree.nodes.get(id);
    const root = node ? (data.siteTree.nodes.get(node.boqItemId) ?? node) : null;
    const given = (itemById.get(root?.id ?? "")?.boqQty ?? 0) > 0;
    return { qty: node?.qty ?? 0, given };
  };
  /** The columns shown: Settings › Columns, less the projections' where Site progress has none. */
  const workColumns = useMemo(() => {
    const shown = dprColumnsShown(data.settings.hiddenColumns, "site-entry");
    return WORK_COLUMNS.filter((column) => shown(column) && (projectionsOn || (column !== "target" && column !== "monthBalance")));
  }, [data.settings.hiddenColumns, projectionsOn]);

  /**
   * Lines on the stored entry that are no longer a place to type — a sub-item given sub-items of its
   * own since, or one deleted. Shown so their figure can be cleared.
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
    setPickedIds(seedPicked(entry, rootOf));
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
      if (named.some((text) => text.startsWith(`${info.label}:`))) open.add(rootOf(leaf.key));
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
      canRecordAnyDate: canReopen,
      projections: projectionsOn,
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
        ? { boqItemId: known.leaf.key, nodeId: "" }
        : orphanMeta.get(key);
      if (!meta) continue;
      lines.push({ key, boqItemId: meta.boqItemId, nodeId: meta.nodeId, qty: qtyText === "" ? 0 : typedQty(qtyText), remarks: remark });
    }

    // Rows with a trade and a whole headcount above zero; an untouched row is simply left out.
    const manpower: DprManpowerLine[] = [];
    for (const row of crew) {
      const count = dprWholeHeadcount(row.count);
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

  // The site's own counted days, as the register's sheets — one line per item, rolled up from its
  // sub-items: what is done on each item to date.
  const doneByItem = useMemo(() => indexDprActuals(data.entries), [data.entries]);
  /** The month's target items not on the table yet. */
  const targetPickable = useMemo(
    () => allTargets.filter((day) => !pickedIds.includes(day.item.id)).map((day) => day.item),
    [allTargets, pickedIds],
  );
  /** Items with nothing projected this month, for work done on them anyway. */
  const unplannedPickable = useMemo(
    () =>
      data.boqLines.filter(
        (item) => item.scope === scope && !targetById.has(item.id) && !pickedIds.includes(item.id),
      ),
    [data.boqLines, scope, targetById, pickedIds],
  );
  /** The scope's latest earlier day with items entered, in any status: a crew usually carries on. */
  const previousItems = useMemo(() => {
    const earlier = site.entries
      .filter((candidate) => candidate.scope === scope && candidate.date < date && (candidate.lines ?? []).length > 0)
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!earlier) return null;
    const ids = [...new Set(earlier.lines.map((line) => rootOf(line.boqItemId)))].filter(
      (id) => itemById.has(id) && !pickedIds.includes(id),
    );
    return ids.length > 0 ? { date: earlier.date, ids } : null;
    // rootOf reads the breakdown, which comes with itemById.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site.entries, scope, date, itemById, pickedIds, data.siteTree]);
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
    setRows((previous) => Object.fromEntries(Object.entries(previous).filter(([key]) => rootOf(key) !== boqItemId)));
  };
  const toggleItem = (boqItemId: string) =>
    setCollapsedIds((previous) => {
      const next = new Set(previous);
      if (next.has(boqItemId)) next.delete(boqItemId);
      else next.add(boqItemId);
      return next;
    });
  /** Items with sub-items: the ones with rows to fold. */
  const foldableIds = cards.filter((card) => card.day.nodes.length > 0).map((card) => card.day.item.id);
  const anyFolded = foldableIds.some((id) => collapsedIds.has(id));
  const shownTargets = cards.filter((card) => targetById.has(card.day.item.id)).length;

  // An item just added comes into view: it may sit between others, in register order.
  useEffect(() => {
    const id = scrollToItem.current;
    if (!id) return;
    scrollToItem.current = null;
    document.getElementById(`site-item-${id}`)?.scrollIntoView({ block: "center" });
  }, [cards]);

  /* ── Render ───────────────────────────────────────────────────────────────────────────────── */

  const qty = (value: number, unit: string) => formatQtyFixed(value, decimalsFor(unit));
  const monthText = formatDprMonth(month);
  const targetsHref = dprHref(DPR_SITE_PATHS.targets, mappingId, { view: "items", scope });

  // Only what the header's status pill and the bottom bar cannot say: no Record action, a day not
  // come, a submitted day reopened (and by whom).
  const callout = !canRecord ? (
    <DprReportCallout tone="warning" title="Read only">
      You can see the site&apos;s entries but not enter them. Ask for the Record action on Site Progress.
    </DprReportCallout>
  ) : future ? (
    <DprReportCallout tone="info" title="This day has not come yet">
      Work is entered on the day it is done, or after.
    </DprReportCallout>
  ) : status === "Draft" && entry?.reopenedByName ? (
    <DprReportCallout tone="info" title={`Reopened by ${entry.reopenedByName}`}>
      {byWhen(undefined, entry.reopenedAt) ? `(${byWhen(undefined, entry.reopenedAt)}) ` : ""}
      Correct the figures and submit the day again.
    </DprReportCallout>
  ) : null;

  /* ── The four figures over the day ─────────────────────────────────────────────────────── */

  // The month so far: days the scope has an entry on, against its working days up to today.
  const workingDays = dprCalendar(data.settings);
  const monthEnd = monthRange.endDate < today ? monthRange.endDate : today;
  const workingSoFar = monthRange.startDate <= monthEnd ? workingDays.workingDays(monthRange.startDate, monthEnd).length : 0;
  const daysLogged = new Set(
    site.entries
      .filter((candidate) => candidate.scope === scope && candidate.date >= monthRange.startDate && candidate.date <= monthEnd)
      .map((candidate) => candidate.date),
  ).size;
  /** The lowest sub-items the month's targets are entered on, and the items that have them. */
  const subActivities = allTargets.reduce((sum, day) => sum + (day.nodes.length > 0 ? day.leaves.length : 0), 0);
  const brokenDown = allTargets.filter((day) => day.nodes.length > 0).length;
  /**
   * The month so far, today's typed figures included: each target item's done over its target
   * (capped at all of it), averaged over the items — they are in different units, so never added.
   */
  const monthPct = (() => {
    if (allTargets.length === 0) return null;
    const share = allTargets.reduce((sum, day) => {
      const onTable = cards.some((card) => card.day.item.id === day.item.id);
      const typedToday = onTable ? (todayRolled.get(day.item.id) ?? 0) : 0;
      return sum + Math.min(1, Math.max(0, (day.done.get(day.item.id) ?? 0) + typedToday) / day.target);
    }, 0);
    return (share / allTargets.length) * 100;
  })();
  /**
   * With no projections: each item's done to date over its scope (capped at all of it), averaged over
   * the scope's items — they are in different units, so never added.
   */
  const scopePct = (() => {
    if (dayItems.length === 0) return null;
    const share = dayItems.reduce((sum, day) => {
      const whole = scopeOf(day.item.id).qty;
      return sum + (whole > 0 ? Math.min(1, Math.max(0, toDateRolled.get(day.item.id) ?? 0) / whole) : 0);
    }, 0);
    return (share / dayItems.length) * 100;
  })();
  const leafTotal = cards.reduce((sum, card) => sum + card.day.leaves.length, 0);
  const leafEntered = cards.reduce(
    (sum, card) => sum + card.day.leaves.filter((leaf) => (rows[leaf.key]?.qty ?? "").trim() !== "").length,
    0,
  );

  /** The bottom bar's line: where the day stands. */
  const statusLine = !canRecord
    ? "Read only — you can see this day but not enter it."
    : future
      ? "This day has not come yet."
      : status === "Submitted"
        ? `Submitted${entry?.submittedByName ? ` by ${entry.submittedByName}` : ""} — locked.${
            canReopen && onReopen ? "" : " Someone with Reopen on Site progress can reopen it."
          }`
        : status === "Draft"
          ? "Saved as draft."
          : "Not entered yet.";
  return (
    <>
      {callout}

      {/* ── The month, the day and the sheet's pool, at a glance ─────────────────────────────── */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border/60 bg-border/60 shadow-sm lg:grid-cols-4">
        <DprKpiCard
          label={projectionsOn ? `${dprMonthShort(month)} projection` : `${scope} items`}
          value={`${allTargets.length} item${allTargets.length === 1 ? "" : "s"}`}
          detail={
            subActivities > 0
              ? `${subActivities} sub-item${subActivities === 1 ? "" : "s"} to enter on, under ${brokenDown} item${brokenDown === 1 ? "" : "s"}`
              : allTargets.length === 0
                ? projectionsOn
                  ? `Nothing planned for ${scope}`
                  : `No ${scope} items yet`
                : "Entered on the items themselves"
          }
        />
        {projectionsOn ? (
          <DprKpiCard
            label={`Site done (${dprMonthShort(month)})`}
            value={monthPct === null ? "—" : `${formatQtyAt(monthPct, 1)}%`}
            valueClassName="text-emerald-700 dark:text-emerald-300"
            info="Each target item's progress this month — submitted days plus what is typed today — against its target, averaged over the items. Items are in different units, so their quantities are never added."
          >
            {monthPct !== null ? <DprKpiBar pct={monthPct} /> : null}
          </DprKpiCard>
        ) : (
          <DprKpiCard
            label="Done to date"
            value={scopePct === null ? "—" : `${formatQtyAt(scopePct, 1)}%`}
            valueClassName="text-emerald-700 dark:text-emerald-300"
            info="Each item's work to date — every submitted day plus what is typed today — against its scope, averaged over the scope's items. Items are in different units, so their quantities are never added."
          >
            {scopePct !== null ? <DprKpiBar pct={scopePct} /> : null}
          </DprKpiCard>
        )}
        <DprKpiCard
          label="Today's lines entered"
          value={`${leafEntered} / ${leafTotal}`}
          valueClassName="text-indigo-700 dark:text-indigo-300"
          detail={leafTotal === 0 ? "Select the items worked on" : "Items roll up from their sub-items"}
        />
        <DprKpiCard
          label={`Days logged (${dprMonthShort(month)})`}
          value={`${daysLogged} / ${workingSoFar}`}
          detail={`${scope} days entered against the month's working days so far`}
        />
      </div>

      {/* ── The month's work, item by item ─────────────────────────────────────────────────── */}
      <DprWorkCard
        title={`Work done — ${monthText} breakdown`}
        info={
              <InfoTip label="About the work done">
                {projectionsOn
                  ? "The month's targets come from the site's own projections (Site targets). "
                  : "Site progress has no projections on this project (Settings › Site progress), so every item can be entered on and nothing is measured against a plan. "}
                Enter today&apos;s quantity on each
                line worked — the lowest sub-item of an item, or the item itself where it has none. Every sub-item above
                and the item add their lines up by share. Scope is the item&apos;s whole quantity (a sub-item&apos;s share of it); Done
                to date is everything submitted up to this day, today included, and Scope balance what is left of it.
                {projectionsOn ? " Target is what the projections plan for it this month, and Month balance what is left of it." : ""} Prev
                done is what was submitted on other days this month. Columns can be hidden in Settings › Columns. Leave a line blank if nothing was done on it. When you add items, the
                ones already on the day fold down to their own row; the arrow beside an item opens or folds it, and Expand
                all opens them all. Figures under a folded item are kept.
              </InfoTip>
        }
        subtitle={
          <>
              Enter today&apos;s executed quantity on the lowest sub-items. Everything above them adds up by itself.
              {projectionsOn && allTargets.length > 0 ? ` ${shownTargets} of ${allTargets.length} target items on this day.` : ""}
          </>
        }
        toolbar={
          <>
            {cards.length > 0 ? (
              <DprRowFilter
                value={rowFilter}
                onChange={setRowFilter}
                ariaLabel="Filter items or sub-items"
                placeholder="Filter item or sub-item…"
              />
            ) : null}
            {cards.length > 1 && foldableIds.length > 0 ? (
              <DprFoldAllButton
                anyFolded={anyFolded}
                onClick={() => setCollapsedIds(anyFolded ? new Set() : new Set(foldableIds))}
              />
            ) : null}
            {editable && cards.length > 0 && previousItems ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 rounded-lg px-2.5 text-xs font-semibold"
                onClick={() => pickItems(previousItems.ids)}
                title={`Add the ${previousItems.ids.length} item${previousItems.ids.length === 1 ? "" : "s"} entered on ${formatDisplayDate(previousItems.date)} that are not on this day yet`}
              >
                <Copy className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Same items as {dprShortDate(previousItems.date)}
              </Button>
            ) : null}
            {editable && cards.length > 0 && targetPickable.length > 0 ? (
              <Button
                type="button"
                size="sm"
                className="h-8 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-700"
                onClick={() => setPickerMode("targets")}
              >
                <ListChecks className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Select items
              </Button>
            ) : null}
            {editable && projectionsOn ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 rounded-lg border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                onClick={() => setPickerMode("unplanned")}
                title={`An item with nothing projected for ${monthText}: entered on the item itself, flagged as unplanned`}
              >
                <ListPlus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Add unplanned item
              </Button>
            ) : null}
          </>
        }
      >

        {cards.length === 0 ? (
          allTargets.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <DprGradientChip icon={Inbox} colours={["#c7d2fe", "#4f46e5"]} className="h-12 w-12 rounded-2xl" iconClassName="h-6 w-6" />
              <b className="text-sm">{projectionsOn ? `Nothing is planned for ${scope} in ${monthText}` : `No ${scope} items yet`}</b>
              <span className="max-w-md text-xs text-muted-foreground">
                {projectionsOn
                  ? "Targets come from the site's own projections in Site targets. Work done on an item anyway can still be entered — Add unplanned item."
                  : "Add the site's items in Site targets › Items, then enter the day's work on them here."}
              </span>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <DprGradientChip icon={ListChecks} colours={["#c7d2fe", "#4f46e5"]} className="h-12 w-12 rounded-2xl" iconClassName="h-6 w-6" />
              <b className="text-sm">{editable ? "Select the items worked on today" : "No items were entered on this day"}</b>
              <span className="max-w-md text-xs text-muted-foreground">
                {allTargets.length} {scope} item{allTargets.length === 1 ? " is" : "s are"} {projectionsOn ? `projected for ${monthText}` : "on the site's list"}.
                {editable ? " Pick the ones worked on today — only those open here, with their breakdown." : ""}
              </span>
              {editable ? (
                <div className="mt-1 flex flex-wrap justify-center gap-2">
                  <Button
                    type="button"
                    className="rounded-lg bg-indigo-600 font-semibold text-white hover:bg-indigo-700"
                    onClick={() => setPickerMode("targets")}
                  >
                    <ListChecks className="mr-2 h-4 w-4" aria-hidden="true" />
                    Select items
                  </Button>
                  {previousItems ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="rounded-lg font-semibold"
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
            todayRolled={todayRolled}
            toDateRolled={toDateRolled}
            scopeOf={scopeOf}
            columns={workColumns}
            qty={qty}
            itemsHref={canBreakDown ? targetsHref : null}
            onEditRow={editRow}
            onRemoveItem={editable ? removeItem : null}
            collapsedIds={collapsedIds}
            onToggleItem={toggleItem}
            filter={rowFilter}
            monthShort={dprMonthShort(month)}
            todayLabel={validDate ? dprShortDate(date) : "today"}
          />
        )}

        {orphanKeys.length > 0 ? (
          <div className="border-t border-amber-200 bg-amber-50 p-3 sm:p-4">
            <div className="mb-2 flex items-center gap-1.5 text-sm font-bold text-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              No longer in the month&apos;s breakdown
            </div>
            <p className="mb-2 text-xs text-amber-900">
              The breakdown changed after these were entered. Clear them, and enter the work on the lines that replaced them.
            </p>
            <div className="space-y-1.5">
              {orphanKeys.map((key) => {
                const meta = orphanMeta.get(key)!;
                const item = data.boqItems.find((candidate) => candidate.id === meta.boqItemId);
                return (
                  <div key={key} className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl bg-card px-3 py-2 text-sm">
                    <span className="min-w-0 flex-1 truncate font-semibold">
                      {item ? `${item.boqSlNo || item.erpSlNo || "Item"} · ${item.description}` : "An item no longer in the site's list"}
                    </span>
                    <span className="shrink-0 font-extrabold tabular-nums">
                      {rows[key]?.qty.trim() || "—"} {item?.unit ?? ""}
                    </span>
                    {editable ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="shrink-0 rounded-lg font-semibold"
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
      </DprWorkCard>

      {/* ── Manpower, plant, and the weather and diary: three compact cards ─────────────────── */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
        <DprCompactManpowerCard
          rows={crew}
          editable={editable}
          trades={data.settings.trades}
          info="Who was on site today, by trade, and how many of each — a whole number above zero. A day with work entered needs its manpower before it can be submitted."
          emptyText={{ editable: "Add each trade on site today.", readOnly: "No manpower was entered for this day." }}
          onEdit={editCrew}
          onAdd={addCrewRow}
          onRemove={removeCrewRow}
          copyFrom={editable && crewEmpty && previousCrew ? { date: previousCrew.date, onCopy: copyPreviousCrew } : null}
        />
        <DprCompactPlantCard
          rows={plant}
          editable={editable}
          equipmentTypes={data.settings.equipmentTypes}
          info="What was on site and how long it worked: units deployed (blank counts as one), running and idle hours — together no more than 24 a day for each unit."
          emptyText={{ editable: "Add each machine used today.", readOnly: "No plant was entered for this day." }}
          onEdit={editPlant}
          onAdd={addPlantRow}
          onRemove={removePlantRow}
          copyFrom={editable && plantEmpty && previousPlant ? { date: previousPlant.date, onCopy: copyPreviousPlant } : null}
        />
        <DprCompactDiaryCard
          value={{ ...diary, remarks }}
          editable={editable}
          weatherOptions={data.settings.weatherOptions}
          maxLostHours={data.settings.shiftHours}
          idPrefix="site-diary"
          info={`The day's site diary. Weather is optional — press the chosen one again to clear it. Time lost above zero needs a reason, up to the ${data.settings.shiftHours}-hour shift. A day with no work needs a remark, a hindrance or time lost before it can be submitted.`}
          remarksPlaceholder="General remarks for the day…"
          onChange={({ remarks: nextRemarks, ...patch }) => {
            if (nextRemarks !== undefined) {
              setConfirming(false);
              setRemarks(nextRemarks);
            }
            if (Object.keys(patch).length > 0) editDiary(patch);
          }}
        />
      </div>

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
      <DprStatusBar
        status={
          <>
            {statusLine}
          </>
        }
        dirty={editable && dirty}
      >
        {editable ? (
          <>
            {dirty ? (
              <Button variant="outline" className="h-9 rounded-lg text-xs font-semibold" disabled={isSaving} onClick={discardChanges}>
                {/* Short words on a phone, so the bar's buttons share one row. */}
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                <span className="sm:hidden">Undo</span>
                <span className="hidden sm:inline">Undo changes</span>
              </Button>
            ) : null}
            {status === "Draft" && entry ? (
              <Button
                variant="outline"
                className="h-9 rounded-lg text-xs font-semibold text-rose-700"
                disabled={isSaving}
                onClick={() => setDiscardOpen(true)}
              >
                <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                <span className="sm:hidden">Discard</span>
                <span className="hidden sm:inline">Discard draft</span>
              </Button>
            ) : null}
            <Button
              variant="outline"
              className="h-9 rounded-lg border-slate-300 text-xs font-semibold"
              disabled={isSaving}
              onClick={() => void handleSave("Draft")}
            >
              Save draft
            </Button>
            <Button
              className="h-9 rounded-lg bg-indigo-600 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700"
              disabled={isSaving}
              onClick={() => void handleSave("Submitted")}
            >
              {isSaving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Send className="mr-1.5 h-3.5 w-3.5" />}
              {confirming ? (
                "Submit anyway"
              ) : (
                <>
                  <span className="sm:hidden">Submit</span>
                  <span className="hidden sm:inline">Submit day</span>
                </>
              )}
            </Button>
          </>
        ) : status === "Submitted" && canReopen && onReopen && entry ? (
          <Button
            variant="outline"
            className="h-9 rounded-lg text-xs font-semibold"
            disabled={isReopening}
            onClick={async () => {
              setIsReopening(true);
              try {
                await onReopen(entry);
              } finally {
                setIsReopening(false);
              }
            }}
          >
            {isReopening ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <LockOpen className="mr-1.5 h-3.5 w-3.5" />}
            Reopen day
          </Button>
        ) : null}
      </DprStatusBar>

      <DprBoqLinePickerDialog
        open={pickerMode === "targets"}
        onOpenChange={(open) => setPickerMode(open ? "targets" : null)}
        title={projectionsOn ? `Select items · ${monthText} targets` : "Select items"}
        description={
          projectionsOn
            ? `The ${scope} items projected for ${monthText}. Tick the ones worked on today: they open on the table, with their breakdown, to enter.`
            : `The site's ${scope} items. Tick the ones worked on today: they open on the table, with their breakdown, to enter.`
        }
        emptyText={projectionsOn ? `Every ${scope} target item for ${monthText} is already on this day.` : `Every ${scope} item is already on this day.`}
        lineLabel="Item"
        candidates={targetPickable}
        decimalsFor={decimalsFor}
        balanceOf={(item) => {
          if (!projectionsOn) {
            const whole = scopeOf(item.id).qty;
            return whole > 0 ? Math.max(0, whole - doneByItem.total(item.id)) : null;
          }
          const day = targetById.get(item.id);
          return day ? Math.max(0, day.target - (day.done.get(item.id) ?? 0)) : null;
        }}
        balanceTitle={projectionsOn ? "The month's target less what the site entered on other days" : "The item's scope less everything submitted on it"}
        planned={
          projectionsOn
            ? {
                of: (item) => targetById.get(item.id)?.target ?? null,
                title: `Target for ${monthText}, from the site's projections`,
                label: "Target",
              }
            : undefined
        }
        onAdd={pickItems}
      />
      <DprBoqLinePickerDialog
        open={pickerMode === "unplanned"}
        onOpenChange={(open) => setPickerMode(open ? "unplanned" : null)}
        title="Add work not planned this month"
        description={`The site's ${scope} items with nothing projected for ${monthText}. The work is entered on the item itself and flagged as unplanned.`}
        emptyText={`Every ${scope} item with nothing projected for ${monthText} is already on this day.`}
        lineLabel="Item"
        candidates={unplannedPickable}
        decimalsFor={decimalsFor}
        balanceOf={(item) => (item.boqQty > 0 ? Math.max(0, item.boqQty - doneByItem.total(item.id)) : null)}
        onAdd={pickItems}
      />

      <ConfirmDialog
        open={discardOpen}
        onOpenChange={setDiscardOpen}
        destructive
        title="Discard this draft?"
        description={`The ${scope} draft for ${formatDisplayDate(date)} is deleted. It was never submitted.`}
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

/* ── Small helpers for the form ──────────────────────────────────────────────────────────────── */

/** "Nov" for "2026-11". */
const dprMonthShort = (month: string): string => formatDprMonth(month).split(" ")[0] || month;

/* ── The month's work: one table, a column per figure ──────────────────────────────────────── */

/*
 * Column-wise, as the user asked (2026-11-26: "keep everything in tabular format like column wise"),
 * in the order Record progress's sheet uses — Planned, Done, then the day's figure — so the two
 * screens read alike. An item is a row; its breakdown sits under it, indented by level. A group
 * (and an item with a breakdown) adds its lines up; the day's figure and a remark are typed on the
 * lowest lines, or on the item itself where it has no breakdown. On a phone the table scrolls
 * sideways inside its own frame.
 */

/** Indentation for a level of sub-items, in the item column — it stops moving right after twelve. */
const indentFor = (depth: number): number => Math.min(Math.max(0, depth), 12) * 16;

/**
 * The columns the table can show, in order (Settings › Columns lists them as "site-entry"). Scope,
 * done to date, its share of the scope and the balance to it measure each line against the whole job
 * (the user, 2026-12-16: "it should show the scope qty and upto date qty against the scope like
 * done"); the month's target and the balance to it are the projections' and go when Site progress
 * has none (Settings › Site progress).
 */
type WorkColumn =
  | "slNo"
  | "item"
  | "unit"
  | "scope"
  | "target"
  | "prevDone"
  | "today"
  | "toDate"
  | "scopePct"
  | "monthBalance"
  | "scopeBalance"
  | "remarks";

const WORK_COLUMNS: readonly WorkColumn[] = [
  "slNo",
  "item",
  "unit",
  "scope",
  "target",
  "prevDone",
  "today",
  "toDate",
  "scopePct",
  "monthBalance",
  "scopeBalance",
  "remarks",
];

/** Each column's width (px); the item column takes what is left (pinned on a phone). */
const WORK_WIDTH: Record<Exclude<WorkColumn, "slNo" | "item">, number> = {
  // Wide enough for "SQ.MTRS."; a longer unit wraps rather than being cut off.
  unit: 104,
  scope: 110,
  target: 110,
  prevDone: 104,
  today: 140,
  toDate: 116,
  scopePct: 96,
  monthBalance: 116,
  scopeBalance: 116,
  remarks: 220,
};

/** A line's scope: its quantity, and whether the item's quantity was given (else read as 1 unit). */
interface WorkScope {
  qty: number;
  given: boolean;
}

function WorkTable({
  cards,
  rows,
  editable,
  todayRolled,
  toDateRolled,
  scopeOf,
  columns,
  qty,
  itemsHref,
  onEditRow,
  onRemoveItem,
  collapsedIds,
  onToggleItem,
  filter,
  monthShort,
  todayLabel,
}: {
  cards: readonly ItemCardModel[];
  rows: RowsState;
  editable: boolean;
  /** Today's typed figures rolled up every level of the tree. */
  todayRolled: ReadonlyMap<string, number>;
  /** Everything counted up to the day, today's typed figures included, rolled up every level. */
  toDateRolled: ReadonlyMap<string, number>;
  /** A line's scope (an item, or a sub-item: its share of the item's). */
  scopeOf: (id: string) => WorkScope;
  /** The columns shown: Settings › Columns, less the projections' where Site progress has none. */
  columns: readonly WorkColumn[];
  qty: (value: number, unit: string) => string;
  /** Site targets › Items, where sub-items are added; null without Break Down. */
  itemsHref: string | null;
  onEditRow: (key: string, patch: Partial<RowState>) => void;
  /** Take an item off the day (with its figures), or null when the day cannot be changed. */
  onRemoveItem: ((boqItemId: string) => void) | null;
  /** Items folded down to their own row. */
  collapsedIds: ReadonlySet<string>;
  onToggleItem: (boqItemId: string) => void;
  /** The card's filter: items whose SL No, description, or one of their sub-items, matches. */
  filter: string;
  /** "Nov" — the target column's month. */
  monthShort: string;
  /** "26 Nov" — the day the Today column is for. */
  todayLabel: string;
}) {
  const query = filter.trim().toLowerCase();
  const shown = query
    ? cards.filter(({ day: { item, nodes } }) =>
        [item.boqSlNo, item.erpSlNo, item.description, ...nodes.map((node) => `${node.slNo} ${node.description}`)]
          .join("\n")
          .toLowerCase()
          .includes(query),
      )
    : cards;
  const slWidth = dprSlNoColumnWidth(cards.map((card) => card.day.item.boqSlNo || card.day.item.erpSlNo));
  if (shown.length === 0) {
    return <p className="px-4 py-8 text-center text-sm text-muted-foreground">No item on this day matches “{filter.trim()}”.</p>;
  }
  const has = (column: WorkColumn) => columns.includes(column);
  // The item column keeps at least 280 px beside the others.
  const minWidth = slWidth + 280 + columns.reduce((sum, column) => sum + (column in WORK_WIDTH ? WORK_WIDTH[column as keyof typeof WORK_WIDTH] : 0), 0);
  const head = "text-[11px] uppercase tracking-wider";
  const headOf: Record<WorkColumn, ReactNode> = {
    slNo: <TableHead className={head}>SL No</TableHead>,
    item: <TableHead className={cn(head, DPR_PIN_HEAD)}>Item / sub-item</TableHead>,
    unit: <TableHead className={head}>Unit</TableHead>,
    scope: (
      <TableHead className={cn("text-right", head)} title="The item's whole quantity; a sub-item's share of it">
        Scope
      </TableHead>
    ),
    target: (
      <TableHead className={cn("text-right", head)} title="What the projections plan for it this month">
        {monthShort} target
      </TableHead>
    ),
    prevDone: (
      <TableHead className={cn("text-right", head)} title="Submitted on other days this month">
        Prev done
      </TableHead>
    ),
    today: <TableHead className={cn("bg-indigo-50/60 text-right text-indigo-900", head)}>Today ({todayLabel})</TableHead>,
    toDate: (
      <TableHead className={cn("text-right", head)} title="Everything submitted up to this day, from the start — today's figures included">
        Done to date
      </TableHead>
    ),
    scopePct: (
      <TableHead className={cn("text-right", head)} title="Done to date ÷ scope">
        % of scope
      </TableHead>
    ),
    monthBalance: (
      <TableHead className={cn("text-right", head)} title="The month's target less what is done this month, today included">
        Month balance
      </TableHead>
    ),
    scopeBalance: (
      <TableHead className={cn("text-right", head)} title="Scope less done to date — what is left of the whole job">
        Scope balance
      </TableHead>
    ),
    remarks: <TableHead className={head}>Site remarks</TableHead>,
  };
  return (
    <div className="min-w-0 overflow-x-auto">
      {/* On a phone the item column stays pinned while the figures scroll beside it (DPR_PIN_*). */}
      <Table className={cn("table-fixed", DPR_PIN_TABLE)} style={{ minWidth }}>
        <colgroup>
          {columns.map((column) =>
            column === "slNo" ? (
              <col key={column} style={{ width: slWidth }} />
            ) : column === "item" ? (
              <col key={column} className={DPR_PIN_COL} />
            ) : (
              <col key={column} style={{ width: WORK_WIDTH[column] }} />
            ),
          )}
        </colgroup>
        <TableHeader>
          <TableRow className="bg-muted/40 hover:bg-muted/40">
            {columns.map((column) => (
              <Fragment key={column}>{headOf[column]}</Fragment>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((card) => (
            <ItemRows
              key={card.day.item.id}
              card={card}
              rows={rows}
              editable={editable}
              todayRolled={todayRolled}
              toDateRolled={toDateRolled}
              scopeOf={scopeOf}
              has={has}
              columns={columns}
              qty={qty}
              itemsHref={itemsHref}
              onEditRow={onEditRow}
              onRemoveItem={onRemoveItem}
              collapsed={collapsedIds.has(card.day.item.id)}
              onToggle={() => onToggleItem(card.day.item.id)}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** A line's scope: its figure, grey (with why on hover) where the item's quantity was not given. */
function ScopeCell({ scope, unit, qty, strong }: { scope: WorkScope; unit: string; qty: (value: number, unit: string) => string; strong?: boolean }) {
  return (
    <TableCell
      className={cn("text-right align-top tabular-nums", strong && "font-semibold", !scope.given && "text-muted-foreground")}
      title={scope.given ? undefined : "The item has no quantity of its own, so it is read as 1 unit — give it its quantity on Site targets › Items"}
    >
      {scope.qty > 0 ? qty(scope.qty, unit) : "—"}
    </TableCell>
  );
}

/** Done to date over the scope, in percent; green once the scope is done. */
function ScopePctCell({ toDate, scope }: { toDate: number; scope: WorkScope }) {
  const pct = scope.qty > 0 ? (toDate / scope.qty) * 100 : null;
  return (
    <TableCell
      className={cn(
        "text-right align-top tabular-nums",
        pct !== null && pct >= 100 - 1e-9 && "font-bold text-emerald-700 dark:text-emerald-300",
        !scope.given && "text-muted-foreground",
      )}
    >
      {pct === null ? "—" : `${formatQtyAt(pct, 1)}%`}
    </TableCell>
  );
}

/** One item's rows: the item, then its sub-items, level by level, however deep. */
function ItemRows({
  card,
  rows,
  editable,
  todayRolled,
  toDateRolled,
  scopeOf,
  has,
  columns,
  qty,
  itemsHref,
  onEditRow,
  onRemoveItem,
  collapsed,
  onToggle,
}: {
  card: ItemCardModel;
  rows: RowsState;
  editable: boolean;
  todayRolled: ReadonlyMap<string, number>;
  toDateRolled: ReadonlyMap<string, number>;
  scopeOf: (id: string) => WorkScope;
  has: (column: WorkColumn) => boolean;
  columns: readonly WorkColumn[];
  qty: (value: number, unit: string) => string;
  itemsHref: string | null;
  onEditRow: (key: string, patch: Partial<RowState>) => void;
  onRemoveItem: ((boqItemId: string) => void) | null;
  /** Folded down to its own row: its sub-items are hidden, their figures kept. */
  collapsed: boolean;
  onToggle: () => void;
}) {
  const { day, unplanned } = card;
  const { item, nodes, leaves, planned, done } = day;
  const unit = item.unit || "";
  const hasSubItems = nodes.length > 0;
  const folded = hasSubItems && collapsed;
  const itemKey = dprSiteLineKey(item.id, "");
  const itemSlNo = item.boqSlNo || item.erpSlNo || "this item";
  const itemLabel = `${item.boqSlNo} ${item.description}`.trim();
  /** Lines under it with a figure typed today — shown on the folded row, so nothing is out of sight unnoticed. */
  const enteredToday = hasSubItems ? leaves.filter((leaf) => (rows[leaf.key]?.qty ?? "").trim() !== "").length : 0;
  const todayItem = hasSubItems ? (todayRolled.get(item.id) ?? 0) : typedQty(rows[itemKey]?.qty);
  const doneItem = done.get(item.id) ?? 0;
  const balance = day.target - doneItem - todayItem;
  const itemScope = scopeOf(item.id);
  const itemToDate = toDateRolled.get(item.id) ?? 0;
  // The scope balance and % of scope only follow the plan's "unplanned" rule for the month columns.
  const itemCells: Record<Exclude<WorkColumn, "slNo" | "item">, ReactNode> = {
    unit: <TableCell className="whitespace-normal break-words align-top text-muted-foreground">{unit || "—"}</TableCell>,
    scope: <ScopeCell scope={itemScope} unit={unit} qty={qty} strong />,
    target: <TableCell className="text-right align-top font-semibold tabular-nums">{unplanned ? "—" : qty(day.target, unit)}</TableCell>,
    prevDone: <TableCell className="text-right align-top tabular-nums">{qty(doneItem, unit)}</TableCell>,
    today: hasSubItems ? (
      <TableCell className="bg-indigo-50/60 text-right align-top font-extrabold tabular-nums text-indigo-800">{qty(todayItem, unit)}</TableCell>
    ) : (
      <TodayCell lineKey={itemKey} row={rows[itemKey]} unit={unit} editable={editable} qty={qty} fieldLabel={itemLabel} onEditRow={onEditRow} />
    ),
    toDate: <TableCell className="text-right align-top font-semibold tabular-nums">{qty(itemToDate, unit)}</TableCell>,
    scopePct: <ScopePctCell toDate={itemToDate} scope={itemScope} />,
    monthBalance: <BalanceCell value={unplanned ? null : balance} unit={unit} qty={qty} />,
    scopeBalance: <BalanceCell value={itemScope.qty > 0 ? itemScope.qty - itemToDate : null} unit={unit} qty={qty} />,
    remarks: hasSubItems ? (
      <TableCell className="align-top text-[11px] font-normal text-muted-foreground">Auto-summed from sub-items</TableCell>
    ) : (
      <RemarkCell lineKey={itemKey} row={rows[itemKey]} editable={editable} fieldLabel={itemLabel} onEditRow={onEditRow} />
    ),
  };

  return (
    <>
      <TableRow
        id={`site-item-${item.id}`}
        className={cn("border-t-2 border-border/60 bg-muted/30", hasSubItems ? "cursor-pointer hover:bg-muted/60" : "hover:bg-muted/30")}
        // A click on the item's row opens or folds its sub-items, as its arrow does. The arrow stays
        // the control for the keyboard and screen readers; the row is not made a button of its own.
        onClick={
          hasSubItems
            ? (event) => {
                if (dprIsRowOwnClick(event)) onToggle();
              }
            : undefined
        }
      >
        {has("slNo") ? (
          <TableCell className="align-top">
            <DprSlNoPill slNo={item.boqSlNo || item.erpSlNo || ""} seed={item.id} />
          </TableCell>
        ) : null}
        <TableCell className={cn("align-top", DPR_PIN_CELL, DPR_PIN_TINT)}>
          <span className="flex min-w-0 items-start gap-1.5">
            {hasSubItems ? (
              <button
                type="button"
                onClick={onToggle}
                aria-expanded={!folded}
                className="-ml-1 mt-px shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`${folded ? "Show" : "Hide"} the sub-items of ${itemSlNo}`}
                title={folded ? "Show its sub-items" : "Fold it down to this row"}
              >
                {folded ? <ChevronRight className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
              </button>
            ) : null}
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-center gap-1.5">
                {/* The SL No pill already marks the item: on a phone the pinned column needs the room. */}
                <DprBoqTag className="max-sm:hidden" label="Item" />
                <span className="min-w-0 truncate text-[13px] font-bold" title={item.description}>
                  {item.description || "Item"}
                </span>
              </span>
              {unplanned ? (
                <span className="mt-0.5 block text-[11px] font-semibold text-amber-700 dark:text-amber-300">Not planned this month</span>
              ) : !hasSubItems ? (
                <span className="mt-0.5 block text-[11px] text-muted-foreground">
                  No sub-items — entered on the item.{" "}
                  {itemsHref ? (
                    <Link href={itemsHref} className="font-bold text-indigo-700 underline-offset-2 hover:underline">
                      Items
                    </Link>
                  ) : null}
                </span>
              ) : null}
              {folded ? (
                <span className="mt-0.5 block text-[11px] text-muted-foreground">
                  <button
                    type="button"
                    onClick={onToggle}
                    className="font-bold text-indigo-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Show {nodes.length} sub-item{nodes.length === 1 ? "" : "s"}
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
        {columns.map((column) =>
          column === "slNo" || column === "item" ? null : <Fragment key={column}>{itemCells[column]}</Fragment>,
        )}
      </TableRow>

      {(folded ? [] : nodes).map((node) => {
        const lineKey = node.id;
        const nodeDone = done.get(node.id) ?? 0;
        const today = node.isLeaf ? typedQty(rows[lineKey]?.qty) : (todayRolled.get(node.id) ?? 0);
        const nodePlanned = planned.get(node.id) ?? 0;
        const nodeUnit = node.unit;
        const label = dprSiteItemLabel(node);
        const nodeScope = scopeOf(node.id);
        const nodeToDate = toDateRolled.get(node.id) ?? 0;
        const cells: Record<Exclude<WorkColumn, "slNo" | "item">, ReactNode> = {
          unit: <TableCell className="whitespace-normal break-words text-muted-foreground">{nodeUnit || "—"}</TableCell>,
          scope: <ScopeCell scope={nodeScope} unit={nodeUnit} qty={qty} />,
          target: <TableCell className="text-right tabular-nums">{unplanned ? "—" : qty(nodePlanned, nodeUnit)}</TableCell>,
          prevDone: <TableCell className="text-right tabular-nums">{qty(nodeDone, nodeUnit)}</TableCell>,
          today: node.isLeaf ? (
            <TodayCell lineKey={lineKey} row={rows[lineKey]} unit={nodeUnit} editable={editable} qty={qty} fieldLabel={label} onEditRow={onEditRow} />
          ) : (
            <TableCell className="bg-indigo-50/30 text-right font-extrabold tabular-nums">{qty(today, nodeUnit)}</TableCell>
          ),
          toDate: <TableCell className={cn("text-right tabular-nums", !node.isLeaf && "font-semibold")}>{qty(nodeToDate, nodeUnit)}</TableCell>,
          scopePct: <ScopePctCell toDate={nodeToDate} scope={nodeScope} />,
          monthBalance: <BalanceCell value={unplanned ? null : nodePlanned - nodeDone - today} unit={nodeUnit} qty={qty} />,
          scopeBalance: <BalanceCell value={nodeScope.qty > 0 ? nodeScope.qty - nodeToDate : null} unit={nodeUnit} qty={qty} />,
          remarks: node.isLeaf ? (
            <RemarkCell lineKey={lineKey} row={rows[lineKey]} editable={editable} fieldLabel={label} onEditRow={onEditRow} />
          ) : (
            <TableCell className="text-[11px] text-muted-foreground">Sub-group total</TableCell>
          ),
        };
        return (
          <TableRow key={node.id} className={cn(!node.isLeaf && "bg-muted/10")}>
            {has("slNo") ? <TableCell /> : null}
            <TableCell className={cn(DPR_PIN_CELL, !node.isLeaf && DPR_PIN_TINT_SOFT)}>
              <span
                className={cn("flex min-w-0 items-center gap-1.5 text-[12.5px]", node.isLeaf ? "font-medium" : "font-bold")}
                style={{ paddingLeft: indentFor(node.depth) }}
              >
                {/* A group reads "↳", a line the site enters on a dot — as the mock-up marks them. */}
                {node.isLeaf ? (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" aria-hidden="true" />
                ) : (
                  <span className="shrink-0 text-muted-foreground" aria-hidden="true">
                    ↳
                  </span>
                )}
                <span className="shrink-0 tabular-nums text-muted-foreground">{node.slNo}</span>
                <span className="min-w-0 truncate" title={node.description}>
                  {node.description || "Sub-item"}
                </span>
              </span>
            </TableCell>
            {columns.map((column) =>
              column === "slNo" || column === "item" ? null : <Fragment key={column}>{cells[column]}</Fragment>,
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
    <TableCell className="bg-indigo-50/40 text-right">
      {editable ? (
        <Input
          inputMode="decimal"
          autoComplete="off"
          aria-label={`Today on ${fieldLabel} (${unit || "qty"})`}
          placeholder="0"
          className={cn(
            "h-8 rounded-lg bg-card text-right font-bold tabular-nums",
            typed.trim() !== "" && "border-indigo-300",
          )}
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
