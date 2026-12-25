'use client';

/**
 * Editing a payment that nobody has signed off yet. A manual draft can also be sent to verification
 * from here: saving one used to be the last thing a person could do with it. One that Daily
 * Requisition cancelled opens on its bill alone (`BillCorrectionForm`).
 */

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { arrayUnion, collection, doc, getDoc, runTransaction, serverTimestamp, Timestamp } from 'firebase/firestore';
import { AlertTriangle, CalendarRange, FilePenLine, FilePlus2, Info, ListChecks, Loader2, Lock, MapPin, Save, Send, UsersRound } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { diffFields } from '@/lib/activity-logger';
import { db } from '@/lib/firebase';
import {
  currency, isObligationEditable, isOpenObligation, matchApprovalRule, obligationAmountOf, outstandingAmountOf, RP_COLLECTIONS, type PaymentObligation,
} from '@/lib/recurring-payments';
import { expenseLockOf, isBillCorrectable } from '@/lib/recurring-payments-action-rules';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { addDaysTo, daysBetween, formatDay } from '@/lib/recurring-payments-analytics';
import { syncRecurringPaymentApprovalInBackground } from '@/lib/recurring-payments-e-approval-service';
import { BillCorrectionForm } from './payment/bill-correction-form';
import {
  AmountInput, ChoiceSelect, focusFirstError, FORM_GRID, FormActionBar, FormField, personOptions, scopeOptions, SimilarPaymentsNotice, SummaryLine,
} from './register/form-parts';
import {
  approvalFields, hasBillDocument, loadSubmissionContext, PAYMENT_FILE_TYPES, submittedFields, tellVerifier, uploadPaymentDocument, verificationStepOf,
} from './register/manual-submission';
import { similarOpenPayments } from './register/register-model';
import { useFormLists } from './register/use-form-lists';
import { WorkflowPreview } from './register/workflow-preview';
import { RpPanel } from './rp-ui';
import { useFieldControl } from './use-field-control';
import { useGlobalScopes } from './use-global-scopes';
import { useObligations, useRpSettings } from './use-rp-data';

const TEXT_KEYS = ['title', 'vendorName', 'category', 'branchName', 'description'] as const;
const FIELD_KEYS = [...TEXT_KEYS, 'priority', 'dueDate', 'billAmount', 'projectId', 'departmentId', 'assignedTo'] as const;
type FieldKey = (typeof FIELD_KEYS)[number];
type FormValues = Record<FieldKey, string>;
type Errors = Partial<Record<FieldKey | 'verifierId' | 'billFile', string>>;

const chosen = (value: string) => (value === 'none' ? '' : value);

function Loading() {
  return (
    <div className="flex min-h-[45vh] items-center justify-center" role="status" aria-label="Loading the payment">
      <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
    </div>
  );
}

export default function PaymentEditPage({ paymentId }: { paymentId: string }) {
  const { user } = useAuth();
  const scopes = useGlobalScopes();
  const organizationId = user?.organizationId || 'default';
  const [loaded, setLoaded] = useState<{ payment: PaymentObligation | null; error: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    getDoc(doc(db, RP_COLLECTIONS.payments, paymentId))
      .then((snapshot) => {
        const data = snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as PaymentObligation) : null;
        // Another organization's payment, or a soft-deleted one, is not found — the same treatment
        // the detail page gives it.
        if (live) setLoaded({ payment: data?.organizationId === organizationId && data.deleted !== true ? data : null, error: false });
      })
      .catch(() => { if (live) setLoaded({ payment: null, error: true }); });
    return () => { live = false; };
  }, [paymentId, organizationId]);

  // Also waits for projects and departments: the form's opening values are fixed when it mounts, and
  // an older payment matched only by name would otherwise open on "none" and save '' over its scope.
  if (!loaded || scopes.loading) return <Loading />;
  if (!loaded.payment)
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
          <AlertTriangle className="h-9 w-9 text-amber-500" aria-hidden="true" />
          <p className="font-semibold">{loaded.error ? 'The payment could not be loaded' : 'Payment not found'}</p>
          <p className="text-sm text-muted-foreground">{loaded.error ? 'Check your connection, then refresh the page.' : 'It may have been deleted.'}</p>
          <Button asChild variant="outline"><Link href="/recurring-payments/payments">All payments</Link></Button>
        </CardContent>
      </Card>
    );
  if (isBillCorrectable(loaded.payment)) return <BillCorrectionForm key={loaded.payment.id} payment={loaded.payment} />;
  return <PaymentEditForm key={loaded.payment.id} payment={loaded.payment} scopes={scopes} organizationId={organizationId} />;
}

function PaymentEditForm({ payment, scopes, organizationId }: { payment: PaymentObligation; scopes: ReturnType<typeof useGlobalScopes>; organizationId: string }) {
  const { user, users } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const { field } = useFieldControl('paymentEdit');
  const { field: manualField } = useFieldControl('manualPayment');
  const { rows: payments } = useObligations();
  const { settings } = useRpSettings();
  const { vendors, isInactiveVendor, categoryOptions } = useFormLists();
  const { projects, departments, activeProjects, activeDepartments } = scopes;
  const detailHref = `/recurring-payments/payments/${payment.id}`;
  const back = useBackNavigation(detailHref, { replace: true, followReturnTo: false, fallbackLabel: 'Back to the payment' });

  /** What the form opened on. A field still equal to it is not written, so nothing is rewritten by passing through. */
  const [initial] = useState<FormValues>(() => ({
    title: payment.title || '',
    vendorName: payment.vendorName || '',
    // Trimmed, to match the option the picker lists it under.
    category: (payment.category || '').trim(),
    branchName: payment.branchName || '',
    description: payment.description || '',
    priority: payment.priority || 'Normal',
    dueDate: payment.dueDate || '',
    billAmount: payment.billAmount ? String(payment.billAmount) : '',
    projectId: payment.projectId || projects.find((item) => item.projectName === payment.projectName)?.id || 'none',
    departmentId: payment.departmentId || departments.find((item) => item.name === payment.department)?.id || 'none',
    assignedTo: payment.assignedTo || 'none',
  }));
  const [values, setValues] = useState(initial);
  const [verifierId, setVerifierId] = useState(payment.verifierId || '');
  const [billFile, setBillFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState<'save' | 'submit' | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  /** Why it is locked whatever the person's role: Expenses has it, it has ended, or it was signed off. */
  const lockReason =
    expenseLockOf(payment)
    ?? (isObligationEditable(payment) ? null
      : isOpenObligation(payment) ? 'This payment is locked: it has been verified or approved on these figures. To correct it, return it from its workflow step, or reopen it once its steps are done.'
        : `This payment is ${payment.status.toLowerCase()}, so it can no longer be changed.`);
  const moved = lockReason !== null;
  const locked = moved || !can('Edit', 'Recurring Payments.Payments');
  const isDraft = payment.status === 'Draft' && !payment.currentStepId && !payment.masterId;
  const needsBill = isDraft && settings.controls.requireBillBeforeApproval && !hasBillDocument(payment);

  const set = (key: FieldKey) => (value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };
  // Only fields Field Control shows can have changed: a hidden one has no box, and its value stays.
  // An emptied bill amount is not a change either: a bill that came in is corrected, never removed.
  const changed = FIELD_KEYS.filter((key) => {
    if (!field(key).visible) return false;
    if (key === 'billAmount') return values.billAmount.trim() !== '' && Number(values.billAmount) !== Number(initial.billAmount || Number.NaN);
    return values[key].trim() !== initial[key].trim();
  });
  const projectName = projects.find((item) => item.id === values.projectId)?.projectName || (values.projectId === initial.projectId ? payment.projectName : '') || '';
  const departmentName = departments.find((item) => item.id === values.departmentId)?.name || (values.departmentId === initial.departmentId ? payment.department : '') || '';
  const personName = (id: string) => users.find((person) => person.id === id)?.name || 'Former user';
  // Only a bill that was typed is written: the box shows the estimate as a hint, never as if a bill
  // had arrived.
  const billAmount = changed.includes('billAmount') ? Number(values.billAmount) : undefined;
  const settlement = (bill: number, current: PaymentObligation) =>
    Math.max(0, bill - Number(current.tdsAmount || 0) - Number(current.deductionAmount || 0) + Number(current.adjustmentAmount || 0));
  const bill = billAmount ?? obligationAmountOf(payment);
  const similar = useMemo(
    () => similarOpenPayments(payments, {
      id: payment.id, vendorName: values.vendorName, amounts: [bill],
      periodStart: payment.billingPeriodStart || values.dueDate, periodEnd: payment.billingPeriodEnd || values.dueDate,
    }),
    [payments, payment, values.vendorName, values.dueDate, bill],
  );

  const shownValue = (key: FieldKey, from: FormValues) => {
    const value = from[key].trim();
    if (key === 'projectId') return from === initial ? payment.projectName || 'None' : projectName || 'None';
    if (key === 'departmentId') return from === initial ? payment.department || 'None' : departmentName || 'None';
    if (key === 'assignedTo') return value === 'none' ? 'Unassigned' : personName(value);
    if (key === 'dueDate') return formatDay(value);
    if (key === 'billAmount') return value ? currency(Number(value)) : 'None';
    return value || 'Blank';
  };

  function check(intent: 'save' | 'submit'): Errors {
    const found: Errors = {};
    for (const key of FIELD_KEYS) {
      const setting = field(key);
      if (setting.visible && setting.required && !chosen(values[key]).trim()) found[key] = `${setting.label} is required`;
    }
    if (field('dueDate').visible && !values.dueDate) found.dueDate = `${field('dueDate').label} is required`;
    if (values.billAmount.trim() && !(Number(values.billAmount) > 0)) found.billAmount = 'Enter an amount above zero';
    if (intent === 'submit') {
      if (!verifierId) found.verifierId = 'Choose who verifies the bill';
      if (needsBill && !billFile?.size) found.billFile = 'Attach the bill to submit this payment';
    }
    return found;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || locked || saving) return;
    const intent = isDraft && ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'submit' ? 'submit' : 'save';
    const found = check(intent);
    setErrors(found);
    const problems = Object.values(found);
    if (problems.length) {
      focusFirstError(formRef.current);
      return toast({ title: problems[0], description: problems.length > 1 ? `and ${problems.length - 1} more, marked in the form` : undefined, variant: 'destructive' });
    }
    const draftChanged = isDraft && (verifierId !== (payment.verifierId || '') || Boolean(billFile?.size));
    if (intent === 'save' && !changed.length && !draftChanged) return toast({ title: 'Nothing has been changed' });

    const edits: Record<string, unknown> = {};
    for (const key of TEXT_KEYS) if (changed.includes(key)) edits[key] = values[key].trim();
    if (changed.includes('priority')) edits.priority = values.priority || 'Normal';
    if (changed.includes('assignedTo')) edits.assignedTo = chosen(values.assignedTo);
    if (changed.includes('projectId')) Object.assign(edits, { projectId: chosen(values.projectId), projectName });
    if (changed.includes('departmentId')) Object.assign(edits, { departmentId: chosen(values.departmentId), department: departmentName });
    if (isDraft && verifierId) edits.verifierId = verifierId;

    setSaving(intent);
    try {
      // Drafts only: read outside the transaction, which can read single documents but not lists.
      const submission = isDraft ? await loadSubmissionContext(organizationId, user) : null;
      const step = submission ? verificationStepOf(submission.workflow) : undefined;
      if (intent === 'submit' && !step) throw new Error('The workflow has no steps. An administrator has to set it up under Settings.');
      const uploaded = isDraft && billFile?.size
        ? await uploadPaymentDocument({
            organizationId, paymentId: payment.id, file: billFile, category: 'Bill', stepId: step?.id || 'manual',
            action: 'Manual Payment Created', userId: user.id, version: (payment.documentReferences || []).length + 1,
          })
        : null;

      const paymentRef = doc(db, RP_COLLECTIONS.payments, payment.id);
      // Filled inside the transaction from the record it actually updated, so the log says what changed.
      let changes: ReturnType<typeof diffFields> = {};
      await runTransaction(db, async (transaction) => {
        // Re-read, so a payment verified or approved since this form opened is refused rather than
        // edited on the strength of a stale lock check.
        const snapshot = await transaction.get(paymentRef);
        const current = snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as PaymentObligation) : null;
        if (!current || current.organizationId !== organizationId || !isObligationEditable(current) || expenseLockOf(current))
          throw new Error('This payment has moved past the editable stages and can no longer be changed here.');
        if (isDraft && (current.status !== 'Draft' || current.currentStepId))
          throw new Error('This draft has already entered the workflow. Refresh the page to see where it is.');

        const next: Record<string, unknown> = { ...edits, updatedAt: serverTimestamp() };
        if (changed.includes('dueDate') && values.dueDate !== current.dueDate) {
          next.dueDate = values.dueDate;
          // The grace and bill-expected dates are offsets from the due date, so they move with it —
          // otherwise a postponed payment still falls Overdue on its old date.
          const shift = current.dueDate ? daysBetween(current.dueDate, values.dueDate) : 0;
          if (current.overdueDate) next.overdueDate = addDaysTo(current.overdueDate, shift);
          if (current.expectedBillDate) next.expectedBillDate = addDaysTo(current.expectedBillDate, shift);
        }
        if (billAmount !== undefined) {
          next.billAmount = billAmount;
          next.outstandingAmount = outstandingAmountOf({ ...current, billAmount });
          // Kept in step with the bill: the payment page and its print show it as what to pay.
          if (current.netPayableAmount !== undefined) next.netPayableAmount = settlement(billAmount, current);
          // A manual payment has no estimate apart from its bill, so there is nothing to vary from.
          if (isDraft) next.expectedAmount = billAmount;
        }
        if (submission) {
          // Matched again: the rule was chosen on the amount, category and project the draft had then.
          Object.assign(next, approvalFields(matchApprovalRule(submission.rules, {
            amount: Number(next.netPayableAmount ?? current.netPayableAmount ?? settlement(billAmount ?? obligationAmountOf(current), current)),
            category: String(next.category ?? current.category ?? ''),
            projectId: String(next.projectId ?? current.projectId ?? ''),
            projectName: String(next.projectName ?? current.projectName ?? ''),
          })));
          if (uploaded) next.documentReferences = arrayUnion(uploaded);
        }
        const timestamp = Timestamp.now();
        if (intent === 'submit' && submission && step) {
          Object.assign(next, submittedFields(step, verifierId, submission.calendar, timestamp));
          next.workflowHistory = arrayUnion({ action: 'Submitted', comment: '', userId: user.id, userName: user.name, stepId: step.id, stepName: step.name, timestamp });
        }
        transaction.update(paymentRef, next);
        const { documentReferences: _files, workflowHistory: _history, ...recorded } = next;
        changes = diffFields(current as unknown as Record<string, unknown>, recorded);
        transaction.set(doc(collection(paymentRef, RP_COLLECTIONS.auditLogs)), {
          organizationId: current.organizationId,
          paymentId: payment.id,
          action: intent === 'submit' ? 'Manual payment submitted' : 'Payment edited',
          summary: intent === 'submit' ? `Draft submitted for ${step?.name}` : `Changed: ${[...changed.map((key) => field(key).label), ...(draftChanged ? ['submission details'] : [])].join(', ')}`,
          page: `${detailHref}/edit`,
          recordId: payment.id,
          previousValue: { title: current.title, vendorName: current.vendorName, dueDate: current.dueDate, billAmount: current.billAmount ?? null, status: current.status },
          newValue: recorded,
          userId: user.id,
          userName: user.name,
          createdAt: serverTimestamp(),
        });
      });
      const title = String(edits.title ?? payment.title);
      logRecurringActivity(user, intent === 'submit' ? 'Submit Manual Payment' : 'Edit Payment', { changes }, { recordId: payment.id, recordRef: title });
      if (intent === 'submit' && step) {
        tellVerifier(verifierId, step, { id: payment.id, title, dueDate: values.dueDate || payment.dueDate });
        syncRecurringPaymentApprovalInBackground(payment.id, user);
      }
      toast(intent === 'submit'
        ? { title: 'Payment submitted for verification', description: `${title} is with ${personName(verifierId)}.` }
        : { title: 'Payment updated' });
      back.go();
    } catch (error) {
      toast({ title: 'The payment could not be updated', description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setSaving(null);
    }
  }

  const textField = (key: 'title' | 'vendorName' | 'branchName', className?: string, list?: string) => (
    <FormField setting={field(key)} error={errors[key]} hint={key === 'vendorName' && isInactiveVendor(values.vendorName) ? 'This vendor is inactive in the vendor list' : undefined} className={className}>
      {(control) => <Input {...control} list={list} autoComplete="off" disabled={locked} value={values[key]} onChange={(event) => set(key)(event.target.value)} />}
    </FormField>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        icon={FilePenLine}
        breadcrumbs={[
          { label: 'Recurring Payments', href: '/recurring-payments' },
          { label: 'All payments', href: '/recurring-payments/payments' },
          { label: payment.title, href: detailHref },
        ]}
        title="Edit payment"
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
      {locked && (
        <div role="status" className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-900">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            {lockReason ?? 'Your role allows viewing this payment, not changing it.'}
          </p>
        </div>
      )}
      <form ref={formRef} onSubmit={save} noValidate className="space-y-4">
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="min-w-0 space-y-4">
            <RpPanel title="What and who" icon={FilePlus2}>
              <div className={FORM_GRID}>
                {textField('title', 'sm:col-span-2')}
                <FormField setting={field('priority')} error={errors.priority}>
                  {(control) => (
                    <ChoiceSelect
                      control={control}
                      disabled={locked}
                      value={values.priority}
                      onChange={set('priority')}
                      options={[...new Set(['Low', 'Normal', 'High', 'Critical', initial.priority])].map((value) => ({ value, label: value }))}
                    />
                  )}
                </FormField>
                {textField('vendorName', 'xl:col-span-2', 'edit-payment-vendors')}
                <datalist id="edit-payment-vendors">{vendors.map((name) => <option key={name} value={name} />)}</datalist>
                <FormField setting={field('category')} error={errors.category}>
                  {(control) => <ChoiceSelect control={control} disabled={locked} value={values.category} onChange={set('category')} placeholder="Choose a category" options={categoryOptions(initial.category)} />}
                </FormField>
                <FormField setting={field('description')} error={errors.description} className="sm:col-span-2 xl:col-span-3">
                  {(control) => <Textarea {...control} rows={2} disabled={locked} value={values.description} onChange={(event) => set('description')(event.target.value)} />}
                </FormField>
              </div>
            </RpPanel>
            <RpPanel title="Due date and amount" icon={CalendarRange}>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField setting={{ ...field('dueDate'), required: true }} error={errors.dueDate} info="The end of grace and the date the bill is expected move by the same number of days.">
                  {(control) => <Input {...control} type="date" disabled={locked} value={values.dueDate} onChange={(event) => set('dueDate')(event.target.value)} />}
                </FormField>
                <FormField
                  setting={field('billAmount')}
                  error={errors.billAmount}
                  hint={payment.billAmount ? (values.billAmount.trim() ? undefined : `Left blank, the bill stays at ${currency(payment.billAmount)}`) : `No bill yet. Expected: ${currency(payment.expectedAmount)}`}
                >
                  {(control) => <AmountInput control={control} disabled={locked} value={values.billAmount} onChange={set('billAmount')} />}
                </FormField>
              </div>
            </RpPanel>
            <RpPanel title="Where it is charged" icon={MapPin}>
              <div className={FORM_GRID}>
                {/* A closed project or department stays on offer while it is the current value, so a
                    field nobody touched goes back as it came. */}
                <FormField setting={field('projectId')} error={errors.projectId}>
                  {(control) => <ChoiceSelect control={control} disabled={locked} value={values.projectId} onChange={set('projectId')} options={scopeOptions(activeProjects.map((item) => ({ value: item.id, label: item.projectName })), 'No project', values.projectId, projectName)} />}
                </FormField>
                <FormField setting={field('departmentId')} error={errors.departmentId}>
                  {(control) => <ChoiceSelect control={control} disabled={locked} value={values.departmentId} onChange={set('departmentId')} options={scopeOptions(activeDepartments.map((item) => ({ value: item.id, label: item.name })), 'No department', values.departmentId, departmentName)} />}
                </FormField>
                {textField('branchName')}
              </div>
            </RpPanel>
            <RpPanel title="People" icon={UsersRound} info={isDraft ? undefined : 'Changes who owns the payment. To hand over the step it is on now, use Reassign on the payment.'}>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField setting={field('assignedTo')} error={errors.assignedTo}>
                  {(control) => <ChoiceSelect control={control} disabled={locked} value={values.assignedTo} onChange={set('assignedTo')} options={[{ value: 'none', label: 'Unassigned' }, ...personOptions(users, values.assignedTo)]} />}
                </FormField>
                {isDraft && (
                  <FormField setting={{ ...manualField('verifierId'), required: false }} error={errors.verifierId} hint="Needed to submit">
                    {(control) => <ChoiceSelect control={control} disabled={locked} value={verifierId} onChange={(value) => { setVerifierId(value); setErrors((current) => ({ ...current, verifierId: undefined })); }} placeholder="Choose a person" options={personOptions(users, verifierId)} />}
                  </FormField>
                )}
                {isDraft && !hasBillDocument(payment) && (
                  <FormField setting={{ ...manualField('billFile'), visible: true, required: false }} error={errors.billFile} hint={needsBill ? 'Needed to submit. PDF, picture, Excel or Word' : 'PDF, picture, Excel or Word'} className="sm:col-span-2">
                    {(control) => <Input {...control} type="file" accept={PAYMENT_FILE_TYPES} disabled={locked} onChange={(event) => { setBillFile(event.target.files?.[0] ?? null); setErrors((current) => ({ ...current, billFile: undefined })); }} />}
                  </FormField>
                )}
              </div>
            </RpPanel>
          </div>

          <aside aria-label="Summary" className="grid min-w-0 grid-cols-1 items-start gap-4 sm:grid-cols-2 xl:sticky xl:top-[calc(var(--app-header-offset,4rem)+1rem)] xl:grid-cols-1 xl:self-start">
            {!locked && similar.length > 0 && <div className="sm:col-span-2 xl:col-span-1"><SimilarPaymentsNotice payments={similar} /></div>}
            <RpPanel title="This payment" icon={Info}>
              <dl className="space-y-1.5">
                <SummaryLine label="Status" value={<StatusBadge status={payment.status} />} />
                <SummaryLine label="Period from" value={formatDay(payment.billingPeriodStart)} />
                <SummaryLine label="Period to" value={formatDay(payment.billingPeriodEnd)} />
                <SummaryLine label="Bill number" value={<span className="break-all">{payment.billNumber || '—'}</span>} />
                <SummaryLine label="Expected" value={currency(payment.expectedAmount)} />
              </dl>
              <p className="mt-3 break-all border-t pt-3 text-xs text-muted-foreground">Payment ID {payment.id}</p>
            </RpPanel>
            {!locked && (
              <RpPanel title="Changes" icon={FilePenLine} info="Every change is kept in the payment's history.">
                {changed.length ? (
                  <ul className="space-y-2 text-sm" aria-live="polite">
                    {changed.map((key) => (
                      <li key={key} className="min-w-0">
                        <p className="text-xs text-muted-foreground">{field(key).label}</p>
                        <p className="line-clamp-3 break-words"><s className="text-muted-foreground">{shownValue(key, initial)}</s> {shownValue(key, values)}</p>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-muted-foreground">Nothing changed yet.</p>}
              </RpPanel>
            )}
            {isDraft && !locked && (
              <RpPanel title="After you submit" icon={ListChecks}>
                <WorkflowPreview
                  personName={personName}
                  payment={{
                    category: values.category, projectId: chosen(values.projectId), projectName, gross: bill, netPayable: settlement(bill, payment),
                    ownerId: chosen(values.assignedTo), verifierId, approverId: payment.approverId || '', accountsProcessorId: payment.accountsProcessorId || '',
                  }}
                />
              </RpPanel>
            )}
          </aside>
        </div>

        <FormActionBar>
          <Button type="button" variant="outline" onClick={() => back.go()} disabled={saving !== null}>{locked ? 'Back' : 'Cancel'}</Button>
          {!locked && (
            <Button type="submit" value="save" variant={isDraft ? 'secondary' : 'default'} disabled={saving !== null}>
              {saving === 'save' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="mr-2 h-4 w-4" aria-hidden="true" />}
              {isDraft ? 'Save draft' : 'Save changes'}
            </Button>
          )}
          {!locked && isDraft && (
            <Button type="submit" value="submit" disabled={saving !== null}>
              {saving === 'submit' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="mr-2 h-4 w-4" aria-hidden="true" />}
              Submit
            </Button>
          )}
        </FormActionBar>
      </form>
    </div>
  );
}
