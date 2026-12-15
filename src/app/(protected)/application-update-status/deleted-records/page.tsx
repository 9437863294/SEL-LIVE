'use client';

/**
 * Application Update Status › Deleted Records: what was deleted, by whom, when, from which module
 * and page, and why where a reason was given. Opening a row shows what the module recorded about
 * the record when it was deleted.
 */

import { useSearchParams } from 'next/navigation';
import { FileX2 } from 'lucide-react';

import { ActivityList } from '@/components/application-update-status/activity-list';
import { useAuditRights, useSummary } from '@/components/application-update-status/hooks';
import { AusHeader, AusSuspense, usePeriod } from '@/components/application-update-status/page-frame';
import { EmptyState } from '@/components/application-update-status/ui';

function DeletedRecordsPage() {
  const period = usePeriod();
  const params = useSearchParams();
  const { rights, loading } = useAuditRights();
  const summary = useSummary(period.period, {}, rights.viewDeleted);
  const moduleName = params.get('module');
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <AusHeader title="Deleted Records" icon={FileX2} crumbs={[{ label: 'Deleted Records' }]} period={period} />
      {!loading && !rights.viewDeleted ? (
        <EmptyState title="Viewing deleted records needs Deleted Records › View">Ask an administrator for the permission in Access Management.</EmptyState>
      ) : (
        <ActivityList
          period={period.period}
          fixed={{ actionTypes: ['DELETE'], ...(moduleName ? { module: moduleName } : {}) }}
          title="Deleted records"
          modules={summary.data?.modules ?? []}
          departments={summary.data?.departments ?? []}
          canExport={rights.export}
          typeFilter={false}
          showReason
          empty="Nothing was deleted in this period"
        />
      )}
    </div>
  );
}

export default function ApplicationUpdateStatusDeletedPage() {
  return (
    <AusSuspense>
      <DeletedRecordsPage />
    </AusSuspense>
  );
}
