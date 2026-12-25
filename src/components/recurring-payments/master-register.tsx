'use client';

import { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FileSpreadsheet, FileUp, Loader2, MoreHorizontal, Pause, Play, Plus, RefreshCw, Repeat2, UserRound, X } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DataList } from '@/components/shared/data-list';
import { FilterBar } from '@/components/shared/filter-bar';
import { ListSortControl, type ListSortControlState } from '@/components/shared/list-sort-control';
import { PageHeader } from '@/components/shared/page-header';
import { Pager } from '@/components/shared/pager';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { currency, DEFAULT_PAYMENT_CATEGORIES, isOpenObligation, recurringDateOnly, type RecurringPaymentMaster } from '@/lib/recurring-payments';
import { formatDay, inrShort } from '@/lib/recurring-payments-analytics';
import type { SortSetting } from '@/lib/list-sort';
import { exportWorkbook } from '@/lib/report-excel';
import { cn } from '@/lib/utils';
import { useCategoryRecords } from './masters/category-fields';
import { ChangeOwnerDialog } from './masters/change-owner-dialog';
import { GenerateAllDialog } from './masters/generate-all-dialog';
import { ImportMastersDialog } from './masters/import-dialog';
import { archiveMaster, duplicateMaster, forEachMaster, setMasterStatus } from './masters/master-actions';
import { MasterColumnPicker, useMasterColumns } from './masters/master-columns';
import { MasterRowMenu, type MasterRowAction } from './masters/master-row-menu';
import { mastersSheet } from './masters/master-sheet';
import { countOf, ENDING_SOON_DAYS, endsWithin, masterScope } from './masters/master-utils';
import { PersonPicker } from './masters/person-picker';
import { useAccountHeads } from './masters/use-expense-booking';
import { useMastersOverview, type MasterRow } from './masters/use-masters-overview';
import { ReportErrorBanner } from './report-ui';
import { RP_PIN_END, RP_PIN_END_HEAD, RP_PIN_START, RP_PIN_START_HEAD, RpFilterField, RpMoreFilters, RpStatStrip, useRpSeries, type RpFigure } from './rp-ui';
import { useRecurringSortControl } from './use-sort-control';

const ALL = 'all';
const PAGE_SIZE = 50;

/** The quick views, as `?view=` spells them. Each figure above the list opens one of these. */
const VIEWS = [
  { key: 'active', label: 'Active', match: (row: MasterRow) => row.master.status === 'Active' },
  { key: 'draft', label: 'Draft', match: (row: MasterRow) => row.master.status === 'Draft' },
  { key: 'paused', label: 'Paused', match: (row: MasterRow) => row.master.status === 'Paused' },
  { key: 'ending', label: 'Ending soon', match: (row: MasterRow, today: string) => endsWithin(row.master, today, ENDING_SOON_DAYS) },
  // Not generating as it should, or its bills could not be sent to Expenses.
  { key: 'attention', label: 'Need attention', match: (row: MasterRow) => row.issue !== null || row.sendIssue !== null },
  { key: 'all', label: 'All', match: () => true },
] as const;
type ViewKey = (typeof VIEWS)[number]['key'];

/** Every filter below the quick views; each can be set from the address bar under the same name. */
const NO_FILTERS = { category: ALL, owner: '', project: ALL, department: ALL, frequency: ALL, amountType: ALL };
type Filters = typeof NO_FILTERS;
const MORE_FILTERS: Array<keyof Filters> = ['project', 'department', 'frequency', 'amountType'];

/** Worked-out figures the shared sort registry does not list. */
const EXTRA_SORTS = [
  { key: 'nextDue', label: 'Next due', type: 'date' },
  { key: 'monthlyCost', label: 'Monthly cost', type: 'number' },
] as const;

const unique = (values: Array<string | undefined>) => [...new Set(values.filter((value): value is string => Boolean(value)))].sort((a, b) => a.localeCompare(b));

type Asking = { kind: 'archive'; masters: MasterRow[] } | { kind: 'status'; masters: MasterRow[]; next: 'Active' | 'Paused' };

function MasterRegisterView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, users } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const series = useRpSeries();
  const accountHeads = useAccountHeads();
  const { rows, masters, projects, departments, generatedIds, today, loading, error, paymentsError } = useMastersOverview();
  const columnControl = useMasterColumns();
  const categoryRecords = useCategoryRecords();

  // Read once, as the initial state: a user who clears a filter should not have it put back by the
  // address they arrived from.
  const [filters, setFilters] = useState<Filters>(() => {
    const initial = { ...NO_FILTERS };
    for (const key of Object.keys(NO_FILTERS) as Array<keyof Filters>) initial[key] = searchParams?.get(key) || NO_FILTERS[key];
    return initial;
  });
  const [search, setSearch] = useState(() => searchParams?.get('q') || '');
  const [view, setView] = useState<ViewKey>(() => {
    const asked = VIEWS.find((item) => item.key === searchParams?.get('view'));
    return asked?.key ?? (searchParams?.toString() ? 'all' : 'active');
  });
  const [pageAt, setPageAt] = useState(1);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  // What a dialog is about outlives its being open, so its words do not change as it fades out.
  const [asking, setAsking] = useState<Asking | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [ownerFor, setOwnerFor] = useState<MasterRow[]>([]);
  const [ownerOpen, setOwnerOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [exporting, setExporting] = useState(false);

  const organizationId = user?.organizationId || 'default';
  const canAdd = can('Add', 'Recurring Payments.Recurring Masters');
  const canEdit = can('Edit', 'Recurring Payments.Recurring Masters');
  const canDelete = can('Delete', 'Recurring Payments.Recurring Masters');
  const canImport = can('Import', 'Recurring Payments.Recurring Masters') || canAdd;
  const canExport = can('Export', 'Recurring Payments.Recurring Masters') || can('View', 'Recurring Payments.Recurring Masters');
  const canGenerate = can('Add', 'Recurring Payments.Payments');

  /* ── order ── */

  // Opening order from Settings › Field Control › Sort Order; the user can re-sort for themselves.
  const base = useRecurringSortControl('masters');
  const [extraSort, setExtraSort] = useState<SortSetting | null>(null);
  const sortControl: ListSortControlState = {
    sort: extraSort ?? base.sort,
    fields: [...base.fields, ...EXTRA_SORTS],
    atConfiguredDefault: !extraSort && base.atConfiguredDefault,
    setField: (field) => {
      if (EXTRA_SORTS.some((item) => item.key === field)) setExtraSort({ field, direction: 'asc' });
      else {
        setExtraSort(null);
        base.setField(field);
      }
    },
    toggleDirection: () => (extraSort ? setExtraSort({ ...extraSort, direction: extraSort.direction === 'asc' ? 'desc' : 'asc' }) : base.toggleDirection()),
    reset: () => {
      setExtraSort(null);
      base.reset();
    },
  };
  const sortMasters = base.sortRows;
  const sorted = useMemo(() => {
    if (extraSort) {
      const sign = extraSort.direction === 'asc' ? 1 : -1;
      return [...rows].sort((a, b) => {
        if (extraSort.field === 'monthlyCost') return sign * (a.monthlyCost - b.monthlyCost) || a.master.title.localeCompare(b.master.title);
        // Masters with nothing due sink to the bottom whichever way the dates run.
        if (!a.nextDue || !b.nextDue) return Number(!a.nextDue) - Number(!b.nextDue);
        return sign * a.nextDue.localeCompare(b.nextDue);
      });
    }
    const byId = new Map(rows.map((row) => [row.id, row]));
    return sortMasters(rows.map((row) => row.master)).flatMap((master) => byId.get(master.id) ?? []);
  }, [rows, extraSort, sortMasters]);

  /* ── filters ── */

  const matching = useMemo(() => {
    const words = search.trim().toLowerCase();
    const project = projects.find((item) => item.id === filters.project)?.projectName;
    const department = departments.find((item) => item.id === filters.department)?.name;
    return sorted.filter(({ master, ownerName }) => {
      if (filters.category !== ALL && master.category !== filters.category) return false;
      if (filters.owner && master.assignedTo !== filters.owner) return false;
      if (filters.frequency !== ALL && master.frequency !== filters.frequency) return false;
      if (filters.amountType !== ALL && (master.amountType || 'Fixed') !== filters.amountType) return false;
      // A master saved under the old name of a project still belongs to it.
      if (filters.project !== ALL && master.projectId !== filters.project && (!project || master.projectName !== project)) return false;
      if (filters.department !== ALL && master.departmentId !== filters.department && (!department || master.department !== department)) return false;
      return `${master.title} ${master.category} ${master.vendorName} ${master.branchName || ''} ${master.projectName || ''} ${master.department || ''} ${master.accountNumber || ''} ${master.internalReference || ''} ${ownerName}`
        .toLowerCase()
        .includes(words);
    });
  }, [sorted, filters, search, projects, departments]);

  const viewCounts = useMemo(
    () => Object.fromEntries(VIEWS.map((item) => [item.key, matching.filter((row) => item.match(row, today)).length])) as Record<ViewKey, number>,
    [matching, today],
  );
  const current = VIEWS.find((item) => item.key === view) ?? VIEWS[0];
  const visible = useMemo(() => matching.filter((row) => current.match(row, today)), [matching, current, today]);

  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const page = Math.min(pageAt, pages);
  const shown = visible.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  // Only rows still in view are acted on: a tick hidden by a filter must not be paused unseen.
  const selected = visible.filter((row) => ticked.has(row.id));

  const change = (patch: Partial<Filters>) => {
    setFilters((now) => ({ ...now, ...patch }));
    setPageAt(1);
  };
  const openView = (key: ViewKey) => {
    setView(key);
    setPageAt(1);
  };
  const clearFilters = () => {
    setSearch('');
    setFilters(NO_FILTERS);
    setPageAt(1);
  };
  const filterCount = (Object.keys(NO_FILTERS) as Array<keyof Filters>).filter((key) => filters[key] !== NO_FILTERS[key]).length;
  const moreCount = MORE_FILTERS.filter((key) => filters[key] !== ALL).length;

  /* ── selection ── */

  const setTick = (ids: string[], on: boolean) =>
    setTicked((now) => {
      const next = new Set(now);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const shownTicked = shown.filter((row) => ticked.has(row.id)).length;

  /* ── actions ── */

  const ask = (next: Asking) => {
    setAsking(next);
    setAskOpen(true);
  };
  const askOwner = (targets: MasterRow[]) => {
    setOwnerFor(targets);
    setOwnerOpen(true);
  };

  async function applyStatus(targets: MasterRow[], next: 'Active' | 'Paused') {
    if (!user) return;
    const due = targets.filter((row) => row.master.status !== next);
    const result = await forEachMaster(due.map((row) => row.master), (master) => setMasterStatus(master, next, organizationId, user));
    const word = next === 'Active' ? 'activated' : 'paused';
    toast({
      title: result.done ? `${countOf(result.done, 'master')} ${word}` : `Nothing was ${word}`,
      description: result.failed.length
        ? `${result.failed.slice(0, 3).map((item) => `${item.title}: ${item.reason}`).join(' ')}${result.failed.length > 3 ? ` And ${result.failed.length - 3} more.` : ''}`
        : undefined,
      variant: result.failed.length ? 'destructive' : undefined,
    });
    if (result.done) setTicked(new Set());
  }

  async function applyArchive(targets: MasterRow[]) {
    if (!user) return;
    const result = await forEachMaster(targets.map((row) => row.master), (master) => archiveMaster(master, 'master register', organizationId, user));
    toast({
      title: result.done ? 'Master archived' : 'The master was not archived',
      description: result.failed[0]?.reason ?? 'Its payments and history were kept.',
      variant: result.failed.length ? 'destructive' : undefined,
    });
  }

  async function duplicate(master: RecurringPaymentMaster) {
    if (!user) return;
    try {
      const id = await duplicateMaster(master, organizationId, user);
      toast({ title: 'Draft copy created' });
      router.push(`/recurring-payments/masters/${id}/edit`);
    } catch (reason) {
      toast({ title: 'The master was not copied', description: reason instanceof Error ? reason.message : 'Please try again.', variant: 'destructive' });
    }
  }

  function act(action: MasterRowAction, master: RecurringPaymentMaster) {
    const row = rows.find((item) => item.id === master.id);
    if (!row) return;
    if (action === 'duplicate') void duplicate(master);
    else if (action === 'owner') askOwner([row]);
    else if (action === 'archive') ask({ kind: 'archive', masters: [row] });
    else if (master.status === 'Active') ask({ kind: 'status', masters: [row], next: 'Paused' });
    else void applyStatus([row], 'Active');
  }

  async function exportExcel() {
    setExporting(true);
    try {
      const facts = new Map(visible.map((row) => [row.id, row]));
      await exportWorkbook(`recurring-masters-${recurringDateOnly(new Date())}.xlsx`, [
        mastersSheet(
          visible.map((row) => row.master),
          (master) => ({
            nextDue: facts.get(master.id)?.nextDue ?? null,
            monthlyCost: facts.get(master.id)?.monthlyCost ?? 0,
            outstanding: facts.get(master.id)?.outstanding ?? 0,
            expenseDepartment: departments.find((item) => item.id === master.expenseDepartmentId)?.name ?? '',
          }),
          canEdit,
        ),
      ]);
    } catch {
      toast({ title: 'The Excel file could not be made', variant: 'destructive' });
    } finally {
      setExporting(false);
    }
  }

  if (loading) return <RegisterLoading />;

  /* ── figures: always every master, whatever the filters below are set to ── */

  const active = rows.filter((row) => row.master.status === 'Active');
  const monthly = active.reduce((sum, row) => sum + row.monthlyCost, 0);
  const unpriced = active.filter((row) => row.monthlyCost <= 0).length;
  const stopped = active.filter((row) => row.issue).length;
  const unsendable = active.filter((row) => row.sendIssue).length;
  const attention = active.filter((row) => row.issue || row.sendIssue).length;
  const ending = active.filter((row) => endsWithin(row.master, today, ENDING_SOON_DAYS));
  const costNote = unpriced ? `${countOf(unpriced, 'master')} without an amount` : countOf(active.length, 'active master');
  const figures: RpFigure[] = [
    { label: 'Active masters', value: active.length, note: `${rows.length - active.length} not active`, accent: series.blue, href: '/recurring-payments/masters?view=active' },
    { label: 'Monthly cost', value: inrShort(monthly), note: costNote, accent: series.aqua, info: 'What the active masters cost in an average month at their expected amounts. A yearly bill counts as one twelfth, a quarterly one as a third.' },
    { label: 'Yearly cost', value: inrShort(monthly * 12), note: costNote, accent: series.aqua, info: 'Twelve times the monthly cost, for active masters.' },
    {
      label: 'Need attention',
      value: paymentsError ? '—' : attention,
      note: paymentsError
        ? 'Payments could not be read'
        : [stopped ? `${stopped} not generating` : '', unsendable ? `${unsendable} cannot be sent` : ''].filter(Boolean).join(', ') || 'All are up to date',
      accent: series.orange,
      alert: !paymentsError && attention > 0,
      href: '/recurring-payments/masters?view=attention',
      info: 'Active masters whose automatic generation is off, whose end date has passed, that have no start date, or that have a cycle past its day with no payment raised. Also those whose bills could not become a request in Expenses: no project, department or head of account is known, or the department has no serial number there. A master can be both.',
    },
    { label: `Ending in ${ENDING_SOON_DAYS} days`, value: ending.length, note: ending.length ? `${inrShort(ending.reduce((sum, row) => sum + row.monthlyCost * 12, 0))} a year` : 'None', accent: series.orange, href: '/recurring-payments/masters?view=ending' },
  ];

  const colSpan = columnControl.columns.length + 2;
  const emptyMessage = !rows.length
    ? 'No recurring masters yet.'
    : matching.length
      ? `Nothing under “${current.label}”. ${countOf(matching.length, 'master')} ${matching.length === 1 ? 'matches' : 'match'} in other views.`
      : 'No master matches these filters.';
  const empty = (
    <div className="space-y-3 py-6 text-center text-sm text-muted-foreground">
      <p>{emptyMessage}</p>
      {rows.length > 0 && matching.length > 0 && <Button type="button" variant="outline" size="sm" onClick={() => openView('all')}>Show all</Button>}
      {rows.length > 0 && !matching.length && <Button type="button" variant="outline" size="sm" onClick={clearFilters}>Clear filters</Button>}
    </div>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Repeat2}
        breadcrumbs={[{ label: 'Recurring Payments', href: '/recurring-payments' }]}
        title="Recurring Masters"
        actions={
          <>
            {canGenerate && (
              <Button variant="outline" onClick={() => setGenerating(true)}>
                <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
                Generate all
              </Button>
            )}
            {(canImport || canExport) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline">
                    {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <MoreHorizontal className="mr-2 h-4 w-4" aria-hidden="true" />}
                    Excel
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {canExport && (
                    <DropdownMenuItem onSelect={exportExcel} disabled={exporting || !visible.length}>
                      <FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />
                      Export {countOf(visible.length, 'master')}
                    </DropdownMenuItem>
                  )}
                  {canImport && (
                    <DropdownMenuItem onSelect={() => setImporting(true)}>
                      <FileUp className="mr-2 h-4 w-4" aria-hidden="true" />
                      Import masters
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {canAdd && (
              <Button asChild>
                <Link href="/recurring-payments/masters/new">
                  <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                  New master
                </Link>
              </Button>
            )}
          </>
        }
      />
      {error && <ReportErrorBanner message="Some of this list could not be read. Check your connection, or that you still have access, and refresh the page." />}
      {/* The figures link to this same page, so they set its view instead of loading it again. */}
      <div
        onClickCapture={(event) => {
          const link = (event.target as HTMLElement).closest('a');
          const asked = link ? VIEWS.find((item) => item.key === new URL(link.href).searchParams.get('view')) : undefined;
          if (!asked || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          event.stopPropagation();
          clearFilters();
          openView(asked.key);
        }}
      >
        <RpStatStrip label="Masters at a glance" figures={figures} />
      </div>

      <TableCard
        // The table scrolls in its own box (the module stylesheet); the phone cards scroll with the page.
        scroll="natural"
        toolbar={
          <div className="space-y-3">
            <div role="group" aria-label="Quick views" className="flex gap-1 overflow-x-auto pb-0.5">
              {VIEWS.map((item) => (
                <Button
                  key={item.key}
                  type="button"
                  size="sm"
                  variant={item.key === view ? 'secondary' : 'ghost'}
                  aria-pressed={item.key === view}
                  className="shrink-0 gap-1.5"
                  onClick={() => openView(item.key)}
                >
                  {item.label}
                  <span className="tabular-nums text-muted-foreground">{viewCounts[item.key]}</span>
                </Button>
              ))}
            </div>
            <FilterBar
              search={{ value: search, onChange: (value) => { setSearch(value); setPageAt(1); }, placeholder: 'Search masters' }}
              activeCount={filterCount}
              onClear={clearFilters}
              actions={
                <>
                  <ListSortControl control={sortControl} />
                  <MasterColumnPicker control={columnControl} />
                </>
              }
            >
              <Choice label="Category" all="All categories" value={filters.category} options={unique(rows.map((row) => row.master.category))} onChange={(category) => change({ category })} />
              <PersonPicker label="Owner" noneLabel="All owners" value={filters.owner} onChange={(owner) => change({ owner })} users={users} className="sm:max-w-[12rem]" />
              <RpMoreFilters activeCount={moreCount}>
                <RpFilterField label="Project" htmlFor="masters-project">
                  <ScopeChoice
                    id="masters-project"
                    all="All projects"
                    value={filters.project}
                    options={projects.filter((item) => rows.some(({ master }) => master.projectId === item.id || master.projectName === item.projectName)).map((item) => ({ id: item.id, name: item.projectName }))}
                    onChange={(project) => change({ project })}
                  />
                </RpFilterField>
                <RpFilterField label="Department" htmlFor="masters-department">
                  <ScopeChoice
                    id="masters-department"
                    all="All departments"
                    value={filters.department}
                    options={departments.filter((item) => rows.some(({ master }) => master.departmentId === item.id || master.department === item.name)).map((item) => ({ id: item.id, name: item.name }))}
                    onChange={(department) => change({ department })}
                  />
                </RpFilterField>
                <RpFilterField label="Frequency" htmlFor="masters-frequency">
                  <Choice id="masters-frequency" label="Frequency" all="All frequencies" value={filters.frequency} options={unique(rows.map((row) => row.master.frequency))} onChange={(frequency) => change({ frequency })} />
                </RpFilterField>
                <RpFilterField label="Amount type" htmlFor="masters-amount-type">
                  <Choice id="masters-amount-type" label="Amount type" all="All amount types" value={filters.amountType} options={unique(rows.map((row) => row.master.amountType || 'Fixed'))} onChange={(amountType) => change({ amountType })} />
                </RpFilterField>
              </RpMoreFilters>
            </FilterBar>
            {selected.length > 0 && (
              <div role="region" aria-label="Ticked masters" className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted px-3 py-2 text-sm">
                <span className="mr-auto font-medium">{countOf(selected.length, 'master')} ticked</span>
                <Button size="sm" variant="outline" onClick={() => ask({ kind: 'status', masters: selected, next: 'Paused' })} disabled={!selected.some((row) => row.master.status === 'Active')}>
                  <Pause className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />Pause
                </Button>
                <Button size="sm" variant="outline" onClick={() => ask({ kind: 'status', masters: selected, next: 'Active' })} disabled={selected.every((row) => row.master.status === 'Active')}>
                  <Play className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />Activate
                </Button>
                <Button size="sm" variant="outline" onClick={() => askOwner(selected)}>
                  <UserRound className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />Change owner
                </Button>
                <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Clear ticks" onClick={() => setTicked(new Set())}>
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            )}
          </div>
        }
        footer={
          visible.length > 0 ? (
            <div className="space-y-2">
              <p>
                Monthly cost of {countOf(visible.length, 'master')} listed: <b className="font-semibold tabular-nums text-foreground">{currency(visible.reduce((sum, row) => sum + row.monthlyCost, 0))}</b>
              </p>
              {pages > 1 && <Pager page={page} pages={pages} total={visible.length} pageSize={PAGE_SIZE} onPage={setPageAt} />}
            </div>
          ) : undefined
        }
      >
        <Table containerClassName="hidden sm:block">
          <TableHeader>
            <TableRow>
              <TableHead className={RP_PIN_START_HEAD}>
                <span className="flex items-center gap-2.5">
                  {canEdit && (
                    <Checkbox
                      aria-label="Tick every master on this page"
                      checked={shownTicked > 0 && shownTicked === shown.length ? true : shownTicked ? 'indeterminate' : false}
                      onCheckedChange={(value) => setTick(shown.map((row) => row.id), value === true)}
                    />
                  )}
                  Master
                </span>
              </TableHead>
              {columnControl.columns.map((column) => (
                <TableHead key={column.key} className={column.align === 'right' ? 'text-right' : undefined}>{column.label}</TableHead>
              ))}
              <TableHead className={RP_PIN_END_HEAD}><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((row) => (
              <TableRow
                key={row.id}
                className="cursor-pointer"
                data-state={ticked.has(row.id) ? 'selected' : undefined}
                onClick={(event) => {
                  // The row opens the master; the tick, the link and the menu inside it do their own thing.
                  if ((event.target as HTMLElement).closest('a,button,[role=menuitem]')) return;
                  router.push(`/recurring-payments/masters/${row.id}`);
                }}
              >
                <TableCell className={cn(RP_PIN_START, 'font-medium')}>
                  <span className="flex items-center gap-2.5">
                    {canEdit && <Checkbox aria-label={`Tick ${row.master.title}`} checked={ticked.has(row.id)} onCheckedChange={(value) => setTick([row.id], value === true)} />}
                    <Link className="block max-w-[11rem] truncate text-primary hover:underline 2xl:max-w-[20rem]" title={row.master.title} href={`/recurring-payments/masters/${row.id}`}>
                      {row.master.title}
                    </Link>
                  </span>
                </TableCell>
                {columnControl.columns.map((column) => (
                  <TableCell key={column.key} className={cn('whitespace-nowrap', column.align === 'right' && 'text-right tabular-nums')}>
                    {column.cell(row, today)}
                  </TableCell>
                ))}
                <TableCell className={RP_PIN_END}>
                  <MasterRowMenu master={row.master} canEdit={canEdit} canDelete={canDelete} onAction={act} />
                </TableCell>
              </TableRow>
            ))}
            {!visible.length && <TableEmpty colSpan={colSpan}>{empty}</TableEmpty>}
          </TableBody>
        </Table>
        <div className="p-3 sm:hidden">
          <DataList
            cardsOnly
            rows={shown}
            empty={empty}
            columns={[
              { header: 'Master', mobile: 'title', cell: (row) => <Link href={`/recurring-payments/masters/${row.id}`} className="hover:underline">{row.master.title}</Link> },
              { header: 'Vendor', mobile: 'title', cell: (row) => row.master.vendorName },
              { header: 'Status', mobile: 'aside', cell: (row) => <StatusBadge status={row.master.status} /> },
              { header: 'Amount', cell: (row) => (Number(row.master.amount) > 0 ? currency(row.master.amount) : 'Not set') },
              { header: 'Monthly cost', align: 'right', cell: (row) => (row.monthlyCost > 0 ? currency(row.monthlyCost) : 'Not set') },
              { header: 'Next due', cell: (row) => formatDay(row.nextDue) },
              { header: 'Frequency', align: 'right', cell: (row) => row.master.frequency },
              { header: 'Owner', cell: (row) => row.ownerName || 'Unassigned' },
              { header: 'Project or branch', align: 'right', cell: (row) => masterScope(row.master) },
              {
                header: 'Actions',
                mobile: 'footer',
                cell: (row) => (
                  <span className="flex w-full items-center justify-between">
                    {canEdit ? (
                      <label className="flex min-h-11 items-center gap-2 text-sm">
                        <Checkbox checked={ticked.has(row.id)} onCheckedChange={(value) => setTick([row.id], value === true)} />
                        Tick
                      </label>
                    ) : <span />}
                    <span className="flex-none"><MasterRowMenu master={row.master} canEdit={canEdit} canDelete={canDelete} onAction={act} /></span>
                  </span>
                ),
              },
            ]}
          />
        </div>
      </TableCard>

      <ConfirmDialog
        open={askOpen}
        onOpenChange={setAskOpen}
        destructive={asking?.kind === 'archive'}
        title={
          asking?.kind === 'archive'
            ? `Archive ${asking.masters[0].master.title}?`
            : `${asking?.next === 'Active' ? 'Activate' : 'Pause'} ${asking?.masters.length === 1 ? asking.masters[0].master.title : countOf(asking?.masters.length ?? 0, 'master')}?`
        }
        description={
          asking?.kind === 'archive'
            ? 'It leaves the register and raises no more payments. Payments already raised, and its history, are kept.'
            : asking?.next === 'Active'
              ? 'Payments will be raised from the next run. A master with a required field missing is left as it is.'
              : 'No new payments are raised while it is paused. Payments already raised carry on.'
        }
        confirmLabel={asking?.kind === 'archive' ? 'Archive' : asking?.next === 'Active' ? 'Activate' : 'Pause'}
        onConfirm={async () => {
          if (asking?.kind === 'archive') await applyArchive(asking.masters);
          else if (asking) await applyStatus(asking.masters, asking.next);
        }}
      />
      <ChangeOwnerDialog
        open={ownerOpen}
        onOpenChange={setOwnerOpen}
        masters={ownerFor.map((row) => row.master)}
        openPayments={ownerFor.flatMap((row) => row.payments.filter(isOpenObligation))}
        onDone={() => setTicked(new Set())}
      />
      {canGenerate && <GenerateAllDialog open={generating} onOpenChange={setGenerating} masters={masters} generatedIds={generatedIds} />}
      {canImport && (
        <ImportMastersDialog
          open={importing}
          onOpenChange={setImporting}
          masters={masters}
          lists={{ users, projects, departments, accountHeads, categories: unique([...DEFAULT_PAYMENT_CATEGORIES, ...categoryRecords.filter((item) => item.active !== false).map((item) => item.name), ...rows.map((row) => row.master.category)]) }}
          onImported={() => openView('draft')}
        />
      )}
    </div>
  );
}

function Choice({ id, label, all, value, options, onChange }: { id?: string; label: string; all: string; value: string; options: string[]; onChange: (value: string) => void }) {
  return <ScopeChoice id={id} label={label} all={all} value={value} options={options.map((name) => ({ id: name, name }))} onChange={onChange} />;
}

function ScopeChoice({ id, label, all, value, options, onChange }: { id?: string; label?: string; all: string; value: string; options: Array<{ id: string; name: string }>; onChange: (value: string) => void }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-label={label} className="min-w-0 text-left [&>span]:truncate"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{all}</SelectItem>
        {options.map((option) => <SelectItem key={option.id} value={option.id}>{option.name}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function RegisterLoading() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-label="Loading masters">
      <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
    </div>
  );
}

/**
 * Next requires a Suspense boundary around any client component reading the query string, or the
 * production build fails on this route.
 */
export default function RecurringMasterRegister() {
  return (
    <Suspense fallback={<RegisterLoading />}>
      <MasterRegisterView />
    </Suspense>
  );
}
