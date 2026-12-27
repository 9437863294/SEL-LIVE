'use client';

/**
 * One person out of the directory, found by typing. A row reads "E1597 · A. Sridhar Patro · Site
 * Engineer": names repeat, and the code is what tells two people apart.
 */

import { useMemo, useState } from 'react';
import { Check, ChevronsUpDown, UserRound } from 'lucide-react';

import { hrPersonParts } from '@/components/hr/hr-ui';
import { Button } from '@/components/ui/button';
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { personSearchText } from '@/lib/people-directory';
import { cn } from '@/lib/utils';
import type { DirectoryEntry } from '@/lib/windows-agent-service';

/** Enough to scan; typing narrows the rest. */
const SHOWN = 50;

/** "E1597 · A. Sridhar Patro · Site Engineer" as text. */
export function personLine(person: DirectoryEntry): string {
  const { code, name, detail } = hrPersonParts(person);
  return [code, name, detail].filter(Boolean).join(' · ');
}

export function PersonSelect({
  people,
  value,
  onChange,
  placeholder = 'Choose a person',
  id,
  disabled = false,
}: {
  people: DirectoryEntry[];
  /** A person's id, or `''` for nobody. */
  value: string;
  onChange: (id: string) => void;
  placeholder?: string;
  /** For the field's `<Label htmlFor>`. */
  id?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  const searchable = useMemo(() => people.map((person) => ({ person, text: `${personLine(person)} ${personSearchText(person)}`.toLowerCase() })), [people]);
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = words.length ? searchable.filter(({ text }) => words.every((word) => text.includes(word))) : searchable;
  const chosen = value ? people.find((person) => person.id === value) : undefined;
  // Somebody who has left is no longer in the directory; the field still says it holds a person.
  const label = chosen ? personLine(chosen) : value ? 'A person no longer in the directory' : placeholder;

  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) setSearch('');
  };

  return (
    // Modal, so the list scrolls inside a dialog: the dialog's own scroll lock swallows the wheel otherwise.
    <Popover modal open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} disabled={disabled} className="w-full min-w-0 justify-between gap-2 px-3 text-left font-normal">
          <span className={cn('flex min-w-0 items-center gap-2', !value && 'text-muted-foreground')}>
            <UserRound className="h-4 w-4 shrink-0 opacity-60" aria-hidden />
            <span className="truncate" title={value ? label : undefined}>
              {label}
            </span>
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[--radix-popover-trigger-width] min-w-[17rem] max-w-[calc(100vw-1.5rem)] p-0">
        {/* Filtered above, not by cmdk, so every word typed may match a different part of the row. */}
        <Command shouldFilter={false} label="People">
          <CommandInput placeholder="Search by name, code or designation" value={search} onValueChange={setSearch} />
          <CommandList className="max-h-[min(20rem,45dvh)]">
            {matches.length === 0 ? (
              <p className="px-3 py-4 text-center text-sm text-muted-foreground" role="status">
                {people.length ? 'Nobody matches that.' : 'There is nobody to choose from.'}
              </p>
            ) : null}
            <CommandGroup>
              {matches.slice(0, SHOWN).map(({ person }) => {
                const { code, name, detail } = hrPersonParts(person);
                return (
                  <CommandItem
                    key={person.id}
                    value={person.id}
                    className="min-h-11 gap-2 sm:min-h-9"
                    onSelect={() => {
                      onChange(person.id);
                      changeOpen(false);
                    }}
                  >
                    <Check className={cn('h-4 w-4 shrink-0', person.id === value ? 'opacity-100' : 'opacity-0')} aria-hidden />
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {code ? <span className="tabular-nums text-muted-foreground">{code} · </span> : null}
                      <span className="font-medium">{name}</span>
                      {detail ? <span className="text-muted-foreground"> · {detail}</span> : null}
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
            {matches.length > SHOWN ? (
              <p className="border-t px-3 py-2 text-xs text-muted-foreground">{(matches.length - SHOWN).toLocaleString('en-IN')} more. Keep typing to narrow the list.</p>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
