"use client";

/**
 * Changing a purchase order that is still a draft: who may, and whether this one can be changed at
 * all. The form is the one a new order is written on (`PoForm`).
 */

import { useRef, type ReactNode } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { FileSearch, Lock, ShoppingCart } from "lucide-react";
import { useProjectData } from "@/components/indent/use-project-data";
import { loadPoToEdit, type PoToEdit } from "@/components/po/load-po-sources";
import { PoForm } from "@/components/po/po-form";
import { PoPageShell } from "@/components/po/po-page-shell";
import { PoReviewNotice } from "@/components/po/po-record-overview";
import { PoFormSkeleton, PoScreen } from "@/components/po/po-screen";
import { poTrail, useProjectManagementPoContext, type PmPoContextState } from "@/components/po/use-po-host-context";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { useBackNavigation, type BackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { canEditPo } from "@/lib/project-management-po-record";
import { PO_PERMISSION_RESOURCE } from "@/lib/purchase-orders";

export default function EditProjectPurchaseOrderPage() {
  const poId = String(useParams()?.poId ?? "");
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementPoContext(mappingId);
  const back = useBackNavigation(mappingId ? project.context.poHref(poId) : "/project-management", {
    // Whatever way back the address carries is the order's own.
    followReturnTo: false,
    replace: true,
    fallbackLabel: mappingId ? "Back to the order" : undefined,
  });

  const header = (
    <PageHeader
      sticky
      title="Edit purchase order"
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
      allowed={can("Edit", PO_PERMISSION_RESOURCE)}
      what="change purchase orders"
      project={project}
      skeleton={<PoFormSkeleton />}
    >
      <EditOrder
        key={`${mappingId}/${poId}`}
        poId={poId}
        startAt={searchParams?.get("at") === "terms" ? "terms" : undefined}
        header={header}
        project={project}
        back={back}
      />
    </PoScreen>
  );
}

/** Why an order cannot be changed. */
const closedReason = ({ po, standing }: PoToEdit): string =>
  standing.kind === "waiting"
    ? `It is waiting for approval${standing.request.currentStepName ? ` at ${standing.request.currentStepName}` : ""}. It can be changed again if the reviewer sends it back.`
    : `It is ${po.status.toLowerCase()}. Only a draft can be changed.`;

function EditOrder({
  poId,
  startAt,
  header,
  project: { context, projectName, globalProjectName },
  back,
}: {
  poId: string;
  startAt?: "terms";
  header: ReactNode;
  project: PmPoContextState;
  back: BackNavigation;
}) {
  const projectId = context.globalProjectId;
  /**
   * The order as it was found first. The form stays open on it when the quotes and indents are read
   * again, whatever became of the order meanwhile: saving finds that out, and what was typed stays.
   */
  const first = useRef<PoToEdit | null>(null);
  const { data, error, isReloading, reload } = useProjectData(`${projectId}/${poId}`, async () => {
    const found = await loadPoToEdit(projectId, poId);
    first.current ??= found;
    return { order: first.current && { ...first.current, sources: found?.sources ?? first.current.sources } };
  });

  const order = data?.order;
  if (order && canEditPo(order.standing, order.po)) {
    return (
      <PoForm
        context={context}
        projectName={projectName}
        globalProjectName={globalProjectName}
        sources={order.sources}
        po={order.po}
        notice={<PoReviewNotice standing={order.standing} />}
        startAt={startAt}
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
          message={`The purchase order could not be loaded for changing. ${error}`}
          onRetry={reload}
          retrying={isReloading}
        />
      ) : !data ? (
        <PoFormSkeleton />
      ) : order ? (
        <PmStateCard
          icon={Lock}
          title={`${order.po.poNumber || "This order"} cannot be changed`}
          text={closedReason(order)}
          action={
            <Button asChild>
              <Link href={context.poHref(poId)}>Open the order</Link>
            </Button>
          }
        />
      ) : (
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
      )}
    </PoPageShell>
  );
}
