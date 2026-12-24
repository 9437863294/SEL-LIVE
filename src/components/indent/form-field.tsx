"use client";

/**
 * One field of the Indent and RFQ forms: its label (tied to the control, with the required mark and
 * an optional tip), the control, and what is wrong with it right underneath.
 *
 * `setting` is the field's Field Control entry — whether it shows, its name and whether it must be
 * filled in stay the administrator's choice.
 *
 *   <FormField id="indent-date" setting={field("indentDate")} error={errors.indentDate}>
 *     {(control) => <Input type="date" {...control} value={…} onChange={…} />}
 *   </FormField>
 */

import type { ReactNode } from "react";
import { AlertCircle } from "lucide-react";
import { InfoTip } from "@/components/shared/info-tip";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** What the control must carry for its label, its error and its required mark to be read out. */
export interface FormControlProps {
  id: string;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
  "aria-required"?: true;
  className?: string;
}

/** A field with a problem has a red edge as well as its message. */
export const INVALID_CONTROL = "border-rose-500 focus-visible:ring-rose-500";

export function FormField({
  id,
  setting,
  error,
  info,
  className,
  children,
}: {
  id: string;
  setting: { visible?: boolean; required?: boolean; label: string };
  error?: string;
  info?: ReactNode;
  className?: string;
  children: (control: FormControlProps) => ReactNode;
}) {
  if (setting.visible === false) return null;
  const errorId = `${id}-error`;
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <div className="flex min-w-0 items-center gap-1.5">
        <Label htmlFor={id} className="min-w-0 truncate py-0.5" title={setting.label}>
          {setting.label}
          {setting.required ? (
            <span className="text-rose-600" aria-hidden="true">
              {" "}
              *
            </span>
          ) : null}
        </Label>
        {info ? (
          // `hr-inline-action`: a phone dialog makes every other button 44px tall.
          <InfoTip label={`About ${setting.label}`} className="hr-inline-action">
            {info}
          </InfoTip>
        ) : null}
      </div>
      {children({
        id,
        ...(error
          ? { "aria-invalid": true as const, "aria-describedby": errorId, className: INVALID_CONTROL }
          : {}),
        ...(setting.required ? { "aria-required": true as const } : {}),
      })}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
    </div>
  );
}

/** What is wrong with a field, beside it. */
export function FieldError({ id, className, children }: { id?: string; className?: string; children: ReactNode }) {
  return (
    <p id={id} className={cn("flex items-start gap-1.5 text-xs font-medium text-rose-700", className)}>
      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/**
 * Moves the page to a field that needs attention and puts the cursor in it. Waits for the message
 * beside the field to be drawn first, so the scroll lands where the field ends up.
 */
export function focusField(id: string): void {
  window.requestAnimationFrame(() => {
    const control = document.getElementById(id);
    if (!control) return;
    control.scrollIntoView({ behavior: "smooth", block: "center" });
    control.focus({ preventScroll: true });
  });
}
