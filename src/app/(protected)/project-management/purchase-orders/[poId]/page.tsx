"use client";

/**
 * One purchase order's own page: who may see it, in which project, and what to show while it is
 * read or when it cannot be. The order itself is drawn by `PoRecordView`.
 */

import type { ReactNode } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { FileSearch, ShoppingCart } from "lucide-react";
import { useProjectData } from "@/components/indent/use-project-data";
import { loadPoRecord } from "@/components/po/load-po-record";
import { PoPageShell } from "@/components/po/po-page-shell";
import { PoRecordView } from "@/components/po/po-record";
import { PoRecordSkeleton, PoScreen } from "@/components/po/po-screen";
import { poTrail, useProjectManagementPoContext, type PmPoContextState } from "@/components/po/use-po-host-context";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { useBackNavigation, type BackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { todayIso } from "@/lib/iso-date";
import { PO_PERMISSION_RESOURCE } from "@/lib/purchase-orders";

export default function ProjectPurchaseOrderDetailPage() {
  const poId = String(useParams()?.poId ?? "");
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementPoContext(mappingId);
  const back = useBackNavigation(
    mappingId ? project.context.poHref("register") : "/project-management",
    { fallbackLabel: mappingId ? "Back to PO register" : undefined },
  );

  const header = (
    <PageHeader
      title="Purchase order"
      icon={ShoppingCart}
      breadcrumbs={poTrail(project, true)}
      backHref={back.href}
      backLabel={back.label}
      onBackClick={back.onClick}
    />
  );

  return (
    <PoScreen
      header={header}
      isAuthLoading={isAuthLoading}
      allowed={can("View", PO_PERMISSION_RESOURCE)}
      what="view purchase orders"
      project={project}
      skeleton={<PoRecordSkeleton />}
    >
      <Order key={`${mappingId}/${poId}`} poId={poId} header={header} project={project} back={back} />
    </PoScreen>
  );
}

function Order({
  poId,
  header,
  project: { context, projectName },
  back,
}: {
  poId: string;
  header: ReactNode;
  project: PmPoContextState;
  back: BackNavigation;
}) {
  const projectId = context.globalProjectId;
  const { data, error, isReloading, loadedAt, reload } = useProjectData(`${projectId}/${poId}`, async () => ({
    record: await loadPoRecord(projectId, poId),
    today: todayIso(),
  }));

  if (data?.record) {
    return (
      <PoRecordView
        context={context}
        projectName={projectName}
        record={data.record}
        today={data.today}
        error={error}
        isReloading={isReloading}
        loadedAt={loadedAt}
        onReload={reload}
        back={back}
      />
    );
  }
  return (
    <PoPageShell>
      {header}
      {error ? (
        <PmLoadError
          message={`The purchase order could not be loaded. ${error}`}
          onRetry={reload}
          retrying={isReloading}
        />
      ) : data ? (
        <PmStateCard
          icon={FileSearch}
          title="Purchase order not found"
          text="It may have been deleted, or it belongs to another project."
          action={
            <Button asChild>
              <Link href={context.poHref("register")}>Open the register</Link>
            </Button>
          }
        />
      ) : (
        <PoRecordSkeleton />
      )}
    </PoPageShell>
  );
}
