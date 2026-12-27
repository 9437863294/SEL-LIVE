'use client';

/**
 * Retention ledger (`/bill-tracking/retention`) and collection targets & forecast
 * (`/bill-tracking/targets`).
 *
 * Retention held is what bills deducted under retention heads; released is the ledger of release
 * entries — written automatically when a receipt is verified against a retention bill, or recorded
 * here for a release that came another way. It is a running balance, so the page has a date to read it
 * on but no year. One invoice often holds retention at two rates (10% and 30%, released at different
 * milestones), so the page also splits it by rate (`retention.ts`): each head-and-rate slab gets its
 * own held, released and balance. Targets are weekly amounts per project (or company-wide) compared
 * with verified receipts in the same week, Monday to Sunday.
 */

import { useState } from 'react';
import Link from 'next/link';
import { FolderKanban, History, Percent, PiggyBank, Plus, Target, Trash2 } from 'lucide-react';

import { ClampedText } from '@/components/shared/clamped-text';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { PageHeader } from '@/components/shared/page-header';
import { PM_DIALOG } from '@/components/project-management/pm-shell';
import { useToast } from '@/hooks/use-toast';
import { isoWeekOf } from '@/lib/bill-tracking/calculations';
import { parseAmount } from '@/lib/bill-tracking/form-helpers';
import { formatINR, subtractMoney, sumBy } from '@/lib/bill-tracking/money';
import type { RetentionRow, TargetPerformanceRow, ForecastWindow } from '@/lib/bill-tracking/reports';
import { formatRate, hasAmount, releaseSlabKey, type BifurcationBillRow, type BifurcationProjectRow, type RetentionBifurcation, type RetentionSlab, type SlabTotal } from '@/lib/bill-tracking/retention';
import { RETENTION_STATUS_LABELS, type CollectionTarget, type RetentionRelease } from '@/lib/bill-tracking/types';

import { SaveWithdrawn, useCheckedSave } from './bt-checks';
import { btFetch, useBt, useBtQuery, useLookups } from './bt-client';
import { BillFilterBar, useAppliedFilters, useUrlFilters, type FilterScope } from './bt-filters';
import { PersonSelect, SearchSelect, WeekSelect, useProjectOptions, weekLabel } from './bt-pickers';
import { BtTable, type BtColumn } from './bt-table';
import { ChartPanel } from './chart-panel';
import { TargetActualChart } from './dashboard-charts';
import { MoneyInput } from './form-kit';
import { AsOnDate, ReleasesLeftOut, RetentionTable } from './reports';
import { Amount, BT_TAB, BT_TABS_LIST, BtEmpty, BtError, BtLoading, DrillLink, ExportMenu, FormField, Notice, PICKERS_SCROLL, RunningNumber, ShortDate, StatStrip, TabCount, TransactionTypeText, TruncatedText, dateText, percentText, toQuery, type ExportColumn, type ExportSpec } from './bt-ui';

interface RetentionData {
  rows: RetentionRow[];
  totals: { deducted: number; released: number; balance: number; dueThisMonth: number; overdue: number };
  releases: RetentionRelease[];
  /** Released for a whole project, and not placeable in a view narrowed to some of its bills. */
  releasesLeftOut?: number;
  asOf: string;
  /** Retention held at each head and rate — overall, by project and by bill (`retention.ts`). */
  bifurcation: RetentionBifurcation;
}

/** Stands in until the figures are there, so the page shows no slabs instead of failing. */
const NO_BIFURCATION: RetentionBifurcation = { columns: [], slabs: [], byProject: [], byBill: [], totals: { held: 0, released: 0, unattributed: 0, balance: 0, cells: {} } };

/** The "nothing chosen" value of the dialog's slab picker (Radix Select cannot hold ''). */
const NONE = 'none';

/** A rate on its own: "30%", or "Fixed amount" for a head's amounts that do not read as a rate. */
const rateText = (rate: number | null) => (rate === null ? 'Fixed amount' : `${formatRate(rate)}%`);

const FROM_AMOUNT_TIP = "Some retention on this bill was entered as an amount, so its rate was worked out from the bill's taxable (or gross) value, to the nearest half percent. An amount that does not come to a round rate is shown as a fixed amount.";
const FROM_INVOICE_TIP = "This note's retention did not read as a rate its invoice holds (10% and 30% reversed together read as 40%), so it is shared over the invoice's rates under the same head, in proportion to what each holds.";

/** How a bill row's rates were known. */
const basisText = (row: BifurcationBillRow) => [row.fromAmounts ? 'Worked out from amount' : null, row.fromInvoice ? 'Shared as on the invoice' : null].filter(Boolean).join('; ') || 'Entered as %';
const basisTip = (row: BifurcationBillRow) => [row.fromAmounts ? FROM_AMOUNT_TIP : null, row.fromInvoice ? FROM_INVOICE_TIP : null].filter(Boolean).join('\n\n') || undefined;

const retentionTabHref = (billId: string) => `/bill-tracking/bills/${billId}?tab=retention`;
const messageOf = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

type SlabRow = SlabTotal & { id: string };
type ProjectRateRow = BifurcationProjectRow & { id: string };
type Meta = { label: string; value: string }[];

/**
 * One table column per slab, reading the held amount from each row's `cells`. The heading is the
 * rate alone ("30%") while each rate belongs to one head, and the whole slab label where two heads
 * share a rate — otherwise their columns would read alike. The head is always on hover and in the
 * column picker.
 */
function slabColumns<T extends { cells: Record<string, number> }>(columns: readonly RetentionSlab[], totals: Record<string, number>): BtColumn<T>[] {
  const perRate = new Map<string, number>();
  for (const slab of columns) perRate.set(rateText(slab.rate), (perRate.get(rateText(slab.rate)) ?? 0) + 1);
  return columns.map((slab): BtColumn<T> => ({
    key: slab.key,
    header: <span title={slab.label}>{(perRate.get(rateText(slab.rate)) ?? 0) > 1 ? slab.label : rateText(slab.rate)}</span>,
    label: slab.label,
    align: 'right',
    headerClassName: 'whitespace-normal sm:min-w-[6.5rem]',
    sortValue: (row) => row.cells[slab.key] ?? 0,
    cell: (row) => (hasAmount(row.cells[slab.key]) ? <Amount value={row.cells[slab.key]} whole signed /> : <span className="text-muted-foreground">—</span>),
    total: <Amount value={totals[slab.key] ?? 0} whole signed />,
  }));
}

/** One export column per slab, labelled in full — a printed sheet has no hover. */
const slabExportColumns = <T extends { cells: Record<string, number> }>(columns: readonly RetentionSlab[]): ExportColumn<T>[] =>
  columns.map((slab): ExportColumn<T> => ({ key: slab.key, label: slab.label, value: (row) => (hasAmount(row.cells[slab.key]) ? row.cells[slab.key] : undefined), money: true }));

/**
 * The "By rate" tab: how much retention is held at each head and rate — overall, per project and per
 * bill — and what has been released against each rate.
 */
function RetentionByRate({ bifurcation, meta }: { bifurcation: RetentionBifurcation; meta: Meta }) {
  const lookups = useLookups();
  const { columns, slabs, totals } = bifurcation;
  // Releases that name no rate belong to no slab, so the rate table's released and balance totals
  // are the slabs' own; the project table carries the rest.
  const slabReleased = sumBy(slabs, (total) => total.released);
  const slabBalance = sumBy(slabs, (total) => total.balance);
  const billProjects = new Set(bifurcation.byBill.map((bill) => bill.projectId)).size;
  // The held-by-project and held-by-bill tables leave out slabs that are only released in view.
  const heldColumns = columns.filter((slab) => slabs.some((total) => total.slab.key === slab.key && total.bills > 0));

  const slabRows: SlabRow[] = slabs.map((total) => ({ ...total, id: total.slab.key }));
  const rateColumns: BtColumn<SlabRow>[] = [
    { key: 'head', header: 'Head', pinned: true, mobile: 'title', sortValue: (row) => row.slab.name, cell: (row) => <span className="font-medium text-slate-800">{row.slab.name}</span>, total: 'Total' },
    { key: 'rate', header: 'Rate', sortValue: (row) => row.slab.rate ?? Number.MAX_SAFE_INTEGER, cell: (row) => <span className="whitespace-nowrap">{rateText(row.slab.rate)}</span> },
    { key: 'bills', header: 'Bills', align: 'right', sortValue: (row) => row.bills, cell: (row) => row.bills.toLocaleString('en-IN'), total: bifurcation.byBill.length.toLocaleString('en-IN') },
    { key: 'projects', header: 'Projects', align: 'right', sortValue: (row) => row.projects, cell: (row) => row.projects.toLocaleString('en-IN'), total: billProjects.toLocaleString('en-IN') },
    { key: 'held', header: 'Deducted', align: 'right', sortValue: (row) => row.held, cell: (row) => <Amount value={row.held} signed />, total: <Amount value={totals.held} signed /> },
    { key: 'released', header: 'Released', align: 'right', sortValue: (row) => row.released, cell: (row) => <Amount value={row.released} muted />, total: <Amount value={slabReleased} /> },
    { key: 'balance', header: 'Balance', align: 'right', mobile: 'aside', pinRight: true, sortValue: (row) => row.balance, cell: (row) => <Amount value={row.balance} signed className="font-semibold" />, total: <Amount value={slabBalance} signed /> },
  ];

  const projectRows: ProjectRateRow[] = bifurcation.byProject.map((row) => ({ ...row, id: row.projectId }));
  const projectColumns: BtColumn<ProjectRateRow>[] = [
    {
      key: 'project',
      header: 'Project',
      pinned: true,
      mobile: 'title',
      className: 'sm:min-w-[12rem]',
      sortValue: (row) => row.projectName,
      cell: (row) => (
        <DrillLink href={`/bill-tracking/bills?project=${row.projectId}&fy=all`}>
          <ClampedText text={row.projectName} lines={2} />
        </DrillLink>
      ),
      total: 'Total',
    },
    ...slabColumns<ProjectRateRow>(heldColumns, totals.cells),
    { key: 'held', header: 'Total deducted', align: 'right', headerClassName: 'whitespace-normal', sortValue: (row) => row.held, cell: (row) => <Amount value={row.held} whole signed />, total: <Amount value={totals.held} whole signed /> },
    { key: 'released', header: 'Released', align: 'right', sortValue: (row) => row.released, cell: (row) => <Amount value={row.released} whole muted />, total: <Amount value={totals.released} whole /> },
    { key: 'unattributed', header: 'Not tied to a rate', align: 'right', defaultHidden: true, headerClassName: 'whitespace-normal', sortValue: (row) => row.unattributed, cell: (row) => <Amount value={row.unattributed} whole muted />, total: <Amount value={totals.unattributed} whole /> },
    { key: 'balance', header: 'Balance', align: 'right', mobile: 'aside', pinRight: true, sortValue: (row) => row.balance, cell: (row) => <Amount value={row.balance} whole signed className="font-semibold" />, total: <Amount value={totals.balance} whole signed /> },
  ];

  const billColumns: BtColumn<BifurcationBillRow>[] = [
    {
      key: 'invoice',
      header: 'GST invoice',
      pinned: true,
      mobile: 'title',
      sortValue: (row) => row.gstInvoiceNumber ?? '',
      cell: (row) => (
        <Link href={retentionTabHref(row.id)} className={row.gstInvoiceNumber ? 'whitespace-nowrap font-medium text-emerald-700 hover:underline' : 'font-medium text-slate-500 hover:underline'}>
          {row.gstInvoiceNumber || 'NA'}
        </Link>
      ),
      total: 'Total',
    },
    { key: 'txn', header: 'Type', mobile: 'more', cell: (row) => <TransactionTypeText type={row.transactionType} /> },
    { key: 'bill', header: 'Bill no.', defaultHidden: true, mobile: 'more', sortValue: (row) => row.billSerialNumber ?? '', cell: (row) => <RunningNumber text={row.billSerialNumber} className="text-xs text-slate-600" /> },
    { key: 'project', header: 'Project', mobile: 'detail', className: 'sm:min-w-[8rem]', sortValue: (row) => row.projectName, cell: (row) => <ClampedText text={row.projectName} lines={2} /> },
    { key: 'date', header: 'Bill date', mobile: 'detail', sortValue: (row) => row.billDate, cell: (row) => <ShortDate value={row.billDate} /> },
    ...slabColumns<BifurcationBillRow>(heldColumns, totals.cells),
    {
      key: 'basis',
      header: 'Rate known from',
      defaultHidden: true,
      mobile: 'more',
      cell: (row) => (
        <span className="text-xs" title={basisTip(row)}>
          {basisText(row)}
        </span>
      ),
    },
    { key: 'total', header: 'Total', align: 'right', mobile: 'aside', pinRight: true, sortValue: (row) => row.held, cell: (row) => <Amount value={row.held} whole signed className="font-semibold" />, total: <Amount value={totals.held} whole signed /> },
  ];

  const projectExport = (): ExportSpec<ProjectRateRow> => ({
    title: 'Retention by Project and Rate',
    fileName: `retention-by-rate-projects-${lookups.today}`,
    meta,
    generatedBy: lookups.user.name,
    rows: projectRows,
    columns: [
      { key: 'project', label: 'Project', value: (row) => row.projectName },
      ...slabExportColumns<ProjectRateRow>(heldColumns),
      { key: 'held', label: 'Total Deducted', value: (row) => row.held, money: true },
      { key: 'released', label: 'Released', value: (row) => row.released, money: true },
      { key: 'unattributed', label: 'Released, Not Tied To A Rate', value: (row) => row.unattributed, money: true },
      { key: 'balance', label: 'Balance', value: (row) => row.balance, money: true },
    ],
    totals: { ...totals.cells, held: totals.held, released: totals.released, unattributed: totals.unattributed, balance: totals.balance },
  });
  const billExport = (): ExportSpec<BifurcationBillRow> => ({
    title: 'Retention by Bill and Rate',
    fileName: `retention-by-rate-bills-${lookups.today}`,
    meta,
    generatedBy: lookups.user.name,
    rows: bifurcation.byBill,
    columns: [
      { key: 'gstInvoiceNumber', label: 'GST Invoice', value: (row) => row.gstInvoiceNumber || 'NA' },
      { key: 'billSerialNumber', label: 'Bill No', value: (row) => row.billSerialNumber },
      { key: 'project', label: 'Project', value: (row) => row.projectName },
      { key: 'billDate', label: 'Bill Date', value: (row) => row.billDate },
      ...slabExportColumns<BifurcationBillRow>(heldColumns),
      { key: 'held', label: 'Total', value: (row) => row.held, money: true },
      { key: 'basis', label: 'Rate Basis', value: basisText },
    ],
    totals: { ...totals.cells, held: totals.held },
  });

  if (!columns.length) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <BtEmpty icon={Percent} title="No retention deducted for the selected filters." />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {totals.unattributed > 0 ? (
        <Notice tone="amber">
          {formatINR(totals.unattributed)} has been released without naming its rate. It counts in each project’s balance but in no rate’s. Choose the rate when recording a release to keep each rate’s balance right.
        </Notice>
      ) : null}
      <BtTable caption="By rate" rows={slabRows} columns={rateColumns} storageKey="retention-rates" showTotals />
      <BtTable
        compact
        caption="By project and rate"
        toolbarSlot={<ExportMenu spec={projectExport} />}
        rows={projectRows}
        columns={projectColumns}
        storageKey="retention-rates-projects"
        showTotals
        empty={<BtEmpty title="No retention deducted for the selected filters." />}
      />
      <BtTable
        compact
        caption="By bill and rate"
        toolbarSlot={<ExportMenu spec={billExport} />}
        rows={bifurcation.byBill}
        columns={billColumns}
        storageKey="retention-rates-bills-2"
        rowHref={(row) => retentionTabHref(row.id)}
        showTotals
        empty={<BtEmpty title="No bills hold retention for the selected filters." />}
      />
    </div>
  );
}

/** A running balance: no year and no bill dates, only the date it is read on. */
const RETENTION_SCOPE: FilterScope = { hide: ['fy', 'from', 'to', 'cert', 'mine', 'raised'] };

export function RetentionPage() {
  const lookups = useLookups();
  const { can } = useBt();
  const { toast } = useToast();
  const filters = useUrlFilters({ fixedFy: 'all' });
  const applied = useAppliedFilters(filters, RETENTION_SCOPE);
  const { data, loading, error, reload } = useBtQuery<RetentionData>(`retention?${filters.apiQuery()}`);
  const bifurcation = data?.bifurcation ?? NO_BIFURCATION;
  const [releaseFor, setReleaseFor] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<RetentionRelease | null>(null);
  const checked = useCheckedSave();
  const meta: Meta = [...applied, ...(filters.get('asOf') ? [] : [{ label: 'As on', value: dateText(data?.asOf ?? lookups.today) }])];

  /** The slab a release names, by its label — matched as the bifurcation matches it (a bare rate, among its own project's slabs). */
  const releaseRate = (release: RetentionRelease): string | null => {
    const held = bifurcation.byProject.find((row) => row.projectId === release.projectId)?.cells ?? {};
    const key = releaseSlabKey(release, bifurcation.columns.filter((slab) => slab.key in held));
    const slab = key ? bifurcation.columns.find((entry) => entry.key === key) : undefined;
    if (slab) return slab.label;
    return release.rate === undefined ? null : rateText(release.rate);
  };

  // Only releases in force are listed: a cancelled one is in the activity of its bill.
  const releaseColumns: BtColumn<RetentionRelease>[] = [
    { key: 'date', header: 'Release date', pinned: true, mobile: 'title', sortValue: (row) => row.releaseDate, cell: (row) => <span className="whitespace-nowrap">{dateText(row.releaseDate)}</span>, total: 'Total' },
    { key: 'project', header: 'Project', mobile: 'detail', className: 'sm:min-w-[9rem]', sortValue: (row) => row.projectNameSnapshot, cell: (row) => <ClampedText text={row.projectNameSnapshot} lines={2} /> },
    { key: 'against', header: 'Against bill', mobile: 'detail', cell: (row) => (row.againstBillId ? <DrillLink href={`/bill-tracking/bills/${row.againstBillId}`}>{row.againstBillSerial ?? 'Open'}</DrillLink> : row.retentionBillId ? <DrillLink href={`/bill-tracking/bills/${row.retentionBillId}`}>Retention bill</DrillLink> : '—') },
    { key: 'rate', header: 'Rate', mobile: 'detail', cell: (row) => <ClampedText text={releaseRate(row)} lines={2} className="text-xs" /> },
    { key: 'source', header: 'Source', mobile: 'detail', cell: (row) => <span className="text-xs">{row.collectionId ? 'Receipt on a retention bill' : 'Recorded by hand'}</span> },
    { key: 'remarks', header: 'Remarks', mobile: 'more', cell: (row) => <ClampedText text={row.remarks} lines={2} empty="" className="text-xs" /> },
    { key: 'amount', header: 'Amount', align: 'right', mobile: 'aside', sortValue: (row) => row.amount, cell: (row) => <Amount value={row.amount} />, total: <Amount value={sumBy(data?.releases ?? [], (row) => row.amount)} /> },
    {
      key: 'actions',
      header: '',
      label: 'Actions',
      pinned: true,
      mobile: 'actions',
      align: 'right',
      cell: (row) =>
        !row.collectionId && can('Retention', 'Manage', row.projectId) ? (
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-rose-700 max-sm:h-9" onClick={() => setCancelling(row)}>
            Cancel
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        icon={PiggyBank}
        title="Retention"
        actions={
          can('Retention', 'Manage') ? (
            <Button size="sm" className="gap-1.5" onClick={() => setReleaseFor(filters.get('project'))}>
              <Plus className="h-4 w-4" /> Record release
            </Button>
          ) : null
        }
      />
      <BillFilterBar
        filters={filters}
        page="retention"
        {...RETENTION_SCOPE}
        inline={['asOf']}
        inDrawer={['payment']}
        extra={<AsOnDate filters={filters} />}
        actions={
          data ? (
            <ExportMenu
              compact
              spec={() => ({
                title: 'Retention',
                fileName: `retention-${lookups.today}`,
                generatedBy: lookups.user.name,
                meta,
                rows: data.rows,
                columns: [
                  { key: 'project', label: 'Project', value: (row) => row.projectName },
                  { key: 'deducted', label: 'Deducted', value: (row) => row.deducted, money: true },
                  { key: 'released', label: 'Released', value: (row) => row.released, money: true },
                  { key: 'balance', label: 'Balance', value: (row) => row.balance, money: true },
                  { key: 'expected', label: 'Expected Release', value: (row) => row.expectedReleaseDate },
                  { key: 'status', label: 'Status', value: (row) => RETENTION_STATUS_LABELS[row.status] },
                ],
                totals: { deducted: data.totals.deducted, released: data.totals.released, balance: data.totals.balance },
              })}
            />
          ) : null
        }
      />
      <BtError message={error} onRetry={reload} />
      {data ? (
        <StatStrip
          items={[
            { label: 'Deducted', value: <Amount value={data.totals.deducted} compact /> },
            { label: 'Released', value: <Amount value={data.totals.released} compact />, tone: 'text-emerald-700' },
            { label: 'Still held', value: <Amount value={data.totals.balance} compact />, tone: 'text-amber-700' },
            { label: 'Due this month', value: <Amount value={data.totals.dueThisMonth} compact />, info: 'Balance of the projects whose release is expected this month.' },
            { label: 'Overdue', value: <Amount value={data.totals.overdue} compact />, tone: 'text-rose-700', info: 'Balance of the projects whose expected release date has passed.' },
          ]}
        />
      ) : null}
      <ReleasesLeftOut amount={data?.releasesLeftOut} />
      {loading && !data ? <BtLoading /> : null}
      {data ? (
        <Tabs defaultValue="rate">
          <TabsList className={BT_TABS_LIST} aria-label="Retention view">
            <TabsTrigger className={BT_TAB} value="rate">
              <Percent className="h-4 w-4" /> By rate <TabCount value={bifurcation.columns.length} />
            </TabsTrigger>
            <TabsTrigger className={BT_TAB} value="project">
              <FolderKanban className="h-4 w-4" /> By project <TabCount value={data.rows.length} />
            </TabsTrigger>
            <TabsTrigger className={BT_TAB} value="ledger">
              <History className="h-4 w-4" /> Releases <TabCount value={data.releases.length} />
            </TabsTrigger>
          </TabsList>
          <TabsContent value="rate">
            <RetentionByRate bifurcation={bifurcation} meta={meta} />
          </TabsContent>
          <TabsContent value="project">
            <RetentionTable data={data} onRelease={can('Retention', 'Manage') ? setReleaseFor : undefined} canRelease={(projectId) => can('Retention', 'Manage', projectId)} />
          </TabsContent>
          <TabsContent value="ledger">
            <BtTable compact caption="Releases" rows={data.releases} columns={releaseColumns} storageKey="retention-releases-2" showTotals empty={<BtEmpty title="No retention releases recorded." />} />
          </TabsContent>
        </Tabs>
      ) : null}

      {/* Mounted only while open: opened for another project, it starts afresh. */}
      {releaseFor !== null ? (
        <ReleaseDialog
          projectId={releaseFor}
          onClose={() => setReleaseFor(null)}
          onSave={async (body) => {
            await checked.run((acknowledged) => btFetch('retention', { body: { ...body, acknowledged } }));
            toast({ title: 'Retention release recorded' });
            setReleaseFor(null);
            reload();
          }}
        />
      ) : null}
      {cancelling ? (
        <CancelReleaseDialog
          release={cancelling}
          onClose={() => setCancelling(null)}
          onSave={async (reason) => {
            await btFetch(`retention/${cancelling.id}`, { method: 'DELETE', body: { reason } });
            toast({ title: 'Release cancelled' });
            setCancelling(null);
            reload();
          }}
        />
      ) : null}
      {checked.dialog}
    </div>
  );
}

function CancelReleaseDialog({ release, onClose, onSave }: { release: RetentionRelease; onClose: () => void; onSave: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSave(reason.trim());
    } catch (caught) {
      setError(messageOf(caught, 'Could not cancel the release.'));
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className={PM_DIALOG.content}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>Cancel release</DialogTitle>
          <DialogDescription>
            {formatINR(release.amount)} released on {dateText(release.releaseDate)} for {release.projectNameSnapshot} counts as held again.
          </DialogDescription>
        </DialogHeader>
        <div className={PM_DIALOG.body}>
          <FormField label="Reason *" htmlFor="bt-release-reason">
            <Textarea id="bt-release-reason" rows={3} value={reason} onChange={(event) => setReason(event.target.value)} />
          </FormField>
          <BtError message={error} />
        </div>
        <DialogFooter className={PM_DIALOG.footer}>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Keep it
          </Button>
          <Button variant="destructive" disabled={busy || reason.trim().length < 3} onClick={() => void save()}>
            {busy ? 'Cancelling…' : 'Cancel release'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A release as recorded: the bill and the head-and-rate slab only where they are known. */
interface ReleaseBody {
  projectId: string;
  againstBillId?: string;
  releaseDate: string;
  amount: number;
  kind: string;
  remarks: string;
  deductionTypeId?: string;
  rate?: number | null;
}

/**
 * Records a release that was not paid against a retention bill. The bills and rates offered are read for
 * the project itself, over every year, not from the page behind — its filters may leave some out — and
 * each says what is still held once earlier releases are taken off.
 */
function ReleaseDialog({ projectId: opened, onClose, onSave }: { projectId: string; onClose: () => void; onSave: (body: ReleaseBody) => Promise<void> }) {
  const lookups = useLookups();
  const { can } = useBt();
  const projects = useProjectOptions().filter((project) => can('Retention', 'Manage', project.value));
  const [form, setForm] = useState({ projectId: projects.some((project) => project.value === opened) ? opened : '', againstBillId: '', slab: NONE, releaseDate: lookups.today, amount: '', kind: 'retention_invoice', remarks: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data, loading, error: loadError, reload } = useBtQuery<RetentionData>(form.projectId ? `retention${toQuery({ fy: 'all', project: form.projectId })}` : null);
  // The answer on hand may still be of the project chosen before.
  const held = loading ? null : data;
  const { columns, byBill, byProject } = held?.bifurcation ?? NO_BIFURCATION;
  const project = byProject.find((row) => row.projectId === form.projectId);
  const projectLeft = project?.balance ?? 0;
  const ofBill = (billId: string) => (held?.releases ?? []).filter((release) => release.againstBillId === billId);
  // Most releases name no bill, so a bill can never hold more than its project still does.
  const leftOn = (bill: BifurcationBillRow) => Math.min(projectLeft, subtractMoney(bill.held, sumBy(ofBill(bill.id), (release) => release.amount)));
  const bills = byBill.filter((bill) => leftOn(bill) > 0);
  const bill = bills.find((entry) => entry.id === form.againstBillId);

  /** What is still held at each rate: on the bill chosen, else on the project. */
  const leftAt = (slab: RetentionSlab, on: BifurcationBillRow | undefined): number => {
    if (!on) return subtractMoney(project?.cells[slab.key] ?? 0, project?.releasedCells[slab.key] ?? 0);
    const own = columns.filter((entry) => entry.key in on.cells);
    return subtractMoney(on.cells[slab.key] ?? 0, sumBy(ofBill(on.id).filter((release) => releaseSlabKey(release, own) === slab.key), (release) => release.amount));
  };
  const slabsOf = (on: BifurcationBillRow | undefined) => columns.filter((slab) => leftAt(slab, on) > 0);
  const slabs = slabsOf(bill);
  const slab = slabs.find((entry) => entry.key === form.slab);
  const left = slab ? leftAt(slab, bill) : bill ? leftOn(bill) : projectLeft;
  const amount = parseAmount(form.amount);

  const chooseBill = (againstBillId: string) => {
    const next = bills.find((entry) => entry.id === againstBillId);
    // Keep the rate only while the bill now chosen (or the project) still holds it.
    setForm({ ...form, againstBillId, slab: slabsOf(next).some((entry) => entry.key === form.slab) ? form.slab : NONE });
  };
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      // A chosen slab names its head and rate. A fixed-amount slab's rate is null and is sent as null:
      // the API reads an absent rate as "not tied to a rate".
      await onSave({ projectId: form.projectId, againstBillId: bill?.id, releaseDate: form.releaseDate, amount: amount as number, kind: slab?.kind ?? form.kind, remarks: form.remarks, ...(slab ? { deductionTypeId: slab.deductionTypeId, rate: slab.rate } : {}) });
    } catch (caught) {
      if (!(caught instanceof SaveWithdrawn)) setError(messageOf(caught, 'Could not save.'));
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className={PM_DIALOG.content}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>Record retention release</DialogTitle>
          <DialogDescription>For a release not paid against a retention bill. A receipt on a retention bill records its own.</DialogDescription>
        </DialogHeader>
        <div className={PM_DIALOG.bodyGrid} {...PICKERS_SCROLL}>
          <FormField label="Project *" htmlFor="bt-release-project" className="sm:col-span-2">
            <SearchSelect id="bt-release-project" value={form.projectId} onChange={(projectId) => setForm({ ...form, projectId, againstBillId: '', slab: NONE })} options={projects} placeholder="Choose a project" searchPlaceholder="Name, site code or client" noMatch="No project matches." />
          </FormField>
          <FormField label="Against bill" htmlFor="bt-release-bill" className="sm:col-span-2" info="Only bills with retention still held are listed.">
            <SearchSelect
              id="bt-release-bill"
              value={bill?.id ?? ''}
              onChange={chooseBill}
              disabled={!held}
              emptyLabel={form.projectId && loading ? 'Loading bills…' : 'Not against one bill'}
              options={bills.map((entry) => ({ value: entry.id, label: `${entry.gstInvoiceNumber || entry.billSerialNumber || 'No invoice no.'} · ${formatINR(leftOn(entry))} held`, detail: dateText(entry.billDate) }))}
              noMatch="No bill matches."
            />
          </FormField>
          <FormField label="Rate released" className={slab ? 'sm:col-span-2' : undefined} info="With a rate chosen, the release lowers that rate’s balance as well as the project’s.">
            <Select value={slab?.key ?? NONE} onValueChange={(key) => setForm({ ...form, slab: key })} disabled={!held}>
              <SelectTrigger aria-label="Rate released">
                <span className="min-w-0 flex-1 truncate text-left">
                  <SelectValue />
                </span>
              </SelectTrigger>
              <SelectContent className="max-h-72">
                <SelectItem value={NONE}>Not tied to a rate</SelectItem>
                {slabs.map((entry) => (
                  <SelectItem key={entry.key} value={entry.key}>
                    {entry.label} · {formatINR(leftAt(entry, bill))} held
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          {slab ? null : (
            <FormField label="Head">
              <Select value={form.kind} onValueChange={(kind) => setForm({ ...form, kind })}>
                <SelectTrigger aria-label="Head">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="retention_cpbg">Against CPBG</SelectItem>
                  <SelectItem value="retention_invoice">Against invoice</SelectItem>
                  <SelectItem value="retention_time_extension">Time extension</SelectItem>
                  <SelectItem value="retention_other">Other</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
          )}
          <FormField label="Release date *" htmlFor="bt-release-date">
            <Input id="bt-release-date" type="date" value={form.releaseDate} onChange={(event) => setForm({ ...form, releaseDate: event.target.value })} />
          </FormField>
          <FormField label="Amount *" htmlFor="bt-release-amount" hint={held ? <span className={amount !== null && amount > left ? 'text-amber-800' : undefined}>{formatINR(Math.max(0, left))} still held</span> : undefined}>
            <MoneyInput id="bt-release-amount" value={form.amount} onChange={(value) => setForm((current) => ({ ...current, amount: value }))} />
          </FormField>
          <FormField label="Remarks" htmlFor="bt-release-remarks" className="sm:col-span-2">
            <Textarea id="bt-release-remarks" rows={2} value={form.remarks} onChange={(event) => setForm({ ...form, remarks: event.target.value })} />
          </FormField>
          <div className="space-y-2 empty:hidden sm:col-span-2">
            <BtError message={loadError} onRetry={reload} />
            <BtError message={error} />
          </div>
        </div>
        <DialogFooter className={PM_DIALOG.footer}>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={saving || !form.projectId || !form.releaseDate || amount === null || amount <= 0} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Record release'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ── targets ─────────────────────────────────────────────────────────────── */

interface PerformanceResponse {
  financialYear: string;
  weeks: TargetPerformanceRow[];
  targets: CollectionTarget[];
  byDimension: { key: string; label: string; target: number; actual: number; achievement: number | null }[];
}

interface TargetForm {
  id: string;
  week: string;
  projectId: string;
  amount: string;
  responsibleId: string;
  probability: string;
  expectedDate: string;
  remarks: string;
}

/** Targets are set by project and week, so these are the only filters that apply. */
const TARGET_SCOPE: FilterScope = { only: ['fy', 'project'] };

/** Weeks on the chart: about four months. */
const CHART_WEEKS = 16;

export function TargetsPage() {
  const lookups = useLookups();
  const { can } = useBt();
  const { toast } = useToast();
  const filters = useUrlFilters();
  // Just the two filters the page offers: a link may bring others, which would narrow the forecast unseen.
  const own = { fy: filters.fy, project: filters.get('project') };
  const { data, loading, error, reload } = useBtQuery<PerformanceResponse>(`targets${toQuery(own)}`);
  const { data: forecast, error: forecastError, reload: reloadForecast } = useBtQuery<{ windows: ForecastWindow[] }>(`targets${toQuery({ ...own, view: 'forecast' })}`);
  const [editing, setEditing] = useState<TargetForm | null>(null);
  const [deleting, setDeleting] = useState<CollectionTarget | null>(null);

  /** A company-wide target is for people who see every project. */
  const mayManage = (projectId: string | undefined) => (projectId ? can('Targets', 'Manage', projectId) : lookups.allProjects && can('Targets', 'Manage'));
  const thisWeek = isoWeekOf(lookups.today);
  const currentWeek = data?.weeks.find((row) => row.week === thisWeek);
  // A past year has no "this week" to show.
  const showsThisWeek = filters.fy === 'all' || filters.fy === lookups.currentFy;
  const inYear = data?.financialYear === 'all' ? 'all years' : `FY ${data?.financialYear ?? ''}`;

  const remove = async (target: CollectionTarget) => {
    try {
      await btFetch(`targets/${target.id}`, { method: 'DELETE' });
      toast({ title: 'Target removed' });
      reload();
    } catch (caught) {
      toast({ title: 'Could not remove the target', description: messageOf(caught, 'Try again.'), variant: 'destructive' });
      throw caught;
    }
  };

  const targetColumns: BtColumn<CollectionTarget>[] = [
    { key: 'week', header: 'Week', pinned: true, mobile: 'title', sortValue: (row) => row.week, cell: (row) => <span className="whitespace-nowrap">{weekLabel(row.week)}</span>, total: 'Total' },
    { key: 'project', header: 'Project', mobile: 'detail', className: 'sm:min-w-[9rem]', sortValue: (row) => row.projectNameSnapshot ?? '', cell: (row) => <ClampedText text={row.projectNameSnapshot ?? 'Company-wide'} lines={2} /> },
    { key: 'amount', header: 'Target', align: 'right', mobile: 'aside', sortValue: (row) => row.amount, cell: (row) => <Amount value={row.amount} />, total: <Amount value={sumBy(data?.targets ?? [], (row) => row.amount)} /> },
    { key: 'responsible', header: 'Responsible', mobile: 'detail', cell: (row) => <ClampedText text={row.responsibleName} lines={2} /> },
    { key: 'probability', header: 'Probability', align: 'right', mobile: 'detail', cell: (row) => (row.probability !== undefined ? `${row.probability}%` : '—') },
    { key: 'expected', header: 'Expected on', mobile: 'detail', cell: (row) => <ShortDate value={row.expectedDate} /> },
    { key: 'remarks', header: 'Remarks', defaultHidden: true, mobile: 'more', cell: (row) => <TruncatedText text={row.remarks} className="max-w-[200px]" /> },
    {
      key: 'actions',
      header: '',
      label: 'Actions',
      pinned: true,
      mobile: 'actions',
      align: 'right',
      cell: (row) =>
        mayManage(row.projectId) ? (
          <div className="flex justify-end gap-1">
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs max-sm:h-9" onClick={() => setEditing({ id: row.id, week: row.week, projectId: row.projectId ?? '', amount: String(row.amount), responsibleId: row.responsibleId ?? '', probability: row.probability !== undefined ? String(row.probability) : '', expectedDate: row.expectedDate ?? '', remarks: row.remarks ?? '' })}>
              Edit
            </Button>
            <Button size="sm" variant="ghost" className="h-7 px-2 text-rose-700 max-sm:h-9" aria-label={`Remove the target of ${weekLabel(row.week)}`} title="Remove" onClick={() => setDeleting(row)}>
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Target}
        title="Collection targets & forecast"
        actions={
          can('Targets', 'Manage') ? (
            <Button size="sm" className="gap-1.5" onClick={() => setEditing({ id: '', week: thisWeek, projectId: filters.get('project'), amount: '', responsibleId: '', probability: '', expectedDate: '', remarks: '' })}>
              <Plus className="h-4 w-4" /> Set target
            </Button>
          ) : null
        }
      />
      <BillFilterBar filters={filters} page="targets" {...TARGET_SCOPE} />
      <BtError message={error} onRetry={reload} />
      <BtError message={forecastError} onRetry={reloadForecast} />
      {loading && !data ? <BtLoading /> : null}
      <div className={showsThisWeek ? 'grid grid-cols-1 gap-4 xl:grid-cols-3' : 'grid grid-cols-1 gap-4'}>
        {data && showsThisWeek ? (
          <StatStrip
            title={
              <>
                This week <span className="text-xs font-normal text-slate-500">{weekLabel(thisWeek)}</span>
              </>
            }
            grid="grid-cols-3"
            items={[
              { label: 'Target', value: <Amount value={currentWeek?.target ?? 0} compact /> },
              { label: 'Collected', value: <Amount value={currentWeek?.actual ?? 0} compact />, tone: 'text-emerald-700' },
              { label: 'Achieved', value: percentText(currentWeek?.achievement) },
            ]}
          />
        ) : null}
        {forecast ? (
          <StatStrip
            className={showsThisWeek ? 'xl:col-span-2' : undefined}
            title="Expected"
            grid="grid-cols-2 sm:grid-cols-3 lg:grid-cols-6"
            items={forecast.windows.map((window) => ({
              label: window.label,
              value: <Amount value={window.amount} compact />,
              tone: window.key === 'overdue' ? 'text-rose-700' : undefined,
              hint: `${window.count.toLocaleString('en-IN')} bill${window.count === 1 ? '' : 's'}`,
              href: can('Reports', 'View') ? `/bill-tracking/reports/forecast${toQuery({ ...own, window: window.key })}` : undefined,
            }))}
          />
        ) : null}
      </div>
      {data ? (
        <>
          <ChartPanel title={`Target vs actual, ${inYear}`} description={`The latest ${CHART_WEEKS} weeks with a target or a receipt. Actual is verified receipts dated in the week.`} href={can('Reports', 'View') ? `/bill-tracking/reports/performance${toQuery(own)}` : undefined} linkLabel="By project or owner">
            <TargetActualChart data={data.weeks.slice(-CHART_WEEKS)} />
          </ChartPanel>
          <BtTable compact caption="Targets" rows={data.targets} columns={targetColumns} storageKey="targets" showTotals empty={<BtEmpty title={data.financialYear === 'all' ? 'No targets set.' : 'No targets set for this year.'} description="Set a weekly collection target for a project or the whole company." />} />
        </>
      ) : null}

      {editing ? (
        <TargetDialog
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            toast({ title: 'Target saved' });
            reload();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        destructive
        title="Remove this target?"
        description={deleting ? `${formatINR(deleting.amount)} for ${weekLabel(deleting.week)}, ${deleting.projectNameSnapshot ?? 'company-wide'}. Receipts are not touched.` : undefined}
        confirmLabel="Remove"
        onConfirm={() => (deleting ? remove(deleting) : undefined)}
      />
    </div>
  );
}

function TargetDialog({ initial, onClose, onSaved }: { initial: TargetForm; onClose: () => void; onSaved: () => void }) {
  const lookups = useLookups();
  const { can } = useBt();
  const projects = useProjectOptions({ active: true, keep: initial.projectId }).filter((project) => can('Targets', 'Manage', project.value));
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = (changes: Partial<TargetForm>) => setForm((current) => ({ ...current, ...changes }));
  const amount = parseAmount(form.amount);
  const probability = form.probability.trim() ? Number(form.probability) : undefined;
  const oddProbability = probability !== undefined && !(probability >= 0 && probability <= 100);
  // Company-wide is for people who see every project; anybody else names one.
  const needsProject = !lookups.allProjects && !form.projectId;

  const save = async () => {
    setSaving(true);
    setError(null);
    const body = { week: form.week, projectId: form.projectId || undefined, amount, responsibleId: form.responsibleId || undefined, probability, expectedDate: form.expectedDate, remarks: form.remarks };
    try {
      if (form.id) await btFetch(`targets/${form.id}`, { method: 'PUT', body });
      else await btFetch('targets', { body });
      onSaved();
    } catch (caught) {
      setError(messageOf(caught, 'Could not save.'));
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className={PM_DIALOG.content}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>{form.id ? 'Edit target' : 'Set collection target'}</DialogTitle>
          <DialogDescription>Compared with verified receipts dated in the same week, Monday to Sunday.</DialogDescription>
        </DialogHeader>
        <div className={PM_DIALOG.bodyGrid} {...PICKERS_SCROLL}>
          <FormField label="Week *" htmlFor="bt-target-week">
            <WeekSelect id="bt-target-week" value={form.week} onChange={(week) => change({ week })} />
          </FormField>
          <FormField label="Target amount *" htmlFor="bt-target-amount">
            <MoneyInput id="bt-target-amount" value={form.amount} onChange={(value) => change({ amount: value })} />
          </FormField>
          <FormField label={lookups.allProjects ? 'Project' : 'Project *'} htmlFor="bt-target-project" className="sm:col-span-2">
            <SearchSelect id="bt-target-project" value={form.projectId} onChange={(projectId) => change({ projectId })} options={projects} emptyLabel={lookups.allProjects ? 'Company-wide' : undefined} placeholder="Choose a project" searchPlaceholder="Name, site code or client" noMatch="No project matches." />
          </FormField>
          <FormField label="Responsible" htmlFor="bt-target-person" className="sm:col-span-2">
            <PersonSelect id="bt-target-person" value={form.responsibleId} onChange={(responsibleId) => change({ responsibleId })} emptyLabel="Nobody named" />
          </FormField>
          <FormField label="Probability %" htmlFor="bt-target-probability" hint={oddProbability ? <span className="text-rose-700">Between 0 and 100.</span> : undefined}>
            <Input id="bt-target-probability" inputMode="numeric" value={form.probability} onChange={(event) => change({ probability: event.target.value })} />
          </FormField>
          <FormField label="Expected on" htmlFor="bt-target-expected">
            <Input id="bt-target-expected" type="date" value={form.expectedDate} onChange={(event) => change({ expectedDate: event.target.value })} />
          </FormField>
          <FormField label="Remarks" htmlFor="bt-target-remarks" className="sm:col-span-2">
            <Textarea id="bt-target-remarks" rows={2} value={form.remarks} onChange={(event) => change({ remarks: event.target.value })} />
          </FormField>
          <div className="empty:hidden sm:col-span-2">
            <BtError message={error} />
          </div>
        </div>
        <DialogFooter className={PM_DIALOG.footer}>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={saving || amount === null || amount <= 0 || !form.week || needsProject || oddProbability} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save target'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
