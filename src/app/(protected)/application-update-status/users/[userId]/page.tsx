'use client';

/**
 * One person's activity across every module the viewer may see: their figures, where they worked,
 * and their history. `?module=` narrows it to one module (from a module's User wise tab).
 */

import { useParams, useSearchParams } from 'next/navigation';
import { UserRound } from 'lucide-react';

import { ActivityList } from '@/components/application-update-status/activity-list';
import { DailyActivityChart, ModuleActivityChart } from '@/components/application-update-status/charts';
import { useAuditRights, useSummary, withQuery } from '@/components/application-update-status/hooks';
import { AusHeader, AusSuspense, usePeriod } from '@/components/application-update-status/page-frame';
import { ActivityFigures, AUS_ROOT, ErrorNotice, FactGrid, PendingDays, personName } from '@/components/application-update-status/ui';
import { Card, CardContent } from '@/components/ui/card';

function PersonPage() {
  const params = useParams<{ userId: string }>();
  const search = useSearchParams();
  const userId = decodeURIComponent(params.userId ?? '');
  const moduleName = search.get('module');
  const period = usePeriod();
  const { rights } = useAuditRights();
  const summary = useSummary(period.period, { user: userId, module: moduleName });
  const data = summary.data;
  const person = data?.people[userId];
  const name = personName(userId, data?.people ?? {}, data?.stats.users[0]?.name ?? null);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <AusHeader
        title={summary.loading && !data ? 'Loading…' : name}
        icon={UserRound}
        crumbs={[{ label: 'Users', href: withQuery(`${AUS_ROOT}/users`, period.periodQuery) }, { label: name }]}
        backFallback={`${AUS_ROOT}/users`}
        period={period}
      />
      {summary.error ? <ErrorNotice message={summary.error} onRetry={summary.reload} /> : null}
      {data ? <PendingDays pending={data.pending} /> : null}
      <Card className="min-w-0">
        <CardContent className="p-4">
          <FactGrid
            facts={[
              ['Employee ID', person?.employeeId ?? '—'],
              ['Designation', person?.designation ?? '—'],
              ['Department', person?.department ?? '—'],
              ['Showing', moduleName ? `${moduleName} only` : 'Every module you may see'],
            ]}
          />
        </CardContent>
      </Card>
      <ActivityFigures
        stats={data?.stats ?? null}
        loading={summary.loading}
        periodQuery={period.periodQuery}
        extra={[`user=${encodeURIComponent(userId)}`, moduleName ? `module=${encodeURIComponent(moduleName)}` : ''].filter(Boolean).join('&')}
      />
      {data ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {data.stats.days.length > 1 ? <DailyActivityChart days={data.stats.days} /> : null}
          {!moduleName ? <ModuleActivityChart modules={data.stats.modules} /> : null}
        </div>
      ) : null}
      <ActivityList
        period={period.period}
        fixed={{ userId, ...(moduleName ? { module: moduleName } : {}) }}
        title="Activity history"
        modules={data?.modules ?? []}
        canExport={rights.export}
      />
    </div>
  );
}

export default function ApplicationUpdateStatusPersonPage() {
  return (
    <AusSuspense>
      <PersonPage />
    </AusSuspense>
  );
}
