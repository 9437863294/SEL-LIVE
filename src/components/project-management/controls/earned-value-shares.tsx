"use client";

/**
 * What one rule gives for each stage a supply item goes through, and what has been earned by then.
 * The shares only mean something when they make 100, so their total is always on view.
 */

import type { ReactNode } from "react";
import { CheckCircle2 } from "lucide-react";
import { Tip } from "@/components/project-management/controls/baseline-frame";
import { INVALID_CONTROL, SettingsFieldError } from "@/components/project-management/settings-form-kit";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  SUPPLY_EARNING_STAGES,
  SUPPLY_EARNING_STAGE_LABELS,
  earningRuleTotal,
  type SupplyEarningStage,
} from "@/lib/project-control-settings";
import { earnedByThen, readShares, sharesProblems, totalNote, type SharesForm } from "@/lib/project-control-settings-form";
import { cn } from "@/lib/utils";

/** Which record a stage is read from, and what becomes of its share for an item that skips it. */
const STAGE_HELP: Record<SupplyEarningStage, string> = {
  po: "The quantity on purchase orders that are issued or received.",
  drawing:
    "Earned once the item’s drawings are approved in the drawing list. For an item that needs no drawing, this share is spread over the other stages.",
  mc: "The quantity approved for manufacturing.",
  manufacturing:
    "No register records the work in the factory. It counts as made once it has been inspected, dispatched, received or accepted.",
  inspection:
    "The quantity accepted at inspection. For an item bought without inspection, this share is spread over the other stages.",
  mdcc: "The quantity the client has cleared for dispatch. For an item bought without inspection, this share is spread over the other stages.",
  di: "The quantity that has been dispatched.",
  grn: "The quantity accepted at site.",
  mvac: "The quantity the client has signed for.",
};

/** A name, a box for its number, and a word or a figure after it — one line of a list of numbers. */
export function NumberRow({
  id,
  label,
  help,
  value,
  onChange,
  after,
  error,
  isInvalid = Boolean(error),
  disabled,
}: {
  id: string;
  label: string;
  help?: string;
  value: string;
  onChange: (value: string) => void;
  after: ReactNode;
  error?: string;
  /** Marks the box where the message is said once, for the whole list. */
  isInvalid?: boolean;
  disabled: boolean;
}) {
  return (
    <li className="min-w-0 border-b border-border/50 py-1.5">
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
          <Label htmlFor={id} className="min-w-0 text-sm font-medium leading-snug">
            {label}
          </Label>
          {help ? <Tip about={label}>{help}</Tip> : null}
        </span>
        <Input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          maxLength={6}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          aria-invalid={isInvalid || undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className={cn("w-20 shrink-0 text-right tabular-nums", isInvalid && INVALID_CONTROL)}
        />
        {after}
      </div>
      {error ? (
        <div className="mt-1 flex justify-end">
          <SettingsFieldError id={`${id}-error`}>{error}</SettingsFieldError>
        </div>
      ) : null}
    </li>
  );
}

export function SharesList({
  id,
  shares,
  onChange,
  disabled = false,
}: {
  /** What every id in the list starts with: the box of a stage is `{id}-{stage}`, the total `{id}-total`. */
  id: string;
  shares: SharesForm;
  onChange: (shares: SharesForm) => void;
  disabled?: boolean;
}) {
  const rule = readShares(shares);
  const earned = earnedByThen(rule);
  const problems = sharesProblems(rule);
  const total = earningRuleTotal(rule);
  return (
    <div className="min-w-0">
      <div
        className="flex items-end gap-3 border-b border-border/60 pb-1.5 text-[11.5px] font-semibold leading-tight text-muted-foreground"
        aria-hidden="true"
      >
        <span className="min-w-0 flex-1">Stage</span>
        <span className="w-20 shrink-0 text-right">Share (%)</span>
        <span className="w-16 shrink-0 text-right">Earned by then (%)</span>
      </div>
      <ol>
        {SUPPLY_EARNING_STAGES.map((stage) => (
          <NumberRow
            key={stage}
            id={`${id}-${stage}`}
            label={SUPPLY_EARNING_STAGE_LABELS[stage]}
            help={STAGE_HELP[stage]}
            value={shares[stage]}
            onChange={(share) => onChange({ ...shares, [stage]: share })}
            error={problems[stage]}
            disabled={disabled}
            after={
              <span className="w-16 shrink-0 text-right text-sm tabular-nums text-muted-foreground">
                <span className="sr-only">Earned by then: </span>
                {earned[stage].toLocaleString("en-IN")}
              </span>
            }
          />
        ))}
      </ol>
      <div
        id={`${id}-total`}
        tabIndex={-1}
        className="mt-1 flex flex-wrap items-center justify-between gap-x-3 rounded-lg py-1.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span>Total</span>
        <span
          role="status"
          className={cn(
            "inline-flex items-center gap-1.5 tabular-nums",
            total === 100 ? "text-emerald-700" : "text-rose-700",
          )}
        >
          {total === 100 ? <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
          {total.toLocaleString("en-IN")}%{total === 100 ? "" : `: ${totalNote(total)}`}
        </span>
      </div>
    </div>
  );
}
