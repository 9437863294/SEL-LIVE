'use client';

/**
 * One module's activity: /application-update-status/modules/<id> is its overview, and
 * /pages, /users, /history, /records, /deleted-records and /failed its other views.
 */

import { useParams } from 'next/navigation';

import { EXPLORE_VIEWS, ModuleExplore, type ExploreView } from '@/components/application-update-status/module-explore';
import { AusSuspense } from '@/components/application-update-status/page-frame';

export default function ModuleActivityPage() {
  const params = useParams<{ moduleId: string; view?: string[] }>();
  const moduleId = decodeURIComponent(params.moduleId ?? '');
  const requested = params.view?.[0] ?? '';
  const view = (EXPLORE_VIEWS.some((tab) => tab.id === requested) ? requested : '') as ExploreView;
  return (
    <AusSuspense>
      <ModuleExplore moduleId={moduleId} view={view} />
    </AusSuspense>
  );
}
