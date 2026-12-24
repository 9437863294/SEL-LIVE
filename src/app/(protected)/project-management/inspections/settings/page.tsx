"use client";

/**
 * The Inspections settings: one card for each setting this module owns. The sidebar has a single
 * Settings entry; the cards are not listed there as well.
 */

import { useSearchParams } from "next/navigation";
import { GitMerge, Settings2 } from "lucide-react";
import { useProjectManagementInspectionContext } from "@/components/inspection/use-inspection-host-context";
import { McNavCard, McNavCardGrid, McPageShell } from "@/components/mc/mc-page-shell";
import { pageGate } from "@/components/mc/page-gate";
import { PmFormFieldsCard } from "@/components/project-management/pm-form-fields-card";
import { PmLinkCardSkeleton } from "@/components/project-management/pm-link-card";
import { PageHeader } from "@/components/shared/page-header";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { INSPECTION_PERMISSION_RESOURCE } from "@/lib/supply-gates";

export default function InspectionSettingsPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementInspectionContext(mappingId);
  const { context, projectName } = project;
  const back = useBackNavigation(context.inspectionHref(), { fallbackLabel: "Back to Inspections" });

  const header = (
    <PageHeader
      title="Inspection settings"
      icon={Settings2}
      breadcrumbs={[{ label: projectName || "Project" }, { label: "Inspections", href: context.inspectionHref() }]}
      backHref={back.href}
      backLabel={back.label}
      onBackClick={back.onClick}
    />
  );

  const gate = pageGate({
    header,
    isAuthLoading,
    allowed: can("View Settings", INSPECTION_PERMISSION_RESOURCE),
    permission: "open the inspection settings",
    project,
    purpose: "open its inspection settings",
    skeleton: (
      <McNavCardGrid>
        <PmLinkCardSkeleton />
        <PmLinkCardSkeleton />
      </McNavCardGrid>
    ),
  });
  if (gate) return gate;

  return (
    <McPageShell>
      {header}
      <McNavCardGrid>
        <McNavCard
          title="Approval workflow"
          description="Whether a result counts at once or goes through approval stages, and who approves at each stage"
          href={context.inspectionHref("settings/workflow-configuration")}
          icon={GitMerge}
        />
        <PmFormFieldsCard form="inspectionCallNew" projectId={mappingId} />
      </McNavCardGrid>
    </McPageShell>
  );
}
