'use client';

import { cloneElement, isValidElement, useId, type InputHTMLAttributes, type ReactElement, type ReactNode } from 'react';
import { InfoTip } from '@/components/shared/info-tip';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { RPFieldSetting } from './use-field-control';

/** The one text control inside a field, which its label can then point at. */
function textControlOf(children: ReactNode): ReactElement<InputHTMLAttributes<HTMLElement>> | null {
  return isValidElement<InputHTMLAttributes<HTMLElement>>(children) && ((children.type as unknown) === Input || (children.type as unknown) === Textarea) ? children : null;
}

/**
 * Renders (or hides) one field per the live Field Control setting for its key — the shared
 * label/visibility/required wrapper every Recurring Payments form uses instead of a hardcoded
 * label string. See use-field-control.ts and recurring-payments-field-registry.ts.
 *
 * The label names its control: an Input or Textarea passed as the only child gets the label's id by
 * itself; anything else is named as a group, or by `htmlFor` when the caller gives its control an id.
 */
export function ControlledField({
  setting,
  children,
  className = 'space-y-1.5',
  help,
  info,
  htmlFor,
}: {
  setting: RPFieldSetting;
  children: React.ReactNode;
  className?: string;
  /** Optional hint under the input, for fields whose label alone can't convey what a value means. */
  help?: string;
  /** The same kind of hint behind an (i) beside the label, for one nobody needs every time. */
  info?: ReactNode;
  /** The id of the control, when it is not a plain Input or Textarea (a SelectTrigger, say). */
  htmlFor?: string;
}) {
  const generatedId = useId();
  if (!setting.visible) return null;
  const control = textControlOf(children);
  const controlId = control ? control.props.id || generatedId : htmlFor;
  const labelId = `${generatedId}-label`;
  return (
    <div className={className} {...(controlId ? {} : { role: 'group', 'aria-labelledby': labelId })}>
      <div className="flex min-w-0 items-center gap-1.5">
        <Label id={labelId} htmlFor={controlId}>
          {setting.label}
          {setting.required && <span className="text-destructive"> *</span>}
        </Label>
        {info && <InfoTip label={`About ${setting.label.toLowerCase()}`}>{info}</InfoTip>}
      </div>
      {control && !control.props.id ? cloneElement(control, { id: controlId }) : children}
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
    </div>
  );
}

/** Same visibility/label behaviour as ControlledField, for checkbox/switch style rows that don't use a <Label> wrapper. */
export function ControlledToggleLabel({ setting }: { setting: RPFieldSetting }) {
  return (
    <>
      {setting.label}
      {setting.required && <span className="text-destructive"> *</span>}
    </>
  );
}
