"use client";

/**
 * The enquiry a vendor gets on paper, for the ones without an email address or who want it stamped:
 * the items with room to write a rate against each, and the terms that make quotes comparable.
 *
 * Like the email, it names nobody else who was asked and shows no BOQ number or rate.
 */

import { LetterheadPage, SignatureBlock } from "@/components/shared/company-letterhead";
import { formatIsoDate } from "@/lib/iso-date";
import { isRfqEnded } from "@/lib/project-management-rfq-closing";
import type { RfqRecord } from "@/lib/project-management-rfq-register";
import { formatQuantity } from "@/lib/quantity-format";

const head = "border border-slate-500 bg-slate-100 px-1.5 py-1.5 text-left font-semibold";
const cell = "border border-slate-500 px-1.5 py-2 align-top";

/** The same amounts the quote form asks for, so what is written here can be typed in as it stands. */
const AMOUNTS = ["Basic total", "Discount", "Packing and forwarding", "Freight", "Insurance", "GST (%)", "Total"];
const TERMS = ["Payment terms", "Delivery time", "Quote valid until", "Quote date"];

export function EnquiryPaper({
  rfq,
  projectName,
  vendorName,
}: {
  rfq: RfqRecord;
  projectName: string;
  /** Empty for a sheet to write the name on. */
  vendorName: string;
}) {
  return (
    <LetterheadPage
      title="Request for Quotation"
      // Said without the reason: that is the company's own.
      subtitle={isRfqEnded(rfq.status) ? `${rfq.status}: no more quotes are taken` : undefined}
      meta={[
        { label: "RFQ No.", value: rfq.rfqNumber },
        { label: "RFQ date", value: formatIsoDate(rfq.rfqDate) },
        { label: "Project", value: projectName || "—" },
        { label: "Quote by", value: rfq.dueDate ? formatIsoDate(rfq.dueDate) : "As early as possible" },
      ]}
    >
      <p className="mt-4 text-[10pt]">
        <span className="font-semibold">To: </span>
        {vendorName || <span className="inline-block w-[90mm] border-b border-slate-500">&nbsp;</span>}
      </p>
      <p className="mt-2 text-[10pt]">
        Please quote your best rate for the items below, and fill in the charges and terms under them. Leave a rate
        empty if you do not supply the item.
      </p>

      <table className="mt-3 w-full table-fixed border-collapse text-[9.5pt]">
        <colgroup>
          <col className="w-[10mm]" />
          <col />
          <col className="w-[18mm]" />
          <col className="w-[24mm]" />
          <col className="w-[28mm]" />
          <col className="w-[34mm]" />
        </colgroup>
        <thead>
          <tr>
            <th className={head}>Sl.</th>
            <th className={head}>Item</th>
            <th className={head}>Unit</th>
            <th className={`${head} text-right`}>Quantity</th>
            <th className={`${head} text-right`}>Rate (₹)</th>
            <th className={`${head} text-right`}>Amount (₹)</th>
          </tr>
        </thead>
        <tbody className="print-rows">
          {rfq.items.map((item, index) => (
            <tr key={item.rfqItemId || index}>
              <td className={`${cell} tabular-nums`}>{index + 1}</td>
              <td className={`${cell} break-words`}>{item.description || "—"}</td>
              <td className={`${cell} break-words`}>{item.unit || "—"}</td>
              <td className={`${cell} text-right tabular-nums`}>{formatQuantity(item.qty)}</td>
              <td className={cell} />
              <td className={cell} />
            </tr>
          ))}
          {AMOUNTS.map((label) => (
            <tr key={label}>
              <td className={`${cell} text-right font-semibold`} colSpan={5}>
                {label}
              </td>
              <td className={cell} />
            </tr>
          ))}
        </tbody>
      </table>

      <table className="mt-4 w-full table-fixed border-collapse break-inside-avoid text-[9.5pt]">
        <colgroup>
          <col className="w-[45mm]" />
          <col />
        </colgroup>
        <tbody>
          {TERMS.map((label) => (
            <tr key={label}>
              <th scope="row" className={`${cell} text-left font-semibold`}>
                {label}
              </th>
              <td className={cell} />
            </tr>
          ))}
        </tbody>
      </table>

      {rfq.remarks ? (
        <p className="mt-3 whitespace-pre-wrap break-words text-[9.5pt]">
          <span className="font-semibold">Remarks: </span>
          {rfq.remarks}
        </p>
      ) : null}

      <SignatureBlock
        className="break-inside-avoid"
        labels={["Issued by", "Vendor: name, signature and stamp"]}
      />
    </LetterheadPage>
  );
}
