"use client";

/**
 * Indent approval workflow: the stages an indent has to pass before its quantities reserve against
 * the BOQ.
 *
 * The editor itself is shared (see WorkflowConfigurationEditor); this screen supplies the guards,
 * the header, and the words for what this particular workflow decides.
 */

import { useSearchParams } from "next/navigation";
import { GitMerge } from "lucide-react";
import { IndentAccessDenied, IndentProjectNotFound } from "@/components/indent/indent-page-shell";
import { useProjectManagementIndentContext } from "@/components/indent/use-indent-host-context";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmContent, PmShell } from "@/components/project-management/pm-shell";
import { PageHeader } from "@/components/shared/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { WorkflowConfigurationEditor } from "@/components/workflow/workflow-configuration-editor";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import {
  DEFAULT_INDENT_STEPS,
  INDENT_ACTIONS,
  INDENT_PERMISSION_RESOURCE,
  INDENT_WORKFLOW_DOC_ID,
} from "@/lib/project-management-indent-workflow";

export default function IndentWorkflowConfigurationPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, canAppWide, isLoading: isAuthLoading } = useAuthorization();
  const { context, isResolving, notFound, failed, retry, projectName } = useProjectManagementIndentContext(mappingId);
  const back = useBackNavigation(context.indentHref("settings"), { fallbackLabel: "Back to Indent settings" });

  // One workflow serves every project, so changing it needs the right app-wide: a grant on one
  // project would otherwise change the run for all of them.
  const canEdit = !isAuthLoading && canAppWide("Edit Settings", INDENT_PERMISSION_RESOURCE);

  if (!isAuthLoading && !can("View Settings", INDENT_PERMISSION_RESOURCE)) {
    return (
      <IndentAccessDenied title="Indent approval workflow" description="You do not have permission to see how indents are approved. Ask an administrator to give you access." />
    );
  }
  if (notFound && !failed) {
    return <IndentProjectNotFound description="Choose a project to open its Indent settings." href="/project-management" />;
  }

  return (
    <PmShell>
      <PageHeader
        sticky
        title="Indent approval workflow"
        icon={GitMerge}
        breadcrumbs={[
          { label: "Indent", href: context.indentHref() },
          { label: "Settings", href: context.indentHref("settings") },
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
            workflowDocId={INDENT_WORKFLOW_DOC_ID}
            defaultSteps={DEFAULT_INDENT_STEPS}
            allowedActions={INDENT_ACTIONS}
            canEdit={canEdit}
            activityModule={context.activityModule}
            activityAction="Update Indent Workflow"
            projectName={projectName}
            subjectNoun="indent"
            valueName="the indent's total"
            behaviourDescription="The stages are the same for every project. A submitted indent enters at the first one. Approve moves it on, and the last approval reserves its quantities on the BOQ. Reject closes it; Needs Correction returns it to whoever raised it, as a draft. An indent already in approval keeps its place in the order, not its stage: add, move or remove stages when nothing is waiting. Indents from before approvals existed keep their reservation."
            emptyStateDescription="An indent is approved the moment it is submitted. Add a stage to have it checked before it reserves BOQ quantity."
          />
        )}
      </PmContent>
    </PmShell>
  );
}
