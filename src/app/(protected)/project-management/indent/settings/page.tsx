"use client";

/** Indent settings: one card for each thing the module lets you set up. */

import { useSearchParams } from "next/navigation";
import { GitMerge, Settings2 } from "lucide-react";
import {
  IndentAccessDenied,
  IndentNavCard,
  IndentNavCardGrid,
  IndentProjectNotFound,
} from "@/components/indent/indent-page-shell";
import { useProjectManagementIndentContext } from "@/components/indent/use-indent-host-context";
import { PmFormFieldsCard } from "@/components/project-management/pm-form-fields-card";
import { PmLinkCardSkeleton } from "@/components/project-management/pm-link-card";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmContent, PmShell } from "@/components/project-management/pm-shell";
import { PageHeader } from "@/components/shared/page-header";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { INDENT_PERMISSION_RESOURCE } from "@/lib/project-management-indent-workflow";

export default function IndentSettingsPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { context, isResolving, notFound, failed, retry, projectName } = useProjectManagementIndentContext(mappingId);
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const back = useBackNavigation(context.indentHref(), { fallbackLabel: "Back to Indent" });

  if (!isAuthLoading && !can("View Settings", INDENT_PERMISSION_RESOURCE)) {
    return (
      <IndentAccessDenied title="Indent settings" description="You do not have permission to open the Indent settings. Ask an administrator to give you access." />
    );
  }
  if (notFound && !failed) {
    return <IndentProjectNotFound description="Choose a project to open its Indent settings." href="/project-management" />;
  }

  return (
    <PmShell>
      <PageHeader
        sticky
        title="Indent settings"
        icon={Settings2}
        breadcrumbs={[
          { label: projectName || "Project", href: `/project-management?project=${encodeURIComponent(mappingId)}` },
          { label: "Indent", href: context.indentHref() },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />

      <PmContent>
        {failed ? (
          <PmLoadError message="The project could not be read. Check the internet and try again." onRetry={retry} />
        ) : (
          <IndentNavCardGrid>
            {isAuthLoading || isResolving ? (
              <PmLinkCardSkeleton />
            ) : (
              <>
                <IndentNavCard
                  title="Approval workflow"
                  description="Who approves at each stage, and how long they have"
                  href={context.indentHref("settings/workflow-configuration")}
                  icon={GitMerge}
                />
                <PmFormFieldsCard form="indentNew" projectId={mappingId} />
              </>
            )}
          </IndentNavCardGrid>
        )}
      </PmContent>
    </PmShell>
  );
}
