'use client';

/**
 * Correcting the bill of a payment Daily Requisition cancelled, before it is sent again. Only the
 * bill's own figures: what else the payment says was approved, and changing that takes reopening it.
 */

import { useRef, useState, type FormEvent } from 'react';
import { collection, doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { FilePenLine, FileText, Info, Loader2, Lock, Save } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { diffFields } from '@/lib/activity-logger';
import { db } from '@/lib/firebase';
import { RP_COLLECTIONS, currency, outstandingAmountOf, type PaymentObligation } from '@/lib/recurring-payments';
import { isBillCorrectable } from '@/lib/recurring-payments-action-rules';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { useMaySend } from '../expenses/expense-data';
import { AmountInput, FormActionBar, FormField, SummaryLine, focusFirstError } from '../register/form-parts';
import { RpPanel } from '../rp-ui';
import { useFieldControl } from '../use-field-control';

type Key = 'billNumber' | 'billDate' | 'billAmount' | 'taxAmount';

const KEYS: Key[] = ['billNumber', 'billDate', 'billAmount', 'taxAmount'];
const isMoney = (key: Key) => key === 'billAmount' || key === 'taxAmount';

const valuesOf = (payment: PaymentObligation): Record<Key, string> => ({
  billNumber: payment.billNumber || '',
  billDate: payment.billDate || '',
  billAmount: payment.billAmount ? String(payment.billAmount) : '',
  taxAmount: payment.taxAmount ? String(payment.taxAmount) : '',
});

export function BillCorrectionForm({ payment }: { payment: PaymentObligation }) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const maySend = useMaySend();
  // The fields of the bill step's own form, named and shown as Field Control has them there.
  const { field } = useFieldControl('submitBill');
  const detailHref = `/recurring-payments/payments/${payment.id}`;
  const back = useBackNavigation(detailHref, { replace: true, followReturnTo: false, fallbackLabel: 'Back to the payment' });
  const [initial] = useState(() => valuesOf(payment));
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const locked = !maySend && !can('Edit', 'Recurring Payments.Payments');

  /** Asked for only if it was there before: a bill that came in without a number can still be put right. */
  const setting = (key: Key) => ({ ...field(key), required: field(key).required && (key === 'billAmount' || initial[key] !== '') });
  const set = (key: Key) => (value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };
  const isChanged = (key: Key) => (isMoney(key) ? Number(values[key]) !== Number(initial[key]) : values[key].trim() !== initial[key].trim());
  const changed = KEYS.filter((key) => field(key).visible && isChanged(key));
  const bill = Number(values.billAmount) || 0;
  const tax = Number(values.taxAmount) || 0;
  const alreadyPaid = Number(payment.settledAmount || payment.paidAmount || 0);
  // A new amount with the old tax would lose its GST split on the request, which reads the rate from the two.
  const hasOldTax = changed.includes('billAmount') && tax > 0 && !changed.includes('taxAmount');

  function check() {
    const found: Partial<Record<Key, string>> = {};
    for (const key of KEYS) if (setting(key).visible && setting(key).required && !values[key].trim()) found[key] = `${setting(key).label} is required`;
    if (!(bill > 0)) found.billAmount = 'Enter an amount above zero';
    else if (bill <= alreadyPaid) found.billAmount = `${currency(alreadyPaid)} is already paid, so the bill has to be more than that`;
    if (tax < 0 || (bill > 0 && tax >= bill)) found.taxAmount = 'The tax has to be less than the bill';
    return found;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || locked || saving) return;
    const found = check();
    setErrors(found);
    const problems = Object.values(found);
    if (problems.length) {
      focusFirstError(formRef.current);
      return toast({ title: problems[0], variant: 'destructive' });
    }
    if (!changed.length) return toast({ title: 'Nothing has been changed' });
    setSaving(true);
    try {
      const paymentRef = doc(db, RP_COLLECTIONS.payments, payment.id);
      let changes: ReturnType<typeof diffFields> = {};
      await runTransaction(db, async (transaction) => {
        // As it is now: it may have been sent again, or received again there, since this form opened.
        const snapshot = await transaction.get(paymentRef);
        const current = snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as PaymentObligation) : null;
        if (!current || current.organizationId !== payment.organizationId || !isBillCorrectable(current)) {
          throw new Error('This payment has moved on since the form was opened. Go back to it to see where it is.');
        }
        const next: Record<string, unknown> = {};
        if (changed.includes('billNumber')) next.billNumber = values.billNumber.trim();
        if (changed.includes('billDate')) next.billDate = values.billDate;
        if (changed.includes('taxAmount')) next.taxAmount = tax;
        if (changed.includes('billAmount')) {
          next.billAmount = bill;
          next.outstandingAmount = outstandingAmountOf({ ...current, billAmount: bill });
          // Kept in step with the bill: the payment page and its print show it as what to pay.
          if (current.netPayableAmount !== undefined) {
            next.netPayableAmount = Math.max(0, bill - Number(current.tdsAmount || 0) - Number(current.deductionAmount || 0) + Number(current.adjustmentAmount || 0));
          }
        }
        changes = diffFields(current as unknown as Record<string, unknown>, next);
        transaction.update(paymentRef, { ...next, updatedAt: serverTimestamp() });
        transaction.set(doc(collection(paymentRef, RP_COLLECTIONS.auditLogs)), {
          organizationId: current.organizationId,
          paymentId: payment.id,
          action: 'Bill corrected',
          summary: `${changed.map((key) => `${field(key).label}: ${shown(key, initial)} → ${shown(key, values)}`).join('. ')}. After request ${current.expense?.requestNo || ''} was cancelled.`,
          page: `${detailHref}/edit`,
          recordId: payment.id,
          previousValue: { billNumber: current.billNumber ?? null, billDate: current.billDate ?? null, billAmount: current.billAmount ?? null, taxAmount: current.taxAmount ?? null },
          newValue: next,
          userId: user.id,
          userName: user.name,
          createdAt: serverTimestamp(),
        });
      });
      logRecurringActivity(user, 'Correct Bill', { changes }, { recordId: payment.id, recordRef: payment.title });
      toast({ title: 'Bill corrected', description: 'It still has to be sent to Expenses again.' });
      back.go();
    } catch (error) {
      toast({ title: 'The bill was not corrected', description: error instanceof Error ? error.message : 'Try again.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        icon={FilePenLine}
        breadcrumbs={[
          { label: 'Recurring Payments', href: '/recurring-payments' },
          { label: 'All payments', href: '/recurring-payments/payments' },
          { label: payment.title, href: detailHref },
        ]}
        title="Correct the bill"
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
      {locked && (
        <div role="status" className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-900">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>Your role allows viewing this payment, not changing it.</p>
        </div>
      )}
      <form ref={formRef} onSubmit={save} noValidate className="space-y-4">
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_19rem]">
          <RpPanel title="Bill" icon={FileText} info="Only the bill can be corrected here, because the rest was approved. To change more, or to have it approved again, reopen the payment.">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField setting={setting('billNumber')} error={errors.billNumber}>
                {(control) => <Input {...control} autoComplete="off" disabled={locked} value={values.billNumber} onChange={(event) => set('billNumber')(event.target.value)} />}
              </FormField>
              <FormField setting={setting('billDate')} error={errors.billDate}>
                {(control) => <Input {...control} type="date" disabled={locked} value={values.billDate} onChange={(event) => set('billDate')(event.target.value)} />}
              </FormField>
              <FormField setting={setting('billAmount')} error={errors.billAmount} hint="With tax">
                {(control) => <AmountInput control={control} disabled={locked} value={values.billAmount} onChange={set('billAmount')} />}
              </FormField>
              <FormField setting={setting('taxAmount')} error={errors.taxAmount} hint={hasOldTax ? 'The bill amount changed. Check the tax too' : undefined} info="The request splits out GST when this matches a GST rate. Otherwise it goes as one amount and Daily Requisition splits it.">
                {(control) => <AmountInput control={control} disabled={locked} value={values.taxAmount} onChange={set('taxAmount')} />}
              </FormField>
            </div>
          </RpPanel>
          <RpPanel title="This payment" icon={Info}>
            <dl className="space-y-1.5">
              <SummaryLine label="Request" value={payment.expense?.requestNo || '—'} />
              <SummaryLine label="Vendor" value={<span className="break-words">{payment.vendorName || 'Not recorded'}</span>} />
              <SummaryLine label="Period from" value={formatDay(payment.billingPeriodStart)} />
              <SummaryLine label="Period to" value={formatDay(payment.billingPeriodEnd)} />
              <SummaryLine label="Bill before" value={initial.billAmount ? currency(Number(initial.billAmount)) : 'None'} />
              {alreadyPaid > 0 && <SummaryLine label="Already paid" value={currency(alreadyPaid)} />}
              <SummaryLine label="To send" value={currency(Math.max(0, bill - alreadyPaid))} strong />
            </dl>
          </RpPanel>
        </div>
        <FormActionBar>
          <Button type="button" variant="outline" onClick={() => back.go()} disabled={saving}>{locked ? 'Back' : 'Cancel'}</Button>
          {!locked && (
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="mr-2 h-4 w-4" aria-hidden="true" />}Save the bill
            </Button>
          )}
        </FormActionBar>
      </form>
    </div>
  );
}

function shown(key: Key, from: Record<Key, string>): string {
  const value = from[key].trim();
  if (!value) return 'none';
  return isMoney(key) ? currency(Number(value)) : key === 'billDate' ? formatDay(value) : value;
}
