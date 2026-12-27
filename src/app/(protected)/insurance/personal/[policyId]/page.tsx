'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { collection, deleteDoc, doc, getDoc, getDocs, writeBatch } from 'firebase/firestore';
import { BadgeCheck, ChevronDown, Edit, ExternalLink, Loader2, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/hooks/use-toast';
import { useAuthorization } from '@/hooks/useAuthorization';
import { formatCreatedBy, formatUpdatedBy } from '@/lib/audit-fields';
import type { InsurancePolicy, PolicyRenewal } from '@/lib/types';
import {
  annualisedPremium,
  coverPeriodYears,
  currentCoverPeriod,
  dayKey,
  dueState,
  formatDay,
  formatInr,
  graceDays,
  instalmentRegister,
  nextCoverPeriod,
  personalNextDue,
  personalPolicyState,
  policyCoverType,
  policyFrequency,
  premiumSchedule,
  relativeDays,
  SETTLEMENT_TYPES,
  toDate,
  type InstalmentRow,
  type SettlementType,
} from '@/lib/insurance';
import { completeAllTasks, logInsurance, PERSONAL_POLICIES } from '@/lib/insurance-service';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { PageHeader } from '@/components/shared/page-header';
import { TableCard } from '@/components/shared/table-card';
import { RenewalDialog } from '@/components/insurance/RenewalDialog';
import { CoverRenewalDialog } from '@/components/insurance/CoverRenewalDialog';
import { SettlementDialog } from '@/components/insurance/SettlementDialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { AccessDenied, AttachmentList, Fact, InstalmentBadge, PersonalStateBadge } from '@/components/insurance/insurance-ui';
import { cn } from '@/lib/utils';

/** One policy period of renewable cover: the one to renew next, the current one, or one already past. */
interface PeriodRow {
  key: string;
  from: Date | null;
  until: Date | null;
  /** Shown instead of the period when an older payment never recorded one. */
  fallbackLabel?: string;
  status: { label: string; tone: StatusTone };
  renewal: PolicyRenewal | null;
  policyNo: string | null;
  sumInsured: number | null;
  premium: number | null;
  isNext: boolean;
}

const NEXT_PERIOD_STATUS = {
  'due-soon': { label: 'Renewal Due', tone: 'warning' },
  grace: { label: 'In Grace', tone: 'warning' },
  lapsed: { label: 'Expired', tone: 'danger' },
  upcoming: { label: 'Upcoming', tone: 'neutral' },
} as const satisfies Record<string, { label: string; tone: StatusTone }>;

export default function PolicyDetailsPage() {
  const { policyId } = useParams() as { policyId: string };
  const { toast } = useToast();
  const router = useRouter();
  const { user } = useAuth();
  const { can, isLoading: authLoading } = useAuthorization();
  const canView = can('View', 'Insurance.Personal Insurance');
  const canEdit = can('Edit', 'Insurance.Personal Insurance');
  const canDelete = can('Delete', 'Insurance.Personal Insurance');
  const canRenew = can('Renew', 'Insurance.Personal Insurance');

  const [policy, setPolicy] = useState<InsurancePolicy | null>(null);
  const [renewals, setRenewals] = useState<PolicyRenewal[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRenewOpen, setIsRenewOpen] = useState(false);
  /** What the payment dialog opens on: the current premium (both null), a recorded payment, or a paid instalment with none on record. */
  const [editPayment, setEditPayment] = useState<PolicyRenewal | null>(null);
  const [backfillDue, setBackfillDue] = useState<Date | null>(null);
  const openPayment = (target: { payment?: PolicyRenewal; due?: Date } = {}) => {
    setEditPayment(target.payment ?? null);
    setBackfillDue(target.due ?? null);
    setIsRenewOpen(true);
  };
  const [settlementOpen, setSettlementOpen] = useState(false);
  const [settlementType, setSettlementType] = useState<SettlementType | undefined>();
  const [settlementPayment, setSettlementPayment] = useState(false);
  const openSettlement = (type?: SettlementType, payment = false) => {
    setSettlementType(type);
    setSettlementPayment(payment);
    setSettlementOpen(true);
  };
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const fetchPolicyData = useCallback(async () => {
    if (!policyId) return;
    setIsLoading(true);
    try {
      const snap = await getDoc(doc(db, PERSONAL_POLICIES, policyId));
      if (!snap.exists()) {
        toast({ title: 'Error', description: 'Policy not found.', variant: 'destructive' });
        router.push('/insurance/personal');
        return;
      }
      setPolicy({ id: snap.id, ...snap.data() } as InsurancePolicy);
      const renewalsSnap = await getDocs(collection(db, PERSONAL_POLICIES, policyId, 'renewals'));
      setRenewals(
        renewalsSnap.docs
          .map((d) => ({ id: d.id, ...d.data() } as PolicyRenewal))
          .sort((a, b) => (toDate(b.paymentDate)?.getTime() ?? 0) - (toDate(a.paymentDate)?.getTime() ?? 0)),
      );
    } catch (error) {
      console.error('Error fetching policy data:', error);
      toast({ title: 'Error', description: 'Failed to fetch policy details.', variant: 'destructive' });
    } finally {
      setIsLoading(false);
    }
  }, [policyId, router, toast]);

  useEffect(() => {
    if (!authLoading && canView) fetchPolicyData();
  }, [authLoading, canView, fetchPolicyData]);

  const derived = useMemo(() => {
    if (!policy) return null;
    const now = new Date();
    const state = personalPolicyState(policy, now);
    const frequency = policyFrequency(policy);
    const grace = graceDays(frequency, policy.grace_period_days);
    const nextDue = personalNextDue(policy);
    const recordedPaid = renewals.reduce((s, r) => s + (r.amount ?? 0), 0);
    const renewable = policyCoverType(policy) === 'renewal';

    if (renewable) {
      const years = coverPeriodYears(policy);
      const period = currentCoverPeriod(policy);
      const inForce = ['active', 'due-soon', 'grace', 'lapsed'].includes(state);
      const ended = state !== 'active' && state !== 'due-soon';
      const periods: PeriodRow[] = [];
      if (inForce && nextDue) {
        const next = nextCoverPeriod(nextDue, years);
        periods.push({
          key: 'next', from: next.from, until: next.until, status: NEXT_PERIOD_STATUS[dueState(nextDue, now, grace)],
          renewal: null, policyNo: null, sumInsured: null, premium: policy.premium ?? null, isNext: true,
        });
      }
      const untilKey = period.until ? dayKey(period.until) : null;
      const current = untilKey ? renewals.find((r) => { const to = toDate(r.periodTo); return !!to && dayKey(to) === untilKey; }) ?? null : null;
      if (period.until || period.from) {
        periods.push({
          key: 'current', from: period.from, until: period.until,
          status: ended ? { label: 'Ended', tone: 'neutral' } : { label: 'Current', tone: 'success' },
          renewal: current, policyNo: current?.policyNo ?? policy.policy_no, sumInsured: current?.sumInsured ?? policy.sum_insured,
          premium: current?.amount ?? policy.premium ?? null, isNext: false,
        });
      }
      const sortKey = (r: PolicyRenewal) => (toDate(r.periodTo) ?? toDate(r.instalmentDueDate) ?? toDate(r.paymentDate))?.getTime() ?? 0;
      renewals
        .filter((r) => r.id !== current?.id)
        .sort((a, b) => sortKey(b) - sortKey(a))
        .forEach((r) => {
          const from = toDate(r.periodFrom);
          const until = toDate(r.periodTo);
          periods.push({
            key: r.id, from, until,
            fallbackLabel: from && until ? undefined : `Due ${formatDay(r.instalmentDueDate ?? r.paymentDate)}`,
            status: { label: 'Ended', tone: 'neutral' },
            renewal: r, policyNo: r.policyNo ?? null, sumInsured: r.sumInsured ?? null, premium: r.amount ?? null, isNext: false,
          });
        });
      return { state, frequency, grace, nextDue, recordedPaid, renewable, years, period, periods, rows: [] as InstalmentRow<PolicyRenewal>[], unmatched: [] as PolicyRenewal[] };
    }

    const maturity = toDate(policy.date_of_maturity);
    const schedule = premiumSchedule(toDate(policy.date_of_comm), frequency, policy.tenure || 0)
      .filter((d) => !maturity || d < maturity);
    const rows = instalmentRegister(schedule, nextDue, renewals, now, grace);
    return {
      state,
      frequency,
      grace,
      nextDue,
      rows,
      recordedPaid,
      renewable,
      years: 0,
      period: null,
      periods: [] as PeriodRow[],
      // Payments that fit no instalment (legacy rows on a policy with no schedule) are still shown.
      unmatched: renewals.filter((r) => !rows.some((row) => row.payment?.id === r.id)),
    };
  }, [policy, renewals]);

  const handleDelete = async () => {
    if (!policy) return;
    setIsDeleting(true);
    try {
      // Firestore does not cascade: remove the payment history first so nothing is left orphaned.
      const renewalsSnap = await getDocs(collection(db, PERSONAL_POLICIES, policy.id, 'renewals'));
      const batch = writeBatch(db);
      renewalsSnap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      await deleteDoc(doc(db, PERSONAL_POLICIES, policy.id));
      if (user) {
        await completeAllTasks(policy.id, user, 'The policy was deleted.').catch((e) => console.warn('Policy deleted, but its tasks could not be closed:', e));
        await logInsurance(user, 'Delete Personal Policy', { id: policy.id, ref: policy.policy_no }, { insuredPerson: policy.insured_person, paymentsRemoved: renewalsSnap.size });
      }
      toast({ title: 'Policy deleted', description: `${policy.policy_no} has been removed.` });
      router.push('/insurance/personal');
    } catch (error) {
      console.error('Error deleting policy:', error);
      toast({ title: 'Error', description: 'Failed to delete the policy.', variant: 'destructive' });
      setIsDeleting(false);
    }
  };

  if (authLoading || (isLoading && canView)) {
    return (
      <div className="w-full space-y-4">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-48 w-full rounded-xl" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  }
  if (!canView) return <AccessDenied what="view personal insurance policies" />;
  if (!policy || !derived) return null;

  const { state, frequency, grace, nextDue, rows, recordedPaid, unmatched, renewable, years, period, periods } = derived;
  const inForce = ['active', 'due-soon', 'grace', 'lapsed'].includes(state);
  // Renewable cover whose expiry was never captured can still be renewed — the dialog starts it from today.
  const canRecordPayment = canRenew && inForce && (renewable || !!nextDue);
  /** Correcting a payment or adding a paid instalment's receipt never moves the due date. */
  const canManagePayments = canRenew || canEdit;
  const updatedLine = formatUpdatedBy(policy);
  const settlement = policy.settlement ?? null;
  // Closing is for a policy still on the books; one already settled is corrected from its card.
  // Renewable cover pays nothing out on closing: it is closed by setting its status when it is not renewed.
  const canClose = canEdit && !renewable && !settlement && !['claimed', 'surrendered', 'closed'].includes(state);
  const periodLabel = years > 1 ? `per ${years} years` : 'per year';

  return (
    <>
      <div className="w-full space-y-4">
        <PageHeader
          title={policy.policy_name || policy.policy_no}
          backHref="/insurance/personal"
          backLabel="Back to personal insurance"
          badge={<PersonalStateBadge state={state} renewable={renewable} />}
          meta={[
            { label: 'Policy No', value: policy.policy_no },
            { label: 'Insured', value: policy.insured_person },
            { label: 'Insurer', value: policy.insurance_company },
          ]}
          actions={
            <>
              {canRecordPayment && (
                <Button size="sm" className="gap-1.5" onClick={() => openPayment()}>
                  <RotateCcw className="h-3.5 w-3.5" /> {renewable ? 'Renew Policy' : 'Record Payment'}
                </Button>
              )}
              {canClose && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline" className="gap-1.5">
                      <BadgeCheck className="h-3.5 w-3.5" /> Close Policy <ChevronDown className="h-3.5 w-3.5 opacity-70" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {SETTLEMENT_TYPES.map((t) => (
                      <DropdownMenuItem key={t} onSelect={() => openSettlement(t)}>{t}</DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {canEdit && (
                <Link href={`/insurance/personal/edit/${policy.id}`}>
                  <Button size="sm" variant="outline" className="w-full gap-1.5"><Edit className="h-3.5 w-3.5" /> Edit</Button>
                </Link>
              )}
              {canDelete && (
                <Button size="sm" variant="outline" className="gap-1.5 text-destructive hover:text-destructive" onClick={() => setConfirmDelete(true)}>
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </Button>
              )}
            </>
          }
        />

        {renewable && state === 'lapsed' && nextDue && (
          <div className="rounded-xl border border-rose-200 bg-rose-50/60 px-4 py-3 text-sm text-rose-800">
            Cover ended on {formatDay(nextDue)} and the {grace}-day renewal grace period has passed. Renew it if the insurer still accepts the renewal,
            or edit the policy and set its status to Closed if it was not renewed.
          </div>
        )}
        {renewable && state === 'grace' && nextDue && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-sm text-amber-800">
            Cover ended on {formatDay(nextDue)} — renew by {formatDay(new Date(nextDue.getTime() + grace * 86_400_000))} to keep its continuity benefits.
          </div>
        )}
        {renewable && period && !period.recorded && canEdit && inForce && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-sm text-amber-800">
            <span>This policy was recorded before its policy period was captured. Check the current period on the policy schedule.</span>
            <Link href={`/insurance/personal/edit/${policy.id}`}>
              <Button size="sm" variant="outline" className="gap-1.5"><Edit className="h-3.5 w-3.5" /> Confirm Period</Button>
            </Link>
          </div>
        )}
        {!renewable && state === 'lapsed' && nextDue && (
          <div className="rounded-xl border border-rose-200 bg-rose-50/60 px-4 py-3 text-sm text-rose-800">
            The premium due {formatDay(nextDue)} is unpaid beyond the {grace}-day grace period. Cover may have lapsed — check revival terms with the insurer.
          </div>
        )}
        {!renewable && state === 'grace' && nextDue && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-sm text-amber-800">
            The premium due {formatDay(nextDue)} is in its grace period — pay by {formatDay(new Date(nextDue.getTime() + grace * 86_400_000))} to keep cover in force.
          </div>
        )}

        {settlement && (
          <Card className={cn(settlement.status === 'Requested' && 'border-amber-300')}>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
              <div className="min-w-0 space-y-1">
                <CardTitle className="flex flex-wrap items-center gap-2">
                  {settlement.type}
                  <StatusBadge
                    status={settlement.status === 'Received' ? 'Payment Received' : 'Payment Awaited'}
                    tone={settlement.status === 'Received' ? 'success' : 'warning'}
                  />
                </CardTitle>
                <div className="text-sm text-muted-foreground">
                  {settlement.status === 'Received'
                    ? `${formatInr(settlement.netAmount ?? 0)} received on ${formatDay(settlement.receivedDate)}`
                    : `Requested on ${formatDay(settlement.requestDate)} — the insurer's payment has not been recorded yet`}
                </div>
              </div>
              {canEdit && (
                <div className="flex flex-wrap gap-2">
                  {settlement.status === 'Requested' && (
                    <Button size="sm" className="gap-1.5" onClick={() => openSettlement(undefined, true)}>
                      <Plus className="h-3.5 w-3.5" /> Record Payment Received
                    </Button>
                  )}
                  <Button size="sm" variant="outline" className="gap-1.5" onClick={() => openSettlement()}>
                    <Pencil className="h-3.5 w-3.5" /> Edit
                  </Button>
                </div>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-5 md:grid-cols-3 lg:grid-cols-4">
                <Fact label="Request Date">{formatDay(settlement.requestDate)}</Fact>
                <Fact label={settlement.type.endsWith('Claim') ? 'Claim No.' : 'Reference No.'}>{settlement.requestRef || '—'}</Fact>
                <Fact label={settlement.type.endsWith('Claim') ? 'Amount Claimed' : 'Value Quoted'}>{settlement.claimedAmount != null ? formatInr(settlement.claimedAmount) : '—'}</Fact>
                {settlement.reason && <Fact label={settlement.type === 'Death Claim' ? 'Date & Cause of Death' : 'Reason'}>{settlement.reason}</Fact>}
                {settlement.status === 'Received' && (
                  <>
                    <Fact label="Date Received">{formatDay(settlement.receivedDate)}</Fact>
                    <Fact label="Gross Amount">{formatInr(settlement.grossAmount ?? 0)}</Fact>
                    <Fact label="Deductions">{formatInr(settlement.deductions ?? 0)}</Fact>
                    <Fact label="Net Received"><span className="text-emerald-600">{formatInr(settlement.netAmount ?? 0)}</span></Fact>
                    <Fact label="Received By">{settlement.paymentMode || '—'}</Fact>
                    <Fact label="UTR / Cheque No.">{settlement.paymentRef || '—'}</Fact>
                    <Fact label="Credited To">{settlement.creditedTo || '—'}</Fact>
                  </>
                )}
                <Fact label="Recorded">{settlement.recordedByName || '—'}{settlement.recordedAt ? ` · ${formatDay(settlement.recordedAt)}` : ''}</Fact>
                {settlement.remarks && <Fact label="Remarks" className="col-span-2 md:col-span-3 lg:col-span-4"><span className="font-normal">{settlement.remarks}</span></Fact>}
              </div>
              {(settlement.documents?.length ?? 0) > 0 && <AttachmentList attachments={settlement.documents ?? []} />}
            </CardContent>
          </Card>
        )}
        {!settlement && state === 'claimed' && policy.closure_amount != null && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-muted/30 px-4 py-3 text-sm">
            <span>Claim of <span className="font-semibold">{formatInr(policy.closure_amount)}</span> received {formatDay(policy.closed_on)}. Add the payment details and documents if you have them.</span>
            {canEdit && (
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => openSettlement('Maturity Claim', true)}>
                <Plus className="h-3.5 w-3.5" /> Add Details
              </Button>
            )}
          </div>
        )}

        {renewable ? (
        <Card>
          <CardHeader><CardTitle>Policy Summary</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-5 md:grid-cols-3 lg:grid-cols-4">
            <Fact label="Category">{policy.policy_category || '—'} <span className="font-normal text-muted-foreground">· Renewable</span></Fact>
            <Fact label="Sum Insured">{formatInr(policy.sum_insured)}</Fact>
            <Fact label="Premium">{formatInr(policy.premium)} <span className="font-normal text-muted-foreground">· {periodLabel}</span></Fact>
            <Fact label="Current Period">
              {period?.until ? `${formatDay(period.from)} – ${formatDay(period.until)}` : '—'}
            </Fact>
            <Fact label="Renewal Due">
              {nextDue ? <>{formatDay(nextDue)} <span className="font-normal text-muted-foreground">· {relativeDays(nextDue)}</span></> : '—'}
            </Fact>
            <Fact label="Covered Since">{formatDay(policy.date_of_comm)}</Fact>
            <Fact label="Renewal Grace">{grace} days</Fact>
            <Fact label="Auto Renewal">{policy.auto_debit ? 'Yes' : 'No'}</Fact>
            <Fact label="Renewals Recorded">{renewals.length} · {formatInr(recordedPaid)}</Fact>
            <Fact label="Nominee">{policy.nominee_name ? `${policy.nominee_name}${policy.nominee_relationship ? ` (${policy.nominee_relationship})` : ''}` : '—'}</Fact>
            <Fact label="Agent / Advisor">{policy.agent_name ? `${policy.agent_name}${policy.agent_contact ? ` · ${policy.agent_contact}` : ''}` : '—'}</Fact>
            <Fact label="Issued">{formatDay(policy.policy_issue_date)}</Fact>
            <Fact label="Recorded">{formatCreatedBy(policy)}</Fact>
            {updatedLine && <Fact label="Last Edited">{updatedLine}</Fact>}
            {policy.remarks && <Fact label="Remarks" className="col-span-2 md:col-span-3 lg:col-span-4"><span className="font-normal">{policy.remarks}</span></Fact>}
          </CardContent>
        </Card>
        ) : (
        <Card>
          <CardHeader><CardTitle>Policy Summary</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-5 md:grid-cols-3 lg:grid-cols-4">
            <Fact label="Category">{policy.policy_category || '—'}</Fact>
            <Fact label="Sum Assured">{formatInr(policy.sum_insured)}</Fact>
            <Fact label="Premium">{formatInr(policy.premium)} <span className="font-normal text-muted-foreground">· {frequency}</span></Fact>
            <Fact label="Yearly Outgo">{frequency === 'One-Time' ? '—' : formatInr(annualisedPremium(policy.premium, frequency))}</Fact>
            <Fact label="Next Premium Due">
              {nextDue ? <>{formatDay(nextDue)} <span className="font-normal text-muted-foreground">· {relativeDays(nextDue)}</span></> : '—'}
            </Fact>
            <Fact label="Commencement">{formatDay(policy.date_of_comm)}</Fact>
            <Fact label="Maturity">{formatDay(policy.date_of_maturity)}</Fact>
            <Fact label="Premium-Paying Term">{policy.tenure ? `${policy.tenure} years` : '—'}</Fact>
            <Fact label="Last Premium Date">{formatDay(policy.last_premium_date)}</Fact>
            <Fact label="Grace Period">{grace} days</Fact>
            <Fact label="Auto Debit">{policy.auto_debit ? 'Yes' : 'No'}</Fact>
            <Fact label="Recorded Payments">{renewals.length} · {formatInr(recordedPaid)}</Fact>
            <Fact label="Nominee">{policy.nominee_name ? `${policy.nominee_name}${policy.nominee_relationship ? ` (${policy.nominee_relationship})` : ''}` : '—'}</Fact>
            <Fact label="Agent / Advisor">{policy.agent_name ? `${policy.agent_name}${policy.agent_contact ? ` · ${policy.agent_contact}` : ''}` : '—'}</Fact>
            <Fact label="Issued">{formatDay(policy.policy_issue_date)}</Fact>
            <Fact label="Recorded">{formatCreatedBy(policy)}</Fact>
            {updatedLine && <Fact label="Last Edited">{updatedLine}</Fact>}
            {policy.remarks && <Fact label="Remarks" className="col-span-2 md:col-span-3 lg:col-span-4"><span className="font-normal">{policy.remarks}</span></Fact>}
          </CardContent>
        </Card>
        )}

        <Card>
          <CardHeader><CardTitle>Documents</CardTitle></CardHeader>
          <CardContent><AttachmentList attachments={policy.attachments ?? []} /></CardContent>
        </Card>

        {renewable ? (
        <TableCard
          title="Renewal History"
          description={periods.length ? 'The next renewal, the current policy period and every renewal recorded.' : 'Set the current policy period on the policy to track its renewals.'}
          scroll="natural"
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Policy Period</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Policy No.</TableHead>
                <TableHead className="text-right">Sum Insured</TableHead>
                <TableHead className="text-right">Premium</TableHead>
                <TableHead>Paid On</TableHead>
                <TableHead>Mode</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {periods.length === 0 ? (
                <TableEmpty colSpan={9}>No policy period or renewals yet.</TableEmpty>
              ) : (
                periods.map((row) => (
                  <TableRow key={row.key} className={cn(row.isNext && 'bg-muted/40')}>
                    <TableCell className="whitespace-nowrap">
                      {row.fallbackLabel ?? `${formatDay(row.from)} – ${formatDay(row.until)}`}
                    </TableCell>
                    <TableCell><StatusBadge status={row.status.label} tone={row.status.tone} /></TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-xs">{row.policyNo || '—'}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{row.sumInsured != null ? formatInr(row.sumInsured) : '—'}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">
                      {row.premium != null ? formatInr(row.premium) : '—'}
                      {row.isNext && <span className="block text-[11px] font-normal text-muted-foreground">at current premium</span>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {row.renewal ? formatDay(row.renewal.paymentDate) : row.isNext ? '—' : <span className="text-muted-foreground">Before tracking</span>}
                    </TableCell>
                    <TableCell>{row.renewal?.paymentType || '—'}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {row.renewal?.referenceNo || '—'}
                      {row.renewal?.renewalCopyUrl && (
                        <a href={row.renewal.renewalCopyUrl} target="_blank" rel="noopener noreferrer" className="ml-2 inline-flex items-center gap-1 text-xs text-primary hover:underline">
                          Copy <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {row.isNext && canRecordPayment && (
                        <Button size="sm" className="h-7 gap-1 text-xs" onClick={() => openPayment()}>
                          <RotateCcw className="h-3 w-3" /> Renew
                        </Button>
                      )}
                      {row.renewal && canManagePayments && (
                        <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => openPayment({ payment: row.renewal! })}>
                          <Pencil className="h-3 w-3" /> Edit
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableCard>
        ) : (
        <TableCard
          title="Premium Register"
          description={rows.length ? `${rows.length} instalments across the premium-paying term.` : 'Set commencement and term on the policy to see its full schedule.'}
          scroll="natural"
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>#</TableHead>
                <TableHead>Due Date</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Paid On</TableHead>
                <TableHead>Mode</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && unmatched.length === 0 ? (
                <TableEmpty colSpan={8}>No schedule or payments yet.</TableEmpty>
              ) : (
                <>
                  {rows.map((row) => (
                    <TableRow key={row.no} className={cn(row.isCurrent && 'bg-muted/40')}>
                      <TableCell className="tabular-nums">{row.no}</TableCell>
                      <TableCell className="whitespace-nowrap">{formatDay(row.dueDate)}</TableCell>
                      <TableCell><InstalmentBadge state={row.state} /></TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{row.payment?.amount ? formatInr(row.payment.amount) : '—'}</TableCell>
                      <TableCell className="whitespace-nowrap">{row.payment ? formatDay(row.payment.paymentDate) : row.state === 'paid' ? <span className="text-muted-foreground">Before tracking</span> : '—'}</TableCell>
                      <TableCell>{row.payment?.paymentType || '—'}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        {row.payment?.referenceNo || '—'}
                        {row.payment?.renewalCopyUrl && (
                          <a href={row.payment.renewalCopyUrl} target="_blank" rel="noopener noreferrer" className="ml-2 inline-flex items-center gap-1 text-xs text-primary hover:underline">
                            Receipt <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        {row.isCurrent && canRecordPayment && (
                          <Button size="sm" className="h-7 gap-1 text-xs" onClick={() => openPayment()}>
                            <RotateCcw className="h-3 w-3" /> Pay
                          </Button>
                        )}
                        {row.payment && canManagePayments && (
                          <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => openPayment({ payment: row.payment! })}>
                            <Pencil className="h-3 w-3" /> Edit
                          </Button>
                        )}
                        {!row.payment && row.state === 'paid' && canManagePayments && (
                          <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => openPayment({ due: row.dueDate })}>
                            <Plus className="h-3 w-3" /> Add Details
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                  {unmatched.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>—</TableCell>
                      <TableCell className="whitespace-nowrap">{formatDay(r.instalmentDueDate ?? r.paymentDate)}</TableCell>
                      <TableCell><InstalmentBadge state="paid" /></TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{r.amount ? formatInr(r.amount) : '—'}</TableCell>
                      <TableCell className="whitespace-nowrap">{formatDay(r.paymentDate)}</TableCell>
                      <TableCell>{r.paymentType || '—'}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        {r.referenceNo || '—'}
                        {r.renewalCopyUrl && (
                          <a href={r.renewalCopyUrl} target="_blank" rel="noopener noreferrer" className="ml-2 inline-flex items-center gap-1 text-xs text-primary hover:underline">
                            Receipt <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        {canManagePayments && (
                          <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => openPayment({ payment: r })}>
                            <Pencil className="h-3 w-3" /> Edit
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </>
              )}
            </TableBody>
          </Table>
        </TableCard>
        )}
      </div>

      {(canRecordPayment || canManagePayments) && (renewable ? (
        <CoverRenewalDialog
          isOpen={isRenewOpen}
          onOpenChange={setIsRenewOpen}
          policy={policy}
          onSuccess={fetchPolicyData}
          renewal={editPayment}
        />
      ) : (
        <RenewalDialog
          isOpen={isRenewOpen}
          onOpenChange={setIsRenewOpen}
          policy={policy}
          onSuccess={fetchPolicyData}
          payment={editPayment}
          forInstalment={backfillDue}
        />
      ))}

      {canEdit && (
        <SettlementDialog
          isOpen={settlementOpen}
          onOpenChange={setSettlementOpen}
          policy={policy}
          initialType={settlementType}
          focusPayment={settlementPayment}
          onSuccess={fetchPolicyData}
        />
      )}

      <AlertDialog open={confirmDelete} onOpenChange={(o) => !isDeleting && setConfirmDelete(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete policy {policy.policy_no}?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the policy and its {renewals.length} recorded {renewable ? 'renewal' : 'payment'}{renewals.length === 1 ? '' : 's'}. To keep the
              history, edit the policy and set its status to {renewable ? 'Closed' : 'Surrendered or Closed'} instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); handleDelete(); }}
              disabled={isDeleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
