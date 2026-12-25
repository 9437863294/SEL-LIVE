'use client';

import { useMemo, useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { User } from '@/lib/types';
import { personSearchText } from '@/lib/people-directory';
import { cn } from '@/lib/utils';
import { personLine } from './master-utils';

/** Enough to scan; typing narrows the rest. */
const SHOWN = 60;

/**
 * One person from the users list, searchable by code, name or designation. Offers active users only,
 * but still names whoever is chosen now, so an owner who has left does not read as "nobody".
 */
export function PersonPicker({
  id,
  label,
  value,
  onChange,
  users,
  noneLabel,
  placeholder = 'Select a person',
  invalid = false,
  describedBy,
  className,
}: {
  id?: string;
  /** Accessible name: the field's label. */
  label: string;
  value?: string;
  onChange: (userId: string) => void;
  users: User[];
  /** Offers an empty choice under this name ("Unassigned", "All owners"). */
  noneLabel?: string;
  placeholder?: string;
  invalid?: boolean;
  describedBy?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const people = useMemo(
    () =>
      users
        .filter((user) => user.status === 'Active')
        .map((user) => ({ user, text: personSearchText(user), line: personLine(user) }))
        .sort((a, b) => (a.user.name || '').localeCompare(b.user.name || '')),
    [users],
  );
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = words.length ? people.filter((person) => words.every((word) => person.text.includes(word))) : people;
  const chosen = value ? users.find((user) => user.id === value) : undefined;
  const text = chosen ? personLine(chosen) : value ? 'Unknown person' : (noneLabel ?? placeholder);

  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) setSearch('');
  };
  const choose = (userId: string) => {
    onChange(userId);
    changeOpen(false);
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
          className={cn('w-full min-w-0 justify-between gap-2 px-3 text-left font-normal', invalid && 'border-destructive', className)}
        >
          <span className={cn('truncate', !chosen && 'text-muted-foreground')} title={text}>{text}</span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[--radix-popover-trigger-width] min-w-[18rem] max-w-[calc(100vw-1.5rem)] p-0">
        <Command shouldFilter={false} label={label}>
          <CommandInput placeholder="Search by name, code or designation" value={search} onValueChange={setSearch} />
          <CommandList className="max-h-72">
            {!matches.length && <p className="px-3 py-3 text-sm text-muted-foreground" role="status">Nobody matches.</p>}
            <CommandGroup>
              {noneLabel && !words.length && (
                <CommandItem value="__none__" onSelect={() => choose('')} className="gap-2">
                  <Check className={cn('h-4 w-4 shrink-0', value ? 'opacity-0' : 'opacity-100')} aria-hidden="true" />
                  {noneLabel}
                </CommandItem>
              )}
              {matches.slice(0, SHOWN).map(({ user, line }) => (
                <CommandItem key={user.id} value={user.id} onSelect={() => choose(user.id)} className="gap-2">
                  <Check className={cn('h-4 w-4 shrink-0', user.id === value ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                  <span className="min-w-0 break-words">{line}</span>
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
