'use client';

/**
 * Audit Coverage: how much of the application reaches the audit trail, and what does not yet.
 *
 * The page counts come from a reading of the code (tools/audit-coverage/scan.mjs); the activity
 * figures from the trail's last 30 days.
 */

import Link from 'next/link';
import { AlertTriangle, Boxes, CheckCheck, Clock, Database, FileCode2, ScanSearch, ShieldAlert } from 'lucide-react';

import { DataList, type ListColumn } from '@/components/shared/data-list';
import { KpiCard, KpiGrid } from '@/components/shared/kpi-card';
import { TableCard } from '@/components/shared/table-card';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuditRights, useCoverage } from '@/components/application-update-status/hooks';
import type { CoverageResponse } from '@/components/application-update-status/api';
import { AusHeader, AusSuspense } from '@/components/application-update-status/page-frame';
import { AUS_ROOT, EmptyState, ErrorNotice, FactGrid, PendingDays, SectionTitle } from '@/components/application-update-status/ui';
import { formatIstDateTime, formatRelative } from '@/lib/audit/audit-time';

const n = (value: number | null | undefined) => (value === null || value === undefined ? '—' : value.toLocaleString('en-IN'));

type ModuleRow = CoverageResponse['modules'][number];
type PendingRow = CoverageResponse['pending'][number] & { id: string };

function CoveragePage() {
  const { rights, loading } = useAuditRights();
  const coverage = useCoverage(rights.coverage);
  const data = coverage.data;

  if (!loading && !rights.coverage) {
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <AusHeader title="Audit Coverage" icon={ScanSearch} crumbs={[{ label: 'Audit Coverage' }]} />
        <EmptyState title="Audit Coverage needs Coverage › View" />
      </div>
    );
  }

  const moduleColumns: Array<ListColumn<ModuleRow>> = [
    { header: 'Module', cell: (row) => <Link href={`${AUS_ROOT}/modules/${row.id}`} className="font-medium text-primary hover:underline">{row.name}</Link>, mobile: 'title' },
    { header: 'Pages', align: 'right', cell: (row) => n(row.pages), mobile: 'detail' },
    { header: 'Pages that change data', align: 'right', cell: (row) => n(row.writingPages), mobile: 'detail' },
    { header: 'Audited', align: 'right', cell: (row) => n(row.auditedPages), mobile: 'detail' },
    { header: 'Pending', align: 'right', cell: (row) => (row.pendingPages ? <span className="font-semibold text-amber-700">{n(row.pendingPages)}</span> : '0'), mobile: 'aside' },
    { header: 'Activities, last 30 days', align: 'right', cell: (row) => (row.eventsLast30Days ? n(row.eventsLast30Days) : <span className="text-muted-foreground">None</span>), mobile: 'detail' },
  ];

  const pendingColumns: Array<ListColumn<PendingRow>> = [
    { header: 'Page', cell: (row) => <code className="break-all text-xs font-medium text-foreground">{row.route}</code>, mobile: 'title' },
    { header: 'Module', cell: (row) => row.module ?? '—', mobile: 'detail' },
    { header: 'Collections written', cell: (row) => (row.collections.length ? row.collections.join(', ') : '—'), mobile: 'detail' },
    { header: 'Source file', cell: (row) => <code className="break-all text-[11px] text-muted-foreground">{row.file}</code>, mobile: 'omit', className: 'hidden xl:table-cell' },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <AusHeader title="Audit Coverage" icon={ScanSearch} crumbs={[{ label: 'Audit Coverage' }]} />
      {coverage.error ? <ErrorNotice message={coverage.error} onRetry={coverage.reload} /> : null}
      {data?.countingDaysPending ? <PendingDays pending={Array.from({ length: data.countingDaysPending }, (_, i) => String(i))} /> : null}

      {!data ? (
        <KpiGrid>
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-[92px] rounded-xl" />
          ))}
        </KpiGrid>
      ) : (
        <KpiGrid>
          <KpiCard label="Registered modules" value={n(data.totals.modules)} hint={`${n(data.totals.modulesWithActivity)} active in the last 30 days`} icon={Boxes} tone="indigo" info="Every module the application declares: the names modules log under and the permission catalogue's modules." />
          <KpiCard label="Registered pages" value={n(data.totals.pages)} hint={`${n(data.totals.writingPages)} change data`} icon={FileCode2} tone="blue" info="Every page of the application, read from the code." />
          <KpiCard label="Audit-enabled pages" value={n(data.totals.auditedPages)} hint={`of ${n(data.totals.writingPages)} that change data`} icon={CheckCheck} tone="emerald" info="Pages that change data and whose code writes to the audit trail." />
          <KpiCard label="Pages pending integration" value={n(data.totals.pendingPages)} icon={ShieldAlert} tone={data.totals.pendingPages ? 'amber' : 'slate'} info="Pages whose code changes data without writing to the audit trail. Their changes are not in this module's figures." />
          <KpiCard label="Unmapped data collections" value={n(data.totals.unmappedCollections)} icon={Database} tone={data.totals.unmappedCollections ? 'amber' : 'slate'} info="Collections written by pages pending integration." />
          <KpiCard label="Pages seen in the trail" value={n(data.totals.pagesSeen)} hint="last 30 days" icon={ScanSearch} tone="teal" info="Pages that recorded at least one activity in the last 30 days. Pages are recorded from 15 Dec 2026." />
          <KpiCard label="Audit processing failures" value={n(data.totals.failuresLast30Days)} hint="last 30 days" icon={AlertTriangle} tone={data.totals.failuresLast30Days ? 'rose' : 'slate'} info="Log writes the browser could not make (each then handed to the server), and writes that failed on the server too." />
          <KpiCard
            label="Last successful audit event"
            value={data.lastEvent ? formatRelative(data.lastEvent.at) : '—'}
            hint={data.lastEvent ? formatIstDateTime(data.lastEvent.at) : undefined}
            icon={Clock}
            tone="slate"
            href={data.lastEvent ? `${AUS_ROOT}/activity/${encodeURIComponent(data.lastEvent.id)}` : undefined}
            info={data.lastEvent ? `${data.lastEvent.action} — ${data.lastEvent.module}` : undefined}
          />
        </KpiGrid>
      )}

      {data?.lastFailure ? (
        <Card className="min-w-0 border-red-200">
          <CardContent className="flex flex-col gap-3 p-4">
            <SectionTitle info="The newest log write that did not go through the normal way.">Last audit processing failure</SectionTitle>
            <FactGrid
              facts={[
                ['When', formatIstDateTime(data.lastFailure.at)],
                ['Stage', data.lastFailure.stage],
                ['Module', data.lastFailure.module ?? '—'],
                ['Action', data.lastFailure.action ?? '—'],
                ['Code', data.lastFailure.code ?? '—'],
                ['Message', data.lastFailure.message ?? '—'],
              ]}
            />
          </CardContent>
        </Card>
      ) : null}

      {data?.unregistered.length ? (
        <Card className="min-w-0 border-amber-200">
          <CardContent className="flex flex-col gap-2 p-4">
            <SectionTitle info="Module names in the trail that no module declares — usually a typo in a logging call, or a new module not yet added to ACTIVITY_MODULES.">Unregistered module names</SectionTitle>
            <ul className="flex flex-wrap gap-2">
              {data.unregistered.map((m) => (
                <li key={m.name} className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                  {m.name} · {n(m.events)}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <TableCard title="Coverage by module" count={data?.modules.length ?? 0} noun="modules">
        <DataList rows={data?.modules ?? []} columns={moduleColumns} dense empty={coverage.loading ? 'Loading…' : 'No modules'} />
      </TableCard>

      <TableCard
        title="Pages pending integration"
        count={data?.pending.length ?? 0}
        noun="pages"
        descriptionAs="info"
        description="Read from the code by tools/audit-coverage/scan.mjs: pages that write data with nothing in their code that writes to the audit trail. A static reading can be wrong both ways — a shared component that logs one action counts for every page using it. Run the scan again after integrating a page."
      >
        <DataList rows={(data?.pending ?? []).map((row) => ({ ...row, id: row.route }))} columns={pendingColumns} dense maxHeightClassName="sm:max-h-[32rem]" empty={coverage.loading ? 'Loading…' : 'Every page that changes data writes to the audit trail'} />
      </TableCard>

      {data?.unmappedCollections.length ? (
        <Card className="min-w-0">
          <CardContent className="flex flex-col gap-2 p-4">
            <SectionTitle info="Collections written by pages pending integration, with how many such pages write each.">Unmapped data collections</SectionTitle>
            <ul className="flex flex-wrap gap-2">
              {data.unmappedCollections.map((c) => (
                <li key={c.name} className="rounded-md border bg-muted/40 px-2 py-0.5 font-mono text-xs text-foreground">
                  {c.name} <span className="text-muted-foreground">· {n(c.pages)}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

export default function ApplicationUpdateStatusCoveragePage() {
  return (
    <AusSuspense>
      <CoveragePage />
    </AusSuspense>
  );
}
