'use client';

/** Application Update Status › History: every activity the viewer may see, newest first, filterable. */

import { useSearchParams } from 'next/navigation';
import { History } from 'lucide-react';

import { ActivityList } from '@/components/application-update-status/activity-list';
import { useAuditRights, useSummary } from '@/components/application-update-status/hooks';
import { AusHeader, AusSuspense, usePeriod } from '@/components/application-update-status/page-frame';

function HistoryPage() {
  const period = usePeriod();
  const params = useSearchParams();
  const { rights } = useAuditRights();
  // For the department list and page names only; the counts are cached on the server.
  const summary = useSummary(period.period);
  const moduleName = params.get('module');
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <AusHeader title="History" icon={History} crumbs={[{ label: 'History' }]} period={period} />
      <ActivityList
        period={period.period}
        fixed={moduleName ? { module: moduleName } : {}}
        title={moduleName ? `${moduleName} history` : 'All activity'}
        modules={summary.data?.modules ?? []}
        departments={summary.data?.departments ?? []}
        canExport={rights.export}
      />
    </div>
  );
}

export default function ApplicationUpdateStatusHistoryPage() {
  return (
    <AusSuspense>
      <HistoryPage />
    </AusSuspense>
  );
}
