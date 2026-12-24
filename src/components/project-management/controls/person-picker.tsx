"use client";

/**
 * Who is responsible: somebody from the staff list, or any name typed in — a contractor's engineer
 * has no login. A person picked from the list keeps their user id beside the name, a typed name has
 * none.
 */

import { useId, useState } from "react";
import { Check, ChevronsUpDown, Loader2, PenLine, RefreshCw, UserRound, X } from "lucide-react";
import {
  loadControlPeople,
  useControlPeople,
  type ControlPerson,
} from "@/components/project-management/controls/use-control-people";
import { useAuth } from "@/components/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/** Enough to scan; typing narrows the rest. */
const SHOWN = 50;
const ITEM = "min-h-11 gap-2 sm:min-h-9";

/** `E1597 · A. Sridhar Patro · Site Engineer`, as people are named across the app. */
function PersonLine({ person }: { person: ControlPerson }) {
  return (
    <span className="min-w-0 [overflow-wrap:anywhere]">
      {person.code ? <span className="tabular-nums text-muted-foreground">{person.code} · </span> : null}
      <span className="font-medium">{person.name}</span>
      {person.detail ? <span className="text-muted-foreground"> · {person.detail}</span> : null}
    </span>
  );
}

export function PersonPicker({
  id,
  name,
  ownerId,
  onChange,
  labelledBy,
  describedBy,
  clearable,
  disabled = false,
  invalid = false,
}: {
  id: string;
  name: string;
  ownerId: string | null;
  onChange: (person: { name: string; ownerId: string | null }) => void;
  labelledBy: string;
  describedBy?: string;
  /** Offers "Nobody yet" — where the field may be left empty. */
  clearable: boolean;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const valueId = useId();
  const { user } = useAuth();
  const { status, people } = useControlPeople();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  const typed = search.trim();
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  // Filtered here, not by cmdk, which would hide "Use what I typed" along with the people.
  const matches = words.length ? people.filter((person) => words.every((word) => person.search.includes(word))) : people;
  const chosen = ownerId ? people.find((person) => person.id === ownerId) : undefined;
  const me = user && !typed ? people.find((person) => person.id === user.id) : undefined;
  const isListed = matches.some((person) => person.name.toLowerCase() === typed.toLowerCase());

  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (next) void loadControlPeople();
    else setSearch("");
  };
  const choose = (person: { name: string; ownerId: string | null }) => {
    onChange(person);
    changeOpen(false);
  };
  const option = (person: ControlPerson, value: string) => (
    <CommandItem key={value} value={value} className={ITEM} onSelect={() => choose({ name: person.name, ownerId: person.id })}>
      <Check className={cn("h-4 w-4 shrink-0", person.id === ownerId ? "opacity-100" : "opacity-0")} aria-hidden="true" />
      <PersonLine person={person} />
    </CommandItem>
  );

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
          aria-invalid={invalid || undefined}
          disabled={disabled}
          className={cn("w-full min-w-0 justify-between gap-2 px-3 text-left font-normal", invalid && "border-rose-500")}
        >
          <span id={valueId} className={cn("flex min-w-0 items-center gap-2", !name && "text-muted-foreground")}>
            <UserRound className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
            <span className="truncate" title={name || undefined}>
              {chosen ? [chosen.code, chosen.name, chosen.detail].filter(Boolean).join(" · ") : name || "Choose or type a name"}
            </span>
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[--radix-popover-trigger-width] min-w-[17rem] max-w-[calc(100vw-1.5rem)] p-0">
        <Command shouldFilter={false} label="People">
          <CommandInput placeholder="Search staff, or type a name" value={search} onValueChange={setSearch} maxLength={120} />
          <CommandList className="max-h-[min(20rem,45dvh)]">
            {status === "loading" || status === "idle" ? (
              <p className="flex items-center gap-2 px-3 py-3 text-sm text-muted-foreground" role="status">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Loading the staff list…
              </p>
            ) : null}
            {status === "failed" ? (
              <div className="flex flex-wrap items-center gap-2 px-3 py-3 text-sm text-rose-700" role="alert">
                <span className="min-w-0 flex-1 basis-40">The staff list could not be loaded. You can still type a name.</span>
                <Button type="button" variant="outline" size="sm" onClick={() => void loadControlPeople()}>
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Try again
                </Button>
              </div>
            ) : null}
            {status === "ready" && matches.length === 0 ? (
              <p className="px-3 pt-3 text-sm text-muted-foreground" role="status">
                {typed ? "Nobody on the staff list matches." : "The staff list is empty. Type a name instead."}
              </p>
            ) : null}
            <CommandGroup>
              {name && clearable && !typed ? (
                <CommandItem value="__nobody__" className={ITEM} onSelect={() => choose({ name: "", ownerId: null })}>
                  <X className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  Nobody yet
                </CommandItem>
              ) : null}
              {me ? (
                <CommandItem value="__me__" className={ITEM} onSelect={() => choose({ name: me.name, ownerId: me.id })}>
                  <UserRound className="h-4 w-4 shrink-0 text-violet-600" aria-hidden="true" />
                  <span className="min-w-0 truncate font-semibold">Me — {me.name}</span>
                </CommandItem>
              ) : null}
              {matches.slice(0, SHOWN).map((person) => option(person, person.id))}
              {/* Last, so Enter on part of a name takes the person it found, not the fragment. */}
              {typed && !isListed ? (
                <CommandItem value="__typed__" className={ITEM} onSelect={() => choose({ name: typed, ownerId: null })}>
                  <PenLine className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    Use “{typed}” <span className="text-muted-foreground">· not on the staff list</span>
                  </span>
                </CommandItem>
              ) : null}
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
