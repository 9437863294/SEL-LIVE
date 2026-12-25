

'use client';
export const dynamic = 'force-dynamic';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Building2, CheckCircle2, Info, Loader2, ReceiptIndianRupee, Send, Sparkles, ShieldAlert } from 'lucide-react';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import { storage } from '@/lib/firebase-storage';
import { collection, getDocs, doc, query, runTransaction, getDoc, where } from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { Department, Project, SerialNumberConfig, AccountHead, SubAccountHead, ExpenseRequest, DailyRequisitionEntry } from '@/lib/types';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { format } from 'date-fns';
import { Form, FormControl, FormField } from '@/components/ui/form';
import { logUserActivity } from '@/lib/activity-logger';
import { useState, useEffect, useMemo, useCallback } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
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
import { ExpenseBadge } from '@/components/expenses/page-header';
import { useExpensesSettings } from '@/components/expenses/use-expenses-settings';
import { useExpensesActor } from '@/components/expenses/use-expenses-actor';
import type { ActionContext, ActionDecision } from '@/lib/expenses-roles';
import { findDuplicateRequest, resolveFormField, toIsoStamp } from '@/lib/expenses-settings';
import { allocateRequestNos, numbersInUse } from '@/lib/expenses-import';
import { copyOfRequest } from '@/lib/expenses-my-requests';
import type { BilledRequest, DuplicateBill } from '@/lib/expenses-duplicate-bill';
import { requisitionsByRequestNo } from '@/lib/requisition-progress';
import { DuplicateBillDialog, findRaisedBill } from '@/components/expenses/duplicate-bill';
import { LoadError } from '@/components/expenses/load-error';
import { RequestSavedPanel } from '@/components/expenses/request-saved-panel';
import { BillScanBox, useBillReader, useBillScanReady } from '@/components/shared/bill-scan';
import { PageHeader } from '@/components/shared/page-header';
import { fillFromBill, type BillScan, type BillScanNotice } from '@/lib/bill-scan';
import { EXPENSE_SCAN_FIELDS, EXPENSE_SCAN_LABELS, EXPENSE_SCAN_START, expenseFromScan, withoutDoubleGst, type ExpenseScanField } from '@/lib/expenses-bill-scan';
import { StatutorySection, type StatutoryValue } from '@/components/expenses/statutory-section';
import {
  ExpenseRequestFields,
  buildExpenseFormSchema,
  findRecordedParty,
  type ExpenseFormValues,
} from '@/components/expenses/expense-request-fields';
import { FieldItem, FieldLabel, FieldNote, money, xr } from '@/components/expenses/expense-form-ui';
import { cn } from '@/lib/utils';
import { useBillRegistration } from '@/components/expenses/bill-registration';
import { useGstRegistrations } from '@/components/expenses/use-gst-registrations';
import { BankDetailsSection } from '@/components/expenses/bank-details-section';
import { EMPTY_BANK_VALUE, bankErrors, bankIsForParty, toStoredBank, type ExpenseBankValue } from '@/lib/expenses-bank';
import {
  EMPTY_STATUTORY,
  buildExpenseStatutory,
  computeStatutory,
  hasStatutory,
  statutoryErrors,
  type GstType,
} from '@/lib/statutory';

const BILL_SCAN_ENDPOINT = '/api/expenses/bill-scan';

const UPLOAD_LIMIT_MS = 90_000;

async function uploadBill(file: File, requestId: string): Promise<{ name: string; url: string }> {
  try {
    const target = storageRef(storage, `expense-requests/${requestId}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`);
    const upload = uploadBytes(target, file, { contentType: file.type || undefined }).then(async () => ({ name: file.name, url: await getDownloadURL(target) }));
    // Storage keeps retrying for ten minutes on a lost connection, with Save turning all the while.
    return await Promise.race([upload, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('The upload took too long.')), UPLOAD_LIMIT_MS))]);
  } catch (error) {
    console.error('Could not upload the bill:', error);
    throw new Error('The bill could not be uploaded, so nothing was saved. Try again, or remove the bill from the form.');
  }
}

function NewExpenseRequestForm() {
  const { toast } = useToast();
  const { user } = useAuth();
  const { isLoading: isAuthLoading } = useAuthorization();
  // The module's own assignment is part of the answer, so the refusal below has to wait for it:
  // `assigned-only` can name someone the permission map does not, and showing Access Denied for the
  // moment before the assignment arrives would turn their own page into a locked door.
  const { may, withinViewLimit, canViewDepartment, isLoading: isActorLoading } = useExpensesActor();

  /**
   * Raising, kept to the departments Settings › User Roles places the user in: someone named for
   * particular departments is not offered the others, whatever their role says — the same limit
   * that keeps the other departments' registers and reports from them.
   */
  const mayRaise = useCallback(
    (context: ActionContext): ActionDecision =>
      context.departmentId && !withinViewLimit(context.departmentId)
        ? {
            allowed: false,
            basis: 'none',
            mode: 'assigned-only',
            reason: 'You are assigned to other departments in Expenses › Settings › User Roles.',
          }
        : may('raise-request', context),
    [may, withinViewLimit],
  );
  const { settings } = useExpensesSettings();
  const searchParams = useSearchParams();

  /** Labels, help text and required-ness come from Settings › Field Control. */
  const fieldFor = (key: Parameters<typeof resolveFormField>[1]) => resolveFormField(settings, key);

  const departmentIdFromUrl = searchParams?.get('departmentId') ?? null;
  /**
   * `?amount=` is typed by whoever built the link. `parseFloat('')` and `parseFloat('abc')` are
   * both `NaN`, which React warns about on the amount box and which Zod then rejects with "expected
   * number, received nan" rather than with anything a user can act on — so an unreadable figure is
   * treated as no figure at all.
   */
  const amountFromUrl = (() => {
    const raw = searchParams?.get('amount');
    if (!raw) return null;
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  })();
  const projectIdFromUrl = searchParams?.get('projectId') ?? null;
  // A request is kept in capital letters, whatever spelling the link that opened it carried.
  const partyNameFromUrl = searchParams?.get('partyName')?.toUpperCase() ?? null;
  const descriptionFromUrl = searchParams?.get('description')?.toUpperCase() ?? null;

  /** An earlier request to start from (`?copy=`): My requests, and the details dialog's Copy. */
  const copyId = searchParams?.get('copy') ?? null;

  const [isSaving, setIsSaving] = useState(false);
  const [isLoadingData, setIsLoadingData] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  /** Goes up by one each time "Try again" is pressed. */
  const [loadAttempt, setLoadAttempt] = useState(0);
  /** The request just saved, shown in place of the form until another is raised. */
  const [savedRequest, setSavedRequest] = useState<ExpenseRequest | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [accountHeads, setAccountHeads] = useState<AccountHead[]>([]);
  const [subAccountHeads, setSubAccountHeads] = useState<SubAccountHead[]>([]);
  /** Party names already on an expense request or a requisition — what "existing" means for the party rule. */
  const [recordedPartyNames, setRecordedPartyNames] = useState<string[]>([]);
  /** Every request number in use in any department, so a new one never repeats one imported from a file. */
  const [recordedRequestNos, setRecordedRequestNos] = useState<string[]>([]);
  /** What the duplicate-request check compares against (Settings › Data Control). */
  const [recentRequests, setRecentRequests] = useState<(BilledRequest & Pick<ExpenseRequest, 'requestNo' | 'partyName' | 'amount' | 'createdAt'>)[]>([]);
  /** Requests whose requisition was cancelled: their bills may be raised again. */
  const [cancelledNos, setCancelledNos] = useState<ReadonlySet<string>>(new Set());
  /** The request a `?copy=` link names, once loaded, until it has been put on the form. */
  const [copySource, setCopySource] = useState<ExpenseRequest | null>(null);
  /** A save stopped because its bill is already on another request. */
  const [billMatch, setBillMatch] = useState<{ data: ExpenseFormValues; match: DuplicateBill<BilledRequest> } | null>(null);
  /** A save waiting on the user to confirm it is not a repeat of `match`. */
  const [pendingDuplicate, setPendingDuplicate] = useState<{ data: ExpenseFormValues; match: { requestNo: string; createdAt: string } } | null>(null);
  const [previewRequestNo, setPreviewRequestNo] = useState('Generating...');
  const [timestamp, setTimestamp] = useState('');

  /** GST & TDS (Statutory section). Optional; stored on the request only when something is entered. */
  const [statutory, setStatutory] = useState<StatutoryValue>(EMPTY_STATUTORY);
  const [showStatutoryErrors, setShowStatutoryErrors] = useState(false);
  const [statutoryKey, setStatutoryKey] = useState(0);

  /**
   * Where the payment goes (Bank details section). Optional; filled from the Employee module when
   * the party is an employee and editable either way. Stored on the request only when entered.
   */
  const [bank, setBank] = useState<ExpenseBankValue>(EMPTY_BANK_VALUE);
  const [showBankErrors, setShowBankErrors] = useState(false);
  /** The party is being looked up in the Employee module: Save waits, so it never goes with another's account. */
  const [checkingBank, setCheckingBank] = useState(false);
  const [bankKey, setBankKey] = useState(0);

  const form = useForm<ExpenseFormValues>({
    resolver: zodResolver(buildExpenseFormSchema(settings, recordedPartyNames)),
    defaultValues: {
      departmentId: departmentIdFromUrl || '',
      projectId: projectIdFromUrl || '',
      amount: amountFromUrl ?? 0,
      headOfAccount: '',
      subHeadOfAccount: '',
      remarks: '',
      description: descriptionFromUrl || '',
      partyName: partyNameFromUrl || '',
    },
  });

  /**
   * This page had no permission check of its own — it trusted the links that lead to it, and a
   * typed URL reached the form regardless. Only departments the user may raise a request in are
   * offered, and a `?departmentId=` naming one they may not is refused.
   *
   * Who may raise one is the `Create` grant on the department plus, where an administrator has set
   * one up, the module's own assignment for `raise-request` (Settings › User Roles) — which can
   * differ per department and above an amount, so the figure on the form is part of the question.
   * With nothing configured this is the `can(...)` check it replaces, verbatim.
   */
  const watchedDepartmentId = form.watch('departmentId');
  const watchedAmount = Number(form.watch('amount')) || 0;

  const creatableDepartments = useMemo(
    () => departments.filter(dept => mayRaise({ departmentId: dept.id, amount: watchedAmount }).allowed),
    [departments, mayRaise, watchedAmount],
  );

  /**
   * Reaching the page is deliberately not an amount question — denying the form before a figure
   * has been typed would leave nowhere to type one. The amount narrows the dropdown above.
   */
  const raisableDepartments = useMemo(
    () => departments.filter(dept => mayRaise({ departmentId: dept.id }).allowed),
    [departments, mayRaise],
  );

  const canUseUrlDepartment = departmentIdFromUrl
    ? mayRaise({ departmentId: departmentIdFromUrl }).allowed
    : true;

  const isDenied =
    !isAuthLoading && !isActorLoading && !isLoadingData && (!canUseUrlDepartment || raisableDepartments.length === 0);

  /** The verdict for what is on the form now — the Save button's state and the words for a refusal. */
  const raiseDecision = watchedDepartmentId
    ? mayRaise({ departmentId: watchedDepartmentId, amount: watchedAmount })
    : null;

  useEffect(() => {
    const fetchData = async () => {
      setIsLoadingData(true);
      try {
        const [deptsSnap, projectsSnap, headsSnap, subHeadsSnap, expensesSnap, requisitions] = await Promise.all([
          getDocs(collection(db, 'departments')),
          getDocs(collection(db, 'projects')),
          getDocs(collection(db, 'accountHeads')),
          getDocs(collection(db, 'subAccountHeads')),
          getDocs(collection(db, 'expenseRequests')),
          // Only adds party names and says which bills were cancelled, so someone who may not read
          // Daily Requisition can still raise a request.
          getDocs(collection(db, 'dailyRequisitions')).then(
            snap => snap.docs.map(entry => entry.data() as DailyRequisitionEntry),
            error => {
              console.warn('Daily Requisition could not be read; its party names are not offered:', error);
              return [] as DailyRequisitionEntry[];
            },
          ),
        ]);
        setDepartments(deptsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Department)));
        setProjects(projectsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Project)));
        setAccountHeads(headsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as AccountHead)));
        setSubAccountHeads(
          subHeadsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as SubAccountHead)).sort((a, b) => a.name.localeCompare(b.name))
        );
        const existingExpenses = expensesSnap.docs.map(doc => ({ ...(doc.data() as ExpenseRequest), id: doc.id }));
        const existingExpenseParties = existingExpenses.map(expense => expense.partyName);
        const existingRequisitionParties = requisitions.map(requisition => requisition.partyName);
        // Offered in capitals, as a new request saves them — one entry for a name recorded in
        // several cases ("Ramesh Traders", "RAMESH TRADERS"), which the party rule treats as one party.
        const uniquePartyNames = [
          ...new Set(
            [...existingExpenseParties, ...existingRequisitionParties]
              .map(name => String(name ?? '').replace(/\s+/g, ' ').trim().toUpperCase())
              .filter(Boolean),
          ),
        ].sort();
        setRecordedPartyNames(uniquePartyNames);
        setRecordedRequestNos(existingExpenses.map(expense => expense.requestNo).filter(Boolean));
        setRecentRequests(
          existingExpenses.map(({ id, requestNo, partyName, amount, createdAt, statutory }) => ({
            id,
            requestNo,
            partyName,
            amount,
            createdAt,
            ...(statutory?.invoiceNo ? { statutory: { invoiceNo: statutory.invoiceNo, gstNo: statutory.gstNo } } : {}),
          })),
        );
        setCancelledNos(
          new Set(
            [...requisitionsByRequestNo(requisitions)].filter(([, requisition]) => requisition.status === 'Cancelled').map(([no]) => no),
          ),
        );
        if (copyId) {
          const source = existingExpenses.find(expense => expense.id === copyId);
          if (source) setCopySource(source);
          else toast({ title: 'Nothing to copy', description: 'The request this link names was not found.', variant: 'destructive' });
        }
        setLoadFailed(false);
      } catch (error) {
        console.error('Could not load the New Request form:', error);
        setLoadFailed(true);
      }
      setIsLoadingData(false);
    };
    fetchData();
  }, [toast, loadAttempt, copyId]);

  useEffect(() => {
    form.setValue('departmentId', departmentIdFromUrl || '');
    form.setValue('projectId', projectIdFromUrl || '');
    form.setValue('amount', amountFromUrl ?? 0);
    form.setValue('partyName', partyNameFromUrl || '');
    form.setValue('description', descriptionFromUrl || '');
  }, [departmentIdFromUrl, projectIdFromUrl, amountFromUrl, partyNameFromUrl, descriptionFromUrl, form]);

  // Runs after the link's own values above, once, when both the request and the person's rights are
  // known: only a request they raised or may see is copied, into a department they may raise in.
  useEffect(() => {
    if (!copySource || isLoadingData || isAuthLoading || isActorLoading) return;
    setCopySource(null);
    if (copySource.generatedByUserId !== user?.id && !canViewDepartment(copySource.departmentId)) {
      toast({ title: 'Not copied', description: 'That request belongs to a department you cannot see.', variant: 'destructive' });
      return;
    }
    const headNames = new Map(accountHeads.map(head => [head.id, head.name]));
    const copy = copyOfRequest(copySource, {
      departmentIds: raisableDepartments.map(department => department.id),
      projectIds: projects.map(project => project.id),
      subHeads: subAccountHeads.map(subHead => ({ name: subHead.name, head: headNames.get(subHead.headId) ?? '' })),
    });
    setSavedRequest(null);
    form.reset(copy.values);
    setStatutory(copy.statutory);
    setStatutoryKey(key => key + 1);
    setBank(copy.bank);
    setBankKey(key => key + 1);
    toast({
      title: `Copied from ${copySource.requestNo || 'an earlier request'}`,
      description: 'Check the amount, and enter the invoice number and date of the new bill.',
    });
  }, [
    copySource, isLoadingData, isAuthLoading, isActorLoading, user?.id, canViewDepartment,
    accountHeads, subAccountHeads, projects, raisableDepartments, form, toast,
  ]);

  useEffect(() => {
    const generatePreviewId = async () => {
      const deptId = form.getValues('departmentId');
      if (!deptId) {
        setPreviewRequestNo('Select a department first');
        return;
      }
      try {
        const configRef = doc(db, 'departmentSerialConfigs', deptId);
        const configDoc = await getDoc(configRef);
        if (configDoc.exists()) {
          // Formatted exactly as the save will format it, stepping over numbers already in use.
          const { requestNos } = allocateRequestNos(configDoc.data() as SerialNumberConfig, 1, recordedRequestNos);
          setPreviewRequestNo(requestNos[0]);
        } else {
          setPreviewRequestNo('Config not found');
        }
      } catch (error) {
        setPreviewRequestNo('Error generating ID');
      }
    };
    generatePreviewId();
    setTimestamp(format(new Date(), 'dd MMM yyyy, HH:mm'));
  }, [form, form.watch('departmentId'), recordedRequestNos]);

  /** Settings › Data Control › "Capture GST & TDS on new requests". Off hides the section and ignores anything in it. */
  const captureStatutory = settings.data.gstTdsCapture;

  /**
   * Which of the company's GST registrations this request belongs to — chosen in the section, else
   * worked out from the project or department it is raised for (src/lib/gst-registrations.ts). Its
   * state is what the CGST + SGST vs IGST check is judged against, here as in the section.
   */
  const bill = useBillRegistration({
    gstRegistrationId: statutory.gstRegistrationId,
    projectId: form.watch('projectId'),
    departmentId: form.watch('departmentId'),
  });

  /** The bill the form was filled from, uploaded with the request when it is saved. */
  const [billFile, setBillFile] = useState<File | null>(null);
  /** What the last bill read put in each box, so another bill replaces it and never mixes with it. */
  const [fromBill, setFromBill] = useState<Partial<Record<ExpenseScanField, string>>>({});
  const { doc: gst } = useGstRegistrations();

  const fillFrom = (scan: BillScan): BillScanNotice => {
    const bill = expenseFromScan(scan, {
      captureGst: captureStatutory,
      restrictParty: settings.data.restrictPartyToExisting,
      recordedParties: recordedPartyNames,
      partiesByGstin: recentRequests.map(request => ({ gstNo: request.statutory?.gstNo ?? '', partyName: request.partyName })).filter(entry => entry.gstNo),
      registrations: gst.registrations,
    });
    const now = form.getValues();
    const current: Record<ExpenseScanField, string> = {
      partyName: now.partyName ?? '',
      subHeadOfAccount: now.subHeadOfAccount ?? '',
      amount: Number(now.amount) ? String(Number(now.amount)) : '',
      description: now.description ?? '',
      remarks: now.remarks ?? '',
      gstType: statutory.gstType,
      gstRate: statutory.gstRate ? String(statutory.gstRate) : '',
      invoiceNo: statutory.invoiceNo,
      invoiceDate: statutory.invoiceDate,
      gstNo: statutory.gstNo,
      hsnSac: statutory.hsnSac,
      reverseCharge: statutory.reverseCharge ? 'yes' : '',
      gstRegistrationId: statutory.gstRegistrationId ?? '',
    };
    const { read, warnings } = withoutDoubleGst(bill, current, fromBill);
    // A box hidden in Field Control is never filled behind the person's back.
    for (const key of ['partyName', 'description', 'remarks'] as const) if (!fieldFor(key).visible) delete read[key];
    const { values, filled, kept } = fillFromBill(current, EXPENSE_SCAN_START, read, fromBill);
    const checked = { shouldValidate: form.formState.isSubmitted };
    form.setValue('partyName', values.partyName, checked);
    form.setValue('amount', Number(values.amount) || 0, checked);
    form.setValue('description', values.description, checked);
    form.setValue('remarks', values.remarks, checked);
    if (values.subHeadOfAccount !== current.subHeadOfAccount) {
      const subHead = subAccountHeads.find(entry => entry.name === values.subHeadOfAccount);
      form.setValue('subHeadOfAccount', subHead?.name ?? '', checked);
      form.setValue('headOfAccount', accountHeads.find(head => head.id === subHead?.headId)?.name ?? '', checked);
    }
    setStatutory(previous => ({
      ...previous,
      gstType: values.gstType as GstType,
      gstRate: Number(values.gstRate) || 0,
      invoiceNo: values.invoiceNo,
      invoiceDate: values.invoiceDate,
      gstNo: values.gstNo,
      hsnSac: values.hsnSac,
      reverseCharge: values.reverseCharge === 'yes',
      gstRegistrationId: values.gstRegistrationId,
    }));
    setFromBill(Object.fromEntries(filled.map(key => [key, values[key]])));
    const named = (keys: readonly ExpenseScanField[]) => [
      // Only what a person sees: "no GST" on a plain bill is not something that was filled.
      ...new Set(keys.filter(key => values[key] !== EXPENSE_SCAN_START[key]).map(key => EXPENSE_SCAN_LABELS[key])),
    ];
    const doubtful: Partial<Record<ExpenseScanField, BillScan['unclear'][number][]>> = {
      partyName: ['vendorName'],
      amount: ['totalAmount', 'taxableAmount'],
      gstRate: ['gstAmount', 'gstRate'],
      gstNo: ['vendorGstin'],
      invoiceNo: ['billNumber'],
      invoiceDate: ['billDate'],
      hsnSac: ['hsnSac'],
      description: ['description', 'accountNumber', 'periodStart', 'periodEnd'],
      remarks: ['dueDate'],
    };
    return { filled: named(filled), kept: named(kept), unclear: named(filled.filter(key => doubtful[key]?.some(entry => scan.unclear.includes(entry)))), warnings };
  };
  const canReadBill = useBillScanReady(BILL_SCAN_ENDPOINT, settings.data.billScanning);
  const reader = useBillReader({
    endpoint: BILL_SCAN_ENDPOINT,
    fields: { departmentId: watchedDepartmentId },
    onFile: setBillFile,
    onRead: fillFrom,
  });

  const handleSave = async (data: ExpenseFormValues, confirmed: { repeat?: boolean; bill?: boolean } = {}) => {
    if (!user) {
      toast({ title: 'Authentication Error', description: 'You must be logged in.', variant: 'destructive' });
      return;
    }
    // Checked again here, against the department and the amount being saved: the button is not the
    // gate, and an amount-banded assignment is only knowable once the figure is known.
    const decision = mayRaise({
      departmentId: data.departmentId,
      amount: Number(data.amount) || 0,
    });
    if (!decision.allowed) {
      toast({
        title: 'Not permitted',
        description:
          decision.mode === 'roles-only'
            ? 'You do not have permission to raise a request for that department.'
            : decision.reason,
        variant: 'destructive',
      });
      return;
    }
    // The request amount is the taxable value; GST and deductions are worked out on it.
    const taxable = Number(data.amount) || 0;
    // The registration chosen on the bill is kept on the request itself, not inside its statutory
    // block; '' leaves the attribution chain to decide it afresh wherever the bill is read.
    const { gstRegistrationId: chosenRegistrationId = '', ...statutoryInput } = statutory;
    const withStatutory = captureStatutory && hasStatutory(statutoryInput);
    if (withStatutory) {
      const problems = Object.values(statutoryErrors(taxable, statutoryInput, bill.companyStateCode));
      if (problems.length) {
        setShowStatutoryErrors(true);
        toast({ title: 'Check the GST & TDS details', description: problems[0], variant: 'destructive' });
        return;
      }
    }
    if (checkingBank) {
      toast({ title: 'Checking the bank details', description: 'The party is being looked up in the Employee module. Save again in a moment.' });
      return;
    }
    // Checked at the save itself, whatever the section did: an account goes only with its own party.
    if (!bankIsForParty(bank, data.partyName)) {
      toast({
        title: 'Check the bank details',
        description: `The bank account on the form was entered for ${bank.forParty || 'another party'}, not ${data.partyName || 'this request'}.`,
        variant: 'destructive',
      });
      return;
    }
    const bankProblems = Object.values(bankErrors(bank));
    if (bankProblems.length) {
      setShowBankErrors(true);
      toast({ title: 'Check the bank details', description: bankProblems[0], variant: 'destructive' });
      return;
    }
    // Settings › Data Control › "Same bill on another request": one invoice from one supplier is
    // paid once. Asked again even after "Save anyway" when the setting is to stop.
    const billCheck = settings.data.duplicateBillCheck;
    if (withStatutory && billCheck !== 'off' && !(confirmed.bill && billCheck === 'warn')) {
      setIsSaving(true);
      const match = await findRaisedBill(
        { partyName: data.partyName ?? '', invoiceNo: statutoryInput.invoiceNo, gstNo: statutoryInput.gstNo },
        recentRequests,
        requestNo => cancelledNos.has(requestNo),
      );
      setIsSaving(false);
      if (match) {
        setBillMatch({ data, match });
        return;
      }
    }
    // Settings › Data Control › "Warn on a repeat request within N days": the same party for the
    // same amount recently is usually the same bill raised twice, so ask before saving it. Someone
    // who has just been asked about the bill itself is not asked again.
    if (!confirmed.repeat && !confirmed.bill) {
      const match = findDuplicateRequest(
        recentRequests,
        { partyName: data.partyName, amount: taxable },
        settings.data.duplicateRequestWarningDays,
      );
      if (match) {
        setPendingDuplicate({ data, match: { requestNo: match.requestNo || 'an earlier request', createdAt: toIsoStamp(match.createdAt) ?? '' } });
        return;
      }
    }
    setIsSaving(true);
    try {
      const selectedDept = departments.find(d => d.id === data.departmentId);
      if (!selectedDept) throw new Error('Selected department not found.');

      // With parties restricted, a name typed in another case or spacing is saved in the spelling
      // already on record, so the party ledger does not split one party in two.
      const partyName =
        (settings.data.restrictPartyToExisting && data.partyName
          ? findRecordedParty(data.partyName, recordedPartyNames)
          : undefined) ?? data.partyName ?? '';

      // A field hidden under Field Control is saved empty — that is what hiding it means, and the
      // form no longer shows it, so a value could otherwise only have come from the query string.
      // Saved in capital letters, as the form shows them — whatever arrived by a link or a paste.
      const shown = (key: Parameters<typeof resolveFormField>[1], value: string) =>
        fieldFor(key).visible ? value.trim().toUpperCase() : '';
      const savedPartyName = shown('partyName', partyName);
      const savedBank = toStoredBank(bank);

      // A field the configuration has made optional arrives as undefined, which Firestore rejects
      // — and a request whose remarks are missing should read as empty, not as absent.
      const requestFields = {
        ...data,
        partyName: savedPartyName,
        description: shown('description', data.description ?? ''),
        remarks: shown('remarks', data.remarks ?? ''),
        generatedByDepartment: selectedDept.name,
        generatedByUser: user?.name || 'Unknown',
        generatedByUserId: user?.id || 'Unknown',
        receptionNo: '',
        receptionDate: '',
        createdAt: new Date().toISOString(),
        gstRegistrationId: chosenRegistrationId,
        ...(withStatutory ? { statutory: buildExpenseStatutory(taxable, statutoryInput) } : {}),
        ...(savedBank ? { bankDetails: savedBank } : {}),
      };

      const configRef = doc(db, 'departmentSerialConfigs', data.departmentId);
      // The numbers loaded with the page are as old as the page, and another department may share
      // this series. The next few are looked up now, so one already in use is stepped over: Daily
      // Requisition finds a request by its number and would take the first of two.
      const configNow = await getDoc(configRef);
      if (!configNow.exists()) throw new Error(`Serial number configuration for ${selectedDept.name} not found!`);
      const usedNos = [
        ...recordedRequestNos,
        ...(await numbersInUse(configNow.data() as SerialNumberConfig, recordedRequestNos, async nos => {
          const snap = await getDocs(query(collection(db, 'expenseRequests'), where('requestNo', 'in', nos)));
          return [...new Set(snap.docs.map(entry => String(entry.data().requestNo)))];
        })),
      ];
      // The id is fixed outside the transaction, so a retried attempt writes the same document.
      const requestRef = doc(collection(db, 'expenseRequests'));
      // Before the request, so a request never names a bill that did not arrive.
      const savedBill = billFile ? { billFile: await uploadBill(billFile, requestRef.id) } : {};
      // The number and the request that carries it commit together: a failed write no longer burns
      // a number, and a write that did land cannot be followed by a retry that creates a second copy.
      const newRequestNo = await runTransaction(db, async (transaction) => {
        const configDoc = await transaction.get(configRef);
        if (!configDoc.exists()) throw new Error(`Serial number configuration for ${selectedDept.name} not found!`);
        const { requestNos, nextIndex } = allocateRequestNos(
          configDoc.data() as SerialNumberConfig,
          1,
          usedNos,
        );
        const requestNo = requestNos[0];
        transaction.update(configRef, { startingIndex: nextIndex });
        transaction.set(requestRef, { ...requestFields, ...savedBill, requestNo });
        return requestNo;
      });
      setSavedRequest({ ...requestFields, ...savedBill, departmentId: data.departmentId, id: requestRef.id, requestNo: newRequestNo });

      await logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: 'Expenses',
        action: 'Create Expense Request',
        details: {
          requestNo: newRequestNo,
          department: selectedDept.name,
          amount: data.amount,
          ...(withStatutory ? { netPayable: computeStatutory(taxable, statutory).net, gstNo: statutory.gstNo, tdsSection: statutory.tdsSection } : {}),
          // Where the account came from — never the account number itself.
          ...(billFile ? { billAttached: true } : {}),
          ...(savedBank ? { bankDetailsFrom: savedBank.source, ...(savedBank.edited ? { bankDetailsEdited: true } : {}) } : {}),
        },
        recordId: requestRef.id,
        recordRef: newRequestNo,
      });

      setRecordedRequestNos(prev => [...prev, newRequestNo]);
      setRecentRequests(prev => [
        ...prev,
        {
          id: requestRef.id,
          requestNo: newRequestNo,
          partyName: savedPartyName,
          amount: data.amount,
          createdAt: requestFields.createdAt,
          ...(withStatutory ? { statutory: { invoiceNo: statutoryInput.invoiceNo, gstNo: statutoryInput.gstNo } } : {}),
        },
      ]);
      if (savedPartyName && !recordedPartyNames.includes(savedPartyName)) {
        setRecordedPartyNames(prev => [...prev, savedPartyName].sort());
      }

      form.reset({
        departmentId: departmentIdFromUrl || '',
        projectId: '',
        amount: 0,
        headOfAccount: '',
        subHeadOfAccount: '',
        remarks: '',
        description: '',
        partyName: '',
      });
      setStatutory(EMPTY_STATUTORY);
      setShowStatutoryErrors(false);
      setStatutoryKey(key => key + 1);
      setBank(EMPTY_BANK_VALUE);
      setShowBankErrors(false);
      setBankKey(key => key + 1);
      setBillFile(null);
      setFromBill({});
      reader.reset();
    } catch (error: any) {
      console.error('Error creating expense request:', error);
      toast({ title: 'Save Failed', description: error.message || 'An error occurred while saving the request.', variant: 'destructive' });
    } finally {
      setIsSaving(false);
    }
  };


  // `watchedAmount` is read further up as well — the assignment for raising a request can be
  // banded by amount, so the gate watches the same figure the totals below do.
  const withStatutoryNow = captureStatutory && hasStatutory(statutory);
  const netPayableNow = withStatutoryNow ? computeStatutory(watchedAmount, statutory).net : watchedAmount;
  /** GST added less TDS and deductions held back — what turns the amount into the net payable. */
  const adjustment = netPayableNow - watchedAmount;
  const inrText = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(n || 0);

  /**
   * What the bar under the form says is still missing — the same things the save would stop on
   * (Field Control's required fields, the GST & TDS checks), named before Save is pressed rather
   * than after. Save itself stays pressable, so pressing it still points at each one.
   */
  const watched = form.watch();
  const missing = (key: Parameters<typeof resolveFormField>[1], value: string | undefined) => {
    const field = fieldFor(key);
    return field.visible && field.required && !value?.trim();
  };
  const stillNeeded = [
    !watched.departmentId && 'department',
    !watched.projectId && 'project',
    missing('partyName', watched.partyName) && 'party',
    !watched.subHeadOfAccount && 'sub-head',
    !(watchedAmount > 0) && 'amount',
    missing('description', watched.description) && 'description',
    missing('remarks', watched.remarks) && 'remarks',
    Object.keys(bankErrors(bank)).length > 0 && 'bank details',
    withStatutoryNow &&
      Object.keys(statutoryErrors(watchedAmount, statutory, bill.companyStateCode)).length > 0 &&
      'GST & TDS details',
  ].filter((entry): entry is string => !!entry);
  const refused = !!raiseDecision && !raiseDecision.allowed;

  return (
    <div className="w-full space-y-4">
      <PageHeader
        icon={ReceiptIndianRupee}
        iconClassName="bg-gradient-to-br from-violet-500 via-pink-500 to-amber-500 text-white ring-0 shadow-[0_10px_20px_-10px_#db2777]"
        title="New Expense Request"
        description="Raise a payment request. Add GST, TDS or deductions only when the bill has them."
        backHref="/expenses"
        badge={<ExpenseBadge accent="emerald"><Sparkles className="h-2.5 w-2.5" /> New</ExpenseBadge>}
      />

      {isLoadingData || isAuthLoading || isActorLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-14 w-full rounded-xl" />
          <Skeleton className="h-80 w-full rounded-xl" />
          <Skeleton className="h-28 w-full rounded-xl" />
        </div>
      ) : loadFailed ? (
        <LoadError what="The form" onRetry={() => setLoadAttempt(n => n + 1)} />
      ) : savedRequest ? (
        <RequestSavedPanel
          request={savedRequest}
          projectName={projects.find(project => project.id === savedRequest.projectId)?.projectName ?? ''}
          onRaiseAnother={() => setSavedRequest(null)}
        />
      ) : isDenied ? (
        <Card className="border-destructive/30">
          <CardHeader className="text-center pb-2">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-destructive/10">
              <ShieldAlert className="h-7 w-7 text-destructive" />
            </div>
            <CardTitle>Access Denied</CardTitle>
            <CardDescription>
              You do not have permission to raise an expense request
              {departmentIdFromUrl ? ' for this department.' : ' for any department.'}
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <Form {...form}>
          <form onSubmit={form.handleSubmit(data => handleSave(data))} className="space-y-4">
            {canReadBill && (
              <BillScanBox
                reader={reader}
                attached={billFile}
                disabled={isSaving}
                checkBefore="before you save"
                onRemove={() => {
                  setBillFile(null);
                  reader.undo();
                }}
              >
                The file is kept with the request. TDS and the project are left for you.
              </BillScanBox>
            )}
            {/* The same fields the register's Edit dialog shows (components/expenses/expense-request-fields). */}
            <ExpenseRequestFields
              form={form}
              settings={settings}
              projects={projects}
              accountHeads={accountHeads}
              subAccountHeads={subAccountHeads}
              recordedParties={recordedPartyNames}
              requestNo={previewRequestNo}
              timestamp={timestamp}
              netPayable={netPayableNow}
              withStatutory={withStatutoryNow}
              department={
                <FormField
                  control={form.control}
                  name="departmentId"
                  render={({ field }) => (
                    <FieldItem accent="violet">
                      <FieldLabel icon={Building2} required>Department</FieldLabel>
                      <Select onValueChange={field.onChange} value={field.value} disabled={!!departmentIdFromUrl}>
                        <FormControl>
                          <SelectTrigger className={cn(xr.control, field.value && xr.set)}>
                            <SelectValue placeholder="Select department" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {creatableDepartments.map(d => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <FieldNote>{departmentIdFromUrl ? 'Set by the link that opened this form' : ''}</FieldNote>
                    </FieldItem>
                  )}
                />
              }
              bank={
                <BankDetailsSection
                  key={bankKey}
                  partyName={watched.partyName ?? ''}
                  departmentId={watchedDepartmentId}
                  value={bank}
                  onChange={setBank}
                  showErrors={showBankErrors}
                  onBusyChange={setCheckingBank}
                />
              }
              statutory={
                // Only as much tax detail as the bill has — and none when Data Control turns GST & TDS capture off
                captureStatutory && (
                  <StatutorySection
                    key={statutoryKey}
                    amount={watchedAmount}
                    value={statutory}
                    onChange={setStatutory}
                    showErrors={showStatutoryErrors}
                    projectId={form.watch('projectId')}
                    departmentId={form.watch('departmentId')}
                  />
                )
              }
            />

            {/* Totals and Save, always in reach */}
            <div className={xr.bar}>
              <div>
                <span className={xr.figureLabel}>Amount</span>
                <b className={xr.figureValue}>{money(watchedAmount)}</b>
              </div>
              {withStatutoryNow && (
                <>
                  <span className={xr.barSep} aria-hidden="true" />
                  <div>
                    <span className={xr.figureLabel}>GST − TDS − deductions</span>
                    <b className={xr.figureValue}>{adjustment < 0 ? '−' : '+'} {money(Math.abs(adjustment))}</b>
                  </div>
                </>
              )}
              <span className={xr.barSep} aria-hidden="true" />
              <div className={xr.figureBig}>
                <span className={xr.figureLabel}>Net payable</span>
                <b className={xr.figureValue}>{money(netPayableNow)}</b>
              </div>
              <span className={xr.barSpacer} />
              {/* A refusal that comes from the assignment rather than the role is said here in
                  words — the department and amount are the two things that can change it, and
                  neither is obvious from a greyed-out Save. */}
              <span className={cn(xr.barMsg, !refused && stillNeeded.length === 0 && xr.barMsgOk)} aria-live="polite">
                {refused ? (
                  <>
                    <ShieldAlert aria-hidden="true" />
                    {raiseDecision?.reason || 'You may not raise this request.'}
                  </>
                ) : stillNeeded.length ? (
                  <>
                    <Info aria-hidden="true" />
                    Still needed: {stillNeeded.slice(0, 3).join(', ')}
                    {stillNeeded.length > 3 && ` +${stillNeeded.length - 3} more`}
                  </>
                ) : (
                  <>
                    <CheckCircle2 aria-hidden="true" />
                    Ready to save
                  </>
                )}
              </span>
              <button
                type="submit"
                className={xr.save}
                disabled={isSaving || checkingBank || reader.reading || refused}
                title={refused ? raiseDecision?.reason : undefined}
              >
                {isSaving || checkingBank || reader.reading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
                {isSaving ? 'Saving…' : checkingBank ? 'Checking bank…' : reader.reading ? 'Reading bill…' : 'Save Request'}
              </button>
            </div>
          </form>
        </Form>
      )}

      <AlertDialog open={!!pendingDuplicate} onOpenChange={open => { if (!open) setPendingDuplicate(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>This looks like a repeat request</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDuplicate
                ? `${pendingDuplicate.match.requestNo} was raised for ${pendingDuplicate.data.partyName} for ${inrText(Number(pendingDuplicate.data.amount) || 0)}${pendingDuplicate.match.createdAt ? ` on ${format(new Date(pendingDuplicate.match.createdAt), 'dd MMM yyyy')}` : ''}. Save this one as well?`
                : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const pending = pendingDuplicate;
                setPendingDuplicate(null);
                if (pending) void handleSave(pending.data, { repeat: true });
              }}
            >
              Save anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <DuplicateBillDialog
        match={billMatch?.match ?? null}
        check={settings.data.duplicateBillCheck}
        onClose={() => setBillMatch(null)}
        onSaveAnyway={() => {
          const pending = billMatch;
          setBillMatch(null);
          if (pending) void handleSave(pending.data, { bill: true });
        }}
      />
    </div>
  );
}

export default function NewExpenseRequestPage() {
  return (
    <Suspense fallback={
      <div className="w-full space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    }>
      <NewExpenseRequestForm />
    </Suspense>
  );
}
