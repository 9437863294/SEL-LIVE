"use client";

/**
 * A project's own fields (Settings › Tower fields, and each activity's progress fields): one input
 * per field type, a labelled grid of them for a form, and a read-only list for a tower's page.
 *
 * While a form is open, number and date values are kept as the text typed; `cleanCustomFieldValues`
 * turns them into stored values on save, and `validateCustomFieldValues` reports what cannot be read.
 */

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  formatCustomFieldValue,
  type TowerCustomFieldDef,
  type TowerCustomFieldValue,
  type TowerCustomFieldValues,
} from "@/lib/project-management-tower-progress";

/** Radix Select cannot hold an empty value, so "no choice" travels as this. */
const NO_CHOICE = "__none__";

export function CustomFieldInput({
  field,
  value,
  onChange,
  id,
  invalid,
  disabled,
  compact = false,
}: {
  field: TowerCustomFieldDef;
  value: TowerCustomFieldValue | undefined;
  onChange: (value: TowerCustomFieldValue | undefined) => void;
  id?: string;
  invalid?: boolean;
  disabled?: boolean;
  /** One-line inputs (a long-text field becomes a text box) — for a row of a grid. */
  compact?: boolean;
}) {
  const invalidClass = invalid ? "border-destructive focus-visible:ring-destructive" : undefined;
  const text = value === undefined || typeof value === "boolean" ? "" : String(value);

  switch (field.type) {
    case "checkbox":
      return (
        <div className="flex h-10 items-center gap-2">
          <Switch
            id={id}
            checked={value === true}
            onCheckedChange={(checked) => onChange(checked)}
            disabled={disabled}
            aria-label={field.label}
          />
          <span className="text-sm text-muted-foreground">{value === true ? "Yes" : "No"}</span>
        </div>
      );
    case "select":
      return (
        <Select
          value={text || NO_CHOICE}
          onValueChange={(next) => onChange(next === NO_CHOICE ? undefined : next)}
          disabled={disabled}
        >
          <SelectTrigger id={id} aria-label={field.label} className={cn("text-left", invalidClass)}>
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_CHOICE}>
              <span className="text-muted-foreground">—</span>
            </SelectItem>
            {field.options.map((option) => (
              <SelectItem key={option} value={option}>
                <span className="block truncate">{option}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    case "textarea":
      if (!compact) {
        return (
          <Textarea
            id={id}
            value={text}
            onChange={(event) => onChange(event.target.value)}
            disabled={disabled}
            rows={3}
            maxLength={2000}
            aria-invalid={invalid || undefined}
            className={invalidClass}
          />
        );
      }
      break;
    case "number":
      return (
        <div className="relative">
          <Input
            id={id}
            inputMode="decimal"
            value={text}
            onChange={(event) => onChange(event.target.value)}
            disabled={disabled}
            aria-invalid={invalid || undefined}
            className={cn(field.unit && "pr-12", invalidClass)}
          />
          {field.unit ? (
            <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
              {field.unit}
            </span>
          ) : null}
        </div>
      );
    case "date":
      return (
        <Input
          id={id}
          type="date"
          value={text}
          onChange={(event) => onChange(event.target.value || undefined)}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          className={invalidClass}
        />
      );
    default:
      break;
  }
  return (
    <Input
      id={id}
      value={text}
      onChange={(event) => onChange(event.target.value)}
      disabled={disabled}
      maxLength={field.type === "textarea" ? 2000 : 300}
      aria-invalid={invalid || undefined}
      className={invalidClass}
    />
  );
}

/** A labelled grid of a project's fields, for a form. `errors` is keyed by field id. */
export function CustomFieldsSection({
  fields,
  values,
  onChange,
  errors = {},
  disabled,
  idPrefix,
  className,
}: {
  fields: readonly TowerCustomFieldDef[];
  values: TowerCustomFieldValues;
  onChange: (values: TowerCustomFieldValues) => void;
  errors?: Record<string, string | undefined>;
  disabled?: boolean;
  /** Keeps input ids unique when two of these are on one page. */
  idPrefix: string;
  className?: string;
}) {
  const shown = fields.filter((field) => field.enabled);
  if (!shown.length) return null;
  return (
    <div className={cn("grid grid-cols-1 gap-3 sm:grid-cols-2", className)}>
      {shown.map((field) => {
        const id = `${idPrefix}-${field.id}`;
        const error = errors[field.id];
        return (
          <div key={field.id} className={cn("min-w-0 space-y-1.5", field.type === "textarea" && "sm:col-span-2")}>
            <Label htmlFor={id}>
              {field.label}
              {field.required && field.type !== "checkbox" ? <span className="text-destructive"> *</span> : null}
            </Label>
            <CustomFieldInput
              field={field}
              id={id}
              value={values[field.id]}
              invalid={Boolean(error)}
              disabled={disabled}
              onChange={(next) => {
                const updated = { ...values };
                if (next === undefined) delete updated[field.id];
                else updated[field.id] = next;
                onChange(updated);
              }}
            />
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </div>
        );
      })}
    </div>
  );
}

/** A read-only list of a record's field values; fields with nothing recorded show a dash. */
export function CustomFieldsDisplay({
  fields,
  values,
  className,
}: {
  fields: readonly TowerCustomFieldDef[];
  values: TowerCustomFieldValues | undefined;
  className?: string;
}) {
  const shown = fields.filter((field) => field.enabled);
  if (!shown.length) return null;
  return (
    <dl className={cn("grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2", className)}>
      {shown.map((field) => (
        <div key={field.id} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{field.label}</dt>
          <dd className="break-words font-medium">{formatCustomFieldValue(field, values?.[field.id]) || "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
