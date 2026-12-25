'use client';

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { Department } from '@/lib/types';
import { cn } from '@/lib/utils';

const NONE = '__none__';

interface Common {
  id?: string;
  /** Accessible name where no visible label points at `id`. */
  label?: string;
  /** What choosing nothing means here. */
  noneLabel: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  className?: string;
}

function OptionalSelect({ value, options, onChange, id, label, noneLabel, disabled = false, invalid = false, describedBy, className }: Common & { value: string; options: ReadonlyArray<{ value: string; label: string }>; onChange: (value: string) => void }) {
  return (
    // Inside a form, Radix can report a blank while its options change; only a real choice counts.
    <Select value={value || NONE} disabled={disabled} onValueChange={(next) => next && onChange(next === NONE ? '' : next)}>
      <SelectTrigger id={id} aria-label={label} aria-invalid={invalid || undefined} aria-describedby={describedBy} className={cn('min-w-0 text-left [&>span]:truncate', invalid && 'border-destructive', className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{noneLabel}</SelectItem>
        {options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

/**
 * One name out of a list, or none. A stored name the list no longer holds is still shown, and says
 * so: dropping it would silently change the record on the next save.
 */
export function NameSelect({ value, names, ...props }: Common & { value: string | undefined; names: readonly string[]; onChange: (name: string) => void }) {
  const options = names.map((name) => ({ value: name, label: name }));
  if (value && !names.includes(value)) options.unshift({ value, label: names.length ? `${value} (not in Expenses now)` : value });
  return <OptionalSelect {...props} value={value || ''} options={options} />;
}

/** A department in use, by id. One switched off since stays readable where it is already chosen. */
export function DepartmentSelect({ value, departments, ...props }: Common & { value: string | undefined; departments: readonly Department[]; onChange: (departmentId: string) => void }) {
  const options = departments
    .filter((item) => item.status !== 'Inactive' || item.id === value)
    .map((item) => ({ value: item.id, label: item.name }))
    .sort((a, b) => a.label.localeCompare(b.label));
  if (value && !departments.some((item) => item.id === value)) options.unshift({ value, label: departments.length ? 'A department that is gone' : 'Loading…' });
  return <OptionalSelect {...props} value={value || ''} options={options} />;
}
