"use client";

/**
 * Chooses what goes on a purchase order: the vendor's quoted RFQ items, the lines of approved
 * indents, or the BOQ's supply items. Several can be ticked, on any of the three lists, and are added
 * together.
 *
 * Each row is the label of its own checkbox: the whole row can be pressed, and is read out as one.
 * Below `xl` the description leads and its figures follow with their names; from `xl` they are columns.
 */

import { useMemo, useState, type ReactNode } from "react";
import { SearchX } from "lucide-react";
import { PM_DIALOG, PmEmptyState } from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { SearchInput } from "@/components/shared/filter-bar";
import { InfoTip } from "@/components/shared/info-tip";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatIsoDate } from "@/lib/iso-date";
import type { PoFormLine } from "@/lib/project-management-po-form";
import { isFullyOrdered, searchOffers, type PoOffer } from "@/lib/project-management-po-sources";
import { formatRate } from "@/lib/project-management-supply-money";
import { formatQuantity } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";

export type PoOfferTab = "rfq" | "indent" | "boq";
export type PoOffers = Record<PoOfferTab, readonly PoOffer[]>;

interface OfferColumn {
  header: string;
  cell: (offer: PoOffer, poDate: string) => ReactNode;
  numeric?: boolean;
  /** Whether the value needs its name in front of it below `xl`. It does, unless this says not. */
  isNamed?: (offer: PoOffer) => boolean;
}

const quantity = (value: number | null): string => (value === null ? "—" : formatQuantity(value));
/** A price the BOQ does not hold reads as none, not as nil rupees. */
const price = (value: number): string => (value ? formatRate(value) : "—");

const SL_NO: OfferColumn = {
  header: "BOQ SL No",
  cell: ({ line }) => (line.boqItemId ? line.boqSlNo || "—" : "Non-BOQ"),
  isNamed: ({ line }) => Boolean(line.boqItemId),
};
const DESCRIPTION: OfferColumn = {
  header: "Description",
  cell: ({ line }) => (
    <span className="line-clamp-3" title={line.description || undefined}>
      {line.description || "No description"}
    </span>
  ),
};
const UNIT: OfferColumn = { header: "Unit", cell: ({ line }) => line.unit || "—" };
const BOQ_QTY: OfferColumn = { header: "BOQ qty", numeric: true, cell: (offer) => quantity(offer.boqQty) };
const ORDERED: OfferColumn = { header: "Ordered", numeric: true, cell: (offer) => formatQuantity(offer.orderedQty) };
const LEFT: OfferColumn = {
  header: "Left",
  numeric: true,
  cell: (offer) => <span className={isFullyOrdered(offer) ? "text-rose-700" : "font-medium"}>{formatQuantity(offer.leftQty)}</span>,
};

const LISTS: Record<PoOfferTab, { label: string; grid: string; columns: OfferColumn[] }> = {
  rfq: {
    label: "RFQ quotes",
    grid: "xl:grid-cols-[1.25rem_10.5rem_5rem_minmax(0,1fr)_3.5rem_5.5rem_5.5rem_7rem_6.5rem]",
    columns: [
      { header: "RFQ", cell: ({ line }) => line.sourceNumber || "—" },
      SL_NO,
      DESCRIPTION,
      UNIT,
      BOQ_QTY,
      { header: "RFQ qty", numeric: true, cell: ({ line }) => quantity(line.askedQty) },
      { header: "Quoted rate", numeric: true, cell: ({ line }) => formatRate(line.quotedRate ?? 0) },
      {
        header: "Valid until",
        cell: ({ validUntil }, poDate) =>
          !validUntil ? (
            "—"
          ) : poDate && validUntil < poDate ? (
            <span className="font-medium text-amber-700">{formatIsoDate(validUntil)}, expired</span>
          ) : (
            formatIsoDate(validUntil)
          ),
      },
    ],
  },
  indent: {
    label: "Indents",
    grid: "xl:grid-cols-[1.25rem_10.5rem_5rem_minmax(0,1fr)_3.5rem_5.5rem_5.5rem_5.5rem_5.5rem]",
    columns: [
      { header: "Indent", cell: ({ line }) => line.sourceNumber || "—" },
      SL_NO,
      DESCRIPTION,
      UNIT,
      BOQ_QTY,
      { header: "Indent qty", numeric: true, cell: ({ line }) => quantity(line.askedQty) },
      ORDERED,
      LEFT,
    ],
  },
  boq: {
    label: "BOQ",
    grid: "xl:grid-cols-[1.25rem_4.5rem_5rem_minmax(0,1fr)_3.5rem_5rem_5rem_5rem_5rem_6.5rem_6.5rem]",
    columns: [
      { header: "ERP SL No", cell: (offer) => offer.erpSlNo || "—" },
      SL_NO,
      DESCRIPTION,
      UNIT,
      BOQ_QTY,
      { header: "Indented", numeric: true, cell: (offer) => formatQuantity(offer.indentedQty) },
      ORDERED,
      LEFT,
      { header: "Budget price", numeric: true, cell: (offer) => price(offer.budgetPrice) },
      { header: "Unit rate", numeric: true, cell: (offer) => price(offer.unitRate) },
    ],
  },
};
const TABS: PoOfferTab[] = ["rfq", "indent", "boq"];

const GRID = "xl:grid xl:items-center xl:gap-x-3";
const itemCount = (count: number): string => `${count.toLocaleString("en-IN")} item${count === 1 ? "" : "s"}`;

function OfferRow({
  offer,
  tab,
  poDate,
  isOnOrder,
  isChosen,
  onChoose,
}: {
  offer: PoOffer;
  tab: PoOfferTab;
  poDate: string;
  isOnOrder: boolean;
  isChosen: boolean;
  onChoose: (isChosen: boolean) => void;
}) {
  const { grid, columns } = LISTS[tab];
  return (
    <label
      className={cn(
        "flex min-h-11 items-start gap-3 px-3 py-2.5 text-sm xl:py-2",
        GRID,
        grid,
        isOnOrder ? "bg-muted/40 text-muted-foreground" : isChosen ? "cursor-pointer bg-violet-50" : "cursor-pointer hover:bg-muted/50",
      )}
    >
      <Checkbox
        className="mt-0.5 xl:mt-0"
        checked={isChosen || isOnOrder}
        disabled={isOnOrder}
        onCheckedChange={(state) => onChoose(state === true)}
      />
      <span className="flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-0.5 xl:contents">
        {columns.map((column) =>
          column === DESCRIPTION ? (
            <span
              key={column.header}
              className="min-w-0 [overflow-wrap:anywhere] max-xl:order-first max-xl:w-full max-xl:font-medium"
            >
              {column.cell(offer, poDate)}
              {isOnOrder ? (
                <span className="ml-1.5 inline-block rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                  On this order
                </span>
              ) : null}
            </span>
          ) : (
            <span
              key={column.header}
              className={cn(
                "min-w-0 tabular-nums [overflow-wrap:anywhere] max-xl:text-xs",
                column.numeric && "xl:text-right",
              )}
            >
              {column.isNamed?.(offer) === false ? null : (
                <span className="text-muted-foreground xl:sr-only">{column.header} </span>
              )}
              {column.cell(offer, poDate)}
            </span>
          ),
        )}
      </span>
    </label>
  );
}

/** A page of rows at a time. A `key` on what is searched for starts it at the first page again. */
function OfferRows({
  rows,
  tab,
  poDate,
  onOrder,
  chosen,
  onChoose,
}: {
  rows: readonly PoOffer[];
  tab: PoOfferTab;
  poDate: string;
  onOrder: ReadonlySet<string>;
  chosen: ReadonlyMap<string, PoFormLine>;
  onChoose: (offers: readonly PoOffer[], isChosen: boolean) => void;
}) {
  const paging = usePaging(rows);
  return (
    <>
      <ul className="divide-y divide-border/60">
        {paging.rows.map((offer) => (
          <li key={offer.id}>
            <OfferRow
              offer={offer}
              tab={tab}
              poDate={poDate}
              isOnOrder={onOrder.has(offer.id)}
              isChosen={chosen.has(offer.id)}
              onChoose={(isChosen) => onChoose([offer], isChosen)}
            />
          </li>
        ))}
      </ul>
      {rows.length > paging.rows.length ? (
        <div className="border-t px-3 py-2">
          <Pager {...paging.pager} />
        </div>
      ) : null}
    </>
  );
}

function OfferList({
  tab,
  offers,
  search,
  onClearSearch,
  poDate,
  vendorName,
  onOrder,
  chosen,
  onChoose,
}: {
  tab: PoOfferTab;
  offers: readonly PoOffer[];
  search: string;
  onClearSearch: () => void;
  poDate: string;
  vendorName: string;
  onOrder: ReadonlySet<string>;
  chosen: ReadonlyMap<string, PoFormLine>;
  onChoose: (offers: readonly PoOffer[], isChosen: boolean) => void;
}) {
  /** What is ordered in full is left out until asked for: it is rarely what is being looked for. */
  const [showsOrdered, setShowsOrdered] = useState(false);
  const orderedCount = useMemo(() => offers.filter(isFullyOrdered).length, [offers]);
  const rows = useMemo(
    () => searchOffers(showsOrdered ? offers : offers.filter((offer) => !isFullyOrdered(offer)), search),
    [offers, showsOrdered, search],
  );
  const free = rows.filter((offer) => !onOrder.has(offer.id));
  const freeChosen = free.filter((offer) => chosen.has(offer.id)).length;
  const { grid, columns } = LISTS[tab];

  const orderedToggle = orderedCount ? (
    <label className="flex min-h-9 cursor-pointer items-center gap-2 font-medium">
      <Checkbox checked={showsOrdered} onCheckedChange={(state) => setShowsOrdered(state === true)} />
      Show the {orderedCount.toLocaleString("en-IN")} ordered in full
    </label>
  ) : null;

  if (!rows.length) {
    const empty = search.trim()
      ? {
          title: "No item matches",
          description: "Change the words in the search box.",
          action: (
            <Button type="button" variant="outline" size="sm" onClick={onClearSearch}>
              Clear the search
            </Button>
          ),
        }
      : orderedCount
        ? { title: "Everything here is ordered in full", description: "To order more of an item, show it again.", action: undefined }
        : tab === "rfq"
          ? vendorName
            ? {
                title: `Nothing quoted by ${vendorName} is waiting to be ordered`,
                description: "Enter the vendor's quote on the RFQ first, or add items from an indent or the BOQ.",
                action: undefined,
              }
            : {
                title: "Choose a vendor first",
                description: "The items the vendor has quoted for this project are then listed here.",
                action: undefined,
              }
          : tab === "indent"
            ? {
                title: "No approved indents",
                description: "An indent can be ordered against once it is approved.",
                action: undefined,
              }
            : {
                title: "The BOQ has no supply items",
                description: "Only BOQ items whose Scope 2 is Supply can be ordered.",
                action: undefined,
              };
    return (
      <div className="rounded-xl border border-border/60 text-sm">
        <PmEmptyState icon={SearchX} {...empty} />
        {orderedToggle ? <div className="flex justify-center border-t px-3 py-1">{orderedToggle}</div> : null}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border/60">
      <div className="flex flex-wrap items-center gap-x-6 border-b bg-muted/60 px-3 py-1 text-xs font-semibold">
        <label className={cn("flex min-h-9 items-center gap-2", free.length > 0 && "cursor-pointer")}>
          {/* Ticked only when all are: the checkbox draws "some of them" as a tick as well. */}
          <Checkbox
            checked={free.length > 0 && freeChosen === free.length}
            disabled={!free.length}
            onCheckedChange={(state) => onChoose(free, state === true)}
          />
          {search.trim() ? "All that match" : "All"}: {itemCount(free.length)}
        </label>
        {orderedToggle}
      </div>
      <div
        aria-hidden="true"
        className={cn("hidden border-b px-3 py-2 text-xs font-semibold text-muted-foreground", GRID, grid)}
      >
        <span />
        {columns.map((column) => (
          <span key={column.header} className={column.numeric ? "text-right" : undefined}>
            {column.header}
          </span>
        ))}
      </div>
      <OfferRows
        key={`${showsOrdered}|${search}`}
        rows={rows}
        tab={tab}
        poDate={poDate}
        onOrder={onOrder}
        chosen={chosen}
        onChoose={onChoose}
      />
    </div>
  );
}

/** Mounted with the dialog, so every opening starts with nothing ticked. */
function AddItems({
  initialTab,
  offers,
  poDate,
  vendorName,
  onOrder,
  onAdd,
  onClose,
}: {
  initialTab: PoOfferTab;
  offers: PoOffers;
  poDate: string;
  vendorName: string;
  onOrder: ReadonlySet<string>;
  onAdd: (lines: PoFormLine[]) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<PoOfferTab>(initialTab);
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<ReadonlyMap<string, PoFormLine>>(new Map());

  const choose = (picked: readonly PoOffer[], isChosen: boolean) =>
    setChosen((current) => {
      const next = new Map(current);
      for (const offer of picked) {
        if (isChosen) next.set(offer.id, offer.line);
        else next.delete(offer.id);
      }
      return next;
    });

  return (
    <>
      <DialogHeader className={PM_DIALOG.header}>
        <DialogTitle>Add items</DialogTitle>
        <DialogDescription>
          {vendorName ? `To the order for ${vendorName}.` : "To this purchase order."} Quantities and rates can be changed
          after they are added.
        </DialogDescription>
      </DialogHeader>

      <Tabs value={tab} onValueChange={(value) => setTab(value as PoOfferTab)} className="contents">
        <div className="flex shrink-0 flex-col gap-2 max-sm:mx-3.5 max-sm:mt-3.5 sm:flex-row sm:flex-wrap sm:items-center">
          <TabsList className="max-sm:w-full">
            {TABS.map((value) => (
              <TabsTrigger key={value} value={value} className="max-sm:flex-1 max-sm:px-2">
                {LISTS[value].label}
                <span className="ml-1.5 text-xs tabular-nums opacity-80">{offers[value].length.toLocaleString("en-IN")}</span>
              </TabsTrigger>
            ))}
          </TabsList>
          <div className="flex min-w-0 items-center gap-2 sm:w-80">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Number or description"
              label={`Search ${LISTS[tab].label}`}
              className="flex-1"
            />
            {tab === "rfq" ? null : (
              <InfoTip label={`About adding from ${LISTS[tab].label}`} className="hr-inline-action">
                {tab === "indent"
                  ? "Lines of approved indents. Ordered is what other purchase orders already took of the line. The budget price is filled in as the rate where there is one."
                  : "BOQ items whose Scope 2 is Supply. An item added from here has no indent behind it, so enter the quantity to order. Ordered is what other purchase orders have of the item, drafts included."}
              </InfoTip>
            )}
          </div>
        </div>

        {TABS.map((value) => (
          <TabsContent
            key={value}
            value={value}
            className={cn(PM_DIALOG.bodyScroll, "mt-0")}
          >
            <OfferList
              tab={value}
              offers={offers[value]}
              search={search}
              onClearSearch={() => setSearch("")}
              poDate={poDate}
              vendorName={vendorName}
              onOrder={onOrder}
              chosen={chosen}
              onChoose={choose}
            />
          </TabsContent>
        ))}
      </Tabs>

      <DialogFooter className={cn(PM_DIALOG.footer, "sm:items-center")}>
        <p className="text-sm max-sm:col-span-2 sm:mr-auto" role="status">
          <b className="tabular-nums">{itemCount(chosen.size)}</b> ticked
        </p>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          disabled={!chosen.size}
          onClick={() => {
            // In the order they are listed, whatever order they were ticked in.
            onAdd(TABS.flatMap((value) => offers[value].filter((offer) => chosen.has(offer.id)).map((offer) => offer.line)));
          }}
        >
          {chosen.size ? `Add ${itemCount(chosen.size)}` : "Add items"}
        </Button>
      </DialogFooter>
    </>
  );
}

export function PoAddItemsDialog({
  openTab,
  onClose,
  onCloseAutoFocus,
  ...rest
}: {
  /** The list to open on; null keeps the dialog closed. */
  openTab: PoOfferTab | null;
  onClose: () => void;
  /** Puts the cursor back where the work goes on. */
  onCloseAutoFocus: (event: Event) => void;
  offers: PoOffers;
  /** For telling an expired quote. */
  poDate: string;
  /** Empty until a vendor is chosen. */
  vendorName: string;
  /** The ids of the lines already on the order. */
  onOrder: ReadonlySet<string>;
  onAdd: (lines: PoFormLine[]) => void;
}) {
  return (
    <Dialog
      open={openTab !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className={cn(PM_DIALOG.contentTall, "sm:max-w-6xl")}
        onCloseAutoFocus={onCloseAutoFocus}
        minimisable={false}
      >
        <AddItems initialTab={openTab ?? "rfq"} onClose={onClose} {...rest} />
      </DialogContent>
    </Dialog>
  );
}
