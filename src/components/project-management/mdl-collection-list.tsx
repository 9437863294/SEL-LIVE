"use client";

/**
 * The vendor's drawings of a project as a list, for each view of the Drawing page: the ones still to
 * be collected, the ones held, and all of them. Under their purchase orders, or as one list to sort.
 * Search, filters, paging and export go by what the filters leave, whichever page of it is on screen.
 */

import { Fragment, useDeferredValue, useMemo, useRef } from "react";
import { Eye, History, PencilLine, RotateCcw, SearchX, Truck } from "lucide-react";
import { copyToShow, type DrawingItemRow, type DrawingUnitRow } from "@/components/project-management/mdl-drawing-details";
import { CopyStateBadge, type ShownFile } from "@/components/project-management/mdl-file-preview";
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
import { Table, TableBody } from "@/components/ui/table";
import type { CourtFilter } from "@/lib/master-drawing-list/register";
import { formatMdlDate, MDL_OVERALL_STATUSES, mdlOutlineNo, type MdlPoRef } from "@/lib/mdl";
import { pmMdlFileName } from "@/lib/mdl-drawing-items";
import {
  activeFilterCount,
  askedAgainWhy,
  collectionStep,
  COPY_STATE_LABEL,
  drawingCopies,
  drawingListSheet,
  groupUnits,
  isOpenUnit,
  mayEditUnit,
  NO_COPY,
  NO_REGISTER_FILTERS,
  NOBODY,
  pageGroups,
  REGISTER_SORTS,
  sortUnits,
  unitLabel,
  unitMatches,
  unitOptions,
  vendorCopyOf,
  type CollectionStep,
  type DrawingCopies,
  type RegisterFilters,
  type RegisterSortKey,
} from "@/lib/project-management-mdl-register";
import type { DrawingProject } from "@/lib/project-management-mdl-service";
import type { PurchaseOrder } from "@/lib/purchase-orders";
import { cn } from "@/lib/utils";

export type CollectionView = "pending" | "collected" | "register";

export interface CollectionActions {
  openDetails: (unit: DrawingUnitRow) => void;
  openFile: (file: ShownFile) => void;
  collect: (unit: DrawingUnitRow) => void;
}

interface Line {
  id: string;
  no: string;
  unit: DrawingUnitRow;
}

interface Block {
  group: { key: string; po: MdlPoRef | null; scope: string; units: DrawingUnitRow[] };
  index: number;
  isOpen: boolean;
  continued: boolean;
  lines: Line[];
}

/** What each view is called in a file, and the order its rows come in until a heading is pressed. */
const VIEW: Record<CollectionView, { file: string; sheet: string; order: string; sorts: RegisterSortKey[] }> = {
  pending: {
    file: "Drawings-to-collect",
    sheet: "Drawings to collect",
    order: "most urgent first",
    sorts: ["plannedEnd", "ordered", "title", "item", "assignee"],
  },
  collected: {
    file: "Collected-drawings",
    sheet: "Collected drawings",
    order: "last received first",
    sorts: ["received", "ordered", "title", "item", "assignee"],
  },
  register: {
    file: "Vendor-drawings",
    sheet: "Vendor drawings",
    order: "BOQ order",
    sorts: ["received", "approved", "plannedEnd", "ordered", "status", "title", "item", "assignee"],
  },
};

const STEP: Record<CollectionStep, { label: string; about: string }> = {
  collect: { label: "Collect", about: "Collect from the vendor" },
  recollect: { label: "Re-collect", about: "Collect the fresh copy" },
  update: { label: "Update", about: "Update the collection" },
};

const Badge = ({ status }: { status: string }) => <StatusBadge status={status} tone={pmStatusTone(status)} />;

function PlannedEnd({ unit }: { unit: DrawingUnitRow }) {
  return <span className={cn(unit.late !== null && "font-semibold text-rose-600")}>{formatMdlDate(unit.plannedEndDate)}</span>;
}

function RowActions({
  unit,
  copy,
  userId,
  canCollect,
  labels,
  actions,
}: {
  unit: DrawingUnitRow;
  /** The copy the row is about, where no column of its own opens it. */
  copy?: DrawingCopies["current"];
  userId: string | undefined;
  canCollect: boolean;
  /** The buttons that carry words: all on a card, the one to press on a work list, none where the columns need the room. */
  labels: "all" | "step" | "none";
  actions: CollectionActions;
}) {
  const step = mayEditUnit(unit, userId, canCollect) ? collectionStep(unit) : null;
  const name = unitLabel(unit);
  const Icon = step === "update" ? PencilLine : Truck;
  const isCard = labels === "all";
  return (
    <div className={cn("flex items-center", isCard ? "w-full gap-1.5" : "justify-end gap-1")}>
      {step ? (
        labels === "none" ? (
          <Button
            type="button"
            size="icon"
            variant={step === "update" ? "ghost" : "default"}
            className="h-9 w-9"
            aria-label={`${STEP[step].label} ${name}`}
            title={STEP[step].about}
            onClick={() => actions.collect(unit)}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant={step === "update" ? "outline" : "default"}
            className="h-9"
            aria-label={`${STEP[step].label} ${name}`}
            onClick={() => actions.collect(unit)}
          >
            <Icon className="mr-1.5 h-4 w-4" aria-hidden="true" /> {STEP[step].label}
          </Button>
        )
      ) : null}
      {copy ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-9 w-9"
          aria-label={`Open the vendor’s copy of ${name}`}
          title="Open the vendor’s copy"
          onClick={() => actions.openFile(copyToShow(unit, copy))}
        >
          <Eye className="h-4 w-4" aria-hidden="true" />
        </Button>
      ) : null}
      <Button
        type="button"
        variant={isCard ? "outline" : "ghost"}
        size={isCard ? "sm" : "icon"}
        className={cn(!isCard && "h-9 w-9")}
        aria-label={`Details of ${name}`}
        title="Details and history"
        onClick={() => actions.openDetails(unit)}
      >
        <History className={cn("h-4 w-4", isCard && "mr-1.5")} aria-hidden="true" />
        {isCard ? "Details" : null}
      </Button>
    </div>
  );
}

/** What a purchase order's strip says about its drawings in a view. */
function GroupFacts({ units, view }: { units: DrawingUnitRow[]; view: CollectionView }) {
  const late = units.filter((unit) => unit.overdue).length;
  const again = units.filter((unit) => unit.sub?.recollectionRequested).length;
  const toReview = units.filter((unit) => unit.stage === "Ready for Review").length;
  return (
    <>
      <span className="text-xs font-medium tabular-nums">{plural(units.length, "drawing")}</span>
      {view === "register" ? (
        <span className="inline-flex items-center gap-1 text-xs font-medium">
          <Share part={units.filter((unit) => !isOpenUnit(unit)).length} total={units.length} bar="bg-emerald-500" /> approved
        </span>
      ) : null}
      {view === "pending" && again ? (
        <StatusBadge tone="danger">{again === 1 ? "1 fresh copy asked for" : `${number(again)} fresh copies asked for`}</StatusBadge>
      ) : null}
      {view === "collected" && toReview ? <StatusBadge tone="warning">{number(toReview)} to review</StatusBadge> : null}
      {view !== "collected" && late ? <StatusBadge tone="danger">{number(late)} overdue</StatusBadge> : null}
    </>
  );
}

export function MdlCollectionList({
  view,
  state,
  onStateChange,
  layout,
  onLayoutChange,
  units,
  all,
  items,
  purchaseOrders,
  project,
  today,
  userId,
  canCollect,
  actions,
}: {
  view: CollectionView;
  state: ListState;
  onStateChange: (state: ListState) => void;
  layout: DrawingListLayout;
  onLayoutChange: (layout: DrawingListLayout) => void;
  /** The view's drawings, in its own order; the page shows something else while there are none. */
  units: DrawingUnitRow[];
  /** Those of every view: a vendor, an order or a person chosen in one view still reads in the next. */
  all: DrawingUnitRow[];
  /** The whole register, which knows what is on which order. */
  items: DrawingItemRow[];
  purchaseOrders: PurchaseOrder[];
  project: DrawingProject;
  /** 'YYYY-MM-DD' on the reader's calendar. */
  today: string;
  userId: string | undefined;
  /** Collect on the Drawing page; an assignee may collect their own drawings without it. */
  canCollect: boolean;
  actions: CollectionActions;
}) {
  const isGrouped = layout === "orders";
  const tableRef = useRef<HTMLTableElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  const { filters, sort, page, pageSize } = state;
  const change = (changes: Partial<ListState>) => onStateChange({ ...state, ...changes });
  // Typing stays quick on a long list: the rows follow a moment later.
  const applied = useDeferredValue(filters);

  const options = useMemo(() => {
    const { stages, copies } = unitOptions(units);
    return { ...unitOptions(all), stages, copies };
  }, [units, all]);
  const { shown, groups } = useMemo(() => {
    const matching = units.filter((unit) => unitMatches(unit, applied));
    return {
      shown: isGrouped ? matching : sortUnits(matching, sort.key, sort.descending ? "desc" : "asc"),
      groups: isGrouped ? groupUnits(matching, items, purchaseOrders) : [],
    };
  }, [units, applied, isGrouped, items, purchaseOrders, sort]);

  const { isOpen, toggle, setAllOpen } = openGroups(state, applied, onStateChange);
  const slices = pageGroups(
    groups.map((group) => ({ size: group.units.length, open: isOpen(group.key) })),
    page,
    pageSize,
  );
  const blocks: Block[] = slices.slices.map(({ index, start, end, continued }) => {
    const group = groups[index];
    return {
      group,
      index,
      isOpen: isOpen(group.key),
      continued,
      lines: group.units
        .slice(start, end)
        .map((unit, position) => ({ id: unit.id, no: mdlOutlineNo(index, start + position), unit })),
    };
  });
  const flatPages = Math.max(1, Math.ceil(shown.length / pageSize));
  const flatPage = Math.min(page, flatPages);
  const flatStart = (flatPage - 1) * pageSize;
  const flatLines: Line[] = isGrouped
    ? []
    : shown
        .slice(flatStart, flatStart + pageSize)
        .map((unit, position) => ({ id: unit.id, no: number(flatStart + position + 1), unit }));

  const changeFilters = (changes: Partial<RegisterFilters>) => change({ filters: { ...filters, ...changes }, page: 1 });
  const clear = () => changeFilters(NO_REGISTER_FILTERS);

  /* ── columns ── */

  // Under its purchase order a drawing's vendor is on the strip above it. Most lists are wider than
  // the screen, so what a person acts on comes first and what they look up comes last.
  const orderColumns: Record<"vendor" | "po" | "ordered", GridColumn<Line>[]> = {
    vendor: isGrouped ? [] : [{ header: "Vendor", className: TEXT_COLUMN, cell: ({ unit }) => lines(unit.vendorNames.join(", ")) }],
    po: isGrouped ? [] : [{ header: "Purchase order", className: TEXT_COLUMN, cell: ({ unit }) => lines(unit.poNumbers.join(", ")) }],
    ordered: isGrouped ? [] : [{ header: "Ordered on", sortKey: "ordered", cell: ({ unit }) => formatMdlDate(unit.orderedOn) }],
  };
  // Only when somebody was asked again, so the list is not two columns wider for nothing.
  const isAskedAgain = view !== "collected" && units.some((unit) => unit.sub?.recollectionRequested);

  const nameButton = ({ unit }: Line) => (
    <button
      type="button"
      title={unitLabel(unit)}
      onClick={() => actions.openDetails(unit)}
      className="flex min-h-9 w-full min-w-0 items-center rounded-sm text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{unitLabel(unit)}</span>
    </button>
  );
  const receivedOn = ({ unit }: Line) => formatMdlDate(unit.sub?.collection?.receivedOn);
  const sender = ({ unit }: Line) => unit.sub?.collection?.vendorName ?? "";

  const askedColumns: GridColumn<Line>[] = isAskedAgain
    ? [
        { header: "Why a fresh copy", className: TEXT_COLUMN, cell: ({ unit }) => lines(askedAgainWhy(unit.sub)) },
        {
          header: "Fresh\u00a0copy asked\u00a0on",
          cell: ({ unit }) => {
            const asked = unit.sub?.recollectionRequested?.requestedOn;
            return asked ? <span className="font-semibold text-rose-600">{formatMdlDate(asked)}</span> : dash;
          },
        },
      ]
    : [];
  const plannedColumns: GridColumn<Line>[] = [
    { header: "Planned end", sortKey: "plannedEnd", cell: ({ unit }) => <PlannedEnd unit={unit} /> },
    {
      header: "Late by",
      align: "right",
      cell: ({ unit }) =>
        unit.late === null ? dash : <span className="font-semibold tabular-nums text-rose-600">{plural(unit.late, "day")}</span>,
    },
  ];
  const stageColumn: GridColumn<Line> = {
    header: "Stage",
    cell: ({ unit }) => (unit.stage ? <Badge status={unit.stage} /> : dash),
  };
  const assigneeColumn: GridColumn<Line> = {
    header: "Assigned to",
    sortKey: "assignee",
    className: PERSON_COLUMN,
    cell: ({ unit }) => (unit.assigneeName ? lines(unit.assigneeName) : UNASSIGNED),
  };
  const viewColumns: Record<CollectionView, GridColumn<Line>[]> = {
    pending: [
      ...orderColumns.vendor,
      stageColumn,
      ...plannedColumns,
      assigneeColumn,
      ...askedColumns,
      ...orderColumns.po,
      ...orderColumns.ordered,
    ],
    collected: [
      { header: "Received on", sortKey: "received", cell: receivedOn },
      { header: "Collected from", className: TEXT_COLUMN, cell: (row) => lines(sender(row)) },
      stageColumn,
      {
        header: "Vendor’s copy",
        cell: ({ unit }) => {
          const copy = vendorCopyOf(unit);
          return copy ? <CopyStateBadge state={copy.state} /> : dash;
        },
      },
      assigneeColumn,
      { header: "Note", className: TEXT_COLUMN, cell: ({ unit }) => lines(unit.sub?.collection?.remark) },
      ...orderColumns.po,
      ...orderColumns.vendor,
      ...orderColumns.ordered,
    ],
    register: [
      { header: "Latest copy", cell: ({ unit }) => <CopyButton unit={unit} onOpen={actions.openFile} /> },
      {
        header: "Use of the copy",
        cell: ({ unit }) => {
          const { current } = drawingCopies(unit.record);
          return current ? <CopyStateBadge state={current.state} /> : dash;
        },
      },
      { header: "Status", sortKey: "status", cell: ({ unit }) => <Badge status={unit.status} /> },
      stageColumn,
      ...plannedColumns,
      assigneeColumn,
      ...orderColumns.vendor,
      { header: "Received on", sortKey: "received", cell: receivedOn },
      { header: "Collected from", className: TEXT_COLUMN, cell: (row) => lines(sender(row)) },
      { header: "Approved on", sortKey: "approved", cell: ({ unit }) => formatMdlDate(unit.approveDate) },
      ...askedColumns,
      { header: "Doc No.", className: TEXT_COLUMN, cell: ({ unit }) => lines(unit.docNo) },
      { header: "Drawing No.", className: TEXT_COLUMN, cell: ({ unit }) => lines(unit.drawingNo) },
      ...orderColumns.po,
      ...orderColumns.ordered,
    ],
  };

  const columns: GridColumn<Line>[] = [
    { header: "SL No", className: "tabular-nums", cell: ({ no }) => no },
    { header: "Drawing", className: "min-w-[10.5rem] max-w-[20rem] whitespace-normal", pin: "left", sortKey: "title", cell: nameButton },
    // The space that does not break keeps a heading to two lines.
    { header: "BOQ SL\u00a0No", className: "tabular-nums", cell: ({ unit }) => unit.slNo || dash },
    { header: "Item", className: TEXT_COLUMN, sortKey: "item", cell: ({ unit }) => lines(unit.item) },
    ...viewColumns[view],
    {
      header: "Actions",
      align: "right",
      className: "w-24 py-0",
      pin: "right",
      cell: ({ unit }) => (
        <RowActions
          unit={unit}
          copy={view === "collected" ? vendorCopyOf(unit) : null}
          userId={userId}
          canCollect={canCollect}
          labels={view === "pending" ? "step" : "none"}
          actions={actions}
        />
      ),
    },
  ];

  const cardColumns: PmListColumn<Line>[] = [
    { header: "Drawing", mobile: "title", cell: nameButton },
    // A line of its own: in half a card's width it would be five.
    { header: "Item", mobile: "title", cell: ({ unit }) => (unit.item ? <ClampedText text={unit.item} /> : null) },
    {
      // On a wrapping line of their own: beside the name, two long badges would leave it a word wide.
      header: "State",
      mobile: "title",
      cell: ({ unit }) => {
        const copy = view === "collected" ? vendorCopyOf(unit) : view === "register" ? drawingCopies(unit.record).current : null;
        return (
          <span className="flex flex-wrap items-center gap-1.5 pt-1">
            {unit.stage ? <Badge status={unit.stage} /> : null}
            {copy ? <CopyStateBadge state={copy.state} /> : null}
            {view !== "collected" && unit.late !== null ? (
              <StatusBadge tone="danger">{plural(unit.late, "day")} late</StatusBadge>
            ) : null}
          </span>
        );
      },
    },
    ...(isAskedAgain
      ? [
          {
            header: "Fresh copy",
            mobile: "title" as const,
            cell: ({ unit }: Line) => {
              const asked = unit.sub?.recollectionRequested;
              const why = askedAgainWhy(unit.sub);
              return asked ? (
                <span className="mt-0.5 flex items-start gap-1 text-rose-700">
                  <RotateCcw className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>
                    Fresh copy asked for on {formatMdlDate(asked.requestedOn)}
                    {why ? `. ${why}` : ""}
                  </span>
                </span>
              ) : null;
            },
          },
        ]
      : []),
    { header: "BOQ SL No", cell: ({ unit }) => unit.slNo || "—" },
    ...(view === "pending" ? [] : [{ header: "Received on", cell: receivedOn }]),
    ...(view === "collected"
      ? [{ header: "Collected from", cell: (row: Line) => sender(row) || "—" }]
      : [{ header: "Planned end", cell: ({ unit }: Line) => <PlannedEnd unit={unit} /> }]),
    ...(view === "register" ? [{ header: "Approved on", cell: ({ unit }: Line) => formatMdlDate(unit.approveDate) }] : []),
    { header: "Assigned to", cell: ({ unit }) => unit.assigneeName || UNASSIGNED },
    ...(isGrouped
      ? []
      : [
          { header: "Purchase order", cell: ({ unit }: Line) => unit.poNumbers.join(", ") || "—" },
          { header: "Vendor", cell: ({ unit }: Line) => unit.vendorNames.join(", ") || "—" },
        ]),
    {
      header: "Actions",
      mobile: "footer",
      cell: ({ unit }) => {
        const copy = view === "collected" ? vendorCopyOf(unit) : view === "register" ? drawingCopies(unit.record).current : null;
        return (
          <>
            <RowActions unit={unit} userId={userId} canCollect={canCollect} labels="all" actions={actions} />
            {copy ? <CopyButton unit={unit} copy={copy} onOpen={actions.openFile} /> : null}
          </>
        );
      },
    },
  ];
  const cards = (lines: Line[]) => <PmDataList cardsOnly rows={lines} columns={cardColumns} />;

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
      <GroupFacts units={group.units} view={view} />
    </GroupStrip>
  );

  /* ── the list ── */

  const { file, sheet, order, sorts } = VIEW[view];
  const pageTotal = isGrouped ? slices.total : shown.length;
  const isEveryGroupOpen = groups.every((group) => isOpen(group.key));
  const hasOverdue = view !== "collected" && units.some((unit) => unit.overdue);

  return (
    <>
      <div ref={topRef} className="scroll-mt-20" />
      <TableCard
        scroll="natural"
        toolbar={
          <FilterBar
            // On a phone the count and the buttons share a line of their own, at its two ends.
            className="max-sm:[&>div:last-child]:grow"
            search={{
              value: filters.q,
              onChange: (q) => changeFilters({ q }),
              placeholder: "Drawing, item, vendor, PO…",
              label: "Search the drawings",
            }}
            activeCount={activeFilterCount(filters)}
            onClear={clear}
            summary={shown.length === units.length ? plural(units.length, "drawing") : `${number(shown.length)} of ${plural(units.length, "drawing")}`}
            actions={
              <>
                {isGrouped && groups.length > 1 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-9"
                    onClick={() =>
                      setAllOpen(
                        groups.map((group) => group.key),
                        !isEveryGroupOpen,
                      )
                    }
                  >
                    {isEveryGroupOpen ? "Close all" : "Open all"}
                  </Button>
                ) : null}
                <PmExportButton
                  filename={pmMdlFileName(project.projectName, today, file).replace(/\.xlsx$/, "")}
                  sheetName={sheet}
                  disabled={!shown.length}
                  // Each drawing once, also one that is under two orders on screen.
                  build={() => drawingListSheet(isGrouped ? [...new Set(groups.flatMap((group) => group.units))] : shown)}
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
            {options.vendors.length > 1 ? (
              <MdlFilterSelect
                label="Vendor"
                value={filters.vendor}
                options={filterOptions(options.vendors)}
                onChange={(vendor) => changeFilters({ vendor })}
              />
            ) : null}
            {options.pos.length > 1 ? (
              <MdlFilterSelect
                label="Purchase order"
                value={filters.po}
                options={filterOptions(options.pos)}
                onChange={(po) => changeFilters({ po })}
              />
            ) : null}
            {options.stages.length > 1 ? (
              <MdlFilterSelect
                label="Stage"
                value={filters.stage}
                options={filterOptions(options.stages)}
                onChange={(stage) => changeFilters({ stage })}
              />
            ) : null}
            {view === "register" ? (
              <MdlFilterSelect
                label="Status"
                value={filters.status}
                options={filterOptions(MDL_OVERALL_STATUSES)}
                onChange={(status) => changeFilters({ status })}
              />
            ) : null}
            {view === "register" && options.copies.length > 1 ? (
              <MdlFilterSelect
                label="Latest copy"
                value={filters.copy}
                options={options.copies.map((value) => ({
                  value,
                  label: value === NO_COPY ? "No drawing yet" : COPY_STATE_LABEL[value],
                }))}
                onChange={(copy) => changeFilters({ copy })}
              />
            ) : null}
            {hasOverdue || filters.court ? (
              <MdlFilterSelect
                label="Planned end"
                value={filters.court ?? ""}
                options={[{ value: "overdue", label: "Overdue" }]}
                onChange={(value) => changeFilters({ court: (value || null) as CourtFilter | null })}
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
            {isGrouped ? null : (
              // The table's headings sort on a desktop; cards have none.
              <MdlFilterSelect
                className="sm:hidden"
                label="Sort by"
                none={order}
                value={sortValue(sort, "register")}
                options={sortOptions(REGISTER_SORTS.filter(({ key }) => sorts.includes(key)))}
                onChange={(value) => change({ sort: sortFromValue(value, "register"), page: 1 })}
              />
            )}
          </FilterBar>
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
        {!shown.length ? (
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
        ) : (
          <>
            <Table ref={tableRef} stickyHeader containerClassName={GRID_FRAME} aria-label={sheet}>
              <GridHead
                columns={columns}
                sort={isGrouped ? undefined : sort}
                onSort={(key) => change({ sort: nextSort(sort, key, "register"), page: 1 })}
              />
              <TableBody>
                {isGrouped
                  ? blocks.flatMap((block) => [
                      <GridGroupRow key={block.group.key} colSpan={columns.length} onToggle={() => toggle(block.group.key)}>
                        {strip(block)}
                      </GridGroupRow>,
                      // A drawing owed under two orders is under both, so its rows are keyed within the order.
                      <Fragment key={`${block.group.key}/rows`}>
                        {block.lines.map((row) => (
                          <GridRow key={row.id} row={row} columns={columns} />
                        ))}
                      </Fragment>,
                    ])
                  : flatLines.map((row) => <GridRow key={row.id} row={row} columns={columns} />)}
              </TableBody>
            </Table>

            <div className="sm:hidden">
              {isGrouped ? (
                <div className="divide-y">
                  {blocks.map((block) => (
                    <div key={block.group.key}>
                      <div className="bg-muted/50 px-3 py-2">{strip(block, () => toggle(block.group.key))}</div>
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
    </>
  );
}
