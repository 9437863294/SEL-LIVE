"use client";

/**
 * The register of drawing transmittals: what went to whom and why, and what nobody has confirmed yet.
 * Search, filters, paging and export go by what the filters leave, whichever page of it is on screen.
 */

import { useDeferredValue, useMemo, useRef } from "react";
import Link from "next/link";
import { Eye, Printer, SearchX } from "lucide-react";
import { filterOptions, MdlFilterSelect } from "@/components/project-management/mdl-form-kit";
import {
  dash,
  GRID_FRAME,
  GridHead,
  GridRow,
  lines,
  nextSort,
  number,
  PERSON_COLUMN,
  plural,
  showTop,
  sortFromValue,
  sortOptions,
  sortValue,
  TEXT_COLUMN,
  type GridColumn,
  type ListSort,
} from "@/components/project-management/mdl-list-parts";
import { transmittalPrintHref, TransmittalStatusBadge } from "@/components/project-management/mdl-transmittal-parts";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { PmDataList, PmEmptyState, type PmListColumn } from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { InfoTip } from "@/components/shared/info-tip";
import { Pager } from "@/components/shared/pager";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import { Table, TableBody } from "@/components/ui/table";
import { formatMdlDate } from "@/lib/mdl";
import { pmMdlFileName } from "@/lib/mdl-drawing-items";
import { activeFilterCount } from "@/lib/project-management-mdl-register";
import type { DrawingProject } from "@/lib/project-management-mdl-service";
import {
  daysWaiting,
  NO_TRANSMITTAL_FILTERS,
  sortTransmittals,
  TRANSMITTAL_SORTS,
  transmittalMatches,
  transmittalOptions,
  transmittalSheet,
  type DrawingTransmittal,
  type TransmittalFilters,
  type TransmittalSortKey,
  type TransmittalStatus,
} from "@/lib/project-management-mdl-transmittals";
import { cn } from "@/lib/utils";

/** What is being asked of the list. The page holds it, so coming back to the view finds it as it was left. */
export interface TransmittalListState {
  filters: TransmittalFilters;
  sort: ListSort<TransmittalSortKey>;
}

export const newTransmittalList = (): TransmittalListState => ({
  filters: NO_TRANSMITTAL_FILTERS,
  sort: { key: "newest", descending: false },
});

/** Columns for a screen with the room: from 1700px, and from 2000px. */
const FROM_WIDE = "max-[1699px]:hidden";
const FROM_FULL = "max-[1999px]:hidden";

type Row = DrawingTransmittal;

export function MdlTransmittalList({
  transmittals,
  state,
  onStateChange,
  project,
  today,
  onOpen,
}: {
  /** Newest first; the page shows something else while there are none. */
  transmittals: Row[];
  state: TransmittalListState;
  onStateChange: (state: TransmittalListState) => void;
  project: DrawingProject;
  /** 'YYYY-MM-DD' on the reader's calendar. */
  today: string;
  onOpen: (entry: Row) => void;
}) {
  const tableRef = useRef<HTMLTableElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  const { filters, sort } = state;
  // Typing stays quick on a long list: the rows follow a moment later.
  const applied = useDeferredValue(filters);
  const options = useMemo(() => transmittalOptions(transmittals), [transmittals]);
  const shown = useMemo(
    () =>
      sortTransmittals(
        transmittals.filter((entry) => transmittalMatches(entry, applied)),
        sort.key,
        sort.descending ? "desc" : "asc",
        today,
      ),
    [transmittals, applied, sort, today],
  );
  const paging = usePaging(shown);

  const change = (changes: Partial<TransmittalListState>) => {
    onStateChange({ ...state, ...changes });
    paging.pager.onPage(1);
  };
  const changeFilters = (changes: Partial<TransmittalFilters>) => change({ filters: { ...filters, ...changes } });
  const clear = () => changeFilters(NO_TRANSMITTAL_FILTERS);

  /* ── columns ── */

  const name = (entry: Row) => (
    <button
      type="button"
      onClick={() => onOpen(entry)}
      className="flex min-h-9 w-full items-center rounded-sm text-left font-medium tabular-nums hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {entry.transmittalNo || "No number"}
    </button>
  );
  const waiting = (entry: Row) => {
    const days = daysWaiting(entry, today);
    return days === null ? dash : number(days);
  };
  const actions = (entry: Row, withLabels: boolean) => (
    <div className={withLabels ? "flex w-full gap-2" : "flex justify-end gap-1"}>
      <Button
        type="button"
        variant={withLabels ? "outline" : "ghost"}
        size={withLabels ? "sm" : "icon"}
        className={withLabels ? undefined : "h-9 w-9"}
        aria-label={`Open ${entry.transmittalNo}`}
        title="Open the transmittal"
        onClick={() => onOpen(entry)}
      >
        <Eye className={withLabels ? "mr-1.5 h-4 w-4" : "h-4 w-4"} aria-hidden="true" />
        {withLabels ? "Open" : null}
      </Button>
      <Button
        asChild
        variant={withLabels ? "outline" : "ghost"}
        size={withLabels ? "sm" : "icon"}
        className={withLabels ? undefined : "h-9 w-9"}
      >
        <Link
          href={transmittalPrintHref(project.id, entry.id)}
          target="_blank"
          aria-label={`Print the cover sheet of ${entry.transmittalNo}`}
          title="Print the cover sheet"
        >
          <Printer className={withLabels ? "mr-1.5 h-4 w-4" : "h-4 w-4"} aria-hidden="true" />
          {withLabels ? "Cover sheet" : null}
        </Link>
      </Button>
    </div>
  );

  // What matters most fits a laptop. The rest is in the record and the Excel file, and on a wide screen.
  const columns: GridColumn<Row, TransmittalSortKey>[] = [
    { header: "Transmittal No.", className: "min-w-[10.5rem]", pin: "left", cell: name },
    { header: "Date", sortKey: "date", cell: (entry) => formatMdlDate(entry.transmittalDate) },
    { header: "Sent to", className: TEXT_COLUMN, sortKey: "recipient", cell: (entry) => lines(entry.recipientName) },
    { header: "Purpose", sortKey: "purpose", cell: (entry) => entry.purpose || dash },
    { header: "Status", sortKey: "status", cell: (entry) => <TransmittalStatusBadge status={entry.status} /> },
    { header: "Days waiting", align: "right", className: "tabular-nums", sortKey: "waiting", cell: waiting },
    { header: "Drawings", align: "right", className: "tabular-nums", sortKey: "drawings", cell: (entry) => number(entry.drawings.length) },
    { header: "Documents", align: "right", className: cn("tabular-nums", FROM_WIDE), headClassName: FROM_WIDE, sortKey: "documents", cell: (entry) => number(entry.documents.length) },
    { header: "Recipient type", className: FROM_FULL, headClassName: FROM_FULL, sortKey: "type", cell: (entry) => entry.recipientType || dash },
    { header: "Sent via", className: FROM_WIDE, headClassName: FROM_WIDE, sortKey: "via", cell: (entry) => entry.sentVia || dash },
    { header: "Acknowledged on", sortKey: "acknowledged", cell: (entry) => formatMdlDate(entry.acknowledgedOn) },
    { header: "Acknowledged by", className: cn(PERSON_COLUMN, FROM_WIDE), headClassName: FROM_WIDE, cell: (entry) => lines(entry.acknowledgedBy) },
    { header: "Recorded by", className: cn(PERSON_COLUMN, FROM_FULL), headClassName: FROM_FULL, sortKey: "maker", cell: (entry) => lines(entry.createdByName) },
    { header: "Remarks", className: cn(TEXT_COLUMN, FROM_FULL), headClassName: FROM_FULL, cell: (entry) => lines(entry.remarks) },
    { header: "Actions", align: "right", className: "w-24 py-0", pin: "right", cell: (entry) => actions(entry, false) },
  ];

  const cardColumns: PmListColumn<Row>[] = [
    { header: "Transmittal No.", mobile: "title", cell: name },
    { header: "Status", mobile: "title", cell: (entry) => <TransmittalStatusBadge status={entry.status} /> },
    // A line of its own on a phone: beside a label it would be cut, and there is no hover to read it by.
    { header: "Sent to", mobile: "title", cell: (entry) => entry.recipientName || null },
    { header: "Remarks", mobile: "title", cell: (entry) => entry.remarks || null },
    { header: "Date", cell: (entry) => formatMdlDate(entry.transmittalDate) },
    { header: "Purpose", cell: (entry) => entry.purpose || "—" },
    { header: "Drawings", cell: (entry) => number(entry.drawings.length) },
    { header: "Documents", cell: (entry) => number(entry.documents.length) },
    { header: "Days waiting", cell: waiting },
    { header: "Acknowledged on", cell: (entry) => formatMdlDate(entry.acknowledgedOn) },
    { header: "Actions", mobile: "footer", cell: (entry) => actions(entry, true) },
  ];

  /* ── the list ── */

  const total = plural(transmittals.length, "transmittal");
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
              placeholder: "Number, drawing, recipient…",
              label: "Search the transmittals",
            }}
            activeCount={activeFilterCount(filters)}
            onClear={clear}
            summary={
              <span className="inline-flex items-center gap-1.5">
                {shown.length === transmittals.length ? total : `${number(shown.length)} of ${total}`}
                <InfoTip label="About the transmittals">
                  A transmittal records which drawings went to whom, at which revision, and who confirmed that they arrived.
                  Seeing them needs the right MDL › View; recording and acknowledging one needs MDL › Edit. One that nobody has
                  acknowledged yet can still be corrected.
                </InfoTip>
              </span>
            }
            actions={
              <PmExportButton
                filename={pmMdlFileName(project.projectName, today, "Transmittals").replace(/\.xlsx$/, "")}
                sheetName="Transmittals"
                disabled={!shown.length}
                build={() => transmittalSheet(shown, today)}
              />
            }
          >
            {options.statuses.length > 1 ? (
              <MdlFilterSelect
                label="Status"
                value={filters.status}
                options={filterOptions(options.statuses)}
                onChange={(status) => changeFilters({ status: status as TransmittalStatus | "" })}
              />
            ) : null}
            {options.purposes.length > 1 ? (
              <MdlFilterSelect
                label="Purpose"
                value={filters.purpose}
                options={filterOptions(options.purposes)}
                onChange={(purpose) => changeFilters({ purpose })}
              />
            ) : null}
            {options.recipientTypes.length > 1 ? (
              <MdlFilterSelect
                label="Recipient type"
                value={filters.recipientType}
                options={filterOptions(options.recipientTypes)}
                onChange={(recipientType) => changeFilters({ recipientType })}
              />
            ) : null}
            {options.recipients.length > 1 ? (
              <MdlFilterSelect
                label="Sent to"
                value={filters.recipient}
                options={filterOptions(options.recipients)}
                onChange={(recipient) => changeFilters({ recipient })}
              />
            ) : null}
            {/* The table's headings sort on a desktop; cards have none. */}
            <MdlFilterSelect
              className="sm:hidden"
              label="Sort by"
              none="newest first"
              value={sortValue(sort, "newest")}
              options={sortOptions(TRANSMITTAL_SORTS)}
              onChange={(value) => change({ sort: sortFromValue(value, "newest") })}
            />
          </FilterBar>
        }
        footer={
          shown.length > 25 ? (
            <Pager
              {...paging.pager}
              onPage={(page) => {
                paging.pager.onPage(page);
                showTop(tableRef.current, topRef.current);
              }}
            />
          ) : undefined
        }
      >
        {shown.length ? (
          <>
            <Table ref={tableRef} stickyHeader containerClassName={GRID_FRAME} aria-label="Transmittals">
              <GridHead columns={columns} sort={sort} onSort={(key) => change({ sort: nextSort(sort, key, "newest") })} />
              <TableBody>
                {paging.rows.map((entry) => (
                  <GridRow key={entry.id} row={entry} columns={columns} />
                ))}
              </TableBody>
            </Table>
            <div className="bg-muted/20 p-2.5 sm:hidden">
              <PmDataList cardsOnly rows={paging.rows} columns={cardColumns} />
            </div>
          </>
        ) : (
          <PmEmptyState
            icon={SearchX}
            title="No transmittal matches these filters"
            description="Change the search or a filter to see more."
            action={
              <Button variant="outline" onClick={clear}>
                Clear filters
              </Button>
            }
          />
        )}
      </TableCard>
    </>
  );
}
