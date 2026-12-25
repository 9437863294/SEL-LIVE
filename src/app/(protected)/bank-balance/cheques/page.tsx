'use client';
export const dynamic = 'force-dynamic';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { DateRange } from 'react-day-picker';
import { Ban, BookOpenCheck, CheckCircle2, Download, Eye, FileText, Hash, ListChecks, Loader2, Lock, Plus, Printer, RefreshCw, RotateCcw, Undo2 } from 'lucide-react';
import { collection, deleteField, doc, getDocs, runTransaction, Timestamp } from 'firebase/firestore';
import { format, startOfMonth } from 'date-fns';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { TableCard } from '@/components/shared/table-card';
import { FilterBar } from '@/components/shared/filter-bar';
import { BANK_PAGE, BankAccessDenied, BankBalanceBackground, BankDateRangeFilter, BankLoadError, BankPageSkeleton, BankReportHeader, accountLabel } from '@/components/bank-balance/page-kit';
import { clearVoucher } from '@/components/bank-balance/clear-voucher';
import { ClearVouchersDialog } from '@/components/bank-balance/clear-vouchers-dialog';
import { PINNED_ACTIONS, PINNED_HEAD, PINNED_LIST, PINNED_LIST_ROW } from '@/components/bank-balance/pinned-columns';
import { RowMenu, type RowMenuItem } from '@/components/bank-balance/row-menu';
import { useDepartmentNames } from '@/components/bank-balance/use-department-names';
import { VoucherUtrDialog } from '@/components/bank-balance/voucher-utr-dialog';
import { VoucherStatusBadge, VoucherViewDialog, letterHref, printHref, reissueHref } from '@/components/bank-balance/voucher-view-dialog';
import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/hooks/use-toast';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useActivityLogger } from '@/hooks/useActivityLogger';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { db } from '@/lib/firebase';
import { dayKey, formatDay, formatInr } from '@/lib/bank-balance-ledger';
import { sortBBRows } from '@/lib/bank-balance-field-registry';
import { useEntryControls } from '@/components/bank-balance/controls/use-entry-controls';
import { useBBSortControl } from '@/components/bank-balance/controls/use-field-control';
import { BankSortControl } from '@/components/bank-balance/controls/sort-control';
import type { DateRangePreset } from '@/lib/date-range-presets';
import { exportWorkbook } from '@/lib/report-excel';
import {
  CHEQUE_VALIDITY_MONTHS,
  canBounce,
  displayStatus,
  instrumentKeyForms,
  isPaymentStageStatus,
  modeConfig,
  reversePayment,
  voucherTotal,
  type BankPaymentVoucher,
  type PayableRequisition,
  type VoucherDisplayStatus,
} from '@/lib/bank-payments';
import {
  clearProblem,
  departmentOptions,
  inDepartment,
  instrumentNoun,
  missingUtrs,
  namedOr,
  reissueState,
  reservationsToFree,
  voucherDepartments,
  voucherNotices,
  type NoticeRequisition,
} from '@/lib/bank-voucher';
import { sendPaymentNotices } from '@/lib/payment-notices';
import type { BankAccount, DailyRequisitionEntry } from '@/lib/types';

/** What the status filter offers: a status, everything not yet settled, or transfers still short of a UTR. */
type StatusFilter = 'all' | 'open' | 'utr' | VoucherDisplayStatus;

type Closing = { voucher: BankPaymentVoucher; action: 'Cancelled' | 'Bounced' };

/** A linked requisition that got its money back but kept the status Daily Requisition had given it. */
type KeptStatus = { receptionNo: string; status: string };

const todayKey = () => format(new Date(), 'yyyy-MM-dd');

/**
 * Reads `?voucher=<id>` — the link other modules build with `voucherHref` — and hands the id up.
 * A component of its own so the Suspense boundary `useSearchParams` asks for wraps only this, not
 * the register.
 */
function VoucherDeepLink({ onOpen }: { onOpen: (voucherId: string) => void }) {
  const voucherId = useSearchParams().get('voucher');
  useEffect(() => {
    if (voucherId) onOpen(voucherId);
  }, [voucherId, onOpen]);
  return null;
}

/**
 * Cheque Register — every payment voucher (cheque, e-cheque, RTGS/NEFT batch, DD) with its status:
 * post-dated until its date, issued, stale once a cheque is more than three months past its date
 * uncleared, cleared, cancelled or bounced.
 *
 * Clearing stamps the voucher and its bankExpenses Debits (the balance already moved on the
 * instrument date). Cancelling or recording a bounce reverses it in one transaction: its Debits are
 * removed and every linked Daily Requisition gets the amount back — its status recomputed only while
 * it is still in the payment stage, so one cancelled or sent back meanwhile keeps that status.
 * Cancelling also frees the instrument number for reuse; a bounced leaf stays used. Only an issued
 * cheque or DD can bounce — once the bank has paid it (cleared) it cannot. A closed voucher can be
 * issued again, once, from New Payment; whoever asked for each payment is told it was undone.
 *
 * A transfer's UTRs can be entered or corrected after issue, through a server route: the database
 * rules let nothing else change on a voucher once it is out.
 *
 * `?voucher=<id>` opens that voucher.
 */
export default function ChequeRegisterPage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const { log } = useActivityLogger(ACTIVITY_MODULES.BANK_BALANCE);
  const { can, isLoading: authLoading } = useAuthorization();
  const canView = !authLoading && can('View', 'Bank Balance.Expenses');
  const canAdd = !authLoading && can('Add', 'Bank Balance.Expenses');
  const canDelete = !authLoading && can('Delete', 'Bank Balance.Expenses');

  const [vouchers, setVouchers] = useState<BankPaymentVoucher[]>([]);
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  /** The register has never been read: an error is shown, not an empty list. */
  const [loadFailed, setLoadFailed] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('open');
  const [modeFilter, setModeFilter] = useState('all');
  const [accountFilter, setAccountFilter] = useState('all');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  /** On the instrument date — the day a voucher draws on the account. */
  const [dateRange, setDateRange] = useState<DateRange | undefined>();
  const [datePreset, setDatePreset] = useState<DateRangePreset>('custom');

  /** By id, so the dialog follows the register when it is read again. */
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [enteringUtrs, setEnteringUtrs] = useState<BankPaymentVoucher | null>(null);
  const [clearingSeveral, setClearingSeveral] = useState(false);
  const [pendingVoucherId, setPendingVoucherId] = useState<string | null>(null);
  const [clearing, setClearing] = useState<BankPaymentVoucher | null>(null);
  const [clearDate, setClearDate] = useState('');
  const [closing, setClosing] = useState<Closing | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  // Month Closure: cancelling or bouncing a voucher deletes its ledger lines, so one dated in a
  // closed month cannot be cancelled or bounced by anyone. Clearing moves no figure and stays open.
  const controls = useEntryControls('payment', (id) => accountLabel(accounts.find((a) => a.id === id)));
  const departmentNames = useDepartmentNames(canView);
  // The opening order set in Field Control › Sort order; the viewer may re-sort for themselves.
  const sortControl = useBBSortControl('cheques');

  const load = useCallback(
    async (silent = false) => {
      if (silent) setIsRefreshing(true);
      else setIsLoading(true);
      try {
        const [voucherSnap, accountSnap] = await Promise.all([getDocs(collection(db, 'bankPayments')), getDocs(collection(db, 'bankAccounts'))]);
        setVouchers(
          voucherSnap.docs
            .map((d) => ({ id: d.id, ...d.data() } as BankPaymentVoucher))
            .sort((a, b) => (b.instrumentDate || '').localeCompare(a.instrumentDate || '') || (b.voucherNo || '').localeCompare(a.voucherNo || '')),
        );
        setAccounts(
          accountSnap.docs
            .map((d) => ({ id: d.id, ...d.data() } as BankAccount))
            .sort((a, b) => accountLabel(a).localeCompare(accountLabel(b))),
        );
        setLoadFailed(false);
      } catch (error) {
        console.error('Error loading the cheque register:', error);
        if (silent) toast({ title: 'Not refreshed', description: 'The register could not be read again; it shows what was read before.', variant: 'destructive' });
        else setLoadFailed(true);
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    if (authLoading) return;
    if (canView) void load();
    else setIsLoading(false);
  }, [authLoading, canView, load]);

  // A deep link opens its voucher once the register has loaded — once: closing it keeps it closed.
  useEffect(() => {
    if (!pendingVoucherId || isLoading || loadFailed) return;
    const target = vouchers.find((v) => v.id === pendingVoucherId);
    setPendingVoucherId(null);
    if (target) setViewingId(target.id);
    else toast({ title: 'Voucher not found', description: 'The payment voucher this link points to no longer exists.', variant: 'destructive' });
  }, [pendingVoucherId, isLoading, loadFailed, vouchers, toast]);

  const today = todayKey();
  const monthStart = format(startOfMonth(new Date()), 'yyyy-MM-dd');
  const accountById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  /** Only an issued cheque or DD that has reached its date can come back unpaid. */
  const bounceable = (v: BankPaymentVoucher) => v.status === 'Issued' && v.instrumentDate <= today && canBounce(v.mode);

  const summary = useMemo(() => {
    const postDated = vouchers.filter((v) => displayStatus(v, today) === 'Post-dated');
    const issued = vouchers.filter((v) => {
      const status = displayStatus(v, today);
      return status === 'Issued' || status === 'Stale';
    });
    const stale = issued.filter((v) => displayStatus(v, today) === 'Stale');
    const clearedThisMonth = vouchers.filter((v) => v.status === 'Cleared' && (v.clearedDate || '') >= monthStart);
    const closedThisMonth = vouchers.filter((v) => (v.status === 'Cancelled' || v.status === 'Bounced') && (v.closedAt || '') >= monthStart);
    const withoutUtr = vouchers.filter((v) => missingUtrs(v) > 0);
    const sum = (list: BankPaymentVoucher[]) => voucherTotal(list.map((v) => v.total));
    const nextDue = [...postDated].sort((a, b) => a.instrumentDate.localeCompare(b.instrumentDate))[0];
    return { postDated, issued, stale, clearedThisMonth, closedThisMonth, withoutUtr, sum, nextDue };
  }, [vouchers, today, monthStart]);

  const modes = useMemo(() => [...new Set(vouchers.map((v) => v.mode))].sort(), [vouchers]);
  const departments = useMemo(() => departmentOptions(vouchers.flatMap((v) => v.lines || []), departmentNames), [vouchers, departmentNames]);
  /** Every voucher not yet cleared, for ticking several off a statement together. */
  const clearable = useMemo(() => vouchers.filter((v) => !clearProblem(v, today, today)), [vouchers, today]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fromKey = dateRange?.from ? dayKey(dateRange.from) : null;
    const toKey = dateRange?.to ? dayKey(dateRange.to) : fromKey;
    return vouchers.filter((v) => {
      const status = displayStatus(v, today);
      if (statusFilter === 'open' && !(status === 'Post-dated' || status === 'Issued' || status === 'Stale')) return false;
      if (statusFilter === 'utr' && !missingUtrs(v)) return false;
      if (statusFilter !== 'all' && statusFilter !== 'open' && statusFilter !== 'utr' && status !== statusFilter) return false;
      if (modeFilter !== 'all' && v.mode !== modeFilter) return false;
      if (accountFilter !== 'all' && v.accountId !== accountFilter) return false;
      if (departmentFilter !== 'all' && !(v.lines || []).some((line) => inDepartment(line, departmentFilter))) return false;
      if (fromKey && v.instrumentDate < fromKey) return false;
      if (toKey && v.instrumentDate > toKey) return false;
      if (!q) return true;
      return [
        v.voucherNo,
        v.instrumentNo,
        ...(v.lines || []).flatMap((l) => [
          l.partyName,
          l.receptionNo,
          l.utrNumber,
          l.description,
          l.projectName,
          l.payTo?.accountNumber,
          // Not the "Not recorded" of an older line, which would match a search for "rec".
          l.departmentId ? namedOr(l.departmentId, l.departmentName, departmentNames) : '',
        ]),
      ].some((field) => (field || '').toLowerCase().includes(q));
    });
  }, [vouchers, search, statusFilter, modeFilter, accountFilter, departmentFilter, departmentNames, dateRange, today]);

  const sort = sortControl.sort;
  const rows = useMemo(() => {
    const labelOf = new Map(accounts.map((a) => [a.id, accountLabel(a)]));
    return sortBBRows(
      filteredRows.map((v) => ({ ...v, accountName: labelOf.get(v.accountId) ?? '' })),
      'cheques',
      sort,
      // Equal rows newest voucher first, as the register always listed them.
      (a, b) => (b.voucherNo || '').localeCompare(a.voucherNo || ''),
    );
  }, [filteredRows, accounts, sort]);

  const shownTotal = useMemo(() => voucherTotal(rows.map((v) => v.total)), [rows]);
  /** With a department picked: what of those vouchers is its own, as one voucher can pay several departments. */
  const departmentTotal = useMemo(
    () => (departmentFilter === 'all' ? null : voucherTotal(rows.flatMap((v) => (v.lines || []).filter((line) => inDepartment(line, departmentFilter)).map((line) => line.amount)))),
    [rows, departmentFilter],
  );

  // The filtered register as a workbook: the vouchers, and each voucher's payee lines on a second
  // sheet, so a bank statement can be reconciled line by line.
  const exportExcel = async () => {
    const sheetOf = (name: string, sheetRows: Array<Record<string, unknown>>) => ({
      name,
      columns: Object.keys(sheetRows[0] || {}).map((header) => ({
        header,
        key: header,
        width: Math.min(40, Math.max(12, header.length + 4)),
        ...(header === 'Amount' ? { numFmt: '#,##0.00' } : {}),
      })),
      rows: sheetRows,
    });
    const voucherRows = rows.map((v) => ({
      'Voucher No.': v.voucherNo || '',
      Status: displayStatus(v, today),
      Mode: v.mode || '',
      'Instrument No.': v.instrumentNo || '',
      Dated: formatDay(v.instrumentDate),
      Account: accountLabel(accountById.get(v.accountId)),
      Issued: formatDay(v.issueDate),
      'Cleared on': v.status === 'Cleared' ? formatDay(v.clearedDate) : '',
      'Closed on': v.status === 'Cancelled' || v.status === 'Bounced' ? formatDay(v.closedAt) : '',
      Payees: (v.lines || []).length,
      Departments: voucherDepartments(v, departmentNames).join(', '),
      'UTRs missing': missingUtrs(v) || '',
      'Issued in place of': v.reissueOfNo || '',
      'Reason closed': v.closedReason || '',
      Amount: Number(v.total) || 0,
    }));
    const lineRows = rows.flatMap((v) =>
      (v.lines || []).map((line, index) => ({
        'Voucher No.': v.voucherNo || '',
        Line: index + 1,
        'Reception No.': line.receptionNo || '',
        Payee: line.partyName || '',
        Department: namedOr(line.departmentId, line.departmentName, departmentNames),
        Project: line.projectName || '',
        Description: line.description || '',
        'Account holder': line.payTo?.accountHolderName || '',
        'Account number': line.payTo?.accountNumber || '',
        IFSC: line.payTo?.ifscCode || '',
        Bank: line.payTo?.bankName || '',
        UTR: line.utrNumber || '',
        Amount: Number(line.amount) || 0,
      })),
    );
    try {
      await exportWorkbook(`Cheque Register ${today}.xlsx`, [sheetOf('Vouchers', voucherRows), sheetOf('Lines', lineRows)]);
    } catch (error) {
      console.error('Error exporting the cheque register:', error);
      toast({ title: 'Export failed', description: 'The workbook could not be built.', variant: 'destructive' });
    }
  };

  const logCleared = (voucher: BankPaymentVoucher, clearedOn: string) =>
    void log(
      'Clear Payment Voucher',
      {
        voucherNo: voucher.voucherNo,
        mode: voucher.mode || '',
        instrumentNo: voucher.instrumentNo || '',
        instrumentDate: voucher.instrumentDate || '',
        accountId: voucher.accountId || '',
        amount: Number(voucher.total) || 0,
        clearedDate: clearedOn,
      },
      { recordId: voucher.id, recordRef: voucher.voucherNo },
    );

  const handleClear = async () => {
    if (busy || !clearing || !canAdd || !clearDate) return;
    const problem = clearProblem(clearing, clearDate, todayKey());
    if (problem) {
      toast({ title: 'Not cleared', description: `This ${instrumentNoun(clearing.mode)} cannot be marked cleared on ${formatDay(clearDate)}: ${problem}.`, variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      const result = await clearVoucher(clearing.id, clearDate, user);
      toast({
        title: 'Cleared',
        description: `${result.voucherNo} marked cleared on ${formatDay(clearDate)}.${
          result.missing ? ` ${result.missing} of its bank entr${result.missing === 1 ? 'y was' : 'ies were'} missing and could not be stamped.` : ''
        }`,
      });
      logCleared(clearing, clearDate);
      setClearing(null);
      void load(true);
    } catch (error) {
      toast({ title: 'Not updated', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const handleClose = async () => {
    if (busy || !closing || !canDelete) return;
    const why = reason.trim();
    if (!why) {
      toast({ title: 'Reason needed', description: 'Say why the voucher is being cancelled or bounced.', variant: 'destructive' });
      return;
    }
    const { voucher, action } = closing;
    const allowed = controls.checkChange({ originalDate: voucher.instrumentDate, action: 'cancel', originalAccountIds: [voucher.accountId], kind: 'payment' });
    if (!allowed.ok) {
      toast({ title: 'Month closed', description: allowed.reason, variant: 'destructive' });
      return;
    }
    const day = todayKey();
    setBusy(true);
    try {
      const result = await runTransaction(db, async (tx) => {
        const voucherRef = doc(db, 'bankPayments', voucher.id);
        const snap = await tx.get(voucherRef);
        if (!snap.exists()) throw new Error('This voucher no longer exists.');
        const current = { id: snap.id, ...snap.data() } as BankPaymentVoucher;
        if (current.status === 'Cleared') {
          throw new Error('The bank has already paid this voucher (it is cleared), so it can no longer be cancelled or bounced. Record any refund as a receipt.');
        }
        if (current.status !== 'Issued') throw new Error(`Already ${current.status.toLowerCase()}.`);
        if (action === 'Bounced' && !canBounce(current.mode)) throw new Error(`A ${current.mode} transfer cannot bounce — cancel it instead.`);
        if (action === 'Bounced' && current.instrumentDate > day) {
          throw new Error(`It is dated ${formatDay(current.instrumentDate)} and cannot have been presented yet — cancel it instead.`);
        }
        const lines = current.lines || [];

        // Every read before any write: the linked requisitions and, on a cancel, the number's reservation.
        const reqIds = [...new Set(lines.map((l) => l.requisitionId).filter(Boolean) as string[])];
        const reqSnaps = await Promise.all(reqIds.map((id) => tx.get(doc(db, 'dailyRequisitions', id))));
        // The number may have been reserved with other leading zeros than the voucher shows (000451 for 451).
        const keys = action === 'Cancelled' ? instrumentKeyForms(current.accountId, current.mode, current.instrumentNo || '') : [];
        const reservations = await Promise.all(keys.map((key) => tx.get(doc(db, 'bankInstrumentNos', key))));

        lines.forEach((line) => {
          if (line.expenseId) tx.delete(doc(db, 'bankExpenses', line.expenseId));
        });

        const keptStatus: KeptStatus[] = [];
        const missing: string[] = [];
        /** What each requisition got back, for the notices to those who asked for the payments. */
        const givenBack: NoticeRequisition[] = [];
        reqSnaps.forEach((reqSnap) => {
          const reqLines = lines.filter((l) => l.requisitionId === reqSnap.id);
          if (!reqSnap.exists()) {
            missing.push(reqLines[0]?.receptionNo || reqSnap.id);
            return;
          }
          const data = reqSnap.data() as DailyRequisitionEntry;
          // Its current status goes in with it: reversePayment recomputes the status only while the
          // requisition is in the payment stage, so one cancelled or sent back meanwhile keeps its status.
          const status: string | undefined = data.status;
          let req: PayableRequisition = { netAmount: data.netAmount, paidAmount: data.paidAmount, payments: data.payments, status };
          reqLines.forEach((l) => {
            req = { ...req, ...reversePayment(req, current.id, l.lineId) };
          });
          const inPaymentStage = status === undefined || isPaymentStageStatus(status);
          if (!inPaymentStage) keptStatus.push({ receptionNo: data.receptionNo || reqLines[0]?.receptionNo || reqSnap.id, status: status || '(none)' });
          const payments = req.payments ?? [];
          givenBack.push({
            id: reqSnap.id,
            receptionNo: data.receptionNo || reqLines[0]?.receptionNo || '',
            depNo: data.depNo || '',
            partyName: data.partyName || '',
            netAmount: Number(data.netAmount) || 0,
            amount: voucherTotal(reqLines.map((l) => l.amount)),
            status: inPaymentStage ? req.status : status,
          });
          tx.update(reqSnap.ref, {
            paidAmount: req.paidAmount ?? 0,
            payments,
            ...(inPaymentStage && req.status ? { status: req.status } : {}),
            ...(req.status === 'Paid' ? {} : { paidAt: deleteField() }),
            ...(payments.length ? {} : { lastPaidAt: deleteField() }),
          });
        });

        // A cancel frees the number so a mistyped one can be issued again — only this voucher's own
        // reservation, never one another voucher holds. A bounced leaf was used: its number stays taken.
        const freed = reservationsToFree(
          current,
          reservations.filter((snap) => snap.exists()).map((snap) => ({ key: snap.id, voucherId: (snap.data() as { voucherId?: string }).voucherId })),
        );
        freed.forEach((key) => tx.delete(doc(db, 'bankInstrumentNos', key)));
        const released = freed.length > 0;

        tx.update(voucherRef, {
          status: action,
          closedReason: why,
          closedAt: day,
          closedAtTs: Timestamp.now(),
          closedById: user?.id || '',
          closedByName: user?.name || '',
        });

        return {
          voucherNo: current.voucherNo,
          total: Number(current.total) || 0,
          instrument: `${modeConfig(current.mode).instrumentLabel} ${current.instrumentNo || ''}`.trim(),
          returnedTo: reqSnaps.length - missing.length,
          notices: voucherNotices(action, current, givenBack, why),
          keptStatus,
          missing,
          released,
          receptionNos: [...new Set(lines.map((l) => l.receptionNo || '').filter(Boolean))],
        };
      });

      const back = result.returnedTo ? ` and returned to ${result.returnedTo === 1 ? 'its requisition' : `its ${result.returnedTo} requisitions`}` : '';
      const notes = [
        ...result.keptStatus.map((k) => `${k.receptionNo} left as ${k.status}`),
        ...(result.missing.length ? [`${result.missing.join(', ')} no longer ${result.missing.length === 1 ? 'exists' : 'exist'}`] : []),
        ...(result.released ? [`${result.instrument} can be used again`] : []),
      ];
      toast({
        title: action === 'Cancelled' ? 'Voucher cancelled' : 'Bounce recorded',
        description: `${result.voucherNo}: ${formatInr(result.total)} reversed from the balance${back}${notes.length ? `; ${notes.join('; ')}` : ''}.`,
      });
      void log(
        action === 'Cancelled' ? 'Cancel Payment Voucher' : 'Record Cheque Bounce',
        {
          voucherNo: result.voucherNo,
          mode: voucher.mode || '',
          instrumentNo: voucher.instrumentNo || '',
          instrumentDate: voucher.instrumentDate || '',
          accountId: voucher.accountId || '',
          amount: result.total,
          reason: why,
          requisitions: result.receptionNos,
          ...(result.keptStatus.length ? { statusKept: result.keptStatus.map((k) => `${k.receptionNo}: ${k.status}`) } : {}),
          ...(action === 'Cancelled' ? { instrumentNoReleased: result.released } : {}),
        },
        { recordId: voucher.id, recordRef: result.voucherNo },
      );
      void sendPaymentNotices(result.notices, { id: user?.id || '', name: user?.name || '' });
      setClosing(null);
      setReason('');
      void load(true);
    } catch (error) {
      toast({ title: 'Not updated', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  if (authLoading || (isLoading && canView)) return <BankPageSkeleton kpis={4} blocks={1} />;
  if (!canView) return <BankAccessDenied title="Cheque Register" />;
  if (loadFailed) return <BankLoadError title="Cheque Register" onRetry={() => void load()} />;

  /** What the cancel / bounce confirmation says will happen. */
  const closingNote = ({ voucher, action }: Closing) => {
    const linked = new Set((voucher.lines || []).map((l) => l.requisitionId).filter(Boolean)).size;
    const back = linked ? ` and returned to the ${linked} linked requisition${linked === 1 ? '' : 's'}, which become payable again` : '';
    const leaf =
      action === 'Bounced'
        ? ' The leaf stays used: its number cannot be issued again.'
        : instrumentKeyForms(voucher.accountId, voucher.mode, voucher.instrumentNo || '').length
          ? ` ${modeConfig(voucher.mode).instrumentLabel} ${voucher.instrumentNo} is released and can be used again.`
          : '';
    return `${formatInr(voucher.total)} is taken back out of the balance${back}.${leaf}`;
  };

  const closeOff = (voucher: BankPaymentVoucher, action: Closing['action']) => {
    setReason('');
    setClosing({ voucher, action });
  };

  /** Everything but View and Clear, behind the row's ⋯ button. */
  const menuFor = (v: BankPaymentVoucher): RowMenuItem[] => {
    const open = v.status === 'Issued' || v.status === 'Cleared';
    // The courtesy; the check in handleClose is the rule.
    const locked = controls.isLocked(v.instrumentDate, [v.accountId]);
    const why = locked ? ' (month closed)' : '';
    const items: RowMenuItem[] = [];
    if (canAdd && open && modeConfig(v.mode).utrPerLine) {
      items.push({ key: 'utr', label: missingUtrs(v) ? 'Enter UTR numbers' : 'Correct UTR numbers', icon: Hash, onSelect: () => setEnteringUtrs(v) });
    }
    if (canAdd && reissueState(v, vouchers).can) items.push({ key: 'reissue', label: 'Issue again', icon: RotateCcw, href: reissueHref(v.id) });
    items.push({ key: 'print', label: 'Print voucher', icon: Printer, href: printHref(v.id), newTab: true });
    if (open) items.push({ key: 'letter', label: 'Bank letter', icon: FileText, href: letterHref(v.id), newTab: true });
    if (canDelete && v.status === 'Issued') {
      items.push({
        key: 'cancel',
        label: `Cancel voucher${why}`,
        icon: locked ? Lock : Ban,
        danger: true,
        disabled: locked,
        separatorBefore: true,
        onSelect: () => closeOff(v, 'Cancelled'),
      });
      if (bounceable(v)) items.push({ key: 'bounce', label: `Record a bounce${why}`, icon: locked ? Lock : Undo2, danger: true, disabled: locked, onSelect: () => closeOff(v, 'Bounced') });
    }
    return items;
  };

  /** "A", or "A + 2 more"; all of them, in full, on hover. */
  const firstOf = (names: string[], width: string) => (
    <span className={`block max-w-[14rem] truncate ${width}`} title={names.join(', ') || undefined}>
      {names[0] || '—'}
      {names.length > 1 ? ` + ${names.length - 1} more` : ''}
    </span>
  );

  // The amount and the status come first, and the actions are pinned: a laptop cannot show them all.
  const columns: Array<ListColumn<BankPaymentVoucher>> = [
    { header: 'Voucher', mobile: 'title', cell: (v) => <span className="whitespace-nowrap font-mono text-xs font-semibold">{v.voucherNo}</span> },
    { header: 'Payee', mobile: 'title', cell: (v) => firstOf((v.lines || []).map((line) => line.partyName), 'sm:max-w-[10rem]') },
    { header: 'Amount', align: 'right', mobile: 'aside', cell: (v) => <span className="whitespace-nowrap font-semibold tabular-nums">{formatInr(v.total)}</span> },
    { header: 'Status', mobile: 'aside', cell: (v) => <VoucherStatusBadge voucher={v} today={today} /> },
    { header: 'Department', cell: (v) => firstOf(voucherDepartments(v, departmentNames), 'sm:max-w-[7rem]') },
    { header: 'Account', cell: (v) => <span className="whitespace-nowrap">{accountLabel(accountById.get(v.accountId))}</span> },
    { header: 'Mode', cell: (v) => v.mode },
    { header: 'Number', cell: (v) => <span className="whitespace-nowrap font-mono text-xs">{v.instrumentNo || '—'}</span> },
    { header: 'Dated', cell: (v) => <span className="whitespace-nowrap">{formatDay(v.instrumentDate)}</span> },
    {
      header: 'Cleared / closed',
      headClassName: 'whitespace-normal',
      cell: (v) => <span className="whitespace-nowrap">{v.status === 'Issued' ? '—' : formatDay(v.status === 'Cleared' ? v.clearedDate : v.closedAt)}</span>,
    },
    {
      header: '',
      align: 'right',
      mobile: 'footer',
      className: PINNED_ACTIONS,
      headClassName: PINNED_HEAD,
      cell: (v) => (
        <div className="flex items-center justify-end gap-1">
          <Button variant="ghost" size="sm" className="h-8 px-2" title={`View ${v.voucherNo}`} onClick={() => setViewingId(v.id)}>
            <Eye className="mr-1.5 h-3.5 w-3.5 sm:mr-0 sm:h-4 sm:w-4" aria-hidden="true" />
            <span className="sm:sr-only">View</span>
          </Button>
          {canAdd && !clearProblem(v, today, today) && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2"
              onClick={() => {
                setClearDate(today);
                setClearing(v);
              }}
            >
              <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
              Clear
            </Button>
          )}
          <RowMenu label={`More actions for ${v.voucherNo}`} items={menuFor(v)} />
        </div>
      ),
    },
  ];

  const viewing = viewingId ? vouchers.find((v) => v.id === viewingId) ?? null : null;
  const viewingState = viewing ? reissueState(viewing, vouchers) : { can: false, reissuedAs: null };
  const counted = (list: BankPaymentVoucher[]) => `${list.length} voucher${list.length === 1 ? '' : 's'}`;

  return (
    <>
      <Suspense fallback={null}>
        <VoucherDeepLink onOpen={setPendingVoucherId} />
      </Suspense>
      <BankBalanceBackground tone="indigo" />
      <div className={BANK_PAGE}>
        <BankReportHeader
          title="Cheque Register"
          icon={BookOpenCheck}
          about="Every payment voucher: cheques, e-cheques, demand drafts and transfers, from issue to clearing. The balance moves on the date written on the voucher; clearing records that the bank has paid it."
          actions={
            <>
              <Button variant="outline" size="sm" onClick={() => void load(true)} disabled={isRefreshing}>
                <RefreshCw className={isRefreshing ? 'mr-2 h-4 w-4 animate-spin' : 'mr-2 h-4 w-4'} />
                Refresh
              </Button>
              {canAdd && (
                <Button asChild>
                  <Link href="/bank-balance/expenses/new">
                    <Plus className="mr-2 h-4 w-4" />
                    New Payment
                  </Link>
                </Button>
              )}
            </>
          }
          stats={[
            {
              label: 'Post-dated',
              value: formatInr(summary.sum(summary.postDated)),
              hint: summary.nextDue ? `${counted(summary.postDated)} · next ${formatDay(summary.nextDue.instrumentDate)}` : 'None dated ahead',
            },
            {
              label: 'Issued, not cleared',
              value: formatInr(summary.sum(summary.issued)),
              hint: `${counted(summary.issued)}${summary.stale.length ? ` · ${summary.stale.length} stale` : ''}`,
              ...(summary.stale.length ? { tone: 'text-amber-700' } : {}),
            },
            { label: 'Cleared this month', value: formatInr(summary.sum(summary.clearedThisMonth)), hint: counted(summary.clearedThisMonth), tone: 'text-emerald-700' },
            {
              label: 'Undone this month',
              value: formatInr(summary.sum(summary.closedThisMonth)),
              hint: summary.closedThisMonth.length ? `${counted(summary.closedThisMonth)} cancelled or bounced` : 'None cancelled or bounced',
              ...(summary.closedThisMonth.length ? { tone: 'text-rose-700' } : {}),
            },
            {
              label: 'Transfers without a UTR',
              value: summary.withoutUtr.length,
              hint: summary.withoutUtr.length ? formatInr(summary.sum(summary.withoutUtr)) : 'None waiting',
              ...(summary.withoutUtr.length ? { tone: 'text-amber-700' } : {}),
            },
          ]}
        />

        <TableCard
          title="Payment vouchers"
          count={rows.length}
          noun="voucher"
          scroll="natural"
          actions={
            <>
              {canAdd && clearable.length > 1 && (
                <Button size="sm" variant="outline" onClick={() => setClearingSeveral(true)}>
                  <ListChecks className="mr-1.5 h-3.5 w-3.5" />
                  Clear several
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => void exportExcel()} disabled={rows.length === 0}>
                <Download className="mr-1.5 h-3.5 w-3.5" />
                Export
              </Button>
            </>
          }
          toolbar={
            <FilterBar
              search={{ value: search, onChange: setSearch, placeholder: 'Voucher, cheque no., payee, reception no., UTR…' }}
              activeCount={(statusFilter === 'open' ? 0 : 1) + (modeFilter === 'all' ? 0 : 1) + (accountFilter === 'all' ? 0 : 1) + (departmentFilter === 'all' ? 0 : 1) + (dateRange ? 1 : 0)}
              onClear={() => {
                setStatusFilter('open');
                setModeFilter('all');
                setAccountFilter('all');
                setDepartmentFilter('all');
                setSearch('');
                setDateRange(undefined);
                setDatePreset('custom');
              }}
            >
              <BankDateRangeFilter
                range={dateRange}
                preset={datePreset}
                onChange={(range, preset) => {
                  setDateRange(range);
                  setDatePreset(preset);
                }}
              />
              <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
                <SelectTrigger className="sm:w-44" aria-label="Status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="open">Open (not cleared)</SelectItem>
                  <SelectItem value="all">All statuses</SelectItem>
                  <SelectItem value="Post-dated">Post-dated</SelectItem>
                  <SelectItem value="Issued">Issued</SelectItem>
                  <SelectItem value="Stale">Stale (over {CHEQUE_VALIDITY_MONTHS} months)</SelectItem>
                  <SelectItem value="utr">Transfers without a UTR</SelectItem>
                  <SelectItem value="Cleared">Cleared</SelectItem>
                  <SelectItem value="Cancelled">Cancelled</SelectItem>
                  <SelectItem value="Bounced">Bounced</SelectItem>
                </SelectContent>
              </Select>
              <Select value={modeFilter} onValueChange={setModeFilter}>
                <SelectTrigger className="sm:w-40" aria-label="Mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All modes</SelectItem>
                  {modes.map((m) => (
                    <SelectItem key={m} value={m}>
                      {m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={accountFilter} onValueChange={setAccountFilter}>
                <SelectTrigger className="sm:w-48" aria-label="Account">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All accounts</SelectItem>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {accountLabel(a)}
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
              <BankSortControl control={sortControl} />
            </FilterBar>
          }
          footer={
            rows.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Total of {rows.length} voucher{rows.length === 1 ? '' : 's'} shown
                  {departmentTotal !== null && ` · ${departments.find((d) => d.id === departmentFilter)?.name ?? 'This department'} ${formatInr(departmentTotal)}`}
                </span>
                <span className="font-semibold tabular-nums text-foreground">{formatInr(shownTotal)}</span>
              </div>
            ) : undefined
          }
        >
          {/* The list scrolls itself, so its sideways scrollbar and its heading stay in view. */}
          <div className="p-3 sm:p-0">
            <DataList
              rows={rows}
              columns={columns}
              frameless
              dense
              tableClassName={PINNED_LIST}
              rowClassName={() => PINNED_LIST_ROW}
              maxHeightClassName="sm:max-h-[42rem]"
              empty={
                <p className="py-12 text-center text-sm text-muted-foreground">
                  {vouchers.length === 0 ? 'No payment vouchers yet — they appear here once issued from New Payment.' : 'No vouchers match the filters.'}
                </p>
              }
            />
          </div>
        </TableCard>
      </div>

      <VoucherViewDialog
        voucher={viewing}
        account={accountLabel(viewing ? accountById.get(viewing.accountId) : undefined)}
        today={today}
        departments={departmentNames}
        reissuedAs={viewingState.reissuedAs}
        canReissue={canAdd && viewingState.can}
        canEnterUtrs={canAdd}
        onOpenVoucher={(id) => {
          if (vouchers.some((v) => v.id === id)) setViewingId(id);
          else toast({ title: 'Voucher not found', description: 'That voucher is not in the register any more.', variant: 'destructive' });
        }}
        onEnterUtrs={(v) => {
          setViewingId(null);
          setEnteringUtrs(v);
        }}
        onClose={() => setViewingId(null)}
      />

      {enteringUtrs && (
        <VoucherUtrDialog
          key={enteringUtrs.id}
          voucher={enteringUtrs}
          onClose={() => setEnteringUtrs(null)}
          onSaved={() => {
            setEnteringUtrs(null);
            void load(true);
          }}
        />
      )}

      {clearingSeveral && canAdd && (
        <ClearVouchersDialog
          vouchers={clearable}
          accounts={accounts.map((a) => ({ id: a.id, name: accountLabel(a) }))}
          account={accountFilter}
          today={today}
          by={user}
          onCleared={logCleared}
          onClose={(changed) => {
            setClearingSeveral(false);
            if (changed) void load(true);
          }}
        />
      )}

      {/* Clear */}
      <Dialog open={!!clearing} onOpenChange={(open) => { if (!open && !busy) setClearing(null); }}>
        <DialogContent size="md" className="hr-mobile-dialog gap-4">
          <DialogHeader className="hr-dialog-header pr-8">
            <DialogTitle>Mark {clearing?.voucherNo} cleared</DialogTitle>
            <DialogDescription>
              {clearing ? `${[clearing.mode, clearing.instrumentNo].filter(Boolean).join(' ')} for ${formatInr(clearing.total)}, dated ${formatDay(clearing.instrumentDate)}.` : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="hr-dialog-body space-y-1.5">
            <Label htmlFor="clear-date">Cleared on (per bank statement)</Label>
            <Input id="clear-date" type="date" value={clearDate} min={clearing?.instrumentDate} max={today} onChange={(e) => setClearDate(e.target.value)} />
            <p className="text-xs text-muted-foreground">The balance already moved on the voucher’s own date; clearing records that the bank has paid it.</p>
            {clearing && displayStatus(clearing, today) === 'Stale' && (
              <p className="text-xs text-amber-700">
                This {instrumentNoun(clearing.mode)} is more than {CHEQUE_VALIDITY_MONTHS} months past its date. Mark it cleared only if the bank statement shows it was paid.
              </p>
            )}
          </div>
          <DialogFooter className="hr-dialog-footer gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setClearing(null)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => void handleClear()} disabled={busy || !clearDate}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
              Mark Cleared
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cancel / bounce */}
      <Dialog open={!!closing} onOpenChange={(open) => { if (!open && !busy) setClosing(null); }}>
        <DialogContent size="md" className="hr-mobile-dialog gap-4">
          <DialogHeader className="hr-dialog-header pr-8">
            <DialogTitle>{closing?.action === 'Cancelled' ? 'Cancel' : 'Record bounce of'} {closing?.voucher.voucherNo}?</DialogTitle>
            <DialogDescription>{closing ? closingNote(closing) : ''}</DialogDescription>
          </DialogHeader>
          <div className="hr-dialog-body space-y-1.5">
            <Label htmlFor="close-reason">Reason</Label>
            <Textarea
              id="close-reason"
              rows={3}
              placeholder={closing?.action === 'Bounced' ? 'e.g. Returned — insufficient funds / signature mismatch' : 'e.g. Cheque torn, wrong payee'}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <DialogFooter className="hr-dialog-footer gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setClosing(null)} disabled={busy}>
              Keep voucher
            </Button>
            <Button className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => void handleClose()} disabled={busy}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Ban className="mr-2 h-4 w-4" />}
              {closing?.action === 'Cancelled' ? 'Cancel Voucher' : 'Record Bounce'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
