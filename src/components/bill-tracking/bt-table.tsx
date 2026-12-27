'use client';

/**
 * The module's table: sortable headers, show/hide columns (remembered in this browser), row
 * selection for bulk actions, a totals row, a header that stays pinned while the body scrolls, and
 * cards instead of a table on a phone. While a table is wider than its frame its first column stays at
 * the left edge and its actions (or total) at the right, so neither has to be scrolled to.
 *
 * Wide registers scroll inside a native `overflow-auto` box with `min-w-0` on the way up — the app's
 * ScrollArea wrapper hides the horizontal scrollbar, which is useless on a 17-column register.
 * Sorting is done by the server for registers (pass `sort`/`onSort`), or locally for short reports.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, Columns } from 'lucide-react';

import { ListSortControl } from '@/components/shared/list-sort-control';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { SortField, SortType } from '@/lib/list-sort';
import { cn } from '@/lib/utils';

export interface BtColumn<T> {
  key: string;
  header: React.ReactNode;
  /** Plain-text name for the column picker when `header` is not a string. */
  label?: string;
  cell: (row: T) => React.ReactNode;
  align?: 'left' | 'right' | 'center';
  /** Server sort key, or a local comparator value. */
  sortKey?: string;
  sortValue?: (row: T) => string | number;
  /** How a phone's sort control words the order ("Newest first"); worked out from the column when left out. */
  sortType?: SortType;
  /** Hidden until switched on in the column picker. */
  defaultHidden?: boolean;
  /** Cannot be hidden (identity columns). */
  pinned?: boolean;
  className?: string;
  headerClassName?: string;
  total?: React.ReactNode;
  /** As the last column, stays at the right edge while the table scrolls sideways; a column keyed `actions` does anyway. */
  pinRight?: boolean;
  /**
   * Phone card placement: `title` (first line), `aside` (right of title), `detail` (one of the facts
   * shown), `more` (behind the card's "More"), `actions` (buttons at its foot; give null for none), `omit`.
   */
  mobile?: 'title' | 'aside' | 'detail' | 'more' | 'actions' | 'omit';
}

export interface BtTableProps<T extends { id: string }> {
  rows: T[];
  columns: BtColumn<T>[];
  /** Key for remembering hidden columns. */
  storageKey?: string;
  sort?: { key: string; dir: 'asc' | 'desc' };
  onSort?: (key: string, dir: 'asc' | 'desc') => void;
  selectable?: boolean;
  selected?: ReadonlySet<string>;
  onSelectedChange?: (ids: Set<string>) => void;
  rowHref?: (row: T) => string;
  /**
   * A click on a desktop row, or on a phone card without `rowHref` — to open a details dialog, say.
   * Clicks on the row's own controls, from a portal it opened, or ending a text selection don't count.
   */
  onRowClick?: (row: T) => void;
  rowClassName?: (row: T) => string | undefined;
  empty?: React.ReactNode;
  showTotals?: boolean;
  maxHeightClassName?: string;
  toolbarSlot?: React.ReactNode;
  dense?: boolean;
  /** Tighter cells and slightly smaller figures, for a register whose columns must all fit at 1440px. */
  compact?: boolean;
  /** Left side of the table's header bar — a count or a title. */
  caption?: React.ReactNode;
  /** Inside the frame, under the table — the pager. */
  footer?: React.ReactNode;
}

/**
 * True for a click on the row itself. React bubbles clicks from portals (a row's menu or dialog)
 * through the row, so only clicks inside its own DOM count, and never ones on its controls.
 */
function isRowOwnClick(event: React.MouseEvent<HTMLElement>): boolean {
  const target = event.target as HTMLElement;
  if (!event.currentTarget.contains(target)) return false;
  if (target.closest('a, button, input, label, select, textarea, [role="checkbox"], [role="menuitem"]')) return false;
  return !window.getSelection()?.toString();
}

function readHidden(key: string | undefined, columns: BtColumn<unknown>[]): Set<string> {
  const fallback = new Set(columns.filter((column) => column.defaultHidden).map((column) => column.key));
  if (!key) return fallback;
  try {
    const stored = window.localStorage.getItem(`bt-columns:${key}`);
    return stored ? new Set(JSON.parse(stored) as string[]) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * The right edge of a pinned column: a hairline, then a strip in the cell's own fill (the row's
 * stripe, hover or tint), solid and then fading, so text scrolling under the column fades out
 * instead of showing half a letter against the line. The strip is a cell's padding wide, so
 * unscrolled it covers nothing.
 */
const PIN_EDGE =
  'shadow-[1px_0_0_0_rgb(226,232,240)] after:pointer-events-none after:absolute after:inset-y-0 after:left-[calc(100%+1px)] after:w-3 after:bg-inherit after:[mask-image:linear-gradient(to_right,#000_60%,transparent)]';

/** The same at the left edge of a column pinned to the right. */
const PIN_EDGE_RIGHT =
  'shadow-[-1px_0_0_0_rgb(226,232,240)] before:pointer-events-none before:absolute before:inset-y-0 before:right-[calc(100%+1px)] before:w-3 before:bg-inherit before:[mask-image:linear-gradient(to_left,#000_60%,transparent)]';

const columnName = <T,>(column: BtColumn<T>): string => column.label ?? (typeof column.header === 'string' ? column.header : column.key);

const sortTypeOf = <T,>(column: BtColumn<T>): SortType => column.sortType ?? (column.align === 'right' ? 'number' : /date|week|month/i.test(`${column.key} ${column.sortKey ?? ''}`) ? 'date' : 'text');

/** How many facts a phone card shows before its "More". */
const CARD_FACTS = 6;

export function BtTable<T extends { id: string }>({
  rows,
  columns,
  storageKey,
  sort,
  onSort,
  selectable,
  selected,
  onSelectedChange,
  rowHref,
  onRowClick,
  rowClassName,
  empty,
  showTotals,
  maxHeightClassName = 'max-h-[70vh]',
  toolbarSlot,
  dense,
  compact,
  caption,
  footer,
}: BtTableProps<T>) {
  const frame = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(columns.filter((column) => column.defaultHidden).map((column) => column.key)));
  const [localSort, setLocalSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage is read after mount, so the server render and the first client render agree
    setHidden(readHidden(storageKey, columns as BtColumn<unknown>[]));
    // Columns are static per table; only the storage key matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  // Whether the table is wider than its frame: that is when its edges are pinned. Watched, since the
  // window, the sidebar and the columns chosen all change it.
  const hasRows = rows.length > 0;
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setOverflows(element.scrollWidth > element.clientWidth + 1));
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => observer.disconnect();
  }, [hasRows]);

  const toggleColumn = (key: string) => {
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      try {
        if (storageKey) window.localStorage.setItem(`bt-columns:${storageKey}`, JSON.stringify([...next]));
      } catch {
        // Private mode: the choice lasts for this visit only.
      }
      return next;
    });
  };

  const visible = columns.filter((column) => column.pinned || !hidden.has(column.key));
  const activeSort = onSort ? sort : localSort;

  const sortedRows = useMemo(() => {
    if (onSort || !localSort) return rows;
    const column = columns.find((entry) => (entry.sortKey ?? entry.key) === localSort.key);
    if (!column?.sortValue) return rows;
    const factor = localSort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const x = column.sortValue?.(a) ?? '';
      const y = column.sortValue?.(b) ?? '';
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en-IN', { numeric: true })) * factor;
    });
  }, [rows, columns, localSort, onSort]);

  const applySort = (key: string, dir: 'asc' | 'desc') => {
    if (onSort) onSort(key, dir);
    else setLocalSort({ key, dir });
  };
  const clickSort = (column: BtColumn<T>) => {
    const key = column.sortKey ?? column.key;
    if (!column.sortKey && !column.sortValue) return;
    applySort(key, activeSort?.key === key && activeSort.dir === 'desc' ? 'asc' : 'desc');
  };
  // A phone has no column headings to press: the same choices as a picker above the cards.
  const sortFields: SortField[] = visible.filter((column) => column.sortKey || (column.sortValue && !onSort)).map((column) => ({ key: column.sortKey ?? column.key, label: columnName(column), type: sortTypeOf(column) }));
  const sortDirection = activeSort?.dir ?? 'desc';

  const allSelected = selectable && rows.length > 0 && rows.every((row) => selected?.has(row.id));
  const toggleAll = () => {
    const next = new Set(selected);
    if (allSelected) rows.forEach((row) => next.delete(row.id));
    else rows.forEach((row) => next.add(row.id));
    onSelectedChange?.(next);
  };
  const toggleRow = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onSelectedChange?.(next);
  };

  const hideable = columns.filter((column) => !column.pinned);
  const alignClass = (align?: string) => (align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left');
  const titleColumn = columns.find((column) => column.mobile === 'title') ?? columns[0];
  const asideColumn = columns.find((column) => column.mobile === 'aside');
  const actionsColumn = visible.find((column) => column.mobile === 'actions');
  const factColumns = visible.filter((column) => column !== titleColumn && column !== asideColumn && column.mobile !== 'omit' && column.mobile !== 'actions');
  // The facts a card shows: those marked `detail` before the unmarked ones, up to six. The rest, and
  // those marked `more`, open with its "More".
  const facts = new Set([...factColumns.filter((column) => column.mobile === 'detail'), ...factColumns.filter((column) => !column.mobile)].slice(0, CARD_FACTS));

  // Wide registers keep their identity column in view while the figures scroll sideways, and the
  // actions (or the total) at the other edge.
  const pinFirst = overflows;
  const firstKey = visible[0]?.key;
  const last = visible[visible.length - 1];
  const pinnedLeft = (key: string) => pinFirst && key === firstKey;
  const pinnedRight = (key: string) => overflows && visible.length > 1 && key === last.key && Boolean(last.pinRight || last.key === 'actions');
  const pinOffset = !selectable ? 'left-0' : compact ? 'left-9' : 'left-10';
  /** The classes of a pinned cell, given its stacking level and fill. */
  const pin = (key: string, layer: string) => (pinnedLeft(key) ? cn('sticky', layer, PIN_EDGE, compact && 'after:w-2', pinOffset) : pinnedRight(key) ? cn('sticky right-0', layer, PIN_EDGE_RIGHT, compact && 'before:w-2') : undefined);
  const cellX = compact ? 'px-2' : 'px-3';
  const showBar = Boolean(caption || toolbarSlot || hideable.length > 3);
  const cellY = dense ? 'py-1.5' : 'py-2.5';

  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      {showBar ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2">
          <div className="min-w-0 text-sm font-medium text-slate-700">{caption}</div>
          <div className="flex flex-wrap items-center gap-2">
            {toolbarSlot}
            {hideable.length > 3 ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="hidden h-8 gap-1.5 text-slate-600 sm:inline-flex">
                    <Columns className="h-4 w-4" /> Columns
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-80 w-56 overflow-y-auto">
                  <DropdownMenuLabel>Show columns</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {hideable.map((column) => (
                    <DropdownMenuCheckboxItem key={column.key} checked={!hidden.has(column.key)} onCheckedChange={() => toggleColumn(column.key)} onSelect={(event) => event.preventDefault()}>
                      {columnName(column)}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <div className="bg-slate-50/40">{empty}</div>
      ) : (
        <>
          {/* Phone: cards */}
          {selectable || (sortFields.length > 0 && rows.length > 1) ? (
            <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2 sm:hidden">
              {selectable ? (
                <label className="flex shrink-0 items-center gap-2 text-xs font-medium text-slate-600">
                  <Checkbox checked={Boolean(allSelected)} onCheckedChange={toggleAll} aria-label="Select all on this page" /> All
                </label>
              ) : null}
              {sortFields.length > 0 && rows.length > 1 ? (
                <ListSortControl
                  className="flex-1"
                  control={{
                    sort: { field: activeSort?.key ?? '', direction: sortDirection },
                    setField: (key) => applySort(key, sortFields.find((field) => field.key === key)?.type === 'text' ? 'asc' : 'desc'),
                    toggleDirection: () => {
                      if (activeSort) applySort(activeSort.key, sortDirection === 'asc' ? 'desc' : 'asc');
                    },
                    reset: () => setLocalSort(null),
                    fields: sortFields,
                    atConfiguredDefault: Boolean(onSort) || !localSort,
                  }}
                />
              ) : null}
            </div>
          ) : null}
          <div className="space-y-2 bg-slate-50/60 p-2 sm:hidden">
            {sortedRows.map((row) => (
              <PhoneCard
                key={row.id}
                row={row}
                title={titleColumn}
                aside={asideColumn}
                facts={factColumns.filter((column) => facts.has(column))}
                more={factColumns.filter((column) => !facts.has(column))}
                actions={actionsColumn?.cell(row)}
                href={rowHref?.(row)}
                onClick={onRowClick}
                className={rowClassName?.(row)}
                select={selectable ? { checked: Boolean(selected?.has(row.id)), toggle: () => toggleRow(row.id) } : undefined}
              />
            ))}
          </div>

          {/* Desktop: table */}
          <div ref={frame} className={cn('hidden min-w-0 overflow-auto sm:block', maxHeightClassName)}>
            <table className={cn('w-full border-separate border-spacing-0', compact ? 'text-[13px]' : 'text-sm')}>
              <thead className="sticky top-0 z-20">
                <tr>
                  {selectable ? (
                    <th className={cn('border-b border-slate-200 bg-slate-50 py-2.5', compact ? 'w-9 pl-3 pr-1' : 'w-10 px-3', pinFirst && 'sticky left-0 z-10')}>
                      <Checkbox checked={Boolean(allSelected)} onCheckedChange={toggleAll} aria-label="Select all rows on this page" />
                    </th>
                  ) : null}
                  {visible.map((column) => {
                    const key = column.sortKey ?? column.key;
                    const sortable = Boolean(column.sortKey || column.sortValue);
                    const active = activeSort?.key === key;
                    return (
                      <th
                        key={column.key}
                        scope="col"
                        className={cn(
                          'whitespace-nowrap border-b border-slate-200 bg-slate-50 py-2.5 text-[11px] font-semibold uppercase text-slate-500',
                          compact ? 'tracking-wide' : 'tracking-wider',
                          cellX,
                          alignClass(column.align),
                          pin(column.key, 'z-10'),
                          column.headerClassName,
                        )}
                        aria-sort={active ? (activeSort?.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                      >
                        {sortable ? (
                          <button type="button" onClick={() => clickSort(column)} className={cn('inline-flex items-center gap-1 text-left uppercase hover:text-slate-900', active && 'text-slate-900', column.align === 'right' && 'flex-row-reverse text-right')}>
                            {column.header}
                            {active ? activeSort?.dir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" /> : <ArrowUpDown className="h-3 w-3 opacity-30" />}
                          </button>
                        ) : (
                          column.header
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {sortedRows.map((row) => {
                  const isSelected = Boolean(selected?.has(row.id));
                  // Pinned cells need an opaque background that follows the row's stripe, hover and selection:
                  // the row always has one, and the pinned cell inherits it (group-* variants would escape
                  // the dark-mode compat layer, which remaps only plain, hover: and even: surfaces).
                  const pinnedBg = 'bg-inherit';
                  const extra = rowClassName?.(row);
                  // A row tinted by the page (a failed import row, a highlighted receipt) drops the stripe.
                  const tinted = Boolean(extra?.split(' ').some((name) => name.startsWith('bg-')));
                  return (
                    <tr
                      key={row.id}
                      className={cn('transition-colors hover:bg-emerald-50', onRowClick && 'cursor-pointer', isSelected ? 'bg-emerald-50' : tinted ? undefined : 'bg-white even:bg-slate-50', extra)}
                      onClick={onRowClick ? (event) => { if (isRowOwnClick(event)) onRowClick(row); } : undefined}
                    >
                      {selectable ? (
                        <td className={cn('border-b border-slate-100', compact ? 'pl-3 pr-1' : 'px-3', cellY, pinFirst && cn('sticky left-0 z-[1]', pinnedBg))}>
                          <Checkbox checked={isSelected} onCheckedChange={() => toggleRow(row.id)} aria-label="Select row" />
                        </td>
                      ) : null}
                      {visible.map((column) => (
                        <td
                          key={column.key}
                          className={cn(
                            'border-b border-slate-100 align-middle text-slate-700',
                            cellX,
                            cellY,
                            alignClass(column.align),
                            pin(column.key, 'z-[1]'),
                            (pinnedLeft(column.key) || pinnedRight(column.key)) && pinnedBg,
                            column.className,
                          )}
                        >
                          {column.cell(row)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
              {showTotals ? (
                <tfoot className="sticky bottom-0 z-20">
                  <tr>
                    {selectable ? <td className={cn('border-t-2 border-slate-300 bg-slate-100', pinFirst && 'sticky left-0 z-10')} /> : null}
                    {visible.map((column, index) => (
                      <td
                        key={column.key}
                        className={cn(
                          'whitespace-nowrap border-t-2 border-slate-300 bg-slate-100 py-2.5 font-semibold text-slate-900',
                          cellX,
                          alignClass(column.align),
                          pin(column.key, 'z-10'),
                        )}
                      >
                        {column.total ?? (index === 0 ? 'Total' : null)}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        </>
      )}
      {footer ? <div className="border-t border-slate-100 bg-slate-50/60 px-3 py-2">{footer}</div> : null}
    </div>
  );
}

/** One row as a card on a phone: its name and main figure, six facts, the rest behind "More", its buttons. */
function PhoneCard<T>({
  row,
  title,
  aside,
  facts,
  more,
  actions,
  href,
  onClick,
  className,
  select,
}: {
  row: T;
  title: BtColumn<T>;
  aside?: BtColumn<T>;
  facts: BtColumn<T>[];
  more: BtColumn<T>[];
  actions?: React.ReactNode;
  href?: string;
  onClick?: (row: T) => void;
  className?: string;
  select?: { checked: boolean; toggle: () => void };
}) {
  const [open, setOpen] = useState(false);
  // A card's own links and buttons (the bill number, "Receive", drill-downs) cannot sit inside a
  // link — <a> in <a> is invalid HTML and breaks hydration. So the row link is a "stretched" layer
  // beside the content instead of around it, and the card's own interactive elements are lifted above
  // that layer so they stay clickable. The lifting rules sit on the content wrapper, not the card, so
  // they never match the layer itself.
  return (
    <div
      className={cn('relative rounded-lg border border-slate-200 bg-white p-3 shadow-sm', (href || onClick) && 'transition hover:border-emerald-300', !href && onClick && 'cursor-pointer', select?.checked && 'border-emerald-400 bg-emerald-50', className)}
      onClick={!href && onClick ? (event) => { if (isRowOwnClick(event)) onClick(row); } : undefined}
    >
      {href ? <Link href={href} className="absolute inset-0 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-500" aria-label="Open details" /> : null}
      <div className={cn(href && '[&_a]:relative [&_a]:z-10 [&_button]:relative [&_button]:z-10 [&_input]:relative [&_input]:z-10 [&_label]:relative [&_label]:z-10')}>
        <div className="flex items-start justify-between gap-2">
          {select ? <Checkbox className="mt-1" checked={select.checked} onCheckedChange={select.toggle} aria-label="Select row" /> : null}
          <div className="min-w-0 flex-1 font-medium text-slate-800">{title.cell(row)}</div>
          {aside ? <div className="shrink-0 text-right font-semibold">{aside.cell(row)}</div> : null}
        </div>
        {facts.length || more.length ? (
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-slate-100 pt-2 text-xs">
            {[...facts, ...(open ? more : [])].map((column) => (
              <div key={column.key} className="min-w-0">
                <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-400">{columnName(column)}</dt>
                <dd className="mt-0.5 min-w-0 break-words text-slate-700">{column.cell(row)}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {more.length || actions ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {more.length ? (
              <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="inline-flex h-8 items-center gap-1 text-xs font-medium text-emerald-700">
                {open ? 'Less' : `${more.length} more`}
                <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} aria-hidden="true" />
              </button>
            ) : null}
            {actions ? <div className="ml-auto">{actions}</div> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Moved to the shared kit; re-exported so the registers here keep importing it from this file. */
export { Pager } from '@/components/shared/pager';
