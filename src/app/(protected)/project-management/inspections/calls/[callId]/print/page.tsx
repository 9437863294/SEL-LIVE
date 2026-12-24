"use client";

/**
 * The paper copy of one inspection call, for the client or the inspecting agency: what is offered,
 * by whom and when and, once it has been inspected, what was accepted and rejected.
 *
 * Until then those boxes are blank, so the same sheet can go to the vendor's works and be filled in
 * there. They can also be left off, for a call that only invites somebody.
 */

import { useCallback, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { ClipboardList } from "lucide-react";
import {
  PrintOption,
  rememberPrintOption,
  rememberedPrintOption,
} from "@/components/indent/print-sheet";
import { useProjectManagementInspectionContext } from "@/components/inspection/use-inspection-host-context";
import {
  PaperNote,
  PrintPage,
  PrintedPaper,
  type PaperFigure,
} from "@/components/mc/print-document";
import { useProjectLoad } from "@/components/mc/use-project-load";
import { useAuthorization } from "@/hooks/useAuthorization";
import { formatIsoDate } from "@/lib/iso-date";
import {
  rejectedQtyOf,
  type InspectionCallItem,
  type InspectionCallStatus,
} from "@/lib/project-management-inspection-quantity";
import {
  loadInspectionCall,
  type InspectionCallCopy,
} from "@/lib/project-management-inspection-records";
import {
  buildCallRegister,
  callFiles,
  callResult,
  isCallLive,
  isDecided,
  punchText,
  reworkText,
} from "@/lib/project-management-inspection-register";
import { cleanText } from "@/lib/project-management-mc-register";
import { toNumber } from "@/lib/quantity-format";
import { INSPECTION_PERMISSION_RESOURCE } from "@/lib/supply-gates";

const RESULT_OPTION = "inspection-result";

const NOT_VALID: Partial<Record<InspectionCallStatus, string>> = {
  Draft: "Draft, not raised yet",
  Cancelled: "Cancelled, not valid",
};

const OFFERED: PaperFigure<InspectionCallItem> = {
  heading: "Offered",
  of: (line) => toNumber(line.offeredQty),
};
const RESULT: readonly PaperFigure<InspectionCallItem>[] = [
  { heading: "Accepted", of: (line) => (isDecided(line) ? toNumber(line.acceptedQty) : null) },
  { heading: "Rejected", of: (line) => (isDecided(line) ? rejectedQtyOf(line) : null) },
];

function CallPaper({
  copy,
  projectName,
  showsResult,
}: {
  copy: InspectionCallCopy;
  projectName: string;
  showsResult: boolean;
}) {
  const { call } = copy;
  const [record] = buildCallRegister([call], copy.items);
  const { items, poNumbers } = record;
  const result = callResult(call, items);
  const isAwaiting = isCallLive(call.status);
  const punchItems = items.flatMap((item, index) =>
    (item.punchItems ?? []).map((punch) => `Line ${index + 1}, ${punchText(punch)}`),
  );
  const offeredAgain = items.flatMap((item, index) =>
    item.rework ? [`Line ${index + 1}: ${reworkText(item.rework)}`] : [],
  );
  const fact = (label: string, value: string | undefined) =>
    cleanText(value) ? [{ label, value: cleanText(value) }] : [];

  return (
    <PrintedPaper
      title="Inspection Call"
      standing={
        call.status === "Completed" && result
          ? `Inspected: ${result.text.toLowerCase()}`
          : call.status === "Partially Inspected"
            ? "Part of the result is recorded"
            : record.isInspected
              ? "The result is in approval"
              : undefined
      }
      notValid={NOT_VALID[call.status]}
      meta={[
        { label: "Call No.", value: record.callNumber },
        { label: "Date offered", value: formatIsoDate(call.callDate) },
        { label: "Project", value: projectName || "—" },
        { label: "Vendor", value: record.vendorName || "—" },
        {
          label: poNumbers.length > 1 ? "Purchase orders" : "Purchase order",
          value: poNumbers.join(", ") || "—",
        },
        ...fact("Inspecting agency", call.agency),
        ...fact("Inspector", call.inspectorName),
        ...(call.inspectionDate ? [{ label: "Inspected on", value: formatIsoDate(call.inspectionDate) }] : []),
        ...fact("Raised by", call.createdByName),
      ]}
      lines={items}
      boqSlNos={copy.boqSlNos}
      figures={showsResult ? [OFFERED, ...RESULT] : [OFFERED]}
      remarksOf={showsResult ? (line) => cleanText(line.remarks) : undefined}
      signatures={["Called by", "Vendor's representative", "Inspector"]}
    >
      <PaperNote label="Remarks">{call.remarks}</PaperNote>
      <PaperNote label="Offered again">{offeredAgain.join("; ")}</PaperNote>
      {showsResult && punchItems.length ? (
        <section className="mt-3 break-inside-avoid text-[9pt]">
          <h2 className="font-semibold">To be put right</h2>
          <ul className="mt-0.5 space-y-0.5">
            {punchItems.map((text, index) => (
              <li key={index} className="break-words">
                {text}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {showsResult ? (
        <PaperNote label="Reports and photos">
          {callFiles(call)
            .map((file) => file.fileName)
            .join(", ")}
        </PaperNote>
      ) : null}
      {showsResult && isAwaiting ? (
        <p className="mt-6 flex items-end gap-2 text-[9pt]">
          Inspected on
          <span className="w-32 border-b border-slate-500" />
          by
          <span className="w-64 border-b border-slate-500" />
        </p>
      ) : null}
    </PrintedPaper>
  );
}

export default function InspectionCallPrintPage() {
  const callId = String(useParams()?.callId ?? "");
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementInspectionContext(mappingId);
  const { context, projectName } = project;
  const { globalProjectId } = context;
  const canView = can("View", INSPECTION_PERMISSION_RESOURCE);

  const read = useCallback(
    async () => ({ copy: await loadInspectionCall(globalProjectId, callId) }),
    [globalProjectId, callId],
  );
  const load = useProjectLoad(
    !isAuthLoading && canView && globalProjectId && callId ? `${globalProjectId}/${callId}` : "",
    read,
  );
  const [showsResult, setShowsResult] = useState(() => rememberedPrintOption(RESULT_OPTION));

  return (
    <PrintPage
      noun="inspection call"
      icon={ClipboardList}
      registerTitle="Inspection register"
      registerHref={context.inspectionHref("calls")}
      isAuthLoading={isAuthLoading}
      allowed={canView}
      project={project}
      load={load}
      fileName={(copy) => `Inspection call ${copy.call.callNumber}`}
      controls={
        <PrintOption
          id="print-result"
          checked={showsResult}
          onChange={(checked) => {
            setShowsResult(checked);
            rememberPrintOption(RESULT_OPTION, checked);
          }}
        >
          Accepted, rejected and remarks
        </PrintOption>
      }
    >
      {(copy) => <CallPaper copy={copy} projectName={projectName} showsResult={showsResult} />}
    </PrintPage>
  );
}
