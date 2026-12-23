'use client';

import { useMemo } from 'react';
import { Label } from '@/components/ui/label';
import { InfoTip } from '@/components/shared/info-tip';
import { hrFormFields, type HrFieldSetting, type HrFormDef, type HrFormFields } from '@/lib/hr-field-control';
import type { HrSettings } from '@/lib/hr-requirement';
import { ctcLabelInBasis } from '@/lib/hr-ctc';
import { useHrCtcBasis } from '@/lib/hr-ctc-basis-store';
import { cn } from '@/lib/utils';

/**
 * Field control on the HR forms (Settings › Form fields).
 *
 * A form declares its fields in `src/lib/hr-fields/`, then reads them through `useHrFormFields`:
 *
 *   const fields = useHrFormFields(settings, CANDIDATE_FORM);
 *   <HrControlledField setting={fields.field('email')}>
 *     <Input … />
 *   </HrControlledField>
 *
 * and before saving:
 *
 *   const gap = fields.missing({ email: form.email, mobile: form.mobile });
 *   if (gap) return toast({ title: 'Fill in the form', description: `${gap} is required.`, variant: 'destructive' });
 */

export function useHrFormFields<K extends string>(settings: Pick<HrSettings, 'fields'>, form: HrFormDef<K>): HrFormFields<K> {
  const overrides = settings.fields;
  const ctcBasis = useHrCtcBasis();
  return useMemo(
    () =>
      hrFormFields(overrides, form, (key, label) =>
        // "Proposed CTC (annual)" reads "(monthly)" when HR Settings › Compensation says so.
        /ctc/i.test(key) ? ctcLabelInBasis(label, ctcBasis) : label,
      ),
    [overrides, form, ctcBasis],
  );
}

/**
 * A field's label as HR set it: the name, a star when it is required, and an (i) holding HR's help
 * — or, when HR wrote none, the form's own `tip`.
 */
export function HrFieldLabel({
  setting,
  tip,
  htmlFor,
  className,
}: {
  setting: HrFieldSetting;
  tip?: React.ReactNode;
  htmlFor?: string;
  className?: string;
}) {
  const help = setting.help || tip;
  return (
    <div className={cn('flex min-w-0 items-center gap-1', className)}>
      <Label htmlFor={htmlFor} className="text-xs">
        {setting.label}
        {setting.required && <span className="text-rose-600"> *</span>}
      </Label>
      {help ? <InfoTip label={`About “${setting.label}”`}>{help}</InfoTip> : null}
    </div>
  );
}

/** One field as HR configured it: nothing at all when hidden, else its label above the control. */
export function HrControlledField({
  setting,
  tip,
  htmlFor,
  className,
  children,
}: {
  setting: HrFieldSetting;
  tip?: React.ReactNode;
  htmlFor?: string;
  className?: string;
  children: React.ReactNode;
}) {
  if (!setting.visible) return null;
  return (
    <div className={cn('min-w-0', className)}>
      <HrFieldLabel setting={setting} tip={tip} htmlFor={htmlFor} />
      {children}
    </div>
  );
}
