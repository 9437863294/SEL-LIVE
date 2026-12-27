'use client';

/**
 * The Bill Register's certification views (`/bill-tracking/bills?view=certified|compare`).
 *
 * - **Client certified** — every certifiable bill with what the client approved and deducts, and
 *   whether it is still awaiting certification.
 * - **Raised vs certified** — certified bills only: raised net, certified net, what the client
 *   changed, how much of that is deductions (applied by the certification itself, so no note), the
 *   notes raised so far and the credit / debit note still to raise for the taxable and GST, with a
 *   one-click "Raise note".
 *
 * The raised view is the register as it always was (`bill-register.tsx`); the three share the page
 * header, the view tabs and the filter bar.
 */

import Link from 'next/link';
import { CheckCircle2, ClipboardCheck, Plus, ReceiptIndianRupee, Scale } from 'lucide-react';

import { ClampedText } from '@/components/shared/clamped-text';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '@/components/shared/page-header';
import { useToast } from '@/hooks/use-toast';
import type { CertificationSummary, CertificationTotals } from '@/lib/bill-tracking/certification';
import { CERTIFICATION_STATE_LABELS, type Bill } from '@/lib/bill-tracking/types';
import type { BillTotals } from '@/lib/bill-tracking/reports';
import { cn } from '@/lib/utils';

import { btFetch, useBt, useBtQuery, useLookups, useWorkflowActor } from './bt-client';
import { certificationBlocked } from '@/lib/bill-tracking/workflow';
import { BillFilterBar, useAppliedFilters, useUrlFilters, type FilterScope } from './bt-filters';
import { BtTable, Pager, type BtColumn } from './bt-table';
import { ToolbarSelect } from './bt-toolbar';
import { Amount, BT_TAB, BT_TABS_LIST, BtEmpty, BtError, BtLoading, CertificationBadge, ExportMenu, RunningNumber, ShortDate, StatStrip, TransactionTypeText, TruncatedText, type ExportColumn } from './bt-ui';
import type { BillRow } from './bill-register';

export type RegisterView = 'raised' | 'certified' | 'compare';

export interface CertificationRow extends BillRow {
  cert: CertificationSummary;
}

interface CertificationResponse {
  rows: CertificationRow[];
  page: number;
  pages: number;
  pageSize: number;
  total: number;
  totals: BillTotals;
  certificationTotals: CertificationTotals;
  asOf: string;
}

/** The register's three views, as tabs under the page header. */
export function RegisterViewTabs({ view }: { view: RegisterView }) {
  const filters = useUrlFilters();
  return (
    <Tabs value={view} onValueChange={(next) => filters.set({ view: next === 'raised' ? undefined : next, sort: undefined, dir: undefined, cert: undefined })}>
      <TabsList className={BT_TABS_LIST} aria-label="Register view">
        <TabsTrigger className={BT_TAB} value="raised">
          <ReceiptIndianRupee className="h-4 w-4" /> Raised bills
        </TabsTrigger>
        <TabsTrigger className={BT_TAB} value="certified">
          <ClipboardCheck className="h-4 w-4" /> Client certified
        </TabsTrigger>
        <TabsTrigger className={BT_TAB} value="compare">
          <Scale className="h-4 w-4" /> Raised vs certified
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

const matchNoteHref = (bill: Pick<Bill, 'id' | 'projectId'>) => `/bill-tracking/bills/new?match=1&against=${bill.id}&project=${bill.projectId}`;

const CERTIFIED_FILTERS = [
  { value: 'awaiting', label: 'Awaiting certification' },
  { value: 'certified', label: 'Certified' },
  { value: 'matched', label: 'Certified · matched' },
  { value: 'pending', label: 'Certified · note pending' },
];
const COMPARE_FILTERS = [
  { value: 'certified', label: 'All certified' },
  { value: 'matched', label: 'Matched' },
  { value: 'pending', label: 'Note pending' },
];

/** The certification filter is a control of the page's own, and bills not yet raised are never listed here. */
const SCOPE: FilterScope = { hide: ['cert', 'raised'] };

export default function CertificationRegister({ view }: { view: 'certified' | 'compare' }) {
  const lookups = useLookups();
  const { can } = useBt();
  const { toast } = useToast();
  const actor = useWorkflowActor();
  const filters = useUrlFilters();
  const applied = useAppliedFilters(filters, SCOPE);
  const compare = view === 'compare';
  // The comparison only makes sense for certified bills, so it never shows the ones still awaiting.
  const cert = filters.get('cert') || (compare ? 'certified' : '');
  const sort = filters.get('sort') || (compare ? 'pendingGross' : 'billDate');
  const dir = (filters.get('dir') || 'desc') as 'asc' | 'desc';
  const page = Number(filters.get('page')) || 1;
  const pageSize = Number(filters.get('pageSize')) || 25;
  const query = filters.apiQuery({ view, cert: cert || undefined, sort, dir, page, pageSize });
  const { data, loading, error, reload } = useBtQuery<CertificationResponse>(`bills?${query}`);
  const totals = data?.certificationTotals;

  const billColumn: BtColumn<CertificationRow> = {
    key: 'invoice',
    header: 'GST invoice',
    pinned: true,
    mobile: 'title',
    sortKey: 'gstInvoiceNumber',
    cell: (row) => (
      <span className="inline-flex flex-wrap items-baseline gap-x-2">
        <Link href={`/bill-tracking/bills/${row.id}?tab=certification`} className={row.gstInvoiceNumber ? 'whitespace-nowrap font-medium text-emerald-700 hover:underline' : 'font-medium text-slate-500 hover:underline'}>
          {row.gstInvoiceNumber || 'NA'}
        </Link>
        <span className="sm:hidden">
          <TransactionTypeText type={row.transactionType} />
        </span>
      </span>
    ),
    total: 'Total',
  };
  const shared: BtColumn<CertificationRow>[] = [
    { key: 'txn', header: 'Type', mobile: 'omit', cell: (row) => <TransactionTypeText type={row.transactionType} /> },
    { key: 'bill', header: 'Bill no.', sortKey: 'billSerialNumber', defaultHidden: true, mobile: 'more', cell: (row) => <RunningNumber text={row.billSerialNumber} className="text-xs text-slate-600" /> },
    { key: 'date', header: 'Bill date', sortKey: 'billDate', defaultHidden: true, mobile: 'more', cell: (row) => <ShortDate value={row.billDate} /> },
    { key: 'project', header: 'Project', sortKey: 'projectNameSnapshot', mobile: 'detail', className: 'sm:min-w-[7.5rem]', cell: (row) => <ClampedText text={row.projectNameSnapshot} lines={2} /> },
    { key: 'state', header: 'Certification', defaultHidden: compare, mobile: 'detail', cell: (row) => <CertificationBadge state={row.cert.state} /> },
    { key: 'certDate', header: 'Certified on', sortKey: 'certifiedDate', sortType: 'date', defaultHidden: compare, mobile: 'detail', cell: (row) => <ShortDate value={row.certification?.certifiedDate} /> },
    { key: 'reference', header: 'Certificate ref', defaultHidden: true, mobile: 'more', cell: (row) => <TruncatedText text={row.certification?.reference} className="max-w-[140px]" /> },
  ];
  const actions: BtColumn<CertificationRow> = {
    key: 'actions',
    header: '',
    label: 'Actions',
    pinned: true,
    mobile: 'actions',
    align: 'right',
    cell: (row) => {
      const raise = row.cert.state === 'adjustment_pending' && can('Bills', 'Add', row.projectId);
      const certify = certificationBlocked(row, lookups.config.settings, actor) === null;
      if (!raise && !certify) return null;
      return (
        <div className="flex justify-end gap-1">
          {raise ? (
            <Button asChild size="sm" variant="outline" className="h-7 border-violet-300 px-1.5 text-xs text-violet-800 max-sm:h-9 max-sm:px-3">
              <Link href={matchNoteHref(row)}>Raise note</Link>
            </Button>
          ) : null}
          {certify ? (
            <Button asChild size="sm" variant={row.certification ? 'ghost' : 'outline'} className="h-7 px-1.5 text-xs max-sm:h-9 max-sm:px-3">
              <Link href={`/bill-tracking/bills/${row.id}/certify`}>{row.certification ? 'Edit' : 'Certify'}</Link>
            </Button>
          ) : null}
        </div>
      );
    },
  };
  const certifiedOnly = (row: CertificationRow, value: (certification: NonNullable<Bill['certification']>) => number, className?: string) =>
    row.certification ? <Amount value={value(row.certification)} whole signed className={className} /> : <span className="text-muted-foreground">—</span>;

  const columns: BtColumn<CertificationRow>[] = compare
    ? [
        billColumn,
        ...shared,
        { key: 'raisedNet', header: 'Raised net', align: 'right', sortKey: 'raisedNet', mobile: 'detail', cell: (row) => <Amount value={row.cert.raisedNet} whole signed />, total: <Amount value={totals?.raisedNetCertified} whole signed /> },
        { key: 'certifiedNet', header: 'Certified net', align: 'right', sortKey: 'certifiedNet', mobile: 'detail', cell: (row) => <Amount value={row.cert.certifiedNet} whole signed />, total: <Amount value={totals?.certifiedNet} whole signed /> },
        {
          key: 'variance',
          header: 'Client change',
          align: 'right',
          sortKey: 'variance',
          mobile: 'detail',
          cell: (row) => <Amount value={row.cert.variance} whole signed className={cn((row.cert.variance ?? 0) < 0 && 'text-rose-700', (row.cert.variance ?? 0) > 0 && 'text-emerald-700')} />,
          total: <Amount value={totals?.variance} whole signed />,
        },
        {
          // The part of the client's change that is deductions: the certification applies it, no note.
          key: 'deductionChange',
          header: <span title="Certified − raised total deduction. Applied by the certification itself — the bill is paid against the certified deductions, so no note is needed.">Deductions changed</span>,
          label: 'Deductions changed',
          align: 'right',
          mobile: 'detail',
          headerClassName: 'whitespace-normal',
          // More deducted means less to receive, so an increase reads red.
          cell: (row) => <Amount value={row.cert.deductionChange} whole muted className={cn((row.cert.deductionChange ?? 0) > 0 && 'text-rose-700', (row.cert.deductionChange ?? 0) < 0 && 'text-emerald-700')} />,
          total: <Amount value={totals?.deductionChange} whole />,
        },
        { key: 'notes', header: 'Notes raised', align: 'right', defaultHidden: true, mobile: 'more', cell: (row) => (row.cert.notesCount ? <Amount value={row.cert.notesNet} whole signed muted /> : <span className="text-muted-foreground">—</span>), total: <Amount value={totals?.notesNet} whole signed /> },
        {
          key: 'pending',
          header: <span title="Taxable + GST still to adjust by a credit / debit note against the bill: certified − (raised + notes). Negative is a credit note.">Note to raise</span>,
          label: 'Note to raise',
          align: 'right',
          sortKey: 'pendingGross',
          mobile: 'aside',
          cell: (row) =>
            row.cert.state === 'matched' ? (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" /> Matched
              </span>
            ) : (
              <Amount value={row.cert.pendingGross} whole signed className="font-semibold text-violet-700" />
            ),
          total: <Amount value={totals?.pendingGross} whole signed />,
        },
        actions,
      ]
    : [
        billColumn,
        ...shared,
        { key: 'certTaxable', header: 'Cert. taxable', align: 'right', defaultHidden: true, mobile: 'more', cell: (row) => certifiedOnly(row, (certification) => certification.taxableAmount) },
        { key: 'certGst', header: 'Cert. GST', align: 'right', defaultHidden: true, mobile: 'more', cell: (row) => certifiedOnly(row, (certification) => certification.gstAmount) },
        { key: 'certGross', header: 'Cert. gross', align: 'right', defaultHidden: true, mobile: 'more', cell: (row) => certifiedOnly(row, (certification) => certification.grossAmount) },
        { key: 'certDeduction', header: 'Cert. deduction', align: 'right', mobile: 'detail', headerClassName: 'whitespace-normal', cell: (row) => certifiedOnly(row, (certification) => certification.totalDeduction, 'text-slate-500') },
        { key: 'certifiedNet', header: 'Certified net', align: 'right', sortKey: 'certifiedNet', mobile: 'aside', cell: (row) => certifiedOnly(row, (certification) => certification.netAmount, 'font-semibold'), total: <Amount value={totals?.certifiedNet} whole signed /> },
        { key: 'raisedNet', header: 'Raised net', align: 'right', sortKey: 'raisedNet', mobile: 'detail', cell: (row) => <Amount value={row.cert.raisedNet} whole signed muted />, total: <Amount value={totals?.raisedNet} whole signed /> },
        actions,
      ];

  // Every row the filters match — never just the page on screen — and a warning if any are missing.
  const loadAll = async () => {
    const all = await btFetch<CertificationResponse>(`bills?${filters.exportQuery({ view, cert: cert || undefined, sort, dir })}`);
    if (all.total > all.rows.length) toast({ title: 'Export incomplete', description: `Only ${all.rows.length.toLocaleString('en-IN')} of ${all.total.toLocaleString('en-IN')} bills came back — narrow the filters and export again.`, variant: 'destructive' });
    return all.rows;
  };
  const exportColumns: ExportColumn<CertificationRow>[] = [
    { key: 'gstInvoiceNumber', label: 'GST Invoice', value: (row) => row.gstInvoiceNumber ?? 'NA' },
    { key: 'billSerialNumber', label: 'Bill No', value: (row) => row.billSerialNumber },
    { key: 'billDate', label: 'Bill Date', value: (row) => row.billDate },
    { key: 'project', label: 'Project', value: (row) => row.projectNameSnapshot },
    { key: 'status', label: 'Certification', value: (row) => CERTIFICATION_STATE_LABELS[row.cert.state] },
    { key: 'certifiedDate', label: 'Certified Date', value: (row) => row.certification?.certifiedDate },
    { key: 'reference', label: 'Certificate Ref', value: (row) => row.certification?.reference },
    { key: 'raisedTaxable', label: 'Raised Taxable', value: (row) => row.taxableAmount, money: true },
    { key: 'certTaxable', label: 'Certified Taxable', value: (row) => row.certification?.taxableAmount, money: true },
    { key: 'raisedGst', label: 'Raised GST', value: (row) => row.gstAmount, money: true },
    { key: 'certGst', label: 'Certified GST', value: (row) => row.certification?.gstAmount, money: true },
    // Once certified, the stored total deduction is the certified one; the raised total sits beside it
    // (absent on bills stored before 2026-10-27, whose stored total is still the raised one).
    { key: 'raisedDeduction', label: 'Raised Deduction', value: (row) => row.raisedTotalDeduction ?? row.totalDeduction, money: true },
    { key: 'certDeduction', label: 'Certified Deduction', value: (row) => row.certification?.totalDeduction, money: true },
    { key: 'deductionChange', label: 'Deductions Changed', value: (row) => row.cert.deductionChange, money: true },
    { key: 'raisedNet', label: 'Raised Net', value: (row) => row.cert.raisedNet, money: true },
    { key: 'certifiedNet', label: 'Certified Net', value: (row) => row.cert.certifiedNet, money: true },
    { key: 'variance', label: 'Client Change', value: (row) => row.cert.variance, money: true },
    { key: 'notesNet', label: 'Notes Raised', value: (row) => row.cert.notesNet, money: true },
    { key: 'pendingGross', label: 'Note To Raise (Taxable + GST)', value: (row) => row.cert.pendingGross, money: true },
  ];
  const title = compare ? 'Raised vs Certified' : 'Client Certified Bills';

  return (
    <div className="space-y-4">
      <PageHeader
        icon={compare ? Scale : ClipboardCheck}
        title="Bill Register"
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
      <RegisterViewTabs view={view} />

      <BillFilterBar
        filters={filters}
        page={`bills-${view}`}
        {...SCOPE}
        extra={<ToolbarSelect label="Certification" value={cert} onChange={(value) => filters.set({ cert: value || undefined })} options={compare ? COMPARE_FILTERS : CERTIFIED_FILTERS} allLabel="All bills" showAll={!compare} className="sm:min-w-0 sm:max-w-[14rem]" />}
        actions={
          <ExportMenu<CertificationRow>
            compact
            loadAll
            spec={async () => ({
              title,
              fileName: `${compare ? 'raised-vs-certified' : 'certified-bills'}-${filters.fy === 'all' ? 'all-years' : filters.fy}`,
              columns: exportColumns,
              rows: await loadAll(),
              meta: [...applied, ...(cert ? [{ label: 'Certification', value: [...CERTIFIED_FILTERS, ...COMPARE_FILTERS].find((option) => option.value === cert)?.label ?? cert }] : [])],
              generatedBy: lookups.user.name,
            })}
          />
        }
      />

      {totals ? (
        <StatStrip
          items={
            compare
              ? [
                  { label: 'Certified bills', value: totals.certified.toLocaleString('en-IN') },
                  { label: 'Matched', value: totals.matched.toLocaleString('en-IN'), tone: 'text-emerald-700' },
                  { label: 'Note pending', value: totals.pending.toLocaleString('en-IN'), tone: totals.pending ? 'text-violet-700' : 'text-slate-900' },
                  { label: 'Client changed', value: <Amount value={totals.variance} compact signed />, tone: totals.variance < 0 ? 'text-rose-700' : 'text-slate-900' },
                  { label: 'Deductions changed', value: <Amount value={totals.deductionChange} compact />, tone: totals.deductionChange > 0 ? 'text-rose-700' : 'text-slate-900', hint: 'Applied, no note' },
                  { label: 'Notes raised', value: <Amount value={totals.notesNet} compact signed /> },
                  { label: 'Note to raise', value: <Amount value={totals.pendingGross} compact signed />, tone: totals.pending ? 'text-violet-700' : 'text-emerald-700', hint: 'Taxable + GST' },
                ]
              : [
                  { label: 'Bills', value: totals.count.toLocaleString('en-IN') },
                  { label: 'Certified', value: totals.certified.toLocaleString('en-IN'), tone: 'text-emerald-700' },
                  { label: 'Awaiting certification', value: totals.awaiting.toLocaleString('en-IN'), tone: totals.awaiting ? 'text-amber-700' : 'text-slate-900' },
                  { label: 'Raised net (certified)', value: <Amount value={totals.raisedNetCertified} compact signed /> },
                  { label: 'Certified net', value: <Amount value={totals.certifiedNet} compact signed /> },
                  { label: 'Client changed', value: <Amount value={totals.variance} compact signed />, tone: totals.variance < 0 ? 'text-rose-700' : 'text-slate-900' },
                ]
          }
        />
      ) : null}
      <BtError message={error} onRetry={reload} />

      {loading && !data ? (
        <BtLoading />
      ) : (
        <BtTable
          rows={data?.rows ?? []}
          columns={columns}
          compact
          // A new key with the new set of columns: a choice stored for the old, wide set is not brought back.
          storageKey={`bills-${view}-2`}
          sort={{ key: sort, dir }}
          onSort={(key, nextDir) => filters.set({ sort: key, dir: nextDir })}
          rowHref={(row) => `/bill-tracking/bills/${row.id}?tab=certification`}
          showTotals
          caption={data ? <span>{data.total.toLocaleString('en-IN')} bill{data.total === 1 ? '' : 's'}</span> : null}
          footer={data && data.total > 0 ? <Pager page={data.page} pages={data.pages} total={data.total} pageSize={data.pageSize} onPage={(next) => filters.set({ page: String(next) }, false)} onPageSize={(size) => filters.set({ pageSize: String(size) })} /> : undefined}
          empty={
            <BtEmpty
              icon={ClipboardCheck}
              title={compare ? 'No certified bills for the selected filters.' : 'No bills for the selected filters.'}
              description={compare ? 'Record the client’s certification from a bill (Actions → Record client certification) and it appears here.' : 'Credit and debit notes are not listed — they adjust the taxable and GST of the invoice they are raised against.'}
            />
          }
        />
      )}
    </div>
  );
}
