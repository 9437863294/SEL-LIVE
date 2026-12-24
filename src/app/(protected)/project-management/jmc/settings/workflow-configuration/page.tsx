"use client";

/** JMC workflow: the page around the editor of the stages, with who may open it and who may change it. */

import { useSearchParams } from "next/navigation";
import { GitMerge } from "lucide-react";
import {
  JmcAccessDenied,
  JmcLoadingState,
  JmcPageShell,
  JmcProjectNotFound,
} from "@/components/jmc/jmc-page-shell";
import { useJmcRegister } from "@/components/jmc/jmc-shell";
import { JmcWorkflowEditor } from "@/components/jmc/jmc-workflow-editor";
import { jmcTrail, useProjectManagementJmcContext } from "@/components/jmc/use-jmc-host-context";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import { useAuthorization } from "@/hooks/useAuthorization";

export default function JmcWorkflowConfigurationPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, canAppWide, isLoading: isAuthLoading } = useAuthorization();
  const { context, isResolving, notFound, failed, retry, projectName } = useProjectManagementJmcContext(mappingId);
  const { reload } = useJmcRegister();

  if (isAuthLoading || isResolving) {
    return <JmcLoadingState />;
  }

  if (!can("View Settings", context.permissionResource)) {
    return (
      <JmcAccessDenied title="JMC workflow" description="You do not have permission to view the JMC workflow. Ask an administrator to give you access." />
    );
  }

  if (!failed && notFound) {
    return <JmcProjectNotFound description="Choose a project from Civil to open its JMC workflow." />;
  }

  return (
    <JmcPageShell>
      <PageHeader
        title="JMC workflow"
        icon={GitMerge}
        breadcrumbs={jmcTrail({ context, projectName })}
        backHref={context.jmcHref("settings")}
        backLabel="Back to JMC settings"
      />
      {failed ? (
        <PmLoadError message="The project could not be read. Check your connection and try again." onRetry={retry} />
      ) : (
        <JmcWorkflowEditor
          openProject={{ id: context.globalProjectId, name: projectName }}
          // One workflow serves every project, so changing it needs the right app-wide: a grant on one
          // project would otherwise change the stages for all of them.
          canEdit={canAppWide("Edit Settings", context.permissionResource)}
          activityModule={context.activityModule}
          // The sidebar's stages and every desk read the workflow from the shared register.
          onSaved={() => void reload()}
        />
      )}
    </JmcPageShell>
  );
}
