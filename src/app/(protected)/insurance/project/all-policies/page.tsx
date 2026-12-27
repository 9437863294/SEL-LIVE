'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { collection, getDocs } from 'firebase/firestore';
import { Download, Files, RefreshCw } from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuthorization } from '@/hooks/useAuthorization';
import type { ProjectInsurancePolicy } from '@/lib/types';
import { formatDay, formatInr, PROJECT_STATE_LABEL, projectPolicyState, toDate, type ProjectPolicyState } from '@/lib/insurance';
import { PROJECT_POLICIES } from '@/lib/insurance-service';
import { exportRowsToExcel } from '@/lib/report-excel';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ClampedText } from '@/components/shared/clamped-text';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { FilterBar } from '@/components/shared/filter-bar';
import { PageHeader } from '@/components/shared/page-header';
import { TableCard } from '@/components/shared/table-card';
import { AccessDenied, EmptyList, LoadFailed, ProjectStateBadge } from '@/components/insurance/insurance-ui';
import { cn } from '@/lib/utils';

type Row = ProjectInsurancePolicy & { _state: ProjectPolicyState };

const NO_FILTERS = { assetName: 'all', insurance_company: 'all', policy_category: 'all', status: 'all' };

export default function AllProjectPoliciesPage() {
  const router = useRouter();
  const { can, isLoading: authLoading } = useAuthorization();
  const canView = can('View', 'Insurance.Project Insurance');

  const [policies, setPolicies] = useState<Row[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState(NO_FILTERS);

  const load = useCallback(async () => {
    try {
      // Sorted here, not by orderBy: Firestore drops documents that lack the ordered field.
      const snap = await getDocs(collection(db, PROJECT_POLICIES));
      const now = new Date();
      setPolicies(snap.docs
        .map((d) => { const p = { id: d.id, ...d.data() } as ProjectInsurancePolicy; return { ...p, _state: projectPolicyState(p, now) }; })
        .sort((a, b) => (toDate(b.insurance_start_date)?.getTime() ?? 0) - (toDate(a.insurance_start_date)?.getTime() ?? 0)));
    } catch (error) {
      console.error('Error loading project policies:', error);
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

  const options = useMemo(() => {
    const of = (pick: (p: Row) => string) => [...new Set(policies.map(pick).filter(Boolean))].sort();
    return {
      assetName: of((p) => p.assetName),
      insurance_company: of((p) => p.insurance_company),
      policy_category: of((p) => p.policy_category),
      status: of((p) => PROJECT_STATE_LABEL[p._state]),
    };
  }, [policies]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return policies
      .filter((p) => filters.assetName === 'all' || p.assetName === filters.assetName)
      .filter((p) => filters.insurance_company === 'all' || p.insurance_company === filters.insurance_company)
      .filter((p) => filters.policy_category === 'all' || p.policy_category === filters.policy_category)
      .filter((p) => filters.status === 'all' || PROJECT_STATE_LABEL[p._state] === filters.status)
      .filter((p) => !q || [p.policy_no, p.assetName, p.insurance_company, p.broker_name].some((v) => (v ?? '').toLowerCase().includes(q)));
  }, [policies, filters, search]);

  if (!authLoading && !canView) return <AccessDenied what="view project insurance policies" />;
  if (authLoading || isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }
  if (failed) return <LoadFailed what="project policies" onRetry={reload} />;

  const exportList = () =>
    exportRowsToExcel('All Project Policies', filtered.map((p) => ({
      'Project / Property': p.assetName,
      Category: p.policy_category,
      'Policy No.': p.policy_no,
      Insurer: p.insurance_company,
      Premium: p.premium || 0,
      'Sum Insured': p.sum_insured || 0,
      'Cover From': formatDay(p.insurance_start_date),
      'Insured Until': formatDay(p.insured_until),
      Status: PROJECT_STATE_LABEL[p._state],
      Broker: p.broker_name || '',
    })));

  const columns: ListColumn<Row>[] = [
    { header: 'Project / Property', mobile: 'title', className: 'min-w-[12rem]', cell: (p) => <ClampedText text={p.assetName} lines={2} className="font-medium" /> },
    { header: 'Category', cell: (p) => p.policy_category || '—' },
    { header: 'Policy No.', className: 'whitespace-nowrap', cell: (p) => <span className="font-mono">{p.policy_no || '—'}</span> },
    { header: 'Insurer', cell: (p) => p.insurance_company || '—' },
    { header: 'Premium', align: 'right', className: 'whitespace-nowrap tabular-nums', cell: (p) => formatInr(p.premium) },
    { header: 'Sum Insured', align: 'right', className: 'whitespace-nowrap tabular-nums', cell: (p) => formatInr(p.sum_insured) },
    { header: 'Cover From', className: 'whitespace-nowrap', cell: (p) => formatDay(p.insurance_start_date) },
    {
      header: 'Insured Until', className: 'whitespace-nowrap',
      cell: (p) => <span className={cn(p._state === 'expired' ? 'font-medium text-red-600' : p._state === 'expiring' && 'font-medium text-amber-700')}>{formatDay(p.insured_until)}</span>,
    },
    { header: 'Status', mobile: 'aside', cell: (p) => <ProjectStateBadge state={p._state} /> },
  ];

  const FILTERS = [
    ['assetName', 'All Assets', 'Asset'],
    ['insurance_company', 'All Insurers', 'Insurer'],
    ['policy_category', 'All Categories', 'Category'],
    ['status', 'All Statuses', 'Status'],
  ] as const;

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Files}
        title="All Project Policies"
        actions={
          <>
            <Button variant="outline" size="sm" onClick={exportList} disabled={filtered.length === 0} className="gap-1.5">
              <Download className="h-3.5 w-3.5" /> Export
            </Button>
            <Button variant="outline" size="sm" onClick={reload} className="gap-1.5">
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </Button>
          </>
        }
      />
      <TableCard
        title="Project Policies"
        icon={Files}
        count={filtered.length}
        total={policies.length}
        toolbar={
          <FilterBar
            search={{ value: search, onChange: setSearch, placeholder: 'Search policy no., asset, insurer, broker…' }}
            activeCount={Object.values(filters).filter((v) => v !== 'all').length}
            onClear={() => { setSearch(''); setFilters(NO_FILTERS); }}
          >
            {FILTERS.map(([key, all, label]) => (
              <Select key={key} value={filters[key]} onValueChange={(v) => setFilters((f) => ({ ...f, [key]: v }))}>
                <SelectTrigger aria-label={label}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{all}</SelectItem>
                  {options[key].map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
                </SelectContent>
              </Select>
            ))}
          </FilterBar>
        }
      >
        <div className="p-3 sm:p-0">
          <DataList
            rows={filtered}
            columns={columns}
            frameless
            onRowClick={(p) => router.push(`/insurance/project/policy/${p.id}`)}
            empty={<EmptyList icon={Files}>{policies.length ? 'No policies match your filters.' : 'No project policies yet.'}</EmptyList>}
          />
        </div>
      </TableCard>
    </div>
  );
}
