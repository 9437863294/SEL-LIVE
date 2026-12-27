'use client';

/**
 * URL-driven filters for Bill Tracking registers and reports.
 *
 * The filter state lives in the query string, which is what makes the dashboard click-through work:
 * "91–180 days = ₹2.43 Cr" is simply a link to `/bill-tracking/outstanding?ageing=91–180`, and the
 * page opens already filtered. The same query string is forwarded to the API, so the server applies
 * exactly the filters the screen shows. Saved views store the query string per user.
 *
 * Not every page applies every filter (a ledger reads only its project, client and dates). A page says
 * which with a `FilterScope`; the bar offers those, chips show those, and a print lists those.
 */

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Bookmark, BookmarkPlus, SlidersHorizontal, Trash2, X } from 'lucide-react';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { PM_DIALOG } from '@/components/project-management/pm-shell';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useToast } from '@/hooks/use-toast';
import { groupAmount, parseAmount } from '@/lib/bill-tracking/form-helpers';
import {
  AGEING_BASIS_LABELS,
  PAYMENT_STATUS_LABELS,
  TRANSACTION_TYPE_LABELS,
} from '@/lib/bill-tracking/types';
import { stepLabel, workflowPath } from '@/lib/bill-tracking/workflow';
import { cn } from '@/lib/utils';

import { btFetch, useBtQuery, useLookups } from './bt-client';
import { PersonSelect, SearchSelect, WeekSelect, usePersonOptions, useProjectOptions, weekLabel, type PickOption } from './bt-pickers';
import { BtToolbar, DrawerField, DrawerInput, DrawerSelect, ToolbarSearch, ToolbarSelect } from './bt-toolbar';
import { BtError, FormField, FySelect, ICON_BUTTON, PICKERS_SCROLL, dateText } from './bt-ui';

/** Keys that are filters (counted as "active"); page, sort and size are not. */
const FILTER_KEYS = ['q', 'project', 'client', 'dgm', 'billType', 'category', 'txn', 'payment', 'workflow', 'ageing', 'basis', 'min', 'max', 'targetWeek', 'owner', 'from', 'to', 'asOf', 'chip', 'marker', 'ids', 'open', 'raised', 'pi', 'check', 'cert', 'mine'] as const;

/** The filters the receipts list applies (`listCollections`): the drawer offers only these there. */
const RECEIPT_FILTER_KEYS = ['fy', 'q', 'project', 'from', 'to', 'status', 'mode'] as const;

export const RECEIPT_STATUS_LABELS: Record<string, string> = { draft: 'Awaiting verification', verified: 'Verified', cancelled: 'Cancelled' };

/** Where you are and how the page is laid out: kept when the filters are cleared. */
const LAYOUT_KEYS = ['fy', 'view', 'by', 'sort', 'dir', 'pageSize'] as const;

/** What no bill has: the value that asks for bills with no client, or no DGM office (`NONE` in reports.ts). */
export const NO_VALUE = 'none';

/** The quick chips of the Outstanding page, in the words used on it and on a print. */
export const OUTSTANDING_CHIPS = [
  { value: 'not_received', label: 'Not received' },
  { value: 'partially_received', label: 'Partially received' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'gt30', label: '> 30 days' },
  { value: 'gt60', label: '> 60 days' },
  { value: 'gt90', label: '> 90 days' },
  { value: 'gt180', label: '> 180 days' },
  { value: 'gt365', label: '> 365 days' },
  { value: 'commitment_missed', label: 'Promise missed' },
];

/** The data quality checks a link from Settings can narrow the register to, by key (`dataQuality` on the server). */
const QUALITY_CHECKS: Record<string, string> = {
  missing_project: 'Missing project',
  unmapped_client: 'No client',
  missing_invoice: 'Missing GST invoice',
  net_mismatch: 'Net mismatch',
  receipt_mismatch: 'Receipt differs from workbook',
  missing_due_date: 'Missing due date',
  unknown_bill_type: 'Sub category missing',
  bill_type_not_in_project: 'Sub category not enabled for the project',
  unknown_category: 'Main category missing',
  legacy_status_mismatch: 'Workbook status differs',
  no_dgm_office: 'No DGM office',
  credit_note_unlinked: 'Credit note not linked',
  gst_not_split: 'GST not split',
  duplicate_bills: 'Possible duplicates',
};

/**
 * What is owed does not lapse on 31 March: pages about balances open on every year (Settings →
 * Balances over all years) unless a year is in the address. Undefined = the current year, as elsewhere.
 */
export function useBalanceYear(): string | undefined {
  return useLookups().config.settings.balancesAllYears === false ? undefined : 'all';
}

/**
 * The page's filters. `defaultFy` is the year a page opens on when none is in the address (the current
 * one otherwise); `fixedFy` is for a page the year does not apply to, whatever a link brought along.
 */
export function useUrlFilters({ defaultFy, fixedFy }: { defaultFy?: string; fixedFy?: string } = {}) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname() || '';
  const lookups = useLookups();
  const get = (key: string) => params.get(key) ?? '';
  const fy = fixedFy ?? params.get('fy') ?? defaultFy ?? lookups.currentFy;

  const set = (changes: Record<string, string | undefined | null>, resetPage = true) => {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value === undefined || value === null || value === '' || value === 'any') next.delete(key);
      else next.set(key, value);
    }
    if (resetPage && !('page' in changes)) next.delete('page');
    const query = next.toString();
    router.replace(`${pathname}${query ? `?${query}` : ''}`, { scroll: false });
  };

  const clear = () => {
    const next = new URLSearchParams();
    for (const key of LAYOUT_KEYS) if (params.get(key)) next.set(key, params.get(key) as string);
    router.replace(`${pathname}${next.toString() ? `?${next}` : ''}`, { scroll: false });
  };

  /** Query string for the API: the page's own filters plus the FY (always explicit). */
  const apiQuery = (extra: Record<string, string | number | undefined> = {}) => {
    const next = new URLSearchParams(params.toString());
    next.set('fy', fy);
    for (const [key, value] of Object.entries(extra)) if (value !== undefined && value !== '') next.set(key, String(value));
    return next.toString();
  };

  /** The same filters for an export: every row (`all=1`), never the page on screen. */
  const exportQuery = (extra: Record<string, string | number | undefined> = {}) => {
    const next = new URLSearchParams(apiQuery({ ...extra, all: '1' }));
    next.delete('page');
    next.delete('pageSize');
    return next.toString();
  };

  const activeCount = FILTER_KEYS.filter((key) => params.get(key)).length;
  return { params, get, set, clear, fy, apiQuery, exportQuery, activeCount, queryString: params.toString() };
}

export type UrlFilters = ReturnType<typeof useUrlFilters>;

/** Which filters a page applies: `only` these, or all but the ones it must `hide`. 'fy' is the year. */
export interface FilterScope {
  kind?: 'bills' | 'receipts';
  only?: readonly string[];
  hide?: readonly string[];
  /** What the two dates are of, when not the bill's (or the receipt's). */
  dateLabel?: string;
}

const applies = (key: string, { kind, only, hide }: FilterScope): boolean => {
  const listed = only ?? (kind === 'receipts' ? RECEIPT_FILTER_KEYS : undefined);
  return (!listed || (listed as readonly string[]).includes(key)) && !hide?.includes(key);
};

const entries = <K extends string>(labels: Record<K, string>) => (Object.entries(labels) as [K, string][]).map(([value, label]) => ({ value, label }));

/** The choices behind the filters, and every filter in words: for the drawer, the chips and a print. */
function useFilterChoices({ kind, dateLabel }: FilterScope) {
  const lookups = useLookups();
  const { settings, billCategories } = lookups.config;
  const projects = useProjectOptions();
  const people = usePersonOptions();
  const clients: PickOption[] = [{ value: NO_VALUE, label: 'No client' }, ...lookups.clients.map((client) => ({ value: client.id, label: client.name, keywords: [client.gstin ?? ''] }))];
  const offices: PickOption[] = [{ value: NO_VALUE, label: 'No DGM office' }, ...lookups.dgmOffices.map((office) => ({ value: office, label: office }))];
  const categories = billCategories.map((category) => ({ value: category.id, label: category.name }));
  // The workflow's steps as configured (Settings → Workflow), and the returned side state.
  const steps = [...workflowPath(settings), 'returned'].map((status) => ({ value: status, label: stepLabel(settings, status) }));

  const nameOf = (options: readonly { value: string; label: string }[]) => (value: string) =>
    value
      .split(',')
      .map((part) => options.find((option) => option.value === part)?.label ?? part)
      .join(', ');
  /** For a value that may hold a comma itself. */
  const oneNameOf = (options: readonly { value: string; label: string }[]) => (value: string) => options.find((option) => option.value === value)?.label ?? value;
  const rupees = (value: string) => `₹${Number(value).toLocaleString('en-IN')}`;
  const dates = dateLabel ?? (kind === 'receipts' ? 'Receipt date' : 'Bill date');
  const names: { key: string; label: string; show: (value: string) => string }[] = [
    { key: 'q', label: 'Search', show: (value) => value },
    { key: 'project', label: 'Project', show: nameOf(projects) },
    { key: 'client', label: 'Client', show: nameOf(clients) },
    { key: 'dgm', label: 'DGM office', show: oneNameOf(offices) },
    { key: 'category', label: 'Main category', show: nameOf(categories) },
    { key: 'billType', label: 'Sub category', show: (value) => value },
    { key: 'txn', label: 'Type', show: nameOf(entries(TRANSACTION_TYPE_LABELS)) },
    { key: 'payment', label: 'Payment', show: nameOf(entries(PAYMENT_STATUS_LABELS)) },
    { key: 'workflow', label: 'Workflow', show: nameOf(steps) },
    { key: 'raised', label: 'Bills', show: (value) => (value === '0' ? 'Not yet raised' : 'Raised to the client') },
    { key: 'open', label: 'Bills', show: () => 'Outstanding only' },
    { key: 'pi', label: 'Bills', show: () => 'PI only' },
    { key: 'marker', label: 'Taxable / advance', show: (value) => value },
    { key: 'check', label: 'Check', show: (value) => QUALITY_CHECKS[value] ?? value },
    { key: 'chip', label: 'Outstanding', show: nameOf(OUTSTANDING_CHIPS) },
    { key: 'mine', label: 'Bills', show: () => 'Waiting for me' },
    { key: 'ageing', label: 'Ageing', show: (value) => `${value} days` },
    { key: 'basis', label: 'Aged from', show: oneNameOf(entries(AGEING_BASIS_LABELS)) },
    { key: 'owner', label: 'Owner', show: oneNameOf(people) },
    { key: 'from', label: `${dates} from`, show: dateText },
    { key: 'to', label: `${dates} to`, show: dateText },
    { key: 'min', label: 'Outstanding ≥', show: rupees },
    { key: 'max', label: 'Outstanding ≤', show: rupees },
    { key: 'targetWeek', label: 'Target week', show: weekLabel },
    { key: 'asOf', label: 'As on', show: dateText },
    { key: 'ids', label: 'Selected bills', show: (value) => `${value.split(',').length}` },
    // The receipts list's own two; `status` and `mode` mean nothing on a page of bills.
    ...(kind === 'receipts'
      ? [
          { key: 'status', label: 'Receipt', show: (value: string) => RECEIPT_STATUS_LABELS[value] ?? value },
          { key: 'mode', label: 'Mode', show: (value: string) => value.replace(/_/g, ' ') },
        ]
      : []),
  ];
  return { projects, clients, offices, categories, steps, names };
}

/** The filters in force on a page, in words: printed on an export, so the sheet still makes sense next year. */
export function useAppliedFilters(filters: UrlFilters, scope: FilterScope = {}): { label: string; value: string }[] {
  const { names } = useFilterChoices(scope);
  return [
    ...(applies('fy', scope) ? [{ label: 'Financial year', value: filters.fy === 'all' ? 'All years' : filters.fy }] : []),
    ...names.filter(({ key }) => applies(key, scope) && filters.get(key)).map(({ key, label, show }) => ({ label, value: show(filters.get(key)) })),
  ];
}

const PICKER = 'h-9 bg-white shadow-sm';
const PICKED = 'border-emerald-400 bg-emerald-50 text-emerald-900';

/** How long typing must stop before a filter is applied. */
const SETTLE_MS = 350;

/**
 * The standard filter toolbar: search, FY, project and payment status inline; everything else in
 * the "More filters" drawer, shown as removable chips once set. `extra` adds page-specific
 * controls inline (use `ToolbarSelect` / `ToolbarDate` so they line up). `kind="receipts"` offers
 * only what the receipts list applies — receipt dates — so no filter shows without filtering.
 *
 * On a phone only the search box and the square buttons stay in the bar: the filter button opens the
 * drawer, which then holds the inline controls too.
 */
export function BillFilterBar({
  filters,
  page,
  extra,
  summary,
  actions,
  inline = [],
  inDrawer = [],
  ...scope
}: {
  filters: UrlFilters;
  page: string;
  extra?: React.ReactNode;
  summary?: React.ReactNode;
  actions?: React.ReactNode;
  /** Filters the page shows a control for itself (in `extra`, or its own chips): no chip here. */
  inline?: readonly string[];
  /** Of the inline controls, those this page has no room for: offered in the drawer instead. */
  inDrawer?: readonly string[];
} & FilterScope) {
  const lookups = useLookups();
  const { projects, clients, offices, categories, steps, names } = useFilterChoices(scope);
  const offers = (key: string) => applies(key, scope);
  const urlSearch = filters.get('q');
  const [search, setSearch] = useState(urlSearch);
  const [drawer, setDrawer] = useState(false);

  // Debounced push of the search box into the URL, through a ref so the timer always applies the
  // search on top of the latest filters rather than the ones current when typing began.
  const latest = useRef(filters);
  useEffect(() => {
    latest.current = filters;
  });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The last search this box pushed: a different `q` in the URL came from elsewhere (a saved view,
  // "Waiting for me", a link) and replaces what the box shows; its own echo never overwrites typing.
  const pushed = useRef(urlSearch);
  const pushSearch = (value: string) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      pushed.current = value;
      latest.current.set({ q: value || undefined });
    }, SETTLE_MS);
  };
  useEffect(() => {
    if (urlSearch === pushed.current) return;
    pushed.current = urlSearch;
    // The URL changed from outside the box: show what it now searches.
    setSearch(urlSearch);
  }, [urlSearch]);
  // A search still waiting when the page closes must not navigate back to it.
  useEffect(() => {
    const pending = timer;
    return () => clearTimeout(pending.current);
  }, []);
  /** Drops a search typed but not applied yet, which would land on whatever is opened next. */
  const dropPending = (shown: string) => {
    clearTimeout(timer.current);
    pushed.current = shown;
    setSearch(shown);
  };
  const clearAll = () => {
    dropPending('');
    filters.clear();
  };

  // Sub categories narrow to the chosen main category; names repeat across projects, so dedupe.
  const chosenCategory = filters.get('category');
  const billTypes = [...new Set(lookups.config.billTypes.filter((type) => !chosenCategory || type.categoryId === chosenCategory).map((type) => type.name))]
    .sort()
    .map((name) => ({ value: name, label: name }));
  const buckets = lookups.config.settings.ageingBuckets.map((bucket) => ({ value: bucket.label, label: `${bucket.label} days` }));

  const inBar = ['q', 'project', 'payment'].filter((key) => !inDrawer.includes(key));
  const set = names.filter(({ key }) => offers(key) && filters.get(key));
  // Filters with no control in view, as chips under the toolbar — so nothing filters the list unseen.
  const chips = set.filter(({ key }) => !inBar.includes(key) && !inline.includes(key)).map(({ key, label, show }) => ({ key, label, value: show(filters.get(key)), onRemove: () => filters.set({ [key]: undefined }) }));
  const activeCount = set.length;

  const controls = (
    <>
      {offers('fy') ? <FySelect value={filters.fy} onChange={(value) => filters.set({ fy: value })} /> : null}
      {offers('project') ? <SearchSelect prefix="Project" aria-label="Project" className={cn(PICKER, 'sm:w-48', filters.get('project') && PICKED)} value={filters.get('project')} onChange={(value) => filters.set({ project: value })} options={projects} emptyLabel="All projects" searchPlaceholder="Name, site code or client" noMatch="No project matches." /> : null}
      {offers('payment') && !inDrawer.includes('payment') ? <ToolbarSelect label="Status" className="sm:min-w-0 sm:max-w-[11rem]" value={filters.get('payment')} onChange={(value) => filters.set({ payment: value })} options={entries(PAYMENT_STATUS_LABELS)} /> : null}
      {extra}
    </>
  );

  /** One drawer section, left out when the page applies none of its filters. */
  const section = (title: string, keys: readonly string[], content: React.ReactNode) =>
    keys.some(offers) ? (
      <fieldset className="space-y-3">
        <legend className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{title}</legend>
        {content}
      </fieldset>
    ) : null;
  const drawerPicker = (key: string) => cn('h-9', filters.get(key) && PICKED);
  const drawerKeys = ['client', 'dgm', 'category', 'billType', 'txn', 'workflow', 'raised', 'owner', 'from', 'to', 'ageing', 'basis', 'asOf', 'targetWeek', 'min', 'max', ...inDrawer];
  const hasDrawer = drawerKeys.some(offers);

  return (
    <>
      <BtToolbar
        compact
        search={
          offers('q') ? (
            <ToolbarSearch
              className="flex-1 basis-28 sm:max-w-sm"
              value={search}
              placeholder={scope.kind === 'receipts' ? 'Search UTR, invoice, project…' : 'Search invoice, bill no, project, UTR…'}
              onChange={(value) => {
                setSearch(value);
                pushSearch(value);
              }}
            />
          ) : (
            // Nothing to search by here: on a phone the bar still needs something on its left.
            <span className="flex-1 truncate text-sm text-slate-500 sm:hidden">{set.length ? set.map(({ key, show }) => show(filters.get(key))).join(' · ') : filters.fy === 'all' ? 'All years' : `FY ${filters.fy}`}</span>
          )
        }
        controls={controls}
        chips={chips}
        activeCount={activeCount}
        onClear={clearAll}
        summary={summary}
        actions={
          <>
            <Button variant="outline" size="sm" className={cn(ICON_BUTTON, !hasDrawer && 'sm:hidden')} onClick={() => setDrawer(true)} aria-label="More filters" title="More filters">
              <SlidersHorizontal className="h-4 w-4" />
              {/* On a phone the project and status are in the drawer too, so they count there. */}
              <Count value={activeCount} className="sm:hidden" />
              <Count value={chips.length} className="hidden sm:flex" />
            </Button>
            <SavedViews page={page} filters={filters} onOpen={() => dropPending(urlSearch)} />
            {actions}
          </>
        }
      />

      <Sheet open={drawer} onOpenChange={setDrawer}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="border-b border-slate-100 px-5 py-4">
            <SheetTitle>Filters</SheetTitle>
            <SheetDescription>Applied to the list, its totals and any export.</SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4" {...PICKERS_SCROLL}>
            <div className="space-y-3 sm:hidden">{controls}</div>
            {section(
              'Who and what',
              ['client', 'dgm', 'category', 'billType', 'txn', 'workflow', 'raised', 'owner', ...inDrawer],
              <>
                {offers('payment') && inDrawer.includes('payment') ? <DrawerSelect label="Payment status" value={filters.get('payment')} onChange={(value) => filters.set({ payment: value })} options={entries(PAYMENT_STATUS_LABELS)} /> : null}
                {offers('client') && !inline.includes('client') ? (
                  <DrawerField label="Client">
                    <SearchSelect aria-label="Client" className={drawerPicker('client')} value={filters.get('client')} onChange={(value) => filters.set({ client: value })} options={clients} emptyLabel="All clients" searchPlaceholder="Name or GSTIN" noMatch="No client matches." />
                  </DrawerField>
                ) : null}
                {offers('dgm') ? (
                  <DrawerField label="DGM office">
                    <SearchSelect aria-label="DGM office" className={drawerPicker('dgm')} value={filters.get('dgm')} onChange={(value) => filters.set({ dgm: value })} options={offices} emptyLabel="All offices" noMatch="No office matches." />
                  </DrawerField>
                ) : null}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {offers('category') ? <DrawerSelect label="Main category" value={filters.get('category')} onChange={(value) => filters.set({ category: value, billType: undefined })} options={categories} placeholder="All" /> : null}
                  {offers('billType') ? (
                    <DrawerField label="Sub category">
                      <SearchSelect aria-label="Sub category" className={drawerPicker('billType')} value={filters.get('billType')} onChange={(value) => filters.set({ billType: value })} options={billTypes} emptyLabel="All" noMatch="No sub category matches." />
                    </DrawerField>
                  ) : null}
                  {offers('txn') ? <DrawerSelect label="Type" value={filters.get('txn')} onChange={(value) => filters.set({ txn: value })} options={entries(TRANSACTION_TYPE_LABELS)} /> : null}
                  {offers('workflow') ? <DrawerSelect label="Workflow step" value={filters.get('workflow')} onChange={(value) => filters.set({ workflow: value })} options={steps} /> : null}
                  {offers('raised') ? <DrawerSelect label="Raised to the client" value={filters.get('raised')} onChange={(value) => filters.set({ raised: value })} options={[{ value: '1', label: 'Raised' }, { value: '0', label: 'Not yet raised' }]} /> : null}
                </div>
                {offers('owner') ? (
                  <DrawerField label="Collection owner">
                    <PersonSelect aria-label="Collection owner" className={drawerPicker('owner')} value={filters.get('owner')} onChange={(value) => filters.set({ owner: value })} emptyLabel="Anyone" />
                  </DrawerField>
                ) : null}
              </>,
            )}
            {section(
              'Dates and ageing',
              ['from', 'to', 'ageing', 'basis', 'asOf', 'targetWeek'],
              <>
                {offers('from') ? (
                  <div className="grid grid-cols-2 gap-3">
                    <DrawerInput label={names.find((name) => name.key === 'from')?.label ?? 'From'} type="date" value={filters.get('from')} onChange={(event) => filters.set({ from: event.target.value })} />
                    <DrawerInput label={names.find((name) => name.key === 'to')?.label ?? 'To'} type="date" value={filters.get('to')} onChange={(event) => filters.set({ to: event.target.value })} />
                  </div>
                ) : null}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {offers('ageing') ? <DrawerSelect label="Ageing" value={filters.get('ageing')} onChange={(value) => filters.set({ ageing: value })} options={buckets} placeholder="Any age" /> : null}
                  {offers('basis') ? <DrawerSelect label="Aged from" value={filters.get('basis')} onChange={(value) => filters.set({ basis: value })} options={entries(AGEING_BASIS_LABELS)} placeholder={`Default (${AGEING_BASIS_LABELS[lookups.config.settings.defaultAgeingBasis]})`} /> : null}
                  {offers('asOf') && !inline.includes('asOf') ? <DrawerInput label="As on date" type="date" value={filters.get('asOf')} onChange={(event) => filters.set({ asOf: event.target.value })} /> : null}
                </div>
                {offers('targetWeek') ? (
                  <DrawerField label="Target week">
                    <WeekSelect aria-label="Target week" className={drawerPicker('targetWeek')} value={filters.get('targetWeek')} onChange={(value) => filters.set({ targetWeek: value })} emptyLabel="Any week" />
                  </DrawerField>
                ) : null}
              </>,
            )}
            {section(
              'Amount outstanding',
              ['min', 'max'],
              <div className="grid grid-cols-2 gap-3">
                <AmountFilter label="At least (₹)" value={filters.get('min')} onChange={(min) => latest.current.set({ min })} />
                <AmountFilter label="At most (₹)" value={filters.get('max')} onChange={(max) => latest.current.set({ max })} />
              </div>,
            )}
          </div>
          <SheetFooter className="flex-row justify-end gap-2 border-t border-slate-100 px-5 py-3">
            <Button variant="outline" onClick={clearAll}>
              Reset all
            </Button>
            <Button onClick={() => setDrawer(false)}>Done</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}

/** The number of filters set, on the corner of the filter button. */
function Count({ value, className }: { value: number; className?: string }) {
  if (!value) return null;
  return <span className={cn('absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-600 px-1 text-[10px] font-semibold leading-none text-white', className)}>{value}</span>;
}

/**
 * An amount to filter by. Applied when typing stops or the field is left, not at every digit: "5" on
 * the way to "5,00,000" would otherwise reload the list five times.
 */
function AmountFilter({ label, value, onChange }: { label: string; value: string; onChange: (value: string | undefined) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const pending = timer;
    return () => clearTimeout(pending.current);
  }, []);
  const apply = (text: string) => {
    clearTimeout(timer.current);
    const amount = parseAmount(text);
    // Text that is no amount filters nothing, rather than everything.
    if (amount === null && text.trim()) return;
    const next = amount === null ? '' : String(amount);
    if (next !== value) onChange(next || undefined);
  };
  return (
    <DrawerInput
      label={label}
      inputMode="decimal"
      placeholder="5,00,000"
      value={draft ?? groupAmount(value)}
      onChange={(event) => {
        const text = event.target.value;
        setDraft(text);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => apply(text), SETTLE_MS * 2);
      }}
      onBlur={() => {
        if (draft !== null) apply(draft);
        // Read back with Indian grouping once left.
        setDraft(null);
      }}
    />
  );
}

interface SavedView {
  id: string;
  name: string;
  query: string;
}

function SavedViews({ page, filters, onOpen }: { page: string; filters: UrlFilters; /** Before a view opens: whatever is still being typed goes. */ onOpen: () => void }) {
  const { toast } = useToast();
  const { data, reload } = useBtQuery<{ views: SavedView[] }>(`views?page=${encodeURIComponent(page)}`);
  const router = useRouter();
  const pathname = usePathname() || '';
  const [menu, setMenu] = useState(false);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<SavedView | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      // The page the list happens to be on is no part of the view.
      const query = new URLSearchParams(filters.queryString);
      query.delete('page');
      await btFetch('views', { body: { page, name: name.trim(), query: query.toString() } });
      setNaming(false);
      reload();
      toast({ title: 'View saved', description: name.trim() });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save the view.');
    } finally {
      setSaving(false);
    }
  };
  const remove = async (view: SavedView) => {
    try {
      await btFetch(`views/${view.id}`, { method: 'DELETE' });
      reload();
    } catch (caught) {
      toast({ title: 'Could not delete the view', description: caught instanceof Error ? caught.message : undefined, variant: 'destructive' });
      throw caught;
    }
  };

  return (
    <>
      <DropdownMenu open={menu} onOpenChange={setMenu}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className={ICON_BUTTON} aria-label="Saved views" title="Saved views">
            <Bookmark className="h-4 w-4" />
            <Count value={data?.views.length ?? 0} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel>Saved views</DropdownMenuLabel>
          {data?.views.length ? (
            data.views.map((view) => (
              <DropdownMenuItem
                key={view.id}
                className="flex items-center justify-between gap-2"
                onSelect={() => {
                  onOpen();
                  router.replace(`${pathname}${view.query ? `?${view.query}` : ''}`);
                }}
              >
                <span className="truncate" title={view.name}>
                  {view.name}
                </span>
                <button
                  type="button"
                  aria-label={`Delete view ${view.name}`}
                  className="flex h-6 w-6 shrink-0 items-center justify-center text-muted-foreground hover:text-rose-600"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setMenu(false);
                    setDeleting(view);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </DropdownMenuItem>
            ))
          ) : (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">No saved views yet.</p>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              setName('');
              setError(null);
              setNaming(true);
            }}
          >
            <BookmarkPlus className="mr-2 h-4 w-4" /> Save current filters
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={naming} onOpenChange={(open) => !saving && setNaming(open)}>
        <DialogContent className={PM_DIALOG.content}>
          <form
            className="contents"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim() && !saving) void save();
            }}
          >
            <DialogHeader className={PM_DIALOG.header}>
              <DialogTitle>Save this view</DialogTitle>
              <DialogDescription>Keeps the filters now set, for you only.</DialogDescription>
            </DialogHeader>
            <div className={PM_DIALOG.body}>
              <FormField label="Name *" htmlFor="bt-view-name">
                <Input id="bt-view-name" autoFocus maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
              </FormField>
              <BtError message={error} />
            </div>
            <DialogFooter className={PM_DIALOG.footer}>
              <Button type="button" variant="outline" disabled={saving} onClick={() => setNaming(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !name.trim()}>
                {saving ? 'Saving…' : 'Save view'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        destructive
        title="Delete this view?"
        description={deleting ? `“${deleting.name}” is removed from your saved views. No bill is touched.` : undefined}
        onConfirm={() => (deleting ? remove(deleting) : undefined)}
      />
    </>
  );
}

/** Toggle chips (Outstanding page): each adds a condition; all chips must hold. */
export function FilterChips({ filters, chips }: { filters: UrlFilters; chips: { value: string; label: string }[] }) {
  const active = new Set(filters.get('chip').split(',').filter(Boolean));
  const toggle = (value: string) => {
    const next = new Set(active);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    filters.set({ chip: [...next].join(',') || undefined });
  };
  return (
    // One line on a phone, scrolled sideways, rather than three rows of chips above the list.
    <div className="flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0" role="group" aria-label="Quick filters">
      {chips.map((chip) => {
        const on = active.has(chip.value);
        return (
          <button
            key={chip.value}
            type="button"
            aria-pressed={on}
            onClick={() => toggle(chip.value)}
            className={on ? 'inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-600 bg-emerald-600 px-3 py-1 text-xs font-medium text-white' : 'inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600 hover:border-emerald-300'}
          >
            {chip.label}
            {on ? <X className="h-3 w-3" /> : null}
          </button>
        );
      })}
    </div>
  );
}
