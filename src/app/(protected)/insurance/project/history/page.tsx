'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { format } from 'date-fns';
import { History, RefreshCw } from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuthorization } from '@/hooks/useAuthorization';
import { formatDay, formatInr, renewalPeriods, toDate } from '@/lib/insurance';
import { PROJECT_POLICIES } from '@/lib/insurance-service';
import type { ProjectInsurancePolicy, ProjectPolicyRenewal, User } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ClampedText } from '@/components/shared/clamped-text';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { SearchInput } from '@/components/shared/filter-bar';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { AccessDenied, EmptyList, FigureStrip, LoadFailed } from '@/components/insurance/insurance-ui';

type EventType = 'Policy Created' | 'Policy Renewed';

interface HistoryEvent {
  id: string;
  date: Date;
  policyNo: string;
  assetName: string;
  category: string;
  eventType: EventType;
  user: string;
  details: string;
}

/** The terms one period ran on, whether it is the policy's current one or one a renewal replaced. */
interface Terms { policyNo: string; insurer: string; premium: number | null; sumInsured: number | null; from: unknown; until: unknown }

/**
 * Everything one policy went through. A renewal's entry keeps the period it *replaced*, so the
 * premium it was renewed at is the next period's. This page used to print the old premium as the
 * renewed one, and dated a policy's creation by the start of whichever period it is on now.
 */
function eventsOf(policy: ProjectInsurancePolicy, history: ProjectPolicyRenewal[], nameOf: (id?: string | null) => string | undefined): HistoryEvent[] {
  const current: Terms = {
    policyNo: policy.policy_no, insurer: policy.insurance_company, premium: policy.premium ?? null, sumInsured: policy.sum_insured ?? null,
    from: policy.insurance_start_date, until: policy.insured_until,
  };
  const periods = renewalPeriods(history, current, (h): Terms => ({
    policyNo: h.policyNo, insurer: h.insuranceCompany || policy.insurance_company, premium: h.premium ?? null, sumInsured: h.sumInsured ?? null, from: h.startDate, until: h.endDate,
  }));
  return periods.flatMap(({ period, boughtBy }, i): HistoryEvent[] => {
    const base = { policyNo: period.policyNo || policy.policy_no, assetName: policy.assetName, category: policy.policy_category };
    const cover = `${formatDay(period.from)} – ${formatDay(period.until)}`;
    if (boughtBy) {
      const before = periods[i + 1]?.period.premium;
      const date = toDate(boughtBy.renewalDate);
      return date ? [{
        ...base, id: `renew-${policy.id}-${boughtBy.id}`, date, eventType: 'Policy Renewed',
        user: boughtBy.renewedByName || nameOf(boughtBy.renewedBy) || 'Unknown',
        details: [`${formatInr(period.premium)} for ${cover}`, before != null && before !== period.premium && `was ${formatInr(before)}`, period.insurer].filter(Boolean).join(' · '),
      }] : [];
    }
    const date = toDate(policy.createdAt) ?? toDate(period.from);
    return date ? [{
      ...base, id: `create-${policy.id}`, date, eventType: 'Policy Created',
      user: policy.createdByName || nameOf(policy.createdBy) || 'Not recorded',
      details: [`Sum insured ${formatInr(period.sumInsured)}`, `cover ${cover}`, period.insurer].filter(Boolean).join(' · '),
    }] : [];
  });
}

export default function ProjectInsuranceHistoryPage() {
  // The same check as personal history; the security rules refuse these reads to anyone else.
  const { can, isLoading: authLoading } = useAuthorization();
  const canView = can('View History', 'Insurance.Project Insurance') || can('View', 'Insurance.Project Insurance');
  const [events, setEvents] = useState<HistoryEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [type, setType] = useState<EventType | 'all'>('all');

  const load = useCallback(async () => {
    try {
      const [policiesSnap, usersSnap] = await Promise.all([
        // Not ordered by a field: Firestore silently drops documents missing the ordered field.
        getDocs(collection(db, PROJECT_POLICIES)),
        getDocs(collection(db, 'users')),
      ]);
      const names = new Map(usersSnap.docs.map((d) => [d.id, (d.data() as User).name]));
      const all = await Promise.all(policiesSnap.docs.map(async (d) => {
        const history = await getDocs(collection(db, PROJECT_POLICIES, d.id, 'history'));
        return eventsOf(
          { id: d.id, ...d.data() } as ProjectInsurancePolicy,
          history.docs.map((h) => ({ id: h.id, ...h.data() } as ProjectPolicyRenewal)),
          (id) => (id ? names.get(id) : undefined),
        );
      }));
      setEvents(all.flat().sort((a, b) => b.date.getTime() - a.date.getTime()));
    } catch (error) {
      console.error('Error loading project insurance history:', error);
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
      .filter((e) => type === 'all' || e.eventType === type)
      .filter((e) => !q || [e.policyNo, e.assetName, e.category, e.user].some((v) => (v ?? '').toLowerCase().includes(q)));
  }, [events, search, type]);

  if (!authLoading && !canView) return <AccessDenied what="view project insurance history" />;
  if (authLoading || isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }
  if (failed) return <LoadFailed what="project insurance history" onRetry={reload} />;

  const columns: ListColumn<HistoryEvent>[] = [
    { header: 'Date & Time', className: 'whitespace-nowrap', cell: (e) => format(e.date, 'dd MMM yyyy, HH:mm') },
    { header: 'Project / Property', mobile: 'title', className: 'min-w-[12rem]', cell: (e) => <ClampedText text={e.assetName} lines={2} className="font-medium" /> },
    { header: 'Category', cell: (e) => e.category || '—' },
    { header: 'Policy No.', className: 'whitespace-nowrap', cell: (e) => <span className="font-mono">{e.policyNo || '—'}</span> },
    { header: 'Event', mobile: 'aside', cell: (e) => <StatusBadge status={e.eventType} /> },
    { header: 'By', cell: (e) => e.user },
    { header: 'Details', cell: (e) => e.details },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        icon={History}
        title="Project Insurance History"
        actions={
          <Button variant="outline" size="sm" onClick={reload} className="gap-1.5">
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        }
      />
      <FigureStrip
        className="grid-cols-3"
        selected={type}
        onSelect={(key) => setType(key as EventType | 'all')}
        figures={[
          { key: 'all', label: 'Total Events', value: events.length, color: 'text-slate-700' },
          { key: 'Policy Created', label: 'Policies Created', value: events.filter((e) => e.eventType === 'Policy Created').length, color: 'text-emerald-600' },
          { key: 'Policy Renewed', label: 'Renewals', value: events.filter((e) => e.eventType === 'Policy Renewed').length, color: 'text-blue-600' },
        ]}
      />
      <TableCard
        title="Activity Log"
        icon={History}
        count={filtered.length}
        total={events.length}
        noun="event"
        toolbar={<SearchInput value={search} onChange={setSearch} placeholder="Search policy no., asset, category, person…" className="sm:max-w-sm" />}
      >
        <div className="p-3 sm:p-0">
          <DataList rows={filtered} columns={columns} frameless empty={<EmptyList icon={History}>No history events found.</EmptyList>} />
        </div>
      </TableCard>
    </div>
  );
}
