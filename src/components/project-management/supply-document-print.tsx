"use client";

/**
 * The paper copy of one MDCC, dispatch instruction or GRN, on the company letterhead: the parties,
 * the transport details, every line with its unit and quantities, and lines to sign on.
 *
 * Printed before its outcome is recorded, the quantities still to be decided are left blank for a
 * pen: a store checks the lorry against the sheet and enters the figures afterwards.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { ArrowLeft, FileX2 } from "lucide-react";
import { useCompanyProfile } from "@/hooks/use-company-profile";
import { useAuthorization } from "@/hooks/useAuthorization";
import { formatIsoDate } from "@/lib/iso-date";
import {
  supplyStage,
  type SupplyDoc,
  type SupplyDocItem,
  type SupplyLedgerStage,
} from "@/lib/project-management-supply-ledger";
import { loadSupplyDocument, type SupplyDocumentCopy } from "@/lib/project-management-supply-records";
import {
  isAwaitingDecision,
  observationText,
  supplyAttachments,
  supplyDocFacts,
  supplyShortfall,
  supplyUnitTotals,
} from "@/lib/project-management-supply-register";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import { PrintSheet } from "@/components/indent/print-sheet";
import { usePrintOnce } from "@/components/indent/use-print-once";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import {
  SUPPLY_STAGE_CHROME,
  hrefWith,
  supplyFailure,
  supplyGate,
  useSupplyProject,
} from "@/components/project-management/supply-document-shared";
import { LetterheadPage, PrintedOnLine, SignatureBlock } from "@/components/shared/company-letterhead";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

/** MVAC prints from its own screens, against the client's format. */
type PrintedStage = Exclude<SupplyLedgerStage, "mvac">;

const PAPER: Record<
  PrintedStage,
  { title: string; undecided: string; signatures: string[] }
> = {
  mdcc: {
    title: "Material Dispatch Clearance Certificate",
    undecided: "Submitted for clearance, not cleared yet",
    signatures: ["Prepared by", "Authorised signatory", "Client representative"],
  },
  di: {
    title: "Dispatch Instruction",
    undecided: "Not dispatched yet",
    signatures: ["Prepared by", "Authorised signatory", "Vendor / transporter"],
  },
  grn: {
    title: "Goods Receipt Note",
    undecided: "Received, acceptance not recorded yet",
    signatures: ["Received by", "Checked by", "Store / site in-charge"],
  },
};

const head = "border border-slate-500 bg-slate-100 px-1.5 py-1 text-left font-semibold";
const cell = "border border-slate-500 px-1.5 py-1 align-top";
const number = "whitespace-nowrap text-right tabular-nums";

/** Boxed across the sheet of a document nobody may act on. */
const NOT_VALID: Partial<Record<SupplyDoc["status"], string>> = {
  Draft: "Draft, not raised yet",
  Cancelled: "Cancelled, not valid",
};

interface QuantityColumn {
  heading: string;
  /** Null while it is still to be decided: the cell is left blank to write in. */
  of: (item: SupplyDocItem) => number | null;
  /** The same figure in a unit's total. */
  total: (total: ReturnType<typeof supplyUnitTotals>[number]) => number;
}

function quantityColumns(stage: PrintedStage, items: readonly SupplyDocItem[]): QuantityColumn[] {
  const { presentedLabel, acceptedLabel } = supplyStage(stage);
  const isDecided = (item: SupplyDocItem) => item.status === "Accepted" || item.status === "Rejected";
  const decided = (value: (item: SupplyDocItem) => number) => (item: SupplyDocItem) =>
    isDecided(item) ? value(item) : null;

  const presented: QuantityColumn = {
    heading: presentedLabel,
    of: (item) => toNumber(item.presentedQty),
    total: (total) => total.presentedQty,
  };
  const accepted: QuantityColumn = {
    heading: acceptedLabel,
    of: decided((item) => toNumber(item.acceptedQty)),
    total: (total) => total.acceptedQty,
  };
  switch (stage) {
    case "di":
      // The instruction goes out with one quantity; what left is only known afterwards.
      return items.some(isDecided) ? [presented, accepted] : [presented];
    case "mdcc":
      return [
        presented,
        accepted,
        {
          heading: "Not cleared",
          of: decided((item) => supplyShortfall(item).notAcceptedQty),
          total: (total) => total.notAcceptedQty,
        },
      ];
    default:
      return [
        presented,
        accepted,
        {
          heading: "Short",
          of: decided((item) => supplyShortfall(item).shortQty),
          total: (total) => total.shortQty,
        },
        {
          heading: "Damaged",
          of: decided((item) => supplyShortfall(item).damagedQty),
          total: (total) => total.damagedQty,
        },
        {
          heading: "Rejected",
          of: decided((item) => supplyShortfall(item).rejectedQty),
          total: (total) =>
            Math.max(0, total.notAcceptedQty - total.shortQty - total.damagedQty),
        },
      ];
  }
}

function PrintedDocument({
  stage,
  projectName,
  copy,
}: {
  stage: PrintedStage;
  projectName: string;
  copy: SupplyDocumentCopy;
}) {
  const definition = supplyStage(stage);
  const { doc, items, boqSlNoByBoqItemId } = copy;
  const poNumbers = [...new Set(items.map((item) => item.poNumber).filter(Boolean))];
  const boqSlNo = (item: SupplyDocItem) => boqSlNoByBoqItemId.get(item.boqItemId ?? "") ?? "";
  const hasBoqSlNo = items.some(boqSlNo);
  // One order is named once at the top; several need naming on every line.
  const showsOrder = poNumbers.length > 1;
  const columns = quantityColumns(stage, items);
  const leading = 2 + Number(hasBoqSlNo) + Number(showsOrder);
  const isSettled = items.every((item) => item.status !== "Pending");
  /** Taken off a document that otherwise stands. On a cancelled one the box at the top says it. */
  const isTakenOff = (item: SupplyDocItem) => item.status === "Cancelled" && doc.status !== "Cancelled";
  const totals = items.length > 1 ? supplyUnitTotals(items) : [];
  const notes = items.flatMap((item, index) => [
    ...(item.remarks?.trim() ? [{ line: index + 1, text: item.remarks.trim() }] : []),
    ...(item.observations ?? []).map((entry) => ({
      line: index + 1,
      // A GRN records one kind of observation, so its severity would say nothing.
      text: observationText(entry, { withSeverity: stage !== "grn" }),
    })),
  ]);
  const files = supplyAttachments(doc);

  return (
    <LetterheadPage
      title={PAPER[stage].title}
      subtitle={isAwaitingDecision(doc.status) ? PAPER[stage].undecided : undefined}
      meta={[
        { label: `${definition.label} No.`, value: doc.docNumber || "—" },
        { label: "Date", value: formatIsoDate(doc.docDate) },
        { label: "Project", value: projectName || "—" },
        { label: "Vendor", value: doc.vendorName || "—" },
        {
          label: showsOrder ? "Purchase orders" : "Purchase order",
          value: poNumbers.join(", ") || "—",
        },
        ...(doc.decidedDate
          ? [{ label: `${definition.acceptedLabel} on`, value: formatIsoDate(doc.decidedDate) }]
          : []),
        ...supplyDocFacts(stage, doc),
        ...(doc.createdByName ? [{ label: "Raised by", value: doc.createdByName }] : []),
      ]}
    >
      {NOT_VALID[doc.status] ? (
        <p className="mt-3 border-2 border-slate-900 py-1 text-center text-sm font-bold uppercase">
          {NOT_VALID[doc.status]}
        </p>
      ) : null}
      <table className="mt-4 w-full border-collapse text-[9pt]">
        <thead>
          <tr>
            <th className={`${head} w-8`}>Sl.</th>
            {hasBoqSlNo ? <th className={head}>BOQ SL No</th> : null}
            {showsOrder ? <th className={head}>Purchase order</th> : null}
            <th className={head}>Description</th>
            <th className={head}>Unit</th>
            {columns.map((column) => (
              <th key={column.heading} className={`${head} text-right`}>
                {column.heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="print-rows">
          {items.map((item, index) => (
            <tr key={item.id}>
              <td className={`${cell} tabular-nums`}>{index + 1}</td>
              {hasBoqSlNo ? <td className={cell}>{boqSlNo(item) || "—"}</td> : null}
              {showsOrder ? <td className={`${cell} break-words`}>{item.poNumber || "—"}</td> : null}
              <td className={`${cell} break-words`}>
                {item.itemDescription || "—"}
                {isTakenOff(item) ? " (cancelled)" : ""}
              </td>
              <td className={cell}>{item.unit || "—"}</td>
              {columns.map((column) => {
                const value = isTakenOff(item) ? 0 : column.of(item);
                return (
                  <td key={column.heading} className={`${cell} ${number}`}>
                    {value === null ? "" : formatQuantity(value)}
                  </td>
                );
              })}
            </tr>
          ))}
          {/* One total for each unit: tonnes and numbers do not add up to anything. */}
          {totals.map((total) => (
            <tr key={total.unit} className="font-semibold">
              <td className={`${cell} text-right`} colSpan={leading}>
                Total
              </td>
              <td className={cell}>{total.unit || "—"}</td>
              {columns.map((column, index) => (
                <td key={column.heading} className={`${cell} ${number}`}>
                  {index === 0 || isSettled ? formatQuantity(column.total(total)) : ""}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>

      {notes.length ? (
        <section className="mt-3 text-[9pt]">
          <h2 className="font-semibold">Remarks on the lines</h2>
          <ul className="mt-0.5 space-y-0.5">
            {notes.map((note, index) => (
              <li key={index} className="whitespace-pre-wrap break-words">
                Line {note.line}: {note.text}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {doc.remarks?.trim() ? (
        <p className="mt-3 whitespace-pre-wrap break-words text-[9pt]">
          <span className="font-semibold">Remarks: </span>
          {doc.remarks.trim()}
        </p>
      ) : null}
      {files.length ? (
        <p className="mt-3 break-words text-[9pt]">
          <span className="font-semibold">Files kept with it: </span>
          {files.map((file) => file.name).join(", ")}
        </p>
      ) : null}

      <SignatureBlock className="break-inside-avoid" labels={PAPER[stage].signatures} />
      <PrintedOnLine className="mt-4" />
    </LetterheadPage>
  );
}

export function SupplyDocumentPrint({ stage }: { stage: PrintedStage }) {
  const definition = supplyStage(stage);
  const chrome = SUPPLY_STAGE_CHROME[stage];
  const docId = String(useParams()?.docId ?? "");
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = can("View", definition.permissionResource);
  const project = useSupplyProject(mappingId);
  const { globalProjectId, projectName } = project;
  const { loading: isLetterheadLoading } = useCompanyProfile();

  const [answer, setAnswer] = useState<{
    key: string;
    copy: SupplyDocumentCopy | null;
    failure: string;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key =
    !isAuthLoading && canView && globalProjectId && docId ? `${globalProjectId}/${docId}/${attempt}` : "";

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    loadSupplyDocument({ globalProjectId, stage, docId }).then(
      (copy) => {
        if (!cancelled) setAnswer({ key, copy, failure: "" });
      },
      (error) => {
        console.error(`The ${definition.docNoun} could not be read for printing:`, error);
        if (cancelled) return;
        const failure = supplyFailure(error, "Check the internet, then try again.").text;
        setAnswer({ key, copy: null, failure });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, globalProjectId, stage, docId, definition.docNoun]);

  const current = key && answer?.key === key ? answer : null;
  const copy = current?.copy ?? null;
  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  // The number becomes the file name when it is saved as a PDF.
  usePrintOnce(Boolean(copy) && !isLetterheadLoading, copy?.doc.docNumber ?? "");

  const loading = <Skeleton className="mx-auto h-[80vh] w-full max-w-[210mm]" aria-label="Loading" />;
  const gate = supplyGate({
    isAuthLoading,
    canView,
    project,
    permission: `print a ${definition.docNoun}`,
    purpose: `print a ${definition.docNoun}`,
    skeleton: loading,
  });

  if (gate || !copy) {
    return (
      <main className="p-4 sm:p-6">
        {gate ||
          (!current ? (
            loading
          ) : current.failure ? (
            <PmLoadError
              message={`The ${definition.docNoun} could not be loaded. ${current.failure}`}
              onRetry={retry}
            />
          ) : (
            <PmStateCard
              icon={FileX2}
              title={`This ${definition.docNoun} is no longer there`}
              text="It may have been deleted since the register was opened."
            />
          ))}
      </main>
    );
  }

  return (
    <PrintSheet
      controls={
        <Button asChild variant="outline">
          <Link href={hrefWith(`${chrome.basePath}/documents`, mappingId, `&focus=${encodeURIComponent(docId)}`)}>
            <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
            {chrome.registerTitle}
          </Link>
        </Button>
      }
    >
      <PrintedDocument stage={stage} projectName={projectName} copy={copy} />
    </PrintSheet>
  );
}
