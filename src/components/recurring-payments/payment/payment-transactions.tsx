'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { arrayUnion, collection, doc, serverTimestamp, Timestamp, writeBatch } from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { AlertTriangle, MoreHorizontal, Pencil, ReceiptText, Undo2, UploadCloud, WalletCards } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { FormDialog } from '@/components/shared/form-dialog';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { diffFields } from '@/lib/activity-logger';
import { db } from '@/lib/firebase';
import { storage } from '@/lib/firebase-storage';
import {
  PAYMENT_MODES,
  RP_COLLECTIONS,
  currency,
  maskAccount,
  obligationAmountOf,
  type PaymentMode,
  type PaymentObligation,
  type PaymentTransaction,
  type RecurringPaymentSettings,
} from '@/lib/recurring-payments';
import { deleteTransaction, liveTransactions } from '@/lib/recurring-payments-actions';
import { isReversed, latestTransaction, reversalBlock, settledByTransaction, type RpTransaction } from '@/lib/recurring-payments-action-rules';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { cn } from '@/lib/utils';
import { PersonPicker } from '../masters/person-picker';
import { RP_PIN_END, RP_PIN_END_HEAD } from '../rp-ui';
import { paymentModeFieldRequired, useFieldControl, type RPFieldSetting } from '../use-field-control';
import { dateTime } from './format';

const RECEIPT_TYPES = '.pdf,.png,.jpg,.jpeg,.webp';
const sumOf = (rows: RpTransaction[], pick: (row: RpTransaction) => number | undefined) => rows.reduce((sum, row) => sum + Number(pick(row) || 0), 0);
const referenceOf = (transaction: RpTransaction) => transaction.reversedReference || transaction.transactionReference || transaction.chequeNumber || '';

type Open = { kind: 'view' | 'edit' | 'receipt' | 'reverse'; transaction: RpTransaction } | null;

/** Stores a chosen receipt and returns its link; an empty string when no file was chosen. */
async function uploadReceipt(payment: PaymentObligation, file: FormDataEntryValue | null): Promise<string> {
  if (!(file instanceof File) || !file.size) return '';
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const target = storageRef(storage, `recurring-payments/${payment.organizationId}/${payment.id}/transactions/${Date.now()}-${safeName}`);
  await uploadBytes(target, file);
  return getDownloadURL(target);
}

/** The payments recorded against the bill: table, details, corrections, receipts and reversal. */
export function PaymentTransactions({ payment, transactions, settings }: { payment: PaymentObligation; transactions: RpTransaction[]; settings: RecurringPaymentSettings }) {
  const { user, users } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  // The Record Payment form's Field Control, so correcting a transaction asks for the same fields.
  const { field } = useFieldControl('recordPayment');
  const [open, setOpen] = useState<Open>(null);
  // One flag for every write here, so none can be fired twice or alongside another.
  const [saving, setSaving] = useState(false);
  const close = () => setOpen(null);

  // Correcting a recorded transaction changes financial history, so it is locked exactly where the
  // organization has said closed payments are locked.
  const locked = settings.controls.lockClosedPayments && ['Closed', 'Cancelled', 'Waived'].includes(payment.status);
  // "Record Payment" is accepted too, for roles set up before the finer actions existed.
  const canEdit = can('Edit Transaction', 'Recurring Payments.Payment Processing') || can('Record Payment', 'Recurring Payments.Payments');
  const canUpload = canEdit || can('Upload Receipt', 'Recurring Payments.Payment Processing');
  const canReverse = can('Delete Transaction', 'Recurring Payments.Payment Processing');

  const live = liveTransactions(transactions);
  const paid = sumOf(live, (row) => row.amount);
  const mismatch = Math.abs(paid - Number(payment.paidAmount || 0)) > 0.01;

  const failed = (title: string, error: unknown) =>
    toast({ title, description: error instanceof Error ? error.message : 'Try again.', variant: 'destructive' });

  /** Registers a receipt as proof of payment (`hasPaymentProof`), in the shape the workflow writes. */
  function proofOf(receiptUrl: string, file: FormDataEntryValue | null) {
    const stepId = payment.currentStepId || '';
    return arrayUnion({
      stepId, action: 'Record Payment', reference: receiptUrl, addedBy: user?.id || '', addedAt: Timestamp.now(), category: 'Payment Proof',
      fileType: file instanceof File ? file.type || file.name.split('.').pop() || 'file' : 'file',
      version: (payment.documentReferences || []).filter((item) => item.stepId === stepId && item.action === 'Record Payment').length + 1,
    });
  }

  const auditRef = () => doc(collection(db, RP_COLLECTIONS.payments, payment.id, RP_COLLECTIONS.auditLogs));
  const transactionRef = (id: string) => doc(db, RP_COLLECTIONS.payments, payment.id, RP_COLLECTIONS.transactions, id);

  async function saveReceipt(event: FormEvent<HTMLFormElement>, original: RpTransaction) {
    if (!user || saving) return;
    if (locked) return void toast({ title: 'This payment is closed and its transactions are locked', variant: 'destructive' });
    const file = new FormData(event.currentTarget).get('receiptFile');
    setSaving(true);
    try {
      const receiptUrl = await uploadReceipt(payment, file);
      if (!receiptUrl) return void toast({ title: 'Choose a file to upload', variant: 'destructive' });
      const batch = writeBatch(db);
      batch.update(transactionRef(original.id), { receiptUrl, updatedAt: serverTimestamp(), updatedBy: user.id });
      batch.update(doc(db, RP_COLLECTIONS.payments, payment.id), { documentReferences: proofOf(receiptUrl, file), updatedAt: serverTimestamp() });
      batch.set(auditRef(), {
        organizationId: payment.organizationId, paymentId: payment.id, action: 'Receipt uploaded',
        summary: `Receipt attached to the payment of ${currency(original.amount)} made on ${formatDay(original.paymentDate)}`,
        userId: user.id, userName: user.name, createdAt: serverTimestamp(),
      });
      await batch.commit();
      logRecurringActivity(user, 'Upload Payment Receipt', { transactionAmount: original.amount, transactionDate: original.paymentDate }, { recordId: payment.id, recordRef: payment.title });
      close();
      toast({ title: 'Receipt uploaded' });
    } catch (error) {
      failed('The receipt was not uploaded', error);
    } finally {
      setSaving(false);
    }
  }

  async function saveEdit(event: FormEvent<HTMLFormElement>, original: RpTransaction, mode: PaymentMode, paidBy: string) {
    if (!user || saving) return;
    const refuse = (title: string, description?: string) => void toast({ title, description, variant: 'destructive' });
    if (!canEdit) return refuse('Your role does not allow editing transactions');
    if (locked) return refuse('This payment is closed and its transactions are locked');
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) || '').trim();
    const amount = Number(form.get('amount') || 0);
    const bankAccount = text('bankAccount');
    const chequeNumber = text('chequeNumber');
    const transactionReference = text('transactionReference');
    const reason = text('correctionReason');
    if (amount <= 0) return refuse('The amount must be more than zero');
    if (!chequeNumber && paymentModeFieldRequired('chequeNumber', mode, field('chequeNumber'))) return refuse(`${field('chequeNumber').label} is required for cheque payments`);
    if (!bankAccount && paymentModeFieldRequired('bankAccount', mode, field('bankAccount'))) return refuse(`${field('bankAccount').label} is required for electronic payments`);
    if (transactionReference && live.some((item) => item.id !== original.id && item.transactionReference === transactionReference)) {
      return refuse('Another transaction on this payment has the same reference');
    }
    const updated: RpTransaction = {
      ...original,
      paymentDate: text('paymentDate') || original.paymentDate,
      amount,
      mode,
      bankAccount: mode === 'Cash' ? '' : bankAccount,
      transactionReference,
      chequeNumber: mode === 'Cheque' ? chequeNumber : '',
      tdsAmount: Number(form.get('tdsAmount') || 0),
      gstAmount: Number(form.get('gstAmount') || 0),
      deductionAmount: Number(form.get('deductionAmount') || 0),
      adjustmentAmount: Number(form.get('adjustmentAmount') || 0),
      remarks: text('remarks'),
      paidBy: paidBy || original.paidBy,
      paidByName: users.find((entry) => entry.id === paidBy)?.name || original.paidByName,
    };
    // Totals do not depend on the receipt, so over-settlement is caught before any upload.
    const next = live.map((item) => (item.id === original.id ? updated : item));
    const paidAmount = sumOf(next, (item) => item.amount);
    const settledAmount = next.reduce((sum, item) => sum + settledByTransaction(item), 0);
    const obligationAmount = obligationAmountOf(payment);
    if (settledAmount > obligationAmount + 0.01) {
      return refuse('This would settle more than the bill', `${currency(settledAmount)} (payments plus TDS, deductions and adjustments) against ${currency(obligationAmount)}.`);
    }
    const derivedStatus = settledAmount >= obligationAmount - 0.01 ? 'Paid' : 'Partially Paid';
    const inPaidStatus = ['Paid', 'Partially Paid'].includes(payment.status);
    // At a workflow step the step owns the status; changing it here would strand the payment there
    // (reading Paid while still waiting at Payment Processing).
    const heldByStep = Boolean(payment.currentStepId) && inPaidStatus && derivedStatus !== payment.status;
    setSaving(true);
    try {
      const file = form.get('receiptFile');
      const receiptUrl = await uploadReceipt(payment, file);
      if (receiptUrl) updated.receiptUrl = receiptUrl;
      const { id: _id, ...fields } = updated;
      const latest = latestTransaction(next);
      const batch = writeBatch(db);
      batch.update(transactionRef(original.id), { ...fields, updatedAt: serverTimestamp(), updatedBy: user.id });
      batch.update(doc(db, RP_COLLECTIONS.payments, payment.id), {
        paidAmount, settledAmount, outstandingAmount: Math.max(0, obligationAmount - settledAmount),
        // The payment carries its latest instalment's date and reference; a corrected date has to
        // reach it, or the on-time reports keep judging the wrong one.
        paymentDate: latest?.paymentDate || '', transactionReference: latest?.transactionReference || '',
        ...(!payment.currentStepId && inPaidStatus ? { status: derivedStatus } : {}),
        ...(receiptUrl ? { documentReferences: proofOf(receiptUrl, file) } : {}),
        updatedAt: serverTimestamp(),
      });
      batch.set(auditRef(), {
        organizationId: payment.organizationId, paymentId: payment.id, action: 'Transaction edited',
        summary: `${currency(original.amount)} by ${original.mode} → ${currency(updated.amount)} by ${updated.mode}.${reason ? ` Reason: ${reason}` : ''}`,
        metadata: { transactionId: original.id, before: snapshotOf(original), after: snapshotOf(updated), reason },
        userId: user.id, userName: user.name, createdAt: serverTimestamp(),
      });
      await batch.commit();
      logRecurringActivity(user, 'Edit Payment Transaction', { transactionId: original.id, reason: reason || undefined, changes: diffFields(snapshotOf(original), snapshotOf(updated)) }, { recordId: payment.id, recordRef: payment.title });
      close();
      toast({
        title: 'Transaction updated',
        description: heldByStep ? `The status stays ${payment.status} until the ${payment.stage || 'current'} step is completed.` : undefined,
      });
    } catch (error) {
      failed('The transaction was not updated', error);
    } finally {
      setSaving(false);
    }
  }

  async function saveReversal(original: RpTransaction, reason: string) {
    if (!user || saving) return;
    setSaving(true);
    try {
      await deleteTransaction(payment, original, { reason }, user);
      close();
      toast({ title: 'Transaction reversed', description: `${currency(original.amount)} was taken back out of this payment.` });
    } catch (error) {
      failed('The transaction was not reversed', error);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <TableCard
        title="Payments made"
        icon={WalletCards}
        count={live.length}
        noun="payment"
        description="Settled is the money paid plus TDS, deductions and adjustments. A reversed transaction stays on the list, struck through, and counts nowhere."
        descriptionAs="info"
        scroll="natural"
        toolbar={
          locked && transactions.length ? <p className="text-xs text-amber-800">This payment is {payment.status.toLowerCase()}, so its transactions are locked.</p>
          : mismatch && transactions.length ? (
            <p className="flex items-start gap-1.5 text-xs text-amber-800">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              These add up to {currency(paid)}, but the payment records {currency(payment.paidAmount || 0)} paid.
            </p>
          ) : undefined
        }
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Paid on</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead className="text-right">TDS</TableHead>
              <TableHead className="text-right">GST</TableHead>
              <TableHead>Mode</TableHead>
              <TableHead>Reference</TableHead>
              <TableHead>Receipt</TableHead>
              <TableHead className={RP_PIN_END_HEAD}><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {transactions.map((transaction) => {
              const gone = isReversed(transaction);
              const struck = gone ? 'text-muted-foreground line-through' : undefined;
              const label = `${currency(transaction.amount)} paid on ${formatDay(transaction.paymentDate)}`;
              return (
                <TableRow key={transaction.id}>
                  <TableCell className={cn('whitespace-nowrap', struck)}>{formatDay(transaction.paymentDate)}</TableCell>
                  <TableCell className={cn('whitespace-nowrap text-right font-medium tabular-nums', struck)}>{currency(transaction.amount)}</TableCell>
                  <TableCell className={cn('whitespace-nowrap text-right tabular-nums', struck)}>{transaction.tdsAmount ? currency(transaction.tdsAmount) : '—'}</TableCell>
                  <TableCell className={cn('whitespace-nowrap text-right tabular-nums', struck)}>{transaction.gstAmount ? currency(transaction.gstAmount) : '—'}</TableCell>
                  <TableCell className={cn('whitespace-nowrap', struck)}>{transaction.mode}</TableCell>
                  <TableCell className={cn('max-w-[10rem] truncate font-mono text-xs', struck)} title={referenceOf(transaction) || undefined}>{referenceOf(transaction) || '—'}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {gone ? <StatusBadge tone="neutral">Reversed</StatusBadge>
                      : transaction.receiptUrl ? <ReceiptLink url={transaction.receiptUrl} label={`Receipt for ${label}`} />
                      : <StatusBadge tone="warning">Missing</StatusBadge>}
                  </TableCell>
                  <TableCell className={RP_PIN_END}>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Actions for ${label}`}><MoreHorizontal className="h-4 w-4" aria-hidden="true" /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setOpen({ kind: 'view', transaction })}><ReceiptText className="mr-2 h-4 w-4" aria-hidden="true" />View details</DropdownMenuItem>
                        {!gone && canEdit && <DropdownMenuItem disabled={locked} onSelect={() => setOpen({ kind: 'edit', transaction })}><Pencil className="mr-2 h-4 w-4" aria-hidden="true" />Edit</DropdownMenuItem>}
                        {!gone && canUpload && !canEdit && (
                          <DropdownMenuItem disabled={locked} onSelect={() => setOpen({ kind: 'receipt', transaction })}>
                            <UploadCloud className="mr-2 h-4 w-4" aria-hidden="true" />{transaction.receiptUrl ? 'Replace receipt' : 'Upload receipt'}
                          </DropdownMenuItem>
                        )}
                        {!gone && canReverse && <DropdownMenuItem className="text-rose-700" onSelect={() => setOpen({ kind: 'reverse', transaction })}><Undo2 className="mr-2 h-4 w-4" aria-hidden="true" />Reverse</DropdownMenuItem>}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              );
            })}
            {!transactions.length && <TableEmpty colSpan={8}>No payment recorded yet.</TableEmpty>}
          </TableBody>
          {live.length > 1 && (
            <TableFooter>
              <TableRow>
                <TableCell>Total</TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">{currency(paid)}</TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">{currency(sumOf(live, (row) => row.tdsAmount))}</TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">{currency(sumOf(live, (row) => row.gstAmount))}</TableCell>
                <TableCell colSpan={4} />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </TableCard>

      {open?.kind === 'view' && <TransactionDetails transaction={open.transaction} onClose={close} />}
      {open?.kind === 'edit' && <EditTransactionDialog transaction={open.transaction} field={field} saving={saving} onClose={close} onSave={(event, mode, paidBy) => saveEdit(event, open.transaction, mode, paidBy)} />}
      {open?.kind === 'receipt' && (
        <FormDialog open onOpenChange={(next) => !next && close()} title={open.transaction.receiptUrl ? 'Replace receipt' : 'Upload receipt'} description={`${currency(open.transaction.amount)} paid on ${formatDay(open.transaction.paymentDate)} by ${open.transaction.mode}`} submitLabel="Upload" submitting={saving} onSubmit={(event) => saveReceipt(event, open.transaction)}>
          <Field label="Receipt file" htmlFor="receipt-file"><Input id="receipt-file" name="receiptFile" type="file" accept={RECEIPT_TYPES} required /></Field>
        </FormDialog>
      )}
      {open?.kind === 'reverse' && <ReverseTransactionDialog transaction={open.transaction} blocked={reversalBlock(payment, settings.controls)} saving={saving} onClose={close} onReverse={(reason) => saveReversal(open.transaction, reason)} />}
    </>
  );
}

function snapshotOf(transaction: PaymentTransaction) {
  const { paymentDate, amount, mode, bankAccount, transactionReference, chequeNumber, tdsAmount, gstAmount, deductionAmount, adjustmentAmount, paidByName } = transaction;
  // An older record lacks some of these, and Firestore refuses `undefined`.
  return Object.fromEntries(Object.entries({ paymentDate, amount, mode, bankAccount, transactionReference, chequeNumber, tdsAmount, gstAmount, deductionAmount, adjustmentAmount, paidByName }).filter(([, value]) => value !== undefined));
}

function ReceiptLink({ url, label }: { url: string; label: string }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" aria-label={label} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
      <ReceiptText className="h-3.5 w-3.5" aria-hidden="true" />View
    </a>
  );
}

function Field({ label, htmlFor, className, children }: { label: string; htmlFor?: string; className?: string; children: ReactNode }) {
  return <div className={cn('min-w-0 space-y-1.5', className)}><Label htmlFor={htmlFor}>{label}</Label>{children}</div>;
}

/** Everything recorded about one transaction, including what the table has no room for. */
function TransactionDetails({ transaction, onClose }: { transaction: RpTransaction; onClose: () => void }) {
  const gone = isReversed(transaction);
  const rows: Array<[string, ReactNode]> = [
    ['Paid on', formatDay(transaction.paymentDate)],
    ['Amount', currency(transaction.amount)],
    ['TDS', currency(transaction.tdsAmount)],
    ['GST', currency(transaction.gstAmount)],
    ['Other deductions', currency(transaction.deductionAmount)],
    ['Adjustment', currency(transaction.adjustmentAmount)],
    ['Settled in all', currency(settledByTransaction(transaction))],
    ['Mode', transaction.mode],
    ['Bank account', maskAccount(transaction.bankAccount) || 'Not recorded'],
    ['Reference', transaction.reversedReference || transaction.transactionReference || 'Not recorded'],
    ...(transaction.chequeNumber ? ([['Cheque number', transaction.chequeNumber]] as Array<[string, ReactNode]>) : []),
    ['Paid by', transaction.paidByName || 'Not recorded'],
    ['Recorded on', dateTime(transaction.createdAt)],
    ['Receipt', transaction.receiptUrl ? <ReceiptLink key="receipt" url={transaction.receiptUrl} label="View receipt" /> : 'Missing'],
    ['Remarks', transaction.remarks || '—'],
  ];
  return (
    <FormDialog open onOpenChange={(next) => !next && onClose()} title="Transaction" cancelLabel="Close">
      {gone && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          Reversed by {transaction.reversedByName || 'somebody'} on {dateTime(transaction.reversedAt)}. {transaction.reversedReason}
        </p>
      )}
      <dl className="divide-y text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4 py-2">
            <dt className="shrink-0 text-muted-foreground">{label}</dt>
            <dd className="min-w-0 text-right font-medium [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
    </FormDialog>
  );
}

function ReverseTransactionDialog({ transaction, blocked, saving, onClose, onReverse }: { transaction: RpTransaction; blocked: string | null; saving: boolean; onClose: () => void; onReverse: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <FormDialog open onOpenChange={(next) => !next && onClose()} title="Reverse transaction" description={`${currency(transaction.amount)} paid on ${formatDay(transaction.paymentDate)} by ${transaction.mode}`} submitLabel="Reverse transaction" submitting={saving} submitDisabled={Boolean(blocked) || !reason.trim()} onSubmit={() => onReverse(reason)}>
      {blocked ? (
        <p role="alert" className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />{blocked}</p>
      ) : (
        <p className="text-sm text-muted-foreground">
          {currency(settledByTransaction(transaction))} becomes outstanding again. If the payment is past the step that records payments, it goes back to it. The entry stays on the list, struck through.
        </p>
      )}
      <Field label="Reason" htmlFor="reverse-reason"><Textarea id="reverse-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={2} disabled={Boolean(blocked)} /></Field>
    </FormDialog>
  );
}

function EditTransactionDialog({ transaction, field, saving, onClose, onSave }: {
  transaction: RpTransaction;
  field: (key: string) => RPFieldSetting;
  saving: boolean;
  onClose: () => void;
  onSave: (event: FormEvent<HTMLFormElement>, mode: PaymentMode, paidBy: string) => void;
}) {
  const { users } = useAuth();
  const [mode, setMode] = useState<PaymentMode>(transaction.mode);
  const [paidBy, setPaidBy] = useState(transaction.paidBy);
  const required = (key: 'bankAccount' | 'chequeNumber') => paymentModeFieldRequired(key, mode, field(key));
  return (
    <FormDialog open onOpenChange={(next) => !next && onClose()} size="lg" title="Edit transaction" submitLabel="Save changes" submitting={saving} onSubmit={(event) => onSave(event, mode, paidBy)}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Payment date" htmlFor="tx-date"><Input id="tx-date" name="paymentDate" type="date" defaultValue={transaction.paymentDate} required /></Field>
        <Field label="Amount" htmlFor="tx-amount"><Input id="tx-amount" name="amount" type="number" min="0.01" step="0.01" defaultValue={transaction.amount} required /></Field>
        <Field label="Mode" htmlFor="tx-mode">
          <Select value={mode} onValueChange={(value) => setMode(value as PaymentMode)}>
            <SelectTrigger id="tx-mode"><SelectValue /></SelectTrigger>
            <SelectContent>{PAYMENT_MODES.map((item) => <SelectItem value={item} key={item}>{item}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
        {mode !== 'Cash' && <Field label={field('bankAccount').label} htmlFor="tx-bank"><Input id="tx-bank" name="bankAccount" defaultValue={transaction.bankAccount} required={required('bankAccount')} /></Field>}
        {mode === 'Cheque' && <Field label={field('chequeNumber').label} htmlFor="tx-cheque"><Input id="tx-cheque" name="chequeNumber" defaultValue={transaction.chequeNumber} required={required('chequeNumber')} /></Field>}
        <Field label={mode === 'Cash' ? 'Cash voucher / receipt no.' : field('transactionReference').label} htmlFor="tx-reference"><Input id="tx-reference" name="transactionReference" defaultValue={transaction.transactionReference} /></Field>
        <Field label="TDS amount" htmlFor="tx-tds"><Input id="tx-tds" name="tdsAmount" type="number" min="0" step="0.01" defaultValue={transaction.tdsAmount || 0} /></Field>
        <Field label="GST amount" htmlFor="tx-gst"><Input id="tx-gst" name="gstAmount" type="number" min="0" step="0.01" defaultValue={transaction.gstAmount || 0} /></Field>
        <Field label="Other deduction" htmlFor="tx-deduction"><Input id="tx-deduction" name="deductionAmount" type="number" min="0" step="0.01" defaultValue={transaction.deductionAmount || 0} /></Field>
        <Field label="Adjustment" htmlFor="tx-adjustment"><Input id="tx-adjustment" name="adjustmentAmount" type="number" step="0.01" defaultValue={transaction.adjustmentAmount || 0} /></Field>
        <Field label="Paid by" htmlFor="tx-paid-by"><PersonPicker id="tx-paid-by" label="Paid by" value={paidBy} onChange={setPaidBy} users={users} /></Field>
        <Field label={transaction.receiptUrl ? 'Replace receipt' : 'Upload receipt'} htmlFor="tx-receipt"><Input id="tx-receipt" name="receiptFile" type="file" accept={RECEIPT_TYPES} /></Field>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Remarks" htmlFor="tx-remarks"><Textarea id="tx-remarks" name="remarks" rows={2} defaultValue={transaction.remarks} /></Field>
        <Field label="Reason for the correction" htmlFor="tx-reason"><Textarea id="tx-reason" name="correctionReason" rows={2} placeholder="Kept in the history" /></Field>
      </div>
    </FormDialog>
  );
}
