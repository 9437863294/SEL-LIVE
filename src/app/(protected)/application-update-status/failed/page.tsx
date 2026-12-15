'use client';

/**
 * Application Update Status › Failed Activities: operations recorded as failed or refused. Only
 * modules that report their failures to the audit trail appear here (see Audit Coverage).
 */

import { useSearchParams } from 'next/navigation';
import { AlertTriangle } from 'lucide-react';

import { ActivityList } from '@/components/application-update-status/activity-list';
import { useAuditRights, useSummary } from '@/components/application-update-status/hooks';
import { AusHeader, AusSuspense, usePeriod } from '@/components/application-update-status/page-frame';

function FailedPage() {
  const period = usePeriod();
  const params = useSearchParams();
  const { rights } = useAuditRights();
  const summary = useSummary(period.period);
  const moduleName = params.get('module');
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <AusHeader title="Failed Activities" icon={AlertTriangle} crumbs={[{ label: 'Failed Activities' }]} period={period} />
      <ActivityList
        period={period.period}
        fixed={{ status: 'failed', ...(moduleName ? { module: moduleName } : {}) }}
        title="Failed activities"
        modules={summary.data?.modules ?? []}
        departments={summary.data?.departments ?? []}
        canExport={rights.export}
        showError
        empty="No failed or refused operations were recorded in this period"
      />
    </div>
  );
}

export default function ApplicationUpdateStatusFailedPage() {
  return (
    <AusSuspense>
      <FailedPage />
    </AusSuspense>
  );
}
