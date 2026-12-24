"use client";

/**
 * MVAC's settings hub.
 *
 * One card per setting this module owns, and the module keeps one Settings entry in its sidebar;
 * the cards here are not listed there as well.
 */

import { useSearchParams } from "next/navigation";
import { GitMerge, Settings2 } from "lucide-react";
import { MvacNavCard, MvacNavCardGrid, MvacPageShell } from "@/components/mvac/mvac-page-shell";
import { mvacTrail } from "@/components/mvac/mvac-shell";
import { PmFormFieldsCard } from "@/components/project-management/pm-form-fields-card";
import { PmLinkCardSkeleton } from "@/components/project-management/pm-link-card";
import { supplyGate, useSupplyProject } from "@/components/project-management/supply-document-shared";
import { PageHeader } from "@/components/shared/page-header";
import { useAuthorization } from "@/hooks/useAuthorization";
import { PM_MVAC_PERMISSION_RESOURCE, mvacTabHref } from "@/lib/project-management-mvac-module";

export default function MvacSettingsPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const project = useSupplyProject(mappingId);
  const { can, isLoading: isAuthLoading } = useAuthorization();

  const gate = supplyGate({
    isAuthLoading,
    canView: can("View Settings", PM_MVAC_PERMISSION_RESOURCE),
    project,
    permission: "open the MVAC settings",
    purpose: "open its MVAC settings",
    skeleton: (
      <MvacNavCardGrid>
        <PmLinkCardSkeleton />
        <PmLinkCardSkeleton />
      </MvacNavCardGrid>
    ),
  });

  return (
    <MvacPageShell>
      <PageHeader
        title="MVAC settings"
        icon={Settings2}
        breadcrumbs={mvacTrail(mappingId, project.projectName)}
        backHref={mvacTabHref("", mappingId)}
        backLabel="Back to MVAC"
      />
      {gate ?? (
        <MvacNavCardGrid>
          <MvacNavCard
            title="Approval workflow"
            description="Who approves at each stage, and how long they have"
            href={mvacTabHref("settings/workflow-configuration", mappingId)}
            icon={GitMerge}
          />
          <PmFormFieldsCard form="mvacNew" projectId={mappingId} />
        </MvacNavCardGrid>
      )}
    </MvacPageShell>
  );
}
