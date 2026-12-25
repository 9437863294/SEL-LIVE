'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, doc, getDoc, getDocs, query, serverTimestamp, Timestamp, where, writeBatch } from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { db } from '@/lib/firebase';
import { storage } from '@/lib/firebase-storage';
import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/hooks/use-toast';
import { diffFields } from '@/lib/activity-logger';
import {
  actionableRecurringCycle,
  buildRecurringCycleSchedule,
  DEFAULT_PAYMENT_CATEGORIES,
  RP_COLLECTIONS,
  type RecurringPaymentMaster,
} from '@/lib/recurring-payments';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { generateMasterCycle, loadManualGenerationContext } from '@/lib/recurring-payments-generation';
import { useFieldControl } from '../../use-field-control';
import { useGlobalScopes } from '../../use-global-scopes';
import { useRpSettings, useWorkflowSteps } from '../../use-rp-data';
import { categoryFieldsOf, useCategoryRecords } from '../category-fields';
import { bookingOf } from '../expense-booking';
import type { FieldChanges } from '../master-actions';
import { AMOUNT_TYPES, FREQUENCIES } from '../master-sheet';
import { useAccountHeads } from '../use-expense-booking';
import { useApprovalRules, useIsWorkingDay } from '../use-masters-overview';
import { auditView, BLANK_MASTER, hydrateMasterDraft, masterProblems, recurrenceRulesOf, type MasterDraft } from './form-model';
import { offeredCategoryNames } from '../../register/register-model';

export type SaveIntent = 'save' | 'draft' | 'active' | 'generate';

/** Everything the master form knows: the draft, the lists it picks from, what is wrong, and saving it. */
export function useMasterForm(masterId?: string) {
  const { user, users } = useAuth();
  const { toast } = useToast();
  const { field } = useFieldControl('master');
  const scopes = useGlobalScopes();
  const categories = useCategoryRecords();
  const approvalRules = useApprovalRules();
  const workflowSteps = useWorkflowSteps();
  const accountHeads = useAccountHeads();
  const { settings, loading: settingsLoading } = useRpSettings();
  // So the preview resolves a "last working day of month" due date against the org's real calendar.
  const isWorkingDay = useIsWorkingDay();
  const organizationId = user?.organizationId || 'default';

  const [loaded, setLoaded] = useState<MasterDraft>(BLANK_MASTER);
  const [draft, setDraft] = useState<MasterDraft>(BLANK_MASTER);
  const [vendors, setVendors] = useState<string[]>([]);
  /**
   * `missing`: an edit address for a master that is archived, belongs to another organization or
   * doesn't exist. Saving it used to write `deleted: false`, quietly un-archiving it. `failed`: it
   * could not be read, and an empty form saved over it would have replaced its settings.
   */
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'failed'>(masterId ? 'loading' : 'ready');
  const [files, setFiles] = useState<File[]>([]);
  const [categoryFiles, setCategoryFiles] = useState<Record<string, File>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  /** Fields the user set by hand, which a category's own defaults must not change. */
  const touched = useRef(new Set<string>());

  useEffect(() => {
    if (!masterId) return;
    let active = true;
    getDoc(doc(db, RP_COLLECTIONS.masters, masterId))
      .then((snapshot) => {
        if (!active) return;
        const data = snapshot.exists() ? (snapshot.data() as RecurringPaymentMaster) : null;
        if (!data || data.deleted === true || (data.organizationId || 'default') !== organizationId) return setState('missing');
        const master = hydrateMasterDraft(snapshot.id, data);
        setLoaded(master);
        setDraft(master);
        setState('ready');
      })
      .catch(() => active && setState('failed'));
    return () => {
      active = false;
    };
  }, [masterId, organizationId]);

  useEffect(() => {
    let active = true;
    getDocs(query(collection(db, RP_COLLECTIONS.vendors), where('organizationId', '==', organizationId)))
      .then((snapshot) => {
        if (!active) return;
        const names = snapshot.docs.map((item) => item.data() as { name?: string; status?: string }).filter((item) => item.name && item.status !== 'Inactive');
        setVendors([...new Set(names.map((item) => item.name as string))].sort((a, b) => a.localeCompare(b)));
      })
      // The vendor can be typed; the list only helps.
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [organizationId]);

  const update = useCallback((patch: MasterDraft) => {
    for (const key of Object.keys(patch)) touched.current.add(key);
    setDraft((current) => ({ ...current, ...patch }));
  }, []);

  /** On a new master a category brings its own usual frequency and amount type, unless already set. */
  const chooseCategory = useCallback(
    (name: string) => {
      const category = categories.find((item) => item.name === name);
      const frequency = FREQUENCIES.find((item) => item === category?.defaultFrequency);
      const amountType = AMOUNT_TYPES.find((item) => item === category?.amountType);
      const useFrequency = !masterId && frequency && !touched.current.has('frequency');
      const useAmountType = !masterId && amountType && !touched.current.has('amountType');
      setDraft((current) => ({ ...current, category: name, ...(useFrequency ? { frequency } : {}), ...(useAmountType ? { amountType } : {}) }));
    },
    [categories, masterId],
  );

  const setCategoryDetail = useCallback((id: string, value: string | number | boolean) => {
    setDraft((current) => ({ ...current, categoryDetails: { ...current.categoryDetails, [id]: value } }));
  }, []);
  const setCategoryFile = useCallback((id: string, file: File | undefined) => {
    setCategoryFiles((current) => {
      const next = { ...current };
      if (file) next[id] = file;
      else delete next[id];
      return next;
    });
  }, []);

  /** The standard categories and the organization's own, without those made inactive, and whatever is chosen now. */
  const categoryNames = useMemo(
    () => offeredCategoryNames(DEFAULT_PAYMENT_CATEGORIES, categories, draft.category),
    [categories, draft.category],
  );
  const categoryFields = useMemo(() => categoryFieldsOf(categories, draft.category), [categories, draft.category]);
  const rules = useMemo(() => recurrenceRulesOf(draft), [draft]);
  /** What the bills would be booked to in Expenses as the draft stands; null until the settings load. */
  const booking = useMemo(() => (settingsLoading ? null : bookingOf(draft, settings.expense)), [draft, settings.expense, settingsLoading]);
  const cycles = useMemo(() => (rules ? buildRecurringCycleSchedule(rules, { isWorkingDay, count: 3 }) : []), [rules, isWorkingDay]);
  const problems = masterProblems(draft, field, files.length, categoryFields, new Set(Object.keys(categoryFiles)));
  const dirty = !saved && (draft !== loaded || files.length > 0 || Object.keys(categoryFiles).length > 0);

  // The browser's own "leave site?" prompt for a closed tab or a reload with unsaved work.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  async function upload(file: File, id: string) {
    const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const reference = storageRef(storage, `recurring-payments/${organizationId}/masters/${id}/${Date.now()}-${safe}`);
    await uploadBytes(reference, file);
    return getDownloadURL(reference);
  }

  /** Saves the draft and returns the master's id, or null when it could not be saved (already said why). */
  async function save(intent: SaveIntent): Promise<string | null> {
    if (!user || saving) return null;
    setSaving(true);
    try {
      // Multiple masters may intentionally share the same category and account (several "Rent"
      // payments billed to one account), so no duplicate check is applied here.
      const masterRef = masterId ? doc(db, RP_COLLECTIONS.masters, masterId) : doc(collection(db, RP_COLLECTIONS.masters));
      const uploadedBy = user.id;
      const versions = draft.masterDocuments?.length || 0;
      const documents = await Promise.all(
        files.map(async (file, index) => ({
          reference: await upload(file, masterRef.id),
          fileName: file.name,
          fileType: file.type || file.name.split('.').pop() || 'file',
          fileSize: file.size,
          documentType: 'Master supporting document',
          uploadedBy,
          uploadedAt: Timestamp.now(),
          version: versions + index + 1,
        })),
      );
      const attached = await Promise.all(Object.entries(categoryFiles).map(async ([id, file]) => [id, await upload(file, masterRef.id)] as const));
      const owner = users.find((item) => item.id === draft.assignedTo);
      // "save" keeps whatever status the master has. Before it existed an edit could only leave as
      // Draft or Active, so a paused master couldn't be edited and stay paused. It is not written
      // either: a pause made elsewhere while this form was open must not be undone by saving it.
      const keepsStatus = Boolean(masterId) && intent === 'save';
      const status: RecurringPaymentMaster['status'] = keepsStatus ? draft.status || 'Draft' : intent === 'active' || intent === 'generate' ? 'Active' : 'Draft';
      // `id` is not a field of the document. The archive marker and the organization are left out too:
      // on an update they stay as they are rather than being rewritten from what the form loaded.
      const { id: _id, deleted: _deleted, organizationId: _organizationId, status: _status, createdAt: _createdAt, ...rest } = draft;
      // Firestore rejects a write holding any `undefined`.
      const draftFields = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined)) as MasterDraft;
      const amount = Number(draft.amount || 0);
      const taxAmount = Number(draft.taxAmount || 0);
      const payload = {
        ...draftFields,
        organizationName: user.organizationName || '',
        amount,
        maximumAmount: Number(draft.maximumAmount || 0),
        taxAmount,
        securityDeposit: Number(draft.securityDeposit || 0),
        dueDay: Math.max(0, Number(draft.dueDay ?? 1)),
        billDayOffset: Math.max(0, Number(draft.billDayOffset ?? 1)),
        periodAnchorDay: Math.min(31, Math.max(1, Number(draft.periodAnchorDay || 1))),
        gracePeriodDays: Math.max(0, Number(draft.gracePeriodDays || 0)),
        generateLeadDays: Math.max(0, Number(draft.generateLeadDays ?? 7)),
        customIntervalDays: draft.frequency === 'Custom' ? Number(draft.customIntervalDays || 30) : null,
        varianceTolerancePercent: Math.max(0, Number(draft.varianceTolerancePercent ?? 20)),
        assignedToName: owner?.name || '',
        masterDocuments: [...(draft.masterDocuments || []), ...documents],
        ...(attached.length ? { categoryDetails: { ...draft.categoryDetails, ...Object.fromEntries(attached) } } : {}),
      };
      // What the edit changed, old value and new, so the amount a master carried last year can be
      // read back. Entries before this recorded only the amount it was saved with.
      const context = { users, rules: approvalRules, categoryFields, departments: scopes.departments };
      const changes: FieldChanges | null = masterId
        ? {
            ...diffFields(auditView(loaded, context), auditView(payload as MasterDraft, context)),
            ...(keepsStatus || loaded.status === status ? {} : { status: { from: loaded.status || null, to: status } }),
          }
        : null;
      // Two account numbers can mask to the same text; the change itself must still show.
      if (changes && !changes.accountNumber && (loaded.accountNumber || '') !== (draft.accountNumber || '')) changes.accountNumber = { from: 'the old number', to: 'a new number' };

      const batch = writeBatch(db);
      const stamps = { updatedAt: serverTimestamp(), updatedBy: user.id };
      if (masterId) batch.update(masterRef, { ...payload, ...stamps, ...(keepsStatus ? {} : { status }) });
      // Ownership is set once, at creation — an edit must not move a master between organizations.
      else batch.set(masterRef, { ...payload, ...stamps, status, organizationId, deleted: false, createdAt: serverTimestamp(), createdBy: user.id });
      batch.set(doc(collection(masterRef, RP_COLLECTIONS.auditLogs)), {
        organizationId,
        masterId: masterRef.id,
        action: masterId ? 'Master updated' : 'Master created',
        summary: `${draft.title} saved as ${status}`,
        page: masterId ? `/recurring-payments/masters/${masterRef.id}/edit` : '/recurring-payments/masters/new',
        recordId: masterRef.id,
        userId: user.id,
        userName: user.name || '',
        // `amount` has always held the amount with tax added; `baseAmount` is the master's own.
        newValue: { status, amount: amount + taxAmount, baseAmount: amount, frequency: draft.frequency || '' },
        ...(changes
          ? { changes, previousValue: { status: loaded.status || '', amount: Number(loaded.amount || 0) + Number(loaded.taxAmount || 0), baseAmount: Number(loaded.amount || 0), frequency: loaded.frequency || '' } }
          : {}),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      logRecurringActivity(
        user,
        masterId ? 'Update Master' : 'Create Master',
        { status, category: draft.category, vendor: draft.vendorName, frequency: draft.frequency, amount, owner: owner?.name || draft.assignedTo, ...(changes && Object.keys(changes).length ? { changes } : {}) },
        { recordId: masterRef.id, recordRef: draft.title },
      );
      setSaved(true);

      const first = intent === 'generate' ? await generateFirst({ ...draftFields, id: masterRef.id, organizationId, amount, maximumAmount: payload.maximumAmount } as RecurringPaymentMaster) : null;
      toast({
        title: masterId ? 'Recurring master updated' : 'Recurring master created',
        description: first?.note,
        variant: first?.failed ? 'destructive' : undefined,
      });
      return masterRef.id;
    } catch (error) {
      toast({ title: 'The master was not saved', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
      return null;
    } finally {
      setSaving(false);
    }
  }

  /**
   * The first payment of a master just created, through the same path as "Generate now", so it gets
   * the same assignee notification and create-only-if-absent write. The master is saved either way:
   * a generation problem is reported, not allowed to read as a failed save.
   */
  async function generateFirst(master: RecurringPaymentMaster): Promise<{ note: string; failed: boolean }> {
    try {
      const context = await loadManualGenerationContext(organizationId, user!);
      // Same rule object the preview reads, so what gets written is what the user was shown, and the
      // same cycle automation would pick. A brand-new master has nothing generated.
      const cycle = rules ? actionableRecurringCycle(rules, new Date(), context.scheduleOptions) : null;
      if (!cycle) return { note: 'No payment was generated: the master has no cycle to generate yet. Check its start and end dates.', failed: false };
      const period = `${formatDay(cycle.billingPeriodStart)} to ${formatDay(cycle.billingPeriodEnd)}`;
      const outcome = await generateMasterCycle(master, cycle, context);
      if (outcome.kind === 'exists') return { note: `The payment for ${period} already exists.`, failed: false };
      if (outcome.activationStage) return { note: `First payment (${period}) generated and sent to ${outcome.activationStage} for action.`, failed: false };
      if (outcome.noAssignee) return { note: 'First payment generated, but nobody could be assigned to its first step. Check the payment owner, or that step’s people in Settings › Workflow.', failed: true };
      return { note: `First payment (${period}) generated, but the workflow has no first step. Check Settings › Workflow.`, failed: false };
    } catch (error) {
      return { note: `The master was saved, but its first payment could not be generated: ${error instanceof Error ? error.message : 'use Generate now on the master.'}`, failed: true };
    }
  }

  return {
    state,
    organizationId,
    organizationName: user?.organizationName || organizationId,
    draft,
    loaded,
    update,
    field,
    users,
    vendors,
    scopes,
    categoryNames,
    chooseCategory,
    categoryFields,
    setCategoryDetail,
    categoryFiles,
    setCategoryFile,
    files,
    setFiles,
    approvalRules,
    workflowSteps,
    accountHeads,
    booking,
    rules,
    cycles,
    problems,
    dirty,
    saving,
    save,
  };
}

export type MasterForm = ReturnType<typeof useMasterForm>;
