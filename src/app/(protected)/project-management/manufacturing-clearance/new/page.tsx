"use client";

/**
 * A new manufacturing clearance or, with `?draft=`, a draft being finished or one its approval sent
 * back.
 *
 * The form is `components/mc/clearance-form.tsx`. This page works out who may use it, reads the
 * purchase order balances and says so when it cannot.
 */

import { useMemo } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FilePlus2, FileStack } from "lucide-react";
import { ClearanceForm } from "@/components/mc/clearance-form";
import { McPageShell } from "@/components/mc/mc-page-shell";
import { DocumentFormSkeleton, pageGate } from "@/components/mc/page-gate";
import { useProjectManagementMcContext } from "@/components/mc/use-mc-host-context";
import { useMcRegisterData } from "@/components/mc/use-mc-workspace";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { returnOf } from "@/lib/project-management-decision-stages";
import { buildMcRegister } from "@/lib/project-management-mc-register";
import { MC_PERMISSION_RESOURCE } from "@/lib/supply-gates";

export default function NewManufacturingClearancePage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const draftId = searchParams?.get("draft") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementMcContext(mappingId);
  const { context, projectName } = project;

  const canView = can("View", MC_PERMISSION_RESOURCE);
  const load = useMcRegisterData(context, !isAuthLoading && canView, draftId);
  const back = useBackNavigation(context.mcHref("documents"), {
    fallbackLabel: "Back to the MC register",
  });

  const workspace = load.data;
  const draft = useMemo(
    () =>
      workspace && draftId
        ? (buildMcRegister(
            workspace.headers.filter((header) => header.id === draftId),
            workspace.items,
          )[0] ?? null)
        : null,
    [workspace, draftId],
  );

  const header = (
    <PageHeader
      title={draftId ? "Finish a draft clearance" : "New clearance"}
      icon={FilePlus2}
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
    allowed: canView,
    permission: "view manufacturing clearances",
    project,
    purpose: "raise a clearance",
    skeleton: <DocumentFormSkeleton />,
  });
  if (gate) return gate;

  if (!workspace) {
    return (
      <McPageShell>
        {header}
        {load.error ? (
          <PmLoadError message={`The purchase order balances could not be read. ${load.error}`} onRetry={load.reload} />
        ) : (
          <DocumentFormSkeleton />
        )}
      </McPageShell>
    );
  }

  if (draftId && draft?.status !== "Draft") {
    return (
      <McPageShell>
        {header}
        <PmStateCard
          icon={FileStack}
          title={draft ? `${draft.mcNumber} is no longer a draft` : "This draft is no longer there"}
          text={
            draft
              ? "It has already been submitted, so it cannot be changed here. The register shows where it stands."
              : "It may have been finished or deleted by somebody else. Look in the register, or raise a new clearance."
          }
          action={
            <Button asChild>
              <Link href={context.mcHref("documents")}>Open the register</Link>
            </Button>
          }
        />
      </McPageShell>
    );
  }

  return (
    <ClearanceForm
      key={`${context.globalProjectId}/${draftId}`}
      context={context}
      projectName={projectName}
      back={back}
      workspace={workspace}
      loadError={load.error ? `The balances could not be read again. ${load.error}` : null}
      isReloading={load.isReloading}
      onReload={load.reload}
      draft={draft}
      returned={returnOf(workspace.approvals?.requests.find((request) => request.id === draftId))}
      canCreate={can("Add", MC_PERMISSION_RESOURCE)}
    />
  );
}
