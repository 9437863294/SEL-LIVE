'use client';

/**
 * Collections (`/bill-tracking/collections`): every bank receipt, the bills it was put to and its
 * verification state. Receipts are verified, cancelled and — where part of one is still held without a
 * bill — allocated from here.
 */

import { useState } from 'react';
import Link from 'next/link';
import { Plus, Wallet } from 'lucide-react';

import { ClampedText } from '@/components/shared/clamped-text';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { PM_DIALOG } from '@/components/project-management/pm-shell';
import { useToast } from '@/hooks/use-toast';
import { parseAmount } from '@/lib/bill-tracking/form-helpers';
import { formatINR, subtractMoney, sumMoney, toPaise } from '@/lib/bill-tracking/money';
import { PAYMENT_MODES, type BillCollection } from '@/lib/bill-tracking/types';
import { cn } from '@/lib/utils';

import { SaveWithdrawn, useCheckedSave } from './bt-checks';
import { btFetch, useBt, useBtQuery, useDebounced, useLookups } from './bt-client';
import { BillFilterBar, RECEIPT_STATUS_LABELS, useAppliedFilters, useUrlFilters, type FilterScope } from './bt-filters';
import { SearchSelect, useProjectOptions } from './bt-pickers';
import { ToolbarSearch, ToolbarSelect } from './bt-toolbar';
import { BtTable, Pager, type BtColumn } from './bt-table';
import { Amount, BtEmpty, BtError, BtLoading, ExportMenu, FormField, PICKERS_SCROLL, StatStrip, TruncatedText, dateText } from './bt-ui';
import { MoneyInput } from './form-kit';

/** A receipt as this person may see it: `partOf` other bills it pays are on projects not shown. */
type ReceiptRow = BillCollection & { partOf?: number };

interface Response {
  rows: ReceiptRow[];
  page: number;
  pages: number;
  pageSize: number;
  total: number;
  /** Cancelled receipts are left out of rows and totals unless the status filter asks for them: how many. */
  cancelledCount?: number;
  totals: { count: number; amount: number; verified: number; draft: number; unallocated: number };
}

const SCOPE: FilterScope = { kind: 'receipts' };
const nameOf = (bill: { gstInvoiceNumber?: string; billSerialNumber?: string }) => bill.gstInvoiceNumber || bill.billSerialNumber || 'NA';
const message = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

/** Lines of one receipt shown in its row before "+2 more". */
const LINES = 3;

export default function CollectionsRegister() {
  const lookups = useLookups();
  const { can } = useBt();
  const { toast } = useToast();
  const filters = useUrlFilters();
  const applied = useAppliedFilters(filters, SCOPE);
  const page = Number(filters.get('page')) || 1;
  const { data, loading, error, reload } = useBtQuery<Response>(`collections?${filters.apiQuery({ page })}`);
  const checked = useCheckedSave();
  const [verifying, setVerifying] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<ReceiptRow | null>(null);
  const [allocating, setAllocating] = useState<ReceiptRow | null>(null);

  const verify = async (receipt: ReceiptRow) => {
    setVerifying(receipt.id);
    try {
      await checked.run((acknowledged) => btFetch(`collections/${receipt.id}`, { body: { action: 'verify', acknowledged } }));
      toast({ title: 'Receipt verified', description: `${formatINR(receipt.amount)} of ${dateText(receipt.receiptDate)}` });
      reload();
    } catch (caught) {
      if (!(caught instanceof SaveWithdrawn)) toast({ title: 'Could not verify the receipt', description: message(caught, 'Try again.'), variant: 'destructive' });
    } finally {
      setVerifying(null);
    }
  };

  /** Whether an action is allowed on every project of the receipt in view; the server has the last word. */
  const mayOn = (receipt: ReceiptRow, action: string) => receipt.allocations.every((allocation) => can('Collections', action, allocation.projectId));
  const actionsOf = (row: ReceiptRow) => {
    const canVerify = row.status === 'draft' && mayOn(row, 'Verify');
    const canCancel = row.status !== 'cancelled' && mayOn(row, 'Cancel');
    // Money put to bills on a verified receipt counts at once, so it needs Verify too.
    const canAllocate = row.status !== 'cancelled' && row.unallocatedAmount > 0 && mayOn(row, 'Add') && (row.status !== 'verified' || mayOn(row, 'Verify'));
    if (!canVerify && !canCancel && !canAllocate) return null;
    const size = 'h-7 px-1.5 text-xs max-sm:h-9 max-sm:px-3';
    return (
      <div className="flex justify-end gap-1">
        {canAllocate ? (
          <Button size="sm" variant="outline" className={size} onClick={() => setAllocating(row)}>
            Allocate
          </Button>
        ) : null}
        {canVerify ? (
          <Button size="sm" variant="outline" className={size} disabled={verifying === row.id} onClick={() => void verify(row)}>
            {verifying === row.id ? 'Verifying…' : 'Verify'}
          </Button>
        ) : null}
        {canCancel ? (
          <Button size="sm" variant="ghost" className={cn(size, 'text-rose-700')} onClick={() => setCancelling(row)}>
            Cancel
          </Button>
        ) : null}
      </div>
    );
  };

  /** The receipt's allocations a line each, so the invoice and what it got stand side by side. */
  const lines = (row: ReceiptRow, show: (allocation: ReceiptRow['allocations'][number]) => React.ReactNode, rest?: React.ReactNode) => (
    <div className="space-y-0.5 text-xs">
      {row.allocations.slice(0, LINES).map((allocation) => (
        <div key={allocation.billId}>{show(allocation)}</div>
      ))}
      {row.allocations.length > LINES ? rest : null}
    </div>
  );
  // Only a list holding such a receipt has the column: most never do.
  const anyHeld = Boolean(data?.rows.some((row) => row.unallocatedAmount));

  const columns: BtColumn<ReceiptRow>[] = [
    { key: 'date', header: 'Receipt date', mobile: 'title', pinned: true, sortValue: (row) => row.receiptDate, cell: (row) => <span className="whitespace-nowrap font-medium">{dateText(row.receiptDate)}</span>, total: 'Total' },
    { key: 'amount', header: 'Amount', align: 'right', mobile: 'aside', sortValue: (row) => row.amount, cell: (row) => <Amount value={row.amount} className="font-semibold" />, total: <Amount value={data?.totals.amount} /> },
    ...(anyHeld
      ? [{ key: 'held', header: 'Not allocated', align: 'right' as const, mobile: 'detail' as const, cell: (row: ReceiptRow) => (row.unallocatedAmount ? <Amount value={row.unallocatedAmount} className="font-medium text-amber-700" /> : <span className="text-muted-foreground">—</span>), total: <Amount value={data?.totals.unallocated} /> }]
      : []),
    {
      key: 'bills',
      header: 'Allocated to',
      mobile: 'detail',
      cell: (row) => (
        <>
          {lines(
            row,
            (allocation) => (
              <Link className="whitespace-nowrap text-emerald-700 hover:underline" title={`${formatINR(allocation.amount)} of this receipt`} href={`/bill-tracking/bills/${allocation.billId}`}>
                {nameOf(allocation)}
              </Link>
            ),
            <div className="text-muted-foreground" title={row.allocations.slice(LINES).map((allocation) => `${nameOf(allocation)}: ${formatINR(allocation.amount)}`).join('\n')}>
              +{row.allocations.length - LINES} more
            </div>,
          )}
          {row.partOf ? (
            <div className="mt-0.5 text-[11px] text-slate-500" title="The amount shown is the part put to the bills listed here.">
              Also pays {row.partOf} bill{row.partOf === 1 ? '' : 's'} elsewhere
            </div>
          ) : null}
        </>
      ),
    },
    { key: 'split', header: 'Per bill', align: 'right', defaultHidden: true, mobile: 'more', cell: (row) => lines(row, (allocation) => <Amount value={allocation.amount} signed />) },
    { key: 'project', header: 'Project', mobile: 'detail', className: 'sm:min-w-[8rem]', cell: (row) => <ClampedText text={[...new Set(row.allocations.map((allocation) => allocation.projectNameSnapshot))].join(' · ')} lines={2} /> },
    {
      key: 'status',
      header: 'Status',
      mobile: 'detail',
      cell: (row) => (
        <StatusBadge tone={row.status === 'verified' ? 'success' : row.status === 'draft' ? 'warning' : 'neutral'} className="px-1.5 text-[11px]" title={row.status === 'draft' ? 'Not counted as collected until it is verified.' : undefined}>
          {RECEIPT_STATUS_LABELS[row.status]}
        </StatusBadge>
      ),
    },
    { key: 'mode', header: 'Mode', mobile: 'more', cell: (row) => row.paymentMode?.replace(/_/g, ' ') ?? '—' },
    { key: 'utr', header: 'UTR / reference', mobile: 'detail', cell: (row) => <TruncatedText text={row.utrNumber || row.bankReference} className="max-w-[9rem]" /> },
    { key: 'account', header: 'Bank account', mobile: 'more', cell: (row) => <ClampedText text={row.bankAccountName} lines={2} /> },
    // A verified receipt with an account posts a credit to that account's Bank Balance ledger.
    { key: 'posted', header: 'In Bank Balance', defaultHidden: true, mobile: 'more', cell: (row) => (row.bankExpenseId ? 'Yes' : 'No') },
    { key: 'client', header: 'Client', defaultHidden: true, mobile: 'more', cell: (row) => <ClampedText text={row.clientNameSnapshot} lines={2} /> },
    { key: 'source', header: 'Source', defaultHidden: true, mobile: 'more', cell: (row) => (row.source === 'excel_import' ? 'Workbook import' : 'Manual') },
    { key: 'by', header: 'Recorded by', defaultHidden: true, mobile: 'more', cell: (row) => row.createdByName ?? row.createdBy },
    { key: 'actions', header: '', label: 'Actions', pinned: true, mobile: 'actions', align: 'right', cell: actionsOf },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Wallet}
        title="Collections"
        actions={
          can('Collections', 'Add') ? (
            <Button asChild size="sm" className="gap-1.5">
              <Link href="/bill-tracking/collections/new">
                <Plus className="h-4 w-4" /> Record receipt
              </Link>
            </Button>
          ) : null
        }
      />
      <BillFilterBar
        filters={filters}
        page="collections"
        {...SCOPE}
        inline={['status', 'mode']}
        extra={
          <>
            <ToolbarSelect label="Receipt" className="sm:min-w-0" value={filters.get('status')} onChange={(value) => filters.set({ status: value })} options={Object.entries(RECEIPT_STATUS_LABELS).map(([value, label]) => ({ value, label }))} />
            <ToolbarSelect label="Mode" className="sm:min-w-0" value={filters.get('mode')} onChange={(value) => filters.set({ mode: value })} options={PAYMENT_MODES.map((mode) => ({ value: mode, label: mode.replace(/_/g, ' ') }))} />
          </>
        }
        actions={
          <ExportMenu<ReceiptRow>
            compact
            loadAll
            spec={async () => {
              const all = await btFetch<Response>(`collections?${filters.exportQuery()}`);
              if (all.total > all.rows.length) toast({ title: 'Export incomplete', description: `Only ${all.rows.length.toLocaleString('en-IN')} of ${all.total.toLocaleString('en-IN')} receipts came back — narrow the filters and export again.`, variant: 'destructive' });
              return {
                title: 'Collections',
                fileName: `collections-${filters.fy === 'all' ? 'all-years' : filters.fy}`,
                generatedBy: lookups.user.name,
                meta: applied,
                rows: all.rows,
                columns: [
                  { key: 'date', label: 'Receipt Date', value: (row) => row.receiptDate },
                  { key: 'amount', label: 'Amount', value: (row) => row.amount, money: true },
                  { key: 'bills', label: 'Bills', value: (row) => row.allocations.map((a) => `${nameOf(a)}: ${a.amount}`).join('; ') },
                  { key: 'projects', label: 'Projects', value: (row) => [...new Set(row.allocations.map((a) => a.projectNameSnapshot))].join('; ') },
                  { key: 'unallocated', label: 'Not Allocated', value: (row) => row.unallocatedAmount, money: true },
                  { key: 'mode', label: 'Mode', value: (row) => row.paymentMode },
                  { key: 'utr', label: 'UTR', value: (row) => row.utrNumber },
                  { key: 'ref', label: 'Bank Reference', value: (row) => row.bankReference },
                  { key: 'account', label: 'Bank Account', value: (row) => row.bankAccountName },
                  { key: 'status', label: 'Status', value: (row) => RECEIPT_STATUS_LABELS[row.status] },
                ],
                totals: { amount: all.totals.amount, unallocated: all.totals.unallocated },
              };
            }}
          />
        }
      />
      {data ? (
        <StatStrip
          items={[
            { label: 'Receipts', value: data.totals.count.toLocaleString('en-IN') },
            { label: 'Verified', value: <Amount value={data.totals.verified} compact />, tone: 'text-emerald-700' },
            { label: 'Awaiting verification', value: <Amount value={data.totals.draft} compact />, tone: 'text-amber-700' },
            { label: 'Not allocated', value: <Amount value={data.totals.unallocated} compact />, info: 'Money received and held without a bill. Use Allocate on the receipt to put it to one.' },
          ]}
        />
      ) : null}
      <BtError message={error} onRetry={reload} />
      {loading && !data ? (
        <BtLoading />
      ) : (
        <BtTable
          compact
          rows={data?.rows ?? []}
          columns={columns}
          storageKey="collections-2"
          showTotals
          caption={data ? `${data.total.toLocaleString('en-IN')} receipt${data.total === 1 ? '' : 's'}${data.cancelledCount ? ` · ${data.cancelledCount.toLocaleString('en-IN')} cancelled not shown` : ''}` : undefined}
          footer={data && data.total > 0 ? <Pager page={data.page} pages={data.pages} total={data.total} pageSize={data.pageSize} onPage={(next) => filters.set({ page: String(next) }, false)} /> : undefined}
          rowClassName={(row) => (row.status === 'cancelled' ? 'opacity-50' : filters.get('highlight') === row.id ? 'bg-emerald-50' : undefined)}
          empty={<BtEmpty title="No receipts found." description="Record a receipt from a bill, or here for a payment covering several bills." />}
        />
      )}

      {cancelling ? (
        <CancelDialog
          receipt={cancelling}
          onClose={() => setCancelling(null)}
          onSave={async (reason) => {
            await checked.run((acknowledged) => btFetch(`collections/${cancelling.id}`, { body: { action: 'cancel', reason, acknowledged } }));
            toast({ title: 'Receipt cancelled' });
            setCancelling(null);
            reload();
          }}
        />
      ) : null}
      {allocating ? (
        <AllocateDialog
          receipt={allocating}
          onClose={() => setAllocating(null)}
          onSave={async (allocations) => {
            const left = await checked.run((acknowledged) => btFetch<{ unallocated: number }>(`collections/${allocating.id}`, { body: { action: 'allocate', allocations, acknowledged } }));
            toast({ title: 'Money allocated', description: left.unallocated ? `${formatINR(left.unallocated)} of the receipt is still held.` : 'The whole receipt is now on bills.' });
            setAllocating(null);
            reload();
          }}
        />
      ) : null}
      {checked.dialog}
    </div>
  );
}

function CancelDialog({ receipt, onClose, onSave }: { receipt: ReceiptRow; onClose: () => void; onSave: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSave(reason.trim());
    } catch (caught) {
      if (!(caught instanceof SaveWithdrawn)) setError(message(caught, 'Could not cancel the receipt.'));
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className={PM_DIALOG.content}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>Cancel receipt</DialogTitle>
          <DialogDescription>
            {formatINR(receipt.amount)} of {dateText(receipt.receiptDate)} is taken off every bill it was put to, and their outstanding goes back up. The receipt stays in the history.
          </DialogDescription>
        </DialogHeader>
        <div className={PM_DIALOG.body}>
          <FormField label="Reason *" htmlFor="bt-cancel-reason">
            <Textarea id="bt-cancel-reason" rows={3} value={reason} onChange={(event) => setReason(event.target.value)} />
          </FormField>
          <BtError message={error} />
        </div>
        <DialogFooter className={PM_DIALOG.footer}>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Keep it
          </Button>
          <Button variant="destructive" disabled={busy || reason.trim().length < 3} onClick={() => void save()}>
            {busy ? 'Cancelling…' : 'Cancel receipt'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** An open bill the held money can be put to (`GET bills/open`). */
interface OpenBill {
  id: string;
  billSerialNumber?: string;
  gstInvoiceNumber?: string;
  billDate: string;
  projectNameSnapshot: string;
  outstandingAmount: number;
  /** Why it cannot be paid yet (the client has not certified it). */
  receiptBlock?: string | null;
}

/** Puts the part of a receipt held without a bill to open bills, up to what is held. */
function AllocateDialog({ receipt, onClose, onSave }: { receipt: ReceiptRow; onClose: () => void; onSave: (allocations: { billId: string; amount: number }[]) => Promise<void> }) {
  const projects = useProjectOptions();
  const [search, setSearch] = useState('');
  const [project, setProject] = useState('');
  const [chosen, setChosen] = useState<{ bill: OpenBill; amount: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const params = new URLSearchParams({ q: useDebounced(search.trim()), project });
  const { data, loading, error: loadError, reload } = useBtQuery<{ bills: OpenBill[] }>(`bills/open?${params.toString()}`);

  const amounts = chosen.map((line) => parseAmount(line.amount));
  const left = subtractMoney(receipt.unallocatedAmount, sumMoney(amounts));
  const tooMuch = toPaise(left) < 0;
  const ready = chosen.length > 0 && !tooMuch && amounts.every((amount) => amount !== null && amount > 0);

  // A bill chosen stays at the top whatever is searched next. A credit note is owed by SEL: money
  // received cannot be put to it.
  const others = (data?.bills ?? []).filter((bill) => bill.outstandingAmount > 0 && !chosen.some((line) => line.bill.id === bill.id));
  const pick = (bill: OpenBill) => setChosen([...chosen, { bill, amount: String(Math.max(0, Math.min(left, bill.outstandingAmount))) }]);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSave(chosen.map((line, index) => ({ billId: line.bill.id, amount: amounts[index] as number })));
    } catch (caught) {
      if (!(caught instanceof SaveWithdrawn)) setError(message(caught, 'Could not allocate the money.'));
      setBusy(false);
    }
  };

  const facts = (bill: OpenBill) => (
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <span className="font-medium text-slate-800">{nameOf(bill)}</span>
        <span className="text-xs text-slate-600">
          <Amount value={bill.outstandingAmount} /> owed
        </span>
      </span>
      <span className="line-clamp-2 text-xs text-slate-500">
        {dateText(bill.billDate)} · {bill.projectNameSnapshot}
      </span>
      {bill.receiptBlock ? <span className="block text-xs text-amber-800">Waiting for the client’s certification</span> : null}
    </span>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className={PM_DIALOG.contentTall}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>Allocate held money</DialogTitle>
          <DialogDescription>
            {formatINR(receipt.unallocatedAmount)} of the receipt of {dateText(receipt.receiptDate)} is not on any bill yet.
          </DialogDescription>
        </DialogHeader>
        <div className={PM_DIALOG.bodyScroll} {...PICKERS_SCROLL}>
          {chosen.length ? (
            <ul className="space-y-2" aria-label="Bills chosen">
              {chosen.map((line) => (
                <li key={line.bill.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2">
                  <Checkbox checked onCheckedChange={() => setChosen(chosen.filter((other) => other !== line))} aria-label={`Take ${nameOf(line.bill)} off`} />
                  {facts(line.bill)}
                  <div className="w-full sm:w-44">
                    <MoneyInput aria-label={`Amount for ${nameOf(line.bill)}`} value={line.amount} onChange={(amount) => setChosen((current) => current.map((other) => (other.bill.id === line.bill.id ? { ...other, amount } : other)))} />
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-col gap-2 sm:flex-row">
            <ToolbarSearch className="flex-1" value={search} onChange={setSearch} placeholder="Search invoice or bill no." />
            <SearchSelect prefix="Project" aria-label="Project" className="h-9 sm:w-64" value={project} onChange={setProject} options={projects} emptyLabel="All projects" noMatch="No project matches." />
          </div>
          <BtError message={loadError} onRetry={reload} />
          {loading && !data ? <BtLoading className="min-h-[8rem]" label="Finding open bills…" /> : null}
          {data && !others.length ? <p className="py-6 text-center text-sm text-muted-foreground">{chosen.length ? 'No other open bill matches.' : 'No open bill matches.'}</p> : null}
          {others.length ? (
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200" aria-label="Open bills">
              {others.map((bill) => (
                <li key={bill.id}>
                  <label className={cn('flex items-start gap-3 px-3 py-2', bill.receiptBlock || toPaise(left) <= 0 ? 'opacity-60' : 'cursor-pointer hover:bg-emerald-50')} title={bill.receiptBlock ?? undefined}>
                    <Checkbox className="mt-1" checked={false} disabled={Boolean(bill.receiptBlock) || toPaise(left) <= 0} onCheckedChange={() => pick(bill)} aria-label={`Choose ${nameOf(bill)}`} />
                    {facts(bill)}
                  </label>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <BtError message={error} />
        <p className={cn('text-sm', tooMuch ? 'font-medium text-rose-700' : 'text-slate-600')} role="status">
          {tooMuch ? (
            <>
              That is <Amount value={-left} /> more than is held.
            </>
          ) : (
            <>
              Still held after this: <Amount value={left} className="font-semibold text-slate-900" />
            </>
          )}
        </p>
        <DialogFooter className={PM_DIALOG.footer}>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Close
          </Button>
          <Button disabled={busy || !ready} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Allocate'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
