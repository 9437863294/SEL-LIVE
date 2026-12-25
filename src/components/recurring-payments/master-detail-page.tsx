'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { collection, doc, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { AlertTriangle, Archive, ChevronDown, Copy, Loader2, Pause, Pencil, Play, RefreshCw, Repeat2, UserRound } from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/auth/AuthProvider';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { useToast } from '@/hooks/use-toast';
import { actionableRecurringCycle, currency, effectiveStatus, isOpenObligation, RP_COLLECTIONS, type PaymentObligation, type RecurringPaymentMaster } from '@/lib/recurring-payments';
import { financialYearOf, financialYearRange, formatDay, isVoided, monthlyCommitment } from '@/lib/recurring-payments-analytics';
import { generatedCyclePredicate, generateMasterCycle, loadManualGenerationContext } from '@/lib/recurring-payments-generation';
import { ApprovalRoute } from './masters/approval-route';
import { categoryFieldsOf, useCategoryRecords } from './masters/category-fields';
import { ChangeOwnerDialog } from './masters/change-owner-dialog';
import { archiveMaster, duplicateMaster, setMasterStatus } from './masters/master-actions';
import type { MasterAuditRecord } from './masters/master-history';
import { AmountHistoryPanel, BookingPanel, DetailsPanel, DocumentsPanel, HistoryPanel, PeoplePanel, SchedulePanel } from './masters/master-panels';
import { countOf, masterFacts } from './masters/master-utils';
import { BillAmountChart, billHistory, PaymentHistoryTable } from './masters/payment-history';
import { useBookings } from './masters/use-expense-booking';
import { useApprovalRules, useIsWorkingDay } from './masters/use-masters-overview';
import { ReportErrorBanner } from './report-ui';
import { RpPanel, RpStatStrip, useRpSeries, type RpFigure } from './rp-ui';
import { useGlobalScopes } from './use-global-scopes';
import { useRpSettings, useToday, useWorkflowSteps } from './use-rp-data';

type Asking = 'generate' | 'pause' | 'archive';

export default function RecurringMasterDetailPage({ masterId }: { masterId: string }) {
  const router = useRouter();
  const { user, users } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const series = useRpSeries();
  const back = useBackNavigation('/recurring-payments/masters', { fallbackLabel: 'Back to Recurring Masters' });
  const { today } = useToday();
  const isWorkingDay = useIsWorkingDay();
  const steps = useWorkflowSteps();
  const rules = useApprovalRules();
  const categories = useCategoryRecords();
  const { settings, loading: settingsLoading } = useRpSettings();
  const { projects, departments } = useGlobalScopes();
  const organizationId = user?.organizationId || 'default';
  const [master, setMaster] = useState<RecurringPaymentMaster | null>(null);
  // Every payment this master has, deleted ones included: a deleted payment still occupies its
  // cycle's document id, so it counts as raised even though it is left out of the list.
  const [all, setAll] = useState<PaymentObligation[]>([]);
  const [audit, setAudit] = useState<MasterAuditRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [paymentsLoading, setPaymentsLoading] = useState(true);
  const [paymentsError, setPaymentsError] = useState(false);
  const [auditError, setAuditError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<Asking>('generate');
  const [askOpen, setAskOpen] = useState(false);
  const [ownerOpen, setOwnerOpen] = useState(false);

  useEffect(() => {
    const masterRef = doc(db, RP_COLLECTIONS.masters, masterId);
    const stops = [
      onSnapshot(
        masterRef,
        (snapshot) => {
          const value = snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as RecurringPaymentMaster) : null;
          setMaster(value?.organizationId === organizationId ? value : null);
          setLoading(false);
        },
        () => setLoading(false),
      ),
      onSnapshot(
        query(collection(db, RP_COLLECTIONS.payments), where('organizationId', '==', organizationId), where('masterId', '==', masterId)),
        (snapshot) => {
          setAll(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as PaymentObligation));
          setPaymentsLoading(false);
          setPaymentsError(false);
        },
        () => {
          setPaymentsLoading(false);
          setPaymentsError(true);
        },
      ),
      onSnapshot(
        query(collection(masterRef, RP_COLLECTIONS.auditLogs), orderBy('createdAt', 'desc')),
        (snapshot) => {
          setAudit(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as MasterAuditRecord));
          setAuditError(false);
        },
        () => setAuditError(true),
      ),
    ];
    return () => stops.forEach((stop) => stop());
  }, [masterId, organizationId]);

  const raised = useMemo(() => new Map(all.map((payment) => [payment.id, payment.deleted === true])), [all]);
  const payments = useMemo(() => all.filter((payment) => payment.deleted !== true).map((payment) => ({ ...payment, status: effectiveStatus(payment) })), [all]);
  const history = useMemo(() => billHistory(payments), [payments]);
  const facts = useMemo(
    () => (master ? masterFacts(master, { organizationId, payments, generatedIds: new Set(raised.keys()), today, isWorkingDay }) : null),
    [master, organizationId, payments, raised, today, isWorkingDay],
  );
  const itself = useMemo(() => (master ? [master] : []), [master]);
  const { bookings, facts: booked, issueOf } = useBookings(itself, settingsLoading ? null : settings.expense, departments);

  if (loading || (master && paymentsLoading))
    return (
      <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-label="Loading the master">
        <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
      </div>
    );
  if (!master || !facts)
    return (
      <Card>
        <CardContent className="space-y-4 py-16 text-center text-sm">
          <AlertTriangle className="mx-auto h-9 w-9 text-amber-500" aria-hidden="true" />
          <p>This master was not found, or you do not have access to it.</p>
          <Button asChild variant="outline"><Link href="/recurring-payments/masters">All masters</Link></Button>
        </CardContent>
      </Card>
    );

  // An archived master keeps its page for the history, but nothing on it may act: resuming it set
  // it Active while still archived, which then offered "Generate now" for it.
  const archived = master.deleted === true;
  const { nextCycle } = facts;
  const booking = bookings.get(master.id);
  // A draft is still being filled in; the panel below shows what it lacks.
  const sendIssue = master.status === 'Active' && !archived ? issueOf(master.id) : null;
  const canEdit = can('Edit', 'Recurring Payments.Recurring Masters');
  const canDelete = can('Delete', 'Recurring Payments.Recurring Masters') && !archived;
  // Without the payments, "the next missing cycle" is a guess.
  const canGenerate = can('Add', 'Recurring Payments.Payments') && master.status === 'Active' && !archived && Boolean(nextCycle) && !paymentsError;

  /** Runs a write with a busy flag and a toast on failure, so no action fails silently or twice. */
  async function guarded(failed: string, action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast({ title: failed, description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }

  const changeStatus = (next: 'Active' | 'Paused') =>
    guarded(next === 'Active' ? 'The master was not activated' : 'The master was not paused', async () => {
      if (!user) return;
      await setMasterStatus(master, next, organizationId, user);
      toast({ title: next === 'Active' ? 'Master activated' : 'Master paused' });
    });

  const duplicate = () =>
    guarded('The master was not copied', async () => {
      if (!user) return;
      const id = await duplicateMaster(master, organizationId, user);
      toast({ title: 'Draft copy created' });
      router.push(`/recurring-payments/masters/${id}/edit`);
    });

  const generate = () =>
    guarded('No payment was generated', async () => {
      if (!user || !nextCycle || archived) return;
      const context = await loadManualGenerationContext(organizationId, user);
      // Re-resolved on the calendar just loaded: `nextCycle` may have been worked out on the Mon–Fri
      // fallback before the page's own calendar arrived, and a "last working day" due date must
      // match the one the cron would write.
      const cycle =
        actionableRecurringCycle(master, new Date(), {
          ...context.scheduleOptions,
          isGenerated: generatedCyclePredicate(organizationId, master.id, raised.keys()),
        }) ?? nextCycle;
      const period = `${formatDay(cycle.billingPeriodStart)} to ${formatDay(cycle.billingPeriodEnd)}`;
      const outcome = await generateMasterCycle(master, cycle, context);
      if (outcome.kind === 'exists') {
        toast({ title: `The payment for ${period} already exists`, variant: 'destructive' });
        return;
      }
      toast({
        title: `Payment generated for ${period}`,
        description: outcome.activationStage
          ? `Sent to ${outcome.activationStage} for action.`
          : outcome.noAssignee
            ? 'Nobody could be assigned to it. Check the payment owner, or the first step’s people in Settings › Workflow.'
            : 'The workflow has no first step. Check Settings › Workflow.',
        variant: outcome.noAssignee ? 'destructive' : undefined,
      });
      router.push(`/recurring-payments/payments/${outcome.paymentId}`);
    });

  const archive = () =>
    guarded('The master was not archived', async () => {
      if (!user || archived) return;
      await archiveMaster(master, 'master details', organizationId, user);
      toast({ title: 'Master archived', description: 'Its payments and history were kept.' });
      router.push('/recurring-payments/masters');
    });

  const ask = (what: Asking) => {
    setAsking(what);
    setAskOpen(true);
  };

  /* ── figures ── */

  const year = financialYearOf(today);
  const { from, to } = financialYearRange(year);
  const paidThisYear = payments.filter((payment) => {
    const date = (payment.paymentDate || payment.dueDate || '').slice(0, 10);
    return !isVoided(payment) && Number(payment.paidAmount) > 0 && date >= from && date <= to;
  });
  const amount = Number(master.amount || 0);
  const monthly = monthlyCommitment(master);
  const figures: RpFigure[] = [
    { label: 'Amount', value: amount ? currency(amount) : 'Not set', note: `${master.amountType || 'Fixed'}, ${(master.frequency || 'no frequency').toLowerCase()}`, accent: series.blue },
    { label: 'Monthly cost', value: monthly ? currency(monthly) : 'Not set', note: monthly ? `${currency(monthly * 12)} a year` : undefined, accent: series.aqua, info: 'The expected amount spread over the months each bill covers.' },
    {
      label: 'Paid this year',
      value: paymentsError ? '—' : currency(paidThisYear.reduce((sum, payment) => sum + Number(payment.paidAmount || 0), 0)),
      note: `FY ${year}, ${countOf(paidThisYear.length, 'payment')}`,
      accent: series.aqua,
      info: 'By payment date. A payment with no payment date recorded is counted by its due date.',
    },
    {
      label: 'Outstanding',
      value: paymentsError ? '—' : currency(facts.outstanding),
      note: facts.overdueCount ? `${facts.overdueCount} of ${facts.openCount} overdue` : countOf(facts.openCount, 'open payment'),
      accent: series.orange,
      alert: facts.overdueCount > 0,
      info: 'Still owed on payments already raised: the bill where one has come in, the expected amount before that.',
    },
    { label: 'Next due', value: formatDay(facts.nextDue), note: facts.nextDue ? undefined : archived || master.status !== 'Active' ? `Master is ${archived ? 'archived' : master.status.toLowerCase()}` : 'No cycle left', accent: series.blue },
  ];

  const questions: Record<Asking, { title: string; description: string; label: string; run: () => Promise<void> }> = {
    generate: {
      title: nextCycle ? `Generate the payment for ${formatDay(nextCycle.billingPeriodStart)} to ${formatDay(nextCycle.billingPeriodEnd)}?` : 'Generate the next payment?',
      description: nextCycle ? `${amount ? `${currency(amount)}, due` : 'Due'} ${formatDay(nextCycle.dueDate)}. It goes straight to the first step of the workflow.` : '',
      label: 'Generate',
      run: generate,
    },
    pause: { title: `Pause ${master.title}?`, description: 'No new payments are raised while it is paused. Payments already raised carry on.', label: 'Pause', run: () => changeStatus('Paused') },
    archive: { title: `Archive ${master.title}?`, description: 'It leaves the register and raises no more payments. Payments already raised, and its history, are kept.', label: 'Archive', run: archive },
  };
  const question = questions[asking];

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Repeat2}
        breadcrumbs={[{ label: 'Recurring Payments', href: '/recurring-payments' }, { label: 'Recurring Masters', href: '/recurring-payments/masters' }]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        title={master.title}
        badge={<StatusBadge status={archived ? 'Archived' : master.status} />}
        actions={
          <>
            {canEdit && !archived && (
              <Button asChild variant="outline">
                <Link href={`/recurring-payments/masters/${master.id}/edit`}><Pencil className="mr-2 h-4 w-4" aria-hidden="true" />Edit</Link>
              </Button>
            )}
            {(canEdit || canGenerate || canDelete) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button disabled={busy}>
                    {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                    Actions
                    <ChevronDown className="ml-2 h-4 w-4" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {canGenerate && (
                    <DropdownMenuItem onSelect={() => ask('generate')}><RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />Generate now</DropdownMenuItem>
                  )}
                  {canEdit && !archived && (
                    <>
                      {master.status === 'Active' ? (
                        <DropdownMenuItem onSelect={() => ask('pause')}><Pause className="mr-2 h-4 w-4" aria-hidden="true" />Pause</DropdownMenuItem>
                      ) : (
                        // Refused with the reason when a draft is missing something the form requires.
                        <DropdownMenuItem onSelect={() => changeStatus('Active')}><Play className="mr-2 h-4 w-4" aria-hidden="true" />{master.status === 'Paused' ? 'Resume' : 'Activate'}</DropdownMenuItem>
                      )}
                      <DropdownMenuItem onSelect={() => setOwnerOpen(true)}><UserRound className="mr-2 h-4 w-4" aria-hidden="true" />Change owner</DropdownMenuItem>
                    </>
                  )}
                  {canEdit && <DropdownMenuItem onSelect={duplicate}><Copy className="mr-2 h-4 w-4" aria-hidden="true" />Duplicate as draft</DropdownMenuItem>}
                  {canDelete && (
                    <>
                      {(canEdit || canGenerate) && <DropdownMenuSeparator />}
                      <DropdownMenuItem className="text-destructive" onSelect={() => ask('archive')}><Archive className="mr-2 h-4 w-4" aria-hidden="true" />Archive</DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />

      {paymentsError && <ReportErrorBanner message="The payments of this master could not be read, so its figures are incomplete. Refresh the page." />}
      {!paymentsError && facts.issue && (
        <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {facts.issue}.
        </p>
      )}
      {sendIssue && (
        <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {sendIssue}. Edit this master{can('View', 'Recurring Payments.Settings') ? <>, or see <Link href="/recurring-payments/settings/expenses" className="font-medium underline underline-offset-2">Payment through Expenses</Link></> : ', or ask your administrator to set the default'}.
          </span>
        </p>
      )}

      <RpStatStrip label="This master at a glance" figures={figures} />

      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="payments">Payments ({history.length})</TabsTrigger>
          <TabsTrigger value="documents">Documents ({master.masterDocuments?.length ?? 0})</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="space-y-4">
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-5">
            <SchedulePanel master={master} organizationId={organizationId} raised={raised} today={today} isWorkingDay={isWorkingDay} />
            <RpPanel title="Bill amounts" info="Bills received, oldest on the left, against the amount this master expects now. Cancelled, waived and rejected payments are left out." className="lg:col-span-2">
              <BillAmountChart rows={history} expected={amount} />
            </RpPanel>
          </div>
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
            <DetailsPanel master={master} categoryFields={categoryFieldsOf(categories, master.category)} users={users} />
            <div className="space-y-4">
              {booking && (
                <BookingPanel
                  master={master}
                  booking={booking}
                  // Named even before the lists load: a department or project that is set is not "not known".
                  departmentName={booking.departmentId && (booked.names.get(booking.departmentId) ?? (booked.names.size ? 'No longer in the list' : '…'))}
                  projectName={booking.projectId && (projects.find((item) => item.id === booking.projectId)?.projectName ?? (master.projectName || '…'))}
                />
              )}
              <PeoplePanel master={master} users={users} />
              {!auditError && <AmountHistoryPanel records={audit} />}
            </div>
            <RpPanel title="Approval route" info="Who a bill of the expected amount goes through before it is sent to Expenses. A bill of a different amount can match another approval rule.">
              <ApprovalRoute master={master} rules={rules} steps={steps} users={users} />
            </RpPanel>
          </div>
        </TabsContent>
        <TabsContent value="payments">
          <PaymentHistoryTable rows={history} today={today} />
        </TabsContent>
        <TabsContent value="documents">
          <DocumentsPanel master={master} users={users} />
        </TabsContent>
        <TabsContent value="history">
          {auditError ? <ReportErrorBanner message="The history could not be read. Refresh the page." /> : <HistoryPanel records={audit} />}
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={askOpen}
        onOpenChange={setAskOpen}
        title={question.title}
        description={question.description}
        confirmLabel={question.label}
        destructive={asking === 'archive'}
        onConfirm={question.run}
      />
      <ChangeOwnerDialog open={ownerOpen} onOpenChange={setOwnerOpen} masters={[master]} openPayments={payments.filter(isOpenObligation)} />
    </div>
  );
}
