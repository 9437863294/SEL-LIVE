'use client';

/**
 * Project Management's JMC dashboard — the module's landing screen.
 *
 * This file turns the shared register into the dashboard's figures and answers the permission
 * questions; the screen itself is `JmcDashboardView`. Navigation between the JMC screens is the
 * module sidebar's job (`layout.tsx`) and the log lists the certificates, so the dashboard is
 * figures and charts only — no stage link cards, no list of recent certificates (the user,
 * 2026-12-03: "jmc dashboard should show dashboard not just links and cards").
 */

import { useSearchParams } from 'next/navigation';
import { useMemo } from 'react';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { useProjectManagementJmcContext } from '@/components/jmc/use-jmc-host-context';
import { JmcProjectNotFound } from '@/components/jmc/jmc-page-shell';
import { JmcDashboardView } from '@/components/jmc/jmc-hub-view';
import { jmcTabHref, useJmcRegister } from '@/components/jmc/jmc-shell';
import { analyseJmcRegister } from '@/lib/project-management-jmc-dashboard';

export default function JmcDashboardPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get('project') ?? '';
  const { context, isResolving, notFound } = useProjectManagementJmcContext(mappingId);
  const back = useBackNavigation(context.parentHref, { fallbackLabel: 'Back' });
  const { can, isLoading: authIsLoading } = useAuthorization();
  const { projectName, steps, entries, reading, isLoading, loadError } = useJmcRegister();

  const canCreate = useMemo(() => {
    if (authIsLoading) return false;
    try {
      return can('Create JMC Entry', context.permissionResource);
    } catch {
      return false;
    }
  }, [authIsLoading, can, context.permissionResource]);

  /** The charts' readings, from the same register and arithmetic as the log. */
  const analytics = useMemo(
    () => analyseJmcRegister({ entries, steps, now: new Date() }),
    [entries, steps],
  );

  if (!isResolving && notFound) {
    return (
      <JmcProjectNotFound description="This JMC workspace could not be matched to a Project Management project. Pick a project from the Civil workspace and open JMC from there." />
    );
  }

  return (
    <JmcDashboardView
      back={back}
      crumbs={[{ label: 'Project Management', href: context.parentHref }]}
      projectName={projectName}
      description={
        projectName
          ? `Joint Measurement Certificates for ${projectName} — where each one stands, and what has been certified.`
          : 'Joint Measurement Certificates — where each one stands, and what has been certified.'
      }
      reading={reading}
      analytics={analytics}
      create={canCreate && mappingId ? { href: jmcTabHref('entry', mappingId) } : undefined}
      isLoading={isLoading || isResolving || authIsLoading}
      loadError={loadError}
    />
  );
}
