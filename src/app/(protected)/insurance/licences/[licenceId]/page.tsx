'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { collection, deleteDoc, doc, getDoc, getDocs, writeBatch } from 'firebase/firestore';
import { Edit, ExternalLink, Pencil, Printer, RotateCcw, Send, Trash2 } from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { formatCreatedBy, formatUpdatedBy } from '@/lib/audit-fields';
import { formatDay, formatInr, periodStanding, relativeDays, renewalPeriods } from '@/lib/insurance';
import { appliedInTime, applyBy, canRenewLicence, leadDays, LICENCE_STATE_LABEL, licenceExpiry, licenceState, workersOver } from '@/lib/insurance-licences';
import { completeAllTasks, LICENCES, loadLicenceTypes, logInsurance } from '@/lib/insurance-service';
import type { InsuranceLicence, LicenceRenewal } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ClampedText } from '@/components/shared/clamped-text';
import { CompanyLetterhead } from '@/components/shared/company-letterhead';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { LicenceApplicationDialog } from '@/components/insurance/LicenceApplicationDialog';
import { LicenceRenewalDialog } from '@/components/insurance/LicenceRenewalDialog';
import { AccessDenied, AttachmentList, Fact, LicenceStateBadge, LoadFailed, PeriodBadge } from '@/components/insurance/insurance-ui';

interface PeriodRow {
  id: string;
  licenceNo: string;
  from: unknown;
  until: unknown;
  workers: number | null;
  fee: number | null;
  current: boolean;
  /** The renewal that granted the period; null for the one the licence was first recorded with. */
  renewal: LicenceRenewal | null;
}

type Period = Pick<PeriodRow, 'licenceNo' | 'from' | 'until' | 'workers' | 'fee'>;

const replacedBy = (r: LicenceRenewal): Period => ({ licenceNo: r.licenceNo, from: r.validFrom, until: r.validUntil, workers: r.workersPermitted ?? null, fee: r.fee ?? null });

/** One licence: its standing now, the renewal application, every period it has run, and renewing it. */
export default function LicencePage() {
  const { licenceId } = useParams() as { licenceId: string };
  const router = useRouter();
  const { toast } = useToast();
  const { user } = useAuth();
  const { can, isLoading: authLoading } = useAuthorization();
  const canView = can('View', 'Insurance.Licences');
  const canEdit = can('Edit', 'Insurance.Licences');
  const canDelete = can('Delete', 'Insurance.Licences');
  const canRenew = can('Renew', 'Insurance.Licences');

  const [licence, setLicence] = useState<InsuranceLicence | null>(null);
  const [renewals, setRenewals] = useState<LicenceRenewal[]>([]);
  const [usualMonths, setUsualMonths] = useState(12);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<'renew' | 'apply' | 'delete' | null>(null);

  const load = useCallback(async () => {
    try {
      const snap = await getDoc(doc(db, LICENCES, licenceId));
      if (!snap.exists()) {
        toast({ title: 'Error', description: 'Licence not found.', variant: 'destructive' });
        router.push('/insurance/licences');
        return;
      }
      const found = { id: snap.id, ...snap.data() } as InsuranceLicence;
      const [renewalsSnap, types] = await Promise.all([
        getDocs(collection(db, LICENCES, licenceId, 'renewals')),
        loadLicenceTypes().catch(() => null),
      ]);
      setLicence(found);
      setRenewals(renewalsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as LicenceRenewal)));
      setUsualMonths(types?.types.find((t) => t.name === found.licence_type)?.validity_months ?? 12);
    } catch (error) {
      console.error('Error loading licence:', error);
      setFailed(true);
    } finally {
      setIsLoading(false);
    }
  }, [licenceId, router, toast]);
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
    if (!licence) return [];
    const now: Period = {
      licenceNo: licence.licence_no, from: licence.valid_from, until: licence.no_expiry ? null : licence.valid_until,
      workers: licence.workers_permitted ?? null, fee: licence.licence_fee ?? null,
    };
    return renewalPeriods(renewals, now, replacedBy).map((row, i) => ({ id: String(i), ...row.period, current: row.current, renewal: row.boughtBy }));
  }, [licence, renewals]);

  if (!authLoading && !canView) return <AccessDenied what="view licences" />;
  if (authLoading || isLoading) {
    return (
      <div className="w-full space-y-4">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-48 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }
  if (failed || !licence) return <LoadFailed what="the licence" onRetry={reload} />;

  const state = licenceState(licence);
  const until = licenceExpiry(licence);
  const by = applyBy(licence);
  const over = workersOver(licence);
  const application = licence.application ?? null;
  const updatedLine = formatUpdatedBy(licence);
  /** The period still running after an early renewal. */
  const runningBefore = periods.find((r) => !r.current && periodStanding(r.from, r.until) === 'running');

  const remove = async () => {
    try {
      // Firestore does not cascade: remove the renewals first so nothing is left orphaned.
      const batch = writeBatch(db);
      renewals.forEach((r) => batch.delete(doc(db, LICENCES, licence.id, 'renewals', r.id)));
      await batch.commit();
      await deleteDoc(doc(db, LICENCES, licence.id));
      if (user) {
        await completeAllTasks(licence.id, user, 'The licence was deleted.').catch((e) => console.warn('Licence deleted, but its tasks could not be closed:', e));
        await logInsurance(user, 'Delete Licence', { id: licence.id, ref: licence.licence_no }, {
          type: licence.licence_type, for: licence.scope_name, renewalsRemoved: renewals.length,
        });
      }
      toast({ title: 'Licence deleted', description: `${licence.licence_no} has been removed.` });
      router.push('/insurance/licences');
    } catch (error) {
      console.error('Error deleting licence:', error);
      toast({ title: 'Error', description: 'Failed to delete the licence.', variant: 'destructive' });
      throw error;
    }
  };

  const columns: ListColumn<PeriodRow>[] = [
    { header: 'Valid From', mobile: 'title', className: 'whitespace-nowrap', cell: (r) => formatDay(r.from) },
    { header: 'Valid Until', className: 'whitespace-nowrap', cell: (r) => (r.current && licence.no_expiry ? 'No expiry' : formatDay(r.until)) },
    { header: 'Status', mobile: 'aside', cell: (r) => <PeriodBadge row={r}><LicenceStateBadge state={state} /></PeriodBadge> },
    { header: 'Licence No.', className: 'whitespace-nowrap', cell: (r) => <span className="font-mono">{r.licenceNo || '—'}</span> },
    { header: 'Workers Permitted', align: 'right', className: 'tabular-nums', cell: (r) => r.workers ?? '—' },
    { header: 'Fee', align: 'right', className: 'whitespace-nowrap tabular-nums', cell: (r) => (r.fee != null ? formatInr(r.fee) : '—') },
    { header: 'Applied On', className: 'whitespace-nowrap', cell: (r) => formatDay(r.renewal?.appliedOn) },
    { header: 'Recorded On', className: 'whitespace-nowrap', cell: (r) => (r.renewal ? formatDay(r.renewal.renewalDate) : 'First period') },
    { header: 'Recorded By', cell: (r) => r.renewal?.renewedByName || '—' },
    { header: 'Paid On', className: 'whitespace-nowrap', cell: (r) => formatDay(r.renewal?.paymentDate) },
    { header: 'Mode', cell: (r) => r.renewal?.paymentMode || '—' },
    { header: 'Challan / Receipt', cell: (r) => r.renewal?.referenceNo || '—' },
    { header: 'Remarks', cell: (r) => <ClampedText text={r.renewal?.remarks} lines={2} /> },
    {
      header: 'Certificate',
      cell: (r) => (r.renewal?.certificateUrl ? (
        <a href={r.renewal.certificateUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
          Open <ExternalLink className="h-3 w-3" />
        </a>
      ) : '—'),
    },
  ];

  return (
    <>
      <div className="w-full space-y-4">
        {/* On paper the company letterhead replaces the screen header. */}
        <CompanyLetterhead title="Licence Details" subtitle={`${licence.licence_type} · ${licence.scope_name}`} className="hidden print:block" />
        <PageHeader
          className="print:hidden"
          title={licence.licence_type}
          backHref="/insurance/licences"
          backLabel="Back to licences"
          badge={<LicenceStateBadge state={state} />}
          meta={[
            { label: 'Licence No', value: licence.licence_no },
            { label: 'For', value: licence.scope_name },
          ]}
          actions={
            <>
              {canRenew && canRenewLicence(state) && until && !application && (
                <Button size="sm" className="gap-1.5" onClick={() => setOpen('apply')}>
                  <Send className="h-3.5 w-3.5" /> Record Application
                </Button>
              )}
              {canRenew && canRenewLicence(state) && until && (
                <Button size="sm" variant={application ? 'default' : 'outline'} className="gap-1.5" onClick={() => setOpen('renew')}>
                  <RotateCcw className="h-3.5 w-3.5" /> Record Renewal
                </Button>
              )}
              {canEdit && (
                <Link href={`/insurance/licences/edit/${licence.id}`}>
                  <Button size="sm" variant="outline" className="w-full gap-1.5"><Edit className="h-3.5 w-3.5" /> Edit</Button>
                </Link>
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

        {state === 'expired' && until && (
          <div className="rounded-xl border border-rose-200 bg-rose-50/60 px-4 py-3 text-sm text-rose-800">
            This licence ran out on {formatDay(until)}.{' '}
            {application ? `The renewal was applied for on ${formatDay(application.applied_on)}, after it expired.` : 'No renewal application is recorded.'}
          </div>
        )}
        {state === 'renewal-due' && until && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-sm text-amber-800">
            Valid until {formatDay(until)} ({relativeDays(until)}). Apply for the renewal and record the application here.
          </div>
        )}
        {runningBefore && (
          <div className="rounded-xl border border-sky-200 bg-sky-50/60 px-4 py-3 text-sm text-sky-800">
            Renewed early: the period below starts on {formatDay(licence.valid_from)}. Until then licence {runningBefore.licenceNo} applies, to {formatDay(runningBefore.until)}.
          </div>
        )}
        {over > 0 && (
          <div className="rounded-xl border border-rose-200 bg-rose-50/60 px-4 py-3 text-sm text-rose-800">
            {licence.workers_deployed} workers are deployed under a licence for {licence.workers_permitted}: {over} more than it permits.
          </div>
        )}

        {application && (
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
              <CardTitle className="flex flex-wrap items-center gap-2">
                Renewal Application
                <StatusBadge status={appliedInTime(licence) ? 'Applied in time' : 'Applied late'} tone={appliedInTime(licence) ? 'success' : 'warning'} />
              </CardTitle>
              {canRenew && (
                <Button size="sm" variant="outline" className="gap-1.5 print:hidden" onClick={() => setOpen('apply')}>
                  <Pencil className="h-3.5 w-3.5" /> Edit
                </Button>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-5 md:grid-cols-3 lg:grid-cols-4">
                <Fact label="Applied On">{formatDay(application.applied_on)}</Fact>
                <Fact label="Application No.">{application.application_no || '—'}</Fact>
                <Fact label="Fee Paid">{application.fee != null ? formatInr(application.fee) : '—'}</Fact>
                <Fact label="Recorded">{application.recordedByName || '—'}{application.recordedAt ? ` · ${formatDay(application.recordedAt)}` : ''}</Fact>
                {application.remarks && <Fact label="Remarks" className="col-span-2 md:col-span-3 lg:col-span-4"><span className="font-normal">{application.remarks}</span></Fact>}
              </div>
              {(application.documents?.length ?? 0) > 0 && <AttachmentList attachments={application.documents ?? []} />}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader><CardTitle>Licence Summary</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-5 md:grid-cols-3 lg:grid-cols-4">
            <Fact label="Status">{LICENCE_STATE_LABEL[state]}</Fact>
            <Fact label="Held By">{licence.held_by || '—'}</Fact>
            <Fact label="Issuing Authority">{licence.authority || '—'}</Fact>
            <Fact label="State">{licence.state || '—'}</Fact>
            <Fact label="Issued">{formatDay(licence.issue_date)}</Fact>
            <Fact label="Valid From">{formatDay(licence.valid_from)}</Fact>
            <Fact label="Valid Until">{licence.no_expiry ? 'No expiry' : formatDay(until)}</Fact>
            {by && <Fact label="Apply By">{formatDay(by)} <span className="font-normal text-muted-foreground">· {leadDays(licence)} days before</span></Fact>}
            <Fact label="Principal Employer">{licence.principal_employer || '—'}</Fact>
            <Fact label="Work Order / Contract No.">{licence.work_order_no || '—'}</Fact>
            {licence.workers_permitted != null && <Fact label="Workers Permitted">{licence.workers_permitted}</Fact>}
            {licence.workers_deployed != null && <Fact label="Workers Deployed"><span className={over > 0 ? 'text-red-600' : undefined}>{licence.workers_deployed}</span></Fact>}
            <Fact label="Licence Fee">{licence.licence_fee != null ? formatInr(licence.licence_fee) : '—'}</Fact>
            {licence.security_deposit != null && <Fact label="Security Deposit">{formatInr(licence.security_deposit)}{licence.deposit_status ? <span className="font-normal text-muted-foreground"> · {licence.deposit_status}</span> : null}</Fact>}
            <Fact label="Consultant / Agent">{licence.consultant_name ? `${licence.consultant_name}${licence.consultant_contact ? ` · ${licence.consultant_contact}` : ''}` : '—'}</Fact>
            <Fact label="Recorded">{formatCreatedBy(licence)}</Fact>
            {updatedLine && <Fact label="Last Edited">{updatedLine}</Fact>}
            {licence.remarks && <Fact label="Remarks" className="col-span-2 md:col-span-3 lg:col-span-4"><span className="font-normal">{licence.remarks}</span></Fact>}
          </CardContent>
        </Card>

        <Card className="print:hidden">
          <CardHeader><CardTitle>Documents</CardTitle></CardHeader>
          <CardContent><AttachmentList attachments={licence.attachments ?? []} /></CardContent>
        </Card>

        <TableCard title="Validity Periods" count={periods.length} noun="period" scroll="natural">
          <div className="p-3 sm:p-0">
            <DataList rows={periods} columns={columns} frameless dense rowClassName={(r) => (r.current ? 'bg-muted/40' : undefined)} />
          </div>
        </TableCard>
      </div>

      {open === 'apply' && <LicenceApplicationDialog licence={licence} onClose={() => setOpen(null)} onSaved={reload} />}
      {open === 'renew' && <LicenceRenewalDialog licence={licence} usualMonths={usualMonths} onClose={() => setOpen(null)} onSaved={reload} />}
      <ConfirmDialog
        open={open === 'delete'}
        onOpenChange={(o) => setOpen(o ? 'delete' : null)}
        destructive
        title={`Delete licence ${licence.licence_no}?`}
        description={`This permanently removes the licence and its ${renewals.length} renewal record(s). To keep the history, edit it and set the status to Surrendered or Closed instead.`}
        onConfirm={remove}
      />
    </>
  );
}
