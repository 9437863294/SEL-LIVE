'use client';

import { useMemo, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { InfoTip } from '@/components/shared/info-tip';
import { cn } from '@/lib/utils';
import type { PersonLike } from '@/lib/people-directory';
import { hrPersonParts } from './hr-ui';

/**
 * The pieces HR's longer forms are built from, so they read as one family: a titled section, an
 * input with a unit beside it, and a people picker that can be searched.
 */

/** One part of a long form — an icon, a title, and its fields on a two-column grid. */
export function HrFormSection({
  icon: Icon,
  title,
  tip,
  hidden,
  columns = 2,
  children,
}: {
  icon: React.ElementType;
  title: string;
  tip?: React.ReactNode;
  /** True when every field in it is switched off (Settings › Form fields): the section goes too. */
  hidden?: boolean;
  columns?: 1 | 2 | 3;
  children: React.ReactNode;
}) {
  if (hidden) return null;
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4">
      <div className="mb-3 flex items-center gap-2">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <h3 className="text-sm font-semibold text-slate-800">{title}</h3>
        {tip ? <InfoTip label={`About “${title}”`}>{tip}</InfoTip> : null}
      </div>
      <div
        className={cn(
          'grid grid-cols-1 gap-x-3 gap-y-3.5',
          columns === 2 && 'sm:grid-cols-2',
          columns === 3 && 'sm:grid-cols-3',
        )}
      >
        {children}
      </div>
    </section>
  );
}

/** An input with its unit shown inside it: ₹ before a salary, "yrs" after experience. */
export function HrAdornedInput({
  prefix,
  suffix,
  className,
  ...props
}: React.ComponentProps<typeof Input> & { prefix?: string; suffix?: string }) {
  return (
    <div className="relative flex items-center">
      {prefix && <span className="pointer-events-none absolute left-3 text-sm text-muted-foreground">{prefix}</span>}
      <Input
        {...props}
        className={cn('tabular-nums', className)}
        style={{
          ...(prefix ? { paddingLeft: `${0.9 + prefix.length * 0.55}rem` } : {}),
          ...(suffix ? { paddingRight: `${0.9 + suffix.length * 0.5}rem` } : {}),
        }}
      />
      {suffix && <span className="pointer-events-none absolute right-3 text-xs text-muted-foreground">{suffix}</span>}
    </div>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase() || '')
    .join('') || '?';

/**
 * Several people from everyone in the company: the chosen ones as chips on top, a search box, and the
 * list as code · name · designation, ticked rows highlighted. For a panel, approvers, recipients.
 */
export function HrPeoplePicker({
  people,
  value,
  onChange,
  placeholder = 'Search by name, code or designation',
  emptyText = 'Nobody chosen yet.',
}: {
  people: Array<PersonLike & { id: string }>;
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  emptyText?: string;
}) {
  const [search, setSearch] = useState('');
  const rows = useMemo(
    () => people.map(person => ({ id: person.id, ...hrPersonParts(person) })).filter(row => row.name),
    [people],
  );
  const byId = useMemo(() => new Map(rows.map(row => [row.id, row])), [rows]);
  const term = search.trim().toLowerCase();
  const shown = term ? rows.filter(row => `${row.code} ${row.name} ${row.detail}`.toLowerCase().includes(term)) : rows;
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter(entry => entry !== id) : [...value, id]);

  return (
    <div className="space-y-2">
      <div className="flex min-h-7 flex-wrap items-center gap-1.5">
        {value.length === 0 && <span className="text-xs text-muted-foreground">{emptyText}</span>}
        {value.map(id => (
          <span
            key={id}
            className="inline-flex max-w-full items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 py-0.5 pl-2.5 pr-1 text-xs font-medium text-indigo-900"
          >
            <span className="truncate">{byId.get(id)?.name || 'Former user'}</span>
            <button
              type="button"
              aria-label={`Remove ${byId.get(id)?.name || 'this person'}`}
              className="rounded-full p-0.5 text-indigo-500 hover:bg-indigo-100 hover:text-indigo-900"
              onClick={() => toggle(id)}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
      </div>

      <div className="overflow-hidden rounded-lg border border-slate-200">
        <div className="relative border-b border-slate-100">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder={placeholder}
            aria-label={placeholder}
            className="h-9 w-full bg-transparent pl-8 pr-3 text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div className="max-h-56 overflow-y-auto" role="listbox" aria-multiselectable="true">
          {shown.map(row => {
            const on = value.includes(row.id);
            return (
              <button
                key={row.id}
                type="button"
                role="option"
                aria-selected={on}
                onClick={() => toggle(row.id)}
                className={cn(
                  'flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors',
                  on ? 'bg-indigo-50' : 'hover:bg-slate-50',
                )}
              >
                <span
                  className={cn(
                    'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
                    on ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600',
                  )}
                >
                  {on ? <Check className="h-4 w-4" /> : initials(row.name)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-slate-800">{row.name}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {[row.code, row.detail].filter(Boolean).join(' · ') || ' '}
                  </span>
                </span>
              </button>
            );
          })}
          {shown.length === 0 && <p className="px-3 py-4 text-center text-xs text-muted-foreground">Nobody matches “{search}”.</p>}
        </div>
      </div>
    </div>
  );
}
