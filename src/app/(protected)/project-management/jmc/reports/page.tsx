'use client';
export const dynamic = 'force-dynamic';

/**
 * JMC's reports hub.
 */

import { BarChart3, BarChart4 } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useAuthorization } from '@/hooks/useAuthorization';
import { jmcTrail, useProjectManagementJmcContext } from '@/components/jmc/use-jmc-host-context';
import {
  JmcAccessDenied,
  JmcCardGridLoadingState,
  JmcNavCard,
  JmcNavCardGrid,
  JmcPageShell,
  JmcProjectNotFound,
} from '@/components/jmc/jmc-page-shell';
import { PmLoadError } from '@/components/project-management/pm-page-states';
import { PageHeader } from '@/components/shared/page-header';

export default function JmcReportsPage() {
  const { can, isLoading } = useAuthorization();
  const mappingId = useSearchParams()?.get('project') ?? '';
  const { context, isResolving, notFound, failed, retry, projectName } = useProjectManagementJmcContext(mappingId);

  if (isLoading || isResolving) {
    return <JmcCardGridLoadingState tiles={1} />;
  }

  if (!can('View Reports', context.permissionResource)) {
    return (
      <JmcAccessDenied title="JMC reports" description="You do not have permission to see JMC reports. Ask an administrator to give you access." />
    );
  }

  if (!failed && notFound) {
    return <JmcProjectNotFound description="Choose a project to see its JMC reports." href="/project-management" />;
  }

  return (
    <JmcPageShell>
      <PageHeader
        title="JMC reports"
        icon={BarChart3}
        breadcrumbs={jmcTrail({ context, projectName })}
        backHref={context.jmcHref()}
        backLabel="Back to JMC"
      />
      {failed ? (
        <PmLoadError message="The project could not be read. Check your connection and try again." onRetry={retry} />
      ) : (
        <JmcNavCardGrid>
          <JmcNavCard
            title="JMC summary"
            description="JMCs by stage, person and BOQ item"
            href={context.jmcHref('reports/jmc-summary')}
            icon={BarChart4}
          />
        </JmcNavCardGrid>
      )}
    </JmcPageShell>
  );
}
