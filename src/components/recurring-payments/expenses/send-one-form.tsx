'use client';

/**
 * One bill on its way to Expenses: what its request will say, each part of which can be corrected.
 * When Expenses already has the bill, it is linked instead unless the person says otherwise.
 */

import { useEffect, useId, useState, type ReactNode } from 'react';
import { AlertTriangle, Loader2, Search } from 'lucide-react';
import { FormDialog } from '@/components/shared/form-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { Button } from '@/components/ui/button';
import { DialogClose } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { expenseDetailsOf, outstandingAmountOf, type PaymentObligation, type RecurringPaymentMaster } from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { gstRateOf } from '@/lib/recurring-payments-expense';
import { linkPaymentToRequest, sendPaymentsToExpenses, type SendOutcome } from '@/lib/recurring-payments-expense-client';
import { cn } from '@/lib/utils';
import { useRpSettings } from '../use-rp-data';
import { loadMasters, loadRequestLists, requestExists, useBillSteps, type RequestLists } from './expense-data';
import { earlierRequestNo, isCancelled, isLeftBehind, missingFields, rupees, type TypedDetails } from './expense-rows';
import { LinkRequestForm } from './link-request-form';
import { SearchSelect, type SearchOption } from './search-select';

interface Loaded {
  lists: RequestLists | null;
  master: RecurringPaymentMaster | undefined;
  /** The cancelled request is still in Expenses, so it is corrected rather than replaced. */
  reuses: boolean;
}

/** Why it did not go. `duplicateOf` alone is the bill already being on that request, which the notice words. */
interface Refusal {
  reason?: string;
  duplicateOf?: string;
  /** Refused although another was asked for: Expenses allows one request for a bill. */
  final?: boolean;
}

const byLabel = (a: SearchOption, b: SearchOption) => a.label.localeCompare(b.label);

export function SendOneForm({ payment, onOpenChange, onDone }: { payment: PaymentObligation; onOpenChange: (open: boolean) => void; onDone: (outcomes: SendOutcome[]) => void }) {
  const { toast } = useToast();
  const { settings, loading: settingsLoading } = useRpSettings();
  const { steps, loading: stepsLoading } = useBillSteps();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [typed, setTyped] = useState<Partial<TypedDetails>>({});
  const [busy, setBusy] = useState<'send' | 'link' | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [linking, setLinking] = useState(false);

  const cancelledRequestId = isCancelled(payment) ? payment.expense?.requestId ?? '' : '';
  useEffect(() => {
    let stopped = false;
    void Promise.all([loadRequestLists().catch(() => null), loadMasters([payment]), cancelledRequestId ? requestExists(cancelledRequestId) : false]).then(([lists, masters, reuses]) => {
      if (!stopped) setLoaded({ lists, master: masters.get(payment.masterId), reuses });
    });
    return () => {
      stopped = true;
    };
    // The payment is the one the dialog was opened on; it stays the same while it is open.
  }, [cancelledRequestId, payment]);

  if (linking) return <LinkRequestForm payment={payment} onOpenChange={onOpenChange} onDone={(outcome) => onDone([outcome])} />;

  const cancelled = isCancelled(payment);
  const title = cancelled ? 'Correct and send again' : 'Send to Expenses';
  if (!loaded || settingsLoading || stepsLoading) {
    return (
      <FormDialog open onOpenChange={onOpenChange} size="lg" title={title} description={payment.title}>
        <p className="flex min-h-48 items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Filling in the request
        </p>
      </FormDialog>
    );
  }

  const { lists, master, reuses } = loaded;
  const { details } = expenseDetailsOf(payment, master, settings.expense);
  const billKnown = Number(payment.billAmount) > 0;
  const owed = outstandingAmountOf(payment);
  const values: TypedDetails = {
    ...details,
    // An estimate is not what the vendor billed, so it is not filled in as if it were.
    amount: billKnown && details.amount > 0 ? String(details.amount) : '',
    ...typed,
  };
  const missing = missingFields(values);
  const amount = Number(values.amount) || 0;
  const tooMuch = billKnown && amount > owed + 0.01;
  const incomplete = missing.size > 0 || tooMuch;
  const set = (change: Partial<TypedDetails>) => {
    setTyped((current) => ({ ...current, ...change }));
    // A refusal is about what was sent; the bill already being in Expenses is not changed by typing.
    setRefusal((current) => (current?.duplicateOf ? current : null));
  };

  const earlier = earlierRequestNo(payment);
  const knownRequest = refusal?.duplicateOf ?? payment.expense?.duplicateOf ?? earlier;
  const lockedDepartment = reuses;
  const headId = lists?.accountHeads.find((head) => head.name === values.headOfAccount)?.id;
  const options = {
    departments: (lists?.departments ?? []).filter((item) => item.status !== 'Inactive' || item.id === values.departmentId).map((item) => ({ value: item.id, label: item.name })).sort(byLabel),
    projects: (lists?.projects ?? []).filter((item) => item.status !== 'Inactive' || item.id === values.projectId).map((item) => ({ value: item.id, label: item.projectName })).sort(byLabel),
    heads: (lists?.accountHeads ?? []).map((item) => ({ value: item.name, label: item.name })).sort(byLabel),
    subHeads: (lists?.subAccountHeads ?? []).filter((item) => headId && item.headId === headId).map((item) => ({ value: item.name, label: item.name })).sort(byLabel),
  };
  const tax = Number(payment.taxAmount) || 0;
  // Only a whole bill is split; part of one carries an unknown share of its GST.
  const rate = Math.abs(amount - Number(payment.billAmount || 0)) <= 0.01 ? gstRateOf(amount, tax) : null;
  const errorOf = (key: keyof TypedDetails, message: string) => (missing.has(key) ? message : undefined);

  const finish = (outcome: SendOutcome & { ok: true }, text: string) => {
    toast({ title: text });
    onOpenChange(false);
    onDone([outcome]);
  };

  async function send(allowDuplicate: boolean) {
    if (incomplete) return;
    setBusy('send');
    try {
      const [outcome] = await sendPaymentsToExpenses([payment.id], { details: { ...values, amount }, allowDuplicate });
      if (!outcome) setRefusal({ reason: 'Expenses gave no answer. Try again.' });
      else if (outcome.ok) finish(outcome, outcome.already ? `Already with Expenses as request ${outcome.requestNo}` : `Sent to Expenses as request ${outcome.requestNo}`);
      else if (outcome.duplicateOf) setRefusal({ duplicateOf: outcome.duplicateOf, final: allowDuplicate });
      else setRefusal({ reason: outcome.reason });
    } catch (error) {
      setRefusal({ reason: error instanceof Error ? error.message : 'Expenses could not be reached. Try again.', duplicateOf: refusal?.duplicateOf });
    } finally {
      setBusy(null);
    }
  }

  async function linkKnown() {
    setBusy('link');
    try {
      const outcome = await linkPaymentToRequest(payment.id, knownRequest);
      if (outcome.ok) finish(outcome, `Linked to request ${outcome.requestNo}`);
      else setRefusal({ reason: outcome.reason, duplicateOf: knownRequest });
    } catch (error) {
      setRefusal({ reason: error instanceof Error ? error.message : 'The request could not be linked. Try again.', duplicateOf: knownRequest });
    } finally {
      setBusy(null);
    }
  }

  const spinner = (which: 'send' | 'link') => busy === which && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />;
  const canRaiseAnother = !refusal?.final;
  const lookButton = (
    <Button type="button" size="sm" variant="outline" className="mt-1.5" disabled={busy !== null} onClick={() => setLinking(true)}>
      <Search className="mr-2 h-4 w-4" aria-hidden="true" />
      Look in Expenses
    </Button>
  );

  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      size="lg"
      title={title}
      description={payment.title}
      submitting={busy !== null}
      submitDisabled={incomplete || !lists}
      submitLabel={cancelled ? 'Send again' : 'Send to Expenses'}
      // With the bill already in Expenses, pressing Enter must not raise a second request.
      onSubmit={knownRequest ? undefined : () => send(false)}
      footer={
        knownRequest ? (
          <>
            <DialogClose asChild><Button type="button" variant="ghost" disabled={busy !== null}>Cancel</Button></DialogClose>
            {canRaiseAnother && (
              <Button type="button" variant="outline" disabled={busy !== null || incomplete || !lists} onClick={() => send(true)}>{spinner('send')}Raise another anyway</Button>
            )}
            <Button type="button" disabled={busy !== null} onClick={linkKnown}>{spinner('link')}Link that request</Button>
          </>
        ) : undefined
      }
    >
      {knownRequest ? (
        <Notice alert>
          <p className="font-medium">Request {knownRequest} already carries this bill.</p>
          <p>
            {earlier && !refusal?.duplicateOf ? 'It was raised from this payment before payments were followed here. ' : ''}
            Link it to follow its payment.{canRaiseAnother ? ' Raise another only if this is a different bill.' : ' Expenses allows only one request for a bill (Expenses › Settings › Data Control).'}
          </p>
          {refusal?.reason && <p className="font-medium">{refusal.reason}</p>}
          {lookButton}
        </Notice>
      ) : cancelled ? (
        <Notice>
          <p className="font-medium">{payment.expense?.problem || 'Its request was cancelled.'}</p>
          <p>{reuses ? `Request ${payment.expense?.requestNo} is corrected and used again under the same number, so the bill cannot be paid twice.` : 'That request is gone, so a new one is raised.'}</p>
        </Notice>
      ) : isLeftBehind(payment, steps) ? (
        <Notice>
          <p className="font-medium">Check Expenses first: this may have been raised by hand.</p>
          <p>It was approved before bills went to Expenses by themselves.</p>
          {lookButton}
        </Notice>
      ) : null}
      {refusal && !knownRequest && <Notice alert><p>{refusal.reason}</p></Notice>}
      {!lists && <Notice alert><p>Departments, projects and heads of account could not be read. Close this and try again.</p></Notice>}
      {payment.masterId && !master && <Notice><p>The recurring master could not be read, so its usual department and heads are not filled in.</p></Notice>}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Department" required error={errorOf('departmentId', 'Choose the department.')} info={lockedDepartment ? 'The request number belongs to this department, so it stays.' : 'The request is numbered in this department’s series.'}>
          {(control) => (
            <SearchSelect {...control} label="Department" value={values.departmentId} onChange={(departmentId) => set({ departmentId })} options={options.departments} placeholder="Select a department" disabled={lockedDepartment} />
          )}
        </Field>
        <Field label="Project" required error={errorOf('projectId', 'Choose the project.')}>
          {(control) => <SearchSelect {...control} label="Project" value={values.projectId} onChange={(projectId) => set({ projectId })} options={options.projects} placeholder="Select a project" />}
        </Field>
        <Field label="Head of account" required error={errorOf('headOfAccount', 'Choose the head of account.')}>
          {(control) => (
            <SearchSelect
              {...control}
              label="Head of account"
              value={values.headOfAccount}
              // The sub-heads are the head's own, so another head starts without one.
              onChange={(headOfAccount) => headOfAccount !== values.headOfAccount && set({ headOfAccount, subHeadOfAccount: '' })}
              options={options.heads}
              placeholder="Select a head"
            />
          )}
        </Field>
        <Field label="Sub-head of account" required error={errorOf('subHeadOfAccount', 'Choose the sub-head.')}>
          {(control) => (
            <SearchSelect
              {...control}
              label="Sub-head of account"
              value={values.subHeadOfAccount}
              onChange={(subHeadOfAccount) => set({ headOfAccount: values.headOfAccount, subHeadOfAccount })}
              options={options.subHeads}
              placeholder={values.headOfAccount ? 'Select a sub-head' : 'Choose the head first'}
              disabled={!values.headOfAccount}
            />
          )}
        </Field>
        <Field label="Vendor" required error={errorOf('partyName', 'Enter the vendor.')}>
          {(control) => <Input {...aria(control)} value={values.partyName} onChange={(event) => set({ partyName: event.target.value })} autoComplete="off" />}
        </Field>
        <Field
          label="Amount to be paid"
          required
          error={tooMuch ? `Only ${rupees(owed)} is still to be paid on this bill.` : errorOf('amount', 'Enter the amount on the bill.')}
          hint={!billKnown ? `No bill amount is recorded. The estimate is ${rupees(Number(payment.expectedAmount) || 0)}.` : amount > 0 && amount < owed - 0.01 ? `${rupees(owed - amount)} less than is still to be paid. The payment here closes when this request is paid.` : undefined}
          info="GST included. TDS is taken off in Daily Requisition."
        >
          {(control) => <Input {...aria(control)} type="number" inputMode="decimal" step="0.01" min={0} value={values.amount} onChange={(event) => set({ amount: event.target.value })} className="tabular-nums" />}
        </Field>
        <Field label="Description" className="sm:col-span-2">
          {(control) => <Textarea {...aria(control)} rows={2} value={values.description} onChange={(event) => set({ description: event.target.value })} />}
        </Field>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border bg-muted px-3 py-2.5 text-sm sm:grid-cols-4">
        <Fact label="Bill no.">{payment.billNumber || 'Not recorded'}</Fact>
        <Fact label="Bill date">{payment.billDate ? formatDay(payment.billDate) : 'Not recorded'}</Fact>
        <Fact label="Before GST">{rate === null ? 'Not split' : rupees(amount - tax)}</Fact>
        <Fact label={rate === null ? 'GST' : `GST ${rate}%`} info={rate === null ? (tax > 0 ? `The bill records ${rupees(tax)} of tax, which is not a standard GST rate of this amount. The request goes as one amount, and Daily Requisition splits it.` : 'No GST is recorded on the bill. Daily Requisition adds the split if there is one.') : undefined}>
          {rate === null ? (tax > 0 ? rupees(tax) : 'Not recorded') : rupees(tax)}
        </Fact>
      </dl>
    </FormDialog>
  );
}

function Notice({ alert = false, children }: { alert?: boolean; children: ReactNode }) {
  return (
    <div role={alert ? 'alert' : undefined} className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 space-y-0.5">{children}</div>
    </div>
  );
}

function Fact({ label, info, children }: { label: string; info?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1 text-xs text-muted-foreground">
        {label}
        {info && <InfoTip label={`About ${label}`}>{info}</InfoTip>}
      </dt>
      <dd className="truncate tabular-nums">{children}</dd>
    </div>
  );
}

interface Control {
  id: string;
  invalid?: boolean;
  describedBy?: string;
}

const aria = ({ id, invalid, describedBy }: Control) => ({ id, 'aria-invalid': invalid || undefined, 'aria-describedby': describedBy });

/** A labelled control with its error or hint. */
function Field({ label, required = false, error, hint, info, className, children }: {
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
  info?: string;
  className?: string;
  children: (control: Control) => ReactNode;
}) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <div className="flex items-center gap-1.5">
        <Label htmlFor={id}>
          {label}
          {required && <span className="text-destructive" aria-hidden="true"> *</span>}
        </Label>
        {info && <InfoTip label={`About ${label.toLowerCase()}`}>{info}</InfoTip>}
      </div>
      {children({ id, invalid: Boolean(error), describedBy: note ? `${id}-note` : undefined })}
      {note && <p id={`${id}-note`} className={cn('text-xs', error ? 'font-medium text-destructive' : 'text-muted-foreground')}>{note}</p>}
    </div>
  );
}
