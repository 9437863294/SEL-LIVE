"use client";

/**
 * A new inspection call; with `?draft=`, a draft being finished; with `?rework=`, a new call for what
 * an earlier one rejected.
 *
 * The form is `components/inspection/call-form.tsx`. This page works out who may use it, reads the
 * cleared balances and says so when it cannot.
 */

import { useMemo } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ClipboardList, FilePlus2 } from "lucide-react";
import { InspectionCallForm } from "@/components/inspection/call-form";
import { InspectionPageShell } from "@/components/inspection/inspection-page-shell";
import { useProjectManagementInspectionContext } from "@/components/inspection/use-inspection-host-context";
import { useInspectionWorkspace } from "@/components/inspection/use-inspection-workspace";
import { DocumentFormSkeleton, pageGate } from "@/components/mc/page-gate";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { buildCallRegister } from "@/lib/project-management-inspection-register";
import { INSPECTION_PERMISSION_RESOURCE, MC_PERMISSION_RESOURCE } from "@/lib/supply-gates";

export default function NewInspectionCallPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const draftId = searchParams?.get("draft") ?? "";
  const reworkId = draftId ? "" : (searchParams?.get("rework") ?? "");
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementInspectionContext(mappingId);
  const { context, projectName } = project;

  const canView = can("View", INSPECTION_PERMISSION_RESOURCE);
  const load = useInspectionWorkspace(context, !isAuthLoading && canView, draftId);
  const back = useBackNavigation(context.inspectionHref("calls"), {
    fallbackLabel: "Back to the inspection register",
  });

  const workspace = load.data;
  const draft = useMemo(
    () =>
      workspace && draftId
        ? (buildCallRegister(
            workspace.calls.filter((call) => call.id === draftId),
            workspace.items,
          )[0] ?? null)
        : null,
    [workspace, draftId],
  );
  const rejectedOn = useMemo(
    () =>
      workspace && reworkId
        ? (buildCallRegister(workspace.calls, workspace.items, { ledgers: workspace.ledgers }).find(
            (record) => record.id === reworkId,
          ) ?? null)
        : null,
    [workspace, reworkId],
  );

  const header = (
    <PageHeader
      title={draftId ? "Finish a draft call" : "New inspection call"}
      icon={FilePlus2}
      breadcrumbs={[
        { label: projectName || "Project" },
        { label: "Inspections", href: context.inspectionHref() },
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
    permission: "view inspections",
    project,
    purpose: "raise an inspection call",
    skeleton: <DocumentFormSkeleton />,
  });
  if (gate) return gate;

  if (!workspace) {
    return (
      <InspectionPageShell>
        {header}
        {load.error ? (
          <PmLoadError message={`The cleared quantities could not be read. ${load.error}`} onRetry={load.reload} />
        ) : (
          <DocumentFormSkeleton />
        )}
      </InspectionPageShell>
    );
  }

  if (draftId && draft?.status !== "Draft") {
    return (
      <InspectionPageShell>
        {header}
        <PmStateCard
          icon={ClipboardList}
          title={draft ? `${draft.callNumber} is no longer a draft` : "This draft is no longer there"}
          text={
            draft
              ? "It has already been raised, so it cannot be changed here. The register shows where it stands."
              : "It may have been finished or deleted by somebody else. Look in the register, or raise a new call."
          }
          action={
            <Button asChild>
              <Link href={context.inspectionHref("calls")}>Open the register</Link>
            </Button>
          }
        />
      </InspectionPageShell>
    );
  }

  return (
    <InspectionCallForm
      key={`${context.globalProjectId}/${draftId}/${reworkId}`}
      context={context}
      projectName={projectName}
      back={back}
      workspace={workspace}
      loadError={load.error ? `The balances could not be read again. ${load.error}` : null}
      isReloading={load.isReloading}
      onReload={load.reload}
      draft={draft}
      rejectedOn={rejectedOn}
      canRequest={can("Request", INSPECTION_PERMISSION_RESOURCE)}
      clearanceHref={
        can("View", MC_PERMISSION_RESOURCE)
          ? `/project-management/manufacturing-clearance/new?project=${encodeURIComponent(mappingId)}`
          : ""
      }
    />
  );
}
