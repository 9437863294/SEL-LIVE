"use client";
export const dynamic = "force-dynamic";

/**
 * JMC summary: this page answers the permission questions and hands over the shared register; the
 * report is `JmcSummaryView`.
 */

import { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { BarChart3 } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  JmcAccessDenied,
  JmcLoadingState,
  JmcPageShell,
  JmcProjectNotFound,
} from "@/components/jmc/jmc-page-shell";
import { useJmcRegister } from "@/components/jmc/jmc-shell";
import { JmcSummaryView } from "@/components/jmc/jmc-summary-view";
import { jmcTrail, useProjectManagementJmcContext } from "@/components/jmc/use-jmc-host-context";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import { useAuthorization } from "@/hooks/useAuthorization";
import { jmcRecords } from "@/lib/project-management-jmc-register";

export default function JmcSummaryPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { users } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { context, isResolving, notFound, failed, retry, projectName } =
    useProjectManagementJmcContext(mappingId);
  const register = useJmcRegister();
  const { entries, steps } = register;
  const records = useMemo(() => jmcRecords(entries, steps), [entries, steps]);

  if (isAuthLoading || isResolving || register.isLoading) return <JmcLoadingState blocks={2} />;

  if (!can("View Reports", context.permissionResource)) {
    return (
      <JmcAccessDenied title="JMC summary" description="You do not have permission to view JMC reports. Ask an administrator to give you access." />
    );
  }

  if (!failed && notFound) {
    return <JmcProjectNotFound description="Choose a project to see its JMC summary." href="/project-management" />;
  }

  return (
    <JmcPageShell>
      <PageHeader
        title="JMC summary"
        icon={BarChart3}
        breadcrumbs={jmcTrail({ context, projectName })}
        backHref={context.jmcHref("reports")}
        backLabel="Back to JMC reports"
      />

      {failed ? (
        <PmLoadError message="The project could not be read. Check your connection and try again." onRetry={retry} />
      ) : null}
      {register.loadError ? (
        <PmLoadError
          message={register.loadError}
          onRetry={() => void register.reload()}
          retrying={register.isRefreshing}
        />
      ) : null}

      {register.isReady ? (
        <JmcSummaryView records={records} steps={steps} people={users} projectName={projectName} />
      ) : null}
    </JmcPageShell>
  );
}
