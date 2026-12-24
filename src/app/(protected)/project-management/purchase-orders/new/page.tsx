"use client";

/**
 * Raising a purchase order: who may, for which project, and what the order can be made from. The
 * form itself is `PoForm`, which only mounts once all of that has been read.
 */

import type { ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { ShoppingCart } from "lucide-react";
import { useProjectData } from "@/components/indent/use-project-data";
import { loadPoSources } from "@/components/po/load-po-sources";
import { PoForm } from "@/components/po/po-form";
import { PoFormSkeleton, PoScreen } from "@/components/po/po-screen";
import { poTrail, useProjectManagementPoContext, type PmPoContextState } from "@/components/po/use-po-host-context";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmContent, PmShell } from "@/components/project-management/pm-shell";
import { PageHeader } from "@/components/shared/page-header";
import { useBackNavigation, type BackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { PO_PERMISSION_RESOURCE } from "@/lib/purchase-orders";

export default function NewProjectPurchaseOrderPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementPoContext(mappingId);
  const back = useBackNavigation(mappingId ? project.context.poHref() : "/project-management", {
    fallbackLabel: mappingId ? "Back to Purchase Orders" : undefined,
  });

  const header = (
    <PageHeader
      sticky
      title="New purchase order"
      icon={ShoppingCart}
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
      allowed={can("Add", PO_PERMISSION_RESOURCE)}
      what="create purchase orders"
      project={project}
      skeleton={<PoFormSkeleton />}
    >
      {/* Another project is another order. */}
      <NewOrder key={mappingId} header={header} project={project} back={back} />
    </PoScreen>
  );
}

function NewOrder({
  header,
  project: { context, projectName, globalProjectName },
  back,
}: {
  header: ReactNode;
  project: PmPoContextState;
  back: BackNavigation;
}) {
  const { data, error, isReloading, reload } = useProjectData(context.globalProjectId, () =>
    loadPoSources(context.globalProjectId),
  );

  if (data) {
    return (
      <PoForm
        context={context}
        projectName={projectName}
        globalProjectName={globalProjectName}
        sources={data}
        onReload={reload}
        back={back}
      />
    );
  }
  return (
    <PmShell>
      {header}
      <PmContent>
        {error ? (
          <PmLoadError
            message={`The vendors, quotes, indents and BOQ for a new order could not be loaded. ${error}`}
            onRetry={reload}
            retrying={isReloading}
          />
        ) : (
          <PoFormSkeleton />
        )}
      </PmContent>
    </PmShell>
  );
}
