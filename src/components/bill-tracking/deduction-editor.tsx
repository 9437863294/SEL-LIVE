'use client';

/**
 * The deduction lines editor, shared by the bill form and the client-certification form.
 *
 * A row is what the user types (strings, so "2." can be on its way to "2.5"); the figures shown are
 * computed from all rows together with `computeDeductions` — the same function the server runs — and
 * passed in as `lines`. A percentage row follows its configured base; typing an amount makes it fixed;
 * GST-applicable rows carry editable CGST + SGST (or IGST) parts, on a line of their own under the row,
 * and a total that can be typed to match what the client actually recovered.
 */

import { useState } from 'react';
import Link from 'next/link';
import { MessageSquarePlus, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { isRetentionKind } from '@/lib/bill-tracking/calculations';
import { deductionChangeWithDefault, projectDeductionChanges } from '@/lib/bill-tracking/deduction-types';
import { groupAmount, typedAmount, usualDeductionTypes } from '@/lib/bill-tracking/form-helpers';
import { splitInclusiveTotal, type DeductionLineInput } from '@/lib/bill-tracking/gst';
import { formatINR, sumMoney, toPaise } from '@/lib/bill-tracking/money';
import { formatRate, retentionLineRate } from '@/lib/bill-tracking/retention';
import type { BillDeduction, BillTrackingConfig, DeductionTypeMaster, GstType } from '@/lib/bill-tracking/types';
import { cn } from '@/lib/utils';

import { useBt } from './bt-client';
import { Amount, Notice } from './bt-ui';
import { MoneyInput } from './form-kit';

export interface DeductionRow {
  id: string;
  deductionTypeId: string;
  /** Non-empty = a percentage line (the amount follows the base). */
  percentage: string;
  /** A fixed line's amount before GST. */
  baseAmount: string;
  /** GST % on the deduction (GST-applicable types only). */
  gstRate: string;
  /** GST amounts typed to match the client's figures; '' = calculated from the rate. */
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  /** On a debit note under a note rule: taken of the note's own value, not the invoice plus its notes. */
  ownBase?: boolean;
  remarks: string;
}

export const newRowId = () => `d${Math.random().toString(36).slice(2, 9)}`;

/** A typed amount as a number: commas, ₹ and spaces ignored; anything unreadable is 0. */
export const num = typedAmount;
export const str = (value: number | undefined) => (value === undefined ? '' : String(value));

export const emptyDeductionRow = (): DeductionRow => ({ id: newRowId(), deductionTypeId: '', percentage: '', baseAmount: '', gstRate: '', cgstAmount: '', sgstAmount: '', igstAmount: '', remarks: '' });

/** Saved deduction lines back into editable rows. */
export function rowsFromDeductions(lines: readonly BillDeduction[], deductionTypes: readonly DeductionTypeMaster[]): DeductionRow[] {
  return lines.map((line) => {
    const type = deductionTypes.find((entry) => entry.id === line.deductionTypeId);
    return {
      id: line.id,
      deductionTypeId: line.deductionTypeId,
      percentage: str(line.percentage),
      baseAmount: String(line.baseAmount ?? line.amount),
      // A line saved without GST stays without it even if the type has since become GST-applicable.
      gstRate: line.gstRate !== undefined ? String(line.gstRate) : type?.gstApplicable ? '0' : '',
      cgstAmount: line.gstManual ? str(line.cgstAmount) : '',
      sgstAmount: line.gstManual ? str(line.sgstAmount) : '',
      igstAmount: line.gstManual ? str(line.igstAmount) : '',
      ownBase: line.ownBase,
      remarks: line.remarks ?? '',
    };
  });
}

/** Rows as the API takes them (and as `computeDeductions` previews them). */
export function deductionInputs(rows: readonly DeductionRow[]): DeductionLineInput[] {
  return rows
    .filter((line) => line.deductionTypeId)
    .map((line) => ({
      id: line.id,
      deductionTypeId: line.deductionTypeId,
      percentage: line.percentage !== '' ? num(line.percentage) : undefined,
      baseAmount: line.percentage === '' ? num(line.baseAmount) : undefined,
      gstRate: line.gstRate !== '' ? num(line.gstRate) : undefined,
      cgstAmount: line.cgstAmount !== '' ? num(line.cgstAmount) : undefined,
      sgstAmount: line.sgstAmount !== '' ? num(line.sgstAmount) : undefined,
      igstAmount: line.igstAmount !== '' ? num(line.igstAmount) : undefined,
      ownBase: line.ownBase || undefined,
      remarks: line.remarks,
    }));
}

/** One row changed: a new type takes its default % and GST rate; a new base, % or rate drops typed GST. */
export function patchDeductionRow(row: DeductionRow, patch: Partial<DeductionRow>, activeTypes: readonly DeductionTypeMaster[], defaultGstRate: number): DeductionRow {
  const next = { ...row, ...patch };
  if ('deductionTypeId' in patch) {
    const type = activeTypes.find((entry) => entry.id === next.deductionTypeId);
    next.percentage = type?.calculation === 'percentage' && type.defaultPercent !== undefined ? String(type.defaultPercent) : '';
    next.gstRate = type?.gstApplicable ? String(type.gstRate ?? defaultGstRate) : '';
  }
  // A new base, % or rate means GST should be recalculated — unless amounts come with the change
  // (typing a total sets the base and the GST together).
  const typedAmounts = 'cgstAmount' in patch || 'sgstAmount' in patch || 'igstAmount' in patch;
  if (!typedAmounts && ('deductionTypeId' in patch || 'baseAmount' in patch || 'percentage' in patch || 'gstRate' in patch || 'ownBase' in patch)) {
    next.cgstAmount = '';
    next.sgstAmount = '';
    next.igstAmount = '';
  }
  return next;
}

/**
 * The rows "Same as last bill" adds: one for each head that bill carried and this one does not yet
 * (`usualDeductionTypes`), at that bill's rate.
 */
export const usualDeductionRows = (types: readonly DeductionTypeMaster[], bill: Parameters<typeof usualDeductionTypes>[1], last: Parameters<typeof usualDeductionTypes>[2], defaultGstRate: number): DeductionRow[] => {
  const usual = usualDeductionTypes(types, bill, last);
  return usual.map((type) => patchDeductionRow(emptyDeductionRow(), { deductionTypeId: type.id }, usual, defaultGstRate));
};

/** What a head's % is taken of, in a word: "taxable", "gross", or "the value" (the taxable without a value basis). */
const baseWordOf = (type: Pick<DeductionTypeMaster, 'percentBase'>, hasValueBasis: boolean) =>
  type.percentBase === 'gross' ? 'gross' : type.percentBase === 'value' && hasValueBasis ? 'the value' : 'taxable';

/**
 * The retention slab a row counts in, in a few words — so whoever types 30% (or ₹30,000 on a
 * ₹1,00,000 taxable) sees it land in the 30% slab before saving. Null without `bases`, for other
 * heads, and for a row of ₹0 (it holds nothing). A line taken of the invoice plus its notes (a note
 * rule) is read against that base, so it always has a hint.
 */
function retentionSlabNote(line: BillDeduction | undefined, type: DeductionTypeMaster, bases?: { taxable: number; gross: number; value?: number }, invoiceReference?: string): string | null {
  const ofInvoice = line?.invoiceBase !== undefined;
  if (!line || (!bases && !ofInvoice) || !isRetentionKind(type.kind) || line.amount === 0) return null;
  const { rate, basis } = retentionLineRate(line, { taxableAmount: bases?.taxable ?? 0, grossAmount: bases?.gross ?? 0, valueBase: bases?.value }, type);
  const baseWord = ofInvoice ? `${invoiceReference ?? 'the invoice'} + its notes` : baseWordOf(type, bases?.value !== undefined);
  if (rate === null) return basis === 'percent' ? 'a fixed amount (a rate must be above 0 and at most 100%)' : `a fixed amount (no clean rate of ${baseWord})`;
  return basis === 'percent' ? `counts as ${type.name} @ ${formatRate(rate)}%` : `reads as ${formatRate(rate)}% of ${baseWord} — counts in the ${formatRate(rate)}% slab`;
}

export function DeductionEditor({
  rows,
  setRows,
  lines,
  activeTypes,
  deductionTypes,
  gstType,
  totalDeduction,
  defaultGstRate,
  emptyText = 'No deductions on this bill.',
  reference,
  bases,
  hasValueBasis = false,
  invoiceBase,
}: {
  rows: readonly DeductionRow[];
  setRows: (update: (rows: DeductionRow[]) => DeductionRow[]) => void;
  /** The computed lines for `rows` (by row id). */
  lines: readonly BillDeduction[];
  /** Types offered in the picker (active ones plus any already used). */
  activeTypes: readonly DeductionTypeMaster[];
  /** Every type, for naming the deductions a base is taken less of. */
  deductionTypes: readonly DeductionTypeMaster[];
  /** How GST on a deduction is split: IGST on an IGST bill, otherwise CGST + SGST. */
  gstType: GstType;
  totalDeduction: number;
  defaultGstRate: number;
  emptyText?: string;
  /** Shown under each row for comparison, by deduction type — e.g. what the raised bill deducted. */
  reference?: { label: string; byType: ReadonlyMap<string, number> };
  /**
   * The bill's taxable and gross, so a retention row can say which rate slab it counts in — an amount
   * is read against one of them, exactly as the retention reports read it (see `retention.ts`).
   * Leave it out where that hint would mislead: a note (it follows its invoice's slabs) or a certified
   * bill's raised lines (once certified, its certified deductions count in the slabs instead, read
   * against the certified taxable and gross — `retentionSource`).
   */
  bases?: { taxable: number; gross: number; value?: number };
  /** The bill has a value basis: "% of Value" rows say they are taken of the value (`value-basis.ts`). */
  hasValueBasis?: boolean;
  /**
   * A debit note under a note rule: the heads it covers are taken of the invoice plus its notes
   * (`reference` names the invoice). Such a row says so, and can be taken of the note alone instead.
   */
  invoiceBase?: { deductionTypeIds: readonly string[]; reference: string };
}) {
  const lineById = new Map(lines.map((line) => [line.id, line]));
  const update = (id: string, patch: Partial<DeductionRow>) => setRows((current) => current.map((row) => (row.id === id ? patchDeductionRow(row, patch, activeTypes, defaultGstRate) : row)));
  // Rows whose remark box was opened; one with a remark shows it anyway.
  const [remarkRows, setRemarkRows] = useState<readonly string[]>([]);
  const openRemark = (id: string) => setRemarkRows((current) => (current.includes(id) ? current : [...current, id]));
  const anyGst = rows.some((row) => activeTypes.find((entry) => entry.id === row.deductionTypeId)?.gstApplicable);
  // Every row uses the same columns, so a GST row and a plain row line up under one header. With a total
  // column there is no room left for remarks beside the side panel: they go under the row, on request.
  const grid = anyGst ? 'lg:grid-cols-[minmax(0,1.7fr)_88px_minmax(0,1fr)_minmax(0,1fr)_40px]' : 'lg:grid-cols-[minmax(0,1.6fr)_88px_minmax(0,1fr)_minmax(0,1.4fr)_40px]';

  if (rows.length === 0) return <div className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-500">{emptyText}</div>;

  return (
    <div className="overflow-hidden rounded-lg border border-slate-200">
      <div className={cn('hidden items-center gap-2 border-b border-slate-200 bg-slate-50 px-2 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 lg:grid', grid)}>
        <span className="pl-1">Deduction</span>
        <span className="text-right">%</span>
        <span className="text-right">{anyGst ? 'Before GST ₹' : 'Amount ₹'}</span>
        {anyGst ? <span className="text-right">Total ₹</span> : <span>Remarks</span>}
        <span className="sr-only">Remove</span>
      </div>
      <div className="divide-y divide-slate-100">
        {rows.map((row) => {
          const type = activeTypes.find((entry) => entry.id === row.deductionTypeId);
          const computed = lineById.get(row.id);
          const percent = row.percentage !== '';
          const lessNames = (type?.baseLessTypeIds ?? []).map((id) => deductionTypes.find((entry) => entry.id === id)?.name).filter(Boolean);
          const gstApplicable = Boolean(type?.gstApplicable);
          const baseValue = computed ? (computed.baseAmount ?? computed.amount) : 0;
          const referenceAmount = row.deductionTypeId ? reference?.byType.get(row.deductionTypeId) : undefined;
          const explain = type && (percent || gstApplicable);
          const slabNote = type ? retentionSlabNote(computed, type, bases, invoiceBase?.reference) : null;
          // Under a note rule: this head is taken of the invoice plus its notes, unless the row opts out.
          const covered = Boolean(invoiceBase?.deductionTypeIds.includes(row.deductionTypeId));
          const ofInvoice = computed?.invoiceBase !== undefined;
          const baseWord = type ? baseWordOf(type, hasValueBasis) : 'taxable';
          const baseName = baseWord === 'the value' ? 'Value' : baseWord.charAt(0).toUpperCase() + baseWord.slice(1);
          // What the invoice and earlier notes already hold at this head and rate, taken off the line.
          const held = computed?.heldBefore ?? 0;
          // A blank rate box falls back to the head's rate — show the rate actually used, not 0.
          const gstRate = row.gstRate !== '' ? num(row.gstRate) : (computed?.gstRate ?? 0);
          return (
            <div key={row.id} className="space-y-1.5 p-2">
              {/* On a phone: the head and Remove, then the % and the amount, then the total of a GST row. */}
              <div className={cn('grid grid-cols-[5.5rem_minmax(0,1fr)_2.5rem] items-end gap-2 lg:items-center', grid)}>
                <div className="col-span-2 min-w-0 lg:col-span-1">
                  <Select value={row.deductionTypeId} onValueChange={(value) => update(row.id, { deductionTypeId: value })}>
                    <SelectTrigger aria-label="Deduction type" className="[&>span]:truncate [&>span]:text-left">
                      <SelectValue placeholder="Deduction type" />
                    </SelectTrigger>
                    <SelectContent className="max-h-80">
                      {activeTypes.map((entry) => (
                        <SelectItem key={entry.id} value={entry.id}>
                          {entry.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="col-start-1 row-start-2 min-w-0 lg:col-start-auto lg:row-start-auto">
                  <PhoneCaption>%</PhoneCaption>
                  <Input aria-label="Percent" inputMode="decimal" placeholder="%" className="text-right tabular-nums" value={row.percentage} onChange={(event) => update(row.id, { percentage: event.target.value })} />
                </div>
                <div className="col-span-2 row-start-2 min-w-0 lg:col-span-1 lg:row-start-auto">
                  <PhoneCaption>{gstApplicable ? 'Before GST' : 'Amount'}</PhoneCaption>
                  <MoneyInput
                    aria-label={gstApplicable ? 'Deduction before GST' : 'Deduction amount'}
                    value={percent ? String(baseValue) : row.baseAmount}
                    className={percent ? 'bg-slate-50' : undefined}
                    onChange={(value) => update(row.id, { baseAmount: value, percentage: '' })}
                  />
                </div>
                {gstApplicable ? (
                  <div className="col-span-3 min-w-0 lg:col-span-1">
                    <PhoneCaption>Total with GST</PhoneCaption>
                    <MoneyInput
                      aria-label="Deduction total (incl. GST)"
                      title="Total with GST. Type the amount the client recovered: the base and GST are worked out from it."
                      className="font-semibold"
                      value={String(computed?.amount ?? 0)}
                      onChange={(value) => {
                        const parts = splitInclusiveTotal(num(value), gstRate, gstType);
                        update(row.id, {
                          percentage: '',
                          baseAmount: String(parts.baseAmount),
                          cgstAmount: parts.cgstAmount !== undefined ? String(parts.cgstAmount) : '',
                          sgstAmount: parts.sgstAmount !== undefined ? String(parts.sgstAmount) : '',
                          igstAmount: parts.igstAmount !== undefined ? String(parts.igstAmount) : '',
                        });
                      }}
                    />
                  </div>
                ) : anyGst ? (
                  // Keeps this row's total under the same heading as the GST rows'.
                  <div className="hidden h-10 items-center justify-end rounded-md bg-slate-50 px-3 text-sm font-semibold tabular-nums lg:flex">
                    <Amount value={computed?.amount ?? 0} signed />
                  </div>
                ) : null}
                {anyGst ? null : <Input aria-label="Remarks" placeholder="Remarks" className="hidden min-w-0 lg:flex" value={row.remarks} onChange={(event) => update(row.id, { remarks: event.target.value })} />}
                <Button type="button" variant="ghost" size="icon" className="col-start-3 row-start-1 shrink-0 lg:col-start-auto lg:row-start-auto" aria-label="Remove deduction" onClick={() => setRows((current) => current.filter((entry) => entry.id !== row.id))}>
                  <Trash2 className="h-4 w-4 text-rose-600" />
                </Button>
              </div>
              {gstApplicable ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {gstType === 'igst' ? (
                    <GstPart label="IGST" rate={gstRate} amount={computed?.igstAmount ?? 0} typed={row.igstAmount !== ''} onRate={(value) => update(row.id, { gstRate: value })} onAmount={(value) => update(row.id, { igstAmount: value })} />
                  ) : (
                    <>
                      {/* CGST and SGST rates are always equal: either rate box sets both. */}
                      <GstPart label="CGST" rate={gstRate / 2} amount={computed?.cgstAmount ?? 0} typed={row.cgstAmount !== ''} onRate={(value) => update(row.id, { gstRate: value === '' ? '' : String(num(value) * 2) })} onAmount={(value) => update(row.id, { cgstAmount: value, sgstAmount: row.sgstAmount === '' ? String(computed?.sgstAmount ?? 0) : row.sgstAmount })} />
                      <GstPart label="SGST" rate={gstRate / 2} amount={computed?.sgstAmount ?? 0} typed={row.sgstAmount !== ''} onRate={(value) => update(row.id, { gstRate: value === '' ? '' : String(num(value) * 2) })} onAmount={(value) => update(row.id, { sgstAmount: value, cgstAmount: row.cgstAmount === '' ? String(computed?.cgstAmount ?? 0) : row.cgstAmount })} />
                    </>
                  )}
                </div>
              ) : null}
              {row.remarks !== '' || remarkRows.includes(row.id) ? (
                // Counted as opened while typed in, so emptying it does not take the box away.
                <Input aria-label="Remarks" placeholder="Remarks" autoFocus={remarkRows.includes(row.id)} className={cn('h-9', !anyGst && 'lg:hidden')} value={row.remarks} onFocus={() => openRemark(row.id)} onChange={(event) => update(row.id, { remarks: event.target.value })} />
              ) : (
                <button type="button" className={cn('flex min-h-8 items-center gap-1 px-1 text-xs font-medium text-emerald-700 hover:underline lg:min-h-0', !anyGst && 'lg:hidden')} onClick={() => openRemark(row.id)}>
                  <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" /> Add remark
                </button>
              )}
              {explain || slabNote || covered || referenceAmount !== undefined ? (
                <p className="px-1 text-[11px] leading-snug text-slate-500">
                  {explain && percent
                    ? `${row.percentage}% of ${formatINR(computed?.calculationBase ?? 0)} (${ofInvoice ? `${invoiceBase?.reference ?? 'the invoice'} + its notes, ${baseName.toLowerCase()}` : baseName}${lessNames.length ? ` − ${lessNames.join(' − ')}` : ''}) = ${
                        toPaise(held) <= 0
                          ? formatINR(baseValue)
                          : toPaise(baseValue) > 0
                            ? `${formatINR(sumMoney([baseValue, held]))} − ${formatINR(held)} already held on the invoice and earlier notes = ${formatINR(baseValue)}`
                            : `${formatINR(baseValue)}: the invoice and earlier notes already hold ${formatINR(held)} at this rate`
                      }`
                    : null}
                  {explain && percent && gstApplicable ? ' · ' : null}
                  {explain && gstApplicable
                    ? gstType === 'igst'
                      ? `+ IGST ${gstRate}% ${formatINR(computed?.igstAmount ?? 0)} = total ${formatINR(computed?.amount ?? 0)}`
                      : `+ CGST ${gstRate / 2}% ${formatINR(computed?.cgstAmount ?? 0)} + SGST ${gstRate / 2}% ${formatINR(computed?.sgstAmount ?? 0)} = total ${formatINR(computed?.amount ?? 0)}`
                    : null}
                  {explain && gstApplicable && (row.cgstAmount !== '' || row.sgstAmount !== '' || row.igstAmount !== '') ? (
                    <>
                      {' · GST typed to match the client. '}
                      <button type="button" className="font-medium text-emerald-700 hover:underline" onClick={() => update(row.id, { cgstAmount: '', sgstAmount: '', igstAmount: '' })}>
                        Recalculate
                      </button>
                    </>
                  ) : null}
                  {slabNote ? (
                    <span title="Retention is reported by head and rate. A typed % counts at that rate; an amount is read against the bill’s taxable (gross for a head taken on gross) and counts at a rate only when it lands on a half-percent.">
                      {explain ? ' · ' : ''}
                      {slabNote}
                    </span>
                  ) : null}
                  {covered && invoiceBase ? (
                    <>
                      {explain || slabNote ? ' · ' : ''}
                      <button
                        type="button"
                        className="font-medium text-emerald-700 hover:underline"
                        title={row.ownBase ? `The note rule takes this deduction of ${invoiceBase.reference} plus its notes.` : 'Take this deduction of this note’s own value instead, for this line only.'}
                        onClick={() => update(row.id, { ownBase: !row.ownBase })}
                      >
                        {row.ownBase ? `Take of ${invoiceBase.reference} + its notes` : 'Take of this note only'}
                      </button>
                    </>
                  ) : null}
                  {referenceAmount !== undefined && reference ? (
                    <span className={cn((explain || slabNote || covered) && 'ml-1', computed && Math.round(computed.amount * 100) !== Math.round(referenceAmount * 100) ? 'font-medium text-amber-700' : undefined)}>
                      {explain || slabNote || covered ? '· ' : ''}
                      {reference.label} {formatINR(referenceAmount)}
                    </span>
                  ) : null}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3 py-2 text-sm">
        <span className="font-medium text-slate-600">
          Total deduction · {rows.length} line{rows.length === 1 ? '' : 's'}
        </span>
        <Amount value={totalDeduction} className="font-semibold text-slate-900" signed />
      </div>
    </div>
  );
}

/** What a box holds, above it on a phone; from a laptop the column headings say it. */
const PhoneCaption = ({ children }: { children: React.ReactNode }) => <span className="mb-1 block text-[11px] font-medium text-slate-500 lg:hidden">{children}</span>;

/** One GST component of a deduction: its rate and amount, both editable — e.g. "CGST 9 % ₹9". */
export function GstPart({ label, rate, amount, typed, onRate, onAmount }: { label: string; rate: number; amount: number; typed: boolean; onRate: (value: string) => void; onAmount: (value: string) => void }) {
  const [rateDraft, setRateDraft] = useState<string | null>(null);
  const [amountDraft, setAmountDraft] = useState<string | null>(null);
  return (
    <div className={`flex h-10 items-center gap-1 rounded-md border px-1.5 text-sm ${typed ? 'border-amber-300 bg-amber-50' : 'border-input bg-slate-50'}`} title={typed ? `${label} typed to match the client` : `${label} on the deduction`}>
      <span className="text-[11px] font-semibold text-slate-500">{label}</span>
      <input
        aria-label={`${label} % on deduction`}
        inputMode="decimal"
        value={rateDraft ?? (rate ? String(rate) : '')}
        placeholder="0"
        onChange={(event) => {
          setRateDraft(event.target.value);
          onRate(event.target.value);
        }}
        onBlur={() => setRateDraft(null)}
        className="h-7 w-9 rounded border border-input bg-white px-1 text-right text-sm"
      />
      <span className="text-xs text-muted-foreground">%</span>
      <input
        aria-label={`${label} amount on deduction`}
        inputMode="decimal"
        value={amountDraft ?? groupAmount(String(amount))}
        onChange={(event) => {
          setAmountDraft(event.target.value);
          onAmount(event.target.value);
        }}
        onBlur={() => setAmountDraft(null)}
        className="ml-auto h-7 min-w-0 flex-1 rounded border border-input bg-white px-1 text-right text-sm"
      />
    </div>
  );
}

/**
 * Above the deductions of a bill or certification whose project has deduction settings of its own
 * (Settings → Deduction types): which heads differ and how, so a figure that is not the usual one is
 * expected. Nothing when the project uses the default.
 */
export function ProjectDeductionsNotice({ config, projectId, projectName }: { config: Pick<BillTrackingConfig, 'deductionTypes' | 'projectProfiles'>; projectId: string | null | undefined; projectName?: string }) {
  const { can } = useBt();
  const heads = projectDeductionChanges(config, projectId);
  if (!projectId || !heads.length) return null;
  return (
    <Notice tone="amber" title={`${projectName || 'This project'} uses its own deduction settings`}>
      <ul className="space-y-0.5 text-xs">
        {heads.map((head) => (
          <li key={head.deductionTypeId}>
            <span className="font-medium">{head.name}</span>: {head.changes.map(deductionChangeWithDefault).join(', ')}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs">
        Lines here follow these; every other head uses the default.
        {can('Settings', 'View') ? (
          <>
            {' '}
            <Link href={`/bill-tracking/settings?tab=deductions&project=${encodeURIComponent(projectId)}`} className="font-medium underline underline-offset-2">
              See them in Settings
            </Link>
          </>
        ) : null}
      </p>
    </Notice>
  );
}
