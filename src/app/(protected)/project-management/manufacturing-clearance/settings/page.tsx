"use client";

/**
 * Manufacturing Clearance's settings: one card for each setting this module owns. The sidebar has a
 * single Settings entry; the cards are not listed there as well.
 */

import { useSearchParams } from "next/navigation";
import { GitMerge, Settings2 } from "lucide-react";
import { McNavCard, McNavCardGrid, McPageShell } from "@/components/mc/mc-page-shell";
import { pageGate } from "@/components/mc/page-gate";
import { useProjectManagementMcContext } from "@/components/mc/use-mc-host-context";
import { PmFormFieldsCard } from "@/components/project-management/pm-form-fields-card";
import { PmLinkCardSkeleton } from "@/components/project-management/pm-link-card";
import { PageHeader } from "@/components/shared/page-header";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { MC_PERMISSION_RESOURCE } from "@/lib/supply-gates";

export default function ManufacturingClearanceSettingsPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementMcContext(mappingId);
  const { context, projectName } = project;
  const back = useBackNavigation(context.mcHref(), { fallbackLabel: "Back to Manufacturing Clearance" });

  const header = (
    <PageHeader
      title="Manufacturing Clearance settings"
      icon={Settings2}
      breadcrumbs={[
        { label: projectName || "Project" },
        { label: "Manufacturing Clearance", href: context.mcHref() },
      ]}
      backHref={back.href}
      backLabel={back.label}
      onBackClick={back.onClick}
    />
  );

  const gate = pageGate({
    header,
    isAuthLoading,
    allowed: can("View Settings", MC_PERMISSION_RESOURCE),
    permission: "open the manufacturing clearance settings",
    project,
    purpose: "open its manufacturing clearance settings",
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
          description="Whether the register or approval stages decide a clearance, and who approves at each stage"
          href={context.mcHref("settings/workflow-configuration")}
          icon={GitMerge}
        />
        <PmFormFieldsCard form="mcNew" projectId={mappingId} />
      </McNavCardGrid>
    </McPageShell>
  );
}
