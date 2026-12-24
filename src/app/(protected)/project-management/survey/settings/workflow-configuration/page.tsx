"use client";

/**
 * Survey workflow — the stages a surveyed quantity has to pass before it is written
 * onto its BOQ item.
 *
 * The editor itself is shared with Indent (see WorkflowConfigurationEditor); this screen supplies
 * the guards, the header, and the copy describing what this particular workflow gates. Writes the
 * same `workflows/{id}.steps` shape JMC uses, so assignment resolution, TAT/deadline calculation
 * and escalation all reuse workflow-utils unchanged.
 */

import { useSearchParams } from "next/navigation";
import { GitMerge } from "lucide-react";
import { useAuthorization } from "@/hooks/useAuthorization";
import {
  DEFAULT_SURVEY_STEPS,
  SURVEY_ACTIONS,
  SURVEY_PERMISSION_RESOURCE,
  SURVEY_WORKFLOW_DOC_ID,
} from "@/lib/project-management-survey-workflow";
import { surveyTrail, useProjectManagementSurveyContext } from "@/components/survey/use-survey-host-context";
import {
  SurveyAccessDenied,
  SurveyLoadingState,
  SurveyPageShell,
  SurveyProjectNotFound,
} from "@/components/survey/survey-page-shell";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { WorkflowConfigurationEditor } from "@/components/workflow/workflow-configuration-editor";
import { PageHeader } from "@/components/shared/page-header";

export default function SurveyWorkflowConfigurationPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { can, canAppWide, isLoading: isAuthLoading } = useAuthorization();
  const { context, isResolving, notFound, failed, retry, projectName } =
    useProjectManagementSurveyContext(mappingId);

  const canViewPage = !isAuthLoading && can("View Settings", SURVEY_PERMISSION_RESOURCE);
  // One workflow serves every project, so changing it needs the right app-wide: a grant on one
  // project would otherwise change the run for all of them.
  const canEditPage = !isAuthLoading && canAppWide("Edit Settings", SURVEY_PERMISSION_RESOURCE);

  if (isAuthLoading || isResolving) {
    return <SurveyLoadingState />;
  }

  if (!canViewPage) {
    return <SurveyAccessDenied title="Survey workflow" description="You do not have permission to open the Survey settings. Ask an administrator to give you access." />;
  }

  if (!failed && notFound) {
    return (
      <SurveyProjectNotFound description="Choose a project to open its Survey settings." href="/project-management" />
    );
  }

  return (
    <SurveyPageShell>
      <PageHeader
        title="Survey workflow"
        icon={GitMerge}
        breadcrumbs={surveyTrail({ context, projectName })}
        backHref={context.surveyHref("settings")}
        backLabel="Back to Survey settings"
      />

      {failed ? (
        <PmLoadError message="The project could not be read. Check your connection and try again." onRetry={retry} />
      ) : (
        <WorkflowConfigurationEditor
          workflowDocId={SURVEY_WORKFLOW_DOC_ID}
          defaultSteps={DEFAULT_SURVEY_STEPS}
          allowedActions={SURVEY_ACTIONS}
          canEdit={canEditPage}
          activityModule={context.activityModule}
          activityAction="Update Survey Workflow"
          projectName={projectName}
          subjectNoun="survey"
          behaviourDescription="A recorded survey enters at the first stage. Each Approve moves it on; approving the last stage certifies the quantity and writes it onto the BOQ item. Reject closes the survey, and the item can then be measured again. Needs Correction sends it back to the person who measured it; once they have corrected it and sent it again, it starts at the first stage. With no stages, a recorded quantity goes to the BOQ at once."
          emptyStateDescription="Surveys are applied to the BOQ item as soon as they are recorded. Add a stage to require review first."
        />
      )}
    </SurveyPageShell>
  );
}
