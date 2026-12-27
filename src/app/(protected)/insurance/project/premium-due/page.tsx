'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { collection, doc, getDocs, updateDoc } from 'firebase/firestore';
import { CalendarClock, CheckCircle2, Download, RefreshCw, RotateCw, XCircle } from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { actorFromUser, withUpdateAudit } from '@/lib/audit-fields';
import type { ProjectInsurancePolicy } from '@/lib/types';
import {
  daysUntil,
  formatDay,
  formatInr,
  isProjectRenewable,
  isProjectTracked,
  PROJECT_STATE_LABEL,
  projectPolicyState,
  relativeDays,
  toDate,
  type ProjectPolicyState,
} from '@/lib/insurance';
import { completeAllTasks, logInsurance, PROJECT_POLICIES } from '@/lib/insurance-service';
import { exportRowsToExcel } from '@/lib/report-excel';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { CellLink, DataList, type ListColumn } from '@/components/shared/data-list';
import { FilterBar } from '@/components/shared/filter-bar';
import { PageHeader } from '@/components/shared/page-header';
import { TableCard } from '@/components/shared/table-card';
import { ProjectRenewalDialog } from '@/components/insurance/ProjectRenewalDialog';
import { AccessDenied, EmptyList, FigureStrip, LoadFailed, ProjectStateBadge } from '@/components/insurance/insurance-ui';
import { cn } from '@/lib/utils';

type Show = 'needed' | 'all' | 'expired' | 'expiring' | 'active';
type Row = ProjectInsurancePolicy & { _state: ProjectPolicyState; _end: Date | null };

const ORDER: Record<ProjectPolicyState, number> = { expired: 0, expiring: 1, active: 2, 'not-required': 3, closed: 4 };

/**
 * Project and property cover to renew: fire, CAR, WC and the rest. It opens on what has expired or
 * runs out within 30 days; live cover is a filter away and can be renewed early.
 *
 * Policies stored as Expired used to be left out here while the dashboard counted them, so an
 * expired fire policy was reported as needing action and could not be found to renew.
 */
export default function ProjectRenewalsDuePage() {
  const { toast } = useToast();
  const router = useRouter();
  const { user } = useAuth();
  const { can, isLoading: authLoading } = useAuthorization();
  const canView = can('View', 'Insurance.Project Insurance');
  const canEdit = can('Edit', 'Insurance.Project Insurance');
  const canRenew = can('Renew', 'Insurance.Project Insurance');
  const canMarkNotRequired = can('Mark as Not Required', 'Insurance.Project Insurance');

  const [policies, setPolicies] = useState<ProjectInsurancePolicy[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [show, setShow] = useState<Show>('needed');
  const [category, setCategory] = useState('all');
  const [renewing, setRenewing] = useState<ProjectInsurancePolicy | null>(null);
  const [retiring, setRetiring] = useState<ProjectInsurancePolicy | null>(null);

  const load = useCallback(async () => {
    try {
      const snap = await getDocs(collection(db, PROJECT_POLICIES));
      setPolicies(snap.docs.map((d) => ({ id: d.id, ...d.data() } as ProjectInsurancePolicy)).filter(isProjectTracked));
    } catch (error) {
      console.error('Error loading project renewals:', error);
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

  const rows = useMemo<Row[]>(() => {
    const now = new Date();
    return policies
      .map((p) => ({ ...p, _state: projectPolicyState(p, now), _end: toDate(p.insured_until) }))
      .sort((a, b) => ORDER[a._state] - ORDER[b._state] || (a._end?.getTime() ?? 0) - (b._end?.getTime() ?? 0));
  }, [policies]);

  const categories = useMemo(() => [...new Set(rows.map((p) => p.policy_category).filter(Boolean))].sort(), [rows]);
  const inCategory = useMemo(() => rows.filter((p) => category === 'all' || p.policy_category === category), [rows, category]);
  const count = (s: ProjectPolicyState) => inCategory.filter((p) => p._state === s).length;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inCategory
      .filter((p) => show === 'all' || (show === 'needed' ? isProjectRenewable(p._state) : p._state === show))
      .filter((p) => !q || [p.assetName, p.policy_no, p.insurance_company, p.policy_category].some((v) => (v ?? '').toLowerCase().includes(q)));
  }, [inCategory, show, search]);

  if (!authLoading && !canView) return <AccessDenied what="view project renewals" />;
  if (authLoading || isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }
  if (failed) return <LoadFailed what="project renewals" onRetry={reload} />;

  const markNotRequired = async () => {
    const actor = actorFromUser(user);
    if (!retiring || !user || !actor) return;
    try {
      // "Mark as Not Required" alone may change nothing but the status.
      await updateDoc(doc(db, PROJECT_POLICIES, retiring.id), { status: 'Not Required', ...(canEdit ? withUpdateAudit(actor) : {}) });
      await completeAllTasks(retiring.id, user, 'Policy marked Not Required.').catch((e) => console.warn('Policy saved, but its tasks could not be closed:', e));
      await logInsurance(user, 'Mark Project Policy Not Required', { id: retiring.id, ref: retiring.policy_no }, { asset: retiring.assetName, category: retiring.policy_category });
      toast({ title: 'Updated', description: `${retiring.policy_no} is marked as not required.` });
      reload();
    } catch (error) {
      console.error('Error updating project policy:', error);
      toast({ title: 'Error', description: 'Failed to update the policy.', variant: 'destructive' });
      throw error;
    }
  };

  const exportList = () =>
    exportRowsToExcel('Project Renewals Due', filtered.map((p) => ({
      'Project / Property': p.assetName,
      Category: p.policy_category,
      'Policy No.': p.policy_no,
      Insurer: p.insurance_company,
      Premium: p.premium || 0,
      'Sum Insured': p.sum_insured || 0,
      'Insured Until': formatDay(p._end),
      'Days Left': p._end ? daysUntil(p._end) : '',
      Status: PROJECT_STATE_LABEL[p._state],
    })));

  const columns: ListColumn<Row>[] = [
    // A phone card with buttons is not itself a tap target, so its title is the way to the policy.
    { header: 'Project / Property', mobile: 'title', className: 'min-w-[12rem]', cell: (p) => <CellLink href={`/insurance/project/policy/${p.id}`} className="line-clamp-2 font-medium hover:underline">{p.assetName}</CellLink> },
    { header: 'Category', cell: (p) => p.policy_category || '—' },
    { header: 'Policy No.', className: 'whitespace-nowrap', cell: (p) => <span className="font-mono">{p.policy_no || '—'}</span> },
    { header: 'Insurer', cell: (p) => p.insurance_company || '—' },
    { header: 'Premium', align: 'right', className: 'whitespace-nowrap tabular-nums', cell: (p) => formatInr(p.premium) },
    { header: 'Insured Until', className: 'whitespace-nowrap', cell: (p) => formatDay(p._end) },
    {
      header: 'Days Left', className: 'whitespace-nowrap',
      cell: (p) => (p._end ? <span className={cn(p._state === 'expired' ? 'text-red-600' : p._state === 'expiring' && 'text-amber-700')}>{relativeDays(p._end)}</span> : '—'),
    },
    { header: 'Status', mobile: 'aside', cell: (p) => <ProjectStateBadge state={p._state} /> },
    ...(canRenew || canMarkNotRequired ? [{
      header: 'Action', align: 'right' as const, mobile: 'footer' as const,
      cell: (p: Row) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {canRenew && (
            <Button type="button" size="sm" variant={isProjectRenewable(p._state) ? 'default' : 'outline'} className="h-7 gap-1 text-xs" onClick={() => setRenewing(p)}>
              <RotateCw className="h-3 w-3" /> {isProjectRenewable(p._state) ? 'Renew' : 'Renew early'}
            </Button>
          )}
          {canMarkNotRequired && (
            <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => setRetiring(p)}>
              <XCircle className="h-3 w-3" /> Not Required
            </Button>
          )}
        </div>
      ),
    }] : []),
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        icon={CalendarClock}
        title="Project Renewals Due"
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
      <FigureStrip
        className="grid-cols-2 sm:grid-cols-4"
        selected={show}
        onSelect={(key) => setShow(key === 'all' ? 'needed' : key)}
        figures={[
          { key: 'needed', label: 'Need Renewal', value: count('expired') + count('expiring'), color: 'text-slate-700' },
          { key: 'expired', label: 'Expired', value: count('expired'), color: 'text-red-600' },
          { key: 'expiring', label: 'Expiring (30d)', value: count('expiring'), color: 'text-amber-600' },
          { key: 'active', label: 'Active', value: count('active'), color: 'text-emerald-600' },
        ]}
      />
      <TableCard
        title="Policies to Renew"
        icon={CalendarClock}
        count={filtered.length}
        total={rows.length}
        toolbar={
          <FilterBar
            search={{ value: search, onChange: setSearch, placeholder: 'Search asset, policy no., insurer…' }}
            activeCount={(show !== 'needed' ? 1 : 0) + (category !== 'all' ? 1 : 0)}
            onClear={() => { setSearch(''); setShow('needed'); setCategory('all'); }}
          >
            <Select value={show} onValueChange={(v) => setShow(v as Show)}>
              <SelectTrigger aria-label="Status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="needed">Need Renewal</SelectItem>
                <SelectItem value="expired">Expired</SelectItem>
                <SelectItem value="expiring">Expiring (30d)</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="all">All Policies</SelectItem>
              </SelectContent>
            </Select>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger aria-label="Category"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Categories</SelectItem>
                {categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </FilterBar>
        }
      >
        <div className="p-3 sm:p-0">
          <DataList
            rows={filtered}
            columns={columns}
            frameless
            dense
            onRowClick={(p) => router.push(`/insurance/project/policy/${p.id}`)}
            empty={<EmptyList icon={CheckCircle2}>{show === 'needed' && !search ? 'Nothing needs renewing in the next 30 days.' : 'No policies match your filters.'}</EmptyList>}
          />
        </div>
      </TableCard>

      {renewing && (
        <ProjectRenewalDialog isOpen onOpenChange={(o) => { if (!o) setRenewing(null); }} policy={renewing} onSuccess={reload} />
      )}
      <ConfirmDialog
        open={!!retiring}
        onOpenChange={(o) => { if (!o) setRetiring(null); }}
        title={`Mark ${retiring?.policy_no ?? 'the policy'} as not required?`}
        description="It leaves this list: no renewal is expected, and its open tasks are closed. Its history stays."
        confirmLabel="Mark Not Required"
        onConfirm={markNotRequired}
      />
    </div>
  );
}
