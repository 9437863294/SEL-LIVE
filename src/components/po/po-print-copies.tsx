"use client";

/**
 * A purchase order on paper, in two copies: the one sent to the vendor, and the one signed inside the
 * company, which sets every rate beside its budget price.
 *
 * Every line of the order is printed as it is kept, to the paisa. Under them comes how the total is
 * made up, when the order gives a discount, charges or GST. Only the second copy has the comparison
 * with the budget.
 */

import type { ReactNode } from "react";
import type { PoPrintRecord } from "@/components/po/load-po-record";
import { LetterheadPage, PrintedOnLine, SignatureBlock } from "@/components/shared/company-letterhead";
import { formatCompanyAddress, uiText, type CompanyProfile } from "@/lib/company-profile";
import { amountInWords } from "@/lib/daily-requisition-print";
import { formatIsoDate } from "@/lib/iso-date";
import { poValue, poValueRows } from "@/lib/project-management-po-commercial";
import {
  poBudgetComparison,
  poCopyStanding,
  poDeliveryText,
  type CompanyGstin,
} from "@/lib/project-management-po-print";
import { poTermFacts } from "@/lib/project-management-po-record";
import { formatMoney } from "@/lib/project-management-po-register";
import { formatQuantity, resolvePoLineId, toNumber, type PurchaseOrder } from "@/lib/purchase-orders";
import { cn } from "@/lib/utils";

const HEAD = "border border-slate-500 bg-slate-100 px-1.5 py-1 text-left font-semibold";
const CELL = "border border-slate-500 px-1.5 py-1 align-top break-words";
const NUMBER = "text-right tabular-nums";
/** On one sheet, and never on a sheet of their own: the last lines of the terms go with them. */
const SIGNATURES = "mt-12 break-before-avoid break-inside-avoid";

const hasCancelledQty = (po: PurchaseOrder): boolean =>
  (po.items ?? []).some((item) => toNumber(item.cancelledQty) > 0);

/**
 * The order's number and "Page 2 of 5" at the foot of every sheet, so a loose one can be put back.
 * Browsers older than Chrome 131 leave the line out.
 */
function SheetNumbers({ poNumber, profile }: { poNumber: string; profile: CompanyProfile }) {
  const page = JSON.stringify(`${uiText(profile.labels, "page")} `);
  const of = JSON.stringify(` ${uiText(profile.labels, "of")} `);
  const look = "font-size: 8pt; color: #475569;";
  return (
    <style>{`@media print {
  @page {
    @bottom-left { content: ${JSON.stringify(poNumber)}; ${look} }
    @bottom-right { content: ${page} counter(page) ${of} counter(pages); ${look} }
  }
}`}</style>
  );
}

function Party({ title, name, lines }: { title: string; name: string; lines: Array<string | null | undefined> }) {
  return (
    <section className="min-w-0 px-2 py-1.5">
      <h2 className="text-[8pt] font-semibold uppercase tracking-wide text-slate-600 print:text-black">{title}</h2>
      <p className="break-words font-semibold">{name || "—"}</p>
      {lines.map((line, index) =>
        line?.trim() ? (
          <p key={index} className="whitespace-pre-line break-words">
            {line.trim()}
          </p>
        ) : null,
      )}
    </section>
  );
}

/** The figures the order keeps as terms, then what was written. Nothing when it has neither. */
function Terms({ po }: { po: PurchaseOrder }) {
  const facts = poTermFacts(po).filter((fact) => fact.value);
  const written = po.terms?.trim();
  if (!facts.length && !written) return null;
  return (
    <section className="mt-4 text-[9pt]">
      <h2 className="mb-1 break-after-avoid font-semibold">Terms and conditions</h2>
      {facts.length ? (
        <dl className="grid break-inside-avoid grid-cols-2 gap-x-8 gap-y-0.5">
          {facts.map(({ label, value }) => (
            <div key={label} className="flex min-w-0 gap-2">
              <dt className="shrink-0 font-medium">{label}:</dt>
              <dd className="min-w-0">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {written ? <p className={cn("whitespace-pre-wrap break-words", facts.length && "mt-1.5")}>{written}</p> : null}
    </section>
  );
}

/**
 * How the total is made up, as rows of the table: the amount stands under the lines' amounts, with
 * `before` columns to its left and `after` empty ones to its right. The basic value is left to the
 * copy, which may have a budget beside it. Nothing for an order that has only that.
 */
function ValueRows({ po, before, after }: { po: PurchaseOrder; before: number; after?: number }) {
  const value = poValue(po);
  // On paper, a total is not a remark that something is missing.
  const rows = poValueRows(value, value.gstPct === null ? "Total" : undefined).filter((row) => row.key !== "basic");
  return rows.map(({ key, label, amount, kind }) => (
    <tr key={key} className={cn(kind !== "part" && "font-semibold")}>
      <td className={cn(CELL, "text-right")} colSpan={before}>
        {label}
      </td>
      <td className={cn(CELL, NUMBER)}>{formatMoney(amount)}</td>
      {after ? <td className={CELL} colSpan={after} /> : null}
    </tr>
  ));
}

/** The lines of either copy. `foot` stays on one sheet, with the last line before it. */
function Lines({ columns, head, children, foot }: { columns: string[]; head: ReactNode; children: ReactNode; foot: ReactNode }) {
  return (
    <table className="mt-4 w-full table-fixed border-collapse text-[9pt]">
      <colgroup>
        {columns.map((width, index) => (
          <col key={index} className={width} />
        ))}
      </colgroup>
      <thead>
        <tr>{head}</tr>
      </thead>
      <tbody className="print-rows">{children}</tbody>
      <tbody className="print-rows break-before-avoid break-inside-avoid">{foot}</tbody>
    </table>
  );
}

/* ── the vendor's copy ──────────────────────────────────────────────────────────────────────── */

export function PoVendorCopy({
  record: { po, vendor, site },
  projectName,
  profile,
  billedTo,
}: {
  record: PoPrintRecord;
  projectName: string;
  /** As this copy prints it: `profileForCopy`. */
  profile: CompanyProfile;
  /** Null when the company has no GSTIN on record. */
  billedTo: CompanyGstin | null;
}) {
  const showsCancelled = hasCancelledQty(po);
  const value = poValue(po);
  const deliverTo = po.deliverTo?.trim() || (site ? [projectName, site].filter(Boolean).join(", ") : "");
  return (
    <LetterheadPage
      profile={profile}
      title="Purchase Order"
      subtitle={poCopyStanding(po) || undefined}
      meta={[
        { label: "PO No.", value: po.poNumber },
        { label: "PO date", value: formatIsoDate(po.poDate) },
        { label: "Project", value: projectName || "—" },
        { label: "Delivery", value: poDeliveryText(po) || "—" },
      ]}
    >
      <SheetNumbers poNumber={po.poNumber} profile={profile} />

      <div className="mt-4 break-inside-avoid border border-slate-500 text-[9pt]">
        <div className="grid grid-cols-2 divide-x divide-slate-500">
          <Party
            title="Vendor"
            name={[po.vendorName, po.vendorCode && `(${po.vendorCode})`].filter(Boolean).join(" ")}
            lines={[
              vendor?.address,
              vendor?.gstin?.trim() ? `GSTIN ${vendor.gstin.trim()}` : vendor?.pan?.trim() ? `PAN ${vendor.pan.trim()}` : "",
              vendor?.contactPerson?.trim() ? `Contact: ${vendor.contactPerson.trim()}` : "",
              [vendor?.phone?.trim(), vendor?.email?.trim()].filter(Boolean).join(", "),
            ]}
          />
          <Party
            title="Billed to"
            name={profile.legalName}
            lines={[
              formatCompanyAddress(profile),
              billedTo ? `GSTIN ${billedTo.gstin}${billedTo.state ? ` (${billedTo.state})` : ""}` : "",
            ]}
          />
        </div>
        {deliverTo ? (
          <p className="whitespace-pre-line break-words border-t border-slate-500 px-2 py-1.5">
            <span className="font-semibold">Deliver to: </span>
            {deliverTo}
          </p>
        ) : null}
      </div>

      <Lines
        columns={["w-[10mm]", "", "w-[16mm]", "w-[22mm]", ...(showsCancelled ? ["w-[20mm]"] : []), "w-[28mm]", "w-[34mm]"]}
        head={
          <>
            <th className={HEAD}>Sl.</th>
            <th className={HEAD}>Description</th>
            <th className={HEAD}>Unit</th>
            <th className={cn(HEAD, "text-right")}>Quantity</th>
            {showsCancelled ? <th className={cn(HEAD, "text-right")}>Cancelled</th> : null}
            <th className={cn(HEAD, "text-right")}>Rate</th>
            <th className={cn(HEAD, "text-right")}>Amount</th>
          </>
        }
        foot={
          <>
            <tr className="font-semibold">
              <td className={cn(CELL, "text-right")} colSpan={showsCancelled ? 6 : 5}>
                {value.hasTerms ? "Basic value" : "Total"}
              </td>
              <td className={cn(CELL, NUMBER)}>{formatMoney(po.totalAmount)}</td>
            </tr>
            <ValueRows po={po} before={showsCancelled ? 6 : 5} />
            <tr>
              <td className={CELL} colSpan={showsCancelled ? 7 : 6}>
                <span className="font-semibold">Amount in words: </span>
                {amountInWords(value.payable)}
              </td>
            </tr>
          </>
        }
      >
        {(po.items ?? []).map((item, index) => (
          <tr key={resolvePoLineId(item, index)}>
            <td className={cn(CELL, "tabular-nums")}>{index + 1}</td>
            <td className={CELL}>{item.description || "—"}</td>
            <td className={CELL}>{item.unit || "—"}</td>
            <td className={cn(CELL, NUMBER)}>{formatQuantity(toNumber(item.qty))}</td>
            {showsCancelled ? (
              <td className={cn(CELL, NUMBER)}>
                {toNumber(item.cancelledQty) ? formatQuantity(toNumber(item.cancelledQty)) : "—"}
              </td>
            ) : null}
            <td className={cn(CELL, NUMBER)}>{formatMoney(item.rate)}</td>
            <td className={cn(CELL, NUMBER)}>{formatMoney(item.amount)}</td>
          </tr>
        ))}
      </Lines>

      <Terms po={po} />
      <SignatureBlock
        profile={profile}
        className={SIGNATURES}
        labels={[
          `For ${profile.legalName}: ${uiText(profile.labels, "authorisedSignatory")}`,
          "Accepted by the vendor: name, signature, date and stamp",
        ]}
      />
      <PrintedOnLine profile={profile} className="mt-4" />
    </LetterheadPage>
  );
}

/* ── the copy for approval ──────────────────────────────────────────────────────────────────── */

export function PoApprovalCopy({
  record: { po, boq },
  projectName,
  profile,
}: {
  record: PoPrintRecord;
  projectName: string;
  profile: CompanyProfile;
}) {
  const showsCancelled = hasCancelledQty(po);
  const budget = poBudgetComparison(po, boq);
  const isOver = budget.variance < 0;
  return (
    <LetterheadPage
      profile={profile}
      title="Purchase Order"
      subtitle="Internal copy with budget prices, not for the vendor"
      meta={[
        { label: "PO No.", value: po.poNumber },
        { label: "PO date", value: formatIsoDate(po.poDate) },
        { label: "Project", value: projectName || "—" },
        { label: "Status", value: poCopyStanding(po) || po.status },
        { label: "Vendor", value: [po.vendorName, po.vendorCode && `(${po.vendorCode})`].filter(Boolean).join(" ") || "—" },
        { label: "Delivery", value: poDeliveryText(po) || "—" },
      ]}
    >
      <SheetNumbers poNumber={po.poNumber} profile={profile} />

      <Lines
        columns={[
          "w-[10mm]",
          "w-[22mm]",
          "",
          "w-[16mm]",
          "w-[22mm]",
          ...(showsCancelled ? ["w-[20mm]"] : []),
          "w-[27mm]",
          "w-[34mm]",
          "w-[27mm]",
          "w-[34mm]",
        ]}
        head={
          <>
            <th className={HEAD}>Sl.</th>
            <th className={HEAD}>BOQ SL No</th>
            <th className={HEAD}>Description</th>
            <th className={HEAD}>Unit</th>
            <th className={cn(HEAD, "text-right")}>Quantity</th>
            {showsCancelled ? <th className={cn(HEAD, "text-right")}>Cancelled</th> : null}
            <th className={cn(HEAD, "text-right")}>Rate</th>
            <th className={cn(HEAD, "text-right")}>Amount</th>
            <th className={cn(HEAD, "text-right")}>Budget price</th>
            <th className={cn(HEAD, "text-right")}>Total budget price</th>
          </>
        }
        foot={
          <>
            <tr className="font-semibold">
              <td className={cn(CELL, "text-right")} colSpan={showsCancelled ? 7 : 6}>
                {poValue(po).hasTerms ? "Basic value" : "Total"}
              </td>
              <td className={cn(CELL, NUMBER)}>{formatMoney(po.totalAmount)}</td>
              <td className={CELL} />
              <td className={cn(CELL, NUMBER)}>{formatMoney(budget.total)}</td>
            </tr>
            <tr className={cn("font-semibold", isOver ? "text-rose-700" : "text-emerald-700")}>
              <td className={cn(CELL, "text-right")} colSpan={showsCancelled ? 9 : 8}>
                {isOver ? "Overrun" : "Savings"}
              </td>
              <td className={cn(CELL, NUMBER)}>{formatMoney(Math.abs(budget.variance))}</td>
            </tr>
            <ValueRows po={po} before={showsCancelled ? 7 : 6} after={2} />
          </>
        }
      >
        {(po.items ?? []).map((item, index) => {
          const facts = item.boqItemId ? boq.get(item.boqItemId) : undefined;
          const budgetPrice = facts?.budgetPrice ?? 0;
          return (
            <tr key={resolvePoLineId(item, index)}>
              <td className={cn(CELL, "tabular-nums")}>{index + 1}</td>
              <td className={CELL}>{facts?.slNo || "—"}</td>
              <td className={CELL}>{item.description || "—"}</td>
              <td className={CELL}>{item.unit || "—"}</td>
              <td className={cn(CELL, NUMBER)}>{formatQuantity(toNumber(item.qty))}</td>
              {showsCancelled ? (
                <td className={cn(CELL, NUMBER)}>
                  {toNumber(item.cancelledQty) ? formatQuantity(toNumber(item.cancelledQty)) : "—"}
                </td>
              ) : null}
              <td className={cn(CELL, NUMBER)}>{formatMoney(item.rate)}</td>
              <td className={cn(CELL, NUMBER)}>{formatMoney(item.amount)}</td>
              <td className={cn(CELL, NUMBER)}>{budgetPrice ? formatMoney(budgetPrice) : "—"}</td>
              <td className={cn(CELL, NUMBER)}>{budgetPrice ? formatMoney(budgetPrice * toNumber(item.qty)) : "—"}</td>
            </tr>
          );
        })}
      </Lines>
      {budget.missing ? (
        <p className="mt-1.5 text-[9pt]">
          {budget.missing === 1 ? "1 item" : `${budget.missing} items`} worth {formatMoney(budget.missingValue)}{" "}
          {budget.missing === 1 ? "has" : "have"} no budget price, so all of that counts against the budget.
        </p>
      ) : null}

      <Terms po={po} />
      {/* Prepared / Checked / Approved, or the captions set in Settings › Company Profile. */}
      <SignatureBlock profile={profile} className={SIGNATURES} />
      <PrintedOnLine profile={profile} className="mt-4" />
    </LetterheadPage>
  );
}
