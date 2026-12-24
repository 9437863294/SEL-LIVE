"use client";

/**
 * The drawings of a project as a list, for the Register and for Pending Tasks.
 *
 * Two layouts. Under their purchase orders: order, BOQ item, sub-drawing, which is how the work comes
 * in. Or every drawing on a line of its own, to sort and work down. Search, filters, paging, export and
 * the changes made to many drawings at once all go by what the filters leave, whichever page of it is
 * on screen. Pending Tasks is the same list with the approved drawings left out and the latest first.
 */

import { Fragment, useDeferredValue, useMemo, useRef, useState, type ReactNode } from "react";
import {
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  Eye,
  History,
  ListChecks,
  MoreHorizontal,
  Pencil,
  Plus,
  SearchX,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { CourtBadge, CourtChips } from "@/components/master-drawing-list/mdl-ui";
import { MdlBulkDialog } from "@/components/project-management/mdl-bulk-dialog";
import { copyToShow, type DrawingItemRow, type DrawingUnitRow } from "@/components/project-management/mdl-drawing-details";
import type { ShownFile } from "@/components/project-management/mdl-file-preview";
import { filterOptions, MdlFilterSelect } from "@/components/project-management/mdl-form-kit";
import {
  CopyButton,
  dash,
  GRID_FRAME,
  GridGroupRow,
  GridHead,
  GridRow,
  GroupStrip,
  LayoutSwitch,
  lines,
  newListState,
  nextSort,
  number,
  openGroups,
  PERSON_COLUMN,
  plural,
  Share,
  showTop,
  sortFromValue,
  sortOptions,
  sortValue,
  TEXT_COLUMN,
  UNASSIGNED,
  type DrawingListLayout,
  type GridColumn,
  type ListSort,
  type ListState,
} from "@/components/project-management/mdl-list-parts";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { PmDataList, PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { ClampedText } from "@/components/shared/clamped-text";
import { FilterBar } from "@/components/shared/filter-bar";
import { Pager } from "@/components/shared/pager";
import { StatusBadge } from "@/components/shared/status-badge";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { COURT_LABEL } from "@/lib/master-drawing-list/drawings";
import { COURT_FILTERS, type CourtFilter } from "@/lib/master-drawing-list/register";
import {
  formatMdlDate,
  getLatestRevisionAcrossItem,
  isMdlApproved,
  MDL_OVERALL_STATUSES,
  mdlOutlineNo,
  type MdlDrawing,
} from "@/lib/mdl";
import { pmMdlFileName, pmRegisterSheet, toDrawingItems, toDrawingRecord } from "@/lib/mdl-drawing-items";
import {
  activeFilterCount,
  drawingCopies,
  drawingListSheet,
  groupRegister,
  inUnitCourt,
  isFiltering,
  isOpenUnit,
  itemMatches,
  mayEditUnit,
  NO_REGISTER_FILTERS,
  NOBODY,
  pageGroups,
  pendingItems,
  registerOptions,
  REGISTER_SORTS,
  sortUnits,
  stageBeside,
  unitLabel,
  unitMatches,
  type RegisterFilters,
  type RegisterGroup,
} from "@/lib/project-management-mdl-register";
import type { DrawingProject, DrawingRow } from "@/lib/project-management-mdl-service";
import type { PurchaseOrder } from "@/lib/purchase-orders";
import { cn } from "@/lib/utils";

export interface DrawingListActions {
  openDetails: (unit: DrawingUnitRow) => void;
  openFile: (file: ShownFile) => void;
  edit: (unit: DrawingUnitRow) => void;
  addSub: (entry: DrawingItemRow) => void;
  removeSub: (unit: DrawingUnitRow) => void;
  takeOff: (entry: DrawingItemRow) => void;
  /** Starts a transmittal with these drawings on it. */
  send: (units: DrawingUnitRow[]) => void;
}

/** Some of a list's drawings, in an order: what a figure of the report leads to. */
export interface ListPreset {
  filters?: Partial<RegisterFilters>;
  sort?: ListSort;
}

export type ListMode = "register" | "pending";

/** One line of the list: a BOQ item, or one of its sub-drawings. */
interface Line {
  /** The drawing's id; once per group, as an item on two orders is under both. */
  id: string;
  no: string;
  entry: DrawingItemRow;
  /** The drawing. For an item with sub-drawings, its own record, while the line sums them all up. */
  unit: DrawingUnitRow;
  /** An item with sub-drawings, which opens to show them. */
  isHolder: boolean;
  /** Listed under its item. */
  isNested: boolean;
  /** The drawings its tick box stands for. */
  ticks: DrawingUnitRow[];
  subs: Line[];
  /** Sub-drawings that are not listed: approved ones in Pending Tasks, or outside the filters. */
  hidden: number;
}

interface Block {
  group: RegisterGroup<DrawingRow>;
  index: number;
  isOpen: boolean;
  continued: boolean;
  lines: Line[];
}

const COURT_OPTIONS = COURT_FILTERS.map((value) => ({ value, label: value === "overdue" ? "Overdue" : COURT_LABEL[value] }));
/** A sub-drawing's card, lighter than its item's. */
const NESTED_CARD = "border-border bg-muted/30 p-2.5 shadow-none";
const NONE: ReadonlySet<string> = new Set();

/** A list as it opens. */
export const startList = (mode: ListMode, preset: ListPreset = {}): ListState =>
  newListState(preset.filters, preset.sort ?? { key: mode === "pending" ? "plannedEnd" : "register", descending: false });

/** What a line reads: the drawing's own figures, or the item's rolled up from its drawings. */
function factsOf({ entry, unit, isHolder }: Line) {
  if (!isHolder) {
    return {
      status: unit.status,
      late: unit.late,
      start: unit.plannedStartDate,
      end: unit.plannedEndDate,
      approved: unit.approveDate,
      cycleAge: unit.cycleAge,
      latest: unit.latest,
    };
  }
  return {
    status: entry.rollup.status,
    late: entry.late,
    start: entry.rollup.plannedStartDate,
    end: entry.rollup.plannedEndDate,
    approved: entry.rollup.approveDate,
    cycleAge: entry.cycleAge,
    latest: getLatestRevisionAcrossItem(entry.row.drawing),
  };
}

const Badge = ({ status }: { status: string }) => <StatusBadge status={status} tone={pmStatusTone(status)} />;

function EndDate({ line }: { line: Line }) {
  const { end, late } = factsOf(line);
  return <span className={cn(late !== null && "font-semibold text-rose-600")}>{formatMdlDate(end)}</span>;
}

function LineActions({
  line,
  canEdit,
  userId,
  withLabels,
  actions,
}: {
  line: Line;
  canEdit: boolean;
  userId: string | undefined;
  withLabels: boolean;
  actions: DrawingListActions;
}) {
  const { entry, unit } = line;
  const { current } = drawingCopies(unit.record);
  const mayEdit = mayEditUnit(unit, userId, canEdit);
  const name = unitLabel(unit);
  const Icon = mayEdit ? Pencil : Eye;
  const verb = mayEdit ? "Edit" : "Open";
  const size = withLabels ? "sm" : "icon";
  return (
    <div className={cn("flex items-center", withLabels ? "w-full gap-2" : "justify-end")}>
      <Button
        type="button"
        variant={withLabels ? "outline" : "ghost"}
        size={size}
        className={cn(!withLabels && "h-9 w-9")}
        aria-label={`${verb} ${name}`}
        title={verb}
        onClick={() => (mayEdit ? actions.edit : actions.openDetails)(unit)}
      >
        <Icon className={cn("h-4 w-4", withLabels && "mr-1.5")} aria-hidden="true" />
        {withLabels ? verb : null}
      </Button>
      {mayEdit ? (
        // Not modal: these open dialogs, which take over the page themselves.
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant={withLabels ? "outline" : "ghost"}
              size={size}
              className={cn(!withLabels && "h-9 w-9")}
              aria-label={`More for ${name}`}
              title="More"
            >
              <MoreHorizontal className={cn("h-4 w-4", withLabels && "mr-1.5")} aria-hidden="true" />
              {withLabels ? "More" : null}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[13rem] [&>*]:min-h-10 [&>*]:gap-2">
            <DropdownMenuItem onSelect={() => actions.openDetails(unit)}>
              <History className="h-4 w-4" aria-hidden="true" /> Details and history
            </DropdownMenuItem>
            {current && !line.isHolder ? (
              <DropdownMenuItem onSelect={() => actions.openFile(copyToShow(unit, current))}>
                <Eye className="h-4 w-4" aria-hidden="true" /> Open the latest copy ({current.label})
              </DropdownMenuItem>
            ) : null}
            {canEdit && !unit.sub ? (
              <DropdownMenuItem onSelect={() => actions.addSub(entry)}>
                <Plus className="h-4 w-4" aria-hidden="true" /> Add a sub-drawing
              </DropdownMenuItem>
            ) : null}
            {canEdit ? (
              <DropdownMenuItem
                className="text-rose-600 focus:text-rose-700"
                onSelect={() => (unit.sub ? actions.removeSub(unit) : actions.takeOff(entry))}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                {unit.sub ? "Remove the sub-drawing" : "Take off the register"}
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}

/** How far a group's drawings have got, on its strip. */
function GroupFacts({ group, isPending }: { group: Block["group"]; isPending: boolean }) {
  const units = group.items.flatMap((entry) => entry.units);
  const late = units.filter((unit) => unit.overdue).length;
  return (
    <>
      <span className="text-xs tabular-nums text-muted-foreground">{plural(group.items.length, "item")}</span>
      {isPending ? (
        <span className="text-xs font-medium tabular-nums">{number(units.filter(isOpenUnit).length)} open</span>
      ) : (
        <span className="inline-flex items-center gap-1 text-xs font-medium">
          <Share part={group.approved} total={group.drawings} bar="bg-emerald-500" /> approved
        </span>
      )}
      {late ? <StatusBadge tone="danger">{number(late)} overdue</StatusBadge> : null}
    </>
  );
}

export function MdlDrawingList({
  mode,
  state,
  onStateChange,
  layout,
  onLayoutChange,
  items,
  purchaseOrders,
  project,
  today,
  userId,
  canEdit,
  actions,
  onChanged,
}: {
  mode: ListMode;
  state: ListState;
  onStateChange: (state: ListState) => void;
  layout: DrawingListLayout;
  onLayoutChange: (layout: DrawingListLayout) => void;
  /** Every BOQ item on the register; the page shows something else while there is none. */
  items: DrawingItemRow[];
  purchaseOrders: PurchaseOrder[];
  project: DrawingProject;
  /** 'YYYY-MM-DD' on the reader's calendar. */
  today: string;
  userId: string | undefined;
  /** Edit on the register; an assignee may work on their own sub-drawings without it. */
  canEdit: boolean;
  actions: DrawingListActions;
  /** With records a bulk change has written. */
  onChanged: (records: MdlDrawing[]) => void;
}) {
  const isPending = mode === "pending";
  const isGrouped = layout === "orders";
  const tableRef = useRef<HTMLTableElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  const { filters, sort, page, pageSize } = state;
  const change = (changes: Partial<ListState>) => onStateChange({ ...state, ...changes });
  // Typing stays quick on a long register: the list follows a moment later.
  const applied = useDeferredValue(filters);
  const filtering = isFiltering(applied);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(NONE);
  const [isChanging, setIsChanging] = useState(false);

  const base = useMemo(() => (isPending ? pendingItems(items) : items), [isPending, items]);
  const options = useMemo(() => registerOptions(base), [base]);

  const { shownItems, shownUnits, groups, counts, total } = useMemo(() => {
    const listed = (unit: DrawingUnitRow) => !isPending || isOpenUnit(unit);
    const units = base.flatMap((entry) => entry.units.filter(listed));
    const matching = base.filter((entry) => itemMatches(entry, applied));
    const inCourt = (court: CourtFilter) =>
      isGrouped
        ? base.filter((entry) =>
            court === "overdue" ? entry.rollup.overdue : entry.units.some((unit) => listed(unit) && inUnitCourt(unit, court)),
          ).length
        : units.filter((unit) => inUnitCourt(unit, court)).length;
    return {
      shownItems: matching,
      shownUnits: sortUnits(
        units.filter((unit) => unitMatches(unit, applied)),
        sort.key,
        sort.descending ? "desc" : "asc",
      ),
      groups: groupRegister(matching, purchaseOrders),
      counts: Object.fromEntries(COURT_FILTERS.map((court) => [court, inCourt(court)])) as Record<CourtFilter, number>,
      total: isGrouped ? base.length : units.length,
    };
  }, [base, applied, isGrouped, isPending, purchaseOrders, sort]);

  /* ── what is open ── */

  const { isOpen, toggle, setAllOpen } = openGroups(state, applied, onStateChange);

  /* ── lines ── */

  const listed = (unit: DrawingUnitRow) => (!isPending || isOpenUnit(unit)) && unitMatches(unit, applied);
  const itemById = new Map(items.map((entry) => [entry.id, entry]));

  const itemLine = (entry: DrawingItemRow, outline: number[]): Line => {
    // An item can match as a whole when none of its drawings does by itself: then they are all listed.
    const matching = entry.subs.filter(listed);
    const subs = matching.length ? matching : entry.subs;
    const units = entry.units.filter(listed);
    return {
      id: entry.id,
      no: mdlOutlineNo(...outline),
      entry,
      unit: entry.own,
      isHolder: entry.subs.length > 0,
      isNested: false,
      ticks: units.length ? units : entry.units,
      subs: subs.map((unit) => ({
        id: unit.id,
        no: mdlOutlineNo(...outline, unit.subIndex),
        entry,
        unit,
        isHolder: false,
        isNested: true,
        ticks: [unit],
        subs: [],
        hidden: 0,
      })),
      hidden: entry.subs.length - subs.length,
    };
  };

  const slices = pageGroups(
    groups.map((group) => ({ size: group.items.length, open: isOpen(group.key) })),
    page,
    pageSize,
  );
  const blocks: Block[] = isGrouped
    ? slices.slices.map(({ index, start, end, continued }) => {
        const group = groups[index];
        return {
          group,
          index,
          isOpen: isOpen(group.key),
          continued,
          lines: group.items
            .slice(start, end)
            .map((entry, position) => itemLine(entry, group.po ? [index, start + position] : [start + position])),
        };
      })
    : [];

  const flatPages = Math.max(1, Math.ceil(shownUnits.length / pageSize));
  const flatPage = Math.min(page, flatPages);
  const flatStart = (flatPage - 1) * pageSize;
  const flatLines: Line[] = isGrouped
    ? []
    : shownUnits.slice(flatStart, flatStart + pageSize).map((unit, position) => ({
        id: unit.id,
        no: number(flatStart + position + 1),
        entry: itemById.get(unit.row.item.id)!,
        unit,
        isHolder: false,
        isNested: false,
        ticks: [unit],
        subs: [],
        hidden: 0,
      }));

  /** An item opens by itself when the filters are about its drawings, or when only some of them match. */
  const isLineOpen = (line: Line) =>
    isOpen(
      `item:${line.id}`,
      isPending ||
        (filtering &&
          (Boolean(applied.court || applied.status || applied.stage || applied.assignee) ||
            (applied.q.trim() !== "" && line.hidden > 0))),
    );

  /* ── ticking ── */

  const canTick = canEdit;
  const allUnits = isGrouped ? shownItems.flatMap((entry) => itemLine(entry, [0]).ticks) : shownUnits;
  const tickedCount = allUnits.filter((unit) => ticked.has(unit.id)).length;
  // Read from the register as it is now, so a drawing that has gone or changed is not acted on as it was.
  const tickedUnits = items.flatMap((entry) => [entry.own, ...entry.subs]).filter((unit) => ticked.has(unit.id));
  const tick = (units: DrawingUnitRow[], isTicked: boolean) =>
    setTicked((current) => {
      const next = new Set(current);
      for (const unit of units) {
        if (isTicked) next.add(unit.id);
        else next.delete(unit.id);
      }
      return next;
    });
  const tickState = (units: DrawingUnitRow[]) => {
    const on = units.filter((unit) => ticked.has(unit.id)).length;
    return on === 0 ? false : on === units.length ? true : "indeterminate";
  };

  /* ── moving about ── */

  const changeFilters = (changes: Partial<RegisterFilters>) => change({ filters: { ...filters, ...changes }, page: 1 });
  const clear = () => changeFilters(NO_REGISTER_FILTERS);
  const sortBy = (next: ListSort) => change({ sort: next, page: 1 });

  const open = (unit: DrawingUnitRow) => (mayEditUnit(unit, userId, canEdit) ? actions.edit : actions.openDetails)(unit);

  /* ── columns ── */

  const nameButton = (line: Line) => {
    const isLineShown = line.isHolder && isLineOpen(line);
    return (
      <button
        type="button"
        aria-expanded={line.isHolder ? isLineShown : undefined}
        title={line.isHolder ? line.entry.item : unitLabel(line.unit)}
        onClick={() => (line.isHolder ? toggle(`item:${line.id}`) : open(line.unit))}
        className={cn(
          "flex min-h-9 w-full min-w-0 items-center gap-1.5 rounded-sm text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          line.isNested && "border-l-2 border-border pl-3 font-normal",
        )}
      >
        {line.isHolder ? (
          <ChevronRight className={cn("h-4 w-4 shrink-0 transition-transform", isLineShown && "rotate-90")} aria-hidden="true" />
        ) : null}
        {line.isNested && !isOpenUnit(line.unit) ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
        ) : null}
        <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{unitLabel(line.unit)}</span>
      </button>
    );
  };
  const late = (line: Line) => {
    const { late: days } = factsOf(line);
    return days === null ? dash : <span className="font-semibold tabular-nums text-rose-600">{plural(days, "day")}</span>;
  };
  const court = (line: Line) => (line.isHolder ? dash : <CourtBadge record={toDrawingRecord(line.unit.record)} today={today} />);
  /** Work is given out by the sub-drawing: an item's own drawing has nobody's name on it. */
  const assignee = ({ isHolder, unit }: Line, show: (name: string) => ReactNode = (name) => name) =>
    isHolder || !unit.sub ? dash : unit.assigneeName ? show(unit.assigneeName) : UNASSIGNED;

  const columns: GridColumn<Line>[] = [
    ...(canTick
      ? [
          {
            header: "Tick",
            head: (
              <Checkbox
                checked={tickState(allUnits)}
                onCheckedChange={(state) => tick(allUnits, state === true)}
                aria-label={`Tick all ${plural(allUnits.length, "drawing")} listed, on every page`}
              />
            ),
            className: "w-10 pr-0",
            headClassName: "w-10 pr-0",
            cell: (line: Line) => (
              <Checkbox
                checked={tickState(line.ticks)}
                onCheckedChange={(state) => tick(line.ticks, state === true)}
                aria-label={line.isHolder ? `Tick the drawings of ${line.entry.item}` : `Tick ${unitLabel(line.unit)}`}
              />
            ),
          },
        ]
      : []),
    {
      header: "SL No",
      className: "tabular-nums",
      cell: (line) => <span className={cn(line.isNested && "pl-3")}>{line.no}</span>,
    },
    // A space that does not break keeps a heading to two lines, here and below.
    { header: "BOQ SL\u00a0No", className: "tabular-nums", cell: ({ isNested, unit }) => (isNested ? null : unit.slNo || dash) },
    {
      header: isGrouped ? "Item / drawing" : "Drawing",
      className: "min-w-[11rem] max-w-[20rem] whitespace-normal",
      pin: "left",
      sortKey: "title",
      cell: nameButton,
    },
    ...(isGrouped
      ? []
      : [
          {
            header: "Item",
            className: TEXT_COLUMN,
            sortKey: "item" as const,
            cell: ({ unit }: Line) => (unit.sub ? lines(unit.item) : dash),
          },
        ]),
    // What a person acts on comes first and what they look up comes last: the list is wider than most screens.
    { header: "Status", sortKey: "status", cell: (line) => <Badge status={factsOf(line).status} /> },
    { header: "Ball in\u00a0court", sortKey: "waiting", cell: court },
    { header: "Planned end", sortKey: "plannedEnd", cell: (line) => <EndDate line={line} /> },
    { header: "Late by", align: "right", cell: late },
    { header: "Assigned to", sortKey: "assignee", className: PERSON_COLUMN, cell: (line) => assignee(line, lines) },
    { header: "Stage", cell: ({ isHolder, unit }) => (isHolder || !unit.stage ? dash : <Badge status={unit.stage} />) },
    { header: "Revision", cell: (line) => factsOf(line).latest?.round ?? dash },
    {
      header: "Revision status",
      cell: (line) => {
        const status = factsOf(line).latest?.status;
        return status ? <Badge status={status} /> : dash;
      },
    },
    { header: "Latest copy", cell: ({ isHolder, unit }) => (isHolder ? dash : <CopyButton unit={unit} onOpen={actions.openFile} />) },
    {
      header: "From vendor",
      cell: ({ isHolder, entry, unit }) =>
        isHolder ? (
          <Share part={entry.rollup.subCollected} total={entry.rollup.subTotal} bar="bg-sky-500" />
        ) : unit.sub?.collection?.receivedOn ? (
          formatMdlDate(unit.sub.collection.receivedOn)
        ) : (
          dash
        ),
    },
    ...(isGrouped
      ? [
          {
            header: "Approved",
            cell: ({ isHolder, entry }: Line) =>
              isHolder ? <Share part={entry.rollup.subApproved} total={entry.rollup.subTotal} bar="bg-emerald-500" /> : dash,
          },
        ]
      : [
          {
            header: "Purchase order",
            className: TEXT_COLUMN,
            cell: ({ unit }: Line) => lines(unit.poNumbers.join(", ")),
          },
          {
            header: "Vendor",
            className: TEXT_COLUMN,
            cell: ({ unit }: Line) => lines(unit.vendorNames.join(", ")),
          },
        ]),
    { header: "Planned start", sortKey: "plannedStart", cell: (line) => formatMdlDate(factsOf(line).start) },
    { header: "Approved on", sortKey: "approved", cell: (line) => formatMdlDate(factsOf(line).approved) },
    {
      header: "Days\u00a0since first\u00a0sent",
      align: "right",
      sortKey: "cycleAge",
      cell: (line) => {
        const { cycleAge, status } = factsOf(line);
        return cycleAge === null ? (
          dash
        ) : (
          // Amber is for one that is still waiting, not for one that took long and is done.
          <span className={cn("tabular-nums", cycleAge > 30 && !isMdlApproved(status) && "font-semibold text-amber-600")}>
            {number(cycleAge)}
          </span>
        );
      },
    },
    { header: "Doc No.", className: TEXT_COLUMN, cell: ({ unit }) => lines(unit.docNo) },
    { header: "Drawing No.", className: TEXT_COLUMN, cell: ({ unit }) => lines(unit.drawingNo) },
    { header: "Remark", className: TEXT_COLUMN, cell: ({ unit }) => lines(unit.remark) },
    {
      header: "Actions",
      align: "right",
      className: "w-24 py-0",
      pin: "right",
      cell: (line) => <LineActions line={line} canEdit={canEdit} userId={userId} withLabels={false} actions={actions} />,
    },
  ];

  const cardColumns = (isNested: boolean): PmListColumn<Line>[] => [
    { header: "Drawing", mobile: "title", cell: nameButton },
    // A line of its own: in half a card's width it would be five.
    ...(isGrouped
      ? []
      : [{ header: "Item", mobile: "title" as const, cell: ({ unit }: Line) => (unit.sub && unit.item ? <ClampedText text={unit.item} /> : null) }]),
    {
      // On a wrapping line of their own: two badges as long as "Re-collect from Vendor" beside the
      // name would leave it a word wide.
      header: "State",
      mobile: "title",
      cell: (line) => {
        const { status, late: days } = factsOf(line);
        const stage = line.isHolder ? null : stageBeside(line.unit);
        return (
          <span className="flex flex-wrap items-center gap-1.5 pt-1">
            <Badge status={status} />
            {stage ? <Badge status={stage} /> : null}
            {!line.isHolder && line.unit.court.court !== "closed" ? court(line) : null}
            {days !== null ? <StatusBadge tone="danger">{plural(days, "day")} late</StatusBadge> : null}
          </span>
        );
      },
    },
    ...(isNested
      ? []
      : [{ header: "BOQ SL No", cell: ({ unit }: Line) => unit.slNo || "—" }]),
    { header: "Planned end", cell: (line) => <EndDate line={line} /> },
    { header: "Assigned to", cell: (line) => assignee(line) },
    { header: "Revision", cell: (line) => factsOf(line).latest?.round ?? "—" },
    ...(isGrouped && !isNested
      ? [
          {
            header: "Approved",
            cell: ({ isHolder, entry }: Line) => (isHolder ? `${number(entry.rollup.subApproved)} of ${number(entry.rollup.subTotal)}` : "—"),
          },
        ]
      : []),
    {
      header: "Actions",
      mobile: "footer",
      cell: (line) => <LineActions line={line} canEdit={canEdit} userId={userId} withLabels actions={actions} />,
    },
  ];

  const hiddenNote = (line: Line) =>
    `${plural(line.hidden, "more drawing")} of this item ${line.hidden === 1 ? "is" : "are"} not listed: ${
      isPending ? (filtering ? "approved, or outside the filters" : "already approved") : "outside the filters"
    }.`;

  const cards = (lines: Line[]) => (
    <PmDataList
      cardsOnly
      rows={lines}
      columns={cardColumns(false)}
      expandedIds={new Set(lines.filter((line) => line.isHolder && isLineOpen(line)).map((line) => line.id))}
      renderExpanded={(line) => (
        <div className="space-y-2">
          <PmDataList cardsOnly rows={line.subs} columns={cardColumns(true)} rowClassName={() => NESTED_CARD} />
          {line.hidden ? <p className="text-xs text-muted-foreground">{hiddenNote(line)}</p> : null}
        </div>
      )}
    />
  );

  const row = (line: Line) => (
    <GridRow
      key={line.id}
      row={line}
      columns={columns}
      isTicked={canTick && line.ticks.every((unit) => ticked.has(unit.id))}
    />
  );
  const rowsOf = (lines: Line[]) =>
    lines.flatMap((line) => [
      row(line),
      ...(line.isHolder && isLineOpen(line)
        ? [
            ...line.subs.map(row),
            ...(line.hidden
              ? [
                  <TableRow key={`${line.id}-hidden`} className="hover:bg-transparent">
                    <TableCell colSpan={columns.length} className="py-1.5 text-xs text-muted-foreground">
                      <span className="sticky left-3.5">{hiddenNote(line)}</span>
                    </TableCell>
                  </TableRow>,
                ]
              : []),
          ]
        : []),
    ]);

  const strip = ({ group, index, isOpen: isShown, continued }: Block, onToggle?: () => void) => (
    <GroupStrip
      index={index}
      po={group.po}
      scope={group.scope}
      isOpen={isShown}
      continued={continued}
      mappingId={project.id}
      onToggle={onToggle}
    >
      <GroupFacts group={group} isPending={isPending} />
    </GroupStrip>
  );

  /* ── the page ── */

  const shown = isGrouped ? shownItems.length : shownUnits.length;
  const noun = isGrouped ? "item" : "drawing";
  const pageTotal = isGrouped ? slices.total : shownUnits.length;
  const isEveryGroupOpen = groups.every((group) => isOpen(group.key));
  const nothing = (
    <PmEmptyState
      icon={SearchX}
      title="No drawing matches these filters"
      description="Change the search or a filter to see more."
      action={
        <Button variant="outline" onClick={clear}>
          Clear filters
        </Button>
      }
    />
  );

  return (
    <>
      <div ref={topRef} className="scroll-mt-20" />
      <TableCard
        scroll="natural"
        toolbar={
          <div className="flex flex-col gap-3">
            <div className="hidden sm:block">
              <CourtChips
                counts={counts}
                total={total}
                value={filters.court}
                onChange={(value) => changeFilters({ court: value })}
                // Nothing pending is approved, so that chip would only ever read 0.
                filters={isPending ? COURT_FILTERS.filter((value) => value !== "closed") : COURT_FILTERS}
              />
            </div>
            <FilterBar
              // On a phone the count and the buttons share a line of their own, at its two ends.
              className="max-sm:[&>div:last-child]:grow"
              search={{
                value: filters.q,
                onChange: (q) => changeFilters({ q }),
                placeholder: "Drawing, number, vendor, PO…",
                label: "Search the drawings",
              }}
              activeCount={activeFilterCount(filters)}
              onClear={clear}
              summary={
                shown === total ? plural(total, noun) : `${number(shown)} of ${plural(total, noun)}`
              }
              actions={
                <>
                  {isGrouped && groups.length > 1 ? (
                    <Button type="button" variant="ghost" size="sm" className="h-9" onClick={() => setAllOpen(groups.map((group) => group.key), !isEveryGroupOpen)}>
                      {isEveryGroupOpen ? "Close all" : "Open all"}
                    </Button>
                  ) : null}
                  <PmExportButton
                    filename={pmMdlFileName(project.projectName, today, isPending ? "Pending-drawings" : "MDL").replace(/\.xlsx$/, "")}
                    sheetName={isPending ? "Pending drawings" : `MDL ${project.projectName}`}
                    disabled={!shown}
                    build={() => {
                      if (!isGrouped) return drawingListSheet(shownUnits);
                      if (isPending) return drawingListSheet(allUnits);
                      const rows = shownItems.map((entry) => entry.row);
                      const drawings = toDrawingItems(rows, project.id);
                      return pmRegisterSheet(
                        shownItems.map((entry, index) => ({ row: entry.row, item: drawings[index], poNumbers: entry.poNumbers })),
                        project.projectName,
                        today,
                      );
                    }}
                  />
                  <LayoutSwitch
                    value={layout}
                    onChange={(next) => {
                      onLayoutChange(next);
                      change({ page: 1 });
                    }}
                  />
                </>
              }
            >
              <MdlFilterSelect
                className="sm:hidden"
                label="Whose turn"
                value={filters.court ?? ""}
                options={isPending ? COURT_OPTIONS.filter(({ value }) => value !== "closed") : COURT_OPTIONS}
                onChange={(value) => changeFilters({ court: (value || null) as CourtFilter | null })}
              />
              <MdlFilterSelect
                label="Status"
                value={filters.status}
                options={filterOptions(MDL_OVERALL_STATUSES)}
                onChange={(status) => changeFilters({ status })}
              />
              {options.stages.length > 1 ? (
                <MdlFilterSelect
                  label="Stage"
                  value={filters.stage}
                  options={filterOptions(options.stages)}
                  onChange={(stage) => changeFilters({ stage })}
                />
              ) : null}
              {options.assignees.length || options.hasUnassigned ? (
                <MdlFilterSelect
                  label="Assigned to"
                  value={filters.assignee}
                  options={[
                    ...options.assignees.filter(({ id }) => id === userId).map(({ id }) => ({ value: id, label: "Me" })),
                    ...options.assignees.filter(({ id }) => id !== userId).map(({ id, name }) => ({ value: id, label: name })),
                    ...(options.hasUnassigned ? [{ value: NOBODY, label: "Unassigned" }] : []),
                  ]}
                  onChange={(assigned) => changeFilters({ assignee: assigned })}
                />
              ) : null}
              {options.scope1.length > 1 ? (
                <MdlFilterSelect
                  label="Scope 1"
                  value={filters.scope1}
                  options={filterOptions(options.scope1)}
                  onChange={(scope1) => changeFilters({ scope1 })}
                />
              ) : null}
              {options.scope2.length > 1 ? (
                <MdlFilterSelect
                  label="Scope 2"
                  value={filters.scope2}
                  options={filterOptions(options.scope2)}
                  onChange={(scope2) => changeFilters({ scope2 })}
                />
              ) : null}
              {options.category.length > 1 ? (
                <MdlFilterSelect
                  label="Category 1"
                  value={filters.category}
                  options={filterOptions(options.category)}
                  onChange={(category) => changeFilters({ category })}
                />
              ) : null}
              {isGrouped ? null : (
                // The table's headings sort on a desktop; cards have none.
                <MdlFilterSelect
                  className="sm:hidden"
                  label="Sort by"
                  none="register order"
                  value={sortValue(sort, "register")}
                  options={sortOptions(REGISTER_SORTS.filter(({ key }) => key !== "register"))}
                  onChange={(value) => sortBy(sortFromValue(value, "register"))}
                />
              )}
            </FilterBar>
            {canTick && ticked.size ? (
              <div className="hidden flex-wrap items-center gap-2 rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-sm text-violet-900 sm:flex">
                <ListChecks className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="font-medium" role="status">
                  {plural(tickedUnits.length, "drawing")} ticked
                  {tickedUnits.length > tickedCount ? `, ${number(tickedUnits.length - tickedCount)} outside the filters` : ""}
                </span>
                <Button type="button" size="sm" className="ml-auto h-9" disabled={!tickedUnits.length} onClick={() => setIsChanging(true)}>
                  <CheckCheck className="mr-1.5 h-4 w-4" aria-hidden="true" /> Assign or set dates
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-9"
                  disabled={!tickedUnits.length}
                  onClick={() => actions.send(tickedUnits)}
                >
                  <Send className="mr-1.5 h-4 w-4" aria-hidden="true" /> New transmittal
                </Button>
                <Button type="button" size="sm" variant="ghost" className="h-9" onClick={() => setTicked(NONE)}>
                  <X className="mr-1.5 h-4 w-4" aria-hidden="true" /> Untick all
                </Button>
              </div>
            ) : null}
          </div>
        }
        footer={
          pageTotal > 25 ? (
            <Pager
              page={isGrouped ? slices.page : flatPage}
              pages={isGrouped ? slices.pages : flatPages}
              total={pageTotal}
              pageSize={pageSize}
              onPage={(next) => {
                change({ page: next });
                showTop(tableRef.current, topRef.current);
              }}
              onPageSize={(size) => change({ pageSize: size, page: 1 })}
            />
          ) : undefined
        }
      >
        {!shown ? (
          nothing
        ) : (
          <>
            <Table
              ref={tableRef}
              stickyHeader
              containerClassName={GRID_FRAME}
              aria-label={isPending ? "Pending drawings" : "Drawing register"}
            >
              <GridHead columns={columns} sort={isGrouped ? undefined : sort} onSort={(key) => sortBy(nextSort(sort, key, "register"))} />
              <TableBody>
                {isGrouped
                  ? blocks.flatMap((block) => [
                      <GridGroupRow key={block.group.key} colSpan={columns.length} onToggle={() => toggle(block.group.key)}>
                        {strip(block)}
                      </GridGroupRow>,
                      // An item on two orders is on the page twice, so its rows are keyed within the order.
                      <Fragment key={`${block.group.key}/rows`}>{rowsOf(block.lines)}</Fragment>,
                    ])
                  : rowsOf(flatLines)}
              </TableBody>
            </Table>

            <div className="sm:hidden">
              {isGrouped ? (
                <div className="divide-y">
                  {blocks.map((block) => (
                    <div key={block.group.key}>
                      <div className="bg-muted/50 px-3 py-2">
                        {strip(block, () => toggle(block.group.key))}
                      </div>
                      {block.lines.length ? <div className="border-t bg-muted/20 p-2.5">{cards(block.lines)}</div> : null}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="bg-muted/20 p-2.5">{cards(flatLines)}</div>
              )}
            </div>
          </>
        )}
      </TableCard>

      <MdlBulkDialog
        units={isChanging ? tickedUnits : null}
        project={project}
        onClose={() => setIsChanging(false)}
        onChanged={(records, isComplete) => {
          onChanged(records);
          if (isComplete) setTicked(NONE);
        }}
      />
    </>
  );
}
