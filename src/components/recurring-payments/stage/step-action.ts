/**
 * Taking an action at a workflow step: what the form says, whether it may go ahead, and the write
 * itself. Kept apart from the screen because this is the most delicate code in the module — the
 * dialog beside it only collects the answers and shows the outcome.
 */

import { arrayUnion, collection, doc, getDoc, getDocs, query, runTransaction, setDoc, Timestamp, where } from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { createExpenseRequest } from '@/ai';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { db } from '@/lib/firebase';
import { storage } from '@/lib/firebase-storage';
import { dispatchNotification } from '@/lib/notifications';
import {
  billingPeriodAdjustmentError,
  currency,
  obligationAmountOf,
  outstandingAmountOf,
  recurringDateOnly,
  RECURRING_FORWARD_ACTIONS,
  routeRecurringWorkflow,
  RP_COLLECTIONS,
  type PaymentMode,
  type PaymentObligation,
  type RecurringPaymentSettings,
  type RecurringWorkflowHistoryEntry,
  type RecurringWorkflowStep,
} from '@/lib/recurring-payments';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { syncRecurringPaymentApprovalInBackground } from '@/lib/recurring-payments-e-approval-service';
import type { Holiday, User, WorkingHours } from '@/lib/types';
import { addBusinessHours } from '@/lib/working-hours';
import { fetchBillCheck } from '../bill-check-client';
import { paymentModeFieldRequired, validateFieldControlRequirements, type RPFieldSetting } from '../use-field-control';
import { toDate } from './stage-format';

export type FieldReader = (key: string) => RPFieldSetting;

/** Actions that need a reason written down. */
export const COMMENT_REQUIRED = ['Return for Correction', 'Reject', 'Dispute', 'On Hold', 'Payment Failed'];
/** Actions a step that asks for a document lets through without one: they do not complete the step. */
export const UPLOAD_EXEMPT = ['Reject', 'On Hold', 'Dispute', 'Payment Failed', 'Return for Correction'];
/** Drawn as destructive buttons. */
export const DESTRUCTIVE_ACTIONS = ['Reject', 'Payment Failed'];

export const VERIFICATION_CHECK_KEYS = Array.from({ length: 8 }, (_, index) => `check${index + 1}`);

/** The step's main action: the first configured one that moves the payment on. */
export const primaryActionOf = (stage: RecurringWorkflowStep): string | null =>
  stage.actions.find((action) => RECURRING_FORWARD_ACTIONS.includes(action)) ?? stage.actions[0] ?? null;

/** The billing period an obligation was generated with — the fixed point every adjustment is bounded by. */
export const generatedPeriodOf = (payment: PaymentObligation) => ({
  start: payment.generatedBillingPeriodStart || payment.billingPeriodStart,
  end: payment.generatedBillingPeriodEnd || payment.billingPeriodEnd,
});

/** Whether a comment must be written before `action` can be taken on this payment. */
export const commentRequired = (action: string, payment: PaymentObligation) =>
  COMMENT_REQUIRED.includes(action) || Boolean(payment.varianceWarning && ['Verify', 'Approve'].includes(action));

/* ── comparing a bill with earlier ones ─────────────────────────────────────────────────────── */

type EarlierBill = Pick<PaymentObligation, 'id' | 'masterId' | 'dueDate' | 'billAmount' | 'status'>;

/**
 * The same master's earlier bills, newest first.
 *
 * Abandoned cycles are excluded: a bill that was cancelled, rejected or waived was never accepted as
 * this vendor's normal charge, so letting it set "previous" or pull the 3/6-cycle average either
 * raised a variance warning on a perfectly ordinary bill or — worse — suppressed one.
 *
 * A manual payment has no master and so no earlier bills. Every manual payment carries the same blank
 * master id, and matching on that compared a legal fee with somebody else's generator repair.
 */
export function earlierBillsOf<T extends EarlierBill>(payment: PaymentObligation, candidates: T[]): T[] {
  if (!payment.masterId) return [];
  return candidates
    .filter((item) => item.masterId === payment.masterId && item.id !== payment.id && item.dueDate < payment.dueDate && Number(item.billAmount) > 0 && !['Cancelled', 'Rejected', 'Waived'].includes(item.status))
    .sort((a, b) => b.dueDate.localeCompare(a.dueDate));
}

/** How a bill amount compares with the master's earlier bills, its estimate and its limit. */
export function billVarianceOf(payment: PaymentObligation, billAmount: number, earlier: EarlierBill[], warningPercent: number) {
  const average = (items: EarlierBill[]) => (items.length ? items.reduce((sum, item) => sum + Number(item.billAmount || 0), 0) / items.length : undefined);
  const raw = {
    previous: Number(earlier[0]?.billAmount || 0) || undefined,
    average3: average(earlier.slice(0, 3)),
    average6: average(earlier.slice(0, 6)),
    estimated: Number(payment.expectedAmount || 0) || undefined,
    maximum: Number(payment.maximumAmount || 0) || undefined,
  };
  const varianceComparisons = Object.fromEntries(Object.entries(raw).filter(([, value]) => Number(value || 0) > 0)) as NonNullable<PaymentObligation['varianceComparisons']>;
  const varianceBaseline = Number(varianceComparisons.previous || varianceComparisons.average3 || payment.expectedAmount || 0);
  const variancePercent = varianceBaseline ? ((billAmount - varianceBaseline) / varianceBaseline) * 100 : 0;
  const amountLimitExceeded = Number(payment.maximumAmount || 0) > 0 && billAmount > Number(payment.maximumAmount);
  const threshold = Number(warningPercent || 0);
  // A threshold of 0 (or a cleared field) means the comparison check is off — `>= 0` would
  // otherwise flag every bill, including one that matches its baseline exactly.
  const comparisonWarning = threshold > 0 && Object.entries(varianceComparisons).some(([name, value]) => name !== 'maximum' && Number(value || 0) > 0 && Math.abs(((billAmount - Number(value)) / Number(value)) * 100) >= threshold);
  return { varianceComparisons, varianceBaseline, variancePercent, amountLimitExceeded, varianceWarning: comparisonWarning || amountLimitExceeded };
}

/* ── reading and checking the form ──────────────────────────────────────────────────────────── */

export interface StepActionContext {
  stage: RecurringWorkflowStep;
  action: string;
  payment: PaymentObligation;
  user: User;
  organizationId: string;
  workflow: RecurringWorkflowStep[];
  settings: RecurringPaymentSettings;
  workingHours: WorkingHours | null;
  holidays: Holiday[];
  /** Every obligation this user can read; the variance baseline comes from here. */
  payments: PaymentObligation[];
  /** Reads the whole register. Anyone else has the server compare the bill for them. */
  moduleWide: boolean;
  recordPaymentField: FieldReader;
  expenseField: FieldReader;
  checklist: Array<{ label: string; required: boolean }>;
}

type StepForm = ReturnType<typeof readStepForm>;

export function readStepForm(form: FormData, action: string, payment: PaymentObligation) {
  const text = (key: string, fallback = '') => String(form.get(key) || fallback).trim();
  const number = (key: string) => Number(form.get(key) || 0);
  const paymentAmount = number('paymentAmount');
  const tdsAmount = number('tdsAmount');
  const deductionAmount = number('deductionAmount');
  const adjustmentAmount = number('adjustmentAmount');
  const appliedAmount = paymentAmount + tdsAmount + deductionAmount + adjustmentAmount;
  const currentOutstanding = outstandingAmountOf(payment);
  return {
    comment: text('comment'),
    billAmount: Number(form.get('billAmount') || payment.billAmount || payment.expectedAmount),
    billNumber: text('billNumber', payment.billNumber),
    billReceivedDate: text('billReceivedDate', payment.billReceivedDate),
    // The bill on hand can cover a slightly different period than the one generated — a meter read a
    // few days late, a cycle the vendor shifted. A field hidden in Field Control isn't submitted, so
    // it falls back to the period as it stands, i.e. no change.
    period: { start: text('billingPeriodStart', payment.billingPeriodStart), end: text('billingPeriodEnd', payment.billingPeriodEnd) },
    checked: form.getAll('verificationChecklist').map(String),
    paymentAmount,
    tdsAmount,
    gstAmount: number('gstAmount'),
    deductionAmount,
    adjustmentAmount,
    appliedAmount,
    currentOutstanding,
    // A bill returned from Receipt & Closure arrives here already settled in full. There is nothing
    // left to pay, so the step is completed with a zero amount — otherwise every check refused it
    // and the payment could only sit at this step.
    confirmingSettled: action === 'Record Payment' && currentOutstanding <= 0.01 && appliedAmount === 0,
    transactionReference: text('transactionReference'),
    paymentMode: text('mode', 'NEFT') as PaymentMode,
    paymentDate: text('paymentDate'),
    bankAccount: text('bankAccount'),
    chequeNumber: text('chequeNumber'),
    receiptFile: form.get('receiptFile'),
    documentFile: form.get('documentFile'),
    documentReference: text('documentReference'),
    expenseDepartmentId: text('expenseDepartmentId'),
    expenseAmount: number('expenseAmount'),
    expensePartyName: text('expensePartyName', payment.vendorName),
    expenseHeadOfAccount: text('expenseHeadOfAccount'),
    expenseSubHeadOfAccount: text('expenseSubHeadOfAccount'),
    expenseDescription: text('expenseDescription', payment.description || payment.title),
    entries: Object.fromEntries(form.entries()) as Record<string, unknown>,
  };
}

const periodChanged = (values: StepForm, payment: PaymentObligation) =>
  values.period.start !== (payment.billingPeriodStart || '') || values.period.end !== (payment.billingPeriodEnd || '');

export interface StepProblem {
  title: string;
  description?: string;
}

/** Why the action cannot be taken as the form stands, or null. */
export function stepActionProblem(context: StepActionContext, values: StepForm): StepProblem | null {
  const { action, payment, settings, recordPaymentField, expenseField, checklist } = context;
  if (COMMENT_REQUIRED.includes(action) && !values.comment) return { title: 'A reason is required for this action' };

  if (action === 'Submit Bill') {
    if (values.billAmount <= 0 || !values.billNumber || !values.billReceivedDate) return { title: 'Bill number, received date and final amount are required' };
    if (periodChanged(values, payment)) {
      const problem = billingPeriodAdjustmentError(generatedPeriodOf(payment), values.period, settings.controls.billingPeriodAdjustmentDays);
      if (problem) return { title: 'Billing period not accepted', description: problem };
    }
  }

  if (action === 'Verify' && checklist.some((item) => item.required && !values.checked.includes(item.label))) {
    return { title: 'Complete the checklist', description: 'Every required check must be ticked before the bill can move on.' };
  }

  if (action === 'Record Payment') {
    if (values.paymentAmount <= 0 && !values.confirmingSettled) return { title: 'Paid amount is required' };
    // Each follows its Field Control setting (Recurring Payments › Settings › Field Control), applied
    // to the chosen mode — see `paymentModeFieldRequired`. A cash payment has no UTR to record, so
    // the transaction reference is never required of it.
    const missing = (key: 'bankAccount' | 'chequeNumber' | 'transactionReference', value: string) =>
      !values.confirmingSettled && !value && paymentModeFieldRequired(key, values.paymentMode, recordPaymentField(key), settings.controls.requireTransactionReference);
    if (missing('transactionReference', values.transactionReference)) return { title: `${recordPaymentField('transactionReference').label} is required` };
    if (missing('chequeNumber', values.chequeNumber)) return { title: `${recordPaymentField('chequeNumber').label} is required for cheque payments` };
    if (missing('bankAccount', values.bankAccount)) return { title: `${recordPaymentField('bankAccount').label} is required for electronic payments` };
    // `recurringDateOnly`, not `toISOString()`: the approval is compared with a date input's value,
    // which is a local calendar date. In UTC an approval recorded before 05:30 IST read as the
    // previous day, and the guard let a backdated payment through.
    const approvedAt = toDate([...(payment.workflowHistory || [])].reverse().find((item) => item.action === 'Approve')?.timestamp);
    if (values.paymentDate && approvedAt && values.paymentDate < recurringDateOnly(approvedAt)) return { title: 'Payment date cannot be before the approval date' };
    if (values.appliedAmount > values.currentOutstanding + 0.01) return { title: 'Settlement exceeds the outstanding amount', description: `Maximum settlement is ${currency(values.currentOutstanding)}.` };
  }

  if (action === 'Close' && values.currentOutstanding > 0.01) return { title: 'Payment cannot be closed while an amount is outstanding' };
  if (action === 'Approve' && settings.controls.requireBillBeforeApproval && !payment.billAmount) return { title: 'A submitted bill is required before approval' };
  if (['Verify', 'Approve'].includes(action) && payment.varianceWarning && !values.comment) return { title: 'A comment on the variance is required' };

  if (action === 'Create Expense Request') {
    if (!values.expenseDepartmentId) return { title: 'Select a department for the expense request' };
    if (values.expenseAmount <= 0) return { title: 'Expense amount is required' };
    if (!values.expenseHeadOfAccount || !values.expenseSubHeadOfAccount) return { title: 'Select a head and sub-head of account' };
  }

  if (action === 'Record Payment' && !values.confirmingSettled) {
    const { paymentAmount, tdsAmount, gstAmount, deductionAmount, adjustmentAmount } = values;
    const label = validateFieldControlRequirements('recordPayment', { ...values.entries, paymentAmount, tdsAmount, gstAmount, deductionAmount, adjustmentAmount }, recordPaymentField);
    if (label) return { title: `${label} is required` };
  }
  if (action === 'Create Expense Request') {
    const { expenseDepartmentId, expenseAmount, expensePartyName, expenseHeadOfAccount, expenseSubHeadOfAccount, expenseDescription } = values;
    const label = validateFieldControlRequirements('expenseRequest', { ...values.entries, expenseDepartmentId, expenseAmount, expensePartyName, expenseHeadOfAccount, expenseSubHeadOfAccount, expenseDescription }, expenseField);
    if (label) return { title: `${label} is required` };
  }
  return null;
}

/* ── the write ──────────────────────────────────────────────────────────────────────────────── */

async function upload(file: FormDataEntryValue | null, payment: PaymentObligation, folder: string) {
  if (!(file instanceof File) || !file.size) return '';
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const uploadRef = storageRef(storage, `recurring-payments/${payment.organizationId}/${payment.id}/${folder}/${Date.now()}-${safeName}`);
  await uploadBytes(uploadRef, file);
  return getDownloadURL(uploadRef);
}

const fileTypeOf = (file: FormDataEntryValue | null, fallback: string) =>
  file instanceof File ? file.type || file.name.split('.').pop() || 'file' : fallback;

type BillCheck = Awaited<ReturnType<typeof fetchBillCheck>>;

/**
 * Whether another live obligation of the vendor already carries this bill number.
 *
 * A deleted obligation must not reserve its bill number — deletion withdraws a record that shouldn't
 * have existed, so the number has to be enterable again on the correct obligation. Someone working
 * the step without a module permission cannot read the obligations this compares against; the server
 * makes the same comparison for them. It also does so when the rules refuse the register to somebody
 * the browser counts as a module user, the case `subscribeVisibleObligations` falls back for: their
 * queue loaded, and then every bill they submitted failed on this read.
 */
async function checkBillNumber(context: StepActionContext, billNumber: string): Promise<{ duplicate: boolean; server: BillCheck | null }> {
  const { payment, moduleWide, organizationId } = context;
  if (moduleWide) {
    try {
      const register = await getDocs(query(collection(db, RP_COLLECTIONS.payments), where('organizationId', '==', organizationId)));
      const duplicate = register.docs.some((item) => {
        const data = item.data();
        return item.id !== payment.id && data.deleted !== true && String(data.vendorName).toLowerCase() === payment.vendorName.toLowerCase() && String(data.billNumber || '').toLowerCase() === billNumber.toLowerCase();
      });
      return { duplicate, server: null };
    } catch (error) {
      if ((error as { code?: string }).code !== 'permission-denied') throw error;
    }
  }
  const server = await fetchBillCheck(payment.id, billNumber);
  return { duplicate: server.duplicate, server };
}

/**
 * Raises the expense request, outside the payment's own transaction: `createExpenseRequest` has its
 * own against the department's serial numbers, and one cannot be nested in another. So the checks
 * that transaction makes are run here first, against a fresh read — otherwise a payment that has
 * moved on, or whose next step has no assignee, got a committed expense request that nothing links
 * to, and every retry raised another one.
 */
async function raiseExpenseRequest(context: StepActionContext, values: StepForm): Promise<string> {
  const { payment, stage, action, user, workflow } = context;
  const snapshot = await getDoc(doc(db, RP_COLLECTIONS.payments, payment.id));
  if (!snapshot.exists()) throw new Error('Payment no longer exists.');
  const live = { id: snapshot.id, ...snapshot.data() } as PaymentObligation;
  if (live.currentStepId !== stage.id) throw new Error('This task has already moved to another step.');
  if (!(live.assignees || []).includes(user.id)) throw new Error('This task is not assigned to you.');
  routeRecurringWorkflow({ workflow, step: stage, action, actorId: user.id, advance: RECURRING_FORWARD_ACTIONS.includes(action), payment: { ...live, billAmount: values.billAmount } });
  const result = await createExpenseRequest({
    departmentId: values.expenseDepartmentId,
    projectId: payment.projectId || '',
    amount: values.expenseAmount,
    description: values.expenseDescription,
    headOfAccount: values.expenseHeadOfAccount,
    subHeadOfAccount: values.expenseSubHeadOfAccount,
    remarks: values.comment || `Generated from recurring payment ${payment.title} (${payment.cycleKey})`,
    partyName: values.expensePartyName,
  });
  if (!result?.success || !result?.requestNo) throw new Error(result?.message || 'Failed to create expense request.');
  return result.requestNo;
}

export interface StepActionResult {
  /** Where the payment is now, in words. */
  destination: string;
  /** It stayed where it was, waiting for its next action. */
  remains: boolean;
  expenseRequestNo: string;
}

/**
 * Takes the action. Throws with a readable message when it cannot; nothing is written in that case
 * except, for a step with nobody assigned, a line in the payment's own trail.
 */
export async function runStepAction(context: StepActionContext, values: StepForm): Promise<StepActionResult> {
  try {
    return await commitStepAction(context, values);
  } catch (error) {
    const { payment, stage, action, user } = context;
    const message = error instanceof Error ? error.message : 'Could not update the payment.';
    // The transaction aborted, so nothing was written — including the audit entry it would have
    // made. Without this, a blocked "no assignee configured" action leaves no trace once the toast
    // disappears, and the payment looks as if it vanished instead of never having left its step.
    if (/No assignee is configured for/.test(message)) {
      await setDoc(doc(collection(db, RP_COLLECTIONS.payments, payment.id, RP_COLLECTIONS.auditLogs)), {
        organizationId: payment.organizationId,
        paymentId: payment.id,
        action: 'Workflow action blocked',
        summary: `${action} could not proceed — ${message} Configure an assignee for that step, or set a fallback owner on the master.`,
        userId: user.id,
        userName: user.name,
        createdAt: Timestamp.now(),
      }).catch(() => undefined);
      logRecurringActivity(user, 'Workflow Action Blocked', { step: stage.name, attempted: action, reason: message }, { recordId: payment.id, recordRef: payment.title });
    }
    throw new Error(message);
  }
}

async function commitStepAction(context: StepActionContext, values: StepForm): Promise<StepActionResult> {
  const { stage, action, payment: selected, user, workflow, settings, workingHours, holidays, payments } = context;
  const { comment, billAmount, billNumber, paymentAmount, appliedAmount, confirmingSettled, transactionReference, currentOutstanding } = values;

  let billCheck: BillCheck | null = null;
  if (action === 'Submit Bill') {
    const result = await checkBillNumber(context, billNumber);
    if (result.duplicate) throw new Error('Duplicate vendor bill number — this bill number already exists for the selected vendor.');
    billCheck = result.server;
  }

  const documentReference = (await upload(values.documentFile, selected, 'documents')) || values.documentReference;
  if (stage.uploadRequired && !documentReference && !UPLOAD_EXEMPT.includes(action)) throw new Error('Upload the required supporting document or enter its reference.');

  let receiptUrl = '';
  if (action === 'Record Payment') {
    receiptUrl = await upload(values.receiptFile, selected, 'transactions');
    // Cash payments (and any other mode recorded without a reference) leave this blank — don't treat
    // that shared empty string as a duplicate across separate cash instalments on the same bill.
    if (transactionReference) {
      const duplicates = await getDocs(query(collection(db, RP_COLLECTIONS.payments, selected.id, RP_COLLECTIONS.transactions), where('transactionReference', '==', transactionReference)));
      if (!duplicates.empty) throw new Error('This transaction reference has already been recorded.');
    }
  }

  const expenseRequestNo = action === 'Create Expense Request' ? await raiseExpenseRequest(context, values) : '';

  // The same master's earlier cycles; from the server when this user cannot read them all.
  const variance = billVarianceOf(selected, billAmount, earlierBillsOf(selected, billCheck?.history ?? payments), settings.controls.varianceWarningPercent);

  const paymentRef = doc(db, RP_COLLECTIONS.payments, selected.id);
  const transactionRef = doc(collection(paymentRef, RP_COLLECTIONS.transactions));
  const auditRef = doc(collection(paymentRef, RP_COLLECTIONS.auditLogs));
  let notify: string[] = [];
  let destination = stage.name;
  let destinationStepId = stage.id;
  let periodNote = '';

  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(paymentRef);
    if (!snapshot.exists()) throw new Error('Payment no longer exists.');
    const current = { id: snapshot.id, ...snapshot.data() } as PaymentObligation;
    if (current.currentStepId !== stage.id) throw new Error('This task has already moved to another step.');
    if (!(current.assignees || []).includes(user.id)) throw new Error('This task is not assigned to you.');

    const historyEntry: RecurringWorkflowHistoryEntry = { action, comment, userId: user.id, userName: user.name, stepId: stage.id, stepName: stage.name, timestamp: Timestamp.now() };
    const patch: Record<string, unknown> = { workflowHistory: arrayUnion(historyEntry), updatedAt: Timestamp.now() };

    const newDocuments: NonNullable<PaymentObligation['documentReferences']> = [];
    if (documentReference) {
      newDocuments.push({
        stepId: stage.id,
        action,
        reference: documentReference,
        addedBy: user.id,
        addedAt: Timestamp.now(),
        category: stage.name,
        fileType: fileTypeOf(values.documentFile, 'external-reference'),
        version: (current.documentReferences || []).filter((item) => item.stepId === stage.id && item.action === action).length + 1,
      });
    }
    // The receipt is also listed as a document under 'Record Payment' — that entry is what
    // `hasPaymentProof` reads, so a receipt kept only on the transaction left the payment flagged
    // "Missing payment proof".
    if (receiptUrl) {
      newDocuments.push({
        stepId: stage.id,
        action: 'Record Payment',
        reference: receiptUrl,
        addedBy: user.id,
        addedAt: Timestamp.now(),
        category: 'Payment Proof',
        fileType: fileTypeOf(values.receiptFile, 'file'),
        version: (current.documentReferences || []).filter((item) => item.stepId === stage.id && item.category === 'Payment Proof').length + 1,
      });
    }
    if (newDocuments.length) patch.documentReferences = arrayUnion(...newDocuments);

    if (action === 'Submit Bill') {
      Object.assign(patch, {
        billAmount,
        billNumber,
        billReceivedDate: values.billReceivedDate,
        ...variance,
        outstandingAmount: Math.max(0, billAmount - (current.settledAmount || current.paidAmount || 0)),
      });
      if (periodChanged(values, current)) {
        // Re-checked against the live record, which is what the write is bounded by.
        const generated = generatedPeriodOf(current);
        const problem = billingPeriodAdjustmentError(generated, values.period, settings.controls.billingPeriodAdjustmentDays);
        if (problem) throw new Error(problem);
        Object.assign(patch, {
          billingPeriodStart: values.period.start,
          billingPeriodEnd: values.period.end,
          generatedBillingPeriodStart: generated.start,
          generatedBillingPeriodEnd: generated.end,
        });
        periodNote = ` Billing period changed from ${current.billingPeriodStart} – ${current.billingPeriodEnd} to ${values.period.start} – ${values.period.end}.`;
      }
    }
    if (action === 'Create Expense Request') patch.expenseRequestNo = expenseRequestNo;

    let advance = RECURRING_FORWARD_ACTIONS.includes(action);
    if (action === 'Record Payment') {
      const oldSettled = Number(current.settledAmount || current.paidAmount || 0);
      const totalSettled = oldSettled + appliedAmount;
      const obligationAmount = obligationAmountOf(current);
      // Re-checked against the live record: the form's check used the row as it was when the dialog
      // opened, and another instalment may have been recorded since.
      if (appliedAmount > obligationAmount - oldSettled + 0.01) throw new Error(`Settlement exceeds the outstanding amount — only ${currency(Math.max(0, obligationAmount - oldSettled))} is still outstanding.`);
      if (confirmingSettled && obligationAmount - oldSettled > 0.01) throw new Error(`An amount is outstanding again (${currency(obligationAmount - oldSettled)}) — enter the paid amount.`);
      advance = totalSettled >= obligationAmount - 0.01;
      if (confirmingSettled) {
        // A zero confirmation leaves the recorded payment — its date, UTR and amounts — as it was.
        patch.status = 'Paid';
      } else {
        Object.assign(patch, {
          paidAmount: Number(current.paidAmount || 0) + paymentAmount,
          settledAmount: totalSettled,
          outstandingAmount: Math.max(0, obligationAmount - totalSettled),
          paymentDate: values.paymentDate,
          transactionReference,
          status: advance ? 'Paid' : 'Partially Paid',
        });
        transaction.set(transactionRef, {
          organizationId: current.organizationId,
          paymentId: current.id,
          paymentDate: values.paymentDate,
          amount: paymentAmount,
          mode: values.paymentMode,
          bankAccount: values.bankAccount,
          transactionReference,
          chequeNumber: values.chequeNumber,
          tdsAmount: values.tdsAmount,
          gstAmount: values.gstAmount,
          deductionAmount: values.deductionAmount,
          adjustmentAmount: values.adjustmentAmount,
          remarks: comment,
          receiptUrl,
          paidBy: user.id,
          paidByName: user.name,
          createdAt: Timestamp.now(),
        });
      }
    }

    // Where the payment goes next, and who holds it — decided by the shared, unit-tested router in
    // `recurring-payments-workflow.ts` rather than inline here, because the E-Approval mirror has to
    // move a payment on exactly the same rules when an approver acts from that module.
    const routed = routeRecurringWorkflow({
      workflow,
      step: stage,
      action,
      actorId: user.id,
      advance,
      baseStatus: (patch.status || current.status) as PaymentObligation['status'],
      payment: { ...current, ...patch, billAmount } as PaymentObligation,
    });
    destination = routed.stage;
    destinationStepId = routed.destinationStepId;
    notify = routed.notify;

    Object.assign(patch, {
      workflowStatus: routed.workflowStatus,
      status: routed.status,
      stage: routed.stage,
      currentStepId: routed.currentStepId,
      assignees: routed.assignees,
      currentApprovalLevel: routed.currentApprovalLevel,
      approvalCompletedBy: routed.approvalCompletedBy,
      stepEnteredAt: Timestamp.now(),
      // Accounts for the org's configured working hours and holidays, not raw calendar time.
      workflowDeadline: routed.target
        ? Timestamp.fromMillis(addBusinessHours(new Date(), Math.max(1, routed.target.tat), workingHours, holidays).getTime())
        : current.workflowDeadline || null,
    });
    transaction.update(paymentRef, patch);
    transaction.set(auditRef, {
      organizationId: current.organizationId,
      paymentId: current.id,
      action,
      summary:
        action === 'Record Payment'
          ? confirmingSettled
            ? 'Already settled in full — confirmed with no new payment.'
            : `${currency(paymentAmount)} recorded against ${currency(currentOutstanding)} outstanding.`
          : action === 'Create Expense Request'
            ? `Expense request ${expenseRequestNo} created for ${currency(values.expenseAmount)}.`
            : `${stage.name}: ${action}${periodNote}`,
      userId: user.id,
      userName: user.name,
      metadata: {
        fromStep: stage.name,
        destination,
        comment,
        transactionReference: transactionReference || null,
        expenseRequestNo: expenseRequestNo || null,
        verificationChecklist: action === 'Verify' ? values.checked : null,
      },
      createdAt: Timestamp.now(),
    });
  });

  // One dispatch instead of a write per assignee: it fans out the same documents and then delivers
  // the mobile/web push, which the direct writes never did. It never throws.
  await dispatchNotification(
    { userIds: [...new Set(notify)] },
    {
      type: 'recurring_payment_workflow',
      title: `Action required: ${destination}`,
      body: `${selected.title} has moved to your workflow queue.`,
      module: ACTIVITY_MODULES.RECURRING_PAYMENTS,
      severity: 'WARNING',
      itemId: selected.id,
      itemRef: selected.title,
      stepName: destination,
      link: destinationStepId ? `/recurring-payments/stage/${destinationStepId}` : '/recurring-payments/payments',
    },
  );
  // Brings the mirrored approval into line — raising it if the bridge has only just been turned on,
  // otherwise recording this step against it. A no-op when the bridge is off, and never a reason for
  // the action above to be reported as failed: it is already committed.
  syncRecurringPaymentApprovalInBackground(selected.id, user);
  const paid = action === 'Record Payment' && !confirmingSettled;
  logRecurringActivity(
    user,
    `Workflow: ${action}`,
    {
      step: stage.name,
      movedTo: destination,
      comment: comment || undefined,
      billNumber: action === 'Submit Bill' ? billNumber : undefined,
      billAmount: action === 'Submit Bill' ? billAmount : undefined,
      paidAmount: paid ? paymentAmount : undefined,
      paymentMode: paid ? values.paymentMode : undefined,
      transactionReference: transactionReference || undefined,
      expenseRequestNo: expenseRequestNo || undefined,
      billingPeriodChange: periodNote.trim() || undefined,
    },
    { recordId: selected.id, recordRef: selected.title },
  );
  return { destination, remains: destination === stage.name, expenseRequestNo };
}

/**
 * Where the action would send the payment, said before it is taken — including the refusal somebody
 * would otherwise meet only after filling the form in. Null when there is nothing to say.
 */
export function previewStepAction(workflow: RecurringWorkflowStep[], stage: RecurringWorkflowStep, action: string, payment: PaymentObligation, actorId: string): { text: string; blocked: boolean } | null {
  try {
    const routed = routeRecurringWorkflow({ workflow, step: stage, action, actorId, payment: { ...payment, billAmount: obligationAmountOf(payment) } });
    if (routed.workflowStatus === 'Rejected') return { text: 'Ends the payment. Nothing more is paid against it.', blocked: false };
    if (routed.workflowStatus === 'Completed') return { text: 'This is the last step: the payment is closed.', blocked: false };
    if (routed.target) return { text: action === 'Return for Correction' ? `Goes back to ${routed.target.name}.` : `Goes to ${routed.target.name} next.`, blocked: false };
    if (routed.notify.length) return { text: payment.approvalMode === 'Parallel' ? 'Waits here for the other approvers.' : 'Goes to the next approver.', blocked: false };
    return { text: 'Stays at this step, with you.', blocked: false };
  } catch (error) {
    return { text: `${error instanceof Error ? error.message : 'The next step is not set up.'} Ask an administrator to add one under Settings › Workflow.`, blocked: true };
  }
}
