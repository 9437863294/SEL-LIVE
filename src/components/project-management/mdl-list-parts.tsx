"use client";

/**
 * What the lists of drawings have in common, the register's and the Drawing page's: what is asked of
 * a list and how it is remembered, purchase orders that open and close, a wide table whose names and
 * actions stay in view, and the small marks inside it.
 */

import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight, Eye } from "lucide-react";
import { copyToShow, type DrawingUnitRow } from "@/components/project-management/mdl-drawing-details";
import type { ShownFile } from "@/components/project-management/mdl-file-preview";
import { Button } from "@/components/ui/button";
import { TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatMdlDate, mdlOutlineNo, type MdlPoRef } from "@/lib/mdl";
import {
  COPY_STATE_LABEL,
  drawingCopies,
  isFiltering,
  NO_REGISTER_FILTERS,
  unitLabel,
  type DrawingCopies,
  type RegisterFilters,
  type RegisterSortKey,
} from "@/lib/project-management-mdl-register";
import { cn } from "@/lib/utils";

/* ── what is asked of a list ── */

/** Under their purchase orders, or every drawing on a line of its own. */
export type DrawingListLayout = "orders" | "drawings";

export interface ListSort<K extends string = RegisterSortKey> {
  key: K;
  descending: boolean;
}

/** What is being asked of a list. The page holds it, so coming back to a view finds it as it was left. */
export interface ListState {
  filters: RegisterFilters;
  sort: ListSort;
  page: number;
  pageSize: number;
  /**
   * What has been opened or closed by hand. Groups start closed and open by themselves while a filter
   * is on, so a set made under one filter means nothing under the next: it is kept with its filter.
   */
  turned: { for: RegisterFilters | null; keys: ReadonlySet<string> };
}

const NONE: ReadonlySet<string> = new Set();

export const newListState = (
  filters: Partial<RegisterFilters> = {},
  sort: ListSort = { key: "register", descending: false },
): ListState => ({
  filters: { ...NO_REGISTER_FILTERS, ...filters },
  sort,
  page: 1,
  pageSize: 50,
  turned: { for: null, keys: NONE },
});

/** What is open in a list, and turning it. `applied` are the filters the rows on screen went through. */
export function openGroups(state: ListState, applied: RegisterFilters, onStateChange: (state: ListState) => void) {
  const isFiltered = isFiltering(applied);
  const under = isFiltered ? applied : null;
  const keys = state.turned.for === under ? state.turned.keys : NONE;
  const isOpen = (key: string, byDefault = isFiltered) => (keys.has(key) ? !byDefault : byDefault);
  const turn = (next: ReadonlySet<string>) => onStateChange({ ...state, turned: { for: under, keys: next } });
  return {
    isOpen,
    toggle: (key: string) => {
      const next = new Set(keys);
      if (!next.delete(key)) next.add(key);
      turn(next);
    },
    setAllOpen: (groupKeys: readonly string[], open: boolean) => {
      const next = new Set([...keys].filter((key) => !groupKeys.includes(key)));
      if (open !== isFiltered) for (const key of groupKeys) next.add(key);
      turn(next);
    },
  };
}

/** A heading pressed: that column, then the other way round, then the list's `own` order again. */
export const nextSort = <K extends string>(sort: ListSort<K>, key: K, own: K): ListSort<K> =>
  sort.key !== key ? { key, descending: false } : { key: sort.descending ? own : key, descending: !sort.descending };

/** The sort as one value of a picker, for a phone, where there are no headings to press; "" for its `own` order. */
export const sortValue = <K extends string>({ key, descending }: ListSort<K>, own: K): string =>
  key === own ? "" : `${key}${descending ? "-" : ""}`;

export const sortFromValue = <K extends string>(value: string, own: K): ListSort<K> =>
  value ? { key: value.replace(/-$/, "") as K, descending: value.endsWith("-") } : { key: own, descending: false };

export const sortOptions = (sorts: readonly { key: string; label: string }[]) =>
  sorts.flatMap(({ key, label }) => [
    { value: key, label },
    { value: `${key}-`, label: `${label}, last first` },
  ]);

/** After a change of page: the first row again, and the top of the list when that has left the screen. */
export function showTop(table: HTMLElement | null, top: HTMLElement | null) {
  table?.parentElement?.scrollTo({ top: 0 });
  if ((top?.getBoundingClientRect().top ?? 0) < 0) top?.scrollIntoView({ block: "start" });
}

const LAYOUTS: { value: DrawingListLayout; label: string }[] = [
  { value: "orders", label: "By purchase order" },
  { value: "drawings", label: "As one list" },
];

export function LayoutSwitch({ value, onChange }: { value: DrawingListLayout; onChange: (layout: DrawingListLayout) => void }) {
  return (
    <div role="group" aria-label="How the drawings are listed" className="flex shrink-0 rounded-lg border bg-muted/50 p-0.5 max-sm:w-full">
      {LAYOUTS.map((layout) => (
        <button
          key={layout.value}
          type="button"
          aria-pressed={value === layout.value}
          onClick={() => onChange(layout.value)}
          className={cn(
            "min-h-9 whitespace-nowrap rounded-md px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:flex-1",
            value === layout.value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {layout.label}
        </button>
      ))}
    </div>
  );
}

/* ── a purchase order's strip ── */

/** A purchase order, or a scope nobody has ordered yet: its name, then what the list says about it. */
export function GroupStrip({
  index,
  po,
  scope,
  isOpen,
  continued,
  mappingId,
  onToggle,
  children,
}: {
  /** The group's place in the list. */
  index: number;
  po: MdlPoRef | null;
  scope: string;
  isOpen: boolean;
  /** It began on an earlier page. */
  continued: boolean;
  mappingId: string;
  /** Left out where the row around it takes the click. */
  onToggle?: () => void;
  /** Counts and badges. */
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={onToggle}
        className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight className={cn("h-4 w-4 shrink-0 transition-transform", isOpen && "rotate-90")} aria-hidden="true" />
        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-semibold [overflow-wrap:anywhere]">
            {po ? (
              <>
                <span className="mr-1.5 font-medium tabular-nums text-muted-foreground">{mdlOutlineNo(index)}.</span>
                {po.poNumber}
              </>
            ) : (
              scope || "No scope"
            )}
            {continued ? <span className="ml-1.5 font-normal text-muted-foreground">(continued)</span> : null}
          </span>
          {po?.vendorName ? <span className="text-sm [overflow-wrap:anywhere]">{po.vendorName}</span> : null}
          <span className="text-xs text-muted-foreground">
            {po ? `Ordered ${formatMdlDate(po.poDate)}` : "Not on a purchase order yet"}
          </span>
          {children}
        </span>
      </button>
      {po ? (
        <Link
          href={`/project-management/purchase-orders/${po.poId}?project=${encodeURIComponent(mappingId)}`}
          onClick={(event) => event.stopPropagation()}
          className="inline-flex min-h-9 shrink-0 items-center rounded-md px-2 text-xs font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Open purchase order ${po.poNumber}`}
        >
          Open order
        </Link>
      ) : null}
    </div>
  );
}

/* ── the table on a desktop ── */

export interface GridColumn<T, K extends string = RegisterSortKey> {
  /** Names the column; its heading too, unless `head` takes its place. */
  header: string;
  head?: ReactNode;
  cell: (row: T) => ReactNode;
  align?: "right";
  className?: string;
  headClassName?: string;
  sortKey?: K;
  /** Stays in view while the rest of the table is scrolled sideways. */
  pin?: "left" | "right";
}

const PINNED_CELL = {
  left: "bg-card lg:sticky lg:left-0 lg:z-[5] lg:shadow-[inset_-1px_0_0_hsl(var(--border))]",
  // The actions are pinned on a tablet too, where the names give up their place to the figures.
  right: "bg-card sm:sticky sm:right-0 sm:z-[5] sm:shadow-[inset_1px_0_0_hsl(var(--border))]",
};
/**
 * A row's colours, the same on its pinned cells. What scrolls under those must not show through, so
 * there they are images over the cell's own solid colour.
 */
const ROW_HOVER = "hover:bg-muted/50";
const PINNED_HOVER = "group-hover:bg-[image:linear-gradient(hsl(var(--muted)/0.5),hsl(var(--muted)/0.5))]";
const TICKED = "bg-[image:linear-gradient(rgb(139_92_246/0.1),rgb(139_92_246/0.1))]";
/** Closer together than the app's other tables, at every row setting: these have twenty columns to show. */
const CELL_SIDES = "px-[calc(var(--table-cell-px,0.875rem)*0.7)]";
/** Over the pinned cells and over the other headings. */
const PINNED_HEAD = { left: "lg:left-0 lg:z-20", right: "sm:right-0 sm:z-20" };

/**
 * The table scrolls inside its card with its headings in view; a phone gets cards instead. It is a
 * container as well, so that a group's strip can be as wide as what is on screen, not as the table.
 */
export const GRID_FRAME = "hidden max-h-[max(24rem,calc(100dvh-9rem))] [container-type:inline-size] sm:block";

/**
 * A column of names or remarks. A row is tall enough for two lines, so its text wraps, and the column
 * stays narrow enough for the ones after it to be in view.
 */
export const TEXT_COLUMN = "min-w-[7.5rem] max-w-[18rem] whitespace-normal";
export const PERSON_COLUMN = "min-w-[6.5rem] max-w-[11rem] whitespace-normal";

/** The headings, on two lines where the values under them are short. Given a `sort` and `onSort`, the ones that can be sorted by are buttons. */
export function GridHead<T, K extends string>({
  columns,
  sort,
  onSort,
}: {
  columns: GridColumn<T, K>[];
  sort?: ListSort<K>;
  onSort?: (key: K) => void;
}) {
  return (
    <TableHeader>
      <TableRow>
        {columns.map(({ header, head, align, headClassName, sortKey, pin }) => {
          const isSorted = sortKey !== undefined && sort?.key === sortKey;
          const Arrow = !isSorted ? ArrowUpDown : sort.descending ? ArrowDown : ArrowUp;
          return (
            <TableHead
              key={header}
              aria-sort={isSorted ? (sort.descending ? "descending" : "ascending") : undefined}
              className={cn(CELL_SIDES, "whitespace-normal", align === "right" && "text-right", pin && PINNED_HEAD[pin], headClassName)}
            >
              {head ? (
                head
              ) : sort && sortKey ? (
                <button
                  type="button"
                  onClick={() => onSort?.(sortKey)}
                  className={cn(
                    "inline-flex min-h-9 items-center gap-1 rounded-sm uppercase tracking-wide hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    align === "right" ? "text-right" : "text-left",
                  )}
                >
                  {header}
                  <Arrow className={cn("h-3.5 w-3.5 shrink-0", !isSorted && "opacity-40")} aria-hidden="true" />
                </button>
              ) : (
                header
              )}
            </TableHead>
          );
        })}
      </TableRow>
    </TableHeader>
  );
}

export function GridRow<T, K extends string>({
  row,
  columns,
  isTicked = false,
}: {
  row: T;
  columns: GridColumn<T, K>[];
  isTicked?: boolean;
}) {
  return (
    <TableRow className={cn("group", isTicked ? cn(TICKED, "hover:bg-transparent") : ROW_HOVER)}>
      {columns.map((column) => (
        <TableCell
          key={column.header}
          className={cn(
            CELL_SIDES,
            "whitespace-nowrap",
            column.align === "right" && "text-right",
            column.className,
            column.pin && cn(PINNED_CELL[column.pin], isTicked ? TICKED : PINNED_HOVER),
          )}
        >
          {column.cell(row)}
        </TableCell>
      ))}
    </TableRow>
  );
}

/** The full-width row a `GroupStrip` sits in, above the group's own rows. */
export function GridGroupRow({ colSpan, onToggle, children }: { colSpan: number; onToggle: () => void; children: ReactNode }) {
  return (
    // The strip's button bubbles up to here, so the whole row opens the group, once.
    <TableRow className="cursor-pointer bg-muted/50" onClick={onToggle}>
      <TableCell colSpan={colSpan} className="py-1">
        {/* Kept in view while the table is scrolled sideways. */}
        <div className="sticky left-3.5 w-fit max-w-[min(58rem,calc(100cqw-1.75rem))]">{children}</div>
      </TableCell>
    </TableRow>
  );
}

/* ── marks ── */

export const number = (value: number) => value.toLocaleString("en-IN");
export const plural = (value: number, noun: string) => `${number(value)} ${noun}${value === 1 ? "" : "s"}`;
export const dash = <span className="text-muted-foreground">—</span>;
export const UNASSIGNED = <span className="text-muted-foreground">Unassigned</span>;

/** Text in a table: a second line before it is cut, and whole on hover. A phone's cards show all of it. */
export const lines = (value: string | undefined): ReactNode =>
  value ? (
    <span className="line-clamp-2 [overflow-wrap:anywhere]" title={value}>
      {value}
    </span>
  ) : (
    dash
  );

/** "2 of 5", with a bar behind the words for the eye. */
export function Share({ part, total, bar }: { part: number; total: number; bar: string }) {
  return (
    <span className="inline-flex items-center gap-2 tabular-nums">
      <span className="h-1.5 w-12 shrink-0 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <span className={cn("block h-full", bar)} style={{ width: `${total ? (part / total) * 100 : 0}%` }} />
      </span>
      {number(part)} of {number(total)}
    </span>
  );
}

/** Opens a copy of a drawing: the one to work from, unless another is given. */
export function CopyButton({
  unit,
  copy = drawingCopies(unit.record).current,
  onOpen,
}: {
  unit: DrawingUnitRow;
  copy?: DrawingCopies["current"];
  onOpen: (file: ShownFile) => void;
}) {
  if (!copy) return dash;
  const state = COPY_STATE_LABEL[copy.state];
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-9 gap-1.5 px-2.5"
      title={state}
      aria-label={`Open ${copy.label} of ${unitLabel(unit)}. ${state}`}
      onClick={() => onOpen(copyToShow(unit, copy))}
    >
      <Eye className="h-4 w-4" aria-hidden="true" /> {copy.label}
    </Button>
  );
}
