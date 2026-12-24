"use client";

/**
 * The vendors' quotes side by side: a rate for each item, what each quote comes to, and its terms.
 *
 * From `sm` it is one table that scrolls inside its own box with the items and the vendors' names
 * pinned, so with two vendors or eight a rate can always be traced to its item and its vendor. On a
 * phone a table that wide is unreadable, so each item is a card listing what every vendor asks, and
 * each vendor a card with its totals and terms.
 *
 * The lowest is said in words as well as colour, and an item a vendor did not quote says so.
 */

import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { InfoTip } from "@/components/shared/info-tip";
import { Table, TableBody, TableHeader } from "@/components/ui/table";
import type {
  AwardChoices,
  ComparisonCell,
  ComparisonLine,
  RfqComparison,
} from "@/lib/project-management-rfq-comparison";
import { rfqItemRef } from "@/lib/project-management-rfq-register";
import {
  isLowestOverall,
  rankLabel,
  rateNote,
  type TermCell,
  type TermRow,
} from "@/lib/project-management-rfq-terms";
import { formatRate, formatRupees } from "@/lib/project-management-supply-money";
import { formatQuantity } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";

export type ComparisonShows = "rate" | "amount";

const cellBase = "px-2.5 py-2 align-top text-[13px]";
const headBase =
  "sticky top-0 z-20 bg-slate-100 px-2.5 py-2 text-left align-bottom text-[11px] font-semibold uppercase tracking-wide text-slate-600";
/*
 * The number and the name of an item stay put while the vendors scroll past; they need a fill of
 * their own to cover them. The number's width is fixed because the name is pinned right beside it.
 */
const pinned = "sticky z-10 bg-card text-left";
const refWidth = "w-14 min-w-14 max-w-14";
const itemWidth = "w-[12rem] min-w-[10rem] max-w-[14rem] xl:w-[15rem] xl:max-w-[18rem]";
/** Three vendors have to fit beside the pinned columns on a small laptop, so both of these are narrow. */
const vendorWidth = "min-w-[7.25rem] max-w-[13rem]";
const awardWidth = "w-[10.5rem] min-w-[10.5rem] max-w-[10.5rem] 2xl:w-[14rem] 2xl:max-w-[14rem]";
/** The award column stays in reach on the right where there is width to spare for it. */
const pinnedAward = cn(awardWidth, "bg-card lg:sticky lg:right-0 lg:z-10 lg:border-l");

const TONES: Record<NonNullable<TermCell["tone"]>, string> = {
  best: "font-semibold text-emerald-700",
  warn: "font-medium text-amber-800",
  missing: "text-muted-foreground",
};
const toneOf = (cell: TermCell): string => (cell.tone ? TONES[cell.tone] : "");

const moneyOf = (cell: ComparisonCell, shows: ComparisonShows): string =>
  shows === "rate" ? formatRate(cell.rate) : formatRupees(cell.amount);

function Rate({
  comparison,
  line,
  cell,
  shows,
}: {
  comparison: RfqComparison;
  line: ComparisonLine;
  cell: ComparisonCell | null | undefined;
  shows: ComparisonShows;
}) {
  if (!cell) return <span className="whitespace-nowrap text-muted-foreground">Not quoted</span>;
  const note = rateNote(comparison, line, cell);
  return (
    // The note stands beside the figure on a phone, and under it in the table, whose columns are narrow.
    <span className="inline-flex flex-wrap items-baseline justify-end gap-x-1.5 whitespace-nowrap tabular-nums sm:flex-col-reverse sm:items-end">
      {note ? <span className="text-[11px] font-semibold">{note}</span> : null}
      <span>{moneyOf(cell, shows)}</span>
    </span>
  );
}

const rateTone = (comparison: RfqComparison, line: ComparisonLine, cell: ComparisonCell | null | undefined): string =>
  cell && rateNote(comparison, line, cell) === "Lowest" ? "bg-emerald-50 font-semibold text-emerald-800" : "";

export function QuoteComparison({
  comparison,
  terms,
  shows,
  chosen,
  awardCell,
}: {
  comparison: RfqComparison;
  /** The rows under the items, from `comparisonTerms`. */
  terms: readonly TermRow[];
  shows: ComparisonShows;
  /** The vendor picked for each item so far, marked in its row. */
  chosen: AwardChoices;
  /** What stands in the "Award to" column of an item. Drawn twice, once for the phone. */
  awardCell: (line: ComparisonLine) => ReactNode;
}) {
  const { vendors, lines, boq } = comparison;
  const isChosen = (line: ComparisonLine, vendorId: string) =>
    !line.item.poId && chosen[line.item.rfqItemId] === vendorId;

  return (
    <>
      <div className="hidden overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm sm:block">
        {/* Separate borders: with collapsed ones, a pinned cell leaves its lines behind when it scrolls. */}
        <Table
          stickyHeader={false}
          containerClassName="max-h-[max(24rem,calc(100dvh-10rem))]"
          className="border-separate border-spacing-0 [&_td]:border-b [&_th]:border-b"
        >
          <caption className="sr-only">What each vendor quoted for each item, and what each quote comes to</caption>
          <TableHeader>
            <tr>
              <th scope="col" className={cn(headBase, refWidth, "left-0 z-30")}>
                BOQ SL No
              </th>
              <th scope="col" className={cn(headBase, itemWidth, "left-14 z-30 border-r")}>
                Item
              </th>
              <th scope="col" className={cn(headBase, "text-right")}>
                Qty
              </th>
              <th scope="col" className={headBase}>
                Unit
              </th>
              <th scope="col" className={cn(headBase, "whitespace-nowrap text-right")}>
                BOQ {shows === "rate" ? "rate" : "value"}
              </th>
              {vendors.map((vendor) => (
                <th
                  key={vendor.vendorId}
                  scope="col"
                  className={cn(headBase, vendorWidth, "text-right normal-case tracking-normal")}
                >
                  <span
                    className="line-clamp-3 break-words text-[13px] leading-snug text-foreground"
                    title={vendor.vendorName}
                  >
                    {vendor.vendorName}
                  </span>
                  <span
                    className={cn(
                      "mt-1 inline-block rounded-full px-2 py-0.5 text-[11px]",
                      isLowestOverall(comparison, vendor)
                        ? "bg-emerald-100 text-emerald-800"
                        : vendor.isComplete
                          ? "bg-slate-200 text-slate-700"
                          : "bg-amber-100 text-amber-800",
                    )}
                  >
                    {rankLabel(comparison, vendor)}
                  </span>
                </th>
              ))}
              <th scope="col" className={cn(headBase, awardWidth, "lg:right-0 lg:z-30 lg:border-l")}>
                Award to
              </th>
            </tr>
          </TableHeader>
          <TableBody className="[&_tr:last-child>*]:border-b-0">
            {lines.map((line) => (
              <tr key={line.item.rfqItemId}>
                <td className={cn(cellBase, pinned, refWidth, "left-0 tabular-nums [overflow-wrap:anywhere]")}>
                  {rfqItemRef(line.item)}
                </td>
                <th scope="row" className={cn(cellBase, pinned, itemWidth, "left-14 border-r font-medium")}>
                  <span className="line-clamp-3 break-words" title={line.item.description}>
                    {line.item.description || "—"}
                  </span>
                </th>
                <td className={cn(cellBase, "text-right tabular-nums")}>{formatQuantity(line.item.qty)}</td>
                <td className={cellBase}>{line.item.unit || "—"}</td>
                <td className={cn(cellBase, "whitespace-nowrap text-right tabular-nums text-muted-foreground")}>
                  {line.boqRate === null
                    ? "—"
                    : shows === "rate"
                      ? formatRate(line.boqRate)
                      : formatRupees(line.boqRate * line.item.qty)}
                </td>
                {vendors.map((vendor, index) => (
                  <td
                    key={vendor.vendorId}
                    className={cn(
                      cellBase,
                      "text-right",
                      rateTone(comparison, line, line.cells[index]),
                      isChosen(line, vendor.vendorId) && "outline outline-2 -outline-offset-2 outline-violet-500",
                    )}
                  >
                    <Rate comparison={comparison} line={line} cell={line.cells[index]} shows={shows} />
                    {isChosen(line, vendor.vendorId) ? <span className="sr-only"> (chosen)</span> : null}
                  </td>
                ))}
                <td className={cn(cellBase, pinnedAward, "py-1.5")}>{awardCell(line)}</td>
              </tr>
            ))}
            {terms.map((row) => (
              <tr key={row.key}>
                <th
                  scope="row"
                  colSpan={2}
                  className={cn(cellBase, pinned, "left-0 border-r", row.isMain ? "bg-slate-50 font-semibold" : "font-medium")}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {row.label}
                    {row.help ? <InfoTip label={`About ${row.label}`}>{row.help}</InfoTip> : null}
                  </span>
                </th>
                <td colSpan={2} className={cn(cellBase, row.isMain && "bg-slate-50")} />
                <td
                  className={cn(
                    cellBase,
                    "whitespace-nowrap text-right tabular-nums text-muted-foreground",
                    row.isMain && "bg-slate-50",
                  )}
                >
                  {row.isMain && boq.isComplete ? formatRupees(boq.value) : null}
                </td>
                {row.cells.map((cell, index) => (
                  <td
                    key={vendors[index]?.vendorId ?? index}
                    className={cn(
                      cellBase,
                      row.isText ? "whitespace-pre-line break-words text-left" : "text-right tabular-nums",
                      row.isMain && "bg-slate-50 font-semibold",
                      toneOf(cell),
                    )}
                  >
                    {cell.text}
                  </td>
                ))}
                <td className={cn(cellBase, pinnedAward, row.isMain && "bg-slate-50")} />
              </tr>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="space-y-2.5 sm:hidden">
        {lines.map((line) => (
          <section
            key={line.item.rfqItemId}
            aria-label={line.item.description || "Item"}
            className="rounded-xl border border-border/60 bg-card p-3.5 shadow-sm"
          >
            <h3 className="break-words text-sm font-semibold">{line.item.description || "—"}</h3>
            <dl className="mt-2 grid grid-cols-3 gap-2 text-sm">
              {[
                { label: "BOQ SL No", value: rfqItemRef(line.item) },
                { label: "Quantity", value: `${formatQuantity(line.item.qty)} ${line.item.unit}`.trim() },
                { label: "BOQ rate", value: line.boqRate === null ? "—" : formatRate(line.boqRate) },
              ].map(({ label, value }) => (
                <div key={label} className="min-w-0">
                  <dt className="text-[11px] text-muted-foreground">{label}</dt>
                  <dd className="break-words tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            <ul className="mt-2 divide-y divide-border/60 border-t border-border/60">
              {vendors.map((vendor, index) => (
                <li
                  key={vendor.vendorId}
                  className={cn(
                    "-mx-1.5 flex items-start justify-between gap-3 px-1.5 py-1.5 text-sm",
                    rateTone(comparison, line, line.cells[index]),
                  )}
                >
                  <span className="min-w-0 break-words">
                    {vendor.vendorName}
                    {isChosen(line, vendor.vendorId) ? (
                      <span className="font-semibold text-violet-700"> · chosen</span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-right">
                    <Rate comparison={comparison} line={line} cell={line.cells[index]} shows={shows} />
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-2">{awardCell(line)}</div>
          </section>
        ))}

        <h3 className="pt-2 text-sm font-semibold">What each quote comes to</h3>
        {vendors.map((vendor, index) => (
          <details key={vendor.vendorId} className="group rounded-xl border border-border/60 bg-card shadow-sm">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 px-3.5 py-2.5 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1">
                <span className="block break-words text-sm font-semibold">{vendor.vendorName}</span>
                <span
                  className={cn(
                    "text-xs font-medium",
                    isLowestOverall(comparison, vendor) ? "text-emerald-700" : "text-muted-foreground",
                  )}
                >
                  {rankLabel(comparison, vendor)}
                </span>
              </span>
              <span className="shrink-0 text-sm font-semibold tabular-nums">{formatRupees(vendor.landedCost)}</span>
              <ChevronDown
                className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <dl className="divide-y divide-border/60 border-t border-border/60 px-3.5 text-sm">
              {terms.map((row) => {
                const cell = row.cells[index];
                return cell ? (
                  <div key={row.key} className="flex items-start justify-between gap-4 py-1.5">
                    <dt className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
                      {row.label}
                      {row.help ? <InfoTip label={`About ${row.label}`}>{row.help}</InfoTip> : null}
                    </dt>
                    <dd
                      className={cn(
                        "min-w-0 whitespace-pre-line break-words text-right tabular-nums",
                        row.isMain && "font-semibold",
                        toneOf(cell),
                      )}
                    >
                      {cell.text}
                    </dd>
                  </div>
                ) : null;
              })}
            </dl>
          </details>
        ))}
      </div>
    </>
  );
}
