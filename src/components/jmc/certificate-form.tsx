"use client";

/**
 * What the two forms that raise a certificate, Create JMC and Create MVAC, need beside the shared
 * entry kit: a field that says what is wrong with it, the way to the first mistake when a save is
 * refused, and a warning over the form.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, type LucideIcon } from "lucide-react";
import { EntryFieldLabel } from "@/components/project-management/entry-form-kit";
import { InfoTip } from "@/components/shared/info-tip";
import { cn } from "@/lib/utils";

export function CertificateField({
  id,
  label,
  icon,
  colour,
  required,
  info,
  problem,
  note,
  className,
  children,
}: {
  id: string;
  label: string;
  icon: LucideIcon;
  colour: string;
  required?: boolean;
  /** An explanation, kept behind an (i) beside the label. */
  info?: ReactNode;
  /** What is wrong with it, with the way to put it right where there is one. */
  problem?: ReactNode;
  /** Worth a second look, but no reason to stop. */
  note?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="flex items-start gap-1.5">
        <EntryFieldLabel htmlFor={id} icon={icon} colour={colour} required={required}>
          {label}
        </EntryFieldLabel>
        {info ? <InfoTip label={`About ${label}`}>{info}</InfoTip> : null}
      </div>
      {children}
      {problem ? (
        <p id={`${id}-problem`} className="mt-1 text-xs font-medium text-rose-700">
          {problem}
        </p>
      ) : note ? (
        <p className="mt-1 text-xs font-medium text-amber-700">{note}</p>
      ) : null}
    </div>
  );
}

/** Marks a control as wrong: for the browser, for a screen reader, and for `useFirstProblem`. */
export const atFault = (id: string, problem: ReactNode) =>
  problem
    ? { "aria-invalid": true, "aria-describedby": `${id}-problem`, "data-problem": "true" }
    : {};

/** Takes the person to the first thing marked with `atFault` inside `formRef`, once it is drawn. */
export function useFirstProblem() {
  const formRef = useRef<HTMLDivElement>(null);
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    if (!asked) return;
    // A list draws every row twice, as a card and as a table row; only one of the two is on screen.
    for (const element of formRef.current?.querySelectorAll<HTMLElement>('[data-problem="true"]') ?? []) {
      if (!element.offsetParent) continue;
      element.scrollIntoView({ block: "center" });
      element.focus({ preventScroll: true });
      return;
    }
  }, [asked]);

  const showFirstProblem = useCallback(() => setAsked((times) => times + 1), []);
  return { formRef, showFirstProblem, refusals: asked };
}

export function FormNotice({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
}
