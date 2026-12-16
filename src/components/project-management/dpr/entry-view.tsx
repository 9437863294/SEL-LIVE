"use client";

/**
 * Record progress — one sheet per scope per day — laid out as Site daily entry is (the user,
 * 2026-11-27: "take this layout and make it in [Record progress]"; the shared parts are in
 * `sheet-parts.tsx`): a compact command header with the sheet's standing, scope pills, a stepper over
 * the scope's recording days, the schedule's badges and the last 14 days; four figures; the work
 * done, BOQ lines with their sub-items under them; manpower, plant & equipment, and weather & site
 * diary as three compact cards; what is worth a second look; and a slim bar pinned to the bottom with
 * the sheet's actions.
 *
 * Opening a date that already has a sheet loads it, because a site files one DPR per scope per day
 * and a second would double-count. New sheets are keyed `{scope}-{date}` (by the page) for the same
 * reason.
 *
 * **Actual is the only thing the work table asks for.** Planned is read-only: it is whatever the
 * planning engine says for the date (working days, spread, the shorter overlapping period owning
 * the day). A BOQ line with nothing planned still takes an actual — most site days are worked
 * without a figure having been set, and refusing the record would lose the only hard fact of the
 * day. `plannedQty` is still written onto each saved line as a snapshot, so the log can show plan
 * against actual without re-deriving it.
 *
 * **Sub-items sit under their BOQ line.** Work is recorded on leaves only — BOQ lines with no
 * sub-items, and the lowest sub-items (`project-management-dpr-breakdown.ts`) — so a broken-down
 * line is never a row of its own. The table draws it over its sub-items anyway, with any sub-groups
 * between, each with its figures rolled up in its own unit (`breakdown.rollUp`), as Site daily entry
 * shows an item over its breakdown; its arrow, or a click on its row, folds or opens it. The sheet
 * itself is still a flat list of rows: a row with no line picked yet (or a second row for a line
 * already shown) stays loose under the table, with its picker.
 *
 * **The recording schedule** (Daily Progress › Settings, per scope: daily, weekly, or chosen
 * weekdays) says on which days a sheet is expected. The header says whether this is one, and its
 * arrows step from one recording day to the next; a day off the schedule can still be recorded. On a
 * weekly or specific-days scope a sheet covers the days since the previous recording day, so its
 * Planned — the column, the snapshot written on save, the lines a fresh sheet opens with, and every
 * check — is the plan over those days. A daily sheet covers its own day exactly as before.
 *
 * The sheet is held as typed text, so an Actual left empty is told apart from a 0 — the checks
 * (`checkDprSheet`, rules D1–D10) require every row to say which it is. Submitting locks the
 * sheet; only a DPR approver (`Reopen`) can turn it back into a draft. "Worth checking" is a
 * separate set of hints (`buildDprSheetChecks`) that never blocks anything.
 *
 * Everything it needs comes in as props and every write goes out through a callback, so it renders
 * the same from fabricated data as from the register: `entry/page.tsx` only resolves the project,
 * the permissions and the loading states, and does the Firestore writes.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CalendarRange,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  ListPlus,
  Loader2,
  RotateCcw,
  Send,
  Unlock,
} from "lucide-react";
import { nanoid } from "nanoid";
import {
  DPR_BASE_PATH,
  DPR_PERMISSION_RESOURCE,
  addDays,
  daysInRange,
  dprNumber,
  parseIsoDate,
  validateDprEntry,
  type DprBoqLike,
  type DprEntry,
  type DprEntryDraft,
  type DprEquipmentLine,
  type DprLine,
  type DprManpowerLine,
  type DprScope,
  type DprStatus,
} from "@/lib/project-management-dpr";
import {
  checkDprSheet,
  dprCalendar,
  dprCompletionOn,
  dprShortDate,
  indexDprActuals,
  roundToDecimals,
  type DprActualIndex,
  type DprCompletion,
  type DprSheet,
} from "@/lib/project-management-dpr-plan";
import { dprColumnsShown } from "@/lib/project-management-dpr-columns";
import {
  describeDprScheduleShort,
  dprCoverIsWindow,
  dprIsRecordingDay,
  dprLatestRecordingDay,
  dprNextRecordingDay,
  dprPreviousRecordingDay,
  dprScheduleIsDaily,
  dprScopeScheduleOf,
  dprSheetCover,
} from "@/lib/project-management-dpr-schedule";
import {
  arrangeByBreakdown,
  type DprBreakdown,
  type DprBreakdownNode,
  type DprTreeRow,
} from "@/lib/project-management-dpr-breakdown";
import {
  buildDprSheetChecks,
  dprSheetBoqState,
  dprSheetLineQty,
} from "@/lib/project-management-dpr-sheet-checks";
import type { DprBoqItem, DprDataState } from "@/components/project-management/dpr/use-dpr-data";
import { DprCompletedLines } from "@/components/project-management/dpr/entry-completed-lines";
import {
  DPR_TABS,
  DprBoqPicker,
  DprMessages,
  DprPageShell,
  dprHref,
  formatQtyAt,
  formatRangeCompact,
  todayIso,
} from "@/components/project-management/dpr/dpr-shell";
import { breakdownTitle } from "@/components/project-management/dpr/dpr-indent";
import { DprFindingsList, DprReportCallout, DprSlNoPill, dprSlNoColumnWidth } from "@/components/project-management/dpr/reports-parts";
import {
  DPR_PIN_CELL,
  DPR_PIN_COL,
  DPR_PIN_HEAD,
  DPR_PIN_TABLE,
  DPR_PIN_TINT,
  DPR_PIN_TINT_SOFT,
  DPR_SHEET_DAY_DOT,
  DPR_TABLE_HEAD,
  DPR_TODAY_CELL,
  DPR_TODAY_HEAD,
  DprBoqTag,
  DprCompactDiaryCard,
  DprCompactManpowerCard,
  DprCompactPlantCard,
  DprDayHeader,
  DprDayStrip,
  DprFoldAllButton,
  DprHeaderBadge,
  DprKpiBar,
  DprKpiCard,
  DprRowFilter,
  DprRowRemoveButton,
  DprStatusBar,
  DprWorkCard,
  dprIsRowOwnClick,
  dprWeekdayDate,
  dprWholeHeadcount,
  type DprSheetDayState,
  type DprStripDay,
} from "@/components/project-management/dpr/sheet-parts";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

/* ── Sheet state: everything as typed ───────────────────────────────────────────────────────── */

interface RowState {
  id: string;
  boqItemId: string;
  /** "" means not entered yet, which is not the same as 0. */
  actual: string;
  location: string;
  agency: string;
  remarks: string;
}

interface ManpowerState {
  id: string;
  trade: string;
  count: string;
}

interface EquipmentState {
  id: string;
  name: string;
  deployed: string;
  runningHours: string;
  idleHours: string;
}

interface SheetState {
  weather: string;
  rows: RowState[];
  manpower: ManpowerState[];
  equipment: EquipmentState[];
  lostTimeHours: string;
  lostTimeReason: string;
  hindrances: string;
  remarks: string;
}

/**
 * A draft can be saved with an Actual still empty. The stored line then carries `actualQty: 0`
 * and `actualEntered: false`, so reopening the draft shows the box empty rather than a 0 nobody
 * typed. Sheets saved before this flag existed read as entered.
 */
type StoredLine = DprLine & { actualEntered?: boolean };

const blankRow = (boqItemId = ""): RowState => ({
  id: nanoid(),
  boqItemId,
  actual: "",
  location: "",
  agency: "",
  remarks: "",
});

/** A row nobody has typed on yet: no actual, location, agency or remark. */
const isUntouchedRow = (row: RowState): boolean =>
  !row.actual.trim() && !row.location.trim() && !row.agency.trim() && !row.remarks.trim();

/**
 * A draft row that records no work: the actual blank or 0, and no remark. On a line that was
 * finished before the day, such a row says nothing (where a 0 was worked is moot), so a draft
 * opened later leaves it off instead of showing a finished line as still to do.
 */
const recordsNoWork = (row: RowState): boolean =>
  (!row.actual.trim() || dprNumber(row.actual) === 0) && !row.remarks.trim();

const numberText = (value: unknown): string =>
  value === null || value === undefined || value === "" ? "" : String(dprNumber(value));

const sheetFromEntry = (entry: DprEntry): SheetState => ({
  weather: entry.weather ?? "",
  rows: (entry.lines ?? []).map((line) => {
    const stored = line as StoredLine;
    return {
      id: stored.id || nanoid(),
      boqItemId: stored.boqItemId ?? "",
      actual: stored.actualEntered === false ? "" : String(dprNumber(stored.actualQty)),
      location: stored.location ?? "",
      agency: stored.agency ?? "",
      remarks: stored.remarks ?? "",
    };
  }),
  manpower: (entry.manpower ?? []).map((line) => ({
    id: line.id || nanoid(),
    trade: line.trade ?? "",
    count: numberText(line.count),
  })),
  equipment: (entry.equipment ?? []).map((line) => ({
    id: line.id || nanoid(),
    name: line.name ?? "",
    deployed: numberText(line.deployed),
    runningHours: numberText(line.runningHours),
    idleHours: numberText(line.idleHours),
  })),
  lostTimeHours: entry.lostTimeHours ? String(entry.lostTimeHours) : "",
  lostTimeReason: entry.lostTimeReason ?? "",
  hindrances: entry.hindrances ?? "",
  remarks: entry.remarks ?? "",
});

const emptySheet = (rows: RowState[]): SheetState => ({
  weather: "",
  rows,
  manpower: [],
  equipment: [],
  lostTimeHours: "",
  lostTimeReason: "",
  hindrances: "",
  remarks: "",
});

interface Messages {
  errors: string[];
  warnings: string[];
}

const RECORD_TAB = DPR_TABS.find((tab) => tab.key === "record")!;

/** The header's pill: where the sheet stands. */
const STATUS_PILL = {
  new: { text: "Not filed yet", className: "bg-muted text-muted-foreground" },
  draft: { text: "Draft · not counted yet", className: "bg-amber-100 text-amber-800" },
  reopened: { text: "Reopened — editing", className: "bg-amber-100 text-amber-800" },
  locked: { text: "Submitted · locked", className: "bg-emerald-100 text-emerald-800" },
} as const;

const WORK_DONE_HELP =
  "Planned comes from Projections and cannot be typed here — on a weekly or specific-days scope, it is the plan for the days the sheet covers. Done / BOQ is everything submitted on the line before this sheet, of its BOQ quantity, with the bar adding today. Enter an actual on every row, 0 if no work was done. A BOQ line split into sub-items is entered on its lowest sub-items; it sits over them with their figures rolled up in its own unit, and its arrow, or a click on its row, folds or opens it. A planned line already finished before this day — its BOQ quantity reached, or its projection met early — is left off and listed, collapsed, under Already complete; add it back if more was done.";

/* ── The view ───────────────────────────────────────────────────────────────────────────────── */

export interface DprEntrySaveRequest {
  /** The sheet as it will be written (lines, manpower, equipment, diary, `preparedByName`). */
  draft: DprEntryDraft;
  status: "Draft" | "Submitted";
  /** The sheet already filed for this scope and date, or null for a new one. */
  existing: DprEntry | null;
}

export interface DprEntryViewProps {
  /** The register as `useDprData` gives it; only these parts are read. */
  data: Pick<
    DprDataState,
    | "boqItems"
    | "breakdown"
    | "entries"
    | "settings"
    | "projectDates"
    | "plan"
    | "decimalsFor"
    | "isLoading"
    | "projectName"
    | "boqHeadings"
    | "pickBoqRows"
  >;
  mappingId: string;
  /** The sheet open: its scope and day. The page keeps them in the URL. */
  scope: DprScope;
  date: string;
  /** A new scope or date was picked. */
  onSheetChange: (next: { scope?: DprScope; date?: string }) => void;
  /** May record progress (the Add action). */
  canRecord: boolean;
  /** May reopen a submitted sheet and record past the backdating limit (the Reopen action). */
  canReopen: boolean;
  /** Written onto the sheet as who prepared it. */
  preparedByName: string;
  /** Write the sheet; resolve true once written (the page reloads the register), false if not. */
  onSave: (request: DprEntrySaveRequest) => Promise<boolean>;
  /** Turn a submitted sheet back into a draft; resolve true once done. */
  onReopen: (existing: DprEntry) => Promise<boolean>;
  /** Opened from a progress record (or the records list): the header's back button returns to it. */
  onBack?: () => void;
  backLabel?: string;
  /** Defaults to the real today; fixed for a test. */
  today?: string;
}

export function DprEntryView({
  data,
  mappingId,
  scope,
  date,
  onSheetChange,
  canRecord,
  canReopen,
  preparedByName,
  onSave,
  onReopen,
  onBack,
  backLabel = "Back to the record",
  today: todayProp,
}: DprEntryViewProps) {
  const { boqItems, breakdown, entries, settings, projectDates, plan, decimalsFor, isLoading, projectName } = data;
  const today = todayProp ?? todayIso();

  const [sheet, setSheet] = useState<SheetState>(() => emptySheet([]));
  /** The sheet as last loaded, so an edit shows "Discard changes" and discarding returns to it. */
  const [baseline, setBaseline] = useState<SheetState>(() => emptySheet([]));
  /** The sheet already filed for this scope and date, if there is one. */
  const [existing, setExisting] = useState<DprEntry | null>(null);
  const [messages, setMessages] = useState<Messages | null>(null);
  /** Set once warnings have been shown: the next Submit goes through ("Submit anyway"). */
  const [confirming, setConfirming] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);
  /** BOQ lines folded down to their own row: a broken-down line's sub-items hidden, their figures kept. */
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [rowFilter, setRowFilter] = useState("");
  const messagesRef = useRef<HTMLDivElement>(null);
  /** A row just given its BOQ line moves into place under it; brought into view once drawn. */
  const scrollToRow = useRef<string | null>(null);

  const scopeItems = useMemo(() => boqItems.filter((item) => item.scope === scope), [boqItems, scope]);
  /** The scope's BOQ rows with no quantity, read as headings — the line chooser offers them last. */
  const scopeHeadings = useMemo(
    () => (data.boqHeadings ?? []).filter((item) => item.scope === scope),
    [data.boqHeadings, scope],
  );
  const pickBoqRows = data.pickBoqRows;
  const takeHeading = useMemo(
    () => (pickBoqRows ? (boqItemId: string) => pickBoqRows([boqItemId]) : undefined),
    [pickBoqRows],
  );
  const itemById = useMemo(() => {
    const map = new Map<string, (typeof boqItems)[number]>();
    for (const item of boqItems) map.set(item.id, item);
    return map;
  }, [boqItems]);

  /**
   * The scope's recording schedule (Daily Progress › Settings) and the days this sheet covers: its
   * own day on a daily scope; on a weekly or specific-days scope, the days since the previous
   * recording day — so Planned is the plan over those days, and a weekly sheet is read against the
   * week's plan.
   */
  const calendar = useMemo(() => dprCalendar(settings), [settings]);
  const schedule = dprScopeScheduleOf(settings.recordingSchedule, scope);
  const cover = useMemo(() => dprSheetCover(schedule, calendar, date), [schedule, calendar, date]);
  const coverWindow = dprCoverIsWindow(cover);
  const coverText = coverWindow ? formatRangeCompact(cover.startDate, cover.endDate) : "";
  /** The days the sheet covers: time lost is allowed for each (one on a daily sheet). */
  const coverDays = coverWindow ? Math.max(1, daysInRange(cover.startDate, cover.endDate)) : 1;
  const isRecordingDay = dprIsRecordingDay(schedule, calendar, date);
  const scheduleWords = describeDprScheduleShort(schedule);
  /**
   * Off the schedule, the sheet this day's work belongs on: the next recording day (its sheet covers
   * this day) once it has come, else the latest recording day before it.
   */
  const jumpTarget = useMemo(() => {
    if (isRecordingDay) return null;
    const next = dprNextRecordingDay(schedule, calendar, date);
    return next && next <= today ? next : dprLatestRecordingDay(schedule, calendar, date);
  }, [isRecordingDay, schedule, calendar, date, today]);
  /** Planned for the days the sheet covers — exactly the day's plan on a one-day sheet. */
  const plannedFor = useCallback(
    (boqItemId: string) => (coverWindow ? plan.qtyInRange(boqItemId, cover) : plan.onDate(boqItemId, date)),
    [coverWindow, plan, cover, date],
  );

  /** BOQ lines the plan puts work on in the days the sheet covers — what a fresh sheet opens with. */
  const plannedItems = useMemo(
    () => scopeItems.filter((item) => plannedFor(item.id) > 0),
    [scopeItems, plannedFor],
  );

  /** Everything counted except this sheet, so "done before" and the BOQ check exclude it. */
  const actualsBefore = useMemo(
    () => indexDprActuals(entries, { excludeEntryId: existing?.id }),
    [entries, existing?.id],
  );

  /**
   * Planned lines whose work was already done before the sheet's days — the BOQ quantity reached,
   * or the projection owning the first covered day met early. The plan still spreads quantity on
   * their remaining days, but there is nothing left to record, so a sheet leaves them off. (On a
   * one-day sheet the first covered day is the sheet's own day, as always.)
   */
  const completionFor = useCallback(
    (actuals: DprActualIndex) => {
      const map = new Map<string, DprCompletion>();
      for (const item of plannedItems) {
        const completion = dprCompletionOn({ item, isoDate: cover.startDate, plan, actuals });
        if (completion) map.set(item.id, completion);
      }
      return map;
    },
    [plannedItems, cover.startDate, plan],
  );
  const completed = useMemo(() => completionFor(actualsBefore), [completionFor, actualsBefore]);

  const loadForDate = useCallback(() => {
    const filed = entries.find((entry) => entry.date === date && entry.scope === scope) ?? null;
    setExisting(filed);
    setMessages(null);
    setConfirming(false);
    setShowCompleted(false);
    setCollapsedIds(new Set());
    setRowFilter("");
    const done = completionFor(indexDprActuals(entries, { excludeEntryId: filed?.id }));
    let loaded: SheetState;
    if (filed) {
      loaded = sheetFromEntry(filed);
      // A draft opened after one of its lines was finished: a row on it that records no work is
      // left off (it is listed under Already complete instead). Work typed on it, or a remark,
      // keeps the row. A submitted sheet is a record and is shown exactly as filed.
      if (filed.status !== "Submitted") {
        const kept = loaded.rows.filter((row) => !(done.has(row.boqItemId) && recordsNoWork(row)));
        // Every row gone: one blank row, as a fresh sheet with nothing left planned opens with.
        loaded.rows = kept.length > 0 || loaded.rows.length === 0 ? kept : [blankRow()];
      }
    } else {
      // Nothing (left) planned for the day: one blank row rather than an empty table, so the
      // recorder can pick the BOQ line worked and type the actual straight away.
      const open = plannedItems.filter((item) => !done.has(item.id));
      loaded = emptySheet(open.length > 0 ? open.map((item) => blankRow(item.id)) : [blankRow()]);
    }
    setSheet(loaded);
    setBaseline(loaded);
  }, [entries, date, scope, plannedItems, completionFor]);

  // Loading a filed sheet into an editable form is the "sync state from an external system" case
  // effects are for: the register is the source, and a new date or scope must re-seed every field.
  useEffect(() => {
    if (isLoading) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadForDate();
  }, [isLoading, loadForDate]);

  const locked = existing?.status === "Submitted";
  const editable = canRecord && !locked;
  const reopened = !locked && Boolean(existing && (existing.reopenedBy || existing.reopenedAt));
  const statusKey: keyof typeof STATUS_PILL = locked ? "locked" : reopened ? "reopened" : existing ? "draft" : "new";
  const dirty = useMemo(() => JSON.stringify(sheet) !== JSON.stringify(baseline), [sheet, baseline]);

  /** Every edit drops a pending "Submit anyway": the warnings were about the sheet as it was. */
  const edit = (change: (previous: SheetState) => SheetState) => {
    setConfirming(false);
    setSheet(change);
  };
  const editRow = (id: string, patch: Partial<RowState>) =>
    edit((previous) => ({
      ...previous,
      rows: previous.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    }));
  const removeRow = (id: string) =>
    edit((previous) => ({ ...previous, rows: previous.rows.filter((candidate) => candidate.id !== id) }));
  /** A BOQ line's rows under it, all taken off: its sub-items' figures go with them. */
  const removeBranch = (lineId: string) => {
    const under = new Set(breakdown.leavesUnder(lineId).map((leaf) => leaf.id));
    edit((previous) => ({ ...previous, rows: previous.rows.filter((row) => !under.has(row.boqItemId)) }));
  };
  /** A loose row given its BOQ line: it moves under the line, which opens if folded, and comes into view. */
  const pickLine = (row: RowState, boqItemId: string) => {
    const root = breakdown.nodes.get(boqItemId)?.boqItemId;
    if (root) {
      setCollapsedIds((previous) => {
        if (!previous.has(root)) return previous;
        const next = new Set(previous);
        next.delete(root);
        return next;
      });
    }
    scrollToRow.current = row.id;
    editRow(row.id, { boqItemId });
  };
  const addBlankRow = () => {
    const row = blankRow();
    scrollToRow.current = row.id;
    edit((previous) => ({ ...previous, rows: [...previous.rows, row] }));
  };
  const toggleLine = (lineId: string) =>
    setCollapsedIds((previous) => {
      const next = new Set(previous);
      if (next.has(lineId)) next.delete(lineId);
      else next.add(lineId);
      return next;
    });
  const editManpower = (id: string, patch: Partial<ManpowerState>) =>
    edit((previous) => ({
      ...previous,
      manpower: previous.manpower.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    }));
  const editEquipment = (id: string, patch: Partial<EquipmentState>) =>
    edit((previous) => ({
      ...previous,
      equipment: previous.equipment.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    }));

  // A row just placed comes into view: it may sit between others, in register order.
  useEffect(() => {
    const id = scrollToRow.current;
    if (!id) return;
    scrollToRow.current = null;
    document.getElementById(`dpr-row-${id}`)?.scrollIntoView({ block: "center" });
  }, [sheet.rows]);

  const enteredCount = sheet.rows.filter((row) => row.actual.trim() !== "").length;
  /** Planned for the day, already finished, and not on the sheet: listed, collapsed, under it. */
  const completedOffSheet = plannedItems.filter(
    (item) => completed.has(item.id) && !sheet.rows.some((row) => row.boqItemId === item.id),
  );
  const openPlannedCount = plannedItems.filter((item) => !completed.has(item.id)).length;

  /** Today's work per BOQ line across its rows, for the Done / BOQ bar and the BOQ limit. */
  const lineQty = useMemo(() => dprSheetLineQty(sheet.rows), [sheet.rows]);

  /* ── The table's shape: BOQ lines over their sub-items ─────────────────────────────────── */

  /**
   * The rows as the table draws them: each in place under its BOQ line, sub-groups between, in the
   * register's order (`arrangeByBreakdown`). A row whose line is not a leaf of the breakdown — none
   * picked yet, a line no longer in the register, or a second row for a line already shown — stays
   * loose under the tree, with its picker.
   */
  const layout = useMemo(() => {
    const placed = new Map<string, RowState>();
    const loose: RowState[] = [];
    for (const row of sheet.rows) {
      const node = row.boqItemId ? breakdown.nodes.get(row.boqItemId) : undefined;
      if (node?.isLeaf && itemById.has(node.id) && !placed.has(node.id)) placed.set(node.id, row);
      else loose.push(row);
    }
    const blocks: SheetBlock[] = [];
    for (const entry of arrangeByBreakdown(breakdown, placed, {})) {
      if (entry.node.depth === 0 || blocks.length === 0) blocks.push({ line: entry, under: [] });
      else blocks[blocks.length - 1].under.push(entry);
    }
    return { blocks, loose, placed };
  }, [sheet.rows, breakdown, itemById]);

  /** A group's figures, in its own unit: planned and done before over all its leaves, today's over the sheet's rows. */
  const rolledPlanned = useMemo(() => breakdown.rollUp((leafId) => plannedFor(leafId)), [breakdown, plannedFor]);
  const rolledDone = useMemo(() => breakdown.rollUp((leafId) => actualsBefore.total(leafId)), [breakdown, actualsBefore]);
  const rolledToday = useMemo(() => breakdown.rollUp((leafId) => lineQty.get(leafId) ?? 0), [breakdown, lineQty]);

  /** BOQ lines split into sub-items: the rows that fold. */
  const foldableIds = layout.blocks.filter((block) => !block.line.node.isLeaf).map((block) => block.line.node.id);
  const anyFolded = foldableIds.some((id) => collapsedIds.has(id));

  /* ── Worth checking ────────────────────────────────────────────────────────────────────── */

  const findings = useMemo(
    () =>
      buildDprSheetChecks({
        rows: sheet.rows.map((row) => {
          const item = itemById.get(row.boqItemId);
          return {
            boqItemId: item ? row.boqItemId : "",
            slNo: item?.boqSlNo || item?.erpSlNo || "",
            unit: item?.unit ?? "",
            decimals: decimalsFor(item?.unit ?? ""),
            boqQty: item?.boqQty ?? 0,
            planned: item ? plannedFor(item.id) : 0,
            doneBefore: item ? actualsBefore.total(item.id) : 0,
            actual: row.actual,
            location: row.location,
            agency: row.agency,
          };
        }),
        weather: sheet.weather,
        lostTimeHours: sheet.lostTimeHours,
        lostTimeReason: sheet.lostTimeReason,
        tolerancePct: settings.tolerancePct,
        coverText: coverWindow ? coverText : undefined,
      }),
    [sheet, itemById, decimalsFor, plannedFor, actualsBefore, settings.tolerancePct, coverWindow, coverText],
  );

  /* ── Saving ────────────────────────────────────────────────────────────────────────────── */

  /**
   * Messages sit just above the bottom bar; bring them into view, wherever Submit was pressed, and
   * open every folded line, so a row a message names can be seen.
   */
  const showMessages = (next: Messages) => {
    setMessages(next);
    setCollapsedIds(new Set());
    requestAnimationFrame(() => messagesRef.current?.scrollIntoView({ block: "center" }));
  };

  const sheetForCheck = (): DprSheet => ({
    scope,
    date,
    weather: sheet.weather,
    lines: sheet.rows.map((row) => ({
      boqItemId: row.boqItemId,
      actual: row.actual,
      location: row.location,
      remarks: row.remarks,
    })),
    manpower: sheet.manpower.map((row) => ({ trade: row.trade, count: row.count })),
    equipment: sheet.equipment.map((row) => ({
      name: row.name,
      deployed: row.deployed,
      runningHours: row.runningHours,
      idleHours: row.idleHours,
    })),
    lostTimeHours: sheet.lostTimeHours,
    lostTimeReason: sheet.lostTimeReason,
    hindrances: sheet.hindrances,
  });

  const buildDraft = (status: DprStatus): DprEntryDraft => {
    const lines: StoredLine[] = sheet.rows
      .filter((row) => row.boqItemId)
      .map((row) => {
        const item = itemById.get(row.boqItemId);
        const decimals = decimalsFor(item?.unit ?? "");
        return {
          id: row.id,
          boqItemId: row.boqItemId,
          boqSlNo: item?.boqSlNo ?? "",
          erpSlNo: item?.erpSlNo ?? "",
          description: item?.description ?? "",
          unit: item?.unit ?? "",
          // A snapshot of the plan as it stands, so the log can show plan against actual.
          plannedQty: roundToDecimals(plannedFor(row.boqItemId), decimals),
          actualQty: dprNumber(row.actual),
          actualEntered: row.actual.trim() !== "",
          location: row.location.trim(),
          agency: row.agency.trim(),
          remarks: row.remarks.trim(),
        };
      });
    const manpower: DprManpowerLine[] = sheet.manpower
      .filter((row) => row.trade.trim())
      .map((row) => ({ id: row.id, trade: row.trade.trim(), count: dprNumber(row.count) }));
    const equipment: DprEquipmentLine[] = sheet.equipment
      .filter((row) => row.name.trim())
      .map((row) => ({
        id: row.id,
        name: row.name.trim(),
        // Blank means the one unit the row describes.
        deployed: row.deployed.trim() === "" ? 1 : dprNumber(row.deployed),
        runningHours: dprNumber(row.runningHours),
        idleHours: dprNumber(row.idleHours),
      }));
    return {
      scope,
      date,
      status,
      lines,
      manpower,
      equipment,
      weather: sheet.weather.trim(),
      lostTimeHours: dprNumber(sheet.lostTimeHours),
      lostTimeReason: sheet.lostTimeReason.trim(),
      hindrances: sheet.hindrances.trim(),
      remarks: sheet.remarks.trim(),
      preparedByName,
    };
  };

  const handleSave = async (status: "Draft" | "Submitted") => {
    if (!editable || isSaving) return;

    if (!parseIsoDate(date)) {
      showMessages({ errors: ["Pick the date this progress was recorded on."], warnings: [] });
      return;
    }
    if (date > today) {
      showMessages({ errors: ["Future dates cannot be recorded."], warnings: [] });
      return;
    }

    const draft = buildDraft(status);
    if (status === "Submitted") {
      const check = checkDprSheet({
        sheet: sheetForCheck(),
        items: itemById as ReadonlyMap<string, DprBoqLike>,
        plan,
        actuals: actualsBefore,
        settings,
        projectDates,
        today,
        canRecordAnyDate: canReopen,
        cover,
      });
      // The structural guard catches anything the sheet checks do not word themselves.
      const errors =
        check.errors.length > 0 ? check.errors : validateDprEntry(draft).map((error) => error.message);
      if (errors.length > 0 || (check.warnings.length > 0 && !confirming)) {
        showMessages({ errors, warnings: check.warnings });
        setConfirming(errors.length === 0);
        return;
      }
    }

    setIsSaving(true);
    try {
      const saved = await onSave({ draft, status, existing });
      if (saved) {
        setMessages(null);
        setConfirming(false);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleReopen = async () => {
    if (!existing || !canReopen || isSaving) return;
    setIsSaving(true);
    try {
      await onReopen(existing);
    } finally {
      setIsSaving(false);
    }
  };

  /* ── The header: the sheet's standing, scope and day, the schedule, the last 14 days ───── */

  const lockedBy = locked
    ? existing?.submittedByName || existing?.updatedByName || existing?.createdByName || ""
    : "";
  const validDate = parseIsoDate(date) !== null;
  /** The ‹ and › arrows step between the scope's recording days (each working day on a daily scope). */
  const previousDay = validDate ? dprPreviousRecordingDay(schedule, calendar, date) : null;
  const nextDayAhead = validDate ? dprNextRecordingDay(schedule, calendar, date) : null;
  const nextDay = nextDayAhead && nextDayAhead <= today ? nextDayAhead : null;
  const latestDay = dprLatestRecordingDay(schedule, calendar, today) ?? today;
  const dailyScope = dprScheduleIsDaily(schedule);

  /** The last fourteen days for the scope, oldest first, each with its sheet's standing. */
  const recentDays = useMemo((): DprStripDay[] => {
    const byDate = new Map(entries.filter((entry) => entry.scope === scope).map((entry) => [entry.date, entry]));
    return Array.from({ length: 14 }, (_, index) => {
      const day = addDays(today, index - 13);
      const filed = byDate.get(day) ?? null;
      const state: DprSheetDayState = filed
        ? filed.status === "Submitted"
          ? "submitted"
          : "draft"
        : dprIsRecordingDay(schedule, calendar, day)
          ? "missing"
          : calendar.isWorkingDay(day)
            ? "notDue"
            : "off";
      const statusText =
        state === "submitted"
          ? "Submitted"
          : state === "draft"
            ? filed?.reopenedBy || filed?.reopenedAt
              ? "Reopened — a draft"
              : "Draft"
            : state === "missing"
              ? day === today
                ? "Due today — no sheet yet"
                : "No sheet on a recording day"
              : state === "notDue"
                ? "Not a recording day"
                : "Not a working day";
      return { day, dot: DPR_SHEET_DAY_DOT[state], statusText };
    });
  }, [entries, scope, today, schedule, calendar]);
  const legend = [
    { dot: DPR_SHEET_DAY_DOT.submitted, label: "Submitted" },
    { dot: DPR_SHEET_DAY_DOT.draft, label: "Draft" },
    { dot: DPR_SHEET_DAY_DOT.missing, label: "Missing" },
    ...(dailyScope ? [] : [{ dot: DPR_SHEET_DAY_DOT.notDue, label: "Not a recording day" }]),
  ];

  /* ── The four figures ──────────────────────────────────────────────────────────────────── */

  const coverLabel = coverWindow ? coverText : validDate ? dprShortDate(date) : "this day";
  /** The Actual column's period, short enough for its heading: "15–21 Nov", "29 Nov–5 Dec", "21 Nov". */
  const actualPeriod = (() => {
    if (!validDate) return "day";
    if (!coverWindow) return dprShortDate(date);
    const start = parseIsoDate(cover.startDate);
    const end = parseIsoDate(cover.endDate);
    if (!start || !end) return dprShortDate(date);
    return start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear()
      ? `${start.getDate()}–${dprShortDate(cover.endDate)}`
      : `${dprShortDate(cover.startDate)}–${dprShortDate(cover.endDate)}`;
  })();
  /**
   * The sheet against its plan: each open planned line's actual over its plan (capped at all of
   * it), averaged over the lines — they are in different units, so never added.
   */
  const achievedPct = useMemo(() => {
    const open = plannedItems.filter((item) => !completed.has(item.id));
    if (open.length === 0) return null;
    const share = open.reduce((sum, item) => {
      const planned = plannedFor(item.id);
      return sum + (planned > 0 ? Math.min(1, Math.max(0, lineQty.get(item.id) ?? 0) / planned) : 0);
    }, 0);
    return (share / open.length) * 100;
  }, [plannedItems, completed, plannedFor, lineQty]);
  const crewTotal = sheet.manpower.reduce((sum, row) => sum + (dprWholeHeadcount(row.count) ?? 0), 0);
  const tradesNamed = sheet.manpower.filter((row) => row.trade.trim()).length;

  const barText = locked
    ? `This sheet is submitted and locked${lockedBy ? ` (by ${lockedBy})` : ""}. Only a DPR approver can reopen it.`
    : !canRecord
      ? "Read only — you can see this sheet but not record against it."
      : statusKey === "reopened"
        ? "Reopened for editing — resubmit when done."
        : statusKey === "draft"
          ? "A draft — it counts in progress only once it is submitted."
          : "Not filed yet — save a draft, or submit when the day is complete.";

  const sheetShown = useMemo(() => dprColumnsShown(settings.hiddenColumns, "record-sheet"), [settings.hiddenColumns]);
  const completedShown = useMemo(() => dprColumnsShown(settings.hiddenColumns, "record-completed-lines"), [settings.hiddenColumns]);
  const tableContext: SheetTableContext = {
    shown: sheetShown,
    itemById,
    scopeItems,
    scopeHeadings,
    onUseHeading: takeHeading,
    breakdown,
    editable,
    decimalsFor,
    plannedFor,
    doneBefore: (id) => actualsBefore.total(id),
    lineQty,
    tolerancePct: settings.tolerancePct,
    rolledPlanned,
    rolledDone,
    rolledToday,
    placed: layout.placed,
    onEditRow: editRow,
    onRemoveRow: removeRow,
    onRemoveBranch: removeBranch,
    onPick: pickLine,
    onToggle: toggleLine,
  };

  /* ── Render ────────────────────────────────────────────────────────────────────────────── */

  return (
    <DprPageShell>
      <DprDayHeader
        onBack={onBack}
        mappingId={mappingId}
        icon={RECORD_TAB.icon}
        backLabel={backLabel}
        projectName={projectName}
        pill={{ ...STATUS_PILL[statusKey], title: lockedBy ? `Submitted by ${lockedBy}` : undefined }}
        title={existing ? "Edit daily progress" : "Record progress"}
        scope={scope}
        onScope={(next) => onSheetChange({ scope: next })}
        date={date}
        onDate={(next) => onSheetChange({ date: next })}
        max={today}
        dateId="dpr-date"
        previous={previousDay}
        next={nextDay}
        previousLabel={dailyScope ? "Previous working day" : "Previous recording day"}
        nextLabel={dailyScope ? "Next working day" : "Next recording day"}
        jump={{
          label: "Latest",
          date: latestDay,
          title: `The latest ${dailyScope ? "working" : "recording"} day — ${dprWeekdayDate(latestDay)}`,
        }}
        badges={
          <>
            <DprHeaderBadge
              title={`${scope} is recorded ${scheduleWords} — set under Daily Progress › Settings › Recording schedule.`}
            >
              Recorded {scheduleWords}
            </DprHeaderBadge>
            {coverWindow ? (
              <DprHeaderBadge
                tone="slate"
                title={`Planned on this sheet is the plan for ${coverText}, the days since the last recording day.`}
              >
                Covers {coverText}
              </DprHeaderBadge>
            ) : null}
            {validDate && !isRecordingDay ? (
              // Off the schedule: still recordable, but say when this scope's sheet is expected.
              <DprHeaderBadge tone="amber" title={`${scope} is recorded ${scheduleWords}`}>
                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                {calendar.isWorkingDay(date) ? "Not a recording day" : "Not a working day"}
                {jumpTarget && jumpTarget !== date ? (
                  <button
                    type="button"
                    className="ml-1 rounded font-bold underline underline-offset-2 hover:text-amber-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => onSheetChange({ date: jumpTarget })}
                  >
                    Go to {dprShortDate(jumpTarget)}
                  </button>
                ) : null}
              </DprHeaderBadge>
            ) : null}
            <Button asChild variant="outline" size="sm" className="h-8 rounded-lg px-3 text-xs font-semibold">
              <Link href={dprHref(`${DPR_BASE_PATH}/targets`, mappingId)}>
                <CalendarRange className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Projections
              </Link>
            </Button>
          </>
        }
      >
        <DprDayStrip days={recentDays} selected={date} onSelect={(day) => onSheetChange({ date: day })} legend={legend} />
      </DprDayHeader>

      {!canRecord ? (
        <DprReportCallout tone="warning" title="Read only">
          You can read this register but not record against it. Ask for the Add action on{" "}
          {DPR_PERMISSION_RESOURCE}.
        </DprReportCallout>
      ) : null}

      {existing?.sitePush ? (
        // Pushed from Site progress: the figures came from the site's daily entries. The sheet is
        // still checked here as any other — manpower, explanations for planned lines left at zero.
        <DprReportCallout
          tone="info"
          title={`Figures pushed from site progress${existing.sitePush.pushedByName ? ` by ${existing.sitePush.pushedByName}` : ""}`}
        >
          {existing.sitePush.lines.length} BOQ line{existing.sitePush.lines.length === 1 ? "" : "s"} carry the
          site&apos;s total for{" "}
          {existing.sitePush.window.startDate === existing.sitePush.window.endDate
            ? dprShortDate(existing.sitePush.window.startDate)
            : `${dprShortDate(existing.sitePush.window.startDate)} – ${dprShortDate(existing.sitePush.window.endDate)}`}
          {existing.sitePush.manpower && existing.sitePush.manpower.length > 0 && !existing.sitePush.manpowerKept
            ? existing.sitePush.window.startDate === existing.sitePush.window.endDate
              ? ", and the manpower is the site's headcount for the day"
              : ", and the manpower is the site's man-days for those days"
            : ""}
          .{locked ? "" : " Check the sheet and anything else the day needs, then submit."}
        </DprReportCallout>
      ) : null}

      {/* ── The plan, the sheet and its crew, at a glance ────────────────────────────────────── */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border/60 bg-border/60 shadow-sm lg:grid-cols-4">
        <DprKpiCard
          label={`Planned ${coverLabel}`}
          value={`${plannedItems.length} BOQ line${plannedItems.length === 1 ? "" : "s"}`}
          detail={
            plannedItems.length === 0
              ? "Nothing planned — record what was done"
              : `${openPlannedCount} to record${completed.size > 0 ? ` · ${completed.size} already complete` : ""}`
          }
        />
        <DprKpiCard
          label="Achieved vs plan"
          value={achievedPct === null ? "—" : `${formatQtyAt(achievedPct, 1)}%`}
          valueClassName="text-emerald-700 dark:text-emerald-300"
          info="Each planned line's actual on this sheet against its plan for the sheet's days, capped at all of it, averaged over the planned lines still open. Lines are in different units, so their quantities are never added."
        >
          {achievedPct !== null ? <DprKpiBar pct={achievedPct} /> : null}
        </DprKpiCard>
        <DprKpiCard
          label="Lines entered"
          value={`${enteredCount} / ${sheet.rows.length}`}
          valueClassName="text-indigo-700 dark:text-indigo-300"
          detail={sheet.rows.length === 0 ? "Add the BOQ lines worked on" : "An actual on every row — 0 if no work"}
        />
        <DprKpiCard
          label={coverWindow ? "Man-days on the sheet" : "Manpower on site"}
          value={String(crewTotal)}
          detail={
            tradesNamed > 0
              ? `${tradesNamed} trade${tradesNamed === 1 ? "" : "s"}`
              : "Needed once any work is recorded"
          }
        />
      </div>

      {/* ── The work done: BOQ lines over their sub-items ──────────────────────────────────────── */}
      <DprWorkCard
        title={`Work done — ${coverWindow ? coverText : validDate ? dprWeekdayDate(date) : "this day"}`}
        info={<InfoTip label="About the work done">{WORK_DONE_HELP}</InfoTip>}
        subtitle={`${sheet.rows.length} line${sheet.rows.length === 1 ? "" : "s"}, ${enteredCount} with a quantity entered. Sub-items roll up to their BOQ line.`}
        toolbar={
          scopeItems.length > 0 ? (
            <>
              {sheet.rows.length > 1 ? (
                <DprRowFilter
                  value={rowFilter}
                  onChange={setRowFilter}
                  ariaLabel="Filter BOQ lines or sub-items"
                  placeholder="Filter BOQ or sub-item…"
                />
              ) : null}
              {foldableIds.length > 0 && layout.blocks.length + layout.loose.length > 1 ? (
                <DprFoldAllButton
                  anyFolded={anyFolded}
                  noun="BOQ line"
                  onClick={() => setCollapsedIds(anyFolded ? new Set() : new Set(foldableIds))}
                />
              ) : null}
              {editable ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 rounded-lg border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                  onClick={addBlankRow}
                  title="A new row at the foot of the table: pick the BOQ line worked, then enter its actual"
                >
                  <ListPlus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  Add BOQ line
                </Button>
              ) : null}
            </>
          ) : null
        }
      >
        {scopeItems.length === 0 ? (
          <PmEmptyState
            icon={ClipboardList}
            title={`No ${scope} BOQ lines on this project`}
            description={`BOQ items are read as ${scope} when their Scope 2 column says so. Import or tag them first.`}
          />
        ) : (
          <>
            {plannedItems.length === 0 && !existing ? (
              <p className="border-b border-border/60 bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
                Nothing is planned for {scope} {coverWindow ? `in ${coverText}` : "on this date"}. Record what was actually done — a
                projection is a reference, not a precondition. Plans are set in{" "}
                <Link href={dprHref(`${DPR_BASE_PATH}/targets`, mappingId)} className="underline underline-offset-2">
                  Projections
                </Link>
                .
              </p>
            ) : null}
            {plannedItems.length > 0 && openPlannedCount === 0 && !locked ? (
              <p className="border-b border-border/60 bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
                Everything planned for {scope} {coverWindow ? `in ${coverText}` : "on this date"} was already finished before it — see
                Already complete below. Record anything else that was done.
              </p>
            ) : null}
            <SheetTable
              blocks={layout.blocks}
              loose={layout.loose}
              collapsedIds={collapsedIds}
              filter={rowFilter}
              ctx={tableContext}
              plannedTitle={
                coverWindow
                  ? `Planned ${coverText}, since the last recording day, from Projections`
                  : "Planned for this day, from Projections"
              }
              actualHead={`Actual (${actualPeriod})`}
            />
            {editable && completedOffSheet.length > 0 ? (
              <DprCompletedLines
                shown={completedShown}
                items={completedOffSheet}
                completed={completed}
                open={showCompleted}
                onToggle={() => setShowCompleted((value) => !value)}
                planned={plannedFor}
                doneBefore={(id) => actualsBefore.total(id)}
                decimalsFor={decimalsFor}
                onAdd={(boqItemId) => {
                  const row = blankRow(boqItemId);
                  scrollToRow.current = row.id;
                  edit((previous) => ({
                    ...previous,
                    // The blank row a fresh sheet opens with makes way for the line added back.
                    rows: [...previous.rows.filter((candidate) => candidate.boqItemId || !isUntouchedRow(candidate)), row],
                  }));
                }}
              />
            ) : null}
          </>
        )}
      </DprWorkCard>

      {/* ── Manpower, plant, and the weather and diary: three compact cards ─────────────────── */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
        <DprCompactManpowerCard
          rows={sheet.manpower}
          editable={editable}
          trades={settings.trades}
          title={coverWindow ? "Manpower (man-days)" : "Manpower on site"}
          subtitle={(total) =>
            coverWindow
              ? total > 0
                ? `Man-days by trade · ${total} over ${coverText}`
                : "Man-days by trade"
              : total > 0
                ? `Headcount by trade · ${total} on site`
                : "Headcount by trade"
          }
          info="Headcount by trade, each a whole number above zero — required when any work is recorded. On a sheet covering several days it is each trade's man-days, the daily headcounts added up, as Site progress pushes it."
          emptyText={{ editable: "Add each trade on site.", readOnly: "None was recorded on this sheet." }}
          onEdit={editManpower}
          onAdd={() =>
            edit((previous) => ({ ...previous, manpower: [...previous.manpower, { id: nanoid(), trade: "", count: "" }] }))
          }
          onRemove={(id) =>
            edit((previous) => ({ ...previous, manpower: previous.manpower.filter((candidate) => candidate.id !== id) }))
          }
        />
        <DprCompactPlantCard
          rows={sheet.equipment}
          editable={editable}
          equipmentTypes={settings.equipmentTypes}
          info={`What was on site and how long it worked: units deployed (blank counts as one), running and idle hours — together no more than 24 a day for each unit deployed${coverWindow ? `, over the ${coverDays} days this sheet covers` : ""}.`}
          emptyText={{ editable: "Add each machine used.", readOnly: "None was recorded on this sheet." }}
          onEdit={editEquipment}
          onAdd={() =>
            edit((previous) => ({
              ...previous,
              equipment: [...previous.equipment, { id: nanoid(), name: "", deployed: "1", runningHours: "", idleHours: "" }],
            }))
          }
          onRemove={(id) =>
            edit((previous) => ({ ...previous, equipment: previous.equipment.filter((candidate) => candidate.id !== id) }))
          }
        />
        <DprCompactDiaryCard
          value={sheet}
          editable={editable}
          weatherOptions={settings.weatherOptions}
          maxLostHours={settings.shiftHours * coverDays}
          idPrefix="dpr-diary"
          info={`The basis for any delay the day caused. Weather is optional — chosen from the list under Daily Progress › Settings; press the chosen one again to clear it. Time lost above zero needs a reason, up to the ${settings.shiftHours}-hour shift${coverWindow ? ` for each of the ${coverDays} days this sheet covers` : ""}. A planned line left at zero needs a row remark or a hindrance.`}
          remarksPlaceholder="General remarks for the day…"
          onChange={(patch) => edit((previous) => ({ ...previous, ...patch }))}
        />
      </div>

      {/* ── Worth checking ─────────────────────────────────────────────────────────────────── */}
      <DprFindingsList
        title="Worth checking on this sheet"
        info="From the entries above. Hints only: what stops a submit is listed when you submit."
        empty="Nothing on this sheet needs a second look."
        findings={findings.map((finding) => ({ key: finding.key, tone: finding.tone, title: finding.title, detail: finding.detail, mark: finding.mark }))}
      />

      {/* What blocks a submit, then what needs a second look — just above the bar that submits. */}
      <div ref={messagesRef}>
        {messages ? (
          <DprMessages
            errors={messages.errors}
            warnings={messages.warnings}
            errorTitle="Fix these before submitting"
            warningTitle={
              messages.errors.length > 0 ? "Also check" : "Check these, then press “Submit anyway”"
            }
          />
        ) : null}
      </div>

      {/* ── The sheet's actions, pinned to the bottom ─────────────────────────────────────── */}
      <DprStatusBar status={barText} dirty={editable && dirty}>
        {locked ? (
          canReopen ? (
            <Button
              className="h-9 rounded-lg bg-amber-500 text-xs font-semibold text-white shadow-sm hover:bg-amber-600"
              disabled={isSaving}
              onClick={() => void handleReopen()}
            >
              {isSaving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Unlock className="mr-1.5 h-3.5 w-3.5" />}
              Reopen (approver)
            </Button>
          ) : null
        ) : canRecord ? (
          <>
            {dirty ? (
              <Button
                variant="outline"
                className="h-9 rounded-lg text-xs font-semibold"
                disabled={isSaving}
                onClick={() => loadForDate()}
              >
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                <span className="sm:hidden">Discard</span>
                <span className="hidden sm:inline">Discard changes</span>
              </Button>
            ) : null}
            <Button
              variant="outline"
              className="h-9 rounded-lg border-slate-300 text-xs font-semibold"
              disabled={isSaving || isLoading}
              onClick={() => void handleSave("Draft")}
            >
              Save draft
            </Button>
            <Button
              className="h-9 rounded-lg bg-indigo-600 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700"
              disabled={isSaving || isLoading}
              onClick={() => void handleSave("Submitted")}
            >
              {isSaving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Send className="mr-1.5 h-3.5 w-3.5" />}
              {confirming ? "Submit anyway" : "Submit"}
            </Button>
          </>
        ) : null}
      </DprStatusBar>
    </DprPageShell>
  );
}

/* ── The work table ─────────────────────────────────────────────────────────────────────────── */

type SheetTreeRow = DprTreeRow<RowState>;

/** A BOQ line (depth 0) as the table draws it, and everything under it. */
interface SheetBlock {
  line: SheetTreeRow;
  under: SheetTreeRow[];
}

/** What every row of the table reads, gathered once. */
interface SheetTableContext {
  itemById: ReadonlyMap<string, DprBoqItem>;
  scopeItems: readonly DprBoqItem[];
  breakdown: DprBreakdown;
  editable: boolean;
  decimalsFor: (unit: string) => number;
  plannedFor: (boqItemId: string) => number;
  doneBefore: (boqItemId: string) => number;
  /** Today's work per line, across its rows. */
  lineQty: ReadonlyMap<string, number>;
  tolerancePct: number;
  rolledPlanned: ReadonlyMap<string, number>;
  rolledDone: ReadonlyMap<string, number>;
  rolledToday: ReadonlyMap<string, number>;
  /** The row drawn in place for each leaf: a loose row for the same leaf is a second one. */
  placed: ReadonlyMap<string, RowState>;
  onEditRow: (id: string, patch: Partial<RowState>) => void;
  onRemoveRow: (id: string) => void;
  onRemoveBranch: (lineId: string) => void;
  onPick: (row: RowState, boqItemId: string) => void;
  onToggle: (lineId: string) => void;
  /** BOQ rows with no quantity, read as headings, and what makes one a line when it is picked. */
  scopeHeadings: readonly DprBoqItem[];
  onUseHeading?: (boqItemId: string) => void;
  /** Whether a column shows (Settings › Columns, table "record-sheet"); SL No, the line, Actual and Remove always do. */
  shown: (column: SheetColumn) => boolean;
}

/** The sheet's columns, as Settings › Columns names them ("record-sheet"). */
type SheetColumn = "slNo" | "line" | "unit" | "planned" | "doneBoq" | "actual" | "remarks" | "remove";

/** The fixed columns' widths (px); SL No sizes to the longest number and the line takes what is left. */
const SHEET_WIDTH: Partial<Record<SheetColumn, number>> = {
  // Wide enough for "SQ.MTRS."; a longer unit wraps rather than being cut off.
  unit: 96,
  planned: 104,
  doneBoq: 150,
  // The day column: room for "ACTUAL (29 NOV–5 DEC)".
  actual: 176,
  remarks: 200,
  remove: 44,
};

/** A leaf's text for the filter: its own SL No and description, and every line above it. */
const nodeText = (node: DprBreakdownNode): string =>
  [...node.ancestors.map((ancestor) => `${ancestor.slNo} ${ancestor.description}`), `${node.slNo} ${node.description}`]
    .join("\n")
    .toLowerCase();

/** Indentation for a breakdown level, in the BOQ line column. */
const indentFor = (depth: number): number => Math.max(0, depth) * 16;

function SheetTable({
  blocks,
  loose,
  collapsedIds,
  filter,
  ctx,
  plannedTitle,
  actualHead,
}: {
  blocks: readonly SheetBlock[];
  loose: readonly RowState[];
  collapsedIds: ReadonlySet<string>;
  filter: string;
  ctx: SheetTableContext;
  plannedTitle: string;
  actualHead: string;
}) {
  const query = filter.trim().toLowerCase();
  /** Under a filter: the leaves that match, and so the blocks and groups shown. */
  const matching = useMemo(() => {
    if (!query) return null;
    const ids = new Set<string>();
    for (const block of blocks) {
      for (const entry of [block.line, ...block.under]) {
        if (entry.node.isLeaf && nodeText(entry.node).includes(query)) ids.add(entry.node.id);
      }
    }
    return ids;
  }, [blocks, query]);
  const shows = (node: DprBreakdownNode): boolean =>
    !matching || (node.isLeaf ? matching.has(node.id) : ctx.breakdown.leavesUnder(node.id).some((leaf) => matching.has(leaf.id)));
  const shownBlocks = blocks.filter((block) => shows(block.line.node));
  const slWidth = dprSlNoColumnWidth([
    ...blocks.map((block) => block.line.node.slNo),
    ...loose.map((row) => ctx.itemById.get(row.boqItemId)?.boqSlNo),
  ]);
  const { shown } = ctx;
  /** The fixed columns shown, in order (SL No and the line come first, always). */
  const fixedColumns = (["unit", "planned", "doneBoq", "actual", "remarks", "remove"] as const).filter((column) => shown(column));
  const minWidth = slWidth + 300 + fixedColumns.reduce((sum, column) => sum + (SHEET_WIDTH[column] ?? 0), 0);

  if (blocks.length === 0 && loose.length === 0) {
    return <p className="px-4 py-8 text-center text-sm text-muted-foreground">No lines yet. Add the BOQ lines worked on this day.</p>;
  }
  if (matching && shownBlocks.length === 0 && loose.length === 0) {
    return <p className="px-4 py-8 text-center text-sm text-muted-foreground">No line on this sheet matches “{filter.trim()}”.</p>;
  }
  return (
    // On a phone the BOQ line column stays pinned while the figures scroll beside it (DPR_PIN_*).
    <Table
      stickyHeader
      containerClassName="max-h-[70vh]"
      className={cn("table-fixed", DPR_PIN_TABLE)}
      // The line column keeps at least 300 px beside the columns shown.
      style={{ minWidth }}
    >
      <colgroup>
        {/* Wide enough for the longest SL No, so a sub-item's number is never cut short. */}
        <col style={{ width: slWidth }} />
        <col className={DPR_PIN_COL} />
        {fixedColumns.map((column) => (
          <col key={column} style={{ width: SHEET_WIDTH[column] }} />
        ))}
      </colgroup>
      <TableHeader>
        <TableRow className="bg-muted/40 hover:bg-muted/40">
          <TableHead className={DPR_TABLE_HEAD}>SL No</TableHead>
          <TableHead className={cn(DPR_TABLE_HEAD, DPR_PIN_HEAD)}>BOQ line / sub-item</TableHead>
          {shown("unit") ? <TableHead className={DPR_TABLE_HEAD}>Unit</TableHead> : null}
          {shown("planned") ? (
            <TableHead className={cn(DPR_TABLE_HEAD, "text-right")} title={plannedTitle}>
              Planned
            </TableHead>
          ) : null}
          {shown("doneBoq") ? (
            <TableHead
              className={cn(DPR_TABLE_HEAD, "text-right")}
              title="Submitted before this sheet, of the BOQ quantity; the bar adds today"
            >
              Done / BOQ
            </TableHead>
          ) : null}
          <TableHead className={cn(DPR_TABLE_HEAD, DPR_TODAY_HEAD, "truncate text-right")} title={actualHead}>
            {actualHead}
          </TableHead>
          {shown("remarks") ? <TableHead className={DPR_TABLE_HEAD}>Remarks</TableHead> : null}
          <TableHead className="text-right">
            <span className="sr-only">Remove</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {shownBlocks.map((block) => {
          const folded = !matching && !block.line.node.isLeaf && collapsedIds.has(block.line.node.id);
          const under = folded ? [] : block.under.filter((entry) => shows(entry.node));
          return (
            <BlockRows key={block.line.node.id} block={block} under={under} folded={folded} ctx={ctx} />
          );
        })}
        {loose.map((row, index) => (
          <LooseRow key={row.id} row={row} index={index} ctx={ctx} />
        ))}
      </TableBody>
    </Table>
  );
}

/** One BOQ line's rows: the line, then what is under it, level by level. */
function BlockRows({
  block,
  under,
  folded,
  ctx,
}: {
  block: SheetBlock;
  under: readonly SheetTreeRow[];
  folded: boolean;
  ctx: SheetTableContext;
}) {
  const { node, row } = block.line;
  if (node.isLeaf && row) {
    // A BOQ line with no sub-items: entered on itself.
    return <LeafRow node={node} row={row} ctx={ctx} />;
  }
  const leaves = block.under.filter((entry) => entry.row);
  const enteredToday = leaves.filter((entry) => (entry.row?.actual ?? "").trim() !== "").length;
  return (
    <>
      <GroupRow
        node={node}
        ctx={ctx}
        folded={folded}
        leafCount={leaves.length}
        enteredToday={enteredToday}
      />
      {under.map((entry) =>
        entry.node.isLeaf && entry.row ? (
          <LeafRow key={entry.node.id} node={entry.node} row={entry.row} ctx={ctx} />
        ) : (
          <GroupRow key={entry.node.id} node={entry.node} ctx={ctx} folded={false} leafCount={0} enteredToday={0} />
        ),
      )}
    </>
  );
}

/** Done before over the BOQ quantity, a bar adding today, and where that leaves the line. */
function StandingCell({
  boqQty,
  doneBefore,
  sheetQty,
  unit,
  decimals,
  tolerancePct,
}: {
  boqQty: number;
  doneBefore: number;
  sheetQty: number;
  unit: string;
  decimals: number;
  tolerancePct: number;
}) {
  const standing = dprSheetBoqState({ boqQty, doneBefore, sheetQty, tolerancePct });
  const withToday = standing
    ? standing.withTodayPct >= 100 - 1e-9
      ? Math.round(standing.withTodayPct)
      : Math.min(99, Math.round(standing.withTodayPct))
    : 0;
  return (
    <TableCell
      className="py-1.5 text-right"
      title={
        boqQty > 0
          ? `${formatQtyAt(doneBefore, decimals)} of ${formatQtyAt(boqQty, decimals)} ${unit} before this sheet${
              standing ? `; ${formatQtyAt(standing.total, decimals)} with today` : ""
            }`
          : undefined
      }
    >
      {/* Figure, bar and share stacked inside the height of the row's inputs, so the row stays one line tall. */}
      <div className="flex min-w-0 flex-col items-end gap-px">
        <span className="max-w-full truncate text-[12.5px] font-bold leading-[14px] tabular-nums">
          {formatQtyAt(doneBefore, decimals)}
          {boqQty > 0 ? <span className="text-muted-foreground"> / {formatQtyAt(boqQty, decimals)}</span> : null}
        </span>
        {standing ? (
          <>
            <span className="relative h-1 w-20 max-w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <i
                className="absolute inset-y-0 left-0 rounded-full"
                style={{ width: `${standing.beforePct}%`, backgroundColor: "#94a3b8" }}
              />
              <i
                className="absolute inset-y-0 rounded-full"
                style={{
                  left: `${standing.beforePct}%`,
                  width: `${Math.max(0, Math.min(100, standing.withTodayPct) - standing.beforePct)}%`,
                  backgroundImage: "linear-gradient(90deg, #34d399, #059669)",
                }}
              />
            </span>
            <span
              className={cn(
                "max-w-full truncate text-[10px] font-extrabold leading-[11px]",
                standing.overBoq ? "text-rose-600" : "text-emerald-700",
              )}
            >
              {standing.overBoq ? "Over BOQ" : `→ ${withToday}% with today`}
            </span>
          </>
        ) : null}
      </div>
    </TableCell>
  );
}

/** Planned on the sheet; "—" where nothing is planned. */
function PlannedCell({ planned, decimals }: { planned: number; decimals: number }) {
  return (
    <TableCell className="truncate text-right text-sm tabular-nums">
      {planned > 0 ? formatQtyAt(planned, decimals) : <span className="font-extrabold text-muted-foreground/50">—</span>}
    </TableCell>
  );
}

/** The actual and the remark on a row: boxes while the sheet can change, the figures once it is locked. */
function EntryCells({
  row,
  label,
  item,
  ctx,
}: {
  row: RowState;
  label: string;
  item: DprBoqItem | undefined;
  ctx: SheetTableContext;
}) {
  const decimals = ctx.decimalsFor(item?.unit ?? "");
  const standing = item
    ? dprSheetBoqState({
        boqQty: item.boqQty,
        doneBefore: ctx.doneBefore(item.id),
        sheetQty: ctx.lineQty.get(item.id) ?? 0,
        tolerancePct: ctx.tolerancePct,
      })
    : null;
  const typed = row.actual.replace(/,/g, "").trim();
  const typedValue = typed === "" ? null : Number(typed);
  const notAQuantity = typedValue !== null && (!Number.isFinite(typedValue) || typedValue < 0);
  // Rose only on a row that adds to the line, when the line would pass its limit.
  const pastLimit = Boolean(standing?.overLimit) && (typedValue ?? 0) > 0;
  const actualNote = pastLimit
    ? `Above BOQ — tolerance ${ctx.tolerancePct}%`
    : notAQuantity
      ? "Not a quantity: a number, zero or more"
      : undefined;
  return (
    <>
      <TableCell className={cn("py-1.5 text-right", DPR_TODAY_CELL)}>
        {ctx.editable ? (
          <>
            <Input
              type="number"
              min={0}
              step={decimals === 0 ? "1" : "0.001"}
              inputMode={decimals === 0 ? "numeric" : "decimal"}
              placeholder="0"
              aria-label={`Actual quantity for ${label}`}
              aria-invalid={pastLimit || notAQuantity || undefined}
              title={actualNote}
              className={cn(
                "h-8 w-full min-w-0 rounded-lg bg-card text-right text-sm font-bold tabular-nums",
                pastLimit || notAQuantity
                  ? "border-rose-300 bg-rose-50 text-rose-700"
                  : typedValue !== null
                    ? "border-indigo-300"
                    : "",
              )}
              value={row.actual}
              onChange={(event) => ctx.onEditRow(row.id, { actual: event.target.value })}
            />
            {actualNote ? <span className="sr-only">{actualNote}</span> : null}
          </>
        ) : (
          <span className="font-extrabold tabular-nums">
            {typed === "" ? "—" : formatQtyAt(dprNumber(row.actual), decimals)}
          </span>
        )}
      </TableCell>
      {ctx.shown("remarks") ? (
      <TableCell className="py-1.5">
        {ctx.editable ? (
          <Input
            className="h-8 w-full min-w-0 rounded-lg text-xs"
            placeholder="Note"
            aria-label={`Remarks for ${label}`}
            value={row.remarks}
            onChange={(event) => ctx.onEditRow(row.id, { remarks: event.target.value })}
          />
        ) : (
          <span className="line-clamp-2 text-xs text-muted-foreground" title={row.remarks || undefined}>
            {row.remarks || "—"}
          </span>
        )}
      </TableCell>
      ) : null}
    </>
  );
}

/** A row of the sheet in place: a BOQ line with no sub-items, or a lowest sub-item under its line. */
function LeafRow({ node, row, ctx }: { node: DprBreakdownNode; row: RowState; ctx: SheetTableContext }) {
  const item = ctx.itemById.get(node.id);
  const unit = item?.unit ?? node.unit;
  const decimals = ctx.decimalsFor(unit);
  const label = item?.boqSlNo || node.slNo || "this line";
  const ownLine = node.depth === 0;
  return (
    <TableRow
      id={`dpr-row-${row.id}`}
      className={cn(ownLine && "border-t-2 border-border/60 bg-muted/30 hover:bg-muted/30")}
    >
      <TableCell className={cn("truncate py-1.5", ownLine && "align-top")}>
        {ownLine ? <DprSlNoPill slNo={item?.boqSlNo || node.slNo} seed={node.id} /> : null}
      </TableCell>
      <TableCell className={cn("py-1.5", DPR_PIN_CELL, ownLine && DPR_PIN_TINT)}>
        {ownLine ? (
          <span className="flex min-w-0 items-center gap-1.5" title={item?.description}>
            <DprBoqTag className="max-sm:hidden" />
            <span className="min-w-0 truncate text-[13px] font-bold">{item?.description || node.description || "BOQ line"}</span>
          </span>
        ) : (
          // A sub-item: indented by its level, a dot where the work is entered, its lines above in the tooltip.
          <span
            className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-medium"
            style={{ paddingLeft: indentFor(node.depth) }}
            title={item ? breakdownTitle(item) : node.description}
          >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" aria-hidden="true" />
            <span className="shrink-0 tabular-nums text-muted-foreground">{node.slNo}</span>
            <span className="min-w-0 truncate">{node.description || "Sub-item"}</span>
          </span>
        )}
      </TableCell>
      {ctx.shown("unit") ? <TableCell className="whitespace-normal break-words text-sm text-muted-foreground">{unit || "—"}</TableCell> : null}
      {ctx.shown("planned") ? <PlannedCell planned={ctx.plannedFor(node.id)} decimals={decimals} /> : null}
      {ctx.shown("doneBoq") ? (
        <StandingCell
          boqQty={item?.boqQty ?? node.qty}
          doneBefore={ctx.doneBefore(node.id)}
          sheetQty={ctx.lineQty.get(node.id) ?? 0}
          unit={unit}
          decimals={decimals}
          tolerancePct={ctx.tolerancePct}
        />
      ) : null}
      <EntryCells row={row} label={label} item={item} ctx={ctx} />
      <TableCell className="py-1.5 text-right">
        {ctx.editable ? <DprRowRemoveButton label={`Remove ${label}`} onClick={() => ctx.onRemoveRow(row.id)} /> : null}
      </TableCell>
    </TableRow>
  );
}

/**
 * A group: a BOQ line split into sub-items (its arrow, or a click on its row, folds or opens it), or
 * a sub-group under one. Its figures are its leaves', rolled up in its own unit; nothing is typed on it.
 */
function GroupRow({
  node,
  ctx,
  folded,
  leafCount,
  enteredToday,
}: {
  node: DprBreakdownNode;
  ctx: SheetTableContext;
  folded: boolean;
  /** On a BOQ line: its rows on the sheet. */
  leafCount: number;
  enteredToday: number;
}) {
  const decimals = ctx.decimalsFor(node.unit);
  const today = ctx.rolledToday.get(node.id) ?? 0;
  const line = node.depth === 0;
  const label = node.slNo || "this BOQ line";
  if (!line) {
    return (
      <TableRow className="bg-muted/10">
        <TableCell />
        <TableCell className={cn("py-1.5", DPR_PIN_CELL, DPR_PIN_TINT_SOFT)}>
          <span
            className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-bold"
            style={{ paddingLeft: indentFor(node.depth) }}
            title={breakdownTitle({ description: node.description, path: node.ancestors.map((a) => `${a.slNo} ${a.description}`.trim()).join(" › ") })}
          >
            <span className="shrink-0 text-muted-foreground" aria-hidden="true">
              ↳
            </span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{node.slNo}</span>
            <span className="min-w-0 truncate">{node.description || "Sub-item"}</span>
          </span>
        </TableCell>
        {ctx.shown("unit") ? <TableCell className="whitespace-normal break-words text-sm text-muted-foreground">{node.unit || "—"}</TableCell> : null}
        {ctx.shown("planned") ? <PlannedCell planned={ctx.rolledPlanned.get(node.id) ?? 0} decimals={decimals} /> : null}
        {ctx.shown("doneBoq") ? (
          <StandingCell
            boqQty={node.qty}
            doneBefore={ctx.rolledDone.get(node.id) ?? 0}
            sheetQty={today}
            unit={node.unit}
            decimals={decimals}
            tolerancePct={ctx.tolerancePct}
          />
        ) : null}
        <TableCell className={cn("text-right text-sm font-extrabold tabular-nums", "bg-indigo-50/30")}>
          {formatQtyAt(today, decimals)}
        </TableCell>
        {ctx.shown("remarks") ? <TableCell className="text-[11px] text-muted-foreground">Sub-group total</TableCell> : null}
        <TableCell />
      </TableRow>
    );
  }
  return (
    <TableRow
      className="cursor-pointer border-t-2 border-border/60 bg-muted/30 hover:bg-muted/60"
      onClick={(event) => {
        if (dprIsRowOwnClick(event)) ctx.onToggle(node.id);
      }}
    >
      <TableCell className="align-top">
        <DprSlNoPill slNo={node.slNo} seed={node.id} />
      </TableCell>
      <TableCell className={cn("align-top", DPR_PIN_CELL, DPR_PIN_TINT)}>
        <span className="flex min-w-0 items-start gap-1.5">
          <button
            type="button"
            onClick={() => ctx.onToggle(node.id)}
            aria-expanded={!folded}
            className="-ml-1 mt-px shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`${folded ? "Show" : "Hide"} the sub-items of ${label}`}
            title={folded ? "Show its sub-items" : "Fold it down to this row"}
          >
            {folded ? <ChevronRight className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
          </button>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-1.5">
              <DprBoqTag className="max-sm:hidden" />
              <span className="min-w-0 truncate text-[13px] font-bold" title={node.description}>
                {node.description || "BOQ line"}
              </span>
            </span>
            {folded ? (
              <span className="mt-0.5 block text-[11px] text-muted-foreground">
                <button
                  type="button"
                  onClick={() => ctx.onToggle(node.id)}
                  className="font-bold text-indigo-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Show {leafCount} sub-item{leafCount === 1 ? "" : "s"}
                </button>
                {enteredToday > 0 ? ` · ${enteredToday} entered` : ""}
              </span>
            ) : null}
          </span>
        </span>
      </TableCell>
      {ctx.shown("unit") ? (
        <TableCell className="whitespace-normal break-words align-top text-sm text-muted-foreground">{node.unit || "—"}</TableCell>
      ) : null}
      {ctx.shown("planned") ? <PlannedCell planned={ctx.rolledPlanned.get(node.id) ?? 0} decimals={decimals} /> : null}
      {ctx.shown("doneBoq") ? (
        <StandingCell
          boqQty={node.qty}
          doneBefore={ctx.rolledDone.get(node.id) ?? 0}
          sheetQty={today}
          unit={node.unit}
          decimals={decimals}
          tolerancePct={ctx.tolerancePct}
        />
      ) : null}
      <TableCell className="bg-indigo-50/60 text-right align-top font-extrabold tabular-nums text-indigo-800">
        {formatQtyAt(today, decimals)}
      </TableCell>
      {ctx.shown("remarks") ? (
        <TableCell className="align-top text-[11px] font-normal text-muted-foreground">Rolled up from its sub-items</TableCell>
      ) : null}
      <TableCell className="py-1.5 text-right align-top">
        {ctx.editable ? (
          <DprRowRemoveButton
            label={`Take ${label} off this sheet — its sub-items' figures go with it`}
            onClick={() => ctx.onRemoveBranch(node.id)}
          />
        ) : null}
      </TableCell>
    </TableRow>
  );
}

/**
 * A row not yet in place: no BOQ line picked, a line no longer in the register, or a second row for
 * a line already on the sheet. It keeps its picker until it has a line of its own.
 */
function LooseRow({ row, index, ctx }: { row: RowState; index: number; ctx: SheetTableContext }) {
  const item = ctx.itemById.get(row.boqItemId);
  const decimals = ctx.decimalsFor(item?.unit ?? "");
  const label = item?.boqSlNo || `new row ${index + 1}`;
  const second = Boolean(item && ctx.placed.get(item.id) && ctx.placed.get(item.id) !== row);
  return (
    <TableRow id={`dpr-row-${row.id}`} className="border-t-2 border-dashed border-border/60">
      <TableCell className="truncate py-1.5">
        {item ? <DprSlNoPill slNo={item.boqSlNo} seed={item.id} /> : <span className="text-muted-foreground">—</span>}
      </TableCell>
      <TableCell className={cn("py-1.5", DPR_PIN_CELL)}>
        <DprBoqPicker
          compact
          showSlNo={false}
          items={ctx.scopeItems}
          headings={ctx.scopeHeadings}
          onUseHeading={ctx.onUseHeading}
          value={row.boqItemId}
          disabled={!ctx.editable}
          ariaLabel={`BOQ line for ${label}`}
          onChange={(boqItemId) => ctx.onPick(row, boqItemId)}
        />
        {second ? (
          <span className="mt-0.5 block text-[11px] font-semibold text-amber-700 dark:text-amber-300">
            Already on the sheet above — merge the two rows into one.
          </span>
        ) : null}
      </TableCell>
      {ctx.shown("unit") ? <TableCell className="whitespace-normal break-words text-sm text-muted-foreground">{item?.unit || "—"}</TableCell> : null}
      {ctx.shown("planned") ? <PlannedCell planned={item ? ctx.plannedFor(item.id) : 0} decimals={decimals} /> : null}
      {!ctx.shown("doneBoq") ? null : item ? (
        <StandingCell
          boqQty={item.boqQty}
          doneBefore={ctx.doneBefore(item.id)}
          sheetQty={ctx.lineQty.get(item.id) ?? 0}
          unit={item.unit}
          decimals={decimals}
          tolerancePct={ctx.tolerancePct}
        />
      ) : (
        <TableCell className="text-right text-sm text-muted-foreground">—</TableCell>
      )}
      <EntryCells row={row} label={label} item={item} ctx={ctx} />
      <TableCell className="py-1.5 text-right">
        {ctx.editable ? <DprRowRemoveButton label={`Remove ${label}`} onClick={() => ctx.onRemoveRow(row.id)} /> : null}
      </TableCell>
    </TableRow>
  );
}
