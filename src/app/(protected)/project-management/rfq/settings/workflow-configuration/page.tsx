"use client";

/**
 * RFQ Award Workflow Configuration — the stages an award has to pass before a purchase order is
 * raised.
 *
 * The editor is shared with Survey and Indent (see WorkflowConfigurationEditor); this screen
 * supplies the guards, the header, and the copy describing what this particular workflow gates.
 */

import { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { GitMerge } from "lucide-react";
import { useAuthorization } from "@/hooks/useAuthorization";
import {
  DEFAULT_RFQ_AWARD_STEPS,
  RFQ_AWARD_ACTIONS,
  RFQ_AWARD_WORKFLOW_DOC_ID,
} from "@/lib/project-management-rfq-workflow";
import { useProjectManagementRfqContext } from "@/components/rfq/use-rfq-host-context";
import {
  RFQ_SETTINGS_GRADIENT,
  RfqAccessDenied,
  RfqLoadingState,
  RfqProjectNotFound,
} from "@/components/rfq/rfq-page-shell";
import {
  PmContent,
  PmShell,
} from "@/components/project-management/pm-shell";
import { WorkflowConfigurationEditor } from "@/components/workflow/workflow-configuration-editor";
import { PageHeader } from "@/components/shared/page-header";

export default function RfqAwardWorkflowConfigurationPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { can, canAppWide, isLoading: isAuthLoading } = useAuthorization();
  const { context, isResolving, notFound, projectName } = useProjectManagementRfqContext(mappingId);

  const safeCan = useMemo(
    () => (action: string) => {
      if (isAuthLoading) return false;
      try {
        return can(action, context.permissionResource);
      } catch {
        return false;
      }
    },
    [isAuthLoading, can, context.permissionResource],
  );

  const canViewPage = safeCan("View Settings");
  // One workflow serves every project, so changing it needs the right app-wide: a grant on one
  // project would otherwise change the run for all of them.
  const canEditPage = !isAuthLoading && canAppWide("Edit Settings", context.permissionResource);

  if (isAuthLoading || isResolving) {
    return <RfqLoadingState />;
  }

  if (!canViewPage) {
    return <RfqAccessDenied description="You do not have permission to view these settings." />;
  }

  if (notFound) {
    return (
      <RfqProjectNotFound
        description="This project could not be resolved. Choose a project from Project Management to open its RFQ settings."
        href="/project-management"
      />
    );
  }

  return (
    <PmShell>
      <PageHeader sticky
        title="Award Workflow"
        breadcrumbs={[
          { label: "RFQ", href: context.rfqHref() },
          { label: "Settings", href: context.rfqHref("settings") },
        ]}
        backHref={context.rfqHref("settings")}
        backLabel="Back to RFQ Settings"
      />

      <PmContent>
        <WorkflowConfigurationEditor
        workflowDocId={RFQ_AWARD_WORKFLOW_DOC_ID}
        defaultSteps={DEFAULT_RFQ_AWARD_STEPS}
        allowedActions={RFQ_AWARD_ACTIONS}
        canEdit={canEditPage}
        activityModule={context.activityModule}
        activityAction="Update RFQ Award Workflow"
        projectName={projectName}
        subjectNoun="award"
        behaviourDescription="Confirming awards on an RFQ opens an approval request per vendor, which enters at the first stage. Each Approve moves it on; approving the last stage creates the purchase order. Reject closes the request, and Needs Correction sends the recommendation back to the buyer. With no stages configured, confirming awards creates the purchase order immediately. RFQs raised before this workflow existed always award directly, so nothing mid-negotiation is blocked."
          emptyStateDescription="Confirming awards creates the purchase order immediately. Add a stage to require approval of the vendor and rate first."
        />
      </PmContent>
    </PmShell>
  );
}
