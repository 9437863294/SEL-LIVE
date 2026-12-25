'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { AlertTriangle, Ban, BellRing, ClipboardCheck, Loader2, MoreHorizontal, Pencil, Printer, ReceiptText, RotateCcw, Trash2, UserRoundPen } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { FormDialog } from '@/components/shared/form-dialog';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { db } from '@/lib/firebase';
import {
  RP_COLLECTIONS,
  currency,
  effectiveStatus,
  isObligationEditable,
  isOpenObligation,
  outstandingAmountOf,
  paymentTiming,
  type PaymentObligation,
} from '@/lib/recurring-payments';
import { liveTransactions } from '@/lib/recurring-payments-actions';
import { dueText, isEnded, isReopenable } from '@/lib/recurring-payments-action-rules';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { formatDay, isVoided } from '@/lib/recurring-payments-analytics';
import { syncRecurringPaymentApprovalInBackground } from '@/lib/recurring-payments-e-approval-service';
import { PaymentEApprovalCard } from './e-approval-link-card';
import { signedPercent } from './payment/format';
import { BillPanel, ChargePanel, CyclesPanel, DocumentsPanel, PeoplePanel, VendorPanel } from './payment/payment-facts';
import { PaymentTimeline } from './payment/payment-timeline';
import { PaymentTransactions } from './payment/payment-transactions';
import { usePaymentRecord } from './payment/use-payment-record';
import { WorkflowLine } from './payment/workflow-line';
import { ReassignDialog, ReminderDialog, ReopenDialog } from './payment-action-dialogs';
import PaymentPrintNote from './payment-print-note';
import { RpStatStrip, useRpSeries, type RpFigure } from './rp-ui';
import { useRpSettings, useToday, useWorkflowSteps } from './use-rp-data';

const REGISTER = '/recurring-payments/payments';
const PRIORITY_TONE: Record<string, StatusTone> = { Low: 'neutral', Normal: 'neutral', High: 'warning', Critical: 'danger', Urgent: 'danger' };

type OpenDialog = 'reassign' | 'remind' | 'reopen' | 'cancel' | 'delete' | null;

export default function RecurringPaymentDetailPage({ paymentId }: { paymentId: string }) {
  const { user, users } = useAuth();
  const record = usePaymentRecord(paymentId);
  const { payment, transactions } = record;
  const { settings } = useRpSettings();
  const workflow = useWorkflowSteps();
  const { today } = useToday();
  // Read once: "waiting 3 h" need not tick, and a render must not depend on the clock.
  const [now] = useState(() => Date.now());

  // Reconciles on open, so a decision taken in E-Approval shows here even if the write-back after it
  // failed (a browser closed mid-action, an offline moment). It does nothing when the two agree, or
  // when the bridge is off.
  useEffect(() => {
    syncRecurringPaymentApprovalInBackground(paymentId, user);
  }, [paymentId, user]);

  // The directory loads after the page does; until then nobody is a "former user".
  const nameOf = useCallback((id?: string) => (!id ? '' : !users.length ? '…' : users.find((person) => person.id === id)?.name || 'Former user'), [users]);

  if (record.loading) {
    return <div className="flex min-h-[55vh] items-center justify-center" role="status"><Loader2 className="h-7 w-7 animate-spin text-primary" aria-hidden="true" /><span className="sr-only">Loading the payment</span></div>;
  }
  if (!payment) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
          <AlertTriangle className="h-9 w-9 text-amber-500" aria-hidden="true" />
          <p className="font-semibold">Payment not found, or you may not open it</p>
          <Button asChild variant="outline"><Link href={REGISTER}>All payments</Link></Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      {/* The printable note, always of the record on screen; `@media print` swaps which of the two shows. */}
      <div className="rp-print-document">
        <PaymentPrintNote payment={payment} workflow={workflow} nameOf={nameOf} transactions={liveTransactions(transactions)} />
      </div>
      <div className="rp-print-hide space-y-4">
        <PaymentHeader payment={payment} allowReopen={settings.controls.allowAuthorizedReopen} />
        <PaymentFigures payment={payment} payments={liveTransactions(transactions).length} today={today} />
        {payment.varianceWarning && <VarianceNote payment={payment} />}
        <PaymentEApprovalCard payment={payment} />
        <WorkflowLine payment={payment} workflow={workflow} nameOf={nameOf} now={now} />
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
          <div className="min-w-0 space-y-4 lg:col-span-2">
            <BillPanel payment={payment} />
            <PaymentTransactions payment={payment} transactions={transactions} settings={settings} />
            <DocumentsPanel payment={payment} workflow={workflow} nameOf={nameOf} />
          </div>
          <div className="min-w-0 space-y-4">
            <PeoplePanel payment={payment} nameOf={nameOf} />
            <ChargePanel payment={payment} />
            <VendorPanel payment={payment} vendorId={record.vendorId} />
            {payment.masterId && record.moduleUser && <CyclesPanel payment={payment} neighbours={record.neighbours} />}
          </div>
        </div>
        <PaymentTimeline payment={payment} audit={record.audit} comments={record.comments} reminders={record.reminders} />
      </div>
    </>
  );
}

/* ── figures ────────────────────────────────────────────────────────────────────────────────── */

function PaymentFigures({ payment, payments, today }: { payment: PaymentObligation; payments: number; today: string }) {
  const series = useRpSeries();
  const billed = Number(payment.billAmount || 0) > 0;
  const paid = Number(payment.paidAmount || 0);
  const settledOtherwise = Number(payment.settledAmount || paid) - paid;
  const voided = isVoided(payment);
  const outstanding = voided ? 0 : outstandingAmountOf(payment);
  // Only an open payment can be late: a paid or cancelled one has no due date left to miss.
  const isOpen = isOpenObligation(payment);
  const overdue = isOpen && paymentTiming(payment).isOverdue;
  const variance = payment.variancePercent;

  const figures: RpFigure[] = [
    billed
      ? { label: 'Bill', value: currency(payment.billAmount || 0), note: payment.billNumber ? `No. ${payment.billNumber}` : undefined, accent: series.blue }
      : { label: 'Expected', value: currency(payment.expectedAmount), note: 'Bill not received', accent: series.blue },
    {
      label: 'Paid', value: currency(paid), accent: series.aqua,
      note: Math.abs(settledOtherwise) > 0.01 ? `and ${currency(settledOtherwise)} TDS, deductions` : payments ? `${payments} payment${payments === 1 ? '' : 's'}` : paid > 0 ? 'No transaction on record' : 'Nothing paid yet',
    },
    { label: 'Outstanding', value: currency(outstanding), note: voided ? `Payment ${payment.status.toLowerCase()}` : outstanding > 0.01 ? undefined : 'Nothing owed', accent: series.orange, alert: overdue },
    { label: 'Due', value: formatDay(payment.dueDate), note: isOpen ? dueText(payment, today) : payment.paymentDate ? `Paid on ${formatDay(payment.paymentDate)}` : undefined, accent: series.muted, alert: overdue },
  ];
  if (billed && typeof variance === 'number') {
    figures.push({
      label: 'Variance', accent: series.muted, alert: payment.varianceWarning,
      value: Math.abs(variance) < 0.05 ? 'None' : signedPercent(variance),
      note: payment.varianceBaseline ? `against ${currency(payment.varianceBaseline)}` : undefined,
      info: 'The bill against the previous one, or against the expected amount when there is no earlier bill.',
    });
  }
  return <RpStatStrip label="Payment figures" figures={figures} />;
}

function VarianceNote({ payment }: { payment: PaymentObligation }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      {payment.amountLimitExceeded && payment.maximumAmount
        ? `The bill is above the ${currency(payment.maximumAmount)} limit set on the master.`
        : 'The bill differs from earlier ones by more than the limit in Settings.'}{' '}
      Verifying and approving it takes a comment.
    </p>
  );
}

/* ── header and its actions ─────────────────────────────────────────────────────────────────── */

function PaymentHeader({ payment, allowReopen }: { payment: PaymentObligation; allowReopen: boolean }) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const may = (action: string) => can(action, 'Recurring Payments.Payments');
  const ended = isEnded(payment);
  const isMine = Boolean(payment.currentStepId && (payment.assignees || []).includes(user?.id || ''));
  const mayReassign = may('Reassign') || may('Bulk Assign');
  const mayDelegate = isMine && can('Delegate', 'Recurring Payments.Approvals');
  const canCancel = may('Cancel') && !['Closed', 'Cancelled', 'Waived', 'Rejected'].includes(payment.status);
  const priority = payment.priority || 'Normal';
  const close = (open: boolean) => { if (!open) setDialog(null); };
  const isDialog = (name: OpenDialog) => dialog === name;

  return (
    <>
      <PageHeader
        icon={ReceiptText}
        breadcrumbs={[{ label: 'Recurring Payments', href: '/recurring-payments/dashboard' }, { label: 'All payments', href: REGISTER }]}
        backHref={REGISTER}
        backLabel="All payments"
        title={payment.title}
        badge={<><StatusBadge status={effectiveStatus(payment)} /><StatusBadge tone={PRIORITY_TONE[priority] || 'neutral'}>{priority} priority</StatusBadge></>}
        meta={[{ label: 'Vendor', value: payment.vendorName || 'Not recorded' }, { label: 'Type', value: payment.sourceType === 'Manual' ? 'Manual' : 'Recurring' }]}
        actions={
          <>
            {isMine && (
              <Button asChild><Link href={`/recurring-payments/stage/${payment.currentStepId}?payment=${payment.id}`}><ClipboardCheck className="mr-2 h-4 w-4" aria-hidden="true" />Open my task</Link></Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline"><MoreHorizontal className="mr-2 h-4 w-4" aria-hidden="true" />Actions</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                {may('Edit') && isObligationEditable(payment) && (
                  <DropdownMenuItem asChild><Link href={`${REGISTER}/${payment.id}/edit`}><Pencil className="mr-2 h-4 w-4" aria-hidden="true" />Edit</Link></DropdownMenuItem>
                )}
                {!ended && (mayReassign || mayDelegate) && (
                  <DropdownMenuItem onSelect={() => setDialog('reassign')}><UserRoundPen className="mr-2 h-4 w-4" aria-hidden="true" />{mayReassign ? 'Reassign' : 'Hand over my step'}</DropdownMenuItem>
                )}
                {!ended && (may('Send Reminder') || may('Bulk Reminder')) && (
                  <DropdownMenuItem onSelect={() => setDialog('remind')}><BellRing className="mr-2 h-4 w-4" aria-hidden="true" />Send a reminder</DropdownMenuItem>
                )}
                {allowReopen && may('Reopen') && isReopenable(payment) && (
                  <DropdownMenuItem onSelect={() => setDialog('reopen')}><RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />Reopen</DropdownMenuItem>
                )}
                {/* After the menu has closed, or it is still on the page when the print is taken. */}
                <DropdownMenuItem onSelect={() => setTimeout(() => window.print(), 200)}><Printer className="mr-2 h-4 w-4" aria-hidden="true" />Print payment note</DropdownMenuItem>
                {(canCancel || may('Delete')) && <DropdownMenuSeparator />}
                {canCancel && <DropdownMenuItem className="text-rose-700" onSelect={() => setDialog('cancel')}><Ban className="mr-2 h-4 w-4" aria-hidden="true" />Cancel payment</DropdownMenuItem>}
                {may('Delete') && <DropdownMenuItem className="text-rose-700" onSelect={() => setDialog('delete')}><Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />Delete</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />
      <ReassignDialog open={isDialog('reassign')} onOpenChange={close} payments={[payment]} target={mayReassign ? 'owner' : 'step'} />
      <ReminderDialog open={isDialog('remind')} onOpenChange={close} payments={[payment]} />
      <ReopenDialog open={isDialog('reopen')} onOpenChange={close} payment={payment} />
      {isDialog('cancel') && <CancelDialog payment={payment} onOpenChange={close} />}
      <DeleteDialog payment={payment} open={isDialog('delete')} onOpenChange={close} />
    </>
  );
}

const recordedOn = (payment: PaymentObligation) => Number(payment.settledAmount || payment.paidAmount || 0);

function CancelDialog({ payment, onOpenChange }: { payment: PaymentObligation; onOpenChange: (open: boolean) => void }) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const recorded = recordedOn(payment);

  async function cancelPayment() {
    if (!user || saving || !can('Cancel', 'Recurring Payments.Payments')) return;
    const previousStatus = payment.status;
    const why = reason.trim();
    setSaving(true);
    try {
      const paymentRef = doc(db, RP_COLLECTIONS.payments, payment.id);
      const batch = writeBatch(db);
      batch.update(paymentRef, { status: 'Cancelled', workflowStatus: 'Completed', currentStepId: null, assignees: [], updatedAt: serverTimestamp() });
      batch.set(doc(collection(paymentRef, RP_COLLECTIONS.auditLogs)), {
        organizationId: payment.organizationId, paymentId: payment.id, action: 'Payment cancelled', summary: `${previousStatus} → Cancelled. Reason: ${why}`, reason: why,
        page: `${REGISTER}/${payment.id}`, recordId: payment.id, previousValue: { status: previousStatus }, newValue: { status: 'Cancelled' },
        userId: user.id, userName: user.name, createdAt: serverTimestamp(),
      });
      await batch.commit();
      logRecurringActivity(user, 'Cancel Payment', { previousStatus, reason: why }, { recordId: payment.id, recordRef: payment.title });
      // Withdraws a mirrored E-Approval request, which would otherwise stay open on a dead payment.
      syncRecurringPaymentApprovalInBackground(payment.id, user);
      toast({ title: 'Payment cancelled' });
      onOpenChange(false);
    } catch (error) {
      toast({ title: 'The payment was not cancelled', description: error instanceof Error ? error.message : 'Try again.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  }

  return (
    // "Keep payment", because "Cancel" beside "Cancel payment" does not say which one does it.
    <FormDialog open onOpenChange={onOpenChange} title="Cancel this payment?" description="It leaves every total and task list. The record and its history stay." submitLabel="Cancel payment" cancelLabel="Keep payment" submitting={saving} submitDisabled={!reason.trim()} onSubmit={cancelPayment}>
      {recorded > 0 && (
        <p className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />{currency(recorded)} is already recorded on it. If that entry is wrong, reverse the transaction first.
        </p>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="cancel-reason">Reason <span className="text-destructive">*</span></Label>
        <Textarea id="cancel-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={2} />
      </div>
    </FormDialog>
  );
}

/**
 * Hides the payment (see `visibleObligations`), which is not the same as cancelling it: a cancelled
 * payment stays on the register as a decision, while deleting withdraws a record that should never
 * have existed and keeps its trail. Refused once money is recorded, because hiding it would pull that
 * money out of the paid totals.
 */
function DeleteDialog({ payment, open, onOpenChange }: { payment: PaymentObligation; open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const recorded = recordedOn(payment);

  async function deletePayment() {
    if (!user || !can('Delete', 'Recurring Payments.Payments')) return;
    try {
      const paymentRef = doc(db, RP_COLLECTIONS.payments, payment.id);
      const batch = writeBatch(db);
      batch.update(paymentRef, { deleted: true, deletedAt: serverTimestamp(), deletedBy: user.id, updatedAt: serverTimestamp() });
      batch.set(doc(collection(paymentRef, RP_COLLECTIONS.auditLogs)), {
        organizationId: payment.organizationId, paymentId: payment.id, action: 'Payment deleted', summary: `${payment.title} (${payment.status}) hidden from registers and reports`,
        page: `${REGISTER}/${payment.id}`, recordId: payment.id, previousValue: { deleted: false, status: payment.status }, newValue: { deleted: true },
        userId: user.id, userName: user.name, createdAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (error) {
      toast({ title: 'The payment was not deleted', description: error instanceof Error ? error.message : 'Try again.', variant: 'destructive' });
      // Keeps the dialog open.
      throw error;
    }
    logRecurringActivity(user, 'Delete Payment', { status: payment.status, dueDate: payment.dueDate }, { recordId: payment.id, recordRef: payment.title });
    syncRecurringPaymentApprovalInBackground(payment.id, user);
    toast({ title: 'Payment deleted' });
    router.push(REGISTER);
  }

  if (recorded > 0) {
    return (
      <FormDialog open={open} onOpenChange={onOpenChange} title="This payment cannot be deleted" cancelLabel="Close">
        <p className="text-sm">{currency(recorded)} is recorded on it, and deleting it would take that money out of the paid totals. Cancel the payment instead, or reverse a wrong transaction first.</p>
      </FormDialog>
    );
  }
  return (
    <ConfirmDialog open={open} onOpenChange={onOpenChange} destructive title="Delete this payment?" description="It disappears from every register and report. Its history is kept for audit." onConfirm={deletePayment} />
  );
}
