'use client';

/** One choice from a long list (projects, departments, heads of account), found by typing. */

import { useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

/** Enough to scan; typing narrows the rest. */
const SHOWN = 60;

export interface SearchOption {
  value: string;
  label: string;
}

export function SearchSelect({ id, label, value, onChange, options, placeholder, disabled = false, invalid = false, describedBy }: {
  id: string;
  /** Accessible name: the field's label. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly SearchOption[];
  placeholder: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = words.length ? options.filter((option) => words.every((word) => option.label.toLowerCase().includes(word))) : options;
  // A value that is no longer in the list is still named, so nobody takes the field for empty.
  const text = value ? options.find((option) => option.value === value)?.label ?? `${value} (not in the list)` : placeholder;
  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) setSearch('');
  };

  return (
    // Modal, so the list scrolls inside a dialog: the dialog's own scroll lock swallows the wheel otherwise.
    <Popover modal open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={`${label}: ${text}`}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          disabled={disabled}
          className={cn('w-full min-w-0 justify-between gap-2 px-3 text-left font-normal', invalid && 'border-destructive')}
        >
          <span className={cn('truncate', !value && 'text-muted-foreground')} title={text}>{text}</span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[--radix-popover-trigger-width] min-w-[16rem] max-w-[calc(100vw-1.5rem)] p-0">
        <Command shouldFilter={false} label={label}>
          <CommandInput placeholder="Search" value={search} onValueChange={setSearch} />
          <CommandList className="max-h-72">
            {!matches.length && <p className="px-3 py-3 text-sm text-muted-foreground" role="status">{options.length ? 'Nothing matches.' : 'The list is empty.'}</p>}
            <CommandGroup>
              {matches.slice(0, SHOWN).map((option) => (
                <CommandItem
                  key={option.value}
                  value={option.value}
                  onSelect={() => {
                    onChange(option.value);
                    changeOpen(false);
                  }}
                  className="gap-2"
                >
                  <Check className={cn('h-4 w-4 shrink-0', option.value === value ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                  <span className="min-w-0 break-words">{option.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
            {matches.length > SHOWN && <p className="px-3 pb-3 text-xs text-muted-foreground">{matches.length - SHOWN} more. Type to narrow the list.</p>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
