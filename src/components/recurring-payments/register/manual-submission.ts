'use client';

/**
 * Sending a manual payment into its workflow: shared by the new-payment form and by the edit form of
 * a draft, so both match the same approval rule, start at the same step and tell the same person.
 */

import { useEffect, useState } from 'react';
import { collection, doc, getDoc, onSnapshot, query, Timestamp, where } from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { useAuth } from '@/components/auth/AuthProvider';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { db } from '@/lib/firebase';
import { storage } from '@/lib/firebase-storage';
import { dispatchNotification } from '@/lib/notifications';
import {
  mergeRecurringPaymentSettings, RP_COLLECTIONS,
  type ApprovalRule, type PaymentObligation, type RecurringPaymentSettings, type RecurringWorkflowStep,
} from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { loadManualGenerationContext, type ManualGenerationContext } from '@/lib/recurring-payments-generation';
import { addBusinessHours } from '@/lib/working-hours';

/** Where a manual payment enters the workflow: its bill is already here, so at verification. */
export const verificationStepOf = (workflow: RecurringWorkflowStep[]): RecurringWorkflowStep | undefined =>
  workflow.find((step) => step.name.toLowerCase().includes('verification')) || workflow[0];

/** Read again when saving, so a rule or step changed since the form opened is the one that applies. */
export async function loadSubmissionContext(organizationId: string, actor: { id: string; name?: string }) {
  const [context, settings] = await Promise.all([
    loadManualGenerationContext(organizationId, actor),
    getDoc(doc(db, RP_COLLECTIONS.settings, organizationId.replace(/[^a-zA-Z0-9_-]/g, '_'))),
  ]);
  return { ...context, settings: mergeRecurringPaymentSettings(settings.data() as Partial<RecurringPaymentSettings> | undefined, organizationId) };
}

/** What a matched approval rule puts on the payment; no rule leaves approval to the step's own setting. */
export const approvalFields = (rule: ApprovalRule | undefined) => ({
  approvalRuleId: rule?.id || null,
  approvalMode: rule?.mode || null,
  approvalLevels: rule?.approvers || [],
  currentApprovalLevel: rule ? 1 : 0,
  approvalCompletedBy: [] as string[],
  finalAccountsVerification: rule?.finalAccountsVerification !== false,
});

export const DRAFT_FIELDS = {
  status: 'Draft', workflowStatus: 'Scheduled', stage: 'Draft', currentStepId: null, assignees: [] as string[],
  workflowStartedAt: null, stepEnteredAt: null, workflowDeadline: null,
} as const;

/** The payment as it stands on the verifier's desk. The deadline counts the organization's working hours. */
export const submittedFields = (step: RecurringWorkflowStep, verifierId: string, calendar: ManualGenerationContext['calendar'], timestamp: Timestamp) => ({
  status: 'Under Verification' as const,
  workflowStatus: 'In Progress' as const,
  stage: step.name,
  currentStepId: step.id,
  assignees: [verifierId],
  workflowStartedAt: timestamp,
  stepEnteredAt: timestamp,
  workflowDeadline: Timestamp.fromMillis(addBusinessHours(new Date(), Math.max(1, step.tat), calendar.workingHours, calendar.holidays).getTime()),
});

/**
 * Tells the verifier the bill is with them, as every other way into the workflow does. The payment
 * is saved either way, so a notice that cannot be sent is not a failure of the save.
 */
export function tellVerifier(verifierId: string, step: RecurringWorkflowStep, payment: { id: string; title: string; dueDate: string }) {
  void dispatchNotification(
    { userIds: [verifierId] },
    {
      type: 'recurring_payment_workflow',
      title: `Action required: ${step.name}`,
      body: `${payment.title} is due on ${formatDay(payment.dueDate)} and has entered your workflow queue.`,
      module: ACTIVITY_MODULES.RECURRING_PAYMENTS,
      severity: 'WARNING',
      itemId: payment.id,
      itemRef: payment.title,
      stepName: step.name,
      link: `/recurring-payments/stage/${step.id}`,
    },
  ).catch(() => undefined);
}

export const PAYMENT_FILE_TYPES = '.pdf,.jpg,.jpeg,.png,.xlsx,.docx';

/** Uploads a file under its payment and returns the address it opens at. */
export async function uploadPaymentFile(organizationId: string, paymentId: string, folder: 'documents' | 'transactions', file: File): Promise<string> {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const reference = storageRef(storage, `recurring-payments/${organizationId}/${paymentId}/${folder}/${Date.now()}-${safeName}`);
  await uploadBytes(reference, file);
  return getDownloadURL(reference);
}

/** Uploads one document and returns its entry for `documentReferences`. */
export async function uploadPaymentDocument(input: {
  organizationId: string;
  paymentId: string;
  file: File;
  category: 'Bill' | 'Supporting document';
  stepId: string;
  action: string;
  userId: string;
  version: number;
}) {
  const reference = await uploadPaymentFile(input.organizationId, input.paymentId, 'documents', input.file);
  return {
    stepId: input.stepId,
    action: input.action,
    reference,
    addedBy: input.userId,
    addedAt: Timestamp.now(),
    category: input.category,
    fileType: input.file.type || input.file.name.split('.').pop() || 'file',
    fileName: input.file.name,
    fileSize: input.file.size,
    version: input.version,
  };
}

/** Whether the vendor's bill is already on the payment, whichever screen attached it. */
export const hasBillDocument = (payment: Pick<PaymentObligation, 'documentReferences'>) =>
  (payment.documentReferences || []).some((file) => file.category === 'Bill' || file.action === 'Submit Bill');

/** The organization's approval rules, live, for showing which one a payment will follow. */
export function useApprovalRules() {
  const { user } = useAuth();
  const organizationId = user?.organizationId || 'default';
  const [state, setState] = useState<{ rules: ApprovalRule[]; status: 'loading' | 'ready' | 'error' }>({ rules: [], status: 'loading' });
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, RP_COLLECTIONS.approvalRules), where('organizationId', '==', organizationId)),
        (snapshot) => setState({ rules: snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as ApprovalRule), status: 'ready' }),
        () => setState({ rules: [], status: 'error' }),
      ),
    [organizationId],
  );
  return state;
}
