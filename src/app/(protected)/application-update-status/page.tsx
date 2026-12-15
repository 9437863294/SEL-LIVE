'use client';

/**
 * Application Update Status › Dashboard: the period's headline figures and charts. No lists — each
 * figure opens its own page, and the sidebar holds the rest.
 */

import { Workflow } from 'lucide-react';

import { ActionMixChart, DailyActivityChart, ModuleActivityChart, PeopleChart } from '@/components/application-update-status/charts';
import { FindDataBox } from '@/components/application-update-status/find-data-box';
import { useSummary } from '@/components/application-update-status/hooks';
import { AusHeader, AusSuspense, usePeriod } from '@/components/application-update-status/page-frame';
import { ActivityFigures, ErrorNotice, PendingDays, personName } from '@/components/application-update-status/ui';

function Dashboard() {
  const period = usePeriod();
  const summary = useSummary(period.period);
  const data = summary.data;
  const stats = data?.stats ?? null;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <AusHeader title="Dashboard" icon={Workflow} period={period} backFallback="/" actions={<FindDataBox periodQuery={period.periodQuery} />} />
      {summary.error ? <ErrorNotice message={summary.error} onRetry={summary.reload} /> : null}
      {data ? <PendingDays pending={data.pending} /> : null}
      <ActivityFigures stats={stats} loading={summary.loading} periodQuery={period.periodQuery} />
      {stats ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {stats.days.length > 1 ? <DailyActivityChart days={stats.days} /> : <ActionMixChart byType={stats.totals.byType} />}
          <ModuleActivityChart modules={stats.modules} />
          {stats.days.length > 1 ? <ActionMixChart byType={stats.totals.byType} /> : null}
          <PeopleChart users={stats.users} names={(id, fallback) => personName(id, data?.people ?? {}, fallback)} />
        </div>
      ) : null}
    </div>
  );
}

export default function ApplicationUpdateStatusPage() {
  return (
    <AusSuspense>
      <Dashboard />
    </AusSuspense>
  );
}
