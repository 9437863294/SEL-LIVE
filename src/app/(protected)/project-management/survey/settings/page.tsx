"use client";

import { useSearchParams } from "next/navigation";
import { GitMerge, Settings2 } from "lucide-react";
import { useAuthorization } from "@/hooks/useAuthorization";
import { surveyTrail, useProjectManagementSurveyContext } from "@/components/survey/use-survey-host-context";
import {
  SurveyAccessDenied,
  SurveyCardGridLoadingState,
  SurveyNavCard,
  SurveyNavCardGrid,
  SurveyPageShell,
  SurveyProjectNotFound,
} from "@/components/survey/survey-page-shell";
import { PmFormFieldsCard } from "@/components/project-management/pm-form-fields-card";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import { SURVEY_PERMISSION_RESOURCE } from "@/lib/project-management-survey-workflow";

export default function SurveySettingsPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { context, isResolving, notFound, failed, retry, projectName } =
    useProjectManagementSurveyContext(mappingId);
  const { can, isLoading: authLoading } = useAuthorization();
  const canViewPage = !authLoading && can("View Settings", SURVEY_PERMISSION_RESOURCE);

  if (authLoading || isResolving) {
    return <SurveyCardGridLoadingState tiles={1} />;
  }

  if (!canViewPage) {
    return <SurveyAccessDenied title="Survey settings" description="You do not have permission to open the Survey settings. Ask an administrator to give you access." />;
  }

  if (!failed && notFound) {
    return (
      <SurveyProjectNotFound description="Choose a project to open its Survey settings." href="/project-management" />
    );
  }

  return (
    <SurveyPageShell>
      <PageHeader
        title="Survey settings"
        icon={Settings2}
        breadcrumbs={surveyTrail({ context, projectName })}
        backHref={context.surveyHref()}
        backLabel="Back to Survey"
      />

      {failed ? (
        <PmLoadError message="The project could not be read. Check your connection and try again." onRetry={retry} />
      ) : (
        <SurveyNavCardGrid>
          <SurveyNavCard
            title="Approval workflow"
            description="Who approves at each stage, and how long they have"
            href={context.surveyHref("settings/workflow-configuration")}
            icon={GitMerge}
          />
          <PmFormFieldsCard form="surveyRecord" projectId={mappingId} />
        </SurveyNavCardGrid>
      )}
    </SurveyPageShell>
  );
}
