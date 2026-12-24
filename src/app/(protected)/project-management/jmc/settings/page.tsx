'use client';

/**
 * JMC's settings hub.
 *
 * One card per setting this module owns, and the module keeps one Settings entry in its sidebar;
 * the cards here are not listed there as well.
 */

import { GitMerge, Hash, Settings2 } from 'lucide-react';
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

/** `href` is relative to JMC's own path. Everything here opens with `View Settings`. */
const SETTINGS = [
  {
    icon: GitMerge,
    title: 'Approval workflow',
    description: 'Who approves at each stage, and how long they have',
    href: 'settings/workflow-configuration',
  },
  {
    icon: Hash,
    title: 'Serial numbers',
    description: 'The prefix of a JMC number, and the next one',
    href: 'settings/serial-numbers',
  },
];

export default function JmcSettingsPage() {
  const mappingId = useSearchParams()?.get('project') ?? '';
  const { context, isResolving, notFound, failed, retry, projectName } = useProjectManagementJmcContext(mappingId);
  const { can, isLoading: authLoading } = useAuthorization();

  if (authLoading || isResolving) {
    return <JmcCardGridLoadingState tiles={SETTINGS.length} />;
  }

  if (!can('View Settings', context.permissionResource)) {
    return (
      <JmcAccessDenied title="JMC settings" description="You do not have permission to open the JMC settings. Ask an administrator to give you access." />
    );
  }

  if (!failed && notFound) {
    return <JmcProjectNotFound description="Choose a project to open its JMC settings." href="/project-management" />;
  }

  return (
    <JmcPageShell>
      <PageHeader
        title="JMC settings"
        icon={Settings2}
        breadcrumbs={jmcTrail({ context, projectName })}
        backHref={context.jmcHref()}
        backLabel="Back to JMC"
      />
      {failed ? (
        <PmLoadError message="The project could not be read. Check your connection and try again." onRetry={retry} />
      ) : (
        <JmcNavCardGrid>
          {SETTINGS.map((item) => (
            <JmcNavCard
              key={item.href}
              title={item.title}
              description={item.description}
              href={context.jmcHref(item.href)}
              icon={item.icon}
            />
          ))}
        </JmcNavCardGrid>
      )}
    </JmcPageShell>
  );
}
