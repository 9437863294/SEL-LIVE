'use client';

import { useId, useMemo, useState } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';

export interface HrPickerOption {
  value: string;
  /** Plain text: the chip, and what typing a letter jumps by. */
  label: string;
  /** Richer row for the list, e.g. `<HrPersonOption person={…} />`. */
  node?: React.ReactNode;
}

/**
 * Several values from a list, shown as removable chips with a picker to add one more.
 *
 * A Radix Select rather than a popover with a search box, because these sit inside dialogs, where a
 * Select is already known to behave (focus, scrolling, phones), and typing a letter still jumps
 * through a long list of names.
 */
export function HrMultiPicker({
  options,
  value,
  onChange,
  placeholder = 'Add…',
  disabled,
  emptyText = 'Nothing selected.',
  className,
}: {
  options: HrPickerOption[];
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  disabled?: boolean;
  emptyText?: string;
  className?: string;
}) {
  const chosen = value.filter(Boolean);
  const byValue = new Map(options.map(option => [option.value, option]));
  const remaining = options.filter(option => !chosen.includes(option.value));

  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <div className="flex min-h-7 flex-wrap items-center gap-1.5">
        {chosen.length === 0 && <span className="text-xs text-muted-foreground">{emptyText}</span>}
        {chosen.map(item => (
          <span
            key={item}
            className="inline-flex max-w-full items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 py-0.5 pl-2 pr-1 text-xs font-medium text-indigo-900"
          >
            <span className="truncate">{byValue.get(item)?.label || item}</span>
            {!disabled && (
              <button
                type="button"
                aria-label={`Remove ${byValue.get(item)?.label || item}`}
                className="rounded-full p-0.5 text-indigo-500 hover:bg-indigo-100 hover:text-indigo-900"
                onClick={() => onChange(chosen.filter(entry => entry !== item))}
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </span>
        ))}
      </div>
      {!disabled && remaining.length > 0 && (
        // Keyed on the selection so the trigger goes back to its placeholder after each pick.
        <Select key={chosen.join('|')} onValueChange={picked => onChange([...chosen, picked])}>
          <SelectTrigger className="h-8 text-left text-xs [&>span]:truncate">
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            {remaining.map(option => (
              <SelectItem key={option.value} value={option.value} textValue={option.label}>
                {option.node || option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

/** Suggestions matching what was typed: those starting with it first, then those containing it. */
function matchSuggestions(query: string, suggestions: string[], exclude: string[] = []): string[] {
  const term = query.trim().toLowerCase();
  const skip = new Set(exclude.map(entry => entry.toLowerCase()));
  const pool = suggestions.filter(entry => !skip.has(entry.toLowerCase()) && entry.toLowerCase() !== term);
  if (!term) return pool.slice(0, 60);
  const starts = pool.filter(entry => entry.toLowerCase().startsWith(term));
  const contains = pool.filter(entry => !entry.toLowerCase().startsWith(term) && entry.toLowerCase().includes(term));
  return [...starts, ...contains].slice(0, 60);
}

/** The typed part of a suggestion in bold, so the eye finds why it matched. */
function Highlighted({ text, query }: { text: string; query: string }) {
  const term = query.trim();
  const at = term ? text.toLowerCase().indexOf(term.toLowerCase()) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <span className="font-semibold text-slate-900">{text.slice(at, at + term.length)}</span>
      {text.slice(at + term.length)}
    </>
  );
}

/**
 * The list under a text box: matching entries, the active one highlighted, picked with a click or
 * Enter. Drawn in a portal (anchored to the box), so a dialog's scrolling body never clips it, and it
 * never takes the focus from the box being typed in.
 */
function SuggestionList({
  open,
  onOpenChange,
  anchor,
  items,
  query,
  active,
  onActive,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchor: React.ReactNode;
  items: string[];
  query: string;
  active: number;
  onActive: (index: number) => void;
  onPick: (value: string) => void;
}) {
  const listId = useId();
  return (
    <PopoverPrimitive.Root open={open && items.length > 0} onOpenChange={onOpenChange}>
      <PopoverPrimitive.Anchor asChild>{anchor}</PopoverPrimitive.Anchor>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          onOpenAutoFocus={event => event.preventDefault()}
          onCloseAutoFocus={event => event.preventDefault()}
          className="z-50 max-h-64 w-[var(--radix-popover-trigger-width)] min-w-[14rem] overflow-y-auto rounded-lg border border-slate-200 bg-white p-1 shadow-lg"
        >
          <div id={listId} role="listbox">
            {items.map((item, index) => (
              <button
                key={item}
                type="button"
                role="option"
                aria-selected={index === active}
                // Keeps the focus in the box, so picking does not blur (and close) it first.
                onMouseDown={event => event.preventDefault()}
                onMouseEnter={() => onActive(index)}
                onClick={() => onPick(item)}
                className={cn(
                  'flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-sm text-slate-700',
                  index === active ? 'bg-indigo-50 text-indigo-900' : 'hover:bg-slate-50',
                )}
              >
                <span className="truncate">
                  <Highlighted text={item} query={query} />
                </span>
              </button>
            ))}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

/**
 * Free entries as chips — skills, certifications, numbers — with the master list offered as you type.
 *
 * Enter, a comma, Tab or leaving the box adds what was typed (or the suggestion arrowed to); pasting a
 * list adds every entry; a chip goes with its ×. Nobody types "a, b, c" into one box and hopes the
 * commas land right.
 */
export function HrTagInput({
  value,
  onChange,
  suggestions = [],
  placeholder = 'Type and press Enter…',
  disabled,
  validate,
  className,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  suggestions?: string[];
  placeholder?: string;
  disabled?: boolean;
  /** Returns the entry to keep (normalised), or null to refuse it. */
  validate?: (entry: string) => string | null;
  className?: string;
}) {
  const [draft, setDraft] = useState('');
  const [open, setOpen] = useState(false);
  // -1: nothing arrowed to, so Enter adds exactly what was typed.
  const [active, setActive] = useState(-1);
  const chosen = value.filter(Boolean);
  const matches = useMemo(() => matchSuggestions(draft, suggestions, chosen), [draft, suggestions, chosen]);

  const add = (text: string) => {
    const entries = text
      .split(/[\n,;]+/)
      .map(entry => entry.trim())
      .filter(Boolean)
      .map(entry => (validate ? validate(entry) : entry))
      .filter((entry): entry is string => Boolean(entry));
    setDraft('');
    setActive(-1);
    if (!entries.length) return;
    const seen = new Set(chosen.map(entry => entry.toLowerCase()));
    const next = [...chosen];
    for (const entry of entries) {
      if (seen.has(entry.toLowerCase())) continue;
      seen.add(entry.toLowerCase());
      next.push(entry);
    }
    if (next.length !== chosen.length) onChange(next);
  };

  const box = (
    <div
      className={cn(
        'flex min-h-10 w-full flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1.5 focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-1',
        disabled && 'opacity-60',
        className,
      )}
    >
      {chosen.map(item => (
        <span
          key={item}
          className="inline-flex max-w-full items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 py-0.5 pl-2 pr-1 text-xs font-medium text-indigo-900"
        >
          <span className="truncate">{item}</span>
          {!disabled && (
            <button
              type="button"
              aria-label={`Remove ${item}`}
              className="rounded-full p-0.5 text-indigo-500 hover:bg-indigo-100 hover:text-indigo-900"
              onClick={() => onChange(chosen.filter(entry => entry !== item))}
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </span>
      ))}
      {!disabled && (
        <input
          value={draft}
          placeholder={chosen.length ? '' : placeholder}
          aria-label={placeholder}
          aria-autocomplete="list"
          className="min-w-[8rem] flex-1 bg-transparent py-0.5 text-sm outline-none placeholder:text-muted-foreground"
          onFocus={() => setOpen(true)}
          onChange={event => {
            const next = event.target.value;
            if (/[,;]/.test(next)) add(next);
            else {
              setDraft(next);
              setActive(-1);
              setOpen(true);
            }
          }}
          onKeyDown={event => {
            if (event.key === 'ArrowDown' && matches.length) {
              event.preventDefault();
              setOpen(true);
              setActive(index => Math.min(matches.length - 1, index + 1));
            } else if (event.key === 'ArrowUp' && matches.length) {
              event.preventDefault();
              setActive(index => Math.max(-1, index - 1));
            } else if (event.key === 'Enter' || (event.key === 'Tab' && draft.trim())) {
              event.preventDefault();
              add(open && active >= 0 && matches[active] ? matches[active] : draft);
            } else if (event.key === 'Escape' && open) {
              event.stopPropagation();
              setOpen(false);
            } else if (event.key === 'Backspace' && !draft && chosen.length) {
              onChange(chosen.slice(0, -1));
            }
          }}
          onBlur={() => {
            add(draft);
            setOpen(false);
          }}
          onPaste={event => {
            const text = event.clipboardData.getData('text');
            if (/[\n,;]/.test(text)) {
              event.preventDefault();
              add(`${draft}${text}`);
            }
          }}
        />
      )}
    </div>
  );

  if (disabled || suggestions.length === 0) return box;
  return (
    <SuggestionList
      open={open}
      onOpenChange={setOpen}
      anchor={box}
      items={matches}
      query={draft}
      active={active}
      onActive={setActive}
      onPick={item => add(item)}
    />
  );
}

/**
 * One value, typed or picked from a list — a designation or a qualification. The list (HR Settings ›
 * Masters) is offered as you type, but anything else can still be entered, so a new designation
 * never waits on somebody editing the masters, and a record holding an older value still shows it.
 */
export function HrSuggestInput({
  value,
  onChange,
  suggestions,
  placeholder,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  suggestions: string[];
  placeholder?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const matches = useMemo(() => matchSuggestions(value, suggestions), [value, suggestions]);

  const pick = (item: string) => {
    onChange(item);
    setOpen(false);
    setActive(-1);
  };

  const box = (
    <div className="min-w-0">
      <Input
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        aria-autocomplete="list"
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={event => {
          onChange(event.target.value);
          setActive(-1);
          setOpen(true);
        }}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' && matches.length) {
            event.preventDefault();
            setOpen(true);
            setActive(index => Math.min(matches.length - 1, index + 1));
          } else if (event.key === 'ArrowUp' && matches.length) {
            event.preventDefault();
            setActive(index => Math.max(-1, index - 1));
          } else if (event.key === 'Enter' && open && active >= 0 && matches[active]) {
            event.preventDefault();
            pick(matches[active]);
          } else if (event.key === 'Escape' && open) {
            event.stopPropagation();
            setOpen(false);
          }
        }}
      />
    </div>
  );

  if (disabled || suggestions.length === 0) return box;
  return (
    <SuggestionList
      open={open}
      onOpenChange={setOpen}
      anchor={box}
      items={matches}
      query={value}
      active={active}
      onActive={setActive}
      onPick={pick}
    />
  );
}

/** A fixed set of choices as chips to tap on and off — rounds, audiences, preset reminders. */
export function HrChipToggle<V extends string | number>({
  options,
  value,
  onChange,
  disabled,
  className,
}: {
  options: Array<{ value: V; label: string }>;
  value: V[];
  onChange: (value: V[]) => void;
  disabled?: boolean;
  className?: string;
}) {
  // Kept in the options' order, so the stored list reads the way the chips do.
  const toggle = (item: V) =>
    onChange(value.includes(item) ? value.filter(entry => entry !== item) : options.map(option => option.value).filter(entry => entry === item || value.includes(entry)));
  return (
    <div className={cn('flex flex-wrap gap-1.5', className)}>
      {options.map(option => {
        const on = value.includes(option.value);
        return (
          <button
            key={String(option.value)}
            type="button"
            disabled={disabled}
            aria-pressed={on}
            onClick={() => toggle(option.value)}
            className={cn(
              'rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:cursor-default disabled:opacity-60',
              on ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
