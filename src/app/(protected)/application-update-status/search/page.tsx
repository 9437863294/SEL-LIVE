'use client';

/**
 * Find Data: look up a particular piece of data in the audit trail.
 *
 * What is typed is tried two ways:
 *   1. as a record — its id or its reference (a voucher, PO, vehicle or requisition number) —
 *      across all time, which opens that record's whole lifecycle;
 *   2. as text anywhere in the period's activity — the action, the person, the page, the fields
 *      that changed, and every value recorded before and after a change (an amount, a name, a
 *      number). Personal fields on the sensitive list are searched only for people who may see them.
 */

import Link from 'next/link';
import { useMemo, useState, type FormEvent } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight, FileClock, Search } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ActivityList } from '@/components/application-update-status/activity-list';
import { useAuditRights, useEventDetail } from '@/components/application-update-status/hooks';
import { AUDIT_MODULE_LIST, AusHeader, AusSuspense, usePeriod } from '@/components/application-update-status/page-frame';
import { AUS_ROOT, EmptyState, SectionTitle } from '@/components/application-update-status/ui';
import { formatIstDateTime } from '@/lib/audit/audit-time';
import type { AuditEvent } from '@/lib/audit/audit-types';

const ALL = '__all';

interface FoundRecord {
  key: string;
  recordId: string | null;
  recordRef: string | null;
  modules: string[];
  events: number;
  firstAt: number;
  lastAt: number;
  lastAction: string;
  deleted: boolean;
}

/** An exact lookup's events, grouped into the records they belong to. */
function groupRecords(events: AuditEvent[]): FoundRecord[] {
  const byKey = new Map<string, FoundRecord>();
  for (const event of events) {
    const key = event.recordId ?? event.recordRef ?? event.id;
    let record = byKey.get(key);
    if (!record) {
      record = { key, recordId: event.recordId, recordRef: event.recordRef, modules: [], events: 0, firstAt: event.at, lastAt: event.at, lastAction: event.action, deleted: false };
      byKey.set(key, record);
    }
    record.events += 1;
    record.recordRef ??= event.recordRef;
    if (!record.modules.includes(event.module)) record.modules.push(event.module);
    if (event.at < record.firstAt) record.firstAt = event.at;
    if (event.at >= record.lastAt) {
      record.lastAt = event.at;
      record.lastAction = event.action;
      record.deleted = event.actionType === 'DELETE';
    }
  }
  return [...byKey.values()].sort((a, b) => b.lastAt - a.lastAt);
}

function FindData() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { rights } = useAuditRights();
  const period = usePeriod('last30');
  const q = (params.get('q') ?? '').trim();
  const moduleName = params.get('module');
  const [text, setText] = useState(q);

  const exact = useEventDetail({ record: q || null });
  const records = useMemo(() => groupRecords(exact.data?.lifecycle ?? []), [exact.data]);

  const replace = (update: (next: URLSearchParams) => void) => {
    const next = new URLSearchParams(params.toString());
    update(next);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    replace((next) => (text.trim() ? next.set('q', text.trim()) : next.delete('q')));
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <AusHeader title="Find Data" icon={Search} crumbs={[{ label: 'Find Data' }]} period={period} />

      <Card className="min-w-0">
        <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
          <form onSubmit={submit} role="search" className="flex min-w-0 flex-wrap items-center gap-2">
            <label htmlFor="aus-search" className="sr-only">
              Record ID, reference or any value
            </label>
            <div className="relative min-w-0 flex-1 basis-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                id="aus-search"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Record ID, reference (voucher, PO, vehicle no.) or any value — an amount, a name…"
                className="h-10 pl-9"
                autoFocus={!q}
              />
            </div>
            <Select value={moduleName ?? ALL} onValueChange={(value) => replace((next) => (value === ALL ? next.delete('module') : next.set('module', value)))}>
              <SelectTrigger className="h-10 w-[13rem] text-left" aria-label="Module">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All modules</SelectItem>
                {AUDIT_MODULE_LIST.map((m) => (
                  <SelectItem key={m.id} value={m.name}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="submit" className="h-10" disabled={!text.trim()}>
              Find
            </Button>
          </form>
          <p className="text-xs text-muted-foreground">
            A record ID or reference is looked up across all time. Anything else is searched in the period’s activity — actions, people, pages, changed fields and every value recorded before and after a change.
            {rights.viewSensitive ? '' : ' Personal fields on the sensitive list are left out, as you see them masked.'}
          </p>
        </CardContent>
      </Card>

      {!q ? (
        <EmptyState title="Type what you are looking for">For example a voucher number, a vehicle number, a person’s name or an amount such as 18,500.</EmptyState>
      ) : (
        <>
          {records.length ? (
            <section className="flex min-w-0 flex-col gap-2" aria-label="Matching records">
              <SectionTitle info="Records whose ID or reference is exactly what you typed, with every activity recorded on them that you may see.">
                {records.length === 1 ? 'Record found' : `${records.length} records found`}
              </SectionTitle>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {records.map((record) => (
                  <Link key={record.key} href={`${AUS_ROOT}/records/${encodeURIComponent(record.recordId ?? record.recordRef ?? record.key)}`} className="group block min-w-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <Card className="flex min-w-0 items-start gap-3 p-4 shadow-sm transition-shadow group-hover:shadow-md">
                      <FileClock className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <p className="break-all text-sm font-bold text-foreground">{record.recordRef ?? record.recordId}</p>
                        <p className="text-xs text-muted-foreground">
                          {record.modules.join(', ')} · {record.events} {record.events === 1 ? 'activity' : 'activities'}
                          {record.deleted ? <span className="font-semibold text-red-700"> · Deleted</span> : null}
                        </p>
                        <p className="mt-1 truncate text-xs text-muted-foreground">
                          Last: <span className="font-medium text-foreground">{record.lastAction}</span> · {formatIstDateTime(record.lastAt)}
                        </p>
                      </div>
                      <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-primary">
                        Lifecycle
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    </Card>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}

          <ActivityList
            period={period.period}
            fixed={{ search: q, ...(moduleName ? { module: moduleName } : {}) }}
            title={`Activity mentioning “${q}”`}
            modules={AUDIT_MODULE_LIST}
            canExport={rights.export}
            searchBox={false}
            empty={`Nothing in this period mentions “${q}”. Try a longer period, or another spelling.`}
          />
        </>
      )}
    </div>
  );
}

export default function ApplicationUpdateStatusSearchPage() {
  return (
    <AusSuspense>
      <FindData />
    </AusSuspense>
  );
}
