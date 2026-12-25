'use client';

/**
 * Paying a payment that runs no workflow — raised before workflows existed, or not started yet —
 * straight from the register: its details, and the dialog that records a transaction against it.
 */

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import {
  arrayUnion, collection, doc, getDocs, onSnapshot, orderBy, query, runTransaction, serverTimestamp, Timestamp, where,
} from 'firebase/firestore';
import { ExternalLink, FileText, Plus, ReceiptText } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { FormDialog } from '@/components/shared/form-dialog';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import {
  PAYMENT_MODES, RP_COLLECTIONS, currency, obligationAmountOf, outstandingAmountOf, recurringDateOnly,
  type PaymentMode, type PaymentObligation, type PaymentTransaction, type RecurringPaymentAuditLog,
} from '@/lib/recurring-payments';
import { isReversed } from '@/lib/recurring-payments-action-rules';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { RpEmpty } from '../rp-ui';
import { paymentModeFieldRequired, useFieldControl } from '../use-field-control';
import { AmountInput, ChoiceSelect, focusFirstError, FormField, SummaryLine } from './form-parts';
import { uploadPaymentFile } from './manual-submission';
import { rowOutstanding, type RegisterRow } from './register-model';
import { acceptsDirectPayment } from './row-menu';

function formatTimestamp(value: unknown) {
  const data = value as { toDate?: () => Date; seconds?: number } | null;
  const date = data?.toDate ? data.toDate() : data?.seconds ? new Date(data.seconds * 1000) : null;
  return date ? date.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm font-medium">{children}</dd>
    </div>
  );
}

/** Some documents are a file's address, others the reference typed for a paper one. */
const isWebAddress = (reference: string) => /^https?:\/\//i.test(reference);

export function PaymentDetailDialog({ payment, personName, canRecord, requireReference, recordOpen, onRecordOpenChange, onClose }: {
  payment: RegisterRow | null;
  personName: (id: string) => string;
  canRecord: boolean;
  /** Settings › Organization: a transaction reference is asked for. */
  requireReference: boolean;
  recordOpen: boolean;
  onRecordOpenChange: (open: boolean) => void;
  onClose: () => void;
}) {
  // Rows are stored with the payment they were loaded for, so switching payments shows nothing
  // until the new snapshots arrive instead of flashing the previous payment's rows.
  const [transactionsFor, setTransactions] = useState<{ paymentId?: string; rows: PaymentTransaction[]; error?: boolean }>({ rows: [] });
  const [historyFor, setHistory] = useState<{ paymentId?: string; rows: RecurringPaymentAuditLog[]; error?: boolean }>({ rows: [] });
  // Keyed on the id: `payment` is a fresh object on every register snapshot, and resubscribing to
  // both subcollections on each one would be wasted reads.
  const paymentId = payment?.id;
  useEffect(() => {
    if (!paymentId) return;
    const newest = (name: string) => query(collection(db, RP_COLLECTIONS.payments, paymentId, name), orderBy('createdAt', 'desc'));
    const stops = [
      onSnapshot(
        newest(RP_COLLECTIONS.transactions),
        (snapshot) => setTransactions({ paymentId, rows: snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as PaymentTransaction) }),
        () => setTransactions({ paymentId, rows: [], error: true }),
      ),
      onSnapshot(
        newest(RP_COLLECTIONS.auditLogs),
        (snapshot) => setHistory({ paymentId, rows: snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as RecurringPaymentAuditLog) }),
        () => setHistory({ paymentId, rows: [], error: true }),
      ),
    ];
    return () => stops.forEach((stop) => stop());
  }, [paymentId]);

  if (!payment) return null;
  const transactions = transactionsFor.paymentId === paymentId ? transactionsFor.rows.filter((item) => !isReversed(item)) : [];
  const history = historyFor.paymentId === paymentId ? historyFor.rows : [];
  const workflow = payment.workflowHistory || [];
  const documents = payment.documentReferences || [];
  const recordable = canRecord && acceptsDirectPayment(payment, payment.rawStatus);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="xl" className="gap-4">
        <DialogHeader className="pr-20">
          <DialogTitle className="break-words">{payment.title}</DialogTitle>
          <DialogDescription>{payment.vendorName}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <dl className="grid grid-cols-2 gap-3 rounded-lg border p-3 sm:grid-cols-4">
            <Fact label={payment.billAmount ? 'Bill amount' : 'Expected amount'}>{currency(obligationAmountOf(payment))}</Fact>
            <Fact label="Paid">{currency(payment.paidAmount)}</Fact>
            <Fact label="Outstanding">{currency(rowOutstanding(payment))}</Fact>
            <Fact label="Status"><StatusBadge status={payment.status} /></Fact>
          </dl>
          <Tabs defaultValue="overview">
            <TabsList>
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="workflow">Workflow</TabsTrigger>
              <TabsTrigger value="transactions">Transactions</TabsTrigger>
              <TabsTrigger value="documents">Documents</TabsTrigger>
              <TabsTrigger value="history">History</TabsTrigger>
            </TabsList>
            <TabsContent value="overview" className="pt-2">
              <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Fact label="Category">{payment.category || '—'}</Fact>
                <Fact label="Owner">{payment.assignedTo ? personName(payment.assignedTo) : 'Unassigned'}</Fact>
                <Fact label="Billing period">{`${formatDay(payment.billingPeriodStart)} – ${formatDay(payment.billingPeriodEnd)}`}</Fact>
                <Fact label="Due date">{formatDay(payment.dueDate)}</Fact>
                <Fact label="Expected amount">{currency(payment.expectedAmount)}</Fact>
                <Fact label="Variance">{payment.billAmount ? `${Number(payment.variancePercent || 0).toFixed(1)}%` : '—'}</Fact>
                <Fact label="Stage">{payment.stage || '—'}</Fact>
                <Fact label="Approval">{payment.approvalMode || 'By workflow step'}</Fact>
              </dl>
            </TabsContent>
            <TabsContent value="workflow" className="pt-2">
              {workflow.length ? (
                <ol className="divide-y rounded-lg border">
                  {workflow.map((item, index) => (
                    <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2.5 text-sm">
                      <span className="min-w-0"><span className="font-medium">{item.action}</span>{` · ${item.stepName}`}</span>
                      <span className="text-xs text-muted-foreground">{item.userName}, {formatTimestamp(item.timestamp)}</span>
                      {item.comment && <span className="w-full break-words text-muted-foreground">{item.comment}</span>}
                    </li>
                  ))}
                </ol>
              ) : <RpEmpty>The workflow has not started.</RpEmpty>}
            </TabsContent>
            <TabsContent value="transactions" className="space-y-3 pt-2">
              {(recordable || payment.currentStepId) && (
                <div className="flex justify-end">
                  {recordable && (
                    <Button type="button" onClick={() => onRecordOpenChange(true)}>
                      <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                      Record payment
                    </Button>
                  )}
                  {payment.currentStepId && (
                    <Button asChild variant="outline">
                      <Link href={`/recurring-payments/stage/${payment.currentStepId}`}>
                        <ExternalLink className="mr-2 h-4 w-4" aria-hidden="true" />
                        Open workflow step
                      </Link>
                    </Button>
                  )}
                </div>
              )}
              {transactions.map((item) => (
                <dl key={item.id} className="grid grid-cols-2 items-center gap-3 rounded-lg border p-3 sm:grid-cols-6">
                  <Fact label="Date">{formatDay(item.paymentDate)}</Fact>
                  <Fact label="Amount">{currency(item.amount)}</Fact>
                  <Fact label="TDS">{currency(item.tdsAmount)}</Fact>
                  <Fact label="Mode">{item.mode}</Fact>
                  <Fact label="Reference">{item.transactionReference || '—'}</Fact>
                  <Fact label="Receipt">
                    {item.receiptUrl ? (
                      <a href={item.receiptUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline">
                        <ReceiptText className="h-3.5 w-3.5" aria-hidden="true" />
                        Open
                      </a>
                    ) : 'None'}
                  </Fact>
                </dl>
              ))}
              {!transactions.length && <RpEmpty>{transactionsFor.error ? 'The transactions could not be loaded.' : 'No transactions recorded.'}</RpEmpty>}
            </TabsContent>
            <TabsContent value="documents" className="pt-2">
              {documents.length ? (
                <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {documents.map((file, index) => {
                    const label = (
                      <>
                        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="min-w-0 flex-1 break-words font-medium">{isWebAddress(file.reference) ? file.category || file.action : file.reference}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">{formatTimestamp(file.addedAt)}</span>
                      </>
                    );
                    return (
                      <li key={index} className="text-sm">
                        {isWebAddress(file.reference)
                          ? <a href={file.reference} target="_blank" rel="noreferrer" className="flex items-center gap-2.5 rounded-lg border p-3 hover:bg-muted">{label}</a>
                          : <div className="flex items-center gap-2.5 rounded-lg border p-3">{label}</div>}
                      </li>
                    );
                  })}
                </ul>
              ) : <RpEmpty>No documents attached.</RpEmpty>}
            </TabsContent>
            <TabsContent value="history" className="pt-2">
              {history.length ? (
                <ol className="divide-y rounded-lg border">
                  {history.map((log) => (
                    <li key={log.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2.5 text-sm">
                      <span className="font-medium">{log.action}</span>
                      <span className="text-xs text-muted-foreground">{log.userName}, {formatTimestamp(log.createdAt)}</span>
                      <span className="w-full break-words text-muted-foreground">{log.summary}</span>
                    </li>
                  ))}
                </ol>
              ) : <RpEmpty>{historyFor.error ? 'The history could not be loaded.' : 'Nothing recorded yet.'}</RpEmpty>}
            </TabsContent>
          </Tabs>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
        {/* Inside this dialog, so a click in it does not count as a click outside this one. */}
        {recordOpen && <TransactionDialog payment={payment} requireReference={requireReference} onClose={() => onRecordOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

const BLANK = {
  amount: '', bankAccount: '', transactionReference: '', chequeNumber: '',
  tdsAmount: '', gstAmount: '', deductionAmount: '', adjustmentAmount: '', remarks: '',
};
type EntryKey = keyof typeof BLANK | 'paymentDate' | 'receiptFile';

/** Mounted when opened, so each one starts empty. */
function TransactionDialog({ payment, requireReference, onClose }: { payment: PaymentObligation; requireReference: boolean; onClose: () => void }) {
  const { user } = useAuth();
  const { toast } = useToast();
  // Record Payment's Field Control, so this asks for the same fields as the workflow step does.
  const { field } = useFieldControl('recordPayment');
  const [entry, setEntry] = useState(BLANK);
  const [paymentDate, setPaymentDate] = useState(() => recurringDateOnly(new Date()));
  const [mode, setMode] = useState<PaymentMode>('NEFT');
  const [receipt, setReceipt] = useState<File | null>(null);
  const [errors, setErrors] = useState<Partial<Record<EntryKey, string>>>({});
  const [saving, setSaving] = useState(false);

  const set = (key: keyof typeof BLANK) => (value: string) => {
    setEntry((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };
  // A field Field Control hides has no box, so nothing can be in it.
  const amountOf = (key: 'amount' | 'tdsAmount' | 'gstAmount' | 'deductionAmount' | 'adjustmentAmount') => Number(entry[key] || 0);
  const amount = amountOf('amount');
  const applied = amount + amountOf('tdsAmount') + amountOf('deductionAmount') + amountOf('adjustmentAmount');
  const outstanding = outstandingAmountOf(payment);
  const remaining = outstanding - applied;
  const typed = (key: 'bankAccount' | 'transactionReference' | 'chequeNumber') => entry[key].trim();
  const modeField = (key: 'bankAccount' | 'transactionReference' | 'chequeNumber') => {
    const setting = field(key);
    return { ...setting, required: paymentModeFieldRequired(key, mode, setting, requireReference) };
  };

  function check() {
    const found: typeof errors = {};
    if (!paymentDate) found.paymentDate = 'Enter the payment date';
    if (amount <= 0) found.amount = 'Enter the amount paid';
    else if (remaining < -0.01) found.amount = `Only ${currency(outstanding)} is outstanding, TDS, deductions and adjustments included`;
    for (const key of ['tdsAmount', 'gstAmount', 'deductionAmount'] as const) if (amountOf(key) < 0) found[key] = 'This cannot be negative';
    for (const key of ['bankAccount', 'transactionReference', 'chequeNumber'] as const) if (modeField(key).required && !typed(key)) found[key] = `${field(key).label} is required`;
    for (const key of ['tdsAmount', 'gstAmount', 'deductionAmount', 'adjustmentAmount'] as const) {
      if (field(key).visible && field(key).required && !entry[key].trim()) found[key] = `${field(key).label} is required`;
    }
    if (field('receiptFile').visible && field('receiptFile').required && !receipt?.size) found.receiptFile = `${field('receiptFile').label} is required`;
    return found;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    if (!user) return;
    const form = event.currentTarget;
    const found = check();
    setErrors(found);
    if (Object.keys(found).length) return focusFirstError(form);
    const transactionReference = typed('transactionReference');
    const tdsAmount = amountOf('tdsAmount');
    setSaving(true);
    try {
      const transactions = collection(db, RP_COLLECTIONS.payments, payment.id, RP_COLLECTIONS.transactions);
      // A blank reference (cash, or one made optional in Field Control) isn't a duplicate of another blank.
      if (transactionReference && !(await getDocs(query(transactions, where('transactionReference', '==', transactionReference)))).empty)
        throw new Error('This transaction reference is already recorded against the payment.');
      const receiptUrl = receipt?.size ? await uploadPaymentFile(payment.organizationId, payment.id, 'transactions', receipt) : '';
      const paymentRef = doc(db, RP_COLLECTIONS.payments, payment.id);
      // Read the payment inside the transaction so settledAmount/status/outstandingAmount are derived
      // from a fresh value, not the possibly-stale `payment` prop — otherwise two near-simultaneous
      // transactions could leave the totals and status out of sync.
      const newStatus = await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(paymentRef);
        if (!snapshot.exists()) throw new Error('This payment no longer exists.');
        const current = { id: snapshot.id, ...snapshot.data() } as PaymentObligation;
        // Re-checked on the fresh copy: the payment may have entered a workflow, been deleted or
        // concluded since this dialog opened.
        if (current.deleted || !acceptsDirectPayment(current, current.status))
          throw new Error(`A payment can no longer be recorded here (${current.deleted ? 'deleted' : current.status}).`);
        const billAmount = obligationAmountOf(current);
        const oldSettled = current.settledAmount || current.paidAmount || 0;
        if (applied > billAmount - oldSettled + 0.01)
          throw new Error(`Only ${currency(Math.max(0, billAmount - oldSettled))} is still outstanding, TDS, deductions and adjustments included.`);
        const newSettled = oldSettled + applied;
        const status: 'Paid' | 'Partially Paid' = newSettled >= billAmount - 0.01 ? 'Paid' : 'Partially Paid';
        transaction.set(doc(transactions), {
          organizationId: current.organizationId,
          paymentId: payment.id,
          paymentDate,
          amount,
          mode,
          bankAccount: typed('bankAccount'),
          transactionReference,
          chequeNumber: typed('chequeNumber'),
          tdsAmount,
          gstAmount: amountOf('gstAmount'),
          deductionAmount: amountOf('deductionAmount'),
          adjustmentAmount: amountOf('adjustmentAmount'),
          remarks: entry.remarks.trim(),
          receiptUrl,
          paidBy: user.id,
          paidByName: user.name,
          createdAt: serverTimestamp(),
        });
        const patch: Record<string, unknown> = {
          paidAmount: (current.paidAmount || 0) + amount,
          settledAmount: newSettled,
          outstandingAmount: Math.max(0, billAmount - newSettled),
          status,
          paymentDate,
          transactionReference,
          updatedAt: serverTimestamp(),
        };
        // Registered as proof of payment too, so `hasPaymentProof` (register filter, dashboard,
        // detail page) sees this receipt — the same entry the workflow stage writes.
        if (receiptUrl) {
          patch.documentReferences = arrayUnion({
            stepId: '',
            action: 'Record Payment',
            reference: receiptUrl,
            addedBy: user.id,
            addedAt: Timestamp.now(),
            category: 'Payment Proof',
            fileType: receipt?.type || receipt?.name.split('.').pop() || 'file',
            version: (current.documentReferences || []).filter((item) => !item.stepId && item.action === 'Record Payment').length + 1,
          });
        }
        transaction.update(paymentRef, patch);
        transaction.set(doc(collection(paymentRef, RP_COLLECTIONS.auditLogs)), {
          organizationId: current.organizationId,
          paymentId: payment.id,
          action: 'Payment transaction recorded',
          summary: `${currency(amount)} via ${mode}${transactionReference ? ` (${transactionReference})` : ''}`,
          userId: user.id,
          userName: user.name,
          metadata: { amount, appliedAmount: applied, mode, transactionReference },
          createdAt: serverTimestamp(),
        });
        return status;
      });
      logRecurringActivity(user, 'Record Legacy Payment', {
        amount, appliedAmount: applied, mode, transactionReference: transactionReference || undefined, resultingStatus: newStatus,
      }, { recordId: payment.id, recordRef: payment.title });
      toast({ title: 'Payment recorded', description: newStatus === 'Paid' ? 'The bill is fully settled.' : 'The bill is still partly unpaid.' });
      onClose();
    } catch (error) {
      toast({ title: 'The payment could not be recorded', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      size="lg"
      title="Record payment"
      description={`${payment.title}, ${currency(outstanding)} outstanding`}
      onSubmit={submit}
      submitLabel="Record payment"
      submitting={saving}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField setting={field('paymentDate')} error={errors.paymentDate}>
          {(control) => <Input {...control} type="date" value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} />}
        </FormField>
        <FormField setting={field('paymentAmount')} error={errors.amount}>
          {(control) => <AmountInput control={control} value={entry.amount} onChange={set('amount')} />}
        </FormField>
        <FormField setting={{ ...field('mode'), visible: true }}>
          {(control) => <ChoiceSelect control={control} value={mode} onChange={(value) => setMode(value as PaymentMode)} options={PAYMENT_MODES.map((item) => ({ value: item, label: item }))} />}
        </FormField>
        <FormField setting={modeField('bankAccount')} error={errors.bankAccount}>
          {(control) => <Input {...control} value={entry.bankAccount} onChange={(event) => set('bankAccount')(event.target.value)} />}
        </FormField>
        <FormField setting={modeField('transactionReference')} error={errors.transactionReference}>
          {(control) => <Input {...control} value={entry.transactionReference} onChange={(event) => set('transactionReference')(event.target.value)} />}
        </FormField>
        <FormField setting={modeField('chequeNumber')} error={errors.chequeNumber}>
          {(control) => <Input {...control} value={entry.chequeNumber} onChange={(event) => set('chequeNumber')(event.target.value)} />}
        </FormField>
        <FormField setting={field('tdsAmount')} error={errors.tdsAmount}>
          {(control) => <AmountInput control={control} value={entry.tdsAmount} onChange={set('tdsAmount')} />}
        </FormField>
        <FormField setting={field('gstAmount')} error={errors.gstAmount} info="For the record only: it is part of the amount paid and does not settle anything more.">
          {(control) => <AmountInput control={control} value={entry.gstAmount} onChange={set('gstAmount')} />}
        </FormField>
        <FormField setting={field('deductionAmount')} error={errors.deductionAmount}>
          {(control) => <AmountInput control={control} value={entry.deductionAmount} onChange={set('deductionAmount')} />}
        </FormField>
        <FormField setting={field('adjustmentAmount')} error={errors.adjustmentAmount}>
          {(control) => <AmountInput control={control} value={entry.adjustmentAmount} onChange={set('adjustmentAmount')} allowNegative />}
        </FormField>
        <FormField setting={field('receiptFile')} error={errors.receiptFile} className="sm:col-span-2">
          {(control) => <Input {...control} type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(event) => setReceipt(event.target.files?.[0] ?? null)} />}
        </FormField>
        <FormField setting={{ visible: true, required: false, label: 'Remarks' }} className="sm:col-span-2">
          {(control) => <Textarea {...control} value={entry.remarks} onChange={(event) => set('remarks')(event.target.value)} />}
        </FormField>
      </div>
      <dl className="space-y-1.5 rounded-lg border p-3" aria-live="polite">
        <SummaryLine label="Outstanding" value={currency(outstanding)} />
        <SummaryLine label="Settled by this entry" value={currency(applied)} />
        <SummaryLine label="Left to pay" value={currency(Math.max(0, remaining))} strong />
      </dl>
    </FormDialog>
  );
}
