/**
 * Taking an action at a workflow step: what the form says, whether it may go ahead, and the write
 * itself. Kept apart from the screen because this is the most delicate code in the module — the
 * dialog beside it only collects the answers and shows the outcome.
 */

import { arrayUnion, collection, doc, getDocs, query, runTransaction, setDoc, Timestamp, where } from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { db } from '@/lib/firebase';
import { storage } from '@/lib/firebase-storage';
import { dispatchNotification } from '@/lib/notifications';
import {
  billingPeriodAdjustmentError,
  obligationAmountOf,
  RECURRING_FORWARD_ACTIONS,
  routeRecurringWorkflow,
  RP_COLLECTIONS,
  type PaymentObligation,
  type RecurringPaymentSettings,
  type RecurringWorkflowHistoryEntry,
  type RecurringWorkflowStep,
} from '@/lib/recurring-payments';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { syncRecurringPaymentApprovalInBackground } from '@/lib/recurring-payments-e-approval-service';
import { handOffToExpenses, type SendOutcome } from '@/lib/recurring-payments-expense-client';
import type { Holiday, User, WorkingHours } from '@/lib/types';
import { addBusinessHours } from '@/lib/working-hours';
import { fetchBillCheck } from '../bill-check-client';
import type { RPFieldSetting } from '../use-field-control';

export type FieldReader = (key: string) => RPFieldSetting;

/** Actions that need a reason written down. */
export const COMMENT_REQUIRED = ['Return for Correction', 'Reject', 'Dispute', 'On Hold'];
/** Actions a step that asks for a document lets through without one: they do not complete the step. */
export const UPLOAD_EXEMPT = ['Reject', 'On Hold', 'Dispute', 'Return for Correction'];
/** Drawn as destructive buttons. */
export const DESTRUCTIVE_ACTIONS = ['Reject'];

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
  submitBillField: FieldReader;
  checklist: Array<{ label: string; required: boolean }>;
}

type StepForm = ReturnType<typeof readStepForm>;

export function readStepForm(form: FormData, payment: PaymentObligation) {
  const text = (key: string, fallback = '') => String(form.get(key) || fallback).trim();
  return {
    comment: text('comment'),
    billAmount: Number(form.get('billAmount') || payment.billAmount || payment.expectedAmount),
    billNumber: text('billNumber', payment.billNumber),
    billReceivedDate: text('billReceivedDate', payment.billReceivedDate),
    // Undefined when Field Control hides the field, which then keeps what the payment holds; one
    // shown and left empty is cleared. GST left empty is "not recorded" (null), which is not 0.
    billDate: form.has('billDate') ? text('billDate') : undefined,
    taxAmount: form.has('taxAmount') ? (text('taxAmount') ? Number(text('taxAmount')) : null) : undefined,
    // The bill on hand can cover a slightly different period than the one generated — a meter read a
    // few days late, a cycle the vendor shifted. A field hidden in Field Control isn't submitted, so
    // it falls back to the period as it stands, i.e. no change.
    period: { start: text('billingPeriodStart', payment.billingPeriodStart), end: text('billingPeriodEnd', payment.billingPeriodEnd) },
    checked: form.getAll('verificationChecklist').map(String),
    documentFile: form.get('documentFile'),
    documentReference: text('documentReference'),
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
  const { action, payment, settings, submitBillField, checklist } = context;
  if (COMMENT_REQUIRED.includes(action) && !values.comment) return { title: 'A reason is required for this action' };

  if (action === 'Submit Bill') {
    if (values.billAmount <= 0 || !values.billNumber || !values.billReceivedDate) return { title: 'Bill number, received date and final amount are required' };
    for (const [key, value] of [['billDate', values.billDate], ['taxAmount', values.taxAmount]] as const) {
      const setting = submitBillField(key);
      if (setting.visible && setting.required && (value === '' || value == null)) return { title: `${setting.label} is required` };
    }
    if (values.taxAmount != null && (values.taxAmount < 0 || values.taxAmount >= values.billAmount)) {
      return { title: 'GST must be less than the bill amount', description: 'Enter the GST that is already inside the final bill amount.' };
    }
    if (periodChanged(values, payment)) {
      const problem = billingPeriodAdjustmentError(generatedPeriodOf(payment), values.period, settings.controls.billingPeriodAdjustmentDays);
      if (problem) return { title: 'Billing period not accepted', description: problem };
    }
  }

  if (action === 'Verify' && checklist.some((item) => item.required && !values.checked.includes(item.label))) {
    return { title: 'Complete the checklist', description: 'Every required check must be ticked before the bill can move on.' };
  }

  if (action === 'Approve' && settings.controls.requireBillBeforeApproval && !payment.billAmount) return { title: 'A submitted bill is required before approval' };
  if (['Verify', 'Approve'].includes(action) && payment.varianceWarning && !values.comment) return { title: 'A comment on the variance is required' };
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

export interface StepActionResult {
  /** Where the payment is now, in words. */
  destination: string;
  /** It stayed where it was, waiting for its next action. */
  remains: boolean;
  /**
   * Set when that was the last step: how sending it to Expenses went, or null when the organization
   * sends by hand. The action itself is saved either way.
   */
  handOff?: SendOutcome | null;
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
  const { comment, billAmount, billNumber } = values;

  let billCheck: BillCheck | null = null;
  if (action === 'Submit Bill') {
    const result = await checkBillNumber(context, billNumber);
    if (result.duplicate) throw new Error('Duplicate vendor bill number — this bill number already exists for the selected vendor.');
    billCheck = result.server;
  }

  const documentReference = (await upload(values.documentFile, selected, 'documents')) || values.documentReference;
  if (stage.uploadRequired && !documentReference && !UPLOAD_EXEMPT.includes(action)) throw new Error('Upload the required supporting document or enter its reference.');

  // The same master's earlier cycles; from the server when this user cannot read them all.
  const variance = billVarianceOf(selected, billAmount, earlierBillsOf(selected, billCheck?.history ?? payments), settings.controls.varianceWarningPercent);

  const paymentRef = doc(db, RP_COLLECTIONS.payments, selected.id);
  const auditRef = doc(collection(paymentRef, RP_COLLECTIONS.auditLogs));
  let notify: string[] = [];
  let destination = stage.name;
  let destinationStepId = stage.id;
  let isFinished = false;
  let periodNote = '';

  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(paymentRef);
    if (!snapshot.exists()) throw new Error('Payment no longer exists.');
    const current = { id: snapshot.id, ...snapshot.data() } as PaymentObligation;
    if (current.currentStepId !== stage.id) throw new Error('This task has already moved to another step.');
    if (!(current.assignees || []).includes(user.id)) throw new Error('This task is not assigned to you.');

    const historyEntry: RecurringWorkflowHistoryEntry = { action, comment, userId: user.id, userName: user.name, stepId: stage.id, stepName: stage.name, timestamp: Timestamp.now() };
    const patch: Record<string, unknown> = { workflowHistory: arrayUnion(historyEntry), updatedAt: Timestamp.now() };

    if (documentReference) {
      patch.documentReferences = arrayUnion({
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

    if (action === 'Submit Bill') {
      Object.assign(patch, {
        billAmount,
        billNumber,
        billReceivedDate: values.billReceivedDate,
        ...(values.billDate === undefined ? {} : { billDate: values.billDate }),
        ...(values.taxAmount === undefined ? {} : { taxAmount: values.taxAmount }),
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

    // Where the payment goes next, and who holds it — decided by the shared, unit-tested router in
    // `recurring-payments-workflow.ts` rather than inline here, because the E-Approval mirror has to
    // move a payment on exactly the same rules when an approver acts from that module.
    const routed = routeRecurringWorkflow({
      workflow,
      step: stage,
      action,
      actorId: user.id,
      payment: { ...current, ...patch, billAmount } as PaymentObligation,
    });
    destination = routed.stage;
    destinationStepId = routed.destinationStepId;
    isFinished = routed.workflowStatus === 'Completed';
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
      summary: `${stage.name}: ${action}${periodNote}`,
      userId: user.id,
      userName: user.name,
      metadata: {
        fromStep: stage.name,
        destination,
        comment,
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
  logRecurringActivity(
    user,
    `Workflow: ${action}`,
    {
      step: stage.name,
      movedTo: destination,
      comment: comment || undefined,
      billNumber: action === 'Submit Bill' ? billNumber : undefined,
      billAmount: action === 'Submit Bill' ? billAmount : undefined,
      billDate: (action === 'Submit Bill' && values.billDate) || undefined,
      gstAmount: (action === 'Submit Bill' && values.taxAmount) || undefined,
      billingPeriodChange: periodNote.trim() || undefined,
    },
    { recordId: selected.id, recordRef: selected.title },
  );
  // The last step: the bill is approved and the server raises its expense request. Never throws, so
  // the action saved above is never reported as failed because Expenses could not be reached.
  if (isFinished) return { destination, remains: false, handOff: await handOffToExpenses(selected.id) };
  return { destination, remains: destination === stage.name };
}

export interface StepPreview {
  text: string;
  blocked: boolean;
  /** It is the last step: the payment goes to Expenses (`ExpenseHandOffNote` says as what). */
  finishes?: boolean;
}

/**
 * Where the action would send the payment, said before it is taken — including the refusal somebody
 * would otherwise meet only after filling the form in. Null when there is nothing to say.
 */
export function previewStepAction(workflow: RecurringWorkflowStep[], stage: RecurringWorkflowStep, action: string, payment: PaymentObligation, actorId: string): StepPreview | null {
  try {
    const routed = routeRecurringWorkflow({ workflow, step: stage, action, actorId, payment: { ...payment, billAmount: obligationAmountOf(payment) } });
    if (routed.workflowStatus === 'Rejected') return { text: 'Ends the payment. Nothing more is paid against it.', blocked: false };
    if (routed.workflowStatus === 'Completed') return { text: 'This is the last step.', blocked: false, finishes: true };
    if (routed.target) return { text: action === 'Return for Correction' ? `Goes back to ${routed.target.name}.` : `Goes to ${routed.target.name} next.`, blocked: false };
    if (routed.notify.length) return { text: payment.approvalMode === 'Parallel' ? 'Waits here for the other approvers.' : 'Goes to the next approver.', blocked: false };
    return { text: 'Stays at this step, with you.', blocked: false };
  } catch (error) {
    return { text: `${error instanceof Error ? error.message : 'The next step is not set up.'} Ask an administrator to add one under Settings › Workflow.`, blocked: true };
  }
}
