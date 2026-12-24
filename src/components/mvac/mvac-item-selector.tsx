"use client";

/**
 * Choosing what goes on an MVAC: every item accepted at site and not yet on a certificate, whoever
 * supplied it, one row for each ordered item with the GRNs that brought it.
 *
 * An item that cannot be chosen is one filter away, with its reason: somebody looking for material
 * they can see on the ground has to be able to find out why it is not offered.
 */

import { useMemo, useState } from "react";
import { PackageSearch, Truck } from "lucide-react";
import { ClampedText } from "@/components/shared/clamped-text";
import { formatIsoDate } from "@/lib/iso-date";
import { qtyWithUnit } from "@/lib/project-management-mc-register";
import type { MvacGrnSource } from "@/lib/project-management-mvac-dashboard";
import {
  filterMvacLines,
  mvacLineRefusal,
  type MvacLine,
  type MvacLineFilters,
  type MvacLineView,
} from "@/lib/project-management-mvac-lines";
import { supplyVendorChoices } from "@/lib/project-management-supply-register";
import { formatQuantity } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";
import { CLOSE_TABLE } from "@/components/jmc/record-table";
import {
  PM_DIALOG,
  PmDataList,
  PmEmptyState,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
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

/** A Radix Select has no empty value, so "every vendor" needs one of its own. */
const EVERY = "every";
const NO_FILTERS: MvacLineFilters = { search: "", vendorKey: "", view: "available" };

const count = (value: number) => value.toLocaleString("en-IN");
const items = (value: number) => `${count(value)} ${value === 1 ? "item" : "items"}`;

/** The GRNs that brought an item, the first few by number and the rest counted. */
export function MvacGrnChips({
  grns,
  unit,
  max = 2,
}: {
  grns: readonly MvacGrnSource[];
  unit?: string;
  max?: number;
}) {
  if (!grns.length) return <span className="text-muted-foreground">—</span>;
  const said = (grn: MvacGrnSource) =>
    `${grn.grnNumber}: ${qtyWithUnit(grn.qty, unit)}, ${formatIsoDate(grn.date)}`;
  const rest = grns.slice(max);
  return (
    <span className="flex flex-wrap items-center gap-1">
      {grns.slice(0, max).map((grn, index) => (
        <span
          key={`${index}-${grn.grnNumber}`}
          className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium"
          title={said(grn)}
        >
          <Truck className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate">{grn.grnNumber}</span>
        </span>
      ))}
      {rest.length ? (
        <span className="text-xs text-muted-foreground" title={rest.map(said).join("\n")}>
          +{rest.length} more
        </span>
      ) : null}
    </span>
  );
}

export function MvacItemsDialog({
  lines,
  onForm,
  onAdd,
  onClose,
}: {
  /** Every ordered item, those that cannot be chosen included. */
  lines: readonly MvacLine[];
  /** The items already on the certificate. */
  onForm: ReadonlySet<string>;
  onAdd: (chosen: MvacLine[]) => void;
  onClose: () => void;
}) {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());

  const vendors = useMemo(() => supplyVendorChoices(lines), [lines]);
  const shown = useMemo(() => filterMvacLines(lines, filters, onForm), [lines, filters, onForm]);
  const paging = usePaging(shown);
  const { onPage } = paging.pager;

  const isFree = (line: MvacLine) => !mvacLineRefusal(line, onForm);
  const free = shown.filter(isFree);
  const areAllTicked = free.length > 0 && free.every((line) => ticked.has(line.id));
  const chosen = lines.filter((line) => ticked.has(line.id) && isFree(line));
  // A search that finds nothing to add says whether the item is there but cannot be chosen.
  const refused =
    filters.view === "available" && !shown.length
      ? filterMvacLines(lines, { ...filters, view: "unavailable" }, onForm).length
      : 0;

  const filter = (change: Partial<MvacLineFilters>) => {
    setFilters((current) => ({ ...current, ...change }));
    onPage(1);
  };
  const tick = (wanted: readonly MvacLine[], isOn: boolean) =>
    setTicked((current) => {
      const next = new Set(current);
      for (const line of wanted) {
        if (isOn) next.add(line.id);
        else next.delete(line.id);
      }
      return next;
    });
  const toggle = (line: MvacLine) => {
    if (isFree(line)) tick([line], !ticked.has(line.id));
  };

  const columns: PmListColumn<MvacLine>[] = [
    {
      header: "Add",
      className: "w-12",
      mobile: "aside",
      cell: (line) => (
        // The whole row or card can be tapped; the box is what the keyboard reaches.
        <Checkbox
          checked={ticked.has(line.id) && isFree(line)}
          disabled={!isFree(line)}
          onClick={(event) => event.stopPropagation()}
          onCheckedChange={() => toggle(line)}
          aria-label={`Add ${line.ledger.itemDescription}, ${line.ledger.poNumber}`}
          className="h-5 w-5 sm:h-4 sm:w-4"
        />
      ),
    },
    {
      header: "Item",
      mobile: "title",
      cell: (line) => (
        <ClampedText
          text={line.ledger.itemDescription}
          lines={2}
          className="font-medium sm:min-w-[12rem] sm:max-w-[22rem]"
        />
      ),
    },
    {
      header: "Purchase order",
      className: "whitespace-nowrap",
      cell: (line) => <span title={line.ledger.poNumber}>{line.ledger.poNumber || "—"}</span>,
    },
    {
      header: "Vendor",
      cell: (line) => (
        <span className="block truncate sm:max-w-[10rem]" title={line.vendorName || undefined}>
          {line.vendorName || "—"}
        </span>
      ),
    },
    { header: "From GRN", cell: (line) => <MvacGrnChips grns={line.grns} unit={line.ledger.unit} /> },
    { header: "Unit", mobile: "omit", cell: (line) => line.ledger.unit || "—" },
    {
      header: "Received",
      align: "right",
      mobile: "omit",
      cell: (line) => <span className="tabular-nums">{formatQuantity(line.ledger.upstreamQty)}</span>,
    },
    {
      header: "Available",
      align: "right",
      cell: (line) => (
        <span className="whitespace-nowrap font-semibold tabular-nums">
          {formatQuantity(line.ledger.availableQty)}
          <span className="font-normal sm:hidden"> {line.ledger.unit}</span>
        </span>
      ),
    },
    ...(filters.view === "available"
      ? []
      : [
          {
            header: "Why it cannot be added",
            mobile: "footer",
            cell: (line) => {
              const reason = mvacLineRefusal(line, onForm);
              return reason ? <span className="block text-sm sm:min-w-[12rem]">{reason}</span> : null;
            },
          } satisfies PmListColumn<MvacLine>,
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
          <DialogTitle>Add items</DialogTitle>
          <DialogDescription>
            Material accepted on a GRN and not yet on a certificate, from every vendor.
          </DialogDescription>
        </DialogHeader>

        {/* A dialog stands outside the page, so the module's rules for phone cards and filters need the mark here. */}
        <div data-pm-theme="" className={cn(PM_DIALOG.bodyScroll, "relative sm:pt-1")}>
          <FilterBar
            search={{
              value: filters.search,
              onChange: (search) => filter({ search }),
              placeholder: "Item, order, vendor, GRN…",
              label: "Search by item, purchase order, vendor or GRN number",
            }}
            activeCount={Number(Boolean(filters.vendorKey)) + Number(filters.view !== NO_FILTERS.view)}
            onClear={() => filter(NO_FILTERS)}
            summary={
              <span role="status">
                {items(shown.length)}
                {chosen.length ? `, ${count(chosen.length)} ticked` : ""}
              </span>
            }
            actions={
              free.length ? (
                <Button type="button" variant="outline" size="sm" onClick={() => tick(free, !areAllTicked)}>
                  {areAllTicked ? "Untick" : "Tick"} all {count(free.length)}
                </Button>
              ) : undefined
            }
          >
            <Select
              value={filters.vendorKey || EVERY}
              onValueChange={(value) => filter({ vendorKey: value === EVERY ? "" : value })}
            >
              <SelectTrigger aria-label="Vendor" className="text-left sm:max-w-[14rem] [&>span]:truncate">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={EVERY}>Every vendor</SelectItem>
                {vendors.map((vendor) => (
                  <SelectItem key={vendor.value} value={vendor.value}>
                    {vendor.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={filters.view} onValueChange={(value) => filter({ view: value as MvacLineView })}>
              <SelectTrigger aria-label="Which items" className="text-left">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="available">Can be added</SelectItem>
                <SelectItem value="unavailable">Cannot be added</SelectItem>
                <SelectItem value="all">Every item</SelectItem>
              </SelectContent>
            </Select>
          </FilterBar>

          <PmDataList
            dense
            rows={paging.rows}
            columns={columns}
            tableClassName={CLOSE_TABLE}
            onRowClick={toggle}
            rowClassName={(line) =>
              !isFree(line)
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
                    ? "No purchase order is issued on this project yet"
                    : !refused
                      ? "No item matches"
                      : filters.search.trim() || filters.vendorKey
                        ? "What matches cannot be added now"
                        : "Nothing can be added now"
                }
                description={
                  !lines.length
                    ? "Items show here once an order is issued and a GRN has accepted them at site."
                    : refused
                      ? `${items(refused)}: not received yet, on another certificate, or already on this one.`
                      : "Clear the search and the filters to see more."
                }
                action={
                  refused ? (
                    <Button type="button" variant="outline" size="sm" onClick={() => filter({ view: "unavailable" })}>
                      Show why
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
