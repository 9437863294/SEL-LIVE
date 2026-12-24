"use client";

/**
 * The paper copy of one MVAC, on the company letterhead: what is put forward of each item, what was
 * accepted of it before and with this certificate, the observations, the approvals it has, and room
 * for both sides to sign — the project's own signatories, where it has them.
 *
 * Printed before the acceptance is recorded, the accepted quantities are left blank for a pen: the
 * two sides walk the store with the sheet, and the figures are entered afterwards.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { doc, getDoc } from "firebase/firestore";
import { ArrowLeft, FileX2 } from "lucide-react";
import { PrintSheet } from "@/components/indent/print-sheet";
import { usePrintOnce } from "@/components/indent/use-print-once";
import { useMvacRegister } from "@/components/mvac/mvac-shell";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import { supplyGate, useSupplyProject } from "@/components/project-management/supply-document-shared";
import { LetterheadPage, PrintedOnLine, SignatureBlock } from "@/components/shared/company-letterhead";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCompanyProfile } from "@/hooks/use-company-profile";
import { useAuthorization } from "@/hooks/useAuthorization";
import { db } from "@/lib/firebase";
import { formatIsoDate } from "@/lib/iso-date";
import { actionPast, formatMoment, readableFailure } from "@/lib/project-management-jmc-desk";
import { acceptedEarlier, mvacSheet } from "@/lib/project-management-mvac-lines";
import { PM_MVAC_PERMISSION_RESOURCE, mvacDocumentHref } from "@/lib/project-management-mvac-module";
import type { SupplyDoc, SupplyDocItem } from "@/lib/project-management-supply-ledger";
import { loadSupplyDocument, type SupplyDocumentCopy } from "@/lib/project-management-supply-records";
import { isAwaitingDecision, supplyAttachments } from "@/lib/project-management-supply-register";
import { formatQuantity } from "@/lib/quantity-format";
import type { ActionLog, Project } from "@/lib/types";

interface Sheet {
  copy: SupplyDocumentCopy;
  project: Partial<Project>;
}

/** The certificate with its lines, and the project's order and signatories; null when it is gone. */
async function loadSheet(globalProjectId: string, docId: string): Promise<Sheet | null> {
  const [copy, project] = await Promise.all([
    loadSupplyDocument({ globalProjectId, stage: "mvac", docId }),
    getDoc(doc(db, "projects", globalProjectId)),
  ]);
  return copy ? { copy, project: (project.data() ?? {}) as Partial<Project> } : null;
}

const text = (value: unknown): string => String(value ?? "").trim();

const head = "border border-slate-500 bg-slate-100 px-1.5 py-1 text-left font-semibold";
const cell = "border border-slate-500 px-1.5 py-1 align-top";
const number = "whitespace-nowrap text-right tabular-nums";

/** Boxed across the sheet of a certificate nobody may act on. */
const NOT_VALID: Partial<Record<SupplyDoc["status"], string>> = {
  Draft: "Draft, not raised yet",
  Cancelled: "Cancelled, not valid",
};

const quantity = (value: number | null): string => (value === null ? "" : formatQuantity(value));

function PrintedCertificate({
  sheet: { copy, project },
  projectName,
  earlier,
}: {
  sheet: Sheet;
  projectName: string;
  earlier: ReadonlyMap<string, number>;
}) {
  const { doc: certificate, items, boqSlNoByBoqItemId } = copy;
  const { rows, totals } = mvacSheet(items, earlier);
  const orders = [...new Set(items.map((item) => item.poNumber).filter(Boolean))];
  // One order is named once at the top; several need naming on every line.
  const showsOrder = orders.length > 1;
  const boqSlNo = (item: SupplyDocItem) => boqSlNoByBoqItemId.get(item.boqItemId ?? "") ?? "";
  const hasBoqSlNo = items.some(boqSlNo);
  const leading = 2 + Number(hasBoqSlNo) + Number(showsOrder);
  const vendors = text(certificate.meta?.vendors) || text(certificate.vendorName);
  const notes = items.flatMap((item, index) => [
    ...(text(item.remarks) ? [{ line: index + 1, text: text(item.remarks) }] : []),
    ...(item.observations ?? []).map((entry) => ({
      line: index + 1,
      text: `${entry.description} (${entry.severity}, ${entry.closed ? "closed" : "open"})`,
    })),
  ]);
  const files = supplyAttachments(certificate);
  const { history } = certificate as { history?: unknown };
  const approvals = ((Array.isArray(history) ? history : []) as ActionLog[]).filter(
    (entry) => entry && entry.stepName !== "Creation",
  );
  const signatories = (Array.isArray(project.signatures) ? project.signatures : []).filter(
    (entry) => text(entry?.designation) || text(entry?.name),
  );

  return (
    <LetterheadPage
      title="Material Verification and Acceptance Certificate"
      subtitle={isAwaitingDecision(certificate.status) ? "Submitted for joint acceptance, not accepted yet" : undefined}
      meta={[
        { label: "MVAC No.", value: text(certificate.docNumber) || "—" },
        { label: "Date", value: formatIsoDate(certificate.docDate) },
        { label: "Project", value: text(project.projectDescription) || projectName || "—" },
        ...(text(project.projectSite) ? [{ label: "Site", value: text(project.projectSite) }] : []),
        ...(text(project.woNo) ? [{ label: "Work order No.", value: text(project.woNo) }] : []),
        { label: "Vendor", value: vendors || "—" },
        { label: showsOrder ? "Purchase orders" : "Purchase order", value: orders.join(", ") || "—" },
        ...(text(certificate.counterparty)
          ? [{ label: "Client representative", value: text(certificate.counterparty) }]
          : []),
        ...(certificate.decidedDate ? [{ label: "Accepted on", value: formatIsoDate(certificate.decidedDate) }] : []),
        ...(certificate.createdByName ? [{ label: "Raised by", value: certificate.createdByName }] : []),
      ]}
    >
      {NOT_VALID[certificate.status] ? (
        <p className="mt-3 border-2 border-slate-900 py-1 text-center text-sm font-bold uppercase">
          {NOT_VALID[certificate.status]}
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
            <th className={`${head} text-right`}>Accepted earlier</th>
            <th className={`${head} text-right`}>Submitted</th>
            <th className={`${head} text-right`}>Accepted</th>
            <th className={`${head} text-right`}>Accepted to date</th>
          </tr>
        </thead>
        <tbody className="print-rows">
          {rows.map(({ item, earlier: before, submitted, accepted, toDate }, index) => (
            <tr key={item.id}>
              <td className={`${cell} tabular-nums`}>{index + 1}</td>
              {hasBoqSlNo ? <td className={cell}>{boqSlNo(item) || "—"}</td> : null}
              {showsOrder ? <td className={`${cell} break-words`}>{item.poNumber || "—"}</td> : null}
              <td className={`${cell} break-words`}>{item.itemDescription || "—"}</td>
              <td className={cell}>{item.unit || "—"}</td>
              <td className={`${cell} ${number}`}>{quantity(before)}</td>
              <td className={`${cell} ${number}`}>{quantity(submitted)}</td>
              <td className={`${cell} ${number}`}>{quantity(accepted)}</td>
              <td className={`${cell} ${number}`}>{quantity(toDate)}</td>
            </tr>
          ))}
          {/* One total for each unit: metres and numbers do not add up to anything. */}
          {rows.length > 1
            ? totals.map((total) => (
                <tr key={total.unit} className="font-semibold">
                  <td className={`${cell} text-right`} colSpan={leading}>
                    Total
                  </td>
                  <td className={cell}>{total.unit || "—"}</td>
                  <td className={`${cell} ${number}`}>{quantity(total.earlier)}</td>
                  <td className={`${cell} ${number}`}>{quantity(total.submitted)}</td>
                  <td className={`${cell} ${number}`}>{quantity(total.accepted)}</td>
                  <td className={`${cell} ${number}`}>{quantity(total.toDate)}</td>
                </tr>
              ))
            : null}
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
      {text(certificate.remarks) ? (
        <p className="mt-3 whitespace-pre-wrap break-words text-[9pt]">
          <span className="font-semibold">Remarks: </span>
          {text(certificate.remarks)}
        </p>
      ) : null}
      {files.length ? (
        <p className="mt-3 break-words text-[9pt]">
          <span className="font-semibold">Files kept with it: </span>
          {files.map((file) => file.name).join(", ")}
        </p>
      ) : null}

      {approvals.length ? (
        <section className="mt-3 text-[9pt]">
          <h2 className="font-semibold">Approvals</h2>
          <table className="mt-1 w-full border-collapse">
            <thead>
              <tr>
                {["Stage", "Decision", "By", "On", "Comment"].map((heading) => (
                  <th key={heading} className={head}>
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="print-rows">
              {approvals.map((entry, index) => {
                const decision = actionPast(text(entry.action));
                return (
                  <tr key={index}>
                    <td className={`${cell} break-words`}>{text(entry.stepName) || "—"}</td>
                    <td className={cell}>{decision.charAt(0).toUpperCase() + decision.slice(1)}</td>
                    <td className={`${cell} break-words`}>{text(entry.userName) || "—"}</td>
                    <td className={`${cell} whitespace-nowrap`}>{formatMoment(entry.timestamp)}</td>
                    <td className={`${cell} whitespace-pre-wrap break-words`}>{text(entry.comment) || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ) : null}

      {signatories.length ? (
        <div className="mt-10 flex flex-wrap justify-between gap-6 break-inside-avoid text-[9pt]">
          {signatories.map((entry, index) => (
            <div key={entry.id || index} className="min-w-[40mm] flex-1 pt-8 text-center">
              <div className="border-t border-slate-500 pt-1 font-semibold">{entry.designation}</div>
              {entry.name ? <div>{entry.name}</div> : null}
            </div>
          ))}
        </div>
      ) : (
        <SignatureBlock
          className="break-inside-avoid"
          labels={["Prepared by", "For the contractor", "For the client"]}
        />
      )}
      <PrintedOnLine className="mt-4" />
    </LetterheadPage>
  );
}

export default function MvacPrintPage() {
  const docId = String(useParams()?.docId ?? "");
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = can("View", PM_MVAC_PERMISSION_RESOURCE);
  const mapped = useSupplyProject(mappingId);
  const { globalProjectId, projectName } = mapped;
  const register = useMvacRegister();
  const { loading: isLetterheadLoading } = useCompanyProfile();

  const [answer, setAnswer] = useState<{ key: string; sheet: Sheet | null; failure: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const key = !isAuthLoading && canView && globalProjectId && docId ? `${globalProjectId}/${docId}/${attempt}` : "";

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    loadSheet(globalProjectId, docId).then(
      (sheet) => {
        if (!cancelled) setAnswer({ key, sheet, failure: "" });
      },
      (error) => {
        console.error("The certificate could not be read for printing:", error);
        if (cancelled) return;
        setAnswer({ key, sheet: null, failure: readableFailure(error, "Check your connection and try again.") });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, globalProjectId, docId]);

  const current = key && answer?.key === key ? answer : null;
  const sheet = current?.sheet ?? null;
  // Without the other certificates "accepted earlier" is not known, and a sheet that says 0 is wrong.
  const isReady = Boolean(sheet) && register.isReady;

  // The number becomes the file name when it is saved as a PDF.
  usePrintOnce(isReady && !isLetterheadLoading, text(sheet?.copy.doc.docNumber));

  const loading = <Skeleton className="mx-auto h-[80vh] w-full max-w-[210mm]" aria-label="Loading" />;
  const gate = supplyGate({
    isAuthLoading,
    canView,
    project: mapped,
    permission: "print an MVAC",
    purpose: "print a certificate of it",
    skeleton: loading,
  });

  if (gate || !sheet || !isReady) {
    const wholeRegisterFailed = !register.isReady && Boolean(register.loadError);
    return (
      <main className="p-4 sm:p-6">
        {gate ||
          (current?.failure ? (
            <PmLoadError message={`The certificate could not be loaded. ${current.failure}`} onRetry={retry} />
          ) : current && !sheet ? (
            <PmStateCard
              icon={FileX2}
              title="This certificate is no longer there"
              text="It may have been deleted since the register was opened."
            />
          ) : wholeRegisterFailed ? (
            <PmLoadError
              message="What was accepted on earlier certificates could not be loaded, so this one cannot be printed yet."
              onRetry={() => void register.reload()}
              retrying={register.isRefreshing}
            />
          ) : (
            loading
          ))}
      </main>
    );
  }

  const { doc: certificate, items } = sheet.copy;
  const isWide = new Set(items.map((item) => item.poNumber).filter(Boolean)).size > 1;
  const earlier = acceptedEarlier(
    certificate,
    register.docs as unknown as SupplyDoc[],
    register.items as unknown as SupplyDocItem[],
  );

  return (
    <PrintSheet
      orientation={isWide ? "landscape" : "portrait"}
      controls={
        <Button asChild variant="outline">
          <Link href={mvacDocumentHref(mappingId, docId)}>
            <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
            MVAC register
          </Link>
        </Button>
      }
    >
      <PrintedCertificate sheet={sheet} projectName={projectName} earlier={earlier} />
    </PrintSheet>
  );
}
