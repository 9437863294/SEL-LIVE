'use client';

/** Choosing people for a rule or a step: a searchable picker, and a list of the ones chosen. */

import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronsUpDown, UserRound, X } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { personOptionLabel } from '@/lib/people-directory';
import type { User } from '@/lib/types';
import { cn } from '@/lib/utils';

/** Enough to scan; typing narrows the rest. */
const SHOWN = 60;

/** `E1597 · A. Sridhar Patro · Site Engineer`, as people are named across the app. */
export const personLine = (person: User) =>
  [person.employeeNo, personOptionLabel(person, undefined, { separator: ' · ' })].filter(Boolean).join(' · ');

/** Everyone with a login, and how to name one of them by id. */
export function useStaff() {
  const { users } = useAuth();
  return useMemo(() => {
    const byId = new Map(users.map((person) => [person.id, person]));
    return {
      /** The list arrives after the page does; nobody is called missing before it has. */
      ready: users.length > 0,
      active: users.filter((person) => person.status !== 'Inactive').sort((a, b) => (a.name || '').localeCompare(b.name || '')),
      nameOf: (id: string) => byId.get(id)?.name || (users.length ? 'Unknown person' : '…'),
      lineOf: (id: string) => {
        const person = byId.get(id);
        return person ? personLine(person) : users.length ? 'Unknown person' : '…';
      },
      /** Left, or never had a login: work given to them waits for somebody who cannot open it. */
      isGone: (id: string) => users.length > 0 && (!byId.has(id) || byId.get(id)?.status === 'Inactive'),
    };
  }, [users]);
}

export function PersonSelect({
  id,
  value,
  onChange,
  exclude = [],
  placeholder = 'Choose a person',
  clearable = false,
  disabled = false,
  label,
}: {
  id?: string;
  value: string;
  onChange: (userId: string) => void;
  /** People already chosen elsewhere in the same list. */
  exclude?: readonly string[];
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  /** Accessible name where no visible label points at `id`. */
  label?: string;
}) {
  const staff = useStaff();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = staff.active.filter((person) => {
    if (exclude.includes(person.id) && person.id !== value) return false;
    const text = `${personLine(person)} ${person.email || ''}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const choose = (userId: string) => {
    onChange(userId);
    setOpen(false);
    setSearch('');
  };
  return (
    // Modal, so the list scrolls inside a dialog, whose own scroll lock swallows the wheel otherwise.
    <Popover modal open={open} onOpenChange={(next) => { setOpen(next); if (!next) setSearch(''); }}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={label ? `${label}: ${value ? staff.lineOf(value) : placeholder}` : undefined}
          disabled={disabled}
          className="w-full min-w-0 justify-between gap-2 px-3 text-left font-normal"
        >
          <span className={cn('flex min-w-0 items-center gap-2', !value && 'text-muted-foreground')}>
            <UserRound className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
            <span className="truncate" title={value ? staff.lineOf(value) : undefined}>{value ? staff.lineOf(value) : placeholder}</span>
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[--radix-popover-trigger-width] min-w-[17rem] max-w-[calc(100vw-1.5rem)] p-0">
        <Command shouldFilter={false} label="People">
          <CommandInput placeholder="Search by code, name or designation" value={search} onValueChange={setSearch} />
          <CommandList className="max-h-[min(20rem,45dvh)]">
            <CommandGroup>
              {clearable && value && !words.length && (
                <CommandItem value="__nobody__" className="min-h-10 gap-2" onSelect={() => choose('')}>
                  <X className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /> Nobody
                </CommandItem>
              )}
              {matches.slice(0, SHOWN).map((person) => (
                <CommandItem key={person.id} value={person.id} className="min-h-10 gap-2" onSelect={() => choose(person.id)}>
                  <Check className={cn('h-4 w-4 shrink-0', person.id === value ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                  <span className="min-w-0 break-words">{personLine(person)}</span>
                </CommandItem>
              ))}
            </CommandGroup>
            {!matches.length && (
              <p className="px-3 py-3 text-sm text-muted-foreground" role="status">{staff.ready ? 'Nobody matches.' : 'Loading the staff list…'}</p>
            )}
            {matches.length > SHOWN && (
              <p className="border-t px-3 py-2 text-xs text-muted-foreground">{matches.length - SHOWN} more. Keep typing to narrow the list.</p>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** The people chosen so far, numbered and movable when their order matters, with a picker to add one. */
export function PeopleList({
  id,
  value,
  onChange,
  ordered = false,
  disabled = false,
  label,
  empty,
}: {
  id?: string;
  value: readonly string[];
  onChange: (userIds: string[]) => void;
  /** They act one after another, in this order. */
  ordered?: boolean;
  disabled?: boolean;
  label: string;
  empty: string;
}) {
  const staff = useStaff();
  const move = (index: number, by: number) => {
    const next = [...value];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    onChange(next);
  };
  return (
    <div className="space-y-2">
      {value.length ? (
        <ol className="divide-y rounded-lg border" aria-label={label}>
          {value.map((userId, index) => (
            <li key={userId} className="flex min-w-0 items-center gap-2 px-3 py-1.5 text-sm">
              {ordered && <span className="w-5 shrink-0 text-xs font-semibold tabular-nums text-muted-foreground">{index + 1}</span>}
              <span className="min-w-0 flex-1 truncate" title={staff.lineOf(userId)}>{staff.lineOf(userId)}</span>
              {staff.isGone(userId) && <StatusBadge tone="danger">Not active</StatusBadge>}
              {!disabled && (
                <span className="flex shrink-0 items-center">
                  {ordered && (
                    <>
                      <Button type="button" variant="ghost" size="icon" className="h-8 w-8" disabled={index === 0} onClick={() => move(index, -1)} aria-label={`Move ${staff.nameOf(userId)} up`}>
                        <ArrowUp className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <Button type="button" variant="ghost" size="icon" className="h-8 w-8" disabled={index === value.length - 1} onClick={() => move(index, 1)} aria-label={`Move ${staff.nameOf(userId)} down`}>
                        <ArrowDown className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </>
                  )}
                  <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => onChange(value.filter((item) => item !== userId))} aria-label={`Remove ${staff.nameOf(userId)}`}>
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="rounded-lg border border-dashed px-3 py-2.5 text-sm text-muted-foreground">{empty}</p>
      )}
      {!disabled && (
        <PersonSelect id={id} value="" exclude={value} placeholder={value.length ? 'Add another person' : 'Add a person'} label={label} onChange={(userId) => userId && onChange([...value, userId])} />
      )}
    </div>
  );
}
