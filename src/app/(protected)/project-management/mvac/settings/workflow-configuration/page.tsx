"use client";

/**
 * MVAC workflow: the stages a joint acceptance certificate passes before it is signed
 * off.
 *
 * The editor is the one Indent, RFQ, PO, MC, Inspections and Survey already use; this screen
 * supplies the guards, the header, and the copy describing what this particular workflow gates. It
 * writes the same `workflows/{id}.steps` shape, so assignment resolution and TAT/deadline
 * calculation reuse `workflow-utils` unchanged.
 *
 * It edits `pm-mvac-workflow`, not Billing Recon's `mvac-workflow` — see the note in
 * `project-management-mvac-module.ts` for why those two stay apart.
 */

import { useSearchParams } from "next/navigation";
import { GitMerge } from "lucide-react";
import { MvacPageShell } from "@/components/mvac/mvac-page-shell";
import { mvacTrail, useMvacRegister } from "@/components/mvac/mvac-shell";
import {
  SupplyFormSkeleton,
  supplyGate,
  useSupplyProject,
} from "@/components/project-management/supply-document-shared";
import { PageHeader } from "@/components/shared/page-header";
import { WorkflowConfigurationEditor } from "@/components/workflow/workflow-configuration-editor";
import { useAuthorization } from "@/hooks/useAuthorization";
import {
  PM_MVAC_DEFAULT_STEPS,
  PM_MVAC_PERMISSION_RESOURCE,
  PM_MVAC_RECORD_ACTION,
  PM_MVAC_WORKFLOW_ACTIONS,
  PM_MVAC_WORKFLOW_ID,
  mvacTabHref,
} from "@/lib/project-management-mvac-module";
import { WORKFLOW_APPROVE_ACTIONS } from "@/lib/workflow-run-position";

/** Done on the register, whose form has a place for remarks: the stage has no comment to ask for. */
const DONE_ON_REGISTER: readonly string[] = [PM_MVAC_RECORD_ACTION];

export default function MvacWorkflowConfigurationPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, canAppWide, isLoading: isAuthLoading } = useAuthorization();
  const project = useSupplyProject(mappingId);
  const { reload } = useMvacRegister();

  // One workflow serves every project, so changing it needs the right app-wide: a grant on one
  // project would otherwise change the run for all of them.
  const canEditPage = !isAuthLoading && canAppWide("Edit Settings", PM_MVAC_PERMISSION_RESOURCE);
  const gate = supplyGate({
    isAuthLoading,
    canView: can("View Settings", PM_MVAC_PERMISSION_RESOURCE),
    project,
    permission: "open the MVAC settings",
    purpose: "open its MVAC settings",
    skeleton: <SupplyFormSkeleton />,
  });

  return (
    <MvacPageShell>
      <PageHeader
        title="MVAC workflow"
        icon={GitMerge}
        breadcrumbs={mvacTrail(mappingId, project.projectName)}
        backHref={mvacTabHref("settings", mappingId)}
        backLabel="Back to MVAC settings"
      />
      {gate ?? (
        <WorkflowConfigurationEditor
          advancingActions={WORKFLOW_APPROVE_ACTIONS}
          workflowDocId={PM_MVAC_WORKFLOW_ID}
          defaultSteps={PM_MVAC_DEFAULT_STEPS}
          allowedActions={PM_MVAC_WORKFLOW_ACTIONS}
          actionsWithoutComment={DONE_ON_REGISTER}
          canAskForFile
          canEdit={canEditPage}
          activityModule="Project Management"
          activityAction="Update MVAC Workflow"
          projectName={project.projectName}
          subjectNoun="certificate"
          behaviourDescription="A certificate enters at the first stage when it is raised. Each Approve moves it on; approving the last stage completes it. Record Acceptance opens the register, where the accepted and rejected quantity of each item is entered; that needs the MVAC Sign permission as well. Reject takes the certificate out of the stages but does not free the quantity it holds: cancel it in the register for that. With no stages, a certificate is raised and signed off in the register."
          emptyStateDescription="Certificates are raised and signed off in the register. Add a stage to have them checked first."
          // The module read its stages when it was opened: the sidebar and Create MVAC go by those.
          onSaved={() => void reload()}
        />
      )}
    </MvacPageShell>
  );
}
