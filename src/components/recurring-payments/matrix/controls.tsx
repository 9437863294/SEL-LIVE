'use client';

import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';

export const ALL = 'all';

export interface Choice {
  value: string;
  label: string;
}

/** Names as choices, sorted, without blanks and repeats. */
export const choicesOf = (names: Iterable<string | undefined>): Choice[] =>
  [...new Set([...names].map((name) => (name || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)).map((name) => ({ value: name, label: name }));

/** A filter: "All projects", then the choices. Without `allLabel` one of them is always picked. */
export function ChoiceSelect({
  id,
  label,
  value,
  onChange,
  choices,
  allLabel,
  className,
}: {
  id?: string;
  /** Accessible name; the control itself shows only its value. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  choices: readonly Choice[];
  allLabel?: string;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-label={label} className={cn('text-left [&>span]:truncate', className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {allLabel && <SelectItem value={ALL}>{allLabel}</SelectItem>}
        {choices.map((choice) => (
          <SelectItem key={choice.value} value={choice.value}>{choice.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function YearSelect({ value, onChange, years, label = 'Financial year', id, className }: { value: string; onChange: (year: string) => void; years: readonly string[]; label?: string; id?: string; className?: string }) {
  return <ChoiceSelect id={id} label={label} value={value} onChange={onChange} choices={years.map((year) => ({ value: year, label: `FY ${year}` }))} className={className} />;
}

/** Two or three ways to read the same table, side by side. */
export function ViewSwitch<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (value: T) => void; options: ReadonlyArray<{ value: T; label: string }> }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg border bg-muted p-0.5 print:hidden">
      {options.map((option) => (
        <Button
          key={option.value}
          type="button"
          size="sm"
          variant="ghost"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn('h-7 flex-1 px-2.5 text-xs', value === option.value ? 'bg-background font-semibold text-foreground shadow-sm' : 'text-muted-foreground')}
        >
          {option.label}
        </Button>
      ))}
    </div>
  );
}

/** Something the reader has to know to read the figures right. Never behind an (i). */
export function ReportNotice({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
      <p className="min-w-0 flex-1 basis-60">{children}</p>
      {action}
    </div>
  );
}

/**
 * Asks for A4 landscape while the report is open. The print dialog may override it, so the tables
 * also fit a portrait page: on paper their columns are shares of the width, never pixels.
 */
export function LandscapePrint() {
  return <style>{'@media print { @page { size: A4 landscape; margin: 10mm; } }'}</style>;
}
