"use client";

/** RFQ settings: one card for each thing the module lets you set up. */

import { useSearchParams } from "next/navigation";
import { GitMerge, Settings2 } from "lucide-react";
import { PmFormFieldsCard } from "@/components/project-management/pm-form-fields-card";
import { PmLinkCardSkeleton } from "@/components/project-management/pm-link-card";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmContent, PmShell } from "@/components/project-management/pm-shell";
import {
  RfqAccessDenied,
  RfqNavCard,
  RfqNavCardGrid,
  RfqProjectNotFound,
} from "@/components/rfq/rfq-page-shell";
import { useProjectManagementRfqContext } from "@/components/rfq/use-rfq-host-context";
import { PageHeader } from "@/components/shared/page-header";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { RFQ_PERMISSION_RESOURCE } from "@/lib/project-management-rfq-workflow";

export default function RfqSettingsPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { context, isResolving, notFound, failed, retry, projectName } = useProjectManagementRfqContext(mappingId);
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const back = useBackNavigation(context.rfqHref(), { fallbackLabel: "Back to RFQ" });

  if (!isAuthLoading && !can("View Settings", RFQ_PERMISSION_RESOURCE)) {
    return (
      <RfqAccessDenied title="RFQ settings" description="You do not have permission to open the RFQ settings. Ask an administrator to give you access." />
    );
  }
  if (notFound && !failed) {
    return <RfqProjectNotFound description="Choose a project to open its RFQ settings." href="/project-management" />;
  }

  return (
    <PmShell>
      <PageHeader
        sticky
        title="RFQ settings"
        icon={Settings2}
        breadcrumbs={[
          { label: projectName || "Project", href: `/project-management?project=${encodeURIComponent(mappingId)}` },
          { label: "RFQ", href: context.rfqHref() },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />

      <PmContent>
        {failed ? (
          <PmLoadError message="The project could not be read. Check the internet and try again." onRetry={retry} />
        ) : (
          <RfqNavCardGrid>
            {isAuthLoading || isResolving ? (
              <PmLinkCardSkeleton />
            ) : (
              <>
                <RfqNavCard
                  title="Approval workflow"
                  description="Who approves at each stage, and how long they have"
                  href={context.rfqHref("settings/workflow-configuration")}
                  icon={GitMerge}
                />
                <PmFormFieldsCard form="rfqNew" projectId={mappingId} />
              </>
            )}
          </RfqNavCardGrid>
        )}
      </PmContent>
    </PmShell>
  );
}
