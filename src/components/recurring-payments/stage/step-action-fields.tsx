'use client';

/**
 * The form of each step action. Every control has a `name`, and the submit reads them as FormData
 * (`readStepForm`), so what is hidden by Field Control or by the payment mode is simply not sent.
 */

import { useState, type ReactNode } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react';
import { InfoTip } from '@/components/shared/info-tip';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  billingPeriodAdjustmentWindow,
  daysUntilDate,
  obligationAmountOf,
  outstandingAmountOf,
  PAYMENT_MODES,
  recurringDateOnly,
  type PaymentMode,
  type PaymentObligation,
  type RecurringPaymentSettings,
  type RecurringWorkflowStep,
} from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { cn } from '@/lib/utils';
import { ControlledField } from '../controlled-field';
import { paymentModeFieldRequired, type RPFieldSetting } from '../use-field-control';
import { billVarianceOf, commentRequired, generatedPeriodOf, UPLOAD_EXEMPT, type FieldReader } from './step-action';
import type { ExpenseLists } from './stage-data';
import { money, plural, signedPercent } from './stage-format';

export interface StepFields {
  submitBill: FieldReader;
  recordPayment: FieldReader;
  expense: FieldReader;
  common: FieldReader;
}

export interface ChecklistItem {
  key: string;
  label: string;
  required: boolean;
}

const TWO_COLUMNS = 'grid grid-cols-1 gap-3 sm:grid-cols-2';

/** A figure worked out from the form as it is typed. */
function LiveRow({ label, value, strong = false, tone }: { label: string; value: string; strong?: boolean; tone?: 'bad' | 'good' }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn('tabular-nums', strong && 'text-base font-semibold', tone === 'bad' && 'text-rose-700', tone === 'good' && 'text-emerald-700')}>{value}</dd>
    </div>
  );
}

function LiveBox({ children, note, bad = false }: { children: ReactNode; note?: ReactNode; bad?: boolean }) {
  return (
    <div className="rounded-lg border bg-muted p-3" aria-live="polite">
      <dl className="space-y-1.5">{children}</dl>
      {note && (
        <p className={cn('mt-2 flex items-start gap-1.5 border-t pt-2 text-xs', bad ? 'text-rose-700' : 'text-muted-foreground')}>
          {bad && <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          <span>{note}</span>
        </p>
      )}
    </div>
  );
}

/* ── Submit Bill ────────────────────────────────────────────────────────────────────────────── */

function SubmitBillFields({ payment, field, settings, earlier }: { payment: PaymentObligation; field: FieldReader; settings: RecurringPaymentSettings; earlier: PaymentObligation[] | null }) {
  const [amount, setAmount] = useState(String(payment.billAmount || payment.expectedAmount || ''));
  const billAmount = Number(amount) || 0;
  const variance = billVarianceOf(payment, billAmount, earlier ?? [], settings.controls.varianceWarningPercent);
  const baseline = variance.varianceComparisons.previous ? 'the last bill' : 'the estimate';
  const settled = Number(payment.settledAmount || payment.paidAmount || 0);
  const showPeriod = payment.billingPeriodStart && payment.billingPeriodEnd && (field('billingPeriodStart').visible || field('billingPeriodEnd').visible);
  return (
    <div className="space-y-4">
      <div className={TWO_COLUMNS}>
        <ControlledField setting={field('billNumber')}>
          <Input name="billNumber" aria-label={field('billNumber').label} defaultValue={payment.billNumber || ''} autoComplete="off" required />
        </ControlledField>
        <ControlledField setting={field('billReceivedDate')}>
          <Input name="billReceivedDate" aria-label={field('billReceivedDate').label} type="date" defaultValue={payment.billReceivedDate || recurringDateOnly(new Date())} required />
        </ControlledField>
        <ControlledField setting={field('billAmount')}>
          <Input name="billAmount" aria-label={field('billAmount').label} type="number" inputMode="decimal" min="0.01" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} required />
        </ControlledField>
      </div>
      {billAmount > 0 && (
        <LiveBox
          bad={variance.varianceWarning}
          note={
            variance.amountLimitExceeded
              ? `Above the ${money(Number(payment.maximumAmount))} limit on the master. The verifier and the approver will have to comment.`
              : variance.varianceWarning
                ? `Differs by ${settings.controls.varianceWarningPercent}% or more from an earlier bill or the estimate. The verifier and the approver will have to comment.`
                : undefined
          }
        >
          <LiveRow label={`Against ${baseline} (${money(variance.varianceBaseline)})`} value={variance.varianceBaseline ? signedPercent(variance.variancePercent) : 'Nothing to compare'} />
          <LiveRow label="To pay on this bill" value={money(Math.max(0, billAmount - settled))} strong />
        </LiveBox>
      )}
      {showPeriod && <BillingPeriodFields payment={payment} days={settings.controls.billingPeriodAdjustmentDays} field={field} />}
    </div>
  );
}

/**
 * The billing period on the Submit Bill form. Each end moves on its own — the start date up to the
 * configured number of days earlier or later than the generated start, the end date likewise around
 * the generated end — so the bill on hand can be recorded against the dates it actually covers.
 * The pickers and day buttons stay inside that window; the save re-checks it.
 */
function BillingPeriodFields({ payment, days, field }: { payment: PaymentObligation; days: number; field: FieldReader }) {
  const generated = generatedPeriodOf(payment);
  const limits = billingPeriodAdjustmentWindow(generated, days);
  const locked = limits.days === 0;
  const [start, setStart] = useState(payment.billingPeriodStart);
  const [end, setEnd] = useState(payment.billingPeriodEnd);
  return (
    <fieldset className="rounded-lg border p-3">
      <legend className="flex items-center gap-1.5 px-1 text-sm font-medium">
        Billing period
        <InfoTip label="About the billing period">
          {locked
            ? 'The billing period is locked in Settings › Organization.'
            : `Match the bill if it covers different dates. Each end can move up to ${plural(limits.days, 'day')} earlier or later than the period this payment was generated with.`}
        </InfoTip>
      </legend>
      <div className={TWO_COLUMNS}>
        <PeriodDateField name="billingPeriodStart" setting={field('billingPeriodStart')} value={start} onChange={setStart} original={generated.start} min={limits.startMin} max={limits.startMax} locked={locked} />
        <PeriodDateField name="billingPeriodEnd" setting={field('billingPeriodEnd')} value={end} onChange={setEnd} original={generated.end} min={limits.endMin} max={limits.endMax} locked={locked} />
      </div>
      {start > end && <p role="alert" className="mt-2 text-xs text-destructive">The end date is before the start date.</p>}
    </fieldset>
  );
}

/** One end of the billing period: a date picker with one-day back/forward buttons, bounded to its window. */
function PeriodDateField({ name, setting, value, onChange, original, min, max, locked }: { name: string; setting: RPFieldSetting; value: string; onChange: (value: string) => void; original: string; min: string; max: string; locked: boolean }) {
  const shift = (by: number) => {
    const [year, month, day] = (value || original).split('-').map(Number);
    onChange(recurringDateOnly(new Date(year, month - 1, day + by)));
  };
  const moved = value && value !== original ? daysUntilDate(value, new Date(`${original}T00:00:00`)) : 0;
  return (
    <ControlledField setting={setting}>
      <div className="flex items-center gap-1">
        <Button type="button" size="icon" variant="outline" className="h-9 w-9 shrink-0" aria-label={`${setting.label}: one day earlier`} disabled={locked || !value || value <= min} onClick={() => shift(-1)}>
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Input className="min-w-0" name={name} aria-label={setting.label} type="date" value={value} min={min} max={max} readOnly={locked} required onChange={(event) => onChange(event.target.value)} />
        <Button type="button" size="icon" variant="outline" className="h-9 w-9 shrink-0" aria-label={`${setting.label}: one day later`} disabled={locked || !value || value >= max} onClick={() => shift(1)}>
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Generated {formatDay(original)}
        {moved ? <span className="font-medium text-amber-700"> · {plural(Math.abs(moved), 'day')} {moved > 0 ? 'later' : 'earlier'}</span> : null}
      </p>
    </ControlledField>
  );
}

/* ── Verify ─────────────────────────────────────────────────────────────────────────────────── */

function VerifyChecklist({ items }: { items: ChecklistItem[] }) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  if (!items.length) return null;
  const toggle = (key: string, on: boolean) =>
    setTicked((previous) => {
      const next = new Set(previous);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  return (
    <fieldset className="rounded-lg border p-3">
      <legend className="flex items-center gap-1.5 px-1 text-sm font-medium">
        Checklist
        <InfoTip label="About the checklist">Tick each check once you have made it. What was ticked is kept in the payment&apos;s audit trail.</InfoTip>
      </legend>
      <p className="mb-2 text-xs text-muted-foreground" aria-live="polite">{ticked.size} of {items.length} checked</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {items.map((item) => (
          <label key={item.key} className="flex cursor-pointer items-start gap-2 rounded-md border bg-card p-2.5 text-sm">
            <Checkbox name="verificationChecklist" value={item.label} required={item.required} checked={ticked.has(item.key)} onCheckedChange={(on) => toggle(item.key, on === true)} className="mt-0.5" />
            <span>
              {item.label}
              {item.required && <span className="text-destructive"> *</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/* ── Record Payment ─────────────────────────────────────────────────────────────────────────── */

function RecordPaymentFields({ payment, field, requireTransactionReference }: { payment: PaymentObligation; field: FieldReader; requireTransactionReference: boolean }) {
  const outstanding = outstandingAmountOf(payment);
  const owes = outstanding > 0.01;
  // Which of the mode-specific fields below are shown — a cash payment has no bank account or UTR,
  // so showing them only made people think they were required.
  const [mode, setMode] = useState<PaymentMode>('NEFT');
  const [amounts, setAmounts] = useState({ paymentAmount: '', tdsAmount: '0', gstAmount: '0', deductionAmount: '0', adjustmentAmount: '0' });
  const set = (key: keyof typeof amounts) => (event: React.ChangeEvent<HTMLInputElement>) => setAmounts((previous) => ({ ...previous, [key]: event.target.value }));
  const value = (key: keyof typeof amounts) => Number(amounts[key]) || 0;

  const withheld = value('tdsAmount') + value('deductionAmount') + value('adjustmentAmount');
  const netPayable = Math.round((outstanding - withheld) * 100) / 100;
  const applied = value('paymentAmount') + withheld;
  const balance = Math.round((outstanding - applied) * 100) / 100;
  const bill = obligationAmountOf(payment);

  const required = (key: 'bankAccount' | 'chequeNumber' | 'transactionReference') => paymentModeFieldRequired(key, mode, field(key), requireTransactionReference);
  // The paise step matters: with none, the browser takes whole rupees only and refuses a TDS of 1,234.50.
  const amountInput = (key: 'tdsAmount' | 'gstAmount' | 'deductionAmount' | 'adjustmentAmount', signed = false) => (
    <ControlledField setting={field(key)}>
      <Input name={key} aria-label={field(key).label} type="number" inputMode="decimal" min={signed ? undefined : '0'} step="0.01" value={amounts[key]} onChange={set(key)} required={field(key).required} />
    </ControlledField>
  );

  return (
    <div className="space-y-4">
      <div className={TWO_COLUMNS}>
        <ControlledField setting={field('paymentDate')}>
          <Input name="paymentDate" aria-label={field('paymentDate').label} type="date" defaultValue={recurringDateOnly(new Date())} required />
        </ControlledField>
        <ControlledField setting={field('paymentAmount')}>
          <Input
            name="paymentAmount"
            aria-label={field('paymentAmount').label}
            type="number"
            inputMode="decimal"
            min={owes ? '0.01' : '0'}
            step="0.01"
            max={outstanding || undefined}
            required={owes}
            placeholder={owes ? undefined : 'Settled in full: leave empty'}
            value={amounts.paymentAmount}
            onChange={set('paymentAmount')}
          />
          {owes && netPayable > 0 && netPayable <= outstanding && value('paymentAmount') !== netPayable && (
            <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setAmounts((previous) => ({ ...previous, paymentAmount: String(netPayable) }))}>
              Pay the full {money(netPayable)}
            </Button>
          )}
        </ControlledField>
        {field('mode').visible && (
          <ControlledField setting={field('mode')}>
            <Select name="mode" value={mode} onValueChange={(next) => setMode(next as PaymentMode)}>
              <SelectTrigger aria-label={field('mode').label}><SelectValue /></SelectTrigger>
              <SelectContent>{PAYMENT_MODES.map((item) => <SelectItem value={item} key={item}>{item}</SelectItem>)}</SelectContent>
            </Select>
          </ControlledField>
        )}
        {/* Bank account and reference apply only once money moves through a bank. Field Control can
            hide them or make them optional; "required" counts only in the modes each belongs to
            (`paymentModeFieldRequired`), the reference also following Settings' "require
            transaction reference". */}
        {mode !== 'Cash' && (
          <ControlledField setting={{ ...field('bankAccount'), required: required('bankAccount') }}>
            <Input name="bankAccount" aria-label={field('bankAccount').label} required={required('bankAccount')} />
          </ControlledField>
        )}
        {mode === 'Cheque' && (
          <ControlledField setting={{ ...field('chequeNumber'), required: required('chequeNumber') }}>
            <Input name="chequeNumber" aria-label={field('chequeNumber').label} required={required('chequeNumber')} />
          </ControlledField>
        )}
        {mode === 'Cash' ? (
          <ControlledField setting={{ ...field('transactionReference'), required: false, label: 'Cash voucher / receipt no.' }}>
            <Input name="transactionReference" aria-label="Cash voucher or receipt number" />
          </ControlledField>
        ) : (
          <ControlledField setting={{ ...field('transactionReference'), required: required('transactionReference') }}>
            <Input name="transactionReference" aria-label={field('transactionReference').label} required={required('transactionReference')} />
          </ControlledField>
        )}
        {amountInput('tdsAmount')}
        {amountInput('gstAmount')}
        {amountInput('deductionAmount')}
        {amountInput('adjustmentAmount', true)}
        <ControlledField setting={field('receiptFile')}>
          <Input name="receiptFile" aria-label={field('receiptFile').label} type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" required={field('receiptFile').required} />
        </ControlledField>
      </div>

      <LiveBox
        bad={balance < -0.01}
        note={
          !owes
            ? 'This bill is already settled in full. Confirm with no amount to move it on.'
            : balance < -0.01
              ? `${money(-balance)} more than is owed.`
              : applied <= 0
                ? 'Enter the paid amount. A part payment keeps the payment at this step.'
                : balance > 0.01
                  ? 'Part payment: the payment stays at this step until the balance is paid.'
                  : 'This clears the bill.'
        }
      >
        <LiveRow label="Owed now" value={money(outstanding)} />
        <LiveRow label="TDS" value={value('tdsAmount') ? `${money(value('tdsAmount'))}${bill ? ` (${((value('tdsAmount') / bill) * 100).toFixed(1)}% of the bill)` : ''}` : 'None'} />
        <LiveRow label="Net payable" value={money(Math.max(0, netPayable))} strong />
        <LiveRow label="Balance after this payment" value={money(Math.max(0, balance))} strong tone={balance < -0.01 ? 'bad' : owes && Math.abs(balance) <= 0.01 ? 'good' : undefined} />
      </LiveBox>
    </div>
  );
}

/* ── Create Expense Request ─────────────────────────────────────────────────────────────────── */

function ExpenseRequestFields({ payment, field, lists }: { payment: PaymentObligation; field: FieldReader; lists: ExpenseLists }) {
  const [head, setHead] = useState('');
  const [subHead, setSubHead] = useState('');
  if (lists.loading) return <p className="text-sm text-muted-foreground">Loading departments and account heads…</p>;
  if (lists.error) return <p role="alert" className="text-sm text-destructive">Departments and account heads could not be loaded. Close this and try again.</p>;
  const headId = lists.accountHeads.find((item) => item.name === head)?.id;
  const subHeads = lists.subAccountHeads.filter((item) => !headId || !item.headId || item.headId === headId);
  return (
    <div className={TWO_COLUMNS}>
      <ControlledField setting={field('expenseDepartmentId')}>
        <Select name="expenseDepartmentId" defaultValue={payment.departmentId || undefined}>
          <SelectTrigger aria-label={field('expenseDepartmentId').label}><SelectValue placeholder="Select department" /></SelectTrigger>
          <SelectContent>{lists.departments.map((item) => <SelectItem value={item.id} key={item.id}>{item.name}</SelectItem>)}</SelectContent>
        </Select>
      </ControlledField>
      <ControlledField setting={field('expensePartyName')}>
        <Input name="expensePartyName" aria-label={field('expensePartyName').label} defaultValue={payment.vendorName} required={field('expensePartyName').required} />
      </ControlledField>
      <ControlledField setting={field('expenseAmount')}>
        <Input name="expenseAmount" aria-label={field('expenseAmount').label} type="number" inputMode="decimal" min="0.01" step="0.01" defaultValue={obligationAmountOf(payment) || ''} required />
      </ControlledField>
      <ControlledField setting={field('expenseHeadOfAccount')}>
        <Select name="expenseHeadOfAccount" value={head} onValueChange={(next) => { setHead(next); setSubHead(''); }}>
          <SelectTrigger aria-label={field('expenseHeadOfAccount').label}><SelectValue placeholder="Select head" /></SelectTrigger>
          <SelectContent>{lists.accountHeads.map((item) => <SelectItem value={item.name} key={item.id}>{item.name}</SelectItem>)}</SelectContent>
        </Select>
      </ControlledField>
      <ControlledField setting={field('expenseSubHeadOfAccount')}>
        <Select name="expenseSubHeadOfAccount" value={subHead} onValueChange={setSubHead}>
          <SelectTrigger aria-label={field('expenseSubHeadOfAccount').label}><SelectValue placeholder="Select sub-head" /></SelectTrigger>
          <SelectContent>{subHeads.map((item) => <SelectItem value={item.name} key={item.id}>{item.name}</SelectItem>)}</SelectContent>
        </Select>
      </ControlledField>
      <div className="sm:col-span-2">
        <ControlledField setting={field('expenseDescription')}>
          <Textarea name="expenseDescription" aria-label={field('expenseDescription').label} defaultValue={payment.description || payment.title} required={field('expenseDescription').required} />
        </ControlledField>
      </div>
    </div>
  );
}

/* ── the whole form ─────────────────────────────────────────────────────────────────────────── */

export function StepActionFields({
  payment,
  stage,
  action,
  fields,
  checklist,
  settings,
  earlier,
  expenseLists,
}: {
  payment: PaymentObligation;
  stage: RecurringWorkflowStep;
  action: string;
  fields: StepFields;
  checklist: ChecklistItem[];
  settings: RecurringPaymentSettings;
  earlier: PaymentObligation[] | null;
  expenseLists: ExpenseLists;
}) {
  const needsDocument = stage.uploadRequired && !UPLOAD_EXEMPT.includes(action);
  const comment = fields.common('comment');
  return (
    <div className="space-y-4">
      {action === 'Submit Bill' && <SubmitBillFields payment={payment} field={fields.submitBill} settings={settings} earlier={earlier} />}
      {action === 'Verify' && <VerifyChecklist items={checklist} />}
      {action === 'Record Payment' && <RecordPaymentFields payment={payment} field={fields.recordPayment} requireTransactionReference={settings.controls.requireTransactionReference} />}
      {action === 'Create Expense Request' && <ExpenseRequestFields payment={payment} field={fields.expense} lists={expenseLists} />}
      {needsDocument && (
        <fieldset className="rounded-lg border p-3">
          <legend className="px-1 text-sm font-medium">Document for this step: a file or its reference <span className="text-destructive">*</span></legend>
          <div className={TWO_COLUMNS}>
            <ControlledField setting={fields.common('documentFile')}>
              <Input name="documentFile" aria-label={fields.common('documentFile').label} type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx" />
            </ControlledField>
            <ControlledField setting={fields.common('documentReference')}>
              <Input name="documentReference" aria-label={fields.common('documentReference').label} placeholder="Link or document number" />
            </ControlledField>
          </div>
        </fieldset>
      )}
      <ControlledField setting={{ ...comment, required: commentRequired(action, payment) }}>
        <Textarea name="comment" aria-label={comment.label} rows={3} />
      </ControlledField>
    </div>
  );
}
