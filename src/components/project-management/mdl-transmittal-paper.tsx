"use client";

/**
 * The cover sheet of a drawing transmittal, on the company letterhead: what went to whom, at which
 * revision and why, with a place for the other side to sign that it arrived. Once somebody has
 * confirmed it, the sheet says who and when instead of asking.
 */

import { PaperNote } from "@/components/mc/print-document";
import { LetterheadPage, PrintedOnLine, SignatureBlock } from "@/components/shared/company-letterhead";
import { formatMdlDate } from "@/lib/mdl";
import type { DrawingTransmittal, TransmittalDrawing } from "@/lib/project-management-mdl-transmittals";
import { cn } from "@/lib/utils";

const HEAD = "border border-slate-500 bg-slate-100 px-1.5 py-1 text-left font-semibold";
const CELL = "border border-slate-500 px-1.5 py-1 align-top break-words";

/** A column no drawing has anything for is left off the sheet. */
const COLUMNS: { heading: string; of: (line: TransmittalDrawing) => string; className?: string }[] = [
  { heading: "BOQ SL No", of: (line) => line.slNo },
  { heading: "Item", of: (line) => line.item },
  { heading: "Drawing", of: (line) => line.title },
  { heading: "Doc No.", of: (line) => line.docNo },
  { heading: "Drawing No.", of: (line) => line.drawingNo },
  { heading: "Revision", of: (line) => line.revision, className: "whitespace-nowrap font-semibold" },
];

export function MdlTransmittalPaper({ transmittal, projectName }: { transmittal: DrawingTransmittal; projectName: string }) {
  const { drawings, documents } = transmittal;
  const columns = COLUMNS.filter(({ of }) => drawings.some(of));
  const isAcknowledged = transmittal.status === "Acknowledged";

  return (
    <LetterheadPage
      title="Drawing Transmittal"
      meta={[
        { label: "Transmittal No.", value: transmittal.transmittalNo },
        { label: "Date", value: formatMdlDate(transmittal.transmittalDate) },
        { label: "Project", value: projectName || "—" },
        { label: "Purpose", value: transmittal.purpose || "—" },
        { label: "To", value: transmittal.recipientName || "—" },
        { label: "Sent via", value: transmittal.sentVia || "—" },
        ...(transmittal.recipientEmail ? [{ label: "E-mail", value: transmittal.recipientEmail }] : []),
        ...(transmittal.createdByName ? [{ label: "Issued by", value: transmittal.createdByName }] : []),
      ]}
    >
      <table className="mt-4 w-full border-collapse text-[9pt]">
        <thead>
          <tr>
            <th className={cn(HEAD, "w-8")}>Sl.</th>
            {columns.map(({ heading }) => (
              <th key={heading} className={HEAD}>
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="print-rows">
          {drawings.map((line, index) => (
            <tr key={line.drawingId || index}>
              <td className={cn(CELL, "tabular-nums")}>{index + 1}</td>
              {columns.map(({ heading, of, className }) => (
                <td key={heading} className={cn(CELL, className)}>
                  {of(line) || "—"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>

      {documents.length ? (
        <table className="mt-4 w-full border-collapse text-[9pt]">
          <thead>
            <tr>
              <th className={cn(HEAD, "w-8")}>Sl.</th>
              <th className={HEAD}>Document</th>
              <th className={cn(HEAD, "w-[24%]")}>Category</th>
            </tr>
          </thead>
          <tbody className="print-rows">
            {documents.map((line, index) => (
              <tr key={line.documentId || index}>
                <td className={cn(CELL, "tabular-nums")}>{index + 1}</td>
                <td className={cn(CELL, "break-all")}>{line.fileName || "—"}</td>
                <td className={CELL}>{line.category || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      <PaperNote label="Remarks">{transmittal.remarks}</PaperNote>
      {isAcknowledged ? (
        <>
          <PaperNote label="Acknowledged">
            {[formatMdlDate(transmittal.acknowledgedOn), transmittal.acknowledgedBy ? `by ${transmittal.acknowledgedBy}` : ""]
              .filter(Boolean)
              .join(" ")}
          </PaperNote>
          <PaperNote label="Note">{transmittal.acknowledgementRemarks}</PaperNote>
        </>
      ) : (
        <p className="mt-4 text-[9pt]">Please sign and return one copy to confirm that everything listed has arrived.</p>
      )}
      <SignatureBlock
        className="break-inside-avoid"
        labels={isAcknowledged ? ["Issued by"] : ["Issued by", "Received by (name, signature and date)"]}
      />
      <PrintedOnLine className="mt-4" />
    </LetterheadPage>
  );
}
