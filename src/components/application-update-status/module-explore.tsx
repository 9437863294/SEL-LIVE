'use client';

/**
 * One module's activity — the page "Explore" opens. A tab bar under the header switches between:
 *
 *   Overview         the module's figures and charts
 *   Page wise        a row per page: created, updated, deleted, total, people, last change
 *   User wise        a row per person
 *   History          the module's activity, newest first, filterable
 *   Record wise      the records touched in the period, each opening its lifecycle
 *   Deleted records  deletions, with who, when and why
 *   Failed           failed or refused operations
 *
 * Drill-down runs module → page (its history) → person → record → activity.
 */

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState, type FormEvent } from 'react';
import { Boxes, Search } from 'lucide-react';

import { CellLink, DataList, type ListColumn } from '@/components/shared/data-list';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { headlineCounts } from '@/lib/audit/audit-actions';
import { pageLabel } from '@/lib/audit/audit-route';
import { formatIstDateTime, formatRelative } from '@/lib/audit/audit-time';
import type { PageStat, UserStat } from '@/lib/audit/audit-types';
import { cn } from '@/lib/utils';

import { ActivityList } from './activity-list';
import type { ModuleInfo, PersonInfo, RecordSummary } from './api';
import { ActionMixChart, DailyActivityChart, PageActivityChart, PeopleChart } from './charts';
import { useAuditRights, usePeriod, useRecordsTouched, useSummary, withQuery } from './hooks';
import { AusHeader, moduleForId } from './page-frame';
import { ActivityFigures, AUS_ROOT, EmptyState, ErrorNotice, ModuleIcon, PendingDays, personName } from './ui';

export const EXPLORE_VIEWS = [
  { id: '', label: 'Overview' },
  { id: 'pages', label: 'Page wise' },
  { id: 'users', label: 'User wise' },
  { id: 'history', label: 'History' },
  { id: 'records', label: 'Record wise' },
  { id: 'deleted-records', label: 'Deleted records' },
  { id: 'failed', label: 'Failed' },
] as const;

export type ExploreView = (typeof EXPLORE_VIEWS)[number]['id'];

const n = (value: number) => value.toLocaleString('en-IN');

export function ModuleExplore({ moduleId, view }: { moduleId: string; view: ExploreView }) {
  const params = useSearchParams();
  const period = usePeriod();
  const { rights } = useAuditRights();
  const nameParam = params.get('name');
  const mod: ModuleInfo | null = moduleForId(moduleId, nameParam);
  const summary = useSummary(period.period, { module: mod?.name ?? null }, Boolean(mod));
  const data = summary.data;
  const people = data?.people ?? {};
  const base = `${AUS_ROOT}/modules/${moduleId}`;
  const keep = withQuery('', period.periodQuery, nameParam ? `name=${encodeURIComponent(nameParam)}` : null);

  if (!mod) {
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <AusHeader title="Module not found" icon={Boxes} crumbs={[{ label: 'Modules', href: `${AUS_ROOT}/modules` }]} backFallback={`${AUS_ROOT}/modules`} />
        <EmptyState title="There is no module with this address">It may have been renamed. Pick it from the Modules page.</EmptyState>
      </div>
    );
  }

  // Deleted records and failed activities are permissions of their own, here as everywhere.
  const tabs = EXPLORE_VIEWS.filter((tab) => (tab.id !== 'deleted-records' || rights.viewDeleted) && (tab.id !== 'failed' || rights.failed));
  const current = tabs.find((tab) => tab.id === view) ?? tabs[0];

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <AusHeader
        title={mod.name}
        icon={Boxes}
        crumbs={[{ label: 'Modules', href: withQuery(`${AUS_ROOT}/modules`, period.periodQuery) }, { label: mod.name, href: current.id ? `${base}${keep}` : undefined }, ...(current.id ? [{ label: current.label }] : [])]}
        backFallback={`${AUS_ROOT}/modules`}
        period={period}
      />

      <nav aria-label={`${mod.name} activity views`} className="-mx-1 overflow-x-auto px-1">
        <div className="flex w-max min-w-full gap-1 rounded-xl border bg-muted/40 p-1">
          {tabs.map((tab) => {
            const active = tab.id === current.id;
            return (
              <Link
                key={tab.id || 'overview'}
                href={`${tab.id ? `${base}/${tab.id}` : base}${keep}`}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
                  active ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {tab.label}
              </Link>
            );
          })}
        </div>
      </nav>

      {summary.error ? <ErrorNotice message={summary.error} onRetry={summary.reload} /> : null}
      {data && (current.id === '' || current.id === 'pages' || current.id === 'users') ? <PendingDays pending={data.pending} /> : null}

      {current.id === '' ? (
        <>
          <div className="flex min-w-0 items-center gap-3">
            <ModuleIcon permissionModule={mod.permissionModule} />
            <p className="min-w-0 text-sm text-muted-foreground">
              {data?.stats.last ? (
                <>
                  Last activity {formatRelative(data.stats.last.at)} — <span className="font-medium text-foreground">{data.stats.last.action}</span>
                  {data.stats.last.userName ? ` by ${data.stats.last.userName}` : ''}
                </>
              ) : summary.loading ? (
                'Loading…'
              ) : (
                'No activity in this period'
              )}
            </p>
            {mod.route ? (
              <Link href={mod.route} className="ml-auto shrink-0 text-xs font-semibold text-primary hover:underline">
                Open the module
              </Link>
            ) : null}
          </div>
          <ActivityFigures stats={data?.stats ?? null} loading={summary.loading} periodQuery={period.periodQuery} extra={`module=${encodeURIComponent(mod.name)}`} />
          {data ? (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              {data.stats.days.length > 1 ? <DailyActivityChart days={data.stats.days} /> : <ActionMixChart byType={data.stats.totals.byType} />}
              <PageActivityChart pages={data.stats.pages} moduleRoute={mod.route} />
              <PeopleChart users={data.stats.users} names={(id, fallback) => personName(id, people, fallback)} />
              {data.stats.days.length > 1 ? <ActionMixChart byType={data.stats.totals.byType} /> : null}
            </div>
          ) : null}
        </>
      ) : null}

      {current.id === 'pages' ? <PagesTable pages={data?.stats.pages ?? []} loading={summary.loading} moduleInfo={mod} people={people} historyHref={`${base}/history${keep}`} /> : null}
      {current.id === 'users' ? <UsersTable users={data?.stats.users ?? []} loading={summary.loading} people={people} moduleName={mod.name} periodQuery={period.periodQuery} /> : null}
      {current.id === 'history' ? (
        <ActivityList period={period.period} fixed={{ module: mod.name }} title={`${mod.name} history`} modules={data?.modules ?? []} departments={data?.departments ?? []} canExport={rights.export} />
      ) : null}
      {current.id === 'records' ? <RecordsView moduleName={mod.name} /> : null}
      {current.id === 'deleted-records' ? (
        <ActivityList
          period={period.period}
          fixed={{ module: mod.name, actionTypes: ['DELETE'] }}
          title="Deleted records"
          modules={data?.modules ?? []}
          canExport={rights.export}
          typeFilter={false}
          showReason
          empty="Nothing was deleted in this module in this period"
        />
      ) : null}
      {current.id === 'failed' ? (
        <ActivityList
          period={period.period}
          fixed={{ module: mod.name, status: 'failed' }}
          title="Failed activities"
          modules={data?.modules ?? []}
          canExport={rights.export}
          showError
          empty="No failed or refused operations were recorded in this module in this period"
        />
      ) : null}
    </div>
  );
}

/* ── page wise ───────────────────────────────────────────────────────────────────────────────── */

function PagesTable({ pages, loading, moduleInfo, people, historyHref }: { pages: PageStat[]; loading: boolean; moduleInfo: ModuleInfo; people: Record<string, PersonInfo>; historyHref: string }) {
  const router = useRouter();
  const pageHistory = (route: string) => withQuery(historyHref, `page=${encodeURIComponent(route)}`);
  const columns: Array<ListColumn<PageStat & { id: string }>> = [
    {
      header: 'Page',
      cell: (row) => <CellLink href={pageHistory(row.route)} className="font-medium">{row.route ? pageLabel(row.route, moduleInfo.route) : 'Page not recorded'}</CellLink>,
      mobile: 'title',
    },
    { header: 'Route', cell: (row) => <code className="break-all text-xs text-muted-foreground">{row.route || '—'}</code>, mobile: 'omit', className: 'hidden lg:table-cell' },
    { header: 'Created', align: 'right', cell: (row) => n(headlineCounts(row.counts.byType).added), mobile: 'detail' },
    { header: 'Updated', align: 'right', cell: (row) => n(headlineCounts(row.counts.byType).updated), mobile: 'detail' },
    { header: 'Deleted', align: 'right', cell: (row) => n(headlineCounts(row.counts.byType).deleted), mobile: 'detail' },
    { header: 'Total', align: 'right', cell: (row) => <span className="font-semibold">{n(row.counts.total)}</span>, mobile: 'aside' },
    { header: 'Active users', align: 'right', cell: (row) => n(row.users), mobile: 'omit', className: 'hidden md:table-cell' },
    { header: 'Last updated by', cell: (row) => (row.last ? personName(row.last.userId, people, row.last.userName) : '—'), mobile: 'detail' },
    { header: 'Last activity', cell: (row) => <span className="whitespace-nowrap tabular-nums">{row.last ? formatIstDateTime(row.last.at) : '—'}</span>, mobile: 'footer' },
  ];
  return (
    <TableCard title="Page-wise activity" count={pages.length} noun="pages" descriptionAs="info" description="Pages are recorded from 15 Dec 2026. Earlier activity, and work done by scheduled jobs, shows as Page not recorded. Open a page for its history.">
      <DataList
        rows={pages.map((page) => ({ ...page, id: page.route || '-' }))}
        columns={columns}
        dense
        cardHref={(row) => pageHistory(row.route)}
        onRowClick={(row) => router.push(pageHistory(row.route))}
        empty={loading ? 'Loading…' : 'No page recorded any activity in this period'}
      />
    </TableCard>
  );
}

/* ── user wise ───────────────────────────────────────────────────────────────────────────────── */

export function UsersTable({
  users,
  loading,
  people,
  moduleName,
  periodQuery,
}: {
  users: UserStat[];
  loading: boolean;
  people: Record<string, PersonInfo>;
  moduleName?: string;
  periodQuery: string;
}) {
  const router = useRouter();
  const userHref = (userId: string) => withQuery(`${AUS_ROOT}/users/${encodeURIComponent(userId)}`, periodQuery, moduleName ? `module=${encodeURIComponent(moduleName)}` : null);
  const columns: Array<ListColumn<UserStat & { id: string }>> = [
    { header: 'Employee ID', cell: (row) => people[row.userId]?.employeeId ?? '—', mobile: 'detail' },
    { header: 'Name', cell: (row) => <CellLink href={userHref(row.userId)} className="font-medium">{personName(row.userId, people, row.name)}</CellLink>, mobile: 'title' },
    { header: 'Designation', cell: (row) => people[row.userId]?.designation ?? '—', mobile: 'detail', className: 'hidden lg:table-cell' },
    { header: 'Department', cell: (row) => people[row.userId]?.department ?? '—', mobile: 'detail', className: 'hidden md:table-cell' },
    { header: 'Created', align: 'right', cell: (row) => n(headlineCounts(row.counts.byType).added), mobile: 'omit' },
    { header: 'Updated', align: 'right', cell: (row) => n(headlineCounts(row.counts.byType).updated), mobile: 'omit' },
    { header: 'Deleted', align: 'right', cell: (row) => n(headlineCounts(row.counts.byType).deleted), mobile: 'omit' },
    { header: 'Approvals', align: 'right', cell: (row) => n((row.counts.byType.APPROVE ?? 0) + (row.counts.byType.VERIFY ?? 0)), mobile: 'omit', className: 'hidden xl:table-cell' },
    { header: 'Total', align: 'right', cell: (row) => <span className="font-semibold">{n(row.counts.total)}</span>, mobile: 'aside' },
    ...(moduleName ? [] : [{ header: 'Modules', align: 'right' as const, cell: (row: UserStat) => n(row.modules), mobile: 'omit' as const, className: 'hidden md:table-cell' }]),
    { header: 'Last activity', cell: (row) => <span className="whitespace-nowrap tabular-nums">{row.last ? formatIstDateTime(row.last.at) : '—'}</span>, mobile: 'footer' },
  ];
  return (
    <TableCard title="User-wise activity" count={users.length} noun="people">
      <DataList
        rows={users.map((user) => ({ ...user, id: user.userId }))}
        columns={columns}
        dense
        cardHref={(row) => userHref(row.userId)}
        onRowClick={(row) => router.push(userHref(row.userId))}
        empty={loading ? 'Loading…' : 'Nobody recorded any activity in this period'}
      />
    </TableCard>
  );
}

/* ── record wise ─────────────────────────────────────────────────────────────────────────────── */

function RecordsView({ moduleName }: { moduleName: string }) {
  const router = useRouter();
  const period = usePeriod();
  const [lookup, setLookup] = useState('');
  const filters = useMemo(() => ({ from: period.period.from, to: period.period.to, module: moduleName }), [period.period.from, period.period.to, moduleName]);
  const records = useRecordsTouched(filters);
  const recordHref = (row: RecordSummary) => `${AUS_ROOT}/records/${encodeURIComponent(row.recordId ?? row.recordRef ?? '')}`;

  const open = (event: FormEvent) => {
    event.preventDefault();
    const key = lookup.trim();
    if (key) router.push(`${AUS_ROOT}/records/${encodeURIComponent(key)}`);
  };

  const columns: Array<ListColumn<RecordSummary & { id: string }>> = [
    { header: 'Record', cell: (row) => <CellLink href={recordHref(row)} className="break-all font-medium">{row.recordRef ?? row.recordId}</CellLink>, mobile: 'title' },
    { header: 'Record ID', cell: (row) => <code className="break-all text-xs text-muted-foreground">{row.recordId ?? '—'}</code>, mobile: 'omit', className: 'hidden lg:table-cell' },
    { header: 'Activities', align: 'right', cell: (row) => n(row.events), mobile: 'aside' },
    { header: 'Last action', cell: (row) => row.lastAction, mobile: 'detail' },
    { header: 'By', cell: (row) => row.lastUserName ?? '—', mobile: 'detail' },
    { header: 'Last activity', cell: (row) => <span className="whitespace-nowrap tabular-nums">{formatIstDateTime(row.lastAt)}</span>, mobile: 'footer' },
    { header: 'State', cell: (row) => (row.deleted ? <span className="font-semibold text-red-700">Deleted</span> : 'Active'), mobile: 'detail' },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <form onSubmit={open} className="flex min-w-0 max-w-xl items-center gap-2">
        <label className="sr-only" htmlFor="aus-record-lookup">
          Record ID or reference
        </label>
        <Input id="aus-record-lookup" value={lookup} onChange={(e) => setLookup(e.target.value)} placeholder="Open a record by its ID or reference…" className="h-9" />
        <Button type="submit" size="sm" variant="outline" disabled={!lookup.trim()}>
          <Search className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Open
        </Button>
      </form>
      {records.error ? <ErrorNotice message={records.error} onRetry={records.reload} /> : null}
      <TableCard
        title="Records touched"
        count={records.data?.records.length ?? 0}
        noun="records"
        descriptionAs="info"
        description={
          records.data?.partial
            ? `The ${n(records.data.scanned)} most recent activities of this period were read; narrow the period to see older records.`
            : 'Every record with recorded activity in this period, most recently active first. Open one for its complete lifecycle.'
        }
      >
        <DataList
          rows={(records.data?.records ?? []).map((row) => ({ ...row, id: row.key }))}
          columns={columns}
          dense
          cardHref={recordHref}
          onRowClick={(row) => router.push(recordHref(row))}
          empty={records.loading ? 'Loading…' : 'No record was touched in this period'}
        />
      </TableCard>
    </div>
  );
}
