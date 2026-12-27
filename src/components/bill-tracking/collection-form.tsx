'use client';

/**
 * Record a receipt (`/bill-tracking/collections/new`).
 *
 * Opened from a bill (`?bill=`) it is a single-bill receipt with the outstanding pre-filled. Opened
 * on its own it is a bank receipt to split across several bills — "₹25 L from OPTCL: ₹10 L to bill
 * A, ₹8 L to B, ₹7 L to C". The allocation must add up to the receipt unless the user may hold the
 * difference unallocated. Credit notes that cover a bill in full settle it with a receipt of ₹0: an
 * adjustment, as no money moves. The server re-reads every bill in one transaction before posting, so
 * the outstanding shown here is advisory.
 */

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { collection as fsCollection, getDocs } from 'firebase/firestore';
import { Calculator, Plus, Trash2, Wallet } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ClampedText } from '@/components/shared/clamped-text';
import { PageHeader } from '@/components/shared/page-header';
import { accountLabel } from '@/components/bank-balance/page-kit';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { useToast } from '@/hooks/use-toast';
import { markNextNavigationAsReplace } from '@/lib/navigation-history';
import { db } from '@/lib/firebase';
import { btCheckLevels, type BtCheckKey, type BtFinding } from '@/lib/bill-tracking/checks';
import { allocateOldestFirst, setOffAgainst, settlesWithoutMoney, typedAmount } from '@/lib/bill-tracking/form-helpers';
import { formatINR, subtractMoney, sumMoney, toPaise } from '@/lib/bill-tracking/money';
import { PAYMENT_MODES, type BillTransactionType } from '@/lib/bill-tracking/types';
import type { BankAccount } from '@/lib/types';
import { cn } from '@/lib/utils';

import { SaveWithdrawn, newRequestId, useCheckedSave } from './bt-checks';
import { BtApiError, btFetch, useBt, useBtQuery, useDebounced, useLookups } from './bt-client';
import { SearchSelect, useProjectOptions } from './bt-pickers';
import { ToolbarSearch } from './bt-toolbar';
import { Amount, BtError, FormField, FormSection, Notice, dateText } from './bt-ui';
import { CLEAR_OF_BAR, FORM_GRID, FormBar, MoneyInput } from './form-kit';

interface OpenBill {
  id: string;
  transactionType: BillTransactionType;
  /** A credit / debit note: the invoice it adjusts. */
  againstBillId?: string;
  billSerialNumber?: string;
  gstInvoiceNumber?: string;
  billDate: string;
  projectId: string;
  projectNameSnapshot: string;
  clientNameSnapshot?: string;
  netReceivable: number;
  totalReceived: number;
  outstandingAmount: number;
  isRetentionBill: boolean;
  /** Why a receipt cannot be allocated to it yet (awaiting the client's certification), if so. */
  receiptBlock?: string | null;
}

interface Line {
  bill: OpenBill;
  amount: string;
}

/** An invoice, and the credit notes that leave nothing to receive on it. */
interface Covering {
  invoice: OpenBill;
  notes: OpenBill[];
}

const isNote = (bill: OpenBill) => bill.transactionType === 'credit_note' || bill.transactionType === 'debit_note';
/**
 * A note whose open balance the client takes off what it pays — a credit note — set off in the
 * receipt. A debit note's balance is owed on top: it is a bill like any other, added if it is paid too.
 */
const isSetOff = (bill: OpenBill) => isNote(bill) && bill.outstandingAmount < 0;

/** The open credit notes raised against these invoices (none on a failed read — the receipt still works). */
async function openNotesAgainst(invoiceIds: string[]): Promise<OpenBill[]> {
  try {
    return (await btFetch<{ bills: OpenBill[] }>(`bills/open?against=${invoiceIds.join(',')}`)).bills.filter(isSetOff);
  } catch {
    return [];
  }
}

/**
 * Whether an invoice's open credit notes leave something to receive on it. Notes that cover it in full
 * are not set off unasked: the person says so (`settleWithNotes`), as no money is then expected.
 */
const leavesMoney = (invoice: OpenBill, notes: readonly OpenBill[]) => toPaise(invoice.outstandingAmount) + toPaise(sumMoney(notes.map((note) => note.outstandingAmount))) > 0;

const billName = (bill: OpenBill) => bill.gstInvoiceNumber || bill.billSerialNumber || 'A bill';
const names = (bills: readonly OpenBill[]) => bills.map(billName).join(', ');

/** The lines with these notes added beside their invoice — unless the invoice, or a note, went or came meanwhile. */
const withNotes = (lines: Line[], invoiceId: string, notes: readonly { bill: OpenBill; amount: number }[]): Line[] =>
  lines.some((line) => line.bill.id === invoiceId) ? [...lines, ...notes.filter((note) => !lines.some((line) => line.bill.id === note.bill.id)).map((note) => ({ bill: note.bill, amount: String(note.amount) }))] : lines;

/** The account this person last recorded a receipt into, kept in this browser as the next one's starting choice. */
const lastAccountKey = (userId: string) => `bill-tracking:last-bank-account:${userId}`;
function readLastAccount(userId: string): string {
  try {
    return window.localStorage.getItem(lastAccountKey(userId)) ?? '';
  } catch {
    return '';
  }
}
function keepLastAccount(userId: string, accountId: string) {
  try {
    window.localStorage.setItem(lastAccountKey(userId), accountId);
  } catch {
    // Storage blocked: the next receipt starts without an account, as before.
  }
}

/** The cells of the two bill lists: one value to a column from a tablet up, a small card on a phone. */
const LINE_GRID = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1.15fr)_5.75rem_7.25rem_8.75rem_2.25rem] md:gap-x-2';
const FOUND_GRID = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_5.75rem_7.25rem_5.5rem] md:gap-x-2';
const LIST_HEAD = 'hidden px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 md:grid';
/** The cell a phone's card puts in its first line: the invoice on the left, a figure or button on the right. */
const CARD_LEFT = 'col-start-1 row-start-1 md:col-auto md:row-auto';
const CARD_RIGHT = 'col-start-2 row-start-1 md:col-auto md:row-auto';

/** What the bill is, where it is not a plain invoice; a note says which invoice it takes from. */
function KindTag({ bill, invoice }: { bill: OpenBill; invoice?: OpenBill }) {
  if (isNote(bill)) {
    return (
      <span className="inline-block rounded bg-rose-50 px-1.5 py-0.5 text-[11px] font-semibold text-rose-700">
        {bill.transactionType === 'credit_note' ? 'Credit note' : 'Debit note'}
        {invoice ? ` on ${billName(invoice)}` : ''}
      </span>
    );
  }
  return bill.isRetentionBill ? <span className="inline-block rounded bg-violet-50 px-1.5 py-0.5 text-[11px] font-semibold text-violet-700">Retention bill</span> : null;
}

export default function CollectionForm() {
  const lookups = useLookups();
  const { can } = useBt();
  const router = useRouter();
  const params = useSearchParams();
  const { toast } = useToast();
  const checkedSave = useCheckedSave();
  const preselected = params.get('bill');
  // A form: the arrow and Cancel go back where it was opened from, and leave it out of the history.
  const back = useBackNavigation(preselected ? `/bill-tracking/bills/${preselected}` : '/bill-tracking/collections', { replace: true, fallbackLabel: preselected ? 'Back to the bill' : 'Back to Collections' });

  const [receiptDate, setReceiptDate] = useState(lookups.today);
  const [amount, setAmount] = useState('');
  /** Set once the amount is typed: an answer that arrives later no longer changes it. */
  const isAmountTyped = useRef(false);
  const [mode, setMode] = useState<string>('RTGS');
  const [utr, setUtr] = useState('');
  const [bankReference, setBankReference] = useState('');
  /** Null until one is chosen here: the last account used, if it is still active. */
  const [pickedAccountId, setPickedAccountId] = useState<string | null>(null);
  const [lastAccountId] = useState(() => readLastAccount(lookups.user.id));
  const [bankAccounts, setBankAccounts] = useState<BankAccount[] | null>(null);
  const [accountsFailed, setAccountsFailed] = useState(false);
  const [remarks, setRemarks] = useState('');
  const [verifyNow, setVerifyNow] = useState(true);
  const [allowUnallocated, setAllowUnallocated] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('');
  const debounced = useDebounced(search);
  const projectOptions = useProjectOptions();
  // One id for this form's save: sent again after a lost reply, the receipt is not recorded twice.
  const [requestId] = useState(newRequestId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What the server refused the last save for (Settings → Checks), shown at the field it is about. */
  const [refused, setRefused] = useState<BtFinding[]>([]);
  const refusedFor = (...checks: BtCheckKey[]) => refused.filter((finding) => checks.includes(finding.check)).map((finding) => finding.message).join(' ');
  /** Credit notes not set off because they cover an invoice's whole outstanding — offered beside the allocation. */
  const [covering, setCovering] = useState<Covering[]>([]);
  const offerNotes = (invoice: OpenBill, notes: OpenBill[]) => setCovering((current) => [...current.filter((entry) => entry.invoice.id !== invoice.id), { invoice, notes }]);

  const { data: preset, loading: presetLoading, error: presetError } = useBtQuery<{ bills: OpenBill[] }>(preselected ? `bills/open?ids=${preselected}` : null);
  useEffect(() => {
    const bill = preset?.bills.find((entry) => entry.id === preselected);
    if (bill && !bill.receiptBlock && lines.length === 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time fill once the preselected bill has loaded
      setLines([{ bill, amount: String(bill.outstandingAmount) }]);
      if (!isAmountTyped.current) setAmount(String(bill.outstandingAmount));
      // The client pays the invoice less its credit notes: set those off in the same receipt, so the
      // amount expected is what actually arrives and every bill involved is settled. An amount typed
      // while they were being looked up stays.
      if (!isNote(bill)) {
        void openNotesAgainst([bill.id]).then((notes) => {
          if (!notes.length) return;
          if (!leavesMoney(bill, notes)) {
            offerNotes(bill, notes);
            return;
          }
          setLines((current) => withNotes(current, bill.id, notes.map((note) => ({ bill: note, amount: note.outstandingAmount }))));
          if (!isAmountTyped.current) setAmount(String(sumMoney([bill.outstandingAmount, ...notes.map((note) => note.outstandingAmount)])));
        });
      }
    }
    // Only on first load of the preselected bill.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset]);

  /**
   * The Bank Balance accounts, read straight from Firestore — Bill Tracking itself is API-only,
   * but `bankAccounts` is ordinary Bank Balance master data the browser already reads elsewhere.
   * Choosing one makes a verified receipt post a Credit to that account's ledger.
   */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const snapshot = await getDocs(fsCollection(db, 'bankAccounts'));
        if (cancelled) return;
        setBankAccounts(
          snapshot.docs
            .map((entry) => ({ id: entry.id, ...entry.data() }) as BankAccount)
            .filter((account) => account.status === 'Active')
            .sort((a, b) => accountLabel(a).localeCompare(accountLabel(b))),
        );
      } catch {
        if (!cancelled) setAccountsFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const accountsLoading = bankAccounts === null && !accountsFailed;
  const chosenAccount = bankAccounts?.find((account) => account.id === (pickedAccountId ?? lastAccountId));

  const searchQuery = `bills/open?q=${encodeURIComponent(debounced)}${projectFilter ? `&project=${projectFilter}` : ''}`;
  const { data: candidates, loading: searching, error: searchError } = useBtQuery<{ bills: OpenBill[] }>(searchQuery);

  /* ── the allocation ───────────────────────────────────────────────────── */
  const tolerance = lookups.config.settings.tolerance;
  const amounts = lines.map((line) => typedAmount(line.amount));
  const allocated = sumMoney(amounts);
  const receipt = typedAmount(amount);
  const unallocated = subtractMoney(receipt, allocated);
  const balanced = toPaise(unallocated) === 0;
  // Rights are asked for every project the receipt pays, as the server does.
  const onEveryBill = (action: string) => can('Collections', action) && lines.every((line) => can('Collections', action, line.bill.projectId));
  const canHold = onEveryBill('Hold Unallocated');
  const canVerify = onEveryBill('Verify');
  const verifying = verifyNow && canVerify;
  // The credit notes cover the bills exactly: nothing is received, and the receipt is an adjustment.
  const isWithoutMoney = settlesWithoutMoney(receipt, amounts);
  const paymentMode = isWithoutMoney ? 'ADJUSTMENT' : mode;
  const postsNoCredit = paymentMode === 'ADJUSTMENT';

  // A line's sign must follow its bill's open balance — a credit note is set off with a negative
  // amount, a bill is paid with a positive one; the server refuses the other way round.
  const wrongSign = lines.filter((line) => {
    const value = typedAmount(line.amount);
    const open = line.bill.outstandingAmount;
    return value !== 0 && open !== 0 && Math.sign(value) !== Math.sign(open);
  });
  // More than a bill's open balance (a note's balance is negative, so compared by size). A bill can be
  // over received; a credit note cannot be set off for more than is left on it.
  const tooMuch = lines.filter((line) => !wrongSign.includes(line) && Math.abs(typedAmount(line.amount)) > Math.abs(line.bill.outstandingAmount) + tolerance);
  const overSetOff = tooMuch.filter((line) => isSetOff(line.bill));
  const overReceived = tooMuch.filter((line) => !isSetOff(line.bill));
  const zeroLines = lines.filter((line) => toPaise(typedAmount(line.amount)) === 0);
  const setOff = sumMoney(lines.filter((line) => isSetOff(line.bill)).map((line) => typedAmount(line.amount)));

  /* ── the date ─────────────────────────────────────────────────────────── */
  const futureLevel = btCheckLevels(lookups.config.settings.checks).receiptInFuture;
  const isFuture = receiptDate > lookups.today && futureLevel !== 'off';

  /** What still stops the save, said beside the button. */
  const problem = !can('Collections', 'Add')
    ? 'You do not have the right to record receipts.'
    : !receiptDate
      ? 'Enter the receipt date.'
      : isFuture && futureLevel === 'stop'
        ? 'Correct the receipt date: it is after today.'
        : !lines.length
          ? 'Add the bills this receipt pays.'
          : zeroLines.length
            ? `Give ${names(zeroLines.map((line) => line.bill))} an amount, or remove ${zeroLines.length === 1 ? 'it' : 'them'}.`
            : wrongSign.length
              ? 'Correct the amount entered the wrong way round.'
              : overSetOff.length
                ? `No more than ${formatINR(Math.abs(overSetOff[0].bill.outstandingAmount))} is left on ${billName(overSetOff[0].bill)} to set off.`
                : toPaise(receipt) === 0 && !isWithoutMoney
                  ? 'Enter the amount received.'
                  : Math.abs(allocated) > Math.abs(receipt)
                    ? `The bills add up to ${formatINR(Math.abs(unallocated))} more than the receipt.`
                    : !balanced && !(allowUnallocated && canHold && Math.sign(allocated) === Math.sign(receipt))
                      ? canHold
                        ? `Allocate the ${formatINR(Math.abs(unallocated))} left, or tick to hold it.`
                        : `Allocate the ${formatINR(Math.abs(unallocated))} left: holding money unallocated needs a further right.`
                      : accountsLoading && !postsNoCredit
                        ? 'Loading the bank accounts…'
                        : null;

  const addBill = (bill: OpenBill) => {
    if (lines.some((line) => line.bill.id === bill.id)) return;
    const remaining = Math.max(0, Math.min(bill.outstandingAmount, receipt ? unallocated : bill.outstandingAmount));
    setLines((current) => [...current, { bill, amount: String(remaining || bill.outstandingAmount) }]);
    if (!isNote(bill)) {
      void openNotesAgainst([bill.id]).then((notes) => {
        if (!notes.length) return;
        if (!leavesMoney(bill, notes)) {
          offerNotes(bill, notes);
          return;
        }
        setLines((current) => withNotes(current, bill.id, notes.map((note) => ({ bill: note, amount: note.outstandingAmount }))));
      });
    }
  };

  /** Removes a bill — and, for an invoice, the notes that were set off against it. */
  const removeBill = (billId: string) => setLines((current) => current.filter((entry) => entry.bill.id !== billId && !(isSetOff(entry.bill) && entry.bill.againstBillId === billId)));

  const isInLines = (bill: OpenBill) => lines.some((line) => line.bill.id === bill.id);
  const offers = covering.filter((entry) => isInLines(entry.invoice) && !entry.notes.some(isInLines));
  /** Sets the notes off against their invoice, up to what is open on it; nothing else to pay makes it a receipt of ₹0. */
  const settleWithNotes = ({ invoice, notes }: Covering) => {
    const settled = withNotes(
      lines.map((line) => (line.bill.id === invoice.id ? { ...line, amount: String(invoice.outstandingAmount) } : line)),
      invoice.id,
      setOffAgainst(invoice.outstandingAmount, notes),
    );
    const expected = sumMoney(settled.map((line) => typedAmount(line.amount)));
    setLines(settled);
    if (toPaise(expected) === 0 || !isAmountTyped.current) setAmount(String(expected));
  };

  const submit = async () => {
    if (problem || saving) return;
    setSaving(true);
    setError(null);
    setRefused([]);
    const body = {
      receiptDate,
      amount: receipt,
      allocations: lines.map((line) => ({ billId: line.bill.id, amount: typedAmount(line.amount) })),
      paymentMode,
      utrNumber: utr,
      bankReference,
      // The id drives the bank posting; the label is kept for the registers and the audit trail.
      bankAccountId: chosenAccount ? chosenAccount.id : '',
      bankAccountName: chosenAccount ? accountLabel(chosenAccount) : '',
      remarks,
      verifyNow: verifying,
      allowUnallocated: allowUnallocated && !balanced,
      requestId,
    };
    try {
      const result = await checkedSave.run((acknowledged) => btFetch<{ id: string }>('collections', { body: { ...body, acknowledged } }));
      if (chosenAccount) keepLastAccount(lookups.user.id, chosenAccount.id);
      toast({
        title: verifying ? 'Receipt recorded and verified' : 'Receipt recorded, awaiting verification',
        description: isWithoutMoney ? 'Settled with the credit notes. No money moved.' : `${formatINR(receipt)} across ${lines.length} bill${lines.length === 1 ? '' : 's'}.`,
      });
      markNextNavigationAsReplace();
      router.replace(lines.length === 1 ? `/bill-tracking/bills/${lines[0].bill.id}?tab=collections` : `/bill-tracking/collections?highlight=${result.id}`);
    } catch (caught) {
      // Gone back from a warning: the form stays as it was, with nothing to report.
      if (!(caught instanceof SaveWithdrawn)) {
        setError(caught instanceof Error ? caught.message : 'Could not record the receipt.');
        const stops = caught instanceof BtApiError ? (caught.details as { stops?: BtFinding[] } | undefined)?.stops : undefined;
        setRefused(Array.isArray(stops) ? stops : []);
      }
      setSaving(false);
    }
  };

  const presetBlocked = preset?.bills.find((entry) => entry.id === preselected && entry.receiptBlock);
  const shownCandidates = (candidates?.bills ?? []).filter((bill) => !lines.some((line) => line.bill.id === bill.id));
  const saveButton = (className: string) => (
    <Button className={cn('gap-1.5', className)} disabled={saving || problem !== null} onClick={() => void submit()}>
      <Wallet className="h-4 w-4" /> {saving ? 'Saving…' : 'Save receipt'}
    </Button>
  );
  const dateProblem = isFuture ? 'This date is after today. Money received has a date of today or earlier.' : refusedFor('receiptInFuture');

  return (
    <div className={cn('space-y-4', CLEAR_OF_BAR)}>
      <PageHeader icon={Wallet} title="Record receipt" backHref={back.href} backLabel={back.label} onBackClick={back.onClick} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          {presetError ? <BtError message={`The bill could not be loaded: ${presetError}`} /> : null}
          {presetBlocked ? (
            <Notice tone="amber" title="Awaiting the client’s certification">
              {presetBlocked.receiptBlock}{' '}
              {can('Bills', 'Certify', presetBlocked.projectId) ? (
                <Link className="font-medium text-emerald-700 hover:underline" href={`/bill-tracking/bills/${presetBlocked.id}/certify`}>
                  Record the certification
                </Link>
              ) : null}
            </Notice>
          ) : null}

          <FormSection step={1} title="Receipt" description="As it appears on the bank statement.">
            <div className={FORM_GRID}>
              <FormField label="Receipt date *" htmlFor="receipt-date" hint={dateProblem ? <span className="text-rose-700">{dateProblem}</span> : undefined}>
                <Input
                  id="receipt-date"
                  type="date"
                  value={receiptDate}
                  max={futureLevel === 'off' ? undefined : lookups.today}
                  aria-invalid={Boolean(dateProblem) || undefined}
                  className={dateProblem ? 'border-rose-300' : undefined}
                  onChange={(event) => {
                    setReceiptDate(event.target.value);
                    setRefused((current) => current.filter((finding) => finding.check === 'duplicateReceipt'));
                  }}
                />
              </FormField>
              <FormField label="Amount received *" htmlFor="receipt-amount">
                <MoneyInput
                  id="receipt-amount"
                  value={amount}
                  onChange={(value) => {
                    isAmountTyped.current = true;
                    setAmount(value);
                  }}
                  placeholder="e.g. 25,00,000"
                />
              </FormField>
              <FormField label="Payment mode" info={isWithoutMoney ? 'An adjustment: no money moves.' : undefined}>
                <Select value={paymentMode} onValueChange={setMode} disabled={isWithoutMoney}>
                  <SelectTrigger aria-label="Payment mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAYMENT_MODES.map((entry) => (
                      <SelectItem key={entry} value={entry}>
                        {entry.replace('_', ' ')}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="UTR number" htmlFor="utr" hint={refusedFor('duplicateReceipt') ? <span className="text-rose-700">{refusedFor('duplicateReceipt')}</span> : undefined}>
                <Input
                  id="utr"
                  value={utr}
                  className={refusedFor('duplicateReceipt') ? 'border-rose-300' : undefined}
                  onChange={(event) => {
                    setUtr(event.target.value);
                    setRefused((current) => current.filter((finding) => finding.check !== 'duplicateReceipt'));
                  }}
                />
              </FormField>
              <FormField label="Bank reference" htmlFor="bank-ref">
                <Input id="bank-ref" value={bankReference} onChange={(event) => setBankReference(event.target.value)} />
              </FormField>
              <FormField
                label="Received in account"
                htmlFor="bank-account"
                info={postsNoCredit ? 'An adjustment moves no money, so nothing is entered in Bank Balance.' : 'The receipt is entered as a credit to this account in Bank Balance once it is verified.'}
                hint={
                  refusedFor('bankMonthClosed') ? (
                    <span className="text-rose-700">{refusedFor('bankMonthClosed')}</span>
                  ) : accountsFailed ? (
                    <span className="text-amber-800">The bank accounts could not be loaded, so this receipt will not appear in Bank Balance.</span>
                  ) : verifying && !chosenAccount && !accountsLoading && !postsNoCredit ? (
                    <span className="text-amber-800">No account chosen: this money will not appear in Bank Balance.</span>
                  ) : undefined
                }
              >
                <SearchSelect
                  id="bank-account"
                  aria-label="Received in account"
                  value={chosenAccount?.id ?? ''}
                  onChange={(value) => {
                    setPickedAccountId(value);
                    setRefused((current) => current.filter((finding) => finding.check !== 'bankMonthClosed'));
                  }}
                  options={(bankAccounts ?? []).map((account) => ({ value: account.id, label: accountLabel(account), keywords: [account.bankName ?? '', account.accountNumber ?? ''] }))}
                  emptyLabel={accountsLoading ? 'Loading accounts…' : 'Not specified'}
                  searchPlaceholder="Bank or account number"
                />
              </FormField>
            </div>
            <FormField label="Remarks" htmlFor="receipt-remarks">
              <Textarea id="receipt-remarks" rows={2} value={remarks} onChange={(event) => setRemarks(event.target.value)} />
            </FormField>
          </FormSection>

          <FormSection
            step={2}
            title="Allocation"
            description="Which bills this receipt pays: find them below and add them. A credit note is set off with a negative amount. A receipt on a retention bill also releases that retention."
            actions={
              lines.length > 1 && receipt ? (
                <Button size="sm" variant="outline" onClick={() => setLines(allocateOldestFirst(lines, receipt))}>
                  Allocate oldest first
                </Button>
              ) : null
            }
            bodyClassName="space-y-4 p-3 sm:p-4"
          >
            {lines.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 px-4 py-5 text-center text-sm text-slate-500">{presetLoading ? 'Loading the bill…' : 'No bills added yet. Add the bills this receipt pays from the list below.'}</div>
            ) : (
              <div className="space-y-2">
                <div className={cn(LINE_GRID, LIST_HEAD)} aria-hidden="true">
                  <span>Invoice</span>
                  <span>Project</span>
                  <span>Date</span>
                  <span className="text-right">Outstanding</span>
                  <span className="text-right">Allocated</span>
                </div>
                {lines.map((line) => (
                  <div key={line.bill.id} className={cn(LINE_GRID, 'rounded-lg border border-slate-200 bg-white p-2 text-sm')}>
                    <div className={cn(CARD_LEFT, 'min-w-0')}>
                      <span className="mr-1.5 break-words font-medium text-slate-800">{billName(line.bill)}</span>
                      <KindTag bill={line.bill} invoice={lines.find((entry) => entry.bill.id === line.bill.againstBillId)?.bill} />
                    </div>
                    <ClampedText text={line.bill.projectNameSnapshot} lines={2} className="col-span-2 min-w-0 text-slate-600 md:col-auto" />
                    <span className="whitespace-nowrap text-slate-600">{dateText(line.bill.billDate)}</span>
                    <span className="text-right">
                      <span className="mr-1 text-xs text-slate-500 md:hidden">Outstanding</span>
                      <Amount value={line.bill.outstandingAmount} className="text-rose-700" />
                    </span>
                    <div className="col-span-2 min-w-0 md:col-auto">
                      <MoneyInput className="pl-6 pr-2" aria-label={`Allocated to ${billName(line.bill)}`} value={line.amount} onChange={(value) => setLines((current) => current.map((entry) => (entry.bill.id === line.bill.id ? { ...entry, amount: value } : entry)))} />
                    </div>
                    <Button variant="ghost" size="icon" className={cn(CARD_RIGHT, 'h-9 w-9 justify-self-end')} aria-label={`Remove ${billName(line.bill)}`} onClick={() => removeBill(line.bill.id)}>
                      <Trash2 className="h-4 w-4 text-rose-600" />
                    </Button>
                  </div>
                ))}
              </div>
            )}

            {offers.map((offered) => (
              <Notice key={offered.invoice.id} tone="blue">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <span className="min-w-0">
                    Credit note{offered.notes.length === 1 ? '' : 's'} {names(offered.notes)} ({formatINR(Math.abs(sumMoney(offered.notes.map((note) => note.outstandingAmount))))}) cover{offered.notes.length === 1 ? 's' : ''} all that is open on {billName(offered.invoice)}, so no money is due on it.
                  </span>
                  <Button size="sm" variant="outline" className="shrink-0 bg-white" onClick={() => settleWithNotes(offered)}>
                    Settle with the credit note{offered.notes.length === 1 ? '' : 's'}
                  </Button>
                </div>
              </Notice>
            ))}
            {isWithoutMoney ? <Notice tone="emerald">No money moves: the credit note settles the invoice.</Notice> : null}

            <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Find open bills</p>
              <div className="flex items-center gap-2">
                <ToolbarSearch className="flex-1" placeholder="Invoice, project or amount" value={search} onChange={setSearch} />
                <SearchSelect aria-label="Project" className="h-9 w-32 shrink-0 bg-white sm:w-64" value={projectFilter} onChange={setProjectFilter} options={projectOptions} emptyLabel="All projects" searchPlaceholder="Name, site code or place" />
              </div>
              <div className="mt-2 max-h-80 overflow-y-auto">
                {shownCandidates.length ? (
                  <div className={cn(FOUND_GRID, LIST_HEAD, 'sticky top-0 bg-slate-50 py-1.5')} aria-hidden="true">
                    <span>Invoice</span>
                    <span>Project</span>
                    <span>Date</span>
                    <span className="text-right">Outstanding</span>
                  </div>
                ) : null}
                <ul className="divide-y divide-slate-100">
                  {searching && !candidates ? <li className="py-2 text-sm text-muted-foreground">Searching…</li> : null}
                  {searchError ? <li className="py-2 text-sm text-rose-700">{searchError}</li> : null}
                  {candidates && shownCandidates.length === 0 && !searching && !searchError ? <li className="py-2 text-sm text-muted-foreground">No open bills match.</li> : null}
                  {shownCandidates.map((bill) => (
                    <li key={bill.id} className={cn(FOUND_GRID, 'px-2 py-2 text-sm')}>
                      <div className={cn(CARD_LEFT, 'min-w-0')}>
                        <span className="mr-1.5 break-words font-semibold text-slate-800">{billName(bill)}</span>
                        <KindTag bill={bill} />
                      </div>
                      <ClampedText text={bill.projectNameSnapshot} lines={2} className="col-span-2 min-w-0 text-slate-600 md:col-auto" />
                      <span className="whitespace-nowrap text-slate-600">{dateText(bill.billDate)}</span>
                      <span className={cn(CARD_RIGHT, 'text-right')}>
                        <Amount value={bill.outstandingAmount} className="text-rose-700" />
                      </span>
                      {bill.receiptBlock ? (
                        <span className="justify-self-end rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800" title={bill.receiptBlock}>
                          Not certified
                        </span>
                      ) : (
                        <Button size="sm" variant="outline" className="h-8 gap-1 justify-self-end px-2.5" aria-label={`Add ${billName(bill)}`} onClick={() => addBill(bill)}>
                          <Plus className="h-3.5 w-3.5" /> Add
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </FormSection>
        </div>

        <div id="receipt-summary" className="space-y-3 xl:sticky xl:top-[calc(var(--app-header-offset,4rem)+1rem)] xl:self-start">
          <FormSection icon={Calculator} title="Summary" className="border-emerald-200" bodyClassName="space-y-2 p-4 text-sm">
            <div className="flex justify-between">
              <span>Receipt</span>
              <Amount value={receipt} className="font-semibold" />
            </div>
            {toPaise(setOff) !== 0 ? (
              <>
                <div className="flex justify-between text-slate-600">
                  <span>Bills paid</span>
                  <Amount value={subtractMoney(allocated, setOff)} />
                </div>
                <div className="flex justify-between text-rose-700">
                  <span>Notes set off</span>
                  <Amount value={setOff} signed />
                </div>
              </>
            ) : null}
            <div className="flex justify-between">
              <span>Allocated</span>
              <Amount value={allocated} />
            </div>
            <div className={`flex justify-between ${balanced ? 'text-emerald-700' : 'font-semibold text-amber-700'}`}>
              <span>Unallocated</span>
              <Amount value={unallocated} signed />
            </div>
            {!balanced && receipt !== 0 && canHold && Math.abs(allocated) < Math.abs(receipt) ? (
              <label className="flex items-start gap-2 pt-1 text-xs">
                <Checkbox checked={allowUnallocated} onCheckedChange={(value) => setAllowUnallocated(Boolean(value))} />
                Hold the difference as unallocated, to be allocated later
              </label>
            ) : null}
            {canVerify ? (
              <label className="flex items-start gap-2 border-t pt-2 text-xs">
                <Checkbox checked={verifyNow} onCheckedChange={(value) => setVerifyNow(Boolean(value))} />
                {isWithoutMoney ? 'Verify now' : 'Verify now (I have checked the bank credit)'}
              </label>
            ) : (
              <p className="border-t pt-2 text-xs text-muted-foreground">Someone with the right to verify receipts will check it. The outstanding comes down then.</p>
            )}
          </FormSection>
          {wrongSign.length ? (
            <Notice tone="rose" title="Amount the wrong way round">
              {wrongSign.map((line) => `${billName(line.bill)}: ${line.bill.outstandingAmount < 0 ? 'a credit note is set off with a negative amount' : 'a bill is paid with a positive amount'}`).join('; ')}.
            </Notice>
          ) : null}
          {overReceived.length ? (
            <Notice tone="amber" title="More than the outstanding">
              {names(overReceived.map((line) => line.bill))} will show as over received.
            </Notice>
          ) : null}
          {/* Beside the form the panel is always in view, so Save sits under it; below `xl` it is in the bar. */}
          <div className="hidden space-y-2 xl:block">
            <BtError message={error} />
            <div className="flex gap-2">
              <Button asChild variant="outline" className="flex-1">
                <Link href={back.href} onClick={back.onClick}>
                  Cancel
                </Link>
              </Button>
              {saveButton('flex-1')}
            </div>
            {problem ? <p className="text-xs text-amber-800">{problem}</p> : null}
          </div>
        </div>
      </div>

      <FormBar label={balanced ? 'Receipt' : 'Unallocated'} value={balanced ? receipt : unallocated} panelId="receipt-summary" problem={problem} error={error}>
        <Button asChild variant="outline" className="shrink-0">
          <Link href={back.href} onClick={back.onClick}>
            Cancel
          </Link>
        </Button>
        {saveButton('shrink-0')}
      </FormBar>
      {checkedSave.dialog}
    </div>
  );
}
