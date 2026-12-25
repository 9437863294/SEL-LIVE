'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, FileText, MoreHorizontal, ReceiptText, Undo2, WalletCards } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { FormDialog } from '@/components/shared/form-dialog';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableEmpty, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { currency, maskAccount, type PaymentExpenseVoucher, type PaymentObligation, type RecurringPaymentSettings } from '@/lib/recurring-payments';
import { deleteTransaction, liveTransactions } from '@/lib/recurring-payments-actions';
import { isFromBank, isReversed, reversalBlock, settledByTransaction, type RpTransaction } from '@/lib/recurring-payments-action-rules';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { cn } from '@/lib/utils';
import { RP_PIN_END, RP_PIN_END_HEAD } from '../rp-ui';
import { RecordNo, useExpenseLinks } from './expense-links';
import { dateTime } from './format';

const sumOf = (rows: RpTransaction[], pick: (row: RpTransaction) => number | undefined) => rows.reduce((sum, row) => sum + Number(pick(row) || 0), 0);
const referenceOf = (transaction: RpTransaction) => transaction.reversedReference || transaction.transactionReference || transaction.chequeNumber || '';
/** Bank Balance sends its account's short name; what was typed here is an account number. */
const bankOf = (transaction: RpTransaction) => (isFromBank(transaction) ? transaction.bankAccount : maskAccount(transaction.bankAccount)) || '';

/** Newest first, Bank Balance's before the ones recorded here by hand. */
const inOrder = (rows: RpTransaction[]) =>
  [...rows].sort((a, b) => Number(isFromBank(b)) - Number(isFromBank(a)) || String(b.paymentDate || '').localeCompare(String(a.paymentDate || '')));

/** A bank payment's voucher number; blank for one marked paid by hand in Daily Requisition. */
const voucherNoOf = (transaction: RpTransaction, voucher: PaymentExpenseVoucher | undefined) => voucher?.voucherNo || /^Voucher (.+)$/.exec(transaction.remarks || '')?.[1] || '';

type Open = { kind: 'view' | 'reverse'; transaction: RpTransaction } | null;

/**
 * What was paid against the bill. Bank Balance's vouchers come here by themselves and are only read;
 * payments recorded here by hand before that stay below them, and a wrong one can still be reversed.
 */
export function PaymentTransactions({ payment, transactions, settings }: { payment: PaymentObligation; transactions: RpTransaction[]; settings: RecurringPaymentSettings }) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const links = useExpenseLinks();
  const [open, setOpen] = useState<Open>(null);
  const [saving, setSaving] = useState(false);
  const close = () => setOpen(null);
  const canReverse = can('Delete Transaction', 'Recurring Payments.Payment Processing');

  const rows = useMemo(() => inOrder(transactions), [transactions]);
  const vouchers = new Map((payment.expense?.vouchers ?? []).map((voucher) => [voucher.id, voucher]));
  const live = liveTransactions(rows);
  const paid = sumOf(live, (row) => row.amount);
  const mismatch = Math.abs(paid - Number(payment.paidAmount || 0)) > 0.01;

  async function saveReversal(original: RpTransaction, reason: string) {
    if (!user || saving) return;
    setSaving(true);
    try {
      await deleteTransaction(payment, original, { reason }, user);
      close();
      toast({ title: 'Transaction reversed', description: `${currency(original.amount)} was taken back out of this payment.` });
    } catch (error) {
      toast({ title: 'The transaction was not reversed', description: error instanceof Error ? error.message : 'Try again.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <TableCard
        title="Payments made"
        icon={WalletCards}
        count={live.length}
        noun="payment"
        description="Vouchers come from Bank Balance by themselves. TDS belongs to the bill and is shown once, on its first payment. A reversed payment stays on the list, struck through, and counts nowhere."
        descriptionAs="info"
        scroll="natural"
        toolbar={mismatch && transactions.length ? (
          <p className="flex items-start gap-1.5 text-xs text-amber-800">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            These add up to {currency(paid)}, but the payment records {currency(payment.paidAmount || 0)} paid.
          </p>
        ) : undefined}
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Paid on</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead className="text-right">TDS</TableHead>
              <TableHead>Voucher</TableHead>
              <TableHead>Mode</TableHead>
              <TableHead>Bank</TableHead>
              <TableHead>UTR or cheque no.</TableHead>
              <TableHead>Copy</TableHead>
              <TableHead className={RP_PIN_END_HEAD}><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((transaction) => {
              const gone = isReversed(transaction);
              const struck = gone ? 'text-muted-foreground line-through' : undefined;
              const label = `${currency(transaction.amount)} paid on ${formatDay(transaction.paymentDate)}`;
              const voucher = vouchers.get(transaction.id);
              const voucherNo = voucherNoOf(transaction, voucher);
              const bank = bankOf(transaction);
              return (
                <TableRow key={transaction.id}>
                  <TableCell className={cn('whitespace-nowrap', struck)}>{formatDay(transaction.paymentDate)}</TableCell>
                  <TableCell className={cn('whitespace-nowrap text-right font-medium tabular-nums', struck)}>{currency(transaction.amount)}</TableCell>
                  <TableCell className={cn('whitespace-nowrap text-right tabular-nums', struck)}>{transaction.tdsAmount ? currency(transaction.tdsAmount) : '—'}</TableCell>
                  <TableCell className={cn('whitespace-nowrap', struck)}>
                    {!isFromBank(transaction) ? <StatusBadge tone="neutral">Recorded by hand</StatusBadge>
                      : voucherNo ? <RecordNo href={links.voucher(voucher?.bankPaymentId)}>{voucherNo}</RecordNo>
                      : <StatusBadge tone="neutral" title="Marked paid in Daily Requisition">No voucher</StatusBadge>}
                  </TableCell>
                  <TableCell className={cn('whitespace-nowrap', struck)}>{transaction.mode}</TableCell>
                  <TableCell className={cn('max-w-[8rem] truncate', struck)} title={bank || undefined}>{bank || '—'}</TableCell>
                  <TableCell className={cn('max-w-[10rem] truncate font-mono text-xs', struck)} title={referenceOf(transaction) || undefined}>{referenceOf(transaction) || '—'}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {gone ? <StatusBadge tone="neutral">Reversed</StatusBadge> : transaction.receiptUrl ? <CopyLink url={transaction.receiptUrl} label={`Copy for ${label}`} /> : 'None'}
                  </TableCell>
                  <TableCell className={RP_PIN_END}>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Actions for ${label}`}><MoreHorizontal className="h-4 w-4" aria-hidden="true" /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setOpen({ kind: 'view', transaction })}><ReceiptText className="mr-2 h-4 w-4" aria-hidden="true" />View details</DropdownMenuItem>
                        {!gone && !isFromBank(transaction) && canReverse && (
                          <DropdownMenuItem className="text-rose-700" onSelect={() => setOpen({ kind: 'reverse', transaction })}><Undo2 className="mr-2 h-4 w-4" aria-hidden="true" />Reverse</DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              );
            })}
            {!rows.length && <TableEmpty colSpan={9}>Nothing paid yet. Payments made in Bank Balance show here by themselves.</TableEmpty>}
          </TableBody>
          {live.length > 1 && (
            <TableFooter>
              <TableRow>
                <TableCell>Total</TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">{currency(paid)}</TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">{currency(sumOf(live, (row) => row.tdsAmount))}</TableCell>
                <TableCell colSpan={6} />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </TableCard>

      {open?.kind === 'view' && <TransactionDetails transaction={open.transaction} voucherNo={voucherNoOf(open.transaction, vouchers.get(open.transaction.id))} onClose={close} />}
      {open?.kind === 'reverse' && <ReverseTransactionDialog transaction={open.transaction} blocked={reversalBlock(payment, settings.controls)} saving={saving} onClose={close} onReverse={(reason) => saveReversal(open.transaction, reason)} />}
    </>
  );
}

function CopyLink({ url, label }: { url: string; label: string }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" aria-label={label} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
      <FileText className="h-3.5 w-3.5" aria-hidden="true" />View
    </a>
  );
}

/** Everything known about one payment, including what the table has no room for. */
function TransactionDetails({ transaction, voucherNo, onClose }: { transaction: RpTransaction; voucherNo: string; onClose: () => void }) {
  const isBank = isFromBank(transaction);
  const rows: Array<[string, ReactNode]> = [
    ['Paid on', formatDay(transaction.paymentDate)],
    ['Amount', currency(transaction.amount)],
    ['TDS', currency(transaction.tdsAmount)],
    ['GST', currency(transaction.gstAmount)],
    ['Other deductions', currency(transaction.deductionAmount)],
    ['Adjustment', currency(transaction.adjustmentAmount)],
    ['Settled in all', currency(settledByTransaction(transaction))],
    ['Mode', transaction.mode],
    ['Bank', bankOf(transaction) || 'Not recorded'],
    ...(isBank ? ([['Voucher', voucherNo || 'None: marked paid in Daily Requisition']] as Array<[string, ReactNode]>) : []),
    ['Reference', transaction.reversedReference || transaction.transactionReference || 'Not recorded'],
    ...(transaction.chequeNumber ? ([['Cheque number', transaction.chequeNumber]] as Array<[string, ReactNode]>) : []),
    ['Came from', isBank ? 'Bank Balance' : `Recorded by hand${transaction.paidByName ? ` by ${transaction.paidByName}` : ''}`],
    ...(isBank ? [] : ([['Recorded on', dateTime(transaction.createdAt)]] as Array<[string, ReactNode]>)),
    [isBank ? 'Copy' : 'Receipt', transaction.receiptUrl ? <CopyLink key="copy" url={transaction.receiptUrl} label={isBank ? 'View the copy' : 'View the receipt'} /> : 'None'],
    ...(!isBank && transaction.remarks ? ([['Remarks', transaction.remarks]] as Array<[string, ReactNode]>) : []),
  ];
  return (
    <FormDialog open onOpenChange={(next) => !next && onClose()} title="Payment made" cancelLabel="Close">
      {isReversed(transaction) && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Reversed{transaction.reversedByName ? ` by ${transaction.reversedByName}` : ''} on {dateTime(transaction.reversedAt)}. {transaction.reversedReason}
        </p>
      )}
      <dl className="divide-y text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4 py-2">
            <dt className="shrink-0 text-muted-foreground">{label}</dt>
            <dd className="min-w-0 text-right font-medium [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
    </FormDialog>
  );
}

function ReverseTransactionDialog({ transaction, blocked, saving, onClose, onReverse }: { transaction: RpTransaction; blocked: string | null; saving: boolean; onClose: () => void; onReverse: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <FormDialog open onOpenChange={(next) => !next && onClose()} title="Reverse transaction" description={`${currency(transaction.amount)} paid on ${formatDay(transaction.paymentDate)} by ${transaction.mode}`} submitLabel="Reverse transaction" submitting={saving} submitDisabled={Boolean(blocked) || !reason.trim()} onSubmit={() => onReverse(reason)}>
      {blocked ? (
        <p role="alert" className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />{blocked}</p>
      ) : (
        <p className="text-sm text-muted-foreground">
          {currency(settledByTransaction(transaction))} becomes outstanding again. If the bill&apos;s steps are done, it then waits for somebody to send it to Expenses. The entry stays on the list, struck through.
        </p>
      )}
      <div className="min-w-0 space-y-1.5">
        <Label htmlFor="reverse-reason">Reason</Label>
        <Textarea id="reverse-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={2} disabled={Boolean(blocked)} />
      </div>
    </FormDialog>
  );
}
