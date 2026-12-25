'use client';
export const dynamic = 'force-dynamic';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle, ArrowDown, ArrowLeft, BookOpenCheck, Check, CheckCircle2, FileText, History, Inbox, Info, Link2, ListPlus, Loader2, Mail, Plus, Printer, RotateCcw, Save,
  Search, Send, Stamp, Trash2, X,
} from 'lucide-react';
import { collection, doc, getDoc, getDocFromServer, getDocs, query, runTransaction, Timestamp, where, type DocumentReference } from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes, type StorageReference } from 'firebase/storage';
import { differenceInCalendarDays, format } from 'date-fns';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { BANK_PAGE, BankAccessDenied, BankPageSkeleton, accountLabel } from '@/components/bank-balance/page-kit';
import { FileCell, fileSize } from '@/components/bank-balance/entry-grid';
import { AccountPicker, LoadFailed, Tile, tileColours } from '@/components/bank-balance/account-picker';
import { DirectPayeeFields, PayToText } from '@/components/bank-balance/payee-details';
import { InfoTip } from '@/components/shared/info-tip';
import heroStyles from '@/components/bank-balance/dashboard-designs/aurora.module.css';
import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/hooks/use-toast';
import { useActivityLogger } from '@/hooks/useActivityLogger';
import { useAuthorization } from '@/hooks/useAuthorization';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { db } from '@/lib/firebase';
import { storage } from '@/lib/firebase-storage';
import { getApplicableCcLimit } from '@/lib/bank-balance-limit';
import { balanceAt, buildLedger, compactInr, formatDay, formatInr, isCashCredit, lowestAvailableFrom, parseDay, spendableFrom } from '@/lib/bank-balance-ledger';
import { rupeesInWords } from '@/lib/bank-balance-transfer';
import {
  applyPayments,
  financialYear,
  instrumentKey,
  instrumentKeyForms,
  lineAmount,
  modeConfig,
  nextVoucherNo,
  paymentModes,
  requisitionBalance,
  sameInstrument,
  voucherTotal as totalOf,
  type BankPaymentVoucher,
  type PaymentModeConfig,
  type RequisitionPaymentRef,
  type VoucherLine,
} from '@/lib/bank-payments';
import {
  directIdentity,
  directRowProblem,
  lineIdentity,
  payeeChanged,
  reissueLines,
  reissueState,
  voucherNotices,
  type IdentityNames,
  type NoticeRequisition,
} from '@/lib/bank-voucher';
import { EMPTY_BANK, bankErrors, hasBank, storedBankOf, type ExpenseBankDetails } from '@/lib/expenses-bank';
import { sendPaymentNotices } from '@/lib/payment-notices';
import { lookupRequisitions, type RequisitionLookupMatch } from '@/lib/requisition-lookup';
import { voucherHref } from '@/lib/requisition-progress';
import { commitOnce } from '@/lib/submit-once';
import type { BankAccount, BankExpense, DailyRequisitionEntry, WorkflowStep } from '@/lib/types';
import { isHeld } from '@/lib/daily-requisition-flow';
import { useEntryControls } from '@/components/bank-balance/controls/use-entry-controls';
import { useBBFieldControl } from '@/components/bank-balance/controls/use-field-control';
import { cn } from '@/lib/utils';

type MandatoryField = 'paymentRequestRefNo' | 'utrNumber' | 'paymentMethod' | 'paymentRefNo' | 'approvalCopy' | 'bankTransferCopy';
type MandatoryFields = Record<MandatoryField, boolean>;


/** A requisition that can still be paid (status Received for Payment or Partially Paid). */
type Payable = DailyRequisitionEntry & { projectName: string; departmentName: string; balance: number; dateText: string };

type Line = {
  id: string;
  requisitionId?: string;
  /** The requisition's Reception No. — or, on a manual row, whatever reference was typed. */
  ref: string;
  partyName: string;
  /** Picked on a row without a requisition. A linked row's come from its requisition when it is issued. */
  departmentId?: string;
  projectId?: string;
  /** The account to pay into, typed on a row without a requisition. */
  payTo: ExpenseBankDetails;
  payToOpen?: boolean;
  description: string;
  amount: string;
  utr: string;
  approvalCopy: File | null;
  /** The approval already on the voucher this one replaces. */
  approvalUrl?: string;
  /** Shown under the reference cell after a lookup that found nothing payable. */
  refNote?: string;
  /** The number is a real requisition's, so this row cannot be paid without it. */
  refProblem?: boolean;
};

const DIRECT_OFF = 'No requisition waiting for payment has this number. Payments without a requisition are switched off in Settings › Field Control › Payment options.';

/** Stops an issue with something to read: nothing has been saved. */
class IssueStopped extends Error {
  constructor(title: string, message: string) {
    super(message);
    this.title = title;
  }
  title: string;
}
/** Another voucher was issued between the funds being read and this one being saved. */
class VoucherIssuedMeanwhile extends Error {}

const makeId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const todayKey = () => format(new Date(), 'yyyy-MM-dd');
const newLine = (): Line => ({ id: makeId(), ref: '', partyName: '', payTo: EMPTY_BANK, description: '', amount: '', utr: '', approvalCopy: null });
/** The amount as it is saved: whole paise. */
const amountOf = (line: Line) => {
  const value = Number(line.amount);
  return Number.isFinite(value) ? lineAmount(value) : 0;
};
const norm = (value: string | undefined) => (value || '').trim().toLowerCase();
const hasContent = (line: Line) =>
  Boolean(line.ref || line.partyName || line.description || line.amount || line.utr || line.approvalCopy || line.departmentId || line.projectId || hasBank(line.payTo));

const reqDateText = (value: DailyRequisitionEntry['date']) => {
  if (!value) return '—';
  if (typeof value === 'string') return formatDay(value.slice(0, 10));
  try {
    return formatDay(value.toDate());
  } catch {
    return '—';
  }
};

/** A voucher row paying what is still due on a requisition. */
const lineFromPayable = (payable: Payable, id = makeId()): Line => ({
  id,
  requisitionId: payable.id,
  ref: payable.receptionNo,
  partyName: payable.partyName || '',
  payTo: EMPTY_BANK,
  description: payable.description || '',
  amount: String(payable.balance),
  utr: '',
  approvalCopy: null,
});

/** What can be spent on `day` from the account's running figure: the balance, or for Cash Credit the limit in force that day less what is drawn. */
const spendable = (account: BankAccount) => (day: Date, figure: number) =>
  isCashCredit(account) ? getApplicableCcLimit(account, day) - figure : figure;

/** The printable voucher, opened from the success panel. */
const voucherPrintHref = (voucherId: string) => `/bank-balance/cheques/${encodeURIComponent(voucherId)}/print`;
/** The covering letter to the bank, listing every payee and account. */
const voucherLetterHref = (voucherId: string) => `/bank-balance/cheques/${encodeURIComponent(voucherId)}/print/letter`;

/** How many days a requisition has been waiting, or null when its date cannot be read. */
const waitingDays = (value: DailyRequisitionEntry['date']): number | null => {
  if (!value) return null;
  let day: Date | null = null;
  if (typeof value === 'string') day = parseDay(value.slice(0, 10));
  else {
    try {
      day = value.toDate();
    } catch {
      day = null;
    }
  }
  return day ? Math.max(0, differenceInCalendarDays(new Date(), day)) : null;
};

/** The line under each payment method on its card; a method added in Settings gets its kind's. */
const MODE_NOTE: Record<string, string> = {
  Cheque: 'Can be post-dated',
  'e-Cheque': 'From net banking, can be post-dated',
  RTGS: '₹2 lakh and above, same day',
  NEFT: 'Any amount, in batches',
  IMPS: 'Instant, up to ₹5 lakh',
  'Fund Transfer': 'Within the same bank',
  'Demand Draft': 'Drawn by the bank',
};
const KIND_NOTE: Record<PaymentModeConfig['kind'], string> = { cheque: 'Cheque', transfer: 'Bank transfer', draft: 'Bank draft' };

/** A voucher put aside in this browser. Attachments are not kept — a file cannot be stored there. */
interface PaymentDraft {
  mode: string;
  accountId: string;
  instrumentNo: string;
  instrumentDate: string;
  remarks: string;
  lines: Line[];
  savedAt: string;
}
const PAYMENT_DRAFT_KEY = 'bankBalance.paymentDraft';
const readPaymentDraft = (): PaymentDraft | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PAYMENT_DRAFT_KEY);
    if (!raw) return null;
    const draft = JSON.parse(raw) as PaymentDraft;
    return draft && Array.isArray(draft.lines) && typeof draft.savedAt === 'string' && !Number.isNaN(Date.parse(draft.savedAt)) ? draft : null;
  } catch {
    return null;
  }
};
const writePaymentDraft = (draft: PaymentDraft | null) => {
  try {
    if (draft) window.localStorage.setItem(PAYMENT_DRAFT_KEY, JSON.stringify(draft));
    else window.localStorage.removeItem(PAYMENT_DRAFT_KEY);
  } catch {
    // Storage blocked (a private window, say): the draft is simply not kept.
  }
};

/** The note shown when some requisitions sent by "Pay via voucher" could not go on the voucher. */
const skippedNote = (skipped: number, asked: number) =>
  `${skipped} of ${asked} requisition${asked === 1 ? '' : 's'} sent to this voucher ${skipped === 1 ? 'is' : 'are'} not waiting for payment ` +
  `(already paid, cancelled or not yet processed for payment) and ${skipped === 1 ? 'was' : 'were'} left off.`;

/**
 * Every line of one voucher paying the same requisition, applied in line order to ONE running copy — so the
 * second line is checked against what the first leaves due and the requisition gets a single update. Throws,
 * naming the rows, if together they pay more than is due.
 */
function foldPayments(req: DailyRequisitionEntry, receptionNo: string, rows: number[], refs: RequisitionPaymentRef[]) {
  try {
    return applyPayments(req, refs);
  } catch (error) {
    throw new Error(`Row${rows.length === 1 ? '' : 's'} ${rows.join(', ')} (${receptionNo}): ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** The voucher just issued, for the success panel. */
interface IssuedVoucher {
  id: string;
  voucherNo: string;
  total: number;
  payees: number;
  mode: string;
  instrumentNo: string;
  instrumentDate: string;
  postDated: boolean;
}

/**
 * New Payment — a payment VOUCHER: one instrument (cheque, e-cheque, RTGS/NEFT batch, DD) drawn on
 * one bank account, paying one or many payees. Payees are picked from the Daily Requisitions
 * waiting for payment (or found by typing a Reception No.); each line may pay all or part of what
 * is still due. A cheque may be post-dated: it enters the balance from the date written on it.
 *
 * Saving writes the voucher, one bankExpenses Debit per line (dated on the instrument date), the
 * requisitions' paid amounts and — for a cheque, e-cheque or DD — a reservation of the instrument
 * number (bankInstrumentNos) in ONE transaction, re-reading each requisition first so two people
 * cannot pay the same balance twice. See src/lib/bank-payments.ts.
 *
 * Each line's department, project, payee and account to pay into are taken from the requisition as
 * that transaction reads it, not from the list on screen. A line typed without a requisition is
 * first looked up in Daily Requisition (src/lib/requisition-lookup.ts): a number that is a real
 * requisition's is never paid directly, and if it cannot be looked up nothing is issued.
 *
 * Daily Requisition's "Pay via voucher" opens this page with ?requisitions=<id,id,…>; those
 * requisitions start on the voucher for what is still due. The Cheque Register's "Issue again"
 * opens it with ?reissue=<voucher id>, for a voucher that was cancelled or bounced.
 */
function NewPaymentForm() {
  const { toast } = useToast();
  const { user } = useAuth();
  const { can, isLoading: authLoading } = useAuthorization();
  const canAdd = !authLoading && can('Add', 'Bank Balance.Expenses');
  const { log } = useActivityLogger(ACTIVITY_MODULES.BANK_BALANCE);
  const searchParams = useSearchParams();
  const requestedIds = searchParams.get('requisitions') ?? '';
  const reissueId = searchParams.get('reissue') ?? '';

  // Voucher header.
  const [mode, setMode] = useState('Cheque');
  const [accountId, setAccountId] = useState('');
  const [instrumentNo, setInstrumentNo] = useState('');
  const [instrumentDate, setInstrumentDate] = useState(todayKey());
  const [remarks, setRemarks] = useState('');
  const [transferCopy, setTransferCopy] = useState<File | null>(null);
  const [lines, setLines] = useState<Line[]>(() => [newLine()]);
  const [showErrors, setShowErrors] = useState(false);

  // Loaded data.
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [transactions, setTransactions] = useState<BankExpense[]>([]);
  const [vouchers, setVouchers] = useState<BankPaymentVoucher[]>([]);
  const [payables, setPayables] = useState<Payable[]>([]);
  /** Department and project names by id. Departments stay empty for someone who may not read them. */
  const [names, setNames] = useState<{ departments: Map<string, string>; projects: Map<string, string> }>({ departments: new Map(), projects: new Map() });
  const [loadFailed, setLoadFailed] = useState(false);
  /** The cancelled or bounced voucher this one replaces. */
  const [reissueOf, setReissueOf] = useState<{ id: string; voucherNo: string } | null>(null);
  /**
   * This voucher's id, fixed until it is issued: trying again after a save whose answer was lost
   * finds the voucher already there instead of writing a second one.
   */
  const voucherIdRef = useRef('');
  /*
   * Field Control: each field's label, whether it is shown and whether it is required. Payment
   * Entry's old mandatory switches are its defaults until Field Control is saved, so `mandatory`
   * reads exactly as it did. A hidden field is never required.
   */
  const fc = useBBFieldControl('payment');
  const need = (key: string) => fc.field(key).visible && fc.field(key).required;
  const mandatory: MandatoryFields = {
    paymentRequestRefNo: need('ref'),
    utrNumber: need('utr'),
    paymentMethod: false,
    paymentRefNo: need('instrumentNo'),
    approvalCopy: need('approvalCopy'),
    bankTransferCopy: need('transferCopy'),
  };
  // Date Control's window and Month Closure's calendar for this account — the same for everyone.
  const controls = useEntryControls('payment', (id) => accountLabel(accounts.find((a) => a.id === id)));
  /** Field Control › Payment options: may a row be paid against a typed reference with no requisition behind it? */
  const [allowDirect, setAllowDirect] = useState(true);
  const [customMethods, setCustomMethods] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  /** The first load has finished; later reloads (after a save) refresh in place instead of blanking the form. */
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [lastIssued, setLastIssued] = useState<IssuedVoucher | null>(null);
  const issuedRef = useRef<HTMLDivElement>(null);

  // Requisitions sent by "Pay via voucher": which ?requisitions= value has been applied, and what was left off.
  const preloadedFor = useRef<string | null>(null);
  const reissuedFor = useRef<string | null>(null);
  /**
   * Daily Requisition's workflow, for its Verification steps: a requisition one of them holds before
   * payment is not payable until it is verified (src/lib/daily-requisition-flow.ts).
   */
  const requisitionStepsRef = useRef<WorkflowStep[]>([]);
  const [preloadNote, setPreloadNote] = useState('');

  // Requisition picker.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerProject, setPickerProject] = useState('all');
  const [pickerDepartment, setPickerDepartment] = useState('all');
  const [picked, setPicked] = useState<Set<string>>(new Set());

  // A row with no requisition behind it has been asked for, so the table shows though it is empty.
  const [manualOpen, setManualOpen] = useState(false);
  // The Reception No. typed in the quick-add box under the payees.
  const [quickRef, setQuickRef] = useState('');
  // A voucher put aside earlier in this browser, offered back once.
  const [draft, setDraft] = useState<PaymentDraft | null>(readPaymentDraft);
  // The number the next voucher should get; the final one is taken inside the save's transaction.
  const [nextNo, setNextNo] = useState<string | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const [accountSnap, txnSnap, voucherSnap, reqSnap, projectSnap, settingsSnap, methodSnap, requisitionWorkflowSnap, departmentSnap] = await Promise.all([
        getDocs(collection(db, 'bankAccounts')),
        getDocs(collection(db, 'bankExpenses')),
        getDocs(collection(db, 'bankPayments')),
        getDocs(query(collection(db, 'dailyRequisitions'), where('status', 'in', ['Received for Payment', 'Partially Paid']))),
        getDocs(collection(db, 'projects')),
        getDoc(doc(db, 'bankBalanceSettings', 'paymentEntry')),
        getDocs(collection(db, 'paymentMethods')),
        // Without it nothing counts as held, as before Verification steps existed.
        getDoc(doc(db, 'workflows', 'daily-requisition-workflow')).catch(() => null),
        // Names only: without them the payment keeps the department's id and shows its name later.
        getDocs(collection(db, 'departments')).catch(() => null),
      ]);
      const requisitionSteps = requisitionWorkflowSnap?.exists() ? requisitionWorkflowSnap.data().steps : [];
      requisitionStepsRef.current = Array.isArray(requisitionSteps) ? (requisitionSteps as WorkflowStep[]) : [];
      const projectNames = new Map(projectSnap.docs.map((d) => [d.id, String(d.data().projectName ?? '')]));
      const departmentNames = new Map((departmentSnap?.docs ?? []).map((d) => [d.id, String(d.data().name ?? '')]));
      const payable: Payable[] = reqSnap.docs
        .map((d) => {
          const entry = { id: d.id, ...d.data() } as DailyRequisitionEntry;
          return {
            ...entry,
            projectName: projectNames.get(entry.projectId) || '—',
            departmentName: departmentNames.get(entry.departmentId) || '',
            balance: requisitionBalance(entry),
            dateText: reqDateText(entry.date),
          };
        })
        .filter((entry) => entry.balance > 0 && !isHeld(requisitionStepsRef.current, entry))
        .sort((a, b) => (a.receptionNo || '').localeCompare(b.receptionNo || ''));
      const loadedAccounts = accountSnap.docs.map((d) => ({ id: d.id, ...d.data() } as BankAccount)).sort((a, b) => accountLabel(a).localeCompare(accountLabel(b)));
      const loadedVouchers = voucherSnap.docs.map((d) => ({ id: d.id, ...d.data() } as BankPaymentVoucher));
      setAccounts(loadedAccounts);
      setTransactions(txnSnap.docs.map((d) => ({ id: d.id, ...d.data() } as BankExpense)));
      setVouchers(loadedVouchers);
      setNames({ departments: departmentNames, projects: projectNames });
      setPayables(payable);
      // Absent means allowed, so nothing changes for a site that has never opened the setting.
      setAllowDirect(settingsSnap.exists() ? settingsSnap.data().allowDirectPayments !== false : true);
      setCustomMethods(methodSnap.docs.map((d) => String(d.data().name ?? '')));
      setHasLoaded(true);
      setLoadFailed(false);

      // "Issue again" on a cancelled or bounced voucher (?reissue=<id>): its payees come back, each
      // requisition for no more than is still due. Once, like the requisitions below.
      if (reissueId && reissuedFor.current !== reissueId) {
        reissuedFor.current = reissueId;
        const old = loadedVouchers.find((v) => v.id === reissueId);
        const state = old ? reissueState(old, loadedVouchers) : null;
        if (!old || !state?.can) {
          setPreloadNote(
            !old
              ? 'The voucher to issue again was not found.'
              : state?.reissuedAs
                ? `Voucher ${old.voucherNo} was already issued again as ${state.reissuedAs.voucherNo}.`
                : `Voucher ${old.voucherNo} is ${old.status.toLowerCase()}. Only a cancelled or bounced voucher can be issued again.`,
          );
        } else {
          const byId = new Map(payable.map((p) => [p.id, p]));
          const again = reissueLines(old, byId);
          const back = again.lines.map(({ requisitionId, line, amount }): Line => {
            const base = requisitionId ? lineFromPayable(byId.get(requisitionId)!) : newLine();
            return {
              ...base,
              ...(requisitionId
                ? {}
                : {
                    ref: line.receptionNo ?? '',
                    partyName: line.partyName,
                    ...(line.departmentId ? { departmentId: line.departmentId } : {}),
                    ...(line.projectId ? { projectId: line.projectId } : {}),
                    payTo: { ...EMPTY_BANK, ...line.payTo },
                  }),
              description: line.description,
              amount: String(amount),
              ...(line.approvalCopyUrl ? { approvalUrl: line.approvalCopyUrl } : {}),
            };
          });
          setMode(old.mode);
          if (loadedAccounts.some((a) => a.id === old.accountId && a.status === 'Active')) setAccountId(old.accountId);
          setRemarks(old.remarks ?? '');
          if (back.length) setLines(back);
          if (back.some((line) => !line.requisitionId)) setManualOpen(true);
          setReissueOf({ id: old.id, voucherNo: old.voucherNo });
          setPreloadNote(again.leftOff.length ? `Left off, as no longer waiting for payment: ${again.leftOff.join(', ')}.` : '');
        }
      }

      // Requisitions sent by "Pay via voucher" (?requisitions=<id,id,…>) go on the voucher for what is still due —
      // once, not again each time the data reloads (after a save, say). Ids not waiting for payment are left off.
      if (requestedIds && preloadedFor.current !== requestedIds) {
        preloadedFor.current = requestedIds;
        const ids = [...new Set(requestedIds.split(',').map((id) => id.trim()).filter(Boolean))];
        const byId = new Map(payable.map((p) => [p.id, p]));
        const found = ids.flatMap((id) => {
          const match = byId.get(id);
          return match ? [match] : [];
        });
        if (found.length) {
          setLines((prev) => {
            const onVoucher = new Set(prev.map((line) => line.requisitionId));
            const add = found.filter((p) => !onVoucher.has(p.id));
            return add.length ? [...prev.filter(hasContent), ...add.map((p) => lineFromPayable(p))] : prev;
          });
        }
        const skipped = ids.length - found.length;
        setPreloadNote(skipped > 0 ? skippedNote(skipped, ids.length) : '');
      }
    } catch (error) {
      console.error('Error loading payment data:', error);
      setLoadFailed(true);
      toast({ title: 'Error', description: 'Failed to load accounts, requisitions and payment settings.', variant: 'destructive' });
    } finally {
      setIsLoading(false);
    }
  }, [toast, requestedIds, reissueId]);

  useEffect(() => {
    if (authLoading) return;
    if (!canAdd) {
      setIsLoading(false);
      return;
    }
    void load();
  }, [authLoading, canAdd, load]);

  // Leaving with typed-in lines loses them; ask first.
  const isDirty = lines.some(hasContent) || Boolean(instrumentNo);
  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isDirty]);

  const modes = useMemo(() => paymentModes(customMethods), [customMethods]);
  const cfg = modeConfig(mode, modes);
  const today = todayKey();
  const activeAccounts = useMemo(() => accounts.filter((a) => a.status === 'Active'), [accounts]);
  const account = accounts.find((a) => a.id === accountId);
  const payableById = useMemo(() => new Map(payables.map((p) => [p.id, p])), [payables]);
  const postDated = cfg.allowsFutureDate && instrumentDate > today;

  // If the mode changes to one that cannot be dated ahead, bring a future date back to today.
  useEffect(() => {
    if (!cfg.allowsFutureDate && instrumentDate > today) setInstrumentDate(today);
  }, [cfg.allowsFutureDate, instrumentDate, today]);

  const instrumentDay = useMemo(() => parseDay(instrumentDate), [instrumentDate]);
  const modeDateLabel = cfg.kind === 'cheque' ? 'Cheque date' : cfg.kind === 'draft' ? 'DD date' : 'Transfer date';
  const dateLabel = fc.label('instrumentDate', modeDateLabel);
  const instrumentLabel = fc.label('instrumentNo', cfg.instrumentLabel);
  // A cheque or DD number is always asked for; for a transfer the reference can be hidden.
  const showInstrumentNo = cfg.instrumentRequired || fc.field('instrumentNo').visible;
  const showRemarks = fc.field('remarks').visible;
  const showTransferCopy = fc.field('transferCopy').visible;
  const showUtr = cfg.utrPerLine && fc.field('utr').visible;
  const showApproval = fc.field('approvalCopy').visible;
  const transferCopyLabel = fc.label('transferCopy', cfg.kind === 'transfer' ? 'Bank advice / upload file' : 'Cheque / covering letter copy');
  // The window: back-dating, and how far ahead a cheque or DD (or anything else) may be dated.
  const dateWindow = controls.windowFor([accountId], { postDated: cfg.allowsFutureDate });
  const dateCheck = instrumentDate && !controls.loading
    ? controls.check(instrumentDate, [accountId], { postDated: cfg.allowsFutureDate, label: dateLabel })
    : null;

  // An entry dated before the account's opening date is already inside its opening figure, so the ledger
  // ignores it: a payment dated then would never count toward the balance.
  const accountStart = account ? parseDay(account.openingDate) : null;
  const beforeOpening = Boolean(accountStart && instrumentDay && instrumentDay < accountStart);
  const openingNote =
    beforeOpening && account
      ? `${dateLabel} ${formatDay(instrumentDate)} is before the account's opening date ${formatDay(account.openingDate)}; the payment would not count toward its balance.`
      : '';

  // Funds from the instrument date on — everything already dated up to then, post-dated cheques included. The
  // voucher must fit under the LOWEST point from that date onward: cheques already booked for later dates draw
  // on the same money, and one of them would bounce if this voucher took it.
  const funds = useMemo(() => {
    if (!account || !instrumentDay || beforeOpening) return null;
    const ledger = buildLedger(account, transactions);
    const availableOn = spendable(account);
    const onDate = availableOn(instrumentDay, balanceAt(ledger, instrumentDay));
    const lowest = lowestAvailableFrom(ledger, instrumentDay, availableOn);
    return { onDate, lowest: lowest.amount, lowestDay: lowest.day, lowestAhead: lowest.day > instrumentDay && lowest.amount < onDate };
  }, [account, transactions, instrumentDay, beforeOpening]);
  const fundsLabel = account && isCashCredit(account) ? 'Available limit' : 'Available balance';

  // The sum of the lines as they are saved, so the voucher and its payments always agree.
  const total = totalOf(lines.map(amountOf));
  const remaining = funds ? funds.lowest - total : null;
  const overBy = remaining !== null && remaining < -0.004 ? -remaining : 0;

  const duplicateInstrument =
    instrumentNo.trim() && cfg.kind !== 'transfer'
      ? vouchers.find((v) => v.status !== 'Cancelled' && sameInstrument({ accountId, mode, instrumentNo }, { accountId: v.accountId, mode: v.mode, instrumentNo: v.instrumentNo || '' }))
      : undefined;

  /** Why a line cannot be saved yet, per column. */
  const lineErrors = (line: Line) => {
    const payable = line.requisitionId ? payableById.get(line.requisitionId) : undefined;
    const amount = amountOf(line);
    const direct = !line.requisitionId;
    return {
      // With direct payments off, a reference alone is not enough — the row must settle a requisition.
      ref: (mandatory.paymentRequestRefNo && !line.ref.trim()) || (!allowDirect && direct) || (direct && Boolean(line.refProblem)),
      party: !(payable?.partyName ?? line.partyName).trim(),
      department: direct && need('departmentId') && !line.departmentId,
      project: direct && need('projectId') && !line.projectId,
      payTo: direct && fc.field('payTo').visible && (hasBank(line.payTo) ? Object.keys(bankErrors(line.payTo)).length > 0 : need('payTo')),
      description: !line.description.trim(),
      amount: !(amount > 0) || (payable ? amount > payable.balance + 0.01 : false),
      utr: cfg.utrPerLine && mandatory.utrNumber && !line.utr.trim(),
      approval: mandatory.approvalCopy && !line.approvalCopy && !line.approvalUrl,
    };
  };
  const incomplete = lines.filter((line) => Object.values(lineErrors(line)).some(Boolean));
  const headerErrors = {
    account: !accountId,
    instrumentNo: (cfg.instrumentRequired || mandatory.paymentRefNo) && !instrumentNo.trim(),
    instrumentDate: !instrumentDay || (!cfg.allowsFutureDate && instrumentDate > today),
    transferCopy: mandatory.bankTransferCopy && !transferCopy,
    remarks: need('remarks') && !remarks.trim(),
  };

  const update = (id: string, patch: Partial<Line>) => setLines((prev) => prev.map((line) => (line.id === id ? { ...line, ...patch } : line)));
  const removeLine = (id: string) =>
    setLines((prev) => {
      const rest = prev.filter((line) => line.id !== id);
      return rest.length ? rest : [newLine()];
    });

  const linkedIds = new Set(lines.map((line) => line.requisitionId).filter(Boolean) as string[]);

  /** Marks the rows whose numbers turned out to be real requisitions. Rows changed meanwhile are left alone. */
  const markRefs = (asked: Line[], found: Map<string, RequisitionLookupMatch[]>) => {
    const problems = new Map<string, string>();
    for (const line of asked) {
      const problem = directRowProblem(line.ref, found.get(line.ref) ?? []);
      if (problem) problems.set(line.id, problem);
    }
    setLines((prev) =>
      prev.map((line) => {
        const was = asked.find((entry) => entry.id === line.id);
        if (!was || line.requisitionId || line.ref !== was.ref) return line;
        const problem = problems.get(line.id);
        return { ...line, refProblem: Boolean(problem), refNote: problem ?? (allowDirect ? 'No requisition has this number. This row is paid directly.' : DIRECT_OFF) };
      }),
    );
    return problems;
  };

  /**
   * A number no waiting requisition carries may still be a real one: at verification, say, or paid
   * already. Asked as the row is typed, and again on issue, where the answer decides.
   */
  const askAbout = async (line: Line) => {
    update(line.id, { refNote: 'Checking Daily Requisition…', refProblem: false });
    try {
      markRefs([line], await lookupRequisitions([line.ref]));
    } catch (error) {
      console.warn('Could not check a reference in Daily Requisition:', error);
      setLines((prev) =>
        prev.map((l) => (l.id === line.id && l.ref === line.ref && !l.requisitionId ? { ...l, refNote: 'Daily Requisition could not be checked for this number. It is checked again on issue.' } : l)),
      );
    }
  };

  /** Typing a Reception No. and leaving the cell (or Enter) links that requisition and fills the row. */
  const lookup = (line: Line) => {
    const code = norm(line.ref);
    if (!code || line.requisitionId) return;
    const match = payables.find((p) => norm(p.receptionNo) === code || (p.depNo && norm(p.depNo) === code));
    if (!match) {
      // Leaving the cell again without changing it has already been answered.
      if (line.refNote) return;
      void askAbout(line);
      return;
    }
    if (linkedIds.has(match.id)) {
      update(line.id, { refNote: `${match.receptionNo} is already on another row.` });
      return;
    }
    setLines((prev) => prev.map((l) => (l.id === line.id ? { ...lineFromPayable(match, line.id), utr: l.utr, approvalCopy: l.approvalCopy } : l)));
  };

  const unlink = (line: Line) => update(line.id, { requisitionId: undefined, refNote: undefined, refProblem: false });

  const addPicked = () => {
    const chosen = payables.filter((p) => picked.has(p.id) && !linkedIds.has(p.id));
    setLines((prev) => {
      const kept = prev.filter(hasContent);
      return [...kept, ...chosen.map((p) => lineFromPayable(p))];
    });
    setPicked(new Set());
    setPickerOpen(false);
  };

  const tooLarge = (file: File) => toast({ title: 'File too large', description: `${file.name} is ${fileSize(file.size)}; the limit is 10 MB.`, variant: 'destructive' });

  const handleSave = async () => {
    if (!canAdd) {
      toast({ title: 'Not allowed', description: 'You do not have permission to add payments.', variant: 'destructive' });
      return;
    }
    setShowErrors(true);
    if (Object.values(headerErrors).some(Boolean) || incomplete.length || !account || !instrumentDay) {
      toast({
        title: 'Check the voucher',
        description: incomplete.length
          ? `${incomplete.length} row${incomplete.length === 1 ? ' is' : 's are'} incomplete — see the cells marked in red.`
          : 'Fill in the bank account, instrument details and dates marked in red.',
        variant: 'destructive',
      });
      return;
    }
    if (beforeOpening) {
      toast({ title: 'Date before the account opened', description: openingNote, variant: 'destructive' });
      return;
    }
    // Date Control's window and the closed months, checked at the moment of saving. No role lifts
    // either: the window is widened, or the month reopened, in Settings.
    const allowed = controls.check(instrumentDate, [accountId], { postDated: cfg.allowsFutureDate, label: dateLabel });
    if (!allowed.ok) {
      toast({ title: 'Date not allowed', description: allowed.reason, variant: 'destructive' });
      return;
    }
    if (funds && total > funds.lowest + 0.004) {
      toast({
        title: 'Insufficient funds',
        description: funds.lowestAhead
          ? `The voucher totals ${formatInr(total)}. ${accountLabel(account)} has ${formatInr(funds.onDate)} on ${formatDay(instrumentDate)}, but payments already booked for later dates (post-dated cheques) bring that down to ${formatInr(funds.lowest)} on ${formatDay(funds.lowestDay)} — paying more now would leave too little for them.`
          : `The voucher totals ${formatInr(total)}; ${accountLabel(account)} has ${formatInr(funds.onDate)} available on ${formatDay(instrumentDate)}.`,
        variant: 'destructive',
      });
      return;
    }

    const day = instrumentDay;
    // "Today" as of this click, not as of the last render: the page may have been open since yesterday, and the
    // voucher number restarts each financial year.
    const issueDay = todayKey();
    const instrument = instrumentNo.trim();
    const reservationKey = instrumentKey(accountId, mode, instrument);
    // Cheque 451 may have been reserved as 000451, or the other way round: every form has to be free.
    const reservationKeys = instrumentKeyForms(accountId, mode, instrument);
    const voucherTotal = total;
    const payees = lines.length;
    const fieldShown = { department: fc.field('departmentId').visible, project: fc.field('projectId').visible, payTo: fc.field('payTo').visible };
    const nameOf: IdentityNames = { department: (id) => names.departments.get(id), project: (id) => names.projects.get(id) };
    const reqIds = [...new Set(lines.flatMap((line) => (line.requisitionId ? [line.requisitionId] : [])))];

    setIsSaving(true);
    setLastIssued(null);
    // Every file uploaded for this voucher, so a save that fails can take them back out of Storage.
    const uploaded: StorageReference[] = [];
    let issued: IssuedVoucher | null = null;
    let earlierAttempt = false;
    // What each requisition became, for the notices to those who asked for the payments.
    let paidReqs: NoticeRequisition[] = [];
    let issuedNo = '';
    const retrying = voucherIdRef.current !== '';
    if (!voucherIdRef.current) voucherIdRef.current = doc(collection(db, 'bankPayments')).id;
    const voucherRef = doc(db, 'bankPayments', voucherIdRef.current);
    const counterRef = doc(db, 'bankBalanceCounters', 'paymentVoucher');

    /**
     * The figures on screen may be hours old, so the account, its entries and (for a reissue) the
     * voucher being replaced are read again now. The voucher counter is read first: the transaction
     * refuses if it has moved since, as another voucher may then have taken the same money.
     */
    const checkNow = async (): Promise<string> => {
      const counterSnap = await getDoc(counterRef);
      const [accountSnap, entrySnap, againSnap] = await Promise.all([
        getDoc(doc(db, 'bankAccounts', accountId)),
        getDocs(query(collection(db, 'bankExpenses'), where('accountId', '==', accountId))),
        reissueOf ? getDocs(query(collection(db, 'bankPayments'), where('reissueOfId', '==', reissueOf.id))) : Promise.resolve(null),
      ]);
      const other = againSnap?.docs.find((d) => d.id !== voucherRef.id);
      if (other && reissueOf) throw new IssueStopped('Already issued again', `Voucher ${reissueOf.voucherNo} was already issued again as ${String(other.data().voucherNo ?? 'another voucher')}. Nothing was issued.`);
      const now = accountSnap.exists() ? ({ id: accountSnap.id, ...accountSnap.data() } as BankAccount) : null;
      if (!now || now.status !== 'Active') throw new IssueStopped('Account not available', `${accountLabel(account)} is no longer an active account. Nothing was issued.`);
      const start = parseDay(now.openingDate);
      if (start && day < start) throw new IssueStopped('Date before the account opened', `${accountLabel(now)} now opens on ${formatDay(now.openingDate)}. Nothing was issued.`);
      const free = spendableFrom(now, entrySnap.docs.map((d) => ({ id: d.id, ...d.data() } as BankExpense)), day, getApplicableCcLimit);
      if (voucherTotal > free.amount + 0.004) {
        throw new IssueStopped(
          'Insufficient funds',
          free.day > day
            ? `The balance has changed. The voucher totals ${formatInr(voucherTotal)}, but ${accountLabel(now)} is down to ${formatInr(free.amount)} on ${formatDay(free.day)}, when payments already dated ahead are drawn. Nothing was issued.`
            : `The balance has changed. The voucher totals ${formatInr(voucherTotal)}; ${accountLabel(now)} now has ${formatInr(free.amount)} available on ${formatDay(instrumentDate)}. Nothing was issued.`,
        );
      }
      return counterSnap.exists() ? `${counterSnap.data().fy}|${counterSnap.data().next}` : '';
    };

    /** Checks, uploads and books the voucher. Throws with nothing saved, or leaves it issued. */
    const issueNow = async () => {
      // 0) A row without a requisition must not carry a real requisition's number: paid this way it
      //    would stay unpaid in Daily Requisition and be paid again. No answer, no payment.
      const direct = lines.filter((line) => !line.requisitionId && line.ref.trim());
      if (direct.length) {
        let found: Map<string, RequisitionLookupMatch[]>;
        try {
          found = await lookupRequisitions(direct.map((line) => line.ref));
        } catch (error) {
          throw new IssueStopped(
            'Voucher not issued',
            `Daily Requisition could not be checked for ${direct.map((line) => line.ref.trim()).join(', ')}, so it is not known whether ${direct.length === 1 ? 'it is a requisition' : 'they are requisitions'}. Nothing was issued. ${error instanceof Error ? error.message : ''}`.trim(),
          );
        }
        const problems = markRefs(direct, found);
        const [firstProblem] = problems.values();
        if (firstProblem) {
          throw new IssueStopped(
            problems.size === 1 ? 'This is a requisition' : `${problems.size} rows are requisitions`,
            `${firstProblem} Nothing was issued.`,
          );
        }
      }
      let seenCounter = await checkNow();

      // A cheque, e-cheque or DD reserves its number on the account; a transfer's batch reference is free text.
      const reservationRef = reservationKey ? doc(db, 'bankInstrumentNos', reservationKey) : null;
      const reservationRefs = reservationKeys.map((key) => doc(db, 'bankInstrumentNos', key));
      const stamp = Date.now();

      // 1) Uploads first — Storage is outside the transaction. allSettled, so every upload has finished (and is
      //    on the clean-up list) before a failure is reported.
      const upload = async (path: string, file: File) => {
        const fileRef = ref(storage, path);
        await uploadBytes(fileRef, file);
        uploaded.push(fileRef);
        return getDownloadURL(fileRef);
      };
      const settled = await Promise.allSettled([
        transferCopy ? upload(`bank-payments/${voucherRef.id}/${stamp}-transfer-${transferCopy.name}`, transferCopy) : Promise.resolve(''),
        ...lines.map((line) =>
          line.approvalCopy ? upload(`bank-payments/${voucherRef.id}/${stamp}-${line.id}-approval-${line.approvalCopy.name}`, line.approvalCopy) : Promise.resolve(''),
        ),
      ]);
      const failedUpload = settled.find((result): result is PromiseRejectedResult => result.status === 'rejected');
      if (failedUpload) throw failedUpload.reason;
      const [transferCopyUrl, ...approvalUrls] = settled.map((result) => (result.status === 'fulfilled' ? result.value : ''));

      // 2) One transaction. Every read first — the voucher itself, the counter, the instrument number's
      //    reservation and each requisition once — then every write.
      const book = () => runTransaction(db, async (tx) => {
        const existingSnap = await tx.get(voucherRef);
        const counterSnap = await tx.get(counterRef);
        const reservationSnaps = await Promise.all(reservationRefs.map((key) => tx.get(key)));
        const reqSnaps = await Promise.all(reqIds.map((id) => tx.get(doc(db, 'dailyRequisitions', id))));

        // A retry after a commit that did land (only its reply was lost) must not book the voucher twice.
        // (Within one attempt the SDK may run this twice; then `issuedNo` is already this voucher's.)
        if (existingSnap.exists()) {
          if (!issuedNo) earlierAttempt = true;
          return;
        }
        const taken = reservationSnaps.find((snap) => snap.exists())?.data() as { voucherNo?: string; instrumentNo?: string } | undefined;
        if (taken) {
          const as = taken.instrumentNo && taken.instrumentNo !== instrument ? ` as ${taken.instrumentNo}` : '';
          throw new Error(`${cfg.instrumentLabel} ${instrument} is already used${as} on voucher ${taken.voucherNo || '(number not recorded)'}.`);
        }

        const reqById = new Map(reqSnaps.map((snap) => [snap.id, snap]));
        const storedCounter = counterSnap.exists() ? (counterSnap.data() as { fy?: string; next?: number }) : undefined;
        if ((storedCounter ? `${storedCounter.fy}|${storedCounter.next}` : '') !== seenCounter) throw new VoucherIssuedMeanwhile();
        // The number series restarts at 1 each financial year and must never run backwards: on a
        // device whose date is behind (a day either side of 1 April), numbering into the closed year
        // would re-issue a number already used AND reset the shared counter, so the next voucher of
        // the new year would collide too. Refuse rather than duplicate.
        if (storedCounter?.fy && storedCounter.fy > financialYear(issueDay)) {
          throw new Error(
            `Voucher numbering is already in FY ${storedCounter.fy}, but this device's date reads ${formatDay(issueDay)} (FY ${financialYear(issueDay)}). Check the date on this device and try again.`,
          );
        }
        const { voucherNo: number, counter } = nextVoucherNo(storedCounter, issueDay);
        const instrumentTs = Timestamp.fromDate(day);
        const now = Timestamp.now();

        // Build everything first; nothing is written until every line and requisition has checked out.
        const expenses: Array<{ docRef: DocumentReference; data: Omit<BankExpense, 'id'> }> = [];
        const voucherLines: VoucherLine[] = [];
        const byRequisition = new Map<string, { req: DailyRequisitionEntry; receptionNo: string; rows: number[]; refs: RequisitionPaymentRef[] }>();

        lines.forEach((line, index) => {
          const expenseRef = doc(collection(db, 'bankExpenses'));
          const amount = amountOf(line);
          const description = line.description.trim();
          // Who, for which department and project, and into which account.
          let identity = directIdentity(
            {
              partyName: line.partyName,
              ...(fieldShown.department ? { departmentId: line.departmentId } : {}),
              ...(fieldShown.project ? { projectId: line.projectId } : {}),
              ...(fieldShown.payTo ? { payTo: line.payTo } : {}),
            },
            nameOf,
          );
          let receptionNo = line.ref.trim();

          if (line.requisitionId) {
            const snap = reqById.get(line.requisitionId);
            if (!snap?.exists()) throw new Error(`Row ${index + 1}: requisition ${line.ref} no longer exists.`);
            const req = snap.data() as DailyRequisitionEntry;
            if (req.status !== 'Received for Payment' && req.status !== 'Partially Paid') {
              throw new Error(`Row ${index + 1}: ${line.ref} is now "${req.status}" and can no longer be paid here.`);
            }
            if (isHeld(requisitionStepsRef.current, req)) {
              throw new Error(`Row ${index + 1}: ${line.ref} is waiting at a Daily Requisition verification step and cannot be paid until it is verified.`);
            }
            // The requisition as it is now decides who is paid. If that is not who was on screen,
            // it is looked at again first: the cheque may already be written.
            const shown = payableById.get(line.requisitionId);
            const changed = shown ? payeeChanged(shown, req) : null;
            if (changed) throw new IssueStopped('The requisition changed', `Row ${index + 1}: on ${line.ref} ${changed}. Nothing was issued. The row now shows the change; check it and issue again.`);
            identity = lineIdentity(req, nameOf);
            if (!identity.partyName) throw new Error(`Row ${index + 1}: ${line.ref} has no party name in Daily Requisition.`);
            receptionNo = (req.receptionNo || line.ref).trim();
            // Lines grouped by requisition, in line order — folded into one update below.
            const group = byRequisition.get(line.requisitionId) ?? { req, receptionNo, rows: [], refs: [] };
            group.rows.push(index + 1);
            group.refs.push({ bankPaymentId: voucherRef.id, voucherNo: number, lineId: line.id, amount, mode, instrumentNo: instrument, instrumentDate, accountId });
            byRequisition.set(line.requisitionId, group);
          }
          const { payTo, ...tags } = identity;
          const party = tags.partyName;

          expenses.push({
            docRef: expenseRef,
            data: {
              date: instrumentTs,
              accountId,
              description: party && !description.toLowerCase().includes(party.toLowerCase()) ? `${party} — ${description}` : description,
              amount,
              type: 'Debit',
              isContra: false,
              ...tags,
              paymentRequestRefNo: receptionNo,
              utrNumber: line.utr.trim(),
              paymentMethod: mode,
              paymentRefNo: instrument,
              approvalCopyUrl: approvalUrls[index] || line.approvalUrl || '',
              bankTransferCopyUrl: transferCopyUrl,
              bankPaymentId: voucherRef.id,
              voucherNo: number,
              ...(line.requisitionId ? { requisitionId: line.requisitionId } : {}),
              createdAt: now,
            },
          });

          voucherLines.push({
            lineId: line.id,
            ...(line.requisitionId ? { requisitionId: line.requisitionId } : {}),
            receptionNo,
            ...tags,
            ...(payTo ? { payTo } : {}),
            description,
            amount,
            utrNumber: line.utr.trim(),
            approvalCopyUrl: approvalUrls[index] || line.approvalUrl || '',
            expenseId: expenseRef.id,
          });
        });

        // ONE update per requisition, however many lines pay it (throws if together they pay more than is due).
        const reqUpdates = [...byRequisition].map(([id, group]) => {
          const next = foldPayments(group.req, group.receptionNo, group.rows, group.refs);
          return { id, data: { ...next, lastPaidAt: now, ...(next.status === 'Paid' ? { paidAt: now } : {}) } };
        });

        const voucher: Omit<BankPaymentVoucher, 'id'> & { createdAt: Timestamp } = {
          voucherNo: number,
          mode,
          accountId,
          instrumentNo: instrument,
          instrumentDate,
          issueDate: issueDay,
          lines: voucherLines,
          total: voucherTotal,
          status: 'Issued',
          transferCopyUrl,
          remarks: remarks.trim(),
          ...(reissueOf ? { reissueOfId: reissueOf.id, reissueOfNo: reissueOf.voucherNo } : {}),
          createdById: user?.id || '',
          createdByName: user?.name || '',
          createdAt: now,
        };

        expenses.forEach(({ docRef, data }) => tx.set(docRef, data));
        tx.set(voucherRef, voucher);
        reqUpdates.forEach(({ id, data }) => tx.update(doc(db, 'dailyRequisitions', id), data));
        if (reservationRef) {
          tx.set(reservationRef, { voucherId: voucherRef.id, voucherNo: number, accountId, mode, instrumentNo: instrument, createdAt: now });
        }
        tx.set(counterRef, counter);
        issuedNo = number;
        paidReqs = [...byRequisition].map(([id, group], index) => ({
          id,
          receptionNo: group.receptionNo,
          depNo: group.req.depNo,
          partyName: group.req.partyName,
          netAmount: Number(group.req.netAmount) || 0,
          amount: totalOf(group.refs.map((entry) => entry.amount)),
          status: reqUpdates[index].data.status,
        }));
      });

      // Another voucher issued in the last moments may have used the same money: look again, then try again.
      for (let attempt = 1; ; attempt += 1) {
        try {
          const outcome = await commitOnce(book, async () => (await getDoc(voucherRef)).exists());
          if (outcome === 'already-saved' && !issuedNo) earlierAttempt = true;
          break;
        } catch (error) {
          if (!(error instanceof VoucherIssuedMeanwhile) || attempt >= 4) throw error;
          seenCounter = await checkNow();
        }
      }
    };

    try {
      // An earlier attempt may have gone through though its answer was lost.
      earlierAttempt = retrying && (await getDoc(voucherRef)).exists();
      if (!earlierAttempt) await issueNow();

      if (earlierAttempt) {
        // Issued by an earlier attempt whose answer was lost: show that voucher, not this form's figures.
        const stored = (await getDoc(voucherRef)).data() as BankPaymentVoucher;
        issued = {
          id: voucherRef.id,
          voucherNo: stored.voucherNo,
          total: stored.total,
          payees: stored.lines?.length ?? 0,
          mode: stored.mode,
          instrumentNo: stored.instrumentNo,
          instrumentDate: stored.instrumentDate,
          postDated: stored.instrumentDate > issueDay,
        };
      } else {
        issued = {
          id: voucherRef.id,
          voucherNo: issuedNo,
          total: voucherTotal,
          payees,
          mode,
          instrumentNo: instrument,
          instrumentDate,
          postDated: cfg.allowsFutureDate && instrumentDate > issueDay,
        };
      }
    } catch (error) {
      console.error('Error issuing payment voucher:', error);
      // Files uploaded for a voucher that was not saved belong to nothing: take them back out (best
      // effort), once the server confirms it is not there. If only the answer was lost, they are its own.
      if (uploaded.length) {
        void getDocFromServer(voucherRef)
          .then((snap) => (snap.exists() ? undefined : Promise.allSettled(uploaded.map((fileRef) => deleteObject(fileRef)))))
          .catch(() => undefined);
      }
      const stopped = error instanceof IssueStopped ? error : null;
      // The list is read again when the requisitions themselves turned out to have changed.
      if (stopped || error instanceof Error) void load();
      toast({
        title: stopped?.title ?? 'Voucher not saved',
        description:
          error instanceof VoucherIssuedMeanwhile
            ? 'Other vouchers are being issued at this moment, so the funds could not be confirmed. Nothing was saved. Please try again.'
            : error instanceof Error
              ? error.message
              : 'Nothing was saved. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setIsSaving(false);
    }
    if (!issued) return;

    voucherIdRef.current = '';
    const paidBy = `${issued.mode}${issued.instrumentNo ? ` ${issued.instrumentNo}` : ''}`;
    toast(
      earlierAttempt
        ? {
            title: `Voucher ${issued.voucherNo} was already issued`,
            description: `An earlier attempt had gone through, for ${formatInr(issued.total)}. Nothing was issued twice; check it in the Cheque Register.`,
          }
        : {
            title: `Voucher ${issued.voucherNo} issued`,
            description: `${payees} payment${payees === 1 ? '' : 's'} of ${formatInr(voucherTotal)} by ${paidBy}${
              issued.postDated ? ` — post-dated to ${formatDay(instrumentDate)}` : ''
            }.`,
          },
    );
    void sendPaymentNotices(voucherNotices('issued', { voucherNo: issued.voucherNo, mode: issued.mode, instrumentDate: issued.instrumentDate }, paidReqs), {
      id: user?.id || '',
      name: user?.name || '',
    });
    void log(
      'Issue Payment Voucher',
      {
        summary: `${issued.voucherNo}: ${issued.payees} payee${issued.payees === 1 ? '' : 's'}, ${formatInr(issued.total)} by ${paidBy}`,
        voucherNo: issued.voucherNo,
        account: accountLabel(account),
        accountId,
        mode: issued.mode,
        instrumentNo: issued.instrumentNo,
        instrumentDate: issued.instrumentDate,
        payees: issued.payees,
        total: issued.total,
        requisitions: reqIds.length,
        ...(reissueOf ? { reissueOf: reissueOf.voucherNo } : {}),
        ...(earlierAttempt ? { note: 'Saved by an earlier attempt whose answer was lost' } : {}),
      },
      { recordId: issued.id, recordRef: issued.voucherNo },
    );
    setLastIssued(issued);
    // Keep the account and mode for the next voucher; clear the rest.
    setLines([newLine()]);
    setInstrumentNo('');
    setRemarks('');
    setTransferCopy(null);
    setShowErrors(false);
    setPreloadNote('');
    setReissueOf(null);
    setManualOpen(false);
    writePaymentDraft(null);
    setDraft(null);
    void load();
  };

  // Bring the success panel into view — Save sits at the foot of what can be a long form.
  useEffect(() => {
    if (lastIssued) issuedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [lastIssued]);

  // The voucher number the counter would give now — refreshed after each issue.
  useEffect(() => {
    if (!canAdd) return;
    let cancelled = false;
    getDoc(doc(db, 'bankBalanceCounters', 'paymentVoucher'))
      .then((snap) => {
        if (cancelled) return;
        const stored = snap.exists() ? (snap.data() as { fy?: string; next?: number }) : undefined;
        const day = todayKey();
        setNextNo(stored?.fy && stored.fy > financialYear(day) ? null : nextVoucherNo(stored, day).voucherNo);
      })
      .catch(() => {
        if (!cancelled) setNextNo(null);
      });
    return () => {
      cancelled = true;
    };
  }, [canAdd, lastIssued]);

  // What each active account can spend on the instrument date, for the account picker.
  const availableByAccount = useMemo(() => {
    const map = new Map<string, number>();
    if (!instrumentDay) return map;
    for (const a of activeAccounts) map.set(a.id, spendable(a)(instrumentDay, balanceAt(buildLedger(a, transactions), instrumentDay)));
    return map;
  }, [activeAccounts, transactions, instrumentDay]);

  // One issue at a time, from the button or from Ctrl+Enter.
  const issuingRef = useRef(false);
  const issue = async () => {
    if (issuingRef.current) return;
    issuingRef.current = true;
    try {
      await handleSave();
    } finally {
      issuingRef.current = false;
    }
  };
  const issueBlocked =
    isSaving || isLoading || loadFailed || activeAccounts.length === 0 || overBy > 0 || Boolean(dateCheck && !dateCheck.ok) || !lines.some(hasContent);

  // Ctrl+Enter issues the voucher. Read through refs, so the listener stays one.
  const issueRef = useRef(issue);
  const blockedRef = useRef(issueBlocked);
  useEffect(() => {
    issueRef.current = issue;
    blockedRef.current = issueBlocked;
  });
  useEffect(() => {
    if (pickerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !blockedRef.current) {
        event.preventDefault();
        void issueRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pickerOpen]);

  // Only the first load blanks the page; a reload after a save refreshes the figures in place (Save waits for it).
  if (authLoading || (isLoading && canAdd && !hasLoaded)) return <BankPageSkeleton kpis={0} blocks={1} />;
  if (!canAdd) return <BankAccessDenied title="New Payment" backHref="/bank-balance/expenses" backLabel="Back to payments" what="the payment entry form" />;

  const err = (flag: boolean | undefined) => Boolean(showErrors && flag);
  const projects = [...new Map(payables.map((p) => [p.projectId, p.projectName])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const pickerDepartments = [...new Map(payables.flatMap((p) => (p.departmentId && p.departmentName ? [[p.departmentId, p.departmentName] as const] : []))).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const pickerRows = payables.filter((p) => {
    if (pickerProject !== 'all' && p.projectId !== pickerProject) return false;
    if (pickerDepartment !== 'all' && p.departmentId !== pickerDepartment) return false;
    const q = norm(pickerSearch);
    return !q || [p.receptionNo, p.depNo, p.partyName, p.description, p.projectName, p.departmentName].some((field) => norm(field).includes(q));
  });
  const pickedTotal = payables.filter((p) => picked.has(p.id)).reduce((sum, p) => sum + p.balance, 0);
  const waiting = payables.filter((p) => !linkedIds.has(p.id));
  const waitingTotal = waiting.reduce((sum, p) => sum + p.balance, 0);

  const payeeLines = lines.filter(hasContent);
  const showTable = payeeLines.length > 0 || manualOpen;
  const colourOf = (id: string) => tileColours(activeAccounts.findIndex((a) => a.id === id));
  const availableOf = (id: string) => availableByAccount.get(id) ?? 0;

  // The last number this account used on this mode, and the one after it, when they are plain digits.
  const lastUsed = account
    ? vouchers
        .filter((v) => v.accountId === account.id && v.mode === mode && v.instrumentNo)
        .sort((a, b) => (b.instrumentDate || '').localeCompare(a.instrumentDate || '') || (b.voucherNo || '').localeCompare(a.voucherNo || ''))[0]
    : undefined;
  const suggested = lastUsed && /^\d+$/.test(lastUsed.instrumentNo) ? String(Number(lastUsed.instrumentNo) + 1).padStart(lastUsed.instrumentNo.length, '0') : null;

  const quickAdd = () => {
    const code = norm(quickRef);
    if (!code) return;
    const match = payables.find((p) => norm(p.receptionNo) === code || (p.depNo && norm(p.depNo) === code));
    if (!match) {
      // Say where it is, when it is a real requisition: "still at Verification", "already paid by BP/…".
      const typed = quickRef.trim();
      const say = (title: string, description: string) => toast({ title, description, variant: 'destructive' });
      void lookupRequisitions([typed])
        .then((found) => {
          const problem = directRowProblem(typed, found.get(typed) ?? []);
          if (problem) say('Not on the waiting list', problem);
          else say('No such requisition', `No requisition has the number ${typed}.${allowDirect ? ' Use “Payment without a requisition” to pay it directly.' : ''}`);
        })
        .catch(() => say('Not waiting for payment', `No requisition ${typed} is waiting for payment, and Daily Requisition could not be asked where it is.`));
      return;
    }
    if (linkedIds.has(match.id)) {
      toast({ title: 'Already on this voucher', description: `${match.receptionNo} is already a row.` });
      return;
    }
    setLines((prev) => [...prev.filter(hasContent), lineFromPayable(match)]);
    setQuickRef('');
    toast({ title: `Added ${match.receptionNo}`, description: match.partyName || '' });
  };
  const addManual = () => {
    if (!lines.some(hasContent)) setManualOpen(true);
    else setLines((prev) => [...prev, newLine()]);
  };

  const saveDraft = () => {
    writePaymentDraft({
      mode, accountId, instrumentNo, instrumentDate, remarks,
      lines: lines.filter(hasContent).map((line) => ({ ...line, approvalCopy: null })),
      savedAt: new Date().toISOString(),
    });
    toast({ title: 'Draft saved', description: 'Kept in this browser. Attachments are not kept in a draft — add them again before issuing.' });
  };
  const restoreDraft = () => {
    if (!draft) return;
    // A requisition paid (or cancelled) since the draft was put aside no longer belongs on it.
    const kept = draft.lines.filter((line) => !line.requisitionId || payableById.has(line.requisitionId));
    const dropped = draft.lines.length - kept.length;
    setMode(draft.mode);
    setAccountId(draft.accountId);
    setInstrumentNo(draft.instrumentNo);
    setInstrumentDate(draft.instrumentDate);
    setRemarks(draft.remarks);
    setLines(kept.length ? kept.map((line) => ({ ...newLine(), ...line, approvalCopy: null })) : [newLine()]);
    if (kept.some((line) => !line.requisitionId)) setManualOpen(true);
    writePaymentDraft(null);
    setDraft(null);
    if (dropped) {
      toast({
        title: 'Draft restored',
        description: `${dropped} requisition${dropped === 1 ? ' is' : 's are'} no longer waiting for payment and ${dropped === 1 ? 'was' : 'were'} left off.`,
      });
    }
  };
  const discardDraft = () => {
    writePaymentDraft(null);
    setDraft(null);
  };

  const batchMode = modes.find((m) => m.mode === 'NEFT') ?? modes.find((m) => m.kind === 'transfer');
  const messages: Array<{ tone: 'bad' | 'warn' | 'info'; text: string; action?: { label: string; run: () => void } }> = [];
  if (!accountId) messages.push({ tone: 'warn', text: 'Pick the bank account to see the funds available on the instrument date.' });
  if (openingNote) messages.push({ tone: 'bad', text: openingNote });
  if (overBy > 0 && funds) {
    messages.push({
      tone: 'bad',
      text: funds.lowestAhead
        ? `Over by ${formatInr(overBy)}. ${formatInr(funds.onDate)} is available on ${formatDay(instrumentDate)}, but payments already booked for later dates (post-dated cheques) bring it down to ${formatInr(funds.lowest)} on ${formatDay(funds.lowestDay)} — this voucher has to fit under that, or one of them would bounce.`
        : `${accountLabel(account)} has ${formatInr(funds.onDate)} on ${formatDay(instrumentDate)}. This voucher needs ${formatInr(total)} — over by ${formatInr(overBy)}.`,
    });
  }
  if (showErrors && incomplete.length) messages.push({ tone: 'bad', text: `Incomplete rows (marked in red): ${incomplete.map((line) => lines.indexOf(line) + 1).join(', ')}.` });
  if (!allowDirect && lines.some((line) => hasContent(line) && !line.requisitionId)) {
    messages.push({ tone: 'bad', text: 'Every row has to settle a requisition waiting for payment. Payments without a requisition are switched off in Settings › Field Control › Payment options.' });
  }
  for (const line of payeeLines) {
    if (line.requisitionId || !line.partyName.trim() || !(amountOf(line) > 0)) continue;
    const twin = waiting.find((p) => norm(p.partyName) === norm(line.partyName) && Math.abs(p.balance - amountOf(line)) < 0.01);
    if (twin) {
      messages.push({
        tone: 'warn',
        text: `${twin.receptionNo} is waiting for payment to ${twin.partyName} for the same amount, ${formatInr(twin.balance)}. If row ${lines.indexOf(line) + 1} is that payment, link it so the requisition is settled.`,
        action: {
          label: 'Link it',
          run: () => setLines((prev) => prev.map((l) => (l.id === line.id ? { ...lineFromPayable(twin, l.id), utr: l.utr, approvalCopy: l.approvalCopy } : l))),
        },
      });
    }
  }
  if (duplicateInstrument) messages.push({ tone: 'warn', text: `${cfg.instrumentLabel} ${instrumentNo} is already on voucher ${duplicateInstrument.voucherNo} (${formatDay(duplicateInstrument.instrumentDate)}) for this account.` });
  if (cfg.kind !== 'transfer' && payeeLines.length > 1) {
    messages.push({
      tone: 'info',
      text: `One ${mode} for ${payeeLines.length} payees needs a covering letter to the bank, which can be printed once it is issued. Paying them as a transfer batch is usually easier.`,
      ...(batchMode ? { action: { label: `Switch to ${batchMode.mode}`, run: () => setMode(batchMode.mode) } } : {}),
    });
  }
  if (postDated) {
    messages.push({ tone: 'info', text: `Post-dated ${mode} — it enters the balance on ${formatDay(instrumentDate)}. Until then the Cheque Register lists it as post-dated, and today’s balance is unaffected.` });
  }

  const checks = [
    { ok: Boolean(account), text: 'Bank account selected' },
    ...(cfg.instrumentRequired || mandatory.paymentRefNo ? [{ ok: Boolean(instrumentNo.trim()), text: `${instrumentLabel} entered` }] : []),
    { ok: payeeLines.length > 0, text: 'At least one payee' },
    { ok: payeeLines.length > 0 && incomplete.length === 0, text: 'Every payee is complete' },
    ...(mandatory.bankTransferCopy || need('remarks') ? [{ ok: !headerErrors.transferCopy && !headerErrors.remarks, text: 'Required attachment and remarks' }] : []),
    { ok: Boolean(account) && overBy === 0 && !beforeOpening, text: 'Enough funds on the instrument date' },
    { ok: !headerErrors.instrumentDate && !(dateCheck && !dateCheck.ok), text: 'The date is allowed' },
  ];
  /** The payee as the requisition has it now, so a change found on issue shows on the row. */
  const partyOf = (line: Line) => (line.requisitionId ? payableById.get(line.requisitionId)?.partyName : undefined) ?? line.partyName;
  const byName = (map: Map<string, string>) => [...map].filter(([, name]) => name).sort((a, b) => a[1].localeCompare(b[1]));
  const departmentOptions = byName(names.departments);
  const projectOptions = byName(names.projects);
  const showDirectDetails = fc.field('departmentId').visible || fc.field('projectId').visible || fc.field('payTo').visible;
  const singlePayee = payeeLines.length === 1 ? partyOf(payeeLines[0]).trim() : '';
  const dateDigits = instrumentDay ? format(instrumentDay, 'ddMMyyyy') : '';
  // As a cheque is written: "Twelve lakh … five hundred and fifty paise only" after the printed "Rupees".
  const chequeWords = total ? rupeesInWords(total).replace(/ rupees?(?= and| only)/, '') : '';
  const chequeFigure = total ? `${total.toLocaleString('en-IN', { minimumFractionDigits: total % 1 ? 2 : 0, maximumFractionDigits: 2 })}/-` : '';
  /** The caption a phone's stacked row shows in place of the column header. */
  const phoneLabel = (text: string) => (
    <span className="mb-1 block text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground sm:hidden">{text}</span>
  );
  const modeTile = (m: PaymentModeConfig): [string, string] =>
    m.mode === 'e-Cheque' ? ['#c4b5fd', '#6d28d9'] : m.kind === 'cheque' ? ['#fdba74', '#ea580c'] : m.kind === 'draft' ? ['#93c5fd', '#1d4ed8'] : ['#5eead4', '#0d9488'];
  const ModeIcon = (m: PaymentModeConfig) => (m.kind === 'cheque' ? FileText : m.kind === 'draft' ? Stamp : Send);

  return (
    <>
      <div className={cn(BANK_PAGE, 'pb-10')}>
        {/* Where this is, and the way back. */}
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[12.5px] font-semibold text-muted-foreground">
          <Link href="/bank-balance/expenses" aria-label="Back to payments" className="mr-1 flex h-[30px] w-[30px] items-center justify-center rounded-lg border bg-card hover:bg-muted">
            <ArrowLeft className="h-[15px] w-[15px]" />
          </Link>
          <Link href="/bank-balance" className="hover:text-foreground">Bank Balance</Link>
          <span aria-hidden>›</span>
          <Link href="/bank-balance/expenses" className="hover:text-foreground">Payments</Link>
          <span aria-hidden>›</span>
          <span className="text-foreground">New payment</span>
        </nav>

        {/* ── The banner ── */}
        <section className={cn(heroStyles.hero, 'keep-light flex flex-wrap items-center gap-4 p-5 sm:p-6')} data-tint="aurora">
          <span aria-hidden className={cn(heroStyles.glass, 'flex h-14 w-14 items-center justify-center rounded-2xl')}>
            <ArrowDown className="h-7 w-7 text-white" />
          </span>
          <div className="min-w-0 flex-1 basis-72">
            <h1 className="text-2xl font-extrabold tracking-tight">New payment voucher</h1>
          </div>
          <div className={cn(heroStyles.glass, 'flex min-w-[130px] flex-1 flex-col rounded-2xl px-4 py-2.5 sm:flex-none')} title="The number this voucher should get. The final one is taken when it is issued.">
            <span className={cn(heroStyles.muted, 'text-[11.5px] font-semibold')}>Next voucher no.</span>
            <b className={cn('mt-0.5 text-[15px] font-bold', nextNo && 'font-mono')}>{nextNo ?? 'Given on issue'}</b>
          </div>
          <div className={cn(heroStyles.glass, 'flex min-w-[100px] flex-1 flex-col rounded-2xl px-4 py-2.5 sm:flex-none')}>
            <span className={cn(heroStyles.muted, 'text-[11.5px] font-semibold')}>Payees</span>
            <b className="text-xl font-extrabold tabular-nums">{payeeLines.length}</b>
          </div>
          <div className={cn(heroStyles.glass, 'flex min-w-[120px] flex-1 flex-col rounded-2xl px-4 py-2.5 sm:flex-none')}>
            <span className={cn(heroStyles.muted, 'text-[11.5px] font-semibold')}>Total</span>
            <b className="text-xl font-extrabold tabular-nums">{compactInr(total)}</b>
          </div>
          <div className="flex flex-wrap gap-2 sm:flex-col">
            <Link href="/bank-balance/cheques" className={heroStyles.action}>
              <BookOpenCheck aria-hidden className="h-4 w-4" />
              Cheque register
            </Link>
            <Link href="/bank-balance/expenses" className={heroStyles.action}>
              <History aria-hidden className="h-4 w-4" />
              Payments
            </Link>
          </div>
        </section>

        {lastIssued && (
          <div
            ref={issuedRef}
            role="status"
            className="flex flex-col gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-800/50 dark:bg-emerald-950/30 dark:text-emerald-100"
          >
            <div className="flex min-w-0 items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              <div className="min-w-0">
                <p className="font-semibold">
                  Voucher <span className="font-mono">{lastIssued.voucherNo}</span> issued
                </p>
                <p className="break-words text-sm opacity-90">
                  {formatInr(lastIssued.total)} to {lastIssued.payees} payee{lastIssued.payees === 1 ? '' : 's'} by {lastIssued.mode}
                  {lastIssued.instrumentNo ? ` ${lastIssued.instrumentNo}` : ''}
                  {lastIssued.postDated ? ` — post-dated to ${formatDay(lastIssued.instrumentDate)}` : ''}.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild size="sm">
                <Link href={voucherHref(lastIssued.id)}>
                  <BookOpenCheck className="mr-2 h-4 w-4" />
                  View in Cheque Register
                </Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href={voucherPrintHref(lastIssued.id)} target="_blank" rel="noopener noreferrer" prefetch={false}>
                  <Printer className="mr-2 h-4 w-4" />
                  Print voucher
                </Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href={voucherLetterHref(lastIssued.id)} target="_blank" rel="noopener noreferrer" prefetch={false}>
                  <Mail className="mr-2 h-4 w-4" />
                  Bank letter
                </Link>
              </Button>
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="Dismiss" onClick={() => setLastIssued(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}

        {draft && (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm text-sky-950 dark:border-sky-800/50 dark:bg-sky-950/30 dark:text-sky-100">
            <Info aria-hidden className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1">
              A draft voucher with {draft.lines.length} payee{draft.lines.length === 1 ? '' : 's'} from {format(new Date(draft.savedAt), 'd MMM, HH:mm')} is saved in this browser.
            </span>
            <Button size="sm" variant="outline" onClick={restoreDraft}>Restore</Button>
            <Button size="sm" variant="ghost" onClick={discardDraft}>Discard</Button>
          </div>
        )}

        {loadFailed && (
          <LoadFailed what="Accounts, balances and requisitions" onRetry={() => void load()}>
            Nothing can be issued until they load.
          </LoadFailed>
        )}

        {reissueOf && (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm text-sky-950 dark:border-sky-800/50 dark:bg-sky-950/30 dark:text-sky-100">
            <RotateCcw aria-hidden className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1">
              Issuing voucher <Link href={voucherHref(reissueOf.id)} className="font-mono font-semibold hover:underline">{reissueOf.voucherNo}</Link> again. It gets a new number of its own.
            </span>
          </div>
        )}

        {preloadNote && (
          <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800 dark:border-amber-800/50 dark:bg-amber-950/30 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1">{preloadNote}</span>
            <button type="button" className="shrink-0 rounded p-0.5 hover:bg-amber-100" aria-label="Dismiss note" onClick={() => setPreloadNote('')}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 items-start gap-[18px] xl:grid-cols-[minmax(0,1fr)_340px] 2xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="min-w-0 space-y-3.5">
            {/* ── Step 1: pay from ── */}
            <section className="rounded-[20px] border bg-card shadow-sm">
              <header className="flex flex-wrap items-center gap-3 border-b px-4 py-3.5 sm:px-[18px]">
                <span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-blue-600 to-violet-600 text-[12.5px] font-extrabold text-white">1</span>
                <b className="min-w-0 text-[15px] leading-tight text-foreground">Pay from</b>
              </header>
              <div className="px-4 pb-[18px] pt-4 sm:px-[18px]">
                <span className="mb-1.5 block text-[11.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                  {fc.label('mode')} <span className="text-destructive">*</span>
                </span>
                <div role="radiogroup" aria-label={fc.label('mode')} className="grid grid-cols-2 gap-2 sm:gap-2.5 md:grid-cols-3 2xl:grid-cols-4">
                  {modes.map((m) => {
                    const Icon = ModeIcon(m);
                    const on = mode === m.mode;
                    return (
                      <button
                        key={m.mode}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => setMode(m.mode)}
                        className={cn(
                          'flex min-w-0 items-center gap-2 rounded-2xl border bg-card px-2.5 py-2 text-left transition hover:border-indigo-200 sm:gap-3 sm:px-3 sm:py-2.5',
                          on && 'border-violet-600 bg-violet-50 ring-[3px] ring-violet-600/15 dark:bg-violet-950/30',
                        )}
                      >
                        <Tile colours={modeTile(m)} size={34}>
                          <Icon className="h-[17px] w-[17px]" />
                        </Tile>
                        <span className="min-w-0">
                          <b className="block break-words text-[13.5px] leading-tight text-foreground">{m.mode}</b>
                          <span className="hidden text-[11.5px] leading-snug text-muted-foreground sm:block">{MODE_NOTE[m.mode] ?? KIND_NOTE[m.kind]}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-4 grid grid-cols-1 gap-3.5 2xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
                  <AccountPicker
                    label={`${fc.label('accountId')} *`}
                    accounts={activeAccounts}
                    value={accountId}
                    onChange={setAccountId}
                    otherId=""
                    availableOf={availableOf}
                    effectOf={(id) => (id === accountId ? -total : 0)}
                    colourOf={colourOf}
                    invalid={err(headerErrors.account)}
                  />
                  <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                    {showInstrumentNo && (
                      <label className="min-w-0">
                        <span className="mb-1.5 block text-[11.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                          {instrumentLabel}
                          {(cfg.instrumentRequired || mandatory.paymentRefNo) && <span className="text-destructive"> *</span>}
                        </span>
                        <Input
                          placeholder={cfg.kind === 'transfer' ? 'Bank batch / upload reference' : 'e.g. 000451'}
                          value={instrumentNo}
                          className={cn('h-10 rounded-xl font-mono', err(headerErrors.instrumentNo) && 'border-destructive', duplicateInstrument && 'border-amber-400')}
                          onChange={(e) => setInstrumentNo(e.target.value)}
                        />
                        <span className="mt-1 block text-[11.5px] text-muted-foreground">
                          {cfg.kind === 'transfer' ? (
                            'UTR numbers can be added from the Cheque Register after issue.'
                          ) : lastUsed ? (
                            <>
                              Last used on this account: <span className="font-mono">{lastUsed.instrumentNo}</span>
                              {suggested && suggested !== instrumentNo && (
                                <>
                                  {' · '}
                                  <button type="button" className="font-bold text-violet-700 hover:underline dark:text-violet-400" onClick={() => setInstrumentNo(suggested)}>
                                    use {suggested}
                                  </button>
                                </>
                              )}
                            </>
                          ) : account ? (
                            'No earlier voucher on this account and mode.'
                          ) : (
                            'Pick the account to see the last number it used.'
                          )}
                        </span>
                      </label>
                    )}
                    <label className="min-w-0">
                      <span className="mb-1.5 block text-[11.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                        {dateLabel} <span className="text-destructive">*</span>
                      </span>
                      <Input
                        type="date"
                        value={instrumentDate}
                        min={[accountStart ? format(accountStart, 'yyyy-MM-dd') : '', dateWindow.min ?? ''].sort().pop() || undefined}
                        max={cfg.allowsFutureDate ? dateWindow.max ?? undefined : dateWindow.max && dateWindow.max < today ? dateWindow.max : today}
                        className={cn('h-10 rounded-xl', (err(headerErrors.instrumentDate) || beforeOpening || (dateCheck && !dateCheck.ok)) && 'border-destructive')}
                        onChange={(e) => setInstrumentDate(e.target.value)}
                      />
                      <span className={cn('mt-1 block text-[11.5px] leading-snug', beforeOpening || (dateCheck && !dateCheck.ok) ? 'text-destructive' : 'text-muted-foreground')}>
                        {beforeOpening && account
                          ? `Before the account’s opening date, ${formatDay(account.openingDate)}.`
                          : dateCheck && !dateCheck.ok
                            ? dateCheck.reason
                            : controls.hintFor([accountId], { postDated: cfg.allowsFutureDate }) ?? (cfg.allowsFutureDate ? 'Can be post-dated.' : 'Up to today.')}
                      </span>
                    </label>
                  </div>
                </div>

                {(showRemarks || showTransferCopy) && (
                  <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {showRemarks && (
                      <label className="min-w-0">
                        <span className="mb-1.5 block text-[11.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                          {fc.label('remarks')}
                          {need('remarks') && <span className="text-destructive"> *</span>}
                        </span>
                        <Input
                          placeholder={need('remarks') ? 'Note on the voucher' : 'Optional note on the voucher'}
                          value={remarks}
                          className={cn('h-10 rounded-xl', err(headerErrors.remarks) && 'border-destructive')}
                          onChange={(e) => setRemarks(e.target.value)}
                        />
                      </label>
                    )}
                    {showTransferCopy && (
                      <div className="min-w-0">
                        <span className="mb-1.5 block text-[11.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                          {transferCopyLabel}
                          {mandatory.bankTransferCopy && <span className="text-destructive"> *</span>}
                        </span>
                        <FileCell id="pay-transfer-copy" label="Voucher copy" file={transferCopy} onChange={setTransferCopy} onTooLarge={tooLarge} invalid={err(headerErrors.transferCopy)} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* ── Step 2: payees ── */}
            <section className="rounded-[20px] border bg-card shadow-sm">
              <header className="flex flex-wrap items-center gap-3 border-b px-4 py-3.5 sm:px-[18px]">
                <span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-blue-600 to-violet-600 text-[12.5px] font-extrabold text-white">2</span>
                {/* Not `min-w-0`: the button goes to a second line before it covers the heading. */}
                <div className="flex flex-1 items-center gap-1.5">
                  <b className="text-[15px] leading-tight text-foreground">Payees</b>
                  <InfoTip label="About payees">
                    Pick requisitions waiting for payment. The amount starts at what is still due; lower it for a part payment. Department, project and the account to pay into come from the requisition.
                  </InfoTip>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100 hover:text-violet-800 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-300 max-sm:px-3"
                  onClick={() => setPickerOpen(true)}
                  disabled={payables.length === 0}
                >
                  <ListPlus className="mr-2 h-4 w-4" />
                  <span className="sm:hidden">Requisitions</span>
                  <span className="hidden sm:inline">Add from requisitions</span>
                  <span className="ml-1.5 rounded-full bg-violet-600 px-1.5 text-[11px] font-bold text-white">{waiting.length}</span>
                </Button>
              </header>

              {!showTable ? (
                <div className="px-4 py-9 text-center text-muted-foreground">
                  <span aria-hidden className="mx-auto mb-2.5 flex h-14 w-14 items-center justify-center rounded-[18px] bg-gradient-to-br from-violet-400 to-violet-700 text-white shadow-lg shadow-violet-600/30">
                    <Inbox className="h-[26px] w-[26px]" />
                  </span>
                  <b className="block text-[15px] text-foreground">No payees yet</b>
                  <p className="text-sm">
                    {waiting.length
                      ? `${waiting.length} requisition${waiting.length === 1 ? '' : 's'} (${compactInr(waitingTotal)}) ${waiting.length === 1 ? 'is' : 'are'} ready to pay.`
                      : 'No requisitions are waiting for payment.'}
                  </p>
                  {waiting.length > 0 && (
                    <Button className="mt-3" onClick={() => setPickerOpen(true)}>
                      <ListPlus className="mr-2 h-4 w-4" />
                      Pick requisitions
                    </Button>
                  )}
                </div>
              ) : (
                // From `sm` up a table that scrolls in its own box; on a phone each row stacks as a card.
                // One mount either way, so the inputs and file pickers are never rendered twice.
                <div className="min-w-0 sm:overflow-x-auto">
                  <table
                    className="w-full border-separate border-spacing-0 text-sm max-sm:block sm:min-w-[680px]"
                  >
                    <thead className="max-sm:hidden">
                      <tr className="text-left text-[11px] uppercase tracking-[0.06em] text-muted-foreground">
                        <th className="w-10 border-b bg-muted/40 py-2.5 pl-[18px] pr-2 font-bold">#</th>
                        <th className="w-[160px] border-b bg-muted/40 px-2.5 py-2.5 font-bold">
                          {fc.label('ref')}
                          {mandatory.paymentRequestRefNo && <span className="text-destructive"> *</span>}
                        </th>
                        <th className="border-b bg-muted/40 px-2.5 py-2.5 font-bold">
                          {fc.label('partyName')} <span className="text-destructive">*</span>
                          <span className="font-semibold normal-case tracking-normal"> &amp; </span>
                          {fc.label('description')} <span className="text-destructive">*</span>
                        </th>
                        <th className="w-24 border-b bg-muted/40 px-2.5 py-2.5 text-right font-bold">Due</th>
                        <th className="w-[150px] border-b bg-muted/40 px-2.5 py-2.5 text-right font-bold">
                          {fc.label('amount')} (₹) <span className="text-destructive">*</span>
                          {showUtr && (
                            <span className="block">
                              {fc.label('utr')}
                              {mandatory.utrNumber && <span className="text-destructive"> *</span>}
                            </span>
                          )}
                        </th>
                        <th className="w-12 border-b bg-muted/40 py-2.5 pl-2 pr-[18px]"><span className="sr-only">Remove</span></th>
                      </tr>
                    </thead>
                    <tbody className="max-sm:block max-sm:space-y-3 max-sm:px-4 max-sm:pt-3">
                      {lines.map((line, index) => {
                        const e = lineErrors(line);
                        const payable = line.requisitionId ? payableById.get(line.requisitionId) : undefined;
                        const amount = amountOf(line);
                        const over = payable ? amount > payable.balance + 0.01 : false;
                        const part = payable && amount > 0 && amount < payable.balance - 0.01;
                        const days = payable ? waitingDays(payable.date) : null;
                        const rowBad = showErrors && Object.values(e).some(Boolean);
                        const cell = cn(
                          'border-b px-2.5 py-2.5 align-top max-sm:block max-sm:border-0 max-sm:px-0 max-sm:py-1',
                          rowBad && 'sm:bg-rose-50/60 sm:dark:bg-rose-950/20',
                        );
                        return (
                          <tr
                            key={line.id}
                            className={cn(
                              'max-sm:relative max-sm:block max-sm:rounded-2xl max-sm:border max-sm:p-3',
                              rowBad && 'max-sm:border-rose-300 max-sm:bg-rose-50/60 max-sm:dark:border-rose-800 max-sm:dark:bg-rose-950/20',
                            )}
                          >
                            <td className={cn(cell, 'pl-[18px] pt-4 font-bold text-muted-foreground max-sm:pt-0 max-sm:text-xs')}>
                              <span className="sm:hidden">Payee </span>
                              {index + 1}
                            </td>
                            <td className={cell}>
                              {phoneLabel(fc.label('ref'))}
                              {line.requisitionId ? (
                                <div className="min-w-0">
                                  <span className="flex items-center gap-1.5">
                                    <Link2 aria-hidden className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                                    <b className="min-w-0 truncate font-mono text-xs text-foreground" title={line.ref}>{line.ref}</b>
                                    <button type="button" className="ml-auto shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted" onClick={() => unlink(line)} aria-label={`Unlink ${line.ref}`}>
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                  </span>
                                  {payable?.departmentName && (
                                    <span className="mt-1 block w-fit max-w-full truncate rounded-md bg-violet-100 px-1.5 py-px text-[11px] font-bold text-violet-800 dark:bg-violet-900/40 dark:text-violet-300" title={`Department: ${payable.departmentName}`}>
                                      {payable.departmentName}
                                    </span>
                                  )}
                                  {payable && payable.projectName !== '—' && (
                                    <span className="mt-1 block w-fit max-w-full truncate rounded-md bg-sky-100 px-1.5 py-px text-[11px] font-bold text-sky-800 dark:bg-sky-900/40 dark:text-sky-300" title={`Project: ${payable.projectName}`}>
                                      {payable.projectName}
                                    </span>
                                  )}
                                  {days !== null && (
                                    <span className={cn('mt-0.5 block text-[11px]', days > 90 ? 'font-bold text-rose-600 dark:text-rose-400' : 'text-muted-foreground')}>
                                      Waiting {days} day{days === 1 ? '' : 's'}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <>
                                  <Input
                                    aria-label={`Row ${index + 1} reception no. or reference`}
                                    placeholder="Reception No. + Enter"
                                    value={line.ref}
                                    className={cn('h-9 rounded-lg font-mono text-[13px]', (line.refProblem || err(e.ref)) && 'border-destructive')}
                                    onChange={(ev) => update(line.id, { ref: ev.target.value, refNote: undefined, refProblem: false })}
                                    onBlur={() => lookup(line)}
                                    onKeyDown={(ev) => {
                                      if (ev.key === 'Enter') {
                                        ev.preventDefault();
                                        lookup(line);
                                      }
                                    }}
                                  />
                                  {line.refNote ? (
                                    <p className={cn('mt-1 text-[11px] leading-snug', allowDirect && !line.refProblem ? 'text-muted-foreground' : 'text-destructive')}>{line.refNote}</p>
                                  ) : (
                                    <span className="mt-1 inline-block rounded-md bg-amber-100 px-1.5 py-px text-[11px] font-bold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">No requisition</span>
                                  )}
                                </>
                              )}
                              {/* The approval belongs with the requisition it approves — and keeps the table narrow enough to sit beside the summary. */}
                              {showApproval && (
                                <div className="mt-2">
                                  <span className="mb-1 block text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                                    {fc.label('approvalCopy')}
                                    {mandatory.approvalCopy && <span className="text-destructive"> *</span>}
                                  </span>
                                  <FileCell
                                    id={`approval-${line.id}`}
                                    label={`Row ${index + 1} approval copy`}
                                    file={line.approvalCopy}
                                    onChange={(file) => update(line.id, { approvalCopy: file })}
                                    onTooLarge={tooLarge}
                                    invalid={err(e.approval)}
                                  />
                                  {line.approvalUrl && !line.approvalCopy && (
                                    <a href={line.approvalUrl} target="_blank" rel="noopener noreferrer" className="mt-1 block text-[11px] font-bold text-violet-700 hover:underline dark:text-violet-400">
                                      Kept from the earlier voucher
                                    </a>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className={cell}>
                              {phoneLabel(fc.label('partyName'))}
                              {line.requisitionId ? (
                                <>
                                  <b className="block truncate pb-0.5 pt-1.5 text-foreground" title={partyOf(line)}>{partyOf(line) || '—'}</b>
                                  {(cfg.kind === 'transfer' || storedBankOf(payable?.bankDetails)) && (
                                    <PayToText
                                      bank={storedBankOf(payable?.bankDetails) ?? undefined}
                                      none="No bank account on this requisition"
                                      className="pb-0.5 text-[11.5px]"
                                    />
                                  )}
                                </>
                              ) : (
                                <Input
                                  aria-label={`Row ${index + 1} payee`}
                                  placeholder="Payee / party"
                                  value={line.partyName}
                                  className={cn('h-9 rounded-lg', err(e.party) && 'border-destructive')}
                                  onChange={(ev) => update(line.id, { partyName: ev.target.value })}
                                />
                              )}
                              <span className="mt-2 block sm:hidden">{phoneLabel(fc.label('description'))}</span>
                              <Input
                                aria-label={`Row ${index + 1} description`}
                                placeholder="What the payment is for"
                                value={line.description}
                                className={cn('h-8 rounded-lg text-[13px] sm:mt-1.5', err(e.description) && 'border-destructive')}
                                onChange={(ev) => update(line.id, { description: ev.target.value })}
                              />
                              {!line.requisitionId && showDirectDetails && (
                                <DirectPayeeFields
                                  row={index + 1}
                                  value={line}
                                  onChange={(patch) => update(line.id, patch)}
                                  departments={departmentOptions}
                                  projects={projectOptions}
                                  fields={{ department: fc.field('departmentId'), project: fc.field('projectId'), payTo: fc.field('payTo') }}
                                  showErrors={showErrors}
                                />
                              )}
                            </td>
                            <td className={cn(cell, 'whitespace-nowrap pt-4 text-right font-semibold tabular-nums text-muted-foreground max-sm:pt-1 max-sm:text-left', !payable && 'max-sm:hidden')}>
                              {phoneLabel('Due')}
                              {payable ? (
                                <>
                                  {formatInr(payable.balance, 0)}
                                  {payable.status === 'Partially Paid' && <span className="block text-[10px] font-normal max-sm:inline max-sm:pl-1">of {formatInr(payable.netAmount, 0)}</span>}
                                </>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className={cn(cell, 'text-right max-sm:text-left')}>
                              {phoneLabel(`${fc.label('amount')} (₹)`)}
                              <div
                                className={cn(
                                  'flex items-center rounded-lg border bg-card px-2 focus-within:border-violet-600 focus-within:ring-[3px] focus-within:ring-violet-600/15',
                                  (over || err(e.amount)) && 'border-rose-300 bg-rose-50 dark:border-rose-800 dark:bg-rose-950/30',
                                )}
                              >
                                <span aria-hidden className="font-bold text-muted-foreground">₹</span>
                                <input
                                  aria-label={`Row ${index + 1} amount`}
                                  type="number"
                                  inputMode="decimal"
                                  min={0}
                                  step="any"
                                  placeholder="0"
                                  value={line.amount}
                                  className="w-full min-w-0 bg-transparent py-[7px] pl-1.5 text-right font-extrabold tabular-nums text-foreground outline-none"
                                  onChange={(ev) => update(line.id, { amount: ev.target.value })}
                                />
                              </div>
                              {payable && amount > 0 && (
                                <span
                                  className={cn(
                                    'mt-1 inline-block rounded-md px-1.5 py-px text-[11px] font-bold',
                                    over
                                      ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300'
                                      : part
                                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                                        : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
                                  )}
                                >
                                  {over ? 'More than due' : part ? `Part · ${compactInr(payable.balance - amount)} left` : 'Full'}
                                </span>
                              )}
                              {/* Each payee of a transfer batch gets its own UTR from the bank. */}
                              {showUtr && (
                                <>
                                  <span className="mt-2 block sm:hidden">{phoneLabel(fc.label('utr'))}</span>
                                  <Input
                                    aria-label={`Row ${index + 1} UTR number`}
                                    placeholder={mandatory.utrNumber ? 'UTR *' : 'UTR'}
                                    value={line.utr}
                                    className={cn('h-8 rounded-lg font-mono text-[12.5px] sm:mt-1.5', err(e.utr) && 'border-destructive')}
                                    onChange={(ev) => update(line.id, { utr: ev.target.value })}
                                  />
                                </>
                              )}
                            </td>
                            <td className={cn(cell, 'pl-2 pr-[18px] max-sm:absolute max-sm:right-2 max-sm:top-2 max-sm:p-0')}>
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                className="h-[30px] w-[30px] text-muted-foreground hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                                aria-label={`Remove row ${index + 1}`}
                                onClick={() => removeLine(line.id)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    {/* A phone has the voucher total in the summary below; the per-column totals are for the table. */}
                    <tfoot className="max-sm:hidden">
                      <tr className="font-extrabold text-foreground">
                        <td className="bg-muted/40 pl-[18px]" />
                        <td colSpan={2} className="bg-muted/40 px-2.5 py-2.5">
                          Total · {payeeLines.length} payee{payeeLines.length === 1 ? '' : 's'}
                        </td>
                        <td className="bg-muted/40 px-2.5 py-2.5 text-right tabular-nums text-muted-foreground">
                          {formatInr(lines.reduce((sum, line) => sum + (line.requisitionId ? payableById.get(line.requisitionId)?.balance ?? 0 : 0), 0), 0)}
                        </td>
                        <td className="bg-muted/40 px-2.5 py-2.5 text-right tabular-nums">{formatInr(total)}</td>
                        <td className="bg-muted/40 pr-[18px]" />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}

              {messages.length > 0 && (
                <div className="space-y-2 px-4 pb-1 pt-3 sm:px-[18px]">
                  {messages.map((message) => (
                    <div
                      key={message.text}
                      className={cn(
                        'flex flex-wrap items-start gap-2 rounded-xl px-3 py-2 text-[12.5px] font-semibold',
                        message.tone === 'bad' && 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300',
                        message.tone === 'warn' && 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
                        message.tone === 'info' && 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300',
                      )}
                    >
                      {message.tone === 'bad' ? <X aria-hidden className="mt-px h-4 w-4 shrink-0" /> : message.tone === 'warn' ? <AlertTriangle aria-hidden className="mt-px h-4 w-4 shrink-0" /> : <Info aria-hidden className="mt-px h-4 w-4 shrink-0" />}
                      <span className="min-w-0 flex-1">{message.text}</span>
                      {message.action && (
                        <button type="button" className="shrink-0 font-extrabold underline" onClick={message.action.run}>{message.action.label}</button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2 border-t px-4 py-3 sm:px-[18px]">
                <label className="flex min-w-[240px] flex-1 items-center gap-2 rounded-xl border bg-card px-2.5">
                  <Search aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="sr-only">Add a requisition by Reception No.</span>
                  <input
                    value={quickRef}
                    onChange={(e) => setQuickRef(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        quickAdd();
                      }
                    }}
                    placeholder="Type a Reception No. and press Enter"
                    className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none"
                  />
                </label>
                {allowDirect ? (
                  <Button type="button" variant="outline" onClick={addManual}>
                    <Plus className="mr-2 h-4 w-4" />
                    Payment without a requisition
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">Payments without a requisition are switched off in Settings › Field Control › Payment options.</span>
                )}
              </div>
            </section>
          </div>

          {/* ── The voucher as a whole, and issuing it ── */}
          <aside className="min-w-0 overflow-hidden rounded-[20px] border bg-card shadow-sm xl:sticky xl:top-20">
            <header className="px-[18px] pb-2.5 pt-4">
              <p className="text-[11.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">Voucher total</p>
              <p className="text-[30px] font-extrabold leading-tight tracking-tight tabular-nums text-foreground">{formatInr(total, total % 1 ? 2 : 0)}</p>
              <p className="text-xs text-muted-foreground">{total ? rupeesInWords(total) : 'Add a payee to begin'}</p>
            </header>
            <div className="border-t px-[18px] py-3">
              <h2 className="mb-2 text-[11.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">Funds on instrument date</h2>
              {account && funds ? (
                <>
                  <div className="flex items-center gap-2.5">
                    <Tile colours={colourOf(account.id)} size={30} />
                    <span className="min-w-0 flex-1">
                      <b className="block truncate text-[13px] text-foreground">{accountLabel(account)}</b>
                      <span className="block text-[11.5px] text-muted-foreground">{fundsLabel} {formatInr(funds.onDate, 0)}</span>
                    </span>
                    <span className={cn('shrink-0 text-right font-extrabold tabular-nums', overBy > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-foreground')}>
                      {formatInr(remaining ?? 0, 0)}
                      <span className="block text-[11px] font-semibold text-muted-foreground">{funds.lowestAhead ? `left on ${formatDay(funds.lowestDay)}` : 'left after'}</span>
                    </span>
                  </div>
                  <div aria-hidden className="mt-2.5 h-2 overflow-hidden rounded bg-muted">
                    <div
                      className={cn('h-full rounded', overBy > 0 ? 'bg-rose-600' : 'bg-gradient-to-r from-violet-400 to-violet-600')}
                      style={{ width: `${funds.lowest > 0 ? Math.min(100, (total / funds.lowest) * 100) : total > 0 ? 100 : 0}%`, minWidth: total ? 3 : 0 }}
                    />
                  </div>
                  {funds.lowestAhead && (
                    <p className="mt-2 text-[11.5px] text-muted-foreground">
                      Post-dated cheques bring the account down to {formatInr(funds.lowest, 0)} on {formatDay(funds.lowestDay)}; the voucher has to fit under that.
                    </p>
                  )}
                </>
              ) : (
                <p className="text-[12.5px] text-muted-foreground">{account ? 'Pick a date on or after the account’s opening date.' : 'Select a bank account in step 1.'}</p>
              )}
            </div>

            {cfg.kind === 'cheque' && (
              <div className="border-t px-[18px] pb-4 pt-3">
                <h2 className="mb-2 text-[11.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">Cheque preview</h2>
                <div
                  className="keep-light relative overflow-hidden rounded-xl border border-indigo-200 px-3.5 py-3 text-[11px] text-slate-800"
                  style={{ background: 'repeating-linear-gradient(135deg, #ffffff00 0 8px, #ffffff55 8px 9px), linear-gradient(120deg, #e0f2fe, #ede9fe 60%, #fce7f3)' }}
                  aria-label="Cheque preview"
                >
                  <div className="flex items-start gap-2.5">
                    <span aria-hidden className="mt-1 shrink-0 -rotate-12 border-y-[1.5px] border-rose-700 px-1 text-[9px] font-extrabold leading-tight text-rose-700">A/c Payee</span>
                    <span className="min-w-0 flex-1 text-xs font-extrabold">
                      <span className="block truncate">{account?.bankName || 'Bank name'}</span>
                      <span className="block truncate text-[10px] font-semibold text-slate-500">{account?.branch ? `${account.branch} Branch` : 'Branch'}</span>
                    </span>
                    <span className="shrink-0 rounded border border-slate-400 bg-white/70 px-1.5 py-px font-mono text-[10.5px] tracking-[0.2em]">{dateDigits || 'DDMMYYYY'}</span>
                  </div>
                  <div className="mt-3.5 flex min-h-[20px] items-end gap-1.5 border-b border-slate-400 pb-px">
                    <span className="whitespace-nowrap text-[10px] text-slate-500">Pay</span>
                    <span className="truncate font-serif text-[15px] italic leading-none text-blue-900">{singlePayee || (payeeLines.length > 1 ? 'As per covering letter' : '')}</span>
                  </div>
                  <div className="mt-2.5 flex min-h-[20px] items-end gap-1.5 border-b border-slate-400 pb-px">
                    <span className="whitespace-nowrap text-[10px] text-slate-500">Rupees</span>
                    <span className="line-clamp-2 min-w-0 font-serif text-[12.5px] italic leading-tight text-blue-900">{chequeWords}</span>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate font-mono text-[10px] tracking-[0.12em] text-slate-600">
                      {cfg.instrumentLabel} {instrumentNo.trim() || '——'}
                    </span>
                    <span className="shrink-0 rounded border-[1.5px] border-slate-500 bg-white px-2 py-0.5 text-[13px] font-extrabold tabular-nums">₹ {chequeFigure}</span>
                  </div>
                </div>
              </div>
            )}

            <div className="border-t px-[18px] py-3">
              <h2 className="mb-2 text-[11.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">Before you issue</h2>
              <ul className="space-y-1">
                {checks.map((check) => (
                  <li key={check.text} className="flex items-center gap-2 py-0.5 text-[12.5px] font-semibold text-foreground">
                    <span
                      aria-hidden
                      className={cn(
                        'flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full',
                        check.ok ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300',
                      )}
                    >
                      {check.ok ? <Check className="h-[11px] w-[11px]" strokeWidth={3} /> : <X className="h-[11px] w-[11px]" strokeWidth={3} />}
                    </span>
                    <span className="sr-only">{check.ok ? 'Done:' : 'Not yet:'}</span>
                    {check.text}
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex flex-col gap-2 border-t px-[18px] pb-[18px] pt-3.5">
              <Button
                onClick={() => void issue()}
                disabled={issueBlocked}
                className="h-11 gap-2 border-0 bg-gradient-to-r from-teal-700 via-blue-600 to-violet-600 text-white shadow-md hover:opacity-95"
              >
                {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                Issue voucher{payeeLines.length > 1 ? ` (${payeeLines.length} payees)` : ''}
                <span className="ml-1 hidden rounded border border-white/50 px-1 text-[10.5px] font-semibold opacity-85 sm:inline">Ctrl ↵</span>
              </Button>
              <div className="flex gap-2">
                <Button variant="outline" className="flex-1" onClick={saveDraft} disabled={isSaving || !lines.some(hasContent)}>
                  Save draft
                </Button>
                {lastIssued ? (
                  <Button asChild variant="outline" className="flex-1">
                    <Link href={voucherPrintHref(lastIssued.id)} target="_blank" rel="noopener noreferrer" prefetch={false}>
                      <Printer className="mr-1.5 h-4 w-4" />
                      Print voucher
                    </Link>
                  </Button>
                ) : (
                  <Button variant="outline" className="flex-1" disabled title="Available once the voucher is issued">
                    <Printer className="mr-1.5 h-4 w-4" />
                    Print voucher
                  </Button>
                )}
              </div>
            </div>
          </aside>
        </div>
      </div>

      {/* ── Requisition picker ── */}
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent size="xl" className="hr-mobile-dialog gap-0 overflow-hidden p-0 sm:max-h-[90dvh]">
          <DialogHeader className="hr-dialog-header flex-row items-center gap-3 space-y-0 border-b px-[18px] py-4 pr-12 text-left">
            <Tile colours={['#fdba74', '#ea580c']} size={38}>
              <ListPlus className="h-[18px] w-[18px]" />
            </Tile>
            <div className="min-w-0">
              <DialogTitle>Requisitions waiting for payment</DialogTitle>
              <DialogDescription>Processed for Payment in Daily Requisition. Each is added for the amount still due.</DialogDescription>
            </div>
          </DialogHeader>
          <div className="flex flex-wrap gap-2 border-b px-[18px] py-2.5">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input aria-label="Search requisitions" placeholder="Search payee, project, reception no…" value={pickerSearch} className="pl-8" onChange={(e) => setPickerSearch(e.target.value)} />
            </div>
            <Select value={pickerProject} onValueChange={setPickerProject}>
              <SelectTrigger className="w-full sm:w-52" aria-label="Project"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All projects</SelectItem>
                {projects.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
            {pickerDepartments.length > 0 && (
              <Select value={pickerDepartment} onValueChange={setPickerDepartment}>
                <SelectTrigger className="w-full sm:w-44" aria-label="Department"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All departments</SelectItem>
                  {pickerDepartments.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            <Button
              variant="outline"
              onClick={() =>
                setPicked((prev) => {
                  const next = new Set(prev);
                  pickerRows.forEach((p) => {
                    if (!linkedIds.has(p.id)) next.add(p.id);
                  });
                  return next;
                })
              }
            >
              Select all
            </Button>
          </div>
          <div className="hr-dialog-body min-h-0 flex-1 overflow-y-auto p-0 sm:max-h-[55dvh]">
            {pickerRows.map((p) => {
              const onVoucher = linkedIds.has(p.id);
              const selected = picked.has(p.id);
              const days = waitingDays(p.date);
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={onVoucher}
                  aria-pressed={selected}
                  onClick={() =>
                    setPicked((prev) => {
                      const next = new Set(prev);
                      if (next.has(p.id)) next.delete(p.id);
                      else next.add(p.id);
                      return next;
                    })
                  }
                  className={cn(
                    'grid w-full grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3 border-b px-[18px] py-2.5 text-left hover:bg-muted/40 disabled:pointer-events-none disabled:opacity-45 sm:grid-cols-[28px_140px_minmax(0,1fr)_110px_100px]',
                    selected && 'bg-violet-50 dark:bg-violet-950/30',
                  )}
                >
                  <span aria-hidden className={cn('flex h-[18px] w-[18px] items-center justify-center rounded-[5px] border-2', selected ? 'border-violet-600 bg-violet-600 text-white' : 'border-slate-300 dark:border-slate-600')}>
                    {selected && <Check className="h-[11px] w-[11px]" strokeWidth={3.2} />}
                  </span>
                  <span className="hidden min-w-0 sm:block">
                    <b className="block truncate font-mono text-xs text-foreground">{p.receptionNo}</b>
                    <span className={cn('block text-[11.5px]', days !== null && days > 90 ? 'font-bold text-rose-600 dark:text-rose-400' : 'text-muted-foreground')}>
                      {days !== null ? `Waiting ${days} day${days === 1 ? '' : 's'}` : p.dateText}
                    </span>
                  </span>
                  <span className="min-w-0">
                    <b className="block truncate text-[13px] text-foreground">{p.partyName || '—'}</b>
                    <span className="block truncate text-[11.5px] text-muted-foreground">
                      <span className="font-mono sm:hidden">{p.receptionNo} · </span>
                      {[p.departmentName, p.projectName, p.description].filter((part) => part && part !== '—').join(' · ')}
                    </span>
                  </span>
                  <span className="hidden text-xs text-muted-foreground sm:block">{onVoucher ? 'Already added' : p.status === 'Partially Paid' ? 'Part paid' : ''}</span>
                  <b className="text-right tabular-nums text-foreground">{formatInr(p.balance, 0)}</b>
                </button>
              );
            })}
            {pickerRows.length === 0 && <p className="px-[18px] py-10 text-center text-sm text-muted-foreground">No requisitions match.</p>}
          </div>
          <DialogFooter className="hr-dialog-footer items-center gap-2 border-t px-[18px] py-3 sm:justify-between">
            <p className="text-sm font-bold text-foreground">{picked.size ? `${picked.size} selected · ${formatInr(pickedTotal, 0)}` : 'Nothing selected'}</p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setPickerOpen(false)}>Cancel</Button>
              <Button onClick={addPicked} disabled={picked.size === 0}>
                <ListPlus className="mr-2 h-4 w-4" />
                Add {picked.size || ''} selected
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The form reads ?requisitions= with useSearchParams, which needs a Suspense boundary above it. */
export default function NewPaymentPage() {
  return (
    <Suspense fallback={<BankPageSkeleton kpis={0} blocks={1} />}>
      <NewPaymentForm />
    </Suspense>
  );
}
