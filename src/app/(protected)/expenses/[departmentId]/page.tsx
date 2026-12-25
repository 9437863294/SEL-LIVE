


'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import {
  Plus, ShieldAlert, SlidersHorizontal,
  Calendar as CalendarIcon, Download, Edit, Lock,
  Receipt, Upload, X, Building2, BarChart3,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { auth, db } from '@/lib/firebase';
import { doc, getDoc, collection, query, where, getDocs } from 'firebase/firestore';
import type { AccountHead, Department, ExpenseRequest, Project, SubAccountHead } from '@/lib/types';
import { useToast } from '@/hooks/use-toast';
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { TableCard } from '@/components/shared/table-card';
import { FilterBar, SearchInput } from '@/components/shared/filter-bar';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { format, startOfDay, endOfDay, startOfMonth, endOfMonth, subMonths } from 'date-fns';
import { DateRange } from 'react-day-picker';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { cn } from '@/lib/utils';
import { ExpenseImportDialog } from '@/components/expenses/import-dialog';
import { EditExpenseDialog, type EditExtras } from '@/components/expenses/edit-expense-dialog';
import type { ExpenseFormValues } from '@/components/expenses/expense-request-fields';
import {
  EDITABLE_TEXT_FIELDS,
  editLockOf,
  type EditableField,
  type ExpenseEditChanges,
  type ExpenseEditInput,
} from '@/lib/expenses-edit';
import {
  ExpenseDetailsDialog,
  RemarksCell,
  RequestNoCell,
  StageCell,
  StageFilterSelect,
  formatReceptionDate,
  matchesStageFilter,
  receptionOf,
  requisitionOf,
  type StageFilter,
} from '@/components/expenses/expense-details-dialog';
import { DuplicateBillDialog, findRaisedBill, type BillDraft } from '@/components/expenses/duplicate-bill';
import { LoadError } from '@/components/expenses/load-error';
import { RegisterCards } from '@/components/expenses/register-cards';
import { DescriptionCell, NameCell, RegisterCell, TimestampCell, exportRegister } from '@/components/expenses/register-cells';
import { StatStrip } from '@/components/expenses/stat-strip';
import { figureRow, registerFigures } from '@/lib/expenses-figures';
import { invoiceKey, type BilledRequest, type DuplicateBill } from '@/lib/expenses-duplicate-bill';
import { copyRequestHref } from '@/lib/expenses-my-requests';
import { MONEY_COLUMNS, type RegisterEntry } from '@/lib/expenses-register';
import { useExpensesSettings } from '@/components/expenses/use-expenses-settings';
import { useExpensesActor } from '@/components/expenses/use-expenses-actor';
import { useLiveRequisitions } from '@/components/expenses/use-live-requisitions';
import { useIsPhone } from '@/components/expenses/use-phone';
import { applyColumnSettings, resolveDatePreset } from '@/lib/expenses-settings';
import { formatInr } from '@/lib/bank-balance-ledger';
import { requisitionsByRequestNo } from '@/lib/requisition-progress';
import { PageHeader } from '@/components/shared/page-header';

/* ── editing ─────────────────────────────────────────────────────────────── */

/** A request's editable fields as text, as the dialog opened on them — what a save is compared with. */
type EditForm = Record<EditableField, string>;

const asText = (value: unknown) => (value === undefined || value === null ? '' : String(value));

const editFormFrom = (expense: ExpenseRequest): EditForm => ({
  projectId: asText(expense.projectId),
  amount: asText(expense.amount),
  partyName: asText(expense.partyName),
  headOfAccount: asText(expense.headOfAccount),
  subHeadOfAccount: asText(expense.subHeadOfAccount),
  description: asText(expense.description),
  remarks: asText(expense.remarks),
});

/** The save (`/api/expenses/requests/[requestId]`), which re-reads the request and its requisition before writing. */
async function saveEdit(requestId: string, input: ExpenseEditInput): Promise<void> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Your session has expired. Please sign in again.');
  const response = await fetch(`/api/expenses/requests/${encodeURIComponent(requestId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  });
  if (response.ok) return;
  const body = (await response.json().catch(() => ({}))) as { error?: unknown };
  throw new Error(typeof body.error === 'string' && body.error ? body.error : 'The server could not save the request. Try again.');
}

export default function DepartmentExpensesPage() {
  const { departmentId } = useParams() as { departmentId: string };
  const { toast } = useToast();
  const { user, loading: isAuthLoading } = useAuth();
  const { can } = useAuthorization();
  const { may, canViewDepartment, withinViewLimit, isLoading: isActorLoading } = useExpensesActor();

  // Columns, form fields and data rules are module configuration now — see
  // Expenses › Settings › Table & Field Configuration.
  const { settings } = useExpensesSettings();
  const isPhone = useIsPhone();

  const [department, setDepartment] = useState<Department | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRequest[]>([]);
  const [accountHeads, setAccountHeads] = useState<AccountHead[]>([]);
  const [subAccountHeads, setSubAccountHeads] = useState<SubAccountHead[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  /** An edit stopped because its bill is already on another request. */
  const [billMatch, setBillMatch] = useState<{
    values: ExpenseFormValues;
    extras: EditExtras;
    match: DuplicateBill<BilledRequest>;
  } | null>(null);
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);
  const [detailsExpense, setDetailsExpense] = useState<ExpenseRequest | null>(null);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<ExpenseRequest | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  /**
   * Parties on other departments' requests. New Request offers every party on record, so the edit
   * form does too — read once, the first time a request is opened for editing.
   */
  const [otherDepartmentParties, setOtherDepartmentParties] = useState<string[] | null>(null);

  /**
   * The opening period is configured, not hard-coded.
   *
   * This page used to open on the current month regardless, so a department whose last request
   * was raised earlier showed an empty register reading "No expense requests found". The shipped
   * default is now All time, and an administrator who wants it narrower sets that once under
   * Settings › Table & Field Configuration rather than every user discovering the date picker.
   */
  const [filters, setFilters] = useState({
    requestNo: '',
    projectName: 'all',
    partyName: '',
    stage: 'all' as StageFilter,
    dateRange: undefined as DateRange | undefined,
  });
  const [hasTouchedDate, setHasTouchedDate] = useState(false);

  useEffect(() => {
    // Only until the user touches the picker — reapplying the configured period after that would
    // undo their choice every time the settings snapshot fires.
    if (hasTouchedDate) return;
    const preset = resolveDatePreset(settings.data.defaultDateRange);
    setFilters(previous => ({ ...previous, dateRange: preset ? { from: preset.from, to: preset.to } : undefined }));
  }, [settings.data.defaultDateRange, hasTouchedDate]);

  // The overview's own test, so a card it shows always opens and a typed URL to someone else's
  // department does not: `View All` on Expense Requests, or the role's View within the departments
  // Settings › User Roles places the user in.
  const canViewPage = canViewDepartment(departmentId);
  const canCreate = can('Create', 'Expenses.Departments', departmentId);
  // Where each request has got to lives in Daily Requisition — read live, so a request received or
  // moved on there since this page opened shows its stage now rather than "Not received". Someone
  // who cannot read it still gets the register; only its progress goes blank.
  const {
    requisitions,
    unavailable: requisitionsUnavailable,
    loaded: requisitionsLoaded,
  } = useLiveRequisitions(!isAuthLoading && !isActorLoading && canViewPage);

  /**
   * Editing and importing go through the module's own assignment as well as the permission —
   * Settings › User Roles can name who edits this department's requests, and may do it differently
   * above an amount. `editDecisionFor` is therefore asked per row; `editDecision` is the same
   * question without an amount, for the things that are not about one request.
   */
  const editDecision = may('edit-request', { departmentId });
  const editDecisionFor = useCallback(
    (expense: Pick<ExpenseRequest, 'amount'>) =>
      may('edit-request', { departmentId, amount: Number(expense.amount) || 0 }),
    [may, departmentId],
  );
  const importDecision = may('import-requests', { departmentId });
  const canImport = importDecision.allowed;

  const handleFilterChange = <K extends 'requestNo' | 'projectName' | 'partyName' | 'stage'>(
    field: K,
    value: (typeof filters)[K],
  ) => {
    setFilters(prev => ({ ...prev, [field]: value }));
  };

  const handleDateRangeChange = (dateRange: DateRange | undefined) => {
    setHasTouchedDate(true);
    setFilters(prev => ({ ...prev, dateRange }));
  };

  /** Each request's requisition, by Request No = Dep No — the link every module uses. */
  const requisitionByRequestNo = useMemo(() => requisitionsByRequestNo(requisitions), [requisitions]);

  const filteredExpenses = useMemo(() => {
    const from = filters.dateRange?.from ? startOfDay(filters.dateRange.from) : null;
    // The calendar hands back midnight for the end of a range, so without widening it to the end of
    // that day a request raised at 09:20 on the last day of the range fell outside its own range.
    const to = filters.dateRange?.to ? endOfDay(filters.dateRange.to) : null;

    return expenses.filter(exp => {
      let isDateMatch = true;
      if (from || to) {
        // A start with no end yet is "from that day on", which is what the picker then says.
        const expDate = new Date(exp.createdAt);
        isDateMatch = !Number.isNaN(expDate.getTime()) && (!from || expDate >= from) && (!to || expDate <= to);
      }
      return (
        isDateMatch &&
        (filters.requestNo === '' || (exp.requestNo || '').toLowerCase().includes(filters.requestNo.toLowerCase())) &&
        (filters.partyName === '' || (exp.partyName || '').toLowerCase().includes(filters.partyName.toLowerCase())) &&
        (filters.projectName === 'all' || exp.projectId === filters.projectName) &&
        (requisitionsUnavailable || matchesStageFilter(filters.stage, requisitionOf(requisitionByRequestNo, exp)))
      );
    });
  }, [expenses, filters, requisitionByRequestNo, requisitionsUnavailable]);

  /**
   * Whether the Actions column is worth a column at all. The department-level answer usually
   * settles it; the rows are consulted as well so an assignment that only covers requests above an
   * amount does not hide the column that holds the very rows it does cover.
   */
  const canEdit = useMemo(
    () => editDecision.allowed || filteredExpenses.some(expense => editDecisionFor(expense).allowed),
    [editDecision.allowed, filteredExpenses, editDecisionFor],
  );

  const activeFilterCount =
    (filters.requestNo !== '' ? 1 : 0) +
    (filters.partyName !== '' ? 1 : 0) +
    (filters.projectName !== 'all' ? 1 : 0) +
    (filters.stage !== 'all' ? 1 : 0) +
    (filters.dateRange?.from || filters.dateRange?.to ? 1 : 0);

  const clearFilters = () =>
    setFilters({ requestNo: '', projectName: 'all', partyName: '', stage: 'all', dateRange: undefined });


  /** `silent` refreshes in place (after a save or an import) instead of blanking the page. */
  const fetchData = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    if (!silent) setIsLoading(true);
    try {
      const [deptDocSnap, projectsSnap, expensesSnap, headsSnap, subHeadsSnap] = await Promise.all([
        getDoc(doc(db, 'departments', departmentId)),
        getDocs(collection(db, 'projects')),
        getDocs(query(collection(db, 'expenseRequests'), where('departmentId', '==', departmentId))),
        getDocs(collection(db, 'accountHeads')),
        getDocs(collection(db, 'subAccountHeads')),
      ]);

      if (deptDocSnap.exists()) {
        setDepartment({ id: deptDocSnap.id, ...deptDocSnap.data() } as Department);
      } else {
        toast({ title: 'Error', description: 'Department not found.', variant: 'destructive' });
      }

      setProjects(projectsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Project)));
      setAccountHeads(headsSnap.docs.map(d => ({ id: d.id, ...d.data() } as AccountHead)));
      setSubAccountHeads(subHeadsSnap.docs.map(d => ({ id: d.id, ...d.data() } as SubAccountHead)));

      const fetchedExpenses = expensesSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as ExpenseRequest));
      fetchedExpenses.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      setExpenses(fetchedExpenses);
      setLoadFailed(false);
    } catch (error) {
      console.error('Error fetching data:', error);
      if (silent) {
        toast({
          title: 'The register was not refreshed',
          description: 'It may be out of date. Reload the page to see the latest.',
          variant: 'destructive',
        });
      } else {
        setLoadFailed(true);
      }
    }
    setIsLoading(false);
  }, [departmentId, toast]);

  useEffect(() => {
    if (!departmentId || isAuthLoading || isActorLoading) return;
    if (!canViewPage) { setIsLoading(false); return; }
    fetchData();
  }, [departmentId, isAuthLoading, isActorLoading, canViewPage, fetchData]);

  const getProjectName = (projectId: string) =>
    projects.find(p => p.id === projectId)?.projectName || 'Unknown Project';

  const visibleHeaders = useMemo(() => {
    const { order, visibility } = applyColumnSettings(settings.registers.department);
    return order.filter(key => visibility[key]);
  }, [settings]);

  /** The rows in view, each with its requisition, stage and names worked out (src/lib/expenses-figures.ts). */
  const rows = useMemo(() => {
    const names = {
      projects: new Map(projects.map(project => [project.id, project.projectName])),
      departments: new Map(department ? [[department.id, department.name]] : []),
    };
    return filteredExpenses.map(expense => figureRow(expense, requisitionOf(requisitionByRequestNo, expense), names));
  }, [filteredExpenses, requisitionByRequestNo, projects, department]);
  const figures = useMemo(() => registerFigures(rows), [rows]);

  const getCellContent = (header: string, expense: ExpenseRequest, entry: RegisterEntry, requisition: (typeof rows)[number]['requisition']) => {
    switch (header) {
      case 'Request No': return <RequestNoCell expense={expense} onOpen={setDetailsExpense} />;
      case 'Timestamp': return <TimestampCell value={expense.createdAt} />;
      // Two lines, the rest on hover: on one line a long name put Paid and Balance off the screen.
      case 'Project Name': return <NameCell text={entry.project} />;
      case 'Name of the party': return <NameCell text={expense.partyName} />;
      case 'Remarks': return <RemarksCell remarks={expense.remarks} />;
      case 'Description': return <DescriptionCell text={expense.description} />;
      case 'Reception Date': return formatReceptionDate(receptionOf(expense, requisition).receptionDate);
      case 'Stage': return <StageCell requisition={requisition} unavailable={requisitionsUnavailable} />;
      default: return <RegisterCell column={header} entry={entry} unavailable={requisitionsUnavailable} />;
    }
  };

  const exportRows = async () => {
    setIsExporting(true);
    try {
      const fileName = await exportRegister({
        name: `${department?.name ?? 'Department'} Expenses`,
        columns: visibleHeaders,
        entries: rows,
        unavailable: requisitionsUnavailable,
      });
      toast({ title: 'Exported', description: `${rows.length} request${rows.length === 1 ? '' : 's'} saved to ${fileName}.` });
    } catch (error) {
      console.error('Could not export the register:', error);
      toast({ title: 'Not exported', description: 'The Excel file could not be made. Try again.', variant: 'destructive' });
    } finally {
      setIsExporting(false);
    }
  };

  const lockFor = (expense: ExpenseRequest) =>
    editLockOf(expense, requisitionOf(requisitionByRequestNo, expense), settings.data);

  /** Party names already on an expense request or a requisition — what "existing" means for the party rule. */
  const recordedPartyNames = useMemo(
    () =>
      [
        ...new Set(
          [
            ...(otherDepartmentParties ?? []),
            ...expenses.map(expense => expense.partyName),
            ...requisitions.map(requisition => requisition.partyName),
          ].filter((name): name is string => typeof name === 'string' && name.trim() !== ''),
        ),
      ].sort(),
    [otherDepartmentParties, expenses, requisitions],
  );

  const loadOtherDepartmentParties = () => {
    if (otherDepartmentParties) return;
    setOtherDepartmentParties([]);
    getDocs(collection(db, 'expenseRequests'))
      .then(snap => setOtherDepartmentParties(snap.docs.map(d => (d.data() as ExpenseRequest).partyName)))
      .catch(error => {
        console.error('Could not read the parties on other requests:', error);
        // Try again on the next opening rather than leave the list short for the whole visit.
        setOtherDepartmentParties(null);
      });
  };

  const openEditDialog = (expense: ExpenseRequest) => {
    const decision = editDecisionFor(expense);
    if (!decision.allowed) {
      // Silent when it is the permission talking — that is the row the user never had. An
      // assignment refusal is new, and has to say what it is.
      if (decision.mode !== 'roles-only') {
        toast({ title: 'Not allowed', description: decision.reason, variant: 'destructive' });
      }
      return;
    }
    const lock = lockFor(expense);
    if (lock.locked) {
      toast({
        title: 'This request is locked',
        description: `${lock.reason}. An administrator can allow edits after reception in Expenses › Settings.`,
      });
      return;
    }
    loadOtherDepartmentParties();
    setEditingExpense(expense);
    setIsEditDialogOpen(true);
  };

  const handleUpdateExpense = async (values: ExpenseFormValues, extras: EditExtras, billConfirmed = false) => {
    const { statutory, bank } = extras;
    if (!editingExpense || !user) return;
    // Asked here to say no before a round trip. The server asks again (`saveExpenseEdit`), of the
    // request as it is by then: that is the gate.
    const savingAmount = Number(values.amount);
    const decision = editDecisionFor({
      amount: Number.isFinite(savingAmount) && savingAmount > 0 ? savingAmount : Number(editingExpense.amount) || 0,
    });
    if (!decision.allowed) {
      toast({
        title: 'Not allowed',
        description:
          decision.mode === 'roles-only' ? 'You cannot edit requests of this department.' : decision.reason,
        variant: 'destructive',
      });
      return;
    }

    const before = editingExpense;
    const openedWith = editFormFrom(before);
    const shownLock = lockFor(before);

    // Checked whenever the amount is the user's to set. An untouched amount is the very figure the
    // form opened with, so rounding an old value does not count as changing it.
    const parsedAmount = Number(values.amount);
    const amountTouched = parsedAmount !== (Number(before.amount) || 0);
    const amountValid = Number.isFinite(parsedAmount) && parsedAmount > 0;
    if ((amountTouched || !shownLock.paymentLocked) && !amountValid) {
      toast({ title: 'Check the amount', description: 'Enter an amount above zero.', variant: 'destructive' });
      return;
    }

    // Only what the user changed — a field someone else edited meanwhile is not overwritten.
    const changes: ExpenseEditChanges = {};
    if (amountTouched) {
      const amount = Math.round(parsedAmount * 100) / 100;
      if (amount !== Number(before.amount)) changes.amount = amount;
    }
    for (const key of EDITABLE_TEXT_FIELDS) {
      const next = (values[key] ?? '').trim();
      if (next !== openedWith[key].trim()) changes[key] = next;
    }
    if (!Object.keys(changes).length && !statutory && !bank) {
      toast({ title: 'Nothing to save', description: 'No field was changed.' });
      setIsEditDialogOpen(false);
      return;
    }

    // Settings › Data Control › "Same bill on another request", when this edit is what makes the
    // bill a repeat. A request that already was one can still have its remarks corrected.
    const billCheck = settings.data.duplicateBillCheck;
    const bill: BillDraft = {
      id: before.id,
      partyName: changes.partyName ?? before.partyName ?? '',
      invoiceNo: (statutory ?? before.statutory)?.invoiceNo ?? '',
      gstNo: (statutory ?? before.statutory)?.gstNo ?? '',
    };
    const billTouched =
      changes.partyName !== undefined ||
      invoiceKey(bill.invoiceNo) !== invoiceKey(before.statutory?.invoiceNo) ||
      bill.gstNo.trim().toUpperCase() !== (before.statutory?.gstNo ?? '').trim().toUpperCase();
    if (billTouched && billCheck !== 'off' && !(billConfirmed && billCheck === 'warn')) {
      setIsSaving(true);
      const match = await findRaisedBill(bill, expenses, no => requisitionByRequestNo.get(no)?.status === 'Cancelled');
      setIsSaving(false);
      if (match) {
        setBillMatch({ values, extras, match });
        return;
      }
    }

    setIsSaving(true);
    try {
      await saveEdit(before.id, {
        changes,
        ...(statutory ? { statutory: { ...statutory, gstRegistrationId: statutory.gstRegistrationId ?? '' } } : {}),
        ...(bank ? { bank } : {}),
      });
      toast({ title: 'Success', description: 'Expense request updated successfully.' });
      setIsEditDialogOpen(false);
      setEditingExpense(null);
      void fetchData({ silent: true });
    } catch (error) {
      console.error('Error updating expense:', error);
      toast({
        title: 'Not saved',
        description: error instanceof Error ? error.message : 'An error occurred while updating the request.',
        variant: 'destructive',
      });
      // Show the register as it is now, so whatever refused the save is visible on the row.
      void fetchData({ silent: true });
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading || isAuthLoading || isActorLoading || (canViewPage && !requisitionsLoaded)) {
    return (
      <div className="w-full space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2"><Skeleton className="h-9 w-9" /><Skeleton className="h-8 w-72" /></div>
          <Skeleton className="h-9 w-40" />
        </div>
        <div className="flex gap-3"><Skeleton className="h-16 flex-1 rounded-lg" /><Skeleton className="h-16 flex-1 rounded-lg" /><Skeleton className="h-16 flex-1 rounded-lg" /></div>
        <Skeleton className="h-20 w-full rounded-xl" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  }

  if (!canViewPage) {
    return (
      <div className="w-full">
        <PageHeader icon={Building2} title="Department Expenses" backHref="/expenses" />
        <Card className="border-destructive/30">
          <CardHeader className="text-center pb-2">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-destructive/10">
              <ShieldAlert className="h-7 w-7 text-destructive" />
            </div>
            <CardTitle>Access Denied</CardTitle>
            <CardDescription>You do not have permission to view this page.</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  if (loadFailed) {
    return (
      <div className="w-full space-y-4">
        <PageHeader icon={Building2} title="Department Expenses" backHref="/expenses" />
        <LoadError what="This register" onRetry={() => void fetchData()} />
      </div>
    );
  }

  /**
   * Edit, or what stops it, for the table's Actions column and the phone's cards. Always drawn: a
   * button that only appears on hover does not exist on a phone. A locked request keeps a live
   * button (aria-disabled, not disabled) so a tap can say why it is locked. It asks per request,
   * because an assignment can cover one amount and not another.
   */
  const editButton = ({ expense, requisition }: (typeof rows)[number]) => {
    const lock = editLockOf(expense, requisition, settings.data);
    const rowEdit = editDecisionFor(expense);
    const stopped = lock.locked || !rowEdit.allowed;
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={cn('h-7 gap-1 text-xs', stopped && 'text-muted-foreground')}
        aria-disabled={stopped || undefined}
        title={!rowEdit.allowed ? rowEdit.reason : lock.reason || `Edit ${expense.requestNo || 'this request'}`}
        onClick={() => openEditDialog(expense)}
      >
        {stopped ? <Lock className="h-3 w-3" /> : <Edit className="h-3 w-3" />}
        {lock.locked ? 'Locked' : rowEdit.allowed ? 'Edit' : 'Not yours'}
      </Button>
    );
  };

  // "Nothing here" and "nothing here *because of a filter you set*" are very different messages, and
  // conflating them is how a full register reads as an empty one.
  const emptyState = (
    <div className="flex flex-col items-center justify-center py-12 text-center text-muted-foreground">
      <Receipt className="h-10 w-10 mb-3 opacity-30" />
      {expenses.length > 0 ? (
        <>
          <p className="font-medium text-foreground">
            All {expenses.length} request{expenses.length === 1 ? ' is' : 's are'} hidden by the current filters
          </p>
          <p className="text-sm mt-1">This department has requests — none of them match what you have filtered on.</p>
          <Button variant="outline" size="sm" className="mt-4 gap-1.5" onClick={clearFilters}>
            <X className="h-3.5 w-3.5" /> Clear filters
          </Button>
        </>
      ) : (
        <>
          <p className="font-medium">No expense requests yet</p>
          <p className="text-sm mt-1">Nothing has been raised for this department.</p>
        </>
      )}
    </div>
  );

  const editLock = editingExpense ? lockFor(editingExpense) : null;
  const wholeRupees = (value: number) => (requisitionsUnavailable ? '—' : formatInr(value, 0));

  return (
    <>
      <div className="w-full space-y-4">
        <PageHeader
          icon={Building2}
          title={department ? department.name : 'Department Expenses'}
          description="Expense requests raised by this department"
          backHref="/expenses"
          actions={
            // One wrapping row of its own: shared out over a phone's width, five labelled buttons
            // are each narrower than their label and push the page sideways.
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
            {/* Column order and visibility are configured for the whole module, not per user. */}
            {can('View', 'Expenses.Settings') && (
              <Button asChild variant="outline" size="sm" className="gap-2">
                <Link href="/expenses/settings/field-control">
                  <SlidersHorizontal className="h-3.5 w-3.5" /> Columns
                </Link>
              </Button>
            )}

            {/* The report centre serves one department as readily as all of them, so this is the
                same page pre-scoped rather than a second set of department-only reports. */}
            {can('View', 'Expenses.Reports') && (
              <Button asChild variant="outline" size="sm" className="gap-2">
                <Link href={`/expenses/reports?departmentId=${departmentId}`}>
                  <BarChart3 className="h-3.5 w-3.5" /> Reports
                </Link>
              </Button>
            )}

            <Button
              variant="outline"
              size="sm"
              className="gap-2"
              onClick={() => void exportRows()}
              disabled={!rows.length || isExporting}
              title="Download the requests shown, as an Excel file"
            >
              <Download className="h-3.5 w-3.5" /> Export
            </Button>

            {/* Importing creates expense requests, so the authority to create is the authority to
                bulk-create — gating it on a separate permission nobody has been granted yet would
                only ship a button that is disabled for everybody. An administrator who wants
                importing in fewer hands than creating says so against `import-requests` in
                Settings › User Roles; the permission behind both stays the same one. */}
            {canImport ? (
              <Button variant="outline" size="sm" className="gap-2" onClick={() => setIsImportDialogOpen(true)}>
                <Upload className="h-3.5 w-3.5" /> Import
              </Button>
            ) : canCreate && importDecision.mode !== 'roles-only' ? (
              <Button
                variant="outline"
                size="sm"
                className="gap-2 text-muted-foreground"
                aria-disabled
                title={importDecision.reason}
                onClick={() => toast({ title: 'Importing is not yours', description: importDecision.reason })}
              >
                <Upload className="h-3.5 w-3.5" /> Import
              </Button>
            ) : null}

            {/* The form itself refuses a department the user may not raise in, so the shortcut asks
                the same question rather than leading to an Access Denied card. */}
            {may('raise-request', { departmentId }).allowed && (
              <Button asChild size="sm" className="gap-2">
                <Link href={`/expenses/new-request?departmentId=${departmentId}`}>
                  <Plus className="h-3.5 w-3.5" /> New Request
                </Link>
              </Button>
            )}
            </div>
          }
        />

        {/* Stats ribbon — whole rupees here; the rows carry the paise. */}
        <StatStrip
          label="This department's requests in figures"
          figures={[
            { label: 'Raised', value: formatInr(figures.raised.amount, 0), note: `${figures.raised.count} request${figures.raised.count === 1 ? '' : 's'}`, accent: '#2563eb' },
            { label: 'Not received', value: wholeRupees(figures.notReceived.amount), note: requisitionsUnavailable ? undefined : `${figures.notReceived.count} waiting`, accent: '#64748b' },
            { label: 'Paid', value: wholeRupees(figures.paid.amount), note: requisitionsUnavailable ? undefined : `${figures.paid.count} paid in full`, accent: '#059669' },
            { label: 'Balance', value: wholeRupees(figures.unpaid.amount), note: requisitionsUnavailable ? undefined : `${figures.unpaid.count} not paid in full`, accent: '#d97706' },
          ]}
        />

        {/* Data Table */}
        <TableCard
          title="Expense requests"
          description={
            requisitionsUnavailable
              ? 'Stage and payments could not be loaded from Daily Requisition.'
              : undefined
          }
          count={filteredExpenses.length}
          total={expenses.length}
          noun="request"
          // The page scrolls a phone's cards; the table scrolls in its own box.
          scroll={isPhone ? 'natural' : 'contained'}
          toolbar={
            <FilterBar
              search={{ value: filters.requestNo, onChange: value => handleFilterChange('requestNo', value), placeholder: 'Search Request No...' }}
              activeCount={activeFilterCount}
              onClear={clearFilters}
            >
              <SearchInput
                placeholder="Search Party Name..."
                value={filters.partyName}
                onChange={value => handleFilterChange('partyName', value)}
              />
              <Select value={filters.projectName} onValueChange={value => handleFilterChange('projectName', value)}>
                <SelectTrigger aria-label="Project">
                  <SelectValue placeholder="All Projects" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Projects</SelectItem>
                  {projects.map(p => <SelectItem key={p.id} value={p.id}>{p.projectName}</SelectItem>)}
                </SelectContent>
              </Select>
              <StageFilterSelect
                value={filters.stage}
                onChange={value => handleFilterChange('stage', value)}
                disabled={requisitionsUnavailable}
              />
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className={cn('w-full justify-start text-left font-normal', !filters.dateRange && 'text-muted-foreground')}
                  >
                    <CalendarIcon className="mr-2 h-3.5 w-3.5" />
                    {filters.dateRange?.from
                      ? filters.dateRange.to
                        ? <>{format(filters.dateRange.from, 'dd MMM yyyy')} – {format(filters.dateRange.to, 'dd MMM yyyy')}</>
                        : `From ${format(filters.dateRange.from, 'dd MMM yyyy')}`
                      : <span>Pick a date range</span>}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start" onPointerDownOutside={e => e.preventDefault()}>
                  <Calendar
                    initialFocus
                    mode="range"
                    defaultMonth={filters.dateRange?.from}
                    selected={filters.dateRange}
                    onSelect={handleDateRangeChange}
                    numberOfMonths={2}
                  />
                </PopoverContent>
              </Popover>
              <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Date range presets">
              {[
                // "All time" first, and it is the default — whoever narrows the range needs a way
                // back that does not depend on working out how to unpick a date picker. The rest are
                // the ranges Data Control opens a register on, so a week is Monday to Sunday here too.
                { label: 'All time', fn: () => handleDateRangeChange(undefined), active: !filters.dateRange?.from },
                { label: 'Today', fn: () => handleDateRangeChange(resolveDatePreset('today')) },
                { label: 'This Week', fn: () => handleDateRangeChange(resolveDatePreset('this-week')) },
                { label: 'This Month', fn: () => handleDateRangeChange(resolveDatePreset('this-month')) },
                { label: 'Last Month', fn: () => handleDateRangeChange({ from: startOfMonth(subMonths(new Date(), 1)), to: endOfMonth(subMonths(new Date(), 1)) }) },
              ].map(btn => (
                <Button
                  key={btn.label}
                  variant={btn.active ? 'secondary' : 'ghost'}
                  size="sm"
                  onClick={btn.fn}
                >
                  {btn.label}
                </Button>
              ))}
              </div>
            </FilterBar>
          }
        >
            {isPhone ? (
              <div className="p-3">
                {rows.length > 0 ? (
                  <RegisterCards
                    rows={rows}
                    visible={visibleHeaders}
                    unavailable={requisitionsUnavailable}
                    onOpen={setDetailsExpense}
                    actions={canEdit ? editButton : undefined}
                  />
                ) : (
                  emptyState
                )}
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    {visibleHeaders.map(header => (
                      <TableHead key={header} className={cn('whitespace-nowrap px-2.5', MONEY_COLUMNS.includes(header) && 'text-right')}>
                        {header}
                      </TableHead>
                    ))}
                    {canEdit && <TableHead className="text-right">Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.length > 0 ? (
                    rows.map(row => {
                      const { expense, requisition } = row;
                      return (
                        // The whole row opens the details. Keyboard access is the Request No button
                        // inside it, so the row keeps its table semantics.
                        <TableRow
                          key={expense.id}
                          onClick={() => setDetailsExpense(expense)}
                          className="cursor-pointer"
                        >
                          {visibleHeaders.map(header => (
                            <TableCell key={header} className={cn('whitespace-nowrap px-2.5', MONEY_COLUMNS.includes(header) && 'text-right')}>
                              {getCellContent(header, expense, row, requisition)}
                            </TableCell>
                          ))}
                          {canEdit && (
                            // Edit is a different intent from "show me this record", so the click
                            // stops here rather than also opening the details dialog behind it.
                            <TableCell className="text-right" onClick={event => event.stopPropagation()}>
                              {editButton(row)}
                            </TableCell>
                          )}
                        </TableRow>
                      );
                    })
                  ) : (
                    <TableRow>
                      <TableCell colSpan={visibleHeaders.length + (canEdit ? 1 : 0)}>{emptyState}</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            )}
        </TableCard>
      </div>

      <ExpenseDetailsDialog
        expense={detailsExpense}
        projectName={detailsExpense ? getProjectName(detailsExpense.projectId) : ''}
        requisition={detailsExpense ? requisitionOf(requisitionByRequestNo, detailsExpense) : undefined}
        requisitionsUnavailable={requisitionsUnavailable}
        open={!!detailsExpense}
        onOpenChange={open => { if (!open) setDetailsExpense(null); }}
        copyHref={
          detailsExpense && withinViewLimit(departmentId) && may('raise-request', { departmentId }).allowed
            ? copyRequestHref(detailsExpense.id)
            : undefined
        }
      />

      <DuplicateBillDialog
        match={billMatch?.match ?? null}
        check={settings.data.duplicateBillCheck}
        onClose={() => setBillMatch(null)}
        onSaveAnyway={() => {
          const pending = billMatch;
          setBillMatch(null);
          if (pending) void handleUpdateExpense(pending.values, pending.extras, true);
        }}
      />

      {/* Import Dialog — mounted only while open so exceljs is not pulled in on a normal page view */}
      {/* The dialog is where the writing happens, so the decision is carried through to it rather
          than left behind on the button that opened it. */}
      {isImportDialogOpen && canImport && (
        <ExpenseImportDialog
          open={isImportDialogOpen}
          onOpenChange={setIsImportDialogOpen}
          department={department}
          projects={projects}
          accountHeads={accountHeads}
          subAccountHeads={subAccountHeads}
          existingExpenses={expenses}
          onImported={() => { void fetchData({ silent: true }); }}
          duplicateDetection={settings.data.importDuplicateDetection}
          defaultRequestNoSource={settings.data.importRequestNoSource}
        />
      )}

      {/* Edit — the New Request form, opened on the request (components/expenses/edit-expense-dialog) */}
      <EditExpenseDialog
        expense={editingExpense}
        lock={editLock}
        open={isEditDialogOpen}
        onOpenChange={setIsEditDialogOpen}
        departmentName={department?.name ?? ''}
        settings={settings}
        projects={projects}
        accountHeads={accountHeads}
        subAccountHeads={subAccountHeads}
        recordedParties={recordedPartyNames}
        isSaving={isSaving}
        onSave={handleUpdateExpense}
      />
    </>
  );
}
