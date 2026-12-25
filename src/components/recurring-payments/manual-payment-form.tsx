'use client';

/** A bill paid once, outside the masters: entered whole, then sent to verification or kept as a draft. */

import { useMemo, useRef, useState, type ComponentProps, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { collection, doc, getDocs, query, serverTimestamp, Timestamp, where, writeBatch } from 'firebase/firestore';
import { CalendarRange, FilePlus2, IndianRupee, ListChecks, Loader2, MapPin, Paperclip, Save, Send, UsersRound } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { PageAccessDenied } from '@/components/shared/module-shell';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import { markNextNavigationAsReplace } from '@/lib/navigation-history';
import { currency, expenseDetailsOf, matchApprovalRule, recurringDateOnly, RP_COLLECTIONS } from '@/lib/recurring-payments';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { syncRecurringPaymentApprovalInBackground } from '@/lib/recurring-payments-e-approval-service';
import { RP_FORM_REGISTRY } from '@/lib/recurring-payments-field-registry';
import {
  AmountInput, ChoiceSelect, focusFirstError, FORM_GRID, FormActionBar, FormField, personOptions, scopeOptions, SimilarPaymentsNotice, SummaryLine,
} from './register/form-parts';
import {
  approvalFields, DRAFT_FIELDS, loadSubmissionContext, PAYMENT_FILE_TYPES, submittedFields, tellVerifier, uploadPaymentDocument, verificationStepOf,
} from './register/manual-submission';
import { similarOpenPayments } from './register/register-model';
import { useFormLists } from './register/use-form-lists';
import { WorkflowPreview } from './register/workflow-preview';
import { RpPanel } from './rp-ui';
import { useFieldControl } from './use-field-control';
import { useGlobalScopes } from './use-global-scopes';
import { useObligations, useRpSettings } from './use-rp-data';

const PRIORITIES = ['Low', 'Normal', 'High', 'Critical'].map((value) => ({ value, label: value }));

/** What differs from one bill to the next, and is cleared for "Add another". */
const BLANK_BILL = {
  title: '', description: '', billNumber: '', billDate: '', billingPeriodStart: '', billingPeriodEnd: '', dueDate: '', exceptionReason: '',
  billAmount: '', taxAmount: '', tdsAmount: '', deductionAmount: '', adjustmentAmount: '', notes: '',
};
/** Who and where: usually the same for the next bill, so kept. */
const BLANK_SETUP = {
  vendorName: '', category: '', priority: 'Normal', branchName: '', projectId: 'none', departmentId: 'none',
  ownerId: '', verifierId: '', approverId: '',
};
const BLANK_FORM = { ...BLANK_BILL, ...BLANK_SETUP };

type FormValues = typeof BLANK_FORM;
type FieldKey = keyof FormValues;
type FileKey = 'billFile' | 'supportingFile';
type Errors = Partial<Record<FieldKey | FileKey, string>>;

const toRupees = (value: number) => Math.round(value * 100) / 100;
const chosen = (value: string) => (value === 'none' ? '' : value);

export default function ManualPaymentForm() {
  const router = useRouter();
  const back = useBackNavigation('/recurring-payments/payments', { replace: true });
  const { user, users } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const { field } = useFieldControl('manualPayment');
  const organizationId = user?.organizationId || 'default';
  const { projects, departments, activeProjects, activeDepartments } = useGlobalScopes();
  const { rows: payments } = useObligations();
  const { settings: liveSettings } = useRpSettings();
  const { vendors, isInactiveVendor, categoryOptions } = useFormLists();
  const [values, setValues] = useState<FormValues>(BLANK_FORM);
  const [files, setFiles] = useState<Record<FileKey, File | null>>({ billFile: null, supportingFile: null });
  /** Changed to empty the file boxes, whose content the browser keeps to itself. */
  const [round, setRound] = useState(0);
  const [errors, setErrors] = useState<Errors>({});
  const [addAnother, setAddAnother] = useState(false);
  const [saving, setSaving] = useState<'draft' | 'submit' | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const set = (key: FieldKey) => (value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };
  const setFile = (key: FileKey) => (file: File | null) => {
    setFiles((current) => ({ ...current, [key]: file }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const amounts = {
    bill: Number(values.billAmount || 0),
    tax: Number(values.taxAmount || 0),
    tds: Number(values.tdsAmount || 0),
    deduction: Number(values.deductionAmount || 0),
    adjustment: Number(values.adjustmentAmount || 0),
  };
  // The payment settles against the gross invoice (bill + tax), which is what Expenses is asked for.
  // TDS and deductions are settled by Daily Requisition's own check, so they stay informational here
  // and `netPayableAmount` is only the expected cash outflow.
  const gross = toRupees(amounts.bill + amounts.tax);
  const netPayable = toRupees(Math.max(0, gross - amounts.tds - amounts.deduction + amounts.adjustment));
  // The period as it will be stored, after the bill-date and due-date fallbacks.
  const periodStart = values.billingPeriodStart || values.billDate || values.dueDate;
  const periodEnd = values.billingPeriodEnd || values.billDate || values.dueDate;
  const dueBeforeBill = Boolean(values.billDate && values.dueDate && values.dueDate < values.billDate);
  const projectId = chosen(values.projectId);
  const departmentId = chosen(values.departmentId);
  const projectName = projects.find((item) => item.id === projectId)?.projectName || '';
  const similar = useMemo(
    () => similarOpenPayments(payments, { vendorName: values.vendorName, amounts: [gross, amounts.bill], periodStart, periodEnd }),
    [payments, values.vendorName, gross, amounts.bill, periodStart, periodEnd],
  );
  // What the expense request will need and neither this form nor the settings say yet. Asked for
  // here only where the form has a place for it; the rest is asked for when it is sent.
  const requestNeeds = expenseDetailsOf(
    { title: values.title, category: values.category, vendorName: values.vendorName, projectId, departmentId, billingPeriodStart: periodStart, billingPeriodEnd: periodEnd, billAmount: gross, expectedAmount: gross, paidAmount: 0 },
    null,
    liveSettings.expense,
  ).missing.filter((need) => need !== 'vendor' && need !== 'amount');
  const personName = (id: string) => users.find((person) => person.id === id)?.name || 'Former user';

  const missing = RP_FORM_REGISTRY.manualPayment.fields.filter((item) => {
    // Nobody pays a bill in this module any more, so the form does not ask who will.
    const setting = field(item.key);
    if (!setting.visible || !setting.required) return false;
    if (item.key === 'billFile' || item.key === 'supportingFile') return !files[item.key]?.size;
    return !chosen(values[item.key as FieldKey]).trim();
  });

  function check(): Errors {
    const found: Errors = {};
    for (const item of missing) found[item.key as FieldKey | FileKey] = `${field(item.key).label} is required`;
    if (!found.billAmount && amounts.bill <= 0) found.billAmount = 'Enter an amount above zero';
    for (const key of ['taxAmount', 'tdsAmount', 'deductionAmount'] as const) if (Number(values[key] || 0) < 0) found[key] = 'This cannot be negative';
    if (periodStart && periodEnd && periodEnd < periodStart) found[field('billingPeriodEnd').visible ? 'billingPeriodEnd' : 'billingPeriodStart'] = 'The period cannot end before it starts';
    // Not asked for where Field Control hides the box: nobody could answer it.
    if (dueBeforeBill && field('exceptionReason').visible && !values.exceptionReason.trim()) found.exceptionReason = 'Say why the due date is before the bill date';
    return found;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    if (!user || !can('Add', 'Recurring Payments.Payments'))
      return toast({ title: 'You do not have permission to create payments', variant: 'destructive' });
    const intent = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'submit' ? 'submit' : 'draft';
    const found = check();
    if (intent === 'submit' && liveSettings.controls.requireBillBeforeApproval && !files.billFile?.size) found.billFile = 'Attach the bill to submit this payment';
    setErrors(found);
    const problems = Object.values(found);
    if (problems.length) {
      focusFirstError(formRef.current);
      return toast({ title: problems[0], description: problems.length > 1 ? `and ${problems.length - 1} more, marked in the form` : undefined, variant: 'destructive' });
    }

    const title = values.title.trim();
    const vendorName = values.vendorName.trim();
    const billNumber = values.billNumber.trim();
    setSaving(intent);
    try {
      const existing = await getDocs(query(collection(db, RP_COLLECTIONS.payments), where('organizationId', '==', organizationId)));
      const duplicate = existing.docs.find((item) => {
        const payment = item.data();
        // A deleted payment is not a duplicate of anything: it is hidden from every register and
        // report, so matching against it blocked re-entering a bill the user had just deleted with
        // an error pointing at a record they could no longer open.
        if (payment.deleted === true) return false;
        return (
          String(payment.vendorName || '').trim().toLowerCase() === vendorName.toLowerCase() &&
          String(payment.billNumber || '').trim().toLowerCase() === billNumber.toLowerCase() &&
          String(payment.billDate || '') === values.billDate &&
          // Older manual bills stored billAmount without tax; match either basis.
          [gross, amounts.bill].some((amount) => Math.abs(amount - Number(payment.billAmount || 0)) < 0.01)
        );
      });
      if (duplicate) throw new Error(`This bill is already entered as "${duplicate.data().title || duplicate.id}".`);

      const { settings, workflow, rules, calendar } = await loadSubmissionContext(organizationId, user);
      if (intent === 'submit' && settings.controls.requireBillBeforeApproval && !files.billFile?.size) {
        setErrors({ billFile: 'Attach the bill to submit this payment' });
        focusFirstError(formRef.current);
        throw new Error('A bill attachment is required before submission.');
      }
      const step = verificationStepOf(workflow);
      if (intent === 'submit' && !step) throw new Error('The workflow has no steps. An administrator has to set it up under Settings.');

      // Everything that can refuse the payment has been asked by now, so no file is uploaded for one
      // that is then turned away.
      const paymentRef = doc(collection(db, RP_COLLECTIONS.payments));
      const documents = [];
      for (const [file, category] of [[files.billFile, 'Bill'], [files.supportingFile, 'Supporting document']] as const) {
        if (!file?.size) continue;
        documents.push(await uploadPaymentDocument({
          organizationId, paymentId: paymentRef.id, file, category, stepId: step?.id || 'manual', action: 'Manual Payment Created', userId: user.id, version: documents.length + 1,
        }));
      }

      // The shared matcher, not a copy: a rule with no upper limit is stored as 0, and the copy that
      // stood here read it as "up to ₹0" and passed it over.
      const approvalRule = matchApprovalRule(rules, { amount: netPayable, category: values.category, projectId, projectName });
      const timestamp = Timestamp.now();
      const submitted = intent === 'submit' && step ? submittedFields(step, values.verifierId, calendar, timestamp) : null;
      const status = submitted ? submitted.status : DRAFT_FIELDS.status;
      const reason = dueBeforeBill ? values.exceptionReason.trim() : '';
      const batch = writeBatch(db);
      batch.set(paymentRef, {
        organizationId,
        cycleKey: `${organizationId}_manual_${paymentRef.id}`,
        sourceType: 'Manual',
        masterId: '',
        title,
        category: values.category,
        vendorName,
        description: values.description,
        branchName: values.branchName,
        projectId,
        projectName,
        departmentId,
        department: departments.find((item) => item.id === departmentId)?.name || '',
        priority: values.priority || 'Normal',
        billNumber,
        billDate: values.billDate,
        billReceivedDate: recurringDateOnly(new Date()),
        billingPeriodStart: periodStart,
        billingPeriodEnd: periodEnd,
        dueDate: values.dueDate,
        expectedAmount: gross,
        billAmount: gross,
        taxAmount: amounts.tax,
        tdsAmount: amounts.tds,
        deductionAmount: amounts.deduction,
        adjustmentAmount: amounts.adjustment,
        netPayableAmount: netPayable,
        paidAmount: 0,
        settledAmount: 0,
        // outstandingAmountOf with nothing settled yet.
        outstandingAmount: gross,
        assignedTo: values.ownerId,
        verifierId: values.verifierId,
        approverId: chosen(values.approverId),
        ...approvalFields(approvalRule),
        generatedAutomatically: false,
        ...(submitted ?? DRAFT_FIELDS),
        documentReferences: documents,
        workflowHistory: [
          {
            action: submitted ? 'Created and submitted' : 'Saved as draft',
            comment: [values.notes.trim(), reason && `Due before the bill date: ${reason}`].filter(Boolean).join('\n'),
            userId: user.id,
            userName: user.name,
            stepId: step?.id || 'manual',
            stepName: submitted ? submitted.stage : 'Draft',
            timestamp,
          },
        ],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(collection(paymentRef, RP_COLLECTIONS.auditLogs)), {
        organizationId,
        paymentId: paymentRef.id,
        action: submitted ? 'Manual payment submitted' : 'Manual payment draft created',
        summary: `${title} for ${currency(netPayable)}`,
        page: '/recurring-payments/payments/new',
        recordId: paymentRef.id,
        previousValue: null,
        newValue: { status, netPayable, ...(reason ? { exceptionReason: reason } : {}) },
        userId: user.id,
        userName: user.name,
        reason: values.notes,
        createdAt: timestamp,
      });
      await batch.commit();
      logRecurringActivity(user, submitted ? 'Create Manual Payment' : 'Save Manual Payment Draft', {
        status, vendor: vendorName || undefined, category: values.category || undefined, netPayable,
      }, { recordId: paymentRef.id, recordRef: title });
      if (submitted && step) tellVerifier(values.verifierId, step, { id: paymentRef.id, title, dueDate: values.dueDate });

      toast({
        title: submitted ? 'Payment submitted for verification' : 'Draft saved',
        description: submitted ? `${title} is with ${personName(values.verifierId)}.` : title,
      });
      if (addAnother) {
        // The payment page raises the mirrored E-Approval request when it opens; here it does not open.
        if (submitted) syncRecurringPaymentApprovalInBackground(paymentRef.id, user);
        setValues((current) => ({ ...current, ...BLANK_BILL }));
        setFiles({ billFile: null, supportingFile: null });
        setRound((current) => current + 1);
        requestAnimationFrame(() => formRef.current?.querySelector<HTMLInputElement>('input')?.focus());
      } else {
        markNextNavigationAsReplace();
        router.replace(`/recurring-payments/payments/${paymentRef.id}`);
      }
    } catch (error) {
      toast({ title: 'The payment could not be saved', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setSaving(null);
    }
  }

  if (!can('Add', 'Recurring Payments.Payments')) return <PageAccessDenied message="Your role does not allow creating payments." />;

  const textField = (key: FieldKey, props: ComponentProps<typeof Input> = {}, className?: string) => (
    <FormField setting={field(key)} error={errors[key]} hint={key === 'vendorName' && isInactiveVendor(values.vendorName) ? 'This vendor is inactive in the vendor list' : undefined} className={className}>
      {(control) => <Input {...props} {...control} value={values[key]} onChange={(event) => set(key)(event.target.value)} />}
    </FormField>
  );
  const amountField = (key: 'billAmount' | 'taxAmount' | 'tdsAmount' | 'deductionAmount' | 'adjustmentAmount', info?: string) => (
    <FormField setting={field(key)} error={errors[key]} info={info}>
      {(control) => <AmountInput control={control} value={values[key]} onChange={set(key)} allowNegative={key === 'adjustmentAmount'} />}
    </FormField>
  );
  const personField = (key: 'ownerId' | 'verifierId' | 'approverId', info: string) => (
    <FormField setting={field(key)} error={errors[key]} info={info}>
      {(control) => (
        <ChoiceSelect
          control={control}
          value={values[key]}
          onChange={set(key)}
          placeholder="Choose a person"
          options={[...(field(key).required ? [] : [{ value: 'none', label: 'Nobody in particular' }]), ...personOptions(users, values[key])]}
        />
      )}
    </FormField>
  );
  const fileField = (key: FileKey) => (
    <FormField setting={field(key)} error={errors[key]} hint={`${key === 'billFile' && liveSettings.controls.requireBillBeforeApproval ? 'Needed to submit. ' : ''}PDF, picture, Excel or Word`}>
      {(control) => <Input key={round} {...control} type="file" accept={PAYMENT_FILE_TYPES} onChange={(event) => setFile(key)(event.target.files?.[0] ?? null)} />}
    </FormField>
  );
  const showsReason = dueBeforeBill || field('exceptionReason').required || Boolean(values.exceptionReason);

  return (
    <div className="space-y-4">
      <PageHeader
        icon={FilePlus2}
        breadcrumbs={[{ label: 'Recurring Payments', href: '/recurring-payments' }, { label: 'All payments', href: '/recurring-payments/payments' }]}
        title="New payment"
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
      {/* Checked here rather than by the browser, which cannot reach the pickers or name the field. */}
      <form ref={formRef} onSubmit={submit} noValidate className="space-y-4">
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="min-w-0 space-y-4">
            <RpPanel title="What and who" icon={FilePlus2} info="A payment entered here is made once. For a bill that repeats, add a recurring master instead.">
              <div className={FORM_GRID}>
                {textField('title', { autoComplete: 'off' }, 'sm:col-span-2')}
                <FormField setting={field('priority')}>
                  {(control) => <ChoiceSelect control={control} value={values.priority} onChange={set('priority')} options={PRIORITIES} />}
                </FormField>
                {textField('vendorName', { list: 'manual-payment-vendors', autoComplete: 'off' }, 'xl:col-span-2')}
                <datalist id="manual-payment-vendors">
                  {vendors.map((name) => <option key={name} value={name} />)}
                </datalist>
                <FormField setting={field('category')} error={errors.category}>
                  {(control) => (
                    <ChoiceSelect
                      control={control}
                      value={values.category}
                      onChange={set('category')}
                      placeholder="Choose a category"
                      options={categoryOptions(values.category)}
                    />
                  )}
                </FormField>
                <FormField setting={field('description')} error={errors.description} className="sm:col-span-2 xl:col-span-3">
                  {(control) => <Textarea {...control} rows={2} value={values.description} onChange={(event) => set('description')(event.target.value)} />}
                </FormField>
              </div>
            </RpPanel>

            <RpPanel title="Period and dates" icon={CalendarRange} info="Leave the period blank for a bill that covers a single day: the bill date is used, or the due date without one.">
              <div className={FORM_GRID}>
                {textField('billNumber', { autoComplete: 'off' })}
                {textField('billDate', { type: 'date' })}
                {textField('dueDate', { type: 'date' })}
                {textField('billingPeriodStart', { type: 'date' })}
                {textField('billingPeriodEnd', { type: 'date', min: values.billingPeriodStart || undefined })}
                {showsReason && (
                  <FormField
                    setting={{ ...field('exceptionReason'), required: field('exceptionReason').required || dueBeforeBill }}
                    error={errors.exceptionReason}
                    hint={dueBeforeBill ? 'The due date is before the bill date' : undefined}
                    className="sm:col-span-2 xl:col-span-3"
                  >
                    {(control) => <Input {...control} value={values.exceptionReason} onChange={(event) => set('exceptionReason')(event.target.value)} />}
                  </FormField>
                )}
              </div>
            </RpPanel>

            <RpPanel title="Amount" icon={IndianRupee}>
              <div className={FORM_GRID}>
                {amountField('billAmount', 'The bill before tax.')}
                {amountField('taxAmount')}
                {amountField('tdsAmount', 'Held back from the vendor. Daily Requisition checks it again before the bill is paid.')}
                {amountField('deductionAmount')}
                {amountField('adjustmentAmount', 'Added to what the vendor receives. Enter a minus for a reduction.')}
              </div>
            </RpPanel>

            <RpPanel title="Where it is charged" icon={MapPin}>
              <div className={FORM_GRID}>
                <FormField setting={field('projectId')} error={errors.projectId} hint={requestNeeds.includes('project') ? 'Needed for the expense request' : undefined}>
                  {(control) => <ChoiceSelect control={control} value={values.projectId} onChange={set('projectId')} options={scopeOptions(activeProjects.map((item) => ({ value: item.id, label: item.projectName })), 'No project', values.projectId, projectName)} />}
                </FormField>
                <FormField setting={field('departmentId')} error={errors.departmentId} hint={requestNeeds.includes('department') ? 'Needed for the expense request' : undefined}>
                  {(control) => <ChoiceSelect control={control} value={values.departmentId} onChange={set('departmentId')} options={scopeOptions(activeDepartments.map((item) => ({ value: item.id, label: item.name })), 'No department', values.departmentId)} />}
                </FormField>
                {textField('branchName')}
              </div>
            </RpPanel>

            <RpPanel title="People" icon={UsersRound}>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {personField('ownerId', 'Answers for this payment and gets its reminders.')}
                {personField('verifierId', 'Checks the bill first, once the payment is submitted.')}
                {personField('approverId', 'Approves where neither an approval rule nor the workflow step names somebody.')}
              </div>
            </RpPanel>

            <RpPanel title="Attachments and notes" icon={Paperclip}>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {fileField('billFile')}
                {fileField('supportingFile')}
                <FormField setting={field('notes')} error={errors.notes} className="sm:col-span-2">
                  {(control) => <Textarea {...control} rows={2} value={values.notes} onChange={(event) => set('notes')(event.target.value)} />}
                </FormField>
              </div>
            </RpPanel>
          </div>

          <aside aria-label="Summary" className="grid min-w-0 grid-cols-1 items-start gap-4 sm:grid-cols-2 xl:sticky xl:top-[calc(var(--app-header-offset,4rem)+1rem)] xl:grid-cols-1 xl:self-start">
            {similar.length > 0 && <div className="sm:col-span-2 xl:col-span-1"><SimilarPaymentsNotice payments={similar} /></div>}
            <RpPanel title="To pay" icon={IndianRupee}>
              <dl className="space-y-1.5" aria-live="polite">
                <SummaryLine label="Bill" value={currency(amounts.bill)} />
                {amounts.tax !== 0 && <SummaryLine label="Tax" value={`+ ${currency(amounts.tax)}`} />}
                {amounts.tds !== 0 && <SummaryLine label="TDS" value={`− ${currency(amounts.tds)}`} />}
                {amounts.deduction !== 0 && <SummaryLine label="Deductions" value={`− ${currency(amounts.deduction)}`} />}
                {amounts.adjustment !== 0 && <SummaryLine label="Adjustment" value={`${amounts.adjustment < 0 ? '−' : '+'} ${currency(Math.abs(amounts.adjustment))}`} />}
                <SummaryLine label="Net payable" value={currency(netPayable)} strong />
              </dl>
            </RpPanel>
            <RpPanel
              title="After you submit"
              icon={ListChecks}
              info="A draft goes to nobody when you save it. Submit it later from its Edit page. Once approved, a bill is paid through Expenses, Daily Requisition and Bank Balance."
            >
              <WorkflowPreview
                personName={personName}
                payment={{
                  category: values.category, projectId, projectName, gross, netPayable,
                  ownerId: values.ownerId, verifierId: values.verifierId, approverId: chosen(values.approverId),
                }}
              />
              {requestNeeds.length > 0 && (
                <p className="mt-3 border-t pt-3 text-sm text-muted-foreground">{`Expenses will also ask for: ${requestNeeds.join(', ')}. Without that, the approved payment waits to be sent by hand.`}</p>
              )}
            </RpPanel>
          </aside>
        </div>

        <FormActionBar>
          <p className="mr-auto w-full min-w-0 truncate text-xs text-muted-foreground sm:w-auto sm:max-w-[40%]" title={missing.map((item) => field(item.key).label).join(', ')}>
            {missing.length ? `Still needed: ${missing.map((item) => field(item.key).label).join(', ')}` : 'Everything required is filled in'}
          </p>
          <label className="flex items-center gap-2 text-sm max-sm:w-full">
            <Checkbox checked={addAnother} onCheckedChange={(checked) => setAddAnother(checked === true)} />
            Add another after saving
          </label>
          <Button type="button" variant="outline" onClick={() => back.go()} disabled={saving !== null}>Cancel</Button>
          <Button type="submit" value="draft" variant="secondary" disabled={saving !== null}>
            {saving === 'draft' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="mr-2 h-4 w-4" aria-hidden="true" />}
            Save as draft
          </Button>
          <Button type="submit" value="submit" disabled={saving !== null}>
            {saving === 'submit' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="mr-2 h-4 w-4" aria-hidden="true" />}
            Submit
          </Button>
        </FormActionBar>
      </form>
    </div>
  );
}
