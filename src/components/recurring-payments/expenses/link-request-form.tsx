'use client';

/**
 * Follows a request somebody already raised in Expenses for this bill, instead of raising another.
 * Opens on the vendor's own requests; one already linked to another payment cannot be picked.
 */

import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { FormDialog } from '@/components/shared/form-dialog';
import { SearchInput } from '@/components/shared/filter-bar';
import { StatusBadge } from '@/components/shared/status-badge';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { invoiceKey } from '@/lib/expenses-duplicate-bill';
import { outstandingAmountOf, type PaymentObligation } from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { linkPaymentToRequest, type SendOutcome } from '@/lib/recurring-payments-expense-client';
import type { ExpenseRequest } from '@/lib/types';
import { cn } from '@/lib/utils';
import { findExpenseRequests, paymentsByRequestNo } from './expense-data';
import { localDay, rupees } from './expense-rows';

const SHOWN = 50;
const SHORTEST_SEARCH = 2;

interface Found {
  term: string;
  rows: ExpenseRequest[];
  cut: boolean;
  /** Request number → the other payment it is linked to; `null` when that could not be read. */
  linked: Map<string, string> | null;
  error: boolean;
}

/** What the request asks for, GST included: its `amount` is the value before GST. */
const totalOf = (request: ExpenseRequest) => Number(request.statutory?.invoiceAmount ?? request.amount) || 0;

export function LinkRequestForm({ payment, onOpenChange, onDone, search: startWith = '' }: {
  payment: PaymentObligation;
  onOpenChange: (open: boolean) => void;
  onDone: (outcome: SendOutcome) => void;
  /** A number to look for from the start. */
  search?: string;
}) {
  const { toast } = useToast();
  const [search, setSearch] = useState(startWith);
  const [found, setFound] = useState<Found | null>(null);
  const [picked, setPicked] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState('');

  const typed = search.trim();
  const term = typed.length >= SHORTEST_SEARCH ? typed : '';
  const { id: paymentId, vendorName, billNumber } = payment;
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(
      async () => {
        try {
          const { rows, cut } = await findExpenseRequests({ vendorName, billNumber }, term);
          const linked = await paymentsByRequestNo(rows.slice(0, SHOWN).map((row) => row.requestNo.trim()), paymentId);
          if (!cancelled) setFound({ term, rows, cut, linked, error: false });
        } catch {
          if (!cancelled) setFound({ term, rows: [], cut: false, linked: null, error: true });
        }
      },
      term ? 400 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [billNumber, paymentId, term, vendorName]);

  const loading = found?.term !== term;
  const rows = loading ? [] : (found?.rows ?? []).slice(0, SHOWN);
  const takenBy = (request: ExpenseRequest) => found?.linked?.get(request.requestNo.trim());
  // Read against the rows on screen, so a request searched away is never linked unseen.
  const chosen = rows.find((row) => row.id === picked && !takenBy(row));
  const owed = outstandingAmountOf(payment);
  const isSameBill = (request: ExpenseRequest) => Boolean(invoiceKey(billNumber)) && invoiceKey(request.statutory?.invoiceNo) === invoiceKey(billNumber);
  const more = (found?.rows.length ?? 0) - rows.length;

  async function link() {
    if (!chosen) return;
    setBusy(true);
    setRefusal('');
    try {
      const outcome = await linkPaymentToRequest(paymentId, chosen.requestNo.trim());
      if (!outcome.ok) {
        setRefusal(outcome.reason);
        return;
      }
      toast({ title: `Linked to request ${outcome.requestNo}`, description: 'Its payment is followed from now on.' });
      onOpenChange(false);
      onDone(outcome);
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : 'The request could not be linked. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      size="xl"
      title="Link a request already in Expenses"
      description={`${payment.title}. ${vendorName || 'No vendor'}, ${billNumber ? `bill ${billNumber}` : 'no bill number'}, ${rupees(owed)} to be paid.`}
      submitLabel="Link this request"
      submitting={busy}
      submitDisabled={!chosen}
      onSubmit={link}
    >
      {/* Enter searches; it must not link the request that happens to be picked. */}
      <div onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }}>
        <SearchInput value={search} onChange={setSearch} placeholder="Request number or party, from its start" label="Search requests in Expenses" className="sm:max-w-md" />
      </div>
      {found?.error && !loading ? (
        <p role="alert" className="text-sm text-destructive">The requests could not be read. Check your connection, then close this and open it again.</p>
      ) : loading ? (
        <p className="flex min-h-32 items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Looking in Expenses
        </p>
      ) : !rows.length ? (
        <p className="flex min-h-32 items-center justify-center rounded-lg border border-dashed px-4 text-center text-sm text-muted-foreground" role="status">
          {term ? `No request number or party starts with “${term}”.` : `No request in Expenses is for ${vendorName || 'this vendor'}. Search by its number or by the name it was raised under.`}
        </p>
      ) : (
        <RadioGroup value={chosen?.id ?? ''} onValueChange={setPicked} aria-label="Request to link" className="block">
          <div className="overflow-hidden rounded-lg border">
            <Table className="min-w-[52rem]" containerClassName="max-h-[45vh]" stickyHeader>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10"><span className="sr-only">Choose</span></TableHead>
                  <TableHead>Request no.</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Party</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Bill no.</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead>Match</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((request) => {
                  const taken = takenBy(request);
                  const total = totalOf(request);
                  return (
                    <TableRow key={request.id} data-state={chosen?.id === request.id ? 'selected' : undefined} className={cn(taken ? 'text-muted-foreground' : 'cursor-pointer')} onClick={taken || busy ? undefined : () => setPicked(request.id)}>
                      <TableCell><RadioGroupItem value={request.id} disabled={Boolean(taken) || busy} aria-label={`Request ${request.requestNo}`} /></TableCell>
                      <TableCell className="whitespace-nowrap font-medium">{request.requestNo}</TableCell>
                      <TableCell className="whitespace-nowrap">{formatDay(localDay(request.createdAt))}</TableCell>
                      <TableCell className="max-w-[13rem] truncate" title={request.partyName}>{request.partyName || '—'}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{rupees(total)}</TableCell>
                      <TableCell className="max-w-[8rem] truncate" title={request.statutory?.invoiceNo}>{request.statutory?.invoiceNo || '—'}</TableCell>
                      <TableCell className="max-w-[9rem] truncate" title={request.generatedByDepartment}>{request.generatedByDepartment || '—'}</TableCell>
                      <TableCell>
                        {taken ? (
                          <StatusBadge tone="warning" title={`Linked to ${taken}`} className="max-w-[12rem]"><span className="truncate">Linked to {taken}</span></StatusBadge>
                        ) : isSameBill(request) ? (
                          <StatusBadge tone="success">Same bill</StatusBadge>
                        ) : Math.abs(total - owed) <= 1 ? (
                          <StatusBadge tone="info">Same amount</StatusBadge>
                        ) : '—'}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </RadioGroup>
      )}
      {!loading && (more > 0 || found?.cut) && (
        <p className="text-xs text-muted-foreground">
          {found?.cut ? 'There are more requests than could be read at once.' : `The newest ${SHOWN} are shown; ${more.toLocaleString('en-IN')} more were found.`} Search by number to find another.
        </p>
      )}
      {!loading && found?.linked === null && !found.error && <Warning>Requests already linked to another payment could not be checked here. Linking checks again.</Warning>}
      {chosen && Math.abs(totalOf(chosen) - owed) > 1 && (
        <Warning>Request {chosen.requestNo} is for {rupees(totalOf(chosen))}; {rupees(owed)} is still to be paid here. Link it only if it is for this bill.</Warning>
      )}
      {refusal && <p role="alert" className="text-sm font-medium text-destructive">{refusal}</p>}
    </FormDialog>
  );
}

function Warning({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}
