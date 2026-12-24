"use client";

/**
 * Purchase order approval workflow: the stages a purchase order has to pass before it is issued.
 *
 * The editor is shared with Survey, Indent and RFQ (see WorkflowConfigurationEditor); this screen
 * supplies the guards, the header, and the words for what this particular workflow decides.
 */

import { useSearchParams } from "next/navigation";
import { GitMerge } from "lucide-react";
import { PoPageShell } from "@/components/po/po-page-shell";
import { PoScreen } from "@/components/po/po-screen";
import { useProjectManagementPoContext } from "@/components/po/use-po-host-context";
import { PageHeader } from "@/components/shared/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { WorkflowConfigurationEditor } from "@/components/workflow/workflow-configuration-editor";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import {
  DEFAULT_PO_ISSUE_STEPS,
  PO_ISSUE_ACTIONS,
  PO_ISSUE_WORKFLOW_DOC_ID,
} from "@/lib/project-management-po-workflow";
import { PO_PERMISSION_RESOURCE } from "@/lib/purchase-orders";

export default function PoIssueWorkflowConfigurationPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, canAppWide, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementPoContext(mappingId);
  const { context, projectName } = project;
  const back = useBackNavigation(mappingId ? context.poHref("settings") : "/project-management", {
    fallbackLabel: mappingId ? "Back to Purchase order settings" : undefined,
  });

  // One workflow serves every project, so changing it needs the right app-wide: a grant on one
  // project would otherwise change the run for all of them.
  const canEdit = !isAuthLoading && canAppWide("Edit Settings", PO_PERMISSION_RESOURCE);

  const header = (
    <PageHeader
      sticky
      title="Issue approval workflow"
      icon={GitMerge}
      breadcrumbs={
        mappingId
          ? [
              { label: "Purchase Orders", href: context.poHref() },
              { label: "Settings", href: context.poHref("settings") },
            ]
          : undefined
      }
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
      what="see how purchase orders are approved"
      project={project}
      skeleton={
        <div className="space-y-4" role="status" aria-label="Loading">
          <Skeleton className="h-24 rounded-2xl" />
          <Skeleton className="h-16 rounded-2xl" />
          <Skeleton className="h-16 rounded-2xl" />
        </div>
      }
    >
      <PoPageShell>
        {header}
        <WorkflowConfigurationEditor
          workflowDocId={PO_ISSUE_WORKFLOW_DOC_ID}
          defaultSteps={DEFAULT_PO_ISSUE_STEPS}
          allowedActions={PO_ISSUE_ACTIONS}
          canEdit={canEdit}
          activityModule={context.activityModule}
          activityAction="Update PO Issue Workflow"
          projectName={projectName}
          subjectNoun="purchase order"
          valueName="the order's total"
          behaviourDescription="The stages are the same for every project. A draft sent for approval enters at the first one. Approve moves it on, and the last approval issues the order: its quantities and value then count as committed. Reject closes the request and leaves the order a draft. Needs Correction sends the request back to the first stage; the order can then be changed and sent again. When stages are added, moved or removed, a request in approval keeps its position, not its stage: change them when nothing is waiting."
          emptyStateDescription="A purchase order is issued as soon as somebody with the Issue permission marks it as issued. Add a stage to have it approved first."
        />
      </PoPageShell>
    </PoScreen>
  );
}
