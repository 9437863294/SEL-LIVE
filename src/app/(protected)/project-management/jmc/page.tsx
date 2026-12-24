"use client";

/**
 * Project Management's JMC dashboard, the module's landing screen.
 *
 * This file answers the permission questions and turns the shared register into figures; the screen is
 * `JmcDashboardView`. Moving between the JMC screens is the module sidebar's job.
 */

import { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/components/auth/AuthProvider";
import { JmcDashboardView } from "@/components/jmc/jmc-hub-view";
import { JmcAccessDenied, JmcProjectNotFound } from "@/components/jmc/jmc-page-shell";
import { jmcTabHref, useJmcRegister } from "@/components/jmc/jmc-shell";
import { useProjectManagementJmcContext } from "@/components/jmc/use-jmc-host-context";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { analyseJmcRegister } from "@/lib/project-management-jmc-dashboard";
import { isJmcLeftUncertified, jmcRecords } from "@/lib/project-management-jmc-register";

export default function JmcDashboardPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { context, isResolving, notFound, failed, retry } = useProjectManagementJmcContext(mappingId);
  const back = useBackNavigation(context.parentHref, { fallbackLabel: "Back to Civil" });
  const { users } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const register = useJmcRegister();
  const { entries, steps } = register;

  const may = (action: string) => !isAuthLoading && can(action, context.permissionResource);

  const analytics = useMemo(
    () => analyseJmcRegister({ entries, steps, now: new Date(), people: users }),
    [entries, steps, users],
  );
  const uncertified = useMemo(
    () => jmcRecords(entries, steps).filter(isJmcLeftUncertified).length,
    [entries, steps],
  );

  const isWorkingItOut = isAuthLoading || isResolving;
  if (!isWorkingItOut && !may("View")) {
    return (
      <JmcAccessDenied title="JMC" description="You do not have permission to view JMC. Ask an administrator to give you access." />
    );
  }
  if (!isWorkingItOut && !failed && notFound) {
    return <JmcProjectNotFound description="Choose a project to see its JMCs." href="/project-management" />;
  }

  return (
    <JmcDashboardView
      back={back}
      create={may("Create JMC Entry") && !notFound ? { href: context.jmcHref("entry") } : undefined}
      logHref={
        may("View Log") ? (where) => `${jmcTabHref("log", mappingId)}&where=${encodeURIComponent(where)}` : undefined
      }
      months={register.reading.months}
      analytics={analytics}
      uncertified={uncertified}
      isReady={register.isReady}
      isLoading={isWorkingItOut || register.isLoading}
      notice={
        failed ? (
          <PmLoadError
            message="The project could not be read. Check your connection and try again."
            onRetry={retry}
          />
        ) : register.loadError ? (
          <PmLoadError
            message={register.loadError}
            onRetry={() => void register.reload()}
            retrying={register.isRefreshing}
          />
        ) : null
      }
    />
  );
}
