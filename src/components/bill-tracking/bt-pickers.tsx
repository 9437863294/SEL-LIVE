'use client';

/**
 * Pickers for the long lists of the module — projects, people, invoices, weeks — searched by typing.
 * They look like the app's dropdown (`SelectTrigger`) and sit in the same fields.
 */

import { useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

import { useAuth } from '@/components/auth/AuthProvider';
import { hrPersonParts } from '@/components/hr/hr-ui';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { addDays, isoWeekOf, isoWeekRange } from '@/lib/bill-tracking/calculations';
import { cn } from '@/lib/utils';

import { useLookups } from './bt-client';

export interface PickOption {
  value: string;
  label: string;
  /** Beside or under the name: a code, a date, an amount. Searched too. */
  detail?: string;
  /** Words that find it without being shown. */
  keywords?: string[];
}

/**
 * A dropdown that is searched. `emptyLabel` is a first choice that clears it ("Unassigned", "All
 * projects"); left out, one must be chosen. `prefix` names the control inside it, for a filter bar.
 */
export function SearchSelect({
  id,
  value,
  onChange,
  options,
  placeholder = 'Choose',
  emptyLabel,
  searchPlaceholder = 'Type to search…',
  noMatch = 'Nothing matches.',
  disabled,
  className,
  prefix,
  'aria-label': ariaLabel,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly PickOption[];
  placeholder?: string;
  emptyLabel?: string;
  searchPlaceholder?: string;
  noMatch?: string;
  disabled?: boolean;
  className?: string;
  prefix?: string;
  'aria-label'?: string;
}) {
  const [open, setOpen] = useState(false);
  const chosen = options.find((option) => option.value === value);
  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
  };
  const row = (option: PickOption, on: boolean, onSelect: () => void) => (
    <CommandItem key={option.value || '__none__'} value={`${option.label} ${option.value}`} keywords={[option.detail ?? '', ...(option.keywords ?? [])].filter(Boolean)} onSelect={onSelect} className="flex items-start gap-2 py-2">
      <Check className={cn('mt-0.5 h-4 w-4 shrink-0 text-emerald-600', !on && 'invisible')} aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block break-words leading-snug">{option.label}</span>
        {option.detail ? <span className="block text-xs text-muted-foreground">{option.detail}</span> : null}
      </span>
    </CommandItem>
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          title={chosen?.label}
          className={cn(
            'flex h-[var(--control-h,2.5rem)] w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-background px-3 py-2 text-left text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
            className,
          )}
        >
          <span className="min-w-0 flex-1 truncate">
            {prefix ? <span className="text-muted-foreground">{prefix}: </span> : null}
            {chosen ? <span className={prefix ? 'font-medium' : undefined}>{chosen.label}</span> : <span className={prefix ? 'font-medium' : 'text-muted-foreground'}>{value ? 'No longer in the list' : (emptyLabel ?? placeholder)}</span>}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      {/* Opened from a dialog or drawer the list sits outside it, where Radix holds back wheel and touch
          scrolling: kept from reaching that handler, the list scrolls. */}
      <PopoverContent align="start" className="w-[--radix-popover-trigger-width] min-w-[min(20rem,calc(100vw-2rem))] p-0" onWheel={(event) => event.stopPropagation()} onTouchMove={(event) => event.stopPropagation()}>
        <Command>
          <CommandInput placeholder={searchPlaceholder} />
          <CommandList className="max-h-72">
            <CommandEmpty>{noMatch}</CommandEmpty>
            <CommandGroup>
              {emptyLabel ? row({ value: '', label: emptyLabel }, !value, () => pick('')) : null}
              {options.map((option) => row(option, option.value === value, () => pick(option.value)))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** The projects of the module as options, found by name, site code, place or client. */
export function useProjectOptions({ active = false, keep }: { active?: boolean; keep?: string } = {}): PickOption[] {
  const { projects } = useLookups();
  return projects
    .filter((project) => !active || project.status !== 'Inactive' || project.id === keep)
    .map((project) => ({ value: project.id, label: project.name, detail: project.code, keywords: [project.location ?? '', project.clientName ?? ''] }));
}

/** People as the app names them everywhere: "E1597 · A. Sridhar Patro · Site Engineer". */
export function usePersonOptions(): PickOption[] {
  const { users } = useLookups();
  const directory = new Map(useAuth().users.map((user) => [user.id, user]));
  return users.map((user) => {
    const { code, name, detail } = hrPersonParts(directory.get(user.id) ?? user);
    return { value: user.id, label: [code, name, detail].filter(Boolean).join(' · '), keywords: [user.email ?? ''] };
  });
}

export function PersonSelect({ emptyLabel = 'Unassigned', ...props }: Omit<Parameters<typeof SearchSelect>[0], 'options'>) {
  return <SearchSelect {...props} emptyLabel={emptyLabel} options={usePersonOptions()} searchPlaceholder="Code, name or designation" noMatch="Nobody matches." />;
}

const dayMonth = (key: string, withYear = false) => {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
};

/** "W41 · 05 Oct – 11 Oct 2026" for the week kept as 2026-W41. */
export function weekLabel(week: string): string {
  const range = isoWeekRange(week);
  return range ? `${week.slice(5)} · ${dayMonth(range.from)} – ${dayMonth(range.to, true)}` : week;
}

/** A week chosen by its dates instead of typed as 2026-W41: from two months back to a year ahead. */
export function WeekSelect({ value, ...props }: Omit<Parameters<typeof SearchSelect>[0], 'options'>) {
  const { today } = useLookups();
  const weeks = Array.from({ length: 62 }, (_, index) => isoWeekOf(addDays(today, 7 * (index - 9))));
  if (value && !weeks.includes(value)) weeks.unshift(value);
  return <SearchSelect {...props} value={value} options={weeks.map((week) => ({ value: week, label: weekLabel(week), keywords: [week] }))} searchPlaceholder="Week number or month" />;
}
