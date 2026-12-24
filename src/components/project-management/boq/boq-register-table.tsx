"use client";

/**
 * A page of BOQ lines: a table from `sm` up, cards on a phone. Shared by BOQ Costing and the
 * Operational BOQ, which differ only in their columns and in what a line offers.
 *
 * Not a `PmDataList`: a company may show thirty columns here. The table keeps its own scroll box,
 * with the headings, the serial, the description, the buttons and the totals held at its edges, and
 * a card shows the first few of the chosen columns and opens to all there are.
 */

import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import Link from "next/link";
import type { CheckedState } from "@radix-ui/react-checkbox";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronRight, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { StatusBadge } from "@/components/shared/status-badge";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import {
  boqCell,
  boqCellText,
  boqColumnTotal,
  boqNumber,
  boqSerialColumn,
  boqSlNo,
  formatBoqNumber,
  isBoqFigureColumn,
  type BoqCell,
  type BoqRegisterColumn,
  type BoqRegisterRow,
  type BoqRegisterTotals,
  type BoqSortDirection,
  type BoqSourceKey,
} from "@/lib/project-management-boq-register";
import type { FabricationBomItem } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface BoqSort {
  key: string;
  direction: BoqSortDirection;
}

/** How many columns a card shows before "Show all". */
const CARD_COLUMNS = 8;

/** Held at an edge of the scroll box. The fill is the row's own, or the columns would show through. */
const PINNED = "sticky z-[5] bg-inherit";
const LEFT_EDGE = "shadow-[1px_0_0_0_hsl(var(--border))]";
const RIGHT_EDGE = "lg:shadow-[-1px_0_0_0_hsl(var(--border))]";

const HELD_WIDTHS = "[--boq-serial:5.5rem] [--boq-name:11rem] lg:[--boq-name:13rem] 2xl:[--boq-name:18rem]";
const CHECKBOX_WIDTH = "2.5rem";

interface HeldColumn {
  style: CSSProperties & { left: string };
  /** The one the other columns slide under. */
  isLast: boolean;
}

const TEXT_BUTTON =
  "block w-full rounded-sm text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** The column that names a line: its description, or the first one shown when that is hidden. */
const nameColumn = (columns: readonly BoqRegisterColumn[]): string =>
  (columns.find((column) => column.key === "Description") ?? columns[0])?.key ?? "";

/**
 * What says which line a row is, kept in view while the rest is scrolled sideways, in the page's
 * order. Each stands right after the one before it, so all but the last keep a fixed width; a
 * description that comes last takes what the other columns leave.
 */
function heldColumns(columns: readonly BoqRegisterColumn[], selectable: boolean): ReadonlyMap<string, HeldColumn> {
  const serial = boqSerialColumn(columns);
  const name = nameColumn(columns);
  const keys = columns.map((column) => column.key).filter((key) => key === serial || key === name);
  const before = selectable ? [CHECKBOX_WIDTH] : [];
  return new Map(
    keys.map((key, index) => {
      const left = before.length ? `calc(${before.join(" + ")})` : "0px";
      const width = key === name ? "var(--boq-name)" : "var(--boq-serial)";
      const isLast = index === keys.length - 1;
      before.push(width);
      const style =
        isLast && key === name
          ? { left, minWidth: width, maxWidth: 0, width: "100%" }
          : { left, minWidth: width, maxWidth: width };
      return [key, { style, isLast }];
    }),
  );
}

/** A line in a few words, for the buttons on it. */
const lineName = (row: BoqRegisterRow): string =>
  String(row.item["ERP SL NO"] ?? "").trim() || boqSlNo(row.item) || String(row.item.Description ?? "").trim() || "this line";

const bomOf = (row: BoqRegisterRow): FabricationBomItem[] =>
  Array.isArray(row.item.bom) ? (row.item.bom as FabricationBomItem[]) : [];

/** A click on the line itself: not on a control in it, nor at the end of selecting its text. */
const isLineClick = (event: MouseEvent<HTMLElement>): boolean => {
  const target = event.target as HTMLElement;
  // A note opened from a cell is drawn outside the row, but its clicks still arrive here.
  if (!event.currentTarget.contains(target) || target.closest("button, a, label")) return false;
  return !window.getSelection()?.toString();
};

function CellValue({ column, cell }: { column: BoqRegisterColumn; cell: BoqCell }) {
  if (cell.kind === "none") return <span className="text-muted-foreground">—</span>;
  if (cell.kind === "unread") {
    return (
      <span className="text-amber-700" title="The register this comes from could not be read">
        Not read
      </span>
    );
  }
  if (cell.kind === "status") {
    // An issued MDCC is the gate cleared, not merely a document sent.
    const cleared = column.key === "MDCC Status" && cell.text === "Issued";
    return <StatusBadge status={cell.text} tone={cleared ? "success" : pmStatusTone(cell.text)} />;
  }
  if (cell.kind === "check") {
    return (
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`${boqCellText(cell)}: what does not agree`}
            // Wider than the pill it draws, for a thumb.
            className="-m-2 rounded-full p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <StatusBadge status={cell.severity} tone={cell.severity === "critical" ? "danger" : "warning"}>
              {boqCellText(cell)}
            </StatusBadge>
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-3 text-xs leading-relaxed">
          <ul className="list-disc space-y-1 pl-4">
            {cell.messages.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </PopoverContent>
      </Popover>
    );
  }
  return <>{boqCellText(cell)}</>;
}

function BomList({ bom }: { bom: readonly FabricationBomItem[] }) {
  const figure = (value: unknown) => {
    const number = boqNumber(value);
    return number === null ? "—" : formatBoqNumber(number);
  };
  return (
    <div className="space-y-2">
      <p className="text-[13px] font-semibold">Bill of materials</p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Mark no.</TableHead>
            <TableHead>Section</TableHead>
            <TableHead className="text-right">Qty per set</TableHead>
            <TableHead className="text-right">Total weight (kg)</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {bom.map((part, index) => (
            <TableRow key={part.id || index}>
              <TableCell>{part.markNo || "—"}</TableCell>
              <TableCell>{part.section || "—"}</TableCell>
              <TableCell className="text-right tabular-nums">{figure(part.qtyPerSet)}</TableCell>
              <TableCell className="text-right tabular-nums">{figure(part.totalWtKg)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

interface LineProps {
  row: BoqRegisterRow;
  /** The columns chosen for the page. */
  columns: readonly BoqRegisterColumn[];
  unread: ReadonlySet<BoqSourceKey>;
  /** Undefined where lines cannot be selected. */
  selected: boolean | undefined;
  /** The line's own page. */
  href: string;
  onSelect: (id: string, selected: boolean) => void;
  onOpen: (row: BoqRegisterRow) => void;
  onEdit?: (row: BoqRegisterRow) => void;
}

function LineActions({
  row,
  href,
  onEdit,
  bomCount,
  bomOpen,
  onToggleBom,
  onCard = false,
}: Pick<LineProps, "row" | "href" | "onEdit"> & {
  bomCount: number;
  bomOpen: boolean;
  onToggleBom: () => void;
  /** On a phone's card: sized for a thumb, with the word beside the picture. */
  onCard?: boolean;
}) {
  const name = lineName(row);
  const className = onCard ? "h-9 px-3" : "h-8 px-2.5";
  const Chevron = bomOpen ? ChevronDown : ChevronRight;
  return (
    <>
      {bomCount ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={className}
          aria-expanded={bomOpen}
          aria-label={`Bill of materials of ${name}`}
          onClick={onToggleBom}
        >
          <Chevron className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
          BOM
        </Button>
      ) : null}
      {row.figures.heading ? null : (
        <Button asChild variant="outline" size="sm" className={className}>
          <Link href={href} aria-label={`Everything recorded against ${name}`} title="Everything recorded against this line">
            360°
          </Link>
        </Button>
      )}
      {onEdit ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={onCard ? className : "h-8 w-8 px-0"}
          aria-label={`Edit ${name}`}
          title="Edit"
          onClick={() => onEdit(row)}
        >
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          {onCard ? <span className="ml-1.5">Edit</span> : null}
        </Button>
      ) : null}
    </>
  );
}

/** One line of the table. Memoised: typing in the search box must not redraw every cell. */
const TableLine = memo(function TableLine({
  row,
  columns,
  held,
  unread,
  selected,
  href,
  onSelect,
  onOpen,
  onEdit,
}: LineProps & { held: ReadonlyMap<string, HeldColumn> }) {
  const [bomOpen, setBomOpen] = useState(false);
  const bom = bomOf(row);
  const heading = row.figures.heading;
  const selectable = selected !== undefined;
  const nameKey = nameColumn(columns);

  return (
    <>
      <TableRow
        data-state={selected ? "selected" : undefined}
        onClick={(event) => {
          if (isLineClick(event)) onOpen(row);
        }}
        className={cn("cursor-pointer", heading ? "bg-slate-50 font-semibold" : "bg-card")}
      >
        {selectable ? (
          <TableCell className={cn(PINNED, "left-0 w-10 min-w-10 px-3")}>
            <Checkbox
              checked={selected}
              onCheckedChange={(state) => onSelect(row.id, state === true)}
              aria-label={`Select ${lineName(row)}`}
            />
          </TableCell>
        ) : null}
        {columns.map((column) => {
          const cell = boqCell(row, column, unread);
          const text = boqCellText(cell);
          const place = held.get(column.key);
          if (place) {
            return (
              <TableCell
                key={column.key}
                className={cn(PINNED, place.isLast && LEFT_EDGE)}
                style={place.style}
              >
                {column.key === nameKey ? (
                  <button type="button" onClick={() => onOpen(row)} title={text} className={cn(TEXT_BUTTON, "truncate")}>
                    {text || "—"}
                  </button>
                ) : (
                  <span className="block truncate tabular-nums" title={text}>
                    {text || "—"}
                  </span>
                )}
              </TableCell>
            );
          }
          if (isBoqFigureColumn(column)) {
            return (
              <TableCell key={column.key} className="whitespace-nowrap text-right tabular-nums">
                <CellValue column={column} cell={cell} />
              </TableCell>
            );
          }
          return (
            <TableCell key={column.key} className="max-w-[14rem] whitespace-nowrap">
              {cell.kind === "text" ? (
                <span className="block truncate" title={text}>
                  {text}
                </span>
              ) : (
                <CellValue column={column} cell={cell} />
              )}
            </TableCell>
          );
        })}
        <TableCell className={cn("bg-inherit lg:sticky lg:right-0 lg:z-[5]", RIGHT_EDGE)}>
          <div className="flex justify-end gap-1.5">
            <LineActions
              row={row}
              href={href}
              onEdit={onEdit}
              bomCount={bom.length}
              bomOpen={bomOpen}
              onToggleBom={() => setBomOpen((open) => !open)}
            />
          </div>
        </TableCell>
      </TableRow>
      {bomOpen ? (
        <TableRow className="bg-card hover:bg-card">
          <TableCell colSpan={columns.length + (selectable ? 2 : 1)} className="p-0">
            {/* Held at the left edge: the row is several times wider than the box around it. */}
            <div className="sticky left-0 w-[min(100%,36rem)] p-4">
              <BomList bom={bom} />
            </div>
          </TableCell>
        </TableRow>
      ) : null}
    </>
  );
});

/** One line on a phone. */
const LineCard = memo(function LineCard({
  row,
  columns,
  allColumns,
  unread,
  selected,
  href,
  onSelect,
  onOpen,
  onEdit,
}: LineProps & { allColumns: readonly BoqRegisterColumn[] }) {
  const [showAll, setShowAll] = useState(false);
  const [bomOpen, setBomOpen] = useState(false);
  const bom = bomOf(row);
  const heading = row.figures.heading;
  const nameKey = nameColumn(columns);
  const named = columns.find((column) => column.key === nameKey);
  const name = named ? boqCellText(boqCell(row, named, unread)) : "";
  const detailsOf = (list: readonly BoqRegisterColumn[]) =>
    list
      .filter((column) => column.key !== nameKey)
      .map((column) => ({ column, cell: boqCell(row, column, unread) }))
      .filter(({ cell }) => cell.kind !== "blank");
  const first = detailsOf(columns).slice(0, CARD_COLUMNS);
  const all = detailsOf(allColumns);
  const shown = showAll ? all : first;

  return (
    <li
      onClick={(event) => {
        if (isLineClick(event)) onOpen(row);
      }}
      className={cn(
        "rounded-xl border border-border/60 p-3.5 shadow-sm",
        heading ? "bg-slate-50" : "bg-card",
        selected && "ring-2 ring-primary",
      )}
    >
      <div className="flex items-start gap-1">
        {selected !== undefined ? (
          <label className="-ml-2 -mt-1.5 flex h-9 w-9 shrink-0 items-center justify-center">
            <Checkbox
              checked={selected}
              onCheckedChange={(state) => onSelect(row.id, state === true)}
              aria-label={`Select ${lineName(row)}`}
            />
          </label>
        ) : null}
        <button type="button" onClick={() => onOpen(row)} className={cn(TEXT_BUTTON, "min-w-0 flex-1 text-sm font-semibold")}>
          <span className="line-clamp-3 break-words">{name || lineName(row)}</span>
        </button>
      </div>

      {shown.length ? (
        <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-border/60 pt-2.5">
          {shown.map(({ column, cell }) => (
            <div key={column.key} className="min-w-0">
              <dt className="truncate text-[11px] text-muted-foreground" title={column.label}>
                {column.label}
              </dt>
              <dd className="mt-0.5 break-words text-[13px] font-medium tabular-nums">
                <CellValue column={column} cell={cell} />
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!heading && all.length > first.length ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-9 px-2 text-primary"
            aria-expanded={showAll}
            onClick={() => setShowAll((all) => !all)}
          >
            {showAll ? "Show less" : `Show all ${all.length}`}
          </Button>
        ) : null}
        <div className="ml-auto flex flex-wrap justify-end gap-2">
          <LineActions
            row={row}
            href={href}
            onEdit={onEdit}
            bomCount={bom.length}
            bomOpen={bomOpen}
            onToggleBom={() => setBomOpen((open) => !open)}
            onCard
          />
        </div>
      </div>
      {bomOpen ? (
        <div className="mt-3 border-t border-border/60 pt-3">
          <BomList bom={bom} />
        </div>
      ) : null}
    </li>
  );
});

export function BoqRegisterTable({
  rows,
  columns,
  allColumns,
  unread,
  sort,
  onSort,
  totals,
  selectedIds,
  onSelect,
  onSelectPage,
  hrefOf,
  onOpen,
  onEdit,
}: {
  /** The page on screen. */
  rows: readonly BoqRegisterRow[];
  /** The columns chosen, in order. */
  columns: readonly BoqRegisterColumn[];
  /** Every column the page has, which a phone's card opens to. */
  allColumns: readonly BoqRegisterColumn[];
  unread: ReadonlySet<BoqSourceKey>;
  sort: BoqSort;
  onSort: (key: string) => void;
  /** What every filtered line adds up to, not only the page. */
  totals: BoqRegisterTotals;
  /** Leave out where lines cannot be selected. */
  selectedIds?: ReadonlySet<string>;
  onSelect: (id: string, selected: boolean) => void;
  onSelectPage: (selected: boolean) => void;
  hrefOf: (row: BoqRegisterRow) => string;
  onOpen: (row: BoqRegisterRow) => void;
  onEdit?: (row: BoqRegisterRow) => void;
}) {
  const tableRef = useRef<HTMLTableElement>(null);
  // Another page, order or filter starts at the top again; how far it is scrolled sideways stays.
  const firstId = rows[0]?.id;
  useEffect(() => {
    tableRef.current?.parentElement?.scrollTo({ top: 0 });
  }, [firstId]);

  const selectable = selectedIds !== undefined;
  const selectedOnPage = selectable ? rows.filter((row) => selectedIds.has(row.id)).length : 0;
  const pageState: CheckedState =
    selectedOnPage === 0 ? false : selectedOnPage === rows.length ? true : "indeterminate";
  const nameKey = nameColumn(columns);
  const held = useMemo(() => heldColumns(columns, selectable), [columns, selectable]);
  const addsUp = columns.some((column) => boqColumnTotal(column.key, totals) !== null);

  const lines = rows.map((row) => ({
    row,
    columns,
    unread,
    selected: selectedIds?.has(row.id),
    href: hrefOf(row),
    onSelect,
    onOpen,
    onEdit,
  }));

  return (
    <>
      <ul className="space-y-2.5 sm:hidden" aria-label="BOQ lines">
        {lines.map((line) => (
          <LineCard key={line.row.id} {...line} allColumns={allColumns} />
        ))}
      </ul>

      <div className="hidden min-w-0 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm sm:block">
        {/* Separate borders: with collapsed ones a held cell leaves its lines behind as it scrolls. */}
        <Table
          ref={tableRef}
          stickyHeader
          containerClassName="max-h-[min(70dvh,44rem)]"
          className={cn(
            "border-separate border-spacing-0 [--table-cell-px:0.75rem] [--table-cell-py:0.5rem] [&_td]:border-b [&_th]:border-b",
            HELD_WIDTHS,
          )}
        >
          <TableHeader>
            <TableRow>
              {selectable ? (
                <TableHead className="left-0 z-20 w-10 min-w-10 px-3">
                  <Checkbox
                    checked={pageState}
                    onCheckedChange={(state) => onSelectPage(state === true)}
                    aria-label="Select the lines on this page"
                  />
                </TableHead>
              ) : null}
              {columns.map((column) => {
                const place = held.get(column.key);
                const figure = isBoqFigureColumn(column);
                const sorted = sort.key === column.key;
                const Arrow = !sorted ? ArrowUpDown : sort.direction === "asc" ? ArrowUp : ArrowDown;
                const arrow = cn("inline h-3.5 w-3.5 align-[-0.2em]", !sorted && "opacity-40");
                return (
                  <TableHead
                    key={column.key}
                    aria-sort={!sorted ? "none" : sort.direction === "asc" ? "ascending" : "descending"}
                    className={cn(
                      "py-2",
                      figure && "min-w-[5.5rem] whitespace-normal text-right",
                      place && "z-20 whitespace-normal",
                      place?.isLast && LEFT_EDGE,
                    )}
                    style={place?.style}
                  >
                    <button
                      type="button"
                      onClick={() => onSort(column.key)}
                      className={cn(
                        "rounded-sm uppercase hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        figure ? "text-right" : "text-left",
                      )}
                    >
                      {/* In the text, so it stays beside the first or the last word of a heading on two lines. */}
                      {figure ? <Arrow className={cn(arrow, "mr-1")} aria-hidden="true" /> : null}
                      {column.label}
                      {figure ? null : <Arrow className={cn(arrow, "ml-1")} aria-hidden="true" />}
                    </button>
                  </TableHead>
                );
              })}
              <TableHead className={cn("text-right lg:right-0 lg:z-20", RIGHT_EDGE)}>Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map((line) => (
              <TableLine key={line.row.id} {...line} held={held} />
            ))}
          </TableBody>
          {addsUp ? (
            <TableFooter>
              <TableRow>
                {selectable ? <TableCell className="sticky bottom-0 left-0 z-20 bg-slate-50" /> : null}
                {columns.map((column) => {
                  const place = held.get(column.key);
                  const total = boqColumnTotal(column.key, totals);
                  const names = column.key === nameKey && total === null;
                  return (
                    <TableCell
                      key={column.key}
                      className={cn(
                        "sticky bottom-0 z-10 whitespace-nowrap bg-slate-50",
                        total !== null && "text-right tabular-nums",
                        place && "z-20",
                        place?.isLast && LEFT_EDGE,
                      )}
                      style={place && { left: place.style.left }}
                    >
                      {total !== null
                        ? formatBoqNumber(total)
                        : names
                          ? `Total of ${totals.lines.toLocaleString("en-IN")} ${totals.lines === 1 ? "line" : "lines"}`
                          : null}
                    </TableCell>
                  );
                })}
                <TableCell className={cn("sticky bottom-0 bg-slate-50 lg:right-0 lg:z-20", RIGHT_EDGE)} />
              </TableRow>
            </TableFooter>
          ) : null}
        </Table>
      </div>
    </>
  );
}
