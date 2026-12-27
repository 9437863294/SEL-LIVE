'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { collection, deleteDoc, doc, getDoc, getDocs, updateDoc, writeBatch } from 'firebase/firestore';
import { Edit, ExternalLink, Printer, RotateCcw, Trash2, XCircle } from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { actorFromUser, formatCreatedBy, formatUpdatedBy, withUpdateAudit } from '@/lib/audit-fields';
import type { ProjectInsurancePolicy, ProjectPolicyRenewal } from '@/lib/types';
import {
  annualisedProjectPremium,
  canRenewProject,
  daysUntil,
  formatDay,
  formatInr,
  isProjectRenewable,
  isProjectTracked,
  periodStanding,
  PROJECT_STATE_LABEL,
  projectPeriodMonths,
  projectPolicyState,
  relativeDays,
  renewalPeriods,
  toDate,
} from '@/lib/insurance';
import { completeAllTasks, logInsurance, PROJECT_POLICIES } from '@/lib/insurance-service';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ClampedText } from '@/components/shared/clamped-text';
import { CompanyLetterhead } from '@/components/shared/company-letterhead';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { PageHeader } from '@/components/shared/page-header';
import { TableCard } from '@/components/shared/table-card';
import { ProjectRenewalDialog } from '@/components/insurance/ProjectRenewalDialog';
import { AccessDenied, AttachmentList, Fact, LoadFailed, PeriodBadge, ProjectStateBadge } from '@/components/insurance/insurance-ui';

interface PeriodTerms {
  policyNo: string;
  insurer: string;
  premium: number | null;
  sumInsured: number | null;
  from: unknown;
  until: unknown;
}

interface PeriodRow extends PeriodTerms {
  id: string;
  current: boolean;
  /** The renewal that bought the period; null for the one the policy was first recorded with. */
  renewal: ProjectPolicyRenewal | null;
}

const termsReplacedBy = (h: ProjectPolicyRenewal): PeriodTerms => ({
  policyNo: h.policyNo, insurer: h.insuranceCompany || '', premium: h.premium ?? null, sumInsured: h.sumInsured ?? null, from: h.startDate, until: h.endDate,
});

const periodLength = (months: number) => {
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y && `${y} year${y === 1 ? '' : 's'}`, m && `${m} month${m === 1 ? '' : 's'}`].filter(Boolean).join(' ');
};

/** One project or property policy: its cover now, every period it has run, its documents, and renewing it. */
export default function ProjectPolicyPage() {
  const { policyId } = useParams() as { policyId: string };
  const router = useRouter();
  const { toast } = useToast();
  const { user } = useAuth();
  const { can, isLoading: authLoading } = useAuthorization();
  const canView = can('View', 'Insurance.Project Insurance');
  const canEdit = can('Edit', 'Insurance.Project Insurance');
  const canDelete = can('Delete', 'Insurance.Project Insurance');
  const canRenew = can('Renew', 'Insurance.Project Insurance');
  const canMarkNotRequired = can('Mark as Not Required', 'Insurance.Project Insurance');

  const [policy, setPolicy] = useState<ProjectInsurancePolicy | null>(null);
  const [history, setHistory] = useState<ProjectPolicyRenewal[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<'renew' | 'delete' | 'not-required' | null>(null);

  const load = useCallback(async () => {
    try {
      const snap = await getDoc(doc(db, PROJECT_POLICIES, policyId));
      if (!snap.exists()) {
        toast({ title: 'Error', description: 'Policy not found.', variant: 'destructive' });
        router.push('/insurance/project');
        return;
      }
      const historySnap = await getDocs(collection(db, PROJECT_POLICIES, policyId, 'history'));
      setPolicy({ id: snap.id, ...snap.data() } as ProjectInsurancePolicy);
      setHistory(historySnap.docs.map((d) => ({ id: d.id, ...d.data() } as ProjectPolicyRenewal)));
    } catch (error) {
      console.error('Error loading project policy:', error);
      setFailed(true);
    } finally {
      setIsLoading(false);
    }
  }, [policyId, router, toast]);
  /** Read again, with the page showing that it is loading. */
  const reload = useCallback(() => {
    setIsLoading(true);
    setFailed(false);
    return load();
  }, [load]);

  useEffect(() => {
    if (!authLoading && canView) load();
  }, [authLoading, canView, load]);

  const periods = useMemo<PeriodRow[]>(() => {
    if (!policy) return [];
    const now: PeriodTerms = {
      policyNo: policy.policy_no, insurer: policy.insurance_company, premium: policy.premium ?? null, sumInsured: policy.sum_insured ?? null,
      from: policy.insurance_start_date, until: policy.insured_until,
    };
    return renewalPeriods(history, now, termsReplacedBy).map((row, i) => ({ id: String(i), ...row.period, current: row.current, renewal: row.boughtBy }));
  }, [policy, history]);

  if (!authLoading && !canView) return <AccessDenied what="view project insurance" />;
  if (authLoading || isLoading) {
    return (
      <div className="w-full space-y-4">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-48 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }
  if (failed || !policy) return <LoadFailed what="the policy" onRetry={reload} />;

  const state = projectPolicyState(policy);
  const until = toDate(policy.insured_until);
  const months = projectPeriodMonths(policy);
  const updatedLine = formatUpdatedBy(policy);
  /** The period still running after an early renewal; a claim today is on its policy number, not the new one. */
  const runningBefore = periods.find((r) => !r.current && periodStanding(r.from, r.until) === 'running');

  const markNotRequired = async () => {
    const actor = actorFromUser(user);
    if (!user || !actor) return;
    try {
      // "Mark as Not Required" alone may change nothing but the status.
      await updateDoc(doc(db, PROJECT_POLICIES, policy.id), { status: 'Not Required', ...(canEdit ? withUpdateAudit(actor) : {}) });
      await completeAllTasks(policy.id, user, 'Policy marked Not Required.').catch((e) => console.warn('Policy saved, but its tasks could not be closed:', e));
      await logInsurance(user, 'Mark Project Policy Not Required', { id: policy.id, ref: policy.policy_no }, { asset: policy.assetName, category: policy.policy_category });
      toast({ title: 'Updated', description: `${policy.policy_no} is marked as not required.` });
      reload();
    } catch (error) {
      console.error('Error updating project policy:', error);
      toast({ title: 'Error', description: 'Failed to update the policy.', variant: 'destructive' });
      throw error;
    }
  };

  const remove = async () => {
    try {
      // Firestore does not cascade: remove the renewal history first so nothing is left orphaned.
      const batch = writeBatch(db);
      history.forEach((h) => batch.delete(doc(db, PROJECT_POLICIES, policy.id, 'history', h.id)));
      await batch.commit();
      await deleteDoc(doc(db, PROJECT_POLICIES, policy.id));
      if (user) {
        await completeAllTasks(policy.id, user, 'The policy was deleted.').catch((e) => console.warn('Policy deleted, but its tasks could not be closed:', e));
        await logInsurance(user, 'Delete Project Policy', { id: policy.id, ref: policy.policy_no }, {
          asset: policy.assetName, category: policy.policy_category, renewalsRemoved: history.length,
        });
      }
      toast({ title: 'Policy deleted', description: `${policy.policy_no} has been removed.` });
      router.push(`/insurance/project/${policy.assetId}`);
    } catch (error) {
      console.error('Error deleting project policy:', error);
      toast({ title: 'Error', description: 'Failed to delete the policy.', variant: 'destructive' });
      throw error;
    }
  };

  const columns: ListColumn<PeriodRow>[] = [
    { header: 'Period', mobile: 'title', className: 'whitespace-nowrap', cell: (r) => `${formatDay(r.from)} – ${formatDay(r.until)}` },
    { header: 'Status', mobile: 'aside', cell: (r) => <PeriodBadge row={r}><ProjectStateBadge state={state} /></PeriodBadge> },
    { header: 'Policy No.', className: 'whitespace-nowrap', cell: (r) => <span className="font-mono">{r.policyNo || '—'}</span> },
    { header: 'Insurer', cell: (r) => r.insurer || '—' },
    { header: 'Sum Insured', align: 'right', className: 'whitespace-nowrap tabular-nums', cell: (r) => (r.sumInsured != null ? formatInr(r.sumInsured) : '—') },
    { header: 'Premium', align: 'right', className: 'whitespace-nowrap tabular-nums', cell: (r) => (r.premium != null ? formatInr(r.premium) : '—') },
    { header: 'Renewed On', className: 'whitespace-nowrap', cell: (r) => (r.renewal ? formatDay(r.renewal.renewalDate) : 'First period') },
    { header: 'Renewed By', cell: (r) => r.renewal?.renewedByName || '—' },
    { header: 'Paid On', className: 'whitespace-nowrap', cell: (r) => formatDay(r.renewal?.paymentDate) },
    { header: 'Mode', cell: (r) => r.renewal?.paymentMode || '—' },
    { header: 'Reference', cell: (r) => r.renewal?.referenceNo || '—' },
    { header: 'Remarks', cell: (r) => <ClampedText text={r.renewal?.remarks} lines={2} /> },
    {
      header: 'Copy',
      cell: (r) => (r.renewal?.renewalCopyUrl ? (
        <a href={r.renewal.renewalCopyUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
          Open <ExternalLink className="h-3 w-3" />
        </a>
      ) : '—'),
    },
  ];

  return (
    <>
      <div className="w-full space-y-4">
        {/* On paper the company letterhead replaces the screen header. */}
        <CompanyLetterhead title="Insurance Policy" subtitle={`${policy.policy_category} · ${policy.assetName}`} className="hidden print:block" />
        <PageHeader
          className="print:hidden"
          title={`${policy.policy_category} — ${policy.assetName}`}
          backHref={`/insurance/project/${policy.assetId}`}
          backLabel="Back to the insured asset"
          badge={<ProjectStateBadge state={state} />}
          meta={[
            { label: 'Policy No', value: policy.policy_no },
            { label: 'Insurer', value: policy.insurance_company },
          ]}
          actions={
            <>
              {canRenew && canRenewProject(state) && (
                <Button size="sm" className="gap-1.5" onClick={() => setOpen('renew')}>
                  <RotateCcw className="h-3.5 w-3.5" /> Renew Policy
                </Button>
              )}
              {canEdit && (
                <Link href={`/insurance/project/edit/${policy.id}`}>
                  <Button size="sm" variant="outline" className="w-full gap-1.5"><Edit className="h-3.5 w-3.5" /> Edit</Button>
                </Link>
              )}
              {canMarkNotRequired && isProjectTracked(policy) && (
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setOpen('not-required')}>
                  <XCircle className="h-3.5 w-3.5" /> Not Required
                </Button>
              )}
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" /> Print
              </Button>
              {canDelete && (
                <Button size="sm" variant="outline" className="gap-1.5 text-destructive hover:text-destructive" onClick={() => setOpen('delete')}>
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </Button>
              )}
            </>
          }
        />

        {state === 'expired' && (
          <div className="rounded-xl border border-rose-200 bg-rose-50/60 px-4 py-3 text-sm text-rose-800">
            {until && daysUntil(until) < 0 ? `Cover ended on ${formatDay(until)}.` : 'This policy is marked expired.'} {policy.assetName} has no {policy.policy_category} cover under this policy until it is renewed.
          </div>
        )}
        {state === 'expiring' && until && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-sm text-amber-800">
            Cover ends on {formatDay(until)} ({relativeDays(until)}). Renew it before then so there is no gap.
          </div>
        )}

        {runningBefore && (
          <div className="rounded-xl border border-sky-200 bg-sky-50/60 px-4 py-3 text-sm text-sky-800">
            Renewed early: the period below starts on {formatDay(policy.insurance_start_date)}. Until then cover runs under policy {runningBefore.policyNo}, to {formatDay(runningBefore.until)}.
          </div>
        )}

        <Card>
          <CardHeader><CardTitle>Policy Summary</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-5 md:grid-cols-3 lg:grid-cols-4">
            <Fact label="Project / Property">
              <Link href={`/insurance/project/${policy.assetId}`} className="text-primary hover:underline">{policy.assetName}</Link>
            </Fact>
            <Fact label="Category">{policy.policy_category || '—'}</Fact>
            <Fact label="Status">{PROJECT_STATE_LABEL[state]}</Fact>
            <Fact label="Insurer">{policy.insurance_company || '—'}</Fact>
            <Fact label="Sum Insured">{formatInr(policy.sum_insured)}</Fact>
            <Fact label="Premium">{formatInr(policy.premium)}</Fact>
            {months > 12 && <Fact label="Premium a Year">{formatInr(annualisedProjectPremium(policy))}</Fact>}
            <Fact label="Cover From">{formatDay(policy.insurance_start_date)}</Fact>
            <Fact label="Insured Until">{formatDay(until)}</Fact>
            <Fact label="Period">{periodLength(months)}</Fact>
            <Fact label="Broker / Agent">{policy.broker_name || '—'}</Fact>
            <Fact label="Renewals Recorded">{history.length}</Fact>
            <Fact label="Recorded">{formatCreatedBy(policy)}</Fact>
            {updatedLine && <Fact label="Last Edited">{updatedLine}</Fact>}
            {policy.remarks && <Fact label="Remarks" className="col-span-2 md:col-span-3 lg:col-span-4"><span className="font-normal">{policy.remarks}</span></Fact>}
          </CardContent>
        </Card>

        <Card className="print:hidden">
          <CardHeader><CardTitle>Documents</CardTitle></CardHeader>
          <CardContent><AttachmentList attachments={policy.attachments ?? []} /></CardContent>
        </Card>

        <TableCard title="Policy Periods" count={periods.length} noun="period" scroll="natural">
          <div className="p-3 sm:p-0">
            <DataList rows={periods} columns={columns} frameless dense rowClassName={(r) => (r.current ? 'bg-muted/40' : undefined)} />
          </div>
        </TableCard>
      </div>

      {canRenew && (
        <ProjectRenewalDialog isOpen={open === 'renew'} onOpenChange={(o) => setOpen(o ? 'renew' : null)} policy={policy} onSuccess={reload} />
      )}
      <ConfirmDialog
        open={open === 'not-required'}
        onOpenChange={(o) => setOpen(o ? 'not-required' : null)}
        title={`Mark ${policy.policy_no} as not required?`}
        description="It stops being tracked: no renewal is expected, and its open tasks are closed. Its history stays."
        confirmLabel="Mark Not Required"
        onConfirm={markNotRequired}
      />
      <ConfirmDialog
        open={open === 'delete'}
        onOpenChange={(o) => setOpen(o ? 'delete' : null)}
        destructive
        title={`Delete policy ${policy.policy_no}?`}
        description={`This permanently removes the policy and its ${history.length} renewal record(s). To keep the history, edit it and set the status to Closed instead.`}
        onConfirm={remove}
      />
    </>
  );
}
