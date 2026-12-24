"use client";

/**
 * The purchase order register's list: its figures, search and filters, the orders, and the Excel
 * file. Whatever is counted, added up or exported is the whole filtered list, not the page of it on
 * screen.
 *
 * The filters are kept in the address, so Back from an order finds the list as it was left.
 */

import { useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, CalendarRange, Plus, SearchX, ShoppingCart } from "lucide-react";
import { WorkbookExportButton } from "@/components/indent/workbook-export-button";
import { replaceQuery } from "@/components/po/po-address";
import { PoOrderLink } from "@/components/po/po-order-link";
import { PO_CELL } from "@/components/po/po-section";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmDataList, PmEmptyState, PmTableFoot, type PmListColumn } from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { Pager } from "@/components/shared/pager";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatIsoDate, todayIso } from "@/lib/iso-date";
import {
  NO_PO_FILTERS,
  PO_DUE_FILTERS,
  PO_EXPORT_COLUMNS,
  PO_LINE_EXPORT_COLUMNS,
  PO_SORTS,
  PO_STATUS_FILTERS,
  activePoFilterCount,
  filterPurchaseOrders,
  formatMoney,
  poDue,
  poExportRows,
  poFiltersFromQuery,
  poLineExportRows,
  poQueryWithFilters,
  poRegisterTotals,
  poVendors,
  shortMoney,
  sortPurchaseOrders,
  type PoDue,
  type PoDueFilter,
  type PoRegisterFilters,
  type PoSort,
  type PoStatusFilter,
} from "@/lib/project-management-po-register";
import {
  isLegacyPo,
  type PmPoContext,
  type PoIssueApproval,
  type PoLike,
} from "@/lib/project-management-po-workflow";
import type { PurchaseOrder } from "@/lib/purchase-orders";
import { cn } from "@/lib/utils";

const DUE_CLASS: Record<PoDue["kind"], string> = {
  overdue: "font-medium text-rose-700",
  today: "font-medium text-amber-700",
  upcoming: "",
  none: "text-muted-foreground",
  closed: "text-muted-foreground",
};

const LINE_CELL = `${PO_CELL} whitespace-nowrap`;

export function PoRegisterList({
  orders,
  openRequests,
  boqSlNoOf,
  context,
  projectName,
  canAdd,
}: {
  orders: readonly PurchaseOrder[];
  /** Each draft's issue request that is still open, by order id. */
  openRequests: ReadonlyMap<string, PoIssueApproval>;
  boqSlNoOf: (boqItemId: string) => string;
  context: PmPoContext;
  projectName: string;
  canAdd: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rangeId = useId();
  const [today] = useState(todayIso);

  const vendors = useMemo(() => poVendors(orders), [orders]);
  const [{ filters, sort }, setView] = useState(() => {
    const asked = poFiltersFromQuery(searchParams ?? new URLSearchParams());
    // A vendor from an old address that this project has no order with is dropped.
    if (vendors.some((vendor) => vendor.key === asked.filters.vendor)) return asked;
    return { ...asked, filters: { ...asked.filters, vendor: "all" } };
  });
  /** The view as last set, for the address: an event can come before the next render. */
  const latest = useRef({ filters, sort });

  const inApproval = useMemo(() => new Set(openRequests.keys()), [openRequests]);
  const shown = useMemo(
    () => sortPurchaseOrders(filterPurchaseOrders(orders, filters, { today, inApproval }), sort),
    [orders, filters, today, inApproval, sort],
  );
  const totals = useMemo(() => poRegisterTotals(shown, today), [shown, today]);
  const shownInApproval = shown.filter((po) => openRequests.has(po.id)).length;
  const paging = usePaging(shown);

  const keepInAddress = () =>
    replaceQuery(poQueryWithFilters(window.location.search, latest.current.filters, latest.current.sort));

  const change = (patch: Partial<PoRegisterFilters>, nextSort: PoSort = latest.current.sort) => {
    const next = { filters: { ...latest.current.filters, ...patch }, sort: nextSort };
    latest.current = next;
    setView(next);
    paging.pager.onPage(1);
    // Typing would write the address at every letter: it is brought up to date when the box is left.
    if (!("search" in patch) || !patch.search) keepInAddress();
  };
  const clear = () => change(NO_PO_FILTERS);

  const filterCount = activePoFilterCount(filters);
  const isFiltered = filterCount > 0 || Boolean(filters.search.trim());
  const rangeCount = Number(Boolean(filters.dateFrom || filters.dateTo)) + Number(Boolean(filters.valueMin.trim() || filters.valueMax.trim()));
  const datesAreReversed = Boolean(filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo);

  const hasAnyRequest = openRequests.size > 0;
  const hasLegacy = orders.some((po) => isLegacyPo(po as PoLike));

  const columns: PmListColumn<PurchaseOrder>[] = [
    {
      header: "PO Number",
      className: LINE_CELL,
      mobile: "title",
      cell: (po) => <PoOrderLink href={context.poHref(po.id)}>{po.poNumber || "No number"}</PoOrderLink>,
    },
    { header: "PO Date", className: LINE_CELL, cell: (po) => formatIsoDate(po.poDate) },
    {
      header: "Vendor",
      className: "max-w-[10rem] truncate px-2 min-[1440px]:max-w-[14rem] 2xl:max-w-[16rem]",
      mobile: "title",
      cell: (po) => <span title={po.vendorName}>{po.vendorName || "—"}</span>,
    },
    {
      header: "Source RFQ",
      className: "hidden max-w-[9rem] truncate px-2 2xl:table-cell",
      cell: (po) => (
        <span title={po.sourceRfqNumbers?.join(", ")}>{po.sourceRfqNumbers?.length ? po.sourceRfqNumbers.join(", ") : "—"}</span>
      ),
    },
    {
      header: "Items",
      align: "right",
      className: "hidden px-2 tabular-nums 2xl:table-cell",
      cell: (po) => (po.items?.length ?? 0).toLocaleString("en-IN"),
    },
    {
      header: "Order Value",
      align: "right",
      className: `${LINE_CELL} font-medium tabular-nums`,
      cell: (po) => formatMoney(po.totalAmount),
    },
    { header: "End Date", className: LINE_CELL, cell: (po) => formatIsoDate(po.endDate) },
    {
      header: "Delivery",
      className: LINE_CELL,
      cell: (po) => {
        const due = poDue(po, today);
        return <span className={DUE_CLASS[due.kind]}>{due.text || "—"}</span>;
      },
    },
    {
      header: "Status",
      className: LINE_CELL,
      mobile: "aside",
      cell: (po) => <StatusBadge status={po.status} tone={pmStatusTone(po.status)} />,
    },
    ...(hasAnyRequest || hasLegacy
      ? [
          {
            header: "Issue Approval",
            className: `${LINE_CELL} max-w-[10rem] 2xl:max-w-[12rem]`,
            cell: (po: PurchaseOrder) => {
              const request = openRequests.get(po.id);
              if (request) {
                return (
                  <StatusBadge
                    status={request.status}
                    tone={pmStatusTone(request.status)}
                    className="max-w-full"
                    title={[request.status, request.currentStepName].filter(Boolean).join(" at ")}
                  >
                    <span className="truncate">
                      {request.status === "Needs Correction" ? "Needs correction" : request.currentStepName || request.status}
                    </span>
                  </StatusBadge>
                );
              }
              return isLegacyPo(po as PoLike) ? (
                <span className="text-muted-foreground" title="Raised before issue approval existed.">
                  Legacy
                </span>
              ) : (
                <span className="text-muted-foreground">—</span>
              );
            },
          } satisfies PmListColumn<PurchaseOrder>,
        ]
      : []),
    // Only a hint that the row opens, so it is the first to go when the table is short of room.
    {
      header: "",
      className: "hidden w-8 px-2 2xl:table-cell",
      mobile: "omit",
      cell: () => <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />,
    },
  ];

  const buildExport = () => {
    const approvalText = new Map(
      [...openRequests].map(([poId, request]) => [
        poId,
        [request.status, request.currentStepName].filter(Boolean).join(" · "),
      ]),
    );
    return [
      { name: "Purchase orders", columns: PO_EXPORT_COLUMNS, rows: poExportRows(shown, today, approvalText) },
      { name: "Line items", columns: PO_LINE_EXPORT_COLUMNS, rows: poLineExportRows(shown, boqSlNoOf) },
    ];
  };

  if (!orders.length) {
    return (
      <PmDataList
        rows={[]}
        columns={columns}
        empty={
          <PmEmptyState
            icon={ShoppingCart}
            title="No purchase orders yet"
            description="Raise one directly, or award RFQ items to a vendor."
            action={
              canAdd ? (
                <Button size="sm" asChild>
                  <Link href={context.poHref("new")}>
                    <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                    New purchase order
                  </Link>
                </Button>
              ) : undefined
            }
          />
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <DprStatStrip label="Orders in this list" columns={4}>
        <DprStat
          label="Orders"
          value={shown.length.toLocaleString("en-IN")}
          detail={isFiltered ? `Of ${orders.length.toLocaleString("en-IN")} in the register` : `${vendors.length} vendor${vendors.length === 1 ? "" : "s"}`}
          accent="#7c3aed"
        />
        <DprStat
          label="Order value"
          value={<span title={formatMoney(totals.value)}>{shortMoney(totals.value)}</span>}
          detail={
            totals.cancelledCount
              ? `${shortMoney(totals.cancelledValue)} of it cancelled`
              : "None of it cancelled"
          }
          accent="#0891b2"
        />
        <DprStat
          label="Overdue"
          value={totals.overdueCount.toLocaleString("en-IN")}
          detail="Past the end date, not received"
          accent="#e11d48"
          valueClassName={totals.overdueCount ? "text-rose-700" : undefined}
        />
        <DprStat
          label="In issue approval"
          value={shownInApproval.toLocaleString("en-IN")}
          detail="Drafts waiting to be issued"
          accent="#d97706"
        />
      </DprStatStrip>

      <div
        // Leaving the search box puts what was typed in the address, before a click on an order is followed.
        onBlur={keepInAddress}
      >
        <FilterBar
          search={{
            value: filters.search,
            onChange: (search) => change({ search }),
            placeholder: "PO number, vendor, item…",
            label: "Search purchase orders by number, vendor, RFQ, indent or item",
          }}
          activeCount={filterCount}
          onClear={clear}
          summary={
            isFiltered
              ? `${shown.length.toLocaleString("en-IN")} of ${orders.length.toLocaleString("en-IN")} orders`
              : `${orders.length.toLocaleString("en-IN")} ${orders.length === 1 ? "order" : "orders"}`
          }
          actions={
            <>
              <Select value={sort} onValueChange={(value) => change({}, value as PoSort)}>
                <SelectTrigger aria-label="Sort by" className="w-[10.5rem] gap-2 text-left">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PO_SORTS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <WorkbookExportButton
                filename={`Purchase orders ${projectName} ${today}`}
                build={buildExport}
                disabled={!shown.length}
                size="default"
              />
            </>
          }
        >
          <Select value={filters.status} onValueChange={(status) => change({ status: status as PoStatusFilter })}>
            <SelectTrigger aria-label="Status" className="gap-2 text-left">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PO_STATUS_FILTERS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={filters.vendor} onValueChange={(vendor) => change({ vendor })}>
            <SelectTrigger aria-label="Vendor" className="gap-2 text-left sm:max-w-[14rem]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All vendors</SelectItem>
              {vendors.map((vendor) => (
                <SelectItem key={vendor.key} value={vendor.key}>
                  {vendor.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={filters.due} onValueChange={(due) => change({ due: due as PoDueFilter })}>
            <SelectTrigger aria-label="Delivery" className="gap-2 text-left">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PO_DUE_FILTERS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Popover>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                className={cn("justify-start font-normal", !rangeCount && "text-muted-foreground")}
              >
                <CalendarRange className="mr-2 h-4 w-4 shrink-0" aria-hidden="true" />
                Date and value{rangeCount ? ` (${rangeCount})` : ""}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-[min(21rem,calc(100vw-2rem))] space-y-4 p-4">
              <fieldset>
                <legend className="mb-1.5 text-sm font-semibold">PO date</legend>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label htmlFor={`${rangeId}-from`} className="text-xs">
                      From
                    </Label>
                    <Input
                      id={`${rangeId}-from`}
                      type="date"
                      value={filters.dateFrom}
                      onChange={(event) => change({ dateFrom: event.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${rangeId}-to`} className="text-xs">
                      To
                    </Label>
                    <Input
                      id={`${rangeId}-to`}
                      type="date"
                      value={filters.dateTo}
                      aria-describedby={datesAreReversed ? `${rangeId}-dates` : undefined}
                      onChange={(event) => change({ dateTo: event.target.value })}
                    />
                  </div>
                </div>
                {datesAreReversed ? (
                  <p id={`${rangeId}-dates`} className="mt-1.5 text-xs font-medium text-rose-700">
                    The first date is after the last, so nothing can match.
                  </p>
                ) : null}
              </fieldset>
              <fieldset>
                <legend className="mb-1.5 text-sm font-semibold">Order value (₹)</legend>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label htmlFor={`${rangeId}-min`} className="text-xs">
                      At least
                    </Label>
                    <Input
                      id={`${rangeId}-min`}
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="any"
                      value={filters.valueMin}
                      onChange={(event) => change({ valueMin: event.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${rangeId}-max`} className="text-xs">
                      At most
                    </Label>
                    <Input
                      id={`${rangeId}-max`}
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="any"
                      value={filters.valueMax}
                      onChange={(event) => change({ valueMax: event.target.value })}
                    />
                  </div>
                </div>
              </fieldset>
            </PopoverContent>
          </Popover>
        </FilterBar>
      </div>

      <PmDataList
        rows={paging.rows}
        columns={columns}
        dense
        onRowClick={(po) => router.push(context.poHref(po.id))}
        cardHref={(po) => context.poHref(po.id)}
        empty={
          <PmEmptyState
            icon={SearchX}
            title="No orders match"
            description="Try another word, or clear the filters to see every order."
            action={
              <Button type="button" variant="outline" size="sm" onClick={clear}>
                Clear search and filters
              </Button>
            }
          />
        }
        foot={
          <PmTableFoot
            left={
              <>
                Total of <b className="font-semibold tabular-nums text-foreground">{shown.length.toLocaleString("en-IN")}</b>{" "}
                {shown.length === 1 ? "order" : "orders"}
              </>
            }
            right={
              <>
                <b className="font-semibold tabular-nums text-foreground">{formatMoney(totals.value)}</b>
                {totals.cancelledCount
                  ? `, ${formatMoney(totals.cancelledValue)} of it on ${totals.cancelledCount} cancelled ${totals.cancelledCount === 1 ? "order" : "orders"}`
                  : ""}
              </>
            }
          />
        }
      />
      {shown.length > 25 ? <Pager {...paging.pager} /> : null}
    </div>
  );
}
