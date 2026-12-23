'use client';

/**
 * The module's register: search, filters, saved filters, sorting, a choice of columns, selection
 * with bulk actions, paging and an Excel download — from one list of columns.
 */

import { useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { Bookmark, Columns3, Download, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CellLink, DataList, type ListColumn } from '@/components/shared/data-list';
import { FilterBar } from '@/components/shared/filter-bar';
import { FormDialog } from '@/components/shared/form-dialog';
import { Pager } from '@/components/shared/pager';
import { useToast } from '@/hooks/use-toast';
import { exportWorkbook } from '@/lib/report-excel';
import { errorText, hotelSend, useHotelQuery } from './api';
import { day, Empty, LoadError, Loading, money, number, Picker, type Option } from './kit';

export interface Column<T> { key: string; header: string; value: (row: T) => string | number | null | undefined; cell?: (row: T) => ReactNode; type?: 'text' | 'number' | 'money' | 'date'; mobile?: ListColumn<T>['mobile']; /** Offered in the column list but not shown at first. */ extra?: boolean }
export interface Filter<T> { key: string; label: string; /** Fixed, or worked out from the other filters. */ options: readonly Option[] | ((active: Record<string, string>) => readonly Option[]); test: (row: T, value: string) => boolean; /** Long lists: a box to search in. */ find?: boolean; /** Filters below this one, cleared when it changes. */ resets?: readonly string[] }

export const remember = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private window */ } };
export const recall = <V,>(key: string, fallback: V): V => { try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as V) : fallback; } catch { return fallback; } };

interface Props<T extends { id: string }> {
  /** Names the saved filters and column choice. */
  page: string;
  rows: readonly T[] | null;
  loading: boolean;
  error: string | null;
  retry?: () => void;
  columns: Column<T>[];
  filters?: Filter<T>[];
  /** Everything the search box looks in. */
  search: (row: T) => string;
  searchPlaceholder?: string;
  href?: (row: T) => string;
  onOpen?: (row: T) => void;
  empty: string;
  canExport?: boolean;
  exportName: string;
  bulk?: (selected: T[], clear: () => void) => ReactNode;
  above?: (shown: T[]) => ReactNode;
  toolbar?: ReactNode;
}

/** A new link to the same page (a dashboard card) starts the register again with its filters. */
export function Register<T extends { id: string }>(props: Props<T>) {
  const params = useSearchParams();
  // Opening a record by `?id=` is not a new set of filters.
  const filters = new URLSearchParams(params?.toString());
  filters.delete('id');
  return <Body key={filters.toString()} {...props} />;
}

/** A person's own saved filters for one page. */
export function SavedViews({ page, query, onApply }: { page: string; /** The present filters; empty when there are none. */ query: string; onApply: (query: string) => void }) {
  const { toast } = useToast();
  const [naming, setNaming] = useState<string | null>(null);
  const views = useHotelQuery<{ rows: { id: string; page: string; name: string; query: string }[] }>('views');
  const mine = (views.data?.rows ?? []).filter((view) => view.page === page);
  const refused = (title: string) => (caught: unknown) => toast({ title, description: errorText(caught), variant: 'destructive' });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="icon" aria-label="Saved filters" title="Saved filters"><Bookmark className="h-4 w-4" aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel>Saved filters</DropdownMenuLabel>
          {mine.map((view) => <DropdownMenuItem key={view.id} onSelect={() => onApply(view.query)} className="justify-between gap-2"><span className="truncate">{view.name}</span><button type="button" aria-label={`Remove ${view.name}`} onClick={(event) => { event.preventDefault(); event.stopPropagation(); void hotelSend('DELETE', `views/${view.id}`).then(views.reload).catch(refused('Not removed')); }}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /></button></DropdownMenuItem>)}
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={!query} onSelect={() => setNaming('')}>Save the present filters…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {naming !== null && (
        <FormDialog open onOpenChange={(open) => !open && setNaming(null)} title="Save filters" size="sm" submitDisabled={!naming.trim()} onSubmit={() => hotelSend('POST', 'views', { page, name: naming, query }).then(async () => { await views.reload(); setNaming(null); }).catch(refused('Not saved'))}>
          <div className="space-y-1.5"><Label htmlFor="view-name">Name</Label><Input id="view-name" value={naming} maxLength={60} onChange={(event) => setNaming(event.target.value)} /></div>
        </FormDialog>
      )}
    </>
  );
}

function Body<T extends { id: string }>({ page, rows, loading, error, retry, columns, filters = [], search, searchPlaceholder, href, onOpen, empty, canExport = false, exportName, bulk, above, toolbar }: Props<T>) {
  const params = useSearchParams();
  const { toast } = useToast();
  const read = (query: URLSearchParams | null) => Object.fromEntries(filters.map((filter) => [filter.key, query?.get(filter.key) ?? '']));
  const [query, setQuery] = useState(params?.get('q') ?? '');
  const [active, setActive] = useState<Record<string, string>>(() => read(params as unknown as URLSearchParams | null));
  const [sort, setSort] = useState(params?.get('sort') ?? '');
  const [at, setAt] = useState(1);
  const [size, setSize] = useState(25);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [hidden, setHidden] = useState<string[]>(() => recall(`hotel:${page}:hidden`, columns.filter((column) => column.extra).map((column) => column.key)));

  const shown = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const found = (rows ?? []).filter((row) => filters.every((filter) => !active[filter.key] || filter.test(row, active[filter.key])) && (!terms.length || (() => { const text = search(row).toLowerCase(); return terms.every((term) => text.includes(term)); })()));
    const [key, direction] = sort.split(':');
    const column = columns.find((entry) => entry.key === key);
    if (!column) return found;
    const sign = direction === 'desc' ? -1 : 1;
    return [...found].sort((a, b) => {
      const [x, y] = [column.value(a), column.value(b)];
      if (x === null || x === undefined || x === '') return y === null || y === undefined || y === '' ? 0 : 1;
      if (y === null || y === undefined || y === '') return -1;
      return sign * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true }));
    });
  }, [rows, query, active, sort, filters, columns, search]);

  if (loading) return <Loading />;
  if (error) return <LoadError message={error} retry={retry} />;

  const pages = Math.max(1, Math.ceil(shown.length / size));
  const current = Math.min(at, pages);
  const visible = columns.filter((column) => !hidden.includes(column.key));
  const selected = shown.filter((row) => picked.has(row.id));
  const count = Object.values(active).filter(Boolean).length;
  const toQuery = () => new URLSearchParams([...Object.entries(active).filter(([, value]) => value), ...(query ? [['q', query]] : []), ...(sort ? [['sort', sort]] : [])] as [string, string][]).toString();
  const apply = (raw: string) => { const next = new URLSearchParams(raw); setActive(read(next)); setQuery(next.get('q') ?? ''); setSort(next.get('sort') ?? ''); setAt(1); };
  const show = (column: Column<T>, row: T) => { if (column.cell) return column.cell(row); const value = column.value(row); return value === null || value === undefined || value === '' ? '—' : column.type === 'money' ? money(Number(value)) : column.type === 'number' ? number(Number(value)) : column.type === 'date' ? day(String(value)) : String(value); };
  const toggle = (id: string, on: boolean) => setPicked((old) => { const next = new Set(old); if (on) next.add(id); else next.delete(id); return next; });
  const list: ListColumn<T>[] = [
    ...(bulk ? [{ header: 'Select', mobile: 'detail' as const, cell: (row: T) => <span onClick={(event) => event.stopPropagation()}><Checkbox aria-label="Select this row" checked={picked.has(row.id)} onCheckedChange={(on) => toggle(row.id, on === true)} /></span> }] : []),
    ...visible.map((column, index): ListColumn<T> => ({ header: column.header, align: column.type === 'number' || column.type === 'money' ? 'right' : 'left', mobile: column.mobile ?? (index === 0 ? 'title' : 'detail'), className: 'whitespace-nowrap', cell: (row) => (index === 0 && href ? <CellLink href={href(row)}>{show(column, row)}</CellLink> : show(column, row)) })),
  ];
  const download = async () => {
    try {
      await exportWorkbook(`${exportName}.xlsx`, [{ name: exportName.slice(0, 31), columns: visible.map((column) => ({ header: column.header, key: column.key, width: column.type === 'text' || !column.type ? 24 : 16, ...(column.type === 'money' ? { numFmt: '#,##0.00' } : {}) })), rows: shown.map((row) => Object.fromEntries(visible.map((column) => [column.key, column.value(row) ?? '']))) }]);
    } catch (caught) { toast({ title: 'The file was not made', description: errorText(caught), variant: 'destructive' }); }
  };

  return (
    <div className="min-w-0 space-y-3">
      {above?.(shown)}
      <FilterBar
        search={{ value: query, onChange: (value) => { setQuery(value); setAt(1); }, placeholder: searchPlaceholder ?? 'Search…' }}
        activeCount={count}
        onClear={() => { setQuery(''); setActive({}); setSort(''); setAt(1); }}
        summary={`${shown.length.toLocaleString('en-IN')} of ${(rows ?? []).length.toLocaleString('en-IN')}`}
        actions={
          <>
            <SavedViews page={page} query={toQuery()} onApply={apply} />
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" size="icon" aria-label="Columns" title="Columns"><Columns3 className="h-4 w-4" aria-hidden="true" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
                {columns.map((column, index) => <DropdownMenuCheckboxItem key={column.key} disabled={index === 0} checked={!hidden.includes(column.key)} onSelect={(event) => event.preventDefault()} onCheckedChange={(on) => { const next = on ? hidden.filter((key) => key !== column.key) : [...hidden, column.key]; setHidden(next); remember(`hotel:${page}:hidden`, next); }}>{column.header}</DropdownMenuCheckboxItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
            {canExport && <Button variant="outline" size="icon" aria-label="Download as Excel" title="Download as Excel" onClick={() => void download()}><Download className="h-4 w-4" aria-hidden="true" /></Button>}
            {toolbar}
          </>
        }
      >
        {filters.map((filter) => {
          const options = typeof filter.options === 'function' ? filter.options(active) : filter.options;
          const choose = (value: string | null) => { setActive((old) => ({ ...old, ...Object.fromEntries((filter.resets ?? []).map((key) => [key, ''])), [filter.key]: value ?? '' })); setAt(1); };
          return filter.find ? <div key={filter.key} className="min-w-0 sm:w-44"><Picker value={active[filter.key] || null} placeholder={`${filter.label}: all`} options={options} onChange={choose} /></div> : (
          <Select key={filter.key} value={active[filter.key] || '__all'} onValueChange={(value) => choose(value === '__all' ? null : value)}>
            <SelectTrigger aria-label={filter.label} className="text-left"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="__all">{filter.label}: all</SelectItem>{options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
          </Select>
          );
        })}
        <Select value={sort || '__none'} onValueChange={(value) => setSort(value === '__none' ? '' : value)}>
          <SelectTrigger aria-label="Sort" className="text-left"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="__none">Sort: usual order</SelectItem>{visible.flatMap((column) => [<SelectItem key={`${column.key}:asc`} value={`${column.key}:asc`}>{column.header} ↑</SelectItem>, <SelectItem key={`${column.key}:desc`} value={`${column.key}:desc`}>{column.header} ↓</SelectItem>])}</SelectContent>
        </Select>
      </FilterBar>
      {bulk && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Button type="button" variant="ghost" size="sm" onClick={() => setPicked(selected.length === shown.length ? new Set() : new Set(shown.map((row) => row.id)))} disabled={!shown.length}>{selected.length && selected.length === shown.length ? 'Clear selection' : `Select all ${shown.length}`}</Button>
          {selected.length > 0 && <><span className="text-muted-foreground">{selected.length} selected</span>{bulk(selected, () => setPicked(new Set()))}</>}
        </div>
      )}
      <DataList rows={shown.slice((current - 1) * size, current * size)} columns={list} dense onRowClick={onOpen} empty={<Empty>{(rows ?? []).length ? 'Nothing matches these filters.' : empty}</Empty>} />
      <Pager page={current} pages={pages} total={shown.length} pageSize={size} onPage={setAt} onPageSize={setSize} />
    </div>
  );
}
