"use client";
export const dynamic = "force-dynamic";

/**
 * MVAC's reports hub.
 */

import { useSearchParams } from "next/navigation";
import { BarChart3, BarChart4 } from "lucide-react";
import { MvacNavCard, MvacNavCardGrid, MvacPageShell } from "@/components/mvac/mvac-page-shell";
import { mvacTrail } from "@/components/mvac/mvac-shell";
import { PmLinkCardSkeleton } from "@/components/project-management/pm-link-card";
import { supplyGate, useSupplyProject } from "@/components/project-management/supply-document-shared";
import { PageHeader } from "@/components/shared/page-header";
import { useAuthorization } from "@/hooks/useAuthorization";
import { PM_MVAC_PERMISSION_RESOURCE, mvacTabHref } from "@/lib/project-management-mvac-module";

export default function MvacReportsPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const project = useSupplyProject(mappingId);
  const { can, isLoading: isAuthLoading } = useAuthorization();

  const gate = supplyGate({
    isAuthLoading,
    canView: can("View Reports", PM_MVAC_PERMISSION_RESOURCE),
    project,
    permission: "see MVAC reports",
    purpose: "see its MVAC reports",
    skeleton: (
      <MvacNavCardGrid>
        <PmLinkCardSkeleton />
      </MvacNavCardGrid>
    ),
  });

  return (
    <MvacPageShell>
      <PageHeader
        title="MVAC reports"
        icon={BarChart3}
        breadcrumbs={mvacTrail(mappingId, project.projectName)}
        backHref={mvacTabHref("", mappingId)}
        backLabel="Back to MVAC"
      />
      {gate ?? (
        <MvacNavCardGrid>
          <MvacNavCard
            title="MVAC summary"
            description="Certificates by stage, vendor and period"
            href={mvacTabHref("reports/mvac-summary", mappingId)}
            icon={BarChart4}
          />
        </MvacNavCardGrid>
      )}
    </MvacPageShell>
  );
}
