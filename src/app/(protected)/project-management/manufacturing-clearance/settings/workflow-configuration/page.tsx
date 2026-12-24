"use client";

/**
 * How clearances are decided, for every project at once: on the MC register, where whoever holds
 * "Clear" approves them in one step, or through the approval stages set up here.
 *
 * The editor of the stages is shared with the other modules (`WorkflowConfigurationEditor`); this
 * page says who may use it and what these stages decide.
 */

import { useSearchParams } from "next/navigation";
import { GitMerge } from "lucide-react";
import { DecisionRouteCard, useDecisionRoute } from "@/components/mc/decision-route-card";
import { McPageShell } from "@/components/mc/mc-page-shell";
import { WorkflowSkeleton, pageGate } from "@/components/mc/page-gate";
import { useProjectManagementMcContext } from "@/components/mc/use-mc-host-context";
import { PageHeader } from "@/components/shared/page-header";
import { WorkflowConfigurationEditor } from "@/components/workflow/workflow-configuration-editor";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import {
  DEFAULT_MC_CLEARANCE_STEPS,
  MC_APPROVAL_ACTIONS,
  MC_CLEARANCE_WORKFLOW_DOC_ID,
} from "@/lib/project-management-mc-workflow";
import { MC_PERMISSION_RESOURCE } from "@/lib/supply-gates";

export default function McClearanceWorkflowPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, canAppWide, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementMcContext(mappingId);
  const { context, projectName } = project;
  const decision = useDecisionRoute(MC_CLEARANCE_WORKFLOW_DOC_ID, DEFAULT_MC_CLEARANCE_STEPS);
  const back = useBackNavigation(context.mcHref("settings"), {
    fallbackLabel: "Back to Manufacturing Clearance settings",
  });

  const header = (
    <PageHeader
      title="Approval workflow"
      icon={GitMerge}
      breadcrumbs={[
        { label: "Manufacturing Clearance", href: context.mcHref() },
        { label: "Settings", href: context.mcHref("settings") },
      ]}
      backHref={back.href}
      backLabel={back.label}
      onBackClick={back.onClick}
    />
  );

  const gate = pageGate({
    header,
    isAuthLoading,
    allowed: can("View Settings", MC_PERMISSION_RESOURCE),
    permission: "open the manufacturing clearance settings",
    project,
    purpose: "open its manufacturing clearance settings",
    skeleton: <WorkflowSkeleton />,
  });
  if (gate) return gate;

  // One workflow serves every project, so changing it needs the right app-wide: a grant on one
  // project would otherwise change the stages for all of them.
  const canEdit = canAppWide("Edit Settings", MC_PERMISSION_RESOURCE);

  return (
    <McPageShell>
      {header}
      <DecisionRouteCard
        decision={decision}
        canEdit={canEdit}
        activityModule={context.activityModule}
        activityAction="Update MC Clearance Workflow"
        projectName={projectName}
        words={{
          title: "How a clearance is decided",
          one: "clearance",
          many: "clearances",
          register: "Whoever has the Clear right approves it on the MC register, in one step. This is the standard.",
          stages: "It goes through the stages below, one after the other. The last approval clears its quantity.",
          toStages: "a clearance that is submitted goes to the first stage, and nobody can approve it on the MC register",
          toRegister: "a clearance that is submitted is approved on the MC register, by whoever has the Clear right",
        }}
      />
      <WorkflowConfigurationEditor
        workflowDocId={MC_CLEARANCE_WORKFLOW_DOC_ID}
        defaultSteps={DEFAULT_MC_CLEARANCE_STEPS}
        allowedActions={MC_APPROVAL_ACTIONS}
        canEdit={canEdit}
        activityModule={context.activityModule}
        activityAction="Update MC Clearance Workflow"
        projectName={projectName}
        subjectNoun="clearance"
        valueName="the clearance's value, its quantity at the order's rates"
        notice={
          decision.route === "register"
            ? "These stages are not in use: clearances are decided on the MC register. Set them up first, then switch over above."
            : undefined
        }
        behaviourDescription="A clearance that is submitted holds its quantity and goes through these stages, on every project. Each Approve moves it on, and the last one clears the quantity. Reject gives the quantity back. Needs Correction returns the clearance to whoever submitted it; once corrected it starts again at the first stage."
        emptyStateDescription="Without stages every clearance is decided on the MC register, by whoever has the Clear right."
        onSaved={decision.onStagesSaved}
      />
    </McPageShell>
  );
}
