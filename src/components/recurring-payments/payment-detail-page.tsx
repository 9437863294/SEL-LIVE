'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Ban, BellRing, ClipboardCheck, Loader2, Lock, MoreHorizontal, Pencil, Printer, ReceiptText, RotateCcw, Trash2, UserRoundPen } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { FormDialog } from '@/components/shared/form-dialog';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  currency,
  effectiveStatus,
  isObligationEditable,
  isOpenObligation,
  isWithExpenses,
  outstandingAmountOf,
  paymentTiming,
  type PaymentObligation,
  type RecurringWorkflowStep,
} from '@/lib/recurring-payments';
import { cancelPayment, deletePayment, liveTransactions } from '@/lib/recurring-payments-actions';
import { cancelBlock, deleteBlock, dueText, expenseLockOf, isBillCorrectable, isEnded, isReopenable, paymentPlaceOf } from '@/lib/recurring-payments-action-rules';
import { formatDay, isVoided } from '@/lib/recurring-payments-analytics';
import { syncRecurringPaymentApprovalInBackground } from '@/lib/recurring-payments-e-approval-service';
import { refreshExpensePayments } from '@/lib/recurring-payments-expense-client';
import { PaymentEApprovalCard } from './e-approval-link-card';
import { useBillSteps, useMaySend } from './expenses/expense-data';
import { ExpensePlaceBadge } from './expenses/send-dialogs';
import { ExpenseNotice, ExpenseRequestPanel } from './payment/expense-panel';
import { signedPercent } from './payment/format';
import { BillPanel, ChargePanel, CyclesPanel, DocumentsPanel, PeoplePanel, VendorPanel } from './payment/payment-facts';
import { PaymentTimeline } from './payment/payment-timeline';
import { PaymentTransactions } from './payment/payment-transactions';
import { usePaymentRecord } from './payment/use-payment-record';
import { WorkflowLine } from './payment/workflow-line';
import { ReassignDialog, ReminderDialog, ReopenDialog } from './payment-action-dialogs';
import PaymentPrintNote from './payment-print-note';
import { RpStatStrip, useRpSeries, type RpFigure } from './rp-ui';
import { useRpSettings, useToday } from './use-rp-data';

const REGISTER = '/recurring-payments/payments';
const PRIORITY_TONE: Record<string, StatusTone> = { Low: 'neutral', Normal: 'neutral', High: 'warning', Critical: 'danger', Urgent: 'danger' };

type OpenDialog = 'reassign' | 'remind' | 'reopen' | 'cancel' | 'delete' | null;

export default function RecurringPaymentDetailPage({ paymentId }: { paymentId: string }) {
  const { user, users } = useAuth();
  const record = usePaymentRecord(paymentId);
  const { payment, transactions } = record;
  const { settings } = useRpSettings();
  // Waited for: against the default steps, a bill at one of the organization's own reads as finished.
  const { steps: workflow, loading: stepsLoading } = useBillSteps();
  const { today } = useToday();
  // Read once: "waiting 3 h" need not tick, and a render must not depend on the clock.
  const [now] = useState(() => Date.now());

  // Reconciles on open, so a decision taken in E-Approval shows here even if the write-back after it
  // failed (a browser closed mid-action, an offline moment). It does nothing when the two agree, or
  // when the bridge is off.
  useEffect(() => {
    syncRecurringPaymentApprovalInBackground(paymentId, user);
  }, [paymentId, user]);

  // Asked for once on opening, so what happened in Daily Requisition or Bank Balance is here now rather
  // than at the next scheduled look. One cancelled there may have been received again since; one taken
  // up again here is left to its steps.
  const isFollowed = Boolean(payment?.expense?.requestNo) && (payment && isWithExpenses(payment) ? isOpenObligation(payment) : payment?.status === 'Payment Failed');
  const refreshed = useRef('');
  useEffect(() => {
    if (!isFollowed || refreshed.current === paymentId) return;
    refreshed.current = paymentId;
    void refreshExpensePayments({ paymentIds: [paymentId] });
  }, [isFollowed, paymentId]);

  // The directory loads after the page does; until then nobody is a "former user".
  const nameOf = useCallback((id?: string) => (!id ? '' : !users.length ? '…' : users.find((person) => person.id === id)?.name || 'Former user'), [users]);

  if (record.loading || stepsLoading) {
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

  const place = paymentPlaceOf(payment, workflow);
  return (
    <>
      {/* The printable note, always of the record on screen; `@media print` swaps which of the two shows. */}
      <div className="rp-print-document">
        <PaymentPrintNote payment={payment} workflow={workflow} nameOf={nameOf} transactions={liveTransactions(transactions)} />
      </div>
      <div className="rp-print-hide space-y-4">
        <PaymentHeader payment={payment} workflow={workflow} allowReopen={settings.controls.allowAuthorizedReopen} />
        <PaymentFigures payment={payment} payments={liveTransactions(transactions).length} today={today} />
        <ExpenseNotice payment={payment} workflow={workflow} autoSend={settings.expense.autoSend} />
        {payment.varianceWarning && <VarianceNote payment={payment} isAtBill={place === 'bill'} />}
        <PaymentEApprovalCard payment={payment} />
        <WorkflowLine payment={payment} workflow={workflow} nameOf={nameOf} now={now} />
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
          <div className="min-w-0 space-y-4 lg:col-span-2">
            <BillPanel payment={payment} />
            <ExpenseRequestPanel payment={payment} />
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
  // A bill paid in full settles whole, so what was paid too little or too much is not TDS either.
  const settledOtherwise = Number(payment.settledAmount || paid) - paid - Number(payment.expense?.difference || 0);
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

function VarianceNote({ payment, isAtBill }: { payment: PaymentObligation; /** Still to be verified and approved. */ isAtBill: boolean }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      {payment.amountLimitExceeded && payment.maximumAmount
        ? `The bill is above the ${currency(payment.maximumAmount)} limit set on the master.`
        : 'The bill differs from earlier ones by more than the limit in Settings.'}
      {isAtBill && ' Verifying and approving it takes a comment.'}
    </p>
  );
}

/* ── header and its actions ─────────────────────────────────────────────────────────────────── */

function PaymentHeader({ payment, workflow, allowReopen }: { payment: PaymentObligation; workflow: RecurringWorkflowStep[]; allowReopen: boolean }) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const may = (action: string) => can(action, 'Recurring Payments.Payments');
  const maySend = useMaySend();
  // Why nothing here may change it: Expenses has it, or has paid it.
  const locked = expenseLockOf(payment);
  const place = paymentPlaceOf(payment, workflow);
  const isHeld = !locked && !isEnded(payment, workflow);
  // A step that paid or closed by hand is gone, and its task with it.
  const isMine = workflow.some((step) => step.id === payment.currentStepId) && (payment.assignees || []).includes(user?.id || '');
  const mayReassign = may('Reassign') || may('Bulk Assign');
  const mayDelegate = isMine && can('Delegate', 'Recurring Payments.Approvals');
  const canCancel = may('Cancel') && !cancelBlock(payment);
  const canDelete = may('Delete') && !locked;
  const canEdit = (may('Edit') && isObligationEditable(payment)) || (isBillCorrectable(payment) && (maySend || may('Edit')));
  // Where it has got to on its way to being paid. "Paid" says it all, unless its cheque is dated ahead.
  const showsPlace = !['bill', 'closed'].includes(place) && !(place === 'paid' && (payment.expense?.label || 'Paid') === 'Paid');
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
        badge={<><StatusBadge status={effectiveStatus(payment)} />{showsPlace && <ExpensePlaceBadge payment={payment} steps={workflow} />}<StatusBadge tone={PRIORITY_TONE[priority] || 'neutral'}>{priority} priority</StatusBadge></>}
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
              <DropdownMenuContent align="end" className="w-64">
                {locked && (
                  <>
                    <DropdownMenuLabel className="flex items-start gap-2 text-xs font-normal text-muted-foreground"><Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{locked}</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                  </>
                )}
                {canEdit && (
                  <DropdownMenuItem asChild><Link href={`${REGISTER}/${payment.id}/edit`}><Pencil className="mr-2 h-4 w-4" aria-hidden="true" />{isBillCorrectable(payment) ? 'Correct the bill' : 'Edit'}</Link></DropdownMenuItem>
                )}
                {isHeld && (mayReassign || mayDelegate) && (
                  <DropdownMenuItem onSelect={() => setDialog('reassign')}><UserRoundPen className="mr-2 h-4 w-4" aria-hidden="true" />{mayReassign ? 'Reassign' : 'Hand over my step'}</DropdownMenuItem>
                )}
                {isHeld && (may('Send Reminder') || may('Bulk Reminder')) && (
                  <DropdownMenuItem onSelect={() => setDialog('remind')}><BellRing className="mr-2 h-4 w-4" aria-hidden="true" />Send a reminder</DropdownMenuItem>
                )}
                {allowReopen && may('Reopen') && isReopenable(payment) && (
                  <DropdownMenuItem onSelect={() => setDialog('reopen')}><RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />Reopen</DropdownMenuItem>
                )}
                {/* After the menu has closed, or it is still on the page when the print is taken. */}
                <DropdownMenuItem onSelect={() => setTimeout(() => window.print(), 200)}><Printer className="mr-2 h-4 w-4" aria-hidden="true" />Print payment note</DropdownMenuItem>
                {(canCancel || canDelete) && <DropdownMenuSeparator />}
                {canCancel && <DropdownMenuItem className="text-rose-700" onSelect={() => setDialog('cancel')}><Ban className="mr-2 h-4 w-4" aria-hidden="true" />Cancel payment</DropdownMenuItem>}
                {canDelete && <DropdownMenuItem className="text-rose-700" onSelect={() => setDialog('delete')}><Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />Delete</DropdownMenuItem>}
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

/** A request cancelled in Daily Requisition is still in Expenses, where it could be received again. */
function RequestStays({ payment }: { payment: PaymentObligation }) {
  if (!payment.expense?.requestNo || !payment.expense.receptionNo) return null;
  return (
    <p className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />Request {payment.expense.requestNo} stays in Expenses and could be received again. Tell finance not to pay it.
    </p>
  );
}

function CancelDialog({ payment, onOpenChange }: { payment: PaymentObligation; onOpenChange: (open: boolean) => void }) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const recorded = recordedOn(payment);

  async function submit() {
    if (!user || saving || !can('Cancel', 'Recurring Payments.Payments')) return;
    setSaving(true);
    try {
      await cancelPayment(payment, { reason }, user);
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
    <FormDialog open onOpenChange={onOpenChange} title="Cancel this payment?" description="It leaves every total and task list. The record and its history stay." submitLabel="Cancel payment" cancelLabel="Keep payment" submitting={saving} submitDisabled={!reason.trim()} onSubmit={submit}>
      {recorded > 0 && (
        <p className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />{currency(recorded)} is already recorded on it. If that entry is wrong, reverse the transaction first.
        </p>
      )}
      <RequestStays payment={payment} />
      <div className="space-y-1.5">
        <Label htmlFor="cancel-reason">Reason <span className="text-destructive">*</span></Label>
        <Textarea id="cancel-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={2} />
      </div>
    </FormDialog>
  );
}

function DeleteDialog({ payment, open, onOpenChange }: { payment: PaymentObligation; open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const recorded = recordedOn(payment);

  async function submit() {
    if (!user || !can('Delete', 'Recurring Payments.Payments')) return;
    try {
      await deletePayment(payment, user);
    } catch (error) {
      toast({ title: 'The payment was not deleted', description: error instanceof Error ? error.message : 'Try again.', variant: 'destructive' });
      // Keeps the dialog open.
      throw error;
    }
    toast({ title: 'Payment deleted' });
    router.push(REGISTER);
  }

  if (deleteBlock(payment)) {
    return (
      <FormDialog open={open} onOpenChange={onOpenChange} title="This payment cannot be deleted" cancelLabel="Close">
        <p className="text-sm">{recorded > 0 ? `${currency(recorded)} is recorded on it, and deleting it would take that money out of the paid totals. Cancel the payment instead, or reverse a wrong transaction first.` : deleteBlock(payment)}</p>
      </FormDialog>
    );
  }
  return (
    <ConfirmDialog open={open} onOpenChange={onOpenChange} destructive title="Delete this payment?" description="It disappears from every register and report. Its history is kept for audit." onConfirm={submit}>
      <RequestStays payment={payment} />
    </ConfirmDialog>
  );
}
