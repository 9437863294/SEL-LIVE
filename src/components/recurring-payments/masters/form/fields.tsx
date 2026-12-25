'use client';

import { useState, type ReactNode } from 'react';
import { InfoTip } from '@/components/shared/info-tip';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { RecurringPaymentMaster } from '@/lib/recurring-payments';
import { cn } from '@/lib/utils';
import { PersonPicker } from '../person-picker';
import { fieldApplies, fieldLimits, masterField, splitList, type FormProblem, type MasterDraft } from './form-model';
import type { MasterForm } from './use-master-form';

/**
 * The master form's fields. Each takes its label, visibility and "required" from Field Control, as
 * `ControlledField` does, and adds what a long form needs: a label tied to its input, the
 * explanation behind an (i), and the error under the field it is about.
 */

export interface FieldProps {
  form: MasterForm;
  /** Problems to show; empty until the first attempt to save. */
  shown: FormProblem[];
}

export const fieldId = (key: string) => `master-field-${key}`;

export function FieldShell({ id, label, required, help, error, className, children }: { id: string; label: string; required?: boolean; help?: ReactNode; error?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <div className="flex items-center gap-1.5">
        <Label htmlFor={id}>
          {label}
          {required && <span className="text-destructive" aria-hidden="true"> *</span>}
        </Label>
        {help && <InfoTip label={`About ${label.toLowerCase()}`}>{help}</InfoTip>}
      </div>
      {children}
      {error && <p id={`${id}-error`} className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

interface Control {
  id: string;
  label: string;
  required: boolean;
  invalid: boolean;
  describedBy: string | undefined;
}

/** One Field Control field: nothing when it is hidden or does not apply to the choices made. */
export function MasterField({ form, shown, name, help, className, children }: FieldProps & { name: string; help?: ReactNode; className?: string; children: (control: Control) => ReactNode }) {
  const setting = masterField(name, form.field, form.draft);
  if (!setting.visible || !fieldApplies(name, form.draft)) return null;
  const id = fieldId(name);
  const error = shown.find((problem) => problem.key === name)?.message;
  return (
    <FieldShell id={id} label={setting.label} required={setting.required} help={help} error={error} className={className}>
      {children({ id, label: setting.label, required: setting.required, invalid: Boolean(error), describedBy: error ? `${id}-error` : undefined })}
    </FieldShell>
  );
}

type TextKey = 'title' | 'accountNumber' | 'internalReference' | 'branchName' | 'costCentre' | 'ledger' | 'budgetHead';
export function TextField({ name, ...props }: FieldProps & { name: TextKey; help?: ReactNode; className?: string }) {
  const { form } = props;
  return (
    <MasterField {...props} name={name}>
      {(control) => (
        <Input id={control.id} value={form.draft[name] || ''} aria-invalid={control.invalid || undefined} aria-required={control.required || undefined} aria-describedby={control.describedBy} onChange={(event) => form.update({ [name]: event.target.value })} />
      )}
    </MasterField>
  );
}

export function DateField({ name, ...props }: FieldProps & { name: 'startDate' | 'endDate'; help?: ReactNode }) {
  const { form } = props;
  return (
    <MasterField {...props} name={name}>
      {(control) => (
        <Input id={control.id} type="date" value={form.draft[name] || ''} aria-invalid={control.invalid || undefined} aria-required={control.required || undefined} aria-describedby={control.describedBy} onChange={(event) => form.update({ [name]: event.target.value })} />
      )}
    </MasterField>
  );
}

type NumberKey = 'customIntervalDays' | 'periodAnchorDay' | 'billDayOffset' | 'dueDay' | 'gracePeriodDays' | 'generateLeadDays' | 'amount' | 'maximumAmount' | 'taxAmount' | 'varianceTolerancePercent';
/** `usual` is shown when nothing is saved; without it a zero reads as an empty field, as for money. */
export function NumberField({ name, usual, ...props }: FieldProps & { name: NumberKey; usual?: number; help?: ReactNode }) {
  const { form } = props;
  const value = form.draft[name];
  const limits = fieldLimits(name, form.draft);
  return (
    <MasterField {...props} name={name}>
      {(control) => (
        <Input
          id={control.id}
          type="number"
          inputMode="decimal"
          min={limits?.min}
          max={limits?.max}
          step="any"
          value={usual === undefined ? value || '' : (value ?? usual)}
          aria-invalid={control.invalid || undefined}
          aria-required={control.required || undefined}
          aria-describedby={control.describedBy}
          onChange={(event) => form.update({ [name]: Number(event.target.value) })}
        />
      )}
    </MasterField>
  );
}

type ChoiceKey = 'frequency' | 'billDateRule' | 'dueDateRule' | 'amountType' | 'approvalConfiguration';
export function ChoiceField<K extends ChoiceKey>({ name, options, value, ...props }: FieldProps & { name: K; options: readonly string[]; value: string | undefined; help?: ReactNode }) {
  const { form } = props;
  return (
    <MasterField {...props} name={name}>
      {(control) => (
        <Select value={value} onValueChange={(next) => form.update({ [name]: next as RecurringPaymentMaster[K] } as MasterDraft)}>
          <SelectTrigger id={control.id} aria-invalid={control.invalid || undefined} aria-describedby={control.describedBy} className="text-left [&>span]:truncate"><SelectValue /></SelectTrigger>
          <SelectContent>
            {options.map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}
          </SelectContent>
        </Select>
      )}
    </MasterField>
  );
}

type PersonKey = 'assignedTo' | 'backupAssignedTo' | 'verifierId' | 'approverId' | 'accountsProcessorId' | 'escalationAuthorityId';
export function PersonField({ name, ...props }: FieldProps & { name: PersonKey; help?: ReactNode }) {
  const { form } = props;
  return (
    <MasterField {...props} name={name}>
      {(control) => (
        <PersonPicker
          id={control.id}
          label={control.label}
          value={form.draft[name]}
          onChange={(userId) => form.update({ [name]: userId })}
          users={form.users}
          noneLabel={name === 'assignedTo' ? undefined : 'Unassigned'}
          invalid={control.invalid}
          describedBy={control.describedBy}
        />
      )}
    </MasterField>
  );
}

type ToggleKey = 'autoGenerationEnabled' | 'tdsApplicable' | 'gstApplicable' | 'highVarianceAdditionalApproval';
/** `on` is how the field reads when nothing is saved: automatic generation is on unless switched off. */
export function ToggleField({ form, name, on = false, help }: { form: MasterForm; name: ToggleKey; on?: boolean; help?: ReactNode }) {
  const setting = form.field(name);
  if (!setting.visible) return null;
  const id = fieldId(name);
  return (
    <div className="flex min-w-0 items-center gap-2 self-end rounded-md border px-3 py-2.5 text-sm">
      <Checkbox id={id} checked={form.draft[name] ?? on} onCheckedChange={(value) => form.update({ [name]: value === true })} />
      <Label htmlFor={id} className="min-w-0 font-normal">
        {setting.label}
        {setting.required && <span className="text-destructive" aria-hidden="true"> *</span>}
      </Label>
      {help && <InfoTip label={`About ${setting.label.toLowerCase()}`}>{help}</InfoTip>}
    </div>
  );
}

/**
 * A list typed with commas. The text is kept as typed: writing the parsed list back into the box
 * removed each comma the moment it was typed, so a second name could never be started.
 */
export function ListField({ name, ...props }: FieldProps & { name: 'reminderRecipients' | 'escalationRecipients'; help?: ReactNode }) {
  const { form } = props;
  const stored = (form.draft[name] || []).join(', ');
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <MasterField {...props} name={name}>
      {(control) => (
        <Input
          id={control.id}
          value={typed ?? stored}
          aria-invalid={control.invalid || undefined}
          aria-required={control.required || undefined}
          aria-describedby={control.describedBy}
          onChange={(event) => {
            setTyped(event.target.value);
            form.update({ [name]: splitList(event.target.value) });
          }}
          onBlur={() => setTyped(null)}
        />
      )}
    </MasterField>
  );
}
