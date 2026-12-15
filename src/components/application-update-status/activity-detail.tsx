'use client';

/**
 * One activity in full, and the lifecycle of the record it touched.
 *
 * `ActivityDetailView` is the Activity Details page: what happened, to which record, by whom and
 * when (IST), then the field-level changes — previous value in red, new value in green — and the
 * record's lifecycle around it. `RecordLifecycle` is the record's whole history, oldest first,
 * each step with a Compare drawer showing that step's before and after.
 */

import Link from 'next/link';
import { useState } from 'react';
import { GitCompareArrows } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { formatAuditValueText, humanizeField } from '@/lib/audit/audit-format';
import { pageLabel } from '@/lib/audit/audit-route';
import { formatIstDateTime } from '@/lib/audit/audit-time';
import type { AuditEvent } from '@/lib/audit/audit-types';
import { cn } from '@/lib/utils';

import type { ModuleInfo, PersonInfo } from './api';
import { ActionTypePill, AUS_ROOT, ChangeTable, FactGrid, SectionTitle, StatusPill, personName } from './ui';

const SOURCE_LABELS: Record<string, string> = {
  user: 'Browser',
  server: 'Server',
  api: 'Server (API)',
  cron: 'Scheduled job',
  webhook: 'Webhook',
  relay: 'Browser, stored by the server',
};

/** Details worth showing besides the change list; the rest are already facts above. */
const SHOWN_ELSEWHERE = new Set(['changes', 'reason', 'remarks', 'changeReason', 'projectId']);

const detailEntries = (details: Record<string, unknown>) =>
  Object.entries(details).filter(([key, value]) => !SHOWN_ELSEWHERE.has(key) && value !== null && value !== undefined && value !== '');

/** The phrase a lifecycle step reads as: "Record created", "Expense amount updated". */
export function lifecycleLabel(event: AuditEvent): string {
  if (event.actionType === 'CREATE') return 'Record created';
  if (event.actionType === 'DELETE') return 'Record deleted';
  if (event.actionType === 'RESTORE') return 'Record restored';
  if (event.actionType === 'UPDATE' && event.changedFields.length === 1) return `${humanizeField(event.changedFields[0])} updated`;
  return event.action || 'Activity';
}

export function ActivityDetailView({
  event,
  lifecycle,
  people,
  modules,
  canViewSensitive,
}: {
  event: AuditEvent;
  lifecycle: AuditEvent[];
  people: Record<string, PersonInfo>;
  modules: ModuleInfo[];
  canViewSensitive: boolean;
}) {
  const person = people[event.userId];
  const moduleRoute = modules.find((m) => m.name === event.module)?.route ?? null;
  const recordKey = event.recordId ?? event.recordRef;
  const moduleId = modules.find((m) => m.name === event.module)?.id ?? event.moduleId;
  const extra = detailEntries(event.details);

  const facts: Array<[string, React.ReactNode]> = [
    ['Module', <Link key="m" href={`${AUS_ROOT}/modules/${moduleId}`} className="font-medium text-primary hover:underline">{event.module}</Link>],
    ['Page', event.pageRoute ? <span title={event.pagePath ?? event.pageRoute}>{pageLabel(event.pageRoute, moduleRoute)}</span> : 'Not recorded'],
    ['Record ID', event.recordId ?? '—'],
    ['Record reference', event.recordRef ?? '—'],
    ['Done by', <Link key="u" href={`${AUS_ROOT}/users/${encodeURIComponent(event.userId)}`} className="font-medium text-primary hover:underline">{personName(event.userId, people, event.userName)}</Link>],
    ['Employee ID', person?.employeeId ?? event.employeeId ?? '—'],
    ['Designation', person?.designation ?? '—'],
    ['Department', person?.department ?? '—'],
    ['Date & time (IST)', formatIstDateTime(event.at, true)],
    ['Source', SOURCE_LABELS[event.source] ?? event.source],
    ['Reason', event.changeReason ?? '—'],
    ['Project', event.projectId ?? '—'],
  ];
  if (event.status === 'failed') facts.push(['Error', <span key="e" className="text-red-700">{event.errorMessage ?? 'No message recorded'}</span>]);
  if (event.correlationId) facts.push(['Part of operation', event.correlationId]);
  if (event.ipAddress) facts.push(['IP address', event.ipAddress]);
  if (event.authUid && event.authUid !== event.userId) facts.push(['Written by session of', event.authUid]);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card className="min-w-0">
        <CardContent className="flex flex-col gap-4 p-4 sm:p-5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <ActionTypePill type={event.actionType} />
            <StatusPill status={event.status} />
            <h2 className="min-w-0 break-words text-base font-bold text-foreground">{event.action || 'Activity'}</h2>
          </div>
          <FactGrid facts={facts} />
        </CardContent>
      </Card>

      <Card className="min-w-0">
        <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
          <SectionTitle info="Each field this activity changed. The previous value is in red and the new value in green.">Field-level changes</SectionTitle>
          <ChangeTable changes={event.changes} masked={!canViewSensitive} />
        </CardContent>
      </Card>

      {extra.length ? (
        <Card className="min-w-0">
          <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
            <SectionTitle info="Everything else the module recorded with this activity.">Recorded details</SectionTitle>
            <FactGrid facts={extra.map(([key, value]) => [humanizeField(key), formatAuditValueText(value)])} />
          </CardContent>
        </Card>
      ) : null}

      {recordKey ? (
        <Card className="min-w-0">
          <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
            <SectionTitle
              info="Every recorded activity on this record that you may see, oldest first."
              actions={
                <Link href={`${AUS_ROOT}/records/${encodeURIComponent(recordKey)}`} className="text-xs font-semibold text-primary hover:underline">
                  Full record history
                </Link>
              }
            >
              Record lifecycle
            </SectionTitle>
            <RecordLifecycle events={lifecycle} people={people} currentId={event.id} canViewSensitive={canViewSensitive} />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

/** A record's activities as a numbered timeline, each with a Compare drawer for its changes. */
export function RecordLifecycle({
  events,
  people,
  currentId,
  canViewSensitive,
}: {
  events: AuditEvent[];
  people: Record<string, PersonInfo>;
  currentId?: string;
  canViewSensitive: boolean;
}) {
  const [comparing, setComparing] = useState<AuditEvent | null>(null);
  if (!events.length) return <p className="text-sm text-muted-foreground">No other activity was recorded for this record.</p>;
  return (
    <>
      <ol className="flex flex-col gap-2">
        {events.map((event, index) => {
          const current = event.id === currentId;
          return (
            <li
              key={event.id}
              className={cn('flex min-w-0 items-start gap-3 rounded-lg border px-3 py-2', current ? 'border-primary/50 bg-primary/5' : 'border-border/70')}
              aria-current={current ? 'step' : undefined}
            >
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold tabular-nums text-muted-foreground">{index + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Link href={`${AUS_ROOT}/activity/${encodeURIComponent(event.id)}`} className="min-w-0 break-words text-sm font-semibold text-foreground hover:underline">
                    {lifecycleLabel(event)}
                  </Link>
                  <ActionTypePill type={event.actionType} />
                  {event.status === 'failed' ? <StatusPill status="failed" /> : null}
                </div>
                <p className="text-xs text-muted-foreground">
                  {formatIstDateTime(event.at)} · {personName(event.userId, people, event.userName)}
                  {event.changeReason ? ` · ${event.changeReason}` : ''}
                </p>
              </div>
              {event.changedFields.length ? (
                <Button variant="ghost" size="sm" className="h-8 shrink-0 px-2 text-xs" onClick={() => setComparing(event)} aria-label={`Compare the changes of step ${index + 1}`}>
                  <GitCompareArrows className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  Compare
                </Button>
              ) : null}
            </li>
          );
        })}
      </ol>
      <Sheet open={comparing !== null} onOpenChange={(open) => !open && setComparing(null)}>
        <SheetContent side="right" className="flex w-full flex-col gap-4 overflow-y-auto sm:max-w-xl">
          {comparing ? (
            <>
              <SheetHeader>
                <SheetTitle className="break-words text-left">{comparing.action}</SheetTitle>
              </SheetHeader>
              <p className="text-xs text-muted-foreground">
                {formatIstDateTime(comparing.at, true)} · {personName(comparing.userId, people, comparing.userName)}
              </p>
              <ChangeTable changes={comparing.changes} masked={!canViewSensitive} />
              <Link href={`${AUS_ROOT}/activity/${encodeURIComponent(comparing.id)}`} className="text-sm font-semibold text-primary hover:underline">
                Open the activity
              </Link>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
