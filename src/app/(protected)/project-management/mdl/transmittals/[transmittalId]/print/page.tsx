"use client";

/**
 * The cover sheet of one drawing transmittal on paper: it goes along with the drawings, or to whoever
 * signs that they arrived.
 */

import { useCallback } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { Send } from "lucide-react";
import { PrintPage } from "@/components/mc/print-document";
import { useProjectManagementMcContext } from "@/components/mc/use-mc-host-context";
import { useProjectLoad } from "@/components/mc/use-project-load";
import { MdlTransmittalPaper } from "@/components/project-management/mdl-transmittal-paper";
import { useAuthorization } from "@/hooks/useAuthorization";
import { MDL_PERMISSION_RESOURCE } from "@/lib/mdl";
import { loadTransmittal } from "@/lib/project-management-mdl-transmittal-service";

export default function DrawingTransmittalPrintPage() {
  const transmittalId = String(useParams()?.transmittalId ?? "");
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementMcContext(mappingId);
  const { globalProjectId } = project.context;
  const canView = can("View", MDL_PERMISSION_RESOURCE);

  const read = useCallback(
    async () => ({ copy: await loadTransmittal(globalProjectId, transmittalId) }),
    [globalProjectId, transmittalId],
  );
  const load = useProjectLoad(
    !isAuthLoading && canView && globalProjectId && transmittalId ? `${globalProjectId}/${transmittalId}` : "",
    read,
  );

  return (
    <PrintPage
      noun="transmittal"
      icon={Send}
      registerTitle="Transmittals"
      registerHref={`/project-management/mdl?project=${encodeURIComponent(mappingId)}&view=transmittals`}
      isAuthLoading={isAuthLoading}
      allowed={canView}
      project={project}
      load={load}
      fileName={(copy) => `Drawing transmittal ${copy.transmittalNo}`}
    >
      {(copy) => <MdlTransmittalPaper transmittal={copy} projectName={project.projectName} />}
    </PrintPage>
  );
}
