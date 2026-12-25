'use client';

/**
 * The form of each step action. Every control has a `name`, and the submit reads them as FormData
 * (`readStepForm`), so what is hidden by Field Control is simply not sent.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react';
import { BillScanBox, useBillReader, useBillScanReady } from '@/components/shared/bill-scan';
import { InfoTip } from '@/components/shared/info-tip';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { BillScan, BillScanNotice } from '@/lib/bill-scan';
import {
  billingPeriodAdjustmentWindow,
  daysUntilDate,
  recurringDateOnly,
  type PaymentObligation,
  type RecurringPaymentSettings,
  type RecurringWorkflowStep,
} from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { fillSubmitBill, SUBMIT_BILL_SCAN_FIELDS, submitBillFromScan, type SubmitBillScanField } from '@/lib/recurring-payments-bill-scan';
import { gstRateOf } from '@/lib/recurring-payments-expense';
import { cn } from '@/lib/utils';
import { ControlledField } from '../controlled-field';
import type { RPFieldSetting } from '../use-field-control';
import { billVarianceOf, commentRequired, generatedPeriodOf, UPLOAD_EXEMPT, type FieldReader } from './step-action';
import { money, plural, signedPercent } from './stage-format';

export interface StepFields {
  submitBill: FieldReader;
  common: FieldReader;
}

export interface ChecklistItem {
  key: string;
  label: string;
  required: boolean;
}

const TWO_COLUMNS = 'grid grid-cols-1 gap-3 sm:grid-cols-2';

/** A figure worked out from the form as it is typed. */
function LiveRow({ label, value, strong = false, tone }: { label: string; value: string; strong?: boolean; tone?: 'bad' }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn('text-right tabular-nums', strong && 'text-base font-semibold', tone === 'bad' && 'text-rose-700')}>{value}</dd>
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

type BillValues = Record<SubmitBillScanField, string>;

const BILL_SCAN_ENDPOINT = '/api/recurring-payments/bill-scan';

/** What the form opens with: the last submission when the bill came back, else the estimate and the generated period. */
const openingBill = (payment: PaymentObligation): BillValues => ({
  billNumber: payment.billNumber || '',
  billDate: payment.billDate || '',
  billAmount: String(payment.billAmount || payment.expectedAmount || ''),
  taxAmount: payment.taxAmount == null ? '' : String(payment.taxAmount),
  billingPeriodStart: payment.billingPeriodStart || '',
  billingPeriodEnd: payment.billingPeriodEnd || '',
});

function SubmitBillFields({ payment, field, settings, earlier, attached, onAttach, onReading }: {
  payment: PaymentObligation;
  field: FieldReader;
  settings: RecurringPaymentSettings;
  earlier: PaymentObligation[] | null;
  /** The file chosen for this step, and how to put one there: a bill that is read is kept with the payment. */
  attached: File | null;
  onAttach: (file: File | null) => void;
  /** While a bill is being read the form must not be submitted: its boxes are about to change. */
  onReading: (reading: boolean) => void;
}) {
  const [opening] = useState(() => openingBill(payment));
  const [values, setValues] = useState(opening);
  const set = (key: SubmitBillScanField) => (value: string) => setValues((current) => ({ ...current, [key]: value }));
  /** What the last bill read put in each box, so another bill replaces it and never mixes with it. */
  const [fromBill, setFromBill] = useState<Partial<BillValues>>({});

  const fillFrom = (scan: BillScan): BillScanNotice => {
    const { read, warnings } = submitBillFromScan(scan, payment, { generated: generatedPeriodOf(payment), days: settings.controls.billingPeriodAdjustmentDays });
    // A box hidden in Field Control is never filled behind the person's back.
    for (const key of SUBMIT_BILL_SCAN_FIELDS) if (!field(key).visible) delete read[key];
    const result = fillSubmitBill(values, opening, read, fromBill);
    setValues(result.values);
    setFromBill(result.last);
    const named = (keys: SubmitBillScanField[]) => keys.map((key) => field(key).label.replace(/^[A-Z](?![A-Z])/, (letter) => letter.toLowerCase()));
    if (result.cleared.length) warnings.push(`The bill does not say: ${named(result.cleared).join(', ')}. What the last submission had there was cleared.`);
    const doubtful = { billNumber: 'billNumber', billDate: 'billDate', billAmount: 'totalAmount', taxAmount: 'gstAmount', billingPeriodStart: 'periodStart', billingPeriodEnd: 'periodEnd' } as const;
    return { filled: named(result.filled), kept: named(result.kept), unclear: named(result.filled.filter((key) => scan.unclear.includes(doubtful[key]))), warnings };
  };
  const canRead = useBillScanReady(BILL_SCAN_ENDPOINT, settings.controls.billScanning);
  const reader = useBillReader({ endpoint: BILL_SCAN_ENDPOINT, fields: { paymentId: payment.id }, onFile: onAttach, onRead: fillFrom });
  const { reading } = reader;
  useEffect(() => {
    onReading(reading);
    return () => onReading(false);
  }, [reading, onReading]);

  const { billAmount: amount, taxAmount: tax } = values;
  const billAmount = Number(amount) || 0;
  const gst = field('taxAmount').visible ? Number(tax) || 0 : 0;
  const variance = billVarianceOf(payment, billAmount, earlier ?? [], settings.controls.varianceWarningPercent);
  const baseline = variance.varianceComparisons.previous ? 'the last bill' : 'the estimate';
  const settled = Number(payment.settledAmount || payment.paidAmount || 0);
  const showPeriod = payment.billingPeriodStart && payment.billingPeriodEnd && (field('billingPeriodStart').visible || field('billingPeriodEnd').visible);
  return (
    <div className="space-y-4">
      {canRead && (
        <BillScanBox reader={reader} attached={attached} checkBefore="before you confirm" onRemove={() => { onAttach(null); reader.undo(); }}>
          The file is attached to this step when you confirm.
        </BillScanBox>
      )}
      <div className={TWO_COLUMNS}>
        <ControlledField setting={field('billNumber')}>
          <Input name="billNumber" aria-label={field('billNumber').label} value={values.billNumber} onChange={(event) => set('billNumber')(event.target.value)} autoComplete="off" required />
        </ControlledField>
        <ControlledField setting={field('billDate')} info="The date printed on the bill. It goes on the expense request with the bill number.">
          <Input name="billDate" aria-label={field('billDate').label} type="date" value={values.billDate} onChange={(event) => set('billDate')(event.target.value)} required={field('billDate').required} />
        </ControlledField>
        <ControlledField setting={field('billReceivedDate')}>
          <Input name="billReceivedDate" aria-label={field('billReceivedDate').label} type="date" defaultValue={payment.billReceivedDate || recurringDateOnly(new Date())} required />
        </ControlledField>
        <ControlledField setting={field('billAmount')}>
          <Input name="billAmount" aria-label={field('billAmount').label} type="number" inputMode="decimal" min="0.01" step="0.01" value={amount} onChange={(event) => set('billAmount')(event.target.value)} required />
        </ControlledField>
        <ControlledField setting={field('taxAmount')} info="The GST already inside the final bill amount. Leave it empty if the bill shows none. TDS is not asked here: Daily Requisition works it out.">
          <Input name="taxAmount" aria-label={field('taxAmount').label} type="number" inputMode="decimal" min="0" step="0.01" value={tax} onChange={(event) => set('taxAmount')(event.target.value)} required={field('taxAmount').required} />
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
          {gst > 0 && <GstRow bill={billAmount} gst={gst} />}
          <LiveRow label="To pay on this bill" value={money(Math.max(0, billAmount - settled))} strong />
        </LiveBox>
      )}
      {showPeriod && <BillingPeriodFields payment={payment} days={settings.controls.billingPeriodAdjustmentDays} field={field} start={values.billingPeriodStart} end={values.billingPeriodEnd} onStart={set('billingPeriodStart')} onEnd={set('billingPeriodEnd')} />}
    </div>
  );
}

/** The bill split as its expense request will split it: only at a standard GST rate, never at a guess. */
function GstRow({ bill, gst }: { bill: number; gst: number }) {
  if (gst >= bill) return <LiveRow label="GST" value="Must be less than the bill" tone="bad" />;
  const rate = gstRateOf(bill, gst);
  if (rate === null) return <LiveRow label={`GST ${money(gst)}`} value="Not a standard rate, so sent as one amount" />;
  return <LiveRow label={`Taxable ${money(bill - gst)} + GST ${rate}%`} value={money(gst)} />;
}

/**
 * The billing period on the Submit Bill form. Each end moves on its own — the start date up to the
 * configured number of days earlier or later than the generated start, the end date likewise around
 * the generated end — so the bill on hand can be recorded against the dates it actually covers.
 * The pickers and day buttons stay inside that window; the save re-checks it.
 */
function BillingPeriodFields({ payment, days, field, start, end, onStart, onEnd }: { payment: PaymentObligation; days: number; field: FieldReader; start: string; end: string; onStart: (value: string) => void; onEnd: (value: string) => void }) {
  const generated = generatedPeriodOf(payment);
  const limits = billingPeriodAdjustmentWindow(generated, days);
  const locked = limits.days === 0;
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
        <PeriodDateField name="billingPeriodStart" setting={field('billingPeriodStart')} value={start} onChange={onStart} original={generated.start} min={limits.startMin} max={limits.startMax} locked={locked} />
        <PeriodDateField name="billingPeriodEnd" setting={field('billingPeriodEnd')} value={end} onChange={onEnd} original={generated.end} min={limits.endMin} max={limits.endMax} locked={locked} />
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

/* ── the whole form ─────────────────────────────────────────────────────────────────────────── */

export function StepActionFields({
  payment,
  stage,
  action,
  fields,
  checklist,
  settings,
  earlier,
  onReading,
}: {
  payment: PaymentObligation;
  stage: RecurringWorkflowStep;
  action: string;
  fields: StepFields;
  checklist: ChecklistItem[];
  settings: RecurringPaymentSettings;
  earlier: PaymentObligation[] | null;
  /** A bill is being read into the form. Must not change between renders. */
  onReading: (reading: boolean) => void;
}) {
  const needsDocument = stage.uploadRequired && !UPLOAD_EXEMPT.includes(action);
  const comment = fields.common('comment');
  // The step's own file input holds the bill that was read, so it is uploaded and kept like any other.
  const documentInput = useRef<HTMLInputElement>(null);
  const [attached, setAttached] = useState<File | null>(null);
  const attach = (file: File | null) => {
    if (!documentInput.current) return;
    const files = new DataTransfer();
    if (file) files.items.add(file);
    documentInput.current.files = files.files;
    setAttached(file);
  };
  return (
    <div className="space-y-4">
      {action === 'Submit Bill' && <SubmitBillFields payment={payment} field={fields.submitBill} settings={settings} earlier={earlier} attached={attached} onAttach={attach} onReading={onReading} />}
      {action === 'Verify' && <VerifyChecklist items={checklist} />}
      {needsDocument && (
        <fieldset className="rounded-lg border p-3">
          <legend className="px-1 text-sm font-medium">Document for this step: a file or its reference <span className="text-destructive">*</span></legend>
          <div className={TWO_COLUMNS}>
            <ControlledField setting={fields.common('documentFile')}>
              <Input ref={documentInput} name="documentFile" onChange={(event) => setAttached(event.target.files?.[0] ?? null)} aria-label={fields.common('documentFile').label} type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx" />
            </ControlledField>
            <ControlledField setting={fields.common('documentReference')}>
              <Input name="documentReference" aria-label={fields.common('documentReference').label} placeholder="Link or document number" />
            </ControlledField>
          </div>
        </fieldset>
      )}
      {/* A step that asks for no document still keeps the bill that was read. */}
      {action === 'Submit Bill' && !needsDocument && <input ref={documentInput} name="documentFile" type="file" hidden aria-label="Bill" />}
      <ControlledField setting={{ ...comment, required: commentRequired(action, payment) }}>
        <Textarea name="comment" aria-label={comment.label} rows={3} />
      </ControlledField>
    </div>
  );
}
