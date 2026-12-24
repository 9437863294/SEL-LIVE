"use client";

/**
 * One field of a record's form: its label, the control its type calls for, and beneath it what is
 * wrong or worth a second look. Which fields a form has, and which must be filled in, comes from the
 * register and its settings (`record-form-dialog.tsx`).
 */

import type { ReactNode } from "react";
import { AlertCircle } from "lucide-react";
import { RiskBandChip, Segmented } from "@/components/project-management/controls/controls-ui";
import { PersonPicker } from "@/components/project-management/controls/person-picker";
import { InfoTip } from "@/components/shared/info-tip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatINR, formatINRCompact } from "@/lib/bill-tracking/money";
import type { ControlField, ControlValue } from "@/lib/project-management-controls";
import { IMPACT_WORDS, NOT_SET, PROBABILITY_WORDS, dayAfter } from "@/lib/project-management-controls-register";
import { cn } from "@/lib/utils";

/** What the form focuses when a field needs attention. */
export const controlFieldId = (key: string): string => `control-field-${key}`;

/** A 36px target that takes no more room beside the label than the icon does. */
const TIP = "hr-inline-action -m-2.5 h-9 w-9";
const INVALID = "border-rose-500 focus-visible:ring-rose-500";

/** The words for each step of a 1-to-5 rating. */
const RATING_WORDS: Readonly<Record<string, readonly string[]>> = { probability: PROBABILITY_WORDS, impact: IMPACT_WORDS };
const RATINGS = ["1", "2", "3", "4", "5"].map((value) => ({ value, label: value }));

/** Dates one tap away, for a field that is still empty. */
const DUE_DATES = [
  { label: "In 1 week", days: 7 },
  { label: "2 weeks", days: 14 },
  { label: "1 month", days: 30 },
];
const QUICK_DATES: Readonly<Record<string, ReadonlyArray<{ label: string; days: number }>>> = {
  dueDate: DUE_DATES,
  actualDate: [{ label: "Today", days: 0 }],
};

/** Label, control, and one line beneath: the problem, or a note. */
export function FieldFrame({
  id,
  label,
  isGroup = false,
  required = false,
  help,
  error,
  note,
  className,
  children,
}: {
  id: string;
  label: string;
  /** The control is a group of buttons, which a `<label>` cannot point at. */
  isGroup?: boolean;
  required?: boolean;
  help?: ReactNode;
  error?: string;
  note?: ReactNode;
  className?: string;
  children: (names: { labelledBy: string; describedBy: string | undefined }) => ReactNode;
}) {
  const labelledBy = `${id}-label`;
  const messageId = `${id}-message`;
  const text = (
    <>
      {label}
      {required ? (
        <>
          <span className="text-rose-600" aria-hidden="true">
            {" *"}
          </span>
          <span className="sr-only"> (needed)</span>
        </>
      ) : null}
    </>
  );
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <div className="flex min-h-5 min-w-0 items-center gap-2.5">
        {isGroup ? (
          <span id={labelledBy} className="text-sm font-medium leading-tight">
            {text}
          </span>
        ) : (
          <Label id={labelledBy} htmlFor={id} className="leading-tight">
            {text}
          </Label>
        )}
        {help ? (
          <InfoTip label={`About ${label}`} className={TIP}>
            {help}
          </InfoTip>
        ) : null}
      </div>
      {children({ labelledBy, describedBy: error || note ? messageId : undefined })}
      {error ? (
        <p id={messageId} className="flex items-start gap-1.5 text-xs font-medium text-rose-700">
          <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0">{error}</span>
        </p>
      ) : note ? (
        <p id={messageId} className="text-xs font-medium text-muted-foreground">
          {note}
        </p>
      ) : null}
    </div>
  );
}

export interface RecordFieldProps {
  field: ControlField;
  required: boolean;
  value: string;
  /** The value as a number or text, for what is worked out from it. */
  parsed: ControlValue;
  ownerId: string | null;
  onChange: (value: string) => void;
  onPerson: (person: { name: string; ownerId: string | null }) => void;
  /** For a category field: the choices, any the record already carries included. */
  categories: readonly string[];
  /** For a text field: what other records say here. */
  suggestions?: readonly string[];
  today: string;
  error?: string;
  note?: string;
  disabled: boolean;
}

export function RecordField({
  field,
  required,
  value,
  parsed,
  ownerId,
  onChange,
  onPerson,
  categories,
  suggestions = [],
  today,
  error,
  note,
  disabled,
}: RecordFieldProps) {
  const id = controlFieldId(field.key);
  const invalid = Boolean(error);
  const isRating = field.type === "number" && field.max === 5;
  /** Few enough to show them all, and always one of them chosen in the end. */
  const isShort = field.type === "select" && Boolean(field.essential) && (field.options?.length ?? 0) <= 4;
  const isWide = field.type === "longtext" || field.key === "title";
  // The scale is on the buttons themselves.
  const label = isRating ? field.label.replace(/\s*\(.*\)$/, "") : field.label;

  const quickDates = QUICK_DATES[field.key] ?? [];

  const money = field.key === "costExposure" && typeof parsed === "number" && parsed > 0 ? parsed : null;
  const step = isRating && typeof parsed === "number" ? RATING_WORDS[field.key]?.[parsed - 1] : undefined;
  const live = money !== null ? `${formatINR(money)} · ${formatINRCompact(money)}` : step;

  return (
    <FieldFrame
      id={id}
      label={label}
      isGroup={isRating || isShort || field.type === "person"}
      required={required}
      help={field.help}
      error={error?.replace(field.label, label)}
      note={note ?? live}
      className={isWide ? "sm:col-span-2" : undefined}
    >
      {({ labelledBy, describedBy }) => {
        const names = {
          "aria-describedby": describedBy,
          "aria-invalid": invalid || undefined,
          "aria-required": required || undefined,
        };
        if (isRating || isShort) {
          return (
            <Segmented
              id={id}
              labelledBy={labelledBy}
              describedBy={describedBy}
              value={value}
              options={isRating ? RATINGS : (field.options ?? []).map((option) => ({ value: option, label: option }))}
              onChange={onChange}
              disabled={disabled}
              invalid={invalid}
              itemClassName={isRating ? "px-0 tabular-nums" : "px-2"}
            />
          );
        }
        if (field.type === "person") {
          return (
            <PersonPicker
              id={id}
              name={value}
              ownerId={ownerId}
              onChange={onPerson}
              labelledBy={labelledBy}
              describedBy={describedBy}
              clearable={!required}
              disabled={disabled}
              invalid={invalid}
            />
          );
        }
        if (field.type === "select" || field.type === "category") {
          const options = field.type === "category" ? categories : (field.options ?? []);
          return (
            <Select value={value} onValueChange={(next) => onChange(next === NOT_SET ? "" : next)} disabled={disabled}>
              <SelectTrigger id={id} {...names} className={cn("text-left", invalid && INVALID)}>
                <SelectValue placeholder="Choose" />
              </SelectTrigger>
              <SelectContent>
                {value && !required ? (
                  <SelectItem value={NOT_SET} className="min-h-10 text-muted-foreground sm:min-h-8">
                    Not decided
                  </SelectItem>
                ) : null}
                {options.map((option) => (
                  <SelectItem key={option} value={option} className="min-h-10 sm:min-h-8">
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          );
        }
        if (field.type === "longtext") {
          return (
            <Textarea
              id={id}
              {...names}
              value={value}
              onChange={(event) => onChange(event.target.value)}
              rows={3}
              maxLength={4000}
              disabled={disabled}
              className={cn("resize-y", invalid && INVALID)}
            />
          );
        }
        if (field.type === "date") {
          return (
            <>
              <Input
                id={id}
                {...names}
                type="date"
                value={value}
                onChange={(event) => onChange(event.target.value)}
                disabled={disabled}
                className={cn(invalid && INVALID)}
              />
              {quickDates.length && !value ? (
                <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Quick dates for ${field.label}`}>
                  {quickDates.map(({ label, days }) => (
                    <button
                      key={days}
                      type="button"
                      disabled={disabled}
                      onClick={() => onChange(dayAfter(today, days))}
                      className="hr-inline-action inline-flex min-h-9 items-center rounded-full border border-border/70 bg-card px-3 text-xs font-semibold text-muted-foreground transition-colors hover:border-violet-300 hover:text-violet-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : null}
            </>
          );
        }
        const isNumber = field.type === "number";
        return (
          <>
            <Input
              id={id}
              {...names}
              value={value}
              onChange={(event) => onChange(event.target.value)}
              inputMode={isNumber ? "decimal" : undefined}
              enterKeyHint="next"
              autoComplete="off"
              maxLength={isNumber ? 20 : 200}
              list={suggestions.length ? `${id}-list` : undefined}
              disabled={disabled}
              className={cn(isNumber && "tabular-nums", invalid && INVALID)}
            />
            {suggestions.length ? (
              <datalist id={`${id}-list`}>
                {suggestions.map((suggestion) => (
                  <option key={suggestion} value={suggestion} />
                ))}
              </datalist>
            ) : null}
          </>
        );
      }}
    </FieldFrame>
  );
}

/** Probability times impact as it is being chosen, so the band is known before the risk is saved. */
export function RiskScoreLine({ probability, impact }: { probability: ControlValue; impact: ControlValue }) {
  const isScored = typeof probability === "number" && typeof impact === "number";
  return (
    <div
      role="status"
      className="flex min-h-10 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl border border-border/60 bg-muted/40 px-3 py-2 text-[13px] sm:col-span-2"
    >
      <span className="font-semibold">Risk level</span>
      {isScored ? (
        <>
          <RiskBandChip score={probability * impact} />
          <span className="tabular-nums text-muted-foreground">
            {probability} × {impact} = {probability * impact}
          </span>
        </>
      ) : (
        <span className="text-muted-foreground">Choose the probability and the impact</span>
      )}
    </div>
  );
}
