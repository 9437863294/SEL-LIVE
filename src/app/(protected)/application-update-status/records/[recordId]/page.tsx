'use client';

/**
 * One record's complete lifecycle: every recorded activity on it — created, changed, approved,
 * deleted, restored — oldest first, each with its before-and-after. Found by the record's id or its
 * human reference; older activity carries only the reference.
 */

import { useParams } from 'next/navigation';
import { FileClock } from 'lucide-react';

import { RecordLifecycle } from '@/components/application-update-status/activity-detail';
import { useEventDetail } from '@/components/application-update-status/hooks';
import { AusHeader, AusSuspense } from '@/components/application-update-status/page-frame';
import { EmptyState, ErrorNotice, FactGrid, SectionTitle } from '@/components/application-update-status/ui';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { formatIstDateTime } from '@/lib/audit/audit-time';

function RecordPage() {
  const params = useParams<{ recordId: string }>();
  const record = decodeURIComponent(params.recordId ?? '');
  const detail = useEventDetail({ record });
  const events = detail.data?.lifecycle ?? [];
  const first = events[0];
  const last = events[events.length - 1];
  const reference = events.find((event) => event.recordRef)?.recordRef ?? null;
  const recordId = events.find((event) => event.recordId)?.recordId ?? null;
  const modules = [...new Set(events.map((event) => event.module))];

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <AusHeader title={reference ?? record} icon={FileClock} crumbs={[{ label: 'Records' }, { label: reference ?? record }]} backFallback="/application-update-status/history" />
      {detail.error ? <ErrorNotice message={detail.error} onRetry={detail.reload} /> : null}
      {detail.loading && !detail.data ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : events.length ? (
        <>
          <Card className="min-w-0">
            <CardContent className="p-4 sm:p-5">
              <FactGrid
                facts={[
                  ['Record ID', recordId ?? '—'],
                  ['Record reference', reference ?? '—'],
                  ['Module', modules.join(', ')],
                  ['First activity', first ? formatIstDateTime(first.at) : '—'],
                  ['Last activity', last ? formatIstDateTime(last.at) : '—'],
                  ['State', last?.actionType === 'DELETE' ? <span key="s" className="font-semibold text-red-700">Deleted</span> : 'Active'],
                ]}
              />
            </CardContent>
          </Card>
          <Card className="min-w-0">
            <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
              <SectionTitle info="Every recorded activity on this record that you may see, oldest first. Compare shows a step's previous and new values.">Record lifecycle</SectionTitle>
              <RecordLifecycle events={events} people={detail.data?.people ?? {}} canViewSensitive={detail.data?.canViewSensitive ?? false} />
            </CardContent>
          </Card>
        </>
      ) : !detail.error ? (
        <EmptyState title="No activity was found for this record">Check the record ID or reference. Only activity you may see is shown.</EmptyState>
      ) : null}
    </div>
  );
}

export default function ApplicationUpdateStatusRecordPage() {
  return (
    <AusSuspense>
      <RecordPage />
    </AusSuspense>
  );
}
