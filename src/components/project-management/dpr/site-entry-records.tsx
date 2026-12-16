"use client";

/**
 * Site entries — the site's log, laid out as Record progress's (the user, 2026-11-26: "keep log page
 * like this" — Record progress's Progress records — for Site daily entry).
 *
 * `SiteEntryRecordList`: every day the site entered, newest first, one row per scope per day with the
 * items on it, under four figures and the scope, status and search filters. Open shows the day; Edit
 * opens a draft in the daily entry form, and a draft can be deleted (`dprSiteRecordActions`). "Enter
 * site progress" opens the form for a new day.
 *
 * `SiteEntryRecordView`: one day, read — its work by item and sub-item, each item's figure in its
 * own unit, rolled up from the lowest sub-items by share (the site's tree), its manpower, plant and
 * diary, and its history. A submitted day is locked; someone with the Reopen action reopens it.
 *
 * Props only: the page does the writes and the navigation, so both render from fabricated data.
 */

import { Fragment, useMemo, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Eye,
  History,
  ListChecks,
  Lock,
  LockOpen,
  NotebookPen,
  Pencil,
  Plus,
  Trash2,
  Truck,
  Users,
} from "lucide-react";
import { DPR_SCOPES, daysInRange, dprNumber, type DprScope } from "@/lib/project-management-dpr";
import { dprColumnsShown } from "@/lib/project-management-dpr-columns";
import {
  DPR_SITE_STATUSES,
  dprSiteEntryMatches,
  dprSiteEntryStats,
  DPR_SITE_QTY_DECIMALS,
  dprSiteRecordActions,
  indexDprSiteProgress,
  sortDprSiteEntries,
  type DprSiteEntry,
  type DprSiteStatus,
} from "@/lib/project-management-dpr-site";
import { dprSiteBefore, dprSiteItemLabel, rollUpDprSiteChange } from "@/lib/project-management-dpr-site-items";
import type { DprSiteRegister } from "@/components/project-management/dpr/use-dpr-site-register";
import type { DprSiteDataState } from "@/components/project-management/dpr/use-dpr-site-data";
import {
  DPR_TABS,
  dprScopeTone,
  formatDisplayDate,
  formatQty,
  formatQtyFixed,
  formatRangeCompact,
  todayIso,
} from "@/components/project-management/dpr/dpr-shell";
import { ScopeBadge } from "@/components/project-management/dpr/projections-shared";
import {
  DprStat,
  DprStatStrip,
  DprReportCard,
  DprReportZero,
  DprSlNoPill,
  dprSlNoColumnWidth,
  type DprGradient,
} from "@/components/project-management/dpr/reports-parts";
import { DPR_SITE_STATUS_TEXT, DprSiteStatusBadge } from "@/components/project-management/dpr/site-shared";
import {
  DprCommandHeader,
  DprKpiCard,
  DprPhoneCard,
  DprPhoneList,
  DprRowFilter,
  DprScopePills,
  DprWorkCard,
  type DprDayPill,
} from "@/components/project-management/dpr/sheet-parts";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

const LIST_COLOURS: DprGradient = ["#67e8f9", "#0891b2"];
const MANPOWER_COLOURS: DprGradient = ["#93c5fd", "#2563eb"];
const PLANT_COLOURS: DprGradient = ["#fcd34d", "#d97706"];
const DIARY_COLOURS: DprGradient = ["#7dd3fc", "#0284c7"];
const HISTORY_COLOURS: DprGradient = ["#c4b5fd", "#7c3aed"];

/** How many SL Nos the items column shows before "+N". */
const PREVIEW_COUNT = 3;
/** Rows drawn at first, and added by each "Show more". */
const PAGE_SIZE = 40;
const ACTION_BUTTON = "h-8 rounded-[10px] px-2.5 text-xs font-bold";
/** A white-text gradient button, as Record progress draws a record's actions. */
const GRADIENT_BUTTON =
  "keep-light h-9 rounded-[11px] border-0 px-3.5 text-[12.5px] font-extrabold text-white hover:brightness-105 disabled:opacity-50";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

const SITE_ENTRY_TAB = DPR_TABS.find((tab) => tab.key === "siteEntry")!;
const SCOPE_OPTIONS: ReadonlyArray<DprScope | "All"> = ["All", ...DPR_SCOPES];

/** "Sat 21 Nov 2026": the day of the week matters on a site log. */
const dayLabel = (isoDate: string): string => {
  const date = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(date.getTime())) return isoDate || "—";
  return `${date.toLocaleDateString("en-IN", { weekday: "short" })} ${formatDisplayDate(isoDate)}`;
};

/** "today", "yesterday", "5 days ago" — or "" for a day not yet reached or unreadable. */
const agoText = (isoDate: string, today: string): string => {
  if (!isoDate || isoDate > today) return "";
  const days = daysInRange(isoDate, today) - 1;
  if (!Number.isFinite(days) || days < 0) return "";
  return days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
};

/** When something was done, from a Firestore timestamp; "" when unreadable. */
const stampText = (value: unknown): string => {
  const candidate = value as { toDate?: () => Date; seconds?: unknown } | null | undefined;
  let date: Date | null = null;
  if (candidate && typeof candidate.toDate === "function") date = candidate.toDate();
  else if (candidate && typeof candidate.seconds === "number") date = new Date(candidate.seconds * 1000);
  if (!date || Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};

type SiteTree = DprSiteRegister["siteTree"];
type SiteNode = NonNullable<ReturnType<SiteTree["nodes"]["get"]>>;

/** The main item at the top of a line's branch (the line itself for an item without sub-items). */
const rootOf = (tree: SiteTree, id: string): string => tree.nodes.get(id)?.boqItemId ?? id;

/** The day's main items, in register order: their SL Nos for the list, and the items themselves. */
const itemsOf = (entry: DprSiteEntry, tree: SiteTree, order: ReadonlyMap<string, number>) =>
  [...new Set((entry.lines ?? []).map((line) => rootOf(tree, line.boqItemId)))]
    .sort((a, b) => (order.get(a) ?? Number.MAX_SAFE_INTEGER) - (order.get(b) ?? Number.MAX_SAFE_INTEGER))
    .map((id) => ({ id, item: (tree.nodes.get(id) ?? null) as SiteNode | null }));

/** The log's columns, in order (Settings › Columns lists them as "site-entry-records"). */
type LogColumn = "slNo" | "date" | "scope" | "items" | "worked" | "manpower" | "plant" | "status" | "enteredBy" | "action";

const LOG_COLUMNS: readonly LogColumn[] = ["slNo", "date", "scope", "items", "worked", "manpower", "plant", "status", "enteredBy", "action"];

/* ── The log ────────────────────────────────────────────────────────────────────────────────── */

export interface SiteEntryRecordListProps {
  /** `settings`: which columns show (Daily Progress › Settings › Columns). */
  data: Pick<DprSiteRegister, "siteTree" | "isLoading" | "projectName" | "settings">;
  site: Pick<DprSiteDataState, "entries" | "isLoading">;
  /** The project, for the header's path and its way back to Project Management. */
  mappingId?: string;
  /** Site Progress › Record: may enter, edit and delete the site's days; Reopen: may reopen a submitted one. */
  access: { canRecord: boolean; canReopen?: boolean };
  onOpen: (entry: DprSiteEntry) => void;
  /** Edit pressed on a day that is still the site's. */
  onEdit: (entry: DprSiteEntry) => void;
  /** Deletes a draft; resolves true once deleted. The page owns the write, toast and reload. */
  onDelete: (entry: DprSiteEntry) => Promise<boolean>;
  /** The daily entry form for a new day — the empty state's next step too. */
  onEnterDay: () => void;
  /** Defaults to the real today; fixed for a test. */
  today?: string;
}

export function SiteEntryRecordList({
  data,
  site,
  mappingId,
  access,
  onOpen,
  onEdit,
  onDelete,
  onEnterDay,
  today: todayProp,
}: SiteEntryRecordListProps) {
  const [today] = useState(() => todayProp ?? todayIso());
  const [scope, setScope] = useState<DprScope | "All">("All");
  const [status, setStatus] = useState<DprSiteStatus | "All">("All");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [deleting, setDeleting] = useState<DprSiteEntry | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const isLoading = data.isLoading || site.isLoading;

  const tree = data.siteTree;
  const order = useMemo(() => new Map(tree.ordered.map((node, index) => [node.id, index])), [tree]);
  /** Settings › Columns: whether the log shows a column (the phone cards' figures too). */
  const hiddenColumns = data.settings?.hiddenColumns;
  const shownColumn = useMemo(() => dprColumnsShown(hiddenColumns, "site-entry-records"), [hiddenColumns]);
  const columns = LOG_COLUMNS.filter((column) => shownColumn(column));

  // Every filter change starts the list from its top again.
  const changeScope = (next: DprScope | "All") => {
    setScope(next);
    setLimit(PAGE_SIZE);
  };
  const changeStatus = (next: DprSiteStatus | "All") => {
    setStatus(next);
    setLimit(PAGE_SIZE);
  };
  const changeSearch = (next: string) => {
    setSearch(next);
    setLimit(PAGE_SIZE);
  };
  const clearFilters = () => {
    setScope("All");
    setStatus("All");
    setSearch("");
    setLimit(PAGE_SIZE);
  };
  const filtered = scope !== "All" || status !== "All" || search.trim() !== "";

  /** The days the filters keep, newest first. */
  const records = useMemo(() => {
    // A line is on the lowest level; a search finds it by its own words or its main item's.
    const describe = (id: string) => {
      const node = tree.nodes.get(id);
      if (!node) return undefined;
      const root = tree.nodes.get(node.boqItemId);
      return { slNo: `${node.slNo} ${root?.slNo ?? ""}`, description: `${node.description} ${root?.description ?? ""}` };
    };
    return sortDprSiteEntries(
      site.entries
        .filter((entry) => (scope === "All" ? true : entry.scope === scope))
        .filter((entry) => (status === "All" ? true : entry.status === status))
        .filter((entry) => dprSiteEntryMatches(entry, search, describe)),
    );
  }, [site.entries, scope, status, search, tree]);

  /** The four figures, over the days shown. */
  const figures = useMemo(() => {
    const dates = [...new Set(records.map((entry) => entry.date).filter(Boolean))].sort();
    const count = (wanted: DprSiteStatus) => records.filter((entry) => entry.status === wanted).length;
    const stats = records.map(dprSiteEntryStats);
    return {
      days: dates.length,
      period: dates.length > 0 ? formatRangeCompact(dates[0], dates[dates.length - 1]) : "—",
      drafts: count("Draft"),
      submitted: count("Submitted"),
      manDays: stats.reduce((sum, item) => sum + item.headcount, 0),
      lostHours: stats.reduce((sum, item) => sum + item.lostHours, 0),
    };
  }, [records]);

  const shown = records.slice(0, limit);
  const left = records.length - shown.length;

  const handleDelete = async () => {
    const entry = deleting;
    if (!entry) return;
    setIsDeleting(true);
    try {
      if (await onDelete(entry)) setDeleting(null);
    } finally {
      setIsDeleting(false);
    }
  };

  /** The header's pill: where the days shown stand. */
  const pill: DprDayPill = isLoading
    ? { text: "Loading…", className: "bg-muted text-muted-foreground" }
    : site.entries.length === 0
      ? { text: "Nothing entered yet", className: "bg-muted text-muted-foreground" }
      : figures.drafts > 0
        ? { text: `${plural(figures.drafts, "draft")} not submitted`, className: "bg-amber-100 text-amber-800" }
        : { text: "All submitted", className: "bg-emerald-100 text-emerald-800" };

  /** What a day's row says about it, for both the table and the phone card. */
  const describeDay = (entry: DprSiteEntry) => {
    const stats = dprSiteEntryStats(entry);
    const day = dayLabel(entry.date);
    const ago = agoText(entry.date, today);
    const hint = ago === "today" || ago === "yesterday" ? ago : null;
    const dayItems = itemsOf(entry, tree, order);
    const slNos = dayItems.map(({ item }) => item?.slNo || "?");
    const fullList = dayItems
      .map(({ item }) => `${item?.slNo || "—"} ${item?.description ?? "An item no longer in the site's list"}`)
      .join("\n");
    const trades = (entry.manpower ?? []).map((row) => `${row.trade} ${formatQty(dprNumber(row.count))}`).join(", ");
    const plant = (entry.equipment ?? [])
      .map((row) => `${row.name}: ${formatQty(dprNumber(row.runningHours))} h running`)
      .join("\n");
    const what = `the ${entry.scope} site entry of ${day}`;
    return { stats, day, hint, dayItems, slNos, fullList, trades, plant, what, actions: dprSiteRecordActions(entry, access) };
  };

  return (
    <div className="min-w-0 space-y-4">
      <DprCommandHeader
        mappingId={mappingId}
        icon={SITE_ENTRY_TAB.icon}
        projectName={data.projectName}
        pill={pill}
        title={SITE_ENTRY_TAB.label}
        controls={
          <DprScopePills
            value={scope}
            options={SCOPE_OPTIONS}
            onChange={changeScope}
            labelOf={(option) => (option === "All" ? "All scopes" : option)}
          />
        }
        badges={
          access.canRecord ? (
            <Button
              size="sm"
              className="h-8 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700"
              onClick={onEnterDay}
            >
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              Enter site progress
            </Button>
          ) : null
        }
      />

      {/* ── The days shown, at a glance ────────────────────────────────────────────────────── */}
      {!isLoading ? (
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border/60 bg-border/60 shadow-sm lg:grid-cols-4">
          <DprKpiCard
            label="Entries"
            value={String(records.length)}
            detail={
              records.length === 0
                ? "None in this view"
                : figures.drafts > 0
                  ? `${plural(figures.drafts, "draft")} not submitted`
                  : "All submitted"
            }
          />
          <DprKpiCard
            label="Period"
            value={figures.period}
            detail={figures.days > 0 ? `${plural(figures.days, "day")} with an entry` : "No entries"}
          />
          <DprKpiCard
            label="Submitted"
            value={String(figures.submitted)}
            valueClassName="text-emerald-700 dark:text-emerald-300"
            detail={figures.drafts > 0 ? `${plural(figures.drafts, "draft")} still open` : "No drafts open"}
          />
          <DprKpiCard
            label="Manpower"
            value={formatQty(figures.manDays)}
            valueClassName="text-indigo-700 dark:text-indigo-300"
            detail={figures.lostHours > 0 ? `Man-days · ${formatQty(figures.lostHours)} h lost` : "Man-days"}
          />
        </div>
      ) : null}

      {/* ── The days: newest first ──────────────────────────────────────────────────────────── */}
      <DprWorkCard
        title="Site entries — newest first"
        info={
          <InfoTip label="About site entries">
            One entry per scope per day — what the site entered on Site daily entry. Open it to see its work, manpower,
            plant and diary. Edit opens a draft in the daily form. Once submitted it is locked; someone with the Reopen
            action on Site progress can reopen it for a correction. Only a draft can be deleted.
          </InfoTip>
        }
        subtitle={
          isLoading
            ? "Loading…"
            : `${plural(records.length, "entry", "entries")}${filtered ? ` of ${site.entries.length}` : ""} — a tap on one opens it.`
        }
        toolbar={
          <>
            <DprRowFilter
              value={search}
              onChange={changeSearch}
              ariaLabel="Search site entries"
              placeholder="Search date, SL No, item…"
            />
            <Select value={status} onValueChange={(next) => changeStatus(next as DprSiteStatus | "All")}>
              <SelectTrigger aria-label="Status" className="h-8 w-full rounded-lg text-left text-xs sm:w-[10rem]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="All">All statuses</SelectItem>
                {DPR_SITE_STATUSES.map((option) => (
                  <SelectItem key={option} value={option}>
                    {DPR_SITE_STATUS_TEXT[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        }
      >
        {isLoading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="h-12 animate-pulse rounded bg-muted/50" />
            ))}
          </div>
        ) : site.entries.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <p className="text-sm font-semibold">No site progress entered yet</p>
            <p className="max-w-md text-xs text-muted-foreground">
              Each day&apos;s site entry for a scope shows here once it is saved — as a draft or submitted.
            </p>
            {access.canRecord ? (
              <Button size="sm" className="mt-1" onClick={onEnterDay}>
                <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" /> Enter site progress
              </Button>
            ) : null}
          </div>
        ) : records.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-10 text-center text-sm text-muted-foreground">
            <span>No site entries match these filters.</span>
            {filtered ? (
              <Button size="sm" variant="outline" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : null}
          </div>
        ) : (
          <>
            {/* Phones: a card per day. */}
            <DprPhoneList label="Site entries">
              {shown.map((entry, index) => {
                const row = describeDay(entry);
                return (
                  <DprPhoneCard
                    key={entry.id}
                    lead={<DprSlNoPill slNo={String(index + 1)} seed={entry.id || entry.date} />}
                    title={row.day}
                    hint={row.hint}
                    aside={<DprSiteStatusBadge status={entry.status} />}
                    meta={
                      <>
                        <ScopeBadge scope={entry.scope} />
                        {row.slNos.length === 0 ? (
                          <span className="text-[11px] text-muted-foreground">No work entered</span>
                        ) : (
                          <span className="flex min-w-0 items-center gap-1" title={row.fullList || undefined}>
                            {row.dayItems.slice(0, PREVIEW_COUNT).map(({ id, item }) => (
                              <DprSlNoPill key={id} slNo={item?.slNo || "?"} seed={id} />
                            ))}
                            {row.slNos.length > PREVIEW_COUNT ? (
                              <span className="text-[11px] font-bold text-muted-foreground">+{row.slNos.length - PREVIEW_COUNT}</span>
                            ) : null}
                          </span>
                        )}
                      </>
                    }
                    figures={[
                      ...(shownColumn("worked")
                        ? [{ label: "Worked", value: row.stats.lines === 0 ? "—" : `${row.stats.worked} of ${row.stats.lines}` }]
                        : []),
                      ...(shownColumn("manpower")
                        ? [{ label: "Manpower", value: row.stats.headcount > 0 ? formatQty(row.stats.headcount) : "—", title: row.trades || undefined }]
                        : []),
                      ...(shownColumn("plant")
                        ? [
                            {
                              label: "Plant",
                              value: row.stats.machines > 0 ? `${row.stats.machines} · ${formatQty(row.stats.runningHours)} h` : "—",
                              title: row.plant || undefined,
                            },
                          ]
                        : []),
                    ]}
                    actions={
                      <>
                        <Button
                          size="icon"
                          variant="outline"
                          className="h-8 w-8 rounded-lg"
                          aria-label={`Open ${row.what}`}
                          onClick={() => onOpen(entry)}
                        >
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        {/* On a phone only what can be done shows: there is no hover to say why not. */}
                        {row.actions.edit.allowed ? (
                          <Button
                            size="icon"
                            variant="outline"
                            className="h-8 w-8 rounded-lg"
                            aria-label={`Edit ${row.what}`}
                            onClick={() => onEdit(entry)}
                          >
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        ) : null}
                        {row.actions.remove.allowed ? (
                          <Button
                            size="icon"
                            variant="outline"
                            className="h-8 w-8 rounded-lg text-destructive hover:bg-destructive/10 hover:text-destructive"
                            aria-label={`Delete ${row.what}`}
                            onClick={() => setDeleting(entry)}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        ) : null}
                      </>
                    }
                    onOpen={() => onOpen(entry)}
                  />
                );
              })}
            </DprPhoneList>

            {/* From sm up: one line per day, all of it inside the table — a bounded height under a
                pinned header, and a narrower screen scrolls it sideways. */}
            <div className="hidden sm:block">
              <Table stickyHeader containerClassName="max-h-[65vh]" className="min-w-full">
                <TableHeader>
                  <TableRow>
                    {columns.map((column) => (
                      <Fragment key={column}>
                        {
                          {
                            slNo: <TableHead className="whitespace-nowrap">SL No</TableHead>,
                            date: <TableHead className="whitespace-nowrap">Date</TableHead>,
                            scope: <TableHead className="whitespace-nowrap">Scope</TableHead>,
                            items: <TableHead className="whitespace-nowrap">Items</TableHead>,
                            worked: (
                              <TableHead className="whitespace-nowrap" title="Lines with a figure above zero, of the lines entered">
                                Worked
                              </TableHead>
                            ),
                            manpower: (
                              <TableHead className="whitespace-nowrap text-right" title="Headcount across every trade">
                                Manpower
                              </TableHead>
                            ),
                            plant: (
                              <TableHead className="whitespace-nowrap text-right" title="Machines on site, and their running hours">
                                Plant
                              </TableHead>
                            ),
                            status: <TableHead className="whitespace-nowrap">Status</TableHead>,
                            enteredBy: <TableHead className="whitespace-nowrap">Entered by</TableHead>,
                            action: <TableHead className="whitespace-nowrap text-right">Action</TableHead>,
                          }[column]
                        }
                      </Fragment>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((entry, index) => {
                    const row = describeDay(entry);
                    const preview = `${row.slNos.slice(0, PREVIEW_COUNT).join(" · ")}${
                      row.slNos.length > PREVIEW_COUNT ? ` +${row.slNos.length - PREVIEW_COUNT}` : ""
                    }`;
                    const cells: Record<LogColumn, ReactNode> = {
                      slNo: (
                        <TableCell className="whitespace-nowrap py-1.5">
                          <DprSlNoPill slNo={String(index + 1)} seed={entry.id || entry.date} />
                        </TableCell>
                      ),
                      date: (
                        <TableCell className="whitespace-nowrap text-sm tabular-nums" title={row.day}>
                          <span className="font-bold">{row.day}</span>
                          {row.hint ? <span className="ml-1.5 text-xs text-muted-foreground">{row.hint}</span> : null}
                        </TableCell>
                      ),
                      scope: (
                        <TableCell className="whitespace-nowrap py-1.5">
                          <ScopeBadge scope={entry.scope} />
                        </TableCell>
                      ),
                      items: (
                        <TableCell className="whitespace-nowrap text-sm" title={row.fullList || undefined}>
                          {row.stats.items === 0 ? (
                            <span className="text-muted-foreground">No work entered</span>
                          ) : (
                            <span className="flex min-w-0 items-baseline gap-2">
                              <span className="shrink-0 font-extrabold tabular-nums">{plural(row.stats.items, "item")}</span>
                              <span className="block max-w-[220px] truncate text-xs tabular-nums text-muted-foreground">
                                {preview}
                              </span>
                            </span>
                          )}
                        </TableCell>
                      ),
                      worked: (
                        <TableCell className="whitespace-nowrap text-sm tabular-nums">
                          {row.stats.lines === 0 ? (
                            <span className="text-muted-foreground">—</span>
                          ) : (
                            <>
                              <span className="font-bold">{row.stats.worked}</span>
                              <span className="text-muted-foreground"> of {row.stats.lines}</span>
                            </>
                          )}
                        </TableCell>
                      ),
                      manpower: (
                        <TableCell className="whitespace-nowrap text-right text-sm tabular-nums" title={row.trades || undefined}>
                          {row.stats.headcount > 0 ? (
                            <span className="font-bold">{formatQty(row.stats.headcount)}</span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      ),
                      plant: (
                        <TableCell className="whitespace-nowrap text-right text-sm tabular-nums" title={row.plant || undefined}>
                          {row.stats.machines > 0 ? (
                            <>
                              <span className="font-bold">{row.stats.machines}</span>
                              <span className="text-xs text-muted-foreground"> · {formatQty(row.stats.runningHours)} h</span>
                            </>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      ),
                      status: (
                        <TableCell className="whitespace-nowrap py-1.5">
                          <DprSiteStatusBadge status={entry.status} />
                        </TableCell>
                      ),
                      enteredBy: (
                        <TableCell className="whitespace-nowrap text-sm" title={entry.preparedByName || undefined}>
                          <span className="block max-w-[160px] truncate">{entry.preparedByName || "—"}</span>
                        </TableCell>
                      ),
                      action: (
                        <TableCell className="whitespace-nowrap py-1.5 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              className={ACTION_BUTTON}
                              aria-label={`Open ${row.what}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                onOpen(entry);
                              }}
                            >
                              <Eye className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                              Open
                            </Button>
                            {/* A disabled button takes no pointer events, so its reason sits on a wrapper. */}
                            <span className="inline-flex" title={row.actions.edit.reason ?? `Edit ${row.what}`}>
                              <Button
                                size="sm"
                                variant="outline"
                                className={ACTION_BUTTON}
                                aria-label={`Edit ${row.what}`}
                                disabled={!row.actions.edit.allowed}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onEdit(entry);
                                }}
                              >
                                <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                                Edit
                              </Button>
                            </span>
                            <span className="inline-flex" title={row.actions.remove.reason ?? `Delete ${row.what}`}>
                              <Button
                                size="icon"
                                variant="outline"
                                className="h-8 w-8 rounded-[10px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                                aria-label={`Delete ${row.what}`}
                                disabled={!row.actions.remove.allowed}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setDeleting(entry);
                                }}
                              >
                                <Trash2 className="h-4 w-4" aria-hidden="true" />
                              </Button>
                            </span>
                          </div>
                        </TableCell>
                      ),
                    };
                    return (
                      <TableRow key={entry.id} className="cursor-pointer" onClick={() => onOpen(entry)}>
                        {columns.map((column) => (
                          <Fragment key={column}>{cells[column]}</Fragment>
                        ))}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            {left > 0 ? (
              <div className="flex justify-center border-t border-border/60 px-4 py-3">
                <Button size="sm" variant="outline" onClick={() => setLimit((value) => value + PAGE_SIZE)}>
                  Show {Math.min(PAGE_SIZE, left)} more ({left} left)
                </Button>
              </div>
            ) : null}
          </>
        )}
      </DprWorkCard>

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => (!open ? setDeleting(null) : undefined)}
        destructive
        loading={isDeleting}
        title="Delete this draft?"
        description={
          deleting
            ? `${deleting.scope} · ${dayLabel(deleting.date)} · ${plural((deleting.lines ?? []).length, "line")}, its manpower, plant and diary. It was never submitted. This cannot be undone.`
            : undefined
        }
        confirmLabel="Delete draft"
        onConfirm={handleDelete}
      />
    </div>
  );
}

/* ── One day, read ──────────────────────────────────────────────────────────────────────────── */

export interface SiteEntryRecordViewProps {
  /** `settings`: which columns show (Daily Progress › Settings › Columns). */
  data: Pick<DprSiteRegister, "siteTree" | "decimalsFor" | "isLoading" | "settings">;
  /** The site's days: where all sub-items are needed, a parent's figure on a day counts the days before it. */
  site: Pick<DprSiteDataState, "isLoading" | "entries">;
  /** Null when the address names a day that is no longer there (or not read yet). */
  entry: DprSiteEntry | null;
  access: { canRecord: boolean; canReopen?: boolean };
  onBack: () => void;
  onEdit: (entry: DprSiteEntry) => void;
  /** Resolve true once deleted (the page then returns to the list). */
  onDelete: (entry: DprSiteEntry) => Promise<boolean>;
  /** Make a submitted day a draft again (the Reopen action); resolve true once done. */
  onReopen?: (entry: DprSiteEntry) => Promise<boolean>;
  /** Defaults to the real today; fixed for a test. */
  today?: string;
}

export function SiteEntryRecordView(props: SiteEntryRecordViewProps) {
  const { data, site, entry, onBack } = props;
  if (!entry && (data.isLoading || site.isLoading)) {
    return (
      <div className="space-y-4">
        <BackButton onBack={onBack} />
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="h-12 animate-pulse rounded bg-muted/50" />
          ))}
        </div>
      </div>
    );
  }
  if (!entry) {
    return (
      <div className="space-y-4">
        <BackButton onBack={onBack} />
        <DprReportCard icon={ListChecks} colours={LIST_COLOURS} title="Site entry">
          <DprReportZero
            icon={ListChecks}
            colours={LIST_COLOURS}
            glow={["rgba(103, 232, 249, 0.55)", "rgba(147, 197, 253, 0.5)"]}
            title="This entry is no longer there"
            text="The draft was deleted, or the link is out of date. Pick a day from the list."
          />
        </DprReportCard>
      </div>
    );
  }
  return <RecordBody {...props} entry={entry} today={props.today ?? todayIso()} />;
}

function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <Button variant="ghost" size="sm" className="h-8 rounded-[10px] px-2.5 font-bold" onClick={onBack}>
      <ArrowLeft className="mr-1.5 h-4 w-4" /> All site entries
    </Button>
  );
}

function RecordBody({
  data,
  site,
  entry,
  access,
  onBack,
  onEdit,
  onDelete,
  onReopen,
  today,
}: SiteEntryRecordViewProps & { entry: DprSiteEntry; today: string }) {
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isReopening, setIsReopening] = useState(false);

  const tree = data.siteTree;
  const order = useMemo(() => new Map(tree.ordered.map((node, index) => [node.id, index])), [tree]);
  const stats = dprSiteEntryStats(entry);
  const actions = dprSiteRecordActions(entry, access);
  const locked = !actions.edit.allowed && access.canRecord;
  const ago = agoText(entry.date, today);

  /**
   * Each item's figure in its own unit, rolled up from the day's lines on its lowest sub-items —
   * where all sub-items are needed, the units the day completed on top of the days before it.
   */
  const totals = useMemo(() => {
    const byLine = new Map<string, number>();
    for (const line of entry.lines ?? []) byLine.set(line.boqItemId, (byLine.get(line.boqItemId) ?? 0) + dprNumber(line.qty));
    const progress = indexDprSiteProgress(site.entries ?? [], { excludeEntryId: entry.id });
    const before = dprSiteBefore(entry.date);
    return rollUpDprSiteChange(tree, (id) => progress.line(id, before), (id) => byLine.get(id) ?? 0);
  }, [entry, tree, site.entries]);
  /** The day's work, item by item in register order, each item's lines in its tree's order. */
  const groups = useMemo(
    () =>
      itemsOf(entry, tree, order).map(({ id, item }) => ({
        id,
        item,
        lines: (entry.lines ?? [])
          .filter((line) => rootOf(tree, line.boqItemId) === id)
          .sort((a, b) => (order.get(a.boqItemId) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.boqItemId) ?? Number.MAX_SAFE_INTEGER)),
      })),
    [entry, tree, order],
  );

  const manpower = (entry.manpower ?? []).filter(Boolean);
  const equipment = (entry.equipment ?? []).filter(Boolean);
  const statusDetail =
    entry.status === "Submitted"
      ? `Submitted${entry.submittedByName ? ` by ${entry.submittedByName}` : ""} · locked`
      : entry.reopenedByName
        ? `Reopened by ${entry.reopenedByName}`
        : "Not submitted yet";

  const history: Array<{ label: string; who?: string; when: unknown }> = [
    { label: "Entered", who: entry.createdByName || entry.preparedByName, when: entry.createdAt },
    { label: "Submitted", who: entry.submittedByName, when: entry.submittedAt },
    { label: "Reopened", who: entry.reopenedByName, when: entry.reopenedAt },
  ].filter((step) => step.who || stampText(step.when));

  const handleReopen = async () => {
    if (!onReopen) return;
    setIsReopening(true);
    try {
      await onReopen(entry);
    } finally {
      setIsReopening(false);
    }
  };

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      if (await onDelete(entry)) setIsConfirmingDelete(false);
    } finally {
      setIsDeleting(false);
    }
  };

  const slNoWidth = dprSlNoColumnWidth(groups.map(({ item }) => item?.slNo));
  /** Settings › Columns ("site-entry-record"): the unit and the remarks can be hidden; the rest always shows. */
  const hiddenColumns = data.settings?.hiddenColumns;
  const shownColumn = useMemo(() => dprColumnsShown(hiddenColumns, "site-entry-record"), [hiddenColumns]);
  const showUnit = shownColumn("unit");
  const showRemarks = shownColumn("remarks");
  // At least 280px for the name beside the columns shown; a narrower screen scrolls the table.
  const recordMinWidth = slNoWidth + 280 + (showUnit ? 110 : 0) + 130 + (showRemarks ? 240 : 0);

  /**
   * Items and parent sub-items opened to show what is under them. The day opens folded — each item
   * with its day's total — as the items list does; each opens a level at a time, or all at once.
   */
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const foldable = useMemo(() => {
    const ids = new Set<string>();
    for (const { id, lines } of groups) {
      const subLines = lines.filter((line) => line.boqItemId !== id);
      if (subLines.length === 0) continue;
      ids.add(id);
      const entered = new Set(subLines.map((line) => line.boqItemId));
      for (const line of subLines) {
        let parentId = tree.nodes.get(line.boqItemId)?.parentId ?? null;
        while (parentId && parentId !== id) {
          if (!entered.has(parentId)) ids.add(parentId);
          parentId = tree.nodes.get(parentId)?.parentId ?? null;
        }
      }
    }
    return ids;
  }, [groups, tree]);
  const anyExpanded = [...foldable].some((foldId) => expanded.has(foldId));
  const toggle = (foldId: string) =>
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(foldId)) next.delete(foldId);
      else next.add(foldId);
      return next;
    });
  /** A row under an item shows once the item and every sub-item between them are open. */
  const isShownUnder = (rootId: string, parentId: string | null): boolean => {
    if (!expanded.has(rootId)) return false;
    let current = parentId;
    while (current && current !== rootId) {
      if (!expanded.has(current)) return false;
      current = tree.nodes.get(current)?.parentId ?? null;
    }
    return true;
  };
  const foldButton = (foldId: string, slNo: string) => {
    const open = expanded.has(foldId);
    return (
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          toggle(foldId);
        }}
        aria-expanded={open}
        aria-label={`${open ? "Hide" : "Show"} what is under ${slNo || "it"}`}
        className="-ml-1 shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {open ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />}
      </button>
    );
  };

  return (
    <div className="space-y-4">
      {/* Back to the list, and which day this is. */}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <BackButton onBack={onBack} />
        <span className="flex min-w-0 items-center gap-2">
          <StatusBadge status={entry.scope} tone={dprScopeTone(entry.scope)} />
          <span className="truncate text-sm font-extrabold tabular-nums">
            {dayLabel(entry.date)}
            {ago ? <span className="ml-1.5 text-xs font-semibold text-muted-foreground">{ago}</span> : null}
          </span>
          <DprSiteStatusBadge status={entry.status} />
        </span>
      </div>

      <DprStatStrip label="Figures at a glance">
        <DprStat
          accent={LIST_COLOURS[1]}
          label="Items"
          value={String(stats.items)}
          detail={stats.lines === 0 ? "No work entered" : `${stats.worked} of ${plural(stats.lines, "line")} worked`}
        />
        <DprStat
          accent={MANPOWER_COLOURS[1]}
          label="Manpower"
          value={formatQty(stats.headcount)}
          detail={manpower.length === 0 ? "None entered" : `${plural(stats.trades, "trade")} on site`}
        />
        <DprStat
          accent={PLANT_COLOURS[1]}
          label="Plant"
          value={String(stats.machines)}
          detail={stats.machines === 0 ? "None entered" : `${formatQty(stats.runningHours)} h running`}
        />
        <DprStat
          accent={entry.status === "Submitted" ? "#059669" : "#7c3aed"}
          label="Status"
          value={DPR_SITE_STATUS_TEXT[entry.status]}
          valueClassName="text-xl"
          detail={statusDetail}
        />
      </DprStatStrip>

      <DprReportCard
        icon={ListChecks}
        colours={LIST_COLOURS}
        title="Work entered on this day"
        subtitle={`${entry.scope} · ${dayLabel(entry.date)}${entry.preparedByName ? ` · entered by ${entry.preparedByName}` : ""}`}
        aside={
          <>
            {foldable.size > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 rounded-[11px] px-3 text-[12.5px] font-extrabold"
                onClick={() => setExpanded(anyExpanded ? new Set() : new Set(foldable))}
              >
                {anyExpanded ? <ChevronsDownUp className="mr-1.5 h-4 w-4" aria-hidden="true" /> : <ChevronsUpDown className="mr-1.5 h-4 w-4" aria-hidden="true" />}
                {anyExpanded ? "Collapse all" : "Expand all"}
              </Button>
            ) : null}
            <InfoTip label="About this day's work">
              The site enters the lowest sub-items of each item, each in its own unit; the item&apos;s figure adds them up
              by each sub-item&apos;s share, in the item&apos;s unit. Edit opens a draft in the daily form; a submitted day is
              reopened first, by someone with the Reopen action.
            </InfoTip>
            {entry.status === "Submitted" && onReopen ? (
              <span className="inline-flex" title={actions.reopen.reason ?? undefined}>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-9 rounded-[11px] px-3 text-[12.5px] font-extrabold"
                  disabled={!actions.reopen.allowed || isReopening}
                  onClick={() => void handleReopen()}
                >
                  <LockOpen className="mr-1.5 h-4 w-4" /> Reopen day
                </Button>
              </span>
            ) : null}
            <span className="inline-flex" title={actions.edit.reason ?? undefined}>
              <Button
                size="sm"
                className={GRADIENT_BUTTON}
                style={{ backgroundImage: "linear-gradient(135deg, #22d3ee, #0891b2)", boxShadow: "0 8px 16px -10px #0891b2" }}
                disabled={!actions.edit.allowed}
                onClick={() => onEdit(entry)}
              >
                <Pencil className="mr-1.5 h-4 w-4" /> Edit entry
              </Button>
            </span>
            <span className="inline-flex" title={actions.remove.reason ?? undefined}>
              <Button
                size="sm"
                variant="outline"
                className="h-9 rounded-[11px] px-3 text-[12.5px] font-extrabold text-destructive hover:bg-destructive/10 hover:text-destructive"
                disabled={!actions.remove.allowed}
                onClick={() => setIsConfirmingDelete(true)}
              >
                <Trash2 className="mr-1.5 h-4 w-4" /> Delete draft
              </Button>
            </span>
          </>
        }
      >
        {locked ? (
          <p className="flex items-center gap-1.5 border-b border-border/60 px-4 py-2 text-xs text-muted-foreground sm:px-5">
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {actions.edit.reason}
          </p>
        ) : null}
        {groups.length === 0 ? (
          <DprReportZero
            icon={ListChecks}
            colours={LIST_COLOURS}
            glow={["rgba(103, 232, 249, 0.55)", "rgba(147, 197, 253, 0.5)"]}
            title="No work entered on this day"
            text={entry.remarks || entry.hindrances ? "The diary below says why." : "It was saved without any work."}
          />
        ) : (
          <Table stickyHeader containerClassName="max-h-[65vh]" className="table-fixed" style={{ minWidth: recordMinWidth }}>
            <colgroup>
              <col style={{ width: slNoWidth }} />
              <col />
              {showUnit ? <col className="w-[110px]" /> : null}
              <col className="w-[130px]" />
              {showRemarks ? <col className="w-[240px]" /> : null}
            </colgroup>
            <TableHeader>
              <TableRow>
                <TableHead className="truncate">SL No</TableHead>
                <TableHead className="truncate">Item / sub-item</TableHead>
                {showUnit ? <TableHead className="truncate">Unit</TableHead> : null}
                <TableHead className="truncate text-right" title="The day's figure; an item's, its sub-items' in its unit">
                  Entered
                </TableHead>
                {showRemarks ? <TableHead className="truncate">Remarks</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map(({ id, item, lines }) => {
                const unit = item?.unit ?? "";
                const direct = lines.filter((line) => line.boqItemId === id);
                const subLines = lines.filter((line) => line.boqItemId !== id);
                const itemRemark = subLines.length === 0 ? (direct[0]?.remarks ?? "") : "";
                return [
                  <TableRow
                    key={id}
                    className={cn("border-t-2 border-border/60 bg-muted/30 hover:bg-muted/30", foldable.has(id) && "cursor-pointer")}
                    onClick={foldable.has(id) ? () => toggle(id) : undefined}
                  >
                    <TableCell className="py-1.5">
                      <DprSlNoPill slNo={item?.slNo || "?"} seed={id} />
                    </TableCell>
                    <TableCell className="text-[13px] font-bold" title={item?.description}>
                      <span className="flex min-w-0 items-center gap-1.5">
                        {foldable.has(id) ? foldButton(id, item?.slNo ?? "") : null}
                        <span className="min-w-0 truncate">{item?.description ?? "An item no longer in the site's list"}</span>
                      </span>
                    </TableCell>
                    {showUnit ? (
                      <TableCell className="whitespace-normal break-words text-sm text-muted-foreground">{unit || "—"}</TableCell>
                    ) : null}
                    <TableCell className="text-right text-sm font-extrabold tabular-nums">
                      {formatQtyFixed(totals.get(id) ?? 0, DPR_SITE_QTY_DECIMALS)}
                    </TableCell>
                    {showRemarks ? (
                      <TableCell className="truncate text-sm" title={itemRemark || undefined}>
                        {itemRemark || <span className="text-muted-foreground">{subLines.length > 0 ? "" : "—"}</span>}
                      </TableCell>
                    ) : null}
                  </TableRow>,
                  ...(subLines.length > 0
                    ? (() => {
                        // Every sub-item the day's lines sit under is shown too, in tree order — the
                        // user, 2026-12-01: "missing their parent names, it should keep" — each with the
                        // day's figure rolled up from its children, as on the daily entry.
                        const lineById = new Map(subLines.map((line) => [line.boqItemId, line]));
                        const shownIds = new Set<string>();
                        for (const line of subLines) {
                          let current = tree.nodes.get(line.boqItemId);
                          while (current && current.id !== id) {
                            shownIds.add(current.id);
                            current = current.parentId ? tree.nodes.get(current.parentId) : undefined;
                          }
                        }
                        const shownNodes = [...shownIds]
                          .map((nodeId) => tree.nodes.get(nodeId))
                          .filter((node): node is NonNullable<typeof node> => Boolean(node))
                          .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
                        const gone = subLines.filter((line) => !tree.nodes.has(line.boqItemId));
                        const indent = (depth: number) => ({ paddingLeft: Math.min(Math.max(0, depth - 1), 12) * 14 + 8 });
                        const lineRow = (line: (typeof subLines)[number], label: ReactNode, lineUnit: string, depth: number, title?: string) => (
                          <TableRow key={line.key}>
                            <TableCell />
                            <TableCell className="text-[12.5px]">
                              <span className="flex min-w-0 items-center gap-1" style={indent(depth)} title={title}>
                                <span className="w-4 shrink-0" aria-hidden="true" />
                                <span className="min-w-0 truncate">{label}</span>
                              </span>
                            </TableCell>
                            {showUnit ? (
                              <TableCell className="whitespace-normal break-words text-sm text-muted-foreground">
                                {lineUnit || "—"}
                              </TableCell>
                            ) : null}
                            <TableCell className="text-right text-sm font-semibold tabular-nums">
                              {formatQtyFixed(dprNumber(line.qty), DPR_SITE_QTY_DECIMALS)}
                            </TableCell>
                            {showRemarks ? (
                              <TableCell className="truncate text-sm" title={line.remarks || undefined}>
                                {line.remarks || <span className="text-muted-foreground">—</span>}
                              </TableCell>
                            ) : null}
                          </TableRow>
                        );
                        return [
                          ...(expanded.has(id) ? direct : []).map((line) =>
                            lineRow(line, <span className="text-muted-foreground">On the item itself</span>, unit, 1),
                          ),
                          ...shownNodes.filter((node) => isShownUnder(id, node.parentId)).map((node) => {
                            const line = lineById.get(node.id);
                            const name = (
                              <>
                                <span className="tabular-nums text-muted-foreground">{node.slNo}</span> {node.description}
                              </>
                            );
                            if (line) return lineRow(line, name, node.unit || unit, node.depth, dprSiteItemLabel(node));
                            // A sub-item above the day's lines: its children's figures, rolled up in its unit.
                            return (
                              <TableRow key={`group-${node.id}`} className="cursor-pointer bg-muted/10" onClick={() => toggle(node.id)}>
                                <TableCell />
                                <TableCell className="text-[12.5px] font-semibold">
                                  <span className="flex min-w-0 items-center gap-1" style={indent(node.depth)} title={dprSiteItemLabel(node)}>
                                    {foldButton(node.id, node.slNo)}
                                    <span className="min-w-0 truncate">{name}</span>
                                  </span>
                                </TableCell>
                                {showUnit ? (
                                  <TableCell className="whitespace-normal break-words text-sm text-muted-foreground">
                                    {node.unit || unit || "—"}
                                  </TableCell>
                                ) : null}
                                <TableCell className="text-right text-sm font-bold tabular-nums">
                                  {formatQtyFixed(totals.get(node.id) ?? 0, DPR_SITE_QTY_DECIMALS)}
                                </TableCell>
                                {showRemarks ? <TableCell className="truncate text-xs text-muted-foreground">Sub-group total</TableCell> : null}
                              </TableRow>
                            );
                          }),
                          ...(expanded.has(id) ? gone : []).map((line) =>
                            lineRow(line, <span className="text-muted-foreground">A sub-item no longer in the list</span>, unit, 1),
                          ),
                        ];
                      })()
                    : []),
                ];
              })}
            </TableBody>
          </Table>
        )}
      </DprReportCard>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <DprReportCard
          icon={Users}
          colours={MANPOWER_COLOURS}
          title="Manpower"
          subtitle={manpower.length === 0 ? "None entered" : `${formatQty(stats.headcount)} on site · ${plural(stats.trades, "trade")}`}
        >
          {manpower.length === 0 ? (
            <p className="px-4 py-4 text-sm text-muted-foreground sm:px-5">No manpower was entered on this day.</p>
          ) : (
            <Table className="min-w-[320px] table-fixed">
              <colgroup>
                <col className="w-[72px]" />
                <col />
                <col className="w-[110px]" />
              </colgroup>
              <TableHeader>
                <TableRow>
                  <TableHead className="truncate">SL No</TableHead>
                  <TableHead className="truncate">Trade</TableHead>
                  <TableHead className="truncate text-right">Headcount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {manpower.map((row, index) => (
                  <TableRow key={row.id || `${row.trade}-${index}`}>
                    <TableCell className="text-sm tabular-nums text-muted-foreground">{index + 1}</TableCell>
                    <TableCell className="truncate text-sm font-semibold" title={row.trade || undefined}>
                      {row.trade || "—"}
                    </TableCell>
                    <TableCell className="text-right text-sm font-extrabold tabular-nums">{formatQty(dprNumber(row.count))}</TableCell>
                  </TableRow>
                ))}
                <TableRow className="bg-muted/30 hover:bg-muted/30">
                  <TableCell />
                  <TableCell className="text-sm font-extrabold">Total</TableCell>
                  <TableCell className="text-right text-sm font-extrabold tabular-nums">{formatQty(stats.headcount)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          )}
        </DprReportCard>

        <DprReportCard
          icon={Truck}
          colours={PLANT_COLOURS}
          title="Plant"
          subtitle={equipment.length === 0 ? "None entered" : plural(equipment.length, "machine")}
        >
          {equipment.length === 0 ? (
            <p className="px-4 py-4 text-sm text-muted-foreground sm:px-5">No plant was entered on this day.</p>
          ) : (
            <Table className="min-w-[500px] table-fixed">
              <colgroup>
                <col className="w-[72px]" />
                <col />
                <col className="w-[104px]" />
                <col className="w-[96px]" />
                <col className="w-[80px]" />
              </colgroup>
              <TableHeader>
                <TableRow>
                  <TableHead className="truncate">SL No</TableHead>
                  <TableHead className="truncate">Plant</TableHead>
                  <TableHead className="truncate text-right">Deployed</TableHead>
                  <TableHead className="truncate text-right">Running h</TableHead>
                  <TableHead className="truncate text-right">Idle h</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {equipment.map((row, index) => (
                  <TableRow key={row.id || `${row.name}-${index}`}>
                    <TableCell className="text-sm tabular-nums text-muted-foreground">{index + 1}</TableCell>
                    <TableCell className="truncate text-sm font-semibold" title={row.name || undefined}>
                      {row.name || "—"}
                    </TableCell>
                    <TableCell className="text-right text-sm font-extrabold tabular-nums">
                      {formatQty(Math.max(1, dprNumber(row.deployed)))}
                    </TableCell>
                    <TableCell className="text-right text-sm tabular-nums">{formatQty(dprNumber(row.runningHours))}</TableCell>
                    <TableCell className="text-right text-sm tabular-nums">{formatQty(dprNumber(row.idleHours))}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </DprReportCard>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <DprReportCard icon={NotebookPen} colours={DIARY_COLOURS} title="Site diary">
          <Table className="table-fixed">
            <colgroup>
              <col className="w-[132px] sm:w-[150px]" />
              <col />
            </colgroup>
            <TableBody>
              <DiaryRow label="Weather" value={entry.weather?.trim() || ""} empty="Not recorded" />
              <DiaryRow
                label="Lost time"
                value={
                  stats.lostHours > 0
                    ? `${formatQty(stats.lostHours)} h${entry.lostTimeReason?.trim() ? ` · ${entry.lostTimeReason.trim()}` : ""}`
                    : ""
                }
                empty="None"
              />
              <DiaryRow label="Hindrances" value={entry.hindrances?.trim() || ""} empty="None" />
              <DiaryRow label="Remarks" value={entry.remarks?.trim() || ""} empty="None" />
            </TableBody>
          </Table>
        </DprReportCard>

        <DprReportCard icon={History} colours={HISTORY_COLOURS} title="What happened to it">
          {history.length === 0 ? (
            <p className="px-4 py-4 text-sm text-muted-foreground sm:px-5">Nothing recorded yet.</p>
          ) : (
            <ul className="divide-y divide-border/60">
              {history.map((step) => (
                <li key={step.label} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-4 py-2.5 text-sm sm:px-5">
                  <span className="font-bold">{step.label}</span>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {[step.who ? `by ${step.who}` : "", stampText(step.when)].filter(Boolean).join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </DprReportCard>
      </div>

      <ConfirmDialog
        open={isConfirmingDelete}
        onOpenChange={(open) => (!open ? setIsConfirmingDelete(false) : undefined)}
        destructive
        loading={isDeleting}
        title="Delete this draft?"
        description={`${entry.scope} · ${dayLabel(entry.date)} · ${plural(stats.lines, "line")}, its manpower, plant and diary. It was never submitted. This cannot be undone.`}
        confirmLabel="Delete draft"
        onConfirm={handleDelete}
      />
    </div>
  );
}

/** One diary line: label, then the value — prose, so it wraps rather than hiding behind a tooltip. */
function DiaryRow({ label, value, empty }: { label: string; value: string; empty: string }) {
  return (
    <TableRow>
      <TableCell className="align-top text-xs font-bold uppercase tracking-wide text-muted-foreground">{label}</TableCell>
      <TableCell className={cn("whitespace-pre-line break-words text-sm", !value && "text-muted-foreground")}>
        {value || empty}
      </TableCell>
    </TableRow>
  );
}
