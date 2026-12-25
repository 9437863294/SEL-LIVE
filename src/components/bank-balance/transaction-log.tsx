'use client';

/**
 * The Payments and Receipts registers. The two pages were near-identical copies — same query
 * shape, same filters, same date-wise pivot — that had drifted (only one searched by reference,
 * only one re-checked the delete permission), so both now render this with a `kind`.
 *
 *  - payment: `bankExpenses` where type == 'Debit' and isContra == false, permission
 *    `Bank Balance.Expenses`.
 *  - receipt: `bankExpenses` where type == 'Credit' and isContra == false, permission
 *    `Bank Balance.Receipts`.
 *
 * Internal transfers (contra legs) are never listed here; they have their own page.
 *
 * Post-dated entries: a voucher's Debits are dated on the cheque date, which can be after today.
 * They have not gone through the bank yet, so they stay out of the list, the KPIs and the totals
 * until asked for — the "Show post-dated" switch, or a date range that runs past today — and carry
 * a badge when shown. A voucher line links to its voucher in the Cheque Register (the only place it
 * can be changed or reversed) and to the requisition it settles, and shows the day it cleared.
 *
 * An entry with no readable date is counted in a line above the list, not listed: the ledger leaves
 * it out of every balance too. Department, payee and project are stored on payments since 24 Dec
 * 2026; older ones read "Not recorded".
 */

import { Fragment, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import type { DateRange } from 'react-day-picker';
import { compareDesc, endOfDay, format, startOfDay } from 'date-fns';
import { collection, doc, getDocs, query, runTransaction, where } from 'firebase/firestore';
import { ArrowDownToLine, ArrowUpFromLine, BookOpenCheck, CheckCircle2, ChevronRight, Download, Landmark, Loader2, Lock, Paperclip, Plus, Receipt, Trash2 } from 'lucide-react';
import { useEntryControls } from '@/components/bank-balance/controls/use-entry-controls';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { ClampedText } from '@/components/shared/clamped-text';
import { DataList, useInsideLink, type ListColumn } from '@/components/shared/data-list';
import { StatusBadge } from '@/components/shared/status-badge';
import { PINNED_AMOUNT, PINNED_HEAD, PINNED_ICON_ACTION, PINNED_LIST, PINNED_LIST_ROW, PINNED_TABLE } from '@/components/bank-balance/pinned-columns';
import { TableCard } from '@/components/shared/table-card';
import { FilterBar } from '@/components/shared/filter-bar';
import {
  BANK_PAGE,
  BankAccessDenied,
  BankBalanceBackground,
  BankDateRangeFilter,
  BankLoadError,
  BankPageSkeleton,
  BankReportHeader,
  accountLabel,
  type BankTone,
} from '@/components/bank-balance/page-kit';
import { useDepartmentNames } from '@/components/bank-balance/use-department-names';
import { useToast } from '@/hooks/use-toast';
import { useActivityLogger } from '@/hooks/useActivityLogger';
import { useAuthorization } from '@/hooks/useAuthorization';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { db } from '@/lib/firebase';
import { compactInr, dayKey, entryDate, formatDay, formatInr, parseDay, txnDate } from '@/lib/bank-balance-ledger';
import { departmentOptions, inDepartment, namedOr, payeeAndWork } from '@/lib/bank-voucher';
import type { DateRangePreset } from '@/lib/date-range-presets';
import { exportRowsToExcel } from '@/lib/report-excel';
import { BANK_CHARGES_METHOD } from '@/lib/bank-balance-charges';
import { requisitionHref, voucherHref } from '@/lib/requisition-progress';
import type { BankAccount, BankExpense } from '@/lib/types';
import { cn } from '@/lib/utils';

export type TransactionLogKind = 'payment' | 'receipt';

interface KindConfig {
  title: string;
  noun: string;
  type: BankExpense['type'];
  permission: string;
  newHref: string;
  newLabel: string;
  background: BankTone;
  amountClass: string;
  searchPlaceholder: string;
}

const KINDS: Record<TransactionLogKind, KindConfig> = {
  payment: {
    title: 'Payments',
    noun: 'payment',
    type: 'Debit',
    permission: 'Bank Balance.Expenses',
    newHref: '/bank-balance/expenses/new',
    newLabel: 'New Payment',
    background: 'red',
    amountClass: 'text-rose-700',
    searchPlaceholder: 'Search payee, description, Ref No., UTR, voucher…',
  },
  receipt: {
    title: 'Receipts',
    noun: 'receipt',
    type: 'Credit',
    permission: 'Bank Balance.Receipts',
    newHref: '/bank-balance/receipts/new',
    newLabel: 'New Receipt',
    background: 'green',
    amountClass: 'text-emerald-700',
    searchPlaceholder: 'Search description or reference…',
  },
};

type DateWiseRow = { id: string; key: string; bankTotals: Record<string, number>; total: number };

/** A voucher in a method group. `no` is blank on lines written before voucher numbers were copied onto them. */
type VoucherRef = { id: string; no: string };

/** The grouped register: date → bank → payment method (instrument) → the entries themselves. */
type MethodGroup = { key: string; method: string; instrumentNo: string; vouchers: VoucherRef[]; total: number; entries: BankExpense[] };
type BankGroup = { key: string; accountId: string; total: number; count: number; methods: MethodGroup[] };
type DateGroup = { key: string; day: string; postDated: boolean; total: number; count: number; banks: BankGroup[] };

type ViewMode = 'grouped' | 'list' | 'dateWise';

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

const amountOf = (entry: BankExpense) => Number(entry.amount) || 0;

const sumOf = (rows: BankExpense[]) => rows.reduce((sum, entry) => sum + amountOf(entry), 0);

/** A voucher line the bank has not cleared (yet) — what is left to reconcile. */
const isUncleared = (entry: BankExpense) => Boolean(entry.bankPaymentId) && !entry.clearedDate;

/** What each voucher of a method group is called: its number, else "Voucher" (numbered when several lack one). */
function voucherLabels(vouchers: VoucherRef[]): string[] {
  const unnamed = vouchers.filter((voucher) => !voucher.no).length;
  let n = 0;
  return vouchers.map((voucher) => voucher.no || (unnamed > 1 ? `Voucher ${(n += 1)}` : 'Voucher'));
}

function voucherTitle(voucherNo?: string) {
  const no = voucherNo?.trim();
  return no ? `Open voucher ${no} in the Cheque Register` : 'Open this voucher in the Cheque Register';
}

/** A saved attachment, opened in a new tab. Plain anchors: the list has no card links to nest in. */
function AttachmentLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 underline-offset-2 hover:underline"
    >
      <Paperclip className="h-3 w-3 shrink-0" />
      {label}
    </a>
  );
}

/**
 * A link out of a row — to its voucher, or to the requisition it settles. Not prefetched: every row
 * has its own URL, and a register of a few hundred rows would prefetch them all. Plain text when the
 * row is itself a link card (see `CellLink` in data-list), so one anchor never nests in another.
 */
function RowLink({ href, title, className, children }: { href: string; title?: string; className?: string; children: ReactNode }) {
  const insideLink = useInsideLink();
  if (insideLink) {
    return (
      <span className={className} title={title}>
        {children}
      </span>
    );
  }
  return (
    <Link href={href} prefetch={false} title={title} className={className}>
      {children}
    </Link>
  );
}

/** The Reception No. an entry settles — linked to that requisition in Daily Requisition when it came from one. */
function ReceptionRef({ entry }: { entry: BankExpense }) {
  const ref = (entry.paymentRequestRefNo || '').trim();
  if (!ref) return <span className="text-muted-foreground">—</span>;
  if (!entry.requisitionId) return <>{ref}</>;
  return (
    <RowLink
      href={requisitionHref(ref)}
      title={`Open requisition ${ref} in Daily Requisition`}
      className="font-medium text-sky-700 underline-offset-2 hover:underline"
    >
      {ref}
    </RowLink>
  );
}

/** A payment voucher, by number, opened in the Cheque Register. */
function VoucherLink({ bankPaymentId, voucherNo, label }: { bankPaymentId: string; voucherNo?: string; label?: string }) {
  const no = voucherNo?.trim();
  return (
    <RowLink
      href={voucherHref(bankPaymentId)}
      title={voucherTitle(no)}
      className={cn('inline-flex items-center gap-1 whitespace-nowrap text-sky-700 underline-offset-2 hover:underline', no && 'font-mono')}
    >
      <BookOpenCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
      {label ?? (no || 'Voucher')}
    </RowLink>
  );
}

/** The day the bank cleared a voucher line — the reconciliation tick. */
function ClearedChip({ day }: { day: string }) {
  const date = parseDay(day);
  if (!date) return null;
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-1.5 text-[11px] font-medium leading-5 text-emerald-700"
      title={`Cleared by the bank on ${formatDay(date)}`}
    >
      <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
      Cleared {format(date, 'dd MMM')}
    </span>
  );
}

const isCharge = (entry: BankExpense) => entry.entryKind === 'bankCharge';

/** A bank charge's GST; how it splits is on hover, and in the export. */
function ChargeGst({ entry }: { entry: BankExpense }) {
  if (!isCharge(entry) || !entry.gstAmount) return <span className="text-muted-foreground">—</span>;
  const split =
    entry.gstSplit === 'IGST'
      ? `IGST ${formatInr(entry.igstAmount ?? entry.gstAmount)}`
      : entry.cgstAmount || entry.sgstAmount
        ? `CGST ${formatInr(entry.cgstAmount ?? 0)} · SGST ${formatInr(entry.sgstAmount ?? 0)}`
        : '';
  const title = [entry.gstRate ? `${entry.gstRate}%` : '', split].filter(Boolean).join(' · ');
  return (
    <span className="whitespace-nowrap tabular-nums" title={title || undefined}>
      {formatInr(entry.gstAmount)}
    </span>
  );
}

/** Who was paid. An older payment says its payee only in its description. */
function PayeeName({ entry }: { entry: BankExpense }) {
  const { payee } = payeeAndWork(entry);
  if (payee) return <span className="break-words font-medium">{payee}</span>;
  return <span className="text-muted-foreground">{isCharge(entry) ? 'The bank' : 'Not recorded'}</span>;
}

/** The files saved with a payment: its approval, and the bank's transfer copy. */
function Attachments({ entry }: { entry: BankExpense }) {
  if (!entry.approvalCopyUrl && !entry.bankTransferCopyUrl) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1">
      {entry.approvalCopyUrl && <AttachmentLink href={entry.approvalCopyUrl} label="Approval" />}
      {entry.bankTransferCopyUrl && <AttachmentLink href={entry.bankTransferCopyUrl} label="Copy" />}
    </span>
  );
}

/** An entry dated after today: on the books, not yet through the bank. */
function PostDatedBadge() {
  return (
    <StatusBadge tone="info" className="shrink-0" title="Dated after today — not yet through the bank">
      Post-dated
    </StatusBadge>
  );
}

export function BankTransactionLog({ kind }: { kind: TransactionLogKind }) {
  const config = KINDS[kind];
  const { toast } = useToast();
  const { log } = useActivityLogger(ACTIVITY_MODULES.BANK_BALANCE);
  const { can, isLoading: authLoading } = useAuthorization();
  const switchId = useId();

  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [entries, setEntries] = useState<BankExpense[]>([]);
  /** Which log the entries above were last loaded for, whether or not that worked. */
  const [loadedKind, setLoadedKind] = useState<TransactionLogKind | null>(null);
  const isLoading = loadedKind !== kind;
  const [loadFailed, setLoadFailed] = useState(false);
  /** Moves on each "Try again". */
  const [attempt, setAttempt] = useState(0);
  /** Entries left out because their date cannot be read. */
  const [undated, setUndated] = useState(0);

  const [dateRange, setDateRange] = useState<DateRange | undefined>();
  const [datePreset, setDatePreset] = useState<DateRangePreset>('custom');
  const [bankFilter, setBankFilter] = useState('all');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [search, setSearch] = useState('');
  /** Post-dated entries are left out unless this is on — or the date range itself runs past today. */
  const [includePostDated, setIncludePostDated] = useState(false);
  /** Only voucher lines the bank has not cleared yet. */
  const [unclearedOnly, setUnclearedOnly] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('grouped');
  /**
   * Collapsed group keys in the grouped view. `null` means nobody has opened or closed anything yet,
   * which reads as every day and bank collapsed — see `allGroupKeys`.
   */
  const [collapsed, setCollapsed] = useState<Set<string> | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<BankExpense | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  // Month Closure: an entry dated in a closed month cannot be deleted by anyone.
  const controls = useEntryControls(kind, (id) => accountLabel(bankAccounts.find((account) => account.id === id)));

  const canView = !authLoading && can('View', config.permission);
  const canAdd = !authLoading && can('Add', config.permission);
  const canDelete = !authLoading && can('Delete', config.permission);
  const departmentNames = useDepartmentNames(canView && kind === 'payment');

  // Where post-dated begins: the end of today. Read on every render, so a tab left open past
  // midnight moves on with the clock; memoised by the day, so the lists are not rebuilt each time.
  const todayKey = dayKey(new Date());
  const todayEnd = useMemo(() => endOfDay(parseDay(todayKey) ?? new Date()), [todayKey]);

  useEffect(() => {
    if (!canView) return;
    // An answer for the other log must not fill this one.
    let stale = false;
    const load = async () => {
      try {
        const [accountsSnap, entriesSnap] = await Promise.all([
          getDocs(collection(db, 'bankAccounts')),
          getDocs(query(collection(db, 'bankExpenses'), where('type', '==', config.type), where('isContra', '==', false))),
        ]);
        if (stale) return;
        setBankAccounts(
          accountsSnap.docs
            .map((d) => ({ id: d.id, ...d.data() } as BankAccount))
            .sort((a, b) => accountLabel(a).localeCompare(accountLabel(b))),
        );
        const loaded = entriesSnap.docs.map((d) => ({ id: d.id, ...d.data() } as BankExpense));
        const dated = loaded.filter((entry) => entryDate(entry));
        setUndated(loaded.length - dated.length);
        setEntries(dated.sort((a, b) => compareDesc(txnDate(a), txnDate(b))));
        setLoadFailed(false);
      } catch (error) {
        if (stale) return;
        console.error(`Error loading ${config.noun}s:`, error);
        setLoadFailed(true);
      }
      setLoadedKind(kind);
    };
    void load();
    return () => {
      stale = true;
    };
  }, [canView, kind, config.noun, config.type, attempt]);

  const accountById = useMemo(() => new Map(bankAccounts.map((account) => [account.id, account])), [bankAccounts]);

  const departments = useMemo(() => (kind === 'payment' ? departmentOptions(entries, departmentNames) : []), [kind, entries, departmentNames]);

  // What the date, bank, department and search filters let through — post-dated entries still in.
  const inScope = useMemo(() => {
    const term = search.trim().toLowerCase();
    const from = dateRange?.from ? startOfDay(dateRange.from) : null;
    const to = dateRange?.to ? endOfDay(dateRange.to) : null;
    return entries.filter((entry) => {
      const at = txnDate(entry);
      if (from && at < from) return false;
      if (to && at > to) return false;
      if (bankFilter !== 'all' && entry.accountId !== bankFilter) return false;
      if (!inDepartment(entry, departmentFilter)) return false;
      if (!term) return true;
      return [
        entry.partyName,
        entry.description,
        entry.paymentRequestRefNo,
        entry.utrNumber,
        entry.paymentRefNo,
        entry.voucherNo,
        entry.paymentMethod,
        entry.projectName,
        entry.departmentId ? namedOr(entry.departmentId, entry.departmentName, departmentNames) : '',
      ].some((value) => (value || '').toLowerCase().includes(term));
    });
  }, [entries, dateRange, bankFilter, departmentFilter, departmentNames, search]);

  // A date range that reaches past today asks for post-dated entries by itself.
  const rangeEnd = dateRange?.to ?? dateRange?.from;
  const rangeReachesFuture = Boolean(rangeEnd && endOfDay(rangeEnd) > todayEnd);
  const showPostDated = includePostDated || rangeReachesFuture;

  /** What the post-dated switch holds back — or, when on, adds. */
  const postDated = useMemo(() => {
    const rows = inScope.filter((entry) => txnDate(entry) > todayEnd && (!unclearedOnly || isUncleared(entry)));
    return { count: rows.length, total: sumOf(rows) };
  }, [inScope, todayEnd, unclearedOnly]);

  const shown = useMemo(
    () => (showPostDated ? inScope : inScope.filter((entry) => txnDate(entry) <= todayEnd)),
    [inScope, showPostDated, todayEnd],
  );

  /** Voucher lines among those shown that the bank has not cleared yet. Receipts never have any. */
  const uncleared = useMemo(() => {
    const rows = shown.filter(isUncleared);
    return { count: rows.length, total: sumOf(rows) };
  }, [shown]);

  const filtered = useMemo(() => (unclearedOnly ? shown.filter(isUncleared) : shown), [shown, unclearedOnly]);

  const summary = useMemo(() => {
    const total = sumOf(filtered);
    const largest = filtered.reduce<BankExpense | null>((best, entry) => (!best || amountOf(entry) > amountOf(best) ? entry : best), null);
    const accountIds = new Set(filtered.map((entry) => entry.accountId));
    const future = filtered.filter((entry) => txnDate(entry) > todayEnd);
    return {
      total,
      largest,
      accounts: accountIds.size,
      average: filtered.length ? total / filtered.length : 0,
      postDated: { count: future.length, total: sumOf(future) },
    };
  }, [filtered, todayEnd]);

  const visibleAccounts = useMemo(() => {
    if (bankFilter !== 'all') return bankAccounts.filter((account) => account.id === bankFilter);
    const used = new Set(filtered.map((entry) => entry.accountId));
    return bankAccounts.filter((account) => used.has(account.id));
  }, [bankAccounts, bankFilter, filtered]);

  const dateWiseRows = useMemo(() => {
    const grouped = new Map<string, DateWiseRow>();
    for (const entry of filtered) {
      const key = dayKey(txnDate(entry));
      const row = grouped.get(key) ?? { id: key, key, bankTotals: {}, total: 0 };
      const amount = amountOf(entry);
      row.bankTotals[entry.accountId] = (row.bankTotals[entry.accountId] || 0) + amount;
      row.total += amount;
      grouped.set(key, row);
    }
    return Array.from(grouped.values()).sort((a, b) => a.key.localeCompare(b.key));
  }, [filtered]);

  // Newest day first; within a day banks by name, then methods (a cheque / RTGS batch keeps its
  // payees together), then the entries. Receipts have no method level — one group per bank.
  const groupedTree = useMemo<DateGroup[]>(() => {
    const days = new Map<string, DateGroup>();
    for (const entry of filtered) {
      const day = dayKey(txnDate(entry));
      const amount = amountOf(entry);
      const dateGroup = days.get(day) ?? { key: day, day, postDated: day > todayKey, total: 0, count: 0, banks: [] };
      let bank = dateGroup.banks.find((b) => b.accountId === entry.accountId);
      if (!bank) {
        bank = { key: `${day}|${entry.accountId}`, accountId: entry.accountId, total: 0, count: 0, methods: [] };
        dateGroup.banks.push(bank);
      }
      const method = kind === 'payment' ? (entry.paymentMethod || '').trim() || 'Method not recorded' : '';
      const instrumentNo = kind === 'payment' ? (entry.paymentRefNo || '').trim() : '';
      const methodKey = `${bank.key}|${method}|${instrumentNo}`;
      let methodGroup = bank.methods.find((m) => m.key === methodKey);
      if (!methodGroup) {
        methodGroup = { key: methodKey, method, instrumentNo, vouchers: [], total: 0, entries: [] };
        bank.methods.push(methodGroup);
      }
      methodGroup.entries.push(entry);
      methodGroup.total += amount;
      // Usually one voucher per instrument; transfers without a batch reference can share a group.
      if (entry.bankPaymentId) {
        const no = (entry.voucherNo || '').trim();
        const known = methodGroup.vouchers.find((voucher) => voucher.id === entry.bankPaymentId);
        if (!known) methodGroup.vouchers.push({ id: entry.bankPaymentId, no });
        else if (!known.no && no) known.no = no;
      }
      bank.total += amount;
      bank.count += 1;
      dateGroup.total += amount;
      dateGroup.count += 1;
      days.set(day, dateGroup);
    }
    const tree = [...days.values()].sort((a, b) => b.day.localeCompare(a.day));
    for (const dateGroup of tree) {
      dateGroup.banks.sort((a, b) => accountLabel(accountById.get(a.accountId)).localeCompare(accountLabel(accountById.get(b.accountId))));
      for (const bank of dateGroup.banks) {
        bank.methods.sort((a, b) => a.method.localeCompare(b.method) || a.instrumentNo.localeCompare(b.instrumentNo));
        for (const m of bank.methods) {
          m.entries.sort((a, b) => (a.paymentRequestRefNo || a.description || '').localeCompare(b.paymentRequestRefNo || b.description || ''));
          m.vouchers.sort((a, b) => a.no.localeCompare(b.no));
        }
      }
    }
    return tree;
  }, [filtered, kind, accountById, todayKey]);

  /**
   * Every day *and* every bank collapsed until the reader first opens or closes something: the register
   * opens as a list of days, a day opens to its banks, and a bank opens to the instruments and payees.
   */
  const allGroupKeys = useMemo(
    () => new Set(groupedTree.flatMap((day) => [day.key, ...day.banks.map((bank) => bank.key)])),
    [groupedTree],
  );
  const collapsedKeys = collapsed ?? allGroupKeys;

  const toggle = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev ?? allGroupKeys);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const columnTotals = useMemo(() => {
    const totals: Record<string, number> = {};
    for (const row of dateWiseRows) {
      for (const [accountId, amount] of Object.entries(row.bankTotals)) totals[accountId] = (totals[accountId] || 0) + amount;
    }
    return totals;
  }, [dateWiseRows]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    if (deleteTarget.bankPaymentId) {
      toast({ title: 'Part of a voucher', description: 'Cancel the whole voucher from the Cheque Register instead.', variant: 'destructive' });
      setDeleteTarget(null);
      return;
    }
    if (!canDelete) {
      toast({ title: 'Not allowed', description: `You do not have permission to delete ${config.noun}s.`, variant: 'destructive' });
      setDeleteTarget(null);
      return;
    }
    const allowed = controls.checkChange({ originalDate: dayKey(txnDate(deleteTarget)), action: 'delete', originalAccountIds: [deleteTarget.accountId] });
    if (!allowed.ok) {
      toast({ title: 'Month closed', description: allowed.reason, variant: 'destructive' });
      setDeleteTarget(null);
      return;
    }
    setIsDeleting(true);
    const target = deleteTarget;
    const label = kind === 'receipt' ? 'Receipt' : isCharge(target) ? 'Bank charge' : 'Payment';
    try {
      const existed = await runTransaction(db, async (transaction) => {
        const entryRef = doc(db, 'bankExpenses', target.id);
        const stored = await transaction.get(entryRef);
        if (!stored.exists()) return false;
        transaction.delete(entryRef);
        return true;
      });
      setEntries((prev) => prev.filter((entry) => entry.id !== target.id));
      toast(existed ? { title: 'Deleted', description: `${label} record deleted.` } : { title: 'Already deleted', description: `This ${label.toLowerCase()} had already been removed.` });
      if (existed) {
        const day = dayKey(txnDate(target));
        const account = accountLabel(accountById.get(target.accountId));
        void log(
          kind === 'receipt' ? 'Delete Receipt' : isCharge(target) ? 'Delete Bank Charge' : 'Delete Payment',
          {
            date: day,
            accountId: target.accountId || '',
            account,
            amount: amountOf(target),
            description: target.description || '',
            ...(target.partyName ? { payee: target.partyName } : {}),
            ...(target.paymentMethod ? { method: target.paymentMethod } : {}),
            ...(target.paymentRefNo ? { number: target.paymentRefNo } : {}),
            ...(target.paymentRequestRefNo ? { requisitionRef: target.paymentRequestRefNo } : {}),
          },
          { recordId: target.id, recordRef: `${account} · ${day}` },
        );
      }
      setDeleteTarget(null);
    } catch (error) {
      console.error(`Error deleting ${config.noun}:`, error);
      toast({ title: 'Delete Failed', description: `An error occurred while deleting the ${config.noun} record.`, variant: 'destructive' });
    } finally {
      setIsDeleting(false);
    }
  };

  const clearFilters = () => {
    setDateRange(undefined);
    setDatePreset('custom');
    setBankFilter('all');
    setDepartmentFilter('all');
    setSearch('');
    setIncludePostDated(false);
    setUnclearedOnly(false);
  };

  if (authLoading || (isLoading && canView)) return <BankPageSkeleton kpis={4} />;
  if (!canView) return <BankAccessDenied title={config.title} />;
  // Never an empty register: "no payments yet" would read as nothing paid.
  if (loadFailed) {
    return (
      <BankLoadError
        title={config.title}
        onRetry={() => {
          setLoadedKind(null);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }

  const bankName = (accountId: string) => (accountById.has(accountId) ? accountLabel(accountById.get(accountId)) : 'N/A');
  const isPostDated = (entry: BankExpense) => txnDate(entry) > todayEnd;
  /** A bank charge belongs to no department unless one was stored. */
  const departmentOf = (entry: BankExpense) => (isCharge(entry) && !entry.departmentId ? '—' : namedOr(entry.departmentId, entry.departmentName, departmentNames));
  const hasCharges = kind === 'payment' && filtered.some(isCharge);

  // What the filters let through, as a workbook — the same rows, columns matching the list view.
  const exportExcel = async () => {
    const rows = filtered.map((entry) => {
      const base: Record<string, unknown> = {
        Date: formatDay(txnDate(entry)),
        Bank: bankName(entry.accountId),
        Description: entry.description || '',
      };
      if (kind === 'payment') {
        base.Payee = entry.partyName || '';
        base.Department = departmentOf(entry);
        base.Project = entry.projectName || '';
        base['Requisition Ref'] = entry.paymentRequestRefNo || '';
        base.UTR = entry.utrNumber || '';
        base.Method = entry.paymentMethod || '';
        base['Instrument No.'] = entry.paymentRefNo || '';
        base['Voucher No.'] = entry.voucherNo || '';
        base['Cleared on'] = entry.clearedDate ? formatDay(entry.clearedDate) : '';
        // A bank charge's parts, so the GST can be claimed from the workbook.
        const charge = entry.entryKind === 'bankCharge';
        base.Charge = charge ? entry.chargeAmount ?? '' : '';
        base['GST %'] = charge ? entry.gstRate ?? '' : '';
        base.GST = charge ? entry.gstAmount ?? '' : '';
        base.CGST = charge ? entry.cgstAmount ?? '' : '';
        base.SGST = charge ? entry.sgstAmount ?? '' : '';
        base.IGST = charge ? entry.igstAmount ?? '' : '';
        base['Other charges'] = charge ? entry.otherChargeAmount ?? '' : '';
      }
      base['Post-dated'] = isPostDated(entry) ? 'Yes' : '';
      base.Amount = amountOf(entry);
      return base;
    });
    try {
      await exportRowsToExcel(config.title, rows, { filename: `${config.title} ${todayKey}.xlsx` });
    } catch (error) {
      console.error(`Error exporting ${config.noun}s:`, error);
      toast({ title: 'Export failed', description: 'The workbook could not be built.', variant: 'destructive' });
    }
  };

  // An icon in the table, where the column is pinned and has to stay narrow; with its word on a phone.
  const actionCell = (entry: BankExpense) =>
        // A line of a payment voucher is reversed with its whole voucher, from the Cheque Register —
        // deleting one line here would leave the voucher and its requisitions out of step.
        entry.bankPaymentId ? (
          <RowLink
            href={voucherHref(entry.bankPaymentId)}
            title={voucherTitle(entry.voucherNo)}
            className="inline-flex h-8 items-center gap-1 whitespace-nowrap px-2 text-xs text-muted-foreground hover:text-foreground sm:px-3"
          >
            <BookOpenCheck className="h-4 w-4" aria-hidden="true" />
            <span className="sm:sr-only">Voucher</span>
          </RowLink>
        ) : canDelete && controls.isLocked(dayKey(txnDate(entry)), [entry.accountId]) ? (
          // The courtesy; the check in handleConfirmDelete is the rule.
          <span
            className="inline-flex h-8 items-center gap-1 whitespace-nowrap px-2 text-xs text-muted-foreground sm:px-3"
            title="Dated in a closed month — reopen the month in Settings › Month Closure to delete it"
          >
            <Lock className="h-4 w-4" aria-hidden="true" />
            <span className="sm:sr-only">Closed</span>
          </span>
        ) : canDelete ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-8 text-destructive hover:text-destructive"
            onClick={() => setDeleteTarget(entry)}
            disabled={isDeleting}
            aria-label={`Delete ${config.noun} of ${formatInr(entry.amount)} on ${formatDay(txnDate(entry))}`}
          >
            <Trash2 className="h-4 w-4" />
            <span className="ml-1.5 sm:hidden">Delete</span>
          </Button>
        ) : null;

  const dash = <span className="text-muted-foreground">—</span>;

  // One value per column; on a phone the payee and the work head the card.
  const columns: Array<ListColumn<BankExpense>> = [
    { header: 'Date', cell: (entry) => <span className="whitespace-nowrap font-medium">{formatDay(txnDate(entry))}</span> },
    ...(kind === 'payment'
      ? [{ header: 'Payee', mobile: 'title', cell: (entry) => <div className="sm:min-w-[9rem]"><PayeeName entry={entry} /></div> } satisfies ListColumn<BankExpense>]
      : []),
    {
      header: 'Description',
      mobile: 'title',
      cell: (entry) => <ClampedText text={kind === 'payment' ? payeeAndWork(entry).work : entry.description} lines={2} className="min-w-[12rem]" />,
    },
    ...(kind === 'payment' ? [{ header: 'Department', cell: (entry) => departmentOf(entry) } satisfies ListColumn<BankExpense>] : []),
    { header: 'Bank', cell: (entry) => <span className="whitespace-nowrap">{bankName(entry.accountId)}</span> },
  ];

  if (kind === 'payment') {
    columns.push(
      { header: 'Requisition / Ref', cell: (entry) => <span className="whitespace-nowrap text-xs"><ReceptionRef entry={entry} /></span> },
      { header: 'Method', cell: (entry) => (entry.paymentMethod ? <span className="whitespace-nowrap">{entry.paymentMethod}</span> : dash) },
      { header: 'Number', cell: (entry) => (entry.paymentRefNo ? <span className="whitespace-nowrap font-mono text-xs">{entry.paymentRefNo}</span> : dash) },
      { header: 'UTR', cell: (entry) => (entry.utrNumber ? <span className="font-mono text-xs">{entry.utrNumber}</span> : dash) },
      { header: 'Voucher', cell: (entry) => (entry.bankPaymentId ? <VoucherLink bankPaymentId={entry.bankPaymentId} voucherNo={entry.voucherNo} /> : dash) },
      ...(hasCharges ? [{ header: 'GST on charge', align: 'right', cell: (entry) => <ChargeGst entry={entry} /> } satisfies ListColumn<BankExpense>] : []),
      { header: 'Files', cell: (entry) => <Attachments entry={entry} /> },
    );
  }

  columns.push(
    {
      header: 'Bank status',
      mobile: 'aside',
      cell: (entry) =>
        isPostDated(entry) ? <PostDatedBadge /> : entry.clearedDate ? <ClearedChip day={entry.clearedDate} /> : isUncleared(entry) ? <span className="whitespace-nowrap text-xs text-muted-foreground">Not cleared</span> : dash,
    },
    {
      header: 'Amount',
      align: 'right',
      mobile: 'aside',
      className: PINNED_AMOUNT,
      headClassName: PINNED_HEAD,
      cell: (entry) => <span className={`whitespace-nowrap font-semibold tabular-nums ${config.amountClass}`}>{formatInr(entry.amount)}</span>,
    },
    {
      header: '',
      align: 'right',
      mobile: 'footer',
      className: PINNED_ICON_ACTION,
      headClassName: PINNED_HEAD,
      // A voucher's line is only changed from its voucher, which has a column of its own here.
      cell: (entry) => (entry.bankPaymentId ? null : actionCell(entry)),
    },
  );

  /** One payment under its bank on a phone. */
  const phoneEntry = (entry: BankExpense, method: MethodGroup) => {
    const { payee, work } = payeeAndWork(entry);
    const facts: Array<[string, ReactNode]> =
      kind === 'payment'
        ? [
            ['Department', departmentOf(entry)],
            ['Requisition / Ref', <ReceptionRef key="ref" entry={entry} />],
            [method.method || 'Method', <span key="no" className="font-mono">{method.instrumentNo || '—'}</span>],
            ['UTR', <span key="utr" className="font-mono">{entry.utrNumber || '—'}</span>],
            ...(entry.bankPaymentId ? [['Voucher', <VoucherLink key="voucher" bankPaymentId={entry.bankPaymentId} voucherNo={entry.voucherNo} />] as [string, ReactNode]] : []),
            ...(isUncleared(entry) || entry.clearedDate
              ? [['Bank', entry.clearedDate ? <ClearedChip key="cleared" day={entry.clearedDate} /> : 'Not cleared'] as [string, ReactNode]]
              : []),
            ...(isCharge(entry) ? [['GST on charge', <ChargeGst key="gst" entry={entry} />] as [string, ReactNode]] : []),
          ]
        : [];
    const files = kind === 'payment' && Boolean(entry.approvalCopyUrl || entry.bankTransferCopyUrl);
    const actions = entry.bankPaymentId ? null : actionCell(entry);
    return (
      <li key={entry.id} className="space-y-2 px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 break-words text-sm font-medium">{payee || work || '—'}</p>
          <span className="shrink-0 text-sm font-semibold tabular-nums">{formatInr(entry.amount)}</span>
        </div>
        {payee && work && <ClampedText text={work} lines={2} className="text-xs text-muted-foreground" />}
        {facts.length > 0 && (
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
            {facts.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
                <dd className="min-w-0 break-words">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {(files || actions) && (
          <div className="flex items-center justify-between gap-3">
            {files ? <Attachments entry={entry} /> : <span />}
            {actions}
          </div>
        )}
      </li>
    );
  };

  const hiddenPostDated = !showPostDated && postDated.count > 0;
  const activeFilters =
    (dateRange ? 1 : 0) +
    (bankFilter !== 'all' ? 1 : 0) +
    (departmentFilter !== 'all' ? 1 : 0) +
    (includePostDated && !rangeReachesFuture && postDated.count > 0 ? 1 : 0) +
    (unclearedOnly ? 1 : 0);
  const entriesHint = filtered.length === entries.length ? `All ${config.noun}s` : `of ${entries.length} recorded`;
  const totalHint =
    summary.postDated.count > 0
      ? `Incl. ${summary.postDated.count} post-dated · ${formatInr(summary.postDated.total)}`
      : hiddenPostDated
        ? `Excl. ${postDated.count} post-dated · ${formatInr(postDated.total)}`
        : undefined;
  const emptyMessage = (
    <div className="px-6 py-10 text-center text-sm text-muted-foreground">
      {entries.length === 0
        ? `No ${config.noun} records yet.`
        : hiddenPostDated
          ? `Only post-dated ${config.noun}s match these filters — turn on “Show post-dated” to see them.`
          : `No ${config.noun}s match these filters.`}
    </div>
  );

  return (
    <>
      <BankBalanceBackground tone={config.background} />
      <div className={BANK_PAGE}>
        <BankReportHeader
          title={config.title}
          icon={kind === 'payment' ? ArrowUpFromLine : ArrowDownToLine}
          actions={
            canAdd ? (
              <>
                {/* What the bank debits on its own is a payment too, entered on its own form. */}
                {kind === 'payment' && (
                  <Button asChild variant="outline">
                    <Link href="/bank-balance/charges/new">
                      <Receipt className="mr-2 h-4 w-4" />
                      Bank charges
                    </Link>
                  </Button>
                )}
                <Button asChild>
                  <Link href={config.newHref}>
                    <Plus className="mr-2 h-4 w-4" />
                    {config.newLabel}
                  </Link>
                </Button>
              </>
            ) : undefined
          }
          stats={[
            { label: config.title, value: filtered.length, hint: entriesHint },
            { label: 'Total amount', value: formatInr(summary.total), hint: totalHint, tone: config.amountClass },
            {
              label: 'Average',
              value: formatInr(summary.average),
              hint: summary.largest ? `Largest ${formatInr(summary.largest.amount)} on ${formatDay(txnDate(summary.largest))}` : `No ${config.noun}s in range`,
            },
            kind === 'payment'
              ? {
                  label: 'Not cleared by the bank',
                  value: formatInr(uncleared.total),
                  hint: uncleared.count ? plural(uncleared.count, config.noun) : 'None on a voucher',
                  ...(uncleared.count ? { tone: 'text-amber-700' } : {}),
                }
              : { label: 'Accounts', value: summary.accounts, hint: summary.accounts === 1 && visibleAccounts[0] ? accountLabel(visibleAccounts[0]) : 'With receipts in range' },
          ]}
        />

        {undated > 0 && (
          <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100">
            {plural(undated, config.noun)} {undated === 1 ? 'has' : 'have'} no date that can be read, so {undated === 1 ? 'it is' : 'they are'} not listed here or counted in any balance.
          </p>
        )}

        <TableCard
          title={viewMode === 'dateWise' ? `${config.title} by date` : config.title}
          description={
            viewMode === 'grouped'
              ? kind === 'payment'
                ? 'Grouped by date, bank and payment method — each cheque or transfer batch with its payees.'
                : 'Grouped by date and bank.'
              : undefined
          }
          descriptionAs="info"
          count={filtered.length}
          noun={config.noun}
          scroll={viewMode === 'list' ? 'natural' : 'contained'}
          actions={
            <>
              <Button size="sm" variant="outline" onClick={() => void exportExcel()} disabled={filtered.length === 0}>
                <Download className="mr-1.5 h-3.5 w-3.5" />
                Export
              </Button>
              {viewMode === 'grouped' && groupedTree.length > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setCollapsed(
                      collapsedKeys.size ? new Set() : new Set(allGroupKeys),
                    )
                  }
                >
                  {collapsedKeys.size ? 'Expand all' : 'Collapse all'}
                </Button>
              )}
              {(
                [
                  ['grouped', 'Grouped'],
                  ['list', 'List'],
                  ['dateWise', 'Date-wise'],
                ] as Array<[ViewMode, string]>
              ).map(([mode, label]) => (
                <Button key={mode} size="sm" variant={viewMode === mode ? 'default' : 'outline'} onClick={() => setViewMode(mode)}>
                  {label}
                </Button>
              ))}
            </>
          }
          toolbar={
            <FilterBar
              search={{ value: search, onChange: setSearch, placeholder: config.searchPlaceholder }}
              activeCount={activeFilters}
              onClear={clearFilters}
            >
              <BankDateRangeFilter
                range={dateRange}
                preset={datePreset}
                onChange={(range, preset) => {
                  setDateRange(range);
                  setDatePreset(preset);
                }}
              />
              <Select value={bankFilter} onValueChange={setBankFilter}>
                <SelectTrigger className="sm:w-56">
                  <SelectValue placeholder="All banks" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All banks</SelectItem>
                  {bankAccounts.map((account) => (
                    <SelectItem key={account.id} value={account.id}>
                      {accountLabel(account)} - {account.bankName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {departments.length > 0 && (
                <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
                  <SelectTrigger className="text-left sm:w-48 [&>span]:truncate" aria-label="Department">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All departments</SelectItem>
                    {departments.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {/* Only offered when post-dated entries exist in what the other filters let through. */}
              {postDated.count > 0 && (
                <div
                  className="flex h-10 items-center gap-2 rounded-md border px-3"
                  title={
                    rangeReachesFuture
                      ? 'The date range runs past today, so post-dated entries are included.'
                      : `Entries dated after today — not yet ${kind === 'payment' ? 'paid' : 'received'} by the bank.`
                  }
                >
                  <Switch
                    id={`${switchId}-post-dated`}
                    checked={showPostDated}
                    onCheckedChange={setIncludePostDated}
                    disabled={rangeReachesFuture}
                  />
                  <Label htmlFor={`${switchId}-post-dated`} className="text-sm font-normal leading-tight sm:whitespace-nowrap">
                    Show post-dated{' '}
                    <span className="text-muted-foreground">
                      ({postDated.count} · {compactInr(postDated.total)})
                    </span>
                  </Label>
                </div>
              )}
              {kind === 'payment' && (uncleared.count > 0 || unclearedOnly) && (
                <div className="flex h-10 items-center gap-2 rounded-md border px-3" title="Voucher payments the bank has not cleared yet.">
                  <Switch id={`${switchId}-uncleared`} checked={unclearedOnly} onCheckedChange={setUnclearedOnly} />
                  <Label htmlFor={`${switchId}-uncleared`} className="text-sm font-normal leading-tight sm:whitespace-nowrap">
                    Uncleared only <span className="text-muted-foreground">({uncleared.count})</span>
                  </Label>
                </div>
              )}
            </FilterBar>
          }
          footer={
            filtered.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Total of {plural(filtered.length, config.noun)}
                  {summary.postDated.count > 0 &&
                    ` · incl. ${summary.postDated.count} post-dated (${formatInr(summary.postDated.total)})`}
                </span>
                <span className="font-semibold tabular-nums text-foreground">{formatInr(summary.total)}</span>
              </div>
            ) : undefined
          }
        >
          {viewMode === 'grouped' ? (
            groupedTree.length === 0 ? (
              emptyMessage
            ) : (
              <>
              {/* Phone: day, then bank, then payee, each folding open; the table below needs a desktop. */}
              <div className="divide-y sm:hidden">
                {groupedTree.map((dateGroup) => {
                  const dateOpen = !collapsedKeys.has(dateGroup.key);
                  return (
                    <section key={dateGroup.key}>
                      <button type="button" onClick={() => toggle(dateGroup.key)} aria-expanded={dateOpen} className="flex min-h-12 w-full items-center gap-2 bg-muted/50 px-4 py-2 text-left">
                        <ChevronRight className={cn('h-4 w-4 shrink-0 transition-transform', dateOpen && 'rotate-90')} aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-x-2 text-sm font-semibold">
                            {formatDay(dateGroup.day)}
                            {dateGroup.postDated && <PostDatedBadge />}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {plural(dateGroup.count, config.noun)} · {plural(dateGroup.banks.length, 'bank')}
                          </span>
                        </span>
                        <span className={`shrink-0 text-sm font-bold tabular-nums ${config.amountClass}`}>{formatInr(dateGroup.total)}</span>
                      </button>
                      {dateOpen &&
                        dateGroup.banks.map((bank) => {
                          const bankOpen = !collapsedKeys.has(bank.key);
                          return (
                            <div key={bank.key} className="border-t">
                              <button type="button" onClick={() => toggle(bank.key)} aria-expanded={bankOpen} className="flex min-h-11 w-full items-center gap-2 px-4 py-2 text-left text-sm">
                                <ChevronRight className={cn('h-3.5 w-3.5 shrink-0 transition-transform', bankOpen && 'rotate-90')} aria-hidden="true" />
                                <Landmark className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                                <span className="min-w-0 flex-1 truncate font-medium">{bankName(bank.accountId)}</span>
                                <span className="shrink-0 text-xs text-muted-foreground">{bank.count}</span>
                                <span className="shrink-0 font-semibold tabular-nums">{formatInr(bank.total)}</span>
                              </button>
                              {bankOpen && <ul className="divide-y border-t bg-muted/20">{bank.methods.flatMap((method) => method.entries.map((entry) => phoneEntry(entry, method)))}</ul>}
                            </div>
                          );
                        })}
                    </section>
                  );
                })}
              </div>
              {/* The set widths come to 888px of the 1000, and the description takes the rest. On a
                  narrower screen the amount and the action stay pinned while the others scroll. */}
              <table
                className={cn('hidden w-full text-[13px] sm:table dark:[&_thead_th]:bg-muted [&_tbody_td]:border-t', PINNED_TABLE)}
                style={{ minWidth: kind === 'payment' ? 1000 : 560 }}
              >
                <thead className="sticky top-0 z-10 bg-muted text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    {kind === 'payment' && <th className="w-[9.75rem] py-2.5 pl-3 pr-2">Requisition / Ref</th>}
                    {kind === 'payment' && <th className="w-[8.5rem] px-2 py-2.5">Payee</th>}
                    <th className={cn('py-2.5', kind === 'payment' ? 'px-2' : 'px-3')}>Description</th>
                    {kind === 'payment' && <th className="w-[6.25rem] px-1.5 py-2.5">Department</th>}
                    {kind === 'payment' && <th className="w-[6.25rem] px-1.5 py-2.5">UTR</th>}
                    {kind === 'payment' && <th className="w-[7.5rem] px-1 py-2.5">Bank status</th>}
                    {kind === 'payment' && <th className="w-[5.25rem] px-2 py-2.5">Files</th>}
                    <th className={cn('w-[8.5rem] px-2 py-2.5', PINNED_AMOUNT)}>Amount</th>
                    <th className={cn('px-2 py-2.5', PINNED_ICON_ACTION)}>
                      <span className="sr-only">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {groupedTree.map((dateGroup) => {
                    const span = kind === 'payment' ? 7 : 1;
                    const dateOpen = !collapsedKeys.has(dateGroup.key);
                    return (
                      <Fragment key={dateGroup.key}>
                        {/* Level 1 — the day */}
                        <tr className="bg-muted/60 [--row-tint:hsl(var(--muted)/0.6)]">
                          <td colSpan={span} className="px-3 py-2">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <button type="button" onClick={() => toggle(dateGroup.key)} className="flex items-center gap-2 font-semibold" aria-expanded={dateOpen}>
                                <ChevronRight className={`h-4 w-4 transition-transform ${dateOpen ? 'rotate-90' : ''}`} />
                                {formatDay(dateGroup.day)}
                                <span className="text-xs font-normal text-muted-foreground">
                                  {plural(dateGroup.count, config.noun)} · {plural(dateGroup.banks.length, 'bank')}
                                </span>
                              </button>
                              {dateGroup.postDated && <PostDatedBadge />}
                            </div>
                          </td>
                          <td className={cn('px-2 py-2 font-bold tabular-nums', PINNED_AMOUNT, config.amountClass)}>{formatInr(dateGroup.total)}</td>
                          <td className={PINNED_ICON_ACTION} />
                        </tr>
                        {dateOpen &&
                          dateGroup.banks.map((bank) => {
                            const bankOpen = !collapsedKeys.has(bank.key);
                            return (
                              <Fragment key={bank.key}>
                                {/* Level 2 — the bank account */}
                                <tr className="bg-muted/25 [--row-tint:hsl(var(--muted)/0.25)]">
                                  <td colSpan={span} className="py-1.5 pl-6 pr-3">
                                    <button type="button" onClick={() => toggle(bank.key)} className="flex items-center gap-2 font-medium" aria-expanded={bankOpen}>
                                      <ChevronRight className={`h-3.5 w-3.5 transition-transform ${bankOpen ? 'rotate-90' : ''}`} />
                                      <Landmark className="h-3.5 w-3.5 text-muted-foreground" />
                                      {bankName(bank.accountId)}
                                      <span className="text-xs font-normal text-muted-foreground">{plural(bank.count, config.noun)}</span>
                                    </button>
                                  </td>
                                  <td className={cn('px-2 py-1.5 font-semibold tabular-nums', PINNED_AMOUNT)}>{formatInr(bank.total)}</td>
                                  <td className={PINNED_ICON_ACTION} />
                                </tr>
                                {bankOpen &&
                                  bank.methods.map((methodGroup) => {
                                    const voucherNames = voucherLabels(methodGroup.vouchers);
                                    return (
                                      <Fragment key={methodGroup.key}>
                                        {/* Level 3 — the payment method / instrument (payments only), with its voucher(s) */}
                                        {kind === 'payment' && (
                                          <tr>
                                            <td colSpan={span} className="py-1.5 pl-9 pr-3">
                                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                                                <span className="font-semibold uppercase tracking-wide text-foreground">{methodGroup.method}</span>
                                                {methodGroup.instrumentNo && <span className="font-mono text-muted-foreground">{methodGroup.instrumentNo}</span>}
                                                <span className="text-muted-foreground">· {plural(methodGroup.entries.length, methodGroup.method === BANK_CHARGES_METHOD ? 'charge' : 'payee')}</span>
                                                {methodGroup.vouchers.map((voucher, index) => (
                                                  <VoucherLink key={voucher.id} bankPaymentId={voucher.id} voucherNo={voucher.no} label={voucherNames[index]} />
                                                ))}
                                              </div>
                                            </td>
                                            <td className={cn('px-2 py-1.5 text-xs font-semibold tabular-nums', PINNED_AMOUNT)}>{formatInr(methodGroup.total)}</td>
                                            <td className={PINNED_ICON_ACTION} />
                                          </tr>
                                        )}
                                        {/* Level 4 — each requisition / payment */}
                                        {methodGroup.entries.map((entry) => (
                                          <tr key={entry.id} className="hover:bg-muted/20 hover:[--row-tint:hsl(var(--muted)/0.2)] [&>td]:border-dashed">
                                            {kind === 'payment' && (
                                              <td className="py-2 pl-11 pr-1 font-mono text-xs [overflow-wrap:anywhere]">
                                                <ReceptionRef entry={entry} />
                                              </td>
                                            )}
                                            {kind === 'payment' && (
                                              <td className="px-2 py-2">
                                                <PayeeName entry={entry} />
                                              </td>
                                            )}
                                            <td className={cn('py-2', kind === 'payment' ? 'px-2' : 'pl-16 pr-3')}>
                                              <ClampedText text={kind === 'payment' ? payeeAndWork(entry).work : entry.description} lines={kind === 'payment' ? 3 : 2} />
                                            </td>
                                            {kind === 'payment' && <td className="px-1.5 py-2 text-xs">{departmentOf(entry)}</td>}
                                            {kind === 'payment' && <td className="break-all px-1.5 py-2 font-mono text-xs">{entry.utrNumber || dash}</td>}
                                            {kind === 'payment' && (
                                              <td className="px-1 py-2 text-xs">
                                                {entry.clearedDate ? <ClearedChip day={entry.clearedDate} /> : isUncleared(entry) ? <span className="text-muted-foreground">Not cleared</span> : dash}
                                              </td>
                                            )}
                                            {kind === 'payment' && (
                                              <td className="px-2 py-2">
                                                <Attachments entry={entry} />
                                              </td>
                                            )}
                                            <td className={cn('px-2 py-2 tabular-nums', PINNED_AMOUNT)}>{formatInr(entry.amount)}</td>
                                            <td className={cn('px-2 py-1', PINNED_ICON_ACTION)}>{actionCell(entry)}</td>
                                          </tr>
                                        ))}
                                      </Fragment>
                                    );
                                  })}
                              </Fragment>
                            );
                          })}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
              </>
            )
          ) : viewMode === 'list' ? (
            <div className="p-3 sm:p-0">
              <DataList
                rows={filtered}
                columns={columns}
                frameless
                dense
                tableClassName={PINNED_LIST}
                rowClassName={() => PINNED_LIST_ROW}
                maxHeightClassName="sm:max-h-[36rem]"
                empty={emptyMessage}
              />
            </div>
          ) : dateWiseRows.length === 0 ? (
            emptyMessage
          ) : (
            <>
            {/* Phone: each day with its banks under it; the table has a column per bank. */}
            <ul className="divide-y sm:hidden">
              {dateWiseRows.map((row) => (
                <li key={row.id} className="px-4 py-3">
                  <p className="flex items-baseline justify-between gap-3 text-sm font-semibold">
                    <span>
                      {formatDay(row.key)}
                      {row.key > todayKey && <span className="ml-1.5 text-xs font-normal text-sky-700">(post-dated)</span>}
                    </span>
                    <span className="tabular-nums">{formatInr(row.total)}</span>
                  </p>
                  <dl className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                    {visibleAccounts
                      .filter((account) => row.bankTotals[account.id])
                      .map((account) => (
                        <div key={account.id} className="flex items-baseline justify-between gap-3">
                          <dt className="min-w-0 truncate">{accountLabel(account)}</dt>
                          <dd className="shrink-0 tabular-nums">{formatInr(row.bankTotals[account.id])}</dd>
                        </div>
                      ))}
                  </dl>
                </li>
              ))}
            </ul>
            <Table containerClassName="hidden sm:block">
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  {visibleAccounts.map((account) => (
                    <TableHead key={account.id} className="whitespace-nowrap text-right">
                      {accountLabel(account)}
                    </TableHead>
                  ))}
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dateWiseRows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-nowrap font-medium">
                      {formatDay(row.key)}
                      {row.key > todayKey && <span className="ml-1.5 text-xs font-normal text-sky-700">(post-dated)</span>}
                    </TableCell>
                    {visibleAccounts.map((account) => (
                      <TableCell key={account.id} className="whitespace-nowrap text-right tabular-nums">
                        {row.bankTotals[account.id] ? formatInr(row.bankTotals[account.id]) : '-'}
                      </TableCell>
                    ))}
                    <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums">{formatInr(row.total)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="font-semibold">Total</TableCell>
                  {visibleAccounts.map((account) => (
                    <TableCell key={account.id} className="whitespace-nowrap text-right font-semibold tabular-nums">
                      {formatInr(columnTotals[account.id] || 0)}
                    </TableCell>
                  ))}
                  <TableCell className="whitespace-nowrap text-right font-bold tabular-nums">{formatInr(summary.total)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
            </>
          )}
        </TableCard>
      </div>

      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open && !isDeleting) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this {config.noun}?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget && (
                <>
                  {formatInr(deleteTarget.amount)} {kind === 'payment' ? 'from' : 'into'} {bankName(deleteTarget.accountId)} on{' '}
                  {formatDay(txnDate(deleteTarget))}
                  {deleteTarget.description ? ` — ${deleteTarget.description}` : ''}. This permanently deletes the record
                  and changes the account balance from that day on.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={isDeleting}
              onClick={(event) => {
                event.preventDefault();
                void handleConfirmDelete();
              }}
            >
              {isDeleting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
