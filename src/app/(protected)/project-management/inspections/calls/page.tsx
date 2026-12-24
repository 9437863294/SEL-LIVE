"use client";

/**
 * The inspection call register.
 *
 * The list itself is `components/inspection/call-register.tsx`. This page works out who may see it,
 * for which project, and says so when it cannot be shown.
 */

import { useSearchParams } from "next/navigation";
import { ClipboardList } from "lucide-react";
import { InspectionCallRegister } from "@/components/inspection/call-register";
import { useProjectManagementInspectionContext } from "@/components/inspection/use-inspection-host-context";
import { useInspectionRegisterData } from "@/components/inspection/use-inspection-workspace";
import { RegisterSkeleton, pageGate } from "@/components/mc/page-gate";
import { PageHeader } from "@/components/shared/page-header";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { DOCUMENT_PERMISSION_RESOURCE } from "@/lib/project-management-documents";
import { INSPECTION_PERMISSION_RESOURCE } from "@/lib/supply-gates";

export default function InspectionCallsPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementInspectionContext(mappingId);
  const { context, projectName, globalProjectName } = project;

  const canView = can("View", INSPECTION_PERMISSION_RESOURCE);
  const load = useInspectionRegisterData(context, !isAuthLoading && canView);
  const back = useBackNavigation(context.inspectionHref(), { fallbackLabel: "Back to Inspections" });

  const gate = pageGate({
    header: (
      <PageHeader
        title="Inspection register"
        icon={ClipboardList}
        breadcrumbs={[{ label: projectName || "Project" }, { label: "Inspections", href: context.inspectionHref() }]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
    ),
    isAuthLoading,
    allowed: canView,
    permission: "view inspection calls",
    project,
    purpose: "see its inspection calls",
    skeleton: <RegisterSkeleton />,
  });
  if (gate) return gate;

  return (
    <InspectionCallRegister
      key={context.globalProjectId}
      context={context}
      projectName={projectName}
      globalProjectName={globalProjectName}
      back={back}
      load={load}
      rights={{
        // "Request" raises, cancels and deletes a draft; "Record Result" records and rebuilds.
        canRequest: can("Request", INSPECTION_PERMISSION_RESOURCE),
        canRecord: can("Record Result", INSPECTION_PERMISSION_RESOURCE),
        canDeleteFiles: can("Delete", DOCUMENT_PERMISSION_RESOURCE),
      }}
    />
  );
}
