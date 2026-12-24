"use client";

/**
 * The comparative statement of an RFQ on paper: every rate, what each quote comes to, its terms, and
 * where the items have gone so far.
 *
 * A landscape sheet has room for five vendors beside the items. More of them are shared out evenly
 * over further sheets, with the items repeated on each, rather than put in columns too narrow to
 * read. Nothing depends on colour, because most of these are printed in black and white.
 */

import { Fragment } from "react";
import type { RfqWithQuotes } from "@/components/rfq/load-rfqs";
import type { ComparisonShows } from "@/components/rfq/quote-comparison";
import { LetterheadPage, PrintedOnLine, SignatureBlock } from "@/components/shared/company-letterhead";
import { formatIsoDate } from "@/lib/iso-date";
import { isRfqEnded } from "@/lib/project-management-rfq-closing";
import { purchaseOrdersOf, rfqItemRef } from "@/lib/project-management-rfq-register";
import { comparisonTerms, isLowestOverall, rankLabel, rateNote } from "@/lib/project-management-rfq-terms";
import { isTerminalRfqAwardStatus } from "@/lib/project-management-rfq-workflow";
import { endedLine } from "@/lib/project-management-supply-deadline";
import { formatRate, formatRupees } from "@/lib/project-management-supply-money";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";

const MOST_VENDORS_PER_SHEET = 5;

const head = "border border-slate-500 bg-slate-100 px-1.5 py-1 text-left align-bottom font-semibold";
const cell = "border border-slate-500 px-1.5 py-1 align-top";
const number = "text-right tabular-nums";

export function ComparisonPaper({
  found: { rfq, comparison, awards, orders },
  projectName,
  shows,
  today,
}: {
  found: RfqWithQuotes;
  projectName: string;
  shows: ComparisonShows;
  today: string;
}) {
  const { vendors, awaiting, lines, boq } = comparison;
  const terms = comparisonTerms(comparison, today);
  const sheetCount = Math.ceil(vendors.length / MOST_VENDORS_PER_SHEET);
  const perSheet = Math.ceil(vendors.length / sheetCount);
  const sheets = Array.from({ length: sheetCount }, (_, sheet) => ({
    from: sheet * perSheet,
    vendors: vendors.slice(sheet * perSheet, (sheet + 1) * perSheet),
  }));
  const money = (rate: number, qty: number) => (shows === "rate" ? formatRate(rate) : formatRupees(rate * qty));

  const outcomes = [
    ...purchaseOrdersOf(rfq).map((order) => ({
      key: order.poId,
      vendorName: order.vendorName,
      items: order.itemCount,
      amount: order.amount,
      standing: ["Awarded, purchase order", orders.get(order.poId)?.poNumber].filter(Boolean).join(" "),
    })),
    ...awards
      .filter((award) => !isTerminalRfqAwardStatus(award.status))
      .map((award) => ({
        key: award.id,
        vendorName: award.vendorName,
        items: award.items.length,
        amount: award.totalAmount,
        standing:
          award.status === "Needs Correction"
            ? "Sent back for correction"
            : `Waiting for approval at ${award.currentStepName || "review"}`,
      })),
  ];

  return (
    <LetterheadPage
      title="Comparative Statement"
      subtitle={
        isRfqEnded(rfq.status)
          ? [endedLine(rfq.status, rfq.closedByName, rfq.closedAt), rfq.closedReason].filter(Boolean).join(": ")
          : undefined
      }
      meta={[
        { label: "RFQ No.", value: rfq.rfqNumber },
        { label: "RFQ date", value: formatIsoDate(rfq.rfqDate) },
        { label: "Project", value: projectName || "—" },
        { label: "Quotes due", value: formatIsoDate(rfq.dueDate) },
        { label: "Quotes received", value: `${vendors.length} of ${vendors.length + awaiting.length}` },
        { label: "Shown", value: shows === "rate" ? "Rate for one unit" : "Amount for the full quantity" },
      ]}
    >
      {sheets.map((sheet, sheetIndex) => (
        <Fragment key={sheet.from}>
          {sheets.length > 1 ? (
            <p className={cn("mt-4 text-[8.5pt] font-semibold", sheetIndex > 0 && "break-before-page")}>
              Vendors {sheet.from + 1} to {sheet.from + sheet.vendors.length} of {vendors.length}
            </p>
          ) : null}
          <table className={cn("w-full table-fixed border-collapse text-[8pt]", sheets.length > 1 ? "mt-1" : "mt-4")}>
            <colgroup>
              <col className="w-[8mm]" />
              <col />
              <col className="w-[17mm]" />
              <col className="w-[17mm]" />
              <col className="w-[13mm]" />
              <col className="w-[24mm]" />
              {sheet.vendors.map((vendor) => (
                <col key={vendor.vendorId} className={sheet.vendors.length > 3 ? "w-[28mm]" : "w-[38mm]"} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th className={head}>Sl.</th>
                <th className={head}>Item</th>
                <th className={head}>BOQ SL No</th>
                <th className={`${head} text-right`}>Quantity</th>
                <th className={head}>Unit</th>
                <th className={`${head} text-right`}>{shows === "rate" ? "BOQ rate" : "BOQ value"}</th>
                {sheet.vendors.map((vendor) => (
                  <th key={vendor.vendorId} className={`${head} break-words text-right`}>
                    {vendor.vendorName}
                    <span className="block font-normal">{rankLabel(comparison, vendor)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="print-rows">
              {lines.map((line, index) => (
                <tr key={line.item.rfqItemId || index}>
                  <td className={`${cell} tabular-nums`}>{index + 1}</td>
                  <td className={`${cell} break-words`}>{line.item.description || "—"}</td>
                  <td className={`${cell} break-words`}>{rfqItemRef(line.item)}</td>
                  <td className={`${cell} ${number}`}>{formatQuantity(line.item.qty)}</td>
                  <td className={`${cell} break-words`}>{line.item.unit || "—"}</td>
                  <td className={`${cell} ${number}`}>
                    {line.boqRate === null ? "—" : money(line.boqRate, line.item.qty)}
                  </td>
                  {sheet.vendors.map((vendor, position) => {
                    const quoted = line.cells[sheet.from + position];
                    if (!quoted) {
                      return (
                        <td key={vendor.vendorId} className={`${cell} text-right italic`}>
                          Not quoted
                        </td>
                      );
                    }
                    const note = rateNote(comparison, line, quoted);
                    return (
                      <td key={vendor.vendorId} className={cn(cell, number, note === "Lowest" && "font-bold")}>
                        {note ? `${note} ` : ""}
                        <span className="whitespace-nowrap">{money(quoted.rate, line.item.qty)}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
              {terms.map((row) => (
                <tr key={row.key} className={row.isMain ? "bg-slate-100 font-semibold" : undefined}>
                  <td className={cell} colSpan={5}>
                    {row.label}
                  </td>
                  <td className={`${cell} ${number}`}>
                    {row.isMain && boq.isComplete ? formatRupees(boq.value) : null}
                  </td>
                  {sheet.vendors.map((vendor, position) => {
                    const term = row.cells[sheet.from + position];
                    return (
                      <td
                        key={vendor.vendorId}
                        className={cn(
                          cell,
                          "break-words",
                          row.isText ? "whitespace-pre-line" : number,
                          term?.tone === "missing" && "italic",
                          row.isMain && isLowestOverall(comparison, vendor) && "font-bold",
                        )}
                      >
                        {row.isMain && isLowestOverall(comparison, vendor) ? "Lowest " : ""}
                        {term?.text ?? "—"}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </Fragment>
      ))}

      <div className="mt-3 space-y-1 text-[8pt]">
        <p>
          Landed cost is the basic total less discount, plus packing and forwarding, freight and insurance, without
          GST. L1 is the lowest among the vendors who quoted every item.
          {vendors.some((vendor) => !toNumber(vendor.quote.gstPct))
            ? " Where GST is not given, the amount to pay leaves it out."
            : null}
        </p>
        {awaiting.length ? (
          <p>
            <span className="font-semibold">No quote yet from: </span>
            {awaiting.map((vendor) => vendor.vendorName).join(", ")}.
          </p>
        ) : null}
        {rfq.remarks ? (
          <p className="whitespace-pre-wrap break-words">
            <span className="font-semibold">Remarks: </span>
            {rfq.remarks}
          </p>
        ) : null}
      </div>

      {outcomes.length ? (
        <section className="mt-4 break-inside-avoid">
          <h2 className="mb-1 text-[8.5pt] font-semibold">Awards so far</h2>
          <table className="w-full border-collapse text-[8pt]">
            <thead>
              <tr>
                <th className={head}>Vendor</th>
                <th className={`${head} text-right`}>Items</th>
                <th className={`${head} text-right`}>Value</th>
                <th className={head}>Standing</th>
              </tr>
            </thead>
            <tbody>
              {outcomes.map((outcome) => (
                <tr key={outcome.key}>
                  <td className={`${cell} break-words`}>{outcome.vendorName}</td>
                  <td className={`${cell} ${number}`}>{outcome.items}</td>
                  <td className={`${cell} ${number}`}>{formatRupees(outcome.amount)}</td>
                  <td className={cell}>{outcome.standing}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      <SignatureBlock className="break-inside-avoid" />
      <PrintedOnLine className="mt-4" />
    </LetterheadPage>
  );
}
