'use client';

/** The register's own controls: its filters, its saved views and its columns. */

import { useState, type FormEvent } from 'react';
import { Bookmark, Check, Columns3, Trash2 } from 'lucide-react';
import { FilterBar } from '@/components/shared/filter-bar';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useToast } from '@/hooks/use-toast';
import { RpFilterField, RpMoreFilters } from '../rp-ui';
import { COLUMN_KEYS, DEFAULT_COLUMNS, type ColumnKey } from './column-keys';
import { REGISTER_COLUMNS } from './columns';
import { PLACE_OPTIONS } from './expense-place';
import { ChoiceSelect, type ChoiceOption } from './form-parts';
import { activeFilterCount, moreFilterCount, statusesOf, type RegisterFilters, type RegisterView } from './register-model';
import type { SavedView } from './use-register-state';

export interface RegisterChoices {
  status: ChoiceOption[];
  category: ChoiceOption[];
  vendor: ChoiceOption[];
  owner: ChoiceOption[];
  project: ChoiceOption[];
  department: ChoiceOption[];
}

/** "All …" first, and the value in force always listed: a link may bring one the rows do not have. */
const withAll = (all: string, options: ChoiceOption[], current: string, currentLabel = current): ChoiceOption[] => [
  { value: 'all', label: all },
  ...(current !== 'all' && !options.some((option) => option.value === current) ? [{ value: current, label: currentLabel }] : []),
  ...options,
];

export function RegisterFilterBar({ filters, choices, onChange, onClear }: {
  filters: RegisterFilters;
  choices: RegisterChoices;
  onChange: (patch: Partial<RegisterFilters>) => void;
  onClear: () => void;
}) {
  return (
    <FilterBar
      search={{ value: filters.search, onChange: (search) => onChange({ search }), placeholder: 'Search payment, vendor, bill, request or UTR', label: 'Search payments' }}
      activeCount={activeFilterCount(filters)}
      onClear={onClear}
    >
      {/* A dashboard figure can arrive filtered on several statuses at once; without an option of its
          own the box would read "All statuses" over a filtered list. */}
      <ChoiceSelect
        control={{ 'aria-label': 'Status' }}
        className="sm:max-w-[13rem]"
        value={filters.status}
        onChange={(status) => onChange({ status })}
        options={withAll('All statuses', choices.status, filters.status, statusesOf(filters.status).join(', '))}
      />
      <ChoiceSelect control={{ 'aria-label': 'Category' }} className="sm:max-w-[13rem]" value={filters.category} onChange={(category) => onChange({ category })} options={withAll('All categories', choices.category, filters.category)} />
      <RpMoreFilters activeCount={moreFilterCount(filters)}>
        <RpFilterField label="Vendor" htmlFor="rp-filter-vendor">
          <ChoiceSelect control={{ id: 'rp-filter-vendor' }} value={filters.vendor} onChange={(vendor) => onChange({ vendor })} options={withAll('All vendors', choices.vendor, filters.vendor)} />
        </RpFilterField>
        <RpFilterField label="Owner" htmlFor="rp-filter-owner">
          <ChoiceSelect control={{ id: 'rp-filter-owner' }} value={filters.owner} onChange={(owner) => onChange({ owner })} options={withAll('All owners', choices.owner, filters.owner, 'Somebody else')} />
        </RpFilterField>
        <RpFilterField label="Project" htmlFor="rp-filter-project">
          <ChoiceSelect control={{ id: 'rp-filter-project' }} value={filters.project} onChange={(project) => onChange({ project })} options={withAll('All projects', choices.project, filters.project)} />
        </RpFilterField>
        <RpFilterField label="Department" htmlFor="rp-filter-department">
          <ChoiceSelect control={{ id: 'rp-filter-department' }} value={filters.department} onChange={(department) => onChange({ department })} options={withAll('All departments', choices.department, filters.department)} />
        </RpFilterField>
        <RpFilterField label="Where it is" htmlFor="rp-filter-place">
          <ChoiceSelect
            control={{ id: 'rp-filter-place' }}
            value={filters.place}
            onChange={(place) => onChange({ place })}
            options={withAll('Anywhere', [...PLACE_OPTIONS], filters.place, statusesOf(filters.place).map((value) => PLACE_OPTIONS.find((option) => option.value === value)?.label ?? value).join(', '))}
          />
        </RpFilterField>
        <RpFilterField label="Due from" htmlFor="rp-filter-from">
          <Input id="rp-filter-from" type="date" value={filters.from} max={filters.to || undefined} onChange={(event) => onChange({ from: event.target.value })} />
        </RpFilterField>
        <RpFilterField label="Due to" htmlFor="rp-filter-to">
          <Input id="rp-filter-to" type="date" value={filters.to} min={filters.from || undefined} onChange={(event) => onChange({ to: event.target.value })} />
        </RpFilterField>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={filters.varianceOnly} onCheckedChange={(checked) => onChange({ varianceOnly: checked === true })} />
          Unusual amounts only
        </label>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={filters.missingReceipt} onCheckedChange={(checked) => onChange({ missingReceipt: checked === true })} />
          Paid by hand, no receipt
        </label>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={filters.difference} onCheckedChange={(checked) => onChange({ difference: checked === true })} />
          Paid differs from the bill
        </label>
      </RpMoreFilters>
    </FilterBar>
  );
}

export function ColumnPicker({ columns, onChange }: { columns: ColumnKey[]; onChange: (columns: ColumnKey[]) => void }) {
  const toggle = (key: ColumnKey) => onChange(COLUMN_KEYS.filter((item) => (item === key ? !columns.includes(item) : columns.includes(item))));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* The phone shows cards, which have no columns to choose. */}
        <Button type="button" variant="outline" className="hidden gap-1.5 sm:inline-flex">
          <Columns3 className="h-4 w-4" aria-hidden="true" />
          Columns
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[60vh] w-56 overflow-y-auto">
        <DropdownMenuLabel>Columns shown</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {REGISTER_COLUMNS.filter((column) => column.key !== 'payment').map((column) => (
          <DropdownMenuCheckboxItem key={column.key} checked={columns.includes(column.key)} onCheckedChange={() => toggle(column.key)} onSelect={(event) => event.preventDefault()}>
            {column.label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onChange(DEFAULT_COLUMNS)}>Back to the usual columns</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export interface CurrentView {
  view: RegisterView;
  filters: RegisterFilters;
  columns: ColumnKey[];
}

const signature = ({ view, filters, columns }: CurrentView) => JSON.stringify([view, Object.entries(filters).sort(), [...columns].sort()]);

/** The user's own named views: the quick view, the filters and the columns, kept in this browser. */
export function SavedViews({ current, views, onApply, onSave, onRemove }: {
  current: CurrentView;
  views: SavedView[];
  onApply: (view: SavedView) => void;
  /** Whether the browser kept it. */
  onSave: (name: string) => boolean;
  onRemove: (id: string) => void;
}) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const trimmed = name.trim();
  const replaces = views.some((view) => view.name.toLowerCase() === trimmed.toLowerCase());

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!trimmed) return;
    const kept = onSave(trimmed);
    setName('');
    toast(kept
      ? { title: `View "${trimmed}" saved`, description: 'It is kept in this browser, for you only.' }
      : { title: 'The view could not be stored', description: 'This browser does not allow it, so the view lasts until you leave the page.', variant: 'destructive' });
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className="gap-1.5">
          <Bookmark className="h-4 w-4" aria-hidden="true" />
          {views.length ? `Views (${views.length})` : 'Views'}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,20rem)] space-y-3 p-3">
        {views.length ? (
          <ul className="max-h-60 space-y-0.5 overflow-y-auto">
            {views.map((view) => (
              <li key={view.id} className="flex items-center gap-1">
                <Button type="button" variant="ghost" className="h-9 min-w-0 flex-1 justify-start gap-2 px-2" onClick={() => { onApply(view); setOpen(false); }}>
                  <Check className={signature(view) === signature(current) ? 'h-4 w-4 shrink-0' : 'invisible h-4 w-4 shrink-0'} aria-hidden="true" />
                  <span className="truncate" title={view.name}>{view.name}</span>
                </Button>
                <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0 text-muted-foreground" aria-label={`Delete view ${view.name}`} onClick={() => onRemove(view.id)}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Save the filters and columns you use often, and open them again from here.</p>
        )}
        <form onSubmit={submit} className="space-y-1.5 border-t pt-3">
          <label htmlFor="rp-view-name" className="block text-xs font-medium text-muted-foreground">Save what is shown now as</label>
          <div className="flex gap-2">
            <Input id="rp-view-name" value={name} maxLength={40} onChange={(event) => setName(event.target.value)} placeholder="Name of the view" />
            <Button type="submit" disabled={!trimmed}>{replaces && trimmed ? 'Replace' : 'Save'}</Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
