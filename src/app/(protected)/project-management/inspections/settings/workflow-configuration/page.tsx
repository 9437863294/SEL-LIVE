"use client";

/**
 * What becomes of an inspection result, for every project at once: it counts as soon as it is
 * recorded on the register, or it goes through the approval stages set up here first.
 *
 * The editor of the stages is shared with the other modules (`WorkflowConfigurationEditor`); this
 * page says who may use it and what these stages decide.
 */

import { useSearchParams } from "next/navigation";
import { GitMerge } from "lucide-react";
import { useProjectManagementInspectionContext } from "@/components/inspection/use-inspection-host-context";
import { DecisionRouteCard, useDecisionRoute } from "@/components/mc/decision-route-card";
import { McPageShell } from "@/components/mc/mc-page-shell";
import { WorkflowSkeleton, pageGate } from "@/components/mc/page-gate";
import { PageHeader } from "@/components/shared/page-header";
import { WorkflowConfigurationEditor } from "@/components/workflow/workflow-configuration-editor";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import {
  DEFAULT_INSPECTION_RESULT_STEPS,
  INSPECTION_APPROVAL_ACTIONS,
  INSPECTION_RESULT_WORKFLOW_DOC_ID,
} from "@/lib/project-management-inspection-workflow";
import { INSPECTION_PERMISSION_RESOURCE } from "@/lib/supply-gates";

export default function InspectionResultWorkflowPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, canAppWide, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementInspectionContext(mappingId);
  const { context, projectName } = project;
  const decision = useDecisionRoute(INSPECTION_RESULT_WORKFLOW_DOC_ID, DEFAULT_INSPECTION_RESULT_STEPS);
  const back = useBackNavigation(context.inspectionHref("settings"), {
    fallbackLabel: "Back to Inspection settings",
  });

  const header = (
    <PageHeader
      title="Approval workflow"
      icon={GitMerge}
      breadcrumbs={[
        { label: "Inspections", href: context.inspectionHref() },
        { label: "Settings", href: context.inspectionHref("settings") },
      ]}
      backHref={back.href}
      backLabel={back.label}
      onBackClick={back.onClick}
    />
  );

  const gate = pageGate({
    header,
    isAuthLoading,
    allowed: can("View Settings", INSPECTION_PERMISSION_RESOURCE),
    permission: "open the inspection settings",
    project,
    purpose: "open its inspection settings",
    skeleton: <WorkflowSkeleton />,
  });
  if (gate) return gate;

  // One workflow serves every project, so changing it needs the right app-wide: a grant on one
  // project would otherwise change the stages for all of them.
  const canEdit = canAppWide("Edit Settings", INSPECTION_PERMISSION_RESOURCE);

  return (
    <McPageShell>
      {header}
      <DecisionRouteCard
        decision={decision}
        canEdit={canEdit}
        activityModule={context.activityModule}
        activityAction="Update Inspection Result Workflow"
        projectName={projectName}
        words={{
          title: "How an inspection result is decided",
          one: "result",
          many: "results",
          register:
            "It counts as soon as somebody with the Record Result right records it on the inspection register. This is the standard.",
          stages:
            "A result that accepts something goes through the stages below, one after the other, and counts once the last has approved it. One that accepts nothing is recorded at once.",
          toStages:
            "a result that accepts something goes to the first stage when it is recorded, and counts only once the last stage has approved it",
          toRegister: "a result counts as soon as it is recorded on the inspection register",
        }}
      />
      <WorkflowConfigurationEditor
        workflowDocId={INSPECTION_RESULT_WORKFLOW_DOC_ID}
        defaultSteps={DEFAULT_INSPECTION_RESULT_STEPS}
        allowedActions={INSPECTION_APPROVAL_ACTIONS}
        canEdit={canEdit}
        activityModule={context.activityModule}
        activityAction="Update Inspection Result Workflow"
        projectName={projectName}
        subjectNoun="result"
        valueName="the result's value, the accepted quantity at the order's rates"
        notice={
          decision.route === "register"
            ? "These stages are not in use: a result counts as soon as it is recorded. Set them up first, then switch over above."
            : undefined
        }
        behaviourDescription="A result that accepts something goes through these stages, on every project, while the quantity stays under inspection. Each Approve moves it on, and the last one records it. Reject refuses the result without recording a failure, so the lines wait for a new one. Needs Correction returns it to whoever recorded it; once corrected it starts again at the first stage."
        emptyStateDescription="Without stages a result counts as soon as it is recorded on the inspection register."
        onSaved={decision.onStagesSaved}
      />
    </McPageShell>
  );
}
