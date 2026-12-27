'use client';

/**
 * Bill Register (`/bill-tracking/bills`) and Outstanding (`/bill-tracking/outstanding`).
 *
 * One component, two presets: the register lists every bill; Outstanding lists only bills with
 * something left to collect, with ageing, follow-up and promise columns and the quick-filter chips,
 * over every year unless one is chosen. Paging, sorting and filtering all happen on the server; the
 * strip above the table shows totals over everything the filters match, not just the page on screen.
 *
 * The columns shown at first all fit a 1440px screen; the rest are in the Columns menu.
 */

import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CalendarClock, Clock, HandCoins, PhoneCall, Plus, ReceiptIndianRupee, UserCheck } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { ClampedText } from '@/components/shared/clamped-text';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { PageHeader } from '@/components/shared/page-header';
import { PM_DIALOG } from '@/components/project-management/pm-shell';
import { useToast } from '@/hooks/use-toast';
import { categoryName } from '@/lib/bill-tracking/categories';
import { receiptBlockReason } from '@/lib/bill-tracking/certification';
import { certificationBlocked, stepLabel, stepPermissionText, waitingFor } from '@/lib/bill-tracking/workflow';
import { LEGACY_EXPORT_HEADERS, legacyExportRows } from '@/lib/bill-tracking/legacy-export';
import { exportWorkbook } from '@/lib/report-excel';
import { isHeldAsRetention } from '@/lib/bill-tracking/calculations';
import { GST_TYPE_LABELS, type Bill } from '@/lib/bill-tracking/types';
import type { BillTotals } from '@/lib/bill-tracking/reports';

import { btFetch, useBtQuery, useLookups, useBt, useWorkflowActor } from './bt-client';
import { BillFilterBar, FilterChips, OUTSTANDING_CHIPS, useAppliedFilters, useBalanceYear, useUrlFilters, type FilterScope } from './bt-filters';
import { PersonSelect, WeekSelect } from './bt-pickers';
import { BtTable, Pager, type BtColumn } from './bt-table';
import CertificationRegister, { RegisterViewTabs, type RegisterView } from './certification-register';
import { AgeingBadge, Amount, BtEmpty, BtError, BtLoading, ExportMenu, FormField, NotRaisedYet, PICKERS_SCROLL, PaymentStatusBadge, RunningNumber, ShortDate, StatStrip, TransactionTypeText, TruncatedText, WorkflowStatusBadge, dateText, paymentStatusText, percentText, type ExportColumn } from './bt-ui';

export interface BillRow extends Bill {
  ageingDays: number;
  ageingBucket: string;
  overdue: boolean;
  commitmentMissed: boolean;
}

interface ListResponse {
  rows: BillRow[];
  page: number;
  pages: number;
  pageSize: number;
  total: number;
  totals: BillTotals;
  asOf: string;
}

export function billReference(bill: Pick<Bill, 'gstInvoiceNumber' | 'billSerialNumber' | 'id'>) {
  return bill.gstInvoiceNumber || bill.billSerialNumber || bill.id.slice(0, 8);
}

/** The totals over every bill the filters match. `raisedHref` opens those of them not yet raised. */
export function TotalsStrip({ totals, raisedHref }: { totals: BillTotals; raisedHref?: string }) {
  return (
    <StatStrip
      items={[
        { label: 'Bills', value: totals.count.toLocaleString('en-IN') },
        { label: 'Gross', value: <Amount value={totals.gross} compact /> },
        { label: 'Net receivable', value: <Amount value={totals.net} compact /> },
        { label: 'Received', value: <Amount value={totals.received} compact />, tone: 'text-emerald-700' },
        { label: 'Outstanding', value: <Amount value={totals.outstanding} compact />, tone: 'text-rose-700' },
        ...(totals.unraisedCount
          ? [{ label: 'Not yet raised', value: <Amount value={totals.unraisedNet} compact />, tone: 'text-amber-700', hint: `${totals.unraisedCount.toLocaleString('en-IN')} bill${totals.unraisedCount === 1 ? '' : 's'}`, href: raisedHref, info: 'Bills still being prepared. They are in the net receivable, but not in the outstanding: the client has not been sent them.' }]
          : []),
        { label: 'Collection %', value: percentText(totals.collectionPercent) },
      ]}
    />
  );
}

/** Which filters each page applies: the certification filter belongs to the certification views. */
const REGISTER_SCOPE: FilterScope = { hide: ['cert'] };
const OUTSTANDING_SCOPE: FilterScope = { hide: ['cert', 'raised', 'open'] };

type BulkAction = 'assign_owner' | 'set_target_week' | 'set_next_follow_up' | 'set_expected_date';

export default function BillRegister({ mode = 'all' }: { mode?: 'all' | 'outstanding' }) {
  const lookups = useLookups();
  const { can } = useBt();
  const { toast } = useToast();
  const outstanding = mode === 'outstanding';
  const balanceYear = useBalanceYear();
  const filters = useUrlFilters({ defaultFy: outstanding ? balanceYear : undefined });
  const scope = outstanding ? OUTSTANDING_SCOPE : REGISTER_SCOPE;
  const applied = useAppliedFilters(filters, scope);
  const actor = useWorkflowActor();
  // "Waiting for me": bills whose next stage is this person's. Someone in only through Settings →
  // Workflow sees nothing else.
  const mine = lookups.workflowOnly || filters.get('mine') === '1';
  // The register's certification views (Outstanding has none).
  const requestedView = filters.get('view');
  const view: RegisterView = !outstanding && (requestedView === 'certified' || requestedView === 'compare') ? requestedView : 'raised';
  const sort = filters.get('sort') || (outstanding ? 'ageing' : 'billDate');
  const dir = (filters.get('dir') || 'desc') as 'asc' | 'desc';
  const page = Number(filters.get('page')) || 1;
  const pageSize = Number(filters.get('pageSize')) || 25;
  const query = filters.apiQuery({ sort, dir, page, pageSize, open: outstanding ? '1' : undefined, mine: mine ? '1' : undefined });
  const { data, loading, error, reload } = useBtQuery<ListResponse>(view === 'raised' ? `bills?${query}` : null);
  // The bills ticked belong to the list they were ticked in: they stay from page to page, and go as
  // soon as a filter changes, so a bulk action never reaches bills no longer listed.
  const list = new URLSearchParams(query);
  for (const key of ['page', 'pageSize', 'sort', 'dir']) list.delete(key);
  const listKey = list.toString();
  const [selection, setSelection] = useState<{ list: string; ids: Set<string> }>({ list: listKey, ids: new Set() });
  const selected = selection.list === listKey ? selection.ids : new Set<string>();
  const setSelected = (ids: Set<string>) => setSelection({ list: listKey, ids });
  const [bulk, setBulk] = useState<BulkAction | null>(null);
  const settings = lookups.config.settings;
  const buckets = settings.ageingBuckets;

  const actionsOf = (bill: BillRow) => {
    const owed = bill.outstandingAmount > 0 && !bill.unraised;
    const blocked = receiptBlockReason(bill, settings);
    const receive = owed && !blocked && can('Collections', 'Add', bill.projectId);
    const certify = owed && blocked && certificationBlocked(bill, settings, actor) === null;
    const followUp = outstanding && can('Follow-ups', 'Add', bill.projectId);
    if (!receive && !certify && !followUp) return null;
    return (
      <div className="flex justify-end gap-1">
        {receive ? (
          <Button asChild size="sm" variant="outline" className="h-7 px-1.5 text-xs max-sm:h-9 max-sm:px-3">
            <Link href={`/bill-tracking/collections/new?bill=${bill.id}`}>Receive</Link>
          </Button>
        ) : null}
        {certify ? (
          <Button asChild size="sm" variant="ghost" className="h-7 px-1.5 text-xs text-amber-800 max-sm:h-9 max-sm:px-3" title="Payment waits for the client's certification">
            <Link href={`/bill-tracking/bills/${bill.id}/certify`}>Certify</Link>
          </Button>
        ) : null}
        {followUp ? (
          <Button asChild size="sm" variant="ghost" className="h-7 px-1.5 text-xs max-sm:h-9 max-sm:px-3" title="Add a follow-up">
            <Link href={`/bill-tracking/bills/${bill.id}?tab=followup`}>
              <PhoneCall className="h-3.5 w-3.5 max-sm:mr-1.5" aria-hidden="true" />
              <span className="sm:sr-only">Follow-up</span>
            </Link>
          </Button>
        ) : null}
      </div>
    );
  };

  const totals = data?.totals;
  /** A phone card's six facts are not the same on the two pages. */
  const fact = (on: 'register' | 'outstanding' | 'both') => (on === 'both' || (on === 'outstanding') === outstanding ? 'detail' : 'more');
  const columns: BtColumn<BillRow>[] = [
    {
      key: 'invoice',
      header: 'GST invoice',
      pinned: true,
      mobile: 'title',
      sortKey: 'gstInvoiceNumber',
      cell: (bill) => (
        <span className="inline-flex flex-wrap items-baseline gap-x-2">
          <Link href={`/bill-tracking/bills/${bill.id}`} className={bill.gstInvoiceNumber ? 'whitespace-nowrap font-medium text-emerald-700 hover:underline' : 'font-medium text-slate-500 hover:underline'}>
            {bill.gstInvoiceNumber || 'NA'}
          </Link>
          <span className="sm:hidden">
            <TransactionTypeText type={bill.transactionType} />
          </span>
        </span>
      ),
      total: 'Total',
    },
    { key: 'txn', header: 'Type', mobile: 'omit', defaultHidden: outstanding, cell: (bill) => <TransactionTypeText type={bill.transactionType} /> },
    { key: 'bill', header: 'Bill no.', sortKey: 'billSerialNumber', defaultHidden: true, mobile: 'more', cell: (bill) => <RunningNumber text={bill.billSerialNumber} className="text-xs text-slate-600" /> },
    { key: 'date', header: 'Date', sortKey: 'billDate', sortType: 'date', defaultHidden: outstanding, mobile: fact('register'), cell: (bill) => <ShortDate value={bill.billDate} /> },
    { key: 'project', header: 'Project', sortKey: 'projectNameSnapshot', mobile: fact('both'), className: 'sm:min-w-[7.5rem]', cell: (bill) => <ClampedText text={bill.projectNameSnapshot} lines={2} /> },
    { key: 'client', header: 'Client', defaultHidden: !outstanding, mobile: fact('outstanding'), className: 'sm:min-w-[6.5rem]', cell: (bill) => <ClampedText text={bill.clientNameSnapshot} lines={2} /> },
    { key: 'type', header: 'Sub category', defaultHidden: outstanding, mobile: fact('register'), cell: (bill) => <ClampedText text={bill.billTypeName} lines={2} className="text-[11px]" /> },
    { key: 'category', header: 'Main category', defaultHidden: true, mobile: 'more', cell: (bill) => <ClampedText text={categoryName(bill.billCategory, lookups.config.billCategories, bill.billCategoryName)} lines={2} className="text-[11px]" /> },
    { key: 'taxable', header: 'Taxable', align: 'right', sortKey: 'taxableAmount', defaultHidden: true, mobile: 'more', cell: (bill) => <Amount value={bill.taxableAmount} whole signed />, total: <Amount value={totals?.taxable} whole /> },
    { key: 'gst', header: 'GST', align: 'right', defaultHidden: true, mobile: 'more', cell: (bill) => <Amount value={bill.gstAmount} whole signed />, total: <Amount value={totals?.gst} whole /> },
    { key: 'gstType', header: 'GST type', defaultHidden: true, mobile: 'more', cell: (bill) => (bill.gstType ? `${GST_TYPE_LABELS[bill.gstType]}${bill.gstPercent ? ` @ ${bill.gstPercent}%` : ''}` : bill.gstAmount ? 'Not split' : '—') },
    { key: 'cgst', header: 'CGST', align: 'right', defaultHidden: true, mobile: 'more', cell: (bill) => <Amount value={bill.cgstAmount ?? 0} whole muted signed /> },
    { key: 'sgst', header: 'SGST', align: 'right', defaultHidden: true, mobile: 'more', cell: (bill) => <Amount value={bill.sgstAmount ?? 0} whole muted signed /> },
    { key: 'igst', header: 'IGST', align: 'right', defaultHidden: true, mobile: 'more', cell: (bill) => <Amount value={bill.igstAmount ?? 0} whole muted signed /> },
    { key: 'gross', header: 'Gross', align: 'right', defaultHidden: true, mobile: 'more', cell: (bill) => <Amount value={bill.grossAmount} whole signed />, total: <Amount value={totals?.gross} whole /> },
    { key: 'deduction', header: 'Deduction', align: 'right', defaultHidden: true, mobile: 'more', cell: (bill) => <Amount value={bill.totalDeduction} whole muted />, total: <Amount value={totals?.deduction} whole /> },
    {
      key: 'net',
      header: 'Net',
      align: 'right',
      sortKey: 'netReceivable',
      defaultHidden: outstanding,
      mobile: fact('register'),
      cell: (bill) => (
        <span className="inline-flex items-center gap-1">
          {bill.netMismatch && !bill.netMismatch.resolvedAt ? (
            <span title="The net in the workbook was not the net worked out here. Open the bill to settle it.">
              <AlertTriangle className="h-3 w-3 text-amber-600" aria-label="Net differs from the workbook" />
            </span>
          ) : null}
          <Amount value={bill.netReceivable} whole signed />
        </span>
      ),
      total: <Amount value={totals?.net} whole />,
    },
    { key: 'received', header: 'Received', align: 'right', sortKey: 'totalReceived', defaultHidden: outstanding, mobile: fact('register'), cell: (bill) => <Amount value={bill.totalReceived} whole muted />, total: <Amount value={totals?.received} whole /> },
    { key: 'due', header: 'Due', defaultHidden: !outstanding, mobile: fact('outstanding'), cell: (bill) => <ShortDate value={bill.dueDate} className={bill.overdue ? 'font-medium text-rose-700' : undefined} /> },
    { key: 'ageing', header: 'Ageing', sortKey: 'ageing', sortType: 'number', defaultHidden: !outstanding, mobile: fact('outstanding'), cell: (bill) => (bill.unraised ? <NotRaisedYet /> : <AgeingBadge daysOnly label={bill.ageingBucket} days={bill.ageingBucket ? bill.ageingDays : undefined} buckets={buckets} />) },
    {
      key: 'outstanding',
      header: 'Outstanding',
      align: 'right',
      sortKey: 'outstandingAmount',
      mobile: 'aside',
      cell: (bill) => (bill.unraised ? <NotRaisedYet /> : <Amount value={bill.outstandingAmount} whole signed className={bill.outstandingAmount > 0 ? 'font-semibold text-rose-700' : undefined} muted />),
      total: <Amount value={totals?.outstanding} whole />,
    },
    { key: 'promise', header: 'Promise', label: 'Promise date', defaultHidden: !outstanding, mobile: fact('outstanding'), cell: (bill) => <ShortDate value={bill.nextCommitmentDate} className={bill.commitmentMissed ? 'font-medium text-rose-700' : undefined} /> },
    { key: 'promised', header: 'Promised', label: 'Promised amount', align: 'right', defaultHidden: true, mobile: 'more', cell: (bill) => (bill.nextCommitmentDate ? <Amount value={bill.nextCommitmentAmount} whole /> : '—') },
    { key: 'lastFollowUp', header: 'Last follow-up', defaultHidden: true, mobile: 'more', headerClassName: 'whitespace-normal', cell: (bill) => <ShortDate value={bill.lastFollowUpDate} /> },
    { key: 'nextFollowUp', header: 'Next follow-up', defaultHidden: !outstanding, mobile: fact('outstanding'), headerClassName: 'whitespace-normal', cell: (bill) => <ShortDate value={bill.nextFollowUpDate} /> },
    { key: 'owner', header: 'Owner', defaultHidden: !outstanding, mobile: 'more', cell: (bill) => <ClampedText text={bill.collectionOwnerName} lines={2} /> },
    { key: 'payment', header: 'Payment', defaultHidden: outstanding, mobile: fact('register'), cell: (bill) => bill.unraised ? <span className="text-muted-foreground">—</span> : <PaymentStatusBadge short status={bill.paymentStatus} overridden={Boolean(bill.paymentStatusOverride)} heldAsRetention={isHeldAsRetention(bill)} /> },
    { key: 'workflow', header: 'Workflow', defaultHidden: true, mobile: 'more', cell: (bill) => <WorkflowStatusBadge status={bill.workflowStatus} /> },
    {
      key: 'waiting',
      header: 'Waiting for',
      defaultHidden: !mine,
      mobile: mine ? 'detail' : 'more',
      cell: (bill) => {
        const waiting = waitingFor(bill, settings);
        if (!waiting) return <span className="text-muted-foreground">—</span>;
        const names = waiting.userIds.map((id) => lookups.users.find((user) => user.id === id)?.name ?? 'Unknown').join(', ');
        return <TruncatedText text={waiting.status === null ? `${names || 'Preparer'} · correction` : names ? `${names} · ${stepLabel(settings, waiting.status)}` : `${stepLabel(settings, waiting.status)} · ${stepPermissionText(settings, waiting.status)}`} className="max-w-[200px] text-xs" />;
      },
    },
    { key: 'actions', header: '', label: 'Actions', pinned: true, mobile: 'actions', align: 'right', cell: actionsOf },
  ];

  // Every row the filters match — never just the page on screen — and a warning if any are missing.
  const loadAll = async () => {
    const all = await btFetch<ListResponse>(`bills?${filters.exportQuery({ sort, dir, open: outstanding ? '1' : undefined })}`);
    if (all.total > all.rows.length) toast({ title: 'Export incomplete', description: `Only ${all.rows.length.toLocaleString('en-IN')} of ${all.total.toLocaleString('en-IN')} bills came back — narrow the filters and export again.`, variant: 'destructive' });
    return all.rows;
  };
  const exportColumns: ExportColumn<BillRow>[] = [
    { key: 'gstInvoiceNumber', label: 'GST Invoice', value: (bill) => bill.gstInvoiceNumber ?? 'NA' },
    { key: 'billSerialNumber', label: 'Bill No', value: (bill) => bill.billSerialNumber },
    { key: 'billDate', label: 'Bill Date', value: (bill) => bill.billDate },
    { key: 'project', label: 'Project', value: (bill) => bill.projectNameSnapshot },
    { key: 'client', label: 'Client', value: (bill) => bill.clientNameSnapshot },
    { key: 'dgm', label: 'DGM Office', value: (bill) => bill.dgmOffice },
    { key: 'category', label: 'Main Category', value: (bill) => categoryName(bill.billCategory, lookups.config.billCategories, bill.billCategoryName) },
    { key: 'type', label: 'Sub Category', value: (bill) => bill.billTypeName },
    { key: 'taxable', label: 'Taxable', value: (bill) => bill.taxableAmount, money: true },
    { key: 'gst', label: 'GST', value: (bill) => bill.gstAmount, money: true },
    { key: 'gstType', label: 'GST Type', value: (bill) => (bill.gstType ? GST_TYPE_LABELS[bill.gstType] : bill.gstAmount ? 'Not split' : '') },
    { key: 'gstRate', label: 'GST %', value: (bill) => bill.gstPercent },
    { key: 'cgst', label: 'CGST', value: (bill) => bill.cgstAmount ?? 0, money: true },
    { key: 'sgst', label: 'SGST', value: (bill) => bill.sgstAmount ?? 0, money: true },
    { key: 'igst', label: 'IGST', value: (bill) => bill.igstAmount ?? 0, money: true },
    { key: 'against', label: 'Against Invoice', value: (bill) => bill.againstBillRef },
    { key: 'gross', label: 'Gross', value: (bill) => bill.grossAmount, money: true },
    { key: 'deduction', label: 'Deduction', value: (bill) => bill.totalDeduction, money: true },
    { key: 'net', label: 'Net', value: (bill) => bill.netReceivable, money: true },
    { key: 'received', label: 'Received', value: (bill) => bill.totalReceived, money: true },
    { key: 'raised', label: 'Raised To Client', value: (bill) => (bill.unraised ? 'Not yet' : 'Yes') },
    { key: 'outstanding', label: 'Outstanding', value: (bill) => (bill.unraised ? undefined : bill.outstandingAmount), money: true },
    { key: 'ageingDays', label: 'Ageing Days', value: (bill) => (bill.ageingBucket ? bill.ageingDays : '') },
    { key: 'ageingBucket', label: 'Ageing Bucket', value: (bill) => bill.ageingBucket },
    { key: 'dueDate', label: 'Due Date', value: (bill) => bill.dueDate },
    { key: 'lastFollowUp', label: 'Last Follow-up', value: (bill) => bill.lastFollowUpDate },
    { key: 'nextFollowUp', label: 'Next Follow-up', value: (bill) => bill.nextFollowUpDate },
    { key: 'commitment', label: 'Promise Date', value: (bill) => bill.nextCommitmentDate },
    { key: 'owner', label: 'Owner', value: (bill) => bill.collectionOwnerName },
    { key: 'payment', label: 'Payment Status', value: (bill) => (bill.unraised ? 'Not raised yet' : paymentStatusText(bill)) },
    { key: 'workflow', label: 'Workflow', value: (bill) => stepLabel(settings, bill.workflowStatus) },
  ];

  const yearInName = filters.fy === 'all' ? 'all-years' : filters.fy;
  const exportLegacy = async () => {
    const rows = await loadAll();
    const lines = legacyExportRows(rows, lookups.config.deductionTypes);
    await exportWorkbook(`Bill Tracking ${yearInName} (legacy format).xlsx`, [
      { name: 'Bill Tracking', columns: LEGACY_EXPORT_HEADERS.map((header, index) => ({ header, key: `c${index}`, width: Math.max(12, Math.min(header.length + 4, 40)) })), rows: lines.map((line) => Object.fromEntries(line.map((value, index) => [`c${index}`, value ?? '']))) },
    ]);
  };

  const meta = [...applied, ...(filters.get('asOf') ? [] : [{ label: 'As on', value: dateText(data?.asOf) }])];
  // The same list, narrowed to the bills not yet raised to the client.
  const notRaised = new URLSearchParams(filters.queryString);
  notRaised.set('fy', filters.fy);
  notRaised.set('raised', '0');
  notRaised.delete('page');

  if (view !== 'raised') return <CertificationRegister view={view} />;

  return (
    <div className="space-y-4">
      <PageHeader
        icon={outstanding ? Clock : ReceiptIndianRupee}
        title={outstanding ? 'Outstanding Bills' : 'Bill Register'}
        actions={
          can('Bills', 'Add') ? (
            <Button asChild size="sm" className="gap-1.5">
              <Link href="/bill-tracking/bills/new">
                <Plus className="h-4 w-4" /> New bill
              </Link>
            </Button>
          ) : null
        }
      />

      {outstanding ? null : <RegisterViewTabs view="raised" />}

      <BillFilterBar
        filters={filters}
        page={outstanding ? 'outstanding' : 'bills'}
        {...scope}
        inline={outstanding ? ['mine', 'chip'] : ['mine']}
        extra={
          lookups.workflowOnly ? null : (
            <Button type="button" size="sm" variant={mine ? 'default' : 'outline'} className="h-9 w-full gap-1.5 sm:w-auto" aria-pressed={mine} onClick={() => filters.set({ mine: mine ? undefined : '1' })}>
              <UserCheck className="h-4 w-4" /> Waiting for me
            </Button>
          )
        }
        actions={
          <ExportMenu<BillRow>
            compact
            loadAll
            spec={async () => ({ title: outstanding ? 'Outstanding Bills' : 'Bill Register', fileName: `${outstanding ? 'outstanding' : 'bill-register'}-${yearInName}`, columns: exportColumns, rows: await loadAll(), meta, generatedBy: lookups.user.name })}
            extra={[{ label: 'Legacy Bill Tracking format', onSelect: () => void exportLegacy().catch((caught) => toast({ title: 'Export failed', description: String(caught), variant: 'destructive' })) }]}
          />
        }
      />

      {outstanding ? <FilterChips filters={filters} chips={OUTSTANDING_CHIPS} /> : null}
      {data ? <TotalsStrip totals={data.totals} raisedHref={`/bill-tracking/bills?${notRaised.toString()}`} /> : null}
      <BtError message={error} onRetry={reload} />

      {loading && !data ? (
        <BtLoading />
      ) : (
        <BtTable
          rows={data?.rows ?? []}
          columns={columns}
          compact
          // A new key with the new set of columns: a choice stored for the old, wide set is not brought back.
          storageKey={outstanding ? 'outstanding-2' : 'bills-2'}
          sort={{ key: sort, dir }}
          onSort={(key, nextDir) => filters.set({ sort: key, dir: nextDir })}
          selectable={can('Bills', 'Edit')}
          selected={selected}
          onSelectedChange={setSelected}
          rowHref={(bill) => `/bill-tracking/bills/${bill.id}`}
          rowClassName={(bill) => (bill.isDeleted ? 'opacity-50' : undefined)}
          showTotals
          caption={
            selected.size > 0 && can('Bills', 'Edit') ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-semibold text-white">{selected.size} selected</span>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline" className="h-8">
                      Bulk action
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    <DropdownMenuItem onSelect={() => setBulk('assign_owner')}>
                      <UserCheck className="mr-2 h-4 w-4" /> Assign collection owner
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setBulk('set_target_week')}>
                      <CalendarClock className="mr-2 h-4 w-4" /> Set target week
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setBulk('set_next_follow_up')}>
                      <Clock className="mr-2 h-4 w-4" /> Set next follow-up date
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setBulk('set_expected_date')}>
                      <HandCoins className="mr-2 h-4 w-4" /> Set expected payment date
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <Button size="sm" variant="ghost" className="h-8" onClick={() => setSelected(new Set())}>
                  Clear
                </Button>
              </div>
            ) : data ? (
              <span>
                {data.total.toLocaleString('en-IN')} {outstanding ? 'outstanding ' : ''}bill{data.total === 1 ? '' : 's'}
              </span>
            ) : null
          }
          footer={data && data.total > 0 ? <Pager page={data.page} pages={data.pages} total={data.total} pageSize={data.pageSize} onPage={(next) => filters.set({ page: String(next) }, false)} onPageSize={(size) => filters.set({ pageSize: String(size) })} /> : undefined}
          empty={
            <BtEmpty
              title={outstanding ? 'No outstanding bills for the selected filters.' : 'No bills found for the selected filters.'}
              description={filters.activeCount ? 'Clear or change the filters to see more.' : can('Import', 'Import') ? 'Add a bill, or import the finance team’s Bill Tracking workbook.' : undefined}
              action={
                !filters.activeCount && can('Import', 'Import') ? (
                  <Button asChild variant="outline" size="sm">
                    <Link href="/bill-tracking/import">Import workbook</Link>
                  </Button>
                ) : undefined
              }
            />
          }
        />
      )}

      {/* Mounted only while open, so it starts empty every time, whatever was typed for another action. */}
      {bulk ? (
        <BulkDialog
          action={bulk}
          billIds={[...selected]}
          onClose={() => setBulk(null)}
          onDone={({ updated, skipped, failed }) => {
            setBulk(null);
            setSelected(new Set());
            reload();
            const count = (value: number, words: string) => (value ? [`${value.toLocaleString('en-IN')} ${words}`] : []);
            toast({
              title: failed ? 'Some bills were not updated' : 'Bills updated',
              description: [...count(updated, 'updated'), ...count(skipped, 'left out (no access)'), ...count(failed, 'failed')].join(' · ') || 'Nothing to change.',
              variant: failed ? 'destructive' : undefined,
            });
          }}
        />
      ) : null}
    </div>
  );
}

const BULK_TITLES: Record<BulkAction, string> = {
  assign_owner: 'Assign collection owner',
  set_target_week: 'Set target week',
  set_next_follow_up: 'Set next follow-up date',
  set_expected_date: 'Set expected payment date',
};
const BULK_FIELDS: Record<BulkAction, string> = { assign_owner: 'Collection owner', set_target_week: 'Target week', set_next_follow_up: 'Next follow-up date', set_expected_date: 'Expected payment date' };

/** The most bills the server changes in one go. */
const BULK_LIMIT = 500;

function BulkDialog({ action, billIds, onClose, onDone }: { action: BulkAction; billIds: string[]; onClose: () => void; onDone: (result: { updated: number; skipped: number; failed: number }) => void }) {
  const [value, setValue] = useState('');
  const [clearing, setClearing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bills = `${billIds.length.toLocaleString('en-IN')} bill${billIds.length === 1 ? '' : 's'}`;
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const date = action === 'set_next_follow_up' || action === 'set_expected_date';
      const body = { billIds, action, ownerId: action === 'assign_owner' ? value || undefined : undefined, targetWeek: action === 'set_target_week' ? value || undefined : undefined, date: date ? value || undefined : undefined };
      const { updated, skipped, failed = 0 } = await btFetch<{ updated: number; skipped: number; failed?: number }>('bills/bulk', { body });
      onDone({ updated, skipped, failed });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Update failed.');
      setBusy(false);
    }
  };
  return (
    <>
      <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
        <DialogContent className={PM_DIALOG.content}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle>{BULK_TITLES[action]}</DialogTitle>
            <DialogDescription>On the {bills} selected.</DialogDescription>
          </DialogHeader>
          <div className={PM_DIALOG.body} {...PICKERS_SCROLL}>
            <FormField label={BULK_FIELDS[action]} htmlFor="bt-bulk-value" info="Leave it empty to clear what is set on these bills.">
              {action === 'assign_owner' ? (
                <PersonSelect id="bt-bulk-value" value={value} onChange={setValue} emptyLabel="Nobody" />
              ) : action === 'set_target_week' ? (
                <WeekSelect id="bt-bulk-value" value={value} onChange={setValue} emptyLabel="No week" />
              ) : (
                <Input id="bt-bulk-value" type="date" value={value} onChange={(event) => setValue(event.target.value)} />
              )}
            </FormField>
            {billIds.length > BULK_LIMIT ? <BtError message={`Select ${BULK_LIMIT} bills or fewer at a time.`} /> : null}
            <BtError message={error} />
          </div>
          <DialogFooter className={PM_DIALOG.footer}>
            <Button variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => (value ? void submit() : setClearing(true))} disabled={busy || billIds.length > BULK_LIMIT}>
              {busy ? 'Saving…' : 'Apply'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={clearing}
        onOpenChange={setClearing}
        title={`Clear it on ${bills}?`}
        description={`Nothing is chosen, so the ${BULK_FIELDS[action].toLowerCase()} is removed from the ${bills} selected.`}
        confirmLabel="Clear it"
        onConfirm={submit}
      />
    </>
  );
}
