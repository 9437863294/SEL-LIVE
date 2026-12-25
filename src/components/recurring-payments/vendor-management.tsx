'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FileSpreadsheet, Loader2, MoreHorizontal, Plus, Upload, Users } from 'lucide-react';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { FilterBar } from '@/components/shared/filter-bar';
import { ListSortControl } from '@/components/shared/list-sort-control';
import { PageHeader } from '@/components/shared/page-header';
import { Pager } from '@/components/shared/pager';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { currency, maskAccount, recurringDateOnly } from '@/lib/recurring-payments';
import { financialYearOf, formatDay } from '@/lib/recurring-payments-analytics';
import { exportWorkbook } from '@/lib/report-excel';
import { ReportErrorBanner } from './report-ui';
import { RP_PIN_END, RP_PIN_END_HEAD, RP_PIN_START, RP_PIN_START_HEAD, RpEmpty, RpFindings, RpStatStrip, useRpSeries, type RpFinding } from './rp-ui';
import { useFieldControl } from './use-field-control';
import { useMasters, useObligations, useToday } from './use-rp-data';
import { useRecurringSortControl } from './use-sort-control';
import { ColumnPicker, QuickViews, RowLink, useColumnChoice } from './vendors/register-parts';
import { useVendors, vendorFigures, type VendorFigures } from './vendors/vendor-data';
import { VendorImportDialog } from './vendors/vendor-import-dialog';
import { duplicateVendorGroups, missingVendorDetails, type RecurringVendor } from './vendors/vendor-rules';

export type { RecurringVendor } from './vendors/vendor-rules';

const PAGE_SIZE = 50;
const ALL = 'all';

type View = 'active' | 'overdue' | 'missing' | 'inactive' | 'all';
const VIEWS: Array<{ value: View; label: string }> = [
  { value: 'active', label: 'Active' },
  { value: 'overdue', label: 'With overdue' },
  { value: 'missing', label: 'Details missing' },
  { value: 'inactive', label: 'Inactive' },
  { value: 'all', label: 'All' },
];

interface VendorRow extends RecurringVendor {
  figures: VendorFigures;
  missing: string[];
}

const isActive = (vendor: RecurringVendor) => vendor.status !== 'Inactive';
/** What each quick view holds. The strip's figures count with the same tests, so a figure opens exactly its rows. */
const IN_VIEW: Record<View, (row: VendorRow) => boolean> = {
  active: isActive,
  overdue: (row) => row.figures.overdueCount > 0,
  missing: (row) => isActive(row) && row.missing.length > 0,
  inactive: (row) => !isActive(row),
  all: () => true,
};

type OptionalColumn = 'category' | 'gstin' | 'contact' | 'paid' | 'outstanding' | 'nextDue' | 'code' | 'pan' | 'mobile' | 'email' | 'overdue' | 'masters' | 'bank' | 'account' | 'ifsc' | 'terms' | 'missing';
const OPTIONAL_COLUMNS: Array<{ key: OptionalColumn; label: string }> = [
  { key: 'category', label: 'Category' },
  { key: 'gstin', label: 'GSTIN' },
  { key: 'contact', label: 'Contact' },
  { key: 'paid', label: 'Paid this year' },
  { key: 'outstanding', label: 'Outstanding' },
  { key: 'nextDue', label: 'Next due' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'masters', label: 'Active masters' },
  { key: 'code', label: 'Code' },
  { key: 'pan', label: 'PAN' },
  { key: 'mobile', label: 'Mobile' },
  { key: 'email', label: 'Email' },
  { key: 'terms', label: 'Payment terms' },
  { key: 'bank', label: 'Bank' },
  { key: 'account', label: 'Account' },
  { key: 'ifsc', label: 'IFSC' },
  { key: 'missing', label: 'Details missing' },
];
const HIDDEN_AT_FIRST: OptionalColumn[] = ['overdue', 'masters', 'code', 'pan', 'mobile', 'email', 'terms', 'bank', 'account', 'ifsc', 'missing'];

const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`;
/** Tighter than the app's cells: nine columns have to fit beside the sidebar at 1440px. */
const CELL = 'px-2.5';

export default function VendorManagement() {
  const router = useRouter();
  const params = useSearchParams();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const series = useRpSeries();
  const { today } = useToday();
  const { field } = useFieldControl('vendor');
  const vendors = useVendors();
  const obligations = useObligations();
  const masters = useMasters();
  const sortControl = useRecurringSortControl('vendors');
  const sortVendorRows = sortControl.sortRows;
  const columnChoice = useColumnChoice<OptionalColumn>('recurring-payments:vendors:hidden', HIDDEN_AT_FIRST);
  const [search, setSearch] = useState(() => params?.get('q') ?? '');
  const [category, setCategory] = useState(() => params?.get('category') || ALL);
  const [page, setPage] = useState(1);
  const [importing, setImporting] = useState(false);
  const canAdd = can('Add', 'Recurring Payments.Vendors');
  const canEdit = can('Edit', 'Recurring Payments.Vendors');

  // The view lives in the address, so the strip's figures can link to it and Back returns to it.
  const asked = params?.get('view');
  const view: View = VIEWS.find((item) => item.value === asked)?.value ?? 'active';
  const setView = (next: View) => {
    const query = new URLSearchParams(params?.toString() ?? '');
    query.set('view', next);
    setPage(1);
    router.replace(`/recurring-payments/vendors?${query.toString()}`, { scroll: false });
  };

  const { figuresFor, unknown } = useMemo(
    () => vendorFigures(vendors.rows, obligations.rows, obligations.all, masters.rows, today),
    [vendors.rows, obligations.rows, obligations.all, masters.rows, today],
  );
  const shows = { gstin: field('gstin').visible, pan: field('pan').visible, maskedAccountNumber: field('maskedAccountNumber').visible, ifsc: field('ifsc').visible };
  const rows: VendorRow[] = vendors.rows.map((vendor) => ({ ...vendor, status: vendor.status || 'Active', figures: figuresFor(vendor.id), missing: missingVendorDetails(vendor, (key) => shows[key]) }));

  const categories = [...new Set(vendors.rows.map((vendor) => vendor.category?.trim()).filter((name): name is string => Boolean(name)))].sort((a, b) => a.localeCompare(b));
  const needle = search.trim().toLowerCase();
  const matching = rows.filter(
    (row) =>
      (category === ALL || (row.category?.trim() || '') === category) &&
      (!needle ||
        [row.name, row.code, row.category, row.gstin, row.pan, row.contactPerson, row.mobile, row.email, ...(row.previousNames ?? [])].join(' ').toLowerCase().includes(needle)),
  );
  const visible = sortVendorRows(matching.filter(IN_VIEW[view]));
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const shown = visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  if (vendors.loading) return <div className="flex min-h-[50vh] items-center justify-center"><Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-label="Loading vendors" /></div>;

  // The strip counts what the search and category leave, as the quick views do: its links keep both.
  const total = (pick: (figures: VendorFigures) => number, from: VendorRow[] = matching) => from.reduce((sum, row) => sum + pick(row.figures), 0);
  const overdueRows = matching.filter(IN_VIEW.overdue);
  const missingRows = matching.filter(IN_VIEW.missing);
  const financialYear = financialYearOf(today);
  const figuresReady = !obligations.loading && !obligations.error;
  const mastersReady = !masters.loading && !masters.error;
  const money = (value: number) => (figuresReady ? currency(value) : obligations.error ? 'Not available' : '…');
  const cellMoney = (value: number) => (figuresReady ? currency(value) : '—');

  const optional: Record<OptionalColumn, ListColumn<VendorRow>> = {
    category: { header: 'Category', className: CELL, cell: (row) => <span className="block max-w-[8.5rem] truncate" title={row.category}>{row.category || '—'}</span> },
    gstin: { header: 'GSTIN', className: CELL, cell: (row) => <span className="whitespace-nowrap">{row.gstin || '—'}</span> },
    contact: { header: 'Contact', className: CELL, cell: (row) => <span className="block max-w-[7rem] truncate" title={row.contactPerson}>{row.contactPerson || '—'}</span> },
    paid: { header: 'Paid this year', align: 'right', className: CELL, cell: (row) => cellMoney(row.figures.paidThisYear) },
    outstanding: { header: 'Outstanding', align: 'right', className: CELL, cell: (row) => cellMoney(row.figures.outstanding) },
    nextDue: { header: 'Next due', className: CELL, cell: (row) => <span className="whitespace-nowrap">{figuresReady ? formatDay(row.figures.nextDue) : '—'}</span> },
    overdue: { header: 'Overdue', align: 'right', className: CELL, cell: (row) => <span className={row.figures.overdue > 0 ? 'font-semibold text-rose-700' : undefined}>{cellMoney(row.figures.overdue)}</span> },
    masters: { header: 'Active masters', align: 'right', className: CELL, cell: (row) => (mastersReady ? row.figures.activeMasters : '—') },
    code: { header: 'Code', className: CELL, cell: (row) => row.code || '—' },
    pan: { header: 'PAN', className: CELL, cell: (row) => row.pan || '—' },
    mobile: { header: 'Mobile', className: CELL, cell: (row) => <span className="whitespace-nowrap">{row.mobile || '—'}</span> },
    email: { header: 'Email', className: CELL, cell: (row) => <span className="block max-w-[12rem] truncate" title={row.email}>{row.email || '—'}</span> },
    terms: { header: 'Payment terms', className: CELL, cell: (row) => <span className="block max-w-[9rem] truncate" title={row.paymentTerms}>{row.paymentTerms || '—'}</span> },
    bank: { header: 'Bank', className: CELL, cell: (row) => <span className="block max-w-[10rem] truncate" title={row.bankName}>{row.bankName || '—'}</span> },
    account: { header: 'Account', className: CELL, cell: (row) => <span className="whitespace-nowrap">{maskAccount(row.maskedAccountNumber) || '—'}</span> },
    ifsc: { header: 'IFSC', className: CELL, cell: (row) => row.ifsc || '—' },
    missing: { header: 'Details missing', className: CELL, cell: (row) => <span className="whitespace-nowrap">{row.missing.join(', ') || '—'}</span> },
  };
  const columns: Array<ListColumn<VendorRow>> = [
    {
      header: 'Vendor',
      mobile: 'title',
      className: `${CELL} ${RP_PIN_START}`,
      headClassName: RP_PIN_START_HEAD,
      cell: (row) => (
        <RowLink href={`/recurring-payments/vendors/${row.id}`} title={row.name} className="block max-w-[13rem] truncate font-medium hover:underline">
          {row.name}
        </RowLink>
      ),
    },
    ...OPTIONAL_COLUMNS.filter((column) => columnChoice.isShown(column.key)).map((column) => optional[column.key]),
    { header: 'Status', mobile: 'aside', className: CELL, cell: (row) => <StatusBadge status={row.status} /> },
    {
      header: 'Actions',
      mobile: 'omit',
      className: `${CELL} ${RP_PIN_END}`,
      headClassName: RP_PIN_END_HEAD,
      cell: (row) => (
        // The row opens the vendor; its menu must not.
        <span onClick={(event) => event.stopPropagation()}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={`Actions for ${row.name}`}>
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild><Link href={`/recurring-payments/vendors/${row.id}`}>Open</Link></DropdownMenuItem>
              <DropdownMenuItem asChild><Link href={`/recurring-payments/vendors/${row.id}?tab=payments`}>Payments</Link></DropdownMenuItem>
              <DropdownMenuItem asChild><Link href={`/recurring-payments/vendors/${row.id}?tab=statement`}>Statement</Link></DropdownMenuItem>
              {canEdit && <DropdownMenuItem asChild><Link href={`/recurring-payments/vendors/${row.id}/edit`}>Edit</Link></DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      ),
    },
  ];

  const findings: RpFinding[] = [];
  if (figuresReady && mastersReady) {
    unknown.slice(0, 3).forEach((entry) =>
      findings.push({
        key: `unknown-${entry.name}`,
        tone: 'warning',
        title: `“${entry.name}” is not in this register`,
        detail: [entry.masters && count(entry.masters, 'master'), entry.payments && count(entry.payments, 'payment'), entry.outstanding > 0 && `${currency(entry.outstanding)} outstanding`].filter(Boolean).join(', '),
        action: canAdd ? <Button asChild size="sm" variant="outline"><Link href={`/recurring-payments/vendors/new?name=${encodeURIComponent(entry.name)}`}>Add vendor</Link></Button> : undefined,
      }),
    );
    if (unknown.length > 3) findings.push({ key: 'unknown-more', tone: 'info', title: `${count(unknown.length - 3, 'more name')} not in this register`, detail: unknown.slice(3).map((entry) => entry.name).join(', ') });
  }
  duplicateVendorGroups(vendors.rows).slice(0, 3).forEach((group) =>
    findings.push({ key: `duplicate-${group.vendors.map((vendor) => vendor.id).join('-')}`, tone: 'warning', title: `${group.vendors.length} vendors have ${group.reason}`, detail: group.vendors.map((vendor) => vendor.name).join(', ') }),
  );

  async function exportExcel() {
    try {
      await exportWorkbook(`recurring-payment-vendors-${recurringDateOnly(new Date())}.xlsx`, [{
        name: 'Vendors',
        // The import reads these headings, so a file can be exported, extended and imported again.
        columns: [
          { header: 'Vendor name', key: 'name', width: 34 },
          { header: 'Code', key: 'code', width: 12 },
          { header: 'Category', key: 'category', width: 22 },
          { header: 'GSTIN', key: 'gstin', width: 20 },
          { header: 'PAN', key: 'pan', width: 14 },
          { header: 'Contact person', key: 'contactPerson', width: 22 },
          { header: 'Mobile', key: 'mobile', width: 16 },
          { header: 'Email', key: 'email', width: 28 },
          { header: 'Payment terms', key: 'paymentTerms', width: 20 },
          { header: 'Bank name', key: 'bankName', width: 24 },
          { header: 'Account number', key: 'account', width: 18 },
          { header: 'IFSC', key: 'ifsc', width: 14 },
          { header: 'Address', key: 'address', width: 36 },
          { header: 'Status', key: 'status', width: 12 },
          { header: 'Active masters', key: 'activeMasters', width: 14 },
          { header: `Paid in FY ${financialYear}`, key: 'paid', width: 18, numFmt: '#,##0.00' },
          { header: 'Outstanding', key: 'outstanding', width: 16, numFmt: '#,##0.00' },
          { header: 'Overdue', key: 'overdue', width: 16, numFmt: '#,##0.00' },
          { header: 'Next due', key: 'nextDue', width: 14 },
          { header: 'Details missing', key: 'missing', width: 28 },
        ],
        rows: visible.map((row) => ({
          name: row.name, code: row.code || '', category: row.category || '', gstin: row.gstin || '', pan: row.pan || '', contactPerson: row.contactPerson || '', mobile: row.mobile || '',
          email: row.email || '', paymentTerms: row.paymentTerms || '', bankName: row.bankName || '', account: maskAccount(row.maskedAccountNumber), ifsc: row.ifsc || '', address: row.address || '',
          status: row.status, activeMasters: mastersReady ? row.figures.activeMasters : 'Not available',
          // A read that failed must not reach a spreadsheet as a column of zeros.
          paid: figuresReady ? row.figures.paidThisYear : 'Not available', outstanding: figuresReady ? row.figures.outstanding : 'Not available', overdue: figuresReady ? row.figures.overdue : 'Not available',
          nextDue: figuresReady ? row.figures.nextDue : 'Not available', missing: row.missing.join(', '),
        })),
      }]);
    } catch {
      toast({ title: 'The Excel file could not be made', variant: 'destructive' });
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Vendors"
        icon={Users}
        breadcrumbs={[{ label: 'Recurring Payments', href: '/recurring-payments' }]}
        actions={canAdd ? (
          <>
            <Button variant="outline" onClick={() => setImporting(true)}><Upload className="mr-2 h-4 w-4" aria-hidden="true" />Import</Button>
            <Button asChild><Link href="/recurring-payments/vendors/new"><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add vendor</Link></Button>
          </>
        ) : undefined}
      />
      {(vendors.error || obligations.error || masters.error) && <ReportErrorBanner message="Some of this page could not be loaded. Check your connection, or that you still have access, and reload the page." />}
      <RpStatStrip
        label="Vendor figures"
        figures={[
          { label: 'Active vendors', value: matching.filter(IN_VIEW.active).length, note: `of ${count(matching.length, 'vendor')}`, accent: series.blue, href: '/recurring-payments/vendors?view=active' },
          { label: 'Paid this year', value: money(total((figures) => figures.paidThisYear)), note: `FY ${financialYear}`, accent: series.aqua, info: 'Amounts paid to the vendors listed here since 1 April, by the date of the latest payment. TDS is not included. Cancelled, waived and rejected payments are left out.' },
          { label: 'Outstanding', value: money(total((figures) => figures.outstanding)), note: count(matching.filter((row) => row.figures.outstanding > 0).length, 'vendor'), accent: series.orange, info: 'Still to be paid on open payments: the bill once it is received, the expected amount before that.' },
          { label: 'Overdue', value: money(total((figures) => figures.overdue)), note: count(overdueRows.length, 'vendor'), accent: '#e11d48', alert: overdueRows.length > 0, href: '/recurring-payments/vendors?view=overdue' },
          { label: 'Details missing', value: missingRows.length, note: 'active vendors', accent: series.muted, href: '/recurring-payments/vendors?view=missing', info: 'Active vendors without a GSTIN or PAN, a bank account number or an IFSC. A GSTIN is enough by itself, because it contains the PAN. A field hidden in Field Control is not counted.' },
        ]}
      />
      <TableCard
        title="Vendor register"
        description="Payments and masters are matched to a vendor by name. Next due is the next open payment, or the next bill an active master will raise."
        descriptionAs="info"
        count={visible.length}
        total={vendors.rows.length}
        noun="vendor"
        scroll="natural"
        toolbar={
          <div className="space-y-2.5">
            <QuickViews value={view} onChange={setView} views={VIEWS.map((item) => ({ ...item, count: matching.filter(IN_VIEW[item.value]).length }))} />
            <FilterBar
              search={{ value: search, onChange: (value) => { setSearch(value); setPage(1); }, placeholder: 'Search name, GSTIN, contact…' }}
              activeCount={category === ALL ? 0 : 1}
              onClear={() => { setSearch(''); setCategory(ALL); setPage(1); }}
              actions={
                <>
                  <ColumnPicker columns={OPTIONAL_COLUMNS} choice={columnChoice} />
                  <Button variant="outline" onClick={exportExcel} disabled={!visible.length}><FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />Excel</Button>
                </>
              }
            >
              <Select value={category} onValueChange={(value) => { setCategory(value); setPage(1); }}>
                <SelectTrigger aria-label="Category"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All categories</SelectItem>
                  {[...new Set([...categories, ...(category === ALL ? [] : [category])])].map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
                </SelectContent>
              </Select>
              <ListSortControl control={sortControl} />
            </FilterBar>
          </div>
        }
        footer={visible.length > PAGE_SIZE ? <Pager page={currentPage} pages={pages} total={visible.length} pageSize={PAGE_SIZE} onPage={setPage} /> : undefined}
      >
        <div className="max-sm:p-3">
          <DataList
            rows={shown}
            columns={columns}
            frameless
            cardHref={(row) => `/recurring-payments/vendors/${row.id}`}
            onRowClick={(row) => router.push(`/recurring-payments/vendors/${row.id}`)}
            empty={
              <RpEmpty className="m-3 flex-col gap-3">
                <span>{vendors.error ? 'The vendors could not be loaded.' : vendors.rows.length ? 'No vendors match here.' : 'No vendors yet.'}</span>
                {view !== 'all' && matching.length > 0 && <Button type="button" size="sm" variant="outline" onClick={() => setView('all')}>Show all {count(matching.length, 'matching vendor')}</Button>}
              </RpEmpty>
            }
          />
        </div>
      </TableCard>
      {findings.length > 0 && <RpFindings findings={findings} empty="Every name in use is in the register." info="Names used on masters and payments that match no vendor here, and vendors that look like one another." />}
      {canAdd && <VendorImportDialog open={importing} onOpenChange={setImporting} vendors={vendors.rows} />}
    </div>
  );
}
