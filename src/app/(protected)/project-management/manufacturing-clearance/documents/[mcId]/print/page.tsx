"use client";

/**
 * The paper copy of one manufacturing clearance, for the vendor: what may be made, against which
 * purchase order, and who allowed it. A copy of one that is not approved says so in a box, since a
 * vendor would start work on it.
 */

import { useCallback } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { FileStack } from "lucide-react";
import { PaperNote, PrintPage, PrintedPaper } from "@/components/mc/print-document";
import { useProjectManagementMcContext } from "@/components/mc/use-mc-host-context";
import { useProjectLoad } from "@/components/mc/use-project-load";
import { useAuthorization } from "@/hooks/useAuthorization";
import { formatIsoDate } from "@/lib/iso-date";
import type { McHeaderStatus } from "@/lib/project-management-mc-quantity";
import { loadClearance, type ClearanceCopy } from "@/lib/project-management-mc-records";
import { buildMcRegister, mcDecisionText, mcLineStatus } from "@/lib/project-management-mc-register";
import { toNumber } from "@/lib/quantity-format";
import { MC_PERMISSION_RESOURCE } from "@/lib/supply-gates";

const NOT_VALID: Partial<Record<McHeaderStatus, string>> = {
  Draft: "Draft, not submitted yet",
  Submitted: "Not approved yet, manufacture may not start",
  Rejected: "Rejected, not valid",
  Cancelled: "Withdrawn, not valid",
};

function ClearancePaper({ copy, projectName }: { copy: ClearanceCopy; projectName: string }) {
  const { header } = copy;
  const [record] = buildMcRegister([header], copy.items);
  const { items, poNumbers } = record;
  const isApproved = header.status === "Approved" || header.status === "Partially Approved";

  return (
    <PrintedPaper
      title="Manufacturing Clearance"
      standing={isApproved ? mcDecisionText(header) : undefined}
      notValid={NOT_VALID[header.status]}
      meta={[
        { label: "MC No.", value: record.mcNumber },
        { label: "Date", value: formatIsoDate(header.mcDate) },
        { label: "Project", value: projectName || "—" },
        { label: "Vendor", value: record.vendorName || "—" },
        {
          label: poNumbers.length > 1 ? "Purchase orders" : "Purchase order",
          value: poNumbers.join(", ") || "—",
        },
        ...(header.createdByName ? [{ label: "Raised by", value: header.createdByName }] : []),
      ]}
      lines={items}
      boqSlNos={copy.boqSlNos}
      figures={[
        {
          heading: isApproved ? "Cleared quantity" : "Quantity asked for",
          of: (line) => toNumber(line.currentMcQty),
        },
      ]}
      // Only then can one line stand differently from the next.
      remarksOf={
        header.status === "Partially Approved" ? (line) => mcLineStatus(line, header).text : undefined
      }
      signatures={["Prepared by", "Approved by", "Vendor's acknowledgement"]}
    >
      <PaperNote label="Remarks">{header.remarks}</PaperNote>
      <PaperNote label="Reason">{header.decisionRemarks}</PaperNote>
    </PrintedPaper>
  );
}

export default function ManufacturingClearancePrintPage() {
  const mcId = String(useParams()?.mcId ?? "");
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementMcContext(mappingId);
  const { context, projectName } = project;
  const { globalProjectId } = context;
  const canView = can("View", MC_PERMISSION_RESOURCE);

  const read = useCallback(
    async () => ({ copy: await loadClearance(globalProjectId, mcId) }),
    [globalProjectId, mcId],
  );
  const load = useProjectLoad(
    !isAuthLoading && canView && globalProjectId && mcId ? `${globalProjectId}/${mcId}` : "",
    read,
  );

  return (
    <PrintPage
      noun="manufacturing clearance"
      icon={FileStack}
      registerTitle="MC register"
      registerHref={context.mcHref("documents")}
      isAuthLoading={isAuthLoading}
      allowed={canView}
      project={project}
      load={load}
      fileName={(copy) => `Manufacturing clearance ${copy.header.mcNumber}`}
    >
      {(copy) => <ClearancePaper copy={copy} projectName={projectName} />}
    </PrintPage>
  );
}
