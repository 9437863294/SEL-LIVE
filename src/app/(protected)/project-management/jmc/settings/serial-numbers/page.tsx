'use client';

/**
 * Project Management's JMC serial numbers, for the one project named by `?project={mappingId}`.
 *
 * Project Management and Subcontractors draw JMC numbers from `projectJmcSerialCollection(project)`
 * (src/lib/billing-recon/register.ts): the counter shared with Billing Recon until the project is
 * separated, the project's own `projectJmcSerialConfigs` after. Before this page existed a
 * separated project's counters could not be edited from anywhere.
 *
 * Scope pairs come from the project register's `boqItems` — the BOQ Project Management's JMC
 * entry screen picks lines from.
 */

import { useCallback, useMemo } from 'react';
import { AlertTriangle, Hash, ShieldCheck } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useAuthorization } from '@/hooks/useAuthorization';
import { jmcTrail, useProjectManagementJmcContext } from '@/components/jmc/use-jmc-host-context';
import { JmcAccessDenied, JmcLoadingState, JmcPageShell, JmcProjectNotFound } from '@/components/jmc/jmc-page-shell';
import { JmcSerialNumberEditor } from '@/components/jmc/jmc-serial-number-editor';
import { PmLoadError } from '@/components/project-management/pm-page-states';
import { PageHeader } from '@/components/shared/page-header';
import { SHARED_PROJECT_REGISTER, isBillingReconSeparated, projectJmcSerialCollection } from '@/lib/billing-recon/register';
import type { Project } from '@/lib/types';

const projectRegisterBoqCollection = () => SHARED_PROJECT_REGISTER.boqItems;

function safeCan(canFn: (action: string, resource: string) => boolean, action: string, resource: string) {
  try {
    return canFn(action, resource);
  } catch {
    return false;
  }
}

function formatSeparatedOn(value: string | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** Whose numbers these are: a series here may also be the one Billing Recon numbers from. */
function SerialCounterNotice({ project }: { project: Project | undefined }) {
  if (!project) return null;
  if (isBillingReconSeparated(project)) {
    const on = formatSeparatedOn(project.billingReconSeparation?.separatedAt);
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <p className="font-medium">This project has its own JMC numbers</p>
          <p className="mt-0.5">
            Billing Recon was separated from this project{on ? ` on ${on}` : ''}. These series number only the JMCs of
            Project Management and Subcontractors; Billing Recon keeps its own.
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-medium">These numbers are shared with Billing Recon</p>
        <p className="mt-0.5">
          Changing a series here also changes the next number Billing Recon gives for the same scope. To give this project
          its own numbers, separate it in Billing Recon › Settings › Data Separation.
        </p>
      </div>
    </div>
  );
}

export default function JmcSerialNumbersPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get('project') ?? '';
  const { context, isResolving, notFound, failed, retry, projectName } = useProjectManagementJmcContext(mappingId);
  const { can, isLoading: authLoading } = useAuthorization();

  const canEdit = useMemo(
    () => !authLoading && safeCan(can, 'Edit Serial Nos', context.permissionResource),
    [authLoading, can, context.permissionResource],
  );
  const canView = useMemo(
    () => !authLoading && (canEdit || safeCan(can, 'View Settings', context.permissionResource)),
    [authLoading, can, canEdit, context.permissionResource],
  );

  const { globalProjectId } = context;
  const projectFilter = useCallback(
    (project: Project) => Boolean(globalProjectId) && project.id === globalProjectId,
    [globalProjectId],
  );
  const notice = useCallback(
    (projects: Project[]) => <SerialCounterNotice project={projects[0]} />,
    [],
  );

  if (authLoading || isResolving) {
    return <JmcLoadingState />;
  }

  if (!canView) {
    return (
      <JmcAccessDenied title="JMC serial numbers" description="You do not have permission to see the JMC serial numbers. Ask an administrator to give you access." />
    );
  }

  const header = {
    title: 'JMC serial numbers',
    icon: Hash,
    breadcrumbs: jmcTrail({ context, projectName }),
    backHref: context.jmcHref('settings'),
    backLabel: 'Back to JMC settings',
  };

  if (failed) {
    return (
      <JmcPageShell>
        <PageHeader {...header} />
        <PmLoadError message="The project could not be read. Check your connection and try again." onRetry={retry} />
      </JmcPageShell>
    );
  }

  if (notFound || !globalProjectId) {
    return <JmcProjectNotFound description="Choose a project to see its JMC serial numbers." href="/project-management" />;
  }

  return (
    <JmcPageShell>
      <JmcSerialNumberEditor
        {...header}
        serialCollection={projectJmcSerialCollection}
        boqCollection={projectRegisterBoqCollection}
        projectFilter={projectFilter}
        activityModule={context.activityModule}
        canEdit={canEdit}
        notice={notice}
        emptyText="This project is no longer in the project list, so it has no number series."
      />
    </JmcPageShell>
  );
}
