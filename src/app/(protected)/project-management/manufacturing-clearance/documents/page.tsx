"use client";

/**
 * The manufacturing clearance register.
 *
 * The list itself is `components/mc/clearance-register.tsx`. This page works out who may see it, for
 * which project, and says so when it cannot be shown.
 */

import { useSearchParams } from "next/navigation";
import { FileStack } from "lucide-react";
import { ClearanceRegister } from "@/components/mc/clearance-register";
import { RegisterSkeleton, pageGate } from "@/components/mc/page-gate";
import { useProjectManagementMcContext } from "@/components/mc/use-mc-host-context";
import { useMcRegisterData } from "@/components/mc/use-mc-workspace";
import { PageHeader } from "@/components/shared/page-header";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { MC_PERMISSION_RESOURCE } from "@/lib/supply-gates";

export default function ManufacturingClearanceDocumentsPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementMcContext(mappingId);
  const { context, projectName } = project;

  const canView = can("View", MC_PERMISSION_RESOURCE);
  const load = useMcRegisterData(context, !isAuthLoading && canView);
  const back = useBackNavigation(context.mcHref(), {
    fallbackLabel: "Back to Manufacturing Clearance",
  });

  const gate = pageGate({
    header: (
      <PageHeader
        title="MC register"
        icon={FileStack}
        breadcrumbs={[
          { label: projectName || "Project" },
          { label: "Manufacturing Clearance", href: context.mcHref() },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
    ),
    isAuthLoading,
    allowed: canView,
    permission: "view manufacturing clearances",
    project,
    purpose: "see its clearances",
    skeleton: <RegisterSkeleton />,
  });
  if (gate) return gate;

  return (
    <ClearanceRegister
      key={context.globalProjectId}
      context={context}
      projectName={projectName}
      back={back}
      load={load}
      rights={{
        // "Add" raises, withdraws and deletes a draft; "Clear" approves; "Reject" rejects.
        canRaise: can("Add", MC_PERMISSION_RESOURCE),
        canApprove: can("Clear", MC_PERMISSION_RESOURCE),
        canReject: can("Reject", MC_PERMISSION_RESOURCE),
      }}
    />
  );
}
