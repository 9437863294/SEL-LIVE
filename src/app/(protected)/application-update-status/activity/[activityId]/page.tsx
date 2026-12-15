'use client';

/** Activity Details: one activity in full — who, what, when, the field-level changes, and the record's lifecycle. */

import { useParams } from 'next/navigation';
import { Fingerprint } from 'lucide-react';

import { ActivityDetailView } from '@/components/application-update-status/activity-detail';
import { useEventDetail } from '@/components/application-update-status/hooks';
import { AUDIT_MODULE_LIST, AusHeader, AusSuspense } from '@/components/application-update-status/page-frame';
import { EmptyState, ErrorNotice } from '@/components/application-update-status/ui';
import { Skeleton } from '@/components/ui/skeleton';
import { ACTION_TYPE_META } from '@/lib/audit/audit-actions';

function ActivityPage() {
  const params = useParams<{ activityId: string }>();
  const id = decodeURIComponent(params.activityId ?? '');
  const detail = useEventDetail({ id });
  const event = detail.data?.event ?? null;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <AusHeader
        title={event ? `Activity details · ${ACTION_TYPE_META[event.actionType].label}` : 'Activity details'}
        icon={Fingerprint}
        crumbs={[{ label: 'History', href: '/application-update-status/history' }, { label: 'Activity details' }]}
        backFallback="/application-update-status/history"
      />
      {detail.error ? <ErrorNotice message={detail.error} onRetry={detail.reload} /> : null}
      {detail.loading && !detail.data ? (
        <Skeleton className="h-72 rounded-xl" />
      ) : event ? (
        <ActivityDetailView
          event={event}
          lifecycle={detail.data?.lifecycle ?? []}
          people={detail.data?.people ?? {}}
          modules={AUDIT_MODULE_LIST}
          canViewSensitive={detail.data?.canViewSensitive ?? false}
        />
      ) : !detail.error ? (
        <EmptyState title="This activity was not found" />
      ) : null}
    </div>
  );
}

export default function ApplicationUpdateStatusActivityPage() {
  return (
    <AusSuspense>
      <ActivityPage />
    </AusSuspense>
  );
}
