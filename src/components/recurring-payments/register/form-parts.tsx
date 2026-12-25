'use client';

/** What the new-payment form, the edit form and the transaction dialog are built from. */

import { useId, type ReactNode } from 'react';
import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { InfoTip } from '@/components/shared/info-tip';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { currency, obligationAmountOf, type PaymentObligation } from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { personOptionLabel, type PersonLike } from '@/lib/people-directory';
import { cn } from '@/lib/utils';
import type { RPFieldSetting } from '../use-field-control';

/** Handed to the control inside a `FormField`, so its label and its error are announced with it. */
export interface ControlProps {
  id: string;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
  'aria-required'?: true;
}

/**
 * One labelled field, shown, named and marked required as Settings › Field Control says — what
 * `ControlledField` does, with the label tied to its control and room for an error beneath it.
 */
export function FormField({ setting, error, hint, info, className, children }: {
  setting: RPFieldSetting;
  error?: string;
  hint?: ReactNode;
  /** An explanation, behind an (i) beside the label. */
  info?: ReactNode;
  className?: string;
  children: (control: ControlProps) => ReactNode;
}) {
  const id = useId();
  if (!setting.visible) return null;
  const note = error || hint;
  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <div className="flex items-center gap-1.5">
        <Label htmlFor={id}>
          {setting.label}
          {setting.required && <span className="text-destructive" aria-hidden="true"> *</span>}
        </Label>
        {info && <InfoTip label={`About ${setting.label.toLowerCase()}`}>{info}</InfoTip>}
      </div>
      {children({ id, ...(error ? { 'aria-invalid': true } : {}), ...(note ? { 'aria-describedby': `${id}-note` } : {}), ...(setting.required ? { 'aria-required': true } : {}) })}
      {note && <p id={`${id}-note`} className={cn('text-xs', error ? 'font-medium text-destructive' : 'text-muted-foreground')}>{note}</p>}
    </div>
  );
}

export const FORM_GRID = 'grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3';

/** Moves to the first field a check has marked, once its message is on screen. */
export function focusFirstError(form: HTMLElement | null) {
  requestAnimationFrame(() => {
    const field = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
    field?.scrollIntoView({ block: 'center' });
    field?.focus({ preventScroll: true });
  });
}

export interface ChoiceOption {
  value: string;
  label: string;
}

/** A Select whose current value always has an option, even one that has since been switched off. */
export function ChoiceSelect({ control, value, onChange, options, placeholder, disabled, className }: {
  control?: Partial<ControlProps> & { 'aria-label'?: string };
  value: string;
  onChange: (value: string) => void;
  options: ChoiceOption[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger {...control} className={cn('min-w-0 text-left', className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

type Person = PersonLike & { id: string; name: string; status?: string };

/**
 * The people who can be picked: active ones, and whoever is chosen now even if they have left, so a
 * field nobody touched goes back as it came.
 */
export function personOptions(users: readonly Person[], current: string): ChoiceOption[] {
  const options = users
    .filter((person) => person.status === 'Active')
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((person) => ({ value: person.id, label: personOptionLabel(person) }));
  if (current && current !== 'none' && !options.some((option) => option.value === current)) {
    const former = users.find((person) => person.id === current);
    options.unshift({ value: current, label: `${former ? personOptionLabel(former) : 'Former user'} (inactive)` });
  }
  return options;
}

/** The active projects or departments, "none", and the current one if it has been closed since. */
export function scopeOptions(active: readonly ChoiceOption[], none: string, current: string, currentName?: string): ChoiceOption[] {
  const closed = current !== 'none' && !active.some((option) => option.value === current);
  return [{ value: 'none', label: none }, ...(closed ? [{ value: current, label: `${currentName || current} (inactive)` }] : []), ...active];
}

/** Rupees, held as the text typed so "0.5" and an emptied box are not rewritten under the user. */
export function AmountInput({ control, value, onChange, allowNegative, disabled, placeholder }: {
  control: ControlProps;
  value: string;
  onChange: (value: string) => void;
  allowNegative?: boolean;
  disabled?: boolean;
  placeholder?: string;
}) {
  return (
    <Input
      {...control}
      type="number"
      inputMode={allowNegative ? 'text' : 'decimal'}
      step="0.01"
      min={allowNegative ? undefined : 0}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      disabled={disabled}
      placeholder={placeholder}
      className="tabular-nums"
    />
  );
}

/** Label and value on one line, for the summary beside a form. */
export function SummaryLine({ label, value, strong }: { label: string; value: ReactNode; strong?: boolean }) {
  return (
    <div className={cn('flex items-baseline justify-between gap-3 text-sm', strong && 'border-t pt-2 font-semibold')}>
      <dt className={cn('min-w-0', !strong && 'text-muted-foreground')}>{label}</dt>
      <dd className="shrink-0 text-right tabular-nums">{value}</dd>
    </div>
  );
}

/** Open payments that look like the same bill. A warning only: the user may know better. */
export function SimilarPaymentsNotice({ payments }: { payments: PaymentObligation[] }) {
  if (!payments.length) return null;
  return (
    <div role="status" className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-semibold">This vendor already has an open payment for the same amount and period</p>
        <ul className="mt-1 space-y-0.5">
          {payments.slice(0, 3).map((payment) => (
            <li key={payment.id}>
              <Link href={`/recurring-payments/payments/${payment.id}`} target="_blank" className="font-medium underline">{payment.title}</Link>
              {`, ${currency(obligationAmountOf(payment))}, due ${formatDay(payment.dueDate)}`}
            </li>
          ))}
        </ul>
        {payments.length > 3 && <p className="mt-0.5">{`and ${payments.length - 3} more`}</p>}
        <p className="mt-1">You can still save. Check first that this is not the same bill.</p>
      </div>
    </div>
  );
}

/** Cancel and Save, always in reach. The phone's bottom bar steps aside for a `sticky bottom-0` bar. */
export function FormActionBar({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-20 -mx-3 flex flex-wrap items-center justify-end gap-2 border-t bg-background/95 px-3 py-3 backdrop-blur max-sm:[&>button]:flex-1 sm:-mx-4 sm:px-4">
      {children}
    </div>
  );
}
