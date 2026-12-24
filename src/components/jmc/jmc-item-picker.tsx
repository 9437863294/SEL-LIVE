"use client";

/**
 * Choosing what a JMC measures: the project's BOQ, one row for each item, with how much of it is left
 * to certify.
 *
 * It opens on the items that can still be measured. The others are one filter away with the reason,
 * because somebody standing at the work has to be able to find out why its item is not offered.
 */

import { useMemo, useState } from "react";
import { PackageSearch } from "lucide-react";
import { compareRows, type SortField } from "@/lib/list-sort";
import {
  filterJmcLines,
  jmcCategoryChoices,
  jmcLineCaution,
  jmcLineRefusal,
  jmcMoney,
  jmcScopeChoices,
  jmcScopeText,
  type JmcBoqLine,
  type JmcLineFilter,
  type JmcLineView,
} from "@/lib/project-management-jmc-register";
import { plural } from "@/lib/project-management-mc-register";
import { formatQuantity } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";
import { CLOSE_TABLE, TWO_LINE_HEAD } from "@/components/jmc/record-table";
import {
  PM_DIALOG,
  PmDataList,
  PmEmptyState,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { useRegisterSort } from "@/components/project-management/register-tools";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { ListSortControl } from "@/components/shared/list-sort-control";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** A Radix Select has no empty value, so "every scope" needs one of its own. */
const EVERY = "every";
const NO_FILTER: JmcLineFilter = { search: "", scope: "", category: "", view: "available" };

const SORTS: SortField[] = [
  { key: "erpSlNo", label: "ERP SL No", type: "text" },
  { key: "boqSlNo", label: "BOQ SL No", type: "text" },
  { key: "description", label: "Description", type: "text" },
  { key: "boqQty", label: "BOQ quantity", type: "number" },
  { key: "balanceQty", label: "Left to certify", type: "number" },
  { key: "rate", label: "Rate", type: "number" },
];

const items = (count: number) => plural(count, "item");

export function JmcItemsDialog({
  lines,
  onForm,
  onAdd,
  onClose,
}: {
  /** The project's whole BOQ. */
  lines: readonly JmcBoqLine[];
  /** The items already on the certificate. */
  onForm: ReadonlySet<string>;
  onAdd: (chosen: JmcBoqLine[]) => void;
  onClose: () => void;
}) {
  const [filters, setFilters] = useState(NO_FILTER);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const sort = useRegisterSort(SORTS, { field: "erpSlNo", direction: "asc" });

  const scopes = useMemo(() => jmcScopeChoices(lines), [lines]);
  const categories = useMemo(() => jmcCategoryChoices(lines), [lines]);
  const shown = useMemo(() => {
    const field = SORTS.find((entry) => entry.key === sort.sort.field) ?? SORTS[0];
    // The list comes in serial number order, and that order settles every tie.
    return filterJmcLines(lines, filters, onForm).sort((a, b) =>
      compareRows(
        a as unknown as Record<string, unknown>,
        b as unknown as Record<string, unknown>,
        field,
        sort.sort.direction,
      ),
    );
  }, [lines, filters, onForm, sort.sort.field, sort.sort.direction]);
  const paging = usePaging(shown);
  const { onPage } = paging.pager;

  const canAdd = (line: JmcBoqLine) => !jmcLineRefusal(line, onForm);
  const free = shown.filter(canAdd);
  const areAllTicked = free.length > 0 && free.every((line) => ticked.has(line.id));
  const chosen = lines.filter((line) => ticked.has(line.id) && canAdd(line));
  // A search that finds nothing to measure says whether the item is there all the same.
  const others =
    filters.view === "available" && !shown.length
      ? filterJmcLines(lines, { ...filters, view: "unavailable" }, onForm).length
      : 0;
  const isNarrowed = Boolean(filters.search.trim() || filters.scope || filters.category);

  const filter = (change: Partial<JmcLineFilter>) => {
    setFilters((current) => ({ ...current, ...change }));
    onPage(1);
  };
  const tick = (wanted: readonly JmcBoqLine[], isOn: boolean) =>
    setTicked((current) => {
      const next = new Set(current);
      for (const line of wanted) {
        if (isOn) next.add(line.id);
        else next.delete(line.id);
      }
      return next;
    });
  const toggle = (line: JmcBoqLine) => {
    if (canAdd(line)) tick([line], !ticked.has(line.id));
  };

  const columns: PmListColumn<JmcBoqLine>[] = [
    {
      header: "Add",
      className: "w-12",
      mobile: "aside",
      cell: (line) => (
        // The whole row or card can be tapped; the box is what the keyboard reaches.
        <Checkbox
          checked={ticked.has(line.id) && canAdd(line)}
          disabled={!canAdd(line)}
          onClick={(event) => event.stopPropagation()}
          onCheckedChange={() => toggle(line)}
          aria-label={`Add ${line.boqSlNo} ${line.description}`}
          className="h-5 w-5 sm:h-4 sm:w-4"
        />
      ),
    },
    {
      header: "ERP SL No",
      className: "min-w-[3.75rem] whitespace-nowrap",
      headClassName: TWO_LINE_HEAD,
      cell: (line) => line.erpSlNo || "—",
    },
    {
      header: "BOQ SL No",
      className: "min-w-[3.75rem] whitespace-nowrap",
      headClassName: TWO_LINE_HEAD,
      cell: (line) => line.boqSlNo || "—",
    },
    {
      header: "Description",
      mobile: "title",
      cell: (line) => (
        <span
          className="block font-medium max-sm:line-clamp-3 sm:line-clamp-2 sm:min-w-[14rem] sm:max-w-[24rem]"
          title={line.description}
        >
          {line.description || "—"}
        </span>
      ),
    },
    ...(scopes.length > 1
      ? [
          {
            header: "Scope",
            cell: (line) => (
              <span className="block truncate sm:max-w-[11rem]" title={jmcScopeText(line)}>
                {jmcScopeText(line)}
              </span>
            ),
          } satisfies PmListColumn<JmcBoqLine>,
        ]
      : []),
    { header: "Unit", mobile: "omit", cell: (line) => line.unit || "—" },
    {
      header: "BOQ quantity",
      align: "right",
      headClassName: TWO_LINE_HEAD,
      cell: (line) => (
        <span className="whitespace-nowrap tabular-nums">
          {line.boqQty > 0 ? formatQuantity(line.boqQty) : "—"}
          <span className="sm:hidden"> {line.boqQty > 0 ? line.unit : ""}</span>
        </span>
      ),
    },
    {
      header: "Certified",
      align: "right",
      cell: (line) => <span className="tabular-nums">{formatQuantity(line.certifiedQty)}</span>,
    },
    {
      header: "Left to certify",
      align: "right",
      headClassName: TWO_LINE_HEAD,
      cell: (line) => (
        <span className="whitespace-nowrap font-semibold tabular-nums">
          {line.balanceQty === null ? "No BOQ quantity" : formatQuantity(line.balanceQty)}
        </span>
      ),
    },
    {
      header: "Rate",
      align: "right",
      cell: (line) => <span className="whitespace-nowrap tabular-nums">{jmcMoney(line.rate)}</span>,
    },
    ...(filters.view === "available"
      ? []
      : [
          {
            header: "Note",
            mobile: "footer",
            cell: (line) => {
              const note = jmcLineRefusal(line, onForm) || jmcLineCaution(line);
              return note ? <span className="block text-sm sm:min-w-[12rem]">{note}</span> : null;
            },
          } satisfies PmListColumn<JmcBoqLine>,
        ]),
  ];

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        className={cn(PM_DIALOG.contentTall, "xl:max-w-6xl")}
        onInteractOutside={(event) => {
          // A stray tap beside the dialog must not throw a long list of ticks away.
          if (chosen.length) event.preventDefault();
        }}
      >
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>Add BOQ items</DialogTitle>
          <DialogDescription>Tick what this JMC measures, then enter the quantities on the form.</DialogDescription>
        </DialogHeader>

        {/* A dialog stands outside the page, so the module's rules for phone cards and filters need the mark here. */}
        <div data-pm-theme="" className={cn(PM_DIALOG.bodyScroll, "relative sm:pt-1")}>
          <FilterBar
            search={{
              value: filters.search,
              onChange: (search) => filter({ search }),
              placeholder: "SL No or description…",
              label: "Search by serial number, description or scope",
            }}
            activeCount={
              Number(Boolean(filters.scope)) +
              Number(Boolean(filters.category)) +
              Number(filters.view !== NO_FILTER.view)
            }
            onClear={() => filter(NO_FILTER)}
            summary={
              <span role="status">
                {items(shown.length)}
                {chosen.length ? `, ${chosen.length.toLocaleString("en-IN")} ticked` : ""}
              </span>
            }
            actions={
              free.length ? (
                <Button type="button" variant="outline" size="sm" onClick={() => tick(free, !areAllTicked)}>
                  {areAllTicked ? "Untick" : "Tick"} all {free.length.toLocaleString("en-IN")}
                </Button>
              ) : undefined
            }
          >
            {scopes.length > 1 ? (
              <Select
                value={filters.scope || EVERY}
                onValueChange={(value) => filter({ scope: value === EVERY ? "" : value })}
              >
                <SelectTrigger aria-label="Scope" className="text-left sm:max-w-[14rem] [&>span]:truncate">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={EVERY}>Every scope</SelectItem>
                  {scopes.map((scope) => (
                    <SelectItem key={scope.value} value={scope.value}>
                      {scope.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            {categories.length > 1 ? (
              <Select
                value={filters.category || EVERY}
                onValueChange={(value) => filter({ category: value === EVERY ? "" : value })}
              >
                <SelectTrigger aria-label="Category" className="text-left sm:max-w-[14rem] [&>span]:truncate">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={EVERY}>Every category</SelectItem>
                  {categories.map((category) => (
                    <SelectItem key={category} value={category}>
                      {category}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            <Select value={filters.view} onValueChange={(value) => filter({ view: value as JmcLineView })}>
              <SelectTrigger aria-label="Which items" className="text-left">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="available">Can be measured</SelectItem>
                <SelectItem value="unavailable">Nothing left, or on this JMC</SelectItem>
                <SelectItem value="all">Every item</SelectItem>
              </SelectContent>
            </Select>
            <ListSortControl control={sort} />
          </FilterBar>

          <PmDataList
            dense
            rows={paging.rows}
            columns={columns}
            tableClassName={CLOSE_TABLE}
            onRowClick={toggle}
            rowClassName={(line) =>
              !canAdd(line)
                ? "text-muted-foreground"
                : ticked.has(line.id)
                  ? "border-violet-300 bg-violet-50"
                  : undefined
            }
            empty={
              <PmEmptyState
                icon={PackageSearch}
                title={
                  !lines.length
                    ? "This project has no BOQ yet"
                    : !others
                      ? "No item matches"
                      : isNarrowed
                        ? "What matches cannot be measured any more"
                        : "Nothing is left to measure"
                }
                description={
                  !lines.length
                    ? "Its items show here once the BOQ has been added."
                    : others
                      ? `${items(others)}: fully certified, or already on this JMC.`
                      : "Clear the search and the filters to see more."
                }
                action={
                  others ? (
                    <Button type="button" variant="outline" size="sm" onClick={() => filter({ view: "unavailable" })}>
                      Show {others === 1 ? "it" : "them"}
                    </Button>
                  ) : undefined
                }
              />
            }
          />
          <Pager {...paging.pager} />
        </div>

        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={!chosen.length} onClick={() => onAdd(chosen)}>
            {chosen.length ? `Add ${items(chosen.length)}` : "Add items"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
