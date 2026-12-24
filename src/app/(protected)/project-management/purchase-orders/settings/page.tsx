"use client";

/** Purchase order settings: one card for each thing the module lets you set up. */

import { useSearchParams } from "next/navigation";
import { GitMerge, Settings2 } from "lucide-react";
import { PoNavCard, PoNavCardGrid, PoPageShell } from "@/components/po/po-page-shell";
import { PoScreen } from "@/components/po/po-screen";
import { poTrail, useProjectManagementPoContext } from "@/components/po/use-po-host-context";
import { PmFormFieldsCard } from "@/components/project-management/pm-form-fields-card";
import { PmLinkCardSkeleton } from "@/components/project-management/pm-link-card";
import { PageHeader } from "@/components/shared/page-header";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { PO_PERMISSION_RESOURCE } from "@/lib/purchase-orders";

export default function PurchaseOrderSettingsPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementPoContext(mappingId);
  const { context } = project;
  const back = useBackNavigation(mappingId ? context.poHref() : "/project-management", {
    fallbackLabel: mappingId ? "Back to Purchase Orders" : undefined,
  });

  const header = (
    <PageHeader
      sticky
      title="Purchase order settings"
      icon={Settings2}
      breadcrumbs={poTrail(project)}
      backHref={back.href}
      backLabel={back.label}
      onBackClick={back.onClick}
    />
  );

  return (
    <PoScreen
      header={header}
      isAuthLoading={isAuthLoading}
      allowed={can("View Settings", PO_PERMISSION_RESOURCE)}
      what="open the purchase order settings"
      project={project}
      skeleton={
        <div role="status" aria-label="Loading">
          <PoNavCardGrid>
            <PmLinkCardSkeleton />
            <PmLinkCardSkeleton />
          </PoNavCardGrid>
        </div>
      }
    >
      <PoPageShell>
        {header}
        <PoNavCardGrid>
          <PoNavCard
            title="Approval workflow"
            description="Who approves at each stage, and how long they have"
            href={context.poHref("settings/workflow-configuration")}
            icon={GitMerge}
          />
          <PmFormFieldsCard form="poNew" projectId={mappingId} />
        </PoNavCardGrid>
      </PoPageShell>
    </PoScreen>
  );
}
