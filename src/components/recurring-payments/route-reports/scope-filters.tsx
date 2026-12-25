'use client';

/**
 * The filters the calendar and the four due-date reports share: category, vendor, project,
 * department, owner, branch, source, amount. Choices come from the records themselves, so nothing
 * offered comes up empty and a closed project's payments can still be found.
 */

import { useCallback, useId, useMemo, useState, type ReactNode } from 'react';
import { useAuth } from '@/components/auth/AuthProvider';
import { FilterBar } from '@/components/shared/filter-bar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { personOptionLabel } from '@/lib/people-directory';
import { cn } from '@/lib/utils';
import { RpFilterField, RpMoreFilters } from '../rp-ui';
import { useGlobalScopes } from '../use-global-scopes';
import {
  ALL, AMOUNT_BASES, NO_SCOPE, NOT_RECORDED, matchesScope, scopeKeyOf,
  type NamedEntry, type ScopeFilters, type ScopeLookups, type ScopeRecord,
} from './due-items';

export interface FilterOption {
  value: string;
  label: string;
}

type ListedField = Exclude<keyof ScopeFilters, 'search' | 'min' | 'max'>;

const FIELD_LABELS: Record<ListedField, { label: string; all: string }> = {
  category: { label: 'Category', all: 'All categories' },
  vendor: { label: 'Vendor', all: 'All vendors' },
  status: { label: 'Status', all: 'All statuses' },
  project: { label: 'Project', all: 'All projects' },
  department: { label: 'Department', all: 'All departments' },
  branch: { label: 'Branch', all: 'All branches' },
  owner: { label: 'Owner', all: 'All owners' },
  source: { label: 'Source', all: 'All sources' },
  basis: { label: 'Amount', all: 'Billed, fixed and estimated' },
};

const textOptions = (values: Iterable<string | undefined>): FilterOption[] => {
  const names = new Set<string>();
  for (const value of values) names.add(value?.trim() || NOT_RECORDED);
  return [...names]
    .sort((a, b) => Number(a === NOT_RECORDED) - Number(b === NOT_RECORDED) || a.localeCompare(b))
    .map((name) => ({ value: name, label: name }));
};

const namedOptions = (records: readonly ScopeRecord[], read: (record: ScopeRecord) => [string | undefined, string | undefined], entries: readonly NamedEntry[]): FilterOption[] => {
  const labels = new Map<string, string>();
  for (const record of records) {
    const [id, name] = read(record);
    const key = scopeKeyOf(id, name, entries);
    if (!labels.has(key)) labels.set(key, entries.find((entry) => entry.id === key)?.name || name?.trim() || key);
  }
  return [...labels]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => Number(a.value === NOT_RECORDED) - Number(b.value === NOT_RECORDED) || a.label.localeCompare(b.label));
};

/**
 * One filter's picker. A value that arrived in a link may be a name rather than an id, or belong to
 * no record on screen; either way the picker shows what is being filtered on.
 */
function FilterSelect({ id, label, allLabel, value, options, onChange }: { id?: string; label: string; allLabel: string; value: string; options: FilterOption[]; onChange: (value: string) => void }) {
  const known = value === ALL ? undefined : options.find((option) => option.value === value) ?? options.find((option) => option.label === value);
  const listed = value !== ALL && !known ? [...options, { value, label: value }] : options;
  return (
    <Select value={known?.value ?? value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-label={label} className="text-left [&>span]:truncate">
        <SelectValue placeholder={allLabel} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {listed.map((option) => (
          <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export interface ScopeFilterControl {
  filters: ScopeFilters;
  set: (patch: Partial<ScopeFilters>) => void;
  clear: () => void;
  matches: (record: ScopeRecord) => boolean;
  /** What is filtered on, in words — for the printed heading. */
  described: string[];
  activeCount: number;
  options: Record<ListedField, FilterOption[]>;
}

export function useScopeFilters(records: readonly ScopeRecord[], initial: ScopeFilters): ScopeFilterControl {
  const { users } = useAuth();
  const { projects, departments } = useGlobalScopes();
  const [filters, setFilters] = useState(initial);
  const lookups = useMemo<ScopeLookups>(
    () => ({
      projects: projects.map((project) => ({ id: project.id, name: project.projectName })),
      departments: departments.map((department) => ({ id: department.id, name: department.name })),
      people: users.map((person) => ({ id: person.id, name: person.name })),
    }),
    [projects, departments, users],
  );
  const options = useMemo<Record<ListedField, FilterOption[]>>(() => {
    const people = users.map((person) => ({ id: person.id, name: personOptionLabel(person) }));
    return {
      category: textOptions(records.map((record) => record.category)),
      vendor: textOptions(records.map((record) => record.vendorName)),
      status: textOptions(records.map((record) => record.status)),
      branch: textOptions(records.map((record) => record.branchName)),
      project: namedOptions(records, (record) => [record.projectId, record.projectName], lookups.projects),
      department: namedOptions(records, (record) => [record.departmentId, record.department], lookups.departments),
      owner: namedOptions(records, (record) => [record.assignedTo, undefined], people).map((option) =>
        people.some((person) => person.id === option.value) || option.value === NOT_RECORDED ? option : { ...option, label: 'Unknown person' },
      ),
      source: [
        { value: 'Recurring', label: 'Recurring' },
        { value: 'Manual', label: 'Entered by hand' },
      ],
      basis: AMOUNT_BASES.map((basis) => ({ value: basis, label: basis })),
    };
  }, [records, users, lookups]);
  const matches = useCallback((record: ScopeRecord) => matchesScope(record, filters, lookups), [filters, lookups]);
  const set = useCallback((patch: Partial<ScopeFilters>) => setFilters((current) => ({ ...current, ...patch })), []);
  const clear = useCallback(() => setFilters(NO_SCOPE), []);
  const described = useMemo(() => {
    const listed = (Object.keys(FIELD_LABELS) as ListedField[])
      .filter((field) => filters[field] !== ALL)
      .map((field) => `${FIELD_LABELS[field].label}: ${options[field].find((option) => option.value === filters[field])?.label ?? filters[field]}`);
    if (filters.min) listed.push(`From ₹${Number(filters.min).toLocaleString('en-IN')}`);
    if (filters.max) listed.push(`Up to ₹${Number(filters.max).toLocaleString('en-IN')}`);
    if (filters.search.trim()) listed.push(`Search: ${filters.search.trim()}`);
    return listed;
  }, [filters, options]);
  // The search box carries its own clear button, and FilterBar counts it apart from the filters.
  const activeCount = described.length - (filters.search.trim() ? 1 : 0);
  return { filters, set, clear, matches, described, activeCount, options };
}

const LATER_FIELDS: ListedField[] = ['category', 'vendor', 'status', 'project', 'department', 'owner', 'branch', 'source', 'basis'];

/**
 * The filter card: a report's own controls (period, range), the search, two pickers used daily, and
 * the rest under "More filters".
 */
export function ScopeFilterCard({
  scope,
  inline = ['category', 'vendor'],
  omit = [],
  lead,
  before,
  after,
  more,
  moreCount = 0,
  extraCount = 0,
  onClear,
}: {
  scope: ScopeFilterControl;
  /** The pickers on the line; the others go under "More filters". */
  inline?: ListedField[];
  omit?: ListedField[];
  /** A line of its own above the filters: quick ranges. */
  lead?: ReactNode;
  /** Controls in front of the pickers, on the same line. */
  before?: ReactNode;
  /** Controls at the end of the line. */
  after?: ReactNode;
  /** Extra fields under "More filters". */
  more?: ReactNode;
  /** How many of those extra fields are set. */
  moreCount?: number;
  /** Other things "Clear" resets, set outside both. */
  extraCount?: number;
  onClear?: () => void;
}) {
  const baseId = useId();
  const { filters, set, options } = scope;
  const later = LATER_FIELDS.filter((field) => !inline.includes(field) && !omit.includes(field));
  const laterCount = later.filter((field) => filters[field] !== ALL).length + (filters.min ? 1 : 0) + (filters.max ? 1 : 0) + moreCount;
  return (
    <Card className="min-w-0 space-y-2.5 p-3 print:hidden">
      {lead}
      <FilterBar
        search={{ value: filters.search, onChange: (search) => set({ search }), placeholder: 'Search payment, vendor, bill no.', className: 'sm:w-52' }}
        activeCount={scope.activeCount + moreCount + extraCount}
        onClear={() => {
          scope.clear();
          onClear?.();
        }}
        actions={after}
      >
        {before}
        {inline.map((field) => (
          <FilterSelect
            key={field}
            label={FIELD_LABELS[field].label}
            allLabel={FIELD_LABELS[field].all}
            value={filters[field]}
            options={options[field]}
            onChange={(value) => set({ [field]: value })}
          />
        ))}
        <RpMoreFilters activeCount={laterCount}>
          {more}
          {later.map((field) => (
            <RpFilterField key={field} label={FIELD_LABELS[field].label} htmlFor={`${baseId}-${field}`}>
              <FilterSelect
                id={`${baseId}-${field}`}
                label={FIELD_LABELS[field].label}
                allLabel={FIELD_LABELS[field].all}
                value={filters[field]}
                options={options[field]}
                onChange={(value) => set({ [field]: value })}
              />
            </RpFilterField>
          ))}
          <RpFilterField label="Amount from (₹)" htmlFor={`${baseId}-min`}>
            <Input id={`${baseId}-min`} type="number" inputMode="decimal" min={0} value={filters.min} onChange={(event) => set({ min: event.target.value })} />
          </RpFilterField>
          <RpFilterField label="Amount up to (₹)" htmlFor={`${baseId}-max`}>
            <Input id={`${baseId}-max`} type="number" inputMode="decimal" min={0} value={filters.max} onChange={(event) => set({ max: event.target.value })} />
          </RpFilterField>
        </RpMoreFilters>
      </FilterBar>
    </Card>
  );
}

/** Quick choices side by side, one always pressed. On a phone the row scrolls rather than wraps. */
export function ChoiceButtons<T extends string>({ label, value, choices, onChange, className }: { label: string; value: T; choices: Array<{ value: T; label: string }>; onChange: (value: T) => void; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn('flex min-w-0 items-center gap-1.5 overflow-x-auto p-0.5', className)}>
      {choices.map((choice) => (
        <Button
          key={choice.value}
          type="button"
          size="sm"
          variant={choice.value === value ? 'default' : 'outline'}
          aria-pressed={choice.value === value}
          className="shrink-0"
          action={false}
          onClick={() => onChange(choice.value)}
        >
          {choice.label}
        </Button>
      ))}
    </div>
  );
}

/** A labelled on/off switch for a filter line. */
export function FilterSwitch({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <span className="flex shrink-0 items-center gap-2 text-sm">
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} />
      <label htmlFor={id} className="cursor-pointer whitespace-nowrap">{label}</label>
    </span>
  );
}

/** From / to date fields for "More filters". */
export function DateRangeFields({ fromLabel = 'From', toLabel = 'To', from, to, min, onChange }: { fromLabel?: string; toLabel?: string; from: string; to: string; min?: string; onChange: (range: { from: string; to: string }) => void }) {
  const id = useId();
  return (
    <>
      <RpFilterField label={fromLabel} htmlFor={`${id}-from`}>
        <Input id={`${id}-from`} type="date" value={from} min={min} max={to || undefined} onChange={(event) => onChange({ from: event.target.value, to })} />
      </RpFilterField>
      <RpFilterField label={toLabel} htmlFor={`${id}-to`}>
        <Input id={`${id}-to`} type="date" value={to} min={from || min} onChange={(event) => onChange({ from, to: event.target.value })} />
      </RpFilterField>
    </>
  );
}
