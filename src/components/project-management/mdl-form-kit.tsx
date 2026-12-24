"use client";

/**
 * What the drawing and document forms share: a labelled field with its message beside it, the first
 * problem brought into view, and the keyboard put back where it was when a dialog closes.
 */

import { useState, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { InfoTip } from "@/components/shared/info-tip";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export interface FieldState {
  /** Stops the form being sent. */
  error?: string;
  /** Worth a second look, but it may be right. */
  warning?: string;
}

/** What a control needs to be read out with its label's message. */
export const fieldAria = (id: string, { error, warning }: FieldState, required = false) => ({
  "aria-required": required || undefined,
  "aria-invalid": error ? true : undefined,
  "aria-describedby": error || warning ? `${id}-message` : undefined,
});

/** The red edge of a control whose value has to be corrected. */
export const fieldEdge = (error: string | undefined) => (error ? "border-rose-500" : undefined);

/** Set `labelId` on a control that is not a native one, so its label is read out with it. */
export const fieldLabelId = (id: string) => `${id}-label`;

export function MdlField({
  id,
  label,
  required = false,
  tip,
  error,
  warning,
  className,
  children,
}: FieldState & {
  /** The control's own id; the label and the message take theirs from it. */
  id: string;
  label: string;
  required?: boolean;
  /** An explanation, behind an (i). */
  tip?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const message = error ?? warning;
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <div className="flex min-h-5 items-center gap-1.5">
        <Label id={fieldLabelId(id)} htmlFor={id} className="leading-snug">
          {label}
          {required ? (
            <span className="ml-0.5 text-rose-600" aria-hidden="true">
              *
            </span>
          ) : null}
        </Label>
        {tip ? (
          <InfoTip label={`About ${label}`} className="hr-inline-action -my-2">
            {tip}
          </InfoTip>
        ) : null}
      </div>
      {children}
      {message ? (
        <p
          id={`${id}-message`}
          role={error ? "alert" : undefined}
          className={cn("flex items-start gap-1 text-xs", error ? "font-medium text-rose-600" : "text-amber-700")}
        >
          {error ? null : <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          <span>{message}</span>
        </p>
      ) : null}
    </div>
  );
}

/** Radix's Select cannot hold an empty value. */
const ANY = "__any__";

/** One filter of a list: a choice of values, or "Status: all". */
export function MdlFilterSelect({
  label,
  none = "all",
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  /** What no choice means, when it is not "all": "Sort by: register order". */
  none?: string;
  /** "" while the filter is off. */
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  /** Placement only. */
  className?: string;
}) {
  return (
    <Select value={value || ANY} onValueChange={(next) => onChange(next === ANY ? "" : next)}>
      <SelectTrigger aria-label={label} className={cn("gap-2 text-left sm:max-w-[13rem]", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>{`${label}: ${none}`}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Plain values as filter options. */
export const filterOptions = (values: readonly string[]) => values.map((value) => ({ value, label: value }));

/** Takes the person to a control that needs correcting. */
export function showField(id: string): void {
  const control = document.getElementById(id);
  control?.focus({ preventScroll: true });
  control?.scrollIntoView({ block: "center" });
}

/**
 * For a dialog a page opens by state rather than from a trigger: pass the result as the content's
 * `onCloseAutoFocus` and the keyboard goes back to the row or button it was opened from. Call it in
 * the component that mounts with the dialog.
 */
export function useReturnFocus(): (event: Event) => void {
  const [from] = useState(() => (typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null)));
  return (event) => {
    event.preventDefault();
    if (from?.isConnected) from.focus({ preventScroll: true });
  };
}
