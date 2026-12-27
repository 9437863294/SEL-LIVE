'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { format } from 'date-fns';
import { History, RefreshCw } from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuthorization } from '@/hooks/useAuthorization';
import { formatDay, formatInr, toDate } from '@/lib/insurance';
import { LICENCES } from '@/lib/insurance-service';
import type { InsuranceLicence, LicenceRenewal } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ClampedText } from '@/components/shared/clamped-text';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { SearchInput } from '@/components/shared/filter-bar';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { AccessDenied, EmptyList, FigureStrip, LoadFailed } from '@/components/insurance/insurance-ui';

type EventType = 'Added' | 'Renewal Applied' | 'Renewed';

const TONE: Record<EventType, StatusTone> = { Added: 'neutral', 'Renewal Applied': 'info', Renewed: 'success' };

interface HistoryEvent {
  id: string;
  date: Date;
  licenceNo: string;
  type: string;
  scope: string;
  event: EventType;
  user: string;
  details: string;
}

function eventsOf(l: InsuranceLicence, renewals: LicenceRenewal[]): HistoryEvent[] {
  const base = { type: l.licence_type, scope: l.scope_name };
  const out: HistoryEvent[] = [];
  const add = (event: EventType, id: string, date: Date | null, licenceNo: string, user: string | null | undefined, details: (string | false | null | undefined)[]) => {
    if (date) out.push({ ...base, id: `${l.id}-${id}`, event, date, licenceNo, user: user || 'Not recorded', details: details.filter(Boolean).join(' · ') });
  };
  add('Added', 'created', toDate(l.createdAt), l.licence_no, l.createdByName, [l.held_by, l.authority]);
  for (const r of renewals) {
    add('Renewed', r.id, toDate(r.renewalDate), r.newLicenceNo, r.renewedByName, [
      `valid ${formatDay(r.newValidFrom)} – ${formatDay(r.newValidUntil)}`,
      r.newFee != null && `fee ${formatInr(r.newFee)}`,
      r.newWorkersPermitted != null && r.newWorkersPermitted !== r.workersPermitted && `${r.newWorkersPermitted} workers (was ${r.workersPermitted ?? 'not recorded'})`,
      r.referenceNo && `ref ${r.referenceNo}`,
    ]);
    add('Renewal Applied', `${r.id}-applied`, toDate(r.appliedOn), r.licenceNo, null, [r.applicationNo && `application ${r.applicationNo}`]);
  }
  const a = l.application;
  if (a) add('Renewal Applied', 'applied', toDate(a.applied_on), l.licence_no, a.recordedByName, [a.application_no && `application ${a.application_no}`, a.fee != null && `fee ${formatInr(a.fee)}`]);
  return out;
}

export default function LicenceHistoryPage() {
  const { can, isLoading: authLoading } = useAuthorization();
  const canView = can('View History', 'Insurance.Licences') || can('View', 'Insurance.Licences');
  const [events, setEvents] = useState<HistoryEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [type, setType] = useState<EventType | 'all'>('all');

  const load = useCallback(async () => {
    try {
      const snap = await getDocs(collection(db, LICENCES));
      const all = await Promise.all(snap.docs.map(async (d) => {
        const renewals = await getDocs(collection(db, LICENCES, d.id, 'renewals'));
        return eventsOf({ id: d.id, ...d.data() } as InsuranceLicence, renewals.docs.map((r) => ({ id: r.id, ...r.data() } as LicenceRenewal)));
      }));
      setEvents(all.flat().sort((a, b) => b.date.getTime() - a.date.getTime()));
    } catch (error) {
      console.error('Error loading licence history:', error);
      setFailed(true);
    } finally {
      setIsLoading(false);
    }
  }, []);
  /** Read again, with the page showing that it is loading. */
  const reload = useCallback(() => {
    setIsLoading(true);
    setFailed(false);
    return load();
  }, [load]);

  useEffect(() => {
    if (!authLoading && canView) load();
  }, [authLoading, canView, load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events
      .filter((e) => type === 'all' || e.event === type)
      .filter((e) => !q || [e.licenceNo, e.type, e.scope, e.user].some((v) => (v ?? '').toLowerCase().includes(q)));
  }, [events, search, type]);

  if (!authLoading && !canView) return <AccessDenied what="view licence history" />;
  if (authLoading || isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }
  if (failed) return <LoadFailed what="licence history" onRetry={reload} />;

  const count = (event: EventType) => events.filter((e) => e.event === event).length;
  const columns: ListColumn<HistoryEvent>[] = [
    { header: 'Date', className: 'whitespace-nowrap', cell: (e) => format(e.date, 'dd MMM yyyy') },
    { header: 'Licence Type', mobile: 'title', cell: (e) => <span className="font-medium">{e.type}</span> },
    { header: 'Applies To', className: 'min-w-[11rem]', cell: (e) => <ClampedText text={e.scope} lines={2} /> },
    { header: 'Licence No.', className: 'whitespace-nowrap', cell: (e) => <span className="font-mono">{e.licenceNo}</span> },
    { header: 'Event', mobile: 'aside', cell: (e) => <StatusBadge status={e.event} tone={TONE[e.event]} /> },
    { header: 'By', cell: (e) => e.user },
    { header: 'Details', cell: (e) => e.details || '—' },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        icon={History}
        title="Licence History"
        actions={
          <Button variant="outline" size="sm" onClick={reload} className="gap-1.5">
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        }
      />
      <FigureStrip
        className="grid-cols-2 sm:grid-cols-4"
        selected={type}
        onSelect={setType}
        figures={[
          { key: 'all' as EventType, label: 'Total Events', value: events.length, color: 'text-slate-700' },
          { key: 'Added', label: 'Added', value: count('Added'), color: 'text-slate-500' },
          { key: 'Renewal Applied', label: 'Applied', value: count('Renewal Applied'), color: 'text-blue-600' },
          { key: 'Renewed', label: 'Renewed', value: count('Renewed'), color: 'text-emerald-600' },
        ]}
      />
      <TableCard
        title="Activity Log"
        icon={History}
        count={filtered.length}
        total={events.length}
        noun="event"
        toolbar={<SearchInput value={search} onChange={setSearch} placeholder="Search licence no., type, project, person…" className="sm:max-w-sm" />}
      >
        <div className="p-3 sm:p-0">
          <DataList rows={filtered} columns={columns} frameless empty={<EmptyList icon={History}>No history events found.</EmptyList>} />
        </div>
      </TableCard>
    </div>
  );
}
