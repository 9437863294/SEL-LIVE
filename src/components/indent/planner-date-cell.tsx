"use client";

/**
 * The required-at-site date of one planner line, edited in the list.
 *
 * A date typed with the keyboard is saved when the field is left (or with Enter), because typing a
 * year passes through 0002, 0020 and 0202 — each a date of its own, and each used to be saved. One
 * picked from the calendar is saved at once. Half a date is never saved: the field says so and keeps
 * what was typed.
 */

import { useRef, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { FieldError, INVALID_CONTROL } from "@/components/indent/form-field";
import { Input } from "@/components/ui/input";
import { isPlannerDate } from "@/lib/project-management-planner-register";
import { cn } from "@/lib/utils";

export function PlannerDateCell({
  value,
  label,
  state,
  onSave,
}: {
  value: string;
  /** Which line it is, for a screen reader. */
  label: string;
  state: "saving" | "saved" | undefined;
  onSave: (value: string) => void;
}) {
  /** What the field holds while it differs from the saved date; null when it does not. */
  const [draft, setDraft] = useState<string | null>(null);
  const [hasProblem, setHasProblem] = useState(false);
  const isTyping = useRef(false);

  const save = (date: string) => {
    setDraft(null);
    setHasProblem(false);
    if (date !== value) onSave(date);
  };

  const leave = (input: HTMLInputElement) => {
    isTyping.current = false;
    // Half a date reads as an empty one, which would otherwise be taken for clearing it.
    if (input.validity.badInput || !isPlannerDate(input.value)) setHasProblem(true);
    else save(input.value);
  };

  return (
    <div className="w-full min-w-0 space-y-1">
      <div className="flex items-center gap-1.5">
        <span className="shrink-0 text-xs text-muted-foreground sm:hidden">Required at site</span>
        <Input
          type="date"
          min="2000-01-01"
          // Holds the year to four figures while it is typed.
          max="2099-12-31"
          aria-label={`Required at site, ${label}`}
          aria-invalid={hasProblem || undefined}
          aria-busy={state === "saving" || undefined}
          className={cn("h-9 min-w-0 flex-1 px-2 sm:h-8 sm:w-36 sm:flex-none", hasProblem && INVALID_CONTROL)}
          value={draft ?? value}
          onChange={(event) => {
            const date = event.target.value;
            if (!isTyping.current && !event.target.validity.badInput && isPlannerDate(date)) save(date);
            else setDraft(date);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              leave(event.currentTarget);
            } else if (event.key === "Escape") {
              isTyping.current = false;
              // The half that was typed is only in the field itself.
              event.currentTarget.value = value;
              setDraft(null);
              setHasProblem(false);
            } else if (event.key !== "Tab") {
              isTyping.current = true;
            }
          }}
          onBlur={(event) => leave(event.currentTarget)}
        />
        <span className="flex h-4 w-4 shrink-0 items-center justify-center" aria-live="polite">
          {state === "saving" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-hidden="true" />
          ) : state === "saved" ? (
            <>
              <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              <span className="sr-only">Saved</span>
            </>
          ) : null}
        </span>
      </div>
      {hasProblem ? <FieldError className="whitespace-normal">Not saved. Enter the full date.</FieldError> : null}
    </div>
  );
}
