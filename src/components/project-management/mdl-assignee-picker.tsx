"use client";

/**
 * Who a drawing is assigned to, found by typing any part of the name, code, title or department.
 * People read as `code · name · designation`, as everywhere else in the app.
 */

import { useId, useMemo, useState } from "react";
import { Check, ChevronsUpDown, UserRound, X } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { personSearchText, resolveDesignation, type PersonLike } from "@/lib/people-directory";
import { cn } from "@/lib/utils";

export interface Assignee {
  id: string;
  name: string;
}

/** "E1597 · Asha Rao · Site Engineer", with whatever is not known left out. */
export function personLine(person: PersonLike): string {
  const { employeeCode, designation } = resolveDesignation(person);
  return [employeeCode, person.name || person.email || "Unnamed user", designation].filter(Boolean).join(" · ");
}

/** Enough to scan; typing narrows the rest. */
const SHOWN = 50;
const ITEM = "min-h-11 gap-2 sm:min-h-9";

export function MdlAssigneePicker({
  id,
  value,
  storedName,
  onChange,
  labelledBy,
  describedBy,
  disabled = false,
  nobodyLabel = "Unassigned",
}: {
  id: string;
  /** A user id; "" for nobody. */
  value: string;
  /** The name kept with the drawing, for somebody who has since left. */
  storedName?: string;
  onChange: (assignee: Assignee | null) => void;
  labelledBy: string;
  describedBy?: string;
  disabled?: boolean;
  nobodyLabel?: string;
}) {
  const valueId = useId();
  const { user, users } = useAuth();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  const people = useMemo(
    () =>
      users
        .filter((person) => person.status === "Active")
        .map((person) => ({ id: person.id, name: person.name, line: personLine(person), search: personSearchText(person) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [users],
  );
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = words.length ? people.filter((person) => words.every((word) => person.search.includes(word))) : people;
  const me = user && !words.length ? people.find((person) => person.id === user.id) : undefined;

  const chosen = value ? users.find((person) => person.id === value) : undefined;
  const shown = !value
    ? nobodyLabel
    : chosen
      ? `${personLine(chosen)}${chosen.status === "Active" ? "" : " (inactive)"}`
      : `${storedName || "Somebody no longer listed"} (inactive)`;

  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) setSearch("");
  };
  const choose = (assignee: Assignee | null) => {
    onChange(assignee);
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
          aria-labelledby={`${labelledBy} ${valueId}`}
          aria-describedby={describedBy}
          disabled={disabled}
          className="w-full min-w-0 justify-between gap-2 px-3 text-left font-normal"
        >
          <span id={valueId} className={cn("min-w-0 truncate", !value && "text-muted-foreground")} title={value ? shown : undefined}>
            {shown}
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[--radix-popover-trigger-width] min-w-[17rem] max-w-[calc(100vw-1.5rem)] p-0">
        <Command shouldFilter={false} label="People">
          <CommandInput placeholder="Search name, code or designation" value={search} onValueChange={setSearch} />
          <CommandList className="max-h-[min(18rem,45dvh)]">
            {matches.length === 0 ? (
              <p className="px-3 py-3 text-sm text-muted-foreground" role="status">
                Nobody matches. Only active users can be assigned.
              </p>
            ) : null}
            <CommandGroup>
              {!words.length ? (
                <CommandItem value="nobody" className={ITEM} onSelect={() => choose(null)}>
                  {value ? (
                    <X className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  ) : (
                    <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                  {nobodyLabel}
                </CommandItem>
              ) : null}
              {me ? (
                <CommandItem value="me" className={ITEM} onSelect={() => choose({ id: me.id, name: me.name })}>
                  <UserRound className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <span className="min-w-0 truncate font-semibold">Me: {me.name}</span>
                </CommandItem>
              ) : null}
              {matches.slice(0, SHOWN).map((person) => (
                <CommandItem
                  key={person.id}
                  value={person.id}
                  className={ITEM}
                  onSelect={() => choose({ id: person.id, name: person.name })}
                >
                  <Check className={cn("h-4 w-4 shrink-0", person.id === value ? "opacity-100" : "opacity-0")} aria-hidden="true" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{person.line}</span>
                </CommandItem>
              ))}
            </CommandGroup>
            {matches.length > SHOWN ? (
              <p className="border-t px-3 py-2 text-xs text-muted-foreground">
                {(matches.length - SHOWN).toLocaleString("en-IN")} more. Keep typing to narrow the list.
              </p>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
