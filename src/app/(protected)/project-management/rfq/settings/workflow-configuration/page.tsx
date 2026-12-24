"use client";

/**
 * Award approval workflow: the stages an award has to pass before its purchase order is made.
 *
 * The editor is shared (see WorkflowConfigurationEditor); this screen supplies the guards, the
 * header, and the words for what this particular workflow decides.
 */

import { useSearchParams } from "next/navigation";
import { GitMerge } from "lucide-react";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmContent, PmShell } from "@/components/project-management/pm-shell";
import { RfqAccessDenied, RfqProjectNotFound } from "@/components/rfq/rfq-page-shell";
import { useProjectManagementRfqContext } from "@/components/rfq/use-rfq-host-context";
import { PageHeader } from "@/components/shared/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { WorkflowConfigurationEditor } from "@/components/workflow/workflow-configuration-editor";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import {
  DEFAULT_RFQ_AWARD_STEPS,
  RFQ_AWARD_ACTIONS,
  RFQ_AWARD_WORKFLOW_DOC_ID,
  RFQ_PERMISSION_RESOURCE,
} from "@/lib/project-management-rfq-workflow";

export default function RfqAwardWorkflowConfigurationPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, canAppWide, isLoading: isAuthLoading } = useAuthorization();
  const { context, isResolving, notFound, failed, retry, projectName } = useProjectManagementRfqContext(mappingId);
  const back = useBackNavigation(context.rfqHref("settings"), { fallbackLabel: "Back to RFQ settings" });

  // One workflow serves every project, so changing it needs the right app-wide: a grant on one
  // project would otherwise change the run for all of them.
  const canEdit = !isAuthLoading && canAppWide("Edit Settings", RFQ_PERMISSION_RESOURCE);

  if (!isAuthLoading && !can("View Settings", RFQ_PERMISSION_RESOURCE)) {
    return (
      <RfqAccessDenied title="Award approval workflow" description="You do not have permission to see how awards are approved. Ask an administrator to give you access." />
    );
  }
  if (notFound && !failed) {
    return <RfqProjectNotFound description="Choose a project to open its RFQ settings." href="/project-management" />;
  }

  return (
    <PmShell>
      <PageHeader
        sticky
        title="Award approval workflow"
        icon={GitMerge}
        breadcrumbs={[
          { label: "RFQ", href: context.rfqHref() },
          { label: "Settings", href: context.rfqHref("settings") },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />

      <PmContent className="space-y-4">
        {failed ? (
          <PmLoadError message="The project could not be read. Check the internet and try again." onRetry={retry} />
        ) : isAuthLoading || isResolving ? (
          <>
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-16 rounded-2xl" />
            <Skeleton className="h-16 rounded-2xl" />
          </>
        ) : (
          <WorkflowConfigurationEditor
            workflowDocId={RFQ_AWARD_WORKFLOW_DOC_ID}
            defaultSteps={DEFAULT_RFQ_AWARD_STEPS}
            allowedActions={RFQ_AWARD_ACTIONS}
            canEdit={canEdit}
            activityModule={context.activityModule}
            activityAction="Update RFQ Award Workflow"
            projectName={projectName}
            subjectNoun="award"
            valueName="the award's total, vendor by vendor"
            behaviourDescription="The stages are the same for every project. Awarding an RFQ sends one request for each vendor to the first stage. Approve moves it on, and the last approval makes a draft purchase order. Reject closes it; Needs Correction sends it back to the buyer, who makes a new request. A request already in approval keeps its place in the order, not its stage: add, move or remove stages when nothing is waiting. RFQs from before approvals existed are awarded without them."
            emptyStateDescription="Awarding an RFQ makes its purchase order at once. Add a stage to have the vendor and the rate checked first."
          />
        )}
      </PmContent>
    </PmShell>
  );
}
