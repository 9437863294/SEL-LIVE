"use client";

/**
 * The register's BOQ view: every supply line of the BOQ with what has been indented, ordered and is
 * still left to order.
 */

import { useMemo, useState } from "react";
import { PackageSearch, SearchX } from "lucide-react";
import { PO_CELL } from "@/components/po/po-section";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmExportButton } from "@/components/project-management/pm-export-button";
import { PmDataList, PmEmptyState, PmSectionHead, type PmListColumn } from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { todayIso } from "@/lib/iso-date";
import {
  PO_BOQ_EXPORT_COLUMNS,
  PO_BOQ_VIEWS,
  filterPoBoqRows,
  formatMoney,
  type PoBoqRow,
  type PoBoqView,
} from "@/lib/project-management-po-register";
import { formatQuantity } from "@/lib/quantity-format";

const count = (value: number) => value.toLocaleString("en-IN");
/** A price the BOQ does not hold reads as none, not as nil rupees. */
const money = (value: number) => (value ? formatMoney(value) : "—");

const NUMBER_CELL = `${PO_CELL} whitespace-nowrap tabular-nums`;

const COLUMNS: PmListColumn<PoBoqRow>[] = [
  { header: "BOQ SL No", className: `${PO_CELL} whitespace-nowrap`, cell: (row) => row.boqSlNo || "—" },
  {
    header: "ERP SL No",
    className: `${PO_CELL} hidden whitespace-nowrap 2xl:table-cell`,
    cell: (row) => row.erpSlNo || "—",
  },
  {
    header: "Description",
    className: "max-w-[13rem] truncate px-2 min-[1440px]:max-w-[17rem] 2xl:max-w-[22rem]",
    mobile: "title",
    cell: (row) => <span title={row.description}>{row.description || "—"}</span>,
  },
  { header: "Unit", className: PO_CELL, cell: (row) => row.unit || "—" },
  { header: "BOQ Qty", align: "right", className: NUMBER_CELL, cell: (row) => formatQuantity(row.boqQty) },
  { header: "Indent Qty", align: "right", className: NUMBER_CELL, cell: (row) => formatQuantity(row.indentQty) },
  { header: "Ordered Qty", align: "right", className: NUMBER_CELL, cell: (row) => formatQuantity(row.orderedQty) },
  {
    header: "Left to Order",
    align: "right",
    className: NUMBER_CELL,
    cell: (row) =>
      row.leftQty < 0 ? (
        <span className="font-medium text-rose-700">Over by {formatQuantity(-row.leftQty)}</span>
      ) : (
        <span className="font-medium">{formatQuantity(row.leftQty)}</span>
      ),
  },
  { header: "Unit Rate", align: "right", className: NUMBER_CELL, cell: (row) => money(row.unitRate) },
  { header: "Budget Price", align: "right", className: NUMBER_CELL, cell: (row) => money(row.budgetPrice) },
  { header: "Total Budget", align: "right", className: NUMBER_CELL, cell: (row) => money(row.totalBudget) },
  { header: "Total Amount", align: "right", className: NUMBER_CELL, cell: (row) => money(row.totalAmount) },
];

export default function PoBoqItemsTable({ rows, projectName }: { rows: readonly PoBoqRow[]; projectName: string }) {
  const [today] = useState(todayIso);
  const [search, setSearch] = useState("");
  const [view, setView] = useState<PoBoqView>("all");

  const shown = useMemo(() => filterPoBoqRows(rows, search, view), [rows, search, view]);
  const paging = usePaging(shown);

  const clear = () => {
    setSearch("");
    setView("all");
  };

  return (
    <div className="space-y-4">
      <PmSectionHead
        title="Supply items in the BOQ"
        info="Every BOQ line marked Supply. Indented counts approved indents. Ordered counts every order that is not cancelled, drafts included, so an order being prepared already takes its quantity."
      />

      {rows.length ? (
        <>
          <DprStatStrip label="Supply items by what is ordered" columns={4}>
            <DprStat label="Items" value={count(rows.length)} accent="#7c3aed" />
            <DprStat
              label="Still to order"
              value={count(rows.filter((row) => row.leftQty > 0).length)}
              detail="Some quantity is left"
              accent="#d97706"
            />
            <DprStat
              label="Nothing ordered yet"
              value={count(rows.filter((row) => row.orderedQty <= 0).length)}
              accent="#94a3b8"
            />
            <DprStat
              label="Over the BOQ"
              value={count(rows.filter((row) => row.leftQty < 0).length)}
              accent="#e11d48"
              valueClassName={rows.some((row) => row.leftQty < 0) ? "text-rose-700" : undefined}
            />
          </DprStatStrip>

          <FilterBar
            search={{
              value: search,
              onChange: (value) => {
                setSearch(value);
                paging.pager.onPage(1);
              },
              placeholder: "BOQ or ERP no., item…",
              label: "Search supply items by BOQ number, ERP number or description",
            }}
            activeCount={view === "all" ? 0 : 1}
            onClear={clear}
            // The strip above has the full count, and on a phone the bar then stays on one line.
            summary={shown.length === rows.length ? undefined : `${count(shown.length)} of ${count(rows.length)} items`}
            actions={
              <PmExportButton
                filename={`Supply items ${projectName} ${today}`}
                sheetName="Supply items"
                disabled={!shown.length}
                build={() => ({ columns: PO_BOQ_EXPORT_COLUMNS, rows: shown.map((row) => ({ ...row })) })}
              />
            }
          >
            <Select
              value={view}
              onValueChange={(value) => {
                setView(value as PoBoqView);
                paging.pager.onPage(1);
              }}
            >
              <SelectTrigger aria-label="Which items to show" className="gap-2 text-left">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PO_BOQ_VIEWS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FilterBar>
        </>
      ) : null}

      <PmDataList
        rows={paging.rows}
        columns={COLUMNS}
        dense
        empty={
          rows.length ? (
            <PmEmptyState
              icon={SearchX}
              title="No items match"
              description="Try another word, or show all items."
              action={
                <Button type="button" variant="outline" size="sm" onClick={clear}>
                  Clear search and filter
                </Button>
              }
            />
          ) : (
            <PmEmptyState
              icon={PackageSearch}
              title="No supply items in the BOQ"
              description="Items show here once the project's BOQ has lines whose second scope is Supply."
            />
          )
        }
      />
      {shown.length > 25 ? <Pager {...paging.pager} /> : null}
    </div>
  );
}
